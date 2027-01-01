import { describe, expect, it } from "vite-plus/test";
import { prettyPrint } from "../../src/pretty-print";
import { createValueFormatter } from "../../src/pretty-value";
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

describe("createValueFormatter", () => {
  it("lays out a value as prettyPrint lays out its text", () => {
    const words = Array.from({ length: 80 }, (_value, length) => "w".repeat(length));
    const values = [
      ...getValues([...ATOMS, ...words], 3),
      ...getValues(getValues(ATOMS, 3), 6),
      ...ODD_ATOMS.flatMap((atom) => getValues([atom, ...ATOMS], 12)),
      ...words.map((word) => createFunction([[createTuple([0, createTuple([word, 1])]), 0]])),
      createWrittenRecord(["a", "type"], [1, 0], ["request", 1], ["type", "a"]),
    ];
    const formatVariable = createValueFormatter();
    expect(values.map((value, index) => formatVariable(value, `variable${index}`))).toEqual(
      values.map((value) => prettyPrint(formatValue(value))),
    );
  });
});
