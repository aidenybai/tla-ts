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

const NO_ORBIT = -1;
const SEVERAL_ORBITS = -2;

/** The atoms that the images swap with each other. */
export interface ImageOrbits {
  /** The orbit of each atom, or -1 for an atom that stays in its place. */
  orbits: Int32Array;
  /** For each orbit, the first image that moves its atoms as each image does. */
  leaders: Int32Array[];
}

export const createImageOrbits = (atomCount: number, tables: Int32Array[]): ImageOrbits => {
  const orbits = new Int32Array(atomCount).fill(NO_ORBIT);
  const leaders: Int32Array[] = [];
  for (let first = 0; first < atomCount; first++) {
    if (orbits[first] !== NO_ORBIT) continue;
    const members = [first];
    for (let member = 0; member < members.length; member++) {
      for (const table of tables) {
        const moved = table[members[member]];
        if (!members.includes(moved)) members.push(moved);
      }
    }
    if (members.length === 1) continue;
    for (const member of members) orbits[member] = leaders.length;
    const firsts = new Map([[members.join(), 0]]);
    leaders.push(
      Int32Array.from({ length: tables.length + 1 }, (_leader, image) => {
        if (image === 0) return 0;
        const arrangement = members.map((member) => tables[image - 1][member]).join();
        const leader = firsts.get(arrangement) ?? image;
        firsts.set(arrangement, leader);
        return leader;
      }),
    );
  }
  return { orbits, leaders };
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
  private readonly orbits: ImageOrbits;
  private readonly arrangements: Int32Array;
  private readonly isKept: Uint8Array;
  private found: number;

  constructor(shapes: PackedShape[], isTagged: boolean, ranks: Int32Array, orbits: ImageOrbits) {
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
    this.found = 0;
    this.orbits = orbits;
    const imageCount = orbits.leaders[0]?.length ?? 0;
    this.arrangements = new Int32Array(imageCount);
    this.isKept = new Uint8Array(imageCount);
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

  keepSmallest(images: Int32Array, listed: Int32Array, count: number): number {
    const bases = this.bases;
    const ends = this.ends;
    const starts = this.starts;
    const scales = this.scales;
    const largestRank = this.ranks.length - 1;
    const size = this.size | 0;
    let left = count | 0;
    let from = 0;
    while (from < size && left > 1) {
      let end = from;
      let reach = -1;
      for (; end < size && (end === from || bases[end] <= reach); end++) {
        let largest = bases[end];
        for (let position = starts[end]; position < ends[end]; position++) {
          largest += largestRank * scales[position];
        }
        if (largest > reach) reach = largest;
      }
      const orbit = this.getOrbit(from, end) | 0;
      if (orbit === SEVERAL_ORBITS) left = this.keepSmallestGroup(images, listed, left, from, end);
      else if (orbit !== NO_ORBIT) {
        left = this.keepSmallestArrangements(images, listed, left, from, end, orbit);
      }
      from = end;
    }
    return left;
  }

  private getOrbit(from: number, end: number): number {
    const orbits = this.orbits.orbits;
    const atoms = this.atoms;
    const last = this.ends;
    const starts = this.starts;
    let found = NO_ORBIT;
    for (let item = from; item < end; item++) {
      for (let position = starts[item]; position < last[item]; position++) {
        const orbit = orbits[atoms[position]] | 0;
        if (orbit === NO_ORBIT || orbit === found) continue;
        if (found !== NO_ORBIT) return SEVERAL_ORBITS;
        found = orbit;
      }
    }
    return found;
  }

  private keepSmallestArrangements(
    images: Int32Array,
    listed: Int32Array,
    count: number,
    from: number,
    end: number,
    orbit: number,
  ): number {
    const leaders = this.orbits.leaders[orbit];
    const arrangements = this.arrangements;
    const isKept = this.isKept;
    let size = 0;
    for (let index = 0; index < count; index++) {
      const leader = leaders[listed[index]] | 0;
      if (isKept[leader] !== 0) continue;
      isKept[leader] = 1;
      arrangements[size] = leader;
      size = (size + 1) | 0;
    }
    for (let index = 0; index < size; index++) isKept[arrangements[index]] = 0;
    const left = this.keepSmallestGroup(images, arrangements, size, from, end) | 0;
    if (left === size) return count;
    for (let index = 0; index < left; index++) isKept[arrangements[index]] = 1;
    let kept = 0;
    for (let index = 0; index < count; index++) {
      const image = listed[index] | 0;
      if (isKept[leaders[image]] === 0) continue;
      listed[kept] = image;
      kept = (kept + 1) | 0;
    }
    for (let index = 0; index < left; index++) isKept[arrangements[index]] = 0;
    return kept;
  }

  private keepSmallestGroup(
    images: Int32Array,
    listed: Int32Array,
    count: number,
    from: number,
    end: number,
  ): number {
    let left = count | 0;
    let floor = -1;
    for (let place = from; place < end && left > 1; place++) {
      left = this.keepSmallestKeys(images, listed, left, from, end, floor) | 0;
      floor = this.found;
    }
    return left;
  }

  private keepSmallestKeys(
    images: Int32Array,
    listed: Int32Array,
    count: number,
    from: number,
    end: number,
    floor: number,
  ): number {
    const bases = this.bases;
    const starts = this.starts;
    const ends = this.ends;
    const atoms = this.atoms;
    const scales = this.scales;
    const atomCount = this.ranks.length;
    let smallest = Infinity;
    let kept = 0;
    for (let index = 0; index < count; index++) {
      const image = listed[index] | 0;
      const start = Math.imul(atomCount, image);
      let lowest = Infinity;
      for (let item = from; item < end; item++) {
        let key = bases[item];
        if (key >= lowest) break;
        const last = ends[item];
        for (let position = starts[item]; position < last; position++) {
          key += images[(start + atoms[position]) | 0] * scales[position];
        }
        if (key < lowest && key > floor) lowest = key;
      }
      if (lowest > smallest) continue;
      if (lowest < smallest) {
        smallest = lowest;
        kept = 0;
      }
      listed[kept] = image;
      kept = (kept + 1) | 0;
    }
    this.found = smallest;
    return kept;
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
export const createPackedSet = (
  plan: ImagePlan,
  ranks: Int32Array,
  orbits: ImageOrbits,
): PackedSet | undefined => {
  const order = plan.order;
  if (plan.kind !== ImageKind.Set || order.kind !== "list") return undefined;
  const shapes = createShapes(plan.items[0], order.item, ranks.length);
  return shapes && new PackedSet(shapes, plan.items[0].kind === ImageKind.Tagged, ranks, orbits);
};
