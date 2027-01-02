import { KeyKind, PlanKind } from "./rule-plans";
import type { StatePlan } from "./state-codec";
import type { KeyPlan } from "./state-key";
import { ATOM_BASE, ESCAPED, type Plain } from "./typed-tier-runtime";

/** The bits of a word that packed values use, so that a word of them is never negative. */
export const PACKED_BITS = 31;

export const LayoutKind = { Number: 0, Boolean: 1, Fixed: 2, List: 3, Tagged: 4 } as const;

/** Where the parts of a value are in the bits of a state. A value of more than `PACKED_BITS` starts at a word. */
export interface PackedLayout {
  kind: number;
  bits: number;
  /** The smallest number, which takes the bits of 0. */
  low: number;
  /** The parts of a fixed value, what each item of a list is, or the tag of a tagged value and its parts. */
  items: PackedLayout[];
  /** The bit where each part of a fixed value or item of a list starts, counted from the start of the value. */
  starts: number[];
  /** The bits of the length of a list, which come before its items. */
  lengthBits: number;
  capacity: number;
  /** How many items a tagged value has for each tag. */
  lengths: number[];
  /** What a number can be besides a number. They take the last codes of its bits, from the end. */
  others: number[];
}

interface Sample {
  plan: StatePlan;
  low: number;
  high: number;
  length: number;
  items: Sample[];
  /** The largest number in the earlier states. */
  earlyHigh: number;
  /** The most items that a list had in the earlier states. */
  earlyLength: number;
  /** The bits of a string that `SYMMETRY` can change. */
  atoms: AtomLayout | undefined;
  /** Whether this is a list that takes several words, where 0 stands for no item. */
  isLong: boolean;
  /** The values that aren't numbers. */
  others: number[];
}

interface AtomLayout {
  low: number;
  bits: number;
  isOptional: boolean;
}

/** How `SYMMETRY` changes the strings of a variable. */
export interface LayoutKey {
  key: KeyPlan;
  /** For each image but the first, what each string becomes. */
  atoms: Int32Array[];
}

export const getWordCount = (bits: number) =>
  bits <= PACKED_BITS ? (bits === 0 ? 0 : 1) : bits >>> 5;

const MAXIMUM_DEPTH = 8;

const TAG_PLAN: StatePlan = {
  kind: PlanKind.Scalar,
  byteCount: 0,
  isRecursive: false,
  items: [],
  shapes: [],
};

const getEmptySample = (plan: StatePlan, items: Sample[]): Sample => ({
  plan,
  low: Infinity,
  high: -Infinity,
  length: 0,
  items,
  earlyHigh: -Infinity,
  earlyLength: 0,
  atoms: undefined,
  isLong: false,
  others: [],
});

const getSharedPlan = (shapes: StatePlan[][], position: number): StatePlan | undefined => {
  const plans = shapes.flatMap((shape) => shape.slice(position, position + 1));
  const first = plans[0];
  const isScalar = first.kind === PlanKind.Scalar || first.kind === PlanKind.Boolean;
  const isShared = plans.every((plan) => plan === first || (isScalar && plan.kind === first.kind));
  return isShared ? first : undefined;
};

const createTaggedSample = (plan: StatePlan, depth: number): Sample | undefined => {
  if (depth > MAXIMUM_DEPTH) return undefined;
  const tag = { ...getEmptySample(TAG_PLAN, []), low: 0, high: plan.shapes.length - 1 };
  const items: Sample[] = [tag];
  const length = Math.max(...plan.shapes.map((shape) => shape.length));
  for (let position = 0; position < length; position++) {
    const shared = getSharedPlan(plan.shapes, position);
    const sample = shared && createSample(shared, depth + 1);
    if (sample === undefined) return undefined;
    items.push(sample);
  }
  return getEmptySample(plan, items);
};

const createSample = (plan: StatePlan, depth = 0): Sample | undefined => {
  if (plan.kind === PlanKind.Tagged) return createTaggedSample(plan, depth);
  const isScalar =
    plan.kind === PlanKind.Scalar ||
    plan.kind === PlanKind.Boolean ||
    plan.kind === PlanKind.Packed ||
    plan.kind === PlanKind.Mixed;
  const isSupported = isScalar || plan.kind === PlanKind.Fixed || plan.kind === PlanKind.List;
  if (!isSupported || depth > MAXIMUM_DEPTH) return undefined;
  const items: Sample[] = [];
  const known = new Map<StatePlan, Sample>();
  for (const item of isScalar ? [] : plan.items) {
    const sample = known.get(item) ?? createSample(item, depth + 1);
    if (sample === undefined) return undefined;
    known.set(item, sample);
    items.push(sample);
  }
  return getEmptySample(plan, items);
};

const addSample = (sample: Sample, value: Plain) => {
  if (!Array.isArray(value)) {
    const word = Number(value);
    if (word >= ATOM_BASE) {
      if (!sample.others.includes(word)) sample.others.push(word);
      return;
    }
    sample.low = Math.min(sample.low, word);
    sample.high = Math.max(sample.high, word);
    return;
  }
  sample.length = Math.max(sample.length, value.length);
  const isList = sample.plan.kind === PlanKind.List;
  for (let index = 0; index < value.length; index++) {
    addSample(sample.items[isList ? 0 : index], value[index]);
  }
};

const endEarlier = (sample: Sample) => {
  sample.earlyHigh = sample.high;
  sample.earlyLength = sample.length;
  for (const item of sample.items) endEarlier(item);
};

const isListGrowing = (sample: Sample): boolean =>
  (sample.plan.kind === PlanKind.List && sample.length > sample.earlyLength) ||
  sample.items.some(isListGrowing);

const MAXIMUM_ATOM_BITS = 8;
const IS_OPTIONAL = true;
const IS_REQUIRED = false;

const findAtomLayout = (
  sample: Sample,
  tables: Int32Array[],
  isOptional: boolean,
): AtomLayout | undefined => {
  const count = tables[0].length;
  const isMoved = (atom: number) =>
    atom >= 0 && atom < count && tables.some((table) => table[atom] !== atom);
  const isInside = (low: number, size: number) => {
    for (let atom = Math.max(0, low); atom < Math.min(count, low + size); atom++) {
      if (!tables.every((table) => table[atom] >= low && table[atom] < low + size)) return false;
    }
    return true;
  };
  let least = sample.low;
  let most = sample.high;
  for (let atom = 0; atom < count && sample.low > sample.high; atom++) {
    if (!isMoved(atom)) continue;
    least = Math.min(least, atom);
    most = atom;
  }
  if (least > most) return undefined;
  const last = isOptional ? least - 1 : least;
  for (let bits = 0; bits <= MAXIMUM_ATOM_BITS; bits++) {
    const size = 2 ** bits;
    for (let low = last; low + size > most; low--) {
      if (isInside(low, size) && !(isOptional && isMoved(low))) return { low, bits, isOptional };
    }
  }
  return undefined;
};

const addAtomLayouts = (
  sample: Sample,
  key: KeyPlan,
  tables: Int32Array[],
  isOptional: boolean,
): boolean => {
  if (key.kind === KeyKind.Plain) return true;
  if (key.kind === KeyKind.Atom) {
    if (sample.atoms === undefined || (isOptional && !sample.atoms.isOptional)) {
      sample.atoms = findAtomLayout(sample, tables, isOptional);
    }
    return sample.atoms !== undefined;
  }
  if (sample.plan.kind === PlanKind.Tagged) {
    return sample.items.every((item, index) => {
      const parts = index === 0 ? [] : key.shapes.flatMap((shape) => shape.slice(index - 1, index));
      const areAtoms = parts.every((part) => part.kind === KeyKind.Atom);
      const isOneKind = parts.every((part) => part === parts[0]);
      if (parts.length === 0 || (!areAtoms && !isOneKind)) return true;
      return addAtomLayouts(item, parts[0], tables, IS_OPTIONAL);
    });
  }
  return sample.items.every((item, index) =>
    addAtomLayouts(item, key.items[index], tables, isOptional || sample.isLong),
  );
};

const getBits = (most: number) => 32 - Math.clz32(most);

const createLayout = (
  kind: number,
  bits: number,
  parts: Partial<PackedLayout> = {},
): PackedLayout => ({
  kind,
  bits,
  low: 0,
  items: [],
  starts: [],
  lengthBits: 0,
  capacity: 0,
  lengths: [],
  others: [],
  ...parts,
});

const GROWING_BITS = [6, 3, 2, 1, 0];
const LARGEST_GROWN_BITS = 10;
const GROWN_LENGTHS = 2;
const MAXIMUM_OTHERS = 16;

const getNumberLayout = (
  sample: Sample,
  spareBits: number,
  growingBits: number,
): PackedLayout | undefined => {
  if (sample.plan.kind === PlanKind.Boolean) return createLayout(LayoutKind.Boolean, 1);
  if (sample.atoms !== undefined) {
    return createLayout(LayoutKind.Number, sample.atoms.bits, { low: sample.atoms.low });
  }
  const others = sample.others;
  if (others.length > MAXIMUM_OTHERS) return undefined;
  const hasNumbers = sample.low <= sample.high;
  if (!hasNumbers && others.length === 0) return createLayout(LayoutKind.Number, spareBits);
  const low = hasNumbers ? sample.low : 0;
  const high = (hasNumbers ? sample.high : -1) + others.length;
  if (low < -(2 ** 30) || high >= 2 ** 30) return undefined;
  const isMask = sample.plan.kind === PlanKind.Packed;
  const spanBits = getBits(high - low);
  if (spanBits === 0 && !isMask) return createLayout(LayoutKind.Number, 0, { low, others });
  const isGrowing = growingBits > 0 && sample.high > sample.earlyHigh;
  const grownBits = isGrowing ? Math.min(LARGEST_GROWN_BITS, spanBits + growingBits) : 0;
  const numberBits = Math.min(PACKED_BITS, Math.max(spanBits + spareBits, grownBits));
  const isFromZero = low >= 0 && (isMask || getBits(high) <= numberBits);
  const bits = isMask ? Math.min(PACKED_BITS, sample.plan.byteCount * 8) : numberBits;
  return createLayout(LayoutKind.Number, bits, { low: isFromZero ? 0 : low, others });
};

const createList = (item: PackedLayout, capacity: number): PackedLayout => {
  const lengthBits = getBits(capacity);
  const starts: number[] = [];
  let end = lengthBits;
  for (let slot = 0; slot < capacity; slot++) {
    if ((end & 31) + item.bits > PACKED_BITS) end = (end + 31) & ~31;
    starts.push(end);
    end += item.bits;
  }
  const bits = end > PACKED_BITS ? (end + 31) & ~31 : end;
  return createLayout(LayoutKind.List, bits, { items: [item], starts, lengthBits, capacity });
};

const getLayout = (
  sample: Sample,
  spareBits: number,
  spareItems: number,
  growingBits: number,
  known: Map<Sample, PackedLayout>,
): PackedLayout | undefined => {
  const shared = known.get(sample);
  if (shared !== undefined) return shared;
  if (sample.plan.kind === PlanKind.List) {
    const item = getLayout(sample.items[0], spareBits, spareItems, growingBits, known);
    if (item === undefined || item.bits > PACKED_BITS) return undefined;
    const isGrowing = growingBits > 0 && sample.length > sample.earlyLength;
    const capacity = sample.length * (isGrowing ? GROWN_LENGTHS : 1);
    const layout = createList(item, Math.max(capacity, sample.length + spareItems));
    known.set(sample, layout);
    return layout;
  }
  const isTagged = sample.plan.kind === PlanKind.Tagged;
  if (sample.plan.kind !== PlanKind.Fixed && !isTagged) {
    const layout = getNumberLayout(sample, spareBits, growingBits);
    if (layout !== undefined) known.set(sample, layout);
    return layout;
  }
  const items: PackedLayout[] = [];
  const starts: number[] = [];
  let end = 0;
  for (const part of sample.items) {
    const item =
      part.plan === TAG_PLAN
        ? createLayout(LayoutKind.Number, getBits(part.high))
        : getLayout(part, spareBits, spareItems, growingBits, known);
    if (item === undefined) return undefined;
    const isNextWord = (end & 31) + item.bits > PACKED_BITS && (end & 31) !== 0;
    if (isNextWord) end = (end + 31) & ~31;
    items.push(item);
    starts.push(end);
    end += item.bits;
  }
  const bits = end > PACKED_BITS ? (end + 31) & ~31 : end;
  const lengths = isTagged ? sample.plan.shapes.map((shape) => shape.length + 1) : [];
  const kind = isTagged ? LayoutKind.Tagged : LayoutKind.Fixed;
  const layout = createLayout(kind, bits, { items, starts, lengths });
  known.set(sample, layout);
  return layout;
};

const MAXIMUM_WORDS = 24;
const MAXIMUM_GROWN_SHARE = 2;
const SPARES = [
  [3, 2],
  [2, 2],
  [3, 1],
  [2, 1],
  [1, 1],
  [0, 2],
  [0, 1],
  [3, 0],
  [2, 0],
  [1, 0],
];

const getSpareLayout = (sample: Sample): PackedLayout | undefined => {
  const least = getLayout(sample, 0, 0, 0, new Map());
  if (least === undefined || getWordCount(least.bits) > MAXIMUM_WORDS) return undefined;
  const leastWords = Math.max(1, getWordCount(least.bits));
  const grown = isListGrowing(sample) ? MAXIMUM_GROWN_SHARE : 1;
  const words = Math.min(MAXIMUM_WORDS, Math.ceil(leastWords * grown));
  for (const growingBits of GROWING_BITS) {
    for (const [bits, items] of SPARES) {
      const layout = getLayout(sample, bits, items, growingBits, new Map());
      if (layout !== undefined && getWordCount(layout.bits) <= words) return layout;
    }
  }
  return least;
};

const hasOtherLongLists = (sample: Sample, layout: PackedLayout): boolean => {
  const isList = layout.kind === LayoutKind.List;
  let isFound = isList && layout.bits > PACKED_BITS && !sample.isLong;
  if (isFound) sample.isLong = true;
  for (const [index, item] of layout.items.entries()) {
    if (hasOtherLongLists(sample.items[index], item)) isFound = true;
  }
  return isFound;
};

/** Finds a layout for a variable from its values in some states, or undefined if it has none that is small. */
export const findLayout = (
  plan: StatePlan,
  states: Plain[][],
  variable: number,
  earlier: number,
  given?: LayoutKey,
) => {
  const sample = createSample(plan);
  if (sample === undefined) return undefined;
  for (const [index, state] of states.entries()) {
    if (index === earlier) endEarlier(sample);
    addSample(sample, state[variable]);
  }
  const early = createSample(plan)!; for (const state of states.slice(0, earlier)) addSample(early, state[variable]); const grew = (a: any, b: any): void => { if (b.plan.kind === 5) console.error('GREW', variable, states.length, a.length, b.length); a.items.forEach((x: any, i: number) => grew(x, b.items[i])); }; grew(early, sample);
  for (;;) {
    if (given !== undefined && !addAtomLayouts(sample, given.key, given.atoms, IS_REQUIRED)) {
      return undefined;
    }
    const layout = getSpareLayout(sample);
    if (given === undefined || layout === undefined) return layout;
    if (!hasOtherLongLists(sample, layout)) return layout;
  }
};

/** Whether a layout holds nothing but numbers. */
export const isNumberLayout = (layout: PackedLayout) =>
  layout.kind === LayoutKind.Number && layout.others.length === 0;

/** How many numbers a layout has codes for. */
export const getNumberCount = (layout: PackedLayout) => 2 ** layout.bits - layout.others.length;

/** A layout for lists of numbers, if the longest one fits in a word. */
export const createNumberList = (low: number, high: number, capacity: number) => {
  const layout = createList(
    createLayout(LayoutKind.Number, getBits(high - low), { low }),
    capacity,
  );
  return layout.bits > PACKED_BITS ? undefined : layout;
};

/** A layout for lists of numbers that has room for the lists of two others. */
export const joinNumberLists = (left: PackedLayout, right: PackedLayout, capacity: number) => {
  const first = left.items[0];
  const second = right.items[0];
  const hasNumbers =
    left.kind === LayoutKind.List &&
    right.kind === LayoutKind.List &&
    isNumberLayout(first) &&
    isNumberLayout(second);
  if (!hasNumbers) return undefined;
  const low = Math.min(first.low, second.low);
  const high = Math.max(first.low + 2 ** first.bits - 1, second.low + 2 ** second.bits - 1);
  return createNumberList(low, high, capacity);
};

/** The layout that the items of a list have, or all items of a fixed value that is in one word. */
export const getEvenItem = (layout: PackedLayout): PackedLayout | undefined => {
  const item = layout.items[0];
  if (layout.kind === LayoutKind.List) return item;
  if (layout.kind === LayoutKind.Tagged) return undefined;
  if (item === undefined || item.bits > PACKED_BITS) return undefined;
  return layout.items.every((other) => other === item) ? item : undefined;
};

/** Writes a value into words that hold zeros where it goes. */
export const writePacked = (
  layout: PackedLayout,
  value: Plain,
  words: Int32Array,
  start: number,
  bit: number,
) => {
  switch (layout.kind) {
    case 0 satisfies typeof LayoutKind.Number:
    case 1 satisfies typeof LayoutKind.Boolean: {
      const isBoolean = typeof value === "boolean";
      if (isBoolean ? layout.kind === LayoutKind.Number : typeof value !== "number") throw ESCAPED;
      const number = Number(value);
      const other = number >= ATOM_BASE ? layout.others.indexOf(number) : -1;
      const word = other === -1 ? number - layout.low : 2 ** layout.bits - 1 - other;
      if (other === -1 && !(word >= 0 && word < getNumberCount(layout))) throw ESCAPED;
      if (layout.bits > 0) words[start + (bit >>> 5)] |= word << (bit & 31);
      return;
    }
    case 2 satisfies typeof LayoutKind.Fixed: {
      if (!Array.isArray(value) || value.length !== layout.items.length) throw ESCAPED;
      const items = layout.items;
      const starts = layout.starts;
      for (let index = 0; index < items.length; index++) {
        writePacked(items[index], value[index], words, start, bit + starts[index]);
      }
      return;
    }
    case 4 satisfies typeof LayoutKind.Tagged: {
      if (!Array.isArray(value) || value.length !== layout.lengths[Number(value[0])]) throw ESCAPED;
      const starts = layout.starts;
      for (let index = 0; index < value.length; index++) {
        writePacked(layout.items[index], value[index], words, start, bit + starts[index]);
      }
      return;
    }
    default: {
      if (!Array.isArray(value) || value.length > layout.capacity) throw ESCAPED;
      const item = layout.items[0];
      const length = value.length;
      const starts = layout.starts;
      if (layout.lengthBits > 0) words[start + (bit >>> 5)] |= length << (bit & 31);
      for (let index = 0; index < length; index++) {
        writePacked(item, value[index], words, start, bit + starts[index]);
      }
    }
  }
};

/** Reads a value that `writePacked` wrote. */
export const readPacked = (
  layout: PackedLayout,
  words: Int32Array,
  start: number,
  bit: number,
): Plain => {
  switch (layout.kind) {
    case 0 satisfies typeof LayoutKind.Number: {
      const mask = 2 ** layout.bits - 1;
      const code = mask === 0 ? 0 : (words[start + (bit >>> 5)] >>> (bit & 31)) & mask;
      return code < getNumberCount(layout) ? layout.low + code : layout.others[mask - code];
    }
    case 1 satisfies typeof LayoutKind.Boolean:
      return ((words[start + (bit >>> 5)] >>> (bit & 31)) & 1) !== 0;
    case 2 satisfies typeof LayoutKind.Fixed: {
      const items = layout.items;
      const starts = layout.starts;
      const value: Plain[] = [];
      for (let index = 0; index < items.length; index++) {
        value.push(readPacked(items[index], words, start, bit + starts[index]));
      }
      return value;
    }
    case 4 satisfies typeof LayoutKind.Tagged: {
      const tag = Number(readPacked(layout.items[0], words, start, bit));
      const length = layout.lengths[tag];
      const value: Plain[] = [tag];
      for (let index = 1; index < length; index++) {
        value.push(readPacked(layout.items[index], words, start, bit + layout.starts[index]));
      }
      return value;
    }
    default: {
      const value: Plain[] = [];
      if (layout.lengthBits === 0) return value;
      const item = layout.items[0];
      const mask = 2 ** layout.lengthBits - 1;
      const length = (words[start + (bit >>> 5)] >>> (bit & 31)) & mask;
      const starts = layout.starts;
      for (let index = 0; index < length; index++) {
        value.push(readPacked(item, words, start, bit + starts[index]));
      }
      return value;
    }
  }
};

/** The bits that a value can have in one of its words. */
export const getUsedBits = (layout: PackedLayout, word: number): number => {
  if (layout.starts.length === 0) return word === 0 ? 2 ** layout.bits - 1 : 0;
  const isList = layout.kind === LayoutKind.List;
  let used = isList && word === 0 ? 2 ** layout.lengthBits - 1 : 0;
  for (const [index, start] of layout.starts.entries()) {
    const inner = word - (start >>> 5);
    if (inner < 0) continue;
    used |= getUsedBits(layout.items[isList ? 0 : index], inner) << (start & 31);
  }
  return used;
};

export const getWho = () => { const o = Error.stackTraceLimit; Error.stackTraceLimit = 16; const t = (new Error().stack ?? '').split(String.fromCharCode(10)).slice(4, 13).map((l) => (l.match(/at (\S+) .*:(\d+):\d+/) ?? []).slice(1, 3).join(':')).join(' < '); Error.stackTraceLimit = o; return t; };
const notes = new Map<string, number>();
const shape = (l: PackedLayout): string => l.kind === 2 ? "{" + l.items.map(shape).join(",") + "}" : l.kind === 4 ? "T{" + l.items.map(shape).join(",") + "}" : l.kind === 3 ? "L" + l.capacity + "x" + shape(l.items[0]) : l.kind === 1 ? "b" : "n" + l.bits;
const note = (what: string, layout: PackedLayout) => { const key = what + " " + shape(layout); notes.set(key, (notes.get(key) ?? 0) + 1); };
const SEEN: Record<string, number> = {};
export const see = (name: string, by = 1) => { SEEN[name] = (SEEN[name] ?? 0) + by; };
const T0 = performance.now(); export const checkTime = () => { if (performance.now() - T0 > 1000) process.exit(3); };
process.on("exit", () => { console.error("SEEN", JSON.stringify(SEEN)); for (const [k, v] of [...notes].sort((a, b) => b[1] - a[1]).slice(0, 24)) console.error("NOTE", v, k.slice(0, 500)); });
/** Gives rules the array that some words hold. */
export class PackedReader {
  readonly layout: PackedLayout;
  readonly words: Int32Array;

  constructor(layout: PackedLayout, words: Int32Array) {
    this.layout = layout;
    this.words = words;
  }

  who = getWho();
  read(): Plain {
    note('read  ' + this.who, this.layout);
    return readPacked(this.layout, this.words, 0, 0);
  }
}

/** Gives rules the words of an array. */
export class PackedWriter {
  readonly layout: PackedLayout;
  readonly words: Int32Array;

  constructor(layout: PackedLayout) {
    this.layout = layout;
    this.words = new Int32Array(Math.max(1, getWordCount(layout.bits)));
  }

  who = getWho();
  write(value: Plain): number {
    note('write ' + this.who, this.layout);
    this.words.fill(0);
    writePacked(this.layout, value, this.words, 0, 0);
    return this.words[0];
  }
}

const isPlainValue = (value: unknown): value is Plain =>
  typeof value === "number" ||
  typeof value === "boolean" ||
  (Array.isArray(value) && value.every(isPlainValue));

/** The words of a constant, or undefined if they have no room for it. */
export const tryPackConstant = (layout: PackedLayout, value: unknown): Int32Array | undefined => {
  if (!isPlainValue(value)) return undefined;
  const words = new Int32Array(getWordCount(layout.bits));
  try {
    writePacked(layout, value, words, 0, 0);
  } catch (error) {
    if (error === ESCAPED) return undefined;
    throw error;
  }
  return words;
};
