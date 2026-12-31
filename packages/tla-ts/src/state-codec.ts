import { ATOM_ESCAPE, HashKind, INTEGER_ESCAPE, PlanKind } from "./rule-plans";
import {
  addComponent,
  type ComponentTable,
  ComponentValues,
  findComponent,
  getComponentStart,
  markVaried,
  MISSING_COMPONENT,
} from "./state-components";
import {
  addPage,
  ATOM_BASE,
  ANY_CHANGES,
  createArena,
  DEOPT,
  hashBoolArray,
  hashBytes,
  hashIntArray,
  mixHash,
  RESERVED_BYTES,
  writeVarint,
  type Arena,
  type Cursor,
  type Plain,
} from "./typed-tier-runtime";

/** How the bytes of a value are laid out. */
export interface StatePlan {
  kind: number;
  byteCount: number;
  isRecursive: boolean;
  items: StatePlan[];
  shapes: StatePlan[][];
}

/** A plan whose fields native code reads directly, also when the plan came from another thread. */
export class PlanNode {
  readonly kind: number;
  readonly byteCount: number;
  readonly isRecursive: boolean;
  readonly items: PlanNode[];
  readonly shapes: PlanNode[][];
  readonly fields: Int32Array;

  constructor(plan: StatePlan, nodes: Map<StatePlan, PlanNode>) {
    nodes.set(plan, this);
    this.kind = plan.kind;
    this.byteCount = plan.byteCount;
    this.isRecursive = plan.isRecursive;
    this.items = plan.items.map((item) => getPlanNode(item, nodes));
    this.shapes = plan.shapes.map((shape) => shape.map((item) => getPlanNode(item, nodes)));
    const isFlat =
      plan.kind === PlanKind.Fixed &&
      plan.items.every((item) => item.kind <= PlanKind.Mixed && item.kind !== PlanKind.Packed);
    this.fields = Int32Array.from(isFlat ? plan.items.map((item) => item.kind) : []);
  }
}

export const getPlanNode = (plan: StatePlan, nodes: Map<StatePlan, PlanNode>): PlanNode =>
  nodes.get(plan) ?? new PlanNode(plan, nodes);

export interface VariablePlan {
  plan: StatePlan;
  hashKind: number;
}

export interface StateCodec {
  /** The place is where the state was hashed last, or -1. */
  encode: (state: Plain[], arena: Arena, changes?: number, place?: number) => void;
  hash: (state: Plain[], arena: Arena, hash: Int32Array, changes?: number, place?: number) => void;
  decode: (cursor: Cursor) => Plain[];
  /** Whether a state is the last one that the codec read. */
  isLastRead?: (state: Plain[]) => boolean;
  getNumbers?: (state: Plain[]) => Int32Array | undefined;
  getHashedNumber?: (value: Plain, variable: number) => number;
}

export interface CodecPlan {
  /** For states whose variables are all 32-bit words. */
  areWordsBooleans: boolean[] | undefined;
  variables: VariablePlan[];
  /** Where states keep the values of variables that aren't words, or undefined if each state has its own. */
  components: ComponentTable | undefined;
  isInPlace: boolean;
}

const getItems = (value: Plain): Plain[] => {
  if (!Array.isArray(value)) throw DEOPT;
  return value;
};

export const isNumbers = (items: Plain[]): items is number[] =>
  items.length === 0 || typeof items[0] === "number";

const isBooleans = (items: Plain[]): items is boolean[] =>
  items.length === 0 || typeof items[0] === "boolean";

const isRows = (items: Plain[]): items is number[][] =>
  items.length === 0 || Array.isArray(items[0]);

const toWord = (value: Plain): number => {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  throw DEOPT;
};

const getWord = (plan: PlanNode, value: Plain) =>
  plan.kind === PlanKind.Option && typeof value === "number" ? value + 2 : toWord(value);

const copyBytes = (
  source: Uint8Array,
  sourceWords: Int32Array,
  start: number,
  end: number,
  target: Uint8Array,
  targetWords: Int32Array,
  offset: number,
): number => {
  let place = offset | 0;
  let index = start | 0;
  const isAligned = ((place ^ index) & 3) === 0;
  const aligned = (index + 3) & ~3;
  const last = end | 0;
  const head = isAligned && aligned < last ? aligned : last;
  while (index < head) {
    target[place] = source[index];
    index = (index + 1) | 0;
    place = (place + 1) | 0;
  }
  if (index === last) return place;
  const lastWord = (last + 3) >> 2;
  const shift = (place - index) >> 2;
  for (let word = index >> 2; word < lastWord; word = (word + 1) | 0) {
    targetWords[word + shift] = sourceWords[word];
  }
  return (place + last - index) | 0;
};

const writeMixed = (data: Uint8Array, start: number, value: number): number => {
  let offset = start | 0;
  if (value >= ATOM_BASE) {
    const atom = (value - ATOM_BASE) | 0;
    if (atom < 64) {
      data[offset] = atom + 64;
      return (offset + 1) | 0;
    }
    data[offset] = ATOM_ESCAPE;
    offset = (offset + 1) | 0;
    if (atom >= 128) return writeVarint(data, offset, atom);
    data[offset] = atom;
    return (offset + 1) | 0;
  }
  if (value >= 0 && value < 64) {
    data[offset] = value;
    return (offset + 1) | 0;
  }
  data[offset] = INTEGER_ESCAPE;
  offset = (offset + 1) | 0;
  if (value < 0 || value >= 128) return writeVarint(data, offset, value);
  data[offset] = value;
  return (offset + 1) | 0;
};

const writeFields = (
  data: Uint8Array,
  start: number,
  fields: Int32Array,
  items: Plain[],
): number => {
  let offset = start | 0;
  const length = fields.length;
  for (let index = 0; index < length; index = (index + 1) | 0) {
    const kind = fields[index] | 0;
    const item = items[index];
    let value = 0;
    if (typeof item === "number") value = kind === PlanKind.Option ? item + 2 : item;
    else if (typeof item === "boolean") value = item ? 1 : 0;
    else throw DEOPT;
    if (kind === PlanKind.Mixed) {
      offset = writeMixed(data, offset, value) | 0;
    } else if ((value >= 0 && value < 128) || kind === PlanKind.Boolean) {
      data[offset] = value;
      offset = (offset + 1) | 0;
    } else {
      offset = writeVarint(data, offset, value) | 0;
    }
  }
  return offset;
};

/** The first word of a state that has its own values, where others have the number of one. */
const PLAIN_MARK = -1;

export class StateWriter {
  arena: Arena;
  data: Uint8Array;
  words: Int32Array;
  offset: number;

  constructor(arena: Arena) {
    this.arena = arena;
    this.data = arena.data;
    this.words = arena.words;
    this.offset = arena.size | 0;
  }

  start(arena: Arena) {
    this.arena = arena;
    arena.start = arena.size;
    if ((((arena.size | 0) + RESERVED_BYTES) | 0) > arena.data.length) addPage(arena);
    this.data = arena.data;
    this.words = arena.words;
    this.offset = arena.size | 0;
  }

  mark() {
    this.words[this.offset >> 2] = PLAIN_MARK;
    this.offset = (this.offset + 4) | 0;
  }

  reserve(length: number) {
    if ((((this.offset | 0) + length + RESERVED_BYTES) | 0) <= this.data.length) return;
    this.arena.size = this.offset;
    addPage(this.arena);
    this.data = this.arena.data;
    this.words = this.arena.words;
    this.offset = this.arena.size | 0;
  }

  writeByte(value: number) {
    const offset = this.offset | 0;
    this.data[offset] = value;
    this.offset = (offset + 1) | 0;
  }

  writeNumber(value: number) {
    const offset = this.offset | 0;
    if (value >= 0 && value < 128) {
      this.data[offset] = value;
      this.offset = (offset + 1) | 0;
    } else {
      this.offset = writeVarint(this.data, offset, value) | 0;
    }
  }

  copy(source: Uint8Array, sourceWords: Int32Array, start: number, end: number) {
    this.reserve((end - start) | 0);
    this.offset =
      copyBytes(source, sourceWords, start | 0, end | 0, this.data, this.words, this.offset | 0) |
      0;
  }

  write(plan: PlanNode, value: Plain) {
    switch (plan.kind) {
      case 0 satisfies typeof PlanKind.Scalar:
        this.writeNumber(toWord(value));
        return;
      case 1 satisfies typeof PlanKind.Boolean:
        this.writeByte(toWord(value));
        return;
      case 2 satisfies typeof PlanKind.Option:
        this.writeNumber(getWord(plan, value));
        return;
      case 3 satisfies typeof PlanKind.Packed: {
        const word = toWord(value);
        const byteCount = plan.byteCount;
        for (let index = 0; index < byteCount; index++) {
          this.writeByte(word >>> (index << 3));
        }
        return;
      }
      case 4 satisfies typeof PlanKind.Mixed:
        this.offset = writeMixed(this.data, this.offset | 0, toWord(value)) | 0;
        return;
      case 5 satisfies typeof PlanKind.List: {
        const items = getItems(value);
        const item = plan.items[0];
        const length = items.length;
        this.writeNumber(length);
        for (let index = 0; index < length; index++) {
          this.reserve(0);
          this.write(item, items[index]);
        }
        return;
      }
      case 6 satisfies typeof PlanKind.Fixed: {
        const items = getItems(value);
        if (plan.fields.length > 0) {
          this.offset = writeFields(this.data, this.offset | 0, plan.fields, items) | 0;
          return;
        }
        const plans = plan.items;
        const length = plans.length;
        for (let index = 0; index < length; index++) this.write(plans[index], items[index]);
        return;
      }
      case 7 satisfies typeof PlanKind.Tagged: {
        if (plan.isRecursive) this.reserve(0);
        const items = getItems(value);
        const tag = toWord(items[0]);
        const plans = plan.shapes[tag];
        const length = plans.length;
        this.writeByte(tag);
        for (let index = 0; index < length; index++) this.write(plans[index], items[index + 1]);
        return;
      }
      case 8 satisfies typeof PlanKind.Tuple: {
        if (typeof value === "number") {
          this.writeByte(0);
          this.writeNumber(value);
          return;
        }
        const items = getItems(value);
        const plans = plan.items;
        const length = items.length;
        this.writeNumber(length + 1);
        for (let index = 0; index < length; index++) this.write(plans[index], items[index]);
        return;
      }
    }
  }

  writeList(
    item: PlanNode,
    items: Plain[],
    earlier: Plain[],
    source: Uint8Array,
    sourceWords: Int32Array,
    start: number,
    itemStarts: Int32Array,
    end: number,
  ) {
    const length = items.length | 0;
    const known = earlier.length | 0;
    const shift = known > 1 && length > 0 && items[0] === earlier[1] ? 1 : 0;
    const most = Math.min(known, (length + shift) | 0) | 0;
    this.writeNumber(length);
    let index = 0;
    while (index < length) {
      const first = (index + shift) | 0;
      let next = first;
      while (next < most && Object.is(items[(next - shift) | 0], earlier[next]))
        next = (next + 1) | 0;
      if (next === first) {
        this.reserve(0);
        this.write(item, items[index]);
        index = (index + 1) | 0;
        continue;
      }
      const copied = (start + (itemStarts[first] | 0)) | 0;
      const last = next < known ? (start + (itemStarts[next] | 0)) | 0 : end | 0;
      this.copy(source, sourceWords, copied, last);
      index = (next - shift) | 0;
    }
  }

  finish() {
    const data = this.data;
    let offset = this.offset | 0;
    while ((offset & 3) !== 0) {
      data[offset] = 0;
      offset = (offset + 1) | 0;
    }
    this.offset = offset;
    this.arena.size = offset;
  }
}

const MAXIMUM_READ_PARTS = 256;

class ReadPart {
  readonly plan: PlanNode;
  readonly parts: ReadPart[];
  start: number;
  length: number;
  itemStarts: Int32Array;
  itemCount: number;

  constructor(plan: PlanNode, parts: ReadPart[], itemStarts: Int32Array) {
    this.plan = plan;
    this.parts = parts;
    this.start = 0;
    this.length = 0;
    this.itemStarts = itemStarts;
    this.itemCount = 0;
  }
}

const isSharedList = (plan: PlanNode) =>
  plan.kind === PlanKind.List && plan.items[0].kind > PlanKind.Mixed;

const createReadPart = (plan: PlanNode, budget: { parts: number }): ReadPart => {
  budget.parts--;
  const isSplit =
    plan.kind === PlanKind.Fixed &&
    plan.items.length <= budget.parts &&
    plan.items.every((item) => item.kind > PlanKind.Mixed);
  return new ReadPart(
    plan,
    isSplit ? plan.items.map((item) => createReadPart(item, budget)) : [],
    new Int32Array(isSharedList(plan) ? 16 : 0),
  );
};

const countSharedBytes = (
  words: Int32Array,
  first: number,
  earlier: Int32Array,
  length: number,
): number => {
  const most = (length + 3) >> 2;
  const left = (words.length - first) | 0;
  const count = most < left ? most : left;
  let shared = count << 2;
  for (let index = 0; index < count; index = (index + 1) | 0) {
    const change = words[(first + index) | 0] ^ earlier[index];
    if (change !== 0) {
      shared = ((index << 2) + ((31 - Math.clz32(change & -change)) >> 3)) | 0;
      break;
    }
  }
  return shared < length ? shared : length | 0;
};

class StateReader {
  data: Uint8Array;
  offset: number;
  earlier: Uint8Array;
  earlierWords: Int32Array;
  source: Uint8Array;
  sourceWords: Int32Array;
  start: number;
  sharedLength: number;
  earlierLength: number;

  constructor() {
    this.data = new Uint8Array(0);
    this.offset = 0;
    this.earlierWords = new Int32Array(64);
    this.earlier = new Uint8Array(this.earlierWords.buffer);
    this.source = this.data;
    this.sourceWords = new Int32Array(0);
    this.start = 0;
    this.sharedLength = 0;
    this.earlierLength = 0;
  }

  open(data: Uint8Array, start: number, isRepeating: boolean) {
    this.data = data;
    this.offset = start | 0;
    this.start = start | 0;
    if (data !== this.source) {
      this.source = data;
      this.sourceWords = new Int32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
    }
    this.sharedLength = isRepeating
      ? countSharedBytes(this.sourceWords, start >> 2, this.earlierWords, this.earlierLength) | 0
      : 0;
  }

  keep(start: number, end: number) {
    const length = (end - start) | 0;
    this.earlierLength = length;
    const first = start >> 2;
    const count = (length + 3) >> 2;
    if (count > this.earlierWords.length) {
      this.earlierWords = new Int32Array(2 * count);
      this.earlier = new Uint8Array(this.earlierWords.buffer);
    }
    const words = this.sourceWords;
    const kept = this.earlierWords;
    for (let index = 0; index < count; index = (index + 1) | 0) {
      kept[index] = words[(first + index) | 0];
    }
  }

  isRepeated(start: number, length: number): boolean {
    const offset = this.offset;
    if (((offset - this.start) | 0) === start && start <= this.sharedLength) {
      return ((start + length) | 0) <= this.sharedLength;
    }
    const data = this.data;
    const earlier = this.earlier;
    if (((offset + length) | 0) > data.length) return false;
    for (let index = 0; index < length; index = (index + 1) | 0) {
      if (data[offset + index] !== earlier[start + index]) return false;
    }
    return true;
  }

  readPart(part: ReadPart, earlierStart: number, value: Plain): Plain {
    if (this.isRepeated(earlierStart, part.length)) {
      this.offset = (this.offset + part.length) | 0;
      return value;
    }
    const start = this.offset;
    const parts = part.parts;
    if (parts.length === 0) {
      const read =
        part.itemStarts.length > 0
          ? this.readList(part, earlierStart, getItems(value))
          : this.read(part.plan);
      part.length = (this.offset - start) | 0;
      return read;
    }
    const values = getItems(value);
    const items: Plain[] = [];
    for (let index = 0; index < parts.length; index++) {
      const inner = parts[index];
      const innerStart = (this.offset - start) | 0;
      items[index] = this.readPart(inner, (earlierStart + inner.start) | 0, values[index]);
      inner.start = innerStart | 0;
    }
    part.length = (this.offset - start) | 0;
    return items;
  }

  readList(part: ReadPart, earlierStart: number, earlier: Plain[]): Plain[] {
    const start = this.offset;
    const count = this.readNumber() | 0;
    const plan = part.plan.items[0];
    const known = Math.min(part.itemCount, earlier.length) | 0;
    if (count >= part.itemStarts.length) {
      const grown = new Int32Array(2 * count);
      grown.set(part.itemStarts);
      part.itemStarts = grown;
    }
    const starts = part.itemStarts;
    const partLength = part.length;
    const most = Math.min(count, known) | 0;
    let earlierItem = starts[0] | 0;
    let shared = 0;
    if (known > 0 && ((this.offset - this.start) | 0) === ((earlierStart + earlierItem) | 0)) {
      const end = (this.sharedLength - earlierStart) | 0;
      while (shared < most) {
        const next = (shared + 1) | 0;
        const earlierEnd = next < known ? starts[next] | 0 : partLength;
        if (earlierEnd > end) break;
        earlierItem = earlierEnd;
        shared = next;
      }
      this.offset = (start + earlierItem) | 0;
    }
    const items = known === 0 ? [] : earlier.slice(0, most);
    for (let index = shared; index < count; index = (index + 1) | 0) {
      const next = (index + 1) | 0;
      const earlierEnd = next < known ? starts[next] | 0 : partLength;
      const length = (earlierEnd - earlierItem) | 0;
      starts[index] = (this.offset - start) | 0;
      if (index >= known) {
        items.push(this.read(plan));
      } else if (this.isRepeated((earlierStart + earlierItem) | 0, length)) {
        this.offset = (this.offset + length) | 0;
      } else {
        items[index] = this.read(plan);
      }
      earlierItem = earlierEnd;
    }
    part.itemCount = count | 0;
    return items;
  }

  readFirst(part: ReadPart): Plain {
    const start = this.offset;
    const parts = part.parts;
    if (parts.length === 0) {
      const read = this.read(part.plan);
      part.itemCount = 0;
      part.length = (this.offset - start) | 0;
      return read;
    }
    const items: Plain[] = [];
    for (let index = 0; index < parts.length; index++) {
      parts[index].start = (this.offset - start) | 0;
      items[index] = this.readFirst(parts[index]);
    }
    part.length = (this.offset - start) | 0;
    return items;
  }

  readNumber(): number {
    const data = this.data;
    const offset = this.offset;
    const first = data[offset] | 0;
    this.offset = (offset + 1) | 0;
    if (first < 128) return first;
    let zigzag = first & 127;
    let shift = 7;
    let byte: number;
    do {
      byte = data[this.offset] | 0;
      this.offset = (this.offset + 1) | 0;
      zigzag |= (byte & 127) << shift;
      shift += 7;
    } while (byte >= 128);
    return (zigzag >>> 1) ^ -(zigzag & 1);
  }

  readByte(): number {
    const offset = this.offset | 0;
    this.offset = (offset + 1) | 0;
    return this.data[offset] | 0;
  }

  readMixed(): number {
    const offset = this.offset;
    const first = this.data[offset] | 0;
    this.offset = (offset + 1) | 0;
    if (first < 64) return first;
    if (first < 128) return first + ATOM_BASE - 64;
    return first === ATOM_ESCAPE ? ATOM_BASE + this.readNumber() : this.readNumber();
  }

  readItems(plans: PlanNode[], length: number): Plain[] {
    const items: Plain[] = [];
    for (let index = 0; index < length; index++) items[index] = this.read(plans[index]);
    return items;
  }

  read(plan: PlanNode): Plain {
    switch (plan.kind) {
      case 0 satisfies typeof PlanKind.Scalar:
        return this.readNumber();
      case 1 satisfies typeof PlanKind.Boolean:
        return this.readByte() !== 0;
      case 2 satisfies typeof PlanKind.Option: {
        const word = this.readNumber();
        return word < 2 ? word === 1 : word - 2;
      }
      case 3 satisfies typeof PlanKind.Packed: {
        const byteCount = plan.byteCount;
        let word = 0;
        for (let index = 0; index < byteCount; index++) {
          word |= this.readByte() << (index << 3);
        }
        return word;
      }
      case 4 satisfies typeof PlanKind.Mixed:
        return this.readMixed();
      case 5 satisfies typeof PlanKind.List: {
        const length = this.readNumber();
        const item = plan.items[0];
        const items: Plain[] = [];
        if (item.kind === PlanKind.Scalar) {
          for (let index = 0; index < length; index++) items[index] = this.readNumber();
        } else {
          for (let index = 0; index < length; index++) items[index] = this.read(item);
        }
        return items;
      }
      case 6 satisfies typeof PlanKind.Fixed:
        return this.readItems(plan.items, plan.items.length);
      case 7 satisfies typeof PlanKind.Tagged: {
        const tag = this.readByte();
        const plans = plan.shapes[tag];
        const length = plans.length;
        const items: Plain[] = [];
        items[0] = tag;
        for (let index = 0; index < length; index++) items[index + 1] = this.read(plans[index]);
        return items;
      }
      case 8 satisfies typeof PlanKind.Tuple: {
        const length = this.readNumber();
        return length === 0 ? this.readNumber() : this.readItems(plan.items, length - 1);
      }
    }
    throw DEOPT;
  }
}

const FIRST_ATOM_MARK = 0x5bd1e995;
const SECOND_ATOM_MARK = 0x1b56c4e9;

const hashFields = (
  plans: PlanNode[],
  value: Plain,
  firstSeed: number,
  secondSeed: number,
  hash: Int32Array,
) => {
  const items = getItems(value);
  const length = plans.length;
  let first = firstSeed;
  let second = secondSeed;
  for (let index = 0; index < length; index++) {
    const fullWord = getWord(plans[index], items[index]);
    const word = fullWord | 0;
    if (fullWord >= ATOM_BASE) {
      first ^= FIRST_ATOM_MARK;
      second ^= SECOND_ATOM_MARK;
    }
    const firstWord = Math.imul(word, 0xcc9e2d51);
    first ^= Math.imul((firstWord << 15) | (firstWord >>> 17), 0x1b873593);
    first = (Math.imul((first << 13) | (first >>> 19), 5) + 0xe6546b64) | 0;
    const secondWord = Math.imul(word, 0x85ebca77);
    second ^= Math.imul((secondWord << 13) | (secondWord >>> 19), 0xc2b2ae3d);
    second = (Math.imul((second << 17) | (second >>> 15), 9) + 0x27d4eb2f) | 0;
  }
  hash[0] = mixHash(first);
  hash[1] = mixHash(second);
};

const hashList = (
  plan: PlanNode,
  value: Plain,
  firstSeed: number,
  secondSeed: number,
  hash: Int32Array,
) => {
  const items = getItems(value);
  const length = items.length;
  if (length === 0) {
    hash[0] = 0;
    hash[1] = 0;
    return;
  }
  const fields = plan.items;
  const width = fields.length;
  let first = firstSeed ^ length;
  let second = secondSeed ^ length;
  for (let index = 0; index < length; index++) {
    const record = getItems(items[index]);
    for (let field = 0; field < width; field++) {
      const fullWord = getWord(fields[field], record[field]);
      const word = fullWord | 0;
      if (fullWord >= ATOM_BASE) {
        first ^= FIRST_ATOM_MARK;
        second ^= SECOND_ATOM_MARK;
      }
      const firstWord = Math.imul(word, 0xcc9e2d51);
      first ^= Math.imul((firstWord << 15) | (firstWord >>> 17), 0x1b873593);
      first = (Math.imul((first << 13) | (first >>> 19), 5) + 0xe6546b64) | 0;
      const secondWord = Math.imul(word, 0x85ebca77);
      second ^= Math.imul((secondWord << 13) | (secondWord >>> 19), 0xc2b2ae3d);
      second = (Math.imul((second << 17) | (second >>> 15), 9) + 0x27d4eb2f) | 0;
    }
  }
  hash[0] = mixHash(first);
  hash[1] = mixHash(second);
};

const MAXIMUM_LEAVES = 256;

const isScalarPlan = (plan: PlanNode) => plan.kind <= PlanKind.Mixed;

const isRecordPlan = (plan: PlanNode) =>
  plan.kind === PlanKind.Fixed && plan.items.length > 0 && plan.items.every(isScalarPlan);

interface HashPart {
  leaf: number;
  fields: PlanNode[];
  /** The plan of the items of a list. */
  item: PlanNode | undefined;
  parts: HashPart[];
}

class PartHasher {
  readonly root: HashPart;
  readonly seeds: Int32Array;
  readonly known: Int32Array;
  readonly part: Int32Array;
  first: number;
  second: number;
  knownFirst: number;
  knownSecond: number;
  knownState: number;
  knownValue: Plain | undefined;

  constructor(root: HashPart, leafCount: number, firstSeed: number, secondSeed: number) {
    this.root = root;
    this.seeds = new Int32Array(2 * leafCount);
    this.known = new Int32Array(2 * leafCount);
    this.part = new Int32Array(2);
    this.first = 0;
    this.second = 0;
    this.knownFirst = 0;
    this.knownSecond = 0;
    this.knownState = 0;
    this.knownValue = undefined;
    for (let leaf = 0; leaf < leafCount; leaf++) {
      this.seeds[2 * leaf] = mixHash(firstSeed + Math.imul(leaf + 1, 0x9e3779b1));
      this.seeds[2 * leaf + 1] = mixHash(secondSeed + Math.imul(leaf + 1, 0x85ebca77));
    }
  }

  hashLeaf(node: HashPart, value: Plain) {
    const place = 2 * node.leaf;
    const first = this.seeds[place];
    const second = this.seeds[place + 1];
    if (node.item === undefined) hashFields(node.fields, value, first, second, this.part);
    else hashList(node.item, value, first, second, this.part);
  }

  addAll(node: HashPart, value: Plain) {
    const items = getItems(value);
    const parts = node.parts;
    if (parts.length > 0) {
      for (let index = 0; index < parts.length; index++) this.addAll(parts[index], items[index]);
      return;
    }
    const place = 2 * node.leaf;
    this.hashLeaf(node, items);
    this.known[place] = this.part[0];
    this.known[place + 1] = this.part[1];
    this.first = (this.first + this.part[0]) | 0;
    this.second = (this.second + this.part[1]) | 0;
  }

  addChanges(node: HashPart, value: Plain, earlier: Plain) {
    if (value === earlier) return;
    const items = getItems(value);
    const parts = node.parts;
    if (parts.length > 0) {
      const earlierItems = getItems(earlier);
      for (let index = 0; index < parts.length; index++) {
        this.addChanges(parts[index], items[index], earlierItems[index]);
      }
      return;
    }
    const place = 2 * node.leaf;
    this.hashLeaf(node, items);
    this.first = (this.first + this.part[0] - this.known[place]) | 0;
    this.second = (this.second + this.part[1] - this.known[place + 1]) | 0;
  }

  learnChanges(node: HashPart, value: Plain, known: Plain) {
    if (value === known) return;
    const items = getItems(value);
    const parts = node.parts;
    if (parts.length > 0) {
      const knownItems = getItems(known);
      for (let index = 0; index < parts.length; index++) {
        this.learnChanges(parts[index], items[index], knownItems[index]);
      }
      return;
    }
    const place = 2 * node.leaf;
    this.hashLeaf(node, items);
    this.first = (this.first + this.part[0] - this.known[place]) | 0;
    this.second = (this.second + this.part[1] - this.known[place + 1]) | 0;
    this.known[place] = this.part[0];
    this.known[place + 1] = this.part[1];
  }

  hash(value: Plain, earlier: Plain, stateCount: number) {
    if (stateCount !== 0 && this.knownState === stateCount) {
      this.first = this.knownFirst;
      this.second = this.knownSecond;
      this.addChanges(this.root, value, earlier);
      return;
    }
    const known = this.knownValue;
    this.knownValue = undefined;
    if (stateCount === 0 || known === undefined) {
      this.first = 0;
      this.second = 0;
      this.addAll(this.root, stateCount === 0 ? value : earlier);
      if (stateCount === 0) return;
    } else {
      this.first = this.knownFirst;
      this.second = this.knownSecond;
      this.learnChanges(this.root, earlier, known);
    }
    this.knownFirst = this.first;
    this.knownSecond = this.second;
    this.knownState = stateCount;
    this.knownValue = earlier;
    this.addChanges(this.root, value, earlier);
  }
}

const createPartHasher = (plan: PlanNode, firstSeed: number, secondSeed: number) => {
  let leafCount = 0;
  const createPart = (inner: PlanNode): HashPart | undefined => {
    if (inner.kind === PlanKind.List && isRecordPlan(inner.items[0])) {
      return { leaf: leafCount++, fields: [], item: inner.items[0], parts: [] };
    }
    if (inner.kind !== PlanKind.Fixed || inner.items.length === 0) return undefined;
    if (inner.items.every(isScalarPlan))
      return { leaf: leafCount++, fields: inner.items, item: undefined, parts: [] };
    const parts: HashPart[] = [];
    for (const item of inner.items) {
      const part = createPart(item);
      if (part === undefined) return undefined;
      parts.push(part);
    }
    return { leaf: -1, fields: [], item: undefined, parts };
  };
  const root = createPart(plan);
  return root === undefined || leafCount < 2 || leafCount > MAXIMUM_LEAVES
    ? undefined
    : new PartHasher(root, leafCount, firstSeed, secondSeed);
};

class RowHasher {
  registers: Int32Array;
  parentCount: number;
  hashedRows: number;

  constructor() {
    this.registers = new Int32Array(32);
    this.parentCount = 0;
    this.hashedRows = 0;
  }

  hash(
    rows: number[][],
    parentRows: Plain | undefined,
    parentCount: number,
    firstSeed: number,
    secondSeed: number,
    hash: Int32Array,
  ) {
    if (this.parentCount !== parentCount) {
      this.parentCount = parentCount | 0;
      this.hashedRows = 0;
    }
    const count = rows.length | 0;
    let shared = 0;
    if (parentCount !== 0 && Array.isArray(parentRows)) {
      const end = Math.min(count, parentRows.length) | 0;
      while (shared < end && Object.is(rows[shared], parentRows[shared])) shared = (shared + 1) | 0;
      if (2 * shared > this.registers.length) {
        const grown = new Int32Array(4 * shared);
        grown.set(this.registers);
        this.registers = grown;
      }
    }
    const registers = this.registers;
    const start = Math.min(shared, this.hashedRows | 0) | 0;
    const last = ((start << 1) - 2) | 0;
    let first = start === 0 ? firstSeed | 0 : registers[last] | 0;
    let second = start === 0 ? secondSeed | 0 : registers[last | 1] | 0;
    for (let index = start; index < count; index = (index + 1) | 0) {
      const row = rows[index];
      const length = row.length | 0;
      first = Math.imul(first ^ (first >>> 15) ^ length, 0x9e3779b1);
      second = Math.imul(second ^ (second >>> 13) ^ length, 0x85ebca77);
      for (let column = 0; column < length; column = (column + 1) | 0) {
        const word = row[column] | 0;
        first = Math.imul(first ^ (first >>> 15) ^ word, 0x9e3779b1);
        second = Math.imul(second ^ (second >>> 13) ^ word, 0x85ebca77);
      }
      if (index < shared) {
        registers[index << 1] = first;
        registers[(index << 1) | 1] = second;
        this.hashedRows = (index + 1) | 0;
      }
    }
    hash[0] = mixHash(first ^ count);
    hash[1] = mixHash(second ^ count ^ (first >>> 16));
  }
}

class CodecVariable {
  readonly plan: PlanNode;
  readonly hashKind: number;
  readonly firstSeed: number;
  readonly secondSeed: number;
  readonly hasher: PartHasher | undefined;
  readonly rowHasher: RowHasher;
  readonly readPart: ReadPart | undefined;
  value: Plain;
  start: number;
  end: number;
  hashedValue: Plain | undefined;
  hashedState: number;
  first: number;
  second: number;
  written: Plain | undefined;
  writtenStart: number;
  writtenEnd: number;

  constructor(index: number, plan: PlanNode, hashKind: number, readPart: ReadPart | undefined) {
    this.plan = plan;
    this.hashKind = hashKind | 0;
    this.firstSeed = mixHash(0x811c9dc5 ^ index) | 0;
    this.secondSeed = mixHash(0x9747b28c ^ index) | 0;
    this.hasher =
      hashKind === HashKind.Bytes
        ? createPartHasher(plan, this.firstSeed, this.secondSeed)
        : undefined;
    this.rowHasher = new RowHasher();
    this.readPart = readPart;
    this.value = 0;
    this.start = 0;
    this.end = 0;
    this.hashedValue = undefined;
    this.hashedState = 0;
    this.first = 0;
    this.second = 0;
    this.written = undefined;
    this.writtenStart = 0;
    this.writtenEnd = 0;
  }
}

class PlanCodec {
  readonly variables: CodecVariable[];
  readonly count: number;
  readonly isInPlace: boolean;
  readonly part: Int32Array;
  readonly reader: StateReader;
  readonly hashArena: Arena | undefined;
  readonly hashWriter: StateWriter | undefined;
  writer: StateWriter | undefined;
  source: Uint8Array;
  isRepeatable: boolean;
  earlierStart: number;
  stateCount: number;
  lastRead: Plain[] | undefined;
  /** Whether the last state is in the source, so that others can copy its bytes. */
  isSourceRead: boolean;
  readonly isMarked: boolean;
  readonly everyVariable: number;
  summedState: number;
  hashed: number;
  first: number;
  second: number;

  constructor(variables: VariablePlan[], isInPlace: boolean, isMarked: boolean) {
    const nodes = new Map<StatePlan, PlanNode>();
    const budget = { parts: MAXIMUM_READ_PARTS };
    this.variables = variables.map((variable, index) => {
      const plan = getPlanNode(variable.plan, nodes);
      const readPart = plan.kind > PlanKind.Mixed ? createReadPart(plan, budget) : undefined;
      return new CodecVariable(index, plan, variable.hashKind, readPart);
    });
    this.count = variables.length | 0;
    this.isInPlace = isInPlace;
    this.part = new Int32Array(2);
    this.reader = new StateReader();
    const isArenaUsed = this.variables.some(
      (variable) => variable.hashKind === HashKind.Bytes && variable.hasher === undefined,
    );
    this.hashArena = isArenaUsed ? createArena() : undefined;
    this.hashWriter = this.hashArena && new StateWriter(this.hashArena);
    this.writer = undefined;
    this.source = new Uint8Array(0);
    this.isRepeatable = false;
    this.earlierStart = 0;
    this.stateCount = 0;
    this.lastRead = undefined;
    this.isSourceRead = false;
    this.isMarked = isMarked;
    this.everyVariable = this.count < 32 ? (1 << this.count) - 1 : -1;
    this.summedState = 0;
    this.hashed = 0;
    this.first = 0;
    this.second = 0;
  }

  /** Makes a state whose variables were read elsewhere the last one. */
  startParent() {
    this.stateCount = (this.stateCount + 1) | 0;
    if (this.stateCount === 0) this.stateCount = 1;
    this.isSourceRead = false;
    this.isRepeatable = false;
  }

  writeVariable(variable: CodecVariable, value: Plain, output: StateWriter) {
    const readPart = variable.readPart;
    const earlier = variable.value;
    if (
      this.isSourceRead &&
      readPart !== undefined &&
      readPart.itemCount > 0 &&
      Array.isArray(value) &&
      Array.isArray(earlier) &&
      readPart.itemCount === earlier.length
    ) {
      output.writeList(
        variable.plan.items[0],
        value,
        earlier,
        this.source,
        this.reader.sourceWords,
        variable.start | 0,
        readPart.itemStarts,
        variable.end | 0,
      );
    } else {
      output.write(variable.plan, value);
    }
  }

  hashWritten(variable: CodecVariable, value: Plain) {
    const first = variable.firstSeed;
    const second = variable.secondSeed;
    if (this.isSourceRead && Array.isArray(value) && value === variable.value) {
      hashBytes(this.source, variable.start, variable.end, first, second, this.part);
      return;
    }
    const output = this.hashWriter;
    if (output === undefined) throw DEOPT;
    const start = (output.offset - output.arena.start) | 0;
    this.writeVariable(variable, value, output);
    const base = output.arena.start | 0;
    variable.written = value;
    variable.writtenStart = start;
    variable.writtenEnd = (output.offset - base) | 0;
    hashBytes(output.data, (base + start) | 0, output.offset, first, second, this.part);
  }

  hashVariable(variable: CodecVariable, value: Plain) {
    const plan = variable.plan;
    const first = variable.firstSeed;
    const second = variable.secondSeed;
    const part = this.part;
    switch (variable.hashKind) {
      case 0 satisfies typeof HashKind.Word: {
        const word = getWord(plan, value) | 0;
        const firstWord = Math.imul(word ^ first, 0x85ebca6b);
        const firstMixed = Math.imul(firstWord ^ (firstWord >>> 13), 0xc2b2ae35);
        const secondWord = Math.imul(word ^ second, 0x27d4eb2d);
        const secondMixed = Math.imul(secondWord ^ (secondWord >>> 15), 0x165667b1);
        part[0] = firstMixed ^ (firstMixed >>> 16);
        part[1] = secondMixed ^ (secondMixed >>> 16);
        return;
      }
      case 1 satisfies typeof HashKind.Fields:
        hashFields(plan.items, value, first, second, part);
        return;
      case 2 satisfies typeof HashKind.Integers: {
        const items = getItems(value);
        if (!isNumbers(items)) throw DEOPT;
        hashIntArray(items, first, second, part);
        return;
      }
      case 3 satisfies typeof HashKind.Booleans: {
        const items = getItems(value);
        if (!isBooleans(items)) throw DEOPT;
        hashBoolArray(items, first, second, part);
        return;
      }
      case 4 satisfies typeof HashKind.Matrix: {
        const items = getItems(value);
        if (!isRows(items)) throw DEOPT;
        variable.rowHasher.hash(items, variable.value, this.stateCount, first, second, part);
        return;
      }
      case 5 satisfies typeof HashKind.Bytes: {
        const hasher = variable.hasher;
        if (hasher === undefined) {
          this.hashWritten(variable, value);
          return;
        }
        hasher.hash(value, variable.value, this.stateCount);
        part[0] = hasher.first;
        part[1] = hasher.second;
      }
    }
  }

  hashValue(variable: CodecVariable) {
    const value = variable.value;
    variable.hashedState = this.stateCount | 0;
    if (Object.is(value, variable.hashedValue)) return;
    this.hashVariable(variable, value);
    const part = this.part;
    variable.first = part[0] | 0;
    variable.second = part[1] | 0;
    variable.hashedValue = value;
  }

  encodeChanges(state: Plain[], arena: Arena, changes: number) {
    const variables = this.variables;
    const output = (this.writer ??= new StateWriter(arena));
    output.start(arena);
    if (this.isMarked) output.mark();
    let start = variables[0].start | 0;
    let rest = changes | 0;
    while (rest !== 0) {
      const index = 31 - Math.clz32(rest & -rest);
      rest &= (rest - 1) | 0;
      const variable = variables[index];
      const value = state[index];
      if (Object.is(value, variable.value)) continue;
      const place = variable.start | 0;
      if (place > start) output.copy(this.source, this.reader.sourceWords, start, place);
      const hashed = this.hashWriter;
      if (hashed !== undefined && value === variable.written) {
        output.copy(hashed.data, hashed.words, variable.writtenStart, variable.writtenEnd);
      } else {
        this.writeVariable(variable, value, output);
      }
      start = variable.end | 0;
    }
    const end = variables[(this.count - 1) | 0].end | 0;
    if (end > start) output.copy(this.source, this.reader.sourceWords, start, end);
    output.finish();
  }

  encode(state: Plain[], arena: Arena, changes: number) {
    if (changes !== ANY_CHANGES && this.isSourceRead) {
      this.encodeChanges(state, arena, changes);
      return;
    }
    const variables = this.variables;
    const count = this.count;
    const isRead = this.isSourceRead;
    const output = (this.writer ??= new StateWriter(arena));
    output.start(arena);
    if (this.isMarked) output.mark();
    let start = -1;
    let end = 0;
    for (let index = 0; index < count; index = (index + 1) | 0) {
      const variable = variables[index];
      const value = state[index];
      if (isRead && Object.is(value, variable.value)) {
        if (start < 0) start = variable.start | 0;
        end = variable.end | 0;
        continue;
      }
      if (start >= 0) {
        output.copy(this.source, this.reader.sourceWords, start, end);
        start = -1;
      }
      const hashed = this.hashWriter;
      if (hashed !== undefined && value === variable.written) {
        output.copy(hashed.data, hashed.words, variable.writtenStart, variable.writtenEnd);
      } else {
        this.writeVariable(variable, value, output);
      }
    }
    if (start >= 0) output.copy(this.source, this.reader.sourceWords, start, end);
    output.finish();
  }

  startHash() {
    const arena = this.hashArena;
    if (arena === undefined || this.hashWriter === undefined) return;
    arena.size = arena.start;
    this.hashWriter.start(arena);
    for (const variable of this.variables) variable.written = undefined;
  }

  addHashed(index: number) {
    const variable = this.variables[index];
    if (variable.hashedState !== this.stateCount) this.hashValue(variable);
    this.hashed |= 1 << index;
    this.first = (this.first + variable.first) | 0;
    this.second = (this.second + variable.second) | 0;
  }

  hashChanges(state: Plain[], hash: Int32Array, changes: number) {
    const variables = this.variables;
    const part = this.part;
    if (this.hashArena !== undefined) this.startHash();
    if (this.summedState !== this.stateCount) {
      this.summedState = this.stateCount | 0;
      this.hashed = 0;
      this.first = 0;
      this.second = 0;
    }
    let missing = ~(changes | this.hashed) & this.everyVariable;
    while (missing !== 0) {
      this.addHashed(31 - Math.clz32(missing & -missing));
      missing &= (missing - 1) | 0;
    }
    let first = this.first | 0;
    let second = this.second | 0;
    let rest = changes | 0;
    while (rest !== 0) {
      const index = 31 - Math.clz32(rest & -rest);
      rest &= (rest - 1) | 0;
      const variable = variables[index];
      const value = state[index];
      const isSame = Object.is(value, variable.value);
      if ((this.hashed & (1 << index)) !== 0) {
        if (isSame) continue;
        first = (first - variable.first) | 0;
        second = (second - variable.second) | 0;
      } else if (isSame) {
        this.addHashed(index);
        first = (first + variable.first) | 0;
        second = (second + variable.second) | 0;
        continue;
      }
      this.hashVariable(variable, value);
      first = (first + part[0]) | 0;
      second = (second + part[1]) | 0;
    }
    hash[0] = first;
    hash[1] = second;
  }

  hash(state: Plain[], hash: Int32Array, changes: number) {
    const stateCount = this.stateCount;
    if (changes !== ANY_CHANGES && stateCount !== 0) {
      this.hashChanges(state, hash, changes);
      return;
    }
    const variables = this.variables;
    const count = this.count;
    const part = this.part;
    if (this.hashArena !== undefined) this.startHash();
    let first = 0;
    let second = 0;
    for (let index = 0; index < count; index = (index + 1) | 0) {
      const variable = variables[index];
      const value = state[index];
      if (stateCount !== 0 && Object.is(value, variable.value)) {
        if (variable.hashedState !== stateCount) this.hashValue(variable);
        first = (first + variable.first) | 0;
        second = (second + variable.second) | 0;
      } else {
        this.hashVariable(variable, value);
        first = (first + part[0]) | 0;
        second = (second + part[1]) | 0;
      }
    }
    hash[0] = first;
    hash[1] = second;
  }

  decode(cursor: Cursor, last: Plain[]): Plain[] {
    const variables = this.variables;
    const count = this.count;
    const reader = this.reader;
    const data = cursor.data;
    const position = cursor.position | 0;
    const state: Plain[] = this.isInPlace ? last : [];
    this.stateCount = (this.stateCount + 1) | 0;
    if (this.stateCount === 0) this.stateCount = 1;
    this.isSourceRead = true;
    this.source = data;
    const isRepeating = this.isRepeatable;
    const earlierStart = this.earlierStart;
    this.isRepeatable = false;
    reader.open(data, position, isRepeating);
    for (let index = 0; index < count; index = (index + 1) | 0) {
      const variable = variables[index];
      const readPart = variable.readPart;
      const earlier = (variable.start - earlierStart) | 0;
      variable.start = reader.offset | 0;
      let value: Plain = 0;
      if (readPart === undefined) value = reader.read(variable.plan);
      else if (isRepeating) value = reader.readPart(readPart, earlier, variable.value);
      else value = reader.readFirst(readPart);
      variable.end = reader.offset | 0;
      variable.value = value;
      state[index] = value;
    }
    const end = reader.offset | 0;
    reader.keep(position, end);
    this.earlierStart = position | 0;
    this.isRepeatable = true;
    cursor.position = (end + 3) & ~3;
    this.lastRead = state;
    return state;
  }
}

export const createStateCodec = (variables: VariablePlan[], isInPlace: boolean): StateCodec => {
  const codec = new PlanCodec(variables, isInPlace, false);
  const last: Plain[] = variables.map(() => 0);
  return {
    encode: (state, arena, changes = ANY_CHANGES) => codec.encode(state, arena, changes),
    hash: (state, _arena, hash, changes = ANY_CHANGES) => codec.hash(state, hash, changes),
    decode: (cursor) => codec.decode(cursor, last),
    isLastRead: (state) => state === codec.lastRead,
  };
};

/** How many words a hashed state takes in a list: its place and the two words of its hash. */
export const HASHED_WORDS = 3;

const hashNarrowStates = (states: Int32Array, width: number, list: Int32Array, end: number) => {
  for (let item = 0; item < end; item = (item + HASHED_WORDS) | 0) {
    const place = list[item] | 0;
    const word = states[place] | 0;
    let low = Math.imul(-2128831035 ^ word, 0x85ebca6b);
    low ^= low >>> 16;
    const other = width === 1 ? (word + 0x9e3779b9) | 0 : states[place + 1] | 0;
    let high = Math.imul(-1756908916 ^ other, 0x27d4eb2d);
    high ^= high >>> 15;
    low = Math.imul(low ^ high, 0xc2b2ae35);
    low ^= low >>> 16;
    high = Math.imul(high ^ low, 0x165667b1);
    high ^= high >>> 15;
    list[item + 1] = low;
    list[item + 2] = high;
  }
};

/** Hashes the states at the places in a list. */
export const hashStateWords = (
  states: Int32Array,
  width: number,
  list: Int32Array,
  end: number,
) => {
  if (width <= 2) return hashNarrowStates(states, width, list, end);
  for (let item = 0; item < end; item = (item + HASHED_WORDS) | 0) {
    const place = list[item] | 0;
    let low = -2128831035;
    let high = -1756908916;
    for (let index = 0; index < width; index++) {
      const word = states[place + index] | 0;
      const first = Math.imul(word, 0xcc9e2d51);
      low ^= Math.imul((first << 15) | (first >>> 17), 0x1b873593);
      low = (Math.imul((low << 13) | (low >>> 19), 5) + 0xe6546b64) | 0;
      const second = Math.imul(word, 0x85ebca77);
      high ^= Math.imul((second << 13) | (second >>> 19), 0xc2b2ae3d);
      high = (Math.imul((high << 17) | (high >>> 15), 9) + 0x27d4eb2f) | 0;
    }
    low = Math.imul(low ^ (low >>> 16), 0x85ebca6b);
    low = Math.imul(low ^ (low >>> 13), 0xc2b2ae35);
    high = Math.imul(high ^ (high >>> 16), 0x85ebca6b);
    high = Math.imul(high ^ (high >>> 13), 0xc2b2ae35);
    list[item + 1] = low ^ (low >>> 16);
    list[item + 2] = high ^ (high >>> 16);
  }
};

/** Does the same for states whose variables are all 32-bit words. */
export const createWordCodec = (areWordsBooleans: boolean[], isInPlace: boolean): StateCodec => {
  const width = areWordsBooleans.length;
  const kept: Plain[] = areWordsBooleans.map(() => 0);
  const input = new Int32Array(width);
  const list = new Int32Array(HASHED_WORDS);
  let data: Uint8Array = new Uint8Array(0);
  let words: Int32Array = new Int32Array(0);
  return {
    encode: (state, arena) => {
      arena.start = arena.size;
      if (arena.size + width * 4 > arena.data.length) addPage(arena);
      const start = arena.size >>> 2;
      const output = arena.words;
      for (let index = 0; index < width; index++) output[start + index] = toWord(state[index]);
      arena.size = (start + width) << 2;
    },
    hash: (state, _arena, hash) => {
      for (let index = 0; index < width; index++) input[index] = toWord(state[index]);
      hashStateWords(input, width, list, HASHED_WORDS);
      hash[0] = list[1];
      hash[1] = list[2];
    },
    decode: (cursor) => {
      if (cursor.data !== data) {
        data = cursor.data;
        words = new Int32Array(data.buffer, data.byteOffset, data.byteLength >>> 2);
      }
      const start = cursor.position >>> 2;
      const state: Plain[] = isInPlace ? kept : [];
      for (let index = 0; index < width; index++) {
        const word = words[start + index] | 0;
        state[index] = areWordsBooleans[index] ? word !== 0 : word;
      }
      cursor.position = (start + width) << 2;
      return state;
    },
  };
};

const LOOKUPS_UNTIL_CHECK = 1 << 12;
/** The words after those of the variables, for the sum of their hashes. */
const SUM_WORDS = 2;
const VARIABLE_FACTOR = 0x9e3779b1;

class CollapsedVariable {
  readonly variable: CodecVariable;
  readonly kind: number;
  readonly index: number;
  readonly place: number;
  readonly isComponent: boolean;
  readonly isWordHashed: boolean;
  readonly seed: number;
  readonly values: ComponentValues | undefined;
  /** The word of the last state. */
  word: number;
  /** The value that was numbered last, and its number. */
  numbered: Plain | undefined;
  number: number;
  hashedWord: number;
  isHashed: boolean;
  first: number;
  second: number;

  constructor(variable: CodecVariable, index: number, place: number) {
    this.variable = variable;
    this.kind = variable.plan.kind;
    this.index = index | 0;
    this.place = place | 0;
    this.isComponent = this.kind >= PlanKind.Mixed;
    this.isWordHashed = !this.isComponent && variable.hashKind === HashKind.Word;
    this.seed = Math.imul(index + 1, VARIABLE_FACTOR);
    this.values = this.isComponent ? new ComponentValues() : undefined;
    this.word = MISSING_COMPONENT;
    this.numbered = undefined;
    this.number = MISSING_COMPONENT;
    this.hashedWord = 0;
    this.isHashed = false;
    this.first = 0;
    this.second = 0;
  }
}

/** Writes a state as a word for each variable, which for one that isn't a word is the number of its value. */
class CollapsedCodec {
  readonly plain: PlanCodec;
  readonly table: ComponentTable;
  readonly bytes: Uint8Array;
  readonly variables: CollapsedVariable[];
  readonly ordered: CollapsedVariable[];
  readonly count: number;
  readonly width: number;
  readonly everyVariable: number;
  readonly arena: Arena;
  readonly writer: StateWriter;
  readonly reader: StateReader;
  readonly last: Plain[];
  data: Uint8Array;
  dataWords: Int32Array;
  parent: Int32Array;
  /** The words of the states that were hashed last, by their places. */
  hashed: Int32Array;
  lastRead: Plain[] | undefined;
  /** The number of the value of each variable of the last state, or -1. */
  readonly numbers: Int32Array;
  isParentCollapsed: boolean;
  isCollapsing: boolean;
  lookups: number;
  added: number;
  first: number;
  second: number;

  constructor(plan: CodecPlan, table: ComponentTable) {
    this.plain = new PlanCodec(plan.variables, plan.isInPlace, true);
    this.table = table;
    this.bytes = new Uint8Array(table.words.buffer);
    const { variables } = this.plain;
    const components = variables.filter((variable) => variable.plan.kind >= PlanKind.Mixed);
    const words = variables.filter((variable) => variable.plan.kind < PlanKind.Mixed);
    this.ordered = [...components, ...words].map(
      (variable, place) => new CollapsedVariable(variable, variables.indexOf(variable), place),
    );
    this.variables = this.ordered.toSorted((left, right) => left.index - right.index);
    this.count = variables.length | 0;
    this.everyVariable = this.plain.everyVariable;
    this.arena = createArena();
    this.writer = new StateWriter(this.arena);
    this.reader = new StateReader();
    this.last = variables.map(() => 0);
    this.data = new Uint8Array(0);
    this.dataWords = new Int32Array(0);
    this.parent = new Int32Array(this.count);
    this.width = (this.count + SUM_WORDS) | 0;
    this.hashed = new Int32Array(64 * this.width);
    this.lastRead = undefined;
    this.numbers = new Int32Array(this.count).fill(MISSING_COMPONENT);
    this.isParentCollapsed = false;
    this.isCollapsing = true;
    this.lookups = 0;
    this.added = 0;
    this.first = 0;
    this.second = 0;
  }

  getHashedNumber(value: Plain, variable: number): number {
    const collapsed = this.variables[variable];
    return value === collapsed.numbered ? collapsed.number : MISSING_COMPONENT;
  }

  readComponent(collapsed: CollapsedVariable, component: number): Plain {
    const values = collapsed.values;
    if (values === undefined) throw DEOPT;
    const known = values.get(component);
    if (known !== undefined) return known;
    const reader = this.reader;
    reader.open(this.bytes, getComponentStart(this.table, component), false);
    const value = reader.read(collapsed.variable.plan);
    values.keep(component, value);
    return value;
  }

  number(collapsed: CollapsedVariable, value: Plain, first: number, second: number): number {
    const table = this.table;
    const seed = collapsed.seed;
    let component = findComponent(table, (first + seed) | 0, second) | 0;
    this.lookups = (this.lookups + 1) | 0;
    if (component === MISSING_COMPONENT) {
      const arena = this.arena;
      const writer = this.writer;
      arena.size = arena.start;
      writer.start(arena);
      writer.write(collapsed.variable.plan, value);
      writer.finish();
      const start = arena.start >> 2;
      const count = ((arena.size >> 2) - start) | 0;
      const words = start === 0 ? arena.words : arena.words.subarray(start);
      component = addComponent(table, seed, first, second, words, count) | 0;
      if (component === MISSING_COMPONENT) {
        this.isCollapsing = false;
        return component;
      }
      this.added = (this.added + 1) | 0;
    }
    if (this.lookups === LOOKUPS_UNTIL_CHECK && 8 * this.added > 5 * this.lookups) {
      markVaried(table);
    }
    collapsed.values?.keep(component, value);
    return component;
  }

  /** Hashes the value that a variable has in the last state. */
  hashParent(collapsed: CollapsedVariable) {
    const word = collapsed.word;
    if (collapsed.isHashed && collapsed.hashedWord === word) return;
    collapsed.hashedWord = word;
    collapsed.isHashed = true;
    if (collapsed.isComponent) {
      const records = this.table.records;
      const record = word << 2;
      collapsed.first = records[record] | 0;
      collapsed.second = records[record + 1] | 0;
      return;
    }
    this.hashWord(collapsed, collapsed.variable.value, word);
    const part = this.plain.part;
    collapsed.first = part[0] | 0;
    collapsed.second = part[1] | 0;
  }

  hashWord(collapsed: CollapsedVariable, value: Plain, word: number) {
    const variable = collapsed.variable;
    if (!collapsed.isWordHashed) {
      this.plain.hashVariable(variable, value);
      return;
    }
    const part = this.plain.part;
    const firstWord = Math.imul(word ^ variable.firstSeed, 0x85ebca6b);
    const firstMixed = Math.imul(firstWord ^ (firstWord >>> 13), 0xc2b2ae35);
    const secondWord = Math.imul(word ^ variable.secondSeed, 0x27d4eb2d);
    const secondMixed = Math.imul(secondWord ^ (secondWord >>> 15), 0x165667b1);
    part[0] = firstMixed ^ (firstMixed >>> 16);
    part[1] = secondMixed ^ (secondMixed >>> 16);
  }

  hash(state: Plain[], hash: Int32Array, changes: number, place: number) {
    const count = this.count;
    const width = this.width;
    const base = Math.imul(place, width);
    if (((base + width) | 0) > this.hashed.length) {
      const grown = new Int32Array(2 * (base + width));
      grown.set(this.hashed);
      this.hashed = grown;
    }
    const words = this.hashed;
    const plain = this.plain;
    if (!this.isCollapsing) {
      words[base] = PLAIN_MARK;
      plain.hash(state, hash, changes);
      return;
    }
    const isStep = this.isParentCollapsed && changes !== ANY_CHANGES;
    let first = 0;
    let second = 0;
    if (isStep) {
      first = this.first | 0;
      second = this.second | 0;
      const parent = this.parent;
      for (let word = 0; word < count; word = (word + 1) | 0) words[base + word] = parent[word];
    }
    if (plain.hashArena !== undefined) plain.startHash();
    const variables = this.variables;
    const part = plain.part;
    let isCollapsed = true;
    let rest = isStep ? changes : 0;
    let next = 0;
    for (;;) {
      if (isStep) {
        if (rest === 0) break;
        next = 31 - Math.clz32(rest & -rest);
        rest &= (rest - 1) | 0;
      } else if (next === count) {
        break;
      }
      const collapsed = variables[next];
      next = (next + 1) | 0;
      const variable = collapsed.variable;
      const value = state[collapsed.index];
      let word = 0;
      if (collapsed.isComponent) {
        if (collapsed.word !== MISSING_COMPONENT && Object.is(value, variable.value)) {
          if (isStep) continue;
          this.hashParent(collapsed);
          word = collapsed.word;
          part[0] = collapsed.first;
          part[1] = collapsed.second;
        } else {
          plain.hashVariable(variable, value);
          if (isCollapsed) {
            word = this.number(collapsed, value, part[0] | 0, part[1] | 0) | 0;
            isCollapsed = word !== MISSING_COMPONENT;
            collapsed.numbered = value;
            collapsed.number = word;
          }
        }
      } else {
        const full = getWord(variable.plan, value);
        word = full | 0;
        if (full !== word) isCollapsed = false;
        this.hashWord(collapsed, value, word);
      }
      words[base + collapsed.place] = word;
      first = (first + part[0]) | 0;
      second = (second + part[1]) | 0;
      if (isStep) {
        this.hashParent(collapsed);
        first = (first - collapsed.first) | 0;
        second = (second - collapsed.second) | 0;
      }
    }
    if (!isCollapsed) words[base] = PLAIN_MARK;
    words[base + count] = first;
    words[base + count + 1] = second;
    hash[0] = first;
    hash[1] = second;
  }

  encode(state: Plain[], arena: Arena, changes: number, place: number) {
    if (place < 0) this.hash(state, this.plain.part, changes, 0);
    const count = this.width;
    const words = this.hashed;
    const base = place < 0 ? 0 : Math.imul(place, count);
    if (words[base] === PLAIN_MARK) {
      this.plain.encode(state, arena, changes);
      return;
    }
    arena.start = arena.size;
    if (((arena.size + (count << 2)) | 0) > arena.data.length) addPage(arena);
    const start = arena.size >> 2;
    const output = arena.words;
    for (let word = 0; word < count; word = (word + 1) | 0) {
      output[start + word] = words[base + word];
    }
    arena.size = (start + count) << 2;
  }

  decode(cursor: Cursor): Plain[] {
    const data = cursor.data;
    if (data !== this.data) {
      this.data = data;
      this.dataWords = new Int32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
    }
    const words = this.dataWords;
    const start = cursor.position >> 2;
    const ordered = this.ordered;
    const count = this.count;
    const plain = this.plain;
    if (words[start] === PLAIN_MARK) {
      cursor.position = (start + 1) << 2;
      this.isParentCollapsed = false;
      for (const collapsed of ordered) collapsed.word = MISSING_COMPONENT;
      const own = plain.decode(cursor, this.last);
      this.lastRead = own;
      return own;
    }
    this.isParentCollapsed = true;
    plain.startParent();
    const parent = this.parent;
    const state: Plain[] = plain.isInPlace ? this.last : [];
    for (let place = 0; place < count; place = (place + 1) | 0) {
      const collapsed = ordered[place];
      const variable = collapsed.variable;
      const word = words[start + place] | 0;
      parent[place] = word;
      if (collapsed.isComponent) {
        if (word !== collapsed.word) variable.value = this.readComponent(collapsed, word);
        this.numbers[collapsed.index] = word;
      } else if (collapsed.kind === PlanKind.Boolean) {
        variable.value = word !== 0;
      } else if (collapsed.kind === PlanKind.Option) {
        variable.value = word < 2 ? word === 1 : word - 2;
      } else {
        variable.value = word;
      }
      collapsed.word = word;
      state[collapsed.index] = variable.value;
    }
    this.first = words[start + count];
    this.second = words[start + count + 1];
    cursor.position = (start + this.width) << 2;
    this.lastRead = state;
    return state;
  }
}

const createCollapsedCodec = (plan: CodecPlan, table: ComponentTable): StateCodec => {
  const codec = new CollapsedCodec(plan, table);
  return {
    encode: (state, arena, changes = ANY_CHANGES, place = -1) =>
      codec.encode(state, arena, changes, place),
    hash: (state, _arena, hash, changes = ANY_CHANGES, place = 0) =>
      codec.hash(state, hash, changes, place),
    decode: (cursor) => codec.decode(cursor),
    isLastRead: (state) => state === codec.lastRead,
    getNumbers: (state) =>
      codec.isParentCollapsed && state === codec.lastRead ? codec.numbers : undefined,
    getHashedNumber: (value, variable) => codec.getHashedNumber(value, variable),
  };
};

export const createCodec = (plan: CodecPlan): StateCodec => {
  if (plan.areWordsBooleans !== undefined) {
    return createWordCodec(plan.areWordsBooleans, plan.isInPlace);
  }
  return plan.components === undefined
    ? createStateCodec(plan.variables, plan.isInPlace)
    : createCollapsedCodec(plan, plan.components);
};
