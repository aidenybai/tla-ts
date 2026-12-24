import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const GUARD = "  if (amount < 0) return;\n";

const ENTRIES = `let entries: number[] = [];
export const push = (amount: number) => {
${GUARD}  for (let index = 0; index < 1; index += 1) if (amount) entries.push(amount);
};
export const isPositive = () => entries.every((entry) => entry >= 0);
`;

const proveUnproved = async (source: string) => {
  const spec = await tlaTs.compile({ source, fileName: "entries.ts" });
  const result = await tlaTs.prove({
    ...spec,
    workers: 4,
    cache: false,
    backends: [{ name: "smt", timeLimitMs: 10_000 }, "zenon", "isabelle"],
  });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove proves pushes that run only through JS.tla's interpreter", () => {
  it("proves a loop that pushes to an array of any length", async () => {
    expect(await proveUnproved(ENTRIES)).toEqual([]);
  });

  it("fails only the invariant that a push without its guard breaks", async () => {
    const unproved = await proveUnproved(ENTRIES.replace(GUARD, ""));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("push(js_amount)");
    expect(unproved[0].text).toContain("PROVE  JsHolds_isPositive(");
  });
});
