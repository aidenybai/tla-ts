import { describe, expect, it } from "vite-plus/test";
import {
  apply,
  type CodeNode,
  codeUnits,
  defineOperator,
  installCodeStore,
  numeral,
  ref,
  string,
  tuple,
} from "../../src/typescript/spec/code-store";
import { getStoredCodeLength } from "../../src/typescript/spec/code-tree";
import { compactCode } from "../../src/typescript/spec/compile";
import { getLeastLengths } from "../../src/typescript/spec/least-length";

const LONG_NAME = `Long${"g".repeat(196)}`;
const PAD = "p".repeat(80);

const getLengths = (getBodies: () => [string, CodeNode][]) => {
  installCodeStore();
  const definitions = getBodies().map((entry) => ({
    name: entry[0],
    arity: 0,
    code: defineOperator(entry[0], [], entry[1]),
  }));
  const least = getLeastLengths(definitions).reduce((total, size) => total + size, -1);
  const exact = compactCode(definitions, { isRowsMoved: false }).reduce(
    (total, item) =>
      total +
      1 +
      (item.definition.code === undefined ? 0 : getStoredCodeLength(item.definition.code)),
    -1,
  );
  return { least, exact };
};

describe("the least TLA+ length of a program", () => {
  it("counts a reference at the length of the name that compaction gives it", () => {
    const lengths = getLengths(() => [
      ["Abc", numeral(1)],
      [LONG_NAME, numeral(1)],
      ["Rrr", apply("G", [ref(LONG_NAME), numeral(2)])],
    ]);
    expect(lengths.least).toBeLessThanOrEqual(lengths.exact);
  });

  it("counts a hook's reference and its Program name as one definition", () => {
    const lengths = getLengths(() => [
      ["Aaa", apply("G", [ref("SourceUnits"), string(PAD)])],
      ["Bbb", apply("G", [ref("ProgramSourceUnits"), string(PAD)])],
    ]);
    expect(lengths.least).toBeLessThanOrEqual(lengths.exact);
  });

  it("counts a string and the units it folds to as one definition", () => {
    const lengths = getLengths(() => [
      ["Ccc", apply("G", [apply("N", [string("xyz")]), string(PAD)])],
      ["Ddd", apply("G", [codeUnits("xyz"), string(PAD)])],
    ]);
    expect(lengths.least).toBeLessThanOrEqual(lengths.exact);
  });

  it("counts a string value and the Str of its units as one definition", () => {
    const lengths = getLengths(() => [
      ["Eee", apply("G", [apply("SV", [string("uvw")]), string(PAD)])],
      ["Fff", apply("G", [apply("Str", [codeUnits("uvw")]), string(PAD)])],
    ]);
    expect(lengths.least).toBeLessThanOrEqual(lengths.exact);
  });

  it("counts an empty string and an empty tuple as one definition", () => {
    const lengths = getLengths(() => [
      ["Hhh", apply("G", [apply("N", [string("")]), string(PAD)])],
      ["Iii", apply("G", [tuple([]), string(PAD)])],
    ]);
    expect(lengths.least).toBeLessThanOrEqual(lengths.exact);
  });

  it("gives the exact length of a program that compaction can't shorten", () => {
    const lengths = getLengths(() => [
      [
        "Abc",
        apply("G", [apply("SV", [string("")]), apply("H", [apply("N", [string("")])]), ref("Rrr")]),
      ],
      ["Rrr", apply("H", [string(PAD)])],
      ["Sss", apply("H", [string("q")])],
    ]);
    expect(lengths.least).toBe(lengths.exact);
  });

  const getSequences = (getSequence: () => CodeNode) =>
    getLengths(() =>
      Array.from({ length: 6 }, (_value, index): [string, CodeNode] => [
        `Seq${index}`,
        apply("G", [getSequence(), numeral(index)]),
      ]),
    );
  const TEXT = "abcdefghijklmnop";

  it("counts repeated units at the length of the name that compaction gives them", () => {
    const lengths = getSequences(() => codeUnits(TEXT));
    expect(lengths.least).toBeLessThanOrEqual(lengths.exact);
  });

  it("counts a repeated string at the length of the name that compaction gives its units", () => {
    const lengths = getSequences(() => apply("N", [string(TEXT)]));
    expect(lengths.least).toBeLessThanOrEqual(lengths.exact);
  });

  it("counts repeated numbers at the length of the name that compaction gives them", () => {
    const lengths = getSequences(() =>
      tuple([0.5, 1.5, 2.5, 3.5, 4.5, 5.5].map((value) => numeral(value))),
    );
    expect(lengths.least).toBeLessThanOrEqual(lengths.exact);
  });
});
