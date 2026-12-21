import type { Expression } from "../../ast";
import type { CompiledSource } from "../../compile";
import { parseConfig } from "../../config";
import { TlaTypeScriptError } from "../../errors";
import {
  evaluate,
  evaluateStartupDefinitions,
  type Builtin,
  type Environment,
  type Scope,
  type SymbolicEvaluation,
} from "../../evaluate";
import { createCheckEnvironment } from "../../search";
import type { Value } from "../../values";
import {
  applySymbolic,
  createSymbols,
  getSymbolic,
  getTruth,
  startPath,
  type Decision,
  type Symbols,
} from "./proof-symbols";

/** A call of a definition that an evaluation made, with the calls that its body made. */
export interface TracedCall {
  operator: string;
  args: readonly Value[];
  result: Value;
  calls: TracedCall[];
}

/** One path of an evaluation: the conditions it decided, what it returned and the calls it made. */
export interface TracedPath {
  decisions: Decision[];
  result: Value;
  calls: TracedCall[];
}

export interface Tracer {
  symbols: Symbols;
  environment: Environment;
  stack: TracedCall[][];
}

const SYMBOLIC_BUILTINS = new Set([
  "=",
  "#",
  "+",
  "-",
  "<",
  "<=",
  ">",
  ">=",
  "\\in",
  "\\notin",
  "-.",
]);
const LOCATION = { line: 0, column: 0 };

const getSymbolicBuiltin = (builtin: Builtin, symbols: Symbols): Builtin => {
  const name = builtin.name;
  const evaluateUnary = builtin.evaluateUnary;
  const evaluateBinary = builtin.evaluateBinary;
  return {
    ...builtin,
    evaluate: (args, context) =>
      applySymbolic(symbols, name, args) ?? builtin.evaluate(args, context),
    evaluateUnary:
      evaluateUnary === undefined
        ? undefined
        : (value) => applySymbolic(symbols, name, [value]) ?? evaluateUnary(value),
    evaluateBinary:
      evaluateBinary === undefined
        ? undefined
        : (left, right) =>
            applySymbolic(symbols, name, [left, right]) ?? evaluateBinary(left, right),
  };
};

/** Builds the environment that check() gives a compiled spec, evaluating with symbols and recording calls. */
export const createTracer = (spec: CompiledSource): Tracer => {
  const symbols = createSymbols();
  const stack: TracedCall[][] = [];
  const symbolic: SymbolicEvaluation = {
    decide: (value) =>
      getSymbolic(symbols, value)?.kind === "Boolean"
        ? getTruth(symbols, value, "a condition")
        : undefined,
    getBuiltin: (builtin) =>
      SYMBOLIC_BUILTINS.has(builtin.name) ? getSymbolicBuiltin(builtin, symbols) : builtin,
    call: (operator, args, evaluateBody) => {
      const calls = stack.at(-1);
      if (calls === undefined) return evaluateBody();
      const call: TracedCall = { operator, args, result: false, calls: [] };
      calls.push(call);
      stack.push(call.calls);
      call.result = evaluateBody();
      stack.pop();
      return call.result;
    },
  };
  const specification = createCheckEnvironment(
    parseConfig(spec.config),
    {
      source: spec.source,
      loadModule: spec.loadModule,
      preparedModules: spec.preparedModules,
      symbolic,
    },
    () => {},
  ).specification;
  evaluateStartupDefinitions(specification.startupModules, specification.environment);
  return { symbols, environment: specification.environment, stack };
};

/** Each path of operator on the arguments getArgs makes, over variables in the ranges intervals gives. */
export const tracePaths = (
  tracer: Tracer,
  operator: string,
  getArgs: () => Value[],
  intervals: ReadonlyMap<string, { low: number; high: number }>,
  limit: number,
): TracedPath[] => {
  const key = tracer.environment.rootKeys.get(operator) ?? operator;
  const pending: boolean[][] = [[]];
  const paths: TracedPath[] = [];
  while (pending.length > 0) {
    if (paths.length >= limit) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${operator}, whose evaluation takes more than ${limit} paths`,
      );
    }
    const path = pending.pop() ?? [];
    startPath(tracer.symbols, path, intervals);
    const args = getArgs();
    let scope: Scope | undefined;
    const names = args.map((value, index) => {
      const name = `jsArgument${index + 1}`;
      scope = {
        name,
        binding: { kind: "Value", value, argument: undefined, isSelf: false },
        parent: scope,
      };
      return name;
    });
    const expression: Expression = {
      kind: "Apply",
      operator: key,
      args: names.map((name): Expression => ({ kind: "Identifier", name, location: LOCATION })),
      location: LOCATION,
    };
    const calls: TracedCall[] = [];
    tracer.stack.length = 0;
    tracer.stack.push(calls);
    const result = evaluate(expression, {
      environment: tracer.environment,
      scope,
      state: undefined,
      next: undefined,
    });
    tracer.stack.length = 0;
    const decisions = tracer.symbols.taken;
    paths.push({ decisions, result, calls });
    for (let index = decisions.length - 1; index >= path.length; index--) {
      if (decisions[index].value) {
        pending.push([...decisions.slice(0, index).map((decision) => decision.value), false]);
      }
    }
  }
  return paths;
};
