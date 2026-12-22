import { applyFunction, type Value } from "../../values";
import { createJsInteger, getInteger } from "./proof-family";
import {
  addLinear,
  createLinear,
  EVERY_INTEGER,
  findLinear,
  getBoundText,
  getLinearText,
  getVariableLinear,
  getVariables,
  isAtLeastZero,
  isSameValue,
  narrow,
  replaceEntries,
  substituteLinear,
  substituteValue,
  type Interval,
  type Linear,
  type Symbols,
} from "./proof-symbols";
import { getCallSteps, type StepOptions } from "./proof-steps";
import { addInstance, getTerm, isFunction, startScope, type Terms } from "./proof-terms";
import {
  evaluateCall,
  getCondition,
  traceApart,
  tracePaths,
  type Summarize,
  type TracedPath,
  type Tracer,
} from "./proof-trace";

/** A loop whose iterations each add constants to integers, which a lemma proves ends for every start. */
export interface LoopSummary {
  /** The name of its lemma. */
  name: string;
  /** The arguments of each LoopFrom call that the lemma gives the value of. */
  calls: (readonly Value[])[];
  /** The variable that counts the iterations since the call. */
  parameter: string;
  /** The variables among the others that the loop reads that a proof binds. */
  bound: string[];
  /** The operator that gives the number of iterations after which the loop ends. */
  counter: string;
  /** The loop's state and value after parameter iterations. */
  state: Value;
  value: Value;
  /** The ranges of the other variables that the loop reads. */
  ranges: ReadonlyMap<string, Interval>;
  /** The sums that every iteration before the parameter made at least 0. */
  reached: Linear[];
  /** The sum that each iteration makes at least 0 and lowers. */
  measure: Linear;
  /** The iteration that goes on. */
  iteration: TracedPath;
  /** The iterations that end the loop, which end it in the same state. */
  exits: TracedPath[];
  /** The loop's result after as many iterations as it makes. */
  result: Value;
}

const ITERATION_LIMIT = 8;
const COUNTING: Interval = { low: 0, high: Number.POSITIVE_INFINITY };
const ZERO: Linear = { terms: [], offset: 0 };
const ONE: Linear = { terms: [], offset: 1 };

const getCompletion = (result: Value) => applyFunction(result, "c");

const getCompletionType = (result: Value) => applyFunction(getCompletion(result), "type");

const getCompletionValue = (result: Value) => applyFunction(getCompletion(result), "value");

const getSteppedInteger = (
  symbols: Symbols,
  first: Value,
  second: Value,
  parameter: string,
): Value | undefined => {
  const linear = findLinear(symbols, first);
  const next = findLinear(symbols, second);
  if (linear === undefined || next === undefined) return undefined;
  const change = addLinear(next, linear, -1);
  return change.terms.length > 0
    ? undefined
    : createLinear(symbols, addLinear(linear, getVariableLinear(parameter), change.offset));
};

const getSteppedValue = (
  symbols: Symbols,
  first: Value,
  second: Value,
  parameter: string,
): Value | undefined => {
  if (isSameValue(symbols, first, second)) return first;
  const integer = getInteger(first);
  const nextInteger = getInteger(second);
  if (integer !== undefined && nextInteger !== undefined) {
    const stepped = getSteppedInteger(symbols, integer, nextInteger, parameter);
    return stepped === undefined ? undefined : createJsInteger(symbols, stepped);
  }
  if (
    !isFunction(first) ||
    !isFunction(second) ||
    first.domain.length !== second.domain.length ||
    !first.domain.every((key, index) => isSameValue(symbols, key, second.domain[index]))
  ) {
    return getSteppedInteger(symbols, first, second, parameter);
  }
  const range: Value[] = [];
  for (const [index, inner] of first.range.entries()) {
    const stepped = getSteppedValue(symbols, inner, second.range[index], parameter);
    if (stepped === undefined) return undefined;
    range.push(stepped);
  }
  return replaceEntries(first, first.domain, range);
};

const traceIteration = (
  tracer: Tracer,
  args: readonly Value[],
  intervals: ReadonlyMap<string, Interval>,
  known: readonly Linear[],
) =>
  traceApart(tracer, () =>
    tracePaths(
      tracer,
      "ProgramLoopIteration",
      () => evaluateCall(tracer, "ProgramLoopIteration", args),
      intervals,
      ITERATION_LIMIT,
      known,
    ),
  );

const findIteration = (paths: readonly TracedPath[]) => {
  const iterations = paths.filter((path) => getCompletionType(path.result) === "iterate");
  return iterations.length === 1 ? iterations[0] : undefined;
};

/** The range of each variable of the symbols in values. */
export const findRanges = (symbols: Symbols, values: readonly Value[]) =>
  new Map(
    getVariables(symbols, values).map((variable): [string, Interval] => [
      variable,
      symbols.intervals.get(variable) ?? EVERY_INTEGER,
    ]),
  );

/** Whether text mentions name. */
export const mentions = (text: string, name: string) => new RegExp(`\\b${name}\\b`).test(text);

const summarizeLoop = (
  tracer: Tracer,
  args: readonly Value[],
  index: number,
  parameters: readonly string[],
): LoopSummary | undefined => {
  const symbols = tracer.symbols;
  const start = args[0];
  const context = args[1];
  const loop = args[2];
  const startValue = args[3];
  const parameter = `jsLoop${index}`;
  const first = findIteration(
    traceIteration(tracer, [start, context, loop, startValue], symbols.intervals, symbols.known),
  );
  if (first === undefined) return undefined;
  symbols.intervals.set(parameter, COUNTING);
  const state = getSteppedValue(symbols, start, applyFunction(first.result, "s"), parameter);
  const value = getSteppedValue(symbols, startValue, getCompletionValue(first.result), parameter);
  if (state === undefined || value === undefined) return undefined;
  const ranges = findRanges(symbols, [start, context, loop, startValue]);
  const intervals = new Map([...ranges, [parameter, COUNTING] as const]);
  const stepped = [state, context, loop, value];
  const decisions = findIteration(traceIteration(tracer, stepped, intervals, []))?.decisions ?? [];
  const bounds = decisions.flatMap((decision) => decision.bounds);
  const getCoefficient = (bound: Linear) =>
    bound.terms.find((term) => term.variable === parameter)?.coefficient ?? 0;
  const falling = bounds.find((bound) => getCoefficient(bound) < 0);
  if (
    falling === undefined ||
    bounds.length < decisions.length ||
    bounds.some((bound) => getCoefficient(bound) > 0)
  ) {
    return undefined;
  }
  const reached = bounds.map((bound) =>
    substituteLinear(bound, parameter, getVariableLinear(parameter, -1)),
  );
  const isReached = reached.every((bound) =>
    isAtLeastZero(symbols, substituteLinear(bound, parameter, ZERO)),
  );
  if (!isReached) return undefined;
  const paths = traceIteration(tracer, stepped, intervals, reached);
  const iteration = findIteration(paths);
  const exits = paths.filter((path) => getCompletionType(path.result) === "normal");
  const isEnding = exits.every(
    (exit) =>
      isSameValue(symbols, applyFunction(exit.result, "s"), state) &&
      isSameValue(symbols, getCompletion(exit.result), getCompletion(exits[0].result)),
  );
  const next = getVariableLinear(parameter, 1);
  if (
    iteration === undefined ||
    exits.length === 0 ||
    exits.length + 1 < paths.length ||
    !isEnding ||
    paths.some((path) => path.assumed.length + path.facts.length > 0) ||
    !isSameValue(
      symbols,
      applyFunction(iteration.result, "s"),
      substituteValue(symbols, state, parameter, next),
    ) ||
    !isSameValue(
      symbols,
      getCompletionValue(iteration.result),
      substituteValue(symbols, value, parameter, next),
    )
  ) {
    return undefined;
  }
  const bound = parameters.filter((name) =>
    [...ranges.keys()].some((variable) => mentions(variable, name)),
  );
  const counter = `JsLoopN${index}${bound.length === 0 ? "" : `(${bound.join(", ")})`}`;
  return {
    name: `JsLoop${index}`,
    calls: [],
    parameter,
    bound,
    counter,
    state,
    value,
    ranges,
    reached,
    measure: addLinear(falling, ONE, 1),
    iteration,
    exits,
    result: substituteValue(symbols, exits[0].result, parameter, getVariableLinear(counter)),
  };
};

const getReachedText = (summary: LoopSummary) => summary.reached.map(getBoundText).join(" /\\ ");

const getStopText = (summary: LoopSummary) =>
  summary.exits.map((exit) => `(${getCondition(exit)})`).join(" \\/ ");

const substituteText = (text: string, parameter: string, argument: string) =>
  text.replace(new RegExp(`\\b${parameter}\\b`, "g"), `(${argument})`);

/** What the lemma of summary states of the number of iterations that the loop makes. */
export const getCounterFact = (summary: LoopSummary) =>
  `${summary.counter} \\in Nat /\\ (${substituteText(`(${getReachedText(summary)}) /\\ (${getStopText(summary)})`, summary.parameter, summary.counter)})`;

/** The definition of the operator that gives the number of iterations that the loop makes. */
export const getCounterDefinition = (summary: LoopSummary) =>
  `${summary.counter} == CHOOSE ${summary.parameter} \\in Nat : (${getReachedText(summary)}) /\\ (${getStopText(summary)})`;

const takeSummary = (symbols: Symbols, summary: LoopSummary) => {
  const counter = getVariableLinear(summary.counter);
  symbols.intervals.set(summary.counter, COUNTING);
  const exit = summary.exits.length === 1 ? summary.exits[0] : undefined;
  const ending = exit?.decisions.flatMap((decision) => decision.bounds) ?? [];
  for (const bound of [...summary.reached, ...ending]) {
    narrow(symbols, substituteLinear(bound, summary.parameter, counter));
  }
  symbols.facts.push(getCounterFact(summary));
  return summary.result;
};

/** Summarizes each LoopFrom call past a loop's first chunk whose iterations add constants to integers, over the variables parameters that proofs bind. */
export const createLoopSummaries = (parameters: readonly string[]) => {
  const summaries: LoopSummary[] = [];
  const summarize: Summarize = (tracer, operator, args) => {
    if (operator !== "LoopFrom" || args[4] === 0) return undefined;
    const symbols = tracer.symbols;
    const ranges = findRanges(symbols, args);
    const known = summaries.find(
      (summary) =>
        summary.calls[0].every((value, index) => isSameValue(symbols, value, args[index])) &&
        [...ranges].every((entry) => {
          const range = summary.ranges.get(entry[0]);
          return range?.low === entry[1].low && range.high === entry[1].high;
        }),
    );
    const summary = known ?? summarizeLoop(tracer, args, summaries.length + 1, parameters);
    if (summary === undefined) return undefined;
    if (known === undefined) summaries.push(summary);
    summary.calls.push(args);
    return {
      result: takeSummary(symbols, summary),
      calls: [],
      callback: undefined,
      lemma: {
        names: [summary.name],
        definitions: [],
        application: undefined,
        facts: [],
        fact: getCounterFact(summary),
      },
    };
  };
  return { summaries, summarize };
};

/** The formula that variable lies in interval. */
export const getRangeText = (variable: string, interval: Interval) =>
  [
    `${variable} \\in Int`,
    ...(interval.low === Number.NEGATIVE_INFINITY ? [] : [`${variable} >= (${interval.low})`]),
    ...(interval.high === Number.POSITIVE_INFINITY ? [] : [`${variable} <= (${interval.high})`]),
  ].join(" /\\ ");

const indent = (lines: readonly string[]) => lines.map((line) => `  ${line}`);

const nameInstances = (summary: LoopSummary, terms: Terms) => {
  const parameter = summary.parameter;
  getTerm(summary.calls[0][0], terms);
  startScope(terms);
  for (const [path, argument] of [
    [summary.iteration, `${parameter} + 1`] as const,
    ...summary.exits.map((exit) => [exit, parameter] as const),
  ]) {
    addInstance(terms, applyFunction(path.result, "s"), summary.state, parameter, argument);
    addInstance(terms, getCompletionValue(path.result), summary.value, parameter, argument);
  }
};

/** A theorem that the summary's LoopFrom call finishes with its result from every start, by induction. */
export const writeLoopLemma = (
  summary: LoopSummary,
  options: Omit<StepOptions, "level" | "used">,
) => {
  const terms = options.terms;
  const parameter = summary.parameter;
  const substitute = (text: string, argument: string) => substituteText(text, parameter, argument);
  nameInstances(summary, terms);
  const family = getTerm(summary.state, terms);
  const value = getTerm(summary.value, terms);
  const context = getTerm(summary.calls[0][1], terms);
  const loop = getTerm(summary.calls[0][2], terms);
  const next = getTerm(summary.iteration.result, terms);
  const exit = getTerm(summary.exits[0].result, terms);
  const measure = getLinearText(summary.measure);
  const stop = summary.exits.map((path) => `(${getCondition(path)})`);
  const args = (argument: string, chunk: string) =>
    `${substitute(family, argument)}, ${context}, ${loop}, ${substitute(value, argument)}, ${chunk}`;
  const run = (argument: string, chunk: string) => `LoopRun(${args(argument, chunk)})`;
  const from = (argument: string, chunk: string) => `LoopFrom(${args(argument, chunk)})`;
  const iterate = `ProgramLoopIteration(${family}, ${context}, ${loop}, ${value})`;
  const step = (argument: string) => substitute(next, `${argument} - 1`);
  const ended = (argument: string) => substitute(exit, argument);
  const iteration = getCallSteps(summary.iteration, { ...options, level: 2, used: [] });
  const exits = summary.exits.map((path, index) =>
    getCallSteps(path, { ...options, level: 3, used: [`<2>${index + 1}`] }),
  );
  const ranges = [...summary.ranges].map((entry) => getRangeText(entry[0], entry[1]));
  const unfoldRun = (label: string, argument: string, chunk: string, cited: string) => [
    `${label}1. JsPremise_LoopRun(${args(argument, chunk)})`,
    `  BY JsSMT${cited} DEF JsPremise_LoopRun`,
    `${label}2. JsDomain_LoopRun(${args(argument, chunk)})`,
    `  BY JsSMT, ${label}1, JsEnter_LoopRun`,
    `${label}3. ${run(argument, chunk)} = JsBody_LoopRun(${args(argument, chunk)})`,
    `  BY JsSMT, ${label}2, JsUnfold_LoopRun`,
  ];
  const endsAt = (call: string) =>
    `\\E jsEnd \\in Nat : jsEnd >= ${parameter} /\\ Reached(jsEnd) /\\ Stops(jsEnd) /\\ ${call} = ${ended("jsEnd")}`;
  const goesTo = (chunk: string) =>
    `\\E jsNext \\in Nat : jsNext > ${parameter} /\\ Reached(jsNext) /\\ ${run(parameter, chunk)} = ${step("jsNext")}`;
  const chunk = getTerm(summary.calls[0][4], terms);
  const starts = args("0", chunk);
  const pick = (text: string) => text.replace(/^\\E/, "PICK");
  return [
    `THEOREM ${summary.name} ==`,
    `  ASSUME ${[...summary.bound.map((variable) => `NEW ${variable}`), ...ranges].join(", ")}`,
    `  PROVE (${substitute(getReachedText(summary), "0")}) =>`,
    `    /\\ JsDomain_LoopFrom(${starts})`,
    `    /\\ LoopFrom(${starts}) = ${ended(summary.counter)}`,
    `    /\\ ${getCounterFact(summary)}`,
    `<1> DEFINE Reached(${parameter}) == ${getReachedText(summary)}`,
    `<1> DEFINE Goes(${parameter}) == ${getCondition(summary.iteration)}`,
    `<1> DEFINE Stops(${parameter}) == ${getStopText(summary)}`,
    `<1> DEFINE RunOk(${parameter}, jsK) == \\/ ${endsAt(run(parameter, "jsK"))}`,
    `                              \\/ ${goesTo("jsK")}`,
    `<1> DEFINE FromOk(${parameter}, jsK) == JsDomain_LoopFrom(${args(parameter, "jsK")}) /\\ ${endsAt(from(parameter, "jsK"))}`,
    `<1> DEFINE P(jsK) == \\A ${parameter} \\in Nat : Reached(${parameter}) => JsDomain_LoopRun(${args(parameter, "jsK")}) /\\ RunOk(${parameter}, jsK)`,
    `<1> DEFINE S(jsN) == \\A ${parameter} \\in Nat, jsK \\in Nat : Reached(${parameter}) /\\ ${measure} <= jsN => FromOk(${parameter}, jsK)`,
    "<1> HIDE DEF Reached, Goes, Stops, RunOk, FromOk, P, S",
    `<1>1. \\A ${parameter} \\in Nat : Reached(${parameter}) /\\ Goes(${parameter}) => ${iterate} = ${next}`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, Reached(${parameter}), Goes(${parameter}) PROVE ${iterate} = ${next}`,
    "    OBVIOUS",
    "  <2> USE DEF Reached, Goes",
    ...indent(iteration.lines),
    `  <2> QED BY JsSMT, ${iteration.roots.join(", ")}`,
    `<1>2. \\A ${parameter} \\in Nat : Reached(${parameter}) /\\ Stops(${parameter}) => ${iterate} = ${exit}`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, Reached(${parameter}), Stops(${parameter}) PROVE ${iterate} = ${exit}`,
    "    OBVIOUS",
    "  <2> USE DEF Reached",
    ...exits.flatMap((steps, index) => [
      `  <2>${index + 1}. CASE ${stop[index]}`,
      ...indent(indent(steps.lines)),
      `    <3> QED BY JsSMT, ${steps.roots.join(", ")}`,
    ]),
    `  <2> QED BY JsSMT, ${exits.map((_steps, index) => `<2>${index + 1}`).join(", ")} DEF Stops`,
    `<1>3. \\A ${parameter} \\in Nat : Reached(${parameter}) => (Goes(${parameter}) /\\ Reached(${parameter} + 1)) \\/ Stops(${parameter})`,
    "  BY JsSMT DEF Reached, Goes, Stops",
    "<1>4. P(0)",
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, Reached(${parameter}) PROVE JsDomain_LoopRun(${args(parameter, "0")}) /\\ RunOk(${parameter}, 0)`,
    "    BY DEF P",
    ...indent(unfoldRun("<2>", parameter, "0", "")),
    `  <2>4. JsBody_LoopRun(${args(parameter, "0")}) = ${iterate}`,
    "    BY JsSMT DEF JsBody_LoopRun",
    `  <2>5. CASE Goes(${parameter}) /\\ Reached(${parameter} + 1)`,
    `    <3>1. ${parameter} + 1 \\in Nat /\\ ${parameter} + 1 > ${parameter} /\\ ${run(parameter, "0")} = ${step(`${parameter} + 1`)}`,
    "      BY JsSMT, <2>3, <2>4, <2>5, <1>1",
    "    <3> QED BY JsSMT, <2>2, <2>5, <3>1 DEF RunOk",
    `  <2>6. CASE Stops(${parameter})`,
    "    BY JsSMT, <2>2, <2>3, <2>4, <2>6, <1>2 DEF RunOk",
    "  <2> QED BY <2>5, <2>6, <1>3",
    "<1>5. \\A jsK \\in Nat : P(jsK) => P(jsK + 1)",
    `  <2> SUFFICES ASSUME NEW jsK \\in Nat, P(jsK), NEW ${parameter} \\in Nat, Reached(${parameter}) PROVE JsDomain_LoopRun(${args(parameter, "jsK + 1")}) /\\ RunOk(${parameter}, jsK + 1)`,
    "    BY DEF P",
    `  <2>1. JsDomain_LoopRun(${args(parameter, "jsK")}) /\\ RunOk(${parameter}, jsK)`,
    "    BY JsSMT DEF P",
    `  <2>2. CASE ${endsAt(run(parameter, "jsK"))}`,
    `    <3>0. ${pick(endsAt(run(parameter, "jsK")))}`,
    "      BY <2>2",
    `    <3>1. JsPremise_LoopRunNext(${loop}, jsK + 1, ${ended("jsEnd")})`,
    "      BY JsSMT DEF JsPremise_LoopRunNext",
    `    <3>2. JsDomain_LoopRunNext(${loop}, jsK + 1, ${ended("jsEnd")})`,
    "      BY JsSMT, <3>1, JsEnter_LoopRunNext",
    ...indent(indent(unfoldRun("<3>1", parameter, "jsK + 1", ", <2>1, <3>0, <3>2"))),
    `    <3>4. JsBody_LoopRun(${args(parameter, "jsK + 1")}) = LoopRunNext(${loop}, jsK + 1, ${run(parameter, "jsK")})`,
    "      BY JsSMT DEF JsBody_LoopRun",
    `    <3>5. LoopRunNext(${loop}, jsK + 1, ${ended("jsEnd")}) = JsBody_LoopRunNext(${loop}, jsK + 1, ${ended("jsEnd")})`,
    "      BY JsSMT, <3>2, JsUnfold_LoopRunNext",
    `    <3>6. JsBody_LoopRunNext(${loop}, jsK + 1, ${ended("jsEnd")}) = ${ended("jsEnd")}`,
    "      BY JsSMT DEF JsBody_LoopRunNext",
    "    <3> QED BY JsSMT, <3>0, <3>12, <3>13, <3>4, <3>5, <3>6 DEF RunOk",
    `  <2>3. CASE ${goesTo("jsK")}`,
    `    <3>1. ${pick(goesTo("jsK"))}`,
    "      BY <2>3",
    `    <3>2. JsDomain_LoopRun(${args("jsNext", "jsK")}) /\\ RunOk(jsNext, jsK)`,
    "      BY JsSMT, <3>1 DEF P",
    `    <3>3. JsPremise_LoopRunNext(${loop}, jsK + 1, ${step("jsNext")})`,
    "      BY JsSMT, <3>2 DEF JsPremise_LoopRunNext, Val",
    `    <3>4. JsDomain_LoopRunNext(${loop}, jsK + 1, ${step("jsNext")})`,
    "      BY JsSMT, <3>3, JsEnter_LoopRunNext",
    ...indent(indent(unfoldRun("<3>5", parameter, "jsK + 1", ", <2>1, <3>1, <3>4"))),
    `    <3>6. JsBody_LoopRun(${args(parameter, "jsK + 1")}) = LoopRunNext(${loop}, jsK + 1, ${run(parameter, "jsK")})`,
    "      BY JsSMT DEF JsBody_LoopRun",
    `    <3>7. LoopRunNext(${loop}, jsK + 1, ${step("jsNext")}) = JsBody_LoopRunNext(${loop}, jsK + 1, ${step("jsNext")})`,
    "      BY JsSMT, <3>4, JsUnfold_LoopRunNext",
    `    <3>8. JsBody_LoopRunNext(${loop}, jsK + 1, ${step("jsNext")}) = ${run("jsNext", "jsK")}`,
    "      BY JsSMT DEF JsBody_LoopRunNext, Val",
    "    <3> QED BY JsSMT, <3>1, <3>2, <3>52, <3>53, <3>6, <3>7, <3>8 DEF RunOk",
    "  <2> QED BY <2>1, <2>2, <2>3 DEF RunOk",
    "<1>6. \\A jsK \\in Nat : P(jsK)",
    "  BY <1>4, <1>5, NatInduction, Isa",
    `<1>7. ASSUME NEW jsN \\in Nat, jsN = 0 \\/ S(jsN - 1) PROVE S(jsN)`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, NEW jsK \\in Nat, Reached(${parameter}), ${measure} <= jsN PROVE FromOk(${parameter}, jsK)`,
    "    BY DEF S",
    `  <2>1. JsDomain_LoopRun(${args(parameter, "jsK")}) /\\ RunOk(${parameter}, jsK)`,
    "    BY JsSMT, <1>6 DEF P",
    `  <2>2. CASE ${endsAt(run(parameter, "jsK"))}`,
    `    <3>0. ${pick(endsAt(run(parameter, "jsK")))}`,
    "      BY <2>2",
    `    <3>1. JsPremise_LoopFromThen(${loop}, jsK, ${ended("jsEnd")})`,
    "      BY JsSMT DEF JsPremise_LoopFromThen, IsSuspended",
    `    <3>2. JsDomain_LoopFromThen(${loop}, jsK, ${ended("jsEnd")})`,
    "      BY JsSMT, <3>1, JsEnter_LoopFromThen",
    `    <3>3. JsPremise_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <2>1, <3>0, <3>2 DEF JsPremise_LoopFrom, IsSuspended",
    `    <3>4. JsDomain_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>3, JsEnter_LoopFrom",
    `    <3>5. ${from(parameter, "jsK")} = JsBody_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>4, JsUnfold_LoopFrom",
    `    <3>6. JsBody_LoopFrom(${args(parameter, "jsK")}) = LoopFromThen(${loop}, jsK, ${ended("jsEnd")})`,
    "      BY JsSMT, <3>0 DEF JsBody_LoopFrom, IsSuspended",
    `    <3>7. LoopFromThen(${loop}, jsK, ${ended("jsEnd")}) = JsBody_LoopFromThen(${loop}, jsK, ${ended("jsEnd")})`,
    "      BY JsSMT, <3>2, JsUnfold_LoopFromThen",
    `    <3>8. JsBody_LoopFromThen(${loop}, jsK, ${ended("jsEnd")}) = ${ended("jsEnd")}`,
    "      BY JsSMT DEF JsBody_LoopFromThen, IsSuspended",
    "    <3> QED BY JsSMT, <3>0, <3>4, <3>5, <3>6, <3>7, <3>8 DEF FromOk",
    `  <2>3. CASE ${goesTo("jsK")}`,
    `    <3>1. ${pick(goesTo("jsK"))}`,
    "      BY <2>3",
    `    <3>2. jsN # 0 /\\ ${substitute(measure, "jsNext")} <= jsN - 1`,
    "      BY JsSMT, <3>1 DEF Reached",
    "    <3>3. FromOk(jsNext, jsK + 1)",
    "      BY JsSMT, <1>7, <3>1, <3>2 DEF S",
    `    <3>4. JsPremise_LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>1, <3>3 DEF FromOk, JsPremise_LoopFromThen, IsSuspended, Val",
    `    <3>5. JsDomain_LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>4, JsEnter_LoopFromThen",
    `    <3>6. JsPremise_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <2>1, <3>1, <3>5 DEF JsPremise_LoopFrom, IsSuspended, Val",
    `    <3>7. JsDomain_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>6, JsEnter_LoopFrom",
    `    <3>8. ${from(parameter, "jsK")} = JsBody_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>7, JsUnfold_LoopFrom",
    `    <3>9. JsBody_LoopFrom(${args(parameter, "jsK")}) = LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>1 DEF JsBody_LoopFrom, IsSuspended, Val",
    `    <3>10. LoopFromThen(${loop}, jsK, ${step("jsNext")}) = JsBody_LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>5, JsUnfold_LoopFromThen",
    `    <3>11. JsBody_LoopFromThen(${loop}, jsK, ${step("jsNext")}) = ${from("jsNext", "jsK + 1")}`,
    "      BY JsSMT DEF JsBody_LoopFromThen, IsSuspended, Val",
    "    <3> QED BY JsSMT, <3>1, <3>3, <3>7, <3>8, <3>9, <3>10, <3>11 DEF FromOk",
    "  <2> QED BY <2>1, <2>2, <2>3 DEF RunOk",
    "<1>8. \\A jsN \\in Nat : S(jsN)",
    "  <2>1. S(0)",
    "    BY <1>7",
    "  <2>2. ASSUME NEW jsN \\in Nat, S(jsN) PROVE S(jsN + 1)",
    "    <3>1. jsN + 1 \\in Nat /\\ (jsN + 1) - 1 = jsN",
    "      OBVIOUS",
    "    <3> QED BY <1>7, <2>2, <3>1",
    "  <2> QED BY <2>1, <2>2, NatInduction, Isa",
    "<1>9. \\A jsEnd \\in Nat, jsNext \\in Nat : Reached(jsEnd) /\\ Stops(jsEnd) /\\ Reached(jsNext) /\\ Stops(jsNext) => jsEnd = jsNext",
    "  BY JsSMT DEF Reached, Stops",
    `<1> SUFFICES ASSUME ${substitute(getReachedText(summary), "0")}`,
    `             PROVE /\\ JsDomain_LoopFrom(${starts})`,
    `                   /\\ LoopFrom(${starts}) = ${ended(summary.counter)}`,
    `                   /\\ ${getCounterFact(summary)}`,
    "  OBVIOUS",
    `<1>10. FromOk(0, ${chunk})`,
    "  <2>1. Reached(0)",
    "    BY JsSMT DEF Reached",
    `  <2>2. CASE ${substitute(measure, "0")} <= 0`,
    "    BY JsSMT, <1>8, <2>1, <2>2 DEF S",
    `  <2>3. CASE ${substitute(measure, "0")} \\in Nat`,
    `    <3>1. S(${substitute(measure, "0")})`,
    "      BY <1>8, <2>3",
    "    <3> QED BY JsSMT, <2>1, <2>3, <3>1 DEF S",
    "  <2> QED BY JsSMT, <2>2, <2>3",
    `<1>11. ${pick(substitute(endsAt(from(parameter, chunk)), "0"))}`,
    "  BY <1>10 DEF FromOk",
    `<1>12. ${summary.counter} \\in Nat /\\ Reached(${summary.counter}) /\\ Stops(${summary.counter})`,
    `  BY <1>11 DEF ${summary.counter.replace(/\(.*$/, "")}, Reached, Stops`,
    `<1>13. jsEnd = ${summary.counter}`,
    "  BY <1>9, <1>11, <1>12",
    "<1> QED BY JsSMT, <1>10, <1>11, <1>12, <1>13 DEF FromOk, Reached, Stops",
  ].join("\n");
};
