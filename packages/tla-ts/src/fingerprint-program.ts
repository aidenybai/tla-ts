import { HashPlanKind } from "./rule-plans";
import { hashRun, hashZeros } from "./rule-hash";
import type { HashNode, HashStep, StateHasher } from "./state-hasher";
import { ATOM_BASE, countBits, type Plain } from "./typed-tier-runtime";

const HIGH = 1;
const LOW = 0;
const FIRST_INTEGER = -16;
const INTEGER_COUNT = 128;
const MAXIMUM_ENTRIES = 1024;
const MAXIMUM_LENGTH = 64;
const MAXIMUM_MASK = 256;
const MAXIMUM_WORDS = 1 << 17;
const MAXIMUM_PARTS = 256;
const MAXIMUM_RUNS = 48;
const MAXIMUM_VARYING_RUNS = 16;
const GROUP_LISTS = 3;
const GROUP_ITEMS = 8;
const GROUP_LENGTHS = GROUP_ITEMS + 1;
const SEGMENT_STRIDE = 3;
const RUN_SIZE = 4096;
const BIT_COUNT = 64;

type Extension = [length: number, high: number, low: number];

const LeafKind = { Scalar: 0, Bits: 1, Length: 2, Joined: 3 } as const;
const LEAF_STRIDE = 8;

const PartKind = { Fixed: 0, Varying: 1, Value: 2, Items: 3, List: 4, Group: 5 } as const;
const PART_STRIDE = 9;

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

type ItemsPiece = Exclude<Piece, Entries>;

interface GroupedList {
  header: Entries[];
  piece: ItemsPiece;
}

interface ElementTable {
  start: number;
  stride: number;
  /** The hash of the constant parts of an item, for each number of items that follow it. */
  constants: Extension[];
  /** The hash of the index of an item, for each index and number of items that follow it. */
  leads: Extension[][];
}

const getSize = (pieces: Entries[]) =>
  pieces.reduce((length, piece) => length + piece.entries[0][0], 0);

const isFixed = (piece: Entries) =>
  piece.entries.every((entry) => entry[0] === piece.entries[0][0]);

const isConstant = (piece: Piece) =>
  piece.kind === "entries" && piece.leaf === undefined && isFixed(piece);

class Mover {
  readonly bits: Int32Array;
  readonly slices: Int32Array;

  constructor(slices: Int32Array) {
    this.bits = new Int32Array(2 * BIT_COUNT);
    for (let bit = 0; bit < BIT_COUNT; bit++) {
      this.bits[2 * bit + (bit < 32 ? LOW : HIGH)] = 1 << (bit & 31);
    }
    this.slices = slices;
  }

  advance(length: number) {
    for (let bit = 0; bit < BIT_COUNT && length > 0; bit++) {
      hashZeros(this.bits, 2 * bit + HIGH, 2 * bit + LOW, this.slices, length);
    }
  }

  move(entry: Extension): Extension {
    const bits = this.bits;
    const entryHigh = entry[1] | 0;
    const entryLow = entry[2] | 0;
    let high = 0;
    let low = 0;
    for (let bit = 0; bit < 32; bit++) {
      const lowMask = -((entryLow >>> bit) & 1);
      const highMask = -((entryHigh >>> bit) & 1);
      const lowPlace = 2 * bit;
      const highPlace = lowPlace + 64;
      high ^= (bits[lowPlace + HIGH] & lowMask) ^ (bits[highPlace + HIGH] & highMask);
      low ^= (bits[lowPlace + LOW] & lowMask) ^ (bits[highPlace + LOW] & highMask);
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
  readonly elementTables: Map<HashNode, Map<number, ElementTable>>;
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
    this.elementTables = new Map();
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
    this.leaves.push(leaf.kind, leaf.holder, leaf.item, leaf.first, leaf.count);
    this.leaves.push(start, textStart, leaf.textCount);
  }

  addPart(...words: number[]) {
    for (let index = 0; index < PART_STRIDE; index++) this.parts.push(words[index] ?? 0);
    if (this.parts.length > MAXIMUM_PARTS * PART_STRIDE) this.isSupported = false;
  }

  addFixed(pieces: Entries[], lead: number) {
    const mover = new Mover(this.hasher.slices);
    const firstLeaf = this.leaves.length;
    let length = lead;
    let high = 0;
    let low = 0;
    for (let index = pieces.length - 1; index >= 0; index--) {
      const entries = pieces[index].entries;
      const leaf = pieces[index].leaf;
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
    const lead = pieces.reduce((length, earlier) => length + earlier.entries[0][0], 0);
    const lengths = new Set([
      ...this.runStarts.keys(),
      ...piece.entries.map((entry) => lead + entry[0]),
    ]);
    return lengths.size <= MAXIMUM_VARYING_RUNS;
  }

  addVarying(pieces: Entries[], piece: Entries) {
    if (piece.leaf === undefined) return;
    const start = this.words.length;
    for (const entry of piece.entries) {
      const [length, high, low] = [...pieces, { entries: [entry] }].reduce<Extension>(
        (joined, following) => {
          const entries = following.entries;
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

  getElement(piece: ItemsPiece) {
    const count = this.parents.length;
    const element = piece.node.items[0];
    const isRecord = element.kind === HashPlanKind.Fields;
    const items = this.getHolder(piece.holder, piece.item);
    const known = this.parents.length;
    const pieces = this.flatten(element, items, -1);
    const fixed = pieces.filter((inner) => inner.kind === "entries");
    const isSimple =
      fixed.length === pieces.length &&
      fixed.every(isFixed) &&
      fixed.every((inner) => inner.leaf === undefined || inner.leaf.kind <= LeafKind.Bits) &&
      this.parents.length === known + (isRecord ? 1 : 0);
    this.parents.length = count;
    this.holderItems.length = count;
    return isSimple ? { fixed, isRecord } : undefined;
  }

  getMover(distance: number) {
    const mover = new Mover(this.hasher.slices);
    mover.advance(distance);
    return mover;
  }

  getElementTable(node: HashNode, fixed: Entries[], lead: number, distance: number) {
    const tables = this.elementTables.get(node) ?? new Map<number, ElementTable>();
    this.elementTables.set(node, tables);
    const known = tables.get(distance);
    if (known !== undefined) return known;
    const size = getSize(fixed) + lead;
    const start = this.words.length;
    const constants: Extension[] = [];
    const leads: Extension[][] = Array.from({ length: GROUP_ITEMS }, () => []);
    for (let following = 0; following < GROUP_ITEMS; following++) {
      const mover = this.getMover(distance + following * size);
      let high = 0;
      let low = 0;
      for (let index = fixed.length - 1; index >= 0; index--) {
        const entries = fixed[index].entries;
        for (const entry of entries) {
          const moved = mover.move(entry);
          if (fixed[index].leaf === undefined) {
            high ^= moved[1];
            low ^= moved[2];
          } else {
            this.words.push(moved[1], moved[2]);
          }
        }
        mover.advance(entries[0][0]);
      }
      constants.push([0, high, low]);
      for (let index = 0; index < GROUP_ITEMS; index++) {
        const words = this.measure((hasher) => hasher.addInteger(index + 1));
        leads[index].push(lead > 0 ? mover.move([lead, ...words]) : [0, 0, 0]);
      }
    }
    const stride = (this.words.length - start) / GROUP_ITEMS;
    const table = { start, stride, constants, leads };
    tables.set(distance, table);
    return table;
  }

  addHeaders(header: Entries[], table: ElementTable, distance: number, size: number) {
    const start = this.words.length;
    for (let place = 0; place < 2 * GROUP_LENGTHS * GROUP_LENGTHS; place++) this.words.push(0);
    for (let total = 0; total < GROUP_LENGTHS; total++) {
      const mover = this.getMover(distance + total * size);
      const lengths = header[header.length - 1].entries.map((entry) => mover.move(entry));
      let high = 0;
      let low = 0;
      for (let index = header.length - 1; index > 0; index--) {
        mover.advance(header[index].entries[0][0]);
        const moved = mover.move(header[index - 1].entries[0]);
        high ^= moved[1];
        low ^= moved[2];
      }
      for (let length = 0; length <= total; length++) {
        const place = start + 2 * (length * GROUP_LENGTHS + total - length);
        let itemsHigh = high ^ lengths[length][1];
        let itemsLow = low ^ lengths[length][2];
        for (let index = 0; index < length; index++) {
          const following = total - 1 - index;
          itemsHigh ^= table.constants[following][1] ^ table.leads[index][following][1];
          itemsLow ^= table.constants[following][2] ^ table.leads[index][following][2];
        }
        this.words[place] = itemsHigh;
        this.words[place + 1] = itemsLow;
      }
    }
    return start;
  }

  addGroup(lists: GroupedList[]) {
    const node = lists[0].piece.node;
    const element = this.getElement(lists[0].piece);
    const isFirst = this.parts.length === 0;
    if (element === undefined) return -1;
    const fixed = element.fixed;
    const lead = node.kind === HashPlanKind.Sequence ? 5 : 0;
    const size = getSize(fixed) + lead;
    const headers = lists.reduce((length, list) => length + getSize(list.header), 0);
    const lengths = Array.from(
      { length: GROUP_LENGTHS },
      (_entry, total) => headers + total * size,
    );
    const added = lengths.filter((length) => !isFirst && !this.runStarts.has(length)).length;
    if (this.runStarts.size + added > MAXIMUM_RUNS / 2) return -1;
    const firstLeaf = this.leaves.length;
    let offset = 0;
    for (let index = fixed.length - 1; index >= 0; index--) {
      const leaf = fixed[index].leaf;
      if (leaf === undefined) continue;
      this.addLeaf(leaf, offset, offset + 2 * leaf.count);
      offset += 2 * fixed[index].entries.length;
    }
    const endLeaf = this.leaves.length;
    const segments: number[] = [];
    let distance = 0;
    let stride = 0;
    for (let index = lists.length - 1; index >= 0; index--) {
      const list = lists[index];
      const table = this.getElementTable(node, fixed, lead, distance);
      const header = this.addHeaders(list.header, table, distance, size);
      segments.push(this.getHolder(list.piece.holder, list.piece.item), table.start, header);
      stride = table.stride;
      distance += getSize(list.header);
    }
    const first = this.words.length;
    for (const word of segments) this.words.push(word);
    for (const length of lengths) this.words.push(isFirst ? -1 : this.getRun(length));
    const part = this.parts.length;
    this.addPart(PartKind.Group, first, lists.length, firstLeaf, endLeaf, stride);
    return part;
  }

  addItems(piece: ItemsPiece) {
    const node = piece.node;
    const element = this.getElement(piece);
    if (element === undefined) {
      this.addPart(PartKind.Items, this.nodes.length, piece.holder, piece.item);
      this.nodes.push(node);
      return;
    }
    const items = this.getHolder(piece.holder, piece.item);
    const slot = element.isRecord ? this.getHolder(items, -1) : -1;
    const lead = node.kind === HashPlanKind.Sequence ? 5 : 0;
    this.addPart(PartKind.List, items, slot, ...this.addFixed(element.fixed, lead));
  }

  isGroupable(header: Entries[], piece: Piece): piece is ItemsPiece {
    const leaf = header[header.length - 1]?.leaf;
    return (
      piece.kind === "items" &&
      leaf?.kind === LeafKind.Length &&
      leaf.holder === piece.holder &&
      leaf.item === piece.item &&
      header.every((earlier, index) => index === header.length - 1 || earlier.leaf === undefined)
    );
  }

  getLists(pieces: Piece[], first: number) {
    const lists: GroupedList[] = [];
    let header: Entries[] = [];
    for (let index = first; index < pieces.length && lists.length < GROUP_LISTS; index++) {
      const piece = pieces[index];
      if (piece.kind === "entries") {
        if (!isFixed(piece)) break;
        header.push(piece);
        continue;
      }
      if (!this.isGroupable(header, piece)) break;
      if (lists.length > 0 && lists[0].piece.node !== piece.node) break;
      lists.push({ header, piece });
      header = [];
    }
    return lists;
  }

  addPieces(pieces: Piece[]) {
    const groups: { part: number; end: number }[] = [];
    let start = 0;
    for (let index = 0; index < pieces.length; index++) {
      if (index > start && isConstant(pieces[index - 1])) continue;
      const lists = this.getLists(pieces, index);
      if (lists.length === 0) continue;
      const end = index + lists.reduce((count, list) => count + list.header.length + 1, 0);
      this.addSeparately(pieces.slice(start, index));
      const part = this.addGroup(lists);
      this.addSeparately(pieces.slice(index, end));
      if (part >= 0) groups.push({ part, end: this.parts.length });
      start = end;
      index = end - 1;
    }
    this.addSeparately(pieces.slice(start));
    for (const group of groups) this.parts[group.part + 6] = group.end;
  }

  addSeparately(pieces: Piece[]) {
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

const HOLDER_BITS = 31;

const getHolderBit = (holder: number) => 1 << Math.min(holder, HOLDER_BITS);

const getPartHolders = (builder: ProgramBuilder, part: number) => {
  const parts = builder.parts;
  const kind = parts[part];
  const isGroup = kind === PartKind.Group;
  if (kind !== PartKind.Fixed && !isGroup) return -1;
  let holders = 0;
  if (isGroup) {
    const first = parts[part + 1];
    const end = first + parts[part + 2] * SEGMENT_STRIDE;
    for (let segment = first; segment < end; segment += SEGMENT_STRIDE) {
      holders |= getHolderBit(builder.words[segment]);
    }
    return holders;
  }
  for (let leaf = parts[part + 4]; leaf < parts[part + 5]; leaf += LEAF_STRIDE) {
    holders |= getHolderBit(builder.leaves[leaf + 1]);
  }
  return holders;
};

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
  readonly partHolders: Int32Array;
  readonly known: Int32Array;
  /** The last item at each place of a group, counted from the end, and the segment and the words that it added. */
  readonly groupItems: Plain[];
  readonly groupWords: Int32Array;
  isKnown: boolean;
  high: number;
  low: number;
  following: number;

  constructor(builder: ProgramBuilder) {
    this.parts = Int32Array.from(builder.parts);
    this.leaves = Int32Array.from(builder.leaves);
    this.words = Int32Array.from(builder.words);
    this.runs = Int32Array.from(builder.runs);
    this.parents = Int32Array.from(builder.parents);
    this.holderItems = Int32Array.from(builder.holderItems);
    this.holders = builder.parents.map(() => []);
    this.nodes = builder.nodes;
    this.partHolders = Int32Array.from({ length: builder.parts.length }, (_word, part) =>
      part % PART_STRIDE === 0 ? getPartHolders(builder, part) : 0,
    );
    for (let part = 0; part < this.parts.length; part += PART_STRIDE) {
      if (this.parts[part] !== PartKind.Group) continue;
      this.partHolders.fill(-1, part + PART_STRIDE, this.parts[part + 6]);
    }
    this.known = new Int32Array(builder.parts.length);
    this.groupItems = Array.from({ length: GROUP_ITEMS }, () => 0);
    this.groupWords = new Int32Array(GROUP_ITEMS * 3);
    this.isKnown = false;
    this.high = 0;
    this.low = 0;
    this.following = 0;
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
        } else if (value < ATOM_BASE) {
          entry = (word - first) | 0;
          if (entry >= count) return false;
        } else {
          entry = (value - ATOM_BASE) | 0;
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

  gatherGroup(part: number) {
    const parts = this.parts;
    const leaves = this.leaves;
    const words = this.words;
    const first = parts[part + 1] | 0;
    const end = (first + Math.imul(parts[part + 2], SEGMENT_STRIDE)) | 0;
    const firstLeaf = parts[part + 3] | 0;
    const endLeaf = parts[part + 4] | 0;
    const stride = parts[part + 5] | 0;
    const groupItems = this.groupItems;
    const groupWords = this.groupWords;
    let high = 0;
    let low = 0;
    let following = 0;
    for (let segment = first; segment < end; segment = (segment + SEGMENT_STRIDE) | 0) {
      const items = this.holders[words[segment]];
      const length = items.length;
      if (following + length > GROUP_ITEMS) return false;
      const header =
        (words[segment + 2] + ((Math.imul(length, GROUP_LENGTHS) + following) << 1)) | 0;
      high ^= words[header];
      low ^= words[header + 1];
      let table = (words[segment + 1] + Math.imul(following, stride)) | 0;
      for (let index = length - 1; index >= 0; index--) {
        const item = items[index];
        const place = (following + length - 1 - index) | 0;
        const kept = Math.imul(place, 3);
        const fields = Array.isArray(item) ? item : undefined;
        if (
          fields !== undefined &&
          groupItems[place] === item &&
          (groupWords[kept] | 0) === segment
        ) {
          high ^= groupWords[kept + 1];
          low ^= groupWords[kept + 2];
          table = (table + stride) | 0;
          continue;
        }
        const earlierHigh = high;
        const earlierLow = low;
        for (let leaf = firstLeaf; leaf < endLeaf; leaf = (leaf + LEAF_STRIDE) | 0) {
          const position = leaves[leaf + 2] | 0;
          const value = position < 0 ? item : fields === undefined ? undefined : fields[position];
          const count = leaves[leaf + 4] | 0;
          let entry = 0;
          if (typeof value === "number") {
            const word = value | 0;
            if (leaves[leaf] === LeafKind.Bits) {
              entry = (word >>> leaves[leaf + 3]) & count;
            } else if (value < ATOM_BASE) {
              entry = (word - leaves[leaf + 3]) | 0;
              if (entry < 0 || entry >= count) return false;
            } else {
              entry = (value - ATOM_BASE) | 0;
              if (entry >= (leaves[leaf + 7] | 0)) return false;
              entry = (entry + count) | 0;
            }
          } else {
            if (typeof value !== "boolean" || leaves[leaf] === LeafKind.Bits) return false;
            entry = value ? 1 : 0;
            if (entry >= count) return false;
          }
          const slot = (table + (leaves[leaf + 5] | 0) + (entry << 1)) | 0;
          high ^= words[slot];
          low ^= words[slot + 1];
        }
        if (fields !== undefined) {
          groupItems[place] = fields;
          groupWords[kept] = segment;
          groupWords[kept + 1] = high ^ earlierHigh;
          groupWords[kept + 2] = low ^ earlierLow;
        }
        table = (table + stride) | 0;
      }
      following = (following + length) | 0;
    }
    this.high = high;
    this.low = low;
    this.following = words[end + following] | 0;
    return true;
  }

  find(part: number, isGroup: boolean, changed: number) {
    const parts = this.parts;
    const known = this.known;
    if (known[part] === 1 && (this.partHolders[part] & changed) === 0) {
      this.high = known[part + 1] | 0;
      this.low = known[part + 2] | 0;
      this.following = known[part + 3] | 0;
      return true;
    }
    known[part] = 0;
    if (isGroup) {
      if (!this.gatherGroup(part)) return false;
    } else {
      const high = parts[part + 2] | 0;
      const low = parts[part + 3] | 0;
      if (!this.gather(high, low, parts[part + 4] | 0, parts[part + 5] | 0, 0)) return false;
      this.following = parts[part + 1] | 0;
    }
    known[part] = 1;
    known[part + 1] = this.high;
    known[part + 2] = this.low;
    known[part + 3] = this.following;
    return true;
  }

  add(registers: Int32Array, part: number) {
    if (part > 0) hashRun(registers, HIGH, LOW, this.runs, this.following);
    registers[HIGH] ^= this.high;
    registers[LOW] ^= this.low;
  }

  run(hasher: StateHasher, state: Plain[]) {
    const parts = this.parts;
    const holders = this.holders;
    const parents = this.parents;
    const registers = hasher.words;
    let changed = this.isKnown ? 1 : -1;
    this.isKnown = false;
    holders[0] = state;
    for (let holder = 1; holder < parents.length; holder++) {
      const item = this.holderItems[holder] | 0;
      if (item < 0) continue;
      const value = holders[parents[holder]][item];
      if (!Array.isArray(value)) return false;
      if (value === holders[holder]) continue;
      holders[holder] = value;
      changed |= getHolderBit(holder);
    }
    registers[HIGH] = 0;
    registers[LOW] = 0;
    const length = parts.length;
    for (let part = 0; part < length; part += PART_STRIDE) {
      const kind = parts[part] | 0;
      if (kind === PartKind.Fixed) {
        if (!this.find(part, false, changed)) return false;
        this.add(registers, part);
      } else if (kind === PartKind.Varying) {
        const entry = this.findEntry(parts[part + 1] | 0, 0);
        if (entry < 0) return false;
        const place = ((parts[part + 2] | 0) + Math.imul(entry, 3)) | 0;
        if (part > 0) hashRun(registers, HIGH, LOW, this.runs, this.words[place] | 0);
        registers[HIGH] ^= this.words[place + 1];
        registers[LOW] ^= this.words[place + 2];
      } else if (kind === PartKind.List) {
        if (!this.addList(registers, part)) return false;
      } else if (kind === PartKind.Group) {
        if (!this.find(part, true, changed)) continue;
        this.add(registers, part);
        part = (parts[part + 6] - PART_STRIDE) | 0;
      } else {
        const node = this.nodes[parts[part + 1]];
        const value = holders[parts[part + 2]][parts[part + 3]];
        if (kind === PartKind.Items) hasher.addItems(node, value);
        else hasher.add(node, value);
      }
    }
    this.isKnown = true;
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
