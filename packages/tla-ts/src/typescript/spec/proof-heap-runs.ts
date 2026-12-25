import { TlaTypeScriptError } from "../../errors";
import { applyFunction, createRecord, createTuple, updateFunction, type Value } from "../../values";
import {
  addLinear,
  addSymbol,
  createLinear,
  findLinear,
  getSymbolic,
  isAtLeastZero,
  type HeapRun,
  type Linear,
  type Symbols,
} from "./proof-symbols";
import { evaluateApart, type Summary, type Tracer } from "./proof-trace";

const ONE: Linear = { terms: [], offset: 1 };

/** A heap as the entries that it starts with and the runs of entries that follow them. */
export interface HeapParts {
  front: Value;
  runs: readonly HeapRun[];
}

/** The entry at index from 1 of a heap whose entries are all known, as JS.tla's HeapGet reads it. */
export const readEntry = (heap: Value, index: number) =>
  applyFunction(
    applyFunction(applyFunction(heap, "pages"), Math.floor((index - 1) / 256) + 1),
    ((index - 1) % 256) + 1,
  );

interface Slot {
  run: number;
  position: number;
}

const readGap = (symbols: Symbols, parts: HeapParts, index: Linear): Value | undefined => {
  for (const run of parts.runs) {
    const gap = run.gap;
    if (gap === undefined) continue;
    const position = addLinear(index, addLinear(getStart(symbols, run), gap.size, -1), -1);
    const isInside =
      isAtLeastZero(symbols, addLinear(position, ONE, -1)) &&
      isAtLeastZero(symbols, addLinear(gap.size, position, -1));
    if (isInside) return gap.read(position);
  }
  return undefined;
};

/** The parts of heap, which is all front where every entry is known. */
export const getHeapParts = (symbols: Symbols, heap: Value): HeapParts => {
  const pages = getSymbolic(symbols, applyFunction(heap, "pages"));
  return pages?.kind === "Pages" ? pages : { front: heap, runs: [] };
};

const getSize = (symbols: Symbols, heap: Value) => {
  const size = findLinear(symbols, applyFunction(heap, "size"));
  if (size === undefined) throw new TlaTypeScriptError("tla-ts can't read a heap's size");
  return size;
};

const getStart = (symbols: Symbols, run: HeapRun) => {
  const start = findLinear(symbols, run.start);
  if (start === undefined) throw new TlaTypeScriptError("tla-ts can't read a heap's size");
  return start;
};

/** The heap that front and runs make up. */
export const createHeap = (symbols: Symbols, parts: HeapParts): Value => {
  const last = parts.runs.at(-1);
  if (last === undefined) return parts.front;
  const size = addLinear(getStart(symbols, last), ONE, last.entries.length);
  return createRecord([
    ["pages", addSymbol(symbols, { kind: "Pages", front: parts.front, runs: parts.runs })],
    ["size", createLinear(symbols, size)],
  ]);
};

const findSlot = (symbols: Symbols, parts: HeapParts, index: Linear): Slot | undefined => {
  if (index.terms.length === 0) {
    const size = getSize(symbols, parts.front);
    if (index.offset > 0 && index.offset <= size.offset) {
      return { run: -1, position: index.offset };
    }
  }
  for (const [run, inner] of parts.runs.entries()) {
    const position = addLinear(index, getStart(symbols, inner), -1);
    if (position.terms.length > 0) continue;
    if (position.offset > 0 && position.offset <= inner.entries.length) {
      return { run, position: position.offset };
    }
  }
  return undefined;
};

/** The entry of heap at index. */
export const getEntryAt = (symbols: Symbols, heap: Value, index: Linear): Value => {
  const parts = getHeapParts(symbols, heap);
  const slot = findSlot(symbols, parts, index);
  if (slot === undefined) {
    const entry = readGap(symbols, parts, index);
    if (entry !== undefined) return entry;
    throw new TlaTypeScriptError("tla-ts can't tell which entry of a heap is read or written");
  }
  return slot.run < 0
    ? readEntry(parts.front, slot.position)
    : parts.runs[slot.run].entries[slot.position - 1];
};

const setEntry = (
  tracer: Tracer,
  parts: HeapParts,
  slot: Slot,
  index: Value,
  entry: Value,
): HeapParts =>
  slot.run < 0
    ? { ...parts, front: evaluateApart(tracer, "HeapSet", [parts.front, index, entry]) }
    : {
        front: parts.front,
        runs: parts.runs.map((run, position) =>
          position === slot.run
            ? { ...run, entries: run.entries.with(slot.position - 1, entry) }
            : run,
        ),
      };

const truncate = (tracer: Tracer, parts: HeapParts, size: Linear): HeapParts | undefined => {
  const symbols = tracer.symbols;
  if (size.terms.length === 0) {
    const kept = getSize(symbols, parts.front).offset;
    if (size.offset > kept) return undefined;
    return {
      front:
        size.offset === kept
          ? parts.front
          : evaluateApart(tracer, "HeapTruncate", [parts.front, size.offset]),
      runs: [],
    };
  }
  for (const [index, run] of parts.runs.entries()) {
    const kept = addLinear(size, getStart(symbols, run), -1);
    if (kept.terms.length > 0 || kept.offset < 0 || kept.offset > run.entries.length) continue;
    return {
      front: parts.front,
      runs: [...parts.runs.slice(0, index), { ...run, entries: run.entries.slice(0, kept.offset) }],
    };
  }
  return undefined;
};

const getOperatorValue = (tracer: Tracer, operator: string, args: readonly Value[]): Value => {
  const symbols = tracer.symbols;
  const parts = getHeapParts(symbols, args[0]);
  const last = parts.runs.at(-1);
  if (operator === "HeapAppend" && last !== undefined) {
    const grown = { ...last, entries: [...last.entries, args[1]] };
    return createHeap(symbols, { ...parts, runs: [...parts.runs.slice(0, -1), grown] });
  }
  const linear = findLinear(symbols, args[1]);
  if (linear !== undefined && operator === "HeapTruncate") {
    const truncated = truncate(tracer, parts, linear);
    if (truncated !== undefined) return createHeap(symbols, truncated);
  }
  if (linear !== undefined && operator === "HeapGet") return getEntryAt(symbols, args[0], linear);
  const slot = linear === undefined ? undefined : findSlot(symbols, parts, linear);
  if (slot !== undefined && operator === "HeapSet") {
    return createHeap(symbols, setEntry(tracer, parts, slot, args[1], args[2]));
  }
  throw new TlaTypeScriptError("tla-ts can't tell which entry of a heap is read or written");
};

const OBJECT_OPERATORS = new Set(["ChangedRealmObjects", "UnhandledRejection"]);
const OPERATORS = new Set(["HeapGet", "HeapSet", "HeapAppend", "HeapTruncate"]);

/** Whether an object of the heap is a rejected promise that nothing handles. */
export const isRejected = (object: Value) => {
  if (applyFunction(object, "class") !== "promise") return false;
  const slots = applyFunction(object, "slots");
  return applyFunction(slots, "state") === "rejected" && applyFunction(slots, "isHandled") !== true;
};

const summarizeObjects = (tracer: Tracer, operator: string, args: readonly Value[]) => {
  const heap = applyFunction(args[0], "objs");
  const parts = getHeapParts(tracer.symbols, heap);
  if (parts.runs.length === 0) return undefined;
  if (
    operator === "UnhandledRejection" &&
    parts.runs.some((run) => run.entries.some((entry) => isRejected(entry)))
  ) {
    throw new TlaTypeScriptError("tla-ts can't prove a step that ends with a rejected promise");
  }
  const front = updateFunction(args[0], ["objs"], 0, () => parts.front);
  const result = evaluateApart(tracer, operator, [front, ...args.slice(1)]);
  return operator === "UnhandledRejection"
    ? updateFunction(result, ["s"], 0, () => args[0])
    : result;
};

/** Gives what an operator of JS.tla's heaps makes of a heap that holds entries which nothing tells. */
export const summarizeHeap = (
  tracer: Tracer,
  operator: string,
  args: readonly Value[],
): Summary | undefined => {
  if (OBJECT_OPERATORS.has(operator)) {
    const result = summarizeObjects(tracer, operator, args);
    return result === undefined
      ? undefined
      : { result, calls: [], callback: undefined, lemma: undefined };
  }
  if (!OPERATORS.has(operator)) return undefined;
  const pages = getSymbolic(tracer.symbols, applyFunction(args[0], "pages"));
  if (pages?.kind !== "Pages") return undefined;
  return {
    result: getOperatorValue(tracer, operator, args),
    calls: [],
    callback: undefined,
    lemma: undefined,
  };
};

/** What heap holds where start does, as a value, or undefined where it holds fewer entries. */
export const getSettledPart = (tracer: Tracer, heap: Value, start: Value): Value | undefined => {
  const symbols = tracer.symbols;
  const parts = getHeapParts(symbols, heap);
  const expected = getHeapParts(symbols, start);
  const size = getSize(symbols, expected.front).offset;
  const front =
    parts.front === expected.front
      ? parts
      : truncate(tracer, { ...parts, runs: [] }, getSize(symbols, expected.front));
  if (front === undefined || parts.runs.length < expected.runs.length) return undefined;
  if (getSize(symbols, parts.front).offset < size) return undefined;
  const runs: Value[] = [];
  for (const [index, run] of expected.runs.entries()) {
    const entries = parts.runs[index].entries;
    if (entries.length < run.entries.length) return undefined;
    runs.push(
      createRecord([
        ["entries", createTuple(entries.slice(0, run.entries.length))],
        ["start", parts.runs[index].start],
      ]),
    );
  }
  return createRecord([
    ["front", front.front],
    ["runs", createTuple(runs)],
  ]);
};
