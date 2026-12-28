import { describe, expect, it } from "vite-plus/test";
import { TlaComparisonError } from "../../src/errors";
import { createSameHarness, observeInNode } from "./same-harness";

const DECLARATIONS = `
  const change = (value: number) => value;
  const add = (total: number, value: number) => total + value;
  const fail = (): never => { throw new Error("low"); };
  const none = null as never;`;

const LISTS = ["([] as number[])", "[1, 2]", "values"];

const CALLBACK_METHODS = ["every", "filter", "find", "forEach", "map", "some"];

const ALL_METHODS = [...CALLBACK_METHODS, "concat", "includes", "push", "reduce", "slice"];

const NOT_CALLABLE = ["null", "undefined", "{}", "{ ...change }"];

const MODELLED = LISTS.flatMap((list) => [
  ...CALLBACK_METHODS.map((name) => `${list}.${name}(change)`),
  `${list}.map(String)`,
  `${list}.reduce(add, 0)`,
  `${list}.includes(1)`,
  `${list}.concat([3])`,
  `${list}.slice()`,
  `${list}.length`,
  `Array.isArray(${list})`,
  `[0, ...${list}]`,
  `for (const value of ${list}) change(value)`,
]).concat([
  "[].push()",
  "(undefined as number[] | undefined)?.map(fail())",
  '"".startsWith("a")',
  '"a".endsWith("")',
  '"a".includes("a")',
  '" a".trim()',
  '"A".toLowerCase()',
  '"a".toUpperCase()',
  '"a".length',
  "Math.max()",
  "Math.min(1, -0)",
  "Math.abs(-1)",
  "Math.ceil(0.5)",
  "Math.floor(0.5)",
  "Math.pow(2, 3)",
  "Math.round(0.5)",
  "Math.sqrt(-1)",
  "Math.trunc(0.5)",
  "Number.isNaN(1)",
  "Number(null)",
  "String(undefined)",
  "Boolean()",
  'new Error("low")',
  'RangeError("low")',
]);

const CHECKED = LISTS.flatMap((list) => [
  ...CALLBACK_METHODS.flatMap((name) =>
    NOT_CALLABLE.map((callback) => `${list}.${name}(${callback} as never)`),
  ),
  ...CALLBACK_METHODS.map((name) => `(${list}.${name} as () => unknown)()`),
  ...NOT_CALLABLE.map((callback) => `${list}.reduce(${callback} as never, 0)`),
  `${list}.reduce(add)`,
  `${list}.reduceRight(none, 0)`,
  `${list}.map.call(none, change)`,
  `${list}.flatMap(none)`,
  `${list}.sort(0 as never)`,
  `${list}.toSorted(0 as never)`,
  `${list}.with(5, 1)`,
  `${list}.concat(none)`,
  `${list}.length = -1`,
  `Array.from(${list}, 0 as never)`,
]).concat([
  ...ALL_METHODS.map((name) => `(none as number[]).${name}(change as never)`),
  "(none as number[]).length",
  "(none as string).length",
  "(none as string).trim()",
  '(none as string).startsWith("a")',
  "[...(none as number[])]",
  "Math.max(...(none as number[]))",
  "for (const value of none as number[]) change(value)",
  "const { length } = none as number[]",
  "({ ...none })",
  "(none as () => void)()",
  "(none as () => void)?.()",
  "new Array(-1)",
  "Array.from({ length: -1 })",
  '"a".startsWith(/a/ as never)',
  '"a".endsWith(/a/ as never)',
  '"a".includes(/a/ as never)',
  '"a".includes(none)',
  '"a".repeat(-1)',
  '"a".padEnd(2 ** 30)',
  '"a".normalize("a")',
  '"a".localeCompare("b", "?")',
  '"a".matchAll(/a/)',
  "String.fromCodePoint(-1)",
  "(1).toString(99)",
  "(1).toFixed(101)",
  "(1).toPrecision(0)",
  "(1).toExponential(-1)",
  'parseInt("1", 99)',
  'decodeURIComponent("%")',
  'JSON.parse("")',
  "Number({ valueOf: 1, toString: 1 } as never)",
  "Number(1n)",
  "Number(Symbol() as never)",
  "String(Symbol())",
  "String({ toString: 1, valueOf: 1 })",
  "`${{ toString: 1, valueOf: 1 }}`",
  "new Error({ toString: 1, valueOf: 1 } as never)",
  "new Error(Symbol() as never)",
  "Math.abs(1n as never)",
  "Math.max(1, Symbol() as never)",
  "Math.max(1n as never)",
  "+(1n as never)",
  "(1 as never) in (1 as never)",
  "({}) instanceof (1 as never)",
]);

const ORDERED = [
  ...ALL_METHODS.map((name) => `(none as number[]).${name}(fail())`),
  "[1].map(fail())",
  "([] as number[]).reduce(fail(), fail())",
  "(none as string).startsWith(fail())",
  '"a".startsWith(fail())',
  "(undefined as never as (value: number) => void)(fail())",
  "(none as { change: typeof change }).change(fail())",
  "({} as { change: typeof change }).change(fail())",
  "Math.abs(fail())",
  "Math.missing(fail())",
  "missing.change(fail())",
  "document.getElementById(fail())",
  "missing(fail())",
  "new Worker(fail())",
  "new Missing(fail())",
  "MediaError(fail())",
  "new Error(fail())",
];

describe("the checks a built-in makes before it does any work", () => {
  const harness = createSameHarness();

  const check = async (call: string, other: string) => {
    const source = `${DECLARATIONS}
      export const first = (values: number[]) => { ${call}; return "done"; };
      export const second = (values: number[]) => { ${other}; return "done"; };`;
    const observed = await observeInNode(source, ["first", "second"], ["[]", "[1, 2]"]);
    const outcome = await harness.compare(source, "first", "second").then(
      (comparison) => comparison.kind,
      (error: unknown) => (error instanceof TlaComparisonError ? "can't" : String(error)),
    );
    return { outcome, isSameInNode: observed.every((seen) => seen[0][0] === seen[1][0]) };
  };

  for (const call of MODELLED) {
    it(`agrees that ${call} does nothing else`, async () => {
      expect(await check(call, "")).toEqual({ outcome: "same", isSameInNode: true });
    });
  }

  for (const call of CHECKED) {
    it(`never agrees wrongly about ${call}`, async () => {
      const checked = await check(call, "");
      expect(["can't", checked.isSameInNode ? "same" : "different"]).toContain(checked.outcome);
    });
  }

  for (const call of ORDERED) {
    it(`never runs an argument too early in ${call}`, async () => {
      const checked = await check(call, "fail()");
      expect(["can't", checked.isSameInNode ? "same" : "different"]).toContain(checked.outcome);
    });
  }
});
