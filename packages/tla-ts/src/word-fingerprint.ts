import { createRecordHash, hashScalar } from "./rule-hash";
import { LANES } from "./rule-lanes";
import { HashPlanKind } from "./rule-plans";
import type { FingerprintTables, HashPlan, HashStep } from "./state-hasher";
import { INT_VALUE, SET_ENUM_VALUE } from "./tlc/value-tags";
import { countBits, type RecPool, type WordFingerprinter } from "./typed-tier-runtime";

const HIGH = 1;
const LOW = 0;
const NO_ENTRY = -1;
const MASK_ENTRIES = 256;

const addZeros = (
  lows: Int32Array,
  highs: Int32Array,
  count: number,
  runs: Int32Array,
  start: number,
) => {
  for (let lane = 0; lane < count; lane++) {
    const low = lows[lane] | 0;
    const high = highs[lane] | 0;
    const low0 = start | (low & 255);
    const low1 = start | 256 | ((low >>> 8) & 255);
    const low2 = start | 512 | ((low >>> 16) & 255);
    const low3 = start | 768 | (low >>> 24);
    const high0 = start | 1024 | (high & 255);
    const high1 = start | 1280 | ((high >>> 8) & 255);
    const high2 = start | 1536 | ((high >>> 16) & 255);
    const high3 = start | 1792 | (high >>> 24);
    lows[lane] =
      runs[low0] ^
      runs[low1] ^
      runs[low2] ^
      runs[low3] ^
      runs[high0] ^
      runs[high1] ^
      runs[high2] ^
      runs[high3];
    highs[lane] =
      runs[low0 | 2048] ^
      runs[low1 | 2048] ^
      runs[low2 | 2048] ^
      runs[low3 | 2048] ^
      runs[high0 | 2048] ^
      runs[high1 | 2048] ^
      runs[high2 | 2048] ^
      runs[high3 | 2048];
  }
};

const addWords = (words: Int32Array, count: number, added: number) => {
  for (let lane = 0; lane < count; lane++) words[lane] ^= added;
};

const addTerms = (
  states: Int32Array,
  start: number,
  width: number,
  count: number,
  terms: Int32Array,
  table: Int32Array,
  lows: Int32Array,
  highs: Int32Array,
) => {
  for (let term = 0; term < terms.length; term += 4) {
    const shift = terms[term + 1] | 0;
    const mask = terms[term + 2] | 0;
    const offset = terms[term + 3] | 0;
    let place = (start + terms[term]) | 0;
    for (let lane = 0; lane < count; lane++) {
      const entry = (((states[place] >>> shift) & mask) << 1) + offset;
      highs[lane] ^= table[entry];
      lows[lane] ^= table[entry + 1];
      place = (place + width) | 0;
    }
  }
};

const addTagged = (
  tag: number,
  states: Int32Array,
  start: number,
  width: number,
  count: number,
  slices: Int32Array,
  lows: Int32Array,
  highs: Int32Array,
) => {
  let place = start | 0;
  for (let lane = 0; lane < count; lane++) {
    const high = highs[lane] | 0;
    const low = lows[lane] | 0;
    const index = (tag ^ low) & 255;
    const bits = ((low >>> 8) | (high << 24)) ^ slices[index] ^ states[place];
    lows[lane] =
      (high >>> 8) ^
      slices[1024 | index] ^
      slices[768 | (bits & 255)] ^
      slices[512 | ((bits >>> 8) & 255)] ^
      slices[256 | ((bits >>> 16) & 255)] ^
      slices[bits >>> 24];
    highs[lane] =
      slices[1792 | (bits & 255)] ^
      slices[1536 | ((bits >>> 8) & 255)] ^
      slices[1280 | ((bits >>> 16) & 255)] ^
      slices[1024 | (bits >>> 24)];
    place = (place + width) | 0;
  }
};

const addEntries = (
  entries: Int32Array,
  table: Int32Array,
  count: number,
  tables: FingerprintTables,
  lows: Int32Array,
  highs: Int32Array,
  pair: Int32Array,
) => {
  const slices = tables.slices;
  const runs = tables.zeroRuns;
  const runStarts = tables.zeroRunStarts;
  for (let lane = 0; lane < count; lane++) {
    const entry = entries[lane] | 0;
    if (entry === NO_ENTRY) continue;
    pair[HIGH] = highs[lane];
    pair[LOW] = lows[lane];
    hashScalar(pair, HIGH, LOW, slices, runs, runStarts, table, Math.imul(entry, 3));
    highs[lane] = pair[HIGH];
    lows[lane] = pair[LOW];
  }
};

const readDigits = (
  states: Int32Array,
  start: number,
  width: number,
  count: number,
  shift: number,
  bits: number,
  digits: number,
  base: number,
  first: number,
  entries: Int32Array,
) => {
  const mask = (1 << bits) - 1;
  let place = start | 0;
  for (let lane = 0; lane < count; lane++) {
    let rest = states[place] >>> shift;
    let entry = 0;
    for (let digit = 0; digit < digits; digit++) {
      entry = (Math.imul(entry, base) + (rest & mask)) | 0;
      rest >>>= bits;
    }
    entries[lane] = first + entry;
    place = (place + width) | 0;
  }
};

const readBits = (
  states: Int32Array,
  start: number,
  width: number,
  count: number,
  shift: number,
  mask: number,
  first: number,
  entries: Int32Array,
) => {
  let place = start | 0;
  for (let lane = 0; lane < count; lane++) {
    entries[lane] = (first + ((states[place] >>> shift) & mask)) | 0;
    place = (place + width) | 0;
  }
};

const rankMasks = (
  states: Int32Array,
  start: number,
  width: number,
  count: number,
  rankTables: Int32Array,
  sizes: Int32Array,
  ranked: Int32Array,
) => {
  const length = rankTables.length;
  let place = start | 0;
  for (let lane = 0; lane < count; lane++) {
    const mask = states[place] | 0;
    let ranks = 0;
    for (let first = 0, rest = mask; first < length; first += MASK_ENTRIES, rest >>>= 8) {
      ranks |= rankTables[first | (rest & 255)];
    }
    ranked[lane] = ranks;
    sizes[lane] = countBits(mask);
    place = (place + width) | 0;
  }
};

const readRanks = (ranked: Int32Array, count: number, shift: number, entries: Int32Array) => {
  const first = shift << 5;
  for (let lane = 0; lane < count; lane++) {
    const byte = (ranked[lane] >>> shift) & 255;
    entries[lane] = byte === 0 ? NO_ENTRY : first | byte;
  }
};

/** Fingerprints states of 32-bit words, or returns undefined if a variable has a value that it can't read. */
export const createWordFingerprinter = (
  steps: HashStep[],
  tables: FingerprintTables,
  recPools: RecPool[],
  width: number,
): WordFingerprinter | undefined => {
  const slices = tables.slices;
  const zeroRuns = tables.zeroRuns;
  const zeroRunStarts = tables.zeroRunStarts;
  const lows = new Int32Array(LANES);
  const highs = new Int32Array(LANES);
  const entries = new Int32Array(LANES);
  const ranked = new Int32Array(LANES);
  const sizes = new Int32Array(LANES);
  const pair = new Int32Array(2);
  const addRead = (table: Int32Array, count: number) =>
    addEntries(entries, table, count, tables, lows, highs, pair);
  const createReader = (plan: HashPlan) => {
    const layout = plan.layout;
    const table = plan.table;
    switch (plan.kind) {
      case HashPlanKind.Integer:
        return (states: Int32Array, start: number, count: number) =>
          addTagged(INT_VALUE, states, start, width, count, slices, lows, highs);
      case HashPlanKind.Entry:
        return (states: Int32Array, start: number, count: number) => {
          readBits(states, start, width, count, 0, -1, 0, entries);
          addRead(table, count);
        };
      case HashPlanKind.Packed:
        return (states: Int32Array, start: number, count: number) => {
          for (let group = 0; group < layout.length; group += 3) {
            const shift = layout[group];
            readBits(
              states,
              start,
              width,
              count,
              shift,
              layout[group + 1],
              layout[group + 2],
              entries,
            );
            addRead(table, count);
          }
        };
      case HashPlanKind.JoinedBits:
        return (states: Int32Array, start: number, count: number) => {
          const bits = layout[0];
          let item = 0;
          for (let group = 1; group < layout.length; group += 2) {
            const end = layout[group];
            const shift = item * bits;
            const first = layout[group + 1];
            const digits = end - item;
            readDigits(states, start, width, count, shift, bits, digits, plan.base, first, entries);
            addRead(table, count);
            item = end;
          }
        };
      case HashPlanKind.Atoms:
        return (states: Int32Array, start: number, count: number) => {
          rankMasks(states, start, width, count, layout, sizes, ranked);
          addTagged(SET_ENUM_VALUE, sizes, 0, 1, count, slices, lows, highs);
          for (let shift = 0; shift << 5 < layout.length; shift += 8) {
            readRanks(ranked, count, shift, entries);
            addRead(table, count);
          }
        };
      case HashPlanKind.Records: {
        const addRecords = createRecordHash(recPools[plan.base], slices);
        return (states: Int32Array, start: number, count: number) => {
          for (let lane = 0; lane < count; lane++) {
            const mask = states[start + lane * width] | 0;
            pair[HIGH] = highs[lane];
            pair[LOW] = lows[lane];
            addRecords(pair, HIGH, LOW, mask, countBits(mask));
            highs[lane] = pair[HIGH];
            lows[lane] = pair[LOW];
          }
        };
      }
    }
    return undefined;
  };
  const readers = steps.map((step) => step.plan && createReader(step.plan));
  if (steps.some((step, index) => step.plan !== undefined && readers[index] === undefined)) {
    return undefined;
  }
  const fingerprint = (states: Int32Array, start: number, count: number) => {
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index];
      const table = step.table;
      if (step.isStart) {
        const high = table[1] | 0;
        const low = table[2] | 0;
        for (let lane = 0; lane < count; lane++) {
          highs[lane] = high;
          lows[lane] = low;
        }
      } else if (zeroRunStarts[table[0]] >= 0) {
        addZeros(lows, highs, count, zeroRuns, zeroRunStarts[table[0]]);
        addWords(highs, count, table[1]);
        addWords(lows, count, table[2]);
      } else {
        for (let lane = 0; lane < count; lane++) entries[lane] = 0;
        addRead(table, count);
      }
      if (step.terms.length > 0) {
        addTerms(states, start, width, count, step.terms, step.termTable, lows, highs);
      }
      readers[index]?.(states, start + step.variable, count);
    }
  };
  return { lows, highs, fingerprint };
};
