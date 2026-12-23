import { TlaTypeScriptError } from "../../errors";
import {
  applyFunction,
  findSortedIndex,
  getSequenceElements,
  updateFunction,
  type Value,
} from "../../values";
import {
  addLinear,
  addSymbol,
  assumeRange,
  createLinear,
  findLinear,
  getIntervalTerm,
  getLinearText,
  getSequenceLength,
  getSymbolic,
  getVariableLinear,
  isAtLeastZero,
  type Linear,
  type SymbolicSequence,
  type Symbols,
} from "./proof-symbols";

/** The key of the bucket that holds the properties of an object whose keys aren't array indices. */
export const NAMED_BUCKET = -1;

/** The symbolic sequence that value stands for, where it is one. */
export const getSequence = (symbols: Symbols, value: Value) => {
  const symbolic = getSymbolic(symbols, value);
  return symbolic?.kind === "Sequence" ? symbolic : undefined;
};

const append = (symbols: Symbols, sequence: SymbolicSequence, elements: readonly Value[]) => {
  const grown = { ...sequence, added: [...sequence.added, ...elements] };
  const length = createLinear(symbols, getSequenceLength(grown));
  assumeRange(symbols, length, symbols.range, "JsIntRange");
  return addSymbol(symbols, grown);
};

const getPrefix = (symbols: Symbols, sequence: SymbolicSequence, length: Linear) => {
  const cut = addLinear(getSequenceLength(sequence), length, -1);
  if (cut.terms.length > 0 || cut.offset < 0 || !isAtLeastZero(symbols, length)) return undefined;
  const kept = Math.max(sequence.added.length - cut.offset, 0);
  return addSymbol(symbols, {
    ...sequence,
    dropped: sequence.dropped + Math.max(cut.offset - sequence.added.length, 0),
    added: sequence.added.slice(0, kept),
  });
};

/** The value of a sequence operator on values that hold symbolic sequences, or undefined where none does. */
export const applySequence = (symbols: Symbols, name: string, values: readonly Value[]) => {
  const sequences = values.map((value) => getSequence(symbols, value));
  const first = sequences[0];
  if (sequences.every((sequence) => sequence === undefined)) return undefined;
  if (name === "Len" && first !== undefined) return createLinear(symbols, getSequenceLength(first));
  if (name === "Append" && first !== undefined) return append(symbols, first, [values[1]]);
  if (name === "\\o") {
    const elements = values.map(getSequenceElements);
    if (first !== undefined && elements[1] !== undefined)
      return append(symbols, first, elements[1]);
    if (elements[0]?.length === 0) return values[1];
  }
  if (name === "SubSeq" && first !== undefined && values[1] === 1) {
    const length = findLinear(symbols, values[2]);
    const prefix = length === undefined ? undefined : getPrefix(symbols, first, length);
    if (prefix !== undefined) return prefix;
  }
  throw new TlaTypeScriptError(`tla-ts can't apply ${name} to a symbolic sequence`);
};

/** What is known of a page of a heap that a loop's iterations grow, or undefined where value isn't its pages. */
export const readPage = (symbols: Symbols, value: Value, index: Value) => {
  const symbolic = getSymbolic(symbols, value);
  return symbolic?.kind === "Pages"
    ? applyFunction(applyFunction(symbolic.front, "pages"), index)
    : undefined;
};

/** The element of a symbolic sequence at index, or undefined where value isn't one. */
export const readSequence = (symbols: Symbols, value: Value, index: Value) => {
  const sequence = getSequence(symbols, value);
  if (sequence === undefined) return undefined;
  const linear = findLinear(symbols, index);
  if (linear !== undefined) {
    const kept = getVariableLinear(sequence.size, -sequence.dropped);
    const past = addLinear(linear, kept, -1);
    if (past.terms.length === 0 && past.offset > 0 && past.offset <= sequence.added.length) {
      return sequence.added[past.offset - 1];
    }
    const before = addLinear(linear, { terms: [], offset: 1 }, -1);
    if (isAtLeastZero(symbols, before) && isAtLeastZero(symbols, addLinear(kept, linear, -1))) {
      const term = `${sequence.source}[${getLinearText(linear)}]`;
      const known = symbols.reads.get(term);
      if (known !== undefined) return known.value;
      const element = sequence.getElement(term, linear);
      const integers = element.intervals.map((entry) => entry[0]);
      const facts = [
        ...integers.map((variable) => `${variable} \\in JsIntRange`),
        ...element.facts,
      ];
      symbols.reads.set(term, {
        value: element.value,
        intervals: element.intervals,
        lemmas: [`${sequence.set}Element`],
        definitions: [],
        closed: [],
        facts: [
          ...facts,
          ...element.intervals.map((entry) => `${entry[0]} \\in ${getIntervalTerm(entry[1])}`),
        ],
      });
      symbols.facts.push(...facts);
      for (const [variable, interval] of element.intervals) {
        if (!symbols.intervals.has(variable)) symbols.intervals.set(variable, interval);
      }
      return element.value;
    }
  }
  throw new TlaTypeScriptError("tla-ts can't tell which element of a symbolic sequence is read");
};

/** The part of a symbolic array's properties that key names, or undefined where value isn't one. */
export const readProperties = (symbols: Symbols, value: Value, key: Value) => {
  const symbolic = getSymbolic(symbols, value);
  if (symbolic?.kind !== "Properties") return undefined;
  if (key === NAMED_BUCKET) return symbolic.named;
  throw new TlaTypeScriptError("tla-ts can't read a bucket of a symbolic array's elements");
};

/** What EXCEPT gives where keys lead into the named properties of a symbolic array, or undefined where they don't. */
export const updateProperties = (
  symbols: Symbols,
  value: Value,
  keys: readonly Value[],
  replace: (previous: Value) => Value,
): Value | undefined => {
  let inner = value;
  for (const [index, key] of keys.entries()) {
    const symbolic = getSymbolic(symbols, inner);
    if (symbolic?.kind === "Properties" && key === NAMED_BUCKET) {
      const named = updateFunction(symbolic.named, keys.slice(index + 1), 0, replace);
      const replaced = addSymbol(symbols, { ...symbolic, named });
      return index === 0
        ? replaced
        : updateFunction(value, keys.slice(0, index), 0, () => replaced);
    }
    if (typeof inner !== "object" || inner.kind !== "Function") return undefined;
    const position = findSortedIndex(inner.domain, key);
    if (position < 0) return undefined;
    inner = inner.range[position];
  }
  return undefined;
};
