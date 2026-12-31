import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const getSource = (claim: string) => `let items: number[] = [];
let end = 0;
export const add = (item: number) => {
  items = [...items, item];
};
export const move = (next: number) => {
  end = next;
};
export const holds = () => ${claim};
`;

const proveUnproved = async (claim: string) => {
  const spec = await tlaTs.compile({ source: getSource(claim), fileName: "items.ts" });
  const result = await tlaTs.prove({ ...spec, backends: ["smt"], workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations
    .filter((obligation) => obligation.status !== "proved" && obligation.status !== "trivial")
    .map((obligation) => obligation.status);
};

describe("prove reads the bounds of slice as JavaScript does", () => {
  it.each(["items.slice(0, 5).length === 5", "items.slice(0, end).length === 0 || end > 0"])(
    "fails the false claim %s",
    async (claim) => {
      expect(await proveUnproved(claim)).toContain("failed");
    },
  );

  it.each([
    "items.slice(0, 5).length <= 5",
    "items.slice(0, end).length <= items.length",
    "items.slice(-1).length <= 1",
    "items.slice(end).length <= items.length",
    "items.slice(1).length === Math.max(items.length - 1, 0)",
    "items.slice().length === items.length",
  ])("proves %s", async (claim) => {
    expect(await proveUnproved(claim)).toEqual([]);
  });
});
