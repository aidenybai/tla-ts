import { describe, expect, it } from "vite-plus/test";
import { compareValues, type Value } from "../../src/values";

const createFunctionSet = (low: number, high: number, range: number) =>
  ({
    kind: "FunctionSet",
    domain: { kind: "Interval", low, high },
    range: { kind: "Interval", low: 0, high: range - 1 },
    hasFilter: false,
    cost: undefined,
  }) satisfies Value;

describe("the order of sets of functions", () => {
  it("comes from their sizes, without listing the functions", () => {
    const small = createFunctionSet(0, 3, 3);
    const large = createFunctionSet(0, 7, 3);
    expect([compareValues(small, large), compareValues(large, small)]).toEqual([
      3 ** 4 - 3 ** 8,
      3 ** 8 - 3 ** 4,
    ]);
    expect([small, large].map((set) => "enumerated" in set)).toEqual([false, false]);
  });

  it("comes from their functions where the sizes are equal", () => {
    expect(compareValues(createFunctionSet(0, 1, 2), createFunctionSet(1, 2, 2))).toBeLessThan(0);
    expect(compareValues(createFunctionSet(1, 2, 2), createFunctionSet(0, 1, 2))).toBeGreaterThan(
      0,
    );
  });

  it("fails for a set with more functions than TLC lists", () => {
    expect(() => compareValues(createFunctionSet(1, 2, 2), createFunctionSet(1, 30, 2))).toThrow(
      "Attempted to construct a set with too many elements (>1000000).",
    );
  });
});
