import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { createRecord, createTuple, isElementOf, type MixedSetValue } from "../../src/values";

const countSharedReads = (memberCount: number) => {
  const shared = createTuple([createTuple([1])]);
  const range = shared.range;
  let reads = 0;
  Object.defineProperty(shared, "range", {
    get: () => {
      reads++;
      return range;
    },
  });
  const createState = (id: number) =>
    createRecord([
      ["heap", shared],
      ["id", id],
    ]);
  const set: MixedSetValue = {
    kind: "MixedSet",
    elements: Array.from({ length: memberCount }, (_value, index) => createState(index)),
  };
  expect(isElementOf(createState(memberCount), set)).toBe(false);
  return reads;
};

describe("membership in an unsorted set literal", () => {
  it("walks a part that every member shares as often for 50 members as for 5", () => {
    expect(countSharedReads(50)).toBe(countSharedReads(5));
  });

  it.each([
    [
      '<<F>> \\in {<<{1}>>, <<"a">>}',
      'Attempted to check equality of string "a" with non-string:\n{1, 2}',
    ],
    [
      "UNION {{<<{1}>>}, {<<{2}>>, <<[k \\in {} |-> 0]>>}, {<<F>>}}",
      "Attempted to check equality of the set {1} with the value:\n<<>>",
    ],
  ])(
    "makes each member the receiver of a failing comparison, as TLC's ValueVec#search does: %s",
    async (expression, message) => {
      const printed: string[] = [];
      const result = await check({
        source: `---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = x /\\ LET F == {t \\in 1..2 : PrintT(<<"p", t>>)} IN PrintT(${expression})\n====`,
        config: "INIT Init\nNEXT Next",
        onPrint: (text) => printed.push(text),
      });
      expect(result.failure?.message).toContain(message);
      expect(printed).toEqual(['<<"p", 1>>', '<<"p", 2>>']);
    },
  );
});
