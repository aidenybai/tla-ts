import { describe, expect, it } from "vite-plus/test";
import { createSameHarness, observeInNode } from "./same-harness";

interface Base {
  body: string;
  given: string[];
}

const NUMBERS = ["0", "-0", "1", "-1", "2", "3", "0.1", "NaN", "Infinity", "-Infinity", "5e-324"];

const LISTS = NUMBERS.flatMap((left) => [
  `[${left}]`,
  ...NUMBERS.slice(0, 8).map((right) => `[${left}, ${right}, 1]`),
]);

const ITEMS = LISTS.map(
  (list) =>
    `${list}.map((value) => ({ price: value, count: 2, ...(value > 0 ? { note: "a" } : {}) }))`,
);

const BASES: Base[] = [
  {
    body: "(left: number, right: number) => (left < right ? left + 1 : Math.max(left, right) - 1)",
    given: NUMBERS.flatMap((left) => NUMBERS.map((right) => `${left}, ${right}`)),
  },
  {
    body: "(value: number | undefined, isKept: boolean) => { if (value === undefined || !isKept) return 0; return value > 0 && isKept ? value * 2 : value; }",
    given: [...NUMBERS, "undefined"].flatMap((value) => [`${value}, true`, `${value}, false`]),
  },
  {
    body: `(values: number[]) => { let sum = 0; let count = 0; for (const value of values) { if (value < 0) continue; sum += value; count += 1; } return { sum, count }; }`,
    given: ["[]", ...LISTS],
  },
  {
    body: `(items: { price: number; count: number; note?: string }[]) => items.filter((item) => item.price > 0 && item.count > 1).map((item) => ({ ...item, note: item.note ?? "none" }))`,
    given: ["[]", ...ITEMS],
  },
  {
    body: `(items: { price: number; count: number; note?: string }[]) => { const found = items.find((item) => item.price === 1); if (!found) throw new RangeError("none"); return found.note === "a" ? found : null; }`,
    given: ["[]", ...ITEMS],
  },
  {
    body: `(text: string, part: string) => (text.startsWith(part) ? text + part : text.trim().length > 1 ? part : null)`,
    given: ["", "a", "ab", " a ", "b"].flatMap((left) =>
      ["", "a", "ab"].map((right) => `"${left}", "${right}"`),
    ),
  },
];

const MUTATIONS = [
  [" < ", " <= "],
  [" > ", " >= "],
  [" === ", " !== "],
  [" === ", " == "],
  [" && ", " || "],
  [" || ", " && "],
  [" ?? ", " || "],
  [" + ", " - "],
  [" - 1", " - 2"],
  [" * 2", " / 0.5"],
  [" += ", " -= "],
  ["Math.max(left, right)", "Math.max(right, left)"],
  ["Math.max(left, right)", "left"],
  ["let sum = 0", "let sum = -0"],
  ["continue", "break"],
  ["continue;", ""],
  ["{ sum, count }", "{ count, sum }"],
  ['{ ...item, note: item.note ?? "none" }', '{ note: item.note ?? "none", ...item }'],
  [
    '{ ...item, note: item.note ?? "none" }',
    '{ note: item.note ?? "none", price: item.price, count: item.count }',
  ],
  ["? found :", "? { ...found } :"],
  ["RangeError", "Error"],
  ["!found", "found === undefined"],
  ["startsWith", "includes"],
  ["text + part", "part + text"],
  ["text.trim()", "text"],
];

describe("changed copies of a function", () => {
  const harness = createSameHarness();

  for (const base of BASES) {
    for (const [from, into] of MUTATIONS) {
      if (!base.body.includes(from)) continue;
      const changed = base.body.replace(from, into);
      it(`agrees with Node on ${changed}`, async () => {
        const source = `export const first = ${base.body};\nexport const second = ${changed};`;
        const found = await harness.compare(source, "first", "second");
        const observed = await observeInNode(
          source,
          ["first", "second"],
          found.kind === "different" ? [found.given] : base.given,
        );
        const isSame = observed.every((calls) => calls[0].join() === calls[1].join());
        expect(isSame).toBe(found.kind === "same");
      });
    }
  }
});
