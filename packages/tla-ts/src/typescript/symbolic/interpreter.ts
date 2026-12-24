import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { getBoundNames, hasModifier, skipCasts } from "../context";
import {
  getArithmetic,
  getRelation,
  getTruth,
  negate,
  type ArithmeticOperator,
  type Relation,
} from "./arithmetic";
import type { createGlobals } from "./builtins";
import { Thrown, type Binding, type Heap } from "./heap";
import { iterate } from "./iteration";
import {
  createDataProperty,
  getIntegerTerm,
  getOrderedKeys,
  isPrimitive,
  JsObject,
  Quotient,
  Symbolic,
  type JsValue,
  type Key,
} from "./values";

const Kind = ts.SyntaxKind;

type Completion =
  | { kind: "return"; value: JsValue }
  | { kind: "break" | "continue"; label: string | undefined };

interface Frame {
  receiver: JsValue;
  /** Whether a derived class's constructor has yet to call super. */
  isUnbound: boolean;
  callee: JsObject | undefined;
  newTarget: JsObject | undefined;
  /** The object that holds the method, from whose prototype super reads. */
  home: JsObject | undefined;
  /** The arguments object, or undefined outside a function. */
  args: JsValue;
}

export interface Scope {
  parent: Scope | undefined;
  frame: Frame;
  bindings: Map<string, Binding>;
}

type Assign = (target: ts.Node, value: JsValue) => void;

type FunctionLike =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration
  | ts.AccessorDeclaration
  | ts.ConstructorDeclaration;

interface FunctionOptions {
  name: string;
  home: JsObject | undefined;
}

interface Reference {
  value: JsValue;
  receiver: JsValue;
}

interface ClassParts {
  fields: readonly { key: Key; node: ts.PropertyDeclaration }[];
  scope: Scope;
  home: JsObject;
}

const OPERATORS = new Map<ts.SyntaxKind, ArithmeticOperator>([
  [Kind.PlusToken, "+"],
  [Kind.MinusToken, "-"],
  [Kind.AsteriskToken, "*"],
  [Kind.SlashToken, "/"],
  [Kind.PercentToken, "%"],
]);

const RELATIONS = new Map<ts.SyntaxKind, Relation>([
  [Kind.LessThanToken, "<"],
  [Kind.LessThanEqualsToken, "<="],
  [Kind.GreaterThanToken, ">"],
  [Kind.GreaterThanEqualsToken, ">="],
]);

const COMPOUND = new Map<ts.SyntaxKind, ts.SyntaxKind>([
  [Kind.PlusEqualsToken, Kind.PlusToken],
  [Kind.MinusEqualsToken, Kind.MinusToken],
  [Kind.AsteriskEqualsToken, Kind.AsteriskToken],
  [Kind.SlashEqualsToken, Kind.SlashToken],
  [Kind.PercentEqualsToken, Kind.PercentToken],
  [Kind.AsteriskAsteriskEqualsToken, Kind.AsteriskAsteriskToken],
  [Kind.AmpersandEqualsToken, Kind.AmpersandToken],
  [Kind.BarEqualsToken, Kind.BarToken],
  [Kind.CaretEqualsToken, Kind.CaretToken],
  [Kind.LessThanLessThanEqualsToken, Kind.LessThanLessThanToken],
  [Kind.GreaterThanGreaterThanEqualsToken, Kind.GreaterThanGreaterThanToken],
  [Kind.GreaterThanGreaterThanGreaterThanEqualsToken, Kind.GreaterThanGreaterThanGreaterThanToken],
  [Kind.AmpersandAmpersandEqualsToken, Kind.AmpersandAmpersandToken],
  [Kind.BarBarEqualsToken, Kind.BarBarToken],
  [Kind.QuestionQuestionEqualsToken, Kind.QuestionQuestionToken],
]);

type NumericOperation = (left: number, right: number) => number;

const NUMERIC = new Map<ts.SyntaxKind, NumericOperation>([
  [Kind.MinusToken, (left, right) => left - right],
  [Kind.AsteriskToken, (left, right) => left * right],
  [Kind.SlashToken, (left, right) => left / right],
  [Kind.PercentToken, (left, right) => left % right],
  [Kind.AsteriskAsteriskToken, (left, right) => left ** right],
  [Kind.AmpersandToken, (left, right) => left & right],
  [Kind.BarToken, (left, right) => left | right],
  [Kind.CaretToken, (left, right) => left ^ right],
  [Kind.LessThanLessThanToken, (left, right) => left << right],
  [Kind.GreaterThanGreaterThanToken, (left, right) => left >> right],
  [Kind.GreaterThanGreaterThanGreaterThanToken, (left, right) => left >>> right],
]);

const isText = (value: JsValue) =>
  typeof value === "string" || (value instanceof Symbolic && value.type === "string");

const COERCED: ReadonlySet<string> = new Set(["string", "number", "boolean"]);

const isNullish = (value: JsValue) => value === undefined || value === null;

const isErased = (node: ts.Node) =>
  ts.isInterfaceDeclaration(node) ||
  ts.isTypeAliasDeclaration(node) ||
  hasModifier(node, Kind.DeclareKeyword) ||
  (ts.isFunctionDeclaration(node) && node.body === undefined);

const isLexical = (list: ts.VariableDeclarationList) =>
  (list.flags & ts.NodeFlags.BlockScoped) !== 0;

const findVariables = (node: ts.Node, names: Set<string>) => {
  if (ts.isFunctionLike(node) || ts.isClassLike(node) || ts.isExpression(node)) return;
  if (ts.isVariableDeclarationList(node) && !isLexical(node)) {
    for (const declaration of node.declarations) {
      for (const name of getBoundNames(declaration.name)) names.add(name.text);
    }
  }
  ts.forEachChild(node, (child) => findVariables(child, names));
};

const getParameters = (node: FunctionLike) =>
  node.parameters.filter(
    (parameter) => !(ts.isIdentifier(parameter.name) && parameter.name.text === "this"),
  );

/** Runs a program's code over a heap, whose values may depend on the state. */
export const createInterpreter = (heap: Heap, realm: ReturnType<typeof createGlobals>) => {
  const globals = realm.globals;
  const classes = new Map<JsObject, ClassParts>();

  const createScope = (parent: Scope | undefined, frame = parent?.frame): Scope => ({
    parent,
    frame: getPresent(frame),
    bindings: new Map(),
  });

  const declare = (scope: Scope, name: string, isConstant: boolean) => {
    const binding = heap.createBinding(name, isConstant);
    scope.bindings.set(name, binding);
    return binding;
  };

  const initialize = (scope: Scope, name: string, value: JsValue) => {
    const binding = getPresent(scope.bindings.get(name));
    heap.setBinding(binding, value);
    binding.isInitialized = true;
  };

  const find = (scope: Scope, name: string): Binding | undefined => {
    for (let inner: Scope | undefined = scope; inner !== undefined; inner = inner.parent) {
      const binding = inner.bindings.get(name);
      if (binding !== undefined) return binding;
    }
    return undefined;
  };

  const readBinding = (binding: Binding) => {
    if (binding.isInitialized) return binding.value;
    throw heap.createError(
      "ReferenceError",
      `Cannot access '${binding.name}' before initialization`,
    );
  };

  const readName = (node: ts.Identifier, scope: Scope): JsValue => {
    const binding = find(scope, node.text);
    if (binding !== undefined) return readBinding(binding);
    if (heap.getOwn(globals, node.text) !== undefined) return heap.get(globals, node.text);
    if (node.text === "arguments" && scope.frame.args !== undefined) return scope.frame.args;
    throw heap.createError("ReferenceError", `${node.text} is not defined`);
  };

  const writeName = (node: ts.Identifier, value: JsValue, scope: Scope) => {
    const binding = find(scope, node.text);
    if (binding === undefined) {
      throw heap.createError("ReferenceError", `${node.text} is not defined`);
    }
    readBinding(binding);
    if (binding.isConstant) {
      throw heap.createError("TypeError", "Assignment to constant variable.");
    }
    heap.setBinding(binding, value);
  };

  const isTruthy = (value: JsValue) => heap.test(getTruth(value));

  const getReceiver = (scope: Scope) => {
    if (scope.frame.isUnbound) {
      throw heap.createError("ReferenceError", "Must call super constructor before using 'this'");
    }
    return scope.frame.receiver;
  };

  const readPropertyName = (name: ts.PropertyName, scope: Scope): Key => {
    if (ts.isComputedPropertyName(name)) return heap.toKey(evaluate(name.expression, scope));
    if (ts.isPrivateIdentifier(name)) throw heap.refuse(`the private field ${name.text}`);
    return ts.isNumericLiteral(name) ? String(Number(name.text)) : name.text;
  };

  const getRest = (value: JsValue, used: readonly Key[]) => {
    if (!(value instanceof JsObject)) throw heap.refuse("the rest of a value that isn't an object");
    return heap.createPlain(
      heap
        .getKeys(value)
        .flatMap((key): [Key, JsValue][] =>
          used.includes(key) || heap.getOwn(value, key)?.isEnumerable !== true
            ? []
            : [[key, heap.get(value, key)]],
        ),
    );
  };

  const applyDefault = (value: JsValue, initializer: ts.Expression | undefined, scope: Scope) =>
    value === undefined && initializer !== undefined ? evaluate(initializer, scope) : value;

  const requireDefined = (value: JsValue) => {
    if (isNullish(value)) {
      throw heap.createError("TypeError", `Cannot destructure '${String(value)}'`);
    }
  };

  const destructure = (pattern: ts.Node, value: JsValue, scope: Scope, assign: Assign) => {
    if (ts.isObjectBindingPattern(pattern)) {
      requireDefined(value);
      const used: Key[] = [];
      for (const element of pattern.elements) {
        if (element.dotDotDotToken !== undefined) {
          destructure(element.name, getRest(value, used), scope, assign);
          continue;
        }
        const name = element.propertyName ?? element.name;
        const key =
          ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)
            ? undefined
            : readPropertyName(name, scope);
        if (key === undefined) continue;
        used.push(key);
        const part = applyDefault(heap.get(value, key), element.initializer, scope);
        destructure(element.name, part, scope, assign);
      }
      return;
    }
    if (ts.isObjectLiteralExpression(pattern)) {
      requireDefined(value);
      const used: Key[] = [];
      for (const property of pattern.properties) {
        if (ts.isSpreadAssignment(property)) {
          destructure(property.expression, getRest(value, used), scope, assign);
        } else if (ts.isShorthandPropertyAssignment(property)) {
          used.push(property.name.text);
          const part = heap.get(value, property.name.text);
          assign(property.name, applyDefault(part, property.objectAssignmentInitializer, scope));
        } else if (ts.isPropertyAssignment(property)) {
          const key = readPropertyName(property.name, scope);
          used.push(key);
          destructure(property.initializer, heap.get(value, key), scope, assign);
        }
      }
      return;
    }
    if (ts.isArrayBindingPattern(pattern) || ts.isArrayLiteralExpression(pattern)) {
      const values = iterate(heap, value);
      try {
        for (const element of pattern.elements) {
          if (ts.isBindingElement(element) ? element.dotDotDotToken : ts.isSpreadElement(element)) {
            const target = ts.isBindingElement(element)
              ? element.name
              : ts.isSpreadElement(element)
                ? element.expression
                : element;
            destructure(target, heap.createArray([...values]), scope, assign);
            break;
          }
          const next = values.next();
          const part = next.done === true ? undefined : next.value;
          if (ts.isOmittedExpression(element)) continue;
          if (ts.isBindingElement(element)) {
            destructure(
              element.name,
              applyDefault(part, element.initializer, scope),
              scope,
              assign,
            );
          } else destructure(element, part, scope, assign);
        }
      } finally {
        values.return();
      }
      return;
    }
    if (ts.isBinaryExpression(pattern) && pattern.operatorToken.kind === Kind.EqualsToken) {
      destructure(pattern.left, applyDefault(value, pattern.right, scope), scope, assign);
      return;
    }
    assign(pattern, value);
  };

  const createInitializer =
    (scope: Scope): Assign =>
    (target, value) => {
      if (ts.isIdentifier(target)) initialize(scope, target.text, value);
    };

  const declareStatements = (statements: readonly ts.Statement[], scope: Scope) => {
    for (const statement of statements) {
      if (isErased(statement)) continue;
      if (ts.isVariableStatement(statement) && isLexical(statement.declarationList)) {
        declareList(statement.declarationList, scope);
      } else if (ts.isClassDeclaration(statement)) {
        declare(scope, statement.name?.text ?? "default", false);
      } else if (ts.isFunctionDeclaration(statement)) {
        const name = statement.name?.text ?? "default";
        declare(scope, name, false);
        initialize(scope, name, createFunction(statement, scope, { name, home: undefined }));
      }
    }
  };

  const declareList = (list: ts.VariableDeclarationList, scope: Scope) => {
    const isConstant = (list.flags & ts.NodeFlags.Const) !== 0;
    for (const declaration of list.declarations) {
      for (const name of getBoundNames(declaration.name)) declare(scope, name.text, isConstant);
    }
  };

  const declareVariables = (node: ts.Node, scope: Scope) => {
    const names = new Set<string>();
    ts.forEachChild(node, (child) => findVariables(child, names));
    for (const name of names) {
      if (scope.bindings.has(name)) continue;
      declare(scope, name, false);
      initialize(scope, name, undefined);
    }
  };

  const runFunction = (
    node: FunctionLike,
    closure: Scope,
    frame: Frame,
    args: readonly JsValue[],
  ): JsValue => {
    const body = getPresent(node.body);
    const scope = createScope(closure, frame);
    const initializeName = createInitializer(scope);
    const parameters = getParameters(node);
    for (const parameter of parameters) {
      for (const name of getBoundNames(parameter.name)) declare(scope, name.text, false);
    }
    for (const [index, parameter] of parameters.entries()) {
      if (ts.isParameterPropertyDeclaration(parameter, node)) {
        throw heap.refuse(`the parameter property ${parameter.getText()}: declare a field`);
      }
      const value =
        parameter.dotDotDotToken === undefined
          ? applyDefault(args[index], parameter.initializer, scope)
          : heap.createArray(args.slice(index));
      destructure(parameter.name, value, scope, initializeName);
    }
    if (!ts.isBlock(body)) return evaluate(body, scope);
    declareVariables(body, scope);
    declareStatements(body.statements, scope);
    const completion = executeAll(body.statements, scope);
    return completion?.kind === "return" ? completion.value : undefined;
  };

  const createFunction = (node: FunctionLike, scope: Scope, options: FunctionOptions): JsObject => {
    const isArrow = ts.isArrowFunction(node);
    const parameters = getParameters(node);
    const optional = parameters.findIndex(
      (parameter) => parameter.initializer !== undefined || parameter.dotDotDotToken !== undefined,
    );
    const isSuspending =
      hasModifier(node, Kind.AsyncKeyword) ||
      (!isArrow && "asteriskToken" in node && node.asteriskToken !== undefined);
    const isConstructor =
      !isSuspending && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node));
    const created = heap.createFunction(
      options.name,
      optional === -1 ? parameters.length : optional,
      (receiver, args, newTarget) => {
        if (isSuspending)
          throw heap.refuse(`a call of ${options.name || "a function"}, which suspends`);
        if (isArrow) return runFunction(node, scope, scope.frame, args);
        const made = newTarget === undefined ? receiver : createInstance(newTarget);
        const frame: Frame = {
          receiver: made,
          isUnbound: false,
          callee: created,
          newTarget,
          home: options.home,
          args: realm.createArguments(args),
        };
        const result = runFunction(node, scope, frame, args);
        return newTarget !== undefined && !(result instanceof JsObject) ? made : result;
      },
    );
    if (!isConstructor) return created;
    created.isConstructor = true;
    const prototype = heap.createPlain();
    heap.defineHidden(prototype, "constructor", created);
    created.properties.set("prototype", {
      ...createDataProperty(prototype),
      isEnumerable: false,
      isConfigurable: false,
    });
    return created;
  };

  const createInstance = (newTarget: JsObject) => {
    const prototype = heap.get(newTarget, "prototype");
    return heap.createObject(
      "Object",
      prototype instanceof JsObject ? prototype : heap.getPrototype("Object"),
    );
  };

  const defineMember = (
    object: JsObject,
    member: ts.MethodDeclaration | ts.AccessorDeclaration,
    scope: Scope,
    isEnumerable: boolean,
  ) => {
    const key = readPropertyName(member.name, scope);
    const name = typeof key === "symbol" ? `[${key.description ?? ""}]` : key;
    const method = createFunction(member, scope, { name, home: object });
    if (ts.isMethodDeclaration(member)) {
      heap.define(object, key, { ...createDataProperty(method), isEnumerable });
      return;
    }
    const known = object.properties.get(key);
    const old = known?.kind === "accessor" ? known : undefined;
    heap.define(object, key, {
      kind: "accessor",
      get: ts.isGetAccessor(member) ? method : old?.get,
      set: ts.isSetAccessor(member) ? method : old?.set,
      isEnumerable,
      isConfigurable: true,
    });
  };

  const initializeFields = (parts: ClassParts, receiver: JsValue) => {
    if (!(receiver instanceof JsObject)) return;
    const scope = createScope(parts.scope, {
      receiver,
      isUnbound: false,
      callee: undefined,
      newTarget: undefined,
      home: parts.home,
      args: undefined,
    });
    for (const field of parts.fields) {
      const initializer = field.node.initializer;
      const value =
        initializer === undefined
          ? undefined
          : evaluateNamed(initializer, String(field.key), scope);
      heap.define(receiver, field.key, createDataProperty(value));
    }
  };

  const createClass = (node: ts.ClassLikeDeclaration, name: string, outer: Scope): JsObject => {
    const refused = [node, ...node.members].find(
      (part) =>
        hasModifier(part, Kind.AccessorKeyword) ||
        (ts.canHaveDecorators(part) && ts.getDecorators(part) !== undefined),
    );
    if (refused !== undefined) throw heap.refuse("a decorator or an accessor field of a class");
    const scope = createScope(outer);
    if (node.name !== undefined) declare(scope, node.name.text, true);
    const heritage = node.heritageClauses?.find((clause) => clause.token === Kind.ExtendsKeyword);
    const parent =
      heritage === undefined ? undefined : evaluate(heritage.types[0].expression, scope);
    if (parent !== undefined && parent !== null && !(parent instanceof JsObject)) {
      throw heap.createError("TypeError", "Class extends value is not a constructor or null");
    }
    const parentPrototype = parent instanceof JsObject ? heap.get(parent, "prototype") : parent;
    const prototype = heap.createObject(
      "Object",
      parentPrototype === undefined
        ? heap.getPrototype("Object")
        : parentPrototype instanceof JsObject
          ? parentPrototype
          : null,
    );
    const declared = node.members.find(
      (member) => ts.isConstructorDeclaration(member) && member.body !== undefined,
    );
    const isDerived = parent instanceof JsObject;
    const created = heap.createFunction(
      name,
      declared !== undefined && ts.isConstructorDeclaration(declared)
        ? declared.parameters.length
        : 0,
      (_receiver, args, newTarget) => {
        if (newTarget === undefined) {
          throw heap.createError(
            "TypeError",
            `Class constructor ${name} cannot be invoked without 'new'`,
          );
        }
        const parts = getPresent(classes.get(created));
        if (declared === undefined || !ts.isConstructorDeclaration(declared)) {
          const made = isDerived
            ? heap.construct(created.prototype, args, newTarget)
            : createInstance(newTarget);
          initializeFields(parts, made);
          return made;
        }
        const frame: Frame = {
          receiver: isDerived ? undefined : createInstance(newTarget),
          isUnbound: isDerived,
          callee: created,
          newTarget,
          home: prototype,
          args: realm.createArguments(args),
        };
        if (!isDerived) initializeFields(parts, frame.receiver);
        const result = runFunction(declared, scope, frame, args);
        if (result instanceof JsObject) return result;
        return getReceiver({ parent: undefined, frame, bindings: new Map() });
      },
    );
    created.isConstructor = true;
    if (isDerived) created.prototype = parent;
    created.properties.set("prototype", {
      ...createDataProperty(prototype),
      isWritable: false,
      isEnumerable: false,
      isConfigurable: false,
    });
    heap.defineHidden(prototype, "constructor", created);
    const fields: { key: Key; node: ts.PropertyDeclaration }[] = [];
    const statics: ((inner: Scope) => void)[] = [];
    for (const member of node.members) {
      const isStatic = hasModifier(member, Kind.StaticKeyword);
      if (ts.isMethodDeclaration(member) || ts.isAccessor(member)) {
        if (member.body === undefined) continue;
        defineMember(isStatic ? created : prototype, member, scope, false);
      } else if (ts.isPropertyDeclaration(member)) {
        if (hasModifier(member, Kind.DeclareKeyword)) continue;
        const key = readPropertyName(member.name, scope);
        if (!isStatic) fields.push({ key, node: member });
        else {
          statics.push((inner) =>
            heap.define(
              created,
              key,
              createDataProperty(applyDefault(undefined, member.initializer, inner)),
            ),
          );
        }
      } else if (ts.isClassStaticBlockDeclaration(member)) {
        statics.push((inner) => {
          const blockScope = createScope(inner);
          declareVariables(member.body, blockScope);
          declareStatements(member.body.statements, blockScope);
          executeAll(member.body.statements, blockScope);
        });
      }
    }
    classes.set(created, { fields, scope, home: prototype });
    if (node.name !== undefined) initialize(scope, node.name.text, created);
    const staticScope = createScope(scope, {
      receiver: created,
      isUnbound: false,
      callee: undefined,
      newTarget: undefined,
      home: created,
      args: undefined,
    });
    for (const run of statics) run(staticScope);
    return created;
  };

  const evaluateNamed = (node: ts.Expression, name: string, scope: Scope): JsValue => {
    if (ts.isArrowFunction(node) || (ts.isFunctionExpression(node) && node.name === undefined)) {
      return createFunction(node, scope, { name, home: undefined });
    }
    return ts.isClassExpression(node) && node.name === undefined
      ? createClass(node, name, scope)
      : evaluate(node, scope);
  };

  const evaluateArguments = (
    nodes: readonly ts.Expression[] | undefined,
    scope: Scope,
  ): JsValue[] =>
    (nodes ?? []).flatMap((node) =>
      ts.isSpreadElement(node)
        ? [...iterate(heap, evaluate(node.expression, scope))]
        : [evaluate(node, scope)],
    );

  const equalsLoosely = (left: JsValue, right: JsValue): JsValue => {
    if (isNullish(left) || isNullish(right)) return isNullish(left) && isNullish(right);
    if (left instanceof JsObject && right instanceof JsObject) return heap.equals(left, right);
    const leftPrimitive = heap.toPrimitive(left, "default");
    const rightPrimitive = heap.toPrimitive(right, "default");
    const getType = (value: JsValue) => (value instanceof Symbolic ? value.type : typeof value);
    if (getType(leftPrimitive) !== getType(rightPrimitive)) {
      if (COERCED.has(typeof leftPrimitive) && COERCED.has(typeof rightPrimitive)) {
        return Number(leftPrimitive) === Number(rightPrimitive);
      }
      throw heap.refuse("== of values of two types: compare them with ===");
    }
    return heap.equals(leftPrimitive, rightPrimitive);
  };

  const applyBinary = (kind: ts.SyntaxKind, left: JsValue, right: JsValue): JsValue => {
    if (kind === Kind.EqualsEqualsEqualsToken) return heap.equals(left, right);
    if (kind === Kind.ExclamationEqualsEqualsToken) return negate(heap.equals(left, right));
    if (kind === Kind.EqualsEqualsToken) return equalsLoosely(left, right);
    if (kind === Kind.ExclamationEqualsToken) return negate(equalsLoosely(left, right));
    if (kind === Kind.InKeyword) {
      if (right instanceof JsObject) return heap.has(right, heap.toKey(left));
      throw heap.createError("TypeError", "Cannot use 'in' operator to search in a primitive");
    }
    if (kind === Kind.InstanceOfKeyword) {
      const method = heap.get(right, Symbol.hasInstance);
      return isTruthy(heap.call(method, right, [left]));
    }
    const hint = kind === Kind.PlusToken ? "default" : "number";
    const first = heap.toPrimitive(left, hint);
    const second = heap.toPrimitive(right, hint);
    const relation = RELATIONS.get(kind);
    if (typeof first === "symbol" || typeof second === "symbol") {
      throw heap.createError("TypeError", "Cannot convert a Symbol value to a number");
    }
    if (relation === undefined && (typeof first === "bigint" || typeof second === "bigint")) {
      throw heap.refuse("arithmetic of BigInts");
    }
    if (isPrimitive(first) && isPrimitive(second)) {
      if (kind === Kind.PlusToken) {
        return typeof first === "string" || typeof second === "string"
          ? heap.toText(first) + heap.toText(second)
          : Number(first) + Number(second);
      }
      if (relation !== undefined) return compare(relation, first, second);
      return getPresent(NUMERIC.get(kind))(Number(first), Number(second));
    }
    if (relation !== undefined) return getRelation(relation, first, second, heap.node);
    const operator = OPERATORS.get(kind);
    if (operator === undefined)
      throw heap.refuse(`${ts.tokenToString(kind)} of a value that depends on the state`);
    if (operator === "+" && (isText(first) || isText(second))) {
      throw heap.refuse("text that depends on the state");
    }
    return operator === "/" && second instanceof Symbolic && isPrimitive(first)
      ? divideBySymbolic(Number(first), realm.toNumber(second))
      : getArithmetic(operator, first, second, heap.node);
  };

  const divideBySymbolic = (dividend: number, divisor: JsValue): JsValue => {
    if (isTruthy(divisor)) {
      const term = getIntegerTerm(dividend);
      if (term === undefined) throw heap.refuse(`a division of ${dividend}`);
      return new Quotient(term, undefined);
    }
    return dividend / (heap.isNegativeZero(divisor) ? -0 : 0);
  };

  const compare = (relation: Relation, left: JsValue, right: JsValue) => {
    const isPlain = typeof left === "string" && typeof right === "string";
    const first = isPlain || typeof left === "bigint" ? left : Number(left);
    const second = isPlain || typeof right === "bigint" ? right : Number(right);
    return relation === "<"
      ? first < second
      : relation === "<="
        ? first <= second
        : relation === ">"
          ? first > second
          : first >= second;
  };

  const readKey = (
    node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
    scope: Scope,
  ): Key => {
    if (ts.isElementAccessExpression(node)) {
      return heap.toKey(evaluate(node.argumentExpression, scope));
    }
    if (ts.isPrivateIdentifier(node.name)) throw heap.refuse(`the private field ${node.name.text}`);
    return node.name.text;
  };

  const evaluateLink = (node: ts.Expression, scope: Scope): Reference | undefined => {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      if (node.expression.kind === Kind.SuperKeyword) {
        const receiver = getReceiver(scope);
        const parent = getPresent(scope.frame.home).prototype;
        return { value: heap.get(parent, readKey(node, scope), receiver), receiver };
      }
      const object = evaluateLink(node.expression, scope);
      if (object === undefined) return undefined;
      if (node.questionDotToken !== undefined && isNullish(object.value)) return undefined;
      const key = readKey(node, scope);
      heap.node = node;
      return { value: heap.get(object.value, key), receiver: object.value };
    }
    if (ts.isCallExpression(node)) {
      if (node.expression.kind === Kind.SuperKeyword) {
        return { value: constructSuper(node, scope), receiver: undefined };
      }
      const callee = evaluateLink(node.expression, scope);
      if (callee === undefined) return undefined;
      if (node.questionDotToken !== undefined && isNullish(callee.value)) return undefined;
      const args = evaluateArguments(node.arguments, scope);
      heap.node = node;
      return { value: heap.call(callee.value, callee.receiver, args), receiver: undefined };
    }
    if (ts.isNonNullExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
      return evaluateLink(node.expression, scope);
    }
    if (ts.isParenthesizedExpression(node)) {
      return evaluateLink(node.expression, scope) ?? { value: undefined, receiver: undefined };
    }
    return { value: evaluate(node, scope), receiver: undefined };
  };

  const constructSuper = (node: ts.CallExpression, scope: Scope) => {
    const frame = scope.frame;
    const callee = getPresent(frame.callee);
    const args = evaluateArguments(node.arguments, scope);
    heap.node = node;
    const made = heap.construct(callee.prototype, args, frame.newTarget);
    if (!frame.isUnbound) {
      throw heap.createError("ReferenceError", "Super constructor may only be called once");
    }
    frame.receiver = made;
    frame.isUnbound = false;
    initializeFields(getPresent(classes.get(callee)), made);
    return made;
  };

  const update = (
    node: ts.Expression,
    scope: Scope,
    write: (value: JsValue) => { value: JsValue } | undefined,
  ) => {
    const target = skipCasts(node);
    if (ts.isIdentifier(target)) {
      const written = write(readName(target, scope));
      if (written !== undefined) writeName(target, written.value, scope);
      return;
    }
    if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
      const object = evaluate(target.expression, scope);
      const key = readKey(target, scope);
      heap.node = target;
      const written = write(heap.get(object, key));
      if (written !== undefined) heap.set(object, key, written.value);
      return;
    }
    throw heap.refuse(`a write to ${target.getText()}`);
  };

  const assign = (node: ts.Node, value: JsValue, scope: Scope) => {
    const target = ts.isExpression(node) ? skipCasts(node) : node;
    if (ts.isIdentifier(target)) writeName(target, value, scope);
    else if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
      const object = evaluate(target.expression, scope);
      const key = readKey(target, scope);
      heap.node = target;
      heap.set(object, key, value);
    } else throw heap.refuse(`a write to ${target.getText()}`);
  };

  const evaluateAssignment = (node: ts.BinaryExpression, scope: Scope): JsValue => {
    const target = skipCasts(node.left);
    if (ts.isArrayLiteralExpression(target) || ts.isObjectLiteralExpression(target)) {
      const value = evaluate(node.right, scope);
      destructure(target, value, scope, (inner, part) => assign(inner, part, scope));
      return value;
    }
    if (ts.isIdentifier(target)) {
      const value = evaluateNamed(node.right, target.text, scope);
      heap.node = node;
      writeName(target, value, scope);
      return value;
    }
    if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
      const object = evaluate(target.expression, scope);
      const key = readKey(target, scope);
      const value = evaluate(node.right, scope);
      heap.node = node;
      heap.set(object, key, value);
      return value;
    }
    const value = evaluate(node.right, scope);
    assign(target, value, scope);
    return value;
  };

  const evaluateLogical = (kind: ts.SyntaxKind, left: JsValue, getRight: () => JsValue): JsValue =>
    kind === Kind.QuestionQuestionToken
      ? isNullish(left)
        ? getRight()
        : left
      : isTruthy(left) === (kind === Kind.AmpersandAmpersandToken)
        ? getRight()
        : left instanceof Symbolic && left.type === "boolean"
          ? kind === Kind.BarBarToken
          : left;

  const isLogical = (kind: ts.SyntaxKind) =>
    kind === Kind.AmpersandAmpersandToken ||
    kind === Kind.BarBarToken ||
    kind === Kind.QuestionQuestionToken;

  const evaluateBinary = (node: ts.BinaryExpression, scope: Scope): JsValue => {
    const kind = node.operatorToken.kind;
    if (kind === Kind.EqualsToken) return evaluateAssignment(node, scope);
    if (kind === Kind.CommaToken) {
      evaluate(node.left, scope);
      return evaluate(node.right, scope);
    }
    if (isLogical(kind)) {
      return evaluateLogical(kind, evaluate(node.left, scope), () => evaluate(node.right, scope));
    }
    const compound = COMPOUND.get(kind);
    if (compound === undefined) {
      const left = evaluate(node.left, scope);
      const right = evaluate(node.right, scope);
      heap.node = node;
      return applyBinary(kind, left, right);
    }
    let result: JsValue = undefined;
    update(node.left, scope, (value) => {
      if (!isLogical(compound)) {
        const right = evaluate(node.right, scope);
        heap.node = node;
        result = applyBinary(compound, value, right);
        return { value: result };
      }
      let isWritten = false;
      result = evaluateLogical(compound, value, () => {
        isWritten = true;
        return ts.isIdentifier(node.left)
          ? evaluateNamed(node.right, node.left.text, scope)
          : evaluate(node.right, scope);
      });
      return isWritten ? { value: result } : undefined;
    });
    return result;
  };

  const evaluateUnary = (
    node: ts.PrefixUnaryExpression | ts.PostfixUnaryExpression,
    scope: Scope,
  ): JsValue => {
    const operator = node.operator;
    if (operator === Kind.PlusPlusToken || operator === Kind.MinusMinusToken) {
      let before: JsValue = undefined;
      let after: JsValue = undefined;
      update(node.operand, scope, (value) => {
        before = applyBinary(Kind.MinusToken, value, 0);
        after = applyBinary(
          operator === Kind.PlusPlusToken ? Kind.PlusToken : Kind.MinusToken,
          before,
          1,
        );
        return { value: after };
      });
      return ts.isPrefixUnaryExpression(node) ? after : before;
    }
    const value = evaluate(node.operand, scope);
    heap.node = node;
    if (operator === Kind.ExclamationToken) return negate(getTruth(value));
    const primitive = heap.toPrimitive(value, "number");
    if (typeof primitive === "symbol") {
      throw heap.createError("TypeError", "Cannot convert a Symbol value to a number");
    }
    if (!isPrimitive(primitive)) {
      if (operator === Kind.TildeToken) throw heap.refuse("~ of a value that depends on the state");
      return operator === Kind.PlusToken
        ? realm.toNumber(primitive)
        : getArithmetic("*", primitive, -1, node);
    }
    if (typeof primitive === "bigint") throw heap.refuse("arithmetic of BigInts");
    return operator === Kind.TildeToken
      ? ~Number(primitive)
      : operator === Kind.PlusToken
        ? Number(primitive)
        : -Number(primitive);
  };

  const getTypeName = (value: JsValue) =>
    value instanceof Symbolic
      ? value.type
      : value instanceof Quotient
        ? "number"
        : value instanceof JsObject
          ? value.call === undefined
            ? "object"
            : "function"
          : typeof value;

  const evaluateTypeOf = (node: ts.TypeOfExpression, scope: Scope): JsValue => {
    const operand = skipCasts(node.expression);
    heap.node = node;
    return ts.isIdentifier(operand) &&
      find(scope, operand.text) === undefined &&
      heap.getOwn(globals, operand.text) === undefined &&
      !(operand.text === "arguments" && scope.frame.args !== undefined)
      ? "undefined"
      : getTypeName(evaluate(operand, scope));
  };

  const evaluateObject = (node: ts.ObjectLiteralExpression, scope: Scope) => {
    const object = heap.createPlain();
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property)) {
        const source = evaluate(property.expression, scope);
        if (isText(source)) throw heap.refuse("a spread of text into an object");
        if (!(source instanceof JsObject)) continue;
        for (const key of heap.getKeys(source)) {
          if (heap.getOwn(source, key)?.isEnumerable !== true) continue;
          object.properties.set(key, createDataProperty(heap.get(source, key)));
        }
      } else if (ts.isShorthandPropertyAssignment(property)) {
        const value = readName(property.name, scope);
        object.properties.set(property.name.text, createDataProperty(value));
      } else if (ts.isPropertyAssignment(property)) {
        const key = readPropertyName(property.name, scope);
        const value = evaluateNamed(property.initializer, String(key), scope);
        if (key === "__proto__" && !ts.isComputedPropertyName(property.name)) {
          if (value === null || value instanceof JsObject) object.prototype = value;
        } else object.properties.set(key, createDataProperty(value));
      } else defineMember(object, property, scope, true);
    }
    return object;
  };

  const evaluateDelete = (node: ts.DeleteExpression, scope: Scope): JsValue => {
    const target = skipCasts(node.expression);
    if (!ts.isPropertyAccessExpression(target) && !ts.isElementAccessExpression(target)) {
      throw heap.refuse(`delete ${target.getText()}`);
    }
    const object = evaluate(target.expression, scope);
    const key = readKey(target, scope);
    heap.node = node;
    if (object instanceof JsObject && !heap.remove(object, key)) {
      throw heap.createError("TypeError", `Cannot delete property '${String(key)}'`);
    }
    return true;
  };

  const evaluate = (outer: ts.Expression, scope: Scope): JsValue => {
    const node = skipCasts(outer);
    heap.node = node;
    if (ts.isIdentifier(node)) return readName(node, scope);
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (ts.isBigIntLiteral(node)) return BigInt(node.text.slice(0, -1));
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isCallExpression(node)
    ) {
      return evaluateLink(node, scope)?.value;
    }
    if (ts.isBinaryExpression(node)) return evaluateBinary(node, scope);
    if (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) {
      return evaluateUnary(node, scope);
    }
    if (ts.isConditionalExpression(node)) {
      return isTruthy(evaluate(node.condition, scope))
        ? evaluate(node.whenTrue, scope)
        : evaluate(node.whenFalse, scope);
    }
    if (ts.isArrowFunction(node)) {
      return createFunction(node, scope, { name: "", home: undefined });
    }
    if (ts.isFunctionExpression(node)) {
      if (node.name === undefined) {
        return createFunction(node, scope, { name: "", home: undefined });
      }
      const inner = createScope(scope);
      const name = node.name.text;
      declare(inner, name, true);
      const created = createFunction(node, inner, { name, home: undefined });
      initialize(inner, name, created);
      return created;
    }
    if (ts.isClassExpression(node)) return createClass(node, node.name?.text ?? "", scope);
    if (ts.isObjectLiteralExpression(node)) return evaluateObject(node, scope);
    if (ts.isArrayLiteralExpression(node)) {
      if (node.elements.some(ts.isOmittedExpression)) throw heap.refuse("an array with a hole");
      return heap.createArray(evaluateArguments(node.elements, scope));
    }
    if (ts.isTemplateExpression(node)) {
      return node.templateSpans.reduce((text, span) => {
        const value = evaluate(span.expression, scope);
        heap.node = span.expression;
        return `${text}${heap.toText(value)}${span.literal.text}`;
      }, node.head.text);
    }
    if (ts.isNewExpression(node)) {
      const callee = evaluate(node.expression, scope);
      const args = evaluateArguments(node.arguments, scope);
      heap.node = node;
      return heap.construct(callee, args);
    }
    if (ts.isTypeOfExpression(node)) return evaluateTypeOf(node, scope);
    if (ts.isVoidExpression(node)) {
      evaluate(node.expression, scope);
      return undefined;
    }
    if (ts.isDeleteExpression(node)) return evaluateDelete(node, scope);
    if (ts.isRegularExpressionLiteral(node)) {
      const end = node.text.lastIndexOf("/");
      return realm.createPattern(node.text.slice(1, end), node.text.slice(end + 1));
    }
    if (ts.isMetaProperty(node) && node.keywordToken === Kind.NewKeyword) {
      return scope.frame.newTarget;
    }
    if (node.kind === Kind.TrueKeyword) return true;
    if (node.kind === Kind.FalseKeyword) return false;
    if (node.kind === Kind.NullKeyword) return null;
    if (node.kind === Kind.ThisKeyword) return getReceiver(scope);
    throw heap.refuse(node.getText());
  };

  const isOwnExit = (completion: Completion, labels: readonly string[]) =>
    completion.kind !== "return" &&
    (completion.label === undefined || labels.includes(completion.label));

  const runLoop = (
    body: ts.Statement,
    labels: readonly string[],
    getScope: () => Scope | undefined,
  ): Completion | undefined => {
    for (;;) {
      const scope = getScope();
      if (scope === undefined) return undefined;
      const completion = execute(body, scope);
      if (completion === undefined) continue;
      if (!isOwnExit(completion, labels)) return completion;
      if (completion.kind === "break") return undefined;
    }
  };

  const executeFor = (node: ts.ForStatement, outer: Scope, labels: readonly string[]) => {
    const initializer = node.initializer;
    let scope = createScope(outer);
    if (initializer !== undefined) {
      if (ts.isVariableDeclarationList(initializer)) {
        if (isLexical(initializer)) declareList(initializer, scope);
        executeList(initializer, scope);
      } else evaluate(initializer, scope);
    }
    let isFirst = true;
    return runLoop(node.statement, labels, () => {
      const next = createScope(outer);
      for (const binding of scope.bindings.values()) {
        declare(next, binding.name, binding.isConstant);
        initialize(next, binding.name, binding.value);
      }
      scope = next;
      if (!isFirst && node.incrementor !== undefined) evaluate(node.incrementor, scope);
      isFirst = false;
      return node.condition === undefined || isTruthy(evaluate(node.condition, scope))
        ? scope
        : undefined;
    });
  };

  const getLoopKeys = (value: JsValue) => {
    if (isText(value)) throw heap.refuse("the keys of text");
    const keys = new Set<string>();
    const hidden = new Set<string>();
    let object = value instanceof JsObject ? value : null;
    while (object !== null) {
      if (object.host !== undefined && Object.keys(object.host).length > 0) {
        throw heap.refuse("the keys of one of JavaScript's own objects");
      }
      for (const key of object.host === undefined ? heap.getKeys(object) : getOrderedKeys(object)) {
        if (typeof key !== "string" || keys.has(key) || hidden.has(key)) continue;
        if (heap.getOwn(object, key)?.isEnumerable === true) keys.add(key);
        else hidden.add(key);
      }
      object = heap.getPrototypeOf(object);
    }
    return keys.values();
  };

  const executeForEach = (
    node: ts.ForInStatement | ts.ForOfStatement,
    outer: Scope,
    labels: readonly string[],
  ) => {
    if (ts.isForOfStatement(node) && node.awaitModifier !== undefined) {
      throw heap.refuse("for await");
    }
    const source = evaluate(node.expression, outer);
    const values: Iterator<JsValue, void> = ts.isForInStatement(node)
      ? getLoopKeys(source)
      : iterate(heap, source);
    const initializer = node.initializer;
    try {
      return runLoop(node.statement, labels, () => {
        const next = values.next();
        if (next.done === true) return undefined;
        const scope = createScope(outer);
        if (ts.isVariableDeclarationList(initializer)) {
          if (isLexical(initializer)) declareList(initializer, scope);
          const name = initializer.declarations[0].name;
          destructure(name, next.value, scope, createWriter(initializer, scope));
        } else {
          destructure(initializer, next.value, scope, (target, part) =>
            assign(target, part, scope),
          );
        }
        return scope;
      });
    } finally {
      values.return?.();
    }
  };

  const createWriter = (list: ts.VariableDeclarationList, scope: Scope): Assign =>
    isLexical(list) ? createInitializer(scope) : (target, value) => assign(target, value, scope);

  const executeList = (list: ts.VariableDeclarationList, scope: Scope) => {
    if ((list.flags & ts.NodeFlags.Using) !== 0) throw heap.refuse("a using declaration");
    const write = createWriter(list, scope);
    for (const declaration of list.declarations) {
      const initializer = declaration.initializer;
      if (initializer === undefined && !isLexical(list)) continue;
      const name = declaration.name;
      const value =
        initializer === undefined
          ? undefined
          : ts.isIdentifier(name)
            ? evaluateNamed(initializer, name.text, scope)
            : evaluate(initializer, scope);
      heap.node = declaration;
      destructure(name, value, scope, write);
    }
  };

  const executeSwitch = (node: ts.SwitchStatement, outer: Scope, labels: readonly string[]) => {
    const value = evaluate(node.expression, outer);
    const scope = createScope(outer);
    const clauses = node.caseBlock.clauses;
    declareStatements(
      clauses.flatMap((clause) => [...clause.statements]),
      scope,
    );
    const matched = clauses.findIndex(
      (clause) =>
        ts.isCaseClause(clause) &&
        heap.test(heap.equals(value, evaluate(clause.expression, scope))),
    );
    const start = matched === -1 ? clauses.findIndex(ts.isDefaultClause) : matched;
    if (start === -1) return undefined;
    for (const clause of clauses.slice(start)) {
      const completion = executeAll(clause.statements, scope);
      if (completion === undefined) continue;
      return completion.kind === "break" && isOwnExit(completion, labels) ? undefined : completion;
    }
    return undefined;
  };

  const executeTry = (node: ts.TryStatement, scope: Scope): Completion | undefined => {
    const runCatch = (thrown: Thrown) => {
      const clause = getPresent(node.catchClause);
      const inner = createScope(scope);
      const name = clause.variableDeclaration?.name;
      if (name !== undefined) {
        for (const bound of getBoundNames(name)) declare(inner, bound.text, false);
        destructure(name, thrown.value, inner, createInitializer(inner));
      }
      return execute(clause.block, inner);
    };
    const runBlock = () => {
      if (node.catchClause === undefined) return execute(node.tryBlock, scope);
      try {
        return execute(node.tryBlock, scope);
      } catch (error) {
        if (!(error instanceof Thrown)) throw error;
        return runCatch(error);
      }
    };
    if (node.finallyBlock === undefined) return runBlock();
    let completion: Completion | undefined;
    try {
      completion = runBlock();
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      const replaced = execute(node.finallyBlock, scope);
      if (replaced !== undefined) return replaced;
      throw error;
    }
    return execute(node.finallyBlock, scope) ?? completion;
  };

  const execute = (
    node: ts.Statement,
    scope: Scope,
    labels: readonly string[] = [],
  ): Completion | undefined => {
    heap.node = node;
    if (ts.isExpressionStatement(node)) {
      evaluate(node.expression, scope);
      return undefined;
    }
    if (ts.isVariableStatement(node)) {
      if (!isErased(node)) executeList(node.declarationList, scope);
      return undefined;
    }
    if (ts.isReturnStatement(node)) {
      return {
        kind: "return",
        value: node.expression === undefined ? undefined : evaluate(node.expression, scope),
      };
    }
    if (ts.isIfStatement(node)) {
      if (isTruthy(evaluate(node.expression, scope))) return execute(node.thenStatement, scope);
      return node.elseStatement === undefined ? undefined : execute(node.elseStatement, scope);
    }
    if (ts.isBlock(node)) {
      const inner = createScope(scope);
      declareStatements(node.statements, inner);
      return executeAll(node.statements, inner);
    }
    if (ts.isThrowStatement(node)) {
      const value = evaluate(node.expression, scope);
      throw new Thrown(value, node);
    }
    if (ts.isTryStatement(node)) return executeTry(node, scope);
    if (ts.isForStatement(node)) return executeFor(node, scope, labels);
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) {
      return executeForEach(node, scope, labels);
    }
    if (ts.isWhileStatement(node)) {
      return runLoop(node.statement, labels, () =>
        isTruthy(evaluate(node.expression, scope)) ? scope : undefined,
      );
    }
    if (ts.isDoStatement(node)) {
      let isFirst = true;
      return runLoop(node.statement, labels, () => {
        const isRunning = isFirst || isTruthy(evaluate(node.expression, scope));
        isFirst = false;
        return isRunning ? scope : undefined;
      });
    }
    if (ts.isSwitchStatement(node)) return executeSwitch(node, scope, labels);
    if (ts.isLabeledStatement(node)) {
      const completion = execute(node.statement, scope, [...labels, node.label.text]);
      return completion?.kind === "break" && completion.label === node.label.text
        ? undefined
        : completion;
    }
    if (ts.isBreakStatement(node)) return { kind: "break", label: node.label?.text };
    if (ts.isContinueStatement(node)) return { kind: "continue", label: node.label?.text };
    if (ts.isClassDeclaration(node)) {
      const name = node.name?.text ?? "default";
      if (!isErased(node)) initialize(scope, name, createClass(node, name, scope));
      return undefined;
    }
    if (ts.isExportAssignment(node)) {
      initialize(scope, "default", evaluateNamed(node.expression, "default", scope));
      return undefined;
    }
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isEmptyStatement(node) ||
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      isErased(node)
    ) {
      return undefined;
    }
    throw new TlaTypeScriptError(
      `tla-ts can't prove the statement ${node.getText().split("\n")[0]}`,
      node,
    );
  };

  const executeAll = (
    statements: readonly ts.Statement[],
    scope: Scope,
  ): Completion | undefined => {
    for (const statement of statements) {
      const completion = execute(statement, scope);
      if (completion !== undefined) return completion;
    }
    return undefined;
  };

  const createModuleScope = () =>
    createScope(undefined, {
      receiver: undefined,
      isUnbound: false,
      callee: undefined,
      newTarget: undefined,
      home: undefined,
      args: undefined,
    });

  const declareModule = (file: ts.SourceFile, scope: Scope) => {
    declareVariables(file, scope);
    declareStatements(file.statements, scope);
    if (file.statements.some(ts.isExportAssignment)) declare(scope, "default", true);
  };

  return {
    createModuleScope,
    declareModule,
    declareBinding: declare,
    readBinding,
    executeModule: (file: ts.SourceFile, scope: Scope) => executeAll(file.statements, scope),
  };
};
