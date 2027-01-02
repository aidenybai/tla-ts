import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getKinds = (rules: string) =>
  `LET rules == ${rules} IN [i \\in DOMAIN rules |-> rules[i].k] \\o <<>>`;

// https://drafts.csswg.org/css-syntax-3/#consume-block-contents
it("tells declarations from rules in a block", async () => {
  const cases = [
    ["a: b; c { d: e }", '<<"declaration", "qualified">>'],
    ["a:hover { b: c }", '<<"qualified">>'],
    ["--a: { b: c }", '<<"declaration">>'],
    ["@media x { a: b } @y;", '<<"at", "at">>'],
    ["bad; a: b", '<<"declaration">>'],
    ["--a:hover { b: c } d: e", '<<"declaration">>'],
  ];
  expect(
    await print(
      cases.map((entry) => getKinds(`ParserItems(CssTokensOf(N("${entry[0]}")), 1, <<>>)`)),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => entry[1]));
});

it("reads the rules of a style sheet and of a list of rules", async () => {
  const text = 'CssTokensOf(N("<!-- a {} --> --b:c {} d"))';
  expect(
    await print(
      [`Len(ParserRules(${text}, 1, TRUE, <<>>))`, `Len(ParserRules(${text}, 1, FALSE, <<>>))`],
      { isNative: true },
    ),
  ).toEqual(["1", "2"]);
});

it("tells a feature's word in a view from the same word of another feature", async () => {
  const getValue = (feature: string, words: string) =>
    `CssMediaFeature(CssTokensOf(N("${feature}")), CssViewport \\o ${words}).value`;
  const reduced = '<<N("prefers-reduced-motion:reduce")>>';
  expect(
    await print(
      [
        getValue("prefers-reduced-motion: reduce", reduced),
        getValue("prefers-reduced-motion", reduced),
        getValue("prefers-reduced-data: reduce", reduced),
        getValue("prefers-reduced-motion: reduce", "<<>>"),
        getValue("prefers-color-scheme: light", '<<N("prefers-color-scheme:dark")>>'),
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE", "FALSE", "FALSE"]);
});

it("compares aspect ratios of zeros and of numbers below zero", async () => {
  const getValue = (feature: string) =>
    `CssMediaFeature(CssTokensOf(N("${feature}")), CssViewport).value`;
  expect(
    await print(
      [
        getValue("min-aspect-ratio: 0/0"),
        getValue("max-aspect-ratio: 0/0"),
        getValue("aspect-ratio: 0/0"),
        getValue("min-aspect-ratio: calc(-1)/2"),
        getValue("max-aspect-ratio: 2/calc(-1)"),
        `CssMediaFeature(CssTokensOf(N("aspect-ratio > -1")), CssViewport) = Absent`,
      ],
      { isNative: true },
    ),
  ).toEqual(["FALSE", "TRUE", "FALSE", "TRUE", "TRUE", "TRUE"]);
});

// https://compat.spec.whatwg.org/#css-pseudo-element-aliases
it("reads the legacy name of a placeholder as the standard one", async () => {
  const getName = (name: string) => `CssPseudoElement(CssTokensOf(N("${name}"))[1]).name`;
  expect(
    await print(
      [
        `${getName("-WebKit-Input-Placeholder")} = N("placeholder")`,
        `${getName("-webkit-other")} = N("-webkit-other")`,
      ],
      { isNative: false },
    ),
  ).toEqual(["TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-syntax-3/#anb-microsyntax
it("counts children from a step far below zero", async () => {
  const getFound = (step: string) =>
    `LET nth == CssAnB(CssTokensOf(N("${step}"))) IN {n \\in 1..3 : CssIsNth(nth[1], nth[2], n)}`;
  expect(
    await print(
      [
        "3n-2147483647",
        "3n-2147483648",
        "3n -2147483648",
        "3n - 2147483648",
        "-2147483648n+2",
        "2n+1",
        "-n+2",
      ].map(getFound),
      { isNative: true },
    ),
  ).toEqual(["{2}", "{1}", "{1}", "{1}", "{2}", "{1, 3}", "{1, 2}"]);
});

// https://drafts.csswg.org/selectors-4/#the-lang-pseudo
it("matches no language whose tag has a part of more than eight letters", async () => {
  const getMatch = (tag: string) => `CssMatchesLang(<<N("fr")>>, N("${tag}"))`;
  expect(
    await print([getMatch("fr-standard"), getMatch("fr-ninechars"), getMatch("de")], {
      isNative: true,
    }),
  ).toEqual(["TRUE", "FALSE", "FALSE"]);
});
