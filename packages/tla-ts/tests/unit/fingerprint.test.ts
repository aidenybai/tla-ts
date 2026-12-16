import { describe, expect, it } from "vite-plus/test";
import { getObligations } from "../../src/obligations";
import { getFingerprint } from "../../src/prover/prep/fingerprint";

const getFingerprints = (theorems: string[]) =>
  getObligations(
    [
      {
        file: "M.tla",
        source: ["---- MODULE M ----", "EXTENDS Naturals", ...theorems, "===="].join("\n"),
      },
    ],
    () => undefined,
  )[0].obligations.map((obligation) => getFingerprint(obligation.sequent).key);

describe("fingerprints match tlapm's fp_sequent", () => {
  it.each([
    ["P", "Q"],
    ["~Q", "~P"],
    ["Id(TRUE)", "Id(FALSE)"],
    ["Id(FALSE) = FALSE", "Id(TRUE) = FALSE"],
    ["TRUE \\in {P}", "TRUE \\in {}"],
  ])("keeps the values of definitions with pragmas in %s and %s", (valid, invalid) => {
    const fingerprints = getFingerprints([
      'P == TRUE (*{ by (prover:"zenon") }*)',
      'Q == FALSE (*{ by (prover:"zenon") }*)',
      'Id(x) == x (*{ by (prover:"zenon") }*)',
      `THEOREM ${valid} OBVIOUS`,
      `THEOREM ${invalid} OBVIOUS`,
    ]);
    expect(fingerprints).toHaveLength(2);
    expect(fingerprints[0]).not.toBe(fingerprints[1]);
  });

  it.each([
    ["LET A == TRUE B == FALSE IN A", "LET A == TRUE B == FALSE IN B"],
    ["LET A == TRUE B == FALSE IN A", "LET B == LET A == TRUE IN FALSE IN B"],
    ["\\A x : \\E y : y = TRUE", "\\A x : \\E y : x = TRUE"],
    [
      "\\A x \\in {TRUE}, y, z \\in {FALSE}: y = FALSE",
      "\\A x \\in {TRUE}, y \\in {FALSE}: x = FALSE",
    ],
    ["DOMAIN [x, y \\in {0} |-> 0] = {<<0,0>>}", "DOMAIN [x \\in {0} |-> 0] = {<<0,0>>}"],
    [
      "ASSUME NEW x, NEW y, ASSUME TRUE PROVE y /= y PROVE x = TRUE",
      "ASSUME NEW x, NEW y, ASSUME TRUE PROVE y /= x PROVE x = TRUE",
    ],
  ])("distinguishes the bindings in %s from %s", (valid, invalid) => {
    const fingerprints = getFingerprints([
      `THEOREM ${valid} OBVIOUS`,
      `THEOREM ${invalid} OBVIOUS`,
    ]);
    expect(fingerprints).toHaveLength(2);
    expect(fingerprints[0]).not.toBe(fingerprints[1]);
  });

  it("ignores renaming the same LET bindings", () => {
    const fingerprints = getFingerprints([
      "THEOREM LET A == TRUE B == FALSE IN A OBVIOUS",
      "THEOREM LET X == TRUE Y == FALSE IN X OBVIOUS",
    ]);
    expect(fingerprints[0]).toBe(fingerprints[1]);
  });

  it("ignores the names of bound variables but not of declarations", () => {
    const fingerprints = getFingerprints([
      "THEOREM \\A x \\in Nat : x + 0 = x",
      "  OBVIOUS",
      "THEOREM \\A y \\in Nat : y + 0 = y",
      "  OBVIOUS",
      "THEOREM ASSUME NEW a PROVE a = a",
      "  OBVIOUS",
      "THEOREM ASSUME NEW b PROVE b = b",
      "  OBVIOUS",
    ]);
    expect(fingerprints[0]).toBe(fingerprints[1]);
    expect(fingerprints[2]).not.toBe(fingerprints[3]);
  });
});
