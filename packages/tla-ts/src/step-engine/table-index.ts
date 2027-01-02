import { compareWithItself, getEntry, type FunctionValue, type Value } from "../values";
import {
  getFirstSlot,
  getKeyHash,
  isPlainFunction,
  isSameKey,
  MAX_DEPTH,
} from "./conversion-table";

const MIN_INDEXED_KEYS = 32;

export interface TableIndex {
  table: FunctionValue;
  slots: Int32Array;
  hashes: Int32Array;
}

const isPlainKey = (key: Value, depth: number): boolean => {
  if (typeof key !== "object") return true;
  if (key.kind === "ModelValue") return key.type === undefined;
  if (depth === 0 || !isPlainFunction(key)) return false;
  for (let index = 0; index < key.range.length; index++) {
    if (!isPlainKey(key.domain[index], depth - 1) || !isPlainKey(key.range[index], depth - 1)) {
      return false;
    }
  }
  return true;
};

export const createTableIndex = (table: FunctionValue): TableIndex | undefined => {
  const domain = table.domain;
  if (domain.length < MIN_INDEXED_KEYS || !isPlainFunction(table)) return undefined;
  const slots = new Int32Array(1 << (33 - Math.clz32(domain.length)));
  const hashes = new Int32Array(domain.length);
  const mask = slots.length - 1;
  for (let position = 0; position < domain.length; position++) {
    const key = domain[position];
    if (typeof key !== "object" || !isPlainKey(key, MAX_DEPTH)) return undefined;
    const hash = getKeyHash(key, MAX_DEPTH) | 0;
    hashes[position] = hash;
    let slot = getFirstSlot(hash, mask);
    while (slots[slot] !== 0) slot = (slot + 1) & mask;
    slots[slot] = position + 1;
  }
  return { table, slots, hashes };
};

export const getIndexedEntry = (index: TableIndex, key: Value) => {
  const table = index.table;
  const slots = index.slots;
  const mask = slots.length - 1;
  const hash = getKeyHash(key, MAX_DEPTH) | 0;
  for (let slot = getFirstSlot(hash, mask); slots[slot] !== 0; slot = (slot + 1) & mask) {
    const position = slots[slot] - 1;
    if (index.hashes[position] === hash && isSameKey(table.domain[position], key, MAX_DEPTH)) {
      compareWithItself(key, true);
      return table.range[position];
    }
  }
  return getEntry(table, key);
};
