import { describe, expect, it } from "vite-plus/test";
import { createImageOrbits, createPackedSet } from "../../src/packed-image";
import { createComparison, type PlainOrder } from "../../src/plain-order";
import { ImageKind } from "../../src/rule-plans";
import { createRepresentative, getReadImagePlan, type ImagePlan } from "../../src/state-image";
import type { Plain } from "../../src/typed-tier-runtime";

const RANKS = Int32Array.of(2, 0, 4, 1, 3);
const IMAGES = [
  [1, 0, 2, 3, 4],
  [0, 2, 1, 3, 4],
  [2, 1, 0, 3, 4],
  [1, 2, 0, 3, 4],
  [2, 0, 1, 3, 4],
].map((table) => Int32Array.from(table));
const SWAPS = [
  [1, 0, 2, 3, 4],
  [0, 1, 3, 2, 4],
  [1, 0, 3, 2, 4],
].map((table) => Int32Array.from(table));
const ORBITS = createImageOrbits(RANKS.length, IMAGES);
const SAME = 0;
const ATOM = 1;
const NUMBER = 2;

const createRandom = (seed: number) => {
  let state = seed;
  return (limit: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return (state >>> 8) % limit;
  };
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

const createPart = (part: number) =>
  createPlan(part === ATOM ? ImageKind.Atom : ImageKind.Same, {
    kind: part === NUMBER ? "number" : "rank",
  });

const createSet = (item: ImagePlan) =>
  createPlan(
    ImageKind.Set,
    { kind: "list", item: item.order, isLengthFirst: true },
    { items: [item] },
  );

const getFields = (parts: number[], order: number[], start: number) =>
  order.map((index) => ({
    position: start + index,
    order: { kind: parts[index] === NUMBER ? ("number" as const) : ("rank" as const) },
  }));

const createFields = (parts: number[], order: number[]) =>
  createPlan(
    ImageKind.Fields,
    { kind: "fields", fields: getFields(parts, order, 0) },
    { items: parts.map(createPart), positions: order },
  );

const createTagged = (shapes: number[][], shapeOrder: number[]) =>
  createPlan(
    ImageKind.Tagged,
    {
      kind: "tagged",
      shapes: shapes.map((parts) =>
        getFields(
          parts,
          parts.map((_part, index) => parts.length - 1 - index),
          1,
        ),
      ),
      shapeOrder,
    },
    { shapes: shapes.map((parts) => parts.map(createPart)) },
  );

const isListed = (items: Plain[], item: Plain) =>
  items.some((known) => JSON.stringify(known) === JSON.stringify(item));

describe("packed images", () => {
  const records = [SAME, ATOM, NUMBER, ATOM];
  const messages = [[ATOM, NUMBER], [NUMBER], [ATOM, SAME, ATOM]];
  const messageOrder = [0, 1, -1, -1, 0, -1, 1, 1, 0];

  it.each([
    ["records", createFields(records, [2, 1, 3, 0]), [records], false, IMAGES],
    ["records of several shapes", createTagged(messages, messageOrder), messages, true, IMAGES],
    ["records under two swaps", createFields(records, [2, 1, 3, 0]), [records], false, SWAPS],
    ["messages under two swaps", createTagged(messages, messageOrder), messages, true, SWAPS],
  ])("finds the smallest image of a set of %s", (_title, item, shapes, isTagged, images) => {
    const plan = createSet(item);
    const compareItems = createComparison(RANKS, item.order);
    const compareSets = createComparison(RANKS, plan.order);
    const random = createRandom(7);
    const permuteSet = (set: Plain[], table: Int32Array) => {
      const permuted: Plain[] = set.map((record) => {
        const values = Array.isArray(record) ? record : [];
        const start = isTagged ? 1 : 0;
        const parts = shapes[isTagged ? Number(values[0]) : 0];
        return values.map((value, index) =>
          index >= start && parts[index - start] === ATOM ? table[Number(value)] : value,
        );
      });
      return permuted.sort(compareItems);
    };
    const imagesOfState = createRepresentative(
      { variables: [0, 1], plans: [plan, plan] },
      {
        ranks: RANKS,
        atoms: images,
      },
    );
    const createItems = (largest: number) => {
      const items: Plain[] = [];
      for (let count = random(9); count > 0; count--) {
        const tag = random(shapes.length);
        const values = shapes[tag].map((part) =>
          part === NUMBER
            ? random(largest) - 3
            : random(part === ATOM && images === IMAGES ? 3 : 5),
        );
        const record = isTagged ? [tag, ...values] : values;
        if (!isListed(items, record)) items.push(record);
      }
      return items.sort(compareItems);
    };
    expect(createPackedSet(plan, RANKS, ORBITS)).toBeDefined();
    let parent: Plain[][] = [];
    for (let turn = 0; turn < 3000; turn++) {
      const largest = turn % 10 === 0 ? 5000 : 6;
      if (turn % 5 === 0) {
        parent = [createItems(largest), createItems(largest)];
        imagesOfState.startParent(turn % 15 === 0 ? undefined : parent);
      }
      const state = parent.map((set) => (random(2) === 0 ? set : createItems(largest)));
      let smallest = state;
      for (const table of images) {
        const image = state.map((set) => permuteSet(set, table));
        const comparison = compareSets(image[0], smallest[0]) || compareSets(image[1], smallest[1]);
        if (comparison < 0) smallest = image;
      }
      expect(imagesOfState.represent(state)).toEqual(smallest);
    }
  });

  it("finds the images that arrange the atoms of an orbit the same way", () => {
    const found = createImageOrbits(5, SWAPS);
    expect([...found.orbits]).toEqual([0, 0, 1, 1, -1]);
    expect(found.leaders.map((leaders) => [...leaders])).toEqual([
      [0, 1, 0, 1],
      [0, 0, 2, 2],
    ]);
  });

  it("leaves other sets to the general comparison", () => {
    const nested = createFields([ATOM], [0]);
    nested.items[0] = createSet(createPart(ATOM));
    expect(createPackedSet(createSet(nested), RANKS, ORBITS)).toBeUndefined();
    expect(createPackedSet(createSet(createPart(ATOM)), RANKS, ORBITS)).toBeUndefined();
    const tied = createTagged([[ATOM], [NUMBER]], [0, 0, 0, 0]);
    expect(createPackedSet(createSet(tied), RANKS, ORBITS)).toBeUndefined();
    const wide = createFields(
      Array.from({ length: 8 }, () => NUMBER),
      [0, 1, 2, 3, 4, 5, 6, 7],
    );
    expect(createPackedSet(createSet(wide), RANKS, ORBITS)).toBeUndefined();
  });

  it("leaves out the last variables that aren't read", () => {
    const plans = [ATOM, SAME, ATOM, ATOM].map(createPart);
    const plan = { variables: [3, 0, 2, 1], plans };
    expect(getReadImagePlan(plan, [0, 3])).toEqual({
      variables: [3, 0],
      plans: plans.slice(0, 2),
    });
    expect(getReadImagePlan(plan, [2]).variables).toEqual([3, 0, 2]);
    expect(getReadImagePlan(plan, [5]).variables).toEqual([]);
  });
});
