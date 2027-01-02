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
import { LayoutKind, readPacked, type PackedLayout } from "./packed-layout";
import {
  type HashedValues,
  PackedStates,
  RecordSets,
  RowKind,
  type RowPlan,
  type RowVariable,
} from "./packed-states";
import { hashRun, hashZeros } from "./rule-hash";
import { HashPlanKind } from "./rule-plans";
import {
  HashNode,
  INTEGER_COUNT,
  StateHasher,
  type FingerprintTables,
  type HashPlan,
  type HashStep,
} from "./state-hasher";
import type { Plain, RecPool, WordFingerprinter } from "./typed-tier-runtime";

import { see } from './packed-layout';
const LANES = 64;
const MAXIMUM_CHUNK_BITS = 10;
const MAXIMUM_PART_BITS = 16;
const MAXIMUM_BYTES = 2048;
const MAXIMUM_WORDS = 1 << 22;
const INTEGER_BYTES = 5;
const MASK_BITS = 8;
const NO_ENTRY: Extension = [0, 0, 0];
const NOT_MEASURED: Extension = [-1, 0, 0];

const OperationKind = { Chunk: 0, Varying: 1, List: 2, Constant: 3 } as const;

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
  readonly lengths: Int32Array;
  readonly items: Chunk[];
  readonly itemStarts: Int32Array;
  readonly itemBytes: number;
  readonly distance: number;

  constructor(
    kind: number,
    chunk: Chunk,
    lengths: Int32Array = new Int32Array(1),
    items: Chunk[] = [],
    itemStarts: Int32Array = new Int32Array(0),
    itemBytes = 0,
    distance = 0,
  ) {
    this.kind = kind | 0;
    this.chunk = chunk;
    this.lengths = lengths;
    this.items = items;
    this.itemStarts = itemStarts;
    this.itemBytes = itemBytes | 0;
    this.distance = distance | 0;
  }
}

class ZeroLengths {
  private readonly slices: Int32Array;
  private readonly words: Int32Array;
  private count: number;

  constructor(slices: Int32Array) {
    this.slices = slices;
    this.words = new Int32Array(2 * MAXIMUM_BYTES);
    this.words[0] = 1;
    this.count = 1;
  }

  find(high: number, low: number): number {
    const words = this.words;
    for (let length = 0; length < MAXIMUM_BYTES; length++) {
      const place = 2 * length;
      if (length === this.count) {
        words[place] = words[place - 2];
        words[place + 1] = words[place - 1];
        hashZeros(words, place + 1, place, this.slices, 1);
        this.count++;
      }
      if (words[place] === low && words[place + 1] === high) return length;
    }
    return -1;
  }
}

type JoinedPiece = Entries & { leaf: Leaf };

const isJoinedPiece = (piece: Piece): piece is JoinedPiece =>
  piece.kind === "entries" && piece.leaf?.kind === LeafKind.Joined;

interface Digit extends Pick<PlacedBits, "word" | "bit" | "bits"> {
  low: number;
  scale: number;
}

const DIGIT_WORDS = 4;

class VaryingPart {
  private readonly digits: Int32Array;
  private readonly first: number;
  private readonly values: HashedValues | undefined;
  private readonly sets: RecordSets | undefined;
  private readonly measure: (index: number) => Extension;
  private entries: Int32Array;

  constructor(
    digits: Digit[],
    values: HashedValues | RecordSets | undefined,
    measure: (index: number) => Extension,
  ) {
    this.digits = Int32Array.from(
      digits.flatMap((digit) => [digit.word, digit.bit, 2 ** digit.bits - 1, digit.scale]),
    );
    this.first = digits.reduce((first, digit) => first + digit.low * digit.scale, 0) | 0;
    this.values = values instanceof RecordSets ? undefined : values;
    this.sets = values instanceof RecordSets ? values : undefined;
    this.measure = measure;
    this.entries = new Int32Array(3 * 64);
  }

  getIndex(states: Int32Array, row: number): number {
    const digits = this.digits;
    const values = this.values;
    if (values !== undefined) {
      const place = (row + digits[0]) | 0;
      return values.find(states[place], states[place + 1]) | 0;
    }
    const sets = this.sets;
    if (sets !== undefined) return sets.getPlace(states, (row + digits[0]) | 0) | 0;
    let index = this.first | 0;
    for (let place = 0; place < digits.length; place = (place + DIGIT_WORDS) | 0) {
      const word = states[row + digits[place]] | 0;
      const digit = (word >>> digits[place + 1]) & digits[place + 2];
      index = (index + Math.imul(digit, digits[place + 3])) | 0;
    }
    return index;
  }

  getEntries(index: number): Int32Array {
    if (3 * index >= this.entries.length) {
      const entries = new Int32Array(6 * index);
      entries.set(this.entries);
      this.entries = entries;
    }
    const entries = this.entries;
    if (entries[3 * index] === 0) {
      const [length, high, low] = this.measure(index);
      entries[3 * index] = length < 0 ? -1 : length + 1;
      entries[3 * index + 1] = high;
      entries[3 * index + 2] = low;
    }
    return entries;
  }
}

class Segment {
  readonly operations: RowOperation[];
  before: VaryingPart | undefined;
  bytes: number;

  constructor() {
    this.operations = [];
    this.before = undefined;
    this.bytes = 0;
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

const addPlaced = (placed: PlacedBits[], parts: PlacedBits[], constants: Constant[]) => {
  for (const part of placed) {
    if (part.bits > 0) parts.push(part);
    else constants.push({ entry: part.getEntry(0), distance: part.distance });
  }
};

const isWholeValue = (variable: RowVariable) =>
  variable.kind === RowKind.Hashed || variable.kind === RowKind.Records;

interface Place {
  word: number;
  bit: number;
  /** Undefined for a variable that is a word. */
  layout: PackedLayout | undefined;
}

class RowBuilder {
  readonly builder: ProgramBuilder;
  readonly rows: RowPlan;
  readonly values: HashedValues;
  readonly lengths: ZeroLengths;
  readonly segments: Segment[];
  readonly elements: Map<HashNode, Map<PackedLayout, Chunk[]>>;
  isSupported: boolean;

  constructor(builder: ProgramBuilder, packed: PackedStates) {
    this.builder = builder;
    this.rows = packed.plan;
    this.values = packed.values;
    this.lengths = new ZeroLengths(builder.hasher.slices);
    this.segments = [new Segment()];
    this.elements = new Map();
    this.isSupported = true;
  }

  getPlace(holder: number, item: number): Place | undefined {
    if (holder === 0) {
      const variable = this.rows.variables[item];
      if (variable === undefined || isWholeValue(variable)) return undefined;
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

  placeLeaf(
    piece: Entries,
    leaf: Leaf,
    distance: number,
    getLeafPlace: (holder: number, item: number) => Place | undefined,
  ): PlacedBits[] | undefined {
    const entries = piece.entries;
    const node = piece.node;
    const length = entries[0][0];
    const getKnown = (index: number): Extension => entries[index] ?? [length, 0, 0];
    if (leaf.kind === LeafKind.Joined)
      return this.placeJoined(leaf, getKnown, distance, getLeafPlace);
    const place = getLeafPlace(leaf.holder, leaf.item);
    if (place === undefined) return undefined;
    const word = place.word;
    const bit = place.bit;
    const layout = place.layout;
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
    const isMixed = node?.kind === HashPlanKind.Mixed;
    if (isMixed && layout?.kind !== LayoutKind.Number) return undefined;
    const hasOthers = layout !== undefined && layout.others.length > 0;
    const isInteger = isMixed ? !hasOthers : node?.kind === HashPlanKind.Integer;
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
    const bits = layout.bits;
    const low = layout.low;
    if (node?.kind === HashPlanKind.Integers && 2 ** bits > entries.length) return undefined;
    const getInteger = (value: number): Extension => [INTEGER_BYTES, ...this.measure(value)];
    if (isInteger && bits > MAXIMUM_CHUNK_BITS) {
      return low === 0 ? this.placeWide(word, bit, bits, distance) : undefined;
    }
    if (bits > MAXIMUM_CHUNK_BITS) return undefined;
    if (hasOthers) {
      const row = new Int32Array(1);
      const getOther = (code: number) => {
        row[0] = code;
        return node === undefined
          ? NOT_MEASURED
          : this.measureValue(node, readPacked(layout, row, 0, 0));
      };
      return [{ word, bit, bits, distance, isLimited: false, getEntry: getOther }];
    }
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
      if (layout.others.length > 0) return undefined;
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

  addRegion(parts: PlacedBits[], constants: Constant[]) {
    if (constants.length > 0) {
      const chunk = new Chunk([{ ...NO_BITS, distance: 0 }], constants);
      this.segments[0].operations.push(new RowOperation(OperationKind.Constant, chunk));
    }
    for (const chunk of getChunks(parts)) {
      this.segments[0].operations.push(new RowOperation(OperationKind.Chunk, new Chunk(chunk, [])));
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
    this.segments[0].operations.push(
      new RowOperation(
        OperationKind.List,
        chunk,
        undefined,
        element.chunks,
        Int32Array.from(layout.starts, (start) => place.bit + start),
        size,
        distance,
      ),
    );
    return true;
  }

  measureBytes(add: (hasher: StateHasher) => void): Extension {
    const [high, low] = this.builder.measure(add);
    const [movedHigh, movedLow] = this.builder.measure((hasher) => {
      hasher.words[0] = 1;
      add(hasher);
    });
    return [this.lengths.find(movedHigh ^ high, movedLow ^ low), high, low];
  }

  measureValue(node: HashNode, value: Plain): Extension {
    return this.measureBytes((hasher) => hasher.add(node, value));
  }

  getListParts(piece: ItemsPiece): VaryingPart[] | undefined {
    const place = this.getPlace(piece.holder, piece.item);
    const layout = place?.layout;
    if (place === undefined || layout?.kind !== LayoutKind.List) return undefined;
    if (layout.bits <= MAXIMUM_PART_BITS) return this.getValueParts(piece);
    const item = layout.items[0];
    const lengthBits = layout.lengthBits;
    if (lengthBits + item.bits > MAXIMUM_PART_BITS) return undefined;
    const node = piece.node;
    const isSequence = node.kind === HashPlanKind.Sequence;
    const itemScale = 2 ** item.bits;
    const length: Digit = { word: place.word, bit: place.bit, bits: lengthBits, low: 0, scale: 1 };
    const row = new Int32Array(1);
    const slots = Array.from({ length: layout.capacity }, (_slot, slot) => {
      const start = place.bit + layout.starts[slot];
      const word = place.word + (start >>> 5);
      const digits = [
        { ...length, scale: itemScale },
        { word, bit: start & 31, bits: item.bits, low: 0, scale: 1 },
      ];
      return new VaryingPart(digits, undefined, (index) => {
        if (index >>> item.bits <= slot) return NO_ENTRY;
        row[0] = index & (itemScale - 1);
        const value = readPacked(item, row, 0, 0);
        return this.measureBytes((hasher) => {
          if (isSequence) hasher.addInteger(slot + 1);
          hasher.add(node.items[0], value);
        });
      });
    });
    const header = new VaryingPart([length], undefined, (count) =>
      this.measureBytes((hasher) => hasher.addLength(node.kind, count)),
    );
    return [header, ...slots];
  }

  getBitParts(node: HashNode, place: Place): VaryingPart[] | undefined {
    const layout = place.layout;
    if (layout !== undefined && (layout.kind !== LayoutKind.Number || layout.low !== 0)) {
      return undefined;
    }
    const groups = node.layout;
    const bits = groups[0];
    const parts: VaryingPart[] = [];
    for (let group = 1, first = 0; group < groups.length; first = groups[group], group += 2) {
      const end = groups[group];
      const digits: Digit[] = [];
      for (let item = first; item < end; item++) {
        const scale = node.base ** (end - 1 - item);
        const known = layout === undefined ? bits : Math.min(bits, layout.bits - bits * item);
        if (known <= 0) continue;
        digits.push({ word: place.word, bit: place.bit + bits * item, bits: known, low: 0, scale });
      }
      const texts = this.builder.getTexts(
        node.table,
        groups[group + 1],
        node.base ** (end - first),
      );
      parts.push(new VaryingPart(digits, undefined, (index) => texts[index] ?? NOT_MEASURED));
    }
    return parts;
  }

  getValueParts(piece: ItemsPiece): VaryingPart[] | undefined {
    const variable = this.rows.variables[piece.item];
    if (piece.holder === 0 && variable !== undefined && isWholeValue(variable)) {
      const isRecords = variable.kind === RowKind.Records;
      const values = isRecords ? new RecordSets(variable.width) : this.values;
      const digit = { word: variable.start, bit: 0, bits: 0, low: 0, scale: 0 };
      const part = new VaryingPart([digit], values, (index) =>
        this.measureValue(piece.node, values.list[index]),
      );
      return [part];
    }
    const place = this.getPlace(piece.holder, piece.item);
    if (place === undefined) return undefined;
    if (piece.node.kind === HashPlanKind.JoinedBits) return this.getBitParts(piece.node, place);
    const layout = place.layout;
    if (layout === undefined) return undefined;
    if (layout.bits === 0 || layout.bits > MAXIMUM_PART_BITS) return undefined;
    const row = new Int32Array(1);
    const digit = { word: place.word, bit: place.bit, bits: layout.bits, low: 0, scale: 1 };
    const part = new VaryingPart([digit], undefined, (index) => {
      row[0] = index;
      return this.measureValue(piece.node, readPacked(layout, row, 0, 0));
    });
    return [part];
  }

  startSegment(before: VaryingPart, bytes: number) {
    this.segments[0].before = before;
    this.segments[0].bytes = bytes;
    this.segments.unshift(new Segment());
  }

  addVarying(varying: VaryingPart[], parts: PlacedBits[], constants: Constant[], distance: number) {
    this.addRegion(parts, constants);
    for (const [index, part] of varying.toReversed().entries()) {
      this.startSegment(part, index === 0 ? distance : 0);
    }
  }

  getJoinedParts(piece: JoinedPiece): VaryingPart[] | undefined {
    const leaf = piece.leaf;
    const digits: Digit[] = [];
    for (let item = leaf.item; item < leaf.first; item++) {
      const place = this.getPlace(leaf.holder, item);
      const layout = place?.layout;
      const isScalar = layout?.kind === LayoutKind.Number || layout?.kind === LayoutKind.Boolean;
      if (place === undefined || layout === undefined || !isScalar) return undefined;
      if (layout.others.length > 0) return undefined;
      const scale = leaf.count ** (leaf.first - 1 - item);
      digits.push({
        word: place.word,
        bit: place.bit,
        bits: layout.bits,
        low: layout.low,
        scale,
      });
    }
    return [new VaryingPart(digits, undefined, (index) => piece.entries[index] ?? NOT_MEASURED)];
  }

  addPieces(pieces: Piece[]) {
    let parts: PlacedBits[] = [];
    let constants: Constant[] = [];
    let distance = 0;
    for (let index = pieces.length - 1; index >= 0 && this.isSupported; index--) {
      const piece = pieces[index];
      if (piece.kind === "value" || (this.builder.isSplit && isJoinedPiece(piece))) {
        const varying = isJoinedPiece(piece)
          ? this.getJoinedParts(piece)
          : this.getValueParts(piece);
        if (varying === undefined) {
          this.isSupported = false;
          return;
        }
        this.addVarying(varying, parts, constants, distance);
        parts = [];
        constants = [];
        distance = 0;
        continue;
      }
      if (piece.kind !== "entries") {
        const header = pieces[--index];
        const isList =
          piece.kind === "items" &&
          header?.kind === "entries" &&
          header.leaf?.kind === LeafKind.Length &&
          this.addList(header, piece, parts, constants, distance);
        const varying = isList || piece.kind !== "items" ? undefined : this.getListParts(piece);
        if (varying !== undefined) this.addVarying(varying, parts, constants, distance);
        else if (!isList) {
          this.isSupported = false;
          return;
        }
        parts = [];
        constants = [];
        distance = varying === undefined ? distance + INTEGER_BYTES : 0;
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
      if (this.builder.isSplit) {
        if (varying.isLimited) {
          this.isSupported = false;
          return;
        }
        this.addRegion([], constants);
        const digit = { ...varying, low: 0, scale: 1 };
        this.startSegment(new VaryingPart([digit], undefined, varying.getEntry), distance);
        parts = [];
        constants = [];
        distance = 0;
        continue;
      }
      const lengths = Int32Array.from(
        { length: 2 ** varying.bits },
        (_entry, value) => varying.getEntry(value)[0],
      );
      const chunk = new Chunk([varying], constants);
      this.segments[0].operations.push(new RowOperation(OperationKind.Varying, chunk, lengths));
      parts = [];
      constants = [];
    }
    this.addRegion(parts, constants);
    this.segments[0].bytes = distance;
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

class RowFingerprints implements WordFingerprinter {
  readonly lows: Int32Array;
  readonly highs: Int32Array;
  private readonly segments: Segment[];
  private readonly joined: Int32Array;
  private readonly runs: (Int32Array | undefined)[];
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
    segments: Segment[],
    slices: Int32Array,
    packed: PackedStates,
    fingerprintPlain: (states: Int32Array, start: number) => Int32Array,
  ) {
    this.lows = new Int32Array(LANES);
    this.highs = new Int32Array(LANES);
    this.segments = segments;
    this.joined = new Int32Array(2 * LANES);
    this.runs = Array.from({ length: MAXIMUM_BYTES }, () => undefined);
    this.limited = segments
      .flatMap((segment) => segment.operations.map((operation) => operation.chunk))
      .filter((chunk) => chunk.isLimited);
    this.following = new Int32Array(LANES);
    this.movers = new Map();
    this.slices = slices;
    this.width = packed.plan.width | 0;
    this.isEscapable = packed.plan.isEscapable;
    this.fingerprintPlain = fingerprintPlain;
    this.words = new Int32Array(1 << 12);
    this.size = 0;
    this.isMissed = false;
  }

  private getMover(distance: number): Mover {
    const known = this.movers.get(distance);
    if (known !== undefined) return known;
    const mover = new Mover(this.slices);
    mover.advance(distance);
    this.movers.set(distance, mover);
    return mover;
  }

  private getRun(distance: number): Int32Array {
    const known = this.runs[distance];
    if (known !== undefined) return known;
    const runs: number[] = [];
    this.getMover(distance).addRun(runs);
    const run = Int32Array.from(runs);
    this.runs[distance] = run;
    return run;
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
    const lows = this.lows;
    const highs = this.highs;
    const following = this.following;
    const width = this.width;
    const bit = chunk.bit | 0;
    const mask = chunk.mask | 0;
    const starts = chunk.starts;
    for (let lane = 0; lane < count; lane++) {
      if (!(starts[following[lane]] >= 0)) this.getStart(chunk, following[lane] | 0);
    }
    if (this.isMissed) return;
    const words = this.words;
    let place = (start + chunk.word) | 0;
    for (let lane = 0; lane < count; lane++) {
      const table = starts[following[lane]] | 0;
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
    const following = this.following;
    const width = this.width;
    const bit = chunk.bit | 0;
    const mask = chunk.mask | 0;
    let place = (start + chunk.word) | 0;
    for (let lane = 0; lane < count; lane++) {
      following[lane] += lengths[(states[place] >>> bit) & mask];
      place = (place + width) | 0;
    }
  }

  private addItems(states: Int32Array, start: number, count: number, operation: RowOperation) {
    const lows = this.lows;
    const highs = this.highs;
    const following = this.following;
    const width = this.width;
    const lengthBit = operation.chunk.bit | 0;
    const lengthMask = operation.chunk.mask | 0;
    const items = operation.items;
    const itemStarts = operation.itemStarts;
    const itemBytes = operation.itemBytes | 0;
    const distance = operation.distance | 0;
    let place = (start + operation.chunk.word) | 0;
    for (let lane = 0; lane < count; lane++) {
      const length = (states[place] >>> lengthBit) & lengthMask;
      let high = 0;
      let low = 0;
      const last = following[lane] | 0;
      let after = (last + distance) | 0;
      for (let item = (length - 1) | 0; item >= 0; item = (item - 1) | 0) {
        const itemStart = itemStarts[item] | 0;
        const bits = states[place + (itemStart >>> 5)] >>> (itemStart & 31);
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

  private addSegment(states: Int32Array, start: number, count: number, segment: Segment) {
    const operations = segment.operations;
    this.lows.fill(0, 0, count);
    this.highs.fill(0, 0, count);
    this.following.fill(0, 0, count);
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
  }

  private appendPart(states: Int32Array, start: number, count: number, part: VaryingPart) {
    const joined = this.joined;
    const isEscapable = this.isEscapable;
    for (let lane = 0; lane < count; lane++) {
      const row = (start + Math.imul(lane, this.width)) | 0;
      if (isEscapable && states[row] < 0) continue;
      const index = part.getIndex(states, row) | 0;
      const entries = index < 0 ? undefined : part.getEntries(index);
      if (entries === undefined || entries[3 * index] < 0) {
        this.isMissed = true;
        return;
      }
      const run = this.getRun(entries[3 * index] - 1);
      hashRun(joined, 2 * lane + 1, 2 * lane, run, 0);
      joined[2 * lane + 1] ^= entries[3 * index + 1];
      joined[2 * lane] ^= entries[3 * index + 2];
    }
  }

  private joinSegments(states: Int32Array, start: number, count: number) {
    const lows = this.lows;
    const highs = this.highs;
    const following = this.following;
    const joined = this.joined;
    joined.fill(0, 0, 2 * count);
    for (let index = 0; index < this.segments.length; index++) {
      const segment = this.segments[index];
      if (segment.before !== undefined) this.appendPart(states, start, count, segment.before);
      if (segment.operations.length > 0) this.addSegment(states, start, count, segment);
      if (this.isMissed) return;
      if (segment.operations.length === 0) continue;
      const isMoved = segment.before !== undefined;
      const bytes = segment.bytes;
      for (let lane = 0; lane < count; lane++) {
        if (isMoved) {
          hashRun(joined, 2 * lane + 1, 2 * lane, this.getRun(following[lane] + bytes), 0);
        }
        joined[2 * lane + 1] ^= highs[lane];
        joined[2 * lane] ^= lows[lane];
      }
    }
    for (let lane = 0; lane < count; lane++) {
      lows[lane] = joined[2 * lane];
      highs[lane] = joined[2 * lane + 1];
    }
  }

  fingerprint(states: Int32Array, start: number, count: number) {
    const lows = this.lows;
    const highs = this.highs;
    this.isMissed = false;
    if (this.segments.length === 1) this.addSegment(states, start, count, this.segments[0]);
    else this.joinSegments(states, start, count);
    if (!this.isMissed && !this.isEscapable && this.limited.length === 0) return;
    for (let lane = 0; lane < count; lane++) {
      const place = (start + Math.imul(lane, this.width)) | 0;
      const isEscaped = this.isEscapable && states[place] < 0;
      if (!isEscaped && !this.isMissed && !this.isLimitPassed(states, place)) continue;
      see(isEscaped ? 'fingerprint escaped' : 'fingerprint missed');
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
  packed: PackedStates,
  fingerprintPlain: (states: Int32Array, start: number) => Int32Array,
): WordFingerprinter | undefined => {
  const rows = packed.plan;
  const hasher = new StateHasher(tables, new Int32Array(2), recPools);
  const blank = new PackedStates(rows);
  const row = new Int32Array(rows.width);
  for (const variable of rows.variables) {
    if (variable.kind !== RowKind.Hashed) continue;
    row[variable.start] = blank.values.add(0);
    row[variable.start + 1] = blank.values.words[1];
  }
  const state = blank.read(row, 0);
  const isWhole = (variable: number) => isWholeValue(rows.variables[variable]);
  const createSegments = (isSplit: boolean) => {
    const nodes = new Map<HashPlan, HashNode>();
    const builder = new ProgramBuilder(hasher, state, INTEGER_COUNT, isSplit);
    const plans = steps.map((step) =>
      step.plan === undefined
        ? undefined
        : (nodes.get(step.plan) ?? new HashNode(step.plan, nodes)),
    );
    const pieces = builder.getPieces(steps, plans, isWhole);
    if (pieces === undefined) return undefined;
    const program = new RowBuilder(builder, packed);
    program.addPieces(pieces);
    return program.isSupported ? program.segments : undefined;
  };
  const segments = createSegments(false) ?? createSegments(true);
  return segments && new RowFingerprints(segments, tables.slices, packed, fingerprintPlain);
};
