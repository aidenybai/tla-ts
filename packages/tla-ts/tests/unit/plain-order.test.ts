import { describe, expect, it } from "vite-plus/test";
import {
  createComparison,
  createPlainFunctions,
  createSetFunctions,
  type PlainOrder,
} from "../../src/plain-order";
import type { Plain } from "../../src/typed-tier-runtime";

const RANKS = Int32Array.of(2, 0, 3, 1);
const NUMBER: PlainOrder = { kind: "number" };
const RANK: PlainOrder = { kind: "rank" };
const RECORD: PlainOrder = {
  kind: "tagged",
  shapes: [
    [{ position: 1, order: RANK }],
    [
      { position: 2, order: NUMBER },
      { position: 1, order: RANK },
    ],
  ],
  shapeOrder: [0, -1, 1, 0],
};
const RECORDS: Plain[] = [1, 3, 0, 2].map((atom): Plain => [0, atom]);
for (const count of [-1, 4]) for (const atom of [1, 3, 0, 2]) RECORDS.push([1, atom, count]);

const functions = createSetFunctions(RANKS, RECORD);

const run = (name: string, ...inputs: Plain[]) => functions.get(name)?.run(...inputs);

const getSubset = (mask: number) =>
  structuredClone(RECORDS.filter((_record, index) => ((mask >>> index) & 1) !== 0));

describe("order of plain values", () => {
  it("follows a type that contains itself", () => {
    const link: PlainOrder = { kind: "link", order: undefined };
    const tree: PlainOrder = { kind: "tuple", items: [NUMBER, link], isNullable: false };
    link.order = { kind: "list", item: tree, isLengthFirst: true };
    const compare = createComparison(RANKS, tree);
    expect(compare([1, [[2, []]]], [1, [[2, []]]])).toBe(0);
    expect(compare([1, [[2, []]]], [1, [[3, []]]])).toBeLessThan(0);
    expect(compare([1, [[2, []]]], [1, []])).toBeGreaterThan(0);
  });

  it("orders atoms by rank and records by shape, then by field", () => {
    for (const [left, first] of RECORDS.entries()) {
      for (const [right, second] of RECORDS.entries()) {
        const comparison = createComparison(RANKS, RECORD)(first, structuredClone(second));
        expect(Math.sign(comparison)).toBe(Math.sign(left - right));
      }
    }
  });

  it("sorts lists of small and large numbers in the same order", () => {
    const list: PlainOrder = { kind: "list", item: NUMBER, isLengthFirst: true };
    const pair: PlainOrder = { kind: "tuple", items: [NUMBER, NUMBER], isNullable: false };
    const wide: PlainOrder = { kind: "tuple", items: Array(4).fill(NUMBER), isNullable: false };
    let seed = 1;
    const pick = (limit: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return (seed >>> 8) % limit;
    };
    for (let round = 0; round < 600; round++) {
      const range = [4, 600, 5000, 2 ** 31][round % 4];
      const order = [list, pair, wide][round % 3];
      const items = Array.from({ length: pick(34) }, (): Plain => {
        const width = order === list ? pick(4) : order === pair ? 2 : 4;
        return Array.from({ length: width }, () => pick(range) - (range >> 1));
      });
      const compare = createComparison(RANKS, order);
      const sorted = items.toSorted(compare);
      const expected = sorted.filter(
        (item, index) => index === 0 || compare(sorted[index - 1], item) !== 0,
      );
      expect(createSetFunctions(RANKS, order).get("normalize")?.run(items)).toEqual(expected);
    }
  });

  it("finds small sets in large ones", () => {
    const pair: PlainOrder = { kind: "tuple", items: [NUMBER, RANK], isNullable: false };
    const compare = createComparison(RANKS, pair);
    const subset = createSetFunctions(RANKS, pair).get("subset");
    const large = Array.from({ length: 60 }, (_value, index): Plain => [index >> 1, index % 2]);
    large.sort(compare);
    const missing: Plain[] = [
      [-1, 0],
      [7, 2],
      [30, 1],
    ];
    expect(subset?.run([], large)).toBe(true);
    for (let first = 0; first < large.length; first++) {
      for (let second = first + 1; second < large.length; second++) {
        const found = structuredClone([large[first], large[second]]);
        expect(subset?.run(found, large)).toBe(true);
        expect(subset?.run(found, large.toSpliced(second, 1))).toBe(false);
        expect(subset?.run(found, large.toSpliced(first, 1))).toBe(false);
      }
      for (const absent of missing) {
        const mixed = [large[first], absent].sort(compare);
        expect(subset?.run(mixed, large)).toBe(false);
      }
    }
  });

  it("stops at nested functions on integers and on model values, unless an earlier part differs", () => {
    const set: PlainOrder = { kind: "list", item: { kind: "mixed" }, isLengthFirst: true };
    const map: PlainOrder = { kind: "map", keys: set, values: set, isMixedKeyed: true };
    const order: PlainOrder = {
      kind: "fields",
      fields: [
        { position: 1, order: map },
        { position: 0, order: NUMBER },
      ],
    };
    const same = createPlainFunctions(RANKS, [{ name: "same0", helper: "same", order }]).same0;
    const table: Plain[] = [[1], [5]];
    const other: Plain[] = [[2 ** 32], [5]];
    expect(same.run([1, table], [1, structuredClone(table)])).toBe(true);
    expect(same.run([1, table], [1, [[1], [6]]])).toBe(false);
    expect(same.run([1, table], [2, other])).toBe(false);
    expect(() => same.run([1, table], [1, other])).toThrow();
  });

  it("orders sets by size, and functions by value alone", () => {
    const set: PlainOrder = { kind: "list", item: NUMBER, isLengthFirst: true };
    const map: PlainOrder = { kind: "map", keys: set, values: set, isMixedKeyed: true };
    expect(createComparison(RANKS, set)([9], [1, 2])).toBeLessThan(0);
    expect(createComparison(RANKS, map)([[1], [5]], [[1], [4]])).toBeGreaterThan(0);
    expect(() => createComparison(RANKS, map)([[2 ** 32], [5]], [[1], [4]])).toThrow();
    expect(createComparison(RANKS, set)([false], [true])).toBeLessThan(0);
    expect(createComparison(RANKS, set)([false, true], [false, true])).toBe(0);
    const masked: PlainOrder = {
      kind: "map",
      keys: { kind: "mask" },
      values: set,
      isMixedKeyed: false,
    };
    expect(createComparison(RANKS, masked)([0b10, [5]], [0b10, [4]])).toBeGreaterThan(0);
    expect(createComparison(RANKS, masked)([0b10, [5]], [0b11, [1, 2]])).toBeLessThan(0);
    const tuple: PlainOrder = { kind: "tuple", items: [NUMBER, RANK], isNullable: true };
    expect(createComparison(RANKS, tuple)(2, [1])).toBeLessThan(0);
    expect(createComparison(RANKS, tuple)([1], 2)).toBeGreaterThan(0);
    expect(createComparison(RANKS, tuple)([1, 0], [1, 1])).toBeGreaterThan(0);
    const pair: PlainOrder = { kind: "tuple", items: [NUMBER, NUMBER], isNullable: false };
    const pairs: PlainOrder = { kind: "list", item: pair, isLengthFirst: true };
    const left: Plain[] = [
      [1, 2],
      [3, 4],
    ];
    expect(
      createComparison(RANKS, pairs)(left, [
        [1, 2],
        [3, 4],
      ]),
    ).toBe(0);
    expect(
      createComparison(RANKS, pairs)(left, [
        [1, 2],
        [3, 5],
      ]),
    ).toBeLessThan(0);
    expect(
      createComparison(RANKS, pairs)(left, [
        [0, 9],
        [3, 5],
      ]),
    ).toBeGreaterThan(0);
  });

  it("combines sets like the operations on their members", () => {
    for (let round = 0; round < 500; round++) {
      const left = (Math.imul(round, 0x9e3779b1) >>> 9) & 4095;
      const right =
        (Math.imul(round, 0x85ebca6b) >>> 11) & (round % 3 === 0 ? 1 << (round % 12) : 4095);
      expect(run("union", getSubset(left), getSubset(right))).toEqual(getSubset(left | right));
      expect(run("intersect", getSubset(left), getSubset(right))).toEqual(getSubset(left & right));
      expect(run("difference", getSubset(left), getSubset(right))).toEqual(
        getSubset(left & ~right),
      );
      expect(run("subset", getSubset(left), getSubset(right))).toBe((left & ~right) === 0);
      const index = round % 12;
      const item = structuredClone(RECORDS[index]);
      expect(run("member", getSubset(left), item)).toBe(((left >>> index) & 1) === 1);
      expect(run("exclude", getSubset(left), item)).toEqual(getSubset(left & ~(1 << index)));
      const mixed = [...getSubset(right).toReversed(), ...getSubset(left)];
      expect(run("normalize", mixed)).toEqual(getSubset(left | right));
    }
  });

  it("sorts more items than it inserts one by one", () => {
    const items = Array.from({ length: 60 }, (_value, index) => RECORDS[(index * 7) % 12]);
    expect(run("normalize", items)).toEqual(RECORDS);
  });

  it("finds the value of a key", () => {
    const map: Plain = [RECORDS, RECORDS.map((_record, index) => index * 10)];
    expect(run("lookup", map, structuredClone(RECORDS[5]))).toBe(50);
    expect(() => run("lookup", [[], []], RECORDS[0])).toThrow();
  });
});
