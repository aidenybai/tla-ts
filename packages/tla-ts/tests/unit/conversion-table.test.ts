import { describe, expect, it } from "vite-plus/test";
import type { State } from "../../src/evaluate";
import { ConversionTable } from "../../src/step-engine/conversion-table";
import { createRecord } from "../../src/values";

const createSource = (): State => new Map();

const START = createRecord([["size", 0]]);

const addConversion = (table: ConversionTable, source: State, converter: number, input: number) => {
  expect(table.find(source, converter, START, input)).toBeUndefined();
  table.add(createRecord([["s", createRecord([["size", input + 1]])]]));
};

describe("the conversions of one expansion", () => {
  it("holds a converter once it adds a result", () => {
    const table = new ConversionTable(3);
    const source = createSource();
    expect(table.holds(source, 1)).toBe(false);
    addConversion(table, source, 1, 5);
    expect(table.holds(source, 1)).toBe(true);
    expect(table.holds(source, 2)).toBe(false);
    expect(table.find(source, 1, START, 5)).toBeDefined();
  });

  it("holds no converter of an earlier expansion", () => {
    const table = new ConversionTable(3);
    addConversion(table, createSource(), 1, 5);
    const later = createSource();
    expect(table.holds(later, 1)).toBe(false);
    expect(table.find(later, 1, START, 5)).toBeUndefined();
  });

  it("holds only the converter that adds the first result after it fills up", () => {
    const table = new ConversionTable(3);
    const source = createSource();
    for (let input = 0; input < 16_384; input++) addConversion(table, source, 1, input);
    expect(table.holds(source, 1)).toBe(true);
    addConversion(table, source, 2, 0);
    expect(table.holds(source, 1)).toBe(false);
    expect(table.holds(source, 2)).toBe(true);
  });
});
