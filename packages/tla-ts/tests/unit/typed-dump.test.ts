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

Init == value ${first} /\\ count = 0 /\\ pair = <<1, "one">> /\\ copy \\in 1..1200
Next == count < 1 /\\ count' = 1 /\\ value' = ${next} /\\ UNCHANGED <<pair, copy>>
====`;

const WRITTEN_CONFIG = `CONSTANTS Given <- Interval GivenSubsets <- Subsets
INIT Init
NEXT Next
CHECK_DEADLOCK FALSE`;

describe("the typed tier writes TLC's -dump", () => {
  it.each([
    ["Values", "success", "731e04789cf2d65b95f8b0ffb6a700b80b85a7abbcd3634d11dd99cf31b7a4f5"],
    ["Keys", "success", "7e4106b93a69a08b3d3bca073cad45d0a3c2850613ff0a95866c446d588e594b"],
    ["Bounds", "success", "8becf6554149970f4b1c023b7b64d852e53d255711a4d624601a5213495f9433"],
    ["Pages", "success", "4fd24cba4da4b6143344d07d331b20a7956fe551489eb24248d5418ed6577424"],
    ["Constrained", "success", "2890351e01b1f0fd44a648fbae9c72e15fc3ae8871b3abeb1de13390fa888f12"],
    [
      "Violation",
      "invariant-violation",
      "5e48994b0243693857abf6fa33c5b51da9d4fb6e69873c2662a7e4727a57d123",
    ],
    [
      "LiveViolation",
      "invariant-violation",
      "9c580f3ab497082c1eda988f9fc4671c4d537f67e7b1cc4a3748207131ebb7e8",
    ],
    [
      "LiveDeadlock",
      "deadlock",
      "53c99dc178541b107a0f90430f37f4135716378250d84365878ce2ea9182dfb8",
    ],
    [
      "Lasso",
      "liveness-violation",
      "04b65e252827ba9bf05f32ecaffdb2fad890660f514cdb4f6ecf43bf0c14910b",
    ],
  ])("writes the states of %s", async (name, status, hash) => {
    const dump = await dumpFixture(name);
    expect([dump.status, getHash(dump.text), dump.isInterpreted]).toEqual([status, hash, false]);
  });

  it("leaves the domains of a sparse function to the interpreter", async () => {
    const dump = await dumpFixture("SparseDomains");
    expect([dump.status, getHash(dump.text), dump.isInterpreted]).toEqual([
      "success",
      "789733a469bebf91fbf602fdf1fd3c4a879d85f88a22d9a34f8716beffa38ecc",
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
