import { afterEach, describe, expect, it } from "vite-plus/test";
import { check } from "../../src";

// TLC's default set bound, given explicitly, keeps the search on the interpreter.
const INTERPRETED_SET_SIZE = 1_000_000;

const OriginalFunction = globalThis.Function;

afterEach(() => {
  globalThis.Function = OriginalFunction;
});

const getGeneratedBodies = async (source: string) => {
  const bodies: string[] = [];
  globalThis.Function = new Proxy(OriginalFunction, {
    construct: (target, args: string[]) => {
      if (args[0].startsWith("implication,")) bodies.push(args[args.length - 1]);
      return Reflect.construct(target, args);
    },
  });
  const result = await check({
    source,
    config: "INIT Init\nNEXT Next",
    maxSetSize: INTERPRETED_SET_SIZE,
  });
  globalThis.Function = OriginalFunction;
  return { status: result.status, distinctStates: result.distinctStates, bodies };
};

describe("code generation", () => {
  it("interprets an expression that the check evaluates once", async () => {
    const outcome = await getGeneratedBodies(`---- MODULE M ----
EXTENDS Naturals
VARIABLE x
Init == x \\in {n \\in 0..3 : n > 2}
Next == UNCHANGED x
====`);
    expect([outcome.status, outcome.distinctStates]).toEqual(["success", 1]);
    expect(outcome.bodies.filter((body) => body.includes("filterPredicate"))).toEqual([]);
  });

  it("generates the code of an expression that the check evaluates again", async () => {
    const outcome = await getGeneratedBodies(`---- MODULE M ----
EXTENDS Naturals, FiniteSets
VARIABLE x
Init == x = 0
Next == x' = IF x < 5 THEN x + Cardinality({n \\in 0..3 : n > 2}) ELSE x
====`);
    expect([outcome.status, outcome.distinctStates]).toEqual(["success", 6]);
    expect(outcome.bodies.filter((body) => body.includes("filterPredicate"))).toHaveLength(1);
  });

  it("interprets an expression that needs too many parameters", async () => {
    const outcome = await getGeneratedBodies(`---- MODULE M ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Next == x' = IF x < 2 /\\ <<${Array(10_000).fill("x").join(", ")}>> # <<>> THEN x + 1 ELSE x
====`);
    expect([outcome.status, outcome.distinctStates]).toEqual(["success", 3]);
    expect(outcome.bodies.length).toBe(0);
  });

  it("interprets an operator that needs too many parameters", async () => {
    const outcome = await getGeneratedBodies(`---- MODULE M ----
EXTENDS Naturals
VARIABLE x
Init == x = 0
Step(y) == IF y < 2 /\\ <<${Array(10_000).fill("x").join(", ")}>> # <<>> THEN y + 1 ELSE y
Next == x' = Step(x)
====`);
    expect([outcome.status, outcome.distinctStates]).toEqual(["success", 3]);
    expect(outcome.bodies.length).toBe(0);
  });

  it("filters a filtered set as the interpreter does", async () => {
    const getSource = (inner: string, outer: string) => `---- MODULE M ----
EXTENDS Naturals, FiniteSets, Sequences
VARIABLES sent, size
Init == sent = {} /\\ size = 0
Sent(n) == {m \\in sent : ${inner}}
Next == /\\ Cardinality(sent) < 4
        /\\ \\E n \\in 0..2, k \\in {"a", "bc"} : sent' = sent \\cup {[kind |-> k, to |-> n, at |-> <<n>>]}
        /\\ \\E n \\in 0..2 :
             size' = Cardinality({m \\in Sent(n) : ${outer}})
               + 10 * Cardinality({m \\in {q \\in Sent(n) : q.at # <<1>>} : m.kind = "a"})
               + (IF {m \\in Sent(n) : m.kind = "bc"} = {} THEN 100 ELSE 0)
               + 1000 * Cardinality({<<m.kind>> : m \\in {q \\in Sent(n) : q.to > 0}})
====`;
    const cases = [
      ["m.to >= n", 'm.kind = "a"'],
      ["m.to = n", "Len(m.kind) = 2"],
      ["m.at[1] <= n", "m.at[m.to] = 1"],
      ["m.at[m.to + 1] = n", 'm.at[IF m.kind = "a" THEN 2 ELSE 1] = 1'],
      ["m.at[m.to] = n", "m.at[m.to + 2] = 1"],
    ];
    const statuses: string[] = [];
    for (const [inner, outer] of cases) {
      const results: unknown[] = [];
      for (const maxSetSize of [undefined, INTERPRETED_SET_SIZE]) {
        const result = await check({
          source: getSource(inner, outer),
          config: "INIT Init\nNEXT Next",
          maxSetSize,
        });
        statuses.push(result.status);
        results.push([
          result.status,
          result.distinctStates,
          result.generatedStates,
          result.depth,
          result.failure?.message,
        ]);
      }
      expect(results[0], inner).toEqual(results[1]);
    }
    expect(new Set(statuses.slice(0, 4))).toEqual(new Set(["deadlock"]));
    expect(new Set(statuses.slice(4))).toEqual(new Set(["error"]));
  });
});
