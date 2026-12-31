import { describe, expect, it } from "vite-plus/test";
import { divideFingerprints, joinRanges, searchParts } from "../../src/fingerprint-gap";

const PAGE_FINGERPRINTS = 1 << 10;
const WIDEST_GAP = 0x7fff_ffff_ffff_ffffn;

const createRandom = (seed: number) => {
  let state = seed | 0;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9;
    return state ^ (state >>> 13);
  };
};

const findNaiveGap = (fingerprints: bigint[]) => {
  const sorted = BigInt64Array.from(fingerprints).sort();
  let narrowest = WIDEST_GAP;
  for (let index = 1; index < sorted.length; index++) {
    const gap = sorted[index] - sorted[index - 1];
    if (sorted[index] < 0n === sorted[index - 1] < 0n && gap < narrowest) narrowest = gap;
  }
  return narrowest;
};

const findGap = (fingerprints: bigint[], threads: number) => {
  const pages: Int32Array[] = [];
  for (let start = 0; start < fingerprints.length; start += PAGE_FINGERPRINTS) {
    const page = new BigInt64Array(PAGE_FINGERPRINTS);
    page.set(fingerprints.slice(start, start + PAGE_FINGERPRINTS));
    pages.push(new Int32Array(page.buffer));
  }
  const shared = divideFingerprints({ pages, size: 2 * fingerprints.length }, threads);
  const ranges = searchParts(shared);
  expect(ranges.map((range) => range.part)).toEqual(
    Array.from({ length: threads }, (_, part) => part),
  );
  expect(searchParts(shared)).toEqual([]);
  return joinRanges(ranges.toReversed());
};

describe("the gap between fingerprints", () => {
  it.each([1, 2, 3, 4, 5, 7, 256])("is the same for %i parts", (threads) => {
    for (let seed = 1; seed <= 12; seed++) {
      const random = createRandom(seed);
      const count = seed % 3 === 0 ? seed : 200 * seed;
      const fingerprints = Array.from({ length: count }, () =>
        BigInt.asIntN(64, (BigInt(random()) << 32n) | BigInt(random() >>> 0)),
      );
      expect(findGap(fingerprints, threads)).toBe(findNaiveGap(fingerprints));
    }
  });

  it.each([
    ["in the middle", [(1n << 62n) - 3n, (1n << 62n) + 2n, 7n, -9n, -(1n << 60n)], 5n],
    ["only across the signs", [-1n, 0n], WIDEST_GAP],
    ["at the far ends", [-(1n << 63n), WIDEST_GAP], WIDEST_GAP],
    ["far apart", [1n, 1n << 62n], (1n << 62n) - 1n],
    ["of a single fingerprint", [5n], WIDEST_GAP],
  ])("joins the parts around a gap %s", (_name, fingerprints, gap) => {
    for (const threads of [1, 2, 4, 256]) {
      expect(findGap(fingerprints, threads)).toBe(gap);
    }
    expect(findNaiveGap(fingerprints)).toBe(gap);
  });
});
