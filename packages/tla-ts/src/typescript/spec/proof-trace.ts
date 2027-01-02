import type { Expression } from "../../ast";
import type { CompiledSpec } from "../../compile";
import { parseConfig } from "../../config";
import { TlaTypeScriptError } from "../../errors";
import {
  bindValue,
  evaluate,
  evaluateStartupDefinitions,
  type Builtin,
  type Closure,
  type Environment,
  type Operator,
  type Scope,
  type SymbolicEvaluation,
} from "../../evaluate";
import { createCheckEnvironment } from "../../search";
import type { Value } from "../../values";
import { printExpression } from "./proof-slice";
import {
  applySequence,
  readPage,
  readProperties,
  readSequence,
  updateProperties,
} from "./proof-sequences";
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
  type SequenceElement,
  type SequenceRead,
  type Symbols,
} from "./proof-symbols";

/** How many decisions a path took, ranges it assumed and terms it read by some point of its evaluation. */
export interface PathProgress {
  decisions: number;
  assumed: number;
  reads: number;
}

/** A call of a definition that an evaluation made, with the calls that its body made. */
export interface TracedCall {
  operator: string;
  args: readonly Value[];
  result: Value;
  calls: TracedCall[];
  /** The lemma that gives the call's value, where its body wasn't evaluated. */
  lemma: CallLemma | undefined;
  /** The callback that the call ran on each element of a symbolic sequence, where it did. */
  callback: Callback | undefined;
  /** What the path had taken when the call returned. */
  progress: PathProgress;
}

/** What a proof cites for the value of a call that it takes from lemmas. */
export interface CallLemma {
  names: readonly string[];
  /** The definitions that the proof of the value unfolds. */
  definitions: readonly string[];
  /** How the lemmas apply to arguments that they take apart, where they do. */
  application: LemmaApplication | undefined;
  /** The facts about constants that the lemmas ask for. */
  facts: readonly string[];
  /** What the lemmas state of the terms in the value, beyond the value itself. */
  fact: string | undefined;
  /** What the lemmas ask of the state that the call takes, where they ask anything. */
  premise: StatePremise | undefined;
}

/** An operator that holds of a state, by what the state holds in fields. */
export interface StatePremise {
  operator: string;
  fields: readonly string[];
  /** What it takes that a field holds at a key. */
  held: { field: string; key: string; value: Value };
}

/** Gives the term of a value in the proof that a step is in. */
export type WriteTerm = (value: Value) => string;

/** What lemmas state of a call. */
export interface LemmaConclusion {
  names: readonly string[];
  write: (writeTerm: WriteTerm) => string;
}

/** What lemmas give of a call whose arguments a proof hides behind names, so that the solver matches them as they are. */
export interface LemmaApplication extends LemmaConclusion {
  /** The hidden arguments, by name. */
  hidden: ReadonlyMap<string, Value>;
  /** What gives that the call's recursion finishes, where it recurses. */
  finishing: LemmaConclusion | undefined;
  /** What they ask of the arguments. */
  given: readonly LemmaPremise[];
  /** The values whose terms the call's value unfolds. */
  unfolded: readonly Value[];
}

/** Something that a lemma asks of the arguments of a call. */
export interface LemmaPremise {
  write: (writeTerm: WriteTerm) => string;
  lemmas: readonly string[];
  definitions: readonly string[];
  /** The values whose terms the premise unfolds. */
  unfolded: readonly Value[];
  facts: readonly string[];
}

/** A callback that a call runs on each element of a symbolic sequence, traced once on an element that stands for all of them. */
export interface Callback {
  index: number;
  /** The operator's text, by which calls that take the same callback find it. */
  text: string;
  closure: Closure;
  /** The TLA+ set of the elements. */
  set: string;
  element: SequenceElement;
  /** The paths of the callback, each of which returns its result and whether that is truthy. */
  paths: TracedPath[];
}

export interface Summary {
  result: Value;
  /** The calls whose values the lemma's premises take. */
  calls: TracedCall[];
  callback: Callback | undefined;
  lemma: CallLemma | undefined;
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
  /** What the path reads of symbolic sequences, by term. */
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
  /** The calls of replayed that evaluations took since it was cleared. */
  taken: Set<TracedCall>;
}

/** The value of a call that the proof takes from a lemma instead of its body, where it does. */
export type Summarize = (
  tracer: Tracer,
  operator: string,
  args: readonly Value[],
  operators: readonly Operator[],
) => Summary | undefined;

const SYMBOLIC_BUILTINS = new Set([
  "=",
  "#",
  "+",
  "-",
  "*",
  "\\div",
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
    evaluateChecked: undefined,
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

/** The text of the operator that a call takes as its argument, or undefined where it takes none. */
export const getOperatorText = (operators: readonly Operator[]) => {
  const operator = operators[0];
  return operator?.kind === "Closure"
    ? printExpression({
        kind: "Lambda",
        params: operator.params.map((param) => param.name),
        body: operator.body,
        location: LOCATION,
      })
    : undefined;
};

const getProgress = (symbols: Symbols): PathProgress => ({
  decisions: symbols.taken.length,
  assumed: symbols.assumed.length,
  reads: symbols.reads.size,
});

/** Records a call and the calls that evaluateBody makes under it. */
export const traceCall = (
  tracer: Tracer,
  operator: string,
  args: readonly Value[],
  evaluateBody: () => Value,
) => {
  const call: TracedCall = {
    operator,
    args,
    result: false,
    calls: [],
    lemma: undefined,
    callback: undefined,
    progress: getProgress(tracer.symbols),
  };
  tracer.stack.at(-1)?.push(call);
  tracer.stack.push(call.calls);
  call.result = evaluateBody();
  tracer.stack.pop();
  call.progress = getProgress(tracer.symbols);
  return call.result;
};

/** Builds the environment that check() gives a compiled spec, evaluating with symbols and recording calls. */
export const createTracer = (
  spec: CompiledSpec,
  summarize: Summarize = () => undefined,
): Tracer => {
  const symbols = createSymbols();
  const stack: TracedCall[][] = [];
  const replayed: TracedCall[] = [];
  const taken = new Set<TracedCall>();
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
    apply: (value, argument) =>
      readProperties(symbols, value, argument) ??
      readSequence(symbols, value, argument) ??
      readPage(symbols, value, argument),
    update: (value, keys, replace) => updateProperties(symbols, value, keys, replace),
    call: (operator, args, operators, evaluateBody) => {
      const calls = stack.at(-1);
      if (calls === undefined) {
        const known = replayed.find(
          (call) =>
            call.operator === operator &&
            call.args.length === args.length &&
            call.callback?.text === getOperatorText(operators) &&
            call.args.every((value, index) => isSameValue(symbols, value, args[index])),
        );
        if (known === undefined) return evaluateBody();
        taken.add(known);
        return known.result;
      }
      const summary = summarize(tracer, operator, args, operators);
      if (summary === undefined) return traceCall(tracer, operator, args, evaluateBody);
      calls.push({ operator, args, ...summary, progress: getProgress(symbols) });
      return summary.result;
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
  const tracer: Tracer = {
    symbols,
    environment: specification.environment,
    stack,
    replayed,
    taken,
  };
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

/** Evaluates operator, by its name in the spec, on args. */
export const evaluateCall = (tracer: Tracer, operator: string, args: readonly Value[]) => {
  let scope: Scope | undefined;
  const names = args.map((value, index): Expression => {
    const name = `jsArgument${index + 1}`;
    scope = bindValue(scope, name, value);
    return { kind: "Identifier", name, location: LOCATION };
  });
  return evaluate(
    {
      kind: "Apply",
      operator: tracer.environment.rootKeys.get(operator) ?? operator,
      args: names,
      location: LOCATION,
    },
    { environment: tracer.environment, scope, state: undefined, next: undefined },
  );
};

/** What trace returns, which leaves the evaluation that calls it where it was. */
export const traceApart = <Traced>(tracer: Tracer, trace: () => Traced) => {
  const symbols = tracer.symbols;
  const saved = {
    ...symbols,
    intervals: new Map(symbols.intervals),
    taken: [...symbols.taken],
    assumed: [...symbols.assumed],
    known: [...symbols.known],
    facts: [...symbols.facts],
    reads: new Map(symbols.reads),
  };
  const stack = [...tracer.stack];
  try {
    return trace();
  } finally {
    Object.assign(symbols, saved);
    tracer.stack.length = 0;
    tracer.stack.push(...stack);
  }
};

/** The value of operator on args, whose calls go to calls and not to the evaluation that asks for it. */
export const evaluateApart = (
  tracer: Tracer,
  operator: string,
  args: readonly Value[],
  calls: TracedCall[] = [],
) =>
  traceApart(tracer, () => {
    tracer.stack.push(calls);
    return evaluateCall(tracer, operator, args);
  });

/** Each path of run, over variables in the ranges intervals gives that make each sum in known at least 0. */
export const tracePaths = (
  tracer: Tracer,
  name: string,
  run: () => Value,
  intervals: ReadonlyMap<string, Interval>,
  limit: number,
  known: readonly Linear[] = [],
): TracedPath[] => {
  const pending: boolean[][] = [[]];
  const paths: TracedPath[] = [];
  while (pending.length > 0) {
    if (paths.length >= limit) {
      throw new TlaTypeScriptError(
        `tla-ts can't prove ${name}, whose evaluation takes more than ${limit} paths`,
      );
    }
    const path = pending.pop() ?? [];
    startPath(tracer.symbols, path, intervals, known);
    const calls: TracedCall[] = [];
    tracer.stack.length = 0;
    tracer.stack.push(calls);
    const result = run();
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
