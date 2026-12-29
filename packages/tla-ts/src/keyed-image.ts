import { createComparison, isExactOrder, type PlainOrder } from "./plain-order";
import { ImageKind } from "./rule-plans";
import type { ImagePlan } from "./state-image";
import type { Plain } from "./typed-tier-runtime";

const SlotKind = { Number: 0, Rank: 1, Part: 2, Atoms: 3, AtomSet: 4 } as const;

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

const isAtomList = (order: PlainOrder) =>
  order.kind === "list" && order.isLengthFirst && order.item.kind === "rank";

const getSlotKind = (plan: ImagePlan, atomCount: number): number | undefined => {
  switch (plan.kind) {
    case ImageKind.Same:
      if (plan.order.kind === "number") return SlotKind.Number;
      if (plan.order.kind === "rank") return SlotKind.Rank;
      return isExactOrder(plan.order) ? SlotKind.Part : undefined;
    case ImageKind.Atom:
      return SlotKind.Atoms;
    case ImageKind.List:
      return plan.items[0].kind === ImageKind.Atom && isAtomList(plan.order)
        ? SlotKind.Atoms
        : undefined;
    case ImageKind.AtomSet:
      return atomCount <= MAXIMUM_ATOMS && isAtomList(plan.order) ? SlotKind.AtomSet : undefined;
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

const getNextSlots = (slots: Slot[]): Int32Array => {
  const next = new Int32Array(slots.length);
  const firsts = new Map<number, number>();
  const lasts = new Map<number, number>();
  for (const [index, slot] of slots.entries()) {
    const last = lasts.get(slot.group);
    if (last === undefined) firsts.set(slot.group, index);
    else next[last] = index;
    lasts.set(slot.group, index);
  }
  for (const [group, last] of lasts) next[last] = firsts.get(group) ?? last;
  return next;
};

/** Compares the images of a value of a fixed shape as numbers in the order that TLC gives to them. */
export class KeyedValue {
  readonly plan: ImagePlan;
  readonly size: number;
  readonly kinds: Int32Array;
  readonly sources: Int32Array;
  readonly next: Int32Array;
  readonly ranks: Int32Array;
  readonly atomCount: number;
  readonly groups: number[][];
  readonly comparisons: ((left: Plain, right: Plain) => number)[];
  readonly parts: Plain[];
  readonly bases: Float64Array;
  readonly counts: Int32Array;
  readonly atoms: Int32Array;
  loaded: number;

  constructor(plan: ImagePlan, layout: SlotLayout, groups: number[][], ranks: Int32Array) {
    const size = layout.slots.length;
    this.plan = plan;
    this.size = size;
    this.kinds = Int32Array.from(layout.slots, (slot) => slot.kind);
    this.sources = new Int32Array(size * (layout.sources.length + 1));
    for (let slot = 0; slot < size; slot++) this.sources[slot] = slot;
    for (const [image, sources] of layout.sources.entries())
      this.sources.set(sources, size * (image + 1));
    this.next = getNextSlots(layout.slots);
    this.ranks = ranks;
    this.atomCount = ranks.length;
    this.groups = groups;
    this.comparisons = groups.map((group) => createComparison(ranks, layout.slots[group[0]].order));
    this.parts = layout.slots.map(() => 0);
    this.bases = new Float64Array(size);
    this.counts = new Int32Array(size);
    this.atoms = new Int32Array(size * MAXIMUM_ATOMS);
    this.loaded = 0;
  }

  loadSlots(plan: ImagePlan, value: Plain): boolean {
    if (plan.kind === ImageKind.Function) {
      if (!Array.isArray(value) || value.length !== plan.sources?.[0].length) return false;
      const item = plan.items[0];
      for (let index = 0; index < value.length; index++) {
        if (!this.loadSlots(item, value[index])) return false;
      }
      return true;
    }
    if (plan.kind === ImageKind.Fields) {
      if (!Array.isArray(value)) return false;
      const positions = plan.positions;
      for (let index = 0; index < positions.length; index++) {
        const position = positions[index];
        if (!this.loadSlots(plan.items[position], value[position])) return false;
      }
      return true;
    }
    const slot = this.loaded++;
    this.counts[slot] = 0;
    switch (this.kinds[slot]) {
      case 0 satisfies typeof SlotKind.Number:
        if (typeof value !== "number") return false;
        this.bases[slot] = value;
        return true;
      case 1 satisfies typeof SlotKind.Rank:
        if (typeof value !== "number") return false;
        this.bases[slot] = this.ranks[value];
        return true;
      case 2 satisfies typeof SlotKind.Part:
        this.parts[slot] = value;
        return true;
    }
    return this.loadAtoms(slot, value);
  }

  loadAtoms(slot: number, value: Plain): boolean {
    const start = slot * MAXIMUM_ATOMS;
    const isSet = this.kinds[slot] === SlotKind.AtomSet;
    if (typeof value === "number") {
      if (isSet) return false;
      this.atoms[start] = value;
      this.counts[slot] = 1;
      this.bases[slot] = 1;
      return true;
    }
    if (!Array.isArray(value) || value.length > MAXIMUM_ATOMS) return false;
    for (let index = 0; index < value.length; index++) {
      const atom = value[index];
      if (typeof atom !== "number") return false;
      this.atoms[start + index] = atom;
    }
    this.counts[slot] = value.length;
    this.bases[slot] = isSet ? value.length * 2 ** MAXIMUM_ATOMS : value.length;
    return true;
  }

  rankParts(group: number[], compare: (left: Plain, right: Plain) => number) {
    const parts = this.parts;
    const bases = this.bases;
    for (let index = 0; index < group.length; index++) bases[group[index]] = 0;
    for (let index = 1; index < group.length; index++) {
      const slot = group[index];
      const part = parts[slot];
      for (let other = 0; other < index; other++) {
        const otherSlot = group[other];
        if (part === parts[otherSlot]) continue;
        const comparison = compare(part, parts[otherSlot]);
        if (comparison > 0) bases[slot]++;
        else if (comparison < 0) bases[otherSlot]++;
      }
    }
  }

  load(value: Plain): boolean {
    this.loaded = 0;
    if (!this.loadSlots(this.plan, value)) return false;
    for (let index = 0; index < this.groups.length; index++) {
      this.rankParts(this.groups[index], this.comparisons[index]);
    }
    return true;
  }

  isUniform(position: number): boolean {
    if (this.kinds[position] >= SlotKind.Atoms) return false;
    const next = this.next;
    const bases = this.bases;
    const base = bases[position];
    for (let slot = next[position]; slot !== position; slot = next[slot]) {
      if (bases[slot] !== base) return false;
    }
    return true;
  }

  keepSmallest(images: Int32Array, listed: Int32Array, count: number): number {
    const size = this.size;
    const kinds = this.kinds;
    const sources = this.sources;
    const bases = this.bases;
    let left = count;
    for (let position = 0; position < size && left > 1; position++) {
      if (this.isUniform(position)) continue;
      const kind = kinds[position];
      if (kind === SlotKind.AtomSet) {
        left = this.keepSmallestSets(images, listed, left, position);
        continue;
      }
      if (this.next[position] !== position) {
        let smallest = Infinity;
        let kept = 0;
        for (let index = 0; index < left; index++) {
          const image = listed[index];
          const key = bases[sources[size * image + position]];
          if (key > smallest) continue;
          if (key < smallest) {
            smallest = key;
            kept = 0;
          }
          listed[kept] = image;
          kept++;
        }
        left = kept;
      }
      if (kind === SlotKind.Atoms) left = this.keepSmallestAtoms(images, listed, left, position);
    }
    return left;
  }

  keepSmallestAtoms(images: Int32Array, listed: Int32Array, count: number, position: number) {
    const size = this.size;
    const atomCount = this.atomCount;
    const sources = this.sources;
    const atoms = this.atoms;
    const length = this.counts[sources[size * listed[0] + position]];
    let left = count;
    for (let offset = 0; offset < length && left > 1; offset++) {
      let smallest = atomCount;
      let kept = 0;
      for (let index = 0; index < left; index++) {
        const image = listed[index];
        const slot = sources[size * image + position];
        const rank = images[atomCount * image + atoms[slot * MAXIMUM_ATOMS + offset]];
        if (rank > smallest) continue;
        if (rank < smallest) {
          smallest = rank;
          kept = 0;
        }
        listed[kept] = image;
        kept++;
      }
      left = kept;
    }
    return left;
  }

  keepSmallestSets(images: Int32Array, listed: Int32Array, count: number, position: number) {
    const size = this.size;
    const atomCount = this.atomCount;
    const sources = this.sources;
    const counts = this.counts;
    const bases = this.bases;
    const atoms = this.atoms;
    let smallest = Infinity;
    let kept = 0;
    for (let index = 0; index < count; index++) {
      const image = listed[index];
      const slot = sources[size * image + position];
      const start = atomCount * image;
      let key = bases[slot];
      let atom = slot * MAXIMUM_ATOMS;
      for (const end = atom + counts[slot]; atom < end; atom++) {
        key -= 1 << (MAXIMUM_ATOMS - 1 - images[start + atoms[atom]]);
      }
      if (key > smallest) continue;
      if (key < smallest) {
        smallest = key;
        kept = 0;
      }
      listed[kept] = image;
      kept++;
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
