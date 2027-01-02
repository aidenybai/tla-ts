import { describe, expect, it } from "vite-plus/test";
import { ConversionTable } from "../../src/step-engine/conversion-table";
import { createRecord, createTuple } from "../../src/values";

describe("ConversionTable", () => {
  const input = createTuple([7]);
  const createResult = (index: number) => createRecord([["s", createTuple([index])]]);

  it("reads no more per lookup as entries that differ only in their state pile up", () => {
    const table = new ConversionTable();
    const source: [] = [];
    let reads = 0;
    const createState = (index: number) => {
      const state = createTuple([index]);
      return Object.defineProperty(state, "functionClass", {
        get: () => {
          reads++;
          return "tuple";
        },
      });
    };
    const countReads = (index: number) => {
      reads = 0;
      expect(table.find(source, 1, createState(index), input)).toBeUndefined();
      table.add(createResult(index));
      return reads;
    };
    const readsPerLookup = Array.from({ length: 1000 }, (_value, index) => countReads(index));
    expect(readsPerLookup[999]).toBe(readsPerLookup[99]);
  });

  it("finds the results of equal conversions among others", () => {
    const table = new ConversionTable();
    const source: [] = [];
    const results = Array.from({ length: 2000 }, (_value, index) => {
      const result = createResult(index);
      expect(table.find(source, 1, createTuple([0]), createTuple([index]))).toBeUndefined();
      table.add(result);
      return result;
    });
    for (const [index, result] of results.entries()) {
      expect(table.find(source, 1, createTuple([0]), createTuple([index]))).toBe(result);
      expect(table.find(source, 2, createTuple([0]), createTuple([index]))).toBeUndefined();
      expect(table.find(source, 1, createTuple([1]), createTuple([index]))).toBeUndefined();
    }
  });
});
