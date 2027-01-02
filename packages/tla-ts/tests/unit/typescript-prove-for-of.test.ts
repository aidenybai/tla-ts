import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const GUARD = "if (amount >= 0) ";

const CREDIT = `let credit = 0;
export const setCredit = (amounts: number[]) => {
  for (const amount of amounts) ${GUARD}credit = amount;
};
export const isCredit = () => credit >= 0;
`;

const SAVED_CREDIT = `let credit = 0;
let last = 0;
export const setCredit = (amounts: number[]) => {
  last = credit;
  for (const amount of amounts) ${GUARD}credit = amount;
};
export const isCredit = () => credit >= 0;
export const isLast = () => last >= 0;
`;

const proveUnproved = async (source: string) => {
  const spec = await tlaTs.compile({ source, fileName: "credit.ts" });
  const result = await tlaTs.prove({ ...spec, workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove proves for-of loops over an array that an action takes", () => {
  it("proves an invariant that every iteration keeps", async () => {
    expect(await proveUnproved(CREDIT)).toEqual([]);
  });

  it("fails only the invariant that an iteration without its guard breaks", async () => {
    const unproved = await proveUnproved(CREDIT.replace(GUARD, ""));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("JsHolds_isCredit");
  });

  it("proves a loop after the action overwrites a part of the state", async () => {
    expect(await proveUnproved(SAVED_CREDIT)).toEqual([]);
  });

  it("fails only the invariant that the overwritten part breaks", async () => {
    const unproved = await proveUnproved(SAVED_CREDIT.replace("last = credit", "last = -1"));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("JsHolds_isLast");
  });
});
