import { describe, expect, it } from "vite-plus/test";
import { prettyPrint } from "../../src/pretty-print";
import { PrettyWriter } from "../../src/pretty-value";
import {
  createFunction,
  createModelValue,
  createRecord,
  createSet,
  createTuple,
  createWrittenRecord,
  formatValue,
  type Value,
} from "../../src/values";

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
  "é",
  "control \u0001",
  "line\nfeed\f\r",
  { kind: "Interval", low: 1, high: 12 },
  { kind: "Interval", low: -1, high: 2 },
  { kind: "Interval", low: 1, high: 0 },
  { kind: "InfiniteSet", name: "Nat" },
  -2147483648,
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

const nest = (levels: number, leaf: Value) => {
  let value = leaf;
  for (let level = 1; level <= levels; level++) {
    if (level % 50 === 7) value = createFunction([[level, value]]);
    else if (level % 50 === 6) value = createFunction([[value, level]]);
    else if (level % 50 === 5) {
      value = createRecord([
        ["inner", value],
        ["level", level],
      ]);
    } else value = level % 2 === 0 ? createSet([value]) : createTuple([value]);
  }
  return value;
};

const write = (value: Value) => {
  const writer = new PrettyWriter();
  writer.writeValue(value);
  return new TextDecoder().decode(writer.takeBytes());
};

describe("PrettyWriter", () => {
  it("lays out a value as prettyPrint lays out its text", () => {
    const words = Array.from({ length: 80 }, (_value, length) => "w".repeat(length));
    const values = [
      ...getValues([...ATOMS, ...words], 3),
      ...getValues(getValues(ATOMS, 3), 6),
      ...ODD_ATOMS.flatMap((atom) => getValues([atom, ...ATOMS], 12)),
      ...words.map((word) => createFunction([[createTuple([0, createTuple([word, 1])]), 0]])),
      createWrittenRecord(["a", "type"], [1, 0], ["request", 1], ["type", "a"]),
    ];
    expect(values.map(write)).toEqual(values.map((value) => prettyPrint(formatValue(value))));
  });

  it.each([7, 20, 200, 5000])("lays out a value nested %i levels deep", (levels) => {
    const values = [
      nest(levels, 0),
      nest(levels, "a text that is long enough to wrap on its own line"),
      nest(levels, createModelValue("not_wrapped")),
      nest(levels, 'a "quoted" word'),
    ];
    for (const value of values) expect(write(value)).toBe(prettyPrint(formatValue(value)));
  });
});
