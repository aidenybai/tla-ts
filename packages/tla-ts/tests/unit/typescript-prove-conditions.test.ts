import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const CLEAR = `let count = 0;
export const add = () => {
  if (!count) count = 1;
};
export const clear = () => {
  if (count) count = 0;
};
export const isSmall = () => count < 2;
`;

const proveUnproved = async (source: string) => {
  const spec = await tlaTs.compile({ source, fileName: "clear.ts" });
  const result = await tlaTs.prove({ ...spec, workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove proves conditions that aren't booleans", () => {
  it("proves both branches of a number that stands for whether it is 0", async () => {
    expect(await proveUnproved(CLEAR)).toEqual([]);
  });

  it("fails only the invariant that such a branch breaks", async () => {
    const unproved = await proveUnproved(CLEAR.replace("count = 1", "count = 2"));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("isSmall'");
  });
});
