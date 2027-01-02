import { TlaTypeScriptError } from "../../errors";
import { applyFunction, createRecord, updateFunction, type Value } from "../../values";
import { getProperties } from "./proof-arrays";
import { writeSumLemmas } from "./proof-callbacks";
import { createJsInteger, getInteger } from "./proof-shapes";
import { findRanges, getRangeText, isWithinRanges, type ProofVariables } from "./proof-loops";
import {
  addLinear,
  createBooleanSymbol,
  createInteger,
  createLinear,
  findLinear,
  findSettled,
  getLinearText,
  getSequenceLength,
  getSymbolic,
  getVariableLinear,
  isSameValue,
  mentions,
  narrow,
  type Interval,
  type Linear,
  type SymbolicSequence,
  type Symbols,
} from "./proof-symbols";
import { getCallSteps, type StepOptions } from "./proof-steps";
import {
  addInstance,
  addParameter,
  getRecordField,
  getTerm,
  isFunction,
  startScope,
  type Terms,
} from "./proof-terms";
import {
  evaluateApart,
  evaluateCall,
  getCondition,
  traceApart,
  tracePaths,
  type Summarize,
  type TracedPath,
  type Tracer,
} from "./proof-trace";

interface WalkPath {
  path: TracedPath;
  /** The states in which the walks that the path goes on to start. */
  states: Value[];
  /** The range of the indices of each such walk. */
  spans: Span[];
  /** What the path adds to the walk's sum, where it visits an element. */
  added: Linear | undefined;
}

interface Span {
  from: Linear;
  end: Linear;
}

interface SumGoal {
  kind: "sum";
  /** The integer that the walk starts with. */
  start: Linear;
}

interface SearchGoal {
  kind: "search";
}

/** A walk over a symbolic sequence whose visits each add what its element gives to an integer, or that stops at the first element it searches for. */
export interface WalkSummary {
  index: number;
  /** The arguments of each call that the lemma gives the value of. */
  calls: (readonly Value[])[];
  /** The variables among those that the walk reads that a proof binds. */
  bound: string[];
  ranges: ReadonlyMap<string, Interval>;
  sequence: SymbolicSequence;
  goal: SumGoal | SearchGoal;
  /** The arguments of a walk of the indices from LOW up to HIGH, and what it returns. */
  args: readonly Value[];
  result: Value;
  paths: WalkPath[];
}

type WalkStart = Pick<WalkSummary, "index" | "sequence" | "goal" | "args">;

interface Visit {
  walk: WalkStart;
  isEntered: boolean;
  states: Value[];
  spans: Span[];
  added: Linear | undefined;
}

type WalkTarget = Omit<WalkStart, "args">;

const WALK_OPERATOR = "VisitPresent";
const SEARCHES = ["every", "some"];
const LOW = "jsLow";
const HIGH = "jsHigh";
const SIZE = "jsSize";
const COUNT = "jsCount";
const ELEMENT = "jsElement";
const SEQUENCE = "jsSeq";
const PATH_LIMIT = 12;
const ZERO: Linear = { terms: [], offset: 0 };
const ONE: Linear = { terms: [], offset: 1 };
const LOW_LINEAR = getVariableLinear(LOW);
const NEXT_LINEAR = addLinear(LOW_LINEAR, ONE, 1);
const HYPOTHESIS = "<2>2";

const isSameLinear = (left: Linear | undefined, right: Linear) => {
  const difference = left === undefined ? undefined : addLinear(left, right, -1);
  return difference?.terms.length === 0 && difference.offset === 0;
};

const findIndex = (symbols: Symbols, value: Value) => {
  const integer = getRecordField(value, "i");
  return integer === undefined ? undefined : findLinear(symbols, integer);
};

const findSum = (symbols: Symbols, state: Value) => {
  const sum = getRecordField(state, "acc");
  const integer = sum === undefined ? undefined : getInteger(sum);
  return integer === undefined ? undefined : findLinear(symbols, integer);
};

const replaceSum = (state: Value, sum: Value) => updateFunction(state, ["acc"], 0, () => sum);

const createIndex = (symbols: Symbols, variable: string) =>
  getRecordField(createJsInteger(symbols, createInteger(symbols, variable)), "value") ?? false;

const getPartialTerm = (walk: WalkTarget, count: string) =>
  `JsPartial${walk.index}(${walk.sequence.source}, ${count})`;

const getSummedTerm = (walk: WalkStart) => `JsSummed${walk.index}(${walk.sequence.source})`;

const getSearchedTerm = (walk: WalkStart) => `JsSearched${walk.index}(${walk.sequence.source})`;

const createSum = (symbols: Symbols, start: Linear, term: string) => {
  const sum = addLinear(start, getVariableLinear(term), 1);
  narrow(symbols, addLinear(sum, { terms: [], offset: symbols.range.low }, -1));
  narrow(symbols, addLinear({ terms: [], offset: symbols.range.high }, sum, -1));
  return createJsInteger(symbols, createLinear(symbols, sum));
};

const createVisited = (symbols: Symbols, target: WalkTarget, state: Value, count: Linear) =>
  target.goal.kind === "search"
    ? state
    : replaceSum(
        state,
        createSum(symbols, target.goal.start, getPartialTerm(target, getLinearText(count))),
      );

const createFound = (symbols: Symbols, lemma: string, term: string) => {
  const value = createBooleanSymbol(symbols, term);
  symbols.reads.set(term, {
    value,
    facts: [`${term} \\in BOOLEAN`],
    intervals: [],
    lemmas: [lemma],
    definitions: [],
    closed: [],
  });
  return value;
};

const createOutcome = (
  tracer: Tracer,
  target: WalkTarget,
  args: readonly Value[],
  span: Span,
): Value => {
  const symbols = tracer.symbols;
  const state = createVisited(symbols, target, args[6], span.end);
  if (target.goal.kind === "sum") return evaluateApart(tracer, "VisitNext", [args[0], state]);
  const term = `JsFound${target.index}(${target.sequence.source}, ${getLinearText(span.from)}, ${getLinearText(span.end)})`;
  return createStopped(tracer, args, createFound(symbols, `JsFoundTyped${target.index}`, term));
};

const createStopped = (tracer: Tracer, args: readonly Value[], stop: Value) =>
  evaluateApart(tracer, "Ok", [
    args[0],
    createRecord([
      ["st", args[6]],
      ["stop", stop],
    ]),
  ]);

const takeHypothesis = (tracer: Tracer, visit: Visit, args: readonly Value[]) => {
  const walk = visit.walk;
  const symbols = tracer.symbols;
  const from = findIndex(symbols, args[2]);
  const end = findIndex(symbols, args[3]);
  if (
    from === undefined ||
    end === undefined ||
    ![0, 1, 4, 5].every((index) => isSameValue(symbols, args[index], walk.args[index]))
  ) {
    throw new TlaTypeScriptError("tla-ts can't prove a walk whose visits change more than a sum");
  }
  if (walk.goal.kind === "sum") visit.added = findAdded(symbols, walk, args[6], from);
  else if (!isSameValue(symbols, args[6], walk.args[6])) {
    throw new TlaTypeScriptError("tla-ts can't prove a search whose visits change its state");
  }
  visit.states.push(args[0]);
  const span = { from, end };
  visit.spans.push(span);
  return {
    result: createOutcome(tracer, walk, args, span),
    calls: [],
    callback: undefined,
    lemma: {
      names: [HYPOTHESIS],
      definitions: [],
      closed: [],
      application: undefined,
      facts: [],
      fact: undefined,
      premise: undefined,
    },
  };
};

const findAdded = (
  symbols: Symbols,
  walk: WalkStart,
  state: Value,
  from: Linear,
): Linear | undefined => {
  const sum = findSum(symbols, state);
  if (
    sum === undefined ||
    // oxlint-disable-next-line tla-ts/no-positional-flags -- this boolean is a value, not an option
    !isSameValue(symbols, replaceSum(state, false), replaceSum(walk.args[6], false))
  ) {
    throw new TlaTypeScriptError("tla-ts can't prove a walk whose visits change more than a sum");
  }
  if (isSameLinear(findSum(symbols, createVisited(symbols, walk, state, from)), sum))
    return undefined;
  const before = findSum(symbols, walk.args[6]);
  if (before === undefined || !isSameLinear(from, NEXT_LINEAR)) {
    throw new TlaTypeScriptError("tla-ts can't tell what a walk's visit adds to a sum");
  }
  return addLinear(sum, before, -1);
};

const getElementTerm = (walk: WalkStart) =>
  `${walk.sequence.source}[${getLinearText(NEXT_LINEAR)}]`;

const traceVisits = (
  tracer: Tracer,
  visit: Visit,
  ranges: ReadonlyMap<string, Interval>,
): WalkPath[] => {
  const symbols = tracer.symbols;
  const walk = visit.walk;
  const counts = { low: 0, high: ranges.get(walk.sequence.size)?.high ?? Infinity };
  const made: Omit<WalkPath, "path">[] = [];
  const run = () => {
    createVisited(symbols, walk, walk.args[6], LOW_LINEAR);
    visit.isEntered = false;
    visit.states = [];
    visit.spans = [];
    visit.added = undefined;
    const result = evaluateCall(tracer, WALK_OPERATOR, walk.args);
    made.push({ states: visit.states, spans: visit.spans, added: visit.added });
    return result;
  };
  const paths = traceApart(tracer, () =>
    tracePaths(
      tracer,
      WALK_OPERATOR,
      run,
      new Map([...ranges, [LOW, counts], [HIGH, counts]]),
      PATH_LIMIT,
      [
        addLinear(getVariableLinear(HIGH), LOW_LINEAR, -1),
        addLinear(getSequenceLength(walk.sequence), getVariableLinear(HIGH), -1),
      ],
    ),
  );
  return paths.map((path, index) => ({ path, ...made[index] }));
};

const startWalk = (tracer: Tracer, args: readonly Value[], index: number): WalkStart => {
  const symbols = tracer.symbols;
  const elements = getProperties(symbols, evaluateApart(tracer, "O", [args[0], args[1]]))?.elements;
  const sequence = elements === undefined ? undefined : getSymbolic(symbols, elements);
  const start = args[5] === "reduce" ? findSum(symbols, args[6]) : undefined;
  const isSearch = typeof args[5] === "string" && SEARCHES.includes(args[5]);
  if (
    sequence?.kind !== "Sequence" ||
    sequence.dropped + sequence.added.length > 0 ||
    (start === undefined && !isSearch) ||
    !isSameLinear(findIndex(symbols, args[2]), ZERO) ||
    !isSameLinear(findIndex(symbols, args[3]), getSequenceLength(sequence)) ||
    args[4] !== 1
  ) {
    throw new TlaTypeScriptError(
      "tla-ts can't prove a walk over an array but one that sums or searches it",
    );
  }
  const goal: WalkStart["goal"] = start === undefined ? { kind: "search" } : { kind: "sum", start };
  const target = { index, sequence, goal };
  return {
    ...target,
    args: [
      args[0],
      args[1],
      createIndex(symbols, LOW),
      createIndex(symbols, HIGH),
      args[4],
      args[5],
      createVisited(symbols, target, args[6], LOW_LINEAR),
    ],
  };
};

const getSumFact = (goal: SumGoal, term: string) =>
  `(${getLinearText(addLinear(goal.start, getVariableLinear(term), 1))}) \\in JsIntRange`;

const getBounds = (summary: WalkSummary): string[] => [
  ...(summary.goal.kind === "search"
    ? []
    : [
        `\\A ${COUNT} \\in 0..${summary.sequence.size} : ${getSumFact(summary.goal, getPartialTerm(summary, COUNT))}`,
      ]),
  ...new Set(
    summary.paths.flatMap((entry) =>
      entry.path.assumed.filter((text) => !mentions(text, LOW) && !mentions(text, HIGH)),
    ),
  ),
];

/** Summarizes each walk that reduces a symbolic sequence to a sum, over the variables that proofs bind. */
export const createWalkSummaries = (variables: ProofVariables) => {
  const summaries: WalkSummary[] = [];
  let visiting: Visit | undefined;
  const summarizeWalk = (
    tracer: Tracer,
    args: readonly Value[],
    ranges: ReadonlyMap<string, Interval>,
  ): WalkSummary => {
    const symbols = tracer.symbols;
    return traceApart(tracer, () => {
      symbols.intervals = new Map([
        ...symbols.intervals,
        [LOW, { low: 0, high: Infinity }],
        [HIGH, { low: 0, high: Infinity }],
      ]);
      const walk = startWalk(tracer, args, summaries.length + 1);
      const visit = { walk, isEntered: false, states: [], spans: [], added: undefined };
      const outer = visiting;
      visiting = visit;
      const paths = traceVisits(tracer, visit, ranges);
      visiting = outer;
      const result = createOutcome(tracer, walk, args, {
        from: LOW_LINEAR,
        end: getVariableLinear(HIGH),
      });
      return {
        ...walk,
        calls: [],
        bound: [
          ...variables.state,
          ...variables.bound.filter((name) =>
            [...ranges.keys()].some((variable) => mentions(variable, name)),
          ),
        ],
        ranges,
        result,
        paths,
      };
    });
  };
  const summarize: Summarize = (tracer, operator, args) => {
    if (operator !== WALK_OPERATOR) return undefined;
    const symbols = tracer.symbols;
    if (visiting?.isEntered === false) {
      visiting.isEntered = true;
      return undefined;
    }
    if (visiting !== undefined) return takeHypothesis(tracer, visiting, args);
    const isSymbolic =
      getProperties(symbols, evaluateApart(tracer, "O", [args[0], args[1]])) !== undefined;
    const [low, high] = [findIndex(symbols, args[2]), findIndex(symbols, args[3])];
    const isEmpty =
      low !== undefined &&
      high !== undefined &&
      findSettled(symbols, addLinear(high, low, -1)) === 0;
    if (!isSymbolic || isEmpty) return undefined;
    const ranges = findRanges(symbols, args);
    const known = summaries.find(
      (summary) =>
        summary.calls[0].every((value, index) => isSameValue(symbols, value, args[index])) &&
        isWithinRanges(ranges, summary.ranges),
    );
    const summary = known ?? summarizeWalk(tracer, args, ranges);
    if (known === undefined) summaries.push(summary);
    summary.calls.push(args);
    symbols.assumed.push(...getBounds(summary));
    const goal = summary.goal;
    return {
      result:
        goal.kind === "search"
          ? createStopped(
              tracer,
              args,
              createFound(symbols, `JsSearchedTyped${summary.index}`, getSearchedTerm(summary)),
            )
          : evaluateApart(tracer, "VisitNext", [
              args[0],
              replaceSum(args[6], createSum(symbols, goal.start, getSummedTerm(summary))),
            ]),
      calls: [],
      callback: undefined,
      lemma: {
        names: [`JsWalk${summary.index}`],
        definitions: [],
        closed: [],
        application: undefined,
        facts: [],
        fact: goal.kind === "search" ? undefined : getSumFact(goal, getSummedTerm(summary)),
        premise: undefined,
      },
    };
  };
  return { summaries, summarize };
};

const getElementConditions = (walk: WalkSummary, entry: WalkPath) => {
  const term = getElementTerm(walk);
  const [read, others] = [true, false].map((isRead) =>
    entry.path.decisions.filter((decision) => decision.text.includes(term) === isRead),
  );
  const outer = [...walk.ranges.keys()].filter((variable) => variable !== walk.sequence.size);
  if (
    [...read, ...others].some((decision) => {
      const rest = decision.text.replaceAll(term, "");
      return outer.some((variable) => mentions(rest, variable));
    })
  ) {
    throw new TlaTypeScriptError(
      "tla-ts can't prove a walk that depends on more than each element",
    );
  }
  return read
    .map((decision) => (decision.value ? `(${decision.text})` : `~(${decision.text})`))
    .map((condition) => condition.replaceAll(term, ELEMENT));
};

const getAddend = (walk: WalkSummary) => {
  const term = getElementTerm(walk);
  const cases = walk.paths.flatMap((entry) => {
    if (entry.added === undefined) return [];
    if (entry.added.terms.some((part) => !part.variable.startsWith(term))) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a sum that depends on more than each element",
      );
    }
    return [
      {
        conditions: getElementConditions(walk, entry),
        added: getLinearText(entry.added).replaceAll(term, ELEMENT),
      },
    ];
  });
  if (cases.length > 1 && cases.some((entry) => entry.conditions.length === 0)) {
    throw new TlaTypeScriptError("tla-ts can't prove a sum that depends on more than each element");
  }
  return cases
    .slice(0, -1)
    .reduceRight(
      (rest, entry) => `IF ${entry.conditions.join(" /\\ ")} THEN ${entry.added} ELSE ${rest}`,
      cases.at(-1)?.added ?? "0",
    );
};

const getStop = (entry: WalkPath) => {
  const completion = applyFunction(entry.path.result, "c");
  if (applyFunction(completion, "type") !== "normal") {
    throw new TlaTypeScriptError("tla-ts can't prove a search that a visit's error ends");
  }
  return applyFunction(applyFunction(completion, "value"), "stop");
};

const getFinds = (walk: WalkSummary) => {
  const stopping = walk.paths.filter(
    (entry) => entry.spans.length === 0 && getStop(entry) === true,
  );
  return stopping.length === 0
    ? "FALSE"
    : stopping
        .map((entry) => `(${["TRUE", ...getElementConditions(walk, entry)].join(" /\\ ")})`)
        .join(" \\/ ");
};

const getWalkDefinitions = (walk: WalkSummary) => {
  const index = walk.index;
  return walk.goal.kind === "search"
    ? [
        `JsFinds${index}(${ELEMENT}) == ${getFinds(walk)}`,
        `JsFound${index}(${SEQUENCE}, ${LOW}, ${HIGH}) == \\E jsIndex \\in (${LOW} + 1)..${HIGH} : JsFinds${index}(${SEQUENCE}[jsIndex])`,
        `JsSearched${index}(${SEQUENCE}) == JsFound${index}(${SEQUENCE}, 0, Len(${SEQUENCE}))`,
      ]
    : [
        `JsAddend${index}(${ELEMENT}) == ${getAddend(walk)}`,
        `JsPartial${index}(${SEQUENCE}, ${COUNT}) == JsSum([jsIndex \\in 1..Len(${SEQUENCE}) |-> JsAddend${index}(${SEQUENCE}[jsIndex])], ${COUNT})`,
        `JsSummed${index}(${SEQUENCE}) == JsPartial${index}(${SEQUENCE}, Len(${SEQUENCE}))`,
      ];
};

/** Names the state that each walk of summary starts in, and defines what an element adds or meets. */
export const planWalk = (summary: WalkSummary, terms: Terms) => {
  const index = summary.index;
  for (const variable of [...summary.bound, LOW, HIGH]) addParameter(terms, variable);
  const family = summary.args[0];
  for (const call of summary.calls) {
    const state = call[0];
    if (!isFunction(state) || !isFunction(family)) continue;
    terms.plans.set(state, {
      operator: `JsWalkS${index}`,
      parameter: LOW,
      family,
      argument: LOW,
      growing: undefined,
      instances: [],
    });
  }
  terms.definitions.push(...getWalkDefinitions(summary));
};

const getSpanText = (walk: WalkStart, span: Span) => {
  const from = getLinearText(span.from);
  const end = getLinearText(span.end);
  const range = `0..${walk.sequence.size}`;
  return `${from} \\in ${range} /\\ ${end} \\in ${range} /\\ ${from} <= ${end} /\\ ${end} - (${from}) < ${HIGH} - ${LOW}`;
};

const getProgress = (summary: WalkSummary, entry: WalkPath, terms: Terms): string[] => {
  if (summary.goal.kind === "search") {
    const found = `JsFound${summary.index}(${summary.sequence.source}, ${LOW}, ${HIGH})`;
    return [`${found} = ${getTerm(getStop(entry), terms)}`];
  }
  if (entry.added === undefined) return [];
  const before = getVariableLinear(getPartialTerm(summary, LOW));
  return [
    `${getPartialTerm(summary, getLinearText(NEXT_LINEAR))} = ${getLinearText(addLinear(before, entry.added, 1))}`,
  ];
};

const indent = (lines: readonly string[]) => lines.map((line) => `  ${line}`);

/** A theorem that the summary's walk finishes with what the whole sequence gives, by induction on its length. */
export const writeWalkLemma = (
  summary: WalkSummary,
  options: Omit<StepOptions, "level" | "used" | "unfolded">,
) => {
  const terms = options.terms;
  const index = summary.index;
  const size = summary.sequence.size;
  const source = summary.sequence.source;
  const set = summary.sequence.set;
  getTerm(summary.args[0], terms);
  const args = summary.args.map((value) => getTerm(value, terms)).join(", ");
  const result = getTerm(summary.result, terms);
  const substitute = (text: string, low: string, high: string) =>
    text
      .replace(new RegExp(`\\b${LOW}\\b`, "g"), low)
      .replace(new RegExp(`\\b${HIGH}\\b`, "g"), high);
  const getGoal = (low: string, high: string) =>
    `JsDomain_${WALK_OPERATOR}(${substitute(args, low, high)}) /\\ ${WALK_OPERATOR}(${substitute(args, low, high)}) = ${substitute(result, low, high)}`;
  const ranges = [...summary.ranges].map((entry) => getRangeText(entry[0], entry[1]));
  const goal = summary.goal;
  const isSearch = goal.kind === "search";
  const [partial, whole] = isSearch
    ? [`JsFound${index}(${source}, 0, ${size})`, getSearchedTerm(summary)]
    : [getPartialTerm(summary, size), getSummedTerm(summary)];
  const conclusion = isSearch ? "" : ` /\\ ${getSumFact(goal, whole)}`;
  const known = isSearch
    ? ["None", "Split", "Typed"].map((name) => `JsFound${name}${index}`).join(", ")
    : `JsPartialNext${index}`;
  const element = getElementTerm(summary);
  const cases = summary.paths.flatMap((entry, position) => {
    startScope(terms);
    for (const state of entry.states)
      addInstance(terms, state, summary.args[0], new Map([[LOW, LOW]]));
    const condition = getCondition(entry.path);
    const facts = [
      ...entry.spans.map((span) => getSpanText(summary, span)),
      ...getProgress(summary, entry, terms),
      ...entry.path.assumed,
    ];
    const fact = `<2>${2 * position + 3}`;
    const label = `<2>${2 * position + 4}`;
    const steps = getCallSteps(entry.path, {
      ...options,
      level: 3,
      used: [label, fact],
      unfolded: [],
      guard: undefined,
    });
    return [
      `${fact}. ${condition} => ${facts.length === 0 ? "TRUE" : facts.map((text) => `(${text})`).join(" /\\ ")}`,
      ...(isSearch
        ? [
            `  <3>1. JsFinds${index}(${element}) = (${getFinds(summary).replaceAll(ELEMENT, () => element)})`,
            `    BY DEF JsFinds${index}`,
            `  <3>2. ${LOW} < ${HIGH} => JsFound${index}(${source}, ${LOW}, ${HIGH}) = (JsFinds${index}(${element}) \\/ JsFound${index}(${source}, ${getLinearText(NEXT_LINEAR)}, ${HIGH}))`,
            `    BY <2>1, JsFoundFirst${index}`,
            `  <3> QED BY SMT, <2>1, <3>1, <3>2, ${known}, ${set}Element DEF JsIntRange, IntLimit`,
          ]
        : [`  BY SMT, <2>1, ${known}, ${set}Element DEF JsAddend${index}, JsIntRange, IntLimit`]),
      `${label}. CASE ${condition}`,
      ...indent(steps.lines),
      `  <3> QED BY JsSMT, ${[...steps.roots, ...steps.domains].join(", ")}`,
    ];
  });
  const labels = summary.paths.map((_entry, position) => `<2>${2 * position + 4}`).join(", ");
  return [
    isSearch ? writeFoundLemmas(index, set) : writePartialLemma(index, set),
    `THEOREM JsWalk${index} ==`,
    `  ASSUME ${[...summary.bound.map((variable) => `NEW ${variable}`), ...ranges, `${source} \\in Seq(${set})`, ...getBounds(summary)].join(", ")}`,
    `  PROVE JsDomain_${WALK_OPERATOR}(${getTermsText(summary.calls[0], terms)}) /\\ ${WALK_OPERATOR}(${getTermsText(summary.calls[0], terms)}) = ${substitute(result, "0", size).replaceAll(partial, () => whole)}${conclusion}`,
    `<1> DEFINE Walks(${LOW}, ${HIGH}) == ${getGoal(LOW, HIGH)}`,
    `<1> DEFINE P(${SIZE}) == \\A ${LOW} \\in 0..${size}, ${HIGH} \\in 0..${size} : ${LOW} <= ${HIGH} /\\ ${HIGH} - ${LOW} <= ${SIZE} => Walks(${LOW}, ${HIGH})`,
    "<1> HIDE DEF Walks, P",
    `<1>1. ASSUME NEW ${SIZE} \\in Nat, ${SIZE} = 0 \\/ P(${SIZE} - 1) PROVE P(${SIZE})`,
    `  <2> SUFFICES ASSUME NEW ${LOW} \\in 0..${size}, NEW ${HIGH} \\in 0..${size}, ${LOW} <= ${HIGH}, ${HIGH} - ${LOW} <= ${SIZE} PROVE ${getGoal(LOW, HIGH)}`,
    "    BY DEF P, Walks",
    `  <2>1. ${[`${LOW} \\in Int`, `${LOW} >= 0`, `${HIGH} \\in Int`, `${HIGH} >= 0`, `${HIGH} <= ${size}`, ...(isSearch ? [] : [getSumFact(goal, getPartialTerm(summary, LOW))])].join(" /\\ ")}`,
    "    OBVIOUS",
    `  <2>2. \\A jsFrom \\in 0..${size}, jsTo \\in 0..${size} : jsFrom <= jsTo /\\ jsTo - jsFrom < ${HIGH} - ${LOW} => ${getGoal("jsFrom", "jsTo")}`,
    "    BY SMT, <1>1, <2>1 DEF P, Walks",
    "  <2> USE <2>1",
    ...indent(cases),
    `  <2> QED BY ${labels}`,
    "<1>2. P(0)",
    "  BY <1>1",
    `<1>3. \\A ${SIZE} \\in Nat : P(${SIZE}) => P(${SIZE} + 1)`,
    `  <2> SUFFICES ASSUME NEW ${SIZE} \\in Nat, P(${SIZE}) PROVE P(${SIZE} + 1)`,
    "    OBVIOUS",
    `  <2>1. ${SIZE} + 1 \\in Nat /\\ (${SIZE} + 1) - 1 = ${SIZE}`,
    "    OBVIOUS",
    "  <2> QED BY <1>1, <2>1",
    `<1>4. \\A ${SIZE} \\in Nat : P(${SIZE})`,
    `  <2> DEFINE S == {${SIZE} \\in Nat : P(${SIZE})}`,
    `  <2>1. 0 \\in S /\\ \\A ${SIZE} \\in Nat : ${SIZE} \\in S => ${SIZE} + 1 \\in S`,
    "    BY <1>2, <1>3",
    "  <2> HIDE DEF S",
    `  <2>2. \\A ${SIZE} \\in Nat : ${SIZE} \\in S`,
    "    BY <2>1, JsNaturals",
    "  <2> QED BY <2>2 DEF S",
    `<1>5. ${size} \\in Nat`,
    "  OBVIOUS",
    `<1>6. P(${size})`,
    "  BY <1>4, <1>5",
    `<1>7. Walks(0, ${size})`,
    "  BY SMT, <1>5, <1>6 DEF P",
    `<1> QED BY JsSMT, <1>5, <1>7, ${known} DEF Walks, ${isSearch ? "JsSearched" : "JsSummed"}${index}`,
  ].join("\n");
};

const getTermsText = (values: readonly Value[], terms: Terms) =>
  values.map((value) => getTerm(value, terms)).join(", ");

const writeFoundLemmas = (index: number, set: string) =>
  String.raw`LEMMA JsFoundTyped${index} == \A s, a, b : JsFound${index}(s, a, b) \in BOOLEAN
  BY DEF JsFound${index}
LEMMA JsSearchedTyped${index} == \A s : JsSearched${index}(s) \in BOOLEAN
  BY DEF JsSearched${index}, JsFound${index}
LEMMA JsFoundNone${index} == \A s : \A a \in Int : JsFound${index}(s, a, a) = FALSE
  BY DEF JsFound${index}
LEMMA JsFoundSplit${index} == \A s : \A a \in Int, b \in Int, c \in Int : a <= b /\ b <= c =>
    JsFound${index}(s, a, c) = (JsFound${index}(s, a, b) \/ JsFound${index}(s, b, c))
  BY DEF JsFound${index}
LEMMA JsFoundFirst${index} == \A s : \A a \in Int, c \in Int : a < c =>
    JsFound${index}(s, a, c) = (JsFinds${index}(s[a + 1]) \/ JsFound${index}(s, a + 1, c))
  <1>1. \A e : JsFinds${index}(e) \in BOOLEAN BY DEF JsFinds${index}
  <1> QED BY <1>1 DEF JsFound${index}
LEMMA JsSearchedNext${index} == JsSearched${index}(<<>>) = FALSE /\ \A s \in Seq(${set}), x \in ${set} :
    JsSearched${index}(s \o <<x>>) = (JsSearched${index}(s) \/ JsFinds${index}(x))
  <1>1. JsSearched${index}(<<>>) = FALSE BY DEF JsSearched${index}, JsFound${index}
  <1>2. ASSUME NEW s \in Seq(${set}), NEW x \in ${set}
        PROVE JsSearched${index}(s \o <<x>>) = (JsSearched${index}(s) \/ JsFinds${index}(x))
    <2> DEFINE t == s \o <<x>>
    <2>1. Len(s) \in Nat /\ Len(t) = Len(s) + 1 /\ t[Len(s) + 1] = x /\ \A k \in 1..Len(s) : t[k] = s[k]
      OBVIOUS
    <2>2. JsFinds${index}(x) \in BOOLEAN BY DEF JsFinds${index}
    <2> HIDE DEF t
    <2> QED BY <2>1, <2>2 DEF t, JsSearched${index}, JsFound${index}
  <1> QED BY <1>1, <1>2
LEMMA JsSearchedPrevious${index} == \A s \in Seq(${set}) : Len(s) > 0 =>
    JsSearched${index}(s) = (JsSearched${index}(SubSeq(s, 1, Len(s) - 1)) \/ JsFinds${index}(s[Len(s)]))
  <1> TAKE s \in Seq(${set})
  <1> DEFINE t == SubSeq(s, 1, Len(s) - 1)
  <1>1. Len(s) > 0 => Len(t) \in Nat /\ Len(s) = Len(t) + 1 /\ \A k \in 1..Len(t) : t[k] = s[k]
    OBVIOUS
  <1>2. JsFinds${index}(s[Len(s)]) \in BOOLEAN BY DEF JsFinds${index}
  <1> HIDE DEF t
  <1> QED BY <1>1, <1>2 DEF t, JsSearched${index}, JsFound${index}`;

const writePartialLemma = (index: number, set: string) =>
  String.raw`LEMMA JsAddendInt${index} == \A e \in ${set} : JsAddend${index}(e) \in Int
  BY SMT, ${set}Member DEF JsAddend${index}, JsIntRange, IntLimit
LEMMA JsPartialNext${index} == \A s \in Seq(${set}) :
    /\ JsPartial${index}(s, 0) = 0
    /\ \A n \in 0..Len(s) : JsPartial${index}(s, n) \in Int
    /\ \A n \in 0..(Len(s) - 1) : JsPartial${index}(s, n + 1) = JsPartial${index}(s, n) + JsAddend${index}(s[n + 1])
  <1> TAKE s \in Seq(${set})
  <1> DEFINE a == [i \in 1..Len(s) |-> JsAddend${index}(s[i])]
  <1>1. \A i \in 1..Len(s) : a[i] = JsAddend${index}(s[i]) /\ a[i] \in Int BY JsAddendInt${index}
  <1>2. \A n : JsPartial${index}(s, n) = JsSum(a, n) BY DEF JsPartial${index}
  <1> HIDE DEF a
  <1>3. \A n \in 0..Len(s) : JsSum(a, n) \in Int BY <1>1, JsSumInt
  <1> QED BY <1>1, <1>2, <1>3, JsSumNext
${writeSumLemmas({ total: `JsSummed${index}`, term: `JsAddend${index}`, set, definitions: [`JsSummed${index}`, `JsPartial${index}`], typed: `JsAddendInt${index}` })}`;
