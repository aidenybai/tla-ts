import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const FILL = `let count = 0;
let steps = 0;
export const fill = (limit: number) => {
  let moved = 0;
  while (count < 10 && moved < limit) {
    count += 1;
    moved += 1;
  }
  steps += moved;
};
export const reset = () => {
  count = 0;
};
export const isBounded = () => count <= 10;
export const isCounted = () => steps >= 0;
`;

const STEPPED = `let count = 0;
export const grow = (limit: number) => {
  while (count < limit) count += 2;
};
export const isUnsigned = () => count >= 0;
`;

const SUMMED = `let count = 0;
export const step = () => {
  count = 0;
  let index = 0;
  while (index < 100) {
    count += index;
    index += 1;
  }
};
export const isTotal = () => count === 0 || count === 4950;
`;

const COUNTED = `let count = 0;
export const step = () => {
  count = 0;
  let index = 0;
  while (index < 100) {
    count += 2;
    index += 1;
  }
};
export const isTotal = () => count === 0 || count === 200;
`;

const proveUnproved = async (source: string) => {
  const spec = await tlaTs.compile({ source, fileName: "fill.ts" });
  const result = await tlaTs.prove({ ...spec, workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove proves loops of compiled specs by induction", () => {
  it("proves a loop that an argument and a variable both bound", async () => {
    expect(await proveUnproved(FILL)).toEqual([]);
  });

  it("proves a loop whose last iteration can pass its bound", async () => {
    expect(await proveUnproved(STEPPED)).toEqual([]);
  });

  it("fails only the invariant that such a loop breaks", async () => {
    const unproved = await proveUnproved(STEPPED.replace("count >= 0", "count < 10"));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("isUnsigned'");
  });

  it("proves a loop that starts from nothing that the step reads", async () => {
    expect(await proveUnproved(COUNTED)).toEqual([]);
  });

  it("proves what a loop that runs a known number of times adds up", async () => {
    expect(await proveUnproved(SUMMED)).toEqual([]);
  });

  it("fails only the invariant that such a sum breaks", async () => {
    const unproved = await proveUnproved(SUMMED.replace("index < 100", "index < 99"));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("isTotal'");
  });

  it.each([
    ["counts one too far", "count < 10", "count <= 10", "isBounded'"],
    ["takes one from what it counted", "steps += moved", "steps = moved - 1", "isCounted'"],
  ])(
    "fails only the invariant that a loop that %s breaks",
    async (_name, text, replacement, goal) => {
      const unproved = await proveUnproved(FILL.replace(text, replacement));
      expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
      expect(unproved[0].text).toContain("fill(js_limit)");
      expect(unproved[0].text).toContain(goal);
    },
  );
});
