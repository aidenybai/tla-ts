import { describe, expect, it } from "vite-plus/test";
import { createKeyedValue } from "../../src/keyed-image";
import { createComparison, type PlainOrder } from "../../src/plain-order";
import { ImageKind } from "../../src/rule-plans";
import { createRepresentative, type ImagePlan } from "../../src/state-image";
import { ATOM_BASE, type Plain } from "../../src/typed-tier-runtime";

const RANKS = Int32Array.of(2, 0, 4, 1, 3);
const IMAGES = [
  [1, 0, 2, 3, 4],
  [0, 2, 1, 3, 4],
  [2, 1, 0, 3, 4],
  [1, 2, 0, 3, 4],
  [2, 0, 1, 3, 4],
].map((table) => Int32Array.from(table));
/** The atoms that a permutation moves, in the order that TLC lists them in as keys. */
const KEYS = [1, 0, 2];
const NUMBER: PlainOrder = { kind: "number" };
const RANK: PlainOrder = { kind: "rank" };

interface Shape {
  plan: ImagePlan;
  create: () => Plain;
  permute: (value: Plain, table: Int32Array) => Plain;
}

let state = 11;
const random = (limit: number) => {
  state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
  return (state >>> 8) % limit;
};

const createPlan = (
  kind: number,
  order: PlainOrder,
  parts: Partial<ImagePlan> = {},
): ImagePlan => ({
  kind,
  order,
  items: [],
  shapes: [],
  positions: [],
  sources: undefined,
  ...parts,
});

const getItems = (value: Plain) => (Array.isArray(value) ? value : []);

const createSame = (order: PlainOrder, create: () => Plain): Shape => ({
  plan: createPlan(ImageKind.Same, order),
  create,
  permute: (value) => value,
});

const atom: Shape = {
  plan: createPlan(ImageKind.Atom, RANK),
  create: () => random(5),
  permute: (value, table) => table[Number(value)],
};
const number = createSame(NUMBER, () => random(4) - 1);
const word = createSame(RANK, () => 3 + random(2));
const numbers = createSame({ kind: "list", item: NUMBER, isLengthFirst: true }, () =>
  Array.from({ length: random(3) }, () => random(2)),
);

const createList = (item: PlainOrder): PlainOrder => ({ kind: "list", item, isLengthFirst: true });

const atoms: Shape = {
  plan: createPlan(ImageKind.List, createList(RANK), { items: [atom.plan] }),
  create: () => Array.from({ length: random(4) }, atom.create),
  permute: (value, table) => getItems(value).map((item) => atom.permute(item, table)),
};
const longAtoms: Shape = {
  ...atoms,
  create: () => Array.from({ length: random(9) === 0 ? 40 : random(3) }, atom.create),
};
const sortAtoms = (items: Plain[]) => items.sort(createComparison(RANKS, RANK));
const atomSet: Shape = {
  plan: createPlan(ImageKind.AtomSet, createList(RANK), { items: [atom.plan] }),
  create: () => sortAtoms([0, 1, 2, 3, 4].filter(() => random(2) === 0)),
  permute: (value, table) => sortAtoms(getItems(atoms.permute(value, table))),
};
const mixed: Shape = {
  plan: createPlan(ImageKind.Mixed, { kind: "mixed" }),
  create: () => (random(2) === 0 ? ATOM_BASE + random(5) : random(4) - 1),
  permute: (value, table) =>
    Number(value) >= ATOM_BASE ? ATOM_BASE + table[Number(value) - ATOM_BASE] : value,
};
const largeMixed: Shape = {
  ...mixed,
  create: () => (random(9) === 0 ? (random(2) - 0.5) * 2 ** 31 : mixed.create()),
};
const option: Shape = {
  plan: createPlan(ImageKind.Option, { kind: "option" }),
  create: () => (random(2) === 0 ? random(2) === 0 : random(5)),
  permute: (value, table) => (typeof value === "number" ? table[value] : value),
};
const createItems = (item: Shape): Shape => ({
  plan: createPlan(ImageKind.List, createList(item.plan.order), { items: [item.plan] }),
  create: () => Array.from({ length: random(4) }, item.create),
  permute: (value, table) => getItems(value).map((part) => item.permute(part, table)),
});

const createFunction = (item: Shape): Shape => {
  const sources = IMAGES.map((table) =>
    Int32Array.from(KEYS, (key) => KEYS.findIndex((other) => table[other] === key)),
  );
  return {
    plan: createPlan(
      ImageKind.Function,
      { kind: "list", item: item.plan.order, isLengthFirst: false },
      { items: [item.plan], sources },
    ),
    create: () => KEYS.map(item.create),
    permute: (value, table) => {
      const items = getItems(value);
      const moved: Plain[] = [];
      for (const source of sources[IMAGES.findIndex((image) => image === table)]) {
        moved.push(item.permute(items[source], table));
      }
      return moved;
    },
  };
};

const createFields = (parts: Shape[], positions: number[]): Shape => ({
  plan: createPlan(
    ImageKind.Fields,
    {
      kind: "fields",
      fields: positions.map((position) => ({ position, order: parts[position].plan.order })),
    },
    { items: parts.map((part) => part.plan), positions },
  ),
  create: () => parts.map((part) => part.create()),
  permute: (value, table) =>
    getItems(value).map((item, index) => parts[index].permute(item, table)),
});

const createSet = (item: Shape): Shape => {
  const compare = createComparison(RANKS, item.plan.order);
  const sort = (items: Plain[]) => {
    const sorted = items.sort(compare);
    return sorted.filter((value, index) => index === 0 || compare(value, sorted[index - 1]) !== 0);
  };
  return {
    plan: createPlan(ImageKind.Set, createList(item.plan.order), { items: [item.plan] }),
    create: () => sort(Array.from({ length: random(4) }, item.create)),
    permute: (value, table) => sort(getItems(value).map((part) => item.permute(part, table))),
  };
};

const records = createSet(createFields([atom, number], [0, 1]));
const sets = createSet(atomSet);
const farMixed: Shape = {
  ...mixed,
  create: () => (random(9) === 0 ? 14 + random(3) : mixed.create()),
};
const record = createFields([number, atom, atomSet, numbers], [2, 0, 3, 1]);
const SHAPES: [string, Shape][] = [
  ["an atom", atom],
  ["a sequence of atoms", atoms],
  ["a sequence of atoms longer than a slot", longAtoms],
  ["a set of atoms", atomSet],
  ["a function to numbers", createFunction(number)],
  ["a function to strings", createFunction(word)],
  ["a function to sequences of numbers", createFunction(numbers)],
  ["a function to atoms", createFunction(atom)],
  ["a function to sequences of atoms", createFunction(atoms)],
  ["a function to sets of atoms", createFunction(atomSet)],
  ["a record", record],
  ["a function to records", createFunction(record)],
  ["a record of functions", createFields([createFunction(atom), createFunction(numbers)], [1, 0])],
  ["a function to functions", createFunction(createFunction(numbers))],
  ["a number or an atom", mixed],
  ["a function to numbers and atoms", createFunction(mixed)],
  ["a function to large numbers and atoms", createFunction(largeMixed)],
  ["a function to sequences of numbers and atoms", createFunction(createItems(mixed))],
  ["a set of numbers and atoms", createSet(mixed)],
  ["a function to sets of numbers and atoms", createFunction(createSet(mixed))],
  ["a function to sets of far numbers and atoms", createFunction(createSet(farMixed))],
  ["a function to booleans and atoms", createFunction(option)],
  ["a function to sequences of booleans and atoms", createFunction(createItems(option))],
];

describe("keyed images", () => {
  const layouts: [string, Shape[]][] = [];
  for (const entry of SHAPES) {
    const title = entry[0];
    const shape = entry[1];
    layouts.push([title, [shape, createFunction(number), atoms]]);
    layouts.push([`${title} before a set of records`, [shape, records, atoms]]);
    layouts.push([`${title} after a set of sets`, [sets, shape, records]]);
  }
  it.each(layouts)("finds the smallest image of %s", (_title, others) => {
    const compare = others.map((other) => createComparison(RANKS, other.plan.order));
    const images = createRepresentative(
      { variables: [0, 1, 2], plans: others.map((other) => other.plan) },
      { ranks: RANKS, atoms: IMAGES },
    );
    let parent: Plain[] = [];
    for (let turn = 0; turn < 2000; turn++) {
      if (turn % 5 === 0) {
        parent = others.map((other) => other.create());
        images.startParent(turn % 15 === 0 ? undefined : parent);
      }
      const first = parent.map((value, index) =>
        (turn >> index) % 2 === 0 ? value : others[index].create(),
      );
      const copy = structuredClone(first);
      let smallest = first;
      for (const table of IMAGES) {
        const image = others.map((other, index) => other.permute(first[index], table));
        const differing = image.findIndex((value, index) => compare[index](value, smallest[index]));
        if (differing === -1) continue;
        if (compare[differing](image[differing], smallest[differing]) < 0) smallest = image;
      }
      expect(images.represent(first)).toEqual(smallest);
      expect(first).toEqual(copy);
    }
  });

  it.each(SHAPES)("compares the images of %s as numbers", (_title, shape) => {
    expect(createKeyedValue(shape.plan, RANKS, IMAGES.length)).toBeDefined();
  });

  it("leaves a value with a part of no fixed shape to the general comparison", () => {
    const nested = createPlan(ImageKind.Set, createList(atomSet.plan.order), {
      items: [atomSet.plan],
    });
    expect(createKeyedValue(nested, RANKS, IMAGES.length)).toBeUndefined();
    const clashing = createSame({ kind: "clashing" }, () => 0);
    expect(createKeyedValue(createFunction(clashing).plan, RANKS, IMAGES.length)).toBeUndefined();
    const wide = createFunction(createFunction(createFunction(createFunction(number))));
    expect(createKeyedValue(wide.plan, RANKS, IMAGES.length)).toBeUndefined();
  });
});
