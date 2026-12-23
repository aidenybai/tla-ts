import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const RUN = `interface Effect {
  status: "succeed" | "fail";
  value: number;
}
let total = 0;
export const run = (effect: Effect) => {
  if (!effect.value) return;
  if (effect.status === "succeed" && effect.value > 0) total += effect.value;
};
export const isUnsigned = () => total >= 0;
`;

const ALL = `interface Effect {
  status: "succeed" | "fail";
  value: number;
}
let results: number[] = [];
export const all = (effects: [Effect, Effect]) => {
  const values: number[] = [];
  for (const effect of effects) {
    if (effect.status !== "succeed" || !effect.value) return;
    values.push(Math.abs(effect.value));
  }
  results = values;
};
export const isUnsigned = () => results.every((value) => value >= 0);
`;

const proveUnproved = async (source: string) => {
  const spec = await tlaTs.compile({ source, fileName: "effects.ts" });
  const result = await tlaTs.prove({ ...spec, workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove proves actions whose parameters are objects and tuples", () => {
  it("proves an action that reads the fields of an object", async () => {
    expect(await proveUnproved(RUN)).toEqual([]);
  });

  it("fails only the invariant that a missing check on a field breaks", async () => {
    const unproved = await proveUnproved(RUN.replace(" && effect.value > 0", ""));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("isUnsigned'");
  });

  it("proves an action that loops over a tuple of objects", async () => {
    expect(await proveUnproved(ALL)).toEqual([]);
  });

  it("fails only the invariant that a number it copies from the tuple breaks", async () => {
    const unproved = await proveUnproved(ALL.replace("Math.abs(effect.value)", "effect.value"));
    expect(unproved.map((obligation) => obligation.status)).toEqual(["failed"]);
    expect(unproved[0].text).toContain("isUnsigned'");
  });
});
