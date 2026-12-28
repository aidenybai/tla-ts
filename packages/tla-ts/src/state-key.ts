import { KeyKind, PlanKind, SignatureKind } from "./rule-plans";
import { getPlanNode, type PlanNode, type StatePlan, StateWriter } from "./state-codec";
import {
  ATOM_BASE,
  DEOPT,
  getFullOrbits,
  hashWords,
  HELPERS,
  mixHash,
  type Arena,
  type CodeInputs,
  type Orbits,
  type Plain,
} from "./typed-tier-runtime";

/** How a value under a permutation of the model values is hashed. */
export interface KeyPlan {
  kind: number;
  /** The layout of a value that no permutation changes. */
  plain: StatePlan | undefined;
  items: KeyPlan[];
  shapes: KeyPlan[][];
  /** For each permutation, the position that each key of a function takes its value from. */
  sources: Int32Array[] | undefined;
}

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

const WORD = 9;

const FIRST_SEED = 0x811c9dc5;
const SECOND_SEED = 0x9747b28c;

const FIRST_ATOM_MARK = 0x5bd1e995;
const SECOND_ATOM_MARK = 0x3c6ef372;

const getItems = (value: Plain): Plain[] => {
  if (!Array.isArray(value)) throw DEOPT;
  return value;
};

const toWord = (value: Plain): number => {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  throw DEOPT;
};

const mixFirst = (hash: number, word: number) => {
  const mixed = Math.imul(word, 0xcc9e2d51);
  const next = hash ^ Math.imul((mixed << 15) | (mixed >>> 17), 0x1b873593);
  return (Math.imul((next << 13) | (next >>> 19), 5) + 0xe6546b64) | 0;
};

const mixSecond = (hash: number, word: number) => {
  const mixed = Math.imul(word, 0x85ebca77);
  const next = hash ^ Math.imul((mixed << 13) | (mixed >>> 19), 0xc2b2ae3d);
  return (Math.imul((next << 17) | (next >>> 15), 9) + 0x27d4eb2f) | 0;
};

class KeyNodes {
  readonly nodes: number[];
  readonly plains: PlanNode[];
  readonly plainNodes: Map<StatePlan, PlanNode>;
  readonly sources: number[];
  readonly positions: Map<KeyPlan, number>;

  constructor() {
    this.nodes = [];
    this.plains = [];
    this.plainNodes = new Map();
    this.sources = [];
    this.positions = new Map();
  }

  add(plan: KeyPlan): number {
    const known = this.positions.get(plan);
    if (known !== undefined) return known;
    const nodes = this.nodes;
    const node = nodes.length;
    this.positions.set(plan, node);
    switch (plan.kind) {
      case KeyKind.Plain: {
        if (plan.plain === undefined) throw DEOPT;
        const isWord = plan.plain.kind === PlanKind.Scalar || plan.plain.kind === PlanKind.Boolean;
        if (isWord) nodes.push(WORD);
        else nodes.push(plan.kind, this.plains.push(getPlanNode(plan.plain, this.plainNodes)) - 1);
        break;
      }
      case KeyKind.List:
      case KeyKind.Set:
      case KeyKind.Map:
        nodes.push(plan.kind);
        this.addParts(plan.items);
        break;
      case KeyKind.Fixed:
        nodes.push(plan.kind, plan.items.length, this.addSources(plan));
        this.addParts(plan.items);
        break;
      case KeyKind.Tagged: {
        nodes.push(plan.kind, ...plan.shapes.map(() => 0));
        for (const [tag, shape] of plan.shapes.entries()) {
          nodes[node + 1 + tag] = nodes.length;
          nodes.push(shape.length);
          this.addParts(shape);
        }
        break;
      }
      default:
        nodes.push(plan.kind);
    }
    return node;
  }

  addParts(plans: KeyPlan[]) {
    const start = this.nodes.length;
    for (let index = 0; index < plans.length; index++) this.nodes.push(0);
    for (const [index, plan] of plans.entries()) this.nodes[start + index] = this.add(plan);
  }

  addSources(plan: KeyPlan) {
    if (plan.sources === undefined) return -1;
    const start = this.sources.length;
    this.sources.push(...plan.items.keys());
    for (const sources of plan.sources) this.sources.push(...sources);
    return start;
  }
}

class KeyHasher {
  readonly nodes: Int32Array;
  readonly plains: PlanNode[];
  readonly sources: Int32Array;
  readonly atoms: Int32Array;
  readonly atomCount: number;
  readonly hash: Int32Array;
  readonly writer: StateWriter;
  arena: Arena;
  image: number;
  first: number;
  second: number;

  constructor(arena: Arena, keyNodes: KeyNodes, atoms: Int32Array[], atomCount: number) {
    this.nodes = new Int32Array(keyNodes.nodes);
    this.plains = keyNodes.plains;
    this.sources = new Int32Array(keyNodes.sources);
    this.atoms = new Int32Array(atomCount * (atoms.length + 1));
    for (let atom = 0; atom < atomCount; atom++) this.atoms[atom] = atom;
    for (const [image, table] of atoms.entries()) this.atoms.set(table, atomCount * (image + 1));
    this.atomCount = atomCount;
    this.hash = new Int32Array(2);
    this.writer = new StateWriter(arena);
    this.arena = arena;
    this.image = 0;
    this.first = FIRST_SEED;
    this.second = SECOND_SEED;
  }

  addWord(word: number) {
    this.first = mixFirst(this.first, word);
    this.second = mixSecond(this.second, word);
  }

  addPlain(plan: PlanNode, value: Plain) {
    const arena = this.arena;
    const hash = this.hash;
    this.writer.start(arena);
    this.writer.write(plan, value);
    this.writer.finish();
    hashWords(arena.words, arena.start >> 2, arena.size >> 2, hash);
    arena.size = arena.start;
    this.first = mixFirst(this.first, hash[0]);
    this.second = mixSecond(this.second, hash[1]);
  }

  addSum(node: number, elements: Plain[], others: Plain[] | undefined) {
    const elementNode = this.nodes[node + 1] | 0;
    const first = this.first;
    const second = this.second;
    const length = elements.length;
    let low = 0;
    let high = 0;
    for (let index = 0; index < length; index++) {
      this.first = FIRST_SEED;
      this.second = SECOND_SEED;
      this.add(elementNode, elements[index]);
      if (others !== undefined) this.add(this.nodes[node + 2] | 0, others[index]);
      low = (low + mixHash(this.first)) | 0;
      high = (high + mixHash(this.second)) | 0;
    }
    this.first = mixFirst(mixFirst(first, length), low);
    this.second = mixSecond(mixSecond(second, length), high);
  }

  add(node: number, value: Plain) {
    const nodes = this.nodes;
    switch (nodes[node] | 0) {
      case 0 satisfies typeof KeyKind.Plain:
        this.addPlain(this.plains[nodes[node + 1]], value);
        return;
      case 1 satisfies typeof KeyKind.Atom: {
        const start = Math.imul(this.image, this.atomCount);
        this.addWord(this.atoms[start + toWord(value)]);
        return;
      }
      case 2 satisfies typeof KeyKind.Option: {
        const start = Math.imul(this.image, this.atomCount);
        this.addWord(typeof value === "number" ? this.atoms[start + value] + 2 : toWord(value));
        return;
      }
      case 3 satisfies typeof KeyKind.Mixed: {
        const word = toWord(value);
        if (word < ATOM_BASE) {
          this.addWord(word);
          return;
        }
        const atom = this.atoms[Math.imul(this.image, this.atomCount) + word - ATOM_BASE] | 0;
        this.first = mixFirst(this.first, atom ^ FIRST_ATOM_MARK);
        this.second = mixSecond(this.second, atom ^ SECOND_ATOM_MARK);
        return;
      }
      case 4 satisfies typeof KeyKind.List:
        this.addList(nodes[node + 1] | 0, getItems(value));
        return;
      case 5 satisfies typeof KeyKind.Set:
        this.addSum(node, getItems(value), undefined);
        return;
      case 6 satisfies typeof KeyKind.Map: {
        const parts = getItems(value);
        this.addSum(node, getItems(parts[0]), getItems(parts[1]));
        return;
      }
      case 7 satisfies typeof KeyKind.Fixed:
        this.addFixed(node, getItems(value));
        return;
      case 8 satisfies typeof KeyKind.Tagged: {
        const items = getItems(value);
        const tag = toWord(items[0]);
        const shape = nodes[node + 1 + tag] | 0;
        const count = nodes[shape] | 0;
        this.addWord(tag);
        for (let index = 1; index <= count; index++) {
          this.add(nodes[shape + index] | 0, items[index]);
        }
        return;
      }
      default:
        this.addWord(toWord(value));
    }
  }

  addList(item: number, items: Plain[]) {
    const length = items.length;
    const kind = this.nodes[item] | 0;
    this.addWord(length);
    if (kind !== WORD && kind !== KeyKind.Atom) {
      for (let index = 0; index < length; index++) this.add(item, items[index]);
      return;
    }
    const atoms = this.atoms;
    const atomStart = Math.imul(this.image, this.atomCount);
    let first = this.first | 0;
    let second = this.second | 0;
    for (let index = 0; index < length; index++) {
      const scalar = toWord(items[index]) | 0;
      const word = kind === WORD ? scalar : atoms[(atomStart + scalar) | 0] | 0;
      first = mixFirst(first, word);
      second = mixSecond(second, word);
    }
    this.first = first;
    this.second = second;
  }

  addFixed(node: number, items: Plain[]) {
    const nodes = this.nodes;
    const sources = this.sources;
    const atoms = this.atoms;
    const count = nodes[node + 1] | 0;
    const start = nodes[node + 2] | 0;
    const base = (start + Math.imul(this.image, count)) | 0;
    const atomStart = Math.imul(this.image, this.atomCount);
    let first = this.first | 0;
    let second = this.second | 0;
    for (let index = 0; index < count; index++) {
      const child = nodes[node + 3 + index] | 0;
      const kind = nodes[child] | 0;
      const item = items[start === -1 ? index : sources[base + index]];
      if (kind === WORD || kind === KeyKind.Atom) {
        const scalar = typeof item === "number" ? item | 0 : toWord(item) | 0;
        const word = kind === WORD ? scalar : atoms[(atomStart + scalar) | 0] | 0;
        first = mixFirst(first, word);
        second = mixSecond(second, word);
        continue;
      }
      if (kind === KeyKind.Mixed) {
        const word = toWord(item);
        const isAtom = word >= ATOM_BASE;
        const mixed = isAtom ? atoms[atomStart + word - ATOM_BASE] | 0 : word | 0;
        first = mixFirst(first, isAtom ? mixed ^ FIRST_ATOM_MARK : mixed);
        second = mixSecond(second, isAtom ? mixed ^ SECOND_ATOM_MARK : mixed);
        continue;
      }
      this.first = first;
      this.second = second;
      this.add(child, item);
      first = this.first | 0;
      second = this.second | 0;
    }
    this.first = first;
    this.second = second;
  }
}

const addSignatureNode = (nodes: number[], plan: SignaturePlan): number => {
  const node = nodes.length;
  const addItems = (start: number, items: SignaturePlan[]) => {
    for (const [index, item] of items.entries())
      nodes[start + index] = addSignatureNode(nodes, item);
  };
  const reserve = (count: number) => {
    const start = nodes.length;
    for (let index = 0; index < count; index++) nodes.push(-1);
    return start;
  };
  nodes.push(plan.kind, plan.weight);
  switch (plan.kind) {
    case SignatureKind.List:
      addItems(reserve(1), plan.items);
      break;
    case SignatureKind.Record: {
      nodes.push(plan.shapes.length);
      const starts = reserve(plan.shapes.length);
      for (const [tag, shape] of plan.shapes.entries()) {
        nodes[starts + tag] = nodes.length;
        nodes.push(shape.scalars.length, shape.positions.length);
        nodes.push(...shape.scalars, ...shape.positions);
        addItems(reserve(shape.items.length), shape.items);
      }
      break;
    }
    case SignatureKind.Function:
      nodes.push(plan.atoms.length);
      addItems(reserve(1), plan.items);
      nodes.push(...plan.positions, ...plan.atoms);
      break;
    case SignatureKind.Map:
      nodes.push(plan.items.length, ...plan.positions);
      addItems(reserve(plan.items.length), plan.items);
      break;
  }
  return node;
};

const addScalar = (hash: number, value: Plain) => {
  const word = typeof value === "boolean" ? (value ? 2 : 1) : toWord(value) + 1;
  return Math.imul(hash ^ word, 16777619);
};

const addSignatures = (
  nodes: Int32Array,
  node: number,
  items: Plain[],
  scale: number,
  sums: Int32Array,
) => {
  const length = items.length;
  if ((nodes[node] | 0) !== SignatureKind.Atom) {
    for (let index = 0; index < length; index++) {
      addSignature(nodes, node, items[index], scale, sums);
    }
    return;
  }
  const weight = Math.imul(nodes[node + 1] | 0, scale);
  for (let index = 0; index < length; index++) sums[toWord(items[index]) | 0] += weight;
};

const addSignature = (
  nodes: Int32Array,
  node: number,
  value: Plain,
  scale: number,
  sums: Int32Array,
) => {
  const weight = nodes[node + 1] | 0;
  switch (nodes[node] | 0) {
    case 0 satisfies typeof SignatureKind.Atom:
      sums[toWord(value)] += Math.imul(weight, scale);
      return;
    case 1 satisfies typeof SignatureKind.Option:
      if (typeof value === "number") sums[value] += Math.imul(weight, scale);
      return;
    case 2 satisfies typeof SignatureKind.Mixed: {
      const word = toWord(value);
      if (word >= ATOM_BASE) sums[word - ATOM_BASE] += Math.imul(weight, scale);
      return;
    }
    case 3 satisfies typeof SignatureKind.List: {
      const items = getItems(value);
      addSignatures(nodes, nodes[node + 2] | 0, items, scale, sums);
      return;
    }
    case 4 satisfies typeof SignatureKind.Record: {
      const items = getItems(value);
      const shape = nodes[node + 3 + (nodes[node + 2] === 1 ? 0 : toWord(items[0]))] | 0;
      const scalarCount = nodes[shape] | 0;
      const count = nodes[shape + 1] | 0;
      const scalars = (shape + 2) | 0;
      const positions = (scalars + scalarCount) | 0;
      let hash = scale;
      if (count === 0) return;
      for (let index = 0; index < scalarCount; index++) {
        hash = addScalar(hash, items[nodes[scalars + index]]);
      }
      for (let index = 0; index < count; index++) {
        const item = nodes[positions + count + index] | 0;
        addSignature(nodes, item, items[nodes[positions + index]], hash, sums);
      }
      return;
    }
    case 5 satisfies typeof SignatureKind.Function: {
      const items = getItems(value);
      const count = nodes[node + 2] | 0;
      const item = nodes[node + 3] | 0;
      const scaled = Math.imul(weight, scale);
      for (let index = 0; index < count; index++) {
        const scalar = items[nodes[node + 4 + index]];
        const word = typeof scalar === "boolean" ? (scalar ? 2 : 1) : toWord(scalar) + 1;
        sums[nodes[node + 4 + count + index]] += Math.imul(scaled, word);
      }
      if (item !== -1) addSignatures(nodes, item, items, scale, sums);
      return;
    }
    case 6 satisfies typeof SignatureKind.Map: {
      const parts = getItems(value);
      const count = nodes[node + 2] | 0;
      for (let index = 0; index < count; index++) {
        const part = parts[nodes[node + 3 + index]];
        addSignature(nodes, nodes[node + 3 + count + index] | 0, part, scale, sums);
      }
    }
  }
};

/** Hashes what a `VIEW` reads of a state. */
export const createViewHasher = (plan: StateKeyPlan) => {
  const variables = plan.variables;
  const nodes = new Map<StatePlan, PlanNode>();
  const plans = plan.plans.flatMap((key) => (key.plain ? getPlanNode(key.plain, nodes) : []));
  let writer: StateWriter | undefined;
  return (state: Plain[], arena: Arena, hash: Int32Array) => {
    writer ??= new StateWriter(arena);
    writer.start(arena);
    for (let index = 0; index < plans.length; index++) {
      writer.write(plans[index], state[variables[index]]);
    }
    writer.finish();
    hashWords(arena.words, arena.start >> 2, arena.size >> 2, hash);
    arena.size = arena.start;
  };
};

/** Hashes the image that `SYMMETRY` gives a state, which is the one whose hashes are the smallest. */
export const createKeyHasher = (plan: StateKeyPlan, inputs: CodeInputs) => {
  const variables = plan.variables;
  const keyNodes = new KeyNodes();
  const roots = Int32Array.from(plan.plans, (key) => keyNodes.add(key));
  const signatureList: number[] = [];
  const signatures = Int32Array.from(plan.signatures, (signature) =>
    signature === undefined ? -1 : addSignatureNode(signatureList, signature),
  );
  const signatureNodes = new Int32Array(signatureList);
  const count = variables.length;
  const preimages = inputs.preimages;
  const sums = new Int32Array(inputs.texts.length);
  const tied = new Int32Array(preimages.length);
  const orbits: Orbits | undefined = getFullOrbits(preimages);
  const smallest = new Int32Array(2 * count);
  let hasher: KeyHasher | undefined;
  let first = 0;
  const findImages = (state: Plain[]) => {
    sums.fill(0);
    for (let index = 0; index < signatures.length; index++) {
      const signature = signatures[index];
      if (signature !== -1) addSignature(signatureNodes, signature, state[index], 1, sums);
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
  return (state: Plain[], arena: Arena, hash: Int32Array) => {
    hasher ??= new KeyHasher(arena, keyNodes, inputs.atoms, inputs.texts.length);
    const output = hasher;
    const ties = findImages(state);
    output.arena = arena;
    let isFound = false;
    for (let tie = first === 0 ? -1 : 0; tie < ties; tie++) {
      let isSmaller = !isFound;
      isFound = true;
      output.image = tie === -1 ? 0 : tied[tie] + 1;
      output.first = FIRST_SEED;
      output.second = SECOND_SEED;
      for (let index = 0; index < count; index++) {
        output.add(roots[index], state[variables[index]]);
        const position = index << 1;
        if (!isSmaller) {
          const difference =
            output.first === smallest[position]
              ? output.second - smallest[position + 1]
              : output.first - smallest[position];
          if (difference > 0) break;
          if (difference === 0) continue;
          isSmaller = true;
        }
        smallest[position] = output.first;
        smallest[position + 1] = output.second;
      }
    }
    hash[0] = mixHash(smallest[2 * count - 2]);
    hash[1] = mixHash(smallest[2 * count - 1]);
  };
};
