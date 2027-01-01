import { TlaTypeScriptError } from "../../errors";
import {
  applyFunction,
  findSortedIndex,
  formatValue,
  getSequenceElements,
  valuesEqual,
  type Value,
} from "../../values";
import { getHeapParts, readEntry } from "./proof-heap-runs";
import { NAMED_BUCKET } from "./proof-sequences";
import {
  findLinear,
  getLinearText,
  getSymbolic,
  getVariables,
  hasSymbols,
  isSameValue,
  type Linear,
  type Symbols,
} from "./proof-symbols";

type FunctionValue = Extract<Value, { kind: "Function" }>;

interface HeapEntry {
  /** The term of the entry that the change writes. */
  entry: string;
  isClosed: boolean;
}

interface EntrySet extends HeapEntry {
  kind: "set";
  index: Linear;
}

interface EntryAppend extends HeapEntry {
  kind: "append";
}

interface Truncation {
  kind: "truncate";
  size: Linear;
}

type HeapChange = EntrySet | EntryAppend | Truncation;

interface BaseHeap {
  kind: "base";
}

export interface HeapWrite {
  kind: "write";
  operator: string;
  body: string;
  before: NamedHeap;
  change: HeapChange;
}

/** A heap that a loop's iterations or a conversion append entries to, of which grown states what it holds. */
export interface HeapGrowth {
  kind: "growth";
  grown: string;
  before: NamedHeap;
  /** The indices of the entries of before that the iterations change. */
  changed: readonly Linear[];
  /** What grown states of a heap that a loop grows: its shape, what it keeps of before, and each entry of changed. */
  facts: readonly string[];
  /** The entries that follow those of before, where grown gives each of them. */
  records: RecordEntries | undefined;
}

/** Entries that each hold the object of a record. */
export interface RecordEntries {
  /** The operator that gives a record's object. */
  operator: string;
  /** The object as the operator's definition gives it. */
  entry: string;
  /** The sequence of the records. */
  source: string;
}

/** A heap that the proof names: one that the base state holds, one change to another named heap, or one that a loop grows. */
export interface NamedHeap {
  /** The term that refers to the heap, such as JsHeapBase.objs or JsH3(jsC). */
  term: string;
  /** The field of the base state that holds the heap or the first one it changes. */
  field: string;
  size: Linear;
  /** Whether the heap mentions no symbol, so that check() can evaluate it. */
  isClosed: boolean;
  origin: BaseHeap | HeapWrite | HeapGrowth;
}

/** A state that the proof names: its definition over the state before it, and what changed. */
export interface NamedState {
  /** The term that refers to the state, such as JsS3 or JsLoopF1((x + 1)). */
  term: string;
  /** The operator whose definition gives the state. */
  operator: string;
  /** The definition's body, over the state before. */
  body: string;
  value: FunctionValue;
  previous: NamedState | undefined;
  /** Whether the state and those before it mention no symbol, so that check() can evaluate it. */
  isClosed: boolean;
  /** The heaps that the body gives by a term of their family where another names the value, by field. */
  heaps: ReadonlyMap<string, NamedHeap>;
}

interface GrowingPlan {
  start: FunctionValue;
  define: (start: NamedState) => void;
}

/** A family of states that a lemma states, which the terms name where they first write an instance of it. */
export interface FamilyPlan {
  operator: string;
  parameter: string;
  family: FunctionValue;
  /** The term of the parameter at the instance that the plan is for. */
  argument: string;
  /** What to do with the state that the family starts from, where the family takes its heaps from a recursion. */
  growing: GrowingPlan | undefined;
  /** The other instances to write through the family once it is named. */
  instances: { value: Value; family: Value; argument: string }[];
}

/** Where a proof reads the values of an evaluation: its symbols, the base state and the states it names. */
export interface Terms {
  symbols: Symbols;
  /** The term of each part of the base state, by identity. */
  paths: Map<object, string>;
  base: FunctionValue;
  baseTerm: string;
  states: NamedState[];
  byValue: Map<object, NamedState>;
  /** The name of each heap, by identity. */
  heaps: Map<Value, NamedHeap>;
  /** The first name of each heap that a family's instance names again, by identity. */
  renamedHeaps: Map<Value, NamedHeap>;
  /** Each heap that a definition writes, by the definition's body. */
  heapsByBody: Map<string, NamedHeap>;
  /** The names of the states that a definition writes, by the definition's body. */
  statesByBody: Map<string, string[]>;
  /** The heaps that only earlier theorems name heaps over. */
  hiddenHeaps: ReadonlySet<Value>;
  /** The facts about the base state that the terms written since the last clear rely on. */
  facts: Set<string>;
  /** The term of each function that a term names, by its literal. */
  functions: Map<string, string>;
  /** How many elements an array has whose properties are a named function, by the function's operator. */
  arrays: Map<string, number>;
  /** The term of each value that is an instance of a family that a lemma states, by identity. */
  instances: Map<object, string>;
  /** The pattern of each variable that lemmas bind, which the states and functions that hold it take as a parameter. */
  parameters: Map<string, RegExp>;
  /** The definitions of the named states and functions, in the order the terms named them. */
  definitions: string[];
  /** The family to name where the terms first write each instance, by identity. */
  plans: Map<object, FamilyPlan>;
  /** The index in states of the first state that the current theorem named. */
  scope: number;
  /** The states of earlier theorems that this one mentions. */
  earlier: Set<NamedState>;
  /** The families of states, which every theorem may name states over. */
  families: NamedState[];
}

const IDENTIFIER = /^[A-Za-z_]\w*$/;
const APPLICATION = /\bJs\w+\(/;
export const PLACE = /\bJs(?:At|Seen)\d/;
const LITERAL_LIMIT = 600;
const TERM_LIMIT = 2_000;
/** The state that a program starts in, where the spec's variable is JS.tla's whole state. */
export const LOOP_PARAMETER = "jsLoop";

export const HEAP_BASE = "JsHeapBase";
export const HEAP_FIELDS = ["objs", "envs"];

const getSelection = (term: string, key: Value) =>
  typeof key === "string" && IDENTIFIER.test(key)
    ? `${term}.${key}`
    : `${term}[${formatValue(key)}]`;

export const isFunction = (value: Value): value is FunctionValue =>
  typeof value === "object" && value.kind === "Function";

export const createTerms = (symbols: Symbols, base: Value, baseTerm: string): Terms => {
  if (!isFunction(base))
    throw new TlaTypeScriptError("tla-ts can't read the base state as a record");
  const paths = new Map<object, string>();
  paths.set(base, baseTerm);
  const visit = (value: Value, term: string, depth: number) => {
    if (!isFunction(value) || depth === 0) return;
    for (const key of value.domain) {
      if (value === base && HEAP_FIELDS.includes(String(key))) continue;
      const inner = applyFunction(value, key);
      const innerTerm = getSelection(term, key);
      if (typeof inner === "object" && !paths.has(inner)) paths.set(inner, innerTerm);
      visit(inner, innerTerm, depth - 1);
    }
  };
  visit(base, baseTerm, 4);
  const heaps = new Map<Value, NamedHeap>();
  for (const field of HEAP_FIELDS) {
    const heap = applyFunction(base, field);
    heaps.set(heap, {
      term: `${baseTerm}.${field}`,
      field,
      size: { terms: [], offset: getHeapSize(heap) },
      isClosed: true,
      origin: { kind: "base" },
    });
  }
  return {
    symbols,
    paths,
    base,
    baseTerm,
    states: [],
    byValue: new Map(),
    heaps,
    renamedHeaps: new Map(),
    heapsByBody: new Map(),
    statesByBody: new Map(),
    hiddenHeaps: new Set(),
    facts: new Set(),
    functions: new Map(),
    arrays: new Map(),
    instances: new Map(),
    parameters: new Map(),
    definitions: [],
    plans: new Map(),
    scope: 0,
    earlier: new Set(),
    families: [],
  };
};

/** Starts a theorem, whose new states and heaps the terms name only over its own and those of the families. */
export const startScope = (terms: Terms) => {
  terms.scope = terms.states.length;
  terms.earlier = new Set();
  const shared = new Set(
    [terms.base, ...terms.families.map((family) => family.value)].flatMap((state) =>
      HEAP_FIELDS.map((field) => applyFunction(state, field)),
    ),
  );
  terms.hiddenHeaps = new Set([...terms.heaps.keys()].filter((heap) => !shared.has(heap)));
};

/** Runs write in a scope of its own, whose names for values hold only where its path does. */
export const nameApart = <Result>(terms: Terms, write: () => Result) => {
  const byValue = terms.byValue;
  const heaps = terms.heaps;
  const renamedHeaps = terms.renamedHeaps;
  const instances = terms.instances;
  terms.byValue = new Map(byValue);
  terms.heaps = new Map(heaps);
  terms.renamedHeaps = new Map(renamedHeaps);
  terms.instances = new Map(instances);
  startScope(terms);
  const result = write();
  terms.byValue = byValue;
  terms.heaps = heaps;
  terms.renamedHeaps = renamedHeaps;
  terms.instances = instances;
  return result;
};

export const isState = (value: FunctionValue, base: FunctionValue) =>
  value.domain.length === base.domain.length &&
  value.domain.every((key, index) => key === base.domain[index]);

export const getHeapSize = (heap: Value) => {
  const size = applyFunction(heap, "size");
  if (typeof size !== "number") throw new TlaTypeScriptError("tla-ts can't read a heap's size");
  return size;
};

const getKnownChanges = (heap: Value, before: Value, terms: Terms): HeapChange[] => {
  const size = getHeapSize(heap);
  const beforeSize = getHeapSize(before);
  const changes: HeapChange[] = [];
  let kept = Math.min(size, beforeSize);
  if (size < beforeSize) {
    while (kept > 0 && readEntry(heap, kept) !== readEntry(before, kept)) kept--;
    changes.push({ kind: "truncate", size: { terms: [], offset: kept } });
  }
  for (const offset of getDifferingEntries(heap, before, kept)) {
    const entry = writeEntry(readEntry(heap, offset), terms);
    changes.push({ kind: "set", index: { terms: [], offset }, ...entry });
  }
  for (let index = kept + 1; index <= size; index++) {
    changes.push({ kind: "append", ...writeEntry(readEntry(heap, index), terms) });
  }
  return changes;
};

const writeEntry = (entry: Value, terms: Terms): HeapEntry => ({
  entry: writeTerm(entry, terms, { isLiteral: false }),
  isClosed: isClosedTerm(entry, terms),
});

/** How a heap differs from another that has gaps at the same places, or undefined where another doesn't. */
export const compareRuns = (heap: Value, other: Value, symbols: Symbols) => {
  const parts = getHeapParts(symbols, heap);
  const otherParts = getHeapParts(symbols, other);
  const last = parts.runs.length - 1;
  const size = getHeapSize(parts.front);
  const isAligned =
    otherParts.runs.length === parts.runs.length &&
    getHeapSize(otherParts.front) === size &&
    parts.runs.every((run, index) => {
      const otherRun = otherParts.runs[index];
      return (
        run.gap === otherRun.gap &&
        isSameValue(symbols, run.start, otherRun.start) &&
        (index === last || run.entries.length === otherRun.entries.length)
      );
    });
  if (!isAligned) return undefined;
  const set = getDifferingEntries(parts.front, otherParts.front, size).map((offset) => ({
    index: { terms: [], offset },
    entry: readEntry(parts.front, offset),
    before: readEntry(otherParts.front, offset),
  }));
  const inRuns = parts.runs.flatMap((run, index) => {
    const start = findLinear(symbols, run.start);
    const before = otherParts.runs[index].entries;
    return run.entries.flatMap((entry, position) =>
      start === undefined || position >= before.length || entry === before[position]
        ? []
        : [
            {
              index: { ...start, offset: start.offset + position + 1 },
              entry,
              before: before[position],
            },
          ],
    );
  });
  const lastRun = parts.runs[last];
  const otherCount = otherParts.runs[last].entries.length;
  return {
    set: [...set, ...inRuns],
    appended: lastRun.entries.slice(otherCount),
    isShorter: lastRun.entries.length < otherCount,
  };
};

const getHeapChanges = (heap: Value, before: Value, terms: Terms): HeapChange[] => {
  if (!isGrown(heap, terms)) return getKnownChanges(heap, before, terms);
  const difference = compareRuns(heap, before, terms.symbols);
  const size = findLinear(terms.symbols, applyFunction(heap, "size"));
  if (difference === undefined || size === undefined) {
    throw new TlaTypeScriptError("tla-ts can't name a heap that a loop's iterations grow");
  }
  return [
    ...(difference.isShorter ? [{ kind: "truncate" as const, size }] : []),
    ...difference.set.map((change) => ({
      kind: "set" as const,
      index: change.index,
      ...writeEntry(change.entry, terms),
    })),
    ...difference.appended.map((entry) => ({
      kind: "append" as const,
      ...writeEntry(entry, terms),
    })),
  ];
};

/** Whether heap has entries that nothing tells. */
export const isGrown = (heap: Value, terms: Terms) =>
  getHeapParts(terms.symbols, heap).runs.length > 0;

const getDifferingEntries = (heap: Value, other: Value, count: number) => {
  const pages = applyFunction(heap, "pages");
  const otherPages = applyFunction(other, "pages");
  const differing: number[] = [];
  for (let page = 1; (page - 1) * 256 < count; page++) {
    if (applyFunction(pages, page) === applyFunction(otherPages, page)) continue;
    for (let index = (page - 1) * 256 + 1; index <= Math.min(count, page * 256); index++) {
      if (readEntry(heap, index) !== readEntry(other, index)) differing.push(index);
    }
  }
  return differing;
};

const writeHeapChange = (before: NamedHeap, change: HeapChange) => {
  if (change.kind === "truncate") {
    return `HeapTruncate(${before.term}, ${getLinearText(change.size)})`;
  }
  return change.kind === "append"
    ? `HeapAppend(${before.term}, ${change.entry})`
    : `HeapSet(${before.term}, ${getLinearText(change.index)}, ${change.entry})`;
};

const getChangedSize = (before: NamedHeap, change: HeapChange): Linear => {
  if (change.kind === "truncate") return change.size;
  return change.kind === "append"
    ? { ...before.size, offset: before.size.offset + 1 }
    : before.size;
};

const changeHeap = (before: NamedHeap, change: HeapChange, terms: Terms): NamedHeap => {
  const body = writeHeapChange(before, change);
  const known = terms.heapsByBody.get(body);
  if (known !== undefined) return known;
  const operator = `JsH${terms.heapsByBody.size + 1}`;
  const heap: NamedHeap = {
    term: getApplication(operator, getParameters(body, terms)),
    field: before.field,
    size: getChangedSize(before, change),
    isClosed: before.isClosed && (change.kind === "truncate" || change.isClosed),
    origin: { kind: "write", operator, body, before, change },
  };
  terms.heapsByBody.set(body, heap);
  terms.definitions.push(`${heap.term} == ${body}`);
  return heap;
};

const countChanges = (heap: Value, candidate: Value, terms: Terms) => {
  if (isGrown(heap, terms) || isGrown(candidate, terms)) {
    const difference = compareRuns(heap, candidate, terms.symbols);
    return difference === undefined
      ? Infinity
      : difference.set.length + difference.appended.length + (difference.isShorter ? 1 : 0);
  }
  const size = getHeapSize(heap);
  const candidateSize = getHeapSize(candidate);
  const kept = Math.min(size, candidateSize);
  return getDifferingEntries(heap, candidate, kept).length + Math.abs(size - candidateSize);
};

const createScopeCheck = (value: Value, terms: Terms) => {
  const loops = [...terms.parameters].filter((entry) => entry[0].startsWith(LOOP_PARAMETER));
  if (loops.length === 0) return () => true;
  const held = getVariables(terms.symbols, [value]).join(" ");
  const others = loops.flatMap((entry) => (entry[1].test(held) ? [] : [entry[1]]));
  return (term: string) => !others.some((parameter) => parameter.test(term));
};

export const nameHeap = (heap: Value, terms: Terms): NamedHeap => {
  const known = terms.heaps.get(heap);
  if (known !== undefined) return known;
  const isClosed = !hasSymbols(terms.symbols, heap);
  const isInScope = createScopeCheck(heap, terms);
  let best = applyFunction(terms.base, "objs");
  let bestCount = Infinity;
  for (const [candidate, named] of terms.heaps) {
    if (terms.hiddenHeaps.has(candidate) || (isClosed && !named.isClosed)) continue;
    if (!isInScope(named.term)) continue;
    const count = countChanges(heap, candidate, terms);
    if (count > bestCount) continue;
    best = candidate;
    bestCount = count;
  }
  const named = getHeapChanges(heap, best, terms).reduce(
    (changed, change) => changeHeap(changed, change, terms),
    nameHeap(best, terms),
  );
  terms.heaps.set(heap, named);
  return named;
};

const getWrittenChange = (operator: string, args: readonly Value[], terms: Terms): HeapChange => {
  if (operator === "HeapAppend") return { kind: "append", ...writeEntry(args[1], terms) };
  const linear = findLinear(terms.symbols, args[1]);
  if (linear === undefined) {
    throw new TlaTypeScriptError("tla-ts can't tell which entry of a heap is written");
  }
  return operator === "HeapTruncate"
    ? { kind: "truncate", size: linear }
    : { kind: "set", index: linear, ...writeEntry(args[2], terms) };
};

/** Names the heap that a call of a JS.tla heap operator makes as that change to its argument, and gives that name. */
export const nameHeapWrite = (
  operator: string,
  args: readonly Value[],
  result: Value,
  terms: Terms,
): NamedHeap => {
  const written = changeHeap(
    nameHeap(args[0], terms),
    getWrittenChange(operator, args, terms),
    terms,
  );
  const isNamed = written.isClosed || hasSymbols(terms.symbols, result);
  if (isNamed && !terms.heaps.has(result)) terms.heaps.set(result, written);
  return written;
};

const getStateTerm = (state: NamedState | undefined, terms: Terms) => state?.term ?? terms.baseTerm;

export const getStateValue = (state: NamedState | undefined, terms: Terms) =>
  state?.value ?? terms.base;

const getSharedCount = (value: FunctionValue, other: FunctionValue) =>
  value.range.filter((inner, index) => inner === other.range[index]).length;

const getParameters = (text: string, terms: Terms) =>
  [...terms.parameters].flatMap((entry) => (entry[1].test(text) ? [entry[0]] : []));

/** Lets lemmas bind parameter, so that the states and functions that hold it take it. */
export const addParameter = (terms: Terms, parameter: string) => {
  terms.parameters.set(parameter, new RegExp(`(?<![.!"\\w])${parameter}(?!\\w|"| \\|->)`));
};

export const getApplication = (operator: string, parameters: readonly string[]) =>
  parameters.length === 0 ? operator : `${operator}(${parameters.join(", ")})`;

const writeStateBody = (state: NamedState, terms: Terms) => {
  const before = getStateValue(state.previous, terms);
  const pending = [...terms.facts];
  const updates: string[] = [];
  for (const [index, key] of state.value.domain.entries()) {
    const field = String(key);
    const inner = state.value.range[index];
    const beforeInner = before.range[index];
    if (HEAP_FIELDS.includes(field)) {
      if (inner !== beforeInner) updates.push(`!.${field} = ${nameHeap(inner, terms).term}`);
      continue;
    }
    if (inner === beforeInner || valuesEqual(inner, beforeInner)) continue;
    updates.push(`!.${field} = ${writeTerm(inner, terms, { isLiteral: false })}`);
  }
  terms.facts.clear();
  for (const fact of pending) terms.facts.add(fact);
  const beforeTerm = getStateTerm(state.previous, terms);
  return updates.length === 0 ? beforeTerm : `[${beforeTerm} EXCEPT ${updates.join(", ")}]`;
};

const isOverClosed = (previous: NamedState | undefined) => previous?.isClosed ?? true;

const getPrevious = (value: FunctionValue, options: { isClosed: boolean }, terms: Terms) => {
  const isNamed = (state: NamedState) =>
    !options.isClosed || getParameters(state.term, terms).length === 0;
  const getShared = (state: NamedState | undefined) =>
    getSharedCount(value, getStateValue(state, terms));
  const isInScope = createScopeCheck(value, terms);
  const family = terms.families
    .filter((state) => isNamed(state) && isInScope(state.term))
    .reduce<NamedState | undefined>(
      (best, state) => (getShared(state) > getShared(best) ? state : best),
      undefined,
    );
  return [...terms.earlier, ...terms.states.slice(terms.scope)]
    .filter(isNamed)
    .reduce((best, state) => (getShared(state) >= getShared(best) ? state : best), family);
};

const renameHeap = (heap: Value, named: NamedHeap, terms: Terms) => {
  const known = terms.heaps.get(heap);
  if (known !== undefined && known.term !== named.term) terms.renamedHeaps.set(heap, known);
  terms.heaps.set(heap, named);
};

const findSameFamily = (value: FunctionValue, terms: Terms) => {
  const same = terms.families.find((family) => isSameValue(terms.symbols, family.value, value));
  if (same === undefined) return undefined;
  const state = { ...same, value };
  terms.byValue.set(value, state);
  terms.earlier.add(state);
  for (const field of HEAP_FIELDS) {
    const named = terms.heaps.get(applyFunction(same.value, field));
    if (named !== undefined) renameHeap(applyFunction(value, field), named, terms);
  }
  return state;
};

const nameState = (value: FunctionValue, terms: Terms): NamedState => {
  const same = findSameFamily(value, terms);
  if (same !== undefined) return same;
  const isClosed = !hasSymbols(terms.symbols, value);
  const previous = getPrevious(value, { isClosed }, terms);
  const state: NamedState = {
    term: "",
    operator: "",
    body: "",
    value,
    previous,
    isClosed: isClosed && isOverClosed(previous),
    heaps: new Map(),
  };
  terms.byValue.set(value, state);
  state.body = writeStateBody(state, terms);
  const parameters = getParameters(state.body, terms);
  state.isClosed &&= parameters.length === 0;
  const taken = new Set(terms.states.slice(terms.scope).map((other) => other.operator));
  const operators = terms.statesByBody.get(state.body) ?? [];
  const known = operators.find((operator) => !taken.has(operator));
  state.operator = known ?? `JsS${terms.states.length + 1}`;
  state.term = getApplication(state.operator, parameters);
  if (known === undefined) {
    terms.definitions.push(`${state.term} == ${state.body}`);
    terms.statesByBody.set(state.body, [...operators, state.operator]);
  }
  terms.states.push(state);
  return state;
};

const applyPlan = (value: FunctionValue, terms: Terms) => {
  const plan = terms.plans.get(value);
  if (plan === undefined) return terms.byValue.get(value);
  terms.plans.delete(value);
  const growing = plan.growing;
  if (!terms.byValue.has(plan.family)) {
    const previous =
      growing === undefined
        ? getPrevious(value, { isClosed: !hasSymbols(terms.symbols, value) }, terms)
        : nameState(growing.start, terms);
    if (growing !== undefined && previous !== undefined) {
      terms.families.push(previous);
      growing.define(previous);
    }
    nameFamily(terms, plan.family, previous, plan.operator, [plan.parameter]);
  }
  if (growing === undefined) {
    addInstance(terms, value, plan.family, new Map([[plan.parameter, plan.argument]]));
  } else if (value !== growing.start) {
    addInstance(terms, value, growing.start, new Map([[plan.parameter, plan.argument]]));
  }
  for (const [index, instance] of plan.instances.entries()) {
    if (
      isFunction(instance.family) &&
      isState(instance.family, terms.base) &&
      !terms.byValue.has(instance.family)
    ) {
      const before = terms.byValue.get(plan.family)?.previous;
      nameFamily(terms, instance.family, before, `${plan.operator}End${index === 0 ? "" : index}`, [
        plan.parameter,
      ]);
    }
    addInstance(
      terms,
      instance.value,
      instance.family,
      new Map([[plan.parameter, instance.argument]]),
    );
  }
  return terms.byValue.get(value);
};

/** The field of value, where value is a record that has it. */
export const getRecordField = (value: Value, field: string) =>
  isFunction(value) &&
  value.domain.every((key) => typeof key === "string") &&
  findSortedIndex(value.domain, field) >= 0
    ? applyFunction(value, field)
    : undefined;

/** Names the family of value, or of its state where it is a completion, before a term writes a part of it. */
export const preparePlan = (value: Value, terms: Terms) => {
  const state = getRecordField(value, "s") ?? value;
  if (isFunction(state) && terms.plans.has(state)) applyPlan(state, terms);
};

/** Names value, whose symbols in parameters make it a family, as operator over previous. */
export const nameFamily = (
  terms: Terms,
  value: FunctionValue,
  previous: NamedState | undefined,
  operator: string,
  parameters: readonly string[],
) => {
  for (const parameter of parameters) addParameter(terms, parameter);
  const state: NamedState = {
    term: operator,
    operator,
    body: "",
    value,
    previous,
    isClosed: isOverClosed(previous) && !hasSymbols(terms.symbols, value),
    heaps: new Map(),
  };
  terms.byValue.set(value, state);
  state.body = writeStateBody(state, terms);
  state.term = getApplication(operator, getParameters(state.body, terms));
  terms.definitions.push(`${state.term} == ${state.body}`);
  terms.states.push(state);
  terms.families.push(state);
  return state;
};

const instantiateChange = (
  change: HeapChange,
  substitute: (text: string) => string,
): HeapChange => {
  if (change.kind === "truncate") {
    return { ...change, size: renameVariables(change.size, substitute) };
  }
  const entry = substitute(change.entry);
  return change.kind === "append"
    ? { ...change, entry }
    : { ...change, entry, index: renameVariables(change.index, substitute) };
};

const renameVariables = (linear: Linear, rename: (text: string) => string): Linear => ({
  ...linear,
  terms: linear.terms.map((term) => ({ ...term, variable: rename(term.variable) })),
});

const instantiateHeap = (
  heap: NamedHeap,
  substitute: (text: string) => string,
  terms: Terms,
): NamedHeap => {
  const term = substitute(heap.term);
  const origin = heap.origin;
  if (origin.kind === "base" || term === heap.term) return heap;
  const size = renameVariables(heap.size, substitute);
  if (origin.kind === "growth") {
    return { ...heap, term, size, origin: { ...origin, grown: substitute(origin.grown) } };
  }
  const change = instantiateChange(origin.change, substitute);
  const before = instantiateHeap(origin.before, substitute, terms);
  const body = substitute(origin.body);
  const instance: NamedHeap = { ...heap, term, size, origin: { ...origin, body, before, change } };
  if (!terms.heapsByBody.has(body)) terms.heapsByBody.set(body, instance);
  return instance;
};

/** Writes each part of instance that differs from family as the family's term where each parameter is its argument. */
export const addInstance = (
  terms: Terms,
  instance: Value,
  family: Value,
  args: ReadonlyMap<string, string>,
) => {
  const pattern = new RegExp(`\\b(?:${[...args.keys()].join("|")})\\b`, "g");
  const substitute = (text: string) =>
    args.size === 0 ? text : text.replace(pattern, (parameter) => `(${args.get(parameter)})`);
  const isMoved = [...args].some((entry) => entry[0] !== entry[1]);
  const isStart = [...args.values()].every((argument) => argument === "0");
  const visit = (inner: Value, familyInner: Value) => {
    if (inner === familyInner || typeof inner !== "object" || typeof familyInner !== "object") {
      return;
    }
    const familyState = terms.byValue.get(familyInner);
    if (familyState === undefined || !isFunction(inner)) {
      const written = writeTerm(familyInner, terms, { isLiteral: false });
      const term = substitute(written);
      const isPlain = isStart && !APPLICATION.test(term);
      const isKept =
        !isPlain && (hasSymbols(terms.symbols, inner) || !written.includes(LOOP_PARAMETER));
      if (isKept && !PLACE.test(term)) terms.instances.set(inner, term);
    } else {
      const heaps = new Map<string, NamedHeap>();
      const state: NamedState = {
        term: substitute(familyState.term),
        operator: familyState.operator,
        body: substitute(familyState.body),
        value: inner,
        previous: familyState.previous,
        isClosed: familyState.isClosed,
        heaps,
      };
      terms.byValue.set(inner, state);
      terms.states.push(state);
      for (const field of HEAP_FIELDS) {
        const heap = applyFunction(inner, field);
        const familyHeap = applyFunction(familyInner, field);
        const named = terms.heaps.get(familyHeap);
        if (named === undefined) continue;
        const instantiated = instantiateHeap(named, substitute, terms);
        if (heap === familyHeap) {
          if (instantiated.term !== named.term && isMoved) {
            heaps.set(field, instantiated);
          }
          continue;
        }
        renameHeap(heap, instantiated, terms);
        const parts = getHeapParts(terms.symbols, heap);
        const familyParts = getHeapParts(terms.symbols, familyHeap);
        const [front, familyFront] = [parts.front, familyParts.front];
        const count = Math.min(getHeapSize(front), getHeapSize(familyFront));
        for (const index of getDifferingEntries(front, familyFront, count)) {
          visit(readEntry(front, index), readEntry(familyFront, index));
        }
        for (const [index, run] of familyParts.runs.entries()) {
          const entries = parts.runs[index]?.entries ?? [];
          for (const [position, entry] of run.entries.entries()) {
            if (position < entries.length) visit(entries[position], entry);
          }
        }
      }
    }
    if (isFunction(inner) && isFunction(familyInner)) {
      for (const [index, key] of inner.domain.entries()) {
        if (familyState !== undefined && HEAP_FIELDS.includes(String(key))) continue;
        visit(inner.range[index], familyInner.range[index]);
      }
    }
  };
  visit(instance, family);
};

const writeFunction = (
  keys: readonly string[],
  values: readonly string[],
  isRecord: boolean,
  isSequence: boolean,
) => {
  if (isRecord) {
    const fields = keys.map((key, index) => `${key} |-> ${values[index]}`);
    return `[${fields.sort().join(", ")}]`;
  }
  if (isSequence) return `<<${values.join(", ")}>>`;
  if (keys.length === 0) return "<<>>";
  const body = values
    .slice(0, -1)
    .reduceRight(
      (rest, inner, index) => `IF jsKey = ${keys[index]} THEN ${inner} ELSE ${rest}`,
      values.at(-1) ?? "",
    );
  return `[jsKey \\in {${keys.join(", ")}} |-> ${body}]`;
};

export const isHeap = (value: Value) =>
  isFunction(value) &&
  value.domain.length === 2 &&
  value.domain.every((key) => key === "pages" || key === "size");

/** Whether value is a page of a heap that a state holds, or the sequence of its pages. */
export const isHeapPart = (value: Value, terms: Terms) =>
  typeof value === "object" &&
  [...terms.heaps.keys()].some((heap) => {
    const pages = applyFunction(heap, "pages");
    const known = applyFunction(getHeapParts(terms.symbols, heap).front, "pages");
    return value === pages || (isFunction(known) && known.range.includes(value));
  });

/** Whether value is or holds a whole state of the interpreter or one of its heaps, which the terms write by name. */
export const hasStateOrHeap = (value: Value, terms: Terms): boolean => {
  if (typeof value !== "object") return false;
  if (value.kind === "Set") return value.elements.some((inner) => hasStateOrHeap(inner, terms));
  return (
    isFunction(value) &&
    (isHeap(value) ||
      isState(value, terms.base) ||
      value.range.some((inner) => hasStateOrHeap(inner, terms)))
  );
};

/** A TLA+ term for value, in the evaluation's symbols, the base state's terms and its named states. */
export const getTerm = (value: Value, terms: Terms): string =>
  writeTerm(value, terms, { isLiteral: false });

/** Whether value is a record, which JS.tla also builds as a function over the names of its fields. */
export const isRecordFunction = (value: FunctionValue) =>
  value.functionClass === "record" ||
  (value.domain.length > 0 &&
    value.domain.every((key) => typeof key === "string" && IDENTIFIER.test(key)));

const writeTerm = (value: Value, terms: Terms, options: { isLiteral: boolean }): string => {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return value < 0 ? `(${value})` : String(value);
  if (typeof value === "string") return formatValue(value);
  if (!options.isLiteral) {
    const instance = terms.instances.get(value);
    if (instance !== undefined) return instance;
    if (isHeap(value)) return nameHeap(value, terms).term;
    const known = terms.paths.get(value);
    if (known !== undefined) {
      if (known === terms.baseTerm) return known;
      const literal = writeTerm(value, terms, { isLiteral: true });
      if (literal.length > LITERAL_LIMIT) return known;
      terms.facts.add(`${known} = ${literal}`);
      return literal;
    }
  }
  if (value.kind === "ModelValue") {
    const symbolic = getSymbolic(terms.symbols, value);
    if (symbolic === undefined) return value.name;
    if (symbolic.kind === "Text")
      return `ToString(${writeTerm(symbolic.value, terms, { isLiteral: options.isLiteral })})`;
    if (symbolic.kind === "Digits")
      return `JsDigits(${writeTerm(symbolic.index, terms, { isLiteral: options.isLiteral })})`;
    if (symbolic.kind === "Properties") {
      return `JsArrayProps(${writeTerm(symbolic.elements, terms, { isLiteral: options.isLiteral })}, ${writeTerm(symbolic.named, terms, { isLiteral: options.isLiteral })})`;
    }
    if (symbolic.kind === "Pages") {
      throw new TlaTypeScriptError("tla-ts can't write the pages of a heap that a loop grows");
    }
    if (symbolic.kind === "Opaque") return symbolic.text;
    if (symbolic.kind !== "Sequence") return `(${symbolic.text})`;
    const source =
      symbolic.dropped === 0
        ? symbolic.source
        : `SubSeq(${symbolic.source}, 1, ${symbolic.size} - ${symbolic.dropped})`;
    return symbolic.added.length === 0
      ? source
      : `(${source} \\o <<${symbolic.added.map((inner) => writeTerm(inner, terms, { isLiteral: options.isLiteral })).join(", ")}>>)`;
  }
  if (value.kind === "Function") {
    if (!options.isLiteral && isState(value, terms.base)) {
      const known = terms.byValue.get(value);
      if (known !== undefined) {
        if (!terms.states.includes(known, terms.scope)) terms.earlier.add(known);
        return known.term;
      }
      return terms.plans.has(value)
        ? getStateTerm(applyPlan(value, terms), terms)
        : nameState(value, terms).term;
    }
    const write = (inner: Value) => writeTerm(inner, terms, { isLiteral: options.isLiteral });
    const isRecord = isRecordFunction(value);
    const isSequence = getSequenceElements(value) !== undefined;
    const literal = writeFunction(
      value.domain.map((key) => (isRecord ? String(key) : write(key))),
      value.range.map(write),
      isRecord,
      isSequence,
    );
    if ((isRecord || isSequence) && literal.length <= TERM_LIMIT) return literal;
    const known = terms.functions.get(literal);
    if (known !== undefined) return known;
    const operator = `JsV${terms.functions.size + 1}`;
    const term = getApplication(operator, getParameters(literal, terms));
    if (value.domain[0] === NAMED_BUCKET && value.range.every(isFunction)) {
      const size = value.range.slice(1).reduce((sum, bucket) => sum + bucket.domain.length, 0);
      terms.arrays.set(operator, size);
    }
    terms.functions.set(literal, term);
    terms.definitions.push(`${term} == ${literal}`);
    return term;
  }
  if (value.kind === "Set") {
    return `{${value.elements.map((element) => writeTerm(element, terms, { isLiteral: options.isLiteral })).join(", ")}}`;
  }
  if (value.kind === "Interval") return formatValue(value);
  throw new TlaTypeScriptError(`tla-ts can't write a ${value.kind} value as a term`);
};

/** Whether the term of value mentions no symbol, directly or through the states it names. */
export const isClosedTerm = (value: Value, terms: Terms): boolean => {
  if (typeof value !== "object" || value === terms.base) return true;
  if (value.kind === "ModelValue") return !hasSymbols(terms.symbols, value);
  if (value.kind === "Set") return value.elements.every((element) => isClosedTerm(element, terms));
  if (!isFunction(value)) return true;
  if (isHeap(value)) return terms.heaps.get(value)?.isClosed ?? false;
  if (!isState(value, terms.base)) {
    return [...value.domain, ...value.range].every((inner) => isClosedTerm(inner, terms));
  }
  if (terms.plans.has(value)) return false;
  return (
    terms.byValue.get(value)?.isClosed ??
    (!hasSymbols(terms.symbols, value) &&
      isOverClosed(getPrevious(value, { isClosed: true }, terms)))
  );
};
