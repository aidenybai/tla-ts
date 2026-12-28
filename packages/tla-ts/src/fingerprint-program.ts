import { HashPlanKind } from "./rule-plans";
import { hashRun, hashZeros } from "./rule-hash";
import { countBits, type HashNode, type HashStep, type StateHasher } from "./state-fingerprint";
import { ATOM_BASE, type Plain } from "./typed-tier-runtime";

const HIGH = 1;
const LOW = 0;
const FIRST_INTEGER = -16;
const INTEGER_COUNT = 128;
const MAXIMUM_ENTRIES = 1024;
const MAXIMUM_LENGTH = 64;
const MAXIMUM_MASK = 256;
const MAXIMUM_WORDS = 1 << 17;
const MAXIMUM_PARTS = 256;
const MAXIMUM_RUNS = 32;
const RUN_SIZE = 4096;
const BIT_COUNT = 64;

/** The number of bytes that a value adds to a fingerprint, and what they add as a high and a low word. */
type Extension = [length: number, high: number, low: number];

const LeafKind = { Scalar: 0, Bits: 1, Length: 2, Joined: 3 } as const;
const LEAF_STRIDE = 8;

const PartKind = { Fixed: 0, Varying: 1, Value: 2, Items: 3, List: 4 } as const;
const PART_STRIDE = 9;

/** Where a value is, and how it selects one of its extensions. */
interface Leaf {
  kind: number;
  holder: number;
  item: number;
  first: number;
  count: number;
  textCount: number;
}

type Piece =
  | { kind: "entries"; entries: Extension[]; leaf: Leaf | undefined; node: HashNode | undefined }
  | { kind: "value" | "items"; node: HashNode; holder: number; item: number };

type Entries = Extract<Piece, { kind: "entries" }>;

const isFixed = (piece: Entries) =>
  piece.entries.every((entry) => entry[0] === piece.entries[0][0]);

/** Moves extensions past the bytes that follow them. The hash is linear, so 64 bits describe a move. */
class Mover {
  readonly bits: Int32Array;
  readonly slices: Int32Array;
  readonly words: Int32Array;

  constructor(slices: Int32Array) {
    this.bits = new Int32Array(2 * BIT_COUNT);
    for (let bit = 0; bit < BIT_COUNT; bit++) {
      this.bits[2 * bit + (bit < 32 ? LOW : HIGH)] = 1 << (bit & 31);
    }
    this.slices = slices;
    this.words = new Int32Array(2);
  }

  advance(length: number) {
    for (let bit = 0; bit < BIT_COUNT && length > 0; bit++) {
      const words = this.bits.subarray(2 * bit, 2 * bit + 2);
      hashZeros(words, HIGH, LOW, this.slices, length);
    }
  }

  move(entry: Extension): Extension {
    let high = 0;
    let low = 0;
    for (let bit = 0; bit < BIT_COUNT; bit++) {
      if ((((bit < 32 ? entry[2] : entry[1]) >>> (bit & 31)) & 1) === 0) continue;
      high ^= this.bits[2 * bit + HIGH];
      low ^= this.bits[2 * bit + LOW];
    }
    return [entry[0], high, low];
  }

  addRun(runs: number[]) {
    const start = runs.length;
    for (let entry = 0; entry < RUN_SIZE; entry++) runs.push(0);
    for (let position = 0; position < 8; position++) {
      for (let byte = 1; byte < 256; byte++) {
        const entry = start | (position << 8) | byte;
        const rest = start | (position << 8) | (byte & (byte - 1));
        const bit = 2 * (8 * position + 31 - Math.clz32(byte & -byte));
        runs[entry] = runs[rest] ^ this.bits[bit + LOW];
        runs[entry | 2048] = runs[rest | 2048] ^ this.bits[bit + HIGH];
      }
    }
    return start;
  }
}

class ProgramBuilder {
  readonly hasher: StateHasher;
  readonly state: Plain[];
  readonly parents: number[];
  readonly holderItems: number[];
  readonly parts: number[];
  readonly leaves: number[];
  readonly words: number[];
  readonly runs: number[];
  readonly runStarts: Map<number, number>;
  readonly nodes: HashNode[];
  isSupported: boolean;

  constructor(hasher: StateHasher, state: Plain[]) {
    this.hasher = hasher;
    this.state = state;
    this.parents = [-1];
    this.holderItems = [0];
    this.parts = [];
    this.leaves = [];
    this.words = [];
    this.runs = [];
    this.runStarts = new Map();
    this.nodes = [];
    this.isSupported = true;
  }

  getHolder(parent: number, item: number) {
    for (let holder = 1; holder < this.parents.length; holder++) {
      if (this.parents[holder] === parent && this.holderItems[holder] === item) return holder;
    }
    this.parents.push(parent);
    this.holderItems.push(item);
    return this.parents.length - 1;
  }

  getSample(holder: number, item: number): Plain | undefined {
    const items =
      holder === 0 ? this.state : this.getSample(this.parents[holder], this.holderItems[holder]);
    return Array.isArray(items) ? items[item] : undefined;
  }

  measure(add: (hasher: StateHasher) => void): [number, number] {
    const words = this.hasher.words;
    words[HIGH] = 0;
    words[LOW] = 0;
    add(this.hasher);
    return [words[HIGH], words[LOW]];
  }

  getIntegers(): Extension[] {
    return Array.from({ length: INTEGER_COUNT }, (_entry, place) => [
      5,
      ...this.measure((hasher) => hasher.addInteger(place + FIRST_INTEGER)),
    ]);
  }

  getTexts(table: Int32Array, first = 0, count = table.length / 3): Extension[] {
    return Array.from({ length: count }, (_entry, place) => [
      table[(first + place) * 3],
      table[(first + place) * 3 + 1],
      table[(first + place) * 3 + 2],
    ]);
  }

  flatten(node: HashNode, holder: number, item: number): Piece[] {
    const leaf = { kind: LeafKind.Scalar, holder, item, first: 0, count: 0, textCount: 0 };
    const getEntries = (entries: Extension[], details: Partial<Leaf>): Piece[] => [
      { kind: "entries", entries, leaf: { ...leaf, ...details }, node },
    ];
    const getConstant = (first: number): Piece[] =>
      node.table[first * 3] === 0
        ? []
        : [
            {
              kind: "entries",
              entries: this.getTexts(node.table, first, 1),
              leaf: undefined,
              node: undefined,
            },
          ];
    const texts = node.table.length / 3;
    const isSmall = texts <= MAXIMUM_ENTRIES;
    const getGroups = (pieces: Piece[]): Piece[] =>
      pieces.every((piece) => piece.kind === "entries" && isFixed(piece))
        ? pieces
        : [{ kind: "value", node, holder, item }];
    switch (node.kind) {
      case HashPlanKind.Entry:
        if (!isSmall) break;
        return getEntries(this.getTexts(node.table), { count: texts });
      case HashPlanKind.Integer:
        return getEntries(this.getIntegers(), { first: FIRST_INTEGER, count: INTEGER_COUNT });
      case HashPlanKind.Mixed: {
        if (!isSmall) break;
        const entries = [...this.getIntegers(), ...this.getTexts(node.table)];
        return getEntries(entries, {
          first: FIRST_INTEGER,
          count: INTEGER_COUNT,
          textCount: texts,
        });
      }
      case HashPlanKind.Integers: {
        const sample = this.getSample(holder, item);
        if (typeof sample !== "number" || sample < 0 || sample >= MAXIMUM_MASK) break;
        const entries = Array.from({ length: MAXIMUM_MASK }, (_entry, mask): Extension => [
          5 + 5 * countBits(mask),
          ...this.measure((hasher) => hasher.add(node, mask)),
        ]);
        return getEntries(entries, { count: MAXIMUM_MASK });
      }
      case HashPlanKind.Constant:
        return getConstant(0);
      case HashPlanKind.Packed: {
        const groups = node.layout;
        const pieces: Piece[] = [];
        for (let group = 0; group < groups.length; group += 3) {
          const mask = groups[group + 1];
          if (mask >= MAXIMUM_ENTRIES) return [{ kind: "value", node, holder, item }];
          pieces.push(
            ...getEntries(this.getTexts(node.table, groups[group + 2], mask + 1), {
              kind: LeafKind.Bits,
              first: groups[group],
              count: mask,
            }),
          );
        }
        return getGroups(pieces);
      }
      case HashPlanKind.JoinedBits: {
        const groups = node.layout;
        const bits = groups[0];
        const pieces: Piece[] = [];
        for (let group = 1, first = 0; group < groups.length; first = groups[group], group += 2) {
          const width = bits * (groups[group] - first);
          if (2 ** width > MAXIMUM_ENTRIES) return [{ kind: "value", node, holder, item }];
          const entries = Array.from({ length: 2 ** width }, (_entry, word) => {
            let entry = groups[group + 1];
            let place = 0;
            for (let shift = 0; shift < width; shift += bits) {
              const digit = (word >>> shift) & ((1 << bits) - 1);
              if (digit >= node.base) return undefined;
              place = place * node.base + digit;
            }
            entry += place;
            return this.getTexts(node.table, entry, 1)[0];
          });
          const known = entries.find((entry) => entry !== undefined);
          if (known === undefined) break;
          pieces.push(
            ...getEntries(
              entries.map((entry) => entry ?? [known[0], 0, 0]),
              { kind: LeafKind.Bits, first: bits * first, count: 2 ** width - 1 },
            ),
          );
        }
        return getGroups(pieces);
      }
      case HashPlanKind.Joined: {
        const groups = node.layout;
        const inner = this.getHolder(holder, item);
        const pieces: Piece[] = [];
        for (let group = 1, first = 0; group < groups.length; first = groups[group], group += 2) {
          const count = node.base ** (groups[group] - first);
          if (count > MAXIMUM_ENTRIES) return [{ kind: "value", node, holder, item }];
          pieces.push(
            ...getEntries(this.getTexts(node.table, groups[group + 1], count), {
              kind: LeafKind.Joined,
              holder: inner,
              item: first,
              first: groups[group],
              count: node.base,
            }),
          );
        }
        return getGroups(pieces);
      }
      case HashPlanKind.Fields: {
        const inner = this.getHolder(holder, item);
        return node.items.flatMap((field, index) => [
          ...getConstant(index),
          ...this.flatten(field, inner, node.layout[index]),
        ]);
      }
      case HashPlanKind.Function: {
        if (texts > MAXIMUM_PARTS) break;
        const inner = this.getHolder(holder, item);
        const pieces: Piece[] = [];
        for (let index = 0; index < texts; index++) {
          pieces.push(...getConstant(index), ...this.flatten(node.items[0], inner, index));
          if (pieces.length > MAXIMUM_PARTS) return [{ kind: "value", node, holder, item }];
        }
        return pieces;
      }
      case HashPlanKind.Sequence:
      case HashPlanKind.Set: {
        const entries = Array.from({ length: MAXIMUM_LENGTH }, (_entry, length): Extension => [
          5,
          ...this.measure((hasher) => hasher.addLength(node.kind, length)),
        ]);
        return [
          ...getEntries(entries, { kind: LeafKind.Length, count: MAXIMUM_LENGTH }),
          { kind: "items", node, holder, item },
        ];
      }
    }
    return [{ kind: "value", node, holder, item }];
  }

  getRun(length: number, mover?: Mover) {
    const known = this.runStarts.get(length);
    if (known !== undefined) return known;
    const moves = mover ?? new Mover(this.hasher.slices);
    if (mover === undefined) moves.advance(length);
    const start = moves.addRun(this.runs);
    this.runStarts.set(length, start);
    if (this.runStarts.size > MAXIMUM_RUNS) this.isSupported = false;
    return start;
  }

  addLeaf(leaf: Leaf, start: number, textStart: number) {
    const { kind, holder, item, first, count, textCount } = leaf;
    this.leaves.push(kind, holder, item, first, count, start, textStart, textCount);
  }

  addPart(...words: number[]) {
    for (let index = 0; index < PART_STRIDE; index++) this.parts.push(words[index] ?? 0);
    if (this.parts.length > MAXIMUM_PARTS * PART_STRIDE) this.isSupported = false;
  }

  /** Writes leaves whose lengths are known, and returns their run, constant words and leaves. */
  addFixed(pieces: Entries[], lead: number) {
    const mover = new Mover(this.hasher.slices);
    const firstLeaf = this.leaves.length;
    let length = lead;
    let high = 0;
    let low = 0;
    for (let index = pieces.length - 1; index >= 0; index--) {
      const { entries, leaf } = pieces[index];
      const start = this.words.length;
      for (const entry of entries) {
        const moved = mover.move(entry);
        if (leaf === undefined) {
          high ^= moved[1];
          low ^= moved[2];
        } else {
          this.words.push(moved[1], moved[2]);
        }
      }
      if (leaf !== undefined) this.addLeaf(leaf, start, start + 2 * leaf.count);
      length += entries[0][0];
      mover.advance(entries[0][0]);
    }
    const endLeaf = this.leaves.length;
    const leadStart = this.words.length;
    for (let index = 0; lead > 0 && index < MAXIMUM_LENGTH; index++) {
      const words = this.measure((hasher) => hasher.addInteger(index + 1));
      const moved = mover.move([lead, ...words]);
      this.words.push(moved[1], moved[2]);
    }
    mover.advance(lead);
    return [this.getRun(length, mover), high, low, firstLeaf, endLeaf, lead > 0 ? leadStart : -1];
  }

  hasRuns(pieces: Entries[], piece: Entries) {
    const lead = pieces.reduce((length, { entries }) => length + entries[0][0], 0);
    const lengths = new Set([
      ...this.runStarts.keys(),
      ...piece.entries.map((entry) => lead + entry[0]),
    ]);
    return lengths.size <= MAXIMUM_RUNS / 2;
  }

  addVarying(pieces: Entries[], piece: Entries) {
    if (piece.leaf === undefined) return;
    const start = this.words.length;
    for (const entry of piece.entries) {
      const [length, high, low] = [...pieces, { entries: [entry] }].reduce<Extension>(
        (joined, { entries }) => {
          const words = this.hasher.words;
          words[HIGH] = joined[1];
          words[LOW] = joined[2];
          hashZeros(words, HIGH, LOW, this.hasher.slices, entries[0][0]);
          return [
            joined[0] + entries[0][0],
            words[HIGH] ^ entries[0][1],
            words[LOW] ^ entries[0][2],
          ];
        },
        [0, 0, 0],
      );
      this.words.push(this.getRun(length), high, low);
    }
    this.addPart(PartKind.Varying, this.leaves.length, start);
    this.addLeaf(piece.leaf, 0, piece.leaf.count);
  }

  addItems(piece: Exclude<Piece, Entries>) {
    const { node, holder, item } = piece;
    const element = node.items[0];
    const isRecord = element.kind === HashPlanKind.Fields;
    const items = this.getHolder(holder, item);
    const count = this.parents.length;
    const pieces = this.flatten(element, items, -1);
    const slot = isRecord ? this.getHolder(items, -1) : -1;
    const fixed = pieces.filter((inner) => inner.kind === "entries");
    const isSimple =
      fixed.length === pieces.length &&
      fixed.every(isFixed) &&
      fixed.every((inner) => inner.leaf === undefined || inner.leaf.kind <= LeafKind.Bits) &&
      this.parents.length === count + (isRecord ? 1 : 0);
    if (isSimple) {
      const lead = node.kind === HashPlanKind.Sequence ? 5 : 0;
      this.addPart(PartKind.List, items, slot, ...this.addFixed(fixed, lead));
      return;
    }
    this.parents.length = count;
    this.holderItems.length = count;
    this.addPart(PartKind.Items, this.nodes.length, holder, item);
    this.nodes.push(node);
  }

  addPieces(pieces: Piece[]) {
    let pending: Entries[] = [];
    const flush = () => {
      if (pending.length > 0) this.addPart(PartKind.Fixed, ...this.addFixed(pending, 0));
      pending = [];
    };
    for (const piece of pieces) {
      if (piece.kind === "entries") {
        if (isFixed(piece)) {
          pending.push(piece);
          continue;
        }
        if (pending.some((earlier) => earlier.leaf !== undefined)) flush();
        if (piece.node !== undefined && !this.hasRuns(pending, piece)) {
          flush();
          this.addPart(
            PartKind.Value,
            this.nodes.length,
            piece.leaf?.holder ?? 0,
            piece.leaf?.item ?? 0,
          );
          this.nodes.push(piece.node);
          continue;
        }
        this.addVarying(pending, piece);
        pending = [];
        continue;
      }
      flush();
      if (piece.kind === "items") {
        this.addItems(piece);
        continue;
      }
      this.addPart(PartKind.Value, this.nodes.length, piece.holder, piece.item);
      this.nodes.push(piece.node);
    }
    flush();
  }
}

/** Fingerprints a state with one move for each group of parts that has a known length. */
export class FingerprintProgram {
  readonly parts: Int32Array;
  readonly leaves: Int32Array;
  readonly words: Int32Array;
  readonly runs: Int32Array;
  readonly parents: Int32Array;
  readonly holderItems: Int32Array;
  readonly holders: Plain[][];
  readonly nodes: HashNode[];
  high: number;
  low: number;

  constructor(builder: ProgramBuilder) {
    this.parts = Int32Array.from(builder.parts);
    this.leaves = Int32Array.from(builder.leaves);
    this.words = Int32Array.from(builder.words);
    this.runs = Int32Array.from(builder.runs);
    this.parents = Int32Array.from(builder.parents);
    this.holderItems = Int32Array.from(builder.holderItems);
    this.holders = builder.parents.map(() => []);
    this.nodes = builder.nodes;
    this.high = 0;
    this.low = 0;
  }

  findEntry(leaf: number, index: number) {
    const leaves = this.leaves;
    const items = this.holders[leaves[leaf + 1]];
    const count = leaves[leaf + 4] | 0;
    if (leaves[leaf] === LeafKind.Joined) {
      const end = leaves[leaf + 3] | 0;
      let entry = 0;
      for (let position = leaves[leaf + 2] | 0; position < end; position++) {
        const item = items[position];
        const digit = typeof item === "number" ? item : item === true ? 1 : 0;
        if (digit < 0 || digit >= count) return -1;
        entry = Math.imul(entry, count) + digit;
      }
      return entry;
    }
    const position = leaves[leaf + 2] | 0;
    const value = items[position < 0 ? index : position];
    if (leaves[leaf] === LeafKind.Length) {
      return Array.isArray(value) && value.length < count ? value.length : -1;
    }
    if (typeof value === "boolean") return value ? 1 : 0;
    if (typeof value !== "number") return -1;
    if (leaves[leaf] === LeafKind.Bits) return (value >>> leaves[leaf + 3]) & count;
    if (value >= ATOM_BASE) {
      return value - ATOM_BASE < leaves[leaf + 7] ? count + value - ATOM_BASE : -1;
    }
    const place = value - leaves[leaf + 3];
    return place >= 0 && place < count ? place : -1;
  }

  /** Adds up the words of leaves, or returns false for a value that has none. */
  gather(firstHigh: number, firstLow: number, firstLeaf: number, endLeaf: number, index: number) {
    const leaves = this.leaves;
    const words = this.words;
    const holders = this.holders;
    let high = firstHigh;
    let low = firstLow;
    for (let leaf = firstLeaf; leaf < endLeaf; leaf = (leaf + LEAF_STRIDE) | 0) {
      const kind = leaves[leaf] | 0;
      const position = leaves[leaf + 2] | 0;
      const value = holders[leaves[leaf + 1] | 0][position < 0 ? index : position];
      let entry = -1;
      if (typeof value === "number" && kind <= LeafKind.Bits) {
        const word = value | 0;
        const first = leaves[leaf + 3] | 0;
        const count = leaves[leaf + 4] | 0;
        if (kind === LeafKind.Bits) {
          entry = (word >>> first) & count;
        } else if (word < ATOM_BASE) {
          entry = (word - first) | 0;
          if (entry >= count) return false;
        } else {
          entry = (word - ATOM_BASE) | 0;
          if (entry >= (leaves[leaf + 7] | 0)) return false;
          entry = (entry + count) | 0;
        }
      } else {
        entry = this.findEntry(leaf, index);
      }
      if (entry < 0) return false;
      const place = ((leaves[leaf + 5] | 0) + (entry << 1)) | 0;
      high ^= words[place];
      low ^= words[place + 1];
    }
    this.high = high;
    this.low = low;
    return true;
  }

  addList(registers: Int32Array, part: number) {
    const parts = this.parts;
    const items = this.holders[parts[part + 1]];
    const slot = parts[part + 2] | 0;
    const run = parts[part + 3] | 0;
    const constantHigh = parts[part + 4] | 0;
    const constantLow = parts[part + 5] | 0;
    const firstLeaf = parts[part + 6] | 0;
    const endLeaf = parts[part + 7] | 0;
    const lead = parts[part + 8] | 0;
    const length = items.length;
    for (let index = 0; index < length; index++) {
      if (slot >= 0) {
        const item = items[index];
        if (!Array.isArray(item)) return false;
        this.holders[slot] = item;
      }
      if (!this.gather(constantHigh, constantLow, firstLeaf, endLeaf, index)) return false;
      hashRun(registers, HIGH, LOW, this.runs, run);
      registers[HIGH] ^= this.high;
      registers[LOW] ^= this.low;
      if (lead < 0) continue;
      registers[HIGH] ^= this.words[lead + 2 * index];
      registers[LOW] ^= this.words[lead + 2 * index + 1];
    }
    return true;
  }

  /** Returns false for a state that has a value outside the tables. */
  run(hasher: StateHasher, state: Plain[]) {
    const parts = this.parts;
    const holders = this.holders;
    const parents = this.parents;
    const registers = hasher.words;
    holders[0] = state;
    for (let holder = 1; holder < parents.length; holder++) {
      const item = this.holderItems[holder] | 0;
      if (item < 0) continue;
      const value = holders[parents[holder]][item];
      if (!Array.isArray(value)) return false;
      holders[holder] = value;
    }
    registers[HIGH] = 0;
    registers[LOW] = 0;
    const length = parts.length;
    for (let part = 0; part < length; part += PART_STRIDE) {
      const kind = parts[part] | 0;
      if (kind === PartKind.Fixed) {
        const high = parts[part + 2] | 0;
        const low = parts[part + 3] | 0;
        if (!this.gather(high, low, parts[part + 4] | 0, parts[part + 5] | 0, 0)) return false;
        if (part > 0) hashRun(registers, HIGH, LOW, this.runs, parts[part + 1] | 0);
        registers[HIGH] ^= this.high;
        registers[LOW] ^= this.low;
      } else if (kind === PartKind.Varying) {
        const entry = this.findEntry(parts[part + 1] | 0, 0);
        if (entry < 0) return false;
        const place = ((parts[part + 2] | 0) + Math.imul(entry, 3)) | 0;
        if (part > 0) hashRun(registers, HIGH, LOW, this.runs, this.words[place] | 0);
        registers[HIGH] ^= this.words[place + 1];
        registers[LOW] ^= this.words[place + 2];
      } else if (kind === PartKind.List) {
        if (!this.addList(registers, part)) return false;
      } else {
        const node = this.nodes[parts[part + 1]];
        const value = holders[parts[part + 2]][parts[part + 3]];
        if (kind === PartKind.Items) hasher.addItems(node, value);
        else hasher.add(node, value);
      }
    }
    return true;
  }
}

export const createFingerprintProgram = (
  hasher: StateHasher,
  steps: HashStep[],
  plans: (HashNode | undefined)[],
  state: Plain[],
) => {
  const builder = new ProgramBuilder(hasher, state);
  const pieces: Piece[] = [];
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    if (step.isStart !== (index === 0)) return undefined;
    const [start] = builder.getTexts(step.table, 0, 1);
    pieces.push({ kind: "entries", entries: [start], leaf: undefined, node: undefined });
    for (let term = 0; term < step.terms.length; term += 4) {
      const [variable, shift, mask, first] = step.terms.subarray(term, term + 4);
      if (mask >= MAXIMUM_ENTRIES) return undefined;
      const entries = Array.from({ length: mask + 1 }, (_entry, place): Extension => [
        0,
        step.termTable[first + 2 * place],
        step.termTable[first + 2 * place + 1],
      ]);
      const leaf = { holder: 0, item: variable, first: shift, count: mask, textCount: 0 };
      pieces.push({
        kind: "entries",
        entries,
        leaf: { ...leaf, kind: LeafKind.Bits },
        node: undefined,
      });
    }
    const plan = plans[index];
    if (plan !== undefined) pieces.push(...builder.flatten(plan, 0, step.variable));
  }
  builder.addPieces(pieces);
  return builder.isSupported && builder.words.length <= MAXIMUM_WORDS
    ? new FingerprintProgram(builder)
    : undefined;
};
