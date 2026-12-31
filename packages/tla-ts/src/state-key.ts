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

class KeyNode {
  kind: number;
  plain: PlanNode | undefined;
  items: KeyNode[];
  shapes: KeyNode[][];
  sources: Int32Array | undefined;

  constructor(kind: number) {
    this.kind = kind | 0;
    this.plain = undefined;
    this.items = [];
    this.shapes = [];
    this.sources = undefined;
  }
}

const getKeySources = (plan: KeyPlan) => {
  if (plan.sources === undefined) return undefined;
  const count = plan.items.length;
  const sources = new Int32Array(count * (plan.sources.length + 1));
  for (let index = 0; index < count; index++) sources[index] = index;
  for (const [image, positions] of plan.sources.entries()) {
    sources.set(positions, count * (image + 1));
  }
  return sources;
};

const createKeyNode = (
  plan: KeyPlan,
  nodes: Map<KeyPlan, KeyNode>,
  plains: Map<StatePlan, PlanNode>,
): KeyNode => {
  const known = nodes.get(plan);
  if (known !== undefined) return known;
  const node = new KeyNode(plan.kind);
  nodes.set(plan, node);
  if (plan.kind === KeyKind.Plain) {
    if (plan.plain === undefined) throw DEOPT;
    const isWord = plan.plain.kind === PlanKind.Scalar || plan.plain.kind === PlanKind.Boolean;
    if (isWord) node.kind = WORD;
    else node.plain = getPlanNode(plan.plain, plains);
    return node;
  }
  node.items = plan.items.map((item) => createKeyNode(item, nodes, plains));
  node.shapes = plan.shapes.map((shape) => shape.map((item) => createKeyNode(item, nodes, plains)));
  if (plan.kind === KeyKind.Fixed) node.sources = getKeySources(plan);
  return node;
};

class KeyHasher {
  readonly atoms: Int32Array;
  readonly atomCount: number;
  readonly firstTerms: Int32Array;
  readonly secondTerms: Int32Array;
  readonly hash: Int32Array;
  readonly writer: StateWriter;
  arena: Arena;
  image: number;
  atomStart: number;
  first: number;
  second: number;
  low: number;
  high: number;

  constructor(arena: Arena, atoms: Int32Array[], atomCount: number) {
    this.atoms = new Int32Array(atomCount * (atoms.length + 1));
    for (let atom = 0; atom < atomCount; atom++) this.atoms[atom] = atom;
    for (const [image, table] of atoms.entries()) this.atoms.set(table, atomCount * (image + 1));
    this.atomCount = atomCount | 0;
    this.firstTerms = this.atoms.map((atom) => mixHash(mixFirst(FIRST_SEED, atom)));
    this.secondTerms = this.atoms.map((atom) => mixHash(mixSecond(SECOND_SEED, atom)));
    this.hash = new Int32Array(2);
    this.writer = new StateWriter(arena);
    this.arena = arena;
    this.image = 0;
    this.atomStart = 0;
    this.first = FIRST_SEED | 0;
    this.second = SECOND_SEED | 0;
    this.low = 0;
    this.high = 0;
  }

  select(image: number) {
    this.image = image | 0;
    this.atomStart = Math.imul(image, this.atomCount);
  }

  addWord(word: number) {
    this.first = mixFirst(this.first, word | 0);
    this.second = mixSecond(this.second, word | 0);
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

  addSum(node: KeyNode, elements: Plain[], others: Plain[] | undefined) {
    const element = node.items[0];
    const first = this.first;
    const second = this.second;
    const length = elements.length;
    let low = 0;
    let high = 0;
    const isAtoms = others === undefined && element.kind === KeyKind.Atom;
    if (isAtoms) {
      const start = this.atomStart;
      const firstTerms = this.firstTerms;
      const secondTerms = this.secondTerms;
      for (let index = 0; index < length; index++) {
        const place = (start + toWord(elements[index])) | 0;
        low = (low + firstTerms[place]) | 0;
        high = (high + secondTerms[place]) | 0;
      }
    }
    for (let index = isAtoms ? length : 0; index < length; index++) {
      this.first = FIRST_SEED | 0;
      this.second = SECOND_SEED | 0;
      this.add(element, elements[index]);
      if (others !== undefined) this.add(node.items[1], others[index]);
      low = (low + mixHash(this.first)) | 0;
      high = (high + mixHash(this.second)) | 0;
    }
    this.first = mixFirst(mixFirst(first, length), low);
    this.second = mixSecond(mixSecond(second, length), high);
  }

  sumElements(element: KeyNode, elements: Plain[], from: number, end: number, sign: number) {
    const first = this.first;
    const second = this.second;
    let low = 0;
    let high = 0;
    for (let index = from; index < end; index++) {
      this.first = FIRST_SEED | 0;
      this.second = SECOND_SEED | 0;
      this.add(element, elements[index]);
      low = (low + mixHash(this.first)) | 0;
      high = (high + mixHash(this.second)) | 0;
    }
    this.low = (this.low + Math.imul(low, sign)) | 0;
    this.high = (this.high + Math.imul(high, sign)) | 0;
    this.first = first;
    this.second = second;
  }

  addTotal(length: number, low: number, high: number) {
    this.first = mixFirst(mixFirst(this.first, length), low);
    this.second = mixSecond(mixSecond(this.second, length), high);
  }

  add(node: KeyNode, value: Plain) {
    switch (node.kind) {
      case 0 satisfies typeof KeyKind.Plain: {
        const plain = node.plain;
        if (plain === undefined) throw DEOPT;
        this.addPlain(plain, value);
        return;
      }
      case 1 satisfies typeof KeyKind.Atom:
      case 2 satisfies typeof KeyKind.Option:
        this.addWord(this.getWord(node.kind, value));
        return;
      case 3 satisfies typeof KeyKind.Mixed: {
        const word = this.getWord(KeyKind.Mixed, value) | 0;
        const isAtom = typeof value === "number" && value >= ATOM_BASE;
        this.first = mixFirst(this.first, isAtom ? word ^ FIRST_ATOM_MARK : word);
        this.second = mixSecond(this.second, isAtom ? word ^ SECOND_ATOM_MARK : word);
        return;
      }
      case 4 satisfies typeof KeyKind.List:
        this.addList(node.items[0], getItems(value));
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
        const tag = toWord(items[0]) | 0;
        const shape = node.shapes[tag];
        const count = shape.length;
        this.addWord(tag);
        for (let index = 0; index < count; index++) {
          this.add(shape[index], items[(index + 1) | 0]);
        }
        return;
      }
      default:
        this.addWord(toWord(value) | 0);
    }
  }

  addList(item: KeyNode, items: Plain[]) {
    const length = items.length;
    const kind = item.kind;
    this.addWord(length);
    if (kind !== WORD && !(kind >= KeyKind.Atom && kind <= KeyKind.Mixed)) {
      for (let index = 0; index < length; index++) this.add(item, items[index]);
      return;
    }
    let first = this.first;
    let second = this.second;
    for (let index = 0; index < length; index++) {
      const value = items[index];
      let mark = 0;
      let otherMark = 0;
      if (kind === KeyKind.Mixed && typeof value === "number" && value >= ATOM_BASE) {
        mark = FIRST_ATOM_MARK | 0;
        otherMark = SECOND_ATOM_MARK | 0;
      }
      const word = this.getWord(kind, value) | 0;
      first = mixFirst(first, (word ^ mark) | 0) | 0;
      second = mixSecond(second, (word ^ otherMark) | 0) | 0;
    }
    this.first = first;
    this.second = second;
  }

  getWord(kind: number, value: Plain): number {
    if (typeof value !== "number") return toWord(value) | 0;
    if (kind === WORD) return value | 0;
    if (kind === KeyKind.Mixed) {
      if (value < ATOM_BASE) return value | 0;
      return this.atoms[(this.atomStart + ((value - ATOM_BASE) | 0)) | 0] | 0;
    }
    const atom = this.atoms[(this.atomStart + (value | 0)) | 0] | 0;
    return kind === KeyKind.Option ? (atom + 2) | 0 : atom;
  }

  addFixed(node: KeyNode, items: Plain[]) {
    const children = node.items;
    const sources = node.sources;
    const count = children.length;
    const base = Math.imul(this.image, count);
    let first = this.first;
    let second = this.second;
    for (let index = 0; index < count; index++) {
      const child = children[index];
      const kind = child.kind;
      const value = items[sources === undefined ? index : sources[(base + index) | 0] | 0];
      if (kind === WORD || (kind >= KeyKind.Atom && kind <= KeyKind.Mixed)) {
        let mark = 0;
        let otherMark = 0;
        if (kind === KeyKind.Mixed && typeof value === "number" && value >= ATOM_BASE) {
          mark = FIRST_ATOM_MARK | 0;
          otherMark = SECOND_ATOM_MARK | 0;
        }
        const word = this.getWord(kind, value) | 0;
        first = mixFirst(first, (word ^ mark) | 0) | 0;
        second = mixSecond(second, (word ^ otherMark) | 0) | 0;
        continue;
      }
      this.first = first;
      this.second = second;
      if (kind === KeyKind.Fixed) this.addFixed(child, getItems(value));
      else if (kind === KeyKind.List) this.addList(child.items[0], getItems(value));
      else this.add(child, value);
      first = this.first;
      second = this.second;
    }
    this.first = first;
    this.second = second;
  }
}

const MINIMUM_SHARED_ELEMENTS = 3;

class SignaturePart {
  readonly position: number;
  readonly atom: number;
  readonly node: SignatureNode | undefined;

  constructor(position: number, atom: number, node: SignatureNode | undefined) {
    this.position = position | 0;
    this.atom = atom | 0;
    this.node = node;
  }
}

interface SignatureRecord {
  scalars: SignaturePart[];
  parts: SignaturePart[];
}

class SignatureNode {
  readonly kind: number;
  readonly weight: number;
  readonly item: SignatureNode | undefined;
  readonly parts: SignaturePart[];
  readonly records: SignatureRecord[];

  constructor(plan: SignaturePlan) {
    const items = plan.items.map((item) => new SignatureNode(item));
    this.kind = plan.kind | 0;
    this.weight = plan.weight | 0;
    this.item = items[0];
    this.parts = plan.positions.map(
      (position, index) => new SignaturePart(position, plan.atoms[index] ?? 0, items[index]),
    );
    this.records = plan.shapes.map((shape) => ({
      scalars: shape.scalars.map((position) => new SignaturePart(position, 0, undefined)),
      parts: shape.positions.map(
        (position, index) => new SignaturePart(position, 0, new SignatureNode(shape.items[index])),
      ),
    }));
  }
}

const addScalar = (hash: number, value: Plain) => {
  const word = typeof value === "boolean" ? (value ? 2 : 1) : toWord(value) + 1;
  return Math.imul(hash ^ word, 16777619);
};

const addSum = (sums: Int32Array, atom: number, amount: number) => {
  sums[atom] = (sums[atom] + amount) | 0;
};

const addSignatures = (node: SignatureNode, items: Plain[], scale: number, sums: Int32Array) => {
  const length = items.length;
  const kind = node.kind;
  if (kind > SignatureKind.Mixed) {
    for (let index = 0; index < length; index++) addSignature(node, items[index], scale, sums);
    return;
  }
  const weight = Math.imul(node.weight, scale);
  const base = kind === SignatureKind.Mixed ? ATOM_BASE : 0;
  for (let index = 0; index < length; index++) {
    const value = items[index];
    if (typeof value !== "number" || value < base) continue;
    const atom = (value - base) | 0;
    sums[atom] = (sums[atom] + weight) | 0;
  }
};

const addSignature = (node: SignatureNode, value: Plain, scale: number, sums: Int32Array) => {
  switch (node.kind) {
    case 0 satisfies typeof SignatureKind.Atom:
      addSum(sums, toWord(value) | 0, Math.imul(node.weight, scale));
      return;
    case 1 satisfies typeof SignatureKind.Option:
      if (typeof value === "number") addSum(sums, value | 0, Math.imul(node.weight, scale));
      return;
    case 2 satisfies typeof SignatureKind.Mixed: {
      const word = toWord(value);
      if (word < ATOM_BASE) return;
      addSum(sums, (word - ATOM_BASE) | 0, Math.imul(node.weight, scale));
      return;
    }
    case 3 satisfies typeof SignatureKind.List:
      if (node.item !== undefined) addSignatures(node.item, getItems(value), scale, sums);
      return;
    case 4 satisfies typeof SignatureKind.Record: {
      const items = getItems(value);
      const records = node.records;
      const record = records[records.length === 1 ? 0 : toWord(items[0]) | 0];
      const scalars = record.scalars;
      const parts = record.parts;
      if (parts.length === 0) return;
      let hash = scale;
      for (let index = 0; index < scalars.length; index++) {
        hash = addScalar(hash, items[scalars[index].position]);
      }
      for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        if (part.node !== undefined) addSignature(part.node, items[part.position], hash, sums);
      }
      return;
    }
    case 5 satisfies typeof SignatureKind.Function: {
      const items = getItems(value);
      const parts = node.parts;
      const scaled = Math.imul(node.weight, scale);
      for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        const scalar = items[part.position];
        const word = typeof scalar === "boolean" ? (scalar ? 2 : 1) : (toWord(scalar) + 1) | 0;
        addSum(sums, part.atom, Math.imul(scaled, word));
      }
      if (node.item !== undefined) addSignatures(node.item, items, scale, sums);
      return;
    }
    case 6 satisfies typeof SignatureKind.Map: {
      const values = getItems(value);
      const parts = node.parts;
      for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        if (part.node !== undefined) addSignature(part.node, values[part.position], scale, sums);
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

class KeySignature {
  readonly variable: number;
  readonly node: SignatureNode;
  readonly sums: Int32Array;

  constructor(variable: number, plan: SignaturePlan, atomCount: number) {
    this.variable = variable | 0;
    this.node = new SignatureNode(plan);
    this.sums = new Int32Array(atomCount);
  }
}

class ParentKeys {
  state: Plain[] | undefined;
  readonly signatures: KeySignature[];
  readonly atomCount: number;
  readonly totals: Int32Array;
  isSummed: boolean;
  readonly width: number;
  readonly hashes: Int32Array;
  readonly known: Int32Array;

  constructor(
    signatures: KeySignature[],
    atomCount: number,
    imageCount: number,
    variableCount: number,
  ) {
    this.state = undefined;
    this.signatures = signatures;
    this.atomCount = atomCount | 0;
    this.totals = new Int32Array(atomCount);
    this.isSummed = false;
    this.width = (variableCount * 2) | 0;
    this.hashes = new Int32Array(imageCount * this.width);
    this.known = new Int32Array(imageCount);
  }

  start(state: Plain[] | undefined) {
    this.state = state;
    this.isSummed = false;
    this.known.fill(0);
  }

  sumParent(parent: Plain[]) {
    const signatures = this.signatures;
    const atomCount = this.atomCount;
    const totals = this.totals;
    totals.fill(0);
    for (let index = 0; index < signatures.length; index++) {
      const signature = signatures[index];
      const sums = signature.sums;
      sums.fill(0);
      addSignature(signature.node, parent[signature.variable], 1, sums);
      for (let atom = 0; atom < atomCount; atom++) addSum(totals, atom, sums[atom]);
    }
    this.isSummed = true;
  }

  addSums(state: Plain[], added: Int32Array) {
    const parent = this.state;
    const signatures = this.signatures;
    if (parent === undefined) {
      added.fill(0);
      for (let index = 0; index < signatures.length; index++) {
        const signature = signatures[index];
        addSignature(signature.node, state[signature.variable], 1, added);
      }
      return;
    }
    if (!this.isSummed) this.sumParent(parent);
    const atomCount = this.atomCount;
    const totals = this.totals;
    for (let atom = 0; atom < atomCount; atom++) added[atom] = totals[atom];
    for (let index = 0; index < signatures.length; index++) {
      const signature = signatures[index];
      const value = state[signature.variable];
      if (value === parent[signature.variable]) continue;
      const sums = signature.sums;
      for (let atom = 0; atom < atomCount; atom++) addSum(added, atom, -sums[atom] | 0);
      addSignature(signature.node, value, 1, added);
    }
  }
}

class ParentSet {
  readonly element: KeyNode;
  readonly sums: Int32Array;
  readonly known: Uint8Array;
  elements: Plain[];
  parents: Plain[];
  isUsed: boolean;
  from: number;
  end: number;
  parentEnd: number;

  constructor(element: KeyNode, imageCount: number) {
    this.element = element;
    this.sums = new Int32Array(imageCount * 2);
    this.known = new Uint8Array(imageCount);
    this.elements = [];
    this.parents = [];
    this.isUsed = false;
    this.from = 0;
    this.end = 0;
    this.parentEnd = 0;
  }

  compare(value: Plain, parent: Plain | undefined) {
    this.isUsed = false;
    if (!Array.isArray(value) || !Array.isArray(parent)) return;
    const shared = Math.min(value.length, parent.length);
    let from = 0;
    while (from < shared && value[from] === parent[from]) from++;
    let end = value.length;
    let parentEnd = parent.length;
    while (end > from && parentEnd > from && value[end - 1] === parent[parentEnd - 1]) {
      end--;
      parentEnd--;
    }
    this.elements = value;
    this.parents = parent;
    this.from = from;
    this.end = end;
    this.parentEnd = parentEnd;
    this.isUsed = (end + parentEnd - 2 * from) * MINIMUM_SHARED_ELEMENTS <= value.length;
  }

  add(hasher: KeyHasher, image: number) {
    const element = this.element;
    const sums = this.sums;
    const known = this.known;
    const elements = this.elements;
    const parents = this.parents;
    const from = this.from;
    const place = image << 1;
    hasher.low = 0;
    hasher.high = 0;
    if (known[image] === 0) {
      hasher.sumElements(element, parents, 0, parents.length, 1);
      sums[place] = hasher.low;
      sums[place + 1] = hasher.high;
      known[image] = 1;
    } else {
      hasher.low = sums[place];
      hasher.high = sums[place + 1];
    }
    hasher.sumElements(element, parents, from, this.parentEnd, -1);
    hasher.sumElements(element, elements, from, this.end, 1);
    hasher.addTotal(elements.length, hasher.low, hasher.high);
  }
}

class KeyVariable {
  readonly variable: number;
  readonly root: KeyNode;
  readonly set: ParentSet | undefined;
  first: number;
  second: number;

  constructor(variable: number, root: KeyNode, imageCount: number) {
    this.variable = variable | 0;
    this.root = root;
    const isHashedSet = root.kind === KeyKind.Set && root.items[0].kind !== KeyKind.Atom;
    this.set = isHashedSet ? new ParentSet(root.items[0], imageCount) : undefined;
    this.first = 0;
    this.second = 0;
  }
}

/** Hashes the image that `SYMMETRY` gives a state, which is the one whose hashes are the smallest. */
export const createKeyHasher = (plan: StateKeyPlan, inputs: CodeInputs) => {
  const keyNodes = new Map<KeyPlan, KeyNode>();
  const plainNodes = new Map<StatePlan, PlanNode>();
  const preimages = inputs.preimages;
  const variables = plan.variables.map(
    (variable, index) =>
      new KeyVariable(
        variable,
        createKeyNode(plan.plans[index], keyNodes, plainNodes),
        preimages.length,
      ),
  );
  const count = variables.length;
  const atomCount = inputs.texts.length;
  const sums = new Int32Array(atomCount);
  const tied = new Int32Array(preimages.length);
  const orbits: Orbits | undefined = getFullOrbits(preimages);
  const imageCount = preimages.length;
  const movedCount = preimages[0]?.length ?? 0;
  const places = new Int32Array(imageCount * movedCount);
  for (const [image, preimage] of preimages.entries()) places.set(preimage, image * movedCount);
  const ordered = new Int32Array(movedCount);
  const parentKeys = new ParentKeys(
    plan.signatures.flatMap((signature, variable) =>
      signature === undefined ? [] : new KeySignature(variable, signature, atomCount),
    ),
    atomCount,
    imageCount,
    count,
  );
  let hasher: KeyHasher | undefined;
  let first = 0;
  const findImages = (state: Plain[]) => {
    parentKeys.addSums(state, sums);
    if (orbits !== undefined) {
      const ties = HELPERS.findSmallestImages(sums, orbits, tied);
      first = orbits.first;
      return ties;
    }
    let ties = 0;
    first = 0;
    for (let atom = 0; atom < movedCount; atom++) ordered[atom] = sums[places[atom]];
    for (let image = 1; image < imageCount; image++) {
      const start = Math.imul(image, movedCount);
      let place = 0;
      let difference = 0;
      while (place < movedCount && difference === 0) {
        difference = sums[places[(start + place) | 0]] - ordered[place];
        place++;
      }
      if (difference > 0) continue;
      if (difference < 0) {
        first = image;
        ties = 0;
        for (let atom = 0; atom < movedCount; atom++) {
          ordered[atom] = sums[places[(start + atom) | 0]];
        }
      }
      tied[ties++] = image - 1;
    }
    return ties;
  };
  const hashKey = (state: Plain[], arena: Arena, hash: Int32Array) => {
    hasher ??= new KeyHasher(arena, inputs.atoms, inputs.texts.length);
    const output = hasher;
    const ties = findImages(state);
    const parent = parentKeys.state;
    let shared = 0;
    if (parent !== undefined) {
      while (shared < count) {
        const variable = variables[shared].variable;
        if (state[variable] !== parent[variable]) break;
        shared++;
      }
    }
    const hashes = parentKeys.hashes;
    const known = parentKeys.known;
    for (let index = shared; index < count; index++) {
      const entry = variables[index];
      entry.set?.compare(state[entry.variable], parent?.[entry.variable]);
    }
    output.arena = arena;
    let isFound = false;
    for (let tie = first === 0 ? -1 : 0; tie < ties; tie++) {
      let isSmaller = !isFound;
      isFound = true;
      const image = tie === -1 ? 0 : (tied[tie] + 1) | 0;
      const start = Math.imul(image, parentKeys.width);
      const keptCount = Math.min(shared, known[image]) | 0;
      output.select(image);
      let low = FIRST_SEED | 0;
      let high = SECOND_SEED | 0;
      for (let index = 0; index < count; index++) {
        const variable = variables[index];
        const position = (start + (index << 1)) | 0;
        if (index < keptCount) {
          low = hashes[position] | 0;
          high = hashes[(position + 1) | 0] | 0;
        } else {
          output.first = low;
          output.second = high;
          const set = index < shared ? undefined : variable.set;
          if (set?.isUsed === true) set.add(output, image);
          else output.add(variable.root, state[variable.variable]);
          low = output.first;
          high = output.second;
          if (index < shared) {
            hashes[position] = low;
            hashes[(position + 1) | 0] = high;
            known[image] = (index + 1) | 0;
          }
        }
        if (!isSmaller) {
          if (low === variable.first) {
            if (high > variable.second) break;
            if (high === variable.second) continue;
          } else if (low > variable.first) {
            break;
          }
          isSmaller = true;
        }
        variable.first = low;
        variable.second = high;
      }
    }
    const last = variables[count - 1];
    hash[0] = mixHash(last.first);
    hash[1] = mixHash(last.second);
  };
  const startParent = (state: Plain[] | undefined) => {
    parentKeys.start(state);
    for (let index = 0; index < count; index++) variables[index].set?.known.fill(0);
  };
  return { hashKey, startParent };
};
