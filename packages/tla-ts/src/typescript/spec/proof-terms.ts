import { TlaTypeScriptError } from "../../errors";
import {
  applyFunction,
  findSortedIndex,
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

/** How a term writes a heap: the heap it starts from, which a state holds, and the changes to it. */
export interface HeapSource {
  before: Value;
  changes: HeapChange[];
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
  /** How the definition writes each heap field that it changes. */
  heaps: Map<string, HeapSource>;
}

/** A family of states that a lemma states, which the terms name where they first write an instance of it. */
export interface FamilyPlan {
  operator: string;
  parameter: string;
  family: FunctionValue;
  /** The term of the parameter at the instance that the plan is for. */
  argument: string;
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
  /** The state and field that first held each heap, by identity. */
  heapOwners: Map<Value, { state: NamedState | undefined; field: string }>;
  /** How the terms first wrote each heap that no state held then, by identity. */
  heapSources: Map<Value, HeapSource>;
  /** The facts about the base state that the terms written since the last clear rely on. */
  facts: Set<string>;
  /** The term of each function that a term names, by its literal. */
  functions: Map<string, string>;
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
  /** The families of states, which every theorem may name states over. */
  families: NamedState[];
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
  const heapOwners = new Map<Value, { state: NamedState | undefined; field: string }>();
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
    heapSources: new Map(),
    facts: new Set(),
    functions: new Map(),
    instances: new Map(),
    parameters: new Map(),
    definitions: [],
    plans: new Map(),
    scope: 0,
    families: [],
  };
};

/** Starts a theorem, whose new states the terms name only over its own states and the families. */
export const startScope = (terms: Terms) => {
  terms.scope = terms.states.length;
};

const isState = (value: FunctionValue, base: FunctionValue) =>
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
  let kept = Math.min(size, beforeSize);
  if (size < beforeSize) {
    while (kept > 0 && getHeapEntry(heap, kept) !== getHeapEntry(before, kept)) kept--;
    changes.push({ index: undefined, entry: String(kept) });
  }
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
  for (let index = kept + 1; index <= size; index++) {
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
  state?.term ?? terms.baseTerm;

export const getStateValue = (state: NamedState | undefined, terms: Terms) =>
  state?.value ?? terms.base;

const getSharedCount = (value: FunctionValue, other: FunctionValue) =>
  value.range.filter((inner, index) => inner === other.range[index]).length;

const getParameters = (text: string, terms: Terms) =>
  [...terms.parameters].flatMap((entry) => (entry[1].test(text) ? [entry[0]] : []));

/** Lets lemmas bind parameter, so that the states and functions that hold it take it. */
export const addParameter = (terms: Terms, parameter: string) => {
  terms.parameters.set(parameter, new RegExp(`\\b${parameter}\\b`));
};

const getApplication = (operator: string, parameters: readonly string[]) =>
  parameters.length === 0 ? operator : `${operator}(${parameters.join(", ")})`;

/** The term that source writes a heap as. */
export const getSourceTerm = (source: HeapSource, terms: Terms) => {
  const owner = terms.heapOwners.get(source.before);
  if (owner === undefined) throw new TlaTypeScriptError("tla-ts can't name the heap a state changes");
  return getHeapTerm(
    `${getStateTerm(owner.state, terms)}.${owner.field}`,
    source.changes,
    getHeapSize(source.before),
  );
};

const writeStateBody = (state: NamedState, terms: Terms) => {
  const before = getStateValue(state.previous, terms);
  const pending = [...terms.facts];
  const updates: string[] = [];
  for (const [index, key] of state.value.domain.entries()) {
    const field = String(key);
    const inner = state.value.range[index];
    const beforeInner = before.range[index];
    if (HEAP_FIELDS.includes(field) && typeof inner === "object") {
      if (!terms.heapOwners.has(inner)) terms.heapOwners.set(inner, { state, field });
      if (inner === beforeInner) continue;
      const source = terms.heapSources.get(inner) ?? {
        before: beforeInner,
        changes: getHeapChanges(inner, beforeInner, terms),
      };
      state.heaps.set(field, source);
      updates.push(`!.${field} = ${getSourceTerm(source, terms)}`);
      continue;
    }
    if (inner === beforeInner || valuesEqual(inner, beforeInner)) continue;
    updates.push(`!.${field} = ${writeTerm(inner, terms, false)}`);
  }
  terms.facts.clear();
  for (const fact of pending) terms.facts.add(fact);
  const beforeTerm = getStateTerm(state.previous, terms);
  return updates.length === 0 ? beforeTerm : `[${beforeTerm} EXCEPT ${updates.join(", ")}]`;
};

const isSymbolic = (value: Value, terms: Terms): boolean => {
  if (typeof value !== "object") return false;
  if (value.kind === "ModelValue") return getSymbolic(terms.symbols, value) !== undefined;
  if (value.kind === "Set") return value.elements.some((element) => isSymbolic(element, terms));
  return (
    value.kind === "Function" &&
    (value.domain.some((key) => isSymbolic(key, terms)) ||
      value.range.some((inner) => isSymbolic(inner, terms)))
  );
};

const isOverClosed = (previous: NamedState | undefined) => previous?.isClosed ?? true;

const getPrevious = (value: FunctionValue, terms: Terms) => {
  const isClosed = !isSymbolic(value, terms);
  return [...terms.families, ...terms.states.slice(terms.scope)]
    .filter((state) => !isClosed || getParameters(state.term, terms).length === 0)
    .reduce<NamedState | undefined>(
      (best, state) =>
        getSharedCount(value, state.value) >= getSharedCount(value, getStateValue(best, terms))
          ? state
          : best,
      undefined,
    );
};

const nameState = (value: FunctionValue, terms: Terms): NamedState => {
  const previous = getPrevious(value, terms);
  const operator = `JsS${terms.states.length + 1}`;
  const state: NamedState = {
    term: operator,
    operator,
    body: "",
    value,
    previous,
    isClosed: isOverClosed(previous) && !isSymbolic(value, terms),
    heaps: new Map(),
  };
  terms.byValue.set(value, state);
  state.body = writeStateBody(state, terms);
  state.term = getApplication(operator, getParameters(state.body, terms));
  terms.definitions.push(`${state.term} == ${state.body}`);
  terms.states.push(state);
  return state;
};

const applyPlan = (value: FunctionValue, terms: Terms) => {
  const plan = terms.plans.get(value);
  if (plan === undefined) return terms.byValue.get(value);
  terms.plans.delete(value);
  nameFamily(terms, plan.family, getPrevious(value, terms), plan.operator, plan.parameter);
  addInstance(terms, value, plan.family, plan.parameter, plan.argument);
  for (const instance of plan.instances) {
    addInstance(terms, instance.value, instance.family, plan.parameter, instance.argument);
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

/** Names value, whose symbols in parameter make it a family, as operator over previous. */
export const nameFamily = (
  terms: Terms,
  value: FunctionValue,
  previous: NamedState | undefined,
  operator: string,
  parameter: string,
) => {
  addParameter(terms, parameter);
  const state: NamedState = {
    term: `${operator}(${parameter})`,
    operator,
    body: "",
    value,
    previous,
    isClosed: isOverClosed(previous) && !isSymbolic(value, terms),
    heaps: new Map(),
  };
  terms.byValue.set(value, state);
  state.body = writeStateBody(state, terms);
  terms.definitions.push(`${state.term} == ${state.body}`);
  terms.states.push(state);
  terms.families.push(state);
  return state;
};

/** Writes each part of instance that differs from family as the family's term where parameter is argument. */
export const addInstance = (
  terms: Terms,
  instance: Value,
  family: Value,
  parameter: string,
  argument: string,
) => {
  const pattern = new RegExp(`\\b${parameter}\\b`, "g");
  const substitute = (text: string) => text.replace(pattern, `(${argument})`);
  const visit = (inner: Value, familyInner: Value) => {
    if (inner === familyInner || typeof inner !== "object" || typeof familyInner !== "object") {
      return;
    }
    const familyState = terms.byValue.get(familyInner);
    if (familyState === undefined || !isFunction(inner)) {
      terms.instances.set(inner, substitute(writeTerm(familyInner, terms, false)));
    } else {
      const state: NamedState = {
        term: substitute(familyState.term),
        operator: familyState.operator,
        body: substitute(familyState.body),
        value: inner,
        previous: familyState.previous,
        isClosed: isOverClosed(familyState.previous) && !isSymbolic(inner, terms),
        heaps: new Map(
          [...familyState.heaps].map((entry) => [
            entry[0],
            {
              before: entry[1].before,
              changes: entry[1].changes.map((change) => ({
                index: change.index,
                entry: substitute(change.entry),
              })),
            },
          ]),
        ),
      };
      terms.byValue.set(inner, state);
      terms.states.push(state);
      for (const [field, source] of familyState.heaps) {
        const heap = applyFunction(inner, field);
        const familyHeap = applyFunction(familyInner, field);
        if (typeof heap === "object") terms.heapOwners.set(heap, { state, field });
        for (const change of source.changes) {
          if (change.index !== undefined) {
            visit(getHeapEntry(heap, change.index), getHeapEntry(familyHeap, change.index));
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
  value.domain.length === 2 && value.domain.every((key) => key === "pages" || key === "size");

/** Whether value is a page of a heap that a state holds, or the sequence of its pages. */
export const isHeapPart = (value: Value, terms: Terms) =>
  typeof value === "object" &&
  [...terms.heapOwners.keys()].some((heap) => {
    const pages = applyFunction(heap, "pages");
    return value === pages || (isFunction(pages) && pages.range.includes(value));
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

const getSharedPages = (heap: Value, other: Value) => {
  const pages = applyFunction(heap, "pages");
  const otherPages = applyFunction(other, "pages");
  const count = Math.ceil(Math.min(getHeapSize(heap), getHeapSize(other)) / 256);
  let shared = 0;
  for (let page = 1; page <= count; page++) {
    if (applyFunction(pages, page) === applyFunction(otherPages, page)) shared++;
  }
  return shared;
};

const getDerivedHeapTerm = (heap: FunctionValue, terms: Terms) => {
  if (!isHeap(heap)) return undefined;
  const known = terms.heapSources.get(heap);
  if (known !== undefined) return getSourceTerm(known, terms);
  let best: Value | undefined;
  let bestShared = 0;
  for (const owned of terms.heapOwners.keys()) {
    const shared = getSharedPages(heap, owned);
    if (shared > bestShared) {
      best = owned;
      bestShared = shared;
    }
  }
  if (best === undefined) return undefined;
  const source = { before: best, changes: getHeapChanges(heap, best, terms) };
  terms.heapSources.set(heap, source);
  return getSourceTerm(source, terms);
};

/** A TLA+ term for value, in the evaluation's symbols, the base state's terms and its named states. */
export const getTerm = (value: Value, terms: Terms): string => writeTerm(value, terms, false);

const writeTerm = (value: Value, terms: Terms, isLiteral: boolean): string => {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "number") return value < 0 ? `(${value})` : String(value);
  if (typeof value === "string") return formatValue(value);
  if (!isLiteral) {
    const instance = terms.instances.get(value);
    if (instance !== undefined) return instance;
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
    const derived = isLiteral ? undefined : getDerivedHeapTerm(value, terms);
    if (derived !== undefined) return derived;
    if (!isLiteral && isState(value, terms.base)) {
      const known = terms.byValue.get(value);
      if (known !== undefined) return known.term;
      return terms.plans.has(value)
        ? getStateTerm(applyPlan(value, terms), terms)
        : nameState(value, terms).term;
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
    const known = terms.functions.get(literal);
    if (known !== undefined) return known;
    const term = getApplication(`JsV${terms.functions.size + 1}`, getParameters(literal, terms));
    terms.functions.set(literal, term);
    terms.definitions.push(`${term} == ${literal}`);
    return term;
  }
  if (value.kind === "Set") {
    return `{${value.elements.map((element) => writeTerm(element, terms, isLiteral)).join(", ")}}`;
  }
  if (value.kind === "Interval") return formatValue(value);
  throw new TlaTypeScriptError(`tla-ts can't write a ${value.kind} value as a term`);
};

/** Whether the term of value mentions no symbol, directly or through the states it names. */
export const isClosedTerm = (value: Value, terms: Terms): boolean => {
  if (typeof value !== "object" || value === terms.base) return true;
  if (value.kind === "ModelValue") return !isSymbolic(value, terms);
  if (value.kind === "Set") return value.elements.every((element) => isClosedTerm(element, terms));
  if (!isFunction(value)) return true;
  if (isHeap(value)) {
    const owner = terms.heapOwners.get(value);
    return owner !== undefined && isOverClosed(owner.state);
  }
  if (!isState(value, terms.base)) {
    return [...value.domain, ...value.range].every((inner) => isClosedTerm(inner, terms));
  }
  if (terms.plans.has(value)) return false;
  return (
    terms.byValue.get(value)?.isClosed ??
    (isOverClosed(getPrevious(value, terms)) && !isSymbolic(value, terms))
  );
};

/** The state and heap field that first held heap, where a named state or the base state does. */
export const getHeapOwner = (heap: Value, terms: Terms) =>
  typeof heap === "object" ? terms.heapOwners.get(heap) : undefined;
