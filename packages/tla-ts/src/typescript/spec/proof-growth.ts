import { applyFunction, updateFunction, type Value } from "../../values";
import {
  createHeap,
  getEntryAt,
  getHeapParts,
  getSettledPart,
  isRejected,
} from "./proof-heap-runs";
import {
  addLinear,
  createInteger,
  findLinear,
  getBoundText,
  getLinearText,
  getVariableLinear,
  isAtLeastZero,
  isSameValue,
  replaceEntries,
  substituteText,
  type HeapRun,
  type Interval,
  type Linear,
  type Symbols,
} from "./proof-symbols";
import {
  compareRuns,
  getHeapSize,
  getRecordField,
  getTerm,
  HEAP_BASE,
  HEAP_FIELDS,
  isFunction,
  nameHeap,
  type NamedHeap,
  type NamedState,
  type Terms,
} from "./proof-terms";
import type { Tracer } from "./proof-trace";

const HELD = "envsHeld";
const COUNTING: Interval = { low: 0, high: Number.POSITIVE_INFINITY };

/** The heaps that a loop's iterations append entries to, whose sizes only the recursion over the loop tells. */
export interface LoopGrowth {
  index: number;
  parameter: string;
  /** The variables that the proof binds, which the operators of the recursion take. */
  bound: readonly string[];
  /** The fields of the state that hold the heaps. */
  fields: readonly string[];
  /** The sums over what holds after parameter iterations that are at least 0. */
  bounds: Linear[];
}

const getApplication = (growth: LoopGrowth, operator: string, count: string) =>
  `${operator}${growth.index}(${[...growth.bound, count].join(", ")})`;

/** What the loop gives after count iterations, by the recursion over it. */
export const getRunsTerm = (growth: LoopGrowth, count: string) =>
  getApplication(growth, "JsRuns", count);

const getSizeTerm = (growth: LoopGrowth, field: string) =>
  `${getRunsTerm(growth, growth.parameter)}.s.${field}.size`;

const getHeldTerm = (growth: LoopGrowth) => `${getRunsTerm(growth, growth.parameter)}.s.${HELD}`;

const readSize = (symbols: Symbols, state: Value, field: string) =>
  findLinear(symbols, applyFunction(applyFunction(state, field), "size"));

/** The growth of a loop whose first iteration takes start to one of after, or undefined where it leaves each heap's size. */
export const findGrowth = (
  symbols: Symbols,
  index: number,
  parameter: string,
  bound: readonly string[],
  start: Value,
  after: readonly Value[],
): LoopGrowth | undefined => {
  const isHeapField = (field: string) => getRecordField(start, field) !== undefined;
  const fields = HEAP_FIELDS.filter(
    (field) =>
      isHeapField(field) &&
      after.some(
        (state) =>
          !isSameValue(
            symbols,
            applyFunction(applyFunction(state, field), "size"),
            applyFunction(applyFunction(start, field), "size"),
          ),
      ),
  );
  if (fields.length === 0) return undefined;
  const growth: LoopGrowth = { index, parameter, bound, fields, bounds: [] };
  const held = getVariableLinear(getHeldTerm(growth));
  for (const field of fields) {
    const size = readSize(symbols, start, field);
    if (size === undefined) return undefined;
    growth.bounds.push(addLinear(getVariableLinear(getSizeTerm(growth, field)), size, -1));
  }
  const envs = fields.includes("envs")
    ? getVariableLinear(getSizeTerm(growth, "envs"))
    : readSize(symbols, start, "envs");
  if (envs === undefined) return undefined;
  growth.bounds.push(held, addLinear(envs, held, -1));
  return growth;
};

/** Whether a state's environments are at least those that its closures hold. */
export const holdsEnvironments = (symbols: Symbols, state: Value) => {
  const size = readSize(symbols, state, "envs");
  const held = findLinear(symbols, applyFunction(state, HELD));
  return (
    size !== undefined && held !== undefined && isAtLeastZero(symbols, addLinear(size, held, -1))
  );
};

/** The variables of growth that a trace takes, with the sums over several of them that it knows. */
export const getGrowthRanges = (growth: LoopGrowth) => {
  const intervals = new Map(
    [...growth.fields.map((field) => getSizeTerm(growth, field)), getHeldTerm(growth)].map(
      (variable) => [variable, COUNTING] as const,
    ),
  );
  return { intervals, known: growth.bounds };
};

const getPartedFields = (symbols: Symbols, growth: LoopGrowth | undefined, start: Value) =>
  HEAP_FIELDS.filter(
    (field) =>
      growth?.fields.includes(field) ||
      (getRecordField(start, field) !== undefined &&
        getHeapParts(symbols, applyFunction(start, field)).runs.length > 0),
  );

/** State with its growing heaps cut to what start has, or undefined where they have less. */
export const settleState = (
  tracer: Tracer,
  growth: LoopGrowth | undefined,
  state: Value,
  start: Value,
): Value | undefined => {
  const symbols = tracer.symbols;
  let settled = growth === undefined ? state : updateFunction(state, [HELD], 0, () => 0);
  for (const field of getPartedFields(symbols, growth, start)) {
    const [size, startSize] = [state, start].map((inner) =>
      applyFunction(applyFunction(inner, field), "size"),
    );
    if (!growth?.fields.includes(field) && !isSameValue(symbols, size, startSize)) return undefined;
    const part = getSettledPart(tracer, applyFunction(state, field), applyFunction(start, field));
    if (part === undefined) return undefined;
    settled = updateFunction(settled, [field], 0, () => part);
  }
  return settled;
};

/** The state after parameter iterations, whose growing heaps start with what settled keeps of them. */
export const growState = (
  symbols: Symbols,
  growth: LoopGrowth | undefined,
  settled: Value,
  start: Value,
) =>
  getPartedFields(symbols, growth, start).reduce(
    (state, field) =>
      updateFunction(state, [field], 0, (part) => {
        const runs = applyFunction(part, "runs");
        const startRuns = getHeapParts(symbols, applyFunction(start, field)).runs;
        const kept: HeapRun[] = isFunction(runs)
          ? runs.range.map((run, index) => {
              const entries = applyFunction(run, "entries");
              return {
                start: applyFunction(run, "start"),
                entries: isFunction(entries) ? entries.range : [],
                gap: startRuns[index].gap,
              };
            })
          : [];
        const grown: HeapRun[] = growth?.fields.includes(field)
          ? [
              {
                start: createInteger(symbols, getSizeTerm(growth, field)),
                entries: [],
                gap: undefined,
              },
            ]
          : [];
        return createHeap(symbols, {
          front: applyFunction(part, "front"),
          runs: [...kept, ...grown],
        });
      }),
    growth === undefined
      ? settled
      : updateFunction(settled, [HELD], 0, () => createInteger(symbols, getHeldTerm(growth))),
  );

/** Whether each growing heap of state keeps the entries that state after parameter iterations holds, and no rejected promise after them. */
export const isGrowing = (symbols: Symbols, growth: LoopGrowth, state: Value, family: Value) =>
  growth.fields.every((field) => {
    const [parts, before] = [state, family].map((inner) =>
      getHeapParts(symbols, applyFunction(inner, field)),
    );
    return (
      parts.runs.length === before.runs.length &&
      (field !== "objs" || parts.runs.every((run) => !run.entries.some(isRejected)))
    );
  });

/** The formula that growth's heaps hold what the proof takes of them after count iterations. */
export const getGrowthFacts = (growth: LoopGrowth, count: string) => {
  const variables = [...getGrowthRanges(growth).intervals.keys()];
  return [
    ...variables.map((variable) => `${variable} \\in Int`),
    ...growth.bounds.map(getBoundText),
    getApplication(growth, "JsGrown", growth.parameter),
  ].map((fact) => substituteText(fact, growth.parameter, count));
};

/** What a loop's calls take besides its state and value. */
export interface LoopArguments {
  context: Value;
  loop: Value;
  /** What the call gives where it goes on with start. */
  arrived: Value;
}

const getKeptPart = (symbols: Symbols, heap: Value) => {
  const parts = getHeapParts(symbols, heap);
  return createHeap(symbols, { ...parts, runs: parts.runs.slice(0, -1) });
};

const getDefinedTerm = (value: Value, terms: Terms) => {
  const term = getTerm(value, terms);
  terms.facts.clear();
  return term;
};

/** Defines the recursion over the loop that args give. */
export const defineRuns = (growth: LoopGrowth, args: LoopArguments, terms: Terms) => {
  terms.definitions.push(
    `${getRunsTerm(growth, growth.parameter)} == JsLoopRun(${getDefinedTerm(args.arrived, terms)}, ${getDefinedTerm(args.context, terms)}, ${getDefinedTerm(args.loop, terms)})[${growth.parameter}]`,
  );
};

/** Defines what an iteration keeps of the heaps that growth's loop starts with, and names the heaps of family. */
export const defineGrown = (growth: LoopGrowth, family: Value, start: NamedState, terms: Terms) => {
  const symbols = terms.symbols;
  const runs = getRunsTerm(growth, growth.parameter);
  const grown = getApplication(growth, "JsGrown", growth.parameter);
  const stated = growth.fields.flatMap((field) => {
    const heap = applyFunction(family, field);
    const startHeap = applyFunction(start.value, field);
    const before = nameHeap(startHeap, terms);
    const changes = getChanges(getKeptPart(symbols, heap), startHeap, terms);
    const term = `${runs}.s.${field}`;
    const changed = changes.map((change) => change.index);
    const facts = [
      `JsHeap(${term})`,
      getFrameText(term, before, changed),
      ...changes.map(
        (change) =>
          `HeapGet(${term}, ${getLinearText(change.index)}) = ${getDefinedTerm(change.entry, terms)}`,
      ),
      ...(field === "objs" && terms.baseTerm === HEAP_BASE
        ? [getFreeText(term, `${term}.size`)]
        : []),
    ];
    terms.heaps.set(heap, {
      term,
      field: before.field,
      size: getVariableLinear(`${term}.size`),
      isClosed: false,
      origin: { kind: "growth", grown, before, changed, facts, records: undefined },
    });
    return facts;
  });
  terms.definitions.push(`${grown} == ${stated.map((fact) => `(${fact})`).join(" /\\ ")}`);
};

const getChanges = (kept: Value, start: Value, terms: Terms) => {
  const symbols = terms.symbols;
  if (getHeapParts(symbols, start).runs.length > 0) {
    return compareRuns(kept, start, symbols)?.set ?? [];
  }
  return Array.from({ length: getHeapSize(start) }, (_value, offset) => ({
    index: { terms: [], offset: offset + 1 },
  })).flatMap((place) => {
    const [entry, before] = [kept, start].map((heap) => getEntryAt(symbols, heap, place.index));
    return entry === before ? [] : [{ ...place, entry, before }];
  });
};

/** The formula that heap holds the entries of before but for those at the indices changed. */
export const getFrameText = (heap: string, before: NamedHeap, changed: readonly Linear[]) =>
  `\\A jsEntry \\in 1..${getLinearText(before.size)} : jsEntry \\notin {${changed.map(getLinearText).join(", ")}} => HeapGet(${heap}, jsEntry) = HeapGet(${before.term}, jsEntry)`;

/** The formula that no object of a heap of a size is a rejected promise that nothing handles. */
export const getFreeText = (heap: string, size: string) =>
  `\\A jsEntry \\in 1..${size} : ~JsRejected(HeapGet(${heap}, jsEntry))`;

/** The value of state as another object, which a proof can give a name of its own. */
export const copyState = (state: Value) =>
  isFunction(state) ? replaceEntries(state, state.domain, [...state.range]) : state;

export const LOOP_LEMMAS = String.raw`JsLoopRun(start, ctx, loop) == CHOOSE f : f = [i \in Nat |-> IF i = 0 THEN start ELSE ProgramLoopIteration(f[i - 1].s, ctx, loop, f[i - 1].c.value)]
LEMMA JsLoopRunNext == \A start, ctx, loop : JsLoopRun(start, ctx, loop)[0] = start /\ \A n \in Nat : JsLoopRun(start, ctx, loop)[n + 1] = ProgramLoopIteration(JsLoopRun(start, ctx, loop)[n].s, ctx, loop, JsLoopRun(start, ctx, loop)[n].c.value)
  <1> TAKE start, ctx, loop
  <1> DEFINE D(v) == ProgramLoopIteration(v.s, ctx, loop, v.c.value)
  <1>1. ASSUME NEW f, JsIsIterated(f, start, D) PROVE JsIterates(f, start, D)
    <2> HIDE DEF D
    <2> QED BY <1>1, JsIteratedNext, Isa
  <1>2. JsIsIterated(JsLoopRun(start, ctx, loop), start, D) BY DEF JsIsIterated, JsLoopRun
  <1>3. \A k \in Nat : JsLoopRun(start, ctx, loop)[k] = IF k = 0 THEN start ELSE ProgramLoopIteration(JsLoopRun(start, ctx, loop)[k - 1].s, ctx, loop, JsLoopRun(start, ctx, loop)[k - 1].c.value)
    BY <1>1, <1>2 DEF JsIterates
  <1> QED BY <1>3
`;
