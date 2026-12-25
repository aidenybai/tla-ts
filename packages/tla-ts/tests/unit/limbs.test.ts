import { describe, expect, it } from "vite-plus/test";
import { joinLimbs, splitLimbs } from "../../src/step-engine/limbs";

describe("splits a BigInt into limbs of 15 bits, lowest first", () => {
  it.each([
    [0n, []],
    [1n, [1]],
    [2n ** 15n - 1n, [32767]],
    [2n ** 15n, [0, 1]],
    [2n ** 30n - 1n, [32767, 32767]],
    [2n ** 30n, [0, 0, 1]],
    [2n ** 45n - 1n, [32767, 32767, 32767]],
    [2n ** 45n, [0, 0, 0, 1]],
    [0x123456789abcdefn, [19951, 4951, 5534, 2330]],
  ])("splits and joins %s", (value, limbs) => {
    expect(splitLimbs(value)).toEqual(limbs);
    expect(joinLimbs(limbs)).toBe(value);
  });

  it("joins what it splits on both sides of every limb boundary up to 100 limbs", () => {
    for (let bits = 15n; bits <= 1500n; bits += 15n) {
      for (const value of [2n ** bits - 1n, 2n ** bits, 2n ** bits + 1n]) {
        const limbs = splitLimbs(value);
        expect(limbs.at(-1)).toBeGreaterThan(0);
        expect(joinLimbs(limbs)).toBe(value);
      }
    }
  });

  it("splits and joins a value of a million bits", () => {
    const value = 3n ** 630_930n;
    expect(joinLimbs(splitLimbs(value))).toBe(value);
  });
});
