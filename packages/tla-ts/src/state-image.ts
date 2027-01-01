import { createComparison, type PlainOrder } from "./plain-order";
import { createKeyedValue } from "./keyed-image";
import { createImageOrbits, createPackedSet, type PackedSet } from "./packed-image";
import { ImageKind } from "./rule-plans";
import { isNumbers } from "./state-codec";
import { ATOM_BASE, type CodeInputs, DEOPT, HELPERS, type Plain } from "./typed-tier-runtime";

/** What a permutation of the model values changes in a value. */
export interface ImagePlan {
  kind: number;
  order: PlainOrder;
  items: ImagePlan[];
  shapes: ImagePlan[][];
  /** The positions of the parts, in the order that TLC compares them in. */
  positions: number[];
  /** For each permutation, the position that each key of a function takes its value from. */
  sources: Int32Array[] | undefined;
}

export interface StateImagePlan {
  /** The variables that a permutation can change, in the order that TLC compares them in. */
  variables: number[];
  plans: ImagePlan[];
}

/** Leaves out the last variables if they aren't read, as they only choose between equal images. */
export const getReadImagePlan = (plan: StateImagePlan, reads: number[]): StateImagePlan => {
  const count = plan.variables.findLastIndex((variable) => reads.includes(variable)) + 1;
  return { variables: plan.variables.slice(0, count), plans: plan.plans.slice(0, count) };
};

const MAXIMUM_INSERTION_SORT = 32;

type Compare = (left: Plain, right: Plain) => number;

const getItems = (value: Plain): Plain[] => {
  if (!Array.isArray(value)) throw DEOPT;
  return value;
};

const getNumber = (value: Plain): number => {
  if (typeof value !== "number") throw DEOPT;
  return value;
};

const getAtoms = (value: Plain): number[] => {
  if (!Array.isArray(value) || !isNumbers(value)) throw DEOPT;
  return value;
};

class ImageNode {
  readonly kind: number;
  readonly isMixed: boolean;
  readonly compare: Compare;
  readonly positions: number[];
  readonly sources: Int32Array[] | undefined;
  items: ImageNode[];
  shapes: ImageNode[][];

  constructor(plan: ImagePlan, compare: Compare) {
    this.kind = plan.kind | 0;
    this.isMixed = plan.kind === ImageKind.Mixed && plan.order.kind === "mixed";
    this.compare = compare;
    this.positions = plan.positions;
    this.sources = plan.sources;
    this.items = [];
    this.shapes = [];
  }
}

const createNodes = (plans: ImagePlan[], ranks: Int32Array) => {
  const nodes = new Map<ImagePlan, ImageNode>();
  const create = (plan: ImagePlan): ImageNode => {
    const known = nodes.get(plan);
    if (known !== undefined) return known;
    const node = new ImageNode(plan, createComparison(ranks, plan.order));
    nodes.set(plan, node);
    node.items = plan.items.map(create);
    node.shapes = plan.shapes.map((shape) => shape.map(create));
    return node;
  };
  return plans.map(create);
};

const sortItems = (items: Plain[], compare: Compare) => {
  if (items.length > MAXIMUM_INSERTION_SORT) return items.sort(compare);
  for (let index = 1; index < items.length; index++) {
    const item = items[index];
    let position = index;
    for (; position > 0 && compare(item, items[position - 1]) < 0; position--) {
      items[position] = items[position - 1];
    }
    items[position] = item;
  }
  return items;
};

const sortMap = (keys: Plain[], values: Plain[], compare: Compare): Plain[] => {
  const order = keys.map((_key, index) => index);
  order.sort((left, right) => compare(keys[left], keys[right]));
  return [order.map((position) => keys[position]), order.map((position) => values[position])];
};

const getScalarKey = (ranks: Int32Array, kind: number, value: Plain): number => {
  if (typeof value !== "number") throw DEOPT;
  if (kind === ImageKind.Atom) return ranks[value] | 0;
  return value < ATOM_BASE ? value : (ranks[value - ATOM_BASE] | 0) - ATOM_BASE;
};

class StateImage {
  readonly ranks: Int32Array;
  readonly tables: Int32Array[];
  readonly scratch: Int32Array;
  image: number;
  atoms: Int32Array;

  constructor(ranks: Int32Array, tables: Int32Array[]) {
    this.ranks = ranks;
    this.tables = tables;
    this.scratch = new Int32Array(ranks.length);
    this.image = 0;
    this.atoms = tables[0];
  }

  select(image: number) {
    this.image = image;
    this.atoms = this.tables[image];
  }

  permuteItems(node: ImageNode, items: Plain[], sources: Int32Array | undefined) {
    const permuted: Plain[] = [];
    const kind = node.kind;
    const length = items.length;
    if (kind < ImageKind.Atom || kind > ImageKind.Mixed) {
      for (let index = 0; index < length; index++) {
        const source = sources === undefined ? index : sources[index] | 0;
        permuted.push(this.permute(node, items[source]));
      }
      return permuted;
    }
    const atoms = this.atoms;
    const base = kind === ImageKind.Mixed ? ATOM_BASE : 0;
    for (let index = 0; index < length; index++) {
      const item = items[sources === undefined ? index : sources[index] | 0];
      const isAtom = typeof item === "number" && item >= base;
      permuted.push(isAtom ? base + (atoms[(item - base) | 0] | 0) : item);
    }
    return permuted;
  }

  sortSet(node: ImageNode, items: Plain[]) {
    const kind = node.kind;
    const length = items.length;
    if (length < 2) return items;
    if (length > MAXIMUM_INSERTION_SORT || (kind !== ImageKind.Atom && !node.isMixed)) {
      return sortItems(items, node.compare);
    }
    const ranks = this.ranks;
    for (let index = 1; index < length; index++) {
      const item = items[index];
      const key = getScalarKey(ranks, kind, item);
      let position = index;
      while (position > 0) {
        const before = (position - 1) | 0;
        const previous = items[before];
        if (getScalarKey(ranks, kind, previous) <= key) break;
        items[position] = previous;
        position = before;
      }
      if (position !== index) items[position] = item;
    }
    return items;
  }

  permuteParts(nodes: ImageNode[], items: Plain[], start: number) {
    const permuted: Plain[] = [];
    if (start === 1) permuted.push(items[0]);
    for (let index = start; index < items.length; index++) {
      permuted.push(this.permute(nodes[index - start], items[index]));
    }
    return permuted;
  }

  permute(node: ImageNode, value: Plain): Plain {
    switch (node.kind) {
      case 0 satisfies typeof ImageKind.Same:
        return value;
      case 1 satisfies typeof ImageKind.Atom:
        return this.atoms[getNumber(value)];
      case 2 satisfies typeof ImageKind.Option:
        return typeof value === "number" ? this.atoms[value] : value;
      case 3 satisfies typeof ImageKind.Mixed: {
        const word = getNumber(value);
        return word >= ATOM_BASE ? ATOM_BASE + this.atoms[word - ATOM_BASE] : word;
      }
      case 4 satisfies typeof ImageKind.List:
        return this.permuteItems(node.items[0], getItems(value), undefined);
      case 5 satisfies typeof ImageKind.Set:
      case 6 satisfies typeof ImageKind.AtomSet: {
        const item = node.items[0];
        return this.sortSet(item, this.permuteItems(item, getItems(value), undefined));
      }
      case 7 satisfies typeof ImageKind.Function: {
        const sources = node.sources === undefined ? undefined : node.sources[this.image];
        return this.permuteItems(node.items[0], getItems(value), sources);
      }
      case 8 satisfies typeof ImageKind.Fields:
        return this.permuteParts(node.items, getItems(value), 0);
      case 9 satisfies typeof ImageKind.Tuple:
        return typeof value === "number"
          ? this.atoms[value]
          : this.permuteParts(node.items, getItems(value), 0);
      case 10 satisfies typeof ImageKind.Tagged: {
        const items = getItems(value);
        return this.permuteParts(node.shapes[getNumber(items[0])], items, 1);
      }
      case 11 satisfies typeof ImageKind.Values: {
        const parts = getItems(value);
        return [parts[0], this.permute(node.items[1], parts[1])];
      }
      case 12 satisfies typeof ImageKind.Map: {
        const parts = getItems(value);
        const key = node.items[0].items[0];
        const keys = this.permuteItems(key, getItems(parts[0]), undefined);
        return sortMap(keys, getItems(this.permute(node.items[1], parts[1])), key.compare);
      }
    }
    throw DEOPT;
  }

  compare(node: ImageNode, value: Plain, other: Plain): number {
    switch (node.kind) {
      case 1 satisfies typeof ImageKind.Atom:
        return this.ranks[this.atoms[getNumber(value)]] - this.ranks[getNumber(other)];
      case 4 satisfies typeof ImageKind.List: {
        const items = getItems(value);
        const others = getItems(other);
        const item = node.items[0];
        if (items.length !== others.length) return items.length - others.length;
        for (let index = 0; index < items.length; index++) {
          const comparison = this.compare(item, items[index], others[index]);
          if (comparison !== 0) return comparison;
        }
        return 0;
      }
      case 6 satisfies typeof ImageKind.AtomSet:
        return HELPERS.compareAtomImage(
          this.ranks,
          this.atoms,
          this.scratch,
          getAtoms(value),
          getAtoms(other),
        );
      case 7 satisfies typeof ImageKind.Function: {
        const items = getItems(value);
        const others = getItems(other);
        const item = node.items[0];
        const sources = node.sources === undefined ? undefined : node.sources[this.image];
        for (let index = 0; index < items.length; index++) {
          const source = sources === undefined ? index : sources[index];
          const comparison = this.compare(item, items[source], others[index]);
          if (comparison !== 0) return comparison;
        }
        return 0;
      }
      case 8 satisfies typeof ImageKind.Fields:
      case 11 satisfies typeof ImageKind.Values: {
        const items = getItems(value);
        const others = getItems(other);
        const positions = node.positions;
        for (let index = 0; index < positions.length; index++) {
          const position = positions[index];
          const comparison = this.compare(node.items[position], items[position], others[position]);
          if (comparison !== 0) return comparison;
        }
        return 0;
      }
      default:
        return node.compare(this.permute(node, value), other);
    }
  }
}

const getImageRanks = (ranks: Int32Array, tables: Int32Array[]) => {
  const count = ranks.length;
  const images = new Int32Array(count * (tables.length + 1));
  images.set(ranks);
  for (const [image, table] of tables.entries()) {
    for (let atom = 0; atom < count; atom++)
      images[count * (image + 1) + atom] = ranks[table[atom]];
  }
  return images;
};

interface ImageFilter {
  load: (value: Plain) => boolean;
  keepSmallest: (images: Int32Array, listed: Int32Array, count: number) => number;
}

const createFilters = (
  plans: ImagePlan[],
  packedSets: (PackedSet | undefined)[],
  ranks: Int32Array,
  imageCount: number,
) => {
  const filters: ImageFilter[] = [];
  for (const [variable, plan] of plans.entries()) {
    const filter = packedSets[variable] ?? createKeyedValue(plan, ranks, imageCount);
    if (filter === undefined) break;
    filters.push(filter);
  }
  return filters;
};

const NO_VALUE: Plain = [];

/** Finds the image of a state that TLC keeps under `SYMMETRY`, the smallest, and reuses what the state shares with its parent, or with the last state without one. */
export const createRepresentative = (
  plan: StateImagePlan,
  inputs: Pick<CodeInputs, "atoms" | "ranks">,
) => {
  const variables = plan.variables;
  const count = variables.length;
  const imageCount = inputs.atoms.length;
  const image = new StateImage(inputs.ranks, inputs.atoms);
  const pending = new Int32Array(count);
  const kept = new Int32Array(count);
  const isLoaded = new Uint8Array(count);
  const atomCount = inputs.ranks.length;
  const everyImage = Int32Array.from({ length: imageCount + 1 }, (_image, index) => index);
  const listed = new Int32Array(imageCount + 1);
  const keptListed = new Int32Array(count * (imageCount + 1));
  const keptLeft = new Int32Array(count);
  const keptChoices = new Int32Array(count).fill(-1);
  const keptImages: Plain[] = plan.variables.map(() => 0);
  const keptValues: Plain[] = plan.variables.map(() => NO_VALUE);
  let hasParent = false;
  let nodes: ImageNode[] | undefined;
  let packedSets: (PackedSet | undefined)[] = [];
  let filters: ImageFilter[] = [];
  let imageRanks = inputs.ranks;
  const permuteVariable = (node: ImageNode, position: number, chosen: number, state: Plain[]) => {
    const variable = variables[position];
    const value = state[variable];
    const isShared = value === keptValues[position];
    if (isShared && keptChoices[position] === chosen) return keptImages[position];
    image.select(chosen);
    const permuted = image.permute(node, value);
    if (isShared) {
      keptChoices[position] = chosen;
      keptImages[position] = permuted;
    }
    return permuted;
  };
  const keep = (state: Plain[]) => {
    let isPrefixSame = true;
    for (let position = 0; position < count; position++) {
      const value = state[variables[position]];
      const isSame = value === keptValues[position];
      isPrefixSame = isPrefixSame && isSame;
      if (!isPrefixSame) keptLeft[position] = 0;
      if (isSame) continue;
      keptChoices[position] = -1;
      keptValues[position] = value;
    }
  };
  const startParent = (state: Plain[] | undefined) => {
    hasParent = state !== undefined;
    if (state !== undefined) keep(state);
  };
  const represent = (state: Plain[]): Plain[] => {
    if (nodes === undefined) {
      nodes = createNodes(plan.plans, inputs.ranks);
      const orbits = createImageOrbits(atomCount, inputs.atoms);
      packedSets = plan.plans.map((variable) => createPackedSet(variable, inputs.ranks, orbits));
      filters = createFilters(plan.plans, packedSets, inputs.ranks, imageCount);
      imageRanks = getImageRanks(inputs.ranks, inputs.atoms);
    }
    if (!hasParent) keep(state);
    const smallest = state.slice();
    listed.set(everyImage);
    let left = imageCount + 1;
    let first = 0;
    let isShared = true;
    for (; first < filters.length && left > 1; first++) {
      const variable = variables[first];
      isShared = isShared && state[variable] === keptValues[first];
      const place = first * (imageCount + 1);
      if (isShared && keptLeft[first] !== 0) {
        left = keptLeft[first];
        for (let index = 0; index < left; index++) listed[index] = keptListed[place + index];
        continue;
      }
      const filter = filters[first];
      if (!filter.load(state[variable])) break;
      left = filter.keepSmallest(imageRanks, listed, left);
      if (!isShared) continue;
      keptLeft[first] = left;
      for (let index = 0; index < left; index++) keptListed[place + index] = listed[index];
    }
    const start = listed[0] - 1;
    if (left === 1 || first === count) {
      if (start === -1) return smallest;
      for (let position = 0; position < count; position++) {
        smallest[variables[position]] = permuteVariable(nodes[position], position, start, state);
      }
      return smallest;
    }
    kept.fill(start);
    pending.fill(-1);
    for (let position = first; position < count; position++) {
      const variable = variables[position];
      const packed = packedSets[position];
      isLoaded[position] = packed?.load(state[variable]) === true ? 1 : 0;
      if (isLoaded[position] === 1) {
        packed?.keep(imageRanks, atomCount * (start + 1));
        continue;
      }
      kept[position] = -1;
      if (start === -1) continue;
      image.select(start);
      smallest[variable] = image.permute(nodes[position], state[variable]);
    }
    for (let index = 1; index < left; index++) {
      const candidate = listed[index] - 1;
      for (let position = first; position < count; position++) {
        const node = nodes[position];
        const variable = variables[position];
        const value = state[variable];
        const packed = isLoaded[position] === 1 ? packedSets[position] : undefined;
        if (pending[position] !== -1) {
          if (packed === undefined) {
            image.select(pending[position]);
            smallest[variable] = image.permute(node, value);
          } else {
            packed.keep(imageRanks, atomCount * (pending[position] + 1));
            kept[position] = pending[position];
          }
          pending[position] = -1;
        }
        image.select(candidate);
        const comparison =
          packed === undefined
            ? image.compare(node, value, smallest[variable])
            : packed.compare(imageRanks, atomCount * (candidate + 1));
        if (comparison === 0) continue;
        if (comparison < 0) pending.fill(candidate, position);
        break;
      }
    }
    for (let position = 0; position < count; position++) {
      const chosen = pending[position] === -1 ? kept[position] : pending[position];
      if (chosen === -1) continue;
      smallest[variables[position]] = permuteVariable(nodes[position], position, chosen, state);
    }
    return smallest;
  };
  return { represent, startParent };
};
