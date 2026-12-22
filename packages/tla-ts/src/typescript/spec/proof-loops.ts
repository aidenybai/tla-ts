import { TlaEvaluationError, TlaTypeScriptError } from "../../errors";
import { applyFunction, formatValue, updateFunction, type Value } from "../../values";
import {
  createPlaces,
  definePlaces,
  findEmptiness,
  findIteration,
  getEmptinessFacts,
  getEmptinessLemma,
  getOpaqueValues,
  writeEmptinessLemmas,
  type Emptiness,
  generalize,
  getNextReads,
  getPlaceFacts,
  getPlaceIntervals,
  getStartReads,
  isRunning,
  writePlaceLemmas,
  type Iteration,
  type Places,
} from "./proof-places";
import {
  addLinear,
  EVERY_INTEGER,
  findLinear,
  getBoundText,
  getLinearText,
  getSymbolics,
  getVariableLinear,
  getVariables,
  isAtLeastZero,
  isSameValue,
  mentions,
  narrow,
  restoreConditions,
  substituteLinear,
  substituteText,
  substituteValue,
  type Interval,
  type Linear,
  type Symbols,
} from "./proof-symbols";
import {
  EMPTY_FACT,
  getCallSteps,
  getModelValueFact,
  type StatePlace,
  type StepOptions,
} from "./proof-steps";
import {
  addInstance,
  getHeapEntry,
  getHeapSize,
  getTerm,
  HEAP_FIELDS,
  isFunction,
  nameApart,
  startScope,
  type Terms,
} from "./proof-terms";
import {
  evaluateCall,
  getCondition,
  traceApart,
  tracePaths,
  type Summarize,
  type TracedPath,
  type Tracer,
} from "./proof-trace";

/** A loop that goes through a family of states, which a lemma proves ends for every start. */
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
  /** The ranges of the other integers that the loop reads. */
  ranges: ReadonlyMap<string, Interval>;
  /** What the loop's proof takes of the other values that it reads. */
  given: readonly string[];
  places: Places;
  /** The sums that every iteration before the parameter made at least 0. */
  reached: Linear[];
  /** The sum that each iteration makes at least 0 and lowers. */
  measure: Linear;
  /** The iterations that go on. */
  iterations: Iteration[];
  /** The iterations that end the loop, which end it in the same state. */
  exits: TracedPath[];
  /** The parts of the state that nothing reads, with when each is JS.tla's Empty. */
  emptiness: Emptiness[];
  /** What the iteration after parameter ones leaves where it ends the loop. */
  ending: Value;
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

/** The range of each integer variable of the symbols in values. */
export const findRanges = (symbols: Symbols, values: readonly Value[]) => {
  const booleans = new Set(
    getSymbolics(symbols, values).flatMap((symbolic) =>
      symbolic.kind === "Boolean" ? [symbolic.text] : [],
    ),
  );
  return new Map(
    getVariables(symbols, values).flatMap((variable): [string, Interval][] =>
      booleans.has(variable) ? [] : [[variable, symbols.intervals.get(variable) ?? EVERY_INTEGER]],
    ),
  );
};

/** Whether each of ranges lies in the one that wider gives its variable. */
export const isWithinRanges = (
  ranges: ReadonlyMap<string, Interval>,
  wider: ReadonlyMap<string, Interval>,
) =>
  [...ranges].every((entry) => {
    const range = wider.get(entry[0]);
    return range !== undefined && range.low <= entry[1].low && entry[1].high <= range.high;
  });

const findGiven = (symbols: Symbols, values: readonly Value[]) => [
  ...new Set(
    getSymbolics(symbols, values).flatMap((symbolic) => {
      if (symbolic.kind === "Sequence") return [`${symbolic.source} \\in Seq(${symbolic.set})`];
      return symbolic.kind === "Boolean" && symbolic.variables[0] === symbolic.text
        ? [`${symbolic.text} \\in BOOLEAN`]
        : [];
    }),
  ),
];

const getNextState = (result: Value) => [applyFunction(result, "s"), getCompletionValue(result)];

const isStated = (path: TracedPath) => {
  const read = new Set([...path.reads.values()].flatMap((entry) => entry.facts));
  return path.facts.every((fact) => read.has(fact));
};

const summarizeLoop = (
  tracer: Tracer,
  args: readonly Value[],
  index: number,
  parameters: readonly string[],
): LoopSummary | undefined => {
  const symbols = tracer.symbols;
  const [context, loop] = [args[1], args[2]];
  const start = [args[0], args[3]];
  const parameter = `jsLoop${index}`;
  const isGoing = (path: TracedPath) => getCompletionType(path.result) === "iterate";
  const first = traceIteration(tracer, args.slice(0, 4), symbols.intervals, symbols.known).filter(
    isGoing,
  );
  if (first.length === 0) return undefined;
  symbols.intervals.set(parameter, COUNTING);
  const ranges = findRanges(symbols, args.slice(0, 4));
  const given = findGiven(symbols, args.slice(0, 4));
  const read = [...ranges.keys(), ...given];
  const bound = parameters.filter((name) => read.some((text) => mentions(text, name)));
  const places = createPlaces(
    index,
    parameter,
    bound,
    first.map((path) => path.intervals),
  );
  const [state, value] = start.map((inner, position) =>
    generalize(
      symbols,
      places,
      inner,
      first.map((path) => getNextState(path.result)[position]),
    ),
  );
  const intervals = new Map([...ranges, ...places.intervals, [parameter, COUNTING] as const]);
  const stepped = [state, context, loop, value];
  const getBounds = (path: TracedPath) => path.decisions.flatMap((decision) => decision.bounds);
  const going = traceIteration(tracer, stepped, intervals, []).filter(isGoing).map(getBounds);
  const isVarying = (linear: Linear) =>
    linear.terms.some((term) => term.variable !== parameter && mentions(term.variable, parameter));
  const texts = going.map((bounds) => new Set(bounds.map(getLinearText)));
  const getPast = (linear: Linear) =>
    substituteLinear(linear, parameter, getVariableLinear(parameter, -1));
  const bounds = (going[0] ?? []).filter(
    (linear) =>
      !isVarying(linear) &&
      texts.every((others) => others.has(getLinearText(linear))) &&
      isAtLeastZero(symbols, substituteLinear(getPast(linear), parameter, ZERO)),
  );
  const getCoefficient = (linear: Linear) =>
    linear.terms.find((term) => term.variable === parameter)?.coefficient ?? 0;
  const falling = bounds.find((linear) => getCoefficient(linear) < 0);
  if (falling === undefined || bounds.some((linear) => getCoefficient(linear) > 0)) {
    return undefined;
  }
  const reached = bounds.map(getPast);
  const endings = new Map<Value, Value>();
  const paths = traceApart(tracer, () =>
    tracePaths(
      tracer,
      "ProgramLoopIteration",
      () => {
        const result = evaluateCall(tracer, "ProgramLoopIteration", stepped);
        const ending = updateFunction(result, ["s"], 0, (after) =>
          restoreConditions(symbols, after, state),
        );
        endings.set(result, ending);
        return result;
      },
      intervals,
      ITERATION_LIMIT,
      reached,
    ),
  );
  const iterations = paths
    .filter(isGoing)
    .flatMap(
      (path) =>
        findIteration(symbols, places, path, [state, value], getNextState(path.result)) ?? [],
    );
  const exits = paths.filter((path) => getCompletionType(path.result) === "normal");
  const ended = exits.flatMap((path) => endings.get(path.result) ?? []);
  if (
    iterations.length === 0 ||
    exits.length === 0 ||
    exits.length + iterations.length < paths.length ||
    ended.some((ending) => !isSameValue(symbols, ending, ended[0])) ||
    exits.some((exit) => getBounds(exit).some(isVarying)) ||
    !paths.every(isStated)
  ) {
    return undefined;
  }
  const emptiness = findEmptiness(places, iterations);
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
    given,
    places,
    reached,
    measure: addLinear(falling, ONE, 1),
    iterations,
    exits,
    emptiness,
    ending: ended[0],
    result: substituteValue(
      symbols,
      ended[0],
      parameter,
      getVariableLinear(counter),
      getOpaqueValues(symbols, places, emptiness, counter),
    ),
  };
};

/** The formula that the sums that every iteration before the parameter made at least 0 still are. */
export const getReachedText = (summary: LoopSummary) =>
  summary.reached.map(getBoundText).join(" /\\ ");

const getStopText = (summary: LoopSummary) =>
  summary.exits.map((exit) => `(${getCondition(exit)})`).join(" \\/ ");

const getAssumed = (summary: LoopSummary) =>
  [...summary.iterations.map((iteration) => iteration.path), ...summary.exits].flatMap((path) =>
    path.assumed.length === 0 ? [] : [`(${getCondition(path)} => (${path.assumed.join(" /\\ ")}))`],
  );

/** Whether an iteration of the loop asks that its integers are in range. */
export const isSafe = (summary: LoopSummary) => getAssumed(summary).length > 0;

/** The operator that states that the integers of each iteration that the loop makes are in range. */
export const getSafeTerm = (summary: LoopSummary) =>
  `JsSafe${summary.name.slice("JsLoop".length)}${summary.bound.length === 0 ? "" : `(${summary.bound.join(", ")})`}`;

const getLastAssumed = (summary: LoopSummary) => {
  const last = `(${summary.counter} - 1)`;
  return getAssumed(summary).map(
    (assumed) =>
      `(${summary.counter} = 0 \\/ (${last} \\in Nat /\\ ${substituteText(assumed, summary.parameter, last)}))`,
  );
};

/** What the lemma of summary states of the number of iterations that the loop makes. */
export const getCounterFact = (summary: LoopSummary) =>
  [
    `${summary.counter} \\in Nat`,
    `(${substituteText(`(${getReachedText(summary)}) /\\ (${getStopText(summary)})`, summary.parameter, summary.counter)})`,
    ...getPlaceFacts(summary.places, summary.counter),
    ...getEmptinessFacts(summary.places, summary.emptiness, summary.counter),
    ...getLastAssumed(summary),
  ].join(" /\\ ");

/** Defines the operators that give what the loop leaves in each place and the number of iterations that it makes. */
export const defineLoop = (summary: LoopSummary, terms: Terms) => {
  definePlaces(summary.places, summary.iterations, terms);
  const assumed = getAssumed(summary);
  terms.definitions.push(
    `${summary.counter} == CHOOSE ${summary.parameter} \\in Nat : (${getReachedText(summary)}) /\\ (${getStopText(summary)})`,
    ...(assumed.length === 0
      ? []
      : [
          `${getSafeTerm(summary)} == \\A ${summary.parameter} \\in Nat : (${getReachedText(summary)}) => ${assumed.join(" /\\ ")}`,
        ]),
  );
};

const takeSummary = (symbols: Symbols, summary: LoopSummary) => {
  const counter = getVariableLinear(summary.counter);
  symbols.intervals.set(summary.counter, COUNTING);
  for (const [variable, interval] of getPlaceIntervals(summary.places, summary.counter)) {
    symbols.intervals.set(variable, interval);
  }
  const exit = summary.exits.length === 1 ? summary.exits[0] : undefined;
  const ending = exit?.decisions.flatMap((decision) => decision.bounds) ?? [];
  for (const bound of [...summary.reached, ...ending]) {
    narrow(symbols, substituteLinear(bound, summary.parameter, counter));
  }
  for (const [term, read] of getStartReads(summary.places)) symbols.reads.set(term, read);
  if (isSafe(summary)) symbols.assumed.push(getSafeTerm(summary));
  symbols.facts.push(getCounterFact(summary));
  return summary.result;
};

const findLoop = (
  tracer: Tracer,
  args: readonly Value[],
  index: number,
  parameters: readonly string[],
) => {
  try {
    return summarizeLoop(tracer, args, index, parameters);
  } catch (error) {
    if (!(error instanceof TlaTypeScriptError || error instanceof TlaEvaluationError)) throw error;
    return undefined;
  }
};

/** Summarizes each LoopFrom call that goes through a family of states, over the variables parameters that proofs bind. */
export const createLoopSummaries = (parameters: readonly string[]) => {
  const summaries: LoopSummary[] = [];
  const summarize: Summarize = (tracer, operator, args) => {
    if (operator !== "LoopFrom") return undefined;
    const symbols = tracer.symbols;
    const ranges = findRanges(symbols, args);
    const known = summaries.find(
      (summary) =>
        summary.calls[0].every((value, index) => isSameValue(symbols, value, args[index])) &&
        isWithinRanges(ranges, summary.ranges),
    );
    const summary = known ?? findLoop(tracer, args, summaries.length + 1, parameters);
    if (summary === undefined) return undefined;
    if (known === undefined) summaries.push(summary);
    summary.calls.push(args);
    return {
      result: takeSummary(symbols, summary),
      calls: [],
      callback: undefined,
      lemma: {
        names: [summary.name],
        definitions: symbols.assumed.length === 0 ? [] : ["JsIntRange", "IntLimit"],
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

interface Separator {
  place: StatePlace;
  /** The fields that lead to the integer in the entry. */
  fields: string;
  linear: Linear;
}

const findCounting = (
  symbols: Symbols,
  value: Value,
  parameter: string,
): { fields: string; linear: Linear } | undefined => {
  const linear = findLinear(symbols, value);
  if (linear !== undefined && linear.terms.some((term) => term.variable === parameter)) {
    return { fields: "", linear };
  }
  if (!isFunction(value)) return undefined;
  for (const [index, key] of value.domain.entries()) {
    const inner = findCounting(symbols, value.range[index], parameter);
    if (inner !== undefined) {
      return { ...inner, fields: `[${formatValue(key)}]${inner.fields}` };
    }
  }
  return undefined;
};

const findSeparator = (symbols: Symbols, summary: LoopSummary): Separator | undefined => {
  const state = summary.state;
  if (!isFunction(state) || findCounting(symbols, summary.value, summary.parameter) !== undefined) {
    return undefined;
  }
  for (const [position, key] of state.domain.entries()) {
    const found = findCounting(symbols, state.range[position], summary.parameter);
    const field = String(key);
    if (found !== undefined && !HEAP_FIELDS.includes(field)) {
      return { ...found, place: { state, field, index: undefined } };
    }
  }
  for (const field of HEAP_FIELDS) {
    const heap = applyFunction(state, field);
    for (let index = getHeapSize(heap); index > 0; index--) {
      const found = findCounting(symbols, getHeapEntry(heap, index), summary.parameter);
      if (found !== undefined) return { ...found, place: { state, field, index } };
    }
  }
  return undefined;
};

const indent = (lines: readonly string[]) => lines.map((line) => `  ${line}`);

/** What the loop's lemmas take of the values that it reads. */
export const getGiven = (summary: LoopSummary) => [
  ...[...summary.ranges].map((entry) => getRangeText(entry[0], entry[1])),
  ...summary.given,
];

/** The family of the states in which the loop ends, which is its own where the last iteration changes nothing. */
export const getExitState = (symbols: Symbols, summary: LoopSummary) => {
  const state = applyFunction(summary.ending, "s");
  return isSameValue(symbols, state, summary.state) ? summary.state : state;
};

/** A theorem that the summary's LoopFrom call finishes with its result from every start, by induction. */
export const writeLoopLemma = (
  summary: LoopSummary,
  options: Omit<StepOptions, "level" | "used">,
) => {
  const terms = options.terms;
  if (summary.emptiness.length > 0) {
    options.facts.set(EMPTY_FACT, getModelValueFact("Empty", options.modelValues));
  }
  const parameter = summary.parameter;
  const substitute = (text: string, argument: string) => substituteText(text, parameter, argument);
  getTerm(summary.calls[0][0], terms);
  startScope(terms);
  const family = getTerm(summary.state, terms);
  const value = getTerm(summary.value, terms);
  const context = getTerm(summary.calls[0][1], terms);
  const loop = getTerm(summary.calls[0][2], terms);
  const arrived = updateFunction(
    updateFunction(summary.iterations[0].path.result, ["s"], 0, () => summary.state),
    ["c", "value"],
    0,
    () => summary.value,
  );
  const next = getTerm(arrived, terms);
  const exit = getTerm(summary.ending, terms);
  const measure = getLinearText(summary.measure);
  const args = (argument: string, chunk: string) =>
    `${substitute(family, argument)}, ${context}, ${loop}, ${substitute(value, argument)}, ${chunk}`;
  const run = (argument: string, chunk: string) => `LoopRun(${args(argument, chunk)})`;
  const from = (argument: string, chunk: string) => `LoopFrom(${args(argument, chunk)})`;
  const iterate = `ProgramLoopIteration(${family}, ${context}, ${loop}, ${value})`;
  const step = (argument: string) => substitute(next, argument);
  const isFinite = options.unfoldings.get("ProgramLoopIteration")?.domain !== undefined;
  const finishes = `JsDomain_ProgramLoopIteration(${family}, ${context}, ${loop}, ${value})`;
  const separator = findSeparator(terms.symbols, summary);
  const separates =
    separator === undefined
      ? undefined
      : `${separator.place.index === undefined ? `${family}.${separator.place.field}` : `HeapGet(${family}.${separator.place.field}, ${separator.place.index})`}${separator.fields} = ${getLinearText(separator.linear)}`;
  const finished = [
    ...(isFinite ? [finishes] : []),
    ...(separates === undefined ? [] : [separates]),
  ]
    .map((fact) => ` /\\ ${fact}`)
    .join("");
  const separated = separates === undefined ? "" : ", <3>12";
  const ended = (argument: string) => substitute(exit, argument);
  const isAssuming = isSafe(summary);
  const placed = getPlaceFacts(summary.places, parameter).join(" /\\ ");
  const writeCases = (paths: readonly TracedPath[], state: Value, argument: string) =>
    paths.flatMap((path, index) => {
      const label = `<2>${index + 1}`;
      const assumed = path.assumed.join(" /\\ ");
      const used = [
        ...(isRunning(summary.places) ? ["<2>0"] : []),
        label,
        ...(assumed === "" ? [] : ["<3>0"]),
      ];
      const steps = nameApart(terms, () => {
        addInstance(terms, applyFunction(path.result, "s"), state, parameter, argument);
        addInstance(terms, getCompletionValue(path.result), summary.value, parameter, argument);
        return getCallSteps(
          path,
          { ...options, level: 3, used },
          separator === undefined ? [] : [separator.place],
        );
      });
      return [
        `  ${label}. CASE ${getCondition(path)}`,
        ...(assumed === ""
          ? []
          : [
              `    <3>0. ${assumed}`,
              `      BY JsSMT, ${label} DEF ${getSafeTerm(summary).replace(/\(.*$/, "")}`,
            ]),
        ...indent(indent(steps.lines)),
        `    <3> QED BY JsSMT, ${[...steps.roots, ...(isFinite ? steps.domains : [])].join(", ")}`,
      ];
    });
  const going = summary.iterations.map((iteration, index) => ({
    ...iteration.path,
    reads: new Map([
      ...iteration.path.reads,
      ...getNextReads(terms.symbols, summary.places, iteration, index),
    ]),
  }));
  const goes = going.map((path) => `(${getCondition(path)})`).join(" \\/ ");
  const iterationLines = writeCases(going, summary.state, `${parameter} + 1`);
  const exitLines = writeCases(summary.exits, getExitState(terms.symbols, summary), parameter);
  const getLabels = (paths: readonly unknown[]) =>
    paths.map((_path, index) => `<2>${index + 1}`).join(", ");
  const placedLines = isRunning(summary.places) ? [`  <2>0. ${placed}`, "    BY <1>0"] : [];
  const assumptions = [...summary.bound.map((variable) => `NEW ${variable}`), ...getGiven(summary)];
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
  const induct = (level: string, predicate: string, premises: readonly string[]) =>
    isRunning(summary.places)
      ? [
          `${level} DEFINE T == {jsCount \\in Nat : ${predicate}(jsCount)}`,
          `${level}8. 0 \\in T /\\ \\A jsCount \\in Nat : jsCount \\in T => jsCount + 1 \\in T`,
          `  BY ${premises.join(", ")}`,
          `${level}9. \\A jsCount \\in Nat : jsCount \\in T`,
          `  ${level.replace("2", "3")} HIDE DEF T`,
          `  ${level.replace("2", "3")} QED BY ${level}8, JsNaturals`,
          `${level} QED BY ${level}9`,
        ]
      : [`${level} QED BY ${premises.join(", ")}, NatInduction, Isa`];
  const pick = (text: string) => text.replace(/^\\E/, "PICK");
  return [
    ...writeEmptinessLemmas(summary.places, summary.emptiness, EMPTY_FACT),
    ...writePlaceLemmas(summary.places, summary.iterations, assumptions, terms),
    `THEOREM ${summary.name} ==`,
    `  ASSUME ${[...assumptions, ...(isAssuming ? [getSafeTerm(summary)] : [])].join(", ")}`,
    `  PROVE (${substitute(getReachedText(summary), "0")}) =>`,
    `    /\\ JsDomain_LoopFrom(${starts})`,
    `    /\\ LoopFrom(${starts}) = ${ended(summary.counter)}`,
    `    /\\ ${getCounterFact(summary)}`,
    `<1> DEFINE Reached(${parameter}) == ${getReachedText(summary)}`,
    `<1> DEFINE Goes(${parameter}) == ${goes}`,
    `<1> DEFINE Stops(${parameter}) == ${getStopText(summary)}`,
    `<1> DEFINE RunOk(${parameter}, jsK) == \\/ ${endsAt(run(parameter, "jsK"))}`,
    `                              \\/ ${goesTo("jsK")}`,
    `<1> DEFINE FromOk(${parameter}, jsK) == JsDomain_LoopFrom(${args(parameter, "jsK")}) /\\ ${endsAt(from(parameter, "jsK"))}`,
    `<1> DEFINE P(jsK) == \\A ${parameter} \\in Nat : Reached(${parameter}) => JsDomain_LoopRun(${args(parameter, "jsK")}) /\\ RunOk(${parameter}, jsK)`,
    `<1> DEFINE S(jsN) == \\A ${parameter} \\in Nat, jsK \\in Nat : Reached(${parameter}) /\\ ${measure} <= jsN => FromOk(${parameter}, jsK)`,
    "<1> HIDE DEF Reached, Goes, Stops, RunOk, FromOk, P, S",
    ...(isRunning(summary.places)
      ? [
          `<1>0. \\A ${parameter} \\in Nat : ${placed}`,
          `  BY JsAtTyped${summary.places.index} DEF JsPlaces${summary.places.index}, JsLists, IntLimit`,
        ]
      : []),
    `<1>1. \\A ${parameter} \\in Nat : Reached(${parameter}) /\\ Goes(${parameter}) => ${iterate} = ${step(`${parameter} + 1`)}${finished}`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, Reached(${parameter}), Goes(${parameter}) PROVE ${iterate} = ${step(`${parameter} + 1`)}${finished}`,
    "    OBVIOUS",
    "  <2> USE DEF Reached",
    ...placedLines,
    ...iterationLines,
    `  <2> QED BY JsSMT, ${getLabels(going)} DEF Goes`,
    `<1>2. \\A ${parameter} \\in Nat : Reached(${parameter}) /\\ Stops(${parameter}) => ${iterate} = ${exit}${finished}`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, Reached(${parameter}), Stops(${parameter}) PROVE ${iterate} = ${exit}${finished}`,
    "    OBVIOUS",
    "  <2> USE DEF Reached",
    ...placedLines,
    ...exitLines,
    `  <2> QED BY JsSMT, ${getLabels(summary.exits)} DEF Stops`,
    `<1>3. \\A ${parameter} \\in Nat : Reached(${parameter}) => (Goes(${parameter}) /\\ Reached(${parameter} + 1)) \\/ Stops(${parameter})`,
    `  BY JsSMT${isRunning(summary.places) ? ", <1>0" : ""} DEF Reached, Goes, Stops`,
    ...(separates === undefined
      ? []
      : [
          `<1>14. \\A ${parameter} \\in Nat : Reached(${parameter}) => ${separates}`,
          "  BY JsSMT, <1>1, <1>2, <1>3",
        ]),
    "<1>4. P(0)",
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, Reached(${parameter}) PROVE JsDomain_LoopRun(${args(parameter, "0")}) /\\ RunOk(${parameter}, 0)`,
    "    BY DEF P",
    ...(isFinite
      ? [
          `  <2>0. ${finishes}`,
          `    <3>1. CASE Goes(${parameter})`,
          "      BY JsSMT, <1>1, <3>1",
          `    <3>2. CASE Stops(${parameter})`,
          "      BY JsSMT, <1>2, <3>2",
          "    <3> QED BY <1>3, <3>1, <3>2",
        ]
      : []),
    ...indent(unfoldRun("<2>", parameter, "0", isFinite ? ", <2>0" : "")),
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
    ...indent(induct("<2>", "P", ["<1>4", "<1>5"])),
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
    ...(separates === undefined
      ? []
      : [`    <3>12. ${substitute(family, "jsNext")} # ${family}`, "      BY JsSMT, <1>14, <3>1"]),
    `    <3>4. JsPremise_LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>1, <3>3 DEF FromOk, JsPremise_LoopFromThen, IsSuspended, Val",
    `    <3>5. JsDomain_LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    "      BY JsSMT, <3>4, JsEnter_LoopFromThen",
    `    <3>6. JsPremise_LoopFrom(${args(parameter, "jsK")})`,
    `      BY JsSMT, <2>1, <3>1, <3>5${separated} DEF JsPremise_LoopFrom, IsSuspended, Val`,
    `    <3>7. JsDomain_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>6, JsEnter_LoopFrom",
    `    <3>8. ${from(parameter, "jsK")} = JsBody_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>7, JsUnfold_LoopFrom",
    `    <3>9. JsBody_LoopFrom(${args(parameter, "jsK")}) = LoopFromThen(${loop}, jsK, ${step("jsNext")})`,
    `      BY JsSMT, <3>1${separated} DEF JsBody_LoopFrom, IsSuspended, Val`,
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
    ...indent(induct("<2>", "S", ["<2>1", "<2>2"])),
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
    "    <3>1. S(0)",
    "      BY <1>8",
    "    <3> QED BY JsSMT, <2>1, <2>2, <3>1 DEF S",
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
    ...(isAssuming
      ? [
          `<1>15. ${summary.counter} = 0 \\/ ${summary.counter} - 1 \\in Nat`,
          "  BY SMT, <1>12",
          `<1>16. ${getLastAssumed(summary).join(" /\\ ")}`,
          `  BY JsSMT, <1>12, <1>15 DEF Reached, ${getSafeTerm(summary).replace(/\(.*$/, "")}`,
        ]
      : []),
    `<1> QED BY JsSMT, <1>10, <1>11, <1>12, <1>13${[
      ...(isAssuming ? ["<1>16"] : []),
      ...(isRunning(summary.places) ? ["<1>0"] : []),
      ...summary.emptiness.map(getEmptinessLemma),
    ]
      .map((label) => `, ${label}`)
      .join("")} DEF FromOk, Reached, Stops`,
  ].join("\n");
};
