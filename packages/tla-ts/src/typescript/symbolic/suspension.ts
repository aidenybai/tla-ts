import ts from "@typescript/typescript6";
import { getPresent } from "../../get-present";
import { skipCasts } from "../context";
import type { Resumable, Resumption, Stop } from "./generators";
import { Thrown, type Heap } from "./heap";
import type { Assign, Completion, Reference, Scope } from "./interpreter";
import { iterate } from "./iteration";
import { getTypeName, JsObject, type JsValue, type Key, type MemberKey } from "./values";

const Kind = ts.SyntaxKind;

/** Ends a generator's code from where it stops, through its finally blocks. */
class Returned {
  readonly value: JsValue;
  constructor(value: JsValue) {
    this.value = value;
  }
}

/** Where an assignment writes, once the parts of its target ran. */
interface Target {
  read: () => JsValue;
  write: (value: JsValue) => void;
}

type ForEach = ts.ForInStatement | ts.ForOfStatement;

/** The steps of the interpreter that code shares whether or not it stops. */
interface Evaluator {
  addProperty: (object: JsObject, property: ts.ObjectLiteralElementLike, scope: Scope) => void;
  addSpan: (text: JsValue, span: ts.TemplateSpan, part: JsValue) => JsValue;
  addSpread: (object: JsObject, source: JsValue) => void;
  addValue: (object: JsObject, property: ts.PropertyAssignment, key: Key, value: JsValue) => void;
  applyBinary: (kind: ts.SyntaxKind, left: JsValue, right: JsValue) => JsValue;
  applyUnary: (operator: ts.PrefixUnaryOperator, value: JsValue) => JsValue;
  assign: (node: ts.Node, value: JsValue, scope: Scope) => void;
  bindElement: (node: ForEach, outer: Scope, value: JsValue) => Scope;
  chooseClauses: (
    node: ts.SwitchStatement,
    value: JsValue,
    outer: Scope,
  ) => { scope: Scope; clauses: readonly ts.CaseOrDefaultClause[] };
  copyScope: (scope: Scope, outer: Scope) => Scope;
  createScope: (parent: Scope) => Scope;
  createWriter: (list: ts.VariableDeclarationList, scope: Scope) => Assign;
  declareLexical: (list: ts.VariableDeclarationList, scope: Scope) => void;
  declareStatements: (statements: readonly ts.Statement[], scope: Scope) => void;
  destructure: (pattern: ts.Node, value: JsValue, scope: Scope, assign: Assign) => void;
  evaluate: (node: ts.Expression, scope: Scope) => JsValue;
  evaluateLink: (node: ts.Expression, scope: Scope) => Reference | undefined;
  evaluateLogical: (kind: ts.SyntaxKind, left: JsValue, getRight: () => JsValue) => JsValue;
  evaluateNamed: (node: ts.Expression, name: string, scope: Scope) => JsValue;
  execute: (node: ts.Statement, scope: Scope, labels: readonly string[]) => Completion | undefined;
  executeDeclaration: (declaration: ts.VariableDeclaration, scope: Scope, write: Assign) => void;
  getCompound: (kind: ts.SyntaxKind) => ts.SyntaxKind | undefined;
  isLogical: (kind: ts.SyntaxKind) => boolean;
  isOwnExit: (completion: Completion, labels: readonly string[]) => boolean;
  isTruthy: (value: JsValue) => boolean;
  listValues: (node: ForEach, source: JsValue) => Iterator<JsValue, void>;
  openCatch: (clause: ts.CatchClause, thrown: Thrown, scope: Scope) => Scope;
  read: (object: JsValue, key: MemberKey) => JsValue;
  readKey: (
    node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    scope: Scope,
  ) => MemberKey;
  readPropertyName: (name: ts.PropertyName, scope: Scope) => Key;
  write: (object: JsValue, key: MemberKey, value: JsValue, scope: Scope) => void;
}

/** Runs the code of async and generator functions. It runs only what stops, and gives the rest to the evaluator. */
export const createSuspension = (heap: Heap, evaluator: Evaluator) => {
  const stopping = new WeakMap<ts.Node, boolean>();

  const isStopping = (node: ts.Node): boolean => {
    const known = stopping.get(node);
    if (known !== undefined) return known;
    const found =
      !ts.isFunctionLike(node) &&
      (ts.isAwaitExpression(node) ||
        ts.isYieldExpression(node) ||
        (ts.isForOfStatement(node) && node.awaitModifier !== undefined) ||
        (ts.isVariableDeclarationList(node) && (node.flags & ts.NodeFlags.Using) !== 0) ||
        (ts.forEachChild(node, isStopping) ?? false));
    stopping.set(node, found);
    return found;
  };

  const receive = (resumption: Resumption, node: ts.Node) => {
    heap.node = node;
    if (resumption.kind === "throw") throw new Thrown(resumption.value, node);
    if (resumption.kind === "return") throw new Returned(resumption.value);
    return resumption.value;
  };

  const stop = function* (kind: Stop["kind"], value: JsValue, node: ts.Node): Resumable<JsValue> {
    return receive(yield { kind, value }, node);
  };

  const delegate = function* (iterable: JsValue, node: ts.Node): Resumable<JsValue> {
    const iterator = heap.call(heap.get(iterable, Symbol.iterator), iterable, []);
    if (!(iterator instanceof JsObject)) {
      throw heap.createError("TypeError", "Result of the Symbol.iterator method is not an object");
    }
    const next = heap.get(iterator, "next");
    let received: Resumption = { kind: "next", value: undefined };
    for (;;) {
      heap.node = node;
      const method = received.kind === "next" ? next : heap.get(iterator, received.kind);
      if (method === undefined || method === null) {
        if (received.kind === "return") throw new Returned(received.value);
        const close = heap.get(iterator, "return");
        if (close !== undefined && close !== null) heap.call(close, iterator, []);
        throw heap.createError("TypeError", "The iterator does not provide a 'throw' method");
      }
      const result = heap.call(method, iterator, [received.value]);
      if (!(result instanceof JsObject)) {
        throw heap.createError("TypeError", "Iterator result is not an object");
      }
      if (evaluator.isTruthy(heap.get(result, "done"))) {
        const value = heap.get(result, "value");
        if (received.kind === "return") throw new Returned(value);
        return value;
      }
      received = yield { kind: "delegate", value: result };
    }
  };

  const evaluateKey = function* (
    node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    scope: Scope,
  ): Resumable<MemberKey> {
    return ts.isElementAccessExpression(node) && isStopping(node.argumentExpression)
      ? heap.toKey(yield* evaluate(node.argumentExpression, scope))
      : evaluator.readKey(node, scope);
  };

  const evaluateArguments = function* (
    nodes: readonly ts.Expression[] | undefined,
    scope: Scope,
  ): Resumable<JsValue[]> {
    const values: JsValue[] = [];
    for (const node of nodes ?? []) {
      if (!ts.isSpreadElement(node)) values.push(yield* evaluate(node, scope));
      else values.push(...iterate(heap, yield* evaluate(node.expression, scope)));
    }
    return values;
  };

  const evaluateLink = function* (
    node: ts.Expression,
    scope: Scope,
  ): Resumable<Reference | undefined> {
    if (!isStopping(node)) return evaluator.evaluateLink(node, scope);
    if (ts.isParenthesizedExpression(node)) {
      return (
        (yield* evaluateLink(node.expression, scope)) ?? { value: undefined, receiver: undefined }
      );
    }
    if (ts.isNonNullExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      return yield* evaluateLink(node.expression, scope);
    }
    if (
      !ts.isPropertyAccessExpression(node) &&
      !ts.isElementAccessExpression(node) &&
      !ts.isCallExpression(node)
    ) {
      return { value: yield* evaluate(node, scope), receiver: undefined };
    }
    if (node.expression.kind === Kind.SuperKeyword) throw heap.refuse(node.getText());
    const object = yield* evaluateLink(node.expression, scope);
    if (object === undefined) return undefined;
    if (
      node.questionDotToken !== undefined &&
      (object.value === undefined || object.value === null)
    ) {
      return undefined;
    }
    if (ts.isCallExpression(node)) {
      const args = yield* evaluateArguments(node.arguments, scope);
      heap.node = node;
      return { value: heap.call(object.value, object.receiver, args), receiver: undefined };
    }
    const key = yield* evaluateKey(node, scope);
    heap.node = node;
    return { value: evaluator.read(object.value, key), receiver: object.value };
  };

  const evaluateTarget = function* (node: ts.Expression, scope: Scope): Resumable<Target> {
    const target = skipCasts(node);
    if (ts.isIdentifier(target)) {
      return {
        read: () => evaluator.evaluate(target, scope),
        write: (value) => evaluator.assign(target, value, scope),
      };
    }
    if (
      (!ts.isPropertyAccessExpression(target) && !ts.isElementAccessExpression(target)) ||
      target.expression.kind === Kind.SuperKeyword
    ) {
      throw heap.refuse(`a write to ${target.getText()} in code that awaits or yields`);
    }
    const object = yield* evaluate(target.expression, scope);
    const key = yield* evaluateKey(target, scope);
    return {
      read: () => {
        heap.node = target;
        return evaluator.read(object, key);
      },
      write: (value) => {
        heap.node = target;
        evaluator.write(object, key, value, scope);
      },
    };
  };

  const evaluateBinary = function* (node: ts.BinaryExpression, scope: Scope): Resumable<JsValue> {
    const kind = node.operatorToken.kind;
    const left = skipCasts(node.left);
    if (kind === Kind.EqualsToken) {
      if (ts.isArrayLiteralExpression(left) || ts.isObjectLiteralExpression(left)) {
        if (isStopping(left)) throw heap.refuse(`a write to ${left.getText()}`);
        const value = yield* evaluate(node.right, scope);
        evaluator.destructure(left, value, scope, (target, part) =>
          evaluator.assign(target, part, scope),
        );
        return value;
      }
      const target = yield* evaluateTarget(left, scope);
      const value = ts.isIdentifier(left)
        ? yield* evaluateNamed(node.right, left.text, scope)
        : yield* evaluate(node.right, scope);
      target.write(value);
      return value;
    }
    if (kind === Kind.CommaToken) {
      yield* evaluate(node.left, scope);
      return yield* evaluate(node.right, scope);
    }
    const compound = evaluator.getCompound(kind);
    const target = compound === undefined ? undefined : yield* evaluateTarget(left, scope);
    const before = target === undefined ? yield* evaluate(node.left, scope) : target.read();
    const operator = compound ?? kind;
    if (evaluator.isLogical(operator)) {
      let isRightRead = false;
      const known = evaluator.evaluateLogical(operator, before, () => {
        isRightRead = true;
        return undefined;
      });
      if (!isRightRead) return known;
      const value = ts.isIdentifier(left)
        ? yield* evaluateNamed(node.right, target === undefined ? "" : left.text, scope)
        : yield* evaluate(node.right, scope);
      target?.write(value);
      return value;
    }
    const right = yield* evaluate(node.right, scope);
    heap.node = node;
    const result = evaluator.applyBinary(operator, before, right);
    target?.write(result);
    return result;
  };

  const evaluateObject = function* (
    node: ts.ObjectLiteralExpression,
    scope: Scope,
  ): Resumable<JsValue> {
    const object = heap.createPlain();
    for (const property of node.properties) {
      if (!isStopping(property)) evaluator.addProperty(object, property, scope);
      else if (ts.isSpreadAssignment(property)) {
        evaluator.addSpread(object, yield* evaluate(property.expression, scope));
      } else if (ts.isPropertyAssignment(property)) {
        const name = property.name;
        const key =
          ts.isComputedPropertyName(name) && isStopping(name)
            ? heap.toKey(yield* evaluate(name.expression, scope))
            : evaluator.readPropertyName(name, scope);
        const value = yield* evaluateNamed(property.initializer, String(key), scope);
        evaluator.addValue(object, property, key, value);
      } else throw heap.refuse(property.getText());
    }
    return object;
  };

  const evaluateArray = function* (
    node: ts.ArrayLiteralExpression,
    scope: Scope,
  ): Resumable<JsValue> {
    if (node.elements.some(ts.isOmittedExpression)) throw heap.refuse(node.getText());
    return heap.createArray(yield* evaluateArguments(node.elements, scope));
  };

  const evaluateNamed = function* (
    node: ts.Expression,
    name: string,
    scope: Scope,
  ): Resumable<JsValue> {
    return isStopping(node)
      ? yield* evaluate(node, scope)
      : evaluator.evaluateNamed(node, name, scope);
  };

  const evaluate = function* (outer: ts.Expression, scope: Scope): Resumable<JsValue> {
    if (!isStopping(outer)) return evaluator.evaluate(outer, scope);
    const node = skipCasts(outer);
    heap.node = node;
    if (ts.isAwaitExpression(node)) {
      return yield* stop("await", yield* evaluate(node.expression, scope), node);
    }
    if (ts.isYieldExpression(node)) {
      const value =
        node.expression === undefined ? undefined : yield* evaluate(node.expression, scope);
      return node.asteriskToken === undefined
        ? yield* stop("yield", value, node)
        : yield* delegate(value, node);
    }
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isCallExpression(node)
    ) {
      return (yield* evaluateLink(node, scope))?.value;
    }
    if (ts.isBinaryExpression(node)) return yield* evaluateBinary(node, scope);
    if (ts.isConditionalExpression(node)) {
      return evaluator.isTruthy(yield* evaluate(node.condition, scope))
        ? yield* evaluate(node.whenTrue, scope)
        : yield* evaluate(node.whenFalse, scope);
    }
    if (
      ts.isPrefixUnaryExpression(node) &&
      node.operator !== Kind.PlusPlusToken &&
      node.operator !== Kind.MinusMinusToken
    ) {
      const value = yield* evaluate(node.operand, scope);
      heap.node = node;
      return evaluator.applyUnary(node.operator, value);
    }
    if (ts.isTypeOfExpression(node)) return getTypeName(yield* evaluate(node.expression, scope));
    if (ts.isVoidExpression(node)) {
      yield* evaluate(node.expression, scope);
      return undefined;
    }
    if (ts.isObjectLiteralExpression(node)) return yield* evaluateObject(node, scope);
    if (ts.isArrayLiteralExpression(node)) return yield* evaluateArray(node, scope);
    if (ts.isTemplateExpression(node)) {
      let text: JsValue = node.head.text;
      for (const span of node.templateSpans) {
        text = evaluator.addSpan(text, span, yield* evaluate(span.expression, scope));
      }
      return text;
    }
    if (ts.isNewExpression(node)) {
      const callee = yield* evaluate(node.expression, scope);
      const args = yield* evaluateArguments(node.arguments, scope);
      heap.node = node;
      return heap.construct(callee, args);
    }
    throw heap.refuse(`${node.getText()}: await or yield in a statement of its own`);
  };

  const executeList = function* (
    list: ts.VariableDeclarationList,
    scope: Scope,
    write: Assign,
  ): Resumable<void> {
    for (const declaration of list.declarations) {
      const initializer = declaration.initializer;
      if (initializer === undefined || !isStopping(initializer)) {
        evaluator.executeDeclaration(declaration, scope, write);
        continue;
      }
      const value = yield* evaluate(initializer, scope);
      heap.node = declaration;
      evaluator.destructure(declaration.name, value, scope, write);
    }
  };

  const executeVariables = function* (
    list: ts.VariableDeclarationList,
    scope: Scope,
  ): Resumable<void> {
    if ((list.flags & ts.NodeFlags.Using) !== 0) throw heap.refuse("a using declaration");
    yield* executeList(list, scope, evaluator.createWriter(list, scope));
  };

  const runLoop = function* (
    body: ts.Statement,
    labels: readonly string[],
    getScope: () => Resumable<Scope | undefined>,
  ): Resumable<Completion | undefined> {
    for (;;) {
      const scope = yield* getScope();
      if (scope === undefined) return undefined;
      const completion = yield* execute(body, scope);
      if (completion === undefined) continue;
      if (!evaluator.isOwnExit(completion, labels)) return completion;
      if (completion.kind === "break") return undefined;
    }
  };

  const executeFor = function* (
    node: ts.ForStatement,
    outer: Scope,
    labels: readonly string[],
  ): Resumable<Completion | undefined> {
    const initializer = node.initializer;
    let scope = evaluator.createScope(outer);
    if (initializer !== undefined) {
      if (ts.isVariableDeclarationList(initializer)) {
        evaluator.declareLexical(initializer, scope);
        yield* executeVariables(initializer, scope);
      } else yield* evaluate(initializer, scope);
    }
    let isFirst = true;
    return yield* runLoop(node.statement, labels, function* () {
      scope = evaluator.copyScope(scope, outer);
      if (!isFirst && node.incrementor !== undefined) yield* evaluate(node.incrementor, scope);
      isFirst = false;
      return node.condition === undefined ||
        evaluator.isTruthy(yield* evaluate(node.condition, scope))
        ? scope
        : undefined;
    });
  };

  const executeForEach = function* (
    node: ts.ForInStatement | ts.ForOfStatement,
    outer: Scope,
    labels: readonly string[],
  ): Resumable<Completion | undefined> {
    if (ts.isForOfStatement(node) && node.awaitModifier !== undefined) {
      throw heap.refuse("for await");
    }
    if (isStopping(node.initializer)) throw heap.refuse(node.initializer.getText());
    const source = yield* evaluate(node.expression, outer);
    const values = evaluator.listValues(node, source);
    try {
      return yield* runLoop(node.statement, labels, function* () {
        const next = values.next();
        return next.done === true ? undefined : evaluator.bindElement(node, outer, next.value);
      });
    } finally {
      values.return?.();
    }
  };

  const executeSwitch = function* (
    node: ts.SwitchStatement,
    outer: Scope,
    labels: readonly string[],
  ): Resumable<Completion | undefined> {
    if (
      node.caseBlock.clauses.some(
        (clause) => ts.isCaseClause(clause) && isStopping(clause.expression),
      )
    ) {
      throw heap.refuse("a case that awaits or yields");
    }
    const value = yield* evaluate(node.expression, outer);
    const chosen = evaluator.chooseClauses(node, value, outer);
    for (const clause of chosen.clauses) {
      const completion = yield* executeAll(clause.statements, chosen.scope);
      if (completion === undefined) continue;
      return completion.kind === "break" && evaluator.isOwnExit(completion, labels)
        ? undefined
        : completion;
    }
    return undefined;
  };

  const executeTry = function* (
    node: ts.TryStatement,
    scope: Scope,
  ): Resumable<Completion | undefined> {
    const runBlock = function* (): Resumable<Completion | undefined> {
      if (node.catchClause === undefined) return yield* execute(node.tryBlock, scope);
      let thrown: Thrown;
      try {
        return yield* execute(node.tryBlock, scope);
      } catch (error) {
        if (!(error instanceof Thrown)) throw error;
        thrown = error;
      }
      return yield* execute(
        node.catchClause.block,
        evaluator.openCatch(node.catchClause, thrown, scope),
      );
    };
    if (node.finallyBlock === undefined) return yield* runBlock();
    let completion: Completion | undefined;
    try {
      completion = yield* runBlock();
    } catch (error) {
      if (!(error instanceof Thrown || error instanceof Returned)) throw error;
      const replaced = yield* execute(node.finallyBlock, scope);
      if (replaced !== undefined) return replaced;
      throw error;
    }
    return (yield* execute(node.finallyBlock, scope)) ?? completion;
  };

  const execute = function* (
    node: ts.Statement,
    scope: Scope,
    labels: readonly string[] = [],
  ): Resumable<Completion | undefined> {
    if (!isStopping(node)) return evaluator.execute(node, scope, labels);
    heap.node = node;
    if (ts.isExpressionStatement(node)) {
      yield* evaluate(node.expression, scope);
      return undefined;
    }
    if (ts.isVariableStatement(node)) {
      yield* executeVariables(node.declarationList, scope);
      return undefined;
    }
    if (ts.isReturnStatement(node)) {
      return { kind: "return", value: yield* evaluate(getPresent(node.expression), scope) };
    }
    if (ts.isIfStatement(node)) {
      if (evaluator.isTruthy(yield* evaluate(node.expression, scope))) {
        return yield* execute(node.thenStatement, scope);
      }
      return node.elseStatement === undefined
        ? undefined
        : yield* execute(node.elseStatement, scope);
    }
    if (ts.isBlock(node)) {
      const inner = evaluator.createScope(scope);
      evaluator.declareStatements(node.statements, inner);
      return yield* executeAll(node.statements, inner);
    }
    if (ts.isThrowStatement(node)) {
      throw new Thrown(yield* evaluate(node.expression, scope), node);
    }
    if (ts.isTryStatement(node)) return yield* executeTry(node, scope);
    if (ts.isForStatement(node)) return yield* executeFor(node, scope, labels);
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      return yield* executeForEach(node, scope, labels);
    }
    if (ts.isWhileStatement(node)) {
      return yield* runLoop(node.statement, labels, function* () {
        return evaluator.isTruthy(yield* evaluate(node.expression, scope)) ? scope : undefined;
      });
    }
    if (ts.isDoStatement(node)) {
      let isFirst = true;
      return yield* runLoop(node.statement, labels, function* () {
        const isRunning = isFirst || evaluator.isTruthy(yield* evaluate(node.expression, scope));
        isFirst = false;
        return isRunning ? scope : undefined;
      });
    }
    if (ts.isSwitchStatement(node)) return yield* executeSwitch(node, scope, labels);
    if (ts.isLabeledStatement(node)) {
      const completion = yield* execute(node.statement, scope, [...labels, node.label.text]);
      return completion?.kind === "break" && completion.label === node.label.text
        ? undefined
        : completion;
    }
    throw heap.refuse(`await or yield in ${node.getText().split("\n")[0]}`);
  };

  const executeAll = function* (
    statements: readonly ts.Statement[],
    scope: Scope,
  ): Resumable<Completion | undefined> {
    for (const statement of statements) {
      const completion = yield* execute(statement, scope);
      if (completion !== undefined) return completion;
    }
    return undefined;
  };

  /** Runs a function's body in the scope that its call opened. */
  const runBody = function* (body: ts.ConciseBody, scope: Scope): Resumable<JsValue> {
    if (!ts.isBlock(body)) return yield* evaluate(body, scope);
    try {
      const completion = yield* executeAll(body.statements, scope);
      return completion?.kind === "return" ? completion.value : undefined;
    } catch (error) {
      if (error instanceof Returned) return error.value;
      throw error;
    }
  };

  return { runBody };
};
