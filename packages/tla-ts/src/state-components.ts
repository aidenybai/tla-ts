import type { Plain } from "./typed-tier-runtime";

const SLOT_COUNT = 1 << 19;
const SLOT_MASK = SLOT_COUNT - 1;
const SLOT_SHIFT = 2;
const SLOT_WORDS = 1 << SLOT_SHIFT;
const RECORD_SHIFT = 2;
const RECORD_WORDS = 1 << RECORD_SHIFT;
const MAXIMUM_COMPONENTS = SLOT_COUNT >> 1;
const MAXIMUM_WORDS = 1 << 23;
const MAXIMUM_THREADS = 256;
const COUNT = 0;
const SIZE = 1;
const VARIED = 2;
const OWNER = 2;
const BUSY = -1;
const CACHED_VALUES = 1 << 13;
const CACHE_MASK = CACHED_VALUES - 1;

export const MISSING_COMPONENT = -1;

/** The distinct values of the variables of all states that threads found, which states refer to by number. */
export interface ComponentTable {
  counts: Int32Array;
  /** The hash of a value and its number plus one, or 0 for an empty slot. */
  slots: Int32Array;
  /** The hash of each value and where its words start. */
  records: Int32Array;
  words: Int32Array;
}

const createSharedWords = (count: number) => new Int32Array(new SharedArrayBuffer(4 * count));

export const createComponentTable = (): ComponentTable => ({
  counts: createSharedWords(3),
  slots: createSharedWords(SLOT_COUNT * SLOT_WORDS),
  records: createSharedWords(MAXIMUM_COMPONENTS * RECORD_WORDS),
  words: createSharedWords(MAXIMUM_WORDS),
});

const getSlot = (low: number, high: number) => (low ^ (high >>> 7)) & SLOT_MASK;

/** Finds the number of a value by its hash, or returns `MISSING_COMPONENT`. */
export const findComponent = (table: ComponentTable, low: number, high: number): number => {
  const slots = table.slots;
  let slot = getSlot(low, high);
  for (;;) {
    const base = slot << SLOT_SHIFT;
    const owner = slots[base + OWNER] | 0;
    if (owner === 0) return MISSING_COMPONENT;
    if (owner > 0 && (slots[base] | 0) === low && (slots[base + 1] | 0) === high) {
      return (owner - 1) | 0;
    }
    slot = (slot + 1) & SLOT_MASK;
  }
};

const claimSlot = (slots: Int32Array, place: number): number => {
  for (;;) {
    const owner = Atomics.compareExchange(slots, place, 0, BUSY);
    if (owner !== BUSY) return owner;
  }
};

/** Numbers a value with its hash and its words, or returns `MISSING_COMPONENT` if the table is full. */
export const addComponent = (
  table: ComponentTable,
  seed: number,
  first: number,
  second: number,
  words: Int32Array,
  count: number,
): number => {
  const { counts, records, slots } = table;
  const low = (first + seed) | 0;
  const high = second | 0;
  let slot = getSlot(low, high);
  for (;;) {
    const base = slot << SLOT_SHIFT;
    const owner = claimSlot(slots, base + OWNER);
    if (owner === 0) break;
    if ((slots[base] | 0) === low && (slots[base + 1] | 0) === high) return (owner - 1) | 0;
    slot = (slot + 1) & SLOT_MASK;
  }
  const base = slot << SLOT_SHIFT;
  const hasSpace =
    Atomics.load(counts, COUNT) < MAXIMUM_COMPONENTS - MAXIMUM_THREADS &&
    Atomics.load(counts, SIZE) < MAXIMUM_WORDS - count * MAXIMUM_THREADS;
  if (!hasSpace) {
    Atomics.store(slots, base + OWNER, 0);
    return MISSING_COMPONENT;
  }
  const start = Atomics.add(counts, SIZE, count);
  const component = Atomics.add(counts, COUNT, 1);
  const target = table.words;
  for (let word = 0; word < count; word = (word + 1) | 0) target[start + word] = words[word];
  const record = component << RECORD_SHIFT;
  records[record] = first;
  records[record + 1] = second;
  records[record + 2] = start;
  slots[base] = low;
  slots[base + 1] = high;
  Atomics.store(slots, base + OWNER, component + 1);
  return component;
};

/** Tells all threads that most values are new, so that states had better have their own. */
export const markVaried = (table: ComponentTable) => Atomics.store(table.counts, VARIED, 1);

export const isMarkedVaried = (table: ComponentTable) => table.counts[VARIED] !== 0;

export const getComponentStart = (table: ComponentTable, component: number) =>
  table.records[(component << RECORD_SHIFT) + 2] << 2;

/** Values that a thread has read or written lately, by their number. */
export class ComponentValues {
  readonly components: Int32Array;
  readonly values: Plain[];

  constructor() {
    this.components = new Int32Array(CACHED_VALUES).fill(MISSING_COMPONENT);
    this.values = Array.from(this.components, () => 0);
  }

  get(component: number): Plain | undefined {
    const place = component & CACHE_MASK;
    return this.components[place] === component ? this.values[place] : undefined;
  }

  keep(component: number, value: Plain) {
    const place = component & CACHE_MASK;
    if (this.components[place] === component) return;
    this.components[place] = component;
    this.values[place] = value;
  }
}
