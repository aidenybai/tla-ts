import type { PlainOrder, PlainOrderField } from "./plain-order";
import { ImageKind } from "./rule-plans";
import type { ImagePlan } from "./state-image";
import type { Plain } from "./typed-tier-runtime";

interface PackedField {
  position: number;
  isRanked: boolean;
  isPermuted: boolean;
  scale: number;
}

interface PackedShape {
  base: number;
  /** One more than the largest number that the fields make. */
  size: number;
  fields: PackedField[];
}

const NUMBER_COUNT = 1024;
const NUMBER_OFFSET = 512;
const MAXIMUM_ITEMS = 64;
const MAXIMUM_FIELDS = 16;

const getTagRanks = (order: number[], count: number): number[] | undefined => {
  const ranks: number[] = [];
  for (let tag = 0; tag < count; tag++) {
    let rank = 0;
    for (let other = 0; other < count; other++) if (order[tag * count + other] > 0) rank++;
    ranks.push(rank);
  }
  for (let tag = 0; tag < count; tag++) {
    for (let other = 0; other < count; other++) {
      const comparison = Math.sign(order[tag * count + other]);
      if (tag !== other && comparison === 0) return undefined;
      if (comparison !== Math.sign(ranks[tag] - ranks[other])) return undefined;
    }
  }
  return ranks;
};

const createShape = (
  fields: PlainOrderField[],
  plans: ImagePlan[],
  start: number,
  rankCount: number,
): PackedShape | undefined => {
  if (fields.length > MAXIMUM_FIELDS) return undefined;
  const packed: PackedField[] = [];
  let scale = 1;
  for (let index = fields.length - 1; index >= 0; index--) {
    const field = fields[index];
    const kind = plans[field.position - start].kind;
    const isRanked = field.order.kind === "rank";
    const isPermuted = kind === ImageKind.Atom;
    if (!isRanked && field.order.kind !== "number") return undefined;
    if (isPermuted ? !isRanked : kind !== ImageKind.Same) return undefined;
    packed.push({ position: field.position, isRanked, isPermuted, scale });
    scale *= isRanked ? rankCount : NUMBER_COUNT;
  }
  return scale > Number.MAX_SAFE_INTEGER ? undefined : { base: 0, size: scale, fields: packed };
};

const createShapes = (
  plan: ImagePlan,
  order: PlainOrder,
  rankCount: number,
): PackedShape[] | undefined => {
  if (order.kind === "fields" && plan.kind === ImageKind.Fields) {
    const shape = createShape(order.fields, plan.items, 0, rankCount);
    return shape && [shape];
  }
  if (order.kind !== "tagged" || plan.kind !== ImageKind.Tagged) return undefined;
  const tagRanks = getTagRanks(order.shapeOrder, order.shapes.length);
  if (tagRanks === undefined) return undefined;
  const shapes: PackedShape[] = [];
  for (const [tag, fields] of order.shapes.entries()) {
    const shape = createShape(fields, plan.shapes[tag], 1, rankCount);
    if (shape === undefined) return undefined;
    shapes.push(shape);
  }
  const size = Math.max(1, ...shapes.map((shape) => shape.size));
  if (size * shapes.length > Number.MAX_SAFE_INTEGER) return undefined;
  for (const [tag, shape] of shapes.entries()) shape.base = tagRanks[tag] * size;
  return shapes;
};

/** Compares the images of a set of flat records as numbers in the order that TLC gives to the records. */
export class PackedSet {
  readonly shapes: PackedShape[];
  readonly isTagged: boolean;
  readonly ranks: Int32Array;
  readonly bases: Float64Array;
  readonly starts: Int32Array;
  readonly ends: Int32Array;
  readonly atoms: Int32Array;
  readonly scales: Float64Array;
  readonly keys: Float64Array;
  readonly smallest: Float64Array;
  size: number;

  constructor(shapes: PackedShape[], isTagged: boolean, ranks: Int32Array) {
    this.shapes = shapes;
    this.isTagged = isTagged;
    this.ranks = ranks;
    this.bases = new Float64Array(MAXIMUM_ITEMS);
    this.starts = new Int32Array(MAXIMUM_ITEMS);
    this.ends = new Int32Array(MAXIMUM_ITEMS);
    this.atoms = new Int32Array(MAXIMUM_ITEMS * MAXIMUM_FIELDS);
    this.scales = new Float64Array(MAXIMUM_ITEMS * MAXIMUM_FIELDS);
    this.keys = new Float64Array(MAXIMUM_ITEMS);
    this.smallest = new Float64Array(MAXIMUM_ITEMS);
    this.size = 0;
  }

  load(value: Plain): boolean {
    if (!Array.isArray(value) || value.length > MAXIMUM_ITEMS) return false;
    let end = 0;
    for (let index = 0; index < value.length; index++) {
      const item = value[index];
      if (!Array.isArray(item)) return false;
      const start = end;
      const shape = this.shapes[this.isTagged ? Number(item[0]) : 0];
      const fields = shape.fields;
      let base = shape.base;
      for (let position = 0; position < fields.length; position++) {
        const field = fields[position];
        const part = item[field.position];
        if (typeof part === "object") return false;
        const word = Number(part);
        if (field.isPermuted) {
          this.atoms[end] = word;
          this.scales[end] = field.scale;
          end++;
          continue;
        }
        const digit = field.isRanked ? this.ranks[word] : word + NUMBER_OFFSET;
        if (!field.isRanked && (digit < 0 || digit >= NUMBER_COUNT)) return false;
        base += digit * field.scale;
      }
      this.insert(index, base, start, end);
    }
    this.size = value.length;
    return true;
  }

  private insert(count: number, base: number, start: number, end: number) {
    const bases = this.bases;
    const starts = this.starts;
    const ends = this.ends;
    let place = count;
    for (; place > 0 && base < bases[place - 1]; place--) {
      bases[place] = bases[place - 1];
      starts[place] = starts[place - 1];
      ends[place] = ends[place - 1];
    }
    bases[place] = base;
    starts[place] = start;
    ends[place] = end;
  }

  computeKeys(images: Int32Array, start: number) {
    const bases = this.bases;
    const starts = this.starts;
    const ends = this.ends;
    const atoms = this.atoms;
    const scales = this.scales;
    const keys = this.keys;
    const size = this.size;
    for (let index = 0; index < size; index++) {
      let key = bases[index];
      const end = ends[index];
      for (let position = starts[index]; position < end; position++) {
        key += images[start + atoms[position]] * scales[position];
      }
      keys[index] = key;
    }
  }

  sortKeys() {
    const keys = this.keys;
    const size = this.size;
    for (let index = 1; index < size; index++) {
      const key = keys[index];
      let position = index;
      for (; position > 0 && key < keys[position - 1]; position--) {
        keys[position] = keys[position - 1];
      }
      keys[position] = key;
    }
  }

  keep(images: Int32Array, start: number) {
    this.computeKeys(images, start);
    this.sortKeys();
    for (let index = 0; index < this.size; index++) this.smallest[index] = this.keys[index];
  }

  compare(images: Int32Array, start: number): number {
    const bases = this.bases;
    const starts = this.starts;
    const ends = this.ends;
    const atoms = this.atoms;
    const scales = this.scales;
    const keys = this.keys;
    const smallest = this.smallest;
    const size = this.size;
    let compared = 0;
    for (let index = 0; index < size; index++) {
      let key = bases[index];
      const end = ends[index];
      for (let position = starts[index]; position < end; position++) {
        key += images[start + atoms[position]] * scales[position];
      }
      let place = index;
      for (; place > compared && key < keys[place - 1]; place--) keys[place] = keys[place - 1];
      keys[place] = key;
      const next = index + 1 < size ? bases[index + 1] : Infinity;
      for (; compared <= index && keys[compared] <= next; compared++) {
        const difference = keys[compared] - smallest[compared];
        if (difference !== 0) return difference;
      }
    }
    return 0;
  }
}

/** Returns undefined if the variable isn't a set of flat records. */
export const createPackedSet = (plan: ImagePlan, ranks: Int32Array): PackedSet | undefined => {
  const order = plan.order;
  if (plan.kind !== ImageKind.Set || order.kind !== "list") return undefined;
  const shapes = createShapes(plan.items[0], order.item, ranks.length);
  return shapes && new PackedSet(shapes, plan.items[0].kind === ImageKind.Tagged, ranks);
};
