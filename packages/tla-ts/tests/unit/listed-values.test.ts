import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { UNEXPECTED_EXCEPTION } from "../../src/errors";
import {
  CONSTRUCTED,
  createListedValues,
  type ListedValues,
} from "../../src/typescript/spec/listed-values";

const DEPTH = 9;

const store = createListedValues();

const getNested = (innermost: ListedValues) => {
  let values = innermost;
  for (let depth = 0; depth < DEPTH; depth++) {
    values = store.getUnion([
      store.getSequence([values, values]),
      store.getSequence([values, values, values]),
    ]);
  }
  return values;
};

describe("compares nested unions whose members share types without walking each path", () => {
  const letters = store.getPrimitives(['"a"']);

  it("finds the one TLA+ value of an array and a record at the innermost level", () => {
    const arrays = getNested(store.getSequence([letters]));
    expect(
      store.areAmbiguous([arrays, getNested(store.getTable(store.getPrimitives(["1"]), letters))]),
    ).toBe(true);
    expect(store.areAmbiguous([arrays, getNested(store.getSequence([letters]))])).toBe(false);
    expect(
      store.areAmbiguous([arrays, getNested(store.getTable(store.getPrimitives(["2"]), letters))]),
    ).toBe(false);
  });

  it("finds values that TLC can't compare at the innermost level", () => {
    const strings = getNested(letters);
    expect(store.areComparable([strings, getNested(store.getPrimitives(['"b"', "Null"]))])).toBe(
      true,
    );
    expect(store.areComparable([strings, getNested(store.getPrimitives(["1"]))])).toBe(false);
  });
});

it("finds values that TLC can't compare inside one member of a union", () => {
  const other = store.getTable(store.getPrimitives(['"b"']), store.getPrimitives(["1"]));
  const mixed = store.getTable(
    store.getPrimitives(['"a"']),
    store.getUnion([store.getPrimitives(["1"]), store.getPrimitives(['"a"'])]),
  );
  const numbers = store.getTable(store.getPrimitives(['"a"']), store.getPrimitives(["1", "2"]));
  expect(store.areComparable([mixed, other])).toBe(false);
  expect(store.areComparable([numbers, other])).toBe(true);
});

it("finds the one TLA+ value of a record and an array that can leave out its second element", () => {
  const letters = store.getPrimitives(['"a"']);
  const record = store.getTable(store.getPrimitives(["1"]), letters);
  expect(store.areAmbiguous([store.getSequence([letters, letters], 0), record])).toBe(true);
  expect(store.areAmbiguous([store.getSequence([letters, letters]), record])).toBe(false);
});

it("adds null to an object with a numeric and a named key", () => {
  const values = store.getTable(store.getPrimitives(["1", '"a"']), store.getPrimitives(["1"]));
  expect(store.areComparable([store.getPrimitives(["Null"]), values])).toBe(true);
});

it("finds literals that TLC can't compare in one member", () => {
  expect(store.areComparable([store.getPrimitives(['"a"', "1"])])).toBe(false);
  expect(store.areComparable([store.getPrimitives(['"a"', '"b"', "Null"])])).toBe(true);
});

it("finds null beside a set only inside two members, where TLC looks for it in SUBSET", () => {
  const nulls = store.getPrimitives(["Null"]);
  const sets = store.getSet(store.getPrimitives(["1"]));
  expect(store.areComparable([nulls, sets])).toBe(true);
  expect(
    store.areComparable([
      store.getTable(store.getPrimitives(['"a"']), store.getUnion([nulls, sets])),
    ]),
  ).toBe(true);
  expect(
    store.areComparable([
      store.getTable(store.getPrimitives(['"a"']), nulls),
      store.getTable(store.getPrimitives(['"a"']), sets),
    ]),
  ).toBe(false);
});

it("compares a Map's values with the fields that its keys name", () => {
  const map = store.getMap(store.getPrimitives(['"a"']), store.getPrimitives(["1"]));
  const texts = store.getPrimitives(['"a"']);
  expect(store.areComparable([map, store.getTable(store.getPrimitives(['"a"']), texts)])).toBe(
    false,
  );
  expect(store.areComparable([map, store.getTable(store.getPrimitives(['"b"']), texts)])).toBe(
    true,
  );
});

it("finds one JavaScript value for each value that a constructor makes", () => {
  expect(store.areAmbiguous([CONSTRUCTED, CONSTRUCTED])).toBe(false);
});

describe("refuses the sets of a Set whose own elements mix a number, a boolean, sets and tuples", () => {
  it("as values that TLC can't compare", () => {
    const first = store.getPrimitives(['"b"', "Undefined"]);
    const nulls = store.getSet(store.getPrimitives(["Null"]));
    const elements = store.getUnion([
      store.getPrimitives(["2"]),
      store.getPrimitives(["Undefined", "Null"]),
      store.getPrimitives(["TRUE"]),
      nulls,
      store.getSequence([first, store.getPrimitives(["2"])], 1),
    ]);
    expect(store.areComparable([store.getSet(elements), nulls])).toBe(false);
  });

  it("where TLC stops when it fingerprints them", async () => {
    const result = await check({
      source: String.raw`---- MODULE Million ----
EXTENDS Sequences
CONSTANTS Null, Undefined
VARIABLE seen
Elements == ({2} \cup {Undefined, Null} \cup {TRUE}) \cup (SUBSET {Null}) \cup ({<<first>> : first \in {"b", Undefined}} \cup {<<first, 2>> : first \in {"b", Undefined}})
Init == seen = Null
Next == \E value \in (SUBSET Elements) \cup (SUBSET {Null}) : seen' = value
====`,
      config: "CONSTANTS Null = Null Undefined = Undefined\nINIT Init\nNEXT Next",
    });
    expect([result.status, result.failure?.message]).toEqual([
      "error",
      `${UNEXPECTED_EXCEPTION}Attempted to check equality of integer 2 with non-integer:\nTRUE`,
    ]);
  });
});
