import { HashPlanKind } from "./rule-plans";
import { createFingerprintProgram, type FingerprintProgram } from "./fingerprint-program";
import {
  createRecordHash,
  createWideRecordHash,
  hashRun,
  hashScalar,
  hashTagged,
  hashZeros,
} from "./rule-hash";
import { ATOM_BASE, DEOPT, type Plain, type RecPool } from "./typed-tier-runtime";
import { FCN_RCD_VALUE, INT_VALUE, SET_ENUM_VALUE } from "./tlc/value-tags";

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
  if (!Array.isArray(value)) throw DEOPT;
  return value;
};

const toWord = (value: Plain): number => {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  throw DEOPT;
};

export const countBits = (word: number) => {
  let rest = word - ((word >>> 1) & 0x55555555);
  rest = (rest & 0x33333333) + ((rest >>> 2) & 0x33333333);
  return Math.imul((rest + (rest >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
};

const INTEGER_BYTES = 5;
const FIRST_INTEGER = -16;
const INTEGER_COUNT = 128;
const MAXIMUM_ENTRIES = 1024;
const RUNS_UNTIL_JOINED = 4096;
const RUN_BYTES = 8;
const MAXIMUM_MISSES = 1 << 16;

class JoinedFields {
  readonly runs: Int32Array;
  readonly layout: Int32Array;
  readonly words: Int32Array;

  constructor(runs: Int32Array, layout: Int32Array, words: Int32Array) {
    this.runs = runs;
    this.layout = layout;
    this.words = words;
  }

  add(registers: Int32Array, items: Plain[]) {
    const layout = this.layout;
    const words = this.words;
    const length = layout.length;
    let high = 0;
    let low = 0;
    for (let field = 0; field < length; field += 5) {
      const item = items[layout[field]];
      if (typeof item !== "number") return false;
      const isText = item >= ATOM_BASE || layout[field + 1] === -1;
      const place = isText ? (item >= ATOM_BASE ? item - ATOM_BASE : item) : item - FIRST_INTEGER;
      const start = layout[field + (isText ? 3 : 1)] | 0;
      if (start < 0 || place < 0 || place >= (layout[field + (isText ? 4 : 2)] | 0)) return false;
      const entry = (start + Math.imul(place, 3)) | 0;
      if (words[entry + 2] === 0) return false;
      high ^= words[entry];
      low ^= words[entry + 1];
    }
    hashRun(registers, HIGH, LOW, this.runs, 0);
    registers[HIGH] ^= high;
    registers[LOW] ^= low;
    return true;
  }
}

export class HashNode {
  readonly kind: number;
  readonly table: Int32Array;
  readonly layout: Int32Array;
  readonly base: number;
  readonly items: HashNode[];
  joined: JoinedFields | undefined;
  runs: number;

  constructor(plan: HashPlan, nodes: Map<HashPlan, HashNode>) {
    nodes.set(plan, this);
    this.kind = plan.kind;
    this.table = plan.table;
    this.layout = plan.layout;
    this.base = plan.base;
    this.items = plan.items.map((item) => nodes.get(item) ?? new HashNode(item, nodes));
    this.joined = undefined;
    this.runs = 0;
  }
}

export class StateHasher {
  words: Int32Array;
  slices: Int32Array;
  runs: Int32Array;
  runStarts: Int32Array;
  records: ReturnType<typeof createRecordHash>[];
  wideRecords: ReturnType<typeof createWideRecordHash>[];

  constructor(tables: FingerprintTables, words: Int32Array, recPools: RecPool[]) {
    this.words = words;
    this.slices = tables.slices;
    this.runs = tables.zeroRuns;
    this.runStarts = tables.zeroRunStarts;
    this.records = recPools.map((pool) => createRecordHash(pool, tables.slices));
    this.wideRecords = recPools.map((pool) => createWideRecordHash(pool, tables.slices));
  }

  createCopy() {
    const tables = { slices: this.slices, zeroRuns: this.runs, zeroRunStarts: this.runStarts };
    return new StateHasher(tables, new Int32Array(2), []);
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

  addInteger(value: number) {
    this.addTagged(INT_VALUE, value);
  }

  addLength(kind: number, length: number) {
    this.addTagged(kind === HashPlanKind.Set ? SET_ENUM_VALUE : FCN_RCD_VALUE, length);
  }

  /** Adds the items of a sequence or a set, without the length that comes first. */
  addItems(plan: HashNode, value: Plain) {
    const items = toItems(value);
    const item = plan.items[0];
    const isSequence = plan.kind === HashPlanKind.Sequence;
    const length = items.length;
    for (let index = 0; index < length; index++) {
      if (isSequence) this.addTagged(INT_VALUE, index + 1);
      this.add(item, items[index]);
    }
  }

  addMixed(plan: HashNode, word: number) {
    if (word < ATOM_BASE) this.addTagged(INT_VALUE, word);
    else this.addEntry(plan.table, word - ATOM_BASE);
  }

  addMask(plan: HashNode, mask: number) {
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

  getLength(plan: HashNode, value: Plain) {
    if (typeof value !== "number") return -1;
    if (plan.kind === HashPlanKind.Integer) return INTEGER_BYTES;
    if (plan.kind === HashPlanKind.Entry) return plan.table[value * 3];
    if (plan.kind !== HashPlanKind.Mixed) return -1;
    return value < ATOM_BASE ? INTEGER_BYTES : plan.table[(value - ATOM_BASE) * 3];
  }

  createRuns(length: number) {
    const words = this.words;
    const runs = new Int32Array(RUN_BYTES * 512);
    for (let position = 0; position < RUN_BYTES; position++) {
      for (let byte = 0; byte < 256; byte++) {
        const word = byte << ((position & 3) << 3);
        words[LOW] = position < 4 ? word : 0;
        words[HIGH] = position < 4 ? 0 : word;
        hashZeros(words, HIGH, LOW, this.slices, length);
        runs[(position << 8) | byte] = words[LOW];
        runs[(position << 8) | byte | 2048] = words[HIGH];
      }
    }
    return runs;
  }

  createJoined(plan: HashNode, items: Plain[]) {
    const words = this.words;
    const count = plan.items.length;
    const lengths = plan.items.map((item, index) =>
      this.getLength(item, items[plan.layout[index]]),
    );
    if (count === 0 || lengths.includes(-1)) return undefined;
    const layout = new Int32Array(5 * count);
    const entries: number[] = [];
    let following = 0;
    const addValue = (index: number, value: number) => {
      const item = plan.items[index];
      words[HIGH] = 0;
      words[LOW] = 0;
      if (plan.table[index * 3] !== 0) this.addEntry(plan.table, index);
      this.add(item, value);
      hashZeros(words, HIGH, LOW, this.slices, following);
      const isExpected = this.getLength(item, value) === lengths[index];
      entries.push(words[HIGH], words[LOW], isExpected ? 1 : 0);
    };
    for (let index = count - 1; index >= 0; index--) {
      const item = plan.items[index];
      const hasIntegers = item.kind !== HashPlanKind.Entry;
      const hasTexts = item.kind !== HashPlanKind.Integer;
      const texts = hasTexts ? Math.min(item.table.length / 3, MAXIMUM_ENTRIES) : 0;
      const field = 5 * index;
      layout[field] = plan.layout[index];
      layout[field + 1] = hasIntegers ? entries.length : -1;
      layout[field + 2] = INTEGER_COUNT;
      for (let place = 0; hasIntegers && place < INTEGER_COUNT; place++) {
        addValue(index, place + FIRST_INTEGER);
      }
      layout[field + 3] = hasTexts ? entries.length : -1;
      layout[field + 4] = texts;
      const firstText = item.kind === HashPlanKind.Mixed ? ATOM_BASE : 0;
      for (let place = 0; place < texts; place++) addValue(index, place + firstText);
      following += plan.table[index * 3] + lengths[index];
    }
    return new JoinedFields(this.createRuns(following), layout, new Int32Array(entries));
  }

  addFields(plan: HashNode, items: Plain[]) {
    if (plan.joined !== undefined && plan.joined.add(this.words, items)) return;
    if (plan.runs < RUNS_UNTIL_JOINED && ++plan.runs === RUNS_UNTIL_JOINED) {
      plan.joined = this.createCopy().createJoined(plan, items);
    }
    const positions = plan.layout;
    const table = plan.table;
    const plans = plan.items;
    const length = plans.length;
    for (let index = 0; index < length; index++) {
      if (table[index * 3] !== 0) this.addEntry(table, index);
      this.add(plans[index], items[positions[index]]);
    }
  }

  addJoined(plan: HashNode, items: Plain[]) {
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

  addJoinedBits(plan: HashNode, word: number) {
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

  addPacked(plan: HashNode, word: number) {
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

  addMap(plan: HashNode, map: Plain[]) {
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

  add(plan: HashNode, value: Plain) {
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
      case 7 satisfies typeof HashPlanKind.Sequence:
      case 8 satisfies typeof HashPlanKind.Set:
        this.addLength(plan.kind, toItems(value).length);
        this.addItems(plan, value);
        return;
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
      case 19 satisfies typeof HashPlanKind.WideRecords:
        this.wideRecords[plan.base](this.words, HIGH, LOW, toItems(value));
        return;
    }
    throw DEOPT;
  }

  addStep(step: HashStep, plan: HashNode | undefined, state: Plain[]) {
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
    if (plan !== undefined) this.add(plan, state[step.variable]);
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
  const nodes = new Map<HashPlan, HashNode>();
  const plans = steps.map((step) =>
    step.plan === undefined ? undefined : (nodes.get(step.plan) ?? new HashNode(step.plan, nodes)),
  );
  let program: FingerprintProgram | undefined;
  let runs = 0;
  let misses = 0;
  return (state: Plain[]) => {
    hasher ??= new StateHasher(tables, words, recPools);
    if (program !== undefined) {
      if (program.run(hasher, state)) return;
      if (++misses > MAXIMUM_MISSES) program = undefined;
    } else if (runs < RUNS_UNTIL_JOINED && ++runs === RUNS_UNTIL_JOINED) {
      program = createFingerprintProgram(hasher.createCopy(), steps, plans, state);
    }
    for (let index = 0; index < length; index++) hasher.addStep(steps[index], plans[index], state);
  };
};
