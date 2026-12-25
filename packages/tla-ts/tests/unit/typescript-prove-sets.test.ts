import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const GUARDED = "value < 0 ? -value : value";

const SEEN = `let seen: Set<number> = new Set();
export const record = (value: number) => {
  if (value) seen.add(${GUARDED});
};
export const isUnsigned = () => !seen.has(-1);
`;

const proveUnproved = async (source: string) => {
  const spec = await tlaTs.compile({ source, fileName: "seen.ts" });
  const result = await tlaTs.prove({ ...spec, workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove looks numbers up in a Set of any size", () => {
  it("proves that a Set never holds a number that no step adds", async () => {
    expect(await proveUnproved(SEEN)).toEqual([]);
  });

  it("fails only the invariant that adding every number breaks", async () => {
    const unproved = await proveUnproved(SEEN.replace(GUARDED, "value"));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("isUnsigned'");
  });
});
