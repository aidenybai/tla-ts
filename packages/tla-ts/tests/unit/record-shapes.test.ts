import { describe, expect, it } from "vite-plus/test";
import { check, parseModule } from "../../src";
import type { Expression } from "../../src/ast";
import { getFieldSelector } from "../../src/evaluate";
import { decodeGraph, encodeGraph } from "../../src/graph-codec";
import {
  compareValues,
  createSortedRecord,
  createTuple,
  formatValue,
  getPlainValues,
  getRecordShape,
  hasShapedNames,
  PLAIN_VALUE_REVIVER,
  updateFunction,
  type Value,
} from "../../src/values";

const checkPrinted = async (expression: string) => {
  const prints: string[] = [];
  const result = await check({
    source: `---- MODULE Spec ----
EXTENDS Naturals, TLC
VARIABLE v
Short == [b |-> "short", c |-> 2]
Long == [a |-> 1, b |-> "long", c |-> 3, d |-> 4]
Written == [d |-> "written", a |-> 5]
Init == v = 0 /\\ PrintT(${expression})
Next == UNCHANGED v
====`,
    config: "INIT Init\nNEXT Next",
    onPrint: (text) => prints.push(text),
  });
  return [result.status, ...prints];
};

describe("record shapes", () => {
  it.each([
    ["<<Short.b, Long.b, Short.c, Long.c>>", '<<"short", "long", 2, 3>>'],
    ["<<Written.a, Written.d>>", '<<5, "written">>'],
    ["[Long EXCEPT !.c = 30, !.a = @ + 1].c", "30"],
    ["[Long EXCEPT !.c = 30, !.a = @ + 1].a", "2"],
    ['[Written EXCEPT !.d = "changed"]', '[a |-> 5, d |-> "changed"]'],
    ['LET r == [Short EXCEPT !.b = "again"] IN <<r.b, r.c>>', '<<"again", 2>>'],
    ["{r.b : r \\in {Short, Long}}", '{"short", "long"}'],
    ['[x \\in {"b", "c"} |-> x].c', '"c"'],
    [
      "{[Short EXCEPT !.c = 3], Short, [Short EXCEPT !.c = 1]}",
      '{[b |-> "short", c |-> 1], [b |-> "short", c |-> 2], [b |-> "short", c |-> 3]}',
    ],
  ])("reads %s", async (expression, printed) => {
    expect(await checkPrinted(expression)).toEqual(["success", printed]);
  });
});

const isFieldAccess = (node: object): node is Expression & { kind: "FieldAccess" } =>
  "kind" in node && node.kind === "FieldAccess";

const findFieldAccess = (node: unknown): (Expression & { kind: "FieldAccess" }) | undefined => {
  if (typeof node !== "object" || node === null) return undefined;
  if (isFieldAccess(node)) return node;
  for (const inner of Object.values(node)) {
    const found = findFieldAccess(inner);
    if (found !== undefined) return found;
  }
  return undefined;
};

const readField = (record: Value, field: string) => {
  const access = findFieldAccess(parseModule(`---- MODULE M ----\nF(r) == r.${field}\n====`));
  if (access === undefined) throw new Error("no field access");
  return getFieldSelector(access)(record);
};

describe("records that a revived graph gives", () => {
  const names = ["a", "b", "c", "d"];
  const revive = (): Value => {
    const decoded = decodeGraph(
      encodeGraph(
        getPlainValues([createSortedRecord(names, [1, "long", 3, 4], getRecordShape(names))]),
      ),
      PLAIN_VALUE_REVIVER,
    );
    if (!Array.isArray(decoded)) throw new Error("the graph holds no values");
    return decoded[0];
  };

  it("read each field", () => {
    const revived = revive();
    expect(names.map((name) => readField(revived, name))).toEqual([1, "long", 3, 4]);
  });

  it("change a field and keep the others", () => {
    const changed = updateFunction(revive(), ["c"], 0, () => 30);
    expect(formatValue(changed)).toBe('[a |-> 1, b |-> "long", c |-> 30, d |-> 4]');
    expect(names.map((name) => readField(changed, name))).toEqual([1, "long", 30, 4]);
  });

  it("compare as records of their names do", () => {
    const fresh = createSortedRecord(names, [1, "long", 3, 5], getRecordShape(names));
    expect(compareValues(revive(), fresh)).toBeLessThan(0);
    expect(compareValues(fresh, revive())).toBeGreaterThan(0);
    const other = createSortedRecord(["a", "c"], [1, 3], getRecordShape(["a", "c"]));
    expect(compareValues(revive(), other)).toBeGreaterThan(0);
  });
});

describe("records' shapes as the differential mode checks them", () => {
  const names = ["a", "b"];
  const shaped = createSortedRecord(names, [1, 2], getRecordShape(names));
  const misshaped = createSortedRecord(names, [1, 2], getRecordShape(["a", "c"]));

  it("hold a record of its shape and one of none", () => {
    const unshaped = createSortedRecord(names, [1, 2]);
    expect(hasShapedNames(createTuple([shaped, unshaped]), new WeakSet())).toBe(true);
  });

  it("find a record of another shape's id within a value", () => {
    expect(hasShapedNames(misshaped, new WeakSet())).toBe(false);
    expect(hasShapedNames(createTuple([shaped, createTuple([misshaped])]), new WeakSet())).toBe(
      false,
    );
  });
});
