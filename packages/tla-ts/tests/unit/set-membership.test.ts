import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { combineSets } from "../../src/set-operations";
import {
  compareValues,
  createRecord,
  createSet,
  createTuple,
  isElementOf,
  isTupleElementOf,
  normalizeShallowly,
  toFiniteSet,
  type MixedSetValue,
  type Value,
} from "../../src/values";

const countSharedReads = (memberCount: number) => {
  const shared = createTuple([createTuple([1])]);
  const range = shared.range;
  let reads = 0;
  Object.defineProperty(shared, "range", {
    get: () => {
      reads++;
      return range;
    },
  });
  const createState = (id: number) =>
    createRecord([
      ["heap", shared],
      ["id", id],
    ]);
  const set: MixedSetValue = {
    kind: "MixedSet",
    elements: Array.from({ length: memberCount }, (_value, index) => createState(index)),
  };
  expect(isElementOf(createState(memberCount), set)).toBe(false);
  return reads;
};

describe("membership in an unsorted set literal", () => {
  it("walks a part that every member shares as often for 50 members as for 5", () => {
    expect(countSharedReads(50)).toBe(countSharedReads(5));
  });

  it.each([
    [
      '<<F>> \\in {<<{1}>>, <<"a">>}',
      'Attempted to check equality of string "a" with non-string:\n{1, 2}',
    ],
    [
      "UNION {{<<{1}>>}, {<<{2}>>, <<[k \\in {} |-> 0]>>}, {<<F>>}}",
      "Attempted to check equality of the set {1} with the value:\n<<>>",
    ],
  ])(
    "makes each member the receiver of a failing comparison, as TLC's ValueVec#search does: %s",
    async (expression, message) => {
      const printed: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ LET F == {t \\in 1..2 : PrintT(<<"p", t>>)} IN PrintT(${expression})\n====`,
        config: "INIT Init\nNEXT Next",
        onPrint: (text) => printed.push(text),
      });
      expect(result.failure?.message).toContain(message);
      expect(printed).toEqual(['<<"p", 1>>', '<<"p", 2>>']);
    },
  );
});

describe("a lazy set compared with a model value", () => {
  it.each([
    ["[f : {Pair(2, 1)}]", "m \\in {S}", "{[f |-> [b |-> 2, a |-> 1]]}"],
    ["[f : {Pair(2, 1)}]", "{m} \\in {{S}, {1..2}}", "{[f |-> [b |-> 2, a |-> 1]]}"],
    ["[f : {Pair(2, 1)}]", "[g |-> m] \\in {[g |-> S]}", "{[f |-> [b |-> 2, a |-> 1]]}"],
    ["[f : {Pair(2, 1)}]", "S = m", "{[f |-> [b |-> 2, a |-> 1]]}"],
    ["[f : {Pair(2, 1)}]", "{m} = {S}", "{[f |-> [a |-> 1, b |-> 2]]}"],
    ["{Pair(2, 1)} \\X {1}", "m \\in {S, 3}", "{<<[b |-> 2, a |-> 1], 1>>}"],
    ["[{1} -> {Pair(2, 1)}]", "m \\in {S, 3}", "{<<[b |-> 2, a |-> 1]>>}"],
    ["SUBSET {Pair(2, 1)}", "m \\in {S, 3}", "{{}, {[b |-> 2, a |-> 1]}}"],
  ])(
    "keeps the order that TLC's convertAndCache gives the records of %s after %s",
    async (set, comparison, text) => {
      const printed: string[] = [];
      await check({
        source: `---- MODULE M ----\nEXTENDS TLC, Integers\nCONSTANT m\nVARIABLE x\nPair(b, a) == [a |-> a, b |-> b]\nInit == x = 0\nNext == x' = x /\\ LET S == ${set} IN PrintT(${comparison}) /\\ PrintT(ToString(S))\n====`,
        config: "CONSTANT m = m\nINIT Init\nNEXT Next",
        onPrint: (line) => printed.push(line),
      });
      expect(printed).toEqual(["FALSE", JSON.stringify(text)]);
    },
  );
});

describe("a union under -coverage", () => {
  const countReads = (createOther: (watched: Value) => Value[]) => {
    const watched = createTuple([createTuple([1])]);
    const range = watched.range;
    const left = createSet([watched]);
    const right = createSet(createOther(watched));
    let reads = 0;
    Object.defineProperty(watched, "range", {
      get: () => {
        reads++;
        return range;
      },
    });
    const isMember = (element: Value, set: Value) =>
      toFiniteSet(set).elements.some((member) => compareValues(member, element) === 0);
    expect(combineSets("\\cup", left, right, isMember, undefined)).toMatchObject({ kind: "Set" });
    expect(combineSets("\\cup", right, left, isMember, undefined)).toMatchObject({ kind: "Set" });
    return reads;
  };

  it("doesn't read inside the only element", () => {
    expect(countReads(() => [])).toBe(0);
  });

  it("reads inside an element that it compares with another", () => {
    expect(countReads(() => [createTuple([createTuple([2])])])).toBeGreaterThan(0);
  });
});

describe("membership of a tuple that isn't built", () => {
  const PARTS: Value[] = [
    0,
    1,
    2,
    "a",
    "b",
    true,
    createTuple([]),
    createTuple([1]),
    createTuple([0, 1]),
    createSet([1, 2]),
    createRecord([["a", 1]]),
  ];
  const NUMBERS = PARTS.slice(0, 3);
  const getTuples = (parts: Value[]) => [
    [],
    ...parts.map((part) => [part]),
    ...parts.flatMap((left) => parts.map((right) => [left, right])),
  ];
  const getAnswer = (isMember: () => boolean) => {
    try {
      return isMember();
    } catch (error) {
      return error instanceof Error ? error.message : "unknown";
    }
  };

  const createSorted = (members: Value[]) => {
    const set = createSet(members);
    normalizeShallowly(set);
    return set;
  };

  it.each([
    ["no members", []],
    ["pairs of numbers", getTuples(NUMBERS).filter((items) => items.length === 2)],
    ["tuples of several lengths", getTuples(NUMBERS).filter((_item, index) => index % 3 !== 1)],
    [
      "pairs of a string and a tuple",
      [
        ["a", createTuple([1])],
        ["b", createTuple([0, 1])],
      ],
    ],
    ["pairs of a set and a record", [[createSet([1, 2]), createRecord([["a", 1]])]]],
  ])("answers or fails as for the built tuple in a set of %s", (_name, members) => {
    const set = createSorted(members.map((items) => createTuple(items)));
    for (const items of getTuples(PARTS)) {
      const expected = getAnswer(() => isElementOf(createTuple(items), set));
      expect(
        getAnswer(() => isTupleElementOf(items, set)),
        JSON.stringify(items),
      ).toBe(expected);
    }
    for (const items of members) expect(isTupleElementOf(items, set)).toBe(true);
  });

  it("answers or fails as for the built tuple in a set of other values", () => {
    const others: Value[][] = [
      [1, 2],
      ["a"],
      [createRecord([["a", 1]])],
      [createSet([createTuple([1])])],
    ];
    for (const set of [...others.map(createSorted), createSet([createTuple([1, 2])])]) {
      for (const items of getTuples(PARTS)) {
        const expected = getAnswer(() => isElementOf(createTuple(items), set));
        expect(
          getAnswer(() => isTupleElementOf(items, set)),
          JSON.stringify(items),
        ).toBe(expected);
      }
    }
  });
});
