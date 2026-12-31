import { describe, expect, it } from "vite-plus/test";
import { SuccessorKeys } from "../../src/successor-keys";
import { ATOM_BASE, type Plain } from "../../src/typed-tier-runtime";

const PARENT: Plain[] = [[1, 2, 3], [[0, false], 5], 7];

const createKeys = (parent: Plain[] | undefined, variables = [0, 1, 2]) => {
  const keys = new SuccessorKeys(Int32Array.from(variables));
  keys.start(parent);
  return keys;
};

const find = (keys: SuccessorKeys, state: Plain[]) => {
  const hash = new Int32Array(2);
  return keys.find(state, hash) ? [...hash] : undefined;
};

const add = (keys: SuccessorKeys, state: Plain[], hash: number[]) => {
  expect(find(keys, state)).toBeUndefined();
  keys.add(Int32Array.from(hash));
};

describe("the keys of a state's successors", () => {
  it("finds an equal successor whose arrays are other ones", () => {
    const keys = createKeys(PARENT);
    add(keys, [PARENT[0], [[0, true], 5], 7], [11, 12]);
    expect(find(keys, [PARENT[0], [[0, true], 5], 7])).toEqual([11, 12]);
  });

  it.each<[string, Plain[], Plain[]]>([
    ["the place of an item", [[9, 2, 3], PARENT[1], 7], [[1, 9, 3], PARENT[1], 7]],
    ["the variable", [[1, 2, 3], PARENT[1], 8], [[1, 2, 8], PARENT[1], 7]],
    ["the length", [[1, 2], PARENT[1], 7], [[1, 2, 3, 3], PARENT[1], 7]],
    ["an item taken from the start or the end", [[2, 3], PARENT[1], 7], [[1, 2], PARENT[1], 7]],
    ["a string and a number", [PARENT[0], PARENT[1], ATOM_BASE + 4], [PARENT[0], PARENT[1], 4]],
    ["how items are nested", [PARENT[0], [[0], 1], 7], [PARENT[0], [[0, 1]], 7]],
    ["nothing", PARENT, [PARENT[0], PARENT[1], 6]],
  ])("tells successors apart by %s", (_name, state, other) => {
    const keys = createKeys(PARENT);
    add(keys, state, [1, 2]);
    add(keys, other, [3, 4]);
    expect(find(keys, state)).toEqual([1, 2]);
    expect(find(keys, other)).toEqual([3, 4]);
  });

  it("gives a key again to a successor that differs only in what isn't read", () => {
    const keys = createKeys(PARENT, [0, 1]);
    add(keys, [[1, 5, 3], PARENT[1], 8], [1, 2]);
    expect(find(keys, [[1, 5, 3], PARENT[1], 9])).toEqual([1, 2]);
    expect(find(keys, [[1, 6, 3], PARENT[1], 8])).toBeUndefined();
  });

  it("forgets the successors of the state before", () => {
    const keys = createKeys(PARENT);
    const state: Plain[] = [PARENT[0], PARENT[1], 8];
    add(keys, state, [1, 2]);
    keys.start(PARENT);
    expect(find(keys, state)).toBeUndefined();
  });

  it("finds nothing without a parent", () => {
    const keys = createKeys(undefined);
    add(keys, PARENT, [1, 2]);
    expect(find(keys, PARENT)).toBeUndefined();
  });

  it("keeps to its size with more successors than it has places", () => {
    const keys = createKeys(PARENT);
    for (let value = 100; value < 3000; value++) {
      add(keys, [PARENT[0], PARENT[1], value], [value, -value]);
    }
    expect(find(keys, [PARENT[0], PARENT[1], 100])).toEqual([100, -100]);
    expect(find(keys, [PARENT[0], PARENT[1], 2999])).toBeUndefined();
  });
});
