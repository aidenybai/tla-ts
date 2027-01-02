import { TlaEvaluationError, TlaTypeScriptError } from "../../errors";
import { applyFunction, formatValue, updateFunction, type Value } from "../../values";
import {
  createPlaces,
  definePlaces,
  findClosedForm,
  findEmptiness,
  findIteration,
  getClosedFact,
  getClosedTotal,
  getFields,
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
  type ClosedForm,
  type Given,
  type Iteration,
  type Places,
} from "./proof-places";
import {
  addLinear,
  createBound,
  createCondition,
  EVERY_INTEGER,
  findLinear,
  getBoundText,
  getLinearText,
  getSymbolics,
  getTruth,
  getVariableLinear,
  getVariables,
  isAtLeastZero,
  isSameLinear,
  isSameValue,
  mentions,
  narrow,
  restoreConditions,
  substituteLinear,
  substituteText,
  substituteValue,
  type Interval,
  type Linear,
  type SequenceRead,
  type Symbols,
} from "./proof-symbols";
import {
  EMPTY_FACT,
  getCallSteps,
  getModelValueFact,
  getReachedFunctions,
  type StatePlace,
  type StepOptions,
} from "./proof-steps";
import {
  findGrowth,
  getGrowthFacts,
  getGrowthRanges,
  getRunsTerm,
  growState,
  holdsEnvironments,
  isGrowing,
  settleState,
  type LoopGrowth,
} from "./proof-growth";
import { emitArrival, type Arrival } from "./proof-growth-steps";
import { getEntryAt, getHeapParts, readEntry } from "./proof-heap-runs";
import {
  addInstance,
  getHeapSize,
  getTerm,
  HEAP_FIELDS,
  LOOP_PARAMETER,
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

interface StateFamily {
  state: Value;
  value: Value;
}

/** Iterations that end a loop in the same way. */
export interface LoopEnding {
  exits: TracedPath[];
  /** What the iteration after parameter ones leaves where it is one of exits. */
  last: Value;
  /** The loop's result after as many iterations as it makes. */
  result: Value;
}

interface ClosedLoop {
  count: number;
  forms: ClosedForm[];
}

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
  /** The values of the variables in bound that say nothing of counter, for which its facts hold too. */
  witnesses: ReadonlyMap<string, string>;
  /** The loop's state and value after parameter iterations. */
  state: Value;
  value: Value;
  /** The ranges of the other integers that the loop reads. */
  ranges: ReadonlyMap<string, Interval>;
  /** What the loop's proof takes of the other values that it reads. */
  given: readonly string[];
  /** What the loop's proof takes of the heaps that it reads. */
  heapFacts: readonly string[];
  places: Places;
  /** The heaps that the iterations append entries to, where they do. */
  growth: LoopGrowth | undefined;
  /** The sums that every iteration before the parameter made at least 0. */
  reached: Linear[];
  /** The sum that each iteration makes at least 0 and lowers. */
  measure: Linear;
  /** The iterations that go on. */
  iterations: Iteration[];
  endings: LoopEnding[];
  /** Whether reached doesn't show that the loop ends after only one number of iterations. */
  isVarying: boolean;
  /** The parts of the state that nothing reads, with when each is JS.tla's Empty. */
  emptiness: Emptiness[];
  closed: ClosedLoop | undefined;
}

const ITERATION_LIMIT = 8;
const COUNTING: Interval = { low: 0, high: Number.POSITIVE_INFINITY };
const ZERO: Linear = { terms: [], offset: 0 };
const ONE: Linear = { terms: [], offset: 1 };

const getCompletion = (result: Value) => applyFunction(result, "c");

const getCompletionType = (result: Value) => applyFunction(getCompletion(result), "type");

const getCompletionValue = (result: Value) => applyFunction(getCompletion(result), "value");

const EXIT_TYPES: ReadonlySet<string> = new Set(["break", "continue", "normal", "return", "throw"]);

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

const findHeapFacts = (symbols: Symbols, values: readonly Value[]) => [
  ...new Set(
    getSymbolics(symbols, values).flatMap((symbolic) =>
      symbolic.kind === "Pages"
        ? symbolic.runs.flatMap((run) => (run.gap === undefined ? [] : run.gap.facts))
        : [],
    ),
  ),
];

export interface ProofVariables {
  state: string[];
  bound: string[];
}

/** The variables that a definition over values takes. A term for a state still names the variables that the state overwrote. */
export const findBound = (
  symbols: Symbols,
  values: readonly Value[],
  variables: ProofVariables,
) => {
  const read = [
    ...findRanges(symbols, values).keys(),
    ...findGiven(symbols, values),
    ...findHeapFacts(symbols, values),
    ...getSymbolics(symbols, values).flatMap((symbolic) =>
      symbolic.kind === "Choice" ? [symbolic.subject] : [],
    ),
  ];
  return [
    ...variables.state,
    ...variables.bound.filter((name) => read.some((text) => mentions(text, name))),
  ];
};

const getNextState = (result: Value) => [applyFunction(result, "s"), getCompletionValue(result)];

const isStated = (path: TracedPath) => {
  const read = new Set([...path.reads.values()].flatMap((entry) => entry.facts));
  return path.facts.every((fact) => read.has(fact));
};

const findClosed = (
  symbols: Symbols,
  places: Places,
  iterations: readonly Iteration[],
  parameter: string,
  bounds: readonly Linear[],
): ClosedLoop | undefined => {
  const isCounting = (linear: Linear) =>
    linear.terms.every((term) => term.variable === parameter) &&
    bounds.some((bound) => isSameLinear(bound, linear));
  const iteration = iterations[0];
  if (
    iterations.length !== 1 ||
    !iteration.path.decisions.every(
      (decision) => decision.bounds.length > 0 && decision.bounds.every(isCounting),
    )
  ) {
    return undefined;
  }
  const count = Math.min(
    ...iteration.path.decisions
      .flatMap((decision) => decision.bounds)
      .flatMap((linear) =>
        linear.terms.map((term) => Math.floor(linear.offset / -term.coefficient) + 1),
      ),
  );
  const fields = getFields(places);
  const forms = fields.flatMap((place) => findClosedForm(symbols, places, iteration, place) ?? []);
  const isExact = forms.every((form) => Number.isSafeInteger(getClosedTotal(form, count).offset));
  return forms.length === fields.length && isExact ? { count, forms } : undefined;
};

interface LaterLoop {
  kind: "later";
  next: readonly Value[];
}

type LoopAttempt =
  | { kind: "none" }
  | { kind: "open"; start: Linear }
  | { kind: "summary"; summary: LoopSummary };

const summarizeLoop = (
  tracer: Tracer,
  args: readonly Value[],
  index: number,
  variables: ProofVariables,
): LoopAttempt => {
  let attempt = summarizeLoopFrom(tracer, args, index, variables, []);
  while (attempt.kind === "later")
    attempt = summarizeLoopFrom(tracer, args, index, variables, attempt.next);
  return attempt;
};

const summarizeLoopFrom = (
  tracer: Tracer,
  args: readonly Value[],
  index: number,
  variables: ProofVariables,
  later: readonly Value[],
): LoopAttempt | LaterLoop => {
  const symbols = tracer.symbols;
  const [context, loop] = [args[1], args[2]];
  const start = [args[0], args[3]];
  const parameter = `${LOOP_PARAMETER}${index}`;
  const isGoing = (path: TracedPath) => getCompletionType(path.result) === "iterate";
  const first = traceIteration(tracer, args.slice(0, 4), symbols.intervals, symbols.known).filter(
    isGoing,
  );
  if (first.length === 0) return { kind: "none" };
  symbols.intervals.set(parameter, COUNTING);
  const ranges = findRanges(symbols, args.slice(0, 4));
  const heapFacts = findHeapFacts(symbols, args.slice(0, 4));
  const given = findGiven(symbols, args.slice(0, 4)).filter((fact) => !heapFacts.includes(fact));
  const bound = findBound(symbols, args.slice(0, 4), variables);
  const places = createPlaces(
    index,
    parameter,
    bound,
    first.map((path) => path.intervals),
  );
  const growth = findGrowth(
    symbols,
    index,
    parameter,
    bound,
    args[0],
    first.map((path) => applyFunction(path.result, "s")),
  );
  if (growth !== undefined && !holdsEnvironments(symbols, args[0])) return { kind: "none" };
  const settle = (states: readonly Value[]) => {
    const settled = settleState(tracer, growth, states[0], args[0]);
    return settled === undefined ? [] : [[settled, states[1]]];
  };
  const [settledStart] = settle(start);
  const firsts = first.flatMap((path) => settle(getNextState(path.result)));
  if (settledStart === undefined || firsts.length < first.length) return { kind: "none" };
  const family = settledStart.map((inner, position) =>
    generalize(
      symbols,
      places,
      inner,
      firsts.map((after) => after[position]),
      later.at(position),
    ),
  );
  const state = growState(symbols, growth, family[0], args[0]);
  const value = family[1];
  const growing = growth === undefined ? undefined : getGrowthRanges(growth);
  const known = growing?.known ?? [];
  const intervals = new Map([
    ...ranges,
    ...places.intervals,
    ...(growing?.intervals ?? []),
    [parameter, COUNTING] as const,
  ]);
  const stepped = [state, context, loop, value];
  const getBounds = (path: TracedPath) => path.decisions.flatMap((decision) => decision.bounds);
  const going = traceIteration(tracer, stepped, intervals, known).filter(isGoing).map(getBounds);
  const isVarying = (linear: Linear) =>
    linear.terms.some((term) => term.variable !== parameter && mentions(term.variable, parameter));
  const texts = going.map((bounds) => new Set(bounds.map(getLinearText)));
  const getPast = (linear: Linear) =>
    substituteLinear(linear, parameter, getVariableLinear(parameter, -1));
  const getFirstPast = (linear: Linear) => substituteLinear(getPast(linear), parameter, ZERO);
  const shared = (going[0] ?? []).filter(
    (linear) => !isVarying(linear) && texts.every((others) => others.has(getLinearText(linear))),
  );
  const bounds = shared.filter((linear) => isAtLeastZero(symbols, getFirstPast(linear)));
  const getCoefficient = (linear: Linear) =>
    linear.terms.find((term) => term.variable === parameter)?.coefficient ?? 0;
  const falling = bounds.find((linear) => getCoefficient(linear) < 0);
  if (falling === undefined) {
    const open = shared.find((linear) => getCoefficient(linear) < 0);
    return open === undefined ? { kind: "none" } : { kind: "open", start: getFirstPast(open) };
  }
  if (bounds.some((linear) => getCoefficient(linear) > 0)) {
    return { kind: "none" };
  }
  const reached = bounds.map(getPast);
  const endings = new Map<Value, Value>();
  const growths = new Set<Value>();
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
        const after = applyFunction(result, "s");
        if (
          growth === undefined ||
          (isGrowing(symbols, growth, after, state) && holdsEnvironments(symbols, after))
        ) {
          growths.add(result);
        }
        return result;
      },
      intervals,
      ITERATION_LIMIT,
      [...reached, ...known],
    ),
  );
  const iterations = paths
    .filter(isGoing)
    .flatMap((path) =>
      growths.has(path.result)
        ? settle(getNextState(path.result)).flatMap(
            (after) => findIteration(symbols, places, path, family, after) ?? [],
          )
        : [],
    );
  const goings = paths.filter(isGoing);
  if (later.length === 0 && iterations.length === 0 && goings.length === 1) {
    const [next] = settle(getNextState(goings[0].result));
    if (next !== undefined) return { kind: "later", next };
  }
  const closed =
    later.length === 0 ? undefined : findClosed(symbols, places, iterations, parameter, bounds);
  if (later.length > 0 && closed === undefined) return { kind: "none" };
  const exits = paths.filter((path) => EXIT_TYPES.has(String(getCompletionType(path.result))));
  if (
    iterations.length === 0 ||
    exits.length === 0 ||
    exits.length + iterations.length < paths.length ||
    !paths.every(isStated)
  ) {
    return { kind: "none" };
  }
  const groups: { exits: TracedPath[]; last: Value }[] = [];
  for (const exit of exits) {
    const last = endings.get(exit.result) ?? exit.result;
    const group = groups.find((other) => isSameValue(symbols, other.last, last));
    if (group === undefined) groups.push({ exits: [exit], last });
    else group.exits.push(exit);
  }
  const emptiness = findEmptiness(places, iterations);
  const stated = [
    ...reached.map(getBoundText),
    joinConditions([...exits, ...iterations.map((iteration) => iteration.path)]),
  ];
  const isAssuming = paths.some((path) => path.assumed.length > 0);
  const witnesses = isAssuming
    ? new Map<string, string>()
    : findWitnesses(
        bound.filter((name) => !stated.some((text) => mentions(text, name))),
        ranges,
        [...given, ...heapFacts],
      );
  const counted = bound.filter((name) => !witnesses.has(name));
  const counter = `JsLoopN${index}${counted.length === 0 ? "" : `(${counted.join(", ")})`}`;
  const summary: LoopSummary = {
    name: `JsLoop${index}`,
    calls: [],
    parameter,
    bound,
    counter,
    witnesses,
    state,
    value,
    ranges,
    given,
    heapFacts,
    places,
    growth,
    reached,
    measure: addLinear(falling, ONE, 1),
    iterations,
    endings: groups.map((group) => ({
      ...group,
      result: substituteValue(
        symbols,
        group.last,
        parameter,
        getVariableLinear(counter),
        getOpaqueValues(symbols, places, emptiness, counter),
      ),
    })),
    isVarying:
      groups.length > 1 ||
      exits.some((exit) => getBounds(exit).some(isVarying)) ||
      going.some((others) =>
        others.some(
          (linear) =>
            getCoefficient(linear) !== 0 &&
            !bounds.some((inner) => getLinearText(inner) === getLinearText(linear)),
        ),
      ),
    emptiness,
    closed,
  };
  return { kind: "summary", summary };
};

const findWitnesses = (
  names: readonly string[],
  ranges: ReadonlyMap<string, Interval>,
  given: readonly string[],
) => {
  const facts = [...[...ranges].map((entry) => getRangeText(entry[0], entry[1])), ...given];
  const witnesses = new Map<string, string>();
  for (const name of names) {
    const own = facts.filter((fact) => mentions(fact, name));
    const range = ranges.get(name);
    const length = ranges.get(`Len(${name})`);
    const isSequence = given.some((fact) => fact.startsWith(`${name} \\in Seq(`));
    if (own.length === 1 && range !== undefined && Number.isFinite(range.low)) {
      witnesses.set(name, `(${range.low})`);
    } else if (own.length === 1 && own[0] === `${name} \\in BOOLEAN`) {
      witnesses.set(name, "TRUE");
    } else if (isSequence && (own.length === 1 || (own.length === 2 && length?.low === 0))) {
      witnesses.set(name, "<<>>");
    }
  }
  return witnesses;
};

/** The formula that the sums that every iteration before the parameter made at least 0 still are. */
export const getReachedText = (summary: LoopSummary) =>
  summary.reached.map(getBoundText).join(" /\\ ");

/** The iterations that end the loop. */
export const getExits = (summary: LoopSummary) => summary.endings.flatMap((ending) => ending.exits);

const joinConditions = (paths: readonly TracedPath[]) =>
  paths.map((path) => `(${getCondition(path)})`).join(" \\/ ");

const getStopText = (summary: LoopSummary) => joinConditions(getExits(summary));

const PAST = "jsPast";

const getPastText = (summary: LoopSummary, count: string) => {
  const goes = joinConditions(summary.iterations.map((iteration) => iteration.path));
  return `\\A ${PAST} \\in 0..(${count} - 1) : ${substituteText(goes, summary.parameter, PAST)}`;
};

const getAssumed = (paths: readonly TracedPath[]) =>
  paths.flatMap((path) =>
    path.assumed.length === 0 ? [] : [`(${getCondition(path)} => (${path.assumed.join(" /\\ ")}))`],
  );

const getPaths = (summary: LoopSummary) => [
  ...summary.iterations.map((iteration) => iteration.path),
  ...getExits(summary),
];

/** Whether an iteration of the loop asks that its integers are in range. */
export const isSafe = (summary: LoopSummary) => getAssumed(getPaths(summary)).length > 0;

const isSplit = (summary: LoopSummary) => summary.endings.length > 1;

/** The operator that states that the integers of each iteration that the loop makes are in range. */
export const getSafeTerm = (summary: LoopSummary) =>
  `${getOperatorName("JsSafe", summary)}${getBoundArguments(summary)}`;

const getOperatorName = (prefix: string, summary: LoopSummary) =>
  `${prefix}${summary.name.slice("JsLoop".length)}`;

const getBoundArguments = (summary: LoopSummary) =>
  summary.bound.length === 0 ? "" : `(${summary.bound.join(", ")})`;

const getCountedNames = (summary: LoopSummary) =>
  summary.bound.filter((name) => !summary.witnesses.has(name));

const getCountedTerm = (summary: LoopSummary) => {
  const names = getCountedNames(summary);
  return `${getOperatorName("JsCounted", summary)}${names.length === 0 ? "" : `(${names.join(", ")})`}`;
};

const getCountedFacts = (summary: LoopSummary, facts: readonly string[]) =>
  facts.filter((fact) => ![...summary.witnesses.keys()].some((name) => mentions(fact, name)));

const getAssumptions = (summary: LoopSummary) => [...getGivenFacts(summary), ...summary.heapFacts];

const getLastAssumed = (summary: LoopSummary) => {
  const last = `(${summary.counter} - 1)`;
  return [
    ...getAssumed(summary.iterations.map((iteration) => iteration.path)).map(
      (assumed) =>
        `(${summary.counter} = 0 \\/ (${last} \\in Nat /\\ ${substituteText(assumed, summary.parameter, last)}))`,
    ),
    ...getAssumed(getExits(summary)).map((assumed) =>
      substituteText(assumed, summary.parameter, summary.counter),
    ),
  ];
};

const getTotalFacts = (summary: LoopSummary, count: string) => {
  const closed = summary.closed;
  return closed === undefined
    ? []
    : closed.forms.map(
        (form) =>
          `${substituteText(form.place.term, summary.parameter, count)} = ${getLinearText(getClosedTotal(form, closed.count))}`,
      );
};

const getCounterFacts = (summary: LoopSummary) => [
  `${summary.counter} \\in Nat`,
  `(${substituteText(`(${getReachedText(summary)}) /\\ (${getStopText(summary)})`, summary.parameter, summary.counter)})`,
  ...(summary.isVarying ? [`(${getPastText(summary, summary.counter)})`] : []),
  ...getPlaceFacts(summary.places, summary.counter),
  ...getEmptinessFacts(summary.places, summary.emptiness, summary.counter),
  ...getTotalFacts(summary, summary.counter),
  ...(summary.growth === undefined ? [] : getGrowthFacts(summary.growth, summary.counter)),
  ...getLastAssumed(summary),
];

/** What the lemma of summary says of the number of iterations that it makes. */
export const getCounterFact = (summary: LoopSummary) => getCounterFacts(summary).join(" /\\ ");

/** Defines the operators that give what the loop leaves in each place and the number of iterations that it makes. */
export const defineLoop = (summary: LoopSummary, terms: Terms) => {
  definePlaces(summary.places, summary.iterations, terms);
  const assumed = getAssumed(getPaths(summary));
  const assumptions = getAssumptions(summary);
  const read = isRunning(summary.places) ? getGiven(summary) : undefined;
  const counted = getCountedFacts(summary, assumptions);
  terms.definitions.push(
    ...(read === undefined
      ? []
      : [`${read.term} == ${read.facts.map((fact) => `(${fact})`).join(" /\\ ")}`]),
    ...(assumptions.length === 0
      ? []
      : [
          `${getOperatorName("JsGiven", summary)}${getBoundArguments(summary)} == ${assumptions.map((fact) => `(${fact})`).join(" /\\ ")}`,
        ]),
    `${getCountedTerm(summary)} == ${counted.length === 0 ? "TRUE" : counted.map((fact) => `(${fact})`).join(" /\\ ")}`,
    `${summary.counter} == CHOOSE ${summary.parameter} \\in Nat : (${getReachedText(summary)}) /\\ (${getStopText(summary)})${summary.isVarying ? ` /\\ (${getPastText(summary, summary.parameter)})` : ""}`,
    ...(assumed.length === 0
      ? []
      : [
          `${getSafeTerm(summary)} == \\A ${summary.parameter} \\in Nat : (${getReachedText(summary)}) => ${assumed.join(" /\\ ")}`,
        ]),
  );
};

const takeRead = (symbols: Symbols, summary: LoopSummary, term: string, read: SequenceRead) => {
  const counter = getVariableLinear(summary.counter);
  const substitute = (text: string) => substituteText(text, summary.parameter, summary.counter);
  if (!mentions(term, summary.parameter) || symbols.reads.has(substitute(term))) return;
  for (const [variable, interval] of read.intervals) {
    symbols.intervals.set(substitute(variable), interval);
  }
  symbols.reads.set(substitute(term), {
    ...read,
    value: substituteValue(symbols, read.value, summary.parameter, counter),
    intervals: read.intervals.map((entry) => [substitute(entry[0]), entry[1]] as const),
    facts: read.facts.map(substitute),
    lemmas: [...read.lemmas, getOperatorName("JsCounts", summary)],
    definitions: [...read.definitions, getOperatorName("JsCounted", summary)],
  });
};

const takeEnding = (symbols: Symbols, summary: LoopSummary): LoopEnding => {
  const counter = getVariableLinear(summary.counter);
  let open = summary.endings.flatMap((ending) => ending.exits.map((path) => ({ ending, path })));
  for (let index = 0; ; index++) {
    const first = open[0];
    if (summary.isVarying) {
      for (const [term, read] of first.path.reads) {
        if (open.every((entry) => entry.path.reads.has(term)))
          takeRead(symbols, summary, term, read);
      }
    }
    if (open.length > 1 && open.every((entry) => entry.ending === first.ending))
      return first.ending;
    const decision = first.path.decisions.at(index);
    if (decision === undefined) return first.ending;
    const holding = open.filter((entry) => entry.path.decisions[index].value);
    if (holding.length === 0 || holding.length === open.length) {
      for (const bound of decision.bounds) {
        narrow(symbols, substituteLinear(bound, summary.parameter, counter));
      }
      continue;
    }
    const taken = holding[0].path.decisions[index];
    const condition = substituteValue(
      symbols,
      createCondition(symbols, taken.text, taken.bounds),
      summary.parameter,
      counter,
    );
    const isHeld = getTruth(symbols, condition, "how a loop ends");
    open = open.filter((entry) => entry.path.decisions[index].value === isHeld);
  }
};

const takeSummary = (symbols: Symbols, summary: LoopSummary) => {
  const counter = getVariableLinear(summary.counter);
  symbols.intervals.set(summary.counter, COUNTING);
  for (const [variable, interval] of getPlaceIntervals(summary.places, summary.counter)) {
    symbols.intervals.set(variable, interval);
  }
  const growing = summary.growth === undefined ? undefined : getGrowthRanges(summary.growth);
  for (const [variable, interval] of growing?.intervals ?? []) {
    symbols.intervals.set(substituteText(variable, summary.parameter, summary.counter), interval);
  }
  for (const bound of [...summary.reached, ...(growing?.known ?? [])]) {
    narrow(symbols, substituteLinear(bound, summary.parameter, counter));
  }
  for (const [term, read] of getStartReads(summary.places)) symbols.reads.set(term, read);
  if (isSafe(summary)) symbols.assumed.push(getSafeTerm(summary));
  symbols.facts.push(getCounterFact(summary));
  return takeEnding(symbols, summary).result;
};

const findLoop = (
  tracer: Tracer,
  args: readonly Value[],
  index: number,
  variables: ProofVariables,
): LoopAttempt => {
  try {
    return summarizeLoop(tracer, args, index, variables);
  } catch (error) {
    if (!(error instanceof TlaTypeScriptError || error instanceof TlaEvaluationError)) throw error;
    return { kind: "none" };
  }
};

/** Summarizes each LoopFrom call that goes through a family of states, over the variables that proofs bind. */
export const createLoopSummaries = (variables: ProofVariables) => {
  const summaries: LoopSummary[] = [];
  let attempts = 0;
  const findSummary = (tracer: Tracer, args: readonly Value[]): LoopSummary | undefined => {
    for (;;) {
      const symbols = tracer.symbols;
      const ranges = findRanges(symbols, args);
      const known = summaries.find(
        (summary) =>
          summary.calls[0].every((value, index) => isSameValue(symbols, value, args[index])) &&
          isWithinRanges(ranges, summary.ranges) &&
          summary.reached.every((linear) =>
            isAtLeastZero(symbols, substituteLinear(linear, summary.parameter, ZERO)),
          ),
      );
      if (known !== undefined) return known;
      attempts += 1;
      const attempt = findLoop(tracer, args, attempts, variables);
      if (attempt.kind === "summary") {
        summaries.push(attempt.summary);
        return attempt.summary;
      }
      const isStarted =
        attempt.kind === "open" &&
        getTruth(symbols, createBound(symbols, [attempt.start]), "a loop's bound");
      if (!isStarted) return undefined;
    }
  };
  const summarize: Summarize = (tracer, operator, args) => {
    if (operator !== "LoopFrom") return undefined;
    const symbols = tracer.symbols;
    const summary = findSummary(tracer, args);
    if (summary === undefined) return undefined;
    summary.calls.push(args);
    return {
      result: takeSummary(symbols, summary),
      calls: [],
      callback: undefined,
      lemma: {
        names: [summary.name],
        definitions: [
          ...(symbols.assumed.length === 0 ? [] : ["JsIntRange", "IntLimit"]),
          ...(getAssumptions(summary).length === 0 ? [] : [getOperatorName("JsGiven", summary)]),
          ...(isSplit(summary) ? [getOperatorName("JsEnding", summary)] : []),
        ],
        application: undefined,
        facts: [],
        fact: getCounterFact(summary),
        premise: undefined,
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
    const parts = getHeapParts(symbols, applyFunction(state, field));
    for (let offset = getHeapSize(parts.front); offset > 0; offset--) {
      const found = findCounting(symbols, readEntry(parts.front, offset), summary.parameter);
      if (found !== undefined) {
        return { ...found, place: { state, field, index: { terms: [], offset } } };
      }
    }
    for (const run of parts.runs) {
      const start = findLinear(symbols, run.start);
      if (
        start === undefined ||
        start.terms.some((term) => mentions(term.variable, summary.parameter))
      )
        continue;
      for (const [position, entry] of run.entries.entries()) {
        const found = findCounting(symbols, entry, summary.parameter);
        if (found !== undefined) {
          const index = addLinear(start, { terms: [], offset: position + 1 }, 1);
          return { ...found, place: { state, field, index } };
        }
      }
    }
  }
  return undefined;
};

const indent = (lines: readonly string[]) => lines.map((line) => `  ${line}`);

const getGivenFacts = (summary: LoopSummary) => [
  ...[...summary.ranges].map((entry) => getRangeText(entry[0], entry[1])),
  ...summary.given,
];

/** What the loop's lemmas take of the values that it reads, where they take anything. */
export const getGiven = (summary: LoopSummary): Given | undefined => {
  const facts = getGivenFacts(summary);
  return facts.length === 0
    ? undefined
    : { term: `${getOperatorName("JsRead", summary)}${getBoundArguments(summary)}`, facts };
};

/** The family of the states in which ending leaves the loop, which is the loop's own where the last iteration changes nothing. */
export const getExitState = (symbols: Symbols, summary: LoopSummary, ending: LoopEnding) => {
  const state = applyFunction(ending.last, "s");
  return isSameValue(symbols, state, summary.state) ? summary.state : state;
};

/** What an iteration that goes on gives where it leaves state and value. */
export const getArrived = (summary: LoopSummary, state: Value, value: Value) =>
  updateFunction(
    updateFunction(summary.iterations[0].path.result, ["s"], 0, () => state),
    ["c", "value"],
    0,
    () => value,
  );

/** Whether the lemma of summary takes its induction from JsSums. */
export const usesNaturals = (summary: LoopSummary) =>
  isRunning(summary.places) || summary.growth !== undefined || summary.isVarying;

const writeGrowthStart = (
  summary: LoopSummary,
  growth: LoopGrowth,
  options: Omit<StepOptions, "level" | "used" | "unfolded">,
) => {
  const terms = options.terms;
  const [state, context, loop, value] = summary.calls[0];
  const getRuns = (count: string) => getRunsTerm(growth, count);
  const parameter = growth.parameter;
  const path: TracedPath = {
    decisions: [],
    assumed: [],
    intervals: new Map(),
    known: [],
    facts: [],
    reads: new Map(getStartReads(summary.places)),
    result: getArrived(summary, state, value),
    calls: [],
  };
  const family = getTerm(summary.state, terms).replace(/\(.*$/, "");
  const steps = nameApart(terms, () =>
    getCallSteps(path, { ...options, level: 2, used: [], unfolded: [] }, [], (inner) =>
      emitArrival(
        {
          growth,
          family: summary.state,
          result: path.result,
          count: "0",
          cited: ["<1>21"],
          definitions: [],
        },
        inner,
      ),
    ),
  );
  return [
    `<1>21. ${getRuns("0")} = ${getTerm(path.result, terms)} /\\ \\A ${parameter} \\in Nat : ${getRuns(`${parameter} + 1`)} = ProgramLoopIteration(${getRuns(parameter)}.s, ${getTerm(context, terms)}, ${getTerm(loop, terms)}, ${getRuns(parameter)}.c.value)`,
    `  BY JsLoopRunNext DEF JsRuns${growth.index}`,
    `<1>20. ${substituteText(getTerm(summary.state, terms), parameter, "0")} = ${getTerm(state, terms)} /\\ Kept(0)`,
    ...indent(steps.lines),
    `  <2> QED BY JsSMT, ${steps.roots.join(", ")} DEF Kept, Runs, ${family}`,
  ];
};

const writeClosedLemma = (summary: LoopSummary, premises: readonly string[]) => {
  const closed = summary.closed;
  if (closed === undefined) return [];
  const read = getGiven(summary);
  const places = summary.places;
  const parameter = summary.parameter;
  const next = `${parameter} + 1`;
  const cited = read === undefined ? "" : ", <1>0";
  const getReached = (count: string) => substituteText(getReachedText(summary), parameter, count);
  const getFacts = (count: string) =>
    closed.forms.map((form) => getClosedFact(places, form, count)).join(" /\\ ");
  const path = summary.iterations[0].path;
  const given = [
    ...(getAssumptions(summary).length === 0 ? [] : [getOperatorName("JsGiven", summary)]),
    ...(isSafe(summary) ? [getOperatorName("JsSafe", summary)] : []),
  ];
  return [
    [
      `LEMMA ${getOperatorName("JsAtClosed", summary)} ==`,
      ...(premises.length === 0 ? [] : [`  ASSUME ${premises.join(", ")}`, "  PROVE"]),
      `  ${getTotalFacts(summary, String(closed.count)).join(" /\\ ")}`,
      `<1> DEFINE T == {jsCount \\in Nat : (${getReached("jsCount")}) => ${getFacts("jsCount")}}`,
      ...(read === undefined
        ? []
        : [
            `<1>0. ${[read.term, ...read.facts].join(" /\\ ")}`,
            `  BY DEF ${[getOperatorName("JsRead", summary), ...given].join(", ")}`,
          ]),
      "<1>1. 0 \\in T",
      `  BY SMT, JsAtStart${places.index}, JsSquareNext${cited}`,
      `<1>2. ASSUME NEW ${parameter} \\in Nat, ${parameter} \\in T PROVE ${next} \\in T`,
      `  <2> SUFFICES ASSUME ${getReached(next)} PROVE ${getFacts(next)}`,
      "    OBVIOUS",
      `  <2>1. ${[getReachedText(summary), getCondition(path), ...path.assumed].join(" /\\ ")}`,
      `    BY SMT${given.length === 0 ? "" : ` DEF ${given.join(", ")}`}`,
      `  <2>2. ${getPlaceFacts(places, parameter).join(" /\\ ")}`,
      `    BY JsAtTyped${places.index}${cited} DEF JsPlaces${places.index}, JsLists`,
      `  <2> QED BY SMT, <1>2, <2>1, <2>2, JsAtNext${places.index}_1, JsSquareNext${cited} DEF JsIntRange`,
      "<1>3. \\A jsCount \\in Nat : jsCount \\in T",
      "  <2> HIDE DEF T",
      "  <2> QED BY <1>1, <1>2, JsNaturals",
      `<1>4. ${getFacts(String(closed.count))}`,
      "  BY <1>3",
      `<1>5. ${getPlaceFacts(places, String(closed.count)).join(" /\\ ")}`,
      `  BY JsAtTyped${places.index}${cited} DEF JsPlaces${places.index}, JsLists`,
      `<1>6. JsSquare(${closed.count}) = ${closed.count ** 2}`,
      "  BY SMT DEF JsSquare",
      `<1> QED BY SMT, <1>4, <1>5, <1>6${cited} DEF JsIntRange`,
    ].join("\n"),
  ];
};

/** A theorem that the summary's LoopFrom call finishes with its result from every start, by induction. */
export const writeLoopLemma = (
  summary: LoopSummary,
  options: Omit<StepOptions, "level" | "used" | "unfolded">,
) => {
  const terms = options.terms;
  if (summary.emptiness.length > 0) {
    options.facts.set(EMPTY_FACT, getModelValueFact("Empty", options.modelValues));
  }
  const parameter = summary.parameter;
  const substitute = (text: string, argument: string) => substituteText(text, parameter, argument);
  const start = getTerm(summary.calls[0][0], terms);
  startScope(terms);
  const family = getTerm(summary.state, terms);
  const value = getTerm(summary.value, terms);
  const context = getTerm(summary.calls[0][1], terms);
  const loop = getTerm(summary.calls[0][2], terms);
  const next = getTerm(getArrived(summary, summary.state, summary.value), terms);
  const lasts = summary.endings.map((ending) => getTerm(ending.last, terms));
  const ending = `${getOperatorName("JsEnding", summary)}(${[...summary.bound, parameter].join(", ")})`;
  const exit = isSplit(summary) ? ending : lasts[0];
  const endings = isSplit(summary) ? [getOperatorName("JsEnding", summary)] : [];
  if (isSplit(summary)) {
    const choice = summary.endings
      .slice(0, -1)
      .reduceRight(
        (rest, other, index) =>
          `IF ${joinConditions(other.exits)} THEN ${lasts[index]} ELSE ${rest}`,
        lasts[lasts.length - 1],
      );
    terms.definitions.push(`${ending} == ${choice}`);
  }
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
      : `${separator.place.index === undefined ? `${family}.${separator.place.field}` : `HeapGet(${family}.${separator.place.field}, ${getLinearText(separator.place.index)})`}${separator.fields} = ${getLinearText(separator.linear)}`;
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
  const growth = summary.growth;
  const isCompared =
    isRunning(summary.places) &&
    summary.iterations.some((iteration) =>
      iteration.path.decisions.some((decision) =>
        decision.bounds.some((bound) =>
          bound.terms.some((term) => term.variable.startsWith(`JsAt${summary.places.index}(`)),
        ),
      ),
    );
  const reach = growth === undefined ? "Reached" : "Passed";
  const keeping = growth === undefined ? "" : ` /\\ Kept(${parameter} + 1)`;
  const getSeparatorFunctions = () => {
    if (separator?.place.index === undefined) return [];
    const heap = applyFunction(separator.place.state, separator.place.field);
    const entry = getEntryAt(terms.symbols, heap, separator.place.index);
    return getReachedFunctions(getTerm(entry, terms), terms);
  };
  const getArrival = (result: Value): Arrival[] =>
    growth === undefined
      ? []
      : [
          {
            growth,
            family: summary.state,
            result,
            count: `${parameter} + 1`,
            cited: ["<1>21"],
            definitions: ["Runs"],
          },
        ];
  const given =
    getAssumptions(summary).length === 0 ? undefined : getOperatorName("JsGiven", summary);
  const unfolded = [
    ...(given === undefined ? [] : [given]),
    "Reached",
    ...(growth === undefined ? [] : ["Kept"]),
  ];
  const writeCases = (
    paths: readonly TracedPath[],
    families: readonly StateFamily[],
    argument: string,
    arrivals: readonly Arrival[] = [],
    unfoldings: readonly string[] = growth === undefined ? [] : ["Kept", "Runs"],
  ) =>
    paths.flatMap((path, index) => {
      const label = `<2>${index + 1}`;
      const assumed = path.assumed.join(" /\\ ");
      const used = [
        ...(isRunning(summary.places) ? ["<2>0"] : []),
        label,
        ...(assumed === "" ? [] : ["<3>0"]),
      ];
      const steps = nameApart(terms, () => {
        const arrival = arrivals.at(index);
        if (arrival === undefined) {
          addInstance(
            terms,
            applyFunction(path.result, "s"),
            families[index].state,
            new Map([[parameter, argument]]),
          );
        }
        addInstance(
          terms,
          getCompletionValue(path.result),
          families[index].value,
          new Map([[parameter, argument]]),
        );
        const inner = getCallSteps(
          path,
          { ...options, level: 3, used, unfolded },
          separator === undefined ? [] : [separator.place],
          arrival === undefined
            ? undefined
            : (stepContext) =>
                emitArrival(
                  { ...arrival, cited: [...arrival.cited, ...stepContext.steps.roots] },
                  stepContext,
                ),
        );
        return { ...inner, read: getSeparatorFunctions() };
      });
      const defined = [...unfoldings, ...steps.read];
      return [
        `  ${label}. CASE ${getCondition(path)}`,
        ...(assumed === ""
          ? []
          : [
              `    <3>0. ${assumed}`,
              `      BY JsSMT, ${label} DEF ${[getOperatorName("JsSafe", summary), ...unfolded].join(", ")}`,
            ]),
        ...indent(indent(steps.lines)),
        `    <3> QED BY JsSMT, ${[...steps.roots, ...(isFinite ? steps.domains : [])].join(", ")}${defined.length === 0 ? "" : ` DEF ${defined.join(", ")}`}`,
      ];
    });
  const going = summary.iterations.map((iteration, index) => ({
    ...iteration.path,
    reads: new Map([
      ...iteration.path.reads,
      ...getNextReads(terms.symbols, summary.places, iteration, index),
    ]),
  }));
  const goes = joinConditions(going);
  const iterationLines = writeCases(
    going,
    going.map(() => summary),
    `${parameter} + 1`,
    going.flatMap((path) => getArrival(path.result)),
  );
  const exits = getExits(summary);
  const exitLines = writeCases(
    exits,
    summary.endings.flatMap((other) =>
      other.exits.map(() => ({
        state: getExitState(terms.symbols, summary, other),
        value: getCompletionValue(other.last),
      })),
    ),
    parameter,
    [],
    endings,
  );
  const getLabels = (paths: readonly unknown[]) =>
    paths.map((_path, index) => `<2>${index + 1}`).join(", ");
  const read = getGiven(summary);
  const reading = read === undefined ? "" : `${read.term} /\\ `;
  const placedLines = isRunning(summary.places)
    ? [`  <2>0. ${reading}${placed}`, `    BY <1>0${read === undefined ? "" : ", <1>30"}`]
    : [];
  const assumptions = [
    ...summary.bound.map((variable) => `NEW ${variable}`),
    ...(given === undefined ? [] : [`${given}${getBoundArguments(summary)}`]),
  ];
  const premises = [...assumptions, ...(isAssuming ? [getSafeTerm(summary)] : [])];
  const unfoldRun = (label: string, argument: string, chunk: string, cited: string) => [
    `${label}1. JsPremise_LoopRun(${args(argument, chunk)})`,
    `  BY JsSMT${cited} DEF JsPremise_LoopRun`,
    `${label}2. JsDomain_LoopRun(${args(argument, chunk)})`,
    `  BY JsSMT, ${label}1, JsEnter_LoopRun`,
    `${label}3. ${run(argument, chunk)} = JsBody_LoopRun(${args(argument, chunk)})`,
    `  BY JsSMT, ${label}2, JsUnfold_LoopRun`,
  ];
  const getPast = (first: string, count: string) =>
    summary.isVarying ? ` /\\ Past(${first}, ${count})` : "";
  const citeEnding = (label: string) => (endings.length === 0 ? "" : `${label}, <1>29`);
  const citePast = (label: string) => (summary.isVarying ? `, ${label}` : "");
  const endsAt = (call: string) =>
    `\\E jsEnd \\in Nat : jsEnd >= ${parameter} /\\ Reached(jsEnd) /\\ Stops(jsEnd)${getPast(parameter, "jsEnd")} /\\ ${call} = ${ended("jsEnd")}`;
  const goesTo = (chunk: string) =>
    `\\E jsNext \\in Nat : jsNext > ${parameter} /\\ Reached(jsNext)${getPast(parameter, "jsNext")} /\\ ${run(parameter, chunk)} = ${step("jsNext")}`;
  const chunk = getTerm(summary.calls[0][4], terms);
  const growthLines = growth === undefined ? [] : writeGrowthStart(summary, growth, options);
  const starts =
    growth === undefined
      ? args("0", chunk)
      : args("0", chunk).replace(substitute(family, "0"), () => start);
  const induct = (level: string, predicate: string, cited: readonly string[]) =>
    usesNaturals(summary)
      ? [
          `${level} DEFINE T == {jsCount \\in Nat : ${predicate}(jsCount)}`,
          `${level}8. 0 \\in T /\\ \\A jsCount \\in Nat : jsCount \\in T => jsCount + 1 \\in T`,
          `  BY ${cited.join(", ")}`,
          `${level}9. \\A jsCount \\in Nat : jsCount \\in T`,
          `  ${level.replace("2", "3")} HIDE DEF T`,
          `  ${level.replace("2", "3")} QED BY ${level}8, JsNaturals`,
          `${level} QED BY ${level}9`,
        ]
      : [`${level} QED BY ${cited.join(", ")}, NatInduction, Isa`];
  const pick = (text: string) => text.replace(/^\\E/, "PICK");
  return [
    ...writeEmptinessLemmas(summary.places, summary.emptiness, EMPTY_FACT),
    ...writePlaceLemmas(summary.places, summary.iterations, read, terms),
    ...writeClosedLemma(summary, premises),
    `THEOREM ${summary.name} ==`,
    ...(premises.length === 0 ? [] : [`  ASSUME ${premises.join(", ")}`, "  PROVE"]),
    `  (${substitute(getReachedText(summary), "0")}) =>`,
    `    /\\ JsDomain_LoopFrom(${starts})`,
    `    /\\ LoopFrom(${starts}) = ${ended(summary.counter)}`,
    `    /\\ ${getCounterFact(summary)}`,
    ...(growth === undefined
      ? [`<1> DEFINE Reached(${parameter}) == ${getReachedText(summary)}`]
      : [
          `<1> DEFINE Runs(${parameter}) == ${getRunsTerm(growth, parameter)}.s = ${family} /\\ ${getRunsTerm(growth, parameter)}.c.value = ${value}`,
          `<1> DEFINE Kept(${parameter}) == Runs(${parameter}) /\\ ${getGrowthFacts(growth, parameter).join(" /\\ ")}`,
          `<1> DEFINE Passed(${parameter}) == ${getReachedText(summary)}`,
          `<1> DEFINE Reached(${parameter}) == ${getReachedText(summary)} /\\ Kept(${parameter})`,
        ]),
    `<1> DEFINE Goes(${parameter}) == ${goes}`,
    `<1> DEFINE Stops(${parameter}) == ${getStopText(summary)}`,
    ...(summary.isVarying
      ? [
          `<1> DEFINE Past(jsFirst, jsCount) == \\A ${PAST} \\in jsFirst..(jsCount - 1) : Goes(${PAST})`,
        ]
      : []),
    `<1> DEFINE RunOk(${parameter}, jsK) == \\/ ${endsAt(run(parameter, "jsK"))}`,
    `                              \\/ ${goesTo("jsK")}`,
    `<1> DEFINE FromOk(${parameter}, jsK) == JsDomain_LoopFrom(${args(parameter, "jsK")}) /\\ ${endsAt(from(parameter, "jsK"))}`,
    `<1> DEFINE P(jsK) == \\A ${parameter} \\in Nat : Reached(${parameter}) => JsDomain_LoopRun(${args(parameter, "jsK")}) /\\ RunOk(${parameter}, jsK)`,
    `<1> DEFINE S(jsN) == \\A ${parameter} \\in Nat, jsK \\in Nat : Reached(${parameter}) /\\ ${measure} <= jsN => FromOk(${parameter}, jsK)`,
    `<1> HIDE DEF ${growth === undefined ? "" : "Runs, Kept, Passed, "}Reached, Goes, Stops, ${summary.isVarying ? "Past, " : ""}RunOk, FromOk, P, S`,
    ...(given === undefined ? [] : [`<1> USE DEF ${given}`]),
    ...growthLines,
    ...(isRunning(summary.places)
      ? [
          ...(read === undefined
            ? []
            : [`<1>30. ${read.term}`, `  BY DEF ${getOperatorName("JsRead", summary)}`]),
          `<1>0. \\A ${parameter} \\in Nat : ${placed}`,
          `  BY ${read === undefined ? "" : "<1>30, "}JsAtTyped${summary.places.index} DEF JsPlaces${summary.places.index}, JsLists, IntLimit`,
        ]
      : []),
    `<1>1. \\A ${parameter} \\in Nat : Reached(${parameter}) /\\ Goes(${parameter}) => ${iterate} = ${step(`${parameter} + 1`)}${finished}${keeping}`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, Reached(${parameter}), Goes(${parameter}) PROVE ${iterate} = ${step(`${parameter} + 1`)}${finished}${keeping}`,
    "    OBVIOUS",
    ...placedLines,
    ...iterationLines,
    `  <2> QED BY JsSMT, ${getLabels(going)} DEF Goes`,
    `<1>2. \\A ${parameter} \\in Nat : Reached(${parameter}) /\\ Stops(${parameter}) => ${iterate} = ${exit}${finished}`,
    `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, Reached(${parameter}), Stops(${parameter}) PROVE ${iterate} = ${exit}${finished}`,
    "    OBVIOUS",
    ...placedLines,
    ...exitLines,
    `  <2> QED BY JsSMT, ${getLabels(exits)} DEF ${["Stops", ...endings].join(", ")}`,
    `<1>3. \\A ${parameter} \\in Nat : Reached(${parameter}) => (Goes(${parameter}) /\\ Reached(${parameter} + 1)) \\/ Stops(${parameter})`,
    ...(growth === undefined
      ? [`  BY JsSMT${isRunning(summary.places) ? ", <1>0" : ""} DEF Reached, Goes, Stops`]
      : [
          `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat, Reached(${parameter}) PROVE (Goes(${parameter}) /\\ Reached(${parameter} + 1)) \\/ Stops(${parameter})`,
          "    OBVIOUS",
          `  <2>1. (Goes(${parameter}) /\\ Passed(${parameter} + 1)) \\/ Stops(${parameter})`,
          `    BY JsSMT${isCompared ? ", <1>0" : ""} DEF Reached, Goes, Stops, Passed`,
          `  <2>2. Goes(${parameter}) => Kept(${parameter} + 1)`,
          "    BY <1>1",
          "  <2> QED BY <2>1, <2>2 DEF Reached, Passed",
        ]),
    ...(separates === undefined
      ? []
      : [
          `<1>14. \\A ${parameter} \\in Nat : Reached(${parameter}) => ${separates}`,
          "  BY JsSMT, <1>1, <1>2, <1>3",
        ]),
    ...(summary.isVarying
      ? [
          `<1>17. \\A ${parameter} \\in Nat : Past(${parameter}, ${parameter}) /\\ (Goes(${parameter}) => Past(${parameter}, ${parameter} + 1))`,
          `  <2> SUFFICES ASSUME NEW ${parameter} \\in Nat PROVE Past(${parameter}, ${parameter}) /\\ (Goes(${parameter}) => Past(${parameter}, ${parameter} + 1))`,
          "    OBVIOUS",
          `  <2>1. ${parameter}..(${parameter} - 1) = {} /\\ ${parameter}..((${parameter} + 1) - 1) = {${parameter}}`,
          "    BY SMT",
          "  <2> QED BY <2>1 DEF Past",
          "<1>18. \\A jsFirst \\in Nat, jsNext \\in Nat, jsEnd \\in Nat : Past(jsFirst, jsNext) /\\ Past(jsNext, jsEnd) => Past(jsFirst, jsEnd)",
          "  BY SMT DEF Past",
          `<1>19. \\A ${parameter} \\in Nat : ~(Goes(${parameter}) /\\ Stops(${parameter}))`,
          `  BY JsSMT${isRunning(summary.places) ? ", <1>0" : ""} DEF Goes, Stops`,
        ]
      : []),
    ...(endings.length === 0
      ? []
      : [
          `<1>29. \\A ${parameter} \\in Nat : ${exit}.c.type \\notin {"iterate", "suspend"}`,
          `  BY JsSMT DEF ${endings.join(", ")}`,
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
    `    <3> QED BY JsSMT, <2>2, <2>5, <3>1${citePast("<1>17")} DEF RunOk`,
    `  <2>6. CASE Stops(${parameter})`,
    `    BY JsSMT, <2>2, <2>3, <2>4, <2>6, <1>2${citePast("<1>17")} DEF RunOk`,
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
    `      BY JsSMT${citeEnding(", <3>0")} DEF JsPremise_LoopRunNext`,
    `    <3>2. JsDomain_LoopRunNext(${loop}, jsK + 1, ${ended("jsEnd")})`,
    "      BY JsSMT, <3>1, JsEnter_LoopRunNext",
    ...indent(indent(unfoldRun("<3>1", parameter, "jsK + 1", ", <2>1, <3>0, <3>2"))),
    `    <3>4. JsBody_LoopRun(${args(parameter, "jsK + 1")}) = LoopRunNext(${loop}, jsK + 1, ${run(parameter, "jsK")})`,
    "      BY JsSMT DEF JsBody_LoopRun",
    `    <3>5. LoopRunNext(${loop}, jsK + 1, ${ended("jsEnd")}) = JsBody_LoopRunNext(${loop}, jsK + 1, ${ended("jsEnd")})`,
    "      BY JsSMT, <3>2, JsUnfold_LoopRunNext",
    `    <3>6. JsBody_LoopRunNext(${loop}, jsK + 1, ${ended("jsEnd")}) = ${ended("jsEnd")}`,
    `      BY JsSMT${citeEnding(", <3>0")} DEF JsBody_LoopRunNext`,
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
    `    <3> QED BY JsSMT, <3>1, <3>2, <3>52, <3>53, <3>6, <3>7, <3>8${citePast("<1>18")} DEF RunOk`,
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
    `      BY JsSMT${citeEnding(", <3>0")} DEF JsPremise_LoopFromThen, IsSuspended`,
    `    <3>2. JsDomain_LoopFromThen(${loop}, jsK, ${ended("jsEnd")})`,
    "      BY JsSMT, <3>1, JsEnter_LoopFromThen",
    `    <3>3. JsPremise_LoopFrom(${args(parameter, "jsK")})`,
    `      BY JsSMT, <2>1, <3>0, <3>2${citeEnding("")} DEF JsPremise_LoopFrom, IsSuspended`,
    `    <3>4. JsDomain_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>3, JsEnter_LoopFrom",
    `    <3>5. ${from(parameter, "jsK")} = JsBody_LoopFrom(${args(parameter, "jsK")})`,
    "      BY JsSMT, <3>4, JsUnfold_LoopFrom",
    `    <3>6. JsBody_LoopFrom(${args(parameter, "jsK")}) = LoopFromThen(${loop}, jsK, ${ended("jsEnd")})`,
    `      BY JsSMT, <3>0${citeEnding("")} DEF JsBody_LoopFrom, IsSuspended`,
    `    <3>7. LoopFromThen(${loop}, jsK, ${ended("jsEnd")}) = JsBody_LoopFromThen(${loop}, jsK, ${ended("jsEnd")})`,
    "      BY JsSMT, <3>2, JsUnfold_LoopFromThen",
    `    <3>8. JsBody_LoopFromThen(${loop}, jsK, ${ended("jsEnd")}) = ${ended("jsEnd")}`,
    `      BY JsSMT${citeEnding(", <3>0")} DEF JsBody_LoopFromThen, IsSuspended`,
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
    `    <3> QED BY JsSMT, <3>1, <3>3, <3>7, <3>8, <3>9, <3>10, <3>11${citePast("<1>18")} DEF FromOk`,
    "  <2> QED BY <2>1, <2>2, <2>3 DEF RunOk",
    "<1>8. \\A jsN \\in Nat : S(jsN)",
    "  <2>1. S(0)",
    "    BY <1>7",
    "  <2>2. ASSUME NEW jsN \\in Nat, S(jsN) PROVE S(jsN + 1)",
    "    <3>1. jsN + 1 \\in Nat /\\ (jsN + 1) - 1 = jsN",
    "      OBVIOUS",
    "    <3> QED BY <1>7, <2>2, <3>1",
    ...indent(induct("<2>", "S", ["<2>1", "<2>2"])),
    `<1>9. \\A jsEnd \\in Nat, jsNext \\in Nat : ${reach}(jsEnd) /\\ Stops(jsEnd)${getPast("0", "jsEnd")} /\\ ${reach}(jsNext) /\\ Stops(jsNext)${getPast("0", "jsNext")} => jsEnd = jsNext`,
    summary.isVarying ? "  BY SMT, <1>19 DEF Past" : `  BY JsSMT DEF ${reach}, Stops`,
    `<1> SUFFICES ASSUME ${substitute(getReachedText(summary), "0")}`,
    `             PROVE /\\ JsDomain_LoopFrom(${starts})`,
    `                   /\\ LoopFrom(${starts}) = ${ended(summary.counter)}`,
    `                   /\\ ${getCounterFact(summary)}`,
    "  OBVIOUS",
    `<1>10. FromOk(0, ${chunk})`,
    "  <2>1. Reached(0)",
    `    BY JsSMT${growth === undefined ? "" : ", <1>20"} DEF Reached`,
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
    `<1>12. ${summary.counter} \\in Nat /\\ ${reach}(${summary.counter}) /\\ Stops(${summary.counter})${getPast("0", summary.counter)}`,
    `  BY <1>11 DEF ${summary.counter.replace(/\(.*$/, "")}, Reached, ${growth === undefined ? "" : "Passed, "}Stops${summary.isVarying ? ", Goes, Past" : ""}`,
    `<1>13. jsEnd = ${summary.counter}`,
    `  BY <1>9, <1>11, <1>12${growth === undefined ? "" : " DEF Reached, Passed"}`,
    ...(isAssuming
      ? [
          `<1>15. ${summary.counter} = 0 \\/ ${summary.counter} - 1 \\in Nat`,
          "  BY SMT, <1>12",
          `<1>16. ${getLastAssumed(summary).join(" /\\ ")}`,
          `  BY JsSMT, <1>12, <1>15 DEF ${reach}, ${getOperatorName("JsSafe", summary)}`,
        ]
      : []),
    `<1> QED BY JsSMT, <1>10, <1>11, <1>12, <1>13${[
      ...(growth === undefined ? [] : ["<1>20"]),
      ...(isAssuming ? ["<1>16"] : []),
      ...(isRunning(summary.places) ? ["<1>0"] : []),
      ...(summary.closed === undefined ? [] : [getOperatorName("JsAtClosed", summary)]),
      ...summary.emptiness.map(getEmptinessLemma),
    ]
      .map((label) => `, ${label}`)
      .join(
        "",
      )} DEF FromOk, Reached, Stops${growth === undefined ? "" : ", Passed, Kept"}${summary.isVarying ? ", Goes, Past" : ""}`,
    `LEMMA ${getOperatorName("JsCounts", summary)} ==`,
    `  ASSUME ${[...getCountedNames(summary).map((name) => `NEW ${name}`), getCountedTerm(summary), ...(isAssuming ? [getSafeTerm(summary)] : [])].join(", ")}`,
    `  PROVE (${substitute(getReachedText(summary), "0")}) => (${getCountedFacts(summary, getCounterFacts(summary)).join(" /\\ ")})`,
    ...(given === undefined
      ? [`  BY JsSMT, ${summary.name}`]
      : [
          `  <1>1. ${given}(${summary.bound.map((name) => summary.witnesses.get(name) ?? name).join(", ")})`,
          `    BY DEF ${given}, ${getOperatorName("JsCounted", summary)}`,
          `  <1> QED BY JsSMT, <1>1, ${summary.name}`,
        ]),
  ].join("\n");
};
