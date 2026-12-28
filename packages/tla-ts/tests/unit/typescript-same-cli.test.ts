import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { createSameHarness } from "./same-harness";

describe("tla same", () => {
  const harness = createSameHarness();
  harness.write(
    `interface Item { price: number; count: number }
export const total = (items: Item[]) => { let sum = 0; for (const { price, count } of items) sum += price * count; return sum; };
export const sumPrices = (items: Item[]) => items.reduce((sum, item) => sum + item.count * item.price, 0);
export const shuffled = (items: Item[]) => items.sort();
export const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
export const clampFast = (value: number, low: number, high: number) => (value < low ? low : value > high ? high : value);
export const keep = (item: Item) => item;
export const copy = (item: Item) => ({ ...item });
export const isFree = (price: number) => price === 0;
export const isUnpaid = (price: number) => !(price !== 0);
`,
    "cart.ts",
  );
  mkdirSync(join(harness.directory, "old"));
  harness.write("export const getPrice = (value: number) => value * 2;", "old/price.ts");
  harness.write("export const getPrice = (value: number) => value + value;", "price.ts");

  const runSame = (...args: string[]) => {
    const result = spawnSync(process.execPath, [DIST_CLI, "same", ...args], {
      cwd: harness.directory,
      encoding: "utf8",
    });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };

  it("proves two functions the same and lists what the proof assumes", () => {
    expect(runSame("cart.ts:total", "cart.ts:sumPrices")).toEqual({
      status: 0,
      stdout: `same: total and sumPrices do the same for every input
  Assumed: arrays have no holes, and no argument has a getter or is a proxy.
`,
      stderr: "",
    });
  });

  it("lists no assumption when the proof has none", () => {
    expect(runSame("cart.ts:isFree", "cart.ts:isUnpaid").stdout).toBe(
      "same: isFree and isUnpaid do the same for every input\n",
    );
  });

  it("names the files of functions with one name", () => {
    expect(runSame("old/price.ts:getPrice", "price.ts:getPrice")).toEqual({
      status: 0,
      stdout: "same: old/price.ts:getPrice and price.ts:getPrice do the same for every input\n",
      stderr: "",
    });
  });

  it("shows an input that tells two functions apart", () => {
    const result = runSame("cart.ts:clamp", "cart.ts:clampFast");
    expect(result).toEqual({
      status: 12,
      stdout: `different: clamp and clampFast differ for (0, 1, 0)
  clamp returns 0
  clampFast returns 1
`,
      stderr: "",
    });
  });

  it("says when the values are the same but the objects aren't", () => {
    const result = runSame("cart.ts:keep", "cart.ts:copy");
    expect(result.status).toBe(12);
    expect(result.stdout).toBe(`different: keep and copy differ for ({ price: 0, count: 0 })
  keep returns { price: 0, count: 0 }
  copy returns { price: 0, count: 0 }
  Same values, but in keep the result is the argument item.
`);
  });

  it("exits with 75 for code it doesn't model", () => {
    const result = runSame("cart.ts:total", "cart.ts:shuffled");
    expect(result).toMatchObject({ status: 75, stdout: "" });
    expect(result.stderr).toMatch(
      /^TlaComparisonError: .*cart\.ts:4:\d+ tla-ts can't compare total and shuffled: it doesn't model items\.sort\(\)\n$/,
    );
  });

  it.each([
    [["cart.ts:total", "cart.ts:missing"], "has no top-level function missing"],
    [["cart.ts:total", "missing.ts:total"], "Can't read"],
    [["cart.ts", "cart.ts:total"], "cart.ts isn't a <file>:<function>"],
    [["cart.ts:total"], "Usage: tla same <file>:<function> <file>:<function>"],
  ])("exits with 255 for the wrong call %j", (args, reason) => {
    const result = runSame(...args);
    expect(result).toMatchObject({ status: 255, stdout: "" });
    expect(result.stderr).toContain(reason);
  });
});
