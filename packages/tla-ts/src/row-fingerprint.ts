import {
  LeafKind,
  Mover,
  ProgramBuilder,
  type Entries,
  type Extension,
  type ItemsPiece,
  type Leaf,
  type Piece,
} from "./fingerprint-program";
import { LayoutKind, type PackedLayout } from "./packed-layout";
import { PackedStates, RowKind, type RowPlan } from "./packed-states";
import { HashPlanKind } from "./rule-plans";
import {
  HashNode,
  INTEGER_COUNT,
  StateHasher,
  type FingerprintTables,
  type HashPlan,
  type HashStep,
} from "./state-hasher";
import type { RecPool, WordFingerprinter } from "./typed-tier-runtime";

const LANES = 64;
const MAXIMUM_CHUNK_BITS = 10;
/** The most bytes that can follow a part of a state. */
const MAXIMUM_BYTES = 2048;
const MAXIMUM_WORDS = 1 << 22;
const INTEGER_BYTES = 5;
const MASK_BITS = 8;
const NO_ENTRY: Extension = [0, 0, 0];

const OperationKind = { Chunk: 0, Varying: 1, List: 2, Constant: 3 } as const;

/** Some bits of a row that decide some bytes of a state, and how many fixed bytes come after those. */
interface PlacedBits {
  word: number;
  bit: number;
  bits: number;
  distance: number;
  /** Set if the word can have other bits, which no entry is for. */
  isLimited: boolean;
  getEntry: (value: number) => Extension;
}

interface Constant {
  entry: Extension;
  distance: number;
}

/** Bits that decide bytes together, with a table for each number of bytes that can follow. */
class Chunk {
  readonly word: number;
  readonly bit: number;
  readonly mask: number;
  readonly isLimited: boolean;
  readonly parts: PlacedBits[];
  readonly constants: Constant[];
  readonly starts: Int32Array;

  constructor(parts: PlacedBits[], constants: Constant[]) {
    const bit = Math.min(...parts.map((part) => part.bit));
    const end = Math.max(...parts.map((part) => part.bit + part.bits));
    this.word = parts[0].word;
    this.bit = bit;
    this.mask = 2 ** (end - bit) - 1;
    this.isLimited = parts.some((part) => part.isLimited);
    this.parts = parts;
    this.constants = constants;
    this.starts = new Int32Array(MAXIMUM_BYTES).fill(-1);
  }
}

class RowOperation {
  readonly kind: number;
  readonly chunk: Chunk;
  /** How many bytes each value has, if that varies. */
  readonly lengths: Int32Array;
  readonly items: Chunk[];
  readonly itemBits: number;
  readonly firstItem: number;
  readonly itemBytes: number;
  readonly distance: number;

  constructor(
    kind: number,
    chunk: Chunk,
    lengths: Int32Array = new Int32Array(1),
    items: Chunk[] = [],
    itemBits = 0,
    firstItem = 0,
    itemBytes = 0,
    distance = 0,
  ) {
    this.kind = kind | 0;
    this.chunk = chunk;
    this.lengths = lengths;
    this.items = items;
    this.itemBits = itemBits | 0;
    this.firstItem = firstItem | 0;
    this.itemBytes = itemBytes | 0;
    this.distance = distance | 0;
  }
}

const getChunks = (parts: PlacedBits[]): PlacedBits[][] => {
  const sorted = parts.toSorted((left, right) => left.word - right.word || left.bit - right.bit);
  const chunks: PlacedBits[][] = [];
  for (const part of sorted) {
    const chunk = chunks.at(-1);
    const isJoined =
      chunk !== undefined &&
      chunk[0].word === part.word &&
      !part.isLimited &&
      !chunk[0].isLimited &&
      part.bit + part.bits - chunk[0].bit <= MAXIMUM_CHUNK_BITS;
    if (isJoined) chunk.push(part);
    else chunks.push([part]);
  }
  return chunks;
};

/** Keeps parts that have no bits as constants. */
const addPlaced = (placed: PlacedBits[], parts: PlacedBits[], constants: Constant[]) => {
  for (const part of placed) {
    if (part.bits > 0) parts.push(part);
    else constants.push({ entry: part.getEntry(0), distance: part.distance });
  }
};

interface Place {
  word: number;
  bit: number;
  /** Undefined for a variable that is a word. */
  layout: PackedLayout | undefined;
}

class RowBuilder {
  readonly builder: ProgramBuilder;
  readonly rows: RowPlan;
  readonly operations: RowOperation[];
  readonly elements: Map<HashNode, Map<PackedLayout, Chunk[]>>;
  isSupported: boolean;

  constructor(builder: ProgramBuilder, rows: RowPlan) {
    this.builder = builder;
    this.rows = rows;
    this.operations = [];
    this.elements = new Map();
    this.isSupported = true;
  }

  getPlace(holder: number, item: number): Place | undefined {
    if (holder === 0) {
      const variable = this.rows.variables[item];
      if (variable === undefined || variable.kind === RowKind.Hashed) return undefined;
      return { word: variable.start, bit: 0, layout: variable.layout };
    }
    const parents = this.builder.parents;
    const outer = this.getPlace(parents[holder], this.builder.holderItems[holder]);
    return outer && this.getInner(outer, item);
  }

  getInner(outer: Place, item: number): Place | undefined {
    const layout = outer.layout;
    if (layout?.kind !== LayoutKind.Fixed || layout.items[item] === undefined) return undefined;
    const bit = outer.bit + layout.starts[item];
    return { word: outer.word + (bit >>> 5), bit: bit & 31, layout: layout.items[item] };
  }

  /** The bits that decide the entry of a leaf, whose place `getLeafPlace` finds. */
  placeLeaf(
    piece: Entries,
    leaf: Leaf,
    distance: number,
    getLeafPlace: (holder: number, item: number) => Place | undefined,
  ): PlacedBits[] | undefined {
    const { entries, node } = piece;
    const length = entries[0][0];
    const getKnown = (index: number): Extension => entries[index] ?? [length, 0, 0];
    if (leaf.kind === LeafKind.Joined)
      return this.placeJoined(leaf, getKnown, distance, getLeafPlace);
    const place = getLeafPlace(leaf.holder, leaf.item);
    if (place === undefined) return undefined;
    const { word, bit, layout } = place;
    if (leaf.kind === LeafKind.Bits) {
      if (layout !== undefined && (layout.kind !== LayoutKind.Number || layout.low !== 0)) {
        return undefined;
      }
      const wanted = 32 - Math.clz32(leaf.count);
      const bits = layout === undefined ? wanted : Math.min(wanted, layout.bits - leaf.first);
      if (bits <= 0) {
        const entry = getKnown(0);
        return [{ word, bit, bits: 0, distance, isLimited: false, getEntry: () => entry }];
      }
      const getEntry = (value: number) => getKnown(value & leaf.count);
      return [{ word, bit: bit + leaf.first, bits, distance, isLimited: false, getEntry }];
    }
    if (leaf.kind !== LeafKind.Scalar) return undefined;
    const isInteger = node?.kind === HashPlanKind.Integer;
    if (node?.kind === HashPlanKind.Mixed) return undefined;
    if (layout === undefined) {
      if (isInteger) return this.placeInteger(word, distance);
      const isMask = node?.kind === HashPlanKind.Integers;
      const bits = isMask ? MASK_BITS : 32 - Math.clz32(entries.length - 1);
      if (bits > MAXIMUM_CHUNK_BITS) return undefined;
      return [{ word, bit, bits, distance, isLimited: isMask, getEntry: getKnown }];
    }
    if (layout.kind === LayoutKind.Boolean) {
      return [{ word, bit, bits: 1, distance, isLimited: false, getEntry: getKnown }];
    }
    if (layout.kind !== LayoutKind.Number) return undefined;
    const { bits, low } = layout;
    if (node?.kind === HashPlanKind.Integers && 2 ** bits > entries.length) return undefined;
    const getInteger = (value: number): Extension => [INTEGER_BYTES, ...this.measure(value)];
    if (isInteger && bits > MAXIMUM_CHUNK_BITS) {
      return low === 0 ? this.placeWide(word, bit, bits, distance) : undefined;
    }
    if (bits > MAXIMUM_CHUNK_BITS) return undefined;
    const getEntry = isInteger
      ? (value: number) => getInteger(value + low)
      : (value: number) => getKnown(value + low);
    return [{ word, bit, bits, distance, isLimited: false, getEntry }];
  }

  measure(value: number) {
    return this.builder.measure((hasher) => hasher.addInteger(value));
  }

  placeInteger(word: number, distance: number) {
    return this.placeWide(word, 0, 32, distance);
  }

  /** Takes a large number apart, because the hash of its bytes is that of each byte together. */
  placeWide(word: number, bit: number, bits: number, distance: number): PlacedBits[] {
    const zero = this.measure(0);
    const parts: PlacedBits[] = [];
    for (let first = 0; first < bits; first += 8) {
      const getEntry = (value: number): Extension => {
        const [high, low] = this.measure((value << first) | 0);
        return first === 0
          ? [INTEGER_BYTES, high, low]
          : [INTEGER_BYTES, high ^ zero[0], low ^ zero[1]];
      };
      const count = Math.min(8, bits - first);
      parts.push({ word, bit: bit + first, bits: count, distance, isLimited: false, getEntry });
    }
    return parts;
  }

  placeJoined(
    leaf: Leaf,
    getKnown: (index: number) => Extension,
    distance: number,
    getLeafPlace: (holder: number, item: number) => Place | undefined,
  ): PlacedBits[] | undefined {
    const places: { bit: number; bits: number; low: number }[] = [];
    let word = -1;
    for (let item = leaf.item; item < leaf.first; item++) {
      const place = getLeafPlace(leaf.holder, item);
      const layout = place?.layout;
      const isScalar = layout?.kind === LayoutKind.Number || layout?.kind === LayoutKind.Boolean;
      if (place === undefined || layout === undefined || !isScalar) return undefined;
      if (word !== -1 && word !== place.word) return undefined;
      word = place.word;
      places.push({ bit: place.bit, bits: layout.bits, low: layout.low });
    }
    const bit = Math.min(...places.map((place) => place.bit));
    const bits = Math.max(...places.map((place) => place.bit + place.bits)) - bit;
    if (places.length === 0 || bits > MAXIMUM_CHUNK_BITS) return undefined;
    const getEntry = (value: number) => {
      let index = 0;
      for (const place of places) {
        const digit = ((value >>> (place.bit - bit)) & (2 ** place.bits - 1)) + place.low;
        index = index * leaf.count + digit;
      }
      return getKnown(index);
    };
    return [{ word, bit, bits, distance, isLimited: false, getEntry }];
  }

  /** Adds the bytes from one that can have different lengths, or from the start, to the next such one. */
  addRegion(parts: PlacedBits[], constants: Constant[]) {
    if (constants.length > 0) {
      const chunk = new Chunk([{ ...NO_BITS, distance: 0 }], constants);
      this.operations.push(new RowOperation(OperationKind.Constant, chunk));
    }
    for (const chunk of getChunks(parts)) {
      this.operations.push(new RowOperation(OperationKind.Chunk, new Chunk(chunk, [])));
    }
  }

  getElementChunks(piece: ItemsPiece, layout: PackedLayout) {
    const element = this.builder.getElement(piece);
    if (element === undefined) return undefined;
    const lead = piece.node.kind === HashPlanKind.Sequence ? INTEGER_BYTES : 0;
    const parts: PlacedBits[] = [];
    const constants: Constant[] = [];
    let distance = 0;
    const getLeafPlace = (_holder: number, item: number) => {
      const whole = { word: 0, bit: 0, layout };
      return item < 0 ? whole : this.getInner(whole, item);
    };
    for (let index = element.fixed.length - 1; index >= 0; index--) {
      const inner = element.fixed[index];
      if (inner.leaf === undefined) constants.push({ entry: inner.entries[0], distance });
      else {
        const placed = this.placeLeaf(inner, inner.leaf, distance, getLeafPlace);
        if (placed === undefined) return undefined;
        addPlaced(placed, parts, constants);
      }
      distance += inner.entries[0][0];
    }
    const known = this.elements.get(piece.node) ?? new Map<PackedLayout, Chunk[]>();
    this.elements.set(piece.node, known);
    const chunks = known.get(layout) ?? getChunks(parts).map((chunk) => new Chunk(chunk, []));
    known.set(layout, chunks);
    return { chunks, constants, size: distance, lead };
  }

  addList(
    header: Entries,
    piece: ItemsPiece,
    parts: PlacedBits[],
    constants: Constant[],
    distance: number,
  ) {
    const place = this.getPlace(piece.holder, piece.item);
    const layout = place?.layout;
    if (place === undefined || layout?.kind !== LayoutKind.List) return false;
    const item = layout.items[0];
    const element = this.getElementChunks(piece, item);
    if (element === undefined) return false;
    this.addRegion(parts, []);
    const size = element.size + element.lead;
    const getLength = (length: number): Constant[] => {
      const known: Constant[] = [
        { entry: header.entries[length] ?? NO_ENTRY, distance: distance + length * size },
      ];
      for (let index = 0; index < length; index++) {
        const after = distance + (length - 1 - index) * size;
        for (const constant of element.constants) {
          known.push({ entry: constant.entry, distance: after + constant.distance });
        }
        if (element.lead === 0) continue;
        const entry: Extension = [INTEGER_BYTES, ...this.measure(index + 1)];
        known.push({ entry, distance: after + element.size });
      }
      return known;
    };
    const chunk = new LengthChunk(place, layout.lengthBits, constants, getLength);
    this.operations.push(
      new RowOperation(
        OperationKind.List,
        chunk,
        undefined,
        element.chunks,
        item.bits,
        place.bit + layout.lengthBits,
        size,
        distance,
      ),
    );
    return true;
  }

  addPieces(pieces: Piece[]) {
    let parts: PlacedBits[] = [];
    let constants: Constant[] = [];
    let distance = 0;
    for (let index = pieces.length - 1; index >= 0 && this.isSupported; index--) {
      const piece = pieces[index];
      if (piece.kind !== "entries") {
        const header = pieces[--index];
        const isList =
          piece.kind === "items" &&
          header?.kind === "entries" &&
          header.leaf?.kind === LeafKind.Length &&
          this.addList(header, piece, parts, constants, distance);
        if (!isList) {
          this.isSupported = false;
          return;
        }
        parts = [];
        constants = [];
        distance += INTEGER_BYTES;
        continue;
      }
      const leaf = piece.leaf;
      const isFixed = piece.entries.every((entry) => entry[0] === piece.entries[0][0]);
      if (leaf === undefined) {
        constants.push({ entry: piece.entries[0], distance });
        distance += piece.entries[0][0];
        continue;
      }
      const placed = this.placeLeaf(piece, leaf, distance, (holder, item) =>
        this.getPlace(holder, item),
      );
      if (placed === undefined || (!isFixed && placed.length !== 1)) {
        this.isSupported = false;
        return;
      }
      if (isFixed) {
        addPlaced(placed, parts, constants);
        distance += piece.entries[0][0];
        continue;
      }
      this.addRegion(parts, []);
      const varying = placed[0];
      const lengths = Int32Array.from(
        { length: 2 ** varying.bits },
        (_entry, value) => varying.getEntry(value)[0],
      );
      const chunk = new Chunk([varying], constants);
      this.operations.push(new RowOperation(OperationKind.Varying, chunk, lengths));
      parts = [];
      constants = [];
    }
    this.addRegion(parts, constants);
  }
}

const NO_BITS: PlacedBits = {
  word: 0,
  bit: 0,
  bits: 0,
  distance: 0,
  isLimited: false,
  getEntry: () => NO_ENTRY,
};

class LengthChunk extends Chunk {
  readonly getLength: (length: number) => Constant[];

  constructor(
    place: Place,
    bits: number,
    constants: Constant[],
    getLength: (length: number) => Constant[],
  ) {
    super([{ ...NO_BITS, word: place.word, bit: place.bit, bits }], constants);
    this.getLength = getLength;
  }
}

/** Fingerprints rows from the end of their bytes, where each part is a table for the bytes that follow. */
class RowFingerprints implements WordFingerprinter {
  readonly lows: Int32Array;
  readonly highs: Int32Array;
  private readonly operations: RowOperation[];
  private readonly limited: Chunk[];
  private readonly following: Int32Array;
  private readonly movers: Map<number, Mover>;
  private readonly slices: Int32Array;
  private readonly width: number;
  private readonly isEscapable: boolean;
  private readonly fingerprintPlain: (states: Int32Array, start: number) => Int32Array;
  private words: Int32Array;
  private size: number;
  private isMissed: boolean;

  constructor(
    operations: RowOperation[],
    slices: Int32Array,
    rows: RowPlan,
    fingerprintPlain: (states: Int32Array, start: number) => Int32Array,
  ) {
    this.lows = new Int32Array(LANES);
    this.highs = new Int32Array(LANES);
    this.operations = operations;
    this.limited = operations
      .map((operation) => operation.chunk)
      .filter((chunk) => chunk.isLimited);
    this.following = new Int32Array(LANES);
    this.movers = new Map();
    this.slices = slices;
    this.width = rows.width | 0;
    this.isEscapable = rows.isEscapable;
    this.fingerprintPlain = fingerprintPlain;
    this.words = new Int32Array(1 << 12);
    this.size = 0;
    this.isMissed = false;
  }

  private getMover(distance: number) {
    const known = this.movers.get(distance);
    if (known !== undefined) return known;
    const mover = new Mover(this.slices);
    mover.advance(distance);
    this.movers.set(distance, mover);
    return mover;
  }

  private addTable(chunk: Chunk, following: number): number {
    const count = chunk.mask + 1;
    const start = this.size;
    while (start + 2 * count > this.words.length) {
      const words = new Int32Array(this.words.length * 2);
      words.set(this.words);
      this.words = words;
    }
    this.size = start + 2 * count;
    for (let value = 0; value < count; value++) {
      let high = 0;
      let low = 0;
      const add = (entry: Extension, distance: number) => {
        const moved = this.getMover(distance + following).move(entry);
        high ^= moved[1];
        low ^= moved[2];
      };
      for (const constant of chunk.constants) add(constant.entry, constant.distance);
      if (chunk instanceof LengthChunk) {
        for (const constant of chunk.getLength(value)) add(constant.entry, constant.distance);
      }
      for (const part of chunk.parts) {
        const mask = 2 ** part.bits - 1;
        add(part.getEntry((value >>> (part.bit - chunk.bit)) & mask), part.distance);
      }
      this.words[start + 2 * value] = high;
      this.words[start + 2 * value + 1] = low;
    }
    chunk.starts[following] = start;
    return start;
  }

  private getStart(chunk: Chunk, following: number): number {
    const known = chunk.starts[following] | 0;
    if (known >= 0) return known;
    if (following >= MAXIMUM_BYTES || this.size > MAXIMUM_WORDS) {
      this.isMissed = true;
      return 0;
    }
    return this.addTable(chunk, following);
  }

  private addChunk(states: Int32Array, start: number, count: number, chunk: Chunk) {
    const { lows, highs, following, width } = this;
    const bit = chunk.bit | 0;
    const mask = chunk.mask | 0;
    let place = (start + chunk.word) | 0;
    for (let lane = 0; lane < count; lane++) {
      const table = this.getStart(chunk, following[lane] | 0) | 0;
      const words = this.words;
      const entry = (table + (((states[place] >>> bit) & mask) << 1)) | 0;
      highs[lane] ^= words[entry];
      lows[lane] ^= words[entry + 1];
      place = (place + width) | 0;
    }
  }

  private addLengths(
    states: Int32Array,
    start: number,
    count: number,
    chunk: Chunk,
    lengths: Int32Array,
  ) {
    const { following, width } = this;
    const bit = chunk.bit | 0;
    const mask = chunk.mask | 0;
    let place = (start + chunk.word) | 0;
    for (let lane = 0; lane < count; lane++) {
      following[lane] += lengths[(states[place] >>> bit) & mask];
      place = (place + width) | 0;
    }
  }

  private addItems(states: Int32Array, start: number, count: number, operation: RowOperation) {
    const { lows, highs, following, width } = this;
    const lengthBit = operation.chunk.bit | 0;
    const lengthMask = operation.chunk.mask | 0;
    const items = operation.items;
    const itemBits = operation.itemBits | 0;
    const firstItem = operation.firstItem | 0;
    const itemBytes = operation.itemBytes | 0;
    const distance = operation.distance | 0;
    let place = (start + operation.chunk.word) | 0;
    for (let lane = 0; lane < count; lane++) {
      const word = states[place] | 0;
      const length = (word >>> lengthBit) & lengthMask;
      let high = 0;
      let low = 0;
      const last = following[lane] | 0;
      let after = (last + distance) | 0;
      for (let item = (length - 1) | 0; item >= 0; item = (item - 1) | 0) {
        const bits = word >>> ((firstItem + Math.imul(item, itemBits)) | 0);
        for (let index = 0; index < items.length; index++) {
          const chunk = items[index];
          const table = this.getStart(chunk, after) | 0;
          const entry = (table + (((bits >>> chunk.bit) & chunk.mask) << 1)) | 0;
          const words = this.words;
          high ^= words[entry];
          low ^= words[entry + 1];
        }
        after = (after + itemBytes) | 0;
      }
      following[lane] = last + Math.imul(length, itemBytes);
      highs[lane] ^= high;
      lows[lane] ^= low;
      place = (place + width) | 0;
    }
  }

  private isLimitPassed(states: Int32Array, place: number): boolean {
    for (let index = 0; index < this.limited.length; index++) {
      const chunk = this.limited[index];
      if (states[place + chunk.word] >>> chunk.bit > chunk.mask) return true;
    }
    return false;
  }

  fingerprint(states: Int32Array, start: number, count: number) {
    const { lows, highs, following, operations } = this;
    lows.fill(0, 0, count);
    highs.fill(0, 0, count);
    following.fill(0, 0, count);
    this.isMissed = false;
    for (let index = 0; index < operations.length; index++) {
      const operation = operations[index];
      const kind = operation.kind | 0;
      if (kind === OperationKind.List) {
        this.addChunk(states, start, count, operation.chunk);
        this.addItems(states, start, count, operation);
        continue;
      }
      this.addChunk(states, start, count, operation.chunk);
      if (kind === OperationKind.Varying) {
        this.addLengths(states, start, count, operation.chunk, operation.lengths);
      }
    }
    if (!this.isMissed && !this.isEscapable && this.limited.length === 0) return;
    for (let lane = 0; lane < count; lane++) {
      const place = (start + Math.imul(lane, this.width)) | 0;
      const isEscaped = this.isEscapable && states[place] < 0;
      if (!isEscaped && !this.isMissed && !this.isLimitPassed(states, place)) continue;
      const words = this.fingerprintPlain(states, place);
      lows[lane] = words[0];
      highs[lane] = words[1];
    }
  }
}

/** Fingerprints states that are rows of packed values, or returns undefined if it can't read the plan of one. */
export const createRowFingerprinter = (
  steps: HashStep[],
  tables: FingerprintTables,
  recPools: RecPool[],
  rows: RowPlan,
  fingerprintPlain: (states: Int32Array, start: number) => Int32Array,
): WordFingerprinter | undefined => {
  if (rows.variables.some((variable) => variable.kind === RowKind.Hashed)) return undefined;
  const hasher = new StateHasher(tables, new Int32Array(2), recPools);
  const sample = new PackedStates(rows).read(new Int32Array(rows.width), 0);
  const nodes = new Map<HashPlan, HashNode>();
  const builder = new ProgramBuilder(hasher, sample, INTEGER_COUNT);
  const pieces = builder.getPieces(
    steps,
    steps.map((step) =>
      step.plan === undefined
        ? undefined
        : (nodes.get(step.plan) ?? new HashNode(step.plan, nodes)),
    ),
  );
  if (pieces === undefined) return undefined;
  const program = new RowBuilder(builder, rows);
  program.addPieces(pieces);
  if (!program.isSupported) return undefined;
  return new RowFingerprints(program.operations, tables.slices, rows, fingerprintPlain);
};
