import { TlaStepEngineFallback } from "../errors";
import {
  getSortedFiniteElements,
  normalizeUnsortedFunction,
  toFiniteFunction,
  valuesEqual,
  type FunctionValue,
  type Value,
} from "../values";
import { getDigest } from "../web-digests";
import { FIELDS, getField, getList, getNumber, isFunctionValue } from "./heap";
import { getRecordAt, PAGE_BITS, PAGE_SIZE } from "./native-heap";

const HEAP_FIELDS = new Set<Value>(["objs", "envs", "envsHeld"]);
const ENVIRONMENT_FIELDS = new Set<Value>([
  "declRec",
  "env",
  "globalEnv",
  "lex",
  "objRec",
  "outer",
  "var",
]);
const NAMES_SIZE = 2 ** 24;
const SAME = "=";

interface Heap {
  pages: Value[];
  size: number;
  startPages: Value[];
  startSize: number;
  mark: string;
  numbers: Map<number, number>;
}

interface Reached {
  heap: Heap;
  id: number;
}

const getHeap = (state: Value, start: Value, field: typeof FIELDS.objs, mark: string): Heap => {
  const heap = getField(state, field);
  const startHeap = getField(start, field);
  return {
    pages: getList(getField(heap, FIELDS.pages) ?? 0),
    size: getNumber(getField(heap, FIELDS.size)),
    startPages: getList(getField(startHeap, FIELDS.pages) ?? 0),
    startSize: getNumber(getField(startHeap, FIELDS.size)),
    mark,
    numbers: new Map(),
  };
};

const getObjectId = (value: Value | undefined) => {
  if (!isFunctionValue(value) || getField(value, FIELDS.type) !== "object") return undefined;
  const id = getField(value, FIELDS.id);
  return typeof id === "number" && value.range.length === 2 ? id : undefined;
};

const hasSameDomain = (left: FunctionValue, right: FunctionValue) => {
  if (left.range.length !== right.range.length) return false;
  if (left.range.length === 0) return true;
  if (left.functionClass !== right.functionClass) return false;
  if (left.functionClass === "tuple" || left.domain === right.domain) return true;
  for (let index = 0; index < left.domain.length; index++) {
    if (!valuesEqual(left.domain[index], right.domain[index])) return false;
  }
  return true;
};

class HeapView {
  readonly parts: string[] = [];
  private readonly objects: Heap;
  private readonly environments: Heap;
  private readonly firstNames: number[];
  private readonly names = new Map<number, number>();
  private readonly queue: Reached[] = [];

  constructor(state: Value, start: Value, firstNames: Value) {
    this.objects = getHeap(state, start, FIELDS.objs, "@");
    this.environments = getHeap(state, start, FIELDS.envs, "#");
    this.firstNames = getList(firstNames).map(getNumber);
  }

  private writeReference(heap: Heap, id: number) {
    if (id <= heap.startSize) {
      this.parts.push(`${heap.mark}=${id}`);
      return;
    }
    let number = heap.numbers.get(id);
    if (number === undefined) {
      number = heap.numbers.size;
      heap.numbers.set(id, number);
      this.queue.push({ heap, id });
    }
    this.parts.push(`${heap.mark}${number}`);
  }

  private writeNumber(value: number) {
    const firstNames = this.firstNames;
    for (let index = 0; index < firstNames.length; index++) {
      const first = firstNames[index];
      if (value < first || value >= first - (first % NAMES_SIZE) + NAMES_SIZE) continue;
      const number = this.names.get(value) ?? this.names.size;
      this.names.set(value, number);
      this.parts.push(`$${number}`);
      return;
    }
    this.parts.push(String(value));
  }

  private writeField(key: Value, field: Value, start: Value | undefined) {
    if (ENVIRONMENT_FIELDS.has(key) && typeof field === "number" && field > 0) {
      if (field === start) this.parts.push(SAME);
      else this.writeReference(this.environments, field);
      return;
    }
    this.writeValue(field, start);
  }

  private writeFunction(value: FunctionValue, start: Value | undefined) {
    const id = getObjectId(value);
    if (id !== undefined) {
      if (getObjectId(start) === id) this.parts.push(SAME);
      else this.writeReference(this.objects, id);
      return;
    }
    normalizeUnsortedFunction(value);
    const domain = value.domain;
    const range = value.range;
    if (isFunctionValue(start) && getObjectId(start) === undefined) {
      normalizeUnsortedFunction(start);
      if (hasSameDomain(value, start)) {
        const first = this.parts.push("~");
        for (let index = 0; index < range.length; index++) {
          this.writeField(domain[index], range[index], start.range[index]);
        }
        for (let index = first; index < this.parts.length; index++) {
          if (this.parts[index] !== SAME) return;
        }
        this.parts.length = first;
        this.parts[first - 1] = SAME;
        return;
      }
    }
    const isTuple = value.functionClass === "tuple" || range.length === 0;
    this.parts.push(`${isTuple ? "<" : "["}${range.length}`);
    for (let index = 0; index < range.length; index++) {
      if (!isTuple) this.writeValue(domain[index], undefined);
      this.writeField(domain[index], range[index], undefined);
    }
  }

  private writeValue(value: Value, start: Value | undefined) {
    if (value === start) {
      this.parts.push(SAME);
      return;
    }
    if (typeof value === "number") {
      this.writeNumber(value);
      return;
    }
    if (typeof value === "string") {
      this.parts.push(JSON.stringify(value));
      return;
    }
    if (typeof value === "boolean") {
      this.parts.push(value ? "t" : "f");
      return;
    }
    switch (value.kind) {
      case "Function":
        this.writeFunction(value, start);
        return;
      case "LazyFunction":
        this.writeFunction(toFiniteFunction(value), start);
        return;
      case "ModelValue":
        this.parts.push(`m${value.name}`);
        return;
      case "Interval":
      case "Set":
      case "MixedSet": {
        const elements = getSortedFiniteElements(value);
        this.parts.push(`{${elements.length}`);
        for (let index = 0; index < elements.length; index++) {
          this.writeValue(elements[index], undefined);
        }
        return;
      }
      default:
        throw new TlaStepEngineFallback("a heap that holds a lazy set");
    }
  }

  private writeChanges(heap: Heap) {
    for (let page = 0; page < heap.startPages.length; page++) {
      if (heap.pages[page] === heap.startPages[page]) continue;
      const first = page << PAGE_BITS;
      const count = Math.min(PAGE_SIZE, heap.startSize - first);
      for (let slot = 0; slot < count; slot++) {
        const position = this.parts.push(`\n${heap.mark}=${first + slot + 1}`);
        this.writeValue(
          getRecordAt(heap.pages[page], slot),
          getRecordAt(heap.startPages[page], slot),
        );
        if (this.parts.length === position + 1 && this.parts[position] === SAME) {
          this.parts.length = position - 1;
        }
      }
    }
  }

  writeState(state: FunctionValue, start: FunctionValue) {
    normalizeUnsortedFunction(state);
    normalizeUnsortedFunction(start);
    const isAligned = hasSameDomain(state, start);
    for (let index = 0; index < state.domain.length; index++) {
      const key = state.domain[index];
      if (HEAP_FIELDS.has(key)) continue;
      this.writeValue(key, undefined);
      this.writeField(key, state.range[index], isAligned ? start.range[index] : undefined);
    }
    this.writeChanges(this.objects);
    this.writeChanges(this.environments);
    for (let index = 0; index < this.queue.length; index++) {
      const heap = this.queue[index].heap;
      const id = this.queue[index].id;
      if (id > heap.size) throw new TlaStepEngineFallback("a reference past the heap");
      this.parts.push(`\n${heap.mark}${heap.numbers.get(id)}`);
      this.writeValue(
        getRecordAt(heap.pages[(id - 1) >> PAGE_BITS], (id - 1) & (PAGE_SIZE - 1)),
        undefined,
      );
    }
  }
}

export const getHeapView = (state: Value, start: Value, firstNames: Value) => {
  if (!isFunctionValue(state) || !isFunctionValue(start)) {
    throw new TlaStepEngineFallback("a state that isn't a record");
  }
  const view = new HeapView(state, start, firstNames);
  view.writeState(state, start);
  return view.parts.join(" ");
};

export const getHeapViewDigest = (state: Value, start: Value, firstNames: Value) =>
  Array.from(
    getDigest("SHA-256", new TextEncoder().encode(getHeapView(state, start, firstNames))) ?? [],
    (octet) => octet.toString(16).padStart(2, "0"),
  ).join("");
