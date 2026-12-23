import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { check, formatValue, parseConfig } from "../../src";
import { formatState } from "../../src/values";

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

const COUNTERS =
  "---- MODULE M ----\nEXTENDS TLC\nCONSTANTS a, b\nVARIABLE x\nInit == x = [p \\in {a, b} |-> 0]\nUp(p) == x[p] = 0 /\\ x' = [x EXCEPT ![p] = 1]\nDown == x[b] = 1 /\\ x' = [x EXCEPT ![b] = 2]\nNext == (\\E p \\in {a, b} : Up(p)) \\/ Down\nInv == x[b] # 2\nProp == [][x'[b] # 2]_x\nSym == Permutations({a, b})\nConstr == x[a] # 1\nAConstr == x'[a] # 1\n====";

const HIDDEN =
  "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, h\nInit == x = 0 /\\ h = 0\nUp(i) == x = 0 /\\ x' = 1 /\\ h' = i\nDown == h = 2 /\\ x' = 2 /\\ UNCHANGED h\nNext == (\\E i \\in {1, 2} : Up(i)) \\/ Down\nInv == x # 2\nView == x\nConstr == h # 1\n====";

const SYMMETRIC = "CONSTANTS a = a b = b\nSYMMETRY Sym";

const COUNTER_TRACE = [
  [undefined, "x = (a :> 0 @@ b :> 0)\n"],
  ["Up(a) line 6, col 10 to line 6, col 45 of module M", "x = (a :> 1 @@ b :> 0)\n"],
  ["Down line 7, col 9 to line 7, col 44 of module M", "x = (a :> 0 @@ b :> 2)\n"],
];

it.each([
  [
    "a CONSTRAINT",
    COUNTERS,
    `${SYMMETRIC}\nINVARIANT Inv\nCONSTRAINT Constr`,
    undefined,
    COUNTER_TRACE,
  ],
  [
    "an ACTION_CONSTRAINT",
    COUNTERS,
    `${SYMMETRIC}\nINVARIANT Inv\nACTION_CONSTRAINT AConstr`,
    undefined,
    COUNTER_TRACE,
  ],
  [
    "a CONSTRAINT before a violated action property",
    COUNTERS,
    `${SYMMETRIC}\nPROPERTY Prop\nCONSTRAINT Constr`,
    undefined,
    COUNTER_TRACE,
  ],
  [
    "a CONSTRAINT under a VIEW",
    HIDDEN,
    "VIEW View\nINVARIANT Inv\nCONSTRAINT Constr",
    1_000_000,
    [
      [undefined, "/\\ h = 0\n/\\ x = 0\n"],
      ["Up(1) line 5, col 10 to line 5, col 34 of module M", "/\\ h = 1\n/\\ x = 1\n"],
      ["Down line 6, col 9 to line 6, col 38 of module M", "/\\ h = 2\n/\\ x = 2\n"],
    ],
  ],
])(
  "locates the violating step from the search's own state where %s rejected the one TLC rebuilds and prints before it",
  async (_title, source, config, maxSetSize, trace) => {
    const result = await check({
      source,
      config: `INIT Init\nNEXT Next\n${config}`,
      maxSetSize,
    });
    expect(result.violation?.trace.map((step) => [step.label, formatState(step.state)])).toEqual(
      trace,
    );
  },
);

it("finds the deadlocked state again by the search's own state, not by its symmetric image that TLC rebuilds and prints", async () => {
  const result = await check({
    source:
      '---- MODULE M ----\nEXTENDS TLC\nCONSTANTS a, b\nVARIABLE x\nInit == x = [p \\in {a, b} |-> 0]\nUp(p) == PrintT(<<"up", p>>) /\\ x = [q \\in {a, b} |-> 0] /\\ x\' = [x EXCEPT ![p] = 1]\nOther == PrintT(<<"other", x>>) /\\ x[a] = 5 /\\ x\' = x\nNext == (\\E p \\in {a, b} : Up(p)) \\/ Other\nSym == Permutations({a, b})\nConstr == x[a] # 1\n====',
    config: `INIT Init\nNEXT Next\n${SYMMETRIC}\nCONSTRAINT Constr`,
    onPrint: () => {},
  });
  expect([
    result.status,
    result.violation?.trace.map((step) => [formatState(step.state), step.output ?? []]),
    result.violation?.traceOutput,
  ]).toEqual([
    "deadlock",
    [
      ["x = (a :> 0 @@ b :> 0)\n", []],
      ["x = (a :> 1 @@ b :> 0)\n", ['<<"up", a>>']],
    ],
    ['<<"up", a>>', '<<"up", b>>'],
  ]);
});
