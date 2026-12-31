import { Mover } from "./fingerprint-program";
import { hashByte, hashRun } from "./rule-hash";
import { type FingerprintTables, type HashNode, type HashStep, StateHasher } from "./state-hasher";
import type { Plain, RecPool } from "./typed-tier-runtime";

const HIGH = 1;
const LOW = 0;
const ENTRY_WORDS = 3;
const SMALL_COUNT = 256;
const MAXIMUM_RUNS = 64;
const MAXIMUM_LENGTH = 1 << 12;
const UNKNOWN = 0;
const NO_RUN = -1;
const ANY_LENGTH = -1;

/** One variable of a state: its bits, and then its value if it is hashed as a whole. */
class FingerprintPart {
  readonly step: HashStep;
  readonly plan: HashNode | undefined;
  readonly variable: number;
  readonly terms: Int32Array;
  /** The length of all values so far, or `ANY_LENGTH`. */
  length: number;
  isLengthKnown: boolean;
  mover: Mover;
  /** How many bytes follow the value until one whose length varies. */
  rest: number;
  restRun: number;
  termTable: Int32Array;
  /** What the fixed bytes add that follow the value until one whose length varies. */
  high: number;
  low: number;
  /** What `entries` has, for the variables that are small integers. */
  readonly small: Int32Array;

  constructor(step: HashStep, plan: HashNode | undefined, mover: Mover) {
    this.step = step;
    this.plan = plan;
    this.variable = step.variable;
    this.terms = step.terms;
    this.length = plan === undefined ? 0 : ANY_LENGTH;
    this.isLengthKnown = plan === undefined;
    this.mover = mover;
    this.rest = 0;
    this.restRun = NO_RUN;
    this.termTable = step.termTable;
    this.high = 0;
    this.low = 0;
    this.small = new Int32Array(plan === undefined ? 0 : ENTRY_WORDS * SMALL_COUNT);
  }
}

/** Fingerprints states whose values have numbers, by what each value adds from its place in a state. */
export class ComponentFingerprints {
  readonly hasher: StateHasher;
  readonly slices: Int32Array;
  readonly parts: FingerprintPart[];
  /** Where the run for each value starts, plus one, and what the value adds. */
  entries: Int32Array;
  runs: Int32Array;
  readonly runStarts: Map<number, number>;
  /** The length after which a one leaves some words, by most of their bits. */
  readonly movedLengths: Map<number, number>;
  readonly movedWords: Int32Array;
  high: number;
  low: number;

  constructor(
    steps: HashStep[],
    plans: (HashNode | undefined)[],
    tables: FingerprintTables,
    recPools: RecPool[],
  ) {
    this.hasher = new StateHasher(tables, new Int32Array(2), recPools);
    this.slices = tables.slices;
    this.parts = steps.map(
      (step, index) => new FingerprintPart(step, plans[index], new Mover(tables.slices)),
    );
    this.entries = new Int32Array(ENTRY_WORDS << 10);
    this.runs = new Int32Array(0);
    this.runStarts = new Map();
    this.movedLengths = new Map();
    this.movedWords = Int32Array.of(1, 0);
    this.high = 0;
    this.low = 0;
    this.arrange();
  }

  getLength(low: number, high: number): number {
    const lengths = this.movedLengths;
    const moved = high * 2 ** 21 + (low >>> 11);
    let length = lengths.get(moved);
    while (length === undefined && lengths.size < MAXIMUM_LENGTH) {
      const words = this.movedWords;
      const last = words[HIGH] * 2 ** 21 + (words[LOW] >>> 11);
      if (last === moved) length = lengths.size;
      lengths.set(last, lengths.size);
      hashByte(words, HIGH, LOW, this.slices, 0);
    }
    return length ?? ANY_LENGTH;
  }

  createMover(length: number) {
    const mover = new Mover(this.slices);
    mover.advance(length);
    return mover;
  }

  getRun(length: number): number {
    const known = this.runStarts.get(length);
    if (known !== undefined) return known;
    if (length <= 0 || this.runStarts.size === MAXIMUM_RUNS) return NO_RUN;
    const mover = this.createMover(length);
    const run = Array.from(this.runs);
    const start = mover.addRun(run);
    this.runs = Int32Array.from(run);
    this.runStarts.set(length, start);
    return start;
  }

  /** Works out what follows each part, once the length of a value turns out to vary. */
  arrange() {
    this.entries.fill(UNKNOWN);
    let rest = 0;
    let high = 0;
    let low = 0;
    for (const part of this.parts.toReversed()) {
      const { step } = part;
      part.mover = this.createMover(rest);
      part.small.fill(UNKNOWN);
      part.rest = rest;
      part.restRun = this.getRun(rest);
      part.high = high;
      part.low = low;
      if (part.length === ANY_LENGTH) {
        rest = 0;
        high = 0;
        low = 0;
      } else {
        rest += part.length;
      }
      const head = this.createMover(rest);
      if (part.terms.length > 0) {
        const table = new Int32Array(step.termTable.length);
        for (let entry = 0; entry < table.length; entry += 2) {
          const added = head.move([0, step.termTable[entry], step.termTable[entry + 1]]);
          table[entry] = added[1];
          table[entry + 1] = added[2];
        }
        part.termTable = table;
      }
      const added = head.move([0, step.table[1], step.table[2]]);
      high ^= added[1];
      low ^= added[2];
      if (!step.isStart) rest += step.table[0];
    }
    this.high = high;
    this.low = low;
  }

  /** Works out what a value adds, whose number is below 0 for a small integer. Returns false if that changes what others add. */
  learn(part: FingerprintPart, plan: HashNode, component: number, value: Plain): boolean {
    const words = this.hasher.words;
    words[LOW] = 1;
    words[HIGH] = 0;
    this.hasher.add(plan, value);
    const movedLow = words[LOW];
    const movedHigh = words[HIGH];
    words.fill(0);
    this.hasher.add(plan, value);
    const length = this.getLength(movedLow ^ words[LOW], movedHigh ^ words[HIGH]);
    if (!part.isLengthKnown || (part.length !== ANY_LENGTH && part.length !== length)) {
      part.length = part.isLengthKnown ? ANY_LENGTH : length;
      part.isLengthKnown = true;
      this.arrange();
      return false;
    }
    const isSmall = component < 0;
    const entry = Math.imul(isSmall ? -1 - component : component, ENTRY_WORDS);
    if (!isSmall && entry + ENTRY_WORDS > this.entries.length) {
      const grown = new Int32Array(2 * (entry + ENTRY_WORDS));
      grown.set(this.entries);
      this.entries = grown;
    }
    const added = part.mover.move([0, words[HIGH], words[LOW]]);
    const run = length === ANY_LENGTH ? NO_RUN : this.getRun(length + part.rest);
    const isFixed = part.length !== ANY_LENGTH;
    const entries = isSmall ? part.small : this.entries;
    entries[entry] = isFixed ? 1 : run === NO_RUN ? NO_RUN : run + 1;
    entries[entry + 1] = added[1];
    entries[entry + 2] = added[2];
    return true;
  }

  addRest(registers: Int32Array, part: FingerprintPart) {
    if (part.rest === 0) return;
    if (part.restRun !== NO_RUN) hashRun(registers, HIGH, LOW, this.runs, part.restRun);
    else
      for (let byte = 0; byte < part.rest; byte++) hashByte(registers, HIGH, LOW, this.slices, 0);
  }

  run(hasher: StateHasher, state: Plain[], numbers: Int32Array): boolean {
    const parts = this.parts;
    const count = parts.length | 0;
    const registers = hasher.words;
    const numbered = this.entries;
    let high = this.high | 0;
    let low = this.low | 0;
    for (let index = 0; index < count; index = (index + 1) | 0) {
      const part = parts[index];
      const terms = part.terms;
      const termCount = terms.length | 0;
      if (termCount !== 0) {
        const table = part.termTable;
        for (let term = 0; term < termCount; term = (term + 4) | 0) {
          const value = state[terms[term]];
          const word = typeof value === "number" ? value | 0 : value === true ? 1 : 0;
          const place = (((word >>> terms[term + 1]) & terms[term + 2]) << 1) + terms[term + 3];
          high ^= table[place];
          low ^= table[place + 1];
        }
      }
      const plan = part.plan;
      if (plan === undefined) continue;
      let component = numbers[part.variable] | 0;
      let entries = numbered;
      let start = NO_RUN;
      let entry = 0;
      let isKept = component >= 0;
      if (isKept) {
        entry = Math.imul(component, ENTRY_WORDS);
      } else {
        const value = state[part.variable];
        const word = typeof value === "number" ? value : -1;
        if (word >= 0 && word < SMALL_COUNT) {
          entry = Math.imul(word, ENTRY_WORDS);
          component = (-1 - word) | 0;
          entries = part.small;
          isKept = true;
        }
      }
      if (isKept) {
        start = entry < entries.length ? entries[entry] | 0 : UNKNOWN;
        if (start === UNKNOWN) {
          this.learn(part, plan, component, state[part.variable]);
          return false;
        }
      } else if (part.length !== ANY_LENGTH || !part.isLengthKnown) {
        part.length = ANY_LENGTH;
        part.isLengthKnown = true;
        this.arrange();
        return false;
      }
      if (part.length !== ANY_LENGTH) {
        high ^= entries[entry + 1];
        low ^= entries[entry + 2];
        continue;
      }
      registers[HIGH] = high;
      registers[LOW] = low;
      if (start === NO_RUN) {
        hasher.add(plan, state[part.variable]);
        this.addRest(registers, part);
        high = registers[HIGH] ^ part.high;
        low = registers[LOW] ^ part.low;
        continue;
      }
      hashRun(registers, HIGH, LOW, this.runs, (start - 1) | 0);
      high = registers[HIGH] ^ part.high ^ entries[entry + 1];
      low = registers[LOW] ^ part.low ^ entries[entry + 2];
    }
    registers[HIGH] = high;
    registers[LOW] = low;
    return true;
  }
}
