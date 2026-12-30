import { createComparison, isExactOrder, type PlainOrder } from "./plain-order";
import { ImageKind } from "./rule-plans";
import type { ImagePlan } from "./state-image";
import { ATOM_BASE, type Plain } from "./typed-tier-runtime";

const SlotKind = {
  Number: 0,
  Rank: 1,
  Part: 2,
  Atoms: 3,
  Mixeds: 4,
  Options: 5,
  AtomSet: 6,
  MixedSet: 7,
} as const;

interface Slot {
  kind: number;
  /** The slots that hold parts of the same type, which a permutation can swap. */
  group: number;
  order: PlainOrder;
}

interface SlotLayout {
  slots: Slot[];
  /** For each permutation, the slot that each slot takes its value from. */
  sources: number[][];
}

const MAXIMUM_SLOTS = 64;
const MAXIMUM_GROUP = 16;
const MAXIMUM_ATOMS = 31;
const MAXIMUM_SOURCES = 2 ** 18;
/** Every model value comes before every number, so a number has a code above the model values. */
const NUMBER_CODE = 2 ** 30;
const NUMBER_CODES = 2 ** 29;
/** The numbers that a set of numbers and model values holds as bits below those of its model values. */
const SET_NUMBERS = 16;
const FIRST_SET_NUMBER = -1;
const SET_SIZE = 2 ** (MAXIMUM_ATOMS + SET_NUMBERS);
const NO_CODE = 2 ** 31 - 1;

const getItemKind = (plan: ImagePlan): number | undefined => {
  if (plan.kind === ImageKind.Atom && plan.order.kind === "rank") return SlotKind.Atoms;
  if (plan.kind === ImageKind.Mixed && plan.order.kind === "mixed") return SlotKind.Mixeds;
  if (plan.kind === ImageKind.Option && plan.order.kind === "option") return SlotKind.Options;
  return undefined;
};

const getSlotKind = (plan: ImagePlan, atomCount: number): number | undefined => {
  const isLengthFirst = plan.order.kind === "list" && plan.order.isLengthFirst;
  switch (plan.kind) {
    case ImageKind.Same:
      if (plan.order.kind === "number") return SlotKind.Number;
      if (plan.order.kind === "rank") return SlotKind.Rank;
      return isExactOrder(plan.order) ? SlotKind.Part : undefined;
    case ImageKind.Atom:
    case ImageKind.Mixed:
    case ImageKind.Option:
      return getItemKind(plan);
    case ImageKind.List:
      return isLengthFirst ? getItemKind(plan.items[0]) : undefined;
    case ImageKind.AtomSet:
    case ImageKind.Set: {
      if (!isLengthFirst || atomCount > MAXIMUM_ATOMS) return undefined;
      const item = getItemKind(plan.items[0]);
      if (item === SlotKind.Atoms) return SlotKind.AtomSet;
      return item === SlotKind.Mixeds ? SlotKind.MixedSet : undefined;
    }
  }
  return undefined;
};

const createLayout = (
  plan: ImagePlan,
  imageCount: number,
  atomCount: number,
  groups: ImagePlan[],
): SlotLayout | undefined => {
  if (plan.kind === ImageKind.Function) {
    const sources = plan.sources;
    const item = createLayout(plan.items[0], imageCount, atomCount, groups);
    if (sources === undefined || item === undefined) return undefined;
    const size = item.slots.length;
    const count = sources[0].length;
    if (size * count > MAXIMUM_SLOTS || size * count * imageCount > MAXIMUM_SOURCES)
      return undefined;
    const layout: SlotLayout = { slots: [], sources: item.sources.map(() => []) };
    for (let index = 0; index < count; index++) {
      for (let slot = 0; slot < size; slot++) layout.slots.push(item.slots[slot]);
      for (let image = 0; image < imageCount; image++) {
        for (let slot = 0; slot < size; slot++) {
          layout.sources[image].push(sources[image][index] * size + item.sources[image][slot]);
        }
      }
    }
    return layout;
  }
  if (plan.kind === ImageKind.Fields) {
    const layout: SlotLayout = {
      slots: [],
      sources: Array.from({ length: imageCount }, () => []),
    };
    for (const position of plan.positions) {
      const part = createLayout(plan.items[position], imageCount, atomCount, groups);
      if (part === undefined) return undefined;
      const start = layout.slots.length;
      if (start + part.slots.length > MAXIMUM_SLOTS) return undefined;
      for (const slot of part.slots) layout.slots.push(slot);
      for (let image = 0; image < imageCount; image++) {
        for (const source of part.sources[image]) layout.sources[image].push(start + source);
      }
    }
    return layout;
  }
  const kind = getSlotKind(plan, atomCount);
  if (kind === undefined) return undefined;
  groups.push(plan);
  return {
    slots: [{ kind, group: groups.length - 1, order: plan.order }],
    sources: Array.from({ length: imageCount }, () => [0]),
  };
};

const getGroups = (slots: Slot[]): number[][] | undefined => {
  const groups = new Map<number, number[]>();
  for (const [index, slot] of slots.entries()) {
    if (slot.kind !== SlotKind.Part) continue;
    const group = groups.get(slot.group);
    if (group === undefined) groups.set(slot.group, [index]);
    else group.push(index);
  }
  const found = [...groups.values()];
  return found.some((group) => group.length > MAXIMUM_GROUP) ? undefined : found;
};

class KeyedSlot {
  readonly kind: number;
  /** The next slot that a permutation can swap with this one, which is the first after the last. */
  next: KeyedSlot;
  /** The number, the rank, or the size of a list. */
  base: number;
  part: Plain;
  /** The code of a single item. */
  code: number;
  count: number;
  readonly atoms: Int32Array;

  constructor(kind: number) {
    this.kind = kind | 0;
    this.next = this;
    this.base = 0;
    this.part = 0;
    this.code = 0;
    this.count = 0;
    this.atoms = new Int32Array(kind >= SlotKind.Atoms ? MAXIMUM_ATOMS : 0);
  }
}

const createSlots = (slots: Slot[]): KeyedSlot[] => {
  const created = slots.map((slot) => new KeyedSlot(slot.kind));
  const firsts = new Map<number, KeyedSlot>();
  const lasts = new Map<number, KeyedSlot>();
  for (const [index, slot] of slots.entries()) {
    const current = created[index];
    const last = lasts.get(slot.group);
    if (last === undefined) firsts.set(slot.group, current);
    else last.next = current;
    lasts.set(slot.group, current);
  }
  for (const [group, last] of lasts) last.next = firsts.get(group) ?? last;
  return created;
};

/** A part of the value, which holds a slot or other parts. */
class KeyedPart {
  readonly position: number;
  readonly slot: KeyedSlot | undefined;
  readonly parts: KeyedPart[];
  /** The number of items that the value must have, or -1. */
  readonly length: number;

  constructor(position: number, slot: KeyedSlot | undefined, parts: KeyedPart[], length: number) {
    this.position = position | 0;
    this.slot = slot;
    this.parts = parts;
    this.length = length | 0;
  }
}

const createPart = (plan: ImagePlan, position: number, slots: Iterator<KeyedSlot>): KeyedPart => {
  if (plan.kind === ImageKind.Function) {
    const length = plan.sources?.[0].length ?? 0;
    const parts = Array.from({ length }, (_part, index) => createPart(plan.items[0], index, slots));
    return new KeyedPart(position, undefined, parts, length);
  }
  if (plan.kind === ImageKind.Fields) {
    const parts = plan.positions.map((field) => createPart(plan.items[field], field, slots));
    return new KeyedPart(position, undefined, parts, -1);
  }
  return new KeyedPart(position, slots.next().value, [], -1);
};

/** The model value that an item is, the code of an item that no permutation changes, or -1. */
const getCode = (kind: number, item: Plain): number => {
  if (typeof item === "boolean") {
    return kind === SlotKind.Options ? (item ? NUMBER_CODE + 1 : NUMBER_CODE) : -1;
  }
  if (typeof item !== "number") return -1;
  if (kind !== SlotKind.Mixeds && kind !== SlotKind.MixedSet) return item | 0;
  if (item >= ATOM_BASE) return (item - ATOM_BASE) | 0;
  return item >= -NUMBER_CODES && item < NUMBER_CODES ? (NUMBER_CODE + (item | 0)) | 0 : -1;
};

const loadSet = (slot: KeyedSlot, value: Plain): boolean => {
  if (!Array.isArray(value) || value.length > MAXIMUM_ATOMS) return false;
  const kind = slot.kind;
  const atoms = slot.atoms;
  const length = value.length;
  let count = 0;
  let numbers = 0;
  for (let index = 0; index < length; index++) {
    const code = getCode(kind, value[index]) | 0;
    if (code < 0) return false;
    if (code < MAXIMUM_ATOMS) {
      atoms[count] = code;
      count = (count + 1) | 0;
      continue;
    }
    const place = (code - NUMBER_CODE - FIRST_SET_NUMBER) | 0;
    if (place < 0 || place >= SET_NUMBERS) return false;
    numbers |= 1 << (SET_NUMBERS - 1 - place);
  }
  slot.count = count;
  slot.base = length * SET_SIZE - numbers;
  return true;
};

const loadItems = (slot: KeyedSlot, value: Plain): boolean => {
  const kind = slot.kind;
  if (!Array.isArray(value)) {
    const code = getCode(kind, value) | 0;
    slot.code = code;
    slot.count = 1;
    slot.base = 1;
    return code >= 0;
  }
  const length = value.length;
  if (length > MAXIMUM_ATOMS) return false;
  const atoms = slot.atoms;
  for (let index = 0; index < length; index++) {
    const code = getCode(kind, value[index]) | 0;
    if (code < 0) return false;
    atoms[index] = code;
  }
  slot.count = length;
  slot.base = length;
  if (length > 0) slot.code = atoms[0] | 0;
  return true;
};

const loadPart = (part: KeyedPart, value: Plain, ranks: Int32Array): boolean => {
  const slot = part.slot;
  if (slot !== undefined) {
    const kind = slot.kind;
    if (kind >= SlotKind.AtomSet) return loadSet(slot, value);
    if (kind >= SlotKind.Atoms) return loadItems(slot, value);
    if (kind === SlotKind.Part) {
      slot.part = value;
      return true;
    }
    if (typeof value !== "number") return false;
    slot.base = kind === SlotKind.Rank ? ranks[value] | 0 : value;
    return true;
  }
  if (!Array.isArray(value)) return false;
  if (part.length !== -1 && value.length !== part.length) return false;
  const parts = part.parts;
  for (let index = 0; index < parts.length; index++) {
    const inner = parts[index];
    if (!loadPart(inner, value[inner.position], ranks)) return false;
  }
  return true;
};

const isUniform = (slot: KeyedSlot): boolean => {
  const kind = slot.kind;
  if (kind >= SlotKind.AtomSet) return false;
  const base = slot.base;
  const isCoded = kind >= SlotKind.Atoms;
  const code = slot.code;
  if (isCoded && (base !== 1 || code < NUMBER_CODE - NUMBER_CODES)) return false;
  for (let other = slot.next; other !== slot; other = other.next) {
    if (other.base !== base || (isCoded && other.code !== code)) return false;
  }
  return true;
};

/** Compares the images of a value of a fixed shape as numbers in the order that TLC gives to them. */
export class KeyedValue {
  readonly root: KeyedPart;
  readonly size: number;
  readonly slots: KeyedSlot[];
  /** For each permutation after the value itself, the slot that each slot takes its value from. */
  readonly sources: KeyedSlot[];
  readonly ranks: Int32Array;
  readonly atomCount: number;
  readonly groups: KeyedSlot[][];
  readonly comparisons: ((left: Plain, right: Plain) => number)[];

  constructor(plan: ImagePlan, layout: SlotLayout, groups: number[][], ranks: Int32Array) {
    const slots = createSlots(layout.slots);
    this.root = createPart(plan, 0, slots.values());
    this.size = slots.length | 0;
    this.slots = slots;
    this.sources = [
      slots,
      ...layout.sources.map((sources) => sources.map((slot) => slots[slot])),
    ].flat();
    this.ranks = ranks;
    this.atomCount = ranks.length | 0;
    this.groups = groups.map((group) => group.map((slot) => slots[slot]));
    this.comparisons = groups.map((group) => createComparison(ranks, layout.slots[group[0]].order));
  }

  rankParts(group: KeyedSlot[], compare: (left: Plain, right: Plain) => number) {
    for (let index = 0; index < group.length; index++) group[index].base = 0;
    for (let index = 1; index < group.length; index++) {
      const slot = group[index];
      const part = slot.part;
      for (let other = 0; other < index; other++) {
        const otherSlot = group[other];
        if (part === otherSlot.part) continue;
        const comparison = compare(part, otherSlot.part);
        if (comparison > 0) slot.base++;
        else if (comparison < 0) otherSlot.base++;
      }
    }
  }

  load(value: Plain): boolean {
    if (!loadPart(this.root, value, this.ranks)) return false;
    for (let index = 0; index < this.groups.length; index++) {
      this.rankParts(this.groups[index], this.comparisons[index]);
    }
    return true;
  }

  keepSmallest(images: Int32Array, listed: Int32Array, count: number): number {
    const size = this.size;
    const slots = this.slots;
    let left = count | 0;
    for (let position = 0; position < size && left > 1; position++) {
      const slot = slots[position];
      if (isUniform(slot)) continue;
      const kind = slot.kind;
      if (kind >= SlotKind.AtomSet) {
        left = this.keepSmallestSets(images, listed, left, position) | 0;
        continue;
      }
      if (slot.next !== slot) left = this.keepSmallestBases(listed, left, position) | 0;
      if (kind >= SlotKind.Atoms) {
        left = this.keepSmallestItems(images, listed, left, position) | 0;
      }
    }
    return left;
  }

  keepSmallestBases(listed: Int32Array, count: number, position: number): number {
    const size = this.size;
    const sources = this.sources;
    let smallest = Infinity;
    let kept = 0;
    for (let index = 0; index < count; index++) {
      const image = listed[index] | 0;
      const key = sources[(Math.imul(size, image) + position) | 0].base;
      if (key > smallest) continue;
      if (key < smallest) {
        smallest = key;
        kept = 0;
      }
      listed[kept] = image;
      kept = (kept + 1) | 0;
    }
    return kept;
  }

  keepSmallestItems(
    images: Int32Array,
    listed: Int32Array,
    count: number,
    position: number,
  ): number {
    const size = this.size;
    const atomCount = this.atomCount;
    const sources = this.sources;
    const length = sources[(Math.imul(size, listed[0]) + position) | 0].count;
    let left = count | 0;
    for (let offset = 0; offset < length && left > 1; offset++) {
      let smallest = NO_CODE;
      let kept = 0;
      for (let index = 0; index < left; index++) {
        const image = listed[index] | 0;
        const slot = sources[(Math.imul(size, image) + position) | 0];
        const code = offset === 0 ? slot.code : slot.atoms[offset] | 0;
        const rank = code < atomCount ? images[(Math.imul(atomCount, image) + code) | 0] | 0 : code;
        if (rank > smallest) continue;
        if (rank < smallest) {
          smallest = rank;
          kept = 0;
        }
        listed[kept] = image;
        kept = (kept + 1) | 0;
      }
      left = kept;
    }
    return left;
  }

  keepSmallestSets(
    images: Int32Array,
    listed: Int32Array,
    count: number,
    position: number,
  ): number {
    const size = this.size;
    const atomCount = this.atomCount;
    const sources = this.sources;
    let smallest = Infinity;
    let kept = 0;
    for (let index = 0; index < count; index++) {
      const image = listed[index] | 0;
      const slot = sources[(Math.imul(size, image) + position) | 0];
      const start = Math.imul(atomCount, image);
      const atoms = slot.atoms;
      const end = slot.count;
      let bits = 0;
      for (let atom = 0; atom < end; atom++) {
        bits |= 1 << (MAXIMUM_ATOMS - 1 - images[(start + atoms[atom]) | 0]);
      }
      const key = slot.base - bits * 2 ** SET_NUMBERS;
      if (key > smallest) continue;
      if (key < smallest) {
        smallest = key;
        kept = 0;
      }
      listed[kept] = image;
      kept = (kept + 1) | 0;
    }
    return kept;
  }
}

/** Returns undefined if the variable has a part whose images don't compare as numbers. */
export const createKeyedValue = (
  plan: ImagePlan,
  ranks: Int32Array,
  imageCount: number,
): KeyedValue | undefined => {
  const layout = createLayout(plan, imageCount, ranks.length, []);
  if (layout === undefined || layout.slots.length === 0) return undefined;
  const groups = getGroups(layout.slots);
  return groups && new KeyedValue(plan, layout, groups, ranks);
};

/** Returns the variables before the first with a part whose images don't compare as numbers. */
export const createKeyedValues = (
  plans: ImagePlan[],
  ranks: Int32Array,
  imageCount: number,
): KeyedValue[] => {
  const values: KeyedValue[] = [];
  for (const plan of plans) {
    const value = createKeyedValue(plan, ranks, imageCount);
    if (value === undefined) break;
    values.push(value);
  }
  return values;
};
