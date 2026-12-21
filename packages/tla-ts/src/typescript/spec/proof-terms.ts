import { TlaTypeScriptError } from "../../errors";
import {
  applyFunction,
  formatValue,
  getSequenceElements,
  valuesEqual,
  type Value,
} from "../../values";
import { getSymbolic, type Symbols } from "./proof-symbols";

type FunctionValue = Extract<Value, { kind: "Function" }>;

interface HeapChange {
  /** The index of the entry that the change writes, or undefined where it truncates. */
  index: number | undefined;
  entry: string;
}

/** A state that the proof names: its definition over the state before it, and what changed. */
export interface NamedState {
  name: string;
  value: FunctionValue;
  previous: NamedState | undefined;
  definition: string;
  /** The changes to each heap field over the state before, in the order the definition applies them. */
  heaps: Map<string, HeapChange[]>;
}

/** A function that the proof names, so that each occurrence is the same term. */
export interface NamedFunction {
  name: string;
  /** Whether the function holds no symbol, so a module can define it. */
  isClosed: boolean;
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
  /** The state and field that first held each heap, by identity. */
  heapOwners: Map<object, { state: NamedState | undefined; field: string }>;
  /** The facts about the base state that the terms written since the last clear rely on. */
  facts: Set<string>;
  /** The name of each function that a term mentions, by its literal. */
  functions: Map<string, NamedFunction>;
}

const IDENTIFIER = /^[A-Za-z_]\w*$/;
const LITERAL_LIMIT = 600;
export const HEAP_FIELDS = ["objs", "envs"];

const getSelection = (term: string, key: Value) =>
  typeof key === "string" && IDENTIFIER.test(key)
    ? `${term}.${key}`
    : `${term}[${formatValue(key)}]`;

const isFunction = (value: Value): value is FunctionValue =>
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
  const heapOwners = new Map<object, { state: NamedState | undefined; field: string }>();
  for (const field of HEAP_FIELDS) {
    const heap = applyFunction(base, field);
    if (typeof heap === "object") heapOwners.set(heap, { state: undefined, field });
  }
  return {
    symbols,
    paths,
    base,
    baseTerm,
    states: [],
    byValue: new Map(),
    heapOwners,
    facts: new Set(),
    functions: new Map(),
  };
};

const isState = (value: Value, base: FunctionValue): value is FunctionValue =>
  isFunction(value) &&
  value.domain.length === base.domain.length &&
  value.domain.every((key, index) => key === base.domain[index]);

export const getHeapSize = (heap: Value) => {
  const size = applyFunction(heap, "size");
  if (typeof size !== "number") throw new TlaTypeScriptError("tla-ts can't read a heap's size");
  return size;
};

/** The entry at index i of a heap, as JS.tla's HeapGet reads it. */
export const getHeapEntry = (heap: Value, index: number) =>
  applyFunction(
    applyFunction(applyFunction(heap, "pages"), Math.floor((index - 1) / 256) + 1),
    ((index - 1) % 256) + 1,
  );

const getHeapChanges = (heap: Value, before: Value, terms: Terms): HeapChange[] => {
  const size = getHeapSize(heap);
  const beforeSize = getHeapSize(before);
  const changes: HeapChange[] = [];
  if (size < beforeSize) changes.push({ index: undefined, entry: String(size) });
  const kept = Math.min(size, beforeSize);
  const pages = applyFunction(heap, "pages");
  const beforePages = applyFunction(before, "pages");
  for (let page = 1; (page - 1) * 256 < kept; page++) {
    if (applyFunction(pages, page) === applyFunction(beforePages, page)) continue;
    for (let index = (page - 1) * 256 + 1; index <= Math.min(kept, page * 256); index++) {
      const entry = getHeapEntry(heap, index);
      if (entry !== getHeapEntry(before, index)) {
        changes.push({ index, entry: writeTerm(entry, terms, false) });
      }
    }
  }
  for (let index = beforeSize + 1; index <= size; index++) {
    changes.push({ index, entry: writeTerm(getHeapEntry(heap, index), terms, false) });
  }
  return changes;
};

/** The term that applies changes to a heap, in JS.tla's heap operators. */
export const getHeapTerm = (term: string, changes: readonly HeapChange[], beforeSize: number) => {
  let result = term;
  let size = beforeSize;
  for (const change of changes) {
    if (change.index === undefined) {
      size = Number(change.entry);
      result = `HeapTruncate(${result}, ${change.entry})`;
    } else if (change.index > size) {
      size = change.index;
      result = `HeapAppend(${result}, ${change.entry})`;
    } else {
      result = `HeapSet(${result}, ${change.index}, ${change.entry})`;
    }
  }
  return result;
};

export const getStateTerm = (state: NamedState | undefined, terms: Terms) =>
  state?.name ?? terms.baseTerm;

export const getStateValue = (state: NamedState | undefined, terms: Terms) =>
  state?.value ?? terms.base;

const getSharedCount = (value: FunctionValue, other: FunctionValue) =>
  value.range.filter((inner, index) => inner === other.range[index]).length;

const nameState = (value: FunctionValue, terms: Terms): NamedState => {
  const previous = terms.states.reduce<NamedState | undefined>(
    (best, state) =>
      getSharedCount(value, state.value) >= getSharedCount(value, getStateValue(best, terms))
        ? state
        : best,
    undefined,
  );
  const before = getStateValue(previous, terms);
  const state: NamedState = {
    name: `JsS${terms.states.length + 1}`,
    value,
    previous,
    definition: "",
    heaps: new Map(),
  };
  terms.byValue.set(value, state);
  const pending = [...terms.facts];
  const updates: string[] = [];
  for (const [index, key] of value.domain.entries()) {
    const field = String(key);
    const inner = value.range[index];
    const beforeInner = before.range[index];
    if (HEAP_FIELDS.includes(field) && typeof inner === "object") {
      if (!terms.heapOwners.has(inner)) terms.heapOwners.set(inner, { state, field });
      if (inner === beforeInner) continue;
      const changes = getHeapChanges(inner, beforeInner, terms);
      state.heaps.set(field, changes);
      updates.push(`!.${field} = ${getHeapTerm("@", changes, getHeapSize(beforeInner))}`);
      continue;
    }
    if (inner === beforeInner || valuesEqual(inner, beforeInner)) continue;
    updates.push(`!.${field} = ${writeTerm(inner, terms, false)}`);
  }
  const beforeTerm = getStateTerm(previous, terms);
  state.definition =
    updates.length === 0 ? beforeTerm : `[${beforeTerm} EXCEPT ${updates.join(", ")}]`;
  terms.facts.clear();
  for (const fact of pending) terms.facts.add(fact);
  terms.states.push(state);
  return state;
};

const isClosed = (value: Value, terms: Terms): boolean => {
  if (typeof value !== "object") return true;
  if (value.kind === "ModelValue") return getSymbolic(terms.symbols, value) === undefined;
  if (value.kind === "Function") {
    return (
      value.domain.every((key) => isClosed(key, terms)) &&
      value.range.every((inner) => isClosed(inner, terms))
    );
  }
  if (value.kind === "Set") return value.elements.every((element) => isClosed(element, terms));
  return true;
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

/** A TLA+ term for value, in the evaluation's symbols, the base state's terms and its named states. */
export const getTerm = (value: Value, terms: Terms): string => writeTerm(value, terms, false);

const writeTerm = (value: Value, terms: Terms, isLiteral: boolean): string => {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return value < 0 ? `(${value})` : String(value);
  if (typeof value === "string") return formatValue(value);
  if (!isLiteral) {
    const owner = terms.heapOwners.get(value);
    if (owner !== undefined) return `${getStateTerm(owner.state, terms)}.${owner.field}`;
    const known = terms.paths.get(value);
    if (known !== undefined) {
      if (known === terms.baseTerm) return known;
      const literal = writeTerm(value, terms, true);
      if (literal.length > LITERAL_LIMIT) return known;
      terms.facts.add(`${known} = ${literal}`);
      return literal;
    }
  }
  if (value.kind === "ModelValue") {
    const symbolic = getSymbolic(terms.symbols, value);
    return symbolic === undefined ? value.name : `(${symbolic.text})`;
  }
  if (value.kind === "Function") {
    if (!isLiteral && isState(value, terms.base)) {
      return (terms.byValue.get(value) ?? nameState(value, terms)).name;
    }
    const write = (inner: Value) => writeTerm(inner, terms, isLiteral);
    const isRecord = value.functionClass === "record";
    const isSequence = getSequenceElements(value) !== undefined;
    const literal = writeFunction(
      value.domain.map((key) => (isRecord ? String(key) : write(key))),
      value.range.map(write),
      isRecord,
      isSequence,
    );
    if (isRecord || isSequence) return literal;
    const named = terms.functions.get(literal) ?? {
      name: `JsV${terms.functions.size + 1}`,
      isClosed: isClosed(value, terms),
    };
    terms.functions.set(literal, named);
    return named.name;
  }
  if (value.kind === "Set") {
    return `{${value.elements.map((element) => writeTerm(element, terms, isLiteral)).join(", ")}}`;
  }
  if (value.kind === "Interval") return formatValue(value);
  throw new TlaTypeScriptError(`tla-ts can't write a ${value.kind} value as a term`);
};

/** The state and heap field that first held heap, where a named state or the base state does. */
export const getHeapOwner = (heap: Value, terms: Terms) =>
  typeof heap === "object" ? terms.heapOwners.get(heap) : undefined;
