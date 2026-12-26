import { createRecordHash, hashScalar, hashTagged } from "./rule-hash";
import { ATOM_BASE, DEOPT, type Plain, type RecPool } from "./typed-tier-runtime";
import { FCN_RCD_VALUE, INT_VALUE, SET_ENUM_VALUE } from "./tlc/value-tags";

export const HashPlanKind = {
  Entry: 0,
  Integer: 1,
  Option: 2,
  Mixed: 3,
  Integers: 4,
  Atoms: 5,
  Records: 6,
  Sequence: 7,
  Set: 8,
  MaskedMap: 9,
  Map: 10,
  Fields: 11,
  Tagged: 12,
  Tuple: 13,
  Function: 14,
  Joined: 15,
  Packed: 16,
  Constant: 17,
  JoinedBits: 18,
} as const;

/** How TLC's fingerprint reads a value. Table entries are a length, a high word and a low word. */
export interface HashPlan {
  kind: number;
  table: Int32Array;
  /** The positions, or the groups of positions, that a composite value reads. */
  layout: Int32Array;
  /** How many values an item of a joined table has, or the pool of a set of records. */
  base: number;
  items: HashPlan[];
}

/** A part of a state: the entry that comes first, bits of variables, and then a whole variable. */
export interface HashStep {
  table: Int32Array;
  isStart: boolean;
  /** The variable, shift, mask and table offset of each group of bits. */
  terms: Int32Array;
  termTable: Int32Array;
  variable: number;
  plan: HashPlan | undefined;
}

export interface FingerprintTables {
  slices: Int32Array;
  zeroRuns: Int32Array;
  zeroRunStarts: Int32Array;
}

const HIGH = 1;
const LOW = 0;

const toItems = (value: Plain): Plain[] => {
  if (typeof value !== "object") throw DEOPT;
  return value;
};

const toWord = (value: Plain): number => {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  throw DEOPT;
};

const countBits = (word: number) => {
  let rest = word - ((word >>> 1) & 0x55555555);
  rest = (rest & 0x33333333) + ((rest >>> 2) & 0x33333333);
  return Math.imul((rest + (rest >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};

class StateHasher {
  words: Int32Array;
  slices: Int32Array;
  runs: Int32Array;
  runStarts: Int32Array;
  records: ReturnType<typeof createRecordHash>[];

  constructor(tables: FingerprintTables, words: Int32Array, recPools: RecPool[]) {
    this.words = words;
    this.slices = tables.slices;
    this.runs = tables.zeroRuns;
    this.runStarts = tables.zeroRunStarts;
    this.records = recPools.map((pool) => createRecordHash(pool, tables.slices));
  }

  addEntry(table: Int32Array, entry: number) {
    hashScalar(
      this.words,
      HIGH,
      LOW,
      this.slices,
      this.runs,
      this.runStarts,
      table,
      Math.imul(entry, 3),
    );
  }

  addTagged(tag: number, word: number) {
    hashTagged(this.words, HIGH, LOW, this.slices, tag, word);
  }

  addMixed(plan: HashPlan, word: number) {
    if (word < ATOM_BASE) this.addTagged(INT_VALUE, word);
    else this.addEntry(plan.table, word - ATOM_BASE);
  }

  addMask(plan: HashPlan, mask: number) {
    this.addTagged(SET_ENUM_VALUE, countBits(mask));
    if (plan.kind === HashPlanKind.Integers) {
      for (let rest = mask; rest !== 0; rest &= rest - 1) {
        this.addTagged(INT_VALUE, 31 - Math.clz32(rest & -rest));
      }
      return;
    }
    const rankTables = plan.layout;
    const length = rankTables.length;
    let ranked = 0;
    for (let first = 0, rest = mask; first < length; first += 256, rest >>>= 8) {
      ranked |= rankTables[first | (rest & 255)];
    }
    for (let first = 0, rest = ranked; rest !== 0; first += 256, rest >>>= 8) {
      if ((rest & 255) !== 0) this.addEntry(plan.table, first | (rest & 255));
    }
  }

  addFields(plan: HashPlan, items: Plain[]) {
    const positions = plan.layout;
    const table = plan.table;
    const plans = plan.items;
    const length = plans.length;
    for (let index = 0; index < length; index++) {
      if (table[index * 3] !== 0) this.addEntry(table, index);
      this.add(plans[index], items[positions[index]]);
    }
  }

  addJoined(plan: HashPlan, items: Plain[]) {
    const groups = plan.layout;
    const base = plan.base;
    const length = groups.length;
    let position = 0;
    for (let group = 1; group < length; group += 2) {
      const end = groups[group];
      let entry = 0;
      for (; position < end; position++) {
        entry = Math.imul(entry, base) + toWord(items[position]);
      }
      this.addEntry(plan.table, groups[group + 1] + entry);
    }
  }

  addJoinedBits(plan: HashPlan, word: number) {
    const groups = plan.layout;
    const base = plan.base;
    const bits = groups[0];
    const mask = (1 << bits) - 1;
    const length = groups.length;
    let position = 0;
    let rest = word;
    for (let group = 1; group < length; group += 2) {
      const end = groups[group];
      let entry = 0;
      for (; position < end; position++) {
        entry = Math.imul(entry, base) + (rest & mask);
        rest >>>= bits;
      }
      this.addEntry(plan.table, groups[group + 1] + entry);
    }
  }

  addPacked(plan: HashPlan, word: number) {
    const words = this.words;
    const slices = this.slices;
    const runs = this.runs;
    const runStarts = this.runStarts;
    const table = plan.table;
    const groups = plan.layout;
    const length = groups.length;
    for (let group = 0; group < length; group += 3) {
      const entry = (groups[group + 2] + ((word >>> groups[group]) & groups[group + 1])) | 0;
      hashScalar(words, HIGH, LOW, slices, runs, runStarts, table, Math.imul(entry, 3));
    }
  }

  addMap(plan: HashPlan, map: Plain[]) {
    const values = toItems(map[1]);
    const item = plan.items[plan.items.length - 1];
    if (plan.kind === HashPlanKind.MaskedMap) {
      const mask = toWord(map[0]);
      this.addTagged(FCN_RCD_VALUE, countBits(mask));
      for (let rest = mask, index = 0; rest !== 0; rest &= rest - 1, index++) {
        this.addTagged(INT_VALUE, 31 - Math.clz32(rest & -rest));
        this.add(item, values[index]);
      }
      return;
    }
    const keys = toItems(map[0]);
    const length = keys.length;
    this.addTagged(FCN_RCD_VALUE, length);
    for (let index = 0; index < length; index++) {
      this.add(plan.items[0], keys[index]);
      this.add(item, values[index]);
    }
  }

  add(plan: HashPlan, value: Plain) {
    switch (plan.kind) {
      case 0 satisfies typeof HashPlanKind.Entry:
        this.addEntry(plan.table, toWord(value));
        return;
      case 1 satisfies typeof HashPlanKind.Integer:
        this.addTagged(INT_VALUE, toWord(value));
        return;
      case 2 satisfies typeof HashPlanKind.Option:
        if (typeof value === "boolean") this.add(plan.items[0], value);
        else this.addEntry(plan.table, toWord(value));
        return;
      case 3 satisfies typeof HashPlanKind.Mixed:
        this.addMixed(plan, toWord(value));
        return;
      case 4 satisfies typeof HashPlanKind.Integers:
      case 5 satisfies typeof HashPlanKind.Atoms:
        this.addMask(plan, toWord(value));
        return;
      case 6 satisfies typeof HashPlanKind.Records: {
        const mask = toWord(value);
        this.records[plan.base](this.words, HIGH, LOW, mask, countBits(mask));
        return;
      }
      case 7 satisfies typeof HashPlanKind.Sequence: {
        const items = toItems(value);
        const item = plan.items[0];
        const length = items.length;
        this.addTagged(FCN_RCD_VALUE, length);
        for (let index = 0; index < length; index++) {
          this.addTagged(INT_VALUE, index + 1);
          this.add(item, items[index]);
        }
        return;
      }
      case 8 satisfies typeof HashPlanKind.Set: {
        const items = toItems(value);
        const item = plan.items[0];
        const length = items.length;
        this.addTagged(SET_ENUM_VALUE, length);
        for (let index = 0; index < length; index++) this.add(item, items[index]);
        return;
      }
      case 9 satisfies typeof HashPlanKind.MaskedMap:
      case 10 satisfies typeof HashPlanKind.Map:
        this.addMap(plan, toItems(value));
        return;
      case 11 satisfies typeof HashPlanKind.Fields:
        this.addFields(plan, toItems(value));
        return;
      case 12 satisfies typeof HashPlanKind.Tagged: {
        const items = toItems(value);
        this.add(plan.items[toWord(items[0])], items);
        return;
      }
      case 13 satisfies typeof HashPlanKind.Tuple: {
        if (typeof value === "number") {
          this.addEntry(plan.table, value);
          return;
        }
        const items = toItems(value);
        const length = items.length;
        this.addTagged(FCN_RCD_VALUE, length);
        for (let index = 0; index < length; index++) {
          this.addTagged(INT_VALUE, index + 1);
          this.add(plan.items[index], items[index]);
        }
        return;
      }
      case 14 satisfies typeof HashPlanKind.Function: {
        const items = toItems(value);
        const item = plan.items[0];
        const length = items.length;
        for (let index = 0; index < length; index++) {
          this.addEntry(plan.table, index);
          this.add(item, items[index]);
        }
        return;
      }
      case 15 satisfies typeof HashPlanKind.Joined:
        this.addJoined(plan, toItems(value));
        return;
      case 16 satisfies typeof HashPlanKind.Packed:
        this.addPacked(plan, toWord(value));
        return;
      case 17 satisfies typeof HashPlanKind.Constant:
        this.addEntry(plan.table, 0);
        return;
      case 18 satisfies typeof HashPlanKind.JoinedBits:
        this.addJoinedBits(plan, toWord(value));
        return;
    }
    throw DEOPT;
  }

  addStep(step: HashStep, state: Plain[]) {
    const words = this.words;
    if (step.isStart) {
      words[HIGH] = step.table[1];
      words[LOW] = step.table[2];
    } else {
      this.addEntry(step.table, 0);
    }
    const terms = step.terms;
    const table = step.termTable;
    const length = terms.length;
    let high = words[HIGH] | 0;
    let low = words[LOW] | 0;
    for (let term = 0; term < length; term += 4) {
      const value = state[terms[term]];
      const word = typeof value === "number" ? value | 0 : toWord(value);
      const entry = (((word >>> terms[term + 1]) & terms[term + 2]) << 1) + terms[term + 3];
      high ^= table[entry];
      low ^= table[entry + 1];
    }
    words[HIGH] = high;
    words[LOW] = low;
    if (step.plan !== undefined) this.add(step.plan, state[step.variable]);
  }
}

/** Fingerprints states as the generated code does. */
export const createPlanFingerprinter = (
  steps: HashStep[],
  tables: FingerprintTables,
  words: Int32Array,
  recPools: RecPool[],
) => {
  const length = steps.length;
  let hasher: StateHasher | undefined;
  return (state: Plain[]) => {
    hasher ??= new StateHasher(tables, words, recPools);
    for (let index = 0; index < length; index++) hasher.addStep(steps[index], state);
  };
};
