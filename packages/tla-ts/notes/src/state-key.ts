import { KeyKind, PlanKind, SignatureKind } from "./rule-plans";
import { getPlanNode, type PlanNode, type StatePlan, StateWriter } from "./state-codec";
import {
  ATOM_BASE,
  createArena,
  DEOPT,
  getFullOrbits,
  hashWords,
  HELPERS,
  mixHash,
  type Arena,
  type CodeInputs,
  type Orbits,
  type Plain,
  type RecPool,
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
  /** The pool of each variable that holds the numbers of its records. */
  pools: (number | undefined)[];
  isSymmetric: boolean;
}

const WORD = 9;

export const FIRST_SEED = 0x811c9dc5;
export const SECOND_SEED = 0x9747b28c;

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

export const mixFirst = (hash: number, word: number) => {
  const mixed = Math.imul(word, 0xcc9e2d51);
  const next = hash ^ Math.imul((mixed << 15) | (mixed >>> 17), 0x1b873593);
  return (Math.imul((next << 13) | (next >>> 19), 5) + 0xe6546b64) | 0;
};

export const mixSecond = (hash: number, word: number) => {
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

const Split = { None: 0, Fixed: 1, List: 2, Set: 3 } as const;

const WHOLE_PLACE = -1;
const ELEMENT_PLACE = -2;
const LENGTH_PLACE = -3;

const getSplit = (root: KeyNode) => {
  if (root.kind === KeyKind.Fixed) return Split.Fixed;
  if (root.kind === KeyKind.List) return Split.List;
  return root.kind === KeyKind.Set ? Split.Set : Split.None;
};

const getTargets = (root: KeyNode) => {
  const sources = root.sources;
  if (sources === undefined) return undefined;
  const count = root.items.length;
  const targets = new Int32Array(sources.length);
  for (let index = 0; index < sources.length; index++) {
    targets[index - (index % count) + sources[index]] = index % count;
  }
  return targets;
};

class KeyVariable {
  readonly variable: number;
  readonly root: KeyNode;
  readonly split: number;
  readonly targets: Int32Array | undefined;
  readonly firstSeed: number;
  readonly secondSeed: number;
  readonly pool: RecPool | undefined;
  readonly recordHashes: Int32Array;
  readonly isRecordHashed: Uint8Array;

  constructor(
    variable: number,
    index: number,
    root: KeyNode,
    pool: RecPool | undefined,
    images: number,
  ) {
    this.variable = variable | 0;
    this.root = root;
    this.pool = pool;
    const capacity = pool === undefined ? 0 : pool.lens.length * images;
    this.recordHashes = new Int32Array(2 * capacity);
    this.isRecordHashed = new Uint8Array(capacity);
    this.split = getSplit(root) | 0;
    this.targets = getTargets(root);
    this.firstSeed = mixFirst(FIRST_SEED, index) | 0;
    this.secondSeed = mixSecond(SECOND_SEED, index) | 0;
  }
}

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

  addPart(variable: KeyVariable, place: number, value: Plain, sign: number) {
    this.first = variable.firstSeed;
    this.second = variable.secondSeed;
    const root = variable.root;
    if (place === LENGTH_PLACE) this.addWord(~toWord(value));
    else if (place === WHOLE_PLACE) this.add(root, value);
    else if (place === ELEMENT_PLACE) this.add(root.items[0], value);
    else if (variable.targets === undefined) {
      this.addWord(place);
      this.add(root.kind === KeyKind.List ? root.items[0] : root.items[place], value);
    } else {
      const target = variable.targets[(Math.imul(this.image, root.items.length) + place) | 0] | 0;
      this.addWord(target);
      this.add(root.items[target], value);
    }
    this.low = (this.low + Math.imul(mixHash(this.first), sign)) | 0;
    this.high = (this.high + Math.imul(mixHash(this.second), sign)) | 0;
  }

  addElement(variable: KeyVariable, pool: RecPool, id: number) {
    if (variable.split === Split.Set) {
      this.addPart(variable, ELEMENT_PLACE, pool.records[id], 1);
      return;
    }
    this.first = variable.firstSeed;
    this.second = variable.secondSeed;
    this.addWord(id);
    this.low = mixHash(this.first);
    this.high = mixHash(this.second);
  }

  addRecord(variable: KeyVariable, pool: RecPool, id: number, sign: number) {
    const place = (Math.imul(this.image, pool.lens.length) + id) | 0;
    const hashes = variable.recordHashes;
    if (variable.isRecordHashed[place] === 0) {
      const low = this.low;
      const high = this.high;
      this.low = 0;
      this.high = 0;
      this.addElement(variable, pool, id);
      hashes[place << 1] = this.low;
      hashes[(place << 1) + 1] = this.high;
      variable.isRecordHashed[place] = 1;
      this.low = low;
      this.high = high;
    }
    this.low = (this.low + Math.imul(hashes[place << 1], sign)) | 0;
    this.high = (this.high + Math.imul(hashes[(place << 1) + 1], sign)) | 0;
  }

  addRecords(variable: KeyVariable, pool: RecPool, words: Plain[]) {
    this.addPart(variable, LENGTH_PLACE, pool.countRecords(words), 1);
    for (let index = 0; index < words.length; index++) {
      for (let rest = toWord(words[index]) | 0; rest !== 0; rest &= rest - 1) {
        this.addRecord(variable, pool, ((index << 5) + 31 - Math.clz32(rest & -rest)) | 0, 1);
      }
    }
  }

  addState(variables: KeyVariable[], state: Plain[]) {
    this.low = 0;
    this.high = 0;
    for (let index = 0; index < variables.length; index++) {
      const variable = variables[index];
      const value = state[variable.variable];
      const split = variable.split;
      if (variable.pool !== undefined) {
        this.addRecords(variable, variable.pool, getItems(value));
        continue;
      }
      if (split === Split.None) {
        this.addPart(variable, WHOLE_PLACE, value, 1);
        continue;
      }
      const items = getItems(value);
      if (split !== Split.Fixed) this.addPart(variable, LENGTH_PLACE, items.length, 1);
      for (let place = 0; place < items.length; place++) {
        this.addPart(variable, split === Split.Set ? ELEMENT_PLACE : place, items[place], 1);
      }
    }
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

const isSplitSignature = (node: SignatureNode) =>
  node.kind === SignatureKind.List || node.kind === SignatureKind.Function;

const addItemSignature = (node: SignatureNode, place: number, item: Plain, sums: Int32Array) => {
  if (node.kind === SignatureKind.Function) {
    const parts = node.parts;
    for (let index = 0; index < parts.length; index++) {
      const part = parts[index];
      if (part.position !== place) continue;
      const word = typeof item === "boolean" ? (item ? 2 : 1) : (toWord(item) + 1) | 0;
      addSum(sums, part.atom, Math.imul(node.weight, word));
    }
  }
  if (node.item !== undefined) addSignature(node.item, item, 1, sums);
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

class ChangedParts {
  readonly values: Plain[];
  variables: Int32Array;
  places: Int32Array;
  items: Int32Array;
  signs: Int32Array;
  count: number;

  constructor() {
    this.values = [];
    this.variables = new Int32Array(16);
    this.places = new Int32Array(16);
    this.items = new Int32Array(16);
    this.signs = new Int32Array(16);
    this.count = 0;
  }

  private grow() {
    const size = this.variables.length * 2;
    const copy = (from: Int32Array) => {
      const words = new Int32Array(size);
      words.set(from);
      return words;
    };
    this.variables = copy(this.variables);
    this.places = copy(this.places);
    this.items = copy(this.items);
    this.signs = copy(this.signs);
  }

  private push(variable: number, place: number, item: number, value: Plain, sign: number) {
    const count = this.count | 0;
    if (count === this.variables.length) this.grow();
    this.variables[count] = variable;
    this.places[count] = place;
    this.items[count] = item;
    this.signs[count] = sign;
    this.values[count] = value;
    this.count = (count + 1) | 0;
  }

  private addItems(variable: number, split: number, value: Plain[], parent: Plain[]) {
    const isSet = split === Split.Set;
    const shared = Math.min(value.length, parent.length);
    let from = 0;
    let end = value.length;
    let parentEnd = parent.length;
    if (isSet) {
      while (from < shared && value[from] === parent[from]) from++;
      while (end > from && parentEnd > from && value[end - 1] === parent[parentEnd - 1]) {
        end--;
        parentEnd--;
      }
    }
    if (value.length !== parent.length) {
      this.push(variable, LENGTH_PLACE, LENGTH_PLACE, parent.length, -1);
      this.push(variable, LENGTH_PLACE, LENGTH_PLACE, value.length, 1);
    }
    const last = Math.max(end, parentEnd);
    for (let index = from; index < last; index++) {
      const isKept = index < end && index < parentEnd && value[index] === parent[index];
      if (isKept) continue;
      const place = isSet ? ELEMENT_PLACE : index;
      if (index < parentEnd) this.push(variable, place, index, parent[index], -1);
      if (index < end) this.push(variable, place, index, value[index], 1);
    }
  }

  private addRecords(variable: number, pool: RecPool, words: Plain[], others: Plain[]) {
    const count = pool.countRecords(words);
    const otherCount = pool.countRecords(others);
    if (count !== otherCount) {
      this.push(variable, LENGTH_PLACE, LENGTH_PLACE, otherCount, -1);
      this.push(variable, LENGTH_PLACE, LENGTH_PLACE, count, 1);
    }
    for (let index = 0; index < words.length; index++) {
      const word = toWord(words[index]) | 0;
      for (let rest = word ^ (toWord(others[index]) | 0); rest !== 0; rest &= rest - 1) {
        const bit = rest & -rest;
        const id = ((index << 5) + 31 - Math.clz32(bit)) | 0;
        this.push(variable, ELEMENT_PLACE, 0, id, (word & bit) === 0 ? -1 : 1);
      }
    }
  }

  find(variables: KeyVariable[], state: Plain[], parent: Plain[]) {
    this.count = 0;
    for (let index = 0; index < variables.length; index++) {
      const variable = variables[index];
      const value = state[variable.variable];
      const other = parent[variable.variable];
      if (value === other) continue;
      const split = variable.split | 0;
      if (variable.pool !== undefined) {
        this.addRecords(index, variable.pool, getItems(value), getItems(other));
      } else if (split !== Split.None)
        this.addItems(index, split, getItems(value), getItems(other));
      else {
        this.push(index, WHOLE_PLACE, WHOLE_PLACE, other, -1);
        this.push(index, WHOLE_PLACE, WHOLE_PLACE, value, 1);
      }
    }
  }
}

const NO_PARENT = -2;

const countParts = (variables: KeyVariable[], state: Plain[]) => {
  let count = 0;
  for (let index = 0; index < variables.length; index++) {
    const variable = variables[index];
    const isSplit = variable.split !== Split.None;
    if (variable.pool !== undefined) {
      count += variable.pool.countRecords(getItems(state[variable.variable])) + 1;
      continue;
    }
    count += isSplit ? getItems(state[variable.variable]).length + 1 : 1;
  }
  return count;
};

class ParentKeys {
  state: Plain[] | undefined;
  kept: Plain[];
  earlier: Plain[];
  number: number;
  readonly moved: ChangedParts;
  movedNumber: number;
  isMovedShort: boolean;
  readonly variables: KeyVariable[];
  readonly signatures: (SignatureNode | undefined)[];
  readonly parts: ChangedParts;
  readonly totals: Int32Array;
  readonly removed: Int32Array;
  readonly hashes: Int32Array;
  readonly known: Int32Array;
  summed: number;

  constructor(
    variables: KeyVariable[],
    signatures: (SignatureNode | undefined)[],
    atomCount: number,
    imageCount: number,
  ) {
    this.state = undefined;
    this.kept = [];
    this.earlier = [];
    this.number = 0;
    this.moved = new ChangedParts();
    this.movedNumber = NO_PARENT;
    this.isMovedShort = false;
    this.variables = variables;
    this.signatures = signatures;
    this.parts = new ChangedParts();
    this.totals = new Int32Array(atomCount);
    this.removed = new Int32Array(atomCount);
    this.hashes = new Int32Array(imageCount * 2);
    this.known = new Int32Array(imageCount).fill(NO_PARENT);
    this.summed = NO_PARENT;
  }

  start(state: Plain[] | undefined) {
    this.state = state;
    if (state === undefined) return;
    const kept = this.earlier;
    this.earlier = this.kept;
    this.kept = kept;
    for (let index = 0; index < state.length; index++) kept[index] = state[index];
    this.number = (this.number + 1) | 0;
    if (this.number >= 0) return;
    this.number = 0;
    this.known.fill(NO_PARENT);
    this.summed = NO_PARENT;
    this.movedNumber = NO_PARENT;
  }

  private isNearEarlier(parent: Plain[]) {
    if (this.movedNumber === this.number) return this.isMovedShort;
    this.movedNumber = this.number;
    this.moved.find(this.variables, parent, this.earlier);
    this.isMovedShort = this.moved.count < countParts(this.variables, parent);
    return this.isMovedShort;
  }

  private addAll(state: Plain[], sums: Int32Array) {
    const signatures = this.signatures;
    const variables = this.variables;
    sums.fill(0);
    for (let index = 0; index < signatures.length; index++) {
      const node = signatures[index];
      if (node === undefined) continue;
      const pool = variables[index].pool;
      const value = state[variables[index].variable];
      addSignature(node, pool === undefined ? value : pool.getRecords(getItems(value)), 1, sums);
    }
  }

  addSums(state: Plain[], added: Int32Array) {
    const parent = this.state;
    if (parent === undefined) {
      this.addAll(state, added);
      return;
    }
    const totals = this.totals;
    const number = this.number;
    if (this.summed !== number) {
      if (this.summed === number - 1 && this.isNearEarlier(parent)) {
        this.addChanges(this.moved, this.earlier, parent, totals, totals);
      } else this.addAll(parent, totals);
      this.summed = number;
    }
    this.addChanges(this.parts, parent, state, totals, added);
  }

  private addChanges(
    parts: ChangedParts,
    from: Plain[],
    state: Plain[],
    sums: Int32Array,
    added: Int32Array,
  ) {
    const count = parts.count | 0;
    const removed = this.removed;
    for (let atom = 0; atom < removed.length; atom++) {
      added[atom] = sums[atom];
      removed[atom] = 0;
    }
    let whole = -1;
    for (let part = 0; part < count; part++) {
      const variable = parts.variables[part] | 0;
      const node = this.signatures[variable];
      if (node === undefined || variable === whole) continue;
      if (isSplitSignature(node) && this.variables[variable].split !== Split.None) {
        const item = parts.items[part] | 0;
        if (item < 0) continue;
        const target = parts.signs[part] < 0 ? removed : added;
        const pool = this.variables[variable].pool;
        const value = parts.values[part];
        addItemSignature(node, item, pool ? pool.records[toWord(value)] : value, target);
        continue;
      }
      whole = variable;
      const place = this.variables[variable].variable;
      addSignature(node, from[place], 1, removed);
      addSignature(node, state[place], 1, added);
    }
    for (let atom = 0; atom < removed.length; atom++) {
      added[atom] = (added[atom] - removed[atom]) | 0;
    }
  }

  hashImage(hasher: KeyHasher, image: number, state: Plain[]) {
    const parent = this.state;
    const variables = this.variables;
    hasher.select(image);
    if (parent === undefined) {
      hasher.addState(variables, state);
      return;
    }
    const hashes = this.hashes;
    const place = image << 1;
    const number = this.number;
    const known = this.known[image];
    hasher.low = hashes[place];
    hasher.high = hashes[place + 1];
    if (known !== number) {
      if (known === number - 1 && this.isNearEarlier(parent)) this.addParts(hasher, this.moved);
      else hasher.addState(variables, parent);
      hashes[place] = hasher.low;
      hashes[place + 1] = hasher.high;
      this.known[image] = number;
    }
    this.addParts(hasher, this.parts);
  }

  private addParts(hasher: KeyHasher, parts: ChangedParts) {
    const variables = this.variables;
    const count = parts.count | 0;
    for (let part = 0; part < count; part++) {
      const variable = variables[parts.variables[part]];
      const pool = variable.pool;
      if (pool !== undefined && parts.places[part] === ELEMENT_PLACE) {
        hasher.addRecord(variable, pool, toWord(parts.values[part]), parts.signs[part]);
        continue;
      }
      hasher.addPart(variable, parts.places[part], parts.values[part], parts.signs[part]);
    }
  }
}

const createKeyVariables = (plan: StateKeyPlan, inputs: CodeInputs, recPools: RecPool[]) => {
  const keyNodes = new Map<KeyPlan, KeyNode>();
  const plainNodes = new Map<StatePlan, PlanNode>();
  return plan.variables.map((variable, index) => {
    const pool = plan.pools[index];
    return new KeyVariable(
      variable,
      index,
      createKeyNode(plan.plans[index], keyNodes, plainNodes),
      pool === undefined ? undefined : recPools[pool],
      inputs.preimages.length,
    );
  });
};

/** Writes the hashes that a record adds to the key of a set of them, under each image. */
export const createRecordHasher = (plan: StateKeyPlan, inputs: CodeInputs, recPools: RecPool[]) => {
  const variables = createKeyVariables(plan, inputs, recPools);
  const hasher = new KeyHasher(createArena(), inputs.atoms, inputs.texts.length);
  return (place: number, id: number, terms: Int32Array, start: number) => {
    const variable = variables[place];
    const pool = variable.pool;
    if (pool === undefined) throw DEOPT;
    for (let image = 0; image < inputs.preimages.length; image++) {
      hasher.select(image);
      hasher.low = 0;
      hasher.high = 0;
      hasher.addRecord(variable, pool, id, 1);
      terms[start + 2 * image] = hasher.low;
      terms[start + 2 * image + 1] = hasher.high;
    }
  };
};

/** Hashes the image that `SYMMETRY` gives a state, which is the one whose hashes are the smallest. */
export const createKeyHasher = (plan: StateKeyPlan, inputs: CodeInputs, recPools: RecPool[]) => {
  const preimages = inputs.preimages;
  const variables = createKeyVariables(plan, inputs, recPools);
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
    variables,
    plan.variables.map((variable) => {
      const signature = plan.signatures[variable];
      return signature && new SignatureNode(signature);
    }),
    atomCount,
    imageCount,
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
    output.arena = arena;
    const parent = parentKeys.state;
    if (parent !== undefined) parentKeys.parts.find(variables, state, parent);
    const ties = findImages(state);
    let isFound = false;
    let low = 0;
    let high = 0;
    for (let tie = first === 0 ? -1 : 0; tie < ties; tie++) {
      parentKeys.hashImage(output, tie === -1 ? 0 : (tied[tie] + 1) | 0, state);
      const isSmaller = output.low < low || (output.low === low && output.high < high);
      if (isFound && !isSmaller) continue;
      isFound = true;
      low = output.low;
      high = output.high;
    }
    hash[0] = mixHash(low);
    hash[1] = mixHash(high);
  };
  return { hashKey, startParent: (state: Plain[] | undefined) => parentKeys.start(state) };
};
