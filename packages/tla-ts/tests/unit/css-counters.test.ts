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
  expect(await print(checks, { isNative: true })).toEqual(rows.map(() => "TRUE"));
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
    { style: "ethiopic-numeric", value: 0, text: "0" },
  ]));

// https://drafts.csswg.org/css-counter-styles-3/#limited-chinese
it("leaves out the digit of ten and joins zeros in Chinese numbers", () =>
  checkTexts([
    { style: "simp-chinese-informal", value: 15, text: "十五" },
    { style: "simp-chinese-formal", value: 1005, text: "壹仟零伍" },
    { style: "simp-chinese-formal", value: 7865, text: "柒仟捌佰陆拾伍" },
  ]));

// https://drafts.csswg.org/css-counter-styles-3/#extended-range-optional
it("writes numbers past four digits in the long styles", () =>
  checkTexts([
    { style: "korean-hanja-formal", value: 10_000, text: "壹萬" },
    { style: "simp-chinese-informal", value: 20_010, text: "二万零十" },
    { style: "trad-chinese-informal", value: -10_000, text: "負一萬" },
  ]));

// https://drafts.csswg.org/css-counter-styles-3/#hebrew
it("writes Hebrew numbers up to six digits", () =>
  checkTexts([
    { style: "hebrew", value: 10_999, text: "י׳תתקצט" },
    { style: "hebrew", value: 15_000, text: "טו׳" },
    { style: "hebrew", value: 999_999, text: "תתקצט׳תתקצט" },
    { style: "hebrew", value: 1_000_000, text: "1000000" },
  ]));

// https://drafts.csswg.org/css-counter-styles-3/#additional-predefined
it("knows the ready-made counter styles", () =>
  checkTexts([
    { style: "fullwidth-decimal", value: 12, text: "１２" },
    { style: "hangul", value: 15, text: "가가" },
    { style: "urdu", value: 10, text: "۱۰" },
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

// https://github.com/web-platform-tests/wpt/tree/master/css/css-counter-styles/counter-style-at-rule
it("falls back for a zero that a wider range lets in", () =>
  checkTexts(
    [
      { style: "wide", value: -2, text: "-፪" },
      { style: "wide", value: 0, text: "0" },
    ],
    "@counter-style wide { system: extends ethiopic-numeric; range: -5 5; }",
  ));

it("pads by grapheme clusters", () =>
  checkTexts(
    [
      { style: "marked", value: 1, text: "ooa\u0304" },
      { style: "marked", value: 6, text: "oa\u0304a\u0301" },
    ],
    "@counter-style marked { system: alphabetic; symbols: 'a\u0304' 'a\u0301' 'a\u030c' 'a\u0300'; pad: 3 o; }",
  ));

it("computes math functions in descriptors with the initial font size", () =>
  checkTexts(
    [
      { style: "roman", value: 6, text: "**VI" },
      { style: "roman", value: 7, text: "7" },
      { style: "pair", value: 2, text: "g" },
      { style: "sum", value: 5, text: "cb" },
    ],
    [
      "@counter-style roman { system: extends upper-roman; range: calc(2 - sign(100em - 1px)) calc(5 + sign(100em - 1px)); pad: calc(3 + sign(100em - 1px)) '*'; }",
      "@counter-style pair { system: fixed calc(1 + sign(100em - 1px)); symbols: g h; }",
      "@counter-style sum { system: additive; additive-symbols: calc(2 + sign(100em - 1px)) c, 2 b, 1 a; }",
    ].join(" "),
  ));

// https://drafts.csswg.org/css-values-4/#calc-range
it("counts a weight that math takes below zero as zero", () =>
  checkTexts(
    [
      { style: "marks", value: 0, text: "X" },
      { style: "marks", value: -2, text: "-II" },
    ],
    "@counter-style marks { system: additive; additive-symbols: 1 I, calc(-1) X; range: infinite infinite }",
  ));

it("points the arrows of disclosures along the lines and the blocks", async () => {
  const getArrows = (mode: string, direction: string) =>
    `TallyArrowsIn(N("${mode}"), N("${direction}") = N("rtl"))`;
  const modes = ["horizontal-tb", "vertical-rl", "vertical-lr", "sideways-rl", "sideways-lr"];
  const printed = await print(
    modes.flatMap((mode) => [getArrows(mode, "ltr"), getArrows(mode, "rtl")]),
    { isNative: false },
  );
  const getUnits = (text: string) =>
    `<<${text
      .split("")
      .map((unit) => `<<${unit.charCodeAt(0)}>>`)
      .join(", ")}>>`;
  expect(printed).toEqual(
    ["▸▾", "◂▾", "▾◂", "▴◂", "▾▸", "▴▸", "▾◂", "▴◂", "▴▸", "▾▸"].map(getUnits),
  );
});

// https://drafts.csswg.org/css-content-3/#quotes-property
it("takes quotation marks from the longest tag of a language that has its own", async () => {
  const rows = [
    ["en-US", "“”‘’"],
    ["", "“”‘’"],
    ["zz", "“”‘’"],
    ["fr", "«»«»"],
    ["fr-FR", "«»«»"],
    ["fr-CA", "«»”“"],
    ["zh-TW", "「」『』"],
    ["zh-Hans", "“”‘’"],
    ["de-1996-u-co-phonebk", "„“‚‘"],
  ];
  const checks = rows.map(
    (row) =>
      `QuoteMarks(WebLower(N("${row[0]}"))) = <<${row[1]
        .split("")
        .map((mark) => `<<${mark.charCodeAt(0)}>>`)
        .join(", ")}>>`,
  );
  expect(await print(checks, { isNative: false })).toEqual(rows.map(() => "TRUE"));
});
