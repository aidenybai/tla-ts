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
import { applySequence, readSequence } from "./proof-sequences";
import {
  applySymbolic,
  createSymbols,
  getSymbolic,
  getTruth,
  isSameValue,
  startPath,
  type Decision,
  type Interval,
  type Linear,
  type SequenceRead,
  type Symbols,
} from "./proof-symbols";

/** A call of a definition that an evaluation made, with the calls that its body made. */
export interface TracedCall {
  operator: string;
  args: readonly Value[];
  result: Value;
  calls: TracedCall[];
  /** Whether a lemma gives the call's value, so its body wasn't evaluated. */
  isSummarized: boolean;
}

/** One path of an evaluation: the conditions it decided, what it returned and the calls it made. */
export interface TracedPath {
  decisions: Decision[];
  /** The ranges the path assumes its integers stay in, which the step's guard states. */
  assumed: string[];
  /** The ranges of the variables once the path's decisions narrowed them. */
  intervals: ReadonlyMap<string, Interval>;
  /** The sums of two or more variables that the path makes at least 0. */
  known: readonly Linear[];
  /** What the lemmas that the path takes values from state of the terms in them. */
  facts: string[];
  /** The elements that the path reads of symbolic sequences, by term. */
  reads: ReadonlyMap<string, SequenceRead>;
  result: Value;
  calls: TracedCall[];
}

export interface Tracer {
  symbols: Symbols;
  environment: Environment;
  stack: TracedCall[][];
  /** The calls whose results an evaluation takes in place of evaluating them again. */
  replayed: TracedCall[];
}

/** The value of a call that the proof takes from a lemma instead of its body, where it does. */
export type Summarize = (
  tracer: Tracer,
  operator: string,
  args: readonly Value[],
) => Value | undefined;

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
  "ToString",
]);
const SEQUENCE_BUILTINS = new Set(["Len", "Append", "\\o", "SubSeq"]);
const LOCATION = { line: 0, column: 0 };

const getSymbolicBuiltin = (
  builtin: Builtin,
  symbols: Symbols,
  applyWith: typeof applySymbolic,
): Builtin => {
  const name = builtin.name;
  const evaluateUnary = builtin.evaluateUnary;
  const evaluateBinary = builtin.evaluateBinary;
  return {
    ...builtin,
    evaluate: (args, context) => applyWith(symbols, name, args) ?? builtin.evaluate(args, context),
    evaluateUnary:
      evaluateUnary === undefined
        ? undefined
        : (value) => applyWith(symbols, name, [value]) ?? evaluateUnary(value),
    evaluateBinary:
      evaluateBinary === undefined
        ? undefined
        : (left, right) => applyWith(symbols, name, [left, right]) ?? evaluateBinary(left, right),
  };
};

/** Builds the environment that check() gives a compiled spec, evaluating with symbols and recording calls. */
export const createTracer = (
  spec: CompiledSource,
  summarize: Summarize = () => undefined,
): Tracer => {
  const symbols = createSymbols();
  const stack: TracedCall[][] = [];
  const replayed: TracedCall[] = [];
  const symbolic: SymbolicEvaluation = {
    decide: (value) =>
      getSymbolic(symbols, value)?.kind === "Boolean"
        ? getTruth(symbols, value, "a condition")
        : undefined,
    getBuiltin: (builtin) => {
      if (SEQUENCE_BUILTINS.has(builtin.name)) {
        return getSymbolicBuiltin(builtin, symbols, applySequence);
      }
      return SYMBOLIC_BUILTINS.has(builtin.name)
        ? getSymbolicBuiltin(builtin, symbols, applySymbolic)
        : builtin;
    },
    apply: (value, argument) => readSequence(symbols, value, argument),
    call: (operator, args, evaluateBody) => {
      const calls = stack.at(-1);
      if (calls === undefined) {
        const known = replayed.find(
          (call) =>
            call.operator === operator &&
            call.args.length === args.length &&
            call.args.every((value, index) => isSameValue(symbols, value, args[index])),
        );
        return known === undefined ? evaluateBody() : known.result;
      }
      const summary = summarize(tracer, operator, args);
      if (summary !== undefined) {
        calls.push({ operator, args, result: summary, calls: [], isSummarized: true });
        return summary;
      }
      const call: TracedCall = { operator, args, result: false, calls: [], isSummarized: false };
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
  const tracer: Tracer = { symbols, environment: specification.environment, stack, replayed };
  return tracer;
};

/** The decisions of path, as a formula. */
export const getCondition = (path: TracedPath) =>
  path.decisions.length === 0
    ? "TRUE"
    : path.decisions
        .map((decision) => (decision.value ? `(${decision.text})` : `~(${decision.text})`))
        .join(" /\\ ");

/** The value of the zero-arity definition name in the tracer's environment. */
export const evaluateName = (tracer: Tracer, name: string) =>
  evaluate(
    { kind: "Identifier", name: tracer.environment.rootKeys.get(name) ?? name, location: LOCATION },
    { environment: tracer.environment, scope: undefined, state: undefined, next: undefined },
  );

/** Each path of operator on the arguments getArgs makes, over variables in the ranges intervals gives that make each sum in known at least 0. */
export const tracePaths = (
  tracer: Tracer,
  operator: string,
  getArgs: () => Value[],
  intervals: ReadonlyMap<string, { low: number; high: number }>,
  limit: number,
  known: readonly Linear[] = [],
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
    startPath(tracer.symbols, path, intervals, known);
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
    paths.push({
      decisions,
      assumed: tracer.symbols.assumed,
      intervals: new Map(tracer.symbols.intervals),
      known: tracer.symbols.known,
      facts: tracer.symbols.facts,
      reads: tracer.symbols.reads,
      result,
      calls,
    });
    for (let index = decisions.length - 1; index >= path.length; index--) {
      if (decisions[index].value) {
        pending.push([...decisions.slice(0, index).map((decision) => decision.value), false]);
      }
    }
  }
  return paths;
};
