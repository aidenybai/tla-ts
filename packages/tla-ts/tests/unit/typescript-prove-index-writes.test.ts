import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const proveUnproved = async (write: string, size: number) => {
  const source = `let size = ${size};
export const step = (index: number, value: number) => {
  const items = [0, 0];
  const sizes: Record<string, number> = { a: 1 };
  ${write};
  size = "b" in sizes ? 0 : items.length;
};
export const holds = () => size === ${size};
`;
  const spec = await tlaTs.compile({ source, fileName: "items.ts" });
  const result = await tlaTs.prove({ ...spec, backends: ["smt"], workers: 4, cache: false });
  expect(result.missingProofCount + result.omittedProofCount).toBe(0);
  return result.obligations.filter(
    (obligation) => obligation.status !== "proved" && obligation.status !== "trivial",
  );
};

describe("prove writes an element or a key as JavaScript does", () => {
  it.each([
    ["items[items.length] = value", 3],
    ["items[5] = value", 6],
    ["items[1] = value", 2],
    ["items[-1] = value", 2],
    ["if (index < items.length) items[index] = value", 2],
    ["if (index >= 0 && index < items.length) items[index] += value", 2],
    ["sizes.b = value", 0],
    ["sizes.a = value", 2],
  ])("proves the size after %s", async (write, size) => {
    expect(await proveUnproved(write, size)).toEqual([]);
  });
});
