import {
  LayoutKind,
  PACKED_BITS,
  readPacked,
  tryPackConstant,
  type PackedLayout,
} from "./packed-layout";
import { RowKind, type PackedStates } from "./packed-states";
import { createComparison, type PlainOrder } from "./plain-order";
import { KeyKind } from "./rule-plans";
import { HASHED_WORDS } from "./state-codec";
import type { StateImagePlan } from "./state-image";
import {
  createKeyHasher,
  createRecordHasher,
  FIRST_SEED,
  mixFirst,
  mixSecond,
  SECOND_SEED,
  type KeyPlan,
  type StateKeyPlan,
} from "./state-key";
import {
  createArena,
  mixHash,
  type Arena,
  type CodeInputs,
  type Plain,
  type RecPool,
  type WordFingerprinter,
} from "./typed-tier-runtime";

/** Finding the smallest image first takes less time than adding the hashes of more images than this. */
export const MAXIMUM_ROW_IMAGES = 64;

const CHUNK_BITS = 8;
const TABLE_BITS = 10;
const BATCH_ROWS = 64;
const NO_TABLE = -1;
const NO_ENTRY = -1;
const UNSUPPORTED_ROW = { reason: "unsupported-row" };

const PLAIN_KEY: KeyPlan = {
  kind: KeyKind.Plain,
  plain: undefined,
  items: [],
  shapes: [],
  sources: undefined,
};

/** The bits of the length of a list, which tell whether it has an item. */
interface Presence {
  bit: number;
  bits: number;
  slot: number;
}

/** Some bits of a row that an image moves and changes as one. */
interface RowLeaf {
  word: number;
  bit: number;
  bits: number;
  /** The bit that its hash is for, which the items of a set share. */
  place: number;
  table: number;
  isSetItem: boolean;
  /** Absent for bits that every state has. */
  presence: Presence | undefined;
}

interface RowSet {
  length: number;
  first: number;
  capacity: number;
}

/** A part of a row that TLC compares before the ones after it. */
type RowStep =
  | { leaf: number; set: undefined; isComparable: boolean }
  | { leaf: undefined; set: RowSet; isComparable: boolean };

interface RowPart {
  leaves: RowLeaf[];
  sets: RowSet[];
  /** For each image, the leaf that each leaf becomes. */
  targets: Int32Array[];
  steps: RowStep[];
}

const moveSet = (set: RowSet, offset: number): RowSet => ({
  length: set.length + offset,
  first: set.first + offset,
  capacity: set.capacity,
});

const moveStep = (step: RowStep, offset: number): RowStep =>
  step.set === undefined
    ? { ...step, leaf: step.leaf + offset }
    : { ...step, set: moveSet(step.set, offset) };

const getTargets = (sources: Int32Array[] | undefined): Int32Array[] | undefined =>
  sources?.map((positions) => {
    const targets = new Int32Array(positions.length);
    for (const [target, source] of positions.entries()) targets[source] = target;
    return targets;
  });

const getFieldOrder = (shapes: number[][]): number[] | undefined => {
  const longest = shapes.reduce((best, shape) => (shape.length > best.length ? shape : best), []);
  const isInOrder = (shape: number[]) => {
    const places = shape.map((position) => longest.indexOf(position));
    return places.every(
      (place, index) => place !== -1 && (index === 0 || place > places[index - 1]),
    );
  };
  return shapes.every(isInOrder) ? longest : undefined;
};

const resolveOrder = (order: PlainOrder | undefined): PlainOrder | undefined => {
  let resolved = order;
  while (resolved?.kind === "link") resolved = resolved.order;
  return resolved;
};

/** Finds the leaves of rows, and what each image does to them. */
class RowReader {
  readonly imageCount: number;
  readonly inputs: CodeInputs;
  /** For each table and image, what each number becomes. */
  readonly maps: number[] = [];
  /** For each table and image, the rank of what each number becomes. */
  readonly ranks: number[] = [];
  private readonly tables = new Map<PackedLayout, number>();

  constructor(inputs: CodeInputs) {
    this.inputs = inputs;
    this.imageCount = inputs.atoms.length + 1;
  }

  private getAtomImage(image: number, atom: number): number {
    const isKnown = image > 0 && atom >= 0 && atom < this.inputs.texts.length;
    return isKnown ? this.inputs.atoms[image - 1][atom] : atom;
  }

  private addTable(
    layout: PackedLayout,
    getImage: (image: number, code: number) => number,
    getRank: (code: number) => number,
  ): number {
    const known = this.tables.get(layout);
    if (known !== undefined) return known;
    if (layout.bits > TABLE_BITS) throw UNSUPPORTED_ROW;
    const start = this.maps.length;
    const size = 2 ** layout.bits;
    for (let image = 0; image < this.imageCount; image++) {
      for (let code = 0; code < size; code++) {
        const moved = getImage(image, code);
        if (moved < 0 || moved >= size) throw UNSUPPORTED_ROW;
        this.maps.push(moved);
        this.ranks.push(getRank(moved));
      }
    }
    this.tables.set(layout, start);
    return start;
  }

  private addAtomTable(layout: PackedLayout): number {
    const ranks = this.inputs.ranks;
    return this.addTable(
      layout,
      (image, code) => this.getAtomImage(image, code + layout.low) - layout.low,
      (code) => ranks[code + layout.low] ?? NO_ENTRY,
    );
  }

  private permute(key: KeyPlan, value: Plain, image: number): Plain {
    if (key.kind === KeyKind.Plain || image === 0) return value;
    if (key.kind === KeyKind.Atom) return this.getAtomImage(image, Number(value));
    if (!Array.isArray(value)) throw UNSUPPORTED_ROW;
    switch (key.kind) {
      case KeyKind.List:
        return value.map((item) => this.permute(key.items[0], item, image));
      case KeyKind.Fixed: {
        const sources = key.sources?.[image - 1];
        return key.items.map((item, index) =>
          this.permute(item, value[sources === undefined ? index : sources[index]], image),
        );
      }
      case KeyKind.Tagged: {
        const shape = key.shapes[Number(value[0])];
        return value.map((item, index) =>
          index === 0 ? item : this.permute(shape[index - 1], item, image),
        );
      }
    }
    throw UNSUPPORTED_ROW;
  }

  private areAtomsKnown(key: KeyPlan, value: Plain): boolean {
    if (key.kind === KeyKind.Atom) {
      return Number(value) >= 0 && Number(value) < this.inputs.texts.length;
    }
    if (!Array.isArray(value)) return true;
    switch (key.kind) {
      case KeyKind.List:
        return value.every((item) => this.areAtomsKnown(key.items[0], item));
      case KeyKind.Fixed:
        return value.every((item, index) => this.areAtomsKnown(key.items[index], item));
      case KeyKind.Tagged: {
        const shape = key.shapes[Number(value[0])];
        return value.every(
          (item, index) => index === 0 || this.areAtomsKnown(shape[index - 1], item),
        );
      }
    }
    return true;
  }

  /** Numbers what each image makes of a value that takes few bits. */
  private addValueTable(layout: PackedLayout, key: KeyPlan, order: PlainOrder | undefined): number {
    if (key.kind === KeyKind.Atom) return this.addAtomTable(layout);
    if (layout.bits > TABLE_BITS || order === undefined) throw UNSUPPORTED_ROW;
    const row = new Int32Array(1);
    const values: { code: number; value: Plain }[] = [];
    for (let code = 0; code < 2 ** layout.bits; code++) {
      row[0] = code;
      const value = readPacked(layout, row, 0, 0);
      const isValue = tryPackConstant(layout, value)?.[0] === code;
      if (isValue && this.areAtomsKnown(key, value)) values.push({ code, value });
    }
    const byCode = new Map(values.map((item) => [item.code, item.value]));
    const compare = createComparison(this.inputs.ranks, order);
    values.sort((left, right) => compare(left.value, right.value));
    const ranks = new Map(values.map((item, rank) => [item.code, rank]));
    return this.addTable(
      layout,
      (image, code) => {
        const value = byCode.get(code);
        if (value === undefined) return code;
        const moved = tryPackConstant(layout, this.permute(key, value, image));
        return moved === undefined ? NO_ENTRY : moved[0];
      },
      (code) => ranks.get(code) ?? 0,
    );
  }

  private isFirstKept(layout: PackedLayout, table: number): boolean {
    const size = 2 ** layout.bits;
    for (let image = 0; image < this.imageCount; image++) {
      if (this.maps[table + image * size] !== 0) return false;
    }
    return true;
  }

  private getLeafPart(
    bits: number,
    bit: number,
    table: number,
    isComparable = true,
    place = bit,
  ): RowPart {
    if (bits === 0) return { leaves: [], sets: [], targets: this.getTargetLists(0), steps: [] };
    const leaf: RowLeaf = {
      word: bit >>> 5,
      bit: bit & 31,
      bits,
      place,
      table,
      isSetItem: false,
      presence: undefined,
    };
    return {
      leaves: [leaf],
      sets: [],
      targets: this.getTargetLists(1),
      steps: [{ leaf: 0, set: undefined, isComparable }],
    };
  }

  private getTargetLists(count: number): Int32Array[] {
    return Array.from({ length: this.imageCount }, () =>
      Int32Array.from({ length: count }, (_leaf, index) => index),
    );
  }

  private join(
    parts: RowPart[],
    order: number[] | undefined,
    getTarget: (image: number, index: number) => number,
  ): RowPart {
    const offsets: number[] = [];
    let count = 0;
    for (const part of parts) {
      offsets.push(count);
      count += part.leaves.length;
    }
    const targets = this.getTargetLists(count);
    for (const [image, target] of targets.entries()) {
      for (const [index, part] of parts.entries()) {
        const moved = getTarget(image, index);
        if (parts[moved].leaves.length !== part.leaves.length) throw UNSUPPORTED_ROW;
        for (let leaf = 0; leaf < part.leaves.length; leaf++) {
          target[offsets[index] + leaf] = offsets[moved] + part.targets[image][leaf];
        }
      }
    }
    const steps = (order ?? parts.keys().toArray()).flatMap((index) =>
      parts[index].steps.map((step) => {
        const moved = moveStep(step, offsets[index]);
        return order === undefined ? { ...moved, isComparable: false } : moved;
      }),
    );
    return {
      leaves: parts.flatMap((part) => part.leaves),
      sets: parts.flatMap((part, index) => part.sets.map((set) => moveSet(set, offsets[index]))),
      targets,
      steps,
    };
  }

  private readFixed(
    layout: PackedLayout,
    key: KeyPlan,
    order: PlainOrder | undefined,
    bit: number,
    isOptional: boolean,
  ): RowPart {
    const isPlain = key.kind === KeyKind.Plain;
    if (!isPlain && key.kind !== KeyKind.Fixed) throw UNSUPPORTED_ROW;
    const places = layout.items.map((_item, index) => index);
    const targets = isPlain ? undefined : getTargets(key.sources);
    const isMovedAlike = targets?.every((target) =>
      target.every((place, index) => layout.items[place] === layout.items[index]),
    );
    if (isMovedAlike === false) throw UNSUPPORTED_ROW;
    const fields = order?.kind === "fields" ? order.fields : undefined;
    const getItemOrder = (index: number) => {
      if (order?.kind === "list") return order.item;
      if (order?.kind === "tuple") return order.items[index];
      return fields?.find((field) => field.position === index)?.order;
    };
    const parts = layout.items.map((item, index) =>
      this.read(
        item,
        isPlain ? PLAIN_KEY : key.items[index],
        getItemOrder(index),
        bit + layout.starts[index],
        isOptional,
      ),
    );
    const isListed = order?.kind === "list" || order?.kind === "tuple";
    return this.join(
      parts,
      isListed ? places : fields?.map((field) => field.position),
      (image, index) => (image === 0 || targets === undefined ? index : targets[image - 1][index]),
    );
  }

  private readList(
    layout: PackedLayout,
    key: KeyPlan,
    order: PlainOrder | undefined,
    bit: number,
    isOptional: boolean,
  ): RowPart {
    const item = layout.items[0];
    const isLong = layout.bits > PACKED_BITS;
    const isZeroAbsent = isOptional || isLong;
    const first = bit + (layout.starts[0] ?? 0);
    const itemOrder = resolveOrder(order?.kind === "list" ? order.item : undefined);
    const length = this.getLeafPart(layout.lengthBits, bit, NO_TABLE);
    const isSet = key.kind === KeyKind.Set;
    if (key.kind !== KeyKind.Plain && key.kind !== KeyKind.List && !isSet) throw UNSUPPORTED_ROW;
    if (isSet && item.bits === 0) throw UNSUPPORTED_ROW;
    const table = isSet ? this.addValueTable(item, key.items[0], itemOrder) : NO_TABLE;
    if (isSet && isZeroAbsent && !this.isFirstKept(item, table)) throw UNSUPPORTED_ROW;
    const items = Array.from({ length: layout.capacity }, (_slot, slot) => {
      const start = bit + layout.starts[slot];
      const part = isSet
        ? this.getLeafPart(item.bits, start, table, true, first)
        : this.read(
            item,
            key.kind === KeyKind.Plain ? PLAIN_KEY : key.items[0],
            itemOrder,
            start,
            isZeroAbsent,
          );
      for (const leaf of part.leaves) {
        leaf.isSetItem = isSet;
        if (!isZeroAbsent) leaf.presence = { bit: bit & 31, bits: layout.lengthBits, slot };
      }
      return part;
    });
    const places = [0, ...items.keys().map((slot) => slot + 1)];
    const isOrdered = order?.kind === "list" && order.isLengthFirst;
    const joined = this.join(
      [length, ...items],
      isSet ? [0] : isOrdered ? places : undefined,
      (_image, index) => index,
    );
    if (!isSet || layout.capacity === 0) return joined;
    const set = { length: 0, first: 1, capacity: layout.capacity };
    return {
      ...joined,
      sets: [set],
      steps: [...joined.steps, { leaf: undefined, set, isComparable: true }],
    };
  }

  private readTagged(
    layout: PackedLayout,
    key: KeyPlan,
    order: PlainOrder | undefined,
    bit: number,
    isOptional: boolean,
  ): RowPart {
    const isPlain = key.kind === KeyKind.Plain;
    if (!isPlain && key.kind !== KeyKind.Tagged) throw UNSUPPORTED_ROW;
    if (!isPlain && layout.bits <= TABLE_BITS && order !== undefined) {
      const table = this.addValueTable(layout, key, order);
      if (isOptional && !this.isFirstKept(layout, table)) throw UNSUPPORTED_ROW;
      return this.getLeafPart(layout.bits, bit, table);
    }
    const shapes = order?.kind === "tagged" ? order.shapes : undefined;
    const count = layout.lengths.length;
    const tagRanks = Array.from({ length: 2 ** layout.items[0].bits }, (_rank, tag) => {
      if (order?.kind !== "tagged" || tag >= count) return 0;
      return order.shapes.filter((_shape, other) => order.shapeOrder[tag * count + other] > 0)
        .length;
    });
    const isRanked = new Set(tagRanks.slice(0, count)).size === count;
    const tagTable = this.addTable(
      layout.items[0],
      (_image, code) => code,
      (code) => tagRanks[code],
    );
    const parts = layout.items.map((item, index) => {
      const start = bit + layout.starts[index];
      if (index === 0) return this.getLeafPart(item.bits, start, tagTable);
      const keys = isPlain
        ? [PLAIN_KEY]
        : key.shapes.flatMap((shape) => shape.slice(index - 1, index));
      const isShared = keys.every(
        (other) =>
          other === keys[0] || (other.kind === keys[0].kind && other.kind === KeyKind.Atom),
      );
      const arePlain = keys.every((other) => other.kind === KeyKind.Plain);
      if (!isShared && !arePlain) throw UNSUPPORTED_ROW;
      const fields = shapes?.flatMap((shape) => shape.filter((field) => field.position === index));
      const isOrderShared = fields?.every((field) => field.order.kind === fields[0].order.kind);
      return this.read(item, keys[0], isOrderShared ? fields?.[0]?.order : undefined, start, true);
    });
    const fields =
      shapes && getFieldOrder(shapes.map((shape) => shape.map((item) => item.position)));
    return this.join(
      parts,
      isRanked && fields !== undefined ? [0, ...fields] : undefined,
      (_image, index) => index,
    );
  }

  read(
    layout: PackedLayout,
    key: KeyPlan,
    given: PlainOrder | undefined,
    bit: number,
    isOptional: boolean,
  ): RowPart {
    const order = resolveOrder(given);
    switch (layout.kind) {
      case LayoutKind.Fixed:
        return this.readFixed(layout, key, order, bit, isOptional);
      case LayoutKind.List:
        return this.readList(layout, key, order, bit, isOptional);
      case LayoutKind.Tagged:
        return this.readTagged(layout, key, order, bit, isOptional);
    }
    if (key.kind === KeyKind.Atom) {
      const table = this.addAtomTable(layout);
      if (isOptional && !this.isFirstKept(layout, table)) throw UNSUPPORTED_ROW;
      return this.getLeafPart(layout.bits, bit, table);
    }
    if (key.kind !== KeyKind.Plain) throw UNSUPPORTED_ROW;
    return this.getLeafPart(layout.bits, bit, NO_TABLE, order?.kind === "number");
  }

  /** Reads words that no image moves or changes. */
  readWords(start: number, width: number): RowPart {
    const words = Array.from({ length: width }, (_word, index) =>
      this.getLeafPart(32, (start + index) * 32, NO_TABLE),
    );
    return this.join(words, undefined, (_image, index) => index);
  }
}

interface RowChunk {
  word: number;
  bit: number;
  bits: number;
  presence: Presence | undefined;
  leaves: { leaf: number; bit: number; bits: number; offset: number }[];
}

const isPresenceSame = (left: Presence | undefined, right: Presence | undefined) =>
  left === right || (left?.bit === right?.bit && left?.slot === right?.slot);

const getChunks = (leaves: RowLeaf[]): RowChunk[] => {
  const pieces = leaves
    .flatMap((leaf, index) => {
      const presence = leaf.presence;
      if (leaf.table !== NO_TABLE || leaf.bits <= CHUNK_BITS) {
        return [
          { word: leaf.word, leaf: index, bit: leaf.bit, bits: leaf.bits, offset: 0, presence },
        ];
      }
      return Array.from({ length: Math.ceil(leaf.bits / CHUNK_BITS) }, (_piece, piece) => ({
        word: leaf.word,
        leaf: index,
        bit: leaf.bit + piece * CHUNK_BITS,
        bits: Math.min(CHUNK_BITS, leaf.bits - piece * CHUNK_BITS),
        offset: piece * CHUNK_BITS,
        presence,
      }));
    })
    .toSorted((left, right) => left.word - right.word || left.bit - right.bit);
  const chunks: RowChunk[] = [];
  for (const piece of pieces) {
    const last = chunks.at(-1);
    const end = piece.bit + piece.bits;
    const isJoined =
      last !== undefined &&
      last.word === piece.word &&
      end - last.bit <= CHUNK_BITS &&
      isPresenceSame(last.presence, piece.presence);
    if (isJoined) {
      last.leaves.push(piece);
      last.bits = end - last.bit;
    } else {
      chunks.push({
        word: piece.word,
        bit: piece.bit,
        bits: piece.bits,
        presence: piece.presence,
        leaves: [piece],
      });
    }
  }
  return chunks;
};

const getMask = (bits: number) => (bits === 32 ? -1 : 2 ** bits - 1);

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

const copyWords = (source: Int32Array, start: number, count: number, target: Int32Array) => {
  for (let index = 0; index < count; index++) target[index] = source[(start + index) | 0] | 0;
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

/** The hashes of the parts of rows under each image, which add up to the hash of the image. */
class ImageTerms {
  readonly termCount: number;
  readonly wordStarts: Int32Array;
  readonly masks: Int32Array;
  readonly bits: Int32Array;
  /** The bits of the length of the list that a chunk is in, or 0. */
  readonly lengthMasks: Int32Array;
  readonly lengthBits: Int32Array;
  readonly listSlots: Int32Array;
  readonly slotStarts: Int32Array;
  readonly slots: Int32Array;
  readonly isSteady: Uint8Array;
  terms: Int32Array;
  /** The sums of the hashes of a row of zeros. */
  readonly blank: Int32Array;
  private readonly chunks: RowChunk[];
  private readonly part: RowPart;
  private readonly maps: Int32Array;
  private size: number;

  constructor(part: RowPart, maps: Int32Array, width: number) {
    const chunks = getChunks(part.leaves);
    const imageCount = part.targets.length;
    this.part = part;
    this.maps = maps;
    this.chunks = chunks;
    this.termCount = 2 * imageCount;
    this.wordStarts = new Int32Array(width + 1);
    for (const chunk of chunks) this.wordStarts[chunk.word + 1]++;
    for (let word = 0; word < width; word++) this.wordStarts[word + 1] += this.wordStarts[word];
    this.masks = Int32Array.from(chunks, (chunk) => getMask(chunk.bits) << chunk.bit);
    this.bits = Int32Array.from(chunks, (chunk) => chunk.bit);
    this.lengthMasks = Int32Array.from(chunks, (chunk) =>
      chunk.presence === undefined ? 0 : getMask(chunk.presence.bits) << chunk.presence.bit,
    );
    this.lengthBits = Int32Array.from(chunks, (chunk) => chunk.presence?.bit ?? 0);
    this.listSlots = Int32Array.from(chunks, (chunk) => chunk.presence?.slot ?? 0);
    this.slotStarts = new Int32Array(chunks.length);
    let slots = 0;
    for (const [index, chunk] of chunks.entries()) {
      this.slotStarts[index] = slots;
      slots += 2 ** chunk.bits + 1;
    }
    this.slots = new Int32Array(slots).fill(NO_ENTRY);
    this.isSteady = Uint8Array.from(chunks, (chunk) =>
      chunk.leaves.every(
        (piece) =>
          part.leaves[piece.leaf].table === NO_TABLE &&
          part.targets.every((target) => target[piece.leaf] === piece.leaf),
      )
        ? 1
        : 0,
    );
    this.terms = new Int32Array(64 * (this.termCount + 2));
    this.size = 0;
    this.blank = new Int32Array(this.termCount + 2);
    for (const [index, chunk] of chunks.entries()) {
      if (chunk.presence !== undefined) continue;
      const isSteady = this.isSteady[index] === 1;
      const start = isSteady ? this.termCount : 0;
      const end = isSteady ? start + 2 : this.termCount;
      for (let place = start; place < end; place += 2) {
        this.addTerm(chunk, (place - start) / 2, 0, 1, this.blank, place);
      }
    }
  }

  private addTerm(
    chunk: RowChunk,
    image: number,
    code: number,
    sign: number,
    terms: Int32Array,
    entry: number,
  ) {
    const leaves = this.part.leaves;
    const target = this.part.targets[image];
    for (const piece of chunk.leaves) {
      const leaf = leaves[piece.leaf];
      const value = (code >>> (piece.bit - chunk.bit)) & getMask(piece.bits);
      const start = leaf.table + image * 2 ** leaf.bits;
      const moved = leaf.table === NO_TABLE ? value : this.maps[start + value];
      const place = leaves[target[piece.leaf]].place + piece.offset;
      const first = mixHash(mixFirst(mixFirst(FIRST_SEED, place), moved));
      const second = mixHash(mixSecond(mixSecond(SECOND_SEED, place), moved));
      terms[entry] += Math.imul(first, sign);
      terms[entry + 1] += Math.imul(second, sign);
    }
  }

  /** Adds the hashes of a value of a chunk, less the ones of 0. In a list, 0 is for no item. */
  add(index: number, code: number): number {
    const chunk = this.chunks[index];
    const isListed = chunk.presence !== undefined;
    const stride = this.termCount + 2;
    if (this.size + stride > this.terms.length) {
      const terms = new Int32Array(this.terms.length * 2);
      terms.set(this.terms);
      this.terms = terms;
    }
    const entry = this.size;
    this.size += stride;
    const isSteady = this.isSteady[index] === 1;
    const start = isSteady ? entry + this.termCount : entry;
    const end = isSteady ? start + 2 : start + this.termCount;
    for (let place = start; place < end && (code > 0 || !isListed); place += 2) {
      const image = (place - start) / 2;
      this.addTerm(chunk, image, isListed ? code - 1 : code, 1, this.terms, place);
      if (!isListed) this.addTerm(chunk, image, 0, -1, this.terms, place);
    }
    this.slots[this.slotStarts[index] + code] = entry;
    return entry;
  }
}

interface RowRecords {
  start: number;
  width: number;
  /** Adds the hash of a record under each image. */
  addHashes: (id: number, terms: Int32Array, start: number) => void;
  terms: Int32Array;
  isKnown: Uint8Array;
}

/** Hashes rows so that the images that `SYMMETRY` gives a state have the same hash, and writes the image that TLC keeps. */
export class RowImages {
  /** Whether every variable has an order that `represent` can compare. */
  readonly isOrdered: boolean;
  private readonly rows: PackedStates;
  private readonly width: number;
  private readonly imageCount: number;
  private readonly terms: ImageTerms;
  private readonly records: (RowRecords | undefined)[];
  private readonly kept: Int32Array;
  private readonly keptSums: Int32Array;
  private readonly sums: Int32Array;
  private readonly found: Int32Array;
  private readonly plainHash: Int32Array;
  private readonly arena: Arena;
  private readonly hashPlain: (state: Plain[], arena: Arena, hash: Int32Array) => void;
  private readonly leafCount: number;
  private readonly words: Int32Array;
  private readonly bits: Int32Array;
  private readonly masks: Int32Array;
  private readonly tables: Int32Array;
  private readonly lengthMasks: Int32Array;
  private readonly lengthBits: Int32Array;
  private readonly listSlots: Int32Array;
  private readonly maps: Int32Array;
  private readonly ranks: Int32Array;
  private readonly targets: Int32Array;
  private readonly moved: Int32Array;
  private readonly movedSets: RowSet[];
  private readonly steadyMasks: Int32Array;
  private readonly steps: RowStep[];
  private readonly stepLeaves: Int32Array;
  private readonly listed: Int32Array;
  private sorted: Int32Array;
  private smallest: Int32Array;

  constructor(
    key: StateKeyPlan,
    image: StateImagePlan,
    inputs: CodeInputs,
    recPools: RecPool[],
    rows: PackedStates,
  ) {
    const plan = rows.plan;
    const reader = new RowReader(inputs);
    const imageCount = reader.imageCount;
    const width = plan.width;
    const records: (RowRecords | undefined)[] = Array.from({ length: width }, () => undefined);
    const recordHasher = createRecordHasher(key, inputs, recPools);
    const parts = plan.variables.map((variable, index): RowPart => {
      const place = key.variables.indexOf(index);
      const keyPlan = key.plans[place];
      const order = image.plans[image.variables.indexOf(index)]?.order;
      if (variable.kind === RowKind.Records) {
        const capacity = variable.width * 32;
        const item: RowRecords = {
          start: variable.start,
          width: variable.width,
          addHashes: (id, terms, start) => recordHasher(place, id, terms, start),
          terms: new Int32Array(capacity * 2 * imageCount),
          isKnown: new Uint8Array(capacity),
        };
        records.fill(item, variable.start, variable.start + variable.width);
        return reader.readWords(0, 0);
      }
      if (variable.layout !== undefined) {
        return reader.read(variable.layout, keyPlan, order, variable.start * 32, false);
      }
      if (keyPlan.kind === KeyKind.Plain) return reader.readWords(variable.start, variable.width);
      if (keyPlan.kind !== KeyKind.Atom || inputs.texts.length > 2 ** CHUNK_BITS) {
        throw UNSUPPORTED_ROW;
      }
      const atom: PackedLayout = {
        kind: LayoutKind.Number,
        bits: CHUNK_BITS,
        low: 0,
        items: [],
        starts: [],
        lengthBits: 0,
        capacity: 0,
        lengths: [],
        others: [],
      };
      return reader.read(atom, keyPlan, order, variable.start * 32, false);
    });
    const offsets: number[] = [];
    let leafCount = 0;
    for (const part of parts) {
      offsets.push(leafCount);
      leafCount += part.leaves.length;
    }
    const leaves = parts.flatMap((part) => part.leaves);
    const targets = Array.from({ length: imageCount }, (_target, number) =>
      Int32Array.from(
        parts.flatMap((part, index) =>
          Array.from(part.targets[number], (target) => target + offsets[index]),
        ),
      ),
    );
    const sets = parts.flatMap((part, index) =>
      part.sets.map((set) => moveSet(set, offsets[index])),
    );
    const maps = Int32Array.from(reader.maps);
    this.rows = rows;
    this.width = width;
    this.imageCount = imageCount;
    this.records = records;
    this.terms = new ImageTerms({ leaves, sets, targets, steps: [] }, maps, width);
    this.kept = new Int32Array(width);
    this.keptSums = this.terms.blank.slice();
    this.sums = new Int32Array(2 * imageCount + 2);
    this.found = new Int32Array(HASHED_WORDS);
    this.plainHash = new Int32Array(2);
    this.arena = createArena();
    this.hashPlain = createKeyHasher(key, inputs, recPools).hashKey;
    this.leafCount = leafCount;
    this.words = Int32Array.from(leaves, (leaf) => leaf.word);
    this.bits = Int32Array.from(leaves, (leaf) => leaf.bit);
    this.masks = Int32Array.from(leaves, (leaf) => getMask(leaf.bits));
    this.tables = Int32Array.from(leaves, (leaf) => leaf.table);
    this.lengthMasks = Int32Array.from(leaves, (leaf) => getMask(leaf.presence?.bits ?? 0));
    this.lengthBits = Int32Array.from(leaves, (leaf) => leaf.presence?.bit ?? 0);
    this.listSlots = Int32Array.from(leaves, (leaf) => leaf.presence?.slot ?? NO_ENTRY);
    this.maps = maps;
    this.ranks = Int32Array.from(reader.ranks);
    this.targets = new Int32Array(imageCount * leafCount);
    for (const [number, target] of targets.entries()) this.targets.set(target, number * leafCount);
    const isMoved = leaves.map(
      (leaf, index) =>
        leaf.isSetItem ||
        targets.some((target) => target[index] !== index) ||
        (leaf.table !== NO_TABLE && this.isMapped(leaf)),
    );
    this.moved = Int32Array.from(
      leaves.flatMap((leaf, index) => (isMoved[index] && !leaf.isSetItem ? [index] : [])),
    );
    this.movedSets = sets;
    this.steadyMasks = new Int32Array(width);
    for (const [index, leaf] of leaves.entries()) {
      if (!isMoved[index]) this.steadyMasks[leaf.word] |= getMask(leaf.bits) << leaf.bit;
    }
    this.steps = image.variables
      .flatMap((variable) => parts[variable].steps.map((step) => moveStep(step, offsets[variable])))
      .filter((step) => step.set !== undefined || isMoved[step.leaf]);
    this.isOrdered =
      records.every((item) => item === undefined) && this.steps.every((step) => step.isComparable);
    this.stepLeaves = new Int32Array(this.steps.length * imageCount);
    for (const [index, step] of this.steps.entries()) {
      const leaf = step.set === undefined ? step.leaf : step.set.first;
      for (const [number, target] of targets.entries()) {
        this.stepLeaves[index * imageCount + number] = target.indexOf(leaf);
      }
    }
    const capacity = Math.max(1, ...sets.map((set) => set.capacity));
    this.listed = new Int32Array(imageCount);
    this.sorted = new Int32Array(capacity);
    this.smallest = new Int32Array(capacity);
  }

  private isMapped(leaf: RowLeaf): boolean {
    const size = 2 ** leaf.bits;
    for (let index = 0; index < this.imageCount * size; index++) {
      if (this.maps[leaf.table + index] !== index % size) return true;
    }
    return false;
  }

  private isPresent(states: Int32Array, start: number, leaf: number): boolean {
    const length =
      (states[start + this.words[leaf]] >>> this.lengthBits[leaf]) & this.lengthMasks[leaf];
    return length > this.listSlots[leaf];
  }

  private addRecords(
    item: RowRecords,
    word: number,
    now: number,
    before: number,
    sums: Int32Array,
  ) {
    const count = 2 * this.imageCount;
    const first = ((word - item.start) << 5) | 0;
    const terms = item.terms;
    for (let rest = now ^ before; rest !== 0; rest &= rest - 1) {
      const bit = rest & -rest;
      const id = (first + 31 - Math.clz32(bit)) | 0;
      const start = Math.imul(id, count);
      if (item.isKnown[id] === 0) {
        item.addHashes(id, terms, start);
        item.isKnown[id] = 1;
      }
      const sign = (now & bit) === 0 ? -1 : 1;
      for (let index = 0; index < count; index++) {
        sums[index] = (sums[index] + Math.imul(terms[start + index], sign)) | 0;
      }
    }
  }

  private addChanges(states: Int32Array, start: number, sums: Int32Array) {
    const terms = this.terms;
    const width = this.width;
    const kept = this.kept;
    const wordStarts = terms.wordStarts;
    const masks = terms.masks;
    const bits = terms.bits;
    const slots = terms.slots;
    const slotStarts = terms.slotStarts;
    const isSteady = terms.isSteady;
    const lengthMasks = terms.lengthMasks;
    const lengthBits = terms.lengthBits;
    const listSlots = terms.listSlots;
    const termCount = terms.termCount;
    for (let word = 0; word < width; word++) {
      const now = states[start + word] | 0;
      const before = kept[word] | 0;
      const difference = now ^ before;
      if (difference === 0) continue;
      const records = this.records[word];
      if (records !== undefined) {
        this.addRecords(records, word, now, before, sums);
        continue;
      }
      const end = wordStarts[word + 1] | 0;
      for (let chunk = wordStarts[word] | 0; chunk < end; chunk++) {
        const mask = masks[chunk] | 0;
        const lengthMask = lengthMasks[chunk] | 0;
        if ((difference & (mask | lengthMask)) === 0) continue;
        const bit = bits[chunk] | 0;
        const first = slotStarts[chunk] | 0;
        let code = ((now & mask) >>> bit) | 0;
        let other = ((before & mask) >>> bit) | 0;
        if (lengthMask !== 0) {
          const slot = listSlots[chunk] | 0;
          const lengthBit = lengthBits[chunk] | 0;
          code = (now & lengthMask) >>> lengthBit > slot ? (code + 1) | 0 : 0;
          other = (before & lengthMask) >>> lengthBit > slot ? (other + 1) | 0 : 0;
          if (code === other) continue;
        }
        let added = slots[first + code] | 0;
        if (added === NO_ENTRY) added = terms.add(chunk, code);
        let removed = slots[first + other] | 0;
        if (removed === NO_ENTRY) removed = terms.add(chunk, other);
        const from = isSteady[chunk] === 1 ? termCount : 0;
        const last = isSteady[chunk] === 1 ? termCount + 2 : termCount;
        addTerms(sums, terms.terms, added, removed, from, last);
      }
    }
  }

  private keep(states: Int32Array, start: number) {
    this.addChanges(states, start, this.keptSums);
    copyWords(states, start, this.width, this.kept);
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
    const keptSums = this.keptSums;
    const termCount = this.terms.termCount;
    const sumCount = sums.length;
    if (!rows.isEscaped(parents, parent)) this.keep(parents, parent);
    for (let item = from; item < end; item = (item + HASHED_WORDS) | 0) {
      const place = list[item] | 0;
      if (rows.isEscaped(states, place)) {
        this.hashPlain(rows.read(states, place), this.arena, this.plainHash);
        list[item + 1] = this.plainHash[0];
        list[item + 2] = this.plainHash[1];
        continue;
      }
      copyWords(keptSums, 0, sumCount, sums);
      this.addChanges(states, place, sums);
      setSmallest(sums, termCount, list, item);
    }
  }

  hashRow(states: Int32Array, start: number, hash: Int32Array) {
    this.found[0] = start;
    this.hash(states, start, states, this.found, 0, HASHED_WORDS);
    hash[0] = this.found[1];
    hash[1] = this.found[2];
  }

  private sortItems(
    states: Int32Array,
    start: number,
    leaf: number,
    image: number,
    count: number,
    sorted: Int32Array,
  ) {
    const words = this.words;
    const bits = this.bits;
    const mask = this.masks[leaf] | 0;
    const table = (this.tables[leaf] + Math.imul(image, mask + 1)) | 0;
    const ranks = this.ranks;
    for (let index = 0; index < count; index++) {
      const from = (leaf + index) | 0;
      const code = (states[start + words[from]] >>> bits[from]) & mask;
      const rank = ranks[table + code] | 0;
      let place = index | 0;
      while (place > 0 && sorted[place - 1] > rank) {
        sorted[place] = sorted[place - 1] | 0;
        place = (place - 1) | 0;
      }
      sorted[place] = rank;
    }
  }

  private keepSmallestSets(
    states: Int32Array,
    start: number,
    set: RowSet,
    first: number,
    count: number,
  ): number {
    const listed = this.listed;
    const stepLeaves = this.stepLeaves;
    let kept = 0;
    for (let index = 0; index < count; index++) {
      const image = listed[index] | 0;
      const leaf = stepLeaves[first + image] | 0;
      const from = (leaf + set.length - set.first) | 0;
      const size = (states[start + this.words[from]] >>> this.bits[from]) & this.masks[from];
      const sorted = this.sorted;
      const smallest = this.smallest;
      this.sortItems(states, start, leaf, image, size, sorted);
      let difference = kept === 0 ? -1 : 0;
      for (let item = 0; item < size && difference === 0; item++) {
        difference = (sorted[item] - smallest[item]) | 0;
      }
      if (difference > 0) continue;
      if (difference < 0) {
        kept = 0;
        this.sorted = smallest;
        this.smallest = sorted;
      }
      listed[kept] = image;
      kept = (kept + 1) | 0;
    }
    return kept;
  }

  private findSmallest(states: Int32Array, start: number): number {
    const listed = this.listed;
    const imageCount = this.imageCount;
    const stepLeaves = this.stepLeaves;
    const words = this.words;
    const bits = this.bits;
    const masks = this.masks;
    const tables = this.tables;
    const ranks = this.ranks;
    const steps = this.steps;
    let count = imageCount;
    for (let image = 0; image < imageCount; image++) listed[image] = image;
    for (let index = 0; index < steps.length && count > 1; index++) {
      const first = Math.imul(index, imageCount);
      const set = steps[index].set;
      if (set !== undefined) {
        count = this.keepSmallestSets(states, start, set, first, count);
        continue;
      }
      const leaf = stepLeaves[(first + listed[0]) | 0] | 0;
      if (!this.isPresent(states, start, leaf)) continue;
      const mask = masks[leaf] | 0;
      const table = tables[leaf] | 0;
      let smallest = 0;
      let kept = 0;
      for (let place = 0; place < count; place++) {
        const image = listed[place] | 0;
        const from = stepLeaves[first + image] | 0;
        const code = (states[start + words[from]] >>> bits[from]) & mask;
        const rank =
          table === NO_TABLE ? code : ranks[table + Math.imul(image, mask + 1) + code] | 0;
        if (kept > 0 && rank > smallest) continue;
        if (rank !== smallest) kept = 0;
        smallest = rank;
        listed[kept] = image;
        kept = (kept + 1) | 0;
      }
      count = kept;
    }
    return listed[0] | 0;
  }

  private writeSet(
    states: Int32Array,
    start: number,
    set: RowSet,
    image: number,
    target: Int32Array,
    to: number,
  ) {
    const words = this.words;
    const bits = this.bits;
    const maps = this.maps;
    const ranks = this.ranks;
    const sorted = this.sorted;
    const first = set.first;
    const size = (states[start + words[set.length]] >>> bits[set.length]) & this.masks[set.length];
    const mask = this.masks[first] | 0;
    const plain = this.tables[first] | 0;
    const table = (plain + Math.imul(image, mask + 1)) | 0;
    for (let index = 0; index < size; index++) {
      const from = (first + index) | 0;
      const code = maps[table + ((states[start + words[from]] >>> bits[from]) & mask)] | 0;
      const rank = ranks[plain + code] | 0;
      let place = index | 0;
      while (place > 0 && ranks[plain + sorted[place - 1]] > rank) {
        sorted[place] = sorted[place - 1] | 0;
        place = (place - 1) | 0;
      }
      sorted[place] = code;
    }
    const moved = this.targets[Math.imul(image, this.leafCount) + first] | 0;
    for (let index = 0; index < size; index++) {
      const leaf = (moved + index) | 0;
      target[to + words[leaf]] |= sorted[index] << bits[leaf];
    }
  }

  /** Writes the image of a state that TLC keeps, the smallest. */
  represent(states: Int32Array, start: number, target: Int32Array, to: number) {
    const image = this.findSmallest(states, start) | 0;
    const width = this.width;
    const steadyMasks = image === 0 ? undefined : this.steadyMasks;
    for (let word = 0; word < width; word++) {
      const mask = steadyMasks === undefined ? -1 : steadyMasks[word];
      target[to + word] = states[start + word] & mask;
    }
    if (image === 0) return;
    const words = this.words;
    const bits = this.bits;
    const masks = this.masks;
    const tables = this.tables;
    const maps = this.maps;
    const moved = this.moved;
    const targets = this.targets;
    const first = Math.imul(image, this.leafCount);
    for (let index = 0; index < moved.length; index++) {
      const leaf = moved[index] | 0;
      const mask = masks[leaf] | 0;
      const table = tables[leaf] | 0;
      if (!this.isPresent(states, start, leaf)) continue;
      let code = (states[start + words[leaf]] >>> bits[leaf]) & mask;
      if (table !== NO_TABLE) code = maps[table + Math.imul(image, mask + 1) + code] | 0;
      if (code === 0) continue;
      const place = targets[first + leaf] | 0;
      target[to + words[place]] |= code << bits[place];
    }
    for (let index = 0; index < this.movedSets.length; index++) {
      this.writeSet(states, start, this.movedSets[index], image, target, to);
    }
  }
}

/** Gives the hashes and images of rows, or undefined if an image changes them in another way. */
export const createRowImages = (
  key: StateKeyPlan,
  image: StateImagePlan,
  inputs: CodeInputs,
  recPools: RecPool[],
  rows: PackedStates,
): RowImages | undefined => {
  if (inputs.atoms.length >= MAXIMUM_ROW_IMAGES) return undefined;
  try {
    return new RowImages(key, image, inputs, recPools, rows);
  } catch (error) {
    if (error === UNSUPPORTED_ROW) return undefined;
    throw error;
  }
};

/** Fingerprints the images of rows that TLC keeps. */
export const fingerprintImages = (
  images: RowImages,
  rows: PackedStates,
  fingerprinter: WordFingerprinter,
  fingerprintPlain: (states: Int32Array, start: number) => Int32Array,
): WordFingerprinter => {
  const width = rows.plan.width;
  const written = new Int32Array(BATCH_ROWS * width);
  const lows = fingerprinter.lows;
  const highs = fingerprinter.highs;
  return {
    lows,
    highs,
    fingerprint: (states, start, count) => {
      for (let lane = 0; lane < count; lane++) {
        const place = (start + Math.imul(lane, width)) | 0;
        const isPlain = rows.isEscaped(states, place);
        if (isPlain) written.fill(0, lane * width, (lane + 1) * width);
        else images.represent(states, place, written, Math.imul(lane, width));
      }
      fingerprinter.fingerprint(written, 0, count);
      for (let lane = 0; lane < count; lane++) {
        const place = (start + Math.imul(lane, width)) | 0;
        if (!rows.isEscaped(states, place)) continue;
        const words = fingerprintPlain(states, place);
        lows[lane] = words[0];
        highs[lane] = words[1];
      }
    },
  };
};
