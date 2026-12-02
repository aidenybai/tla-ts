import {
  combineHash,
  getFingerprintError,
  getValueFingerprint,
  getValueHash,
  isSameValue,
  type Value,
} from "./values";

const EMPTY = 0;
const INITIAL_CAPACITY = 1 << 12;

interface FingerprintTable {
  insert: (first: number, second: number) => boolean;
}

const mixHash = (hash: number) => {
  const first = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  const second = Math.imul(first ^ (first >>> 15), 0x846ca68b);
  return second ^ (second >>> 16);
};

export const writeStateFingerprint = (state: Value[], fingerprint: Int32Array) => {
  let first = 0x811c9dc5;
  let second = 0x6a09e667;
  for (let index = 0; index < state.length; index++) {
    first = Math.imul(first ^ getValueHash(state[index]), 0x01000193);
    second = Math.imul(second ^ getValueFingerprint(state[index]), 0x5bd1e995);
  }
  fingerprint[0] = mixHash(first) || 1;
  fingerprint[1] = mixHash(second);
};

export const createFingerprintTable = (): FingerprintTable => {
  let tableSlots = new Int32Array(INITIAL_CAPACITY * 2);
  let used = 0;
  const findSlot = (slots: Int32Array, first: number, second: number) => {
    const mask = slots.length / 2 - 1;
    for (let index = first & mask; ; index = (index + 1) & mask) {
      const stored = slots[index * 2];
      if (stored === EMPTY) return index;
      if (stored === first && slots[index * 2 + 1] === second) return index;
    }
  };
  const grow = () => {
    const previous = tableSlots;
    const slots = new Int32Array(previous.length * 2);
    for (let index = 0; index < previous.length; index += 2) {
      if (previous[index] === EMPTY) continue;
      const slot = findSlot(slots, previous[index], previous[index + 1]);
      slots[slot * 2] = previous[index];
      slots[slot * 2 + 1] = previous[index + 1];
    }
    tableSlots = slots;
  };
  return {
    insert: (first, second) => {
      if (used * 4 >= tableSlots.length) grow();
      const slot = findSlot(tableSlots, first, second);
      if (tableSlots[slot * 2] === first) return false;
      tableSlots[slot * 2] = first;
      tableSlots[slot * 2 + 1] = second;
      used++;
      return true;
    },
  };
};

export interface StateTable {
  slots: Int32Array;
  size: number;
  shift: number;
  states: Value[][];
}

// A V8 Map holds at most 2^24 entries.
export const createStateTable = (states: Value[][]): StateTable => ({
  slots: new Int32Array(1 << 17),
  size: 0,
  shift: 16,
  states,
});

export const getStateHash = (state: Value[]) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < state.length; index++)
    hash = combineHash(hash, getValueHash(state[index]));
  return hash & 0x3fffffff;
};

export const fingerprintModelState = (state: Value[]) => {
  for (const value of state) {
    const error = getFingerprintError(value);
    if (error) throw error;
  }
};

export const isSameState = (stored: Value[], state: Value[]) => {
  for (let position = 0; position < state.length; position++) {
    if (!isSameValue(stored[position], state[position])) return false;
  }
  return true;
};

const getSlot = (table: StateTable, hash: number) =>
  (Math.imul(hash, 0x9e3779b1) >>> table.shift) << 1;

export const findStateIndex = (table: StateTable, hash: number, state: Value[]) => {
  const mask = table.slots.length - 1;
  for (let slot = getSlot(table, hash); ; slot = (slot + 2) & mask) {
    const entry = table.slots[slot + 1];
    if (entry === 0) return -1;
    if (table.slots[slot] === hash && isSameState(table.states[entry - 1], state)) {
      return entry - 1;
    }
  }
};

export const findFingerprintIndex = (
  table: StateTable,
  hash: number,
  fingerprints: Int32Array,
  first: number,
  second: number,
) => {
  const mask = table.slots.length - 1;
  for (let slot = getSlot(table, hash); ; slot = (slot + 2) & mask) {
    const entry = table.slots[slot + 1];
    if (entry === 0) return -1;
    if (
      table.slots[slot] === hash &&
      fingerprints[2 * entry - 2] === first &&
      fingerprints[2 * entry - 1] === second
    ) {
      return entry - 1;
    }
  }
};

const insertSeenState = (table: StateTable, hash: number, entry: number) => {
  const mask = table.slots.length - 1;
  let slot = getSlot(table, hash);
  while (table.slots[slot + 1] !== 0) slot = (slot + 2) & mask;
  table.slots[slot] = hash;
  table.slots[slot + 1] = entry;
};

export const markSeenState = (table: StateTable, hash: number, index: number) => {
  table.size++;
  if (table.size * 4 > table.slots.length) {
    const slots = table.slots;
    table.slots = new Int32Array(slots.length * 2);
    table.shift--;
    for (let slot = 0; slot < slots.length; slot += 2) {
      if (slots[slot + 1] !== 0) insertSeenState(table, slots[slot], slots[slot + 1]);
    }
  }
  insertSeenState(table, hash, index + 1);
};

export interface SeenFingerprints {
  slots: Int32Array<SharedArrayBuffer>;
  size: number;
}

const SEEN_WORDS = 3;

const createSeenSlots = (capacity: number) =>
  new Int32Array(new SharedArrayBuffer(capacity * SEEN_WORDS * 4));

export const createSeenFingerprints = (): SeenFingerprints => ({
  slots: createSeenSlots(INITIAL_CAPACITY),
  size: 0,
});

const findSeenSlot = (slots: Int32Array, hash: number, first: number, second: number) => {
  const mask = slots.length / SEEN_WORDS - 1;
  for (let slot = first & mask; ; slot = (slot + 1) & mask) {
    const stored = Atomics.load(slots, slot * SEEN_WORDS);
    if (stored === EMPTY) return -1 - slot;
    if (
      stored === first &&
      slots[slot * SEEN_WORDS + 1] === second &&
      slots[slot * SEEN_WORDS + 2] === hash
    ) {
      return slot;
    }
  }
};

const writeSeenSlot = (slots: Int32Array, hash: number, first: number, second: number) => {
  const found = findSeenSlot(slots, hash, first, second);
  if (found >= 0) return false;
  const index = (-1 - found) * SEEN_WORDS;
  slots[index + 1] = second;
  slots[index + 2] = hash;
  Atomics.store(slots, index, first);
  return true;
};

export const addSeenFingerprint = (
  seen: SeenFingerprints,
  hash: number,
  first: number,
  second: number,
) => {
  if (seen.size * 2 >= seen.slots.length / SEEN_WORDS) {
    const previous = seen.slots;
    seen.slots = createSeenSlots((2 * previous.length) / SEEN_WORDS);
    for (let index = 0; index < previous.length; index += SEEN_WORDS) {
      if (previous[index] !== EMPTY) {
        writeSeenSlot(seen.slots, previous[index + 2], previous[index], previous[index + 1]);
      }
    }
  }
  if (writeSeenSlot(seen.slots, hash, first, second)) seen.size++;
};

export const hasSeenFingerprint = (
  slots: Int32Array,
  hash: number,
  first: number,
  second: number,
) => findSeenSlot(slots, hash, first, second) >= 0;

export interface SharedFingerprints {
  slots: BigInt64Array<SharedArrayBuffer>;
  used: Int32Array<SharedArrayBuffer>;
}

// Node posts a typed array over a SharedArrayBuffer of 4 GiB or more with length 0, so messages carry the buffers.
export interface SharedFingerprintBuffers {
  slots: SharedArrayBuffer;
  used: SharedArrayBuffer;
}

const INITIAL_SHARED_CAPACITY = 1 << 10;

const insertSharedKey = (slots: BigInt64Array, key: bigint) => {
  const mask = slots.length - 1;
  for (let index = Number(key >> 32n) & mask; ; index = (index + 1) & mask) {
    const stored = Atomics.load(slots, index);
    if (stored === key) return false;
    if (stored !== 0n) continue;
    const previous = Atomics.compareExchange(slots, index, 0n, key);
    if (previous === 0n) return true;
    if (previous === key) return false;
  }
};

export const createSharedFingerprints = (): SharedFingerprints => ({
  slots: new BigInt64Array(new SharedArrayBuffer(INITIAL_SHARED_CAPACITY * 8)),
  used: new Int32Array(new SharedArrayBuffer(4)),
});

export const insertSharedFingerprint = (
  table: SharedFingerprints,
  first: number,
  second: number,
) => {
  const key = BigInt.asIntN(64, (BigInt(first) << 32n) | BigInt(second >>> 0));
  if (!insertSharedKey(table.slots, key)) return false;
  Atomics.add(table.used, 0, 1);
  return true;
};

export const isSharedFingerprintsFull = (table: SharedFingerprints) =>
  Atomics.load(table.used, 0) * 2 >= table.slots.length;

export const getSharedFingerprintBuffers = (
  table: SharedFingerprints,
): SharedFingerprintBuffers => ({
  slots: table.slots.buffer,
  used: table.used.buffer,
});

export const createSharedFingerprintsFromBuffers = (
  buffers: SharedFingerprintBuffers,
): SharedFingerprints => ({
  slots: new BigInt64Array(buffers.slots),
  used: new Int32Array(buffers.used),
});

export const growSharedFingerprints = (table: SharedFingerprints): SharedFingerprints => {
  const slots = new BigInt64Array(new SharedArrayBuffer(table.slots.byteLength * 2));
  for (const key of table.slots) if (key !== 0n) insertSharedKey(slots, key);
  return { slots, used: table.used };
};
