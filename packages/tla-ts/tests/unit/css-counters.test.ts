import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

interface CounterRow {
  readonly style: string;
  readonly value: number;
  readonly text: string;
}

const checkTexts = async (rows: readonly CounterRow[], rules = "") => {
  const facts = `CssLaidEach(CssEmptyLaid, CssRulesOf(N("${rules}"), FALSE), CssOuterContext).facts`;
  const checks = rows.map(
    (row) =>
      `LET cx == [facts |-> ${facts}] IN TallyText(cx, TallyStyleOf(cx, CssTokensOf(N("${row.style}"))[1]), ${row.value}, {}) = <<${row.text
        .split("")
        .map((unit) => unit.charCodeAt(0))
        .join(", ")}>>`,
  );
  expect(await print(checks, true)).toEqual(rows.map(() => "TRUE"));
};

// https://github.com/web-platform-tests/wpt/tree/master/css/css-counter-styles
it("writes numbers in the predefined counter styles", () =>
  checkTexts([
    { style: "decimal-leading-zero", value: -9, text: "-9" },
    { style: "lower-roman", value: 3999, text: "mmmcmxcix" },
    { style: "upper-roman", value: 4001, text: "4001" },
    { style: "lower-alpha", value: 703, text: "aaa" },
    { style: "arabic-indic", value: 10, text: "١٠" },
    { style: "hebrew", value: 15, text: "טו" },
    { style: "ethiopic-numeric", value: 100, text: "፻" },
  ]));

// https://drafts.csswg.org/css-counter-styles-3/#limited-chinese
it("leaves out the digit of ten and joins zeros in Chinese numbers", () =>
  checkTexts([
    { style: "simp-chinese-informal", value: 15, text: "十五" },
    { style: "simp-chinese-formal", value: 1005, text: "壹仟零伍" },
    { style: "simp-chinese-formal", value: 7865, text: "柒仟捌佰陆拾伍" },
    { style: "korean-hanja-formal", value: 10_000, text: "一〇〇〇〇" },
  ]));

// https://drafts.csswg.org/css-counter-styles-3/#counter-style-system
it("ends loops of extended styles and of fallbacks at decimal", () =>
  checkTexts(
    [
      { style: "ring", value: 5, text: "5" },
      { style: "pair", value: 1, text: "x" },
      { style: "pair", value: 3, text: "3" },
      { style: "long", value: 61, text: "61" },
    ],
    [
      "@counter-style ring { system: extends knot; }",
      "@counter-style knot { system: extends ring; }",
      "@counter-style pair { system: fixed; symbols: x y; fallback: twin; }",
      "@counter-style twin { system: fixed; symbols: x y; fallback: pair; }",
      "@counter-style long { system: symbolic; symbols: x; }",
    ].join(" "),
  ));

it("signs and pads numbers", () =>
  checkTexts(
    [
      { style: "books", value: -7, text: "(07)" },
      { style: "books", value: 7, text: "0007" },
    ],
    "@counter-style books { system: extends decimal; negative: '(' ')'; pad: 4 '0'; }",
  ));
