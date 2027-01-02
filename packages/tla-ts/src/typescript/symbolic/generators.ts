import ts from "@typescript/typescript6";
import { skipCasts } from "../context";
import { getTruth } from "./arithmetic";
import { Thrown, type Heap } from "./heap";
import type { Completion, Scope, Turns } from "./interpreter";
import { JsObject, type JsValue } from "./values";

interface Sent {
  kind: "next" | "return" | "throw";
  value: JsValue;
}

type Suspending<Result> = Generator<JsObject, Result, Sent>;

type Execution = Suspending<Completion | undefined>;

interface Running {
  state: "new" | "paused" | "running" | "done";
  steps: Execution;
}

interface InterpreterParts {
  evaluate: (node: ts.Expression, scope: Scope) => JsValue;
  execute: (node: ts.Statement, scope: Scope, labels?: readonly string[]) => Completion | undefined;
  enterBlock: (statements: readonly ts.Statement[], scope: Scope) => Scope;
  enterCatch: (node: ts.CatchClause, thrown: Thrown, scope: Scope) => Scope;
  executeDeclaration: (
    list: ts.VariableDeclarationList,
    declaration: ts.VariableDeclaration,
    scope: Scope,
    getValue?: () => JsValue,
  ) => void;
  startTurns: (node: ts.IterationStatement, scope: Scope) => Turns;
  isOwnExit: (completion: Completion, labels: readonly string[]) => boolean;
}

class Ended {
  readonly value: JsValue;
  constructor(value: JsValue) {
    this.value = value;
  }
}

const hasYield = (node: ts.Node): boolean =>
  ts.isYieldExpression(node) ||
  (!ts.isFunctionLike(node) && ts.forEachChild(node, hasYield) === true);

const getYield = (node: ts.Expression | undefined): ts.YieldExpression | undefined => {
  if (node === undefined) return undefined;
  const inner = skipCasts(node);
  return ts.isYieldExpression(inner) ? inner : undefined;
};

/** Runs generator functions, whose code stops at each yield until the program asks for the next value. */
export const createGenerators = (heap: Heap, parts: InterpreterParts, hostPrototype: object) => {
  const generators = new WeakMap<JsObject, Running>();

  const requireObject = (value: JsValue): JsObject => {
    if (heap.testObject(value) && value instanceof JsObject) return value;
    throw heap.createError("TypeError", "an iterator gives a value that is not an object");
  };

  const isDone = (result: JsObject) => heap.test(getTruth(heap.get(result, "done")));

  const delegate = function* (source: JsValue): Suspending<JsValue> {
    const iterator = requireObject(heap.call(heap.get(source, Symbol.iterator), source, []));
    const next = heap.get(iterator, "next");
    let sent: Sent = { kind: "next", value: undefined };
    for (;;) {
      const method = sent.kind === "next" ? next : heap.get(iterator, sent.kind);
      if (sent.kind !== "next" && (method === undefined || method === null)) {
        if (sent.kind === "return") throw new Ended(sent.value);
        const ending = heap.get(iterator, "return");
        if (ending !== undefined && ending !== null) {
          requireObject(heap.call(ending, iterator, []));
        }
        throw heap.createError("TypeError", "The iterator does not provide a 'throw' method");
      }
      const result = requireObject(heap.call(method, iterator, [sent.value]));
      if (isDone(result)) {
        const value = heap.get(result, "value");
        if (sent.kind === "return") throw new Ended(value);
        return value;
      }
      sent = yield result;
    }
  };

  const evaluateYield = function* (node: ts.YieldExpression, scope: Scope): Suspending<JsValue> {
    const inner = getYield(node.expression);
    const value =
      inner !== undefined
        ? yield* evaluateYield(inner, scope)
        : node.expression === undefined
          ? undefined
          : parts.evaluate(node.expression, scope);
    if (node.asteriskToken !== undefined) return yield* delegate(value);
    const sent = yield heap.createPlain([
      ["value", value],
      ["done", false],
    ]);
    heap.node = node;
    if (sent.kind === "throw") throw new Thrown(sent.value, node);
    if (sent.kind === "return") throw new Ended(sent.value);
    return sent.value;
  };

  const executeAll = function* (statements: readonly ts.Statement[], scope: Scope): Execution {
    for (const statement of statements) {
      const completion = yield* execute(statement, scope, []);
      if (completion !== undefined) return completion;
    }
    return undefined;
  };

  const executeList = function* (list: ts.VariableDeclarationList, scope: Scope): Suspending<void> {
    for (const declaration of list.declarations) {
      const yielded = getYield(declaration.initializer);
      if (yielded === undefined) {
        parts.executeDeclaration(list, declaration, scope);
        continue;
      }
      const value = yield* evaluateYield(yielded, scope);
      parts.executeDeclaration(list, declaration, scope, () => value);
    }
  };

  const executeLoop = function* (
    node: ts.IterationStatement,
    outer: Scope,
    labels: readonly string[],
  ): Execution {
    const turns = parts.startTurns(node, outer);
    const run = function* (): Execution {
      for (;;) {
        const scope = turns.getScope();
        if (scope === undefined) return undefined;
        const completion = yield* execute(node.statement, scope, []);
        if (completion === undefined) continue;
        if (!parts.isOwnExit(completion, labels)) return completion;
        if (completion.kind === "break") return undefined;
      }
    };
    let completion: Completion | undefined;
    try {
      completion = yield* run();
    } catch (error) {
      if (error instanceof Ended) turns.close();
      if (error instanceof Thrown) {
        try {
          turns.close();
        } catch (closeError) {
          if (!(closeError instanceof Thrown)) throw closeError;
        }
      }
      throw error;
    }
    turns.close();
    return completion;
  };

  const executeTry = function* (node: ts.TryStatement, scope: Scope): Execution {
    const run = function* (): Execution {
      const clause = node.catchClause;
      if (clause === undefined) return yield* execute(node.tryBlock, scope, []);
      let thrown: Thrown;
      try {
        return yield* execute(node.tryBlock, scope, []);
      } catch (error) {
        if (!(error instanceof Thrown)) throw error;
        thrown = error;
      }
      return yield* execute(clause.block, parts.enterCatch(clause, thrown, scope), []);
    };
    if (node.finallyBlock === undefined) return yield* run();
    let completion: Completion | undefined;
    try {
      completion = yield* run();
    } catch (error) {
      if (!(error instanceof Thrown || error instanceof Ended)) throw error;
      const replaced = yield* execute(node.finallyBlock, scope, []);
      if (replaced !== undefined) return replaced;
      throw error;
    }
    return (yield* execute(node.finallyBlock, scope, [])) ?? completion;
  };

  const execute = function* (
    node: ts.Statement,
    scope: Scope,
    labels: readonly string[],
  ): Execution {
    if (!hasYield(node)) return parts.execute(node, scope, labels);
    heap.node = node;
    if (ts.isBlock(node)) {
      return yield* executeAll(node.statements, parts.enterBlock(node.statements, scope));
    }
    if (ts.isIterationStatement(node, false)) return yield* executeLoop(node, scope, labels);
    if (ts.isTryStatement(node)) return yield* executeTry(node, scope);
    if (ts.isVariableStatement(node)) {
      yield* executeList(node.declarationList, scope);
      return undefined;
    }
    if (ts.isLabeledStatement(node)) {
      const completion = yield* execute(node.statement, scope, [...labels, node.label.text]);
      return completion?.kind === "break" && completion.label === node.label.text
        ? undefined
        : completion;
    }
    if (ts.isIfStatement(node)) {
      const branch = heap.test(getTruth(parts.evaluate(node.expression, scope)))
        ? node.thenStatement
        : node.elseStatement;
      return branch === undefined ? undefined : yield* execute(branch, scope, []);
    }
    const yielded =
      ts.isExpressionStatement(node) || ts.isReturnStatement(node)
        ? getYield(node.expression)
        : undefined;
    if (yielded === undefined) throw heap.refuse("a yield inside another expression");
    const value = yield* evaluateYield(yielded, scope);
    return ts.isReturnStatement(node) ? { kind: "return", value } : undefined;
  };

  const resume = (generator: JsValue, sent: Sent) => {
    const running = generator instanceof JsObject ? generators.get(generator) : undefined;
    if (!(generator instanceof JsObject) || running === undefined) {
      throw heap.createError("TypeError", `${sent.kind} method called on incompatible receiver`);
    }
    if (heap.isOld(generator)) throw heap.refuse("a generator that outlives its step");
    if (running.state === "running") {
      throw heap.createError("TypeError", "Generator is already running");
    }
    if (running.state === "new" && sent.kind !== "next") running.state = "done";
    const finish = (value: JsValue) =>
      heap.createPlain([
        ["value", value],
        ["done", true],
      ]);
    if (running.state === "done") {
      if (sent.kind === "throw") throw new Thrown(sent.value, heap.node);
      return finish(sent.kind === "return" ? sent.value : undefined);
    }
    running.state = "running";
    try {
      const step = running.steps.next(sent);
      running.state = step.done === true ? "done" : "paused";
      if (step.done !== true) return step.value;
      return finish(step.value?.kind === "return" ? step.value.value : undefined);
    } catch (error) {
      running.state = "done";
      if (error instanceof Ended) return finish(error.value);
      throw error;
    }
  };

  const prototype = heap.getHosted(hostPrototype, "generator's prototype");
  for (const kind of ["next", "return", "throw"] as const) {
    heap.defineHidden(
      prototype,
      kind,
      heap.createFunction(
        kind,
        1,
        (receiver, args) => resume(receiver, { kind, value: args[0] }),
        () => [],
      ),
    );
  }

  return (body: ts.Block, scope: Scope, callee: JsObject) => {
    const own = heap.get(callee, "prototype");
    const generator = heap.createObject("Object", own instanceof JsObject ? own : prototype);
    generators.set(generator, { state: "new", steps: executeAll(body.statements, scope) });
    return generator;
  };
};
