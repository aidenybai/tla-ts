import { StateWriter, type StatePlan } from "./state-codec";
import {
  ATOM_BASE,
  DEOPT,
  getFullOrbits,
  hashWords,
  HELPERS,
  type Arena,
  type CodeInputs,
  type Orbits,
  type Plain,
} from "./typed-tier-runtime";

export const KeyKind = {
  Plain: 0,
  Atom: 1,
  Option: 2,
  Mixed: 3,
  List: 4,
  Set: 5,
  Map: 6,
  Fixed: 7,
  Tagged: 8,
} as const;

/** How the bytes of a value under a permutation of the model values are laid out. */
export interface KeyPlan {
  kind: number;
  /** The layout of a value that no permutation changes. */
  plain: StatePlan | undefined;
  items: KeyPlan[];
  shapes: KeyPlan[][];
  /** For each permutation, the position that each key of a function takes its value from. */
  sources: Int32Array[] | undefined;
}

export const SignatureKind = {
  Atom: 0,
  Option: 1,
  Mixed: 2,
  List: 3,
  Record: 4,
  Function: 5,
  Map: 6,
} as const;

export interface SignatureShape {
  scalars: number[];
  positions: number[];
  items: SignaturePlan[];
}

/** What a value adds to the sums that tell the model values in a state apart. */
export interface SignaturePlan {
  kind: number;
  weight: number;
  positions: number[];
  items: SignaturePlan[];
  shapes: SignatureShape[];
  atoms: number[];
}

export interface StateKeyPlan {
  /** The variables of the key, in the order that the key has them. */
  variables: number[];
  plans: KeyPlan[];
  signatures: (SignaturePlan | undefined)[];
  isSymmetric: boolean;
}

const getItems = (value: Plain): Plain[] => {
  if (typeof value !== "object") throw DEOPT;
  return value;
};

const toWord = (value: Plain): number => {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  throw DEOPT;
};

class KeyWriter extends StateWriter {
  /** The permutation that `writeKey` applies, or -1 for none. */
  image: number;
  atoms: Int32Array;
  hash: Int32Array;

  constructor(arena: Arena) {
    super(arena);
    this.image = -1;
    this.atoms = new Int32Array(0);
    this.hash = new Int32Array(2);
  }

  pad() {
    while ((this.offset & 3) !== 0) this.data[this.offset++] = 0;
  }

  writeWord(word: number) {
    for (let shift = 0; shift < 32; shift += 8) this.data[this.offset++] = (word >>> shift) & 255;
  }

  writeSum(first: KeyPlan, elements: Plain[], second: KeyPlan | undefined, others: Plain[]) {
    const length = elements.length;
    const hash = this.hash;
    let low = 0;
    let high = 0;
    for (let index = 0; index < length; index++) {
      this.reserve(0);
      const start = this.offset - this.arena.start;
      this.pad();
      const aligned = this.offset - this.arena.start;
      this.writeKey(first, elements[index]);
      if (second !== undefined) this.writeKey(second, others[index]);
      this.pad();
      const arena = this.arena;
      hashWords(arena.words, (arena.start + aligned) >> 2, this.offset >> 2, hash);
      low = (low + hash[0]) | 0;
      high = (high + hash[1]) | 0;
      this.offset = arena.start + start;
    }
    this.writeNumber(length);
    this.writeWord(low);
    this.writeWord(high);
  }

  writeKey(plan: KeyPlan, value: Plain) {
    const isPermuted = this.image !== -1;
    switch (plan.kind) {
      case 0 satisfies typeof KeyKind.Plain:
        if (plan.plain === undefined) throw DEOPT;
        this.write(plan.plain, value);
        return;
      case 1 satisfies typeof KeyKind.Atom: {
        const atom = toWord(value);
        this.writeNumber(isPermuted ? this.atoms[atom] : atom);
        return;
      }
      case 2 satisfies typeof KeyKind.Option:
        if (typeof value === "number") {
          this.writeNumber((isPermuted ? this.atoms[value] : value) + 2);
        } else {
          this.writeNumber(toWord(value));
        }
        return;
      case 3 satisfies typeof KeyKind.Mixed: {
        const word = toWord(value);
        const isMoved = isPermuted && word >= ATOM_BASE;
        this.writeMixed(isMoved ? ATOM_BASE + this.atoms[word - ATOM_BASE] : word);
        return;
      }
      case 4 satisfies typeof KeyKind.List: {
        const items = getItems(value);
        const item = plan.items[0];
        const length = items.length;
        this.writeNumber(length);
        for (let index = 0; index < length; index++) {
          this.reserve(0);
          this.writeKey(item, items[index]);
        }
        return;
      }
      case 5 satisfies typeof KeyKind.Set: {
        const items = getItems(value);
        this.writeSum(plan.items[0], items, undefined, items);
        return;
      }
      case 6 satisfies typeof KeyKind.Map: {
        const parts = getItems(value);
        this.writeSum(plan.items[0], getItems(parts[0]), plan.items[1], getItems(parts[1]));
        return;
      }
      case 7 satisfies typeof KeyKind.Fixed: {
        const items = getItems(value);
        const plans = plan.items;
        const length = plans.length;
        if (isPermuted && plan.sources !== undefined) {
          const sources = plan.sources[this.image];
          for (let index = 0; index < length; index++) {
            this.writeKey(plans[index], items[sources[index]]);
          }
          return;
        }
        for (let index = 0; index < length; index++) this.writeKey(plans[index], items[index]);
        return;
      }
      case 8 satisfies typeof KeyKind.Tagged: {
        this.reserve(0);
        const items = getItems(value);
        const tag = toWord(items[0]);
        const plans = plan.shapes[tag];
        const length = plans.length;
        this.data[this.offset++] = tag;
        for (let index = 0; index < length; index++) this.writeKey(plans[index], items[index + 1]);
      }
    }
  }
}

const addScalar = (hash: number, value: Plain) => {
  const word = typeof value === "boolean" ? (value ? 2 : 1) : toWord(value) + 1;
  return Math.imul(hash ^ word, 16777619);
};

const addSignature = (plan: SignaturePlan, value: Plain, scale: number, sums: Int32Array) => {
  switch (plan.kind) {
    case 0 satisfies typeof SignatureKind.Atom:
      sums[toWord(value)] += Math.imul(plan.weight, scale);
      return;
    case 1 satisfies typeof SignatureKind.Option:
      if (typeof value === "number") sums[value] += Math.imul(plan.weight, scale);
      return;
    case 2 satisfies typeof SignatureKind.Mixed: {
      const word = toWord(value);
      if (word >= ATOM_BASE) sums[word - ATOM_BASE] += Math.imul(plan.weight, scale);
      return;
    }
    case 3 satisfies typeof SignatureKind.List: {
      const items = getItems(value);
      const item = plan.items[0];
      const length = items.length;
      for (let index = 0; index < length; index++) addSignature(item, items[index], scale, sums);
      return;
    }
    case 4 satisfies typeof SignatureKind.Record: {
      const items = getItems(value);
      const shape = plan.shapes[plan.shapes.length === 1 ? 0 : toWord(items[0])];
      const scalars = shape.scalars;
      const positions = shape.positions;
      let hash = scale;
      if (positions.length === 0) return;
      for (let index = 0; index < scalars.length; index++) {
        hash = addScalar(hash, items[scalars[index]]);
      }
      for (let index = 0; index < positions.length; index++) {
        addSignature(shape.items[index], items[positions[index]], hash, sums);
      }
      return;
    }
    case 5 satisfies typeof SignatureKind.Function: {
      const items = getItems(value);
      const atoms = plan.atoms;
      const weight = Math.imul(plan.weight, scale);
      for (let index = 0; index < atoms.length; index++) {
        const item = items[plan.positions[index]];
        const word = typeof item === "boolean" ? (item ? 2 : 1) : toWord(item) + 1;
        sums[atoms[index]] += Math.imul(weight, word);
      }
      if (plan.items.length === 0) return;
      const item = plan.items[0];
      const length = items.length;
      for (let index = 0; index < length; index++) addSignature(item, items[index], scale, sums);
      return;
    }
    case 6 satisfies typeof SignatureKind.Map: {
      const parts = getItems(value);
      for (let index = 0; index < plan.items.length; index++) {
        addSignature(plan.items[index], parts[plan.positions[index]], scale, sums);
      }
    }
  }
};

/** Writes the part of a state that decides whether it is new: what a `VIEW` reads, or the smallest of the images that `SYMMETRY` gives it. */
export const createKeyWriter = (plan: StateKeyPlan, inputs: CodeInputs) => {
  const variables = plan.variables;
  const plans = plan.plans;
  const signatures = plan.signatures;
  const count = variables.length;
  const atoms = inputs.atoms;
  const preimages = inputs.preimages;
  const sums = new Int32Array(inputs.texts.length);
  const tied = new Int32Array(preimages.length);
  const orbits: Orbits | undefined = plan.isSymmetric ? getFullOrbits(preimages) : undefined;
  let writer: KeyWriter | undefined;
  let first = 0;
  const findImages = (state: Plain[]) => {
    sums.fill(0);
    for (let index = 0; index < signatures.length; index++) {
      const signature = signatures[index];
      if (signature !== undefined) addSignature(signature, state[index], 1, sums);
    }
    if (orbits !== undefined) {
      const ties = HELPERS.findSmallestImages(sums, orbits, tied);
      first = orbits.first;
      return ties;
    }
    let ties = 0;
    first = 0;
    for (let image = 1; image < preimages.length; image++) {
      const difference = HELPERS.compareSignatures(sums, preimages[image], preimages[first]);
      if (difference < 0) {
        first = image;
        ties = 0;
      }
      if (difference <= 0) tied[ties++] = image - 1;
    }
    return ties;
  };
  return (state: Plain[], arena: Arena) => {
    writer ??= new KeyWriter(arena);
    const output = writer;
    output.start(arena);
    const ties = plan.isSymmetric ? findImages(state) : 0;
    output.image = -1;
    if (!plan.isSymmetric || first === 0) {
      for (let index = 0; index < count; index++) {
        output.writeKey(plans[index], state[variables[index]]);
      }
    }
    let length = output.offset - arena.start;
    for (let tie = 0; tie < ties; tie++) {
      output.image = tied[tie];
      output.atoms = atoms[tied[tie]];
      let difference = length === 0 && first > 0 ? -1 : 0;
      output.offset = arena.start + length;
      output.reserve(0);
      for (let index = 0; index < count && difference <= 0; index++) {
        const start = output.offset - arena.start - length;
        output.writeKey(plans[index], state[variables[index]]);
        if (difference !== 0) continue;
        const from = arena.start + start;
        const data = output.data;
        difference = HELPERS.compareBytes(data, from + length, output.offset, data, from);
      }
      if (difference >= 0) continue;
      output.data.copyWithin(arena.start, arena.start + length, output.offset);
      length = output.offset - arena.start - length;
    }
    output.offset = arena.start + length;
    output.finish();
  };
};
