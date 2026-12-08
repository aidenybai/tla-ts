import type { State } from "../evaluate";
import {
  combineHash,
  getValueHash,
  isCanonicalPage,
  VALUE_LAZY_RANGE,
  type FunctionValue,
  type Value,
} from "../values";

const STATE_HASH_DEPTH = 2;
const INPUT_HASH_DEPTH = 6;
const MAX_DEPTH = 64;
const INITIAL_SLOTS = 1024;
const MAX_ENTRIES = 16_384;

const isPlainFunction = (value: Value): value is FunctionValue =>
  typeof value === "object" &&
  value.kind === "Function" &&
  (value.flags & VALUE_LAZY_RANGE) === 0 &&
  !isCanonicalPage(value);

// valuesEqual and getValueHash sort sets as TLC does, so a key compares a set or a page by identity.
const getKeyHash = (value: Value, depth: number): number => {
  if (typeof value !== "object") return getValueHash(value);
  if (isCanonicalPage(value)) return value.records.length;
  if (!isPlainFunction(value)) return 0;
  let hash = value.range.length;
  if (depth === 0) return hash;
  for (let index = 0; index < value.range.length; index++) {
    hash = combineHash(hash, getKeyHash(value.range[index], depth - 1));
  }
  return hash;
};

const isSameKey = (left: Value, right: Value, depth: number): boolean => {
  if (left === right) return true;
  if (depth === 0 || !isPlainFunction(left) || !isPlainFunction(right)) return false;
  if (
    left.functionClass !== right.functionClass ||
    left.domain.length !== right.domain.length ||
    left.range.length !== right.range.length
  ) {
    return false;
  }
  for (let index = 0; index < left.domain.length; index++) {
    if (!isSameKey(left.domain[index], right.domain[index], depth - 1)) return false;
  }
  for (let index = 0; index < left.range.length; index++) {
    if (!isSameKey(left.range[index], right.range[index], depth - 1)) return false;
  }
  return true;
};

export const getConversionHash = (converter: number, state: Value, input: Value) =>
  combineHash(
    combineHash(converter, getKeyHash(state, STATE_HASH_DEPTH)),
    getKeyHash(input, INPUT_HASH_DEPTH),
  );

export class ConversionTable {
  private source: State | undefined = undefined;
  private slots = new Int32Array(INITIAL_SLOTS);
  private hashes: number[] = [];
  private converters: number[] = [];
  private states: Value[] = [];
  private inputs: Value[] = [];
  private results: Value[] = [];

  find(source: State, hash: number, converter: number, state: Value, input: Value) {
    if (source !== this.source) {
      this.source = source;
      this.clear();
    }
    const mask = this.slots.length - 1;
    for (let slot = getFirstSlot(hash, mask); this.slots[slot] !== 0; slot = (slot + 1) & mask) {
      const entry = this.slots[slot] - 1;
      if (
        this.hashes[entry] === hash &&
        this.converters[entry] === converter &&
        isSameKey(this.inputs[entry], input, MAX_DEPTH) &&
        isSameKey(this.states[entry], state, MAX_DEPTH)
      ) {
        return this.results[entry];
      }
    }
    return undefined;
  }

  add(hash: number, converter: number, state: Value, input: Value, result: Value) {
    if (this.hashes.length === MAX_ENTRIES) this.clear();
    const entry = this.hashes.length;
    this.hashes.push(hash);
    this.converters.push(converter);
    this.states.push(state);
    this.inputs.push(input);
    this.results.push(result);
    if (this.hashes.length * 2 > this.slots.length) {
      this.slots = new Int32Array(this.slots.length * 2);
      for (let index = 0; index < this.hashes.length; index++) this.insert(index);
    } else this.insert(entry);
  }

  private insert(entry: number) {
    const mask = this.slots.length - 1;
    let slot = getFirstSlot(this.hashes[entry], mask);
    while (this.slots[slot] !== 0) slot = (slot + 1) & mask;
    this.slots[slot] = entry + 1;
  }

  private clear() {
    this.slots.fill(0);
    this.hashes.length = 0;
    this.converters.length = 0;
    this.states.length = 0;
    this.inputs.length = 0;
    this.results.length = 0;
  }
}

const getFirstSlot = (hash: number, mask: number) => (Math.imul(hash, 0x9e3779b1) >>> 0) & mask;
