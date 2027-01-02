import { PlanKind } from "./rule-plans";
import type { StatePlan } from "./state-codec";
import { ESCAPED, type Plain } from "./typed-tier-runtime";

const IS_GROWTH_UNEXPECTED = false;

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
  /** The bit where each part of a fixed value starts, counted from the start of the value. */
  starts: number[];
  /** The bits of the length of a list, which come before its items. */
  lengthBits: number;
  capacity: number;
  /** How many items a tagged value has for each tag. */
  lengths: number[];
}

interface Sample {
  plan: StatePlan;
  low: number;
  high: number;
  length: number;
  items: Sample[];
  /** The largest number in the first half of the states. */
  earlyHigh: number;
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
});

/** The plan that every shape of a tagged value has at a position, or undefined if they differ. */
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
    plan.kind === PlanKind.Packed;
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

const endFirstHalf = (sample: Sample) => {
  sample.earlyHigh = sample.high;
  for (const item of sample.items) endFirstHalf(item);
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
  ...parts,
});

const GROWING_BITS = 6;
const LARGEST_GROWN_BITS = 10;

const getNumberLayout = (
  sample: Sample,
  spareBits: number,
  isGrowthExpected: boolean,
): PackedLayout | undefined => {
  if (sample.plan.kind === PlanKind.Boolean) return createLayout(LayoutKind.Boolean, 1);
  const low = sample.low;
  const high = sample.high;
  if (low > high) return createLayout(LayoutKind.Number, spareBits);
  if (low < -(2 ** 30) || high >= 2 ** 30) return undefined;
  const isMask = sample.plan.kind === PlanKind.Packed;
  const spanBits = getBits(high - low);
  if (spanBits === 0 && !isMask) return createLayout(LayoutKind.Number, 0, { low });
  const isGrowing = isGrowthExpected && high > sample.earlyHigh;
  const grownBits = isGrowing ? Math.min(LARGEST_GROWN_BITS, spanBits + GROWING_BITS) : 0;
  const numberBits = Math.min(PACKED_BITS, Math.max(spanBits + spareBits, grownBits));
  const isFromZero = low >= 0 && (isMask || getBits(high) <= numberBits);
  const bits = isMask ? Math.min(PACKED_BITS, sample.plan.byteCount * 8) : numberBits;
  return createLayout(LayoutKind.Number, bits, { low: isFromZero ? 0 : low });
};

const getLayout = (
  sample: Sample,
  spareBits: number,
  spareItems: number,
  isGrowthExpected: boolean,
  known: Map<Sample, PackedLayout>,
): PackedLayout | undefined => {
  const shared = known.get(sample);
  if (shared !== undefined) return shared;
  if (sample.plan.kind === PlanKind.List) {
    const item = getLayout(sample.items[0], spareBits, spareItems, isGrowthExpected, known);
    if (item === undefined || item.bits > PACKED_BITS) return undefined;
    const capacity = sample.length + spareItems;
    const lengthBits = getBits(capacity);
    const bits = lengthBits + capacity * item.bits;
    if (bits > PACKED_BITS) return undefined;
    const layout = createLayout(LayoutKind.List, bits, { items: [item], lengthBits, capacity });
    known.set(sample, layout);
    return layout;
  }
  const isTagged = sample.plan.kind === PlanKind.Tagged;
  if (sample.plan.kind !== PlanKind.Fixed && !isTagged) {
    const layout = getNumberLayout(sample, spareBits, isGrowthExpected);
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
        : getLayout(part, spareBits, spareItems, isGrowthExpected, known);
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
  const least = getLayout(sample, 0, 0, IS_GROWTH_UNEXPECTED, new Map());
  if (least === undefined || getWordCount(least.bits) > MAXIMUM_WORDS) return undefined;
  const words = Math.max(1, getWordCount(least.bits));
  for (const isGrowthExpected of [true, false]) {
    for (const [bits, items] of SPARES) {
      const layout = getLayout(sample, bits, items, isGrowthExpected, new Map());
      if (layout !== undefined && getWordCount(layout.bits) <= words) return layout;
    }
  }
  return least;
};

/** Finds a layout for a variable from its values in some states, or undefined if it has none that is small. */
export const findLayout = (plan: StatePlan, states: Plain[][], variable: number) => {
  const sample = createSample(plan);
  if (sample === undefined) return undefined;
  const half = states.length >>> 1;
  for (const [index, state] of states.entries()) {
    if (index === half) endFirstHalf(sample);
    addSample(sample, state[variable]);
  }
  return getSpareLayout(sample);
};

/** The layout that the items of a list have, or all items of a fixed value that is in one word. */
export const getEvenItem = (layout: PackedLayout): PackedLayout | undefined => {
  const item = layout.items[0];
  if (layout.kind === LayoutKind.List) return item;
  if (layout.kind === LayoutKind.Tagged) return undefined;
  const isOneWord = getWordCount(layout.bits) <= 1;
  return isOneWord && layout.items.every((other) => other === item) ? item : undefined;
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
      if (typeof value === "object") throw ESCAPED;
      const word = Number(value) - layout.low;
      if (!(word >= 0 && word < 2 ** layout.bits)) throw ESCAPED;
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
      let place = bit;
      if (layout.lengthBits > 0) words[start + (place >>> 5)] |= length << (place & 31);
      place += layout.lengthBits;
      for (let index = 0; index < length; index++) {
        writePacked(item, value[index], words, start, place);
        place += item.bits;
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
    case 0 satisfies typeof LayoutKind.Number:
      if (layout.bits === 0) return layout.low;
      return layout.low + ((words[start + (bit >>> 5)] >>> (bit & 31)) & (2 ** layout.bits - 1));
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
      let place = bit + layout.lengthBits;
      for (let index = 0; index < length; index++) {
        value.push(readPacked(item, words, start, place));
        place += item.bits;
      }
      return value;
    }
  }
};

/** The bits that a value can have in one of its words. */
export const getUsedBits = (layout: PackedLayout, word: number): number => {
  const isSplit = layout.kind === LayoutKind.Fixed || layout.kind === LayoutKind.Tagged;
  if (!isSplit) return word === 0 ? 2 ** layout.bits - 1 : 0;
  let used = 0;
  for (let index = 0; index < layout.items.length; index++) {
    const start = layout.starts[index];
    const inner = word - (start >>> 5);
    if (inner >= 0) used |= getUsedBits(layout.items[index], inner) << (start & 31);
  }
  return used;
};

/** Gives rules the array that some words hold. */
export class PackedReader {
  readonly layout: PackedLayout;
  readonly words: Int32Array;

  constructor(layout: PackedLayout, words: Int32Array) {
    this.layout = layout;
    this.words = words;
  }

  read(): Plain {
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

  write(value: Plain): number {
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
