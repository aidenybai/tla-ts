import { SET_ENUM_VALUE } from "./tlc/value-tags";
import type { Plain, RecPool } from "./typed-tier-runtime";

const EMPTY = new Int32Array(0);

export const hashByte = (
  registers: Int32Array,
  high: number,
  low: number,
  slices: Int32Array,
  byte: number,
) => {
  const highWord = registers[high] | 0;
  const lowWord = registers[low] | 0;
  const index = (byte ^ lowWord) & 255;
  registers[low] = ((lowWord >>> 8) | (highWord << 24)) ^ slices[index];
  registers[high] = (highWord >>> 8) ^ slices[1024 | index];
};

export const hashWord = (
  registers: Int32Array,
  high: number,
  low: number,
  slices: Int32Array,
  word: number,
) => {
  const lowBits = registers[low] ^ word;
  registers[low] =
    registers[high] ^
    slices[768 | (lowBits & 255)] ^
    slices[512 | ((lowBits >>> 8) & 255)] ^
    slices[256 | ((lowBits >>> 16) & 255)] ^
    slices[lowBits >>> 24];
  registers[high] =
    slices[1792 | (lowBits & 255)] ^
    slices[1536 | ((lowBits >>> 8) & 255)] ^
    slices[1280 | ((lowBits >>> 16) & 255)] ^
    slices[1024 | (lowBits >>> 24)];
};

/** Does what `hashByte` and then `hashWord` do. */
export const hashTagged = (
  registers: Int32Array,
  high: number,
  low: number,
  slices: Int32Array,
  tag: number,
  word: number,
) => {
  const highWord = registers[high] | 0;
  const lowWord = registers[low] | 0;
  const index = (tag ^ lowWord) & 255;
  const lowBits = ((lowWord >>> 8) | (highWord << 24)) ^ slices[index] ^ word;
  registers[low] =
    (highWord >>> 8) ^
    slices[1024 | index] ^
    slices[768 | (lowBits & 255)] ^
    slices[512 | ((lowBits >>> 8) & 255)] ^
    slices[256 | ((lowBits >>> 16) & 255)] ^
    slices[lowBits >>> 24];
  registers[high] =
    slices[1792 | (lowBits & 255)] ^
    slices[1536 | ((lowBits >>> 8) & 255)] ^
    slices[1280 | ((lowBits >>> 16) & 255)] ^
    slices[1024 | (lowBits >>> 24)];
};

export const hashRun = (
  registers: Int32Array,
  high: number,
  low: number,
  runs: Int32Array,
  start: number,
) => {
  const lowBits = registers[low] | 0;
  const highBits = registers[high] | 0;
  const low0 = start | (lowBits & 255);
  const low1 = start | 256 | ((lowBits >>> 8) & 255);
  const low2 = start | 512 | ((lowBits >>> 16) & 255);
  const low3 = start | 768 | (lowBits >>> 24);
  const high0 = start | 1024 | (highBits & 255);
  const high1 = start | 1280 | ((highBits >>> 8) & 255);
  const high2 = start | 1536 | ((highBits >>> 16) & 255);
  const high3 = start | 1792 | (highBits >>> 24);
  registers[low] =
    runs[low0] ^
    runs[low1] ^
    runs[low2] ^
    runs[low3] ^
    runs[high0] ^
    runs[high1] ^
    runs[high2] ^
    runs[high3];
  registers[high] =
    runs[low0 | 2048] ^
    runs[low1 | 2048] ^
    runs[low2 | 2048] ^
    runs[low3 | 2048] ^
    runs[high0 | 2048] ^
    runs[high1 | 2048] ^
    runs[high2 | 2048] ^
    runs[high3 | 2048];
};

/** Adds a table entry for each item of the state. A term is a word, shift, mask and table offset. */
export const hashTerms = (
  registers: Int32Array,
  high: number,
  low: number,
  table: Int32Array,
  terms: Int32Array,
) => {
  let highWord = registers[high] | 0;
  let lowWord = registers[low] | 0;
  const length = terms.length;
  for (let term = 0; term < length; term += 4) {
    const item = (registers[terms[term]] >>> terms[term + 1]) & terms[term + 2];
    const entry = 2 * item + terms[term + 3];
    highWord ^= table[entry];
    lowWord ^= table[entry + 1];
  }
  registers[high] = highWord;
  registers[low] = lowWord;
};

/** Appends zero bytes to a hash. */
export const hashZeros = (
  registers: Int32Array,
  high: number,
  low: number,
  slices: Int32Array,
  length: number,
) => {
  let rest = length;
  for (; rest >= 4; rest -= 4) hashWord(registers, high, low, slices, 0);
  for (; rest > 0; rest--) hashByte(registers, high, low, slices, 0);
};

/** Adds the length, high word and low word that start at an entry of a table. */
export const hashScalar = (
  registers: Int32Array,
  high: number,
  low: number,
  slices: Int32Array,
  runs: Int32Array,
  runStarts: Int32Array,
  table: Int32Array,
  entry: number,
) => {
  const length = table[entry] | 0;
  const start = runStarts[length] | 0;
  if (start >= 0) hashRun(registers, high, low, runs, start);
  else hashZeros(registers, high, low, slices, length);
  registers[high] ^= table[entry + 1];
  registers[low] ^= table[entry + 2];
};

/** Hashes a set of records that has several words, with one bit for each record of the pool. */
export const createWideRecordHash = (pool: RecPool, slices: Int32Array) => {
  let version = -1;
  let runs: Int32Array = EMPTY;
  const ranked = new Int32Array(pool.words);
  return (registers: Int32Array, high: number, low: number, set: Plain[]) => {
    if (pool.tablesVersion !== version) {
      version = pool.tablesVersion;
      runs = pool.getRunWords();
    }
    const count = pool.rankWords(set, ranked);
    const starts = pool.rankRuns;
    const lengths = pool.rankFpLen;
    const extensions = pool.rankFpExt;
    hashByte(registers, high, low, slices, SET_ENUM_VALUE);
    hashWord(registers, high, low, slices, count);
    for (let index = 0; index < ranked.length; index++) {
      for (let rest = ranked[index]; rest !== 0; rest &= rest - 1) {
        const rank = ((index << 5) + 31 - Math.clz32(rest & -rest)) | 0;
        const start = starts[rank] | 0;
        if (start >= 0) hashRun(registers, high, low, runs, start);
        else hashZeros(registers, high, low, slices, lengths[rank]);
        registers[high] ^= extensions[rank << 1];
        registers[low] ^= extensions[(rank << 1) | 1];
      }
    }
  };
};

/** Hashes a set of records, whose mask has one bit for each record of the pool. */
export const createRecordHash = (pool: RecPool, slices: Int32Array) => {
  let version = -1;
  let mode = 0;
  let words: Int32Array = EMPTY;
  let runs: Int32Array = EMPTY;
  let lengths: Int32Array = EMPTY;
  let extensions: Int32Array = EMPTY;
  const load = () => {
    if (pool.fpDirty) pool.ensureChunkTables();
    version = pool.tablesVersion;
    mode = pool.fpChunkMode;
    words = pool.getRunWords();
    runs = mode === 1 ? pool.fullRuns : mode === 2 ? pool.nibRuns : pool.rankRuns;
    lengths = mode === 1 ? pool.fullLen : mode === 2 ? pool.nibLen : pool.rankFpLen;
    extensions = mode === 1 ? pool.fullExt : mode === 2 ? pool.nibExt : pool.rankFpExt;
  };
  const add = (registers: Int32Array, high: number, low: number, position: number) => {
    const start = runs[position] | 0;
    if (start >= 0) hashRun(registers, high, low, words, start);
    else hashZeros(registers, high, low, slices, lengths[position]);
    registers[high] ^= extensions[position << 1];
    registers[low] ^= extensions[(position << 1) | 1];
  };
  return (registers: Int32Array, high: number, low: number, mask: number, count: number) => {
    if (pool.tablesVersion !== version) load();
    if (mode === 1) {
      add(registers, high, low, mask);
      return;
    }
    hashByte(registers, high, low, slices, SET_ENUM_VALUE);
    hashWord(registers, high, low, slices, mode === 0 ? 0 : count);
    if (mode === 0) return;
    let rest = pool.rankMask(mask);
    if (mode === 2) {
      for (let base = 0; rest !== 0; rest >>>= 4, base += 16) {
        if ((rest & 15) !== 0) add(registers, high, low, base | (rest & 15));
      }
      return;
    }
    for (; rest !== 0; rest &= rest - 1) {
      add(registers, high, low, 31 - Math.clz32(rest & -rest));
    }
  };
};
