import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { checkWithClock } from "../../src/parallel";
import { prettyPrint } from "../../src/pretty-print";
import { prettyFormat } from "../../src/pretty-value";
import {
  createFunction,
  createModelValue,
  createRecord,
  createSet,
  createTuple,
  formatValue,
  type Value,
} from "../../src/values";

const getHash = (text: string) => createHash("sha256").update(text).digest("hex");

const FIXTURES = join(import.meta.dirname, "../fixtures/typed-dump");

const readFixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");

const dumpStates = async (source: string, config: string) => {
  let readings = 0;
  let text = "";
  const result = await checkWithClock(
    {
      source,
      config,
      dump: { path: "states.dump" },
      onProgress: () => {},
      readFile: () => new TextEncoder().encode('{"empty": {}}'),
      writeFile: (_path, content) => {
        text = typeof content === "string" ? content : new TextDecoder().decode(content);
      },
    },
    {
      now: () => {
        readings++;
        return 0;
      },
    },
  );
  return {
    status: result.status,
    counts: [result.generatedStates, result.distinctStates, result.queuedStates],
    violation: result.violation,
    text,
    isInterpreted: readings >= result.distinctStates - result.queuedStates,
  };
};

const dumpFixture = (name: string) =>
  dumpStates(readFixture(`${name}.tla`), readFixture(`${name}.cfg`));

const DIGITS = "{0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}";

const getWrittenModule = (first: string, next: string) => `---- MODULE Written ----
EXTENDS Integers, Json, TLC
CONSTANTS Given, GivenSubsets
Interval == 3..5
Subsets == SUBSET {1, 2, 3, 4, 5, 6, 7}
Loaded == JsonDeserialize("data.json")
VARIABLES value, count, pair, copy

Init == value ${first} /\\ count = 0 /\\ pair = <<1, "one">> /\\ copy \\in 1..100
Step == count < 1 /\\ count' = 1 /\\ value' = ${next} /\\ UNCHANGED <<pair, copy>>
Repeat == count = 0 /\\ copy = 1 /\\ \\E step \\in 1..10000 : UNCHANGED <<value, count, pair, copy>>
Next == Step \\/ Repeat
====`;

const WRITTEN_CONFIG = `CONSTANTS Given <- Interval GivenSubsets <- Subsets
INIT Init
NEXT Next
CHECK_DEADLOCK FALSE`;

describe("the typed tier writes TLC's -dump", () => {
  it.each([
    ["Values", "success", "731e04789cf2d65b95f8b0ffb6a700b80b85a7abbcd3634d11dd99cf31b7a4f5"],
    ["Keys", "success", "7e4106b93a69a08b3d3bca073cad45d0a3c2850613ff0a95866c446d588e594b"],
    ["Bounds", "success", "0ec93d06a75f640062f3d208cdeb3d9f33ad01122a8b571525e79c858aa1af81"],
    ["Pages", "success", "4fd24cba4da4b6143344d07d331b20a7956fe551489eb24248d5418ed6577424"],
    ["Constrained", "success", "9c73d797df1dfe1ffc3078efdc9c4c24faaf972a06109ec7c563daece418974a"],
    [
      "Violation",
      "invariant-violation",
      "e6c206408a9240e80963903f2d5ff3c49f7e7c17619e7156d7963244494c2df2",
    ],
    [
      "LiveViolation",
      "invariant-violation",
      "d846b20727a1781e12d3f348c7d015ace26a30f0f79508fb3864a699a6de705c",
    ],
    [
      "LiveDeadlock",
      "deadlock",
      "e71a39d77b0e2d4845587659b3ad9b08a4d60934db241681a37621b38fc69c9a",
    ],
    [
      "Lasso",
      "liveness-violation",
      "64ba501e748b84c8c0b036c0b1a8727881ff1838aeba5ed6a71fcbdf1da7992d",
    ],
    [
      "Unfair",
      "invariant-violation",
      "d846b20727a1781e12d3f348c7d015ace26a30f0f79508fb3864a699a6de705c",
    ],
    [
      "Accepted",
      "property-violation",
      "a7ebbe9bc1f27db9dbb78ce81eb3629dd93439dbb0068724651e481373a304fb",
    ],
    [
      "Merged",
      "liveness-violation",
      "d8d298eed823b970dfa2855cd2fc5f5e36fadd646de7ad15019481492fb8070b",
    ],
  ])("writes the states of %s", async (name, status, hash) => {
    const dump = await dumpFixture(name);
    expect([dump.status, getHash(dump.text), dump.isInterpreted]).toEqual([status, hash, false]);
  });

  it.each([
    [
      "Merged",
      [11854, 212, 0],
      ["Pair(n1,n1)", "Pair(n2,n1)", "Join(n1)", "Mark(n1)", "Join(n1)", "Join(n1)"],
      6,
      "/\\ nest = {{1}, {n1, n2}}\n/\\ line = <<n1, n1, n1>>",
    ],
    [
      "Accepted",
      [13102, 1901, 200],
      ["Step", "Step", "Step", "Step", "Step", "Step"],
      undefined,
      "/\\ x = 0\n/\\ y = 0\n/\\ copy = 1",
    ],
  ])(
    "keeps the behavior of the property %s violates",
    async (name, counts, steps, loopStart, last) => {
      const dump = await dumpFixture(name);
      const violation = dump.violation;
      expect(dump.counts).toEqual(counts);
      const trace = violation?.trace ?? [];
      expect(trace.slice(1).map((step) => step.label?.replace(/ line .*/, ""))).toEqual(steps);
      expect(violation?.loopStart).toBe(loopStart);
      expect(
        Object.entries(trace.at(-1)?.state ?? {})
          .map((entry) => `/\\ ${entry[0]} = ${formatValue(entry[1])}`)
          .join("\n"),
      ).toBe(last);
    },
  );

  it("leaves a search under 10,000 generated states to the interpreter", async () => {
    const source = readFixture("Keys.tla");
    const dump = await dumpStates(source.replace("1..10000", "1..6000"), readFixture("Keys.cfg"));
    expect([dump.isInterpreted, dump.text]).toEqual([true, (await dumpFixture("Keys")).text]);
  });

  it.each([
    [120, true],
    [140, false],
  ])(
    "starts the typed tier only for 3,000 expected states more, from %i initial states",
    async (states, isInterpreted) => {
      const dump = await dumpStates(
        `---- MODULE Loops ----\nEXTENDS Integers\nVARIABLE copy\nInit == copy \\in 1..${states}\nNext == \\E step \\in 1..106 : UNCHANGED copy\n====`,
        "INIT Init\nNEXT Next",
      );
      expect(dump.isInterpreted).toBe(isInterpreted);
    },
  );

  it("leaves the domains of a sparse function to the interpreter", async () => {
    const dump = await dumpFixture("SparseDomains");
    expect([dump.status, getHash(dump.text), dump.isInterpreted]).toEqual([
      "success",
      "c6646ba5cae3f9f12fc9f5f37eb89234158a2ee12ecf57f6d7953cabf90f3366",
      true,
    ]);
  });

  it.each([
    ["\\in {{4}, 1..3}", "value", ["{4}", "1..3"]],
    [
      "\\in {[key \\in {{1, 2}, {9}} |-> 0], [key \\in {1..2, {9}} |-> 1]}",
      "value",
      ["({9} :> 0 @@ {1, 2} :> 0)", "({9} :> 1 @@ 1..2 :> 1)"],
    ],
    ["= {}", "1..count + 2", ["{}", "1..2"]],
    ["= {}", "{0..count}", ["{}", "{0..0}"]],
    ["= <<>>", "(1..2 :> count)", ["<<>>", "(1..2 :> 0)"]],
    ["= {}", "Given", ["{}", "3..5"]],
    ["= {}", "DOMAIN <<count, count>>", ["{}", "1..2"]],
    ["= {}", "DOMAIN [index \\in 0..2 |-> count]", ["{}", "0..2"]],
    ["= {}", "SUBSET {1, 2, 3, 4, 5, 6, count + 7}", ["{}", "SUBSET {1, 2, 3, 4, 5, 6, 7}"]],
    ["= {}", "GivenSubsets", ["{}", "SUBSET {1, 2, 3, 4, 5, 6, 7}"]],
    [
      "= {}",
      `${DIGITS} \\X ${DIGITS} \\X {count, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12}`,
      ["{}", `(${DIGITS} \\X ${DIGITS} \\X ${DIGITS})`],
    ],
    [
      "= {}",
      `[{"x", "y", "z"} -> ${DIGITS} \\cup {count}]`,
      ["{}", `[{"x", "y", "z"} -> ${DIGITS}]`],
    ],
    [
      "= {}",
      `[low : ${DIGITS}, middle : ${DIGITS}, high : ${DIGITS}]`,
      ["{}", `[low: ${DIGITS}, middle: ${DIGITS}, high: ${DIGITS}]`],
    ],
    ["= <<>>", "Loaded", ["<<>>", "[empty |-> []]"]],
  ])(
    "leaves value %s, then %s, to the interpreter, which keeps the form TLC prints",
    async (first, next, printed) => {
      const dump = await dumpStates(getWrittenModule(first, next), WRITTEN_CONFIG);
      expect(dump.isInterpreted).toBe(true);
      expect([...new Set(dump.text.match(/(?<=value = ).*/g))]).toEqual(printed);
    },
  );
});

const ATOMS: Value[] = [
  0,
  -12,
  1000000000,
  true,
  "",
  "two words",
  createModelValue("Nil"),
  createSet([]),
  createTuple([]),
];

const ODD_ATOMS: Value[] = [
  'a "quoted" word',
  "tab\t",
  "back\\slash",
  "SUBSET1",
  createModelValue("SUBSET"),
  createModelValue("_underscored"),
  createRecord([]),
];

const FIELDS = ["a", "type", "under_score", "_x", "SUBSETS", "two words", "f".repeat(40)];

const getValues = (atoms: Value[], count: number): Value[] =>
  atoms.flatMap((atom, index) => {
    const others = Array.from(
      { length: count },
      (_value, offset) => atoms[(index + offset * 5) % atoms.length],
    );
    const field = FIELDS[index % FIELDS.length];
    return [
      createSet([atom]),
      createSet(others.map((other, position) => createTuple([position, other]))),
      createTuple(others),
      createRecord([
        [field, atom],
        ["z", createTuple(others)],
      ]),
      createFunction(others.map((other, position) => [position * 3, other])),
      createFunction(others.map((other, position) => [createTuple([position, atom]), other])),
      createFunction([
        [field, atom],
        ["other", createSet([atom])],
      ]),
    ];
  });

describe("prettyFormat", () => {
  it("lays out a value as prettyPrint lays out its text", () => {
    const words = Array.from({ length: 80 }, (_value, length) => "w".repeat(length));
    const values = [
      ...getValues([...ATOMS, ...words], 3),
      ...getValues(getValues(ATOMS, 3), 6),
      ...ODD_ATOMS.flatMap((atom) => getValues([atom, ...ATOMS], 12)),
    ];
    expect(values.map(prettyFormat)).toEqual(
      values.map((value) => prettyPrint(formatValue(value))),
    );
  });
});
