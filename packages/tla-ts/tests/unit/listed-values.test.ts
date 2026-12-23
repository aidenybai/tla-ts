import { describe, expect, it } from "vite-plus/test";
import {
  areAmbiguous,
  areComparable,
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
