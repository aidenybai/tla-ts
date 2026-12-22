import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { check, formatValue, parseConfig } from "../../src";

const DIRECTORY = join(import.meta.dirname, "../fixtures/tlc-get-non-determinism");

it("rebuilds a liveness trace from the initial predicate when Next sets registers", async () => {
  const config = parseConfig(readFileSync(join(DIRECTORY, "TLCGetNonDeterminism.cfg"), "utf8"));
  config.checkDeadlock = false;
  const result = await check({
    source: readFileSync(join(DIRECTORY, "TLCGetNonDeterminism.tla"), "utf8"),
    config,
  });
  expect(result.status).toBe("liveness-violation");
  expect(result.violation?.trace.map((step) => [step.action, formatValue(step.state.y)])).toEqual([
    [undefined, "0"],
    ["Next", "1"],
    ["Next", "2"],
    ["Next", "3"],
  ]);
  expect(result.violation?.loopStart).toBe(3);
});

it("sorts the records of each state it rebuilds for a liveness trace, as TLC fingerprints them", async () => {
  const result = await check({
    source: `---- MODULE M ----
VARIABLES z
Id(a) == a
Init == z = [b |-> TRUE, a |-> 1]
Next == z.b /\\ z' = [b |-> FALSE, a |-> 1]
Spec == Init /\\ [][Next]_z
Live == []<>(z.a = 0)
====`,
    config: parseConfig("SPECIFICATION Spec\nPROPERTY Live\nCHECK_DEADLOCK FALSE"),
  });
  expect(result.violation?.trace.map((step) => formatValue(step.state.z))).toEqual([
    "[a |-> 1, b |-> TRUE]",
    "[a |-> 1, b |-> FALSE]",
  ]);
});

it.each([
  [
    "(p :> 1 @@ own :> 2 @@ held)",
    ["(n1 :> 2 @@ n2 :> 1 @@ n3 :> 0)", "(n1 :> 2 @@ n2 :> 2 @@ n3 :> 1)"],
  ],
  [
    "[(p :> 1 @@ held) EXCEPT ![own] = 7]",
    ["(n1 :> 7 @@ n2 :> 1 @@ n3 :> 0)", "(n1 :> 7 @@ n2 :> 7 @@ n3 :> 0)"],
  ],
  ["<<n3 :> own @@ n1 :> p>>", ["<<(n1 :> n2 @@ n3 :> n1)>>", "<<(n1 :> n1 @@ n3 :> n2)>>"]],
  ["{n3 :> own @@ n1 :> p}", ["{(n1 :> n2 @@ n3 :> n1)}", "{(n1 :> n1 @@ n3 :> n2)}"]],
  [
    "[z |-> n3 :> own @@ n1 :> p, c |-> 1]",
    ["[z |-> (n1 :> n2 @@ n3 :> n1), c |-> 1]", "[z |-> (n1 :> n1 @@ n3 :> n2), c |-> 1]"],
  ],
])(
  "sorts the keys of %s in a trace under SYMMETRY, as TLC's FcnRcdValue#permute normalizes each function it permutes",
  async (held, expected) => {
    const result = await check({
      source: `---- MODULE M ----
EXTENDS Integers, TLC
CONSTANTS Nodes, n1, n2, n3
VARIABLES own, held
Init == own = n1 /\\ held = [n \\in Nodes |-> 0]
Next == \\E p \\in Nodes : own' = p /\\ held' = ${held}
Sym == Permutations(Nodes)
Inv == TLCGet("level") < 3
====`,
      config: parseConfig(
        "CONSTANTS n1 = n1\nn2 = n2\nn3 = n3\nNodes = {n1, n2, n3}\nINIT Init\nNEXT Next\nSYMMETRY Sym\nINVARIANT Inv",
      ),
    });
    expect(result.violation?.trace.map((step) => formatValue(step.state.held))).toEqual([
      "(n1 :> 0 @@ n2 :> 0 @@ n3 :> 0)",
      ...expected,
    ]);
  },
);
