import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const proveUnproved = async (write: string, claim: string) => {
  const source = `let items = [0, 0];
export const set = (index: number, value: number) => {
  ${write};
};
export const holds = () => ${claim};
`;
  const spec = await tlaTs.compile({ source, fileName: "items.ts" });
  const result = await tlaTs.prove({ ...spec, backends: ["smt"], workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations
    .filter((obligation) => obligation.status !== "proved" && obligation.status !== "trivial")
    .map((obligation) => obligation.status);
};

describe("prove writes an element of an array as JavaScript does", () => {
  it.each([
    ["items[items.length] = value", "items.length === 2"],
    ["items[index] = value", "items.length === 2"],
  ])("fails the false claim that after %s, %s", async (write, claim) => {
    expect(await proveUnproved(write, claim)).toContain("failed");
  });

  it.each([
    ["items[items.length] = value", "items.length >= 2"],
    ["items[-1] = value", "items.length === 2"],
    ["if (index < items.length) items[index] = value", "items.length === 2"],
    ["if (index >= 0 && index < items.length) items[index] += value", "items.length === 2"],
  ])("proves that after %s, %s", async (write, claim) => {
    expect(await proveUnproved(write, claim)).toEqual([]);
  });

  const getRecordWrite = (value: string) => `const sizes: Record<string, number> = { a: 1 };
  sizes.b = value;
  items = "b" in sizes ? [0, ${value}] : []`;

  it("fails the false claim that a new key isn't in the record", async () => {
    expect(await proveUnproved(getRecordWrite("0"), "items.length === 0")).toContain("failed");
  });

  it("proves that a new key is in the record", async () => {
    expect(await proveUnproved(getRecordWrite("0"), "items.length === 2")).toEqual([]);
  });
});
