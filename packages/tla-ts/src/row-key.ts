import { getWordCount, LayoutKind, readPacked, type PackedLayout } from "./packed-layout";
import { readRecords, RowKind, type PackedStates, type RowVariable } from "./packed-states";
import { HASHED_WORDS } from "./state-codec";
import { ImageHasher, type StateKeyPlan } from "./state-key";
import { DEOPT, mixHash, type CodeInputs, type Plain } from "./typed-tier-runtime";

/** More permutations than this take longer to hash than finding the smallest image first. */
export const MAXIMUM_ROW_IMAGES = 24;

const DIRECT_BITS = 10;
const INITIAL_ENTRIES = 1024;
const NO_ENTRY = -1;

interface RowPart {
  variable: number;
  /** Absent for a whole variable. */
  place: number | undefined;
  layout: PackedLayout | undefined;
  kind: number;
  word: number;
  wordCount: number;
  bit: number;
  isUnmoved: boolean;
}

const getParts = (variable: number, row: RowVariable, hasher: ImageHasher): RowPart[] => {
  const layout = row.layout;
  const getPart = (place: number | undefined, inner: PackedLayout | undefined, bit: number) => ({
    variable,
    place,
    layout: inner,
    kind: row.kind,
    word: row.start + (bit >>> 5),
    wordCount: inner === undefined ? 1 : getWordCount(inner.bits),
    bit: bit & 31,
    isUnmoved: hasher.isUnmoved(variable, place),
  });
  if (layout === undefined) {
    return [{ ...getPart(undefined, undefined, 0), wordCount: row.width }];
  }
  if (layout.kind !== LayoutKind.Fixed || !hasher.isSplit(variable)) {
    return [getPart(undefined, layout, 0)];
  }
  return layout.items.map((item, place) => getPart(place, item, layout.starts[place]));
};

const getMask = (part: RowPart) => {
  if (part.layout === undefined || part.wordCount > 1) return -1;
  return (2 ** part.layout.bits - 1) << part.bit;
};

const addTerms = (
  sums: Int32Array,
  terms: Int32Array,
  added: number,
  removed: number,
  from: number,
  end: number,
) => {
  for (let index = from; index < end; index++) {
    sums[index] = (sums[index] + terms[added + index] - terms[removed + index]) | 0;
  }
};

const copySums = (source: Int32Array, target: Int32Array) => {
  for (let index = 0; index < source.length; index++) target[index] = source[index] | 0;
};

const setSmallest = (sums: Int32Array, count: number, list: Int32Array, item: number) => {
  const commonLow = sums[count] | 0;
  const commonHigh = sums[count + 1] | 0;
  let low = (sums[0] + commonLow) | 0;
  let high = (sums[1] + commonHigh) | 0;
  for (let index = 2; index < count; index = (index + 2) | 0) {
    const nextLow = (sums[index] + commonLow) | 0;
    if (nextLow > low) continue;
    const nextHigh = (sums[index + 1] + commonHigh) | 0;
    if (nextLow === low && nextHigh >= high) continue;
    low = nextLow;
    high = nextHigh;
  }
  list[item + 1] = mixHash(low);
  list[item + 2] = mixHash(high);
};

const areWordsSame = (
  words: Int32Array,
  start: number,
  others: Int32Array,
  otherStart: number,
  count: number,
): boolean => {
  for (let index = 0; index < count; index++) {
    if ((words[start + index] | 0) !== (others[otherStart + index] | 0)) return false;
  }
  return true;
};

/** Numbers the values that the parts of packed states have, with the hashes of each under every permutation. */
class PartValues {
  readonly direct: Int32Array;
  readonly directStarts: Int32Array;
  terms: Int32Array;
  private readonly rows: PackedStates;
  private readonly hasher: ImageHasher;
  private readonly parts: RowPart[];
  private readonly masks: Int32Array;
  private readonly stride: number;
  private readonly codeWords: number;
  private slots: Int32Array;
  private codes: Int32Array;
  private count: number;

  constructor(rows: PackedStates, hasher: ImageHasher, parts: RowPart[], masks: Int32Array) {
    this.rows = rows;
    this.hasher = hasher;
    this.parts = parts;
    this.masks = masks;
    this.stride = 2 * hasher.imageCount + 2;
    this.codeWords = Math.max(1, ...parts.map((part) => part.wordCount));
    this.directStarts = new Int32Array(parts.length).fill(NO_ENTRY);
    let size = 0;
    for (const [index, part] of parts.entries()) {
      const bits = part.layout?.bits ?? Infinity;
      if (bits > DIRECT_BITS) continue;
      this.directStarts[index] = size;
      size += 2 ** bits;
    }
    this.direct = new Int32Array(size).fill(NO_ENTRY);
    this.slots = new Int32Array(INITIAL_ENTRIES * 2).fill(NO_ENTRY);
    this.codes = new Int32Array(INITIAL_ENTRIES * (this.codeWords + 1));
    this.terms = new Int32Array(INITIAL_ENTRIES * this.stride);
    this.count = 0;
  }

  private read(part: RowPart, words: Int32Array, start: number): Plain {
    const place = start + part.word;
    if (part.layout !== undefined) return readPacked(part.layout, words, place, part.bit);
    if (part.kind === RowKind.Hashed) return this.rows.values.get(words[place], words[place + 1]);
    if (part.kind === RowKind.Records) return readRecords(words, place, part.wordCount);
    return part.kind === RowKind.Boolean ? words[place] !== 0 : words[place];
  }

  private add(index: number, words: Int32Array, start: number): number {
    const part = this.parts[index];
    const stride = this.stride;
    if ((this.count + 1) * stride > this.terms.length) {
      const terms = new Int32Array(this.terms.length * 2);
      terms.set(this.terms);
      this.terms = terms;
    }
    const entry = this.count++ * stride;
    const first = part.isUnmoved ? entry + stride - 2 : entry;
    const images = part.isUnmoved ? 1 : this.hasher.imageCount;
    const value = this.read(part, words, start);
    this.hasher.add(part.variable, part.place, value, this.terms, first, images);
    return entry;
  }

  private findSlot(index: number, words: Int32Array, start: number, count: number): number {
    const codes = this.codes;
    const slots = this.slots;
    const mask = slots.length - 1;
    const size = this.codeWords + 1;
    const wordMask = this.masks[index];
    let hash = index;
    for (let word = 0; word < count; word++) {
      hash = mixHash(Math.imul(hash, 0x9e3779b1) ^ (words[start + word] & wordMask));
    }
    for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
      const number = slots[slot];
      if (number === NO_ENTRY) return slot;
      const code = number * size;
      if (codes[code] !== index) continue;
      let word = 0;
      while (word < count && codes[code + 1 + word] === (words[start + word] & wordMask)) word++;
      if (word === count) return slot;
    }
  }

  private growSlots() {
    const size = this.codeWords + 1;
    const used = this.count * size;
    if (used + size > this.codes.length) {
      const codes = new Int32Array(this.codes.length * 2);
      codes.set(this.codes);
      this.codes = codes;
    }
    if (this.count * 2 < this.slots.length) return;
    const old = this.slots;
    this.slots = new Int32Array(old.length * 2).fill(NO_ENTRY);
    for (const number of old) {
      if (number === NO_ENTRY) continue;
      const code = number * size;
      const index = this.codes[code];
      const slot = this.findSlot(index, this.codes, code + 1, this.parts[index].wordCount);
      this.slots[slot] = number;
    }
  }

  /** Gives the place of the hashes of the value that a part has in a row. */
  find(index: number, words: Int32Array, start: number): number {
    const part = this.parts[index];
    const place = start + part.word;
    const directStart = this.directStarts[index];
    if (directStart !== NO_ENTRY) {
      const code = directStart + ((words[place] & this.masks[index]) >>> part.bit);
      const known = this.direct[code];
      if (known !== NO_ENTRY) return known;
      const entry = this.add(index, words, start);
      this.direct[code] = entry;
      return entry;
    }
    const slot = this.findSlot(index, words, place, part.wordCount);
    const known = this.slots[slot];
    if (known !== NO_ENTRY) return known * this.stride;
    const number = this.count;
    const entry = this.add(index, words, start);
    const code = number * (this.codeWords + 1);
    this.codes[code] = index;
    for (let word = 0; word < part.wordCount; word++) {
      this.codes[code + 1 + word] = words[place + word] & this.masks[index];
    }
    this.slots[slot] = number;
    this.growSlots();
    return entry;
  }
}

/** Hashes packed states so that the images that `SYMMETRY` gives a state have the same hash. */
export class RowKeys {
  private readonly rows: PackedStates;
  private readonly hasher: ImageHasher;
  private readonly parts: RowPart[];
  private readonly values: PartValues;
  private readonly width: number;
  private readonly termCount: number;
  /** The parts that have bits in each word, and where the ones of a word start. */
  private readonly wordParts: Int32Array;
  private readonly wordStarts: Int32Array;
  private readonly masks: Int32Array;
  private readonly kept: Int32Array;
  private readonly entries: Int32Array;
  private readonly keptSums: Int32Array;
  private readonly sums: Int32Array;
  private readonly found: Int32Array;
  private hasKept: boolean;

  constructor(plan: StateKeyPlan, inputs: CodeInputs, rows: PackedStates) {
    const width = rows.plan.width;
    const hasher = new ImageHasher(plan, inputs);
    const parts = rows.plan.variables.flatMap((row, variable) => getParts(variable, row, hasher));
    this.rows = rows;
    this.hasher = hasher;
    this.width = width;
    this.parts = parts;
    this.masks = Int32Array.from(parts, getMask);
    this.values = new PartValues(rows, hasher, parts, this.masks);
    this.termCount = 2 * hasher.imageCount;
    const wordParts: number[] = [];
    this.wordStarts = new Int32Array(width + 1);
    for (let word = 0; word < width; word++) {
      for (const [index, part] of parts.entries()) {
        if (word >= part.word && word < part.word + part.wordCount) wordParts.push(index);
      }
      this.wordStarts[word + 1] = wordParts.length;
    }
    this.wordParts = Int32Array.from(wordParts);
    this.kept = new Int32Array(width);
    this.entries = new Int32Array(parts.length);
    this.keptSums = new Int32Array(this.termCount + 2);
    this.sums = new Int32Array(this.termCount + 2);
    this.found = new Int32Array(HASHED_WORDS);
    this.hasKept = false;
  }

  private addChanges(
    states: Int32Array,
    start: number,
    entries: Int32Array | undefined,
    sums: Int32Array,
  ) {
    const width = this.width;
    const kept = this.kept;
    const wordStarts = this.wordStarts;
    const wordParts = this.wordParts;
    const masks = this.masks;
    const termCount = this.termCount;
    const values = this.values;
    for (let word = 0; word < width; word++) {
      const difference = states[start + word] ^ kept[word];
      if (difference === 0) continue;
      const end = wordStarts[word + 1];
      for (let place = wordStarts[word]; place < end; place++) {
        const index = wordParts[place];
        if ((difference & masks[index]) === 0) continue;
        const part = this.parts[index];
        const before = word - part.word;
        if (before > 0 && !areWordsSame(states, start + part.word, kept, part.word, before)) {
          continue;
        }
        const entry = values.find(index, states, start);
        const from = part.isUnmoved ? termCount : 0;
        const last = part.isUnmoved ? termCount + 2 : termCount;
        addTerms(sums, values.terms, entry, this.entries[index], from, last);
        if (entries !== undefined) entries[index] = entry;
      }
    }
  }

  private keep(states: Int32Array, start: number) {
    if (this.hasKept) this.addChanges(states, start, this.entries, this.keptSums);
    else {
      this.keptSums.fill(0);
      for (let index = 0; index < this.parts.length; index++) {
        const entry = this.values.find(index, states, start);
        this.entries[index] = entry;
        const terms = this.values.terms;
        for (let term = 0; term < this.termCount + 2; term++) {
          this.keptSums[term] += terms[entry + term];
        }
      }
      this.hasKept = true;
    }
    for (let word = 0; word < this.width; word++) this.kept[word] = states[start + word];
  }

  /** Hashes the successors of a state at the places in a part of a list. */
  hash(
    parents: Int32Array,
    parent: number,
    states: Int32Array,
    list: Int32Array,
    from: number,
    end: number,
  ) {
    if (from === end) return;
    const rows = this.rows;
    const sums = this.sums;
    const termCount = this.termCount;
    if (!rows.isEscaped(parents, parent)) this.keep(parents, parent);
    for (let item = from; item < end; item = (item + HASHED_WORDS) | 0) {
      const place = list[item] | 0;
      if (rows.isEscaped(states, place)) {
        this.addState(rows.read(states, place));
      } else {
        if (!this.hasKept) this.keep(states, place);
        copySums(this.keptSums, sums);
        this.addChanges(states, place, undefined, sums);
      }
      setSmallest(sums, termCount, list, item);
    }
  }

  private addState(state: Plain[]) {
    this.sums.fill(0);
    this.hasher.addState(state, this.sums);
  }

  hashState(state: Plain[], hash: Int32Array) {
    if (state.length !== this.rows.plan.variables.length) throw DEOPT;
    this.addState(state);
    setSmallest(this.sums, this.termCount, this.found, 0);
    hash[0] = this.found[1];
    hash[1] = this.found[2];
  }
}
