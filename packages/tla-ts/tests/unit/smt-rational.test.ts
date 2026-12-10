import { describe, expect, it } from "vite-plus/test";
import { getLcm } from "../../src/prover/smt/solver/rational";

describe("getLcm", () => {
  it.each([
    [4n, 6n, 12n],
    [6n, 3n, 6n],
    [3n, 6n, 6n],
    [0n, 0n, 0n],
    [0n, 5n, 0n],
    [5n, 0n, 0n],
    [-2n, 3n, -6n],
    [1n, -3n, -3n],
    [-3n, 1n, -3n],
    [-4n, -4n, -4n],
  ])("gives lcm(%s, %s) = %s, as Z3's mpz_manager::lcm does", (first, second, lcm) => {
    expect(getLcm(first, second)).toBe(lcm);
  });
});
