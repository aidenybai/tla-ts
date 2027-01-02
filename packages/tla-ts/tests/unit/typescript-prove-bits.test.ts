import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");

const tlaTs: typeof import("../../src") = await import(DIST);

const PAIRS: [string, string, string][] = [
  ["| 0", "(value | 0) >= -2147483648 && (value | 0) <= 2147483647", "(value | 0) === value"],
  [
    "| 0 at the edges",
    "value < -2147483648 || value > 2147483647 || (value | 0) === value",
    "value < -2147483648 || value > 2147483648 || (value | 0) === value",
  ],
  [
    "| of a bit",
    "(value | 4) === (value | 0) + 4 - (value & 4)",
    "(value | 4) === (value | 0) + 4",
  ],
  ["| of a negative number", "(value | -8) === (value & 7) - 8", "(value | -8) === value - 8"],
  ["& of a bit", "(value & 4) === 0 || (value & 4) === 4", "(value & 4) === 0"],
  [
    "& of a negative number",
    "(value & -4) + (value & 3) === (value | 0)",
    "(value & -4) + (value & 3) === value",
  ],
  [
    "^ of a bit",
    "(value ^ 4) === (value | 0) + 4 - 2 * (value & 4)",
    "(value ^ 4) === (value | 0) + 4",
  ],
  ["~", "~value === -(value | 0) - 1", "~value === -value - 1"],
  ["<<", "(value << 2) % 4 === 0", "(value << 2) === value * 4"],
  ["<< by 33", "(value << 33) === (value << 1)", "(value << 32) === 0"],
  [
    ">>",
    "(value >> 1) === Math.floor((value | 0) / 2)",
    "(value >> 1) === Math.trunc((value | 0) / 2)",
  ],
  [">>>", "(value >>> 1) >= 0 && (value >>> 1) <= 2147483647", "(value >>> 1) === (value >> 1)"],
  [">>> 0", "((value >>> 0) | 0) === (value | 0)", "(value >>> 0) === (value | 0)"],
  [
    "a quotient",
    "value < 0 || value > 1000 || ((value / 2) | 0) === Math.floor(value / 2)",
    "value < -1000 || value > 1000 || ((value / 2) | 0) === Math.floor(value / 2)",
  ],
  [
    "& of a quotient",
    "value < 0 || value > 1000 || ((value / 2) & 1) === Math.floor(value / 2) % 2",
    "value > 1000 || ((value / 2) & 1) === (Math.floor(value / 2) & 1)",
  ],
];

const proveClaim = async (claim: string) => {
  const spec = await tlaTs.compile({
    source: `import { TLA } from "tla";\nTLA.forall((value: number) => ${claim});\n`,
    fileName: "bits.tla.ts",
  });
  const result = await tlaTs.prove({ ...spec, workers: 4, cache: false });
  return result.obligations.map((obligation) => obligation.status);
};

describe("prove proves bitwise operators on any integer", () => {
  it.each(PAIRS)("proves a true claim about %s", async (_name, claim) => {
    expect(await proveClaim(claim)).toEqual(["proved"]);
  });

  it.each(PAIRS)("doesn't prove a false claim about %s", async (_name, _claim, wrong) => {
    expect(await proveClaim(wrong)).toEqual(["failed"]);
  });
});
