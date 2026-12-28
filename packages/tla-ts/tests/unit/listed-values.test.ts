import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { UNEXPECTED_EXCEPTION } from "../../src/errors";
import {
  areAmbiguous,
  areComparable,
  CONSTRUCTED,
  getPrimitives,
  getSequence,
  getTable,
  getUnionValues,
  type ListedValues,
} from "../../src/typescript/spec/listed-values";

const DEPTH = 9;

const getNested = (innermost: ListedValues) => {
  let values = innermost;
  for (let depth = 0; depth < DEPTH; depth++) {
    values = getUnionValues([getSequence([values, values]), getSequence([values, values, values])]);
  }
  return values;
};

describe("compares nested unions whose members share types without walking each path", () => {
  const letters = getPrimitives(['"a"']);

  it("finds the one TLA+ value of an array and a record at the innermost level", () => {
    const arrays = getNested(getSequence([letters]));
    expect(areAmbiguous([arrays, getNested(getTable(["1"], letters))])).toBe(true);
    expect(areAmbiguous([arrays, getNested(getSequence([letters]))])).toBe(false);
    expect(areAmbiguous([arrays, getNested(getTable(["2"], letters))])).toBe(false);
  });

  it("finds values that TLC can't compare at the innermost level", () => {
    const strings = getNested(letters);
    expect(areComparable([strings, getNested(getPrimitives(['"b"', "Null"]))])).toBe(true);
    expect(areComparable([strings, getNested(getPrimitives(["1"]))])).toBe(false);
  });
});

it("finds values that TLC can't compare inside one member of a union", () => {
  const other = getTable(['"b"'], getPrimitives(["1"]));
  const mixed = getTable(['"a"'], getUnionValues([getPrimitives(["1"]), getPrimitives(['"a"'])]));
  const numbers = getTable(['"a"'], getPrimitives(["1", "2"]));
  expect(areComparable([mixed, other])).toBe(false);
  expect(areComparable([numbers, other])).toBe(true);
});

it("adds null to an object with a numeric and a named key", () => {
  const values = getTable(["1", '"a"'], getPrimitives(["1"]));
  expect(areComparable([getPrimitives(["Null"]), values])).toBe(true);
});

it("finds literals that TLC can't compare in one member", () => {
  expect(areComparable([getPrimitives(['"a"', "1"])])).toBe(false);
  expect(areComparable([getPrimitives(['"a"', '"b"', "Null"])])).toBe(true);
});

it("finds null beside a set only inside two members, where TLC looks for it in SUBSET", () => {
  const nulls = getPrimitives(["Null"]);
  const sets: ListedValues = { kind: "set", element: getPrimitives(["1"]) };
  expect(areComparable([nulls, sets])).toBe(true);
  expect(areComparable([getTable(['"a"'], getUnionValues([nulls, sets]))])).toBe(true);
  expect(areComparable([getTable(['"a"'], nulls), getTable(['"a"'], sets)])).toBe(false);
});

it("compares a Map's values with the fields that its keys name", () => {
  const map: ListedValues = {
    kind: "map",
    key: getPrimitives(['"a"']),
    value: getPrimitives(["1"]),
  };
  const texts = getPrimitives(['"a"']);
  expect(areComparable([map, getTable(['"a"'], texts)])).toBe(false);
  expect(areComparable([map, getTable(['"b"'], texts)])).toBe(true);
});

it("finds one JavaScript value for each value that a constructor makes", () => {
  expect(areAmbiguous([CONSTRUCTED, CONSTRUCTED])).toBe(false);
});

describe("refuses the sets of a Set whose own elements mix a number, a boolean, sets and tuples", () => {
  it("as values that TLC can't compare", () => {
    const first = getPrimitives(['"b"', "Undefined"]);
    const nulls: ListedValues = { kind: "set", element: getPrimitives(["Null"]) };
    const elements = getUnionValues([
      getPrimitives(["2"]),
      getPrimitives(["Undefined", "Null"]),
      getPrimitives(["TRUE"]),
      nulls,
      getSequence([first, getPrimitives(["2"])], 1),
    ]);
    expect(areComparable([{ kind: "set", element: elements }, nulls])).toBe(false);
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
