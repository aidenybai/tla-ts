import { Session } from "node:inspector/promises";
import { describe, expect, it } from "vite-plus/test";
import { check, TlaEvaluationError } from "../../src";
import { UNEXPECTED_EXCEPTION } from "../../src/errors";

const NAMES = ["a", "b", "c", "d", "e", "f", "g"];

const TYPED_CONSTANTS = "A1 = a_1\nA2 = a_2\nU1 = u1\nU2 = u2\nC1 = c_1\nC2 = c_2";

const checkSymmetry = (
  symmetry: string,
  initial: string,
  constants = NAMES.map((name) => `${name} = ${name}`).join("\n"),
) =>
  check({
    source: `---- MODULE M ----\nEXTENDS TLC, Naturals, FiniteSets\nCONSTANTS ${[...constants.matchAll(/^\w+/gm)].join(", ")}\nVARIABLE x\nPerms == ${symmetry}\nSym == Perms\nInit == ${initial}\nNext == UNCHANGED x\n====`,
    config: `CONSTANTS\n${constants}\nINIT Init\nNEXT Next\nSYMMETRY Sym`,
  });

describe("symmetry", () => {
  it.each([
    ["a set, whose permutations are a group already", "Permutations({a, b, c, d})", 24, 0],
    [
      "two sets, whose group is full once each pair of permutations is composed",
      "Permutations({a, b, c}) \\cup Permutations({d, e, f, g})",
      6 + 24,
      (5 + 23) ** 2,
    ],
  ])("stops composing the permutations of %s", async (_title, symmetry, given, compositions) => {
    const session = new Session();
    session.connect();
    await session.post("Profiler.enable");
    await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: false });
    const result = await checkSymmetry(symmetry, "x = 0");
    const coverage = await session.post("Profiler.takePreciseCoverage");
    session.disconnect();
    const keys = coverage.result
      .filter((script) => script.url.endsWith("symmetry.ts"))
      .flatMap((script) => script.functions)
      .filter((block) => block.functionName === "getPermutationKey")
      .reduce((count, block) => count + block.ranges[0].count, 0);
    expect(result.distinctStates).toBe(1);
    expect(keys).toBeGreaterThan(given);
    expect(keys).toBeLessThanOrEqual(1 + given + compositions);
  });

  it.each([
    ["one set", "Permutations({a, b, c, d, e, f})", 28],
    ["disjoint sets", "Permutations({a, b, c}) \\cup Permutations({d, e, f})", 100],
    [
      "three disjoint sets",
      "Permutations({a, b}) \\cup Permutations({c, d}) \\cup Permutations({e, f})",
      216,
    ],
    ["sets that share an element", "Permutations({a, b, c}) \\cup Permutations({c, d, e})", 63],
    ["a set and its subset", "Permutations({a, b, c, d}) \\cup Permutations({b, c})", 135],
    [
      "permutations that generate a larger group",
      "{[v \\in {a, b, c, d, e} |-> CASE v = a -> b [] v = b -> c [] v = c -> d [] v = d -> e [] v = e -> a], (a :> b @@ b :> a)}",
      63,
    ],
    [
      "permutations that don't generate every permutation of the elements they move",
      "{(a :> b @@ b :> a @@ c :> d @@ d :> c), (a :> c @@ c :> a @@ b :> d @@ d :> b), (e :> f @@ f :> e)}",
      162,
    ],
    [
      "functions that differ only in an element they keep",
      "{(a :> b @@ b :> a), (a :> b @@ b :> a @@ c :> c), (c :> d @@ d :> c), (a :> a)}",
      324,
    ],
    ["a set and one element", "Permutations({a, b, c}) \\cup Permutations({d})", 270],
  ])("finds the distinct states TLC finds for %s", async (_title, symmetry, distinctStates) => {
    const result = await checkSymmetry(symmetry, "x \\in [{a, b, c, d, e, f} -> 0..2]");
    expect([result.status, result.distinctStates]).toEqual(["success", distinctStates]);
  });

  it("tells apart the states that only an odd permutation maps to each other, as TLC does", async () => {
    const isEven =
      "Cardinality({pair \\in {<<a, b>>, <<a, c>>, <<a, d>>, <<b, c>>, <<b, d>>, <<c, d>>} : LET Rank == (a :> 1 @@ b :> 2 @@ c :> 3 @@ d :> 4) IN Rank[p[pair[1]]] > Rank[p[pair[2]]]}) % 2 = 0";
    const getDistinctStates = async (symmetry: string) =>
      (await checkSymmetry(symmetry, "x \\in [{a, b, c, d} -> 0..3]")).distinctStates;
    expect(await getDistinctStates(`{p \\in Permutations({a, b, c, d}) : ${isEven}}`)).toBe(36);
    expect(await getDistinctStates("Permutations({a, b, c, d})")).toBe(35);
  });

  it("permutes a state in the order MVPerms#permutationSubgroup composes the permutations, which decides the error", async () => {
    const result = await checkSymmetry(
      "{[v \\in {a, b, c, d} |-> IF v = c THEN c ELSE a], (a :> b @@ b :> a @@ c :> d @@ d :> c)}",
      "x = [v \\in {a, c} |-> 1]",
    );
    expect(result.failure?.message).toBe(
      "The value\na\noccurs multiple times in the function domain.",
    );
  });

  // Deviation from TLC: FcnRcdValue#sort names c, the value that it moved over the repeated b.
  it("names the value that a permutation repeats in the domain of a function", async () => {
    const result = await checkSymmetry(
      "{[v \\in {a, b, c, d} |-> IF v = d THEN b ELSE v]}",
      "x = [v \\in {a, b, c, d} |-> 0]",
    );
    expect(result.failure?.message).toBe(
      "The value\nb\noccurs multiple times in the function domain.",
    );
  });

  it.each([
    [
      "{(A1 :> U1 @@ U1 :> A1 @@ A2 :> U2 @@ U2 :> A2), (C1 :> U1 @@ U1 :> C1 @@ C2 :> U2 @@ U2 :> C2)}",
      "a_1 and c_1",
    ],
    ["{(U1 :> C1 @@ C1 :> U1), (U1 :> A1 @@ A1 :> U1)}", "a_1 and c_1"],
  ])(
    "fails to compose %s where TLC compares model values of two types",
    async (symmetry, values) => {
      await expect(checkSymmetry(symmetry, "x = 0", TYPED_CONSTANTS)).rejects.toThrow(
        new TlaEvaluationError(
          `${UNEXPECTED_EXCEPTION}Attempted to check equality of the differently-typed model values ${values}`,
        ),
      );
    },
  );
});
