import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const VIEW = 'CssViewport \\o <<N("--narrow:true"), N("--wide:false"), N("--thumbs:supported")>>';

// https://drafts.csswg.org/mediaqueries-5/#custom-mq
it("matches a media query that names a condition", async () => {
  const getMatch = (query: string) =>
    `CssMediaMetIn(CssMediaQueries(CssTokensOf(N("${query}"))), ${VIEW})`;
  expect(
    await print(
      ["(--narrow)", "(--wide)", "not (--wide)", "(--missing)", "not (--missing)"].map(getMatch),
      { isNative: true },
    ),
  ).toEqual(["TRUE", "FALSE", "TRUE", "FALSE", "FALSE"]);
});

it("leaves custom media queries that lead to themselves undefined", async () => {
  const getRule = (name: string, query: string) =>
    `AliasMedia(CssTokensOf(N(" ${name} ${query}")))`;
  const rules = [
    getRule("--one", "(--two)"),
    getRule("--two", "(--one)"),
    getRule("--three", "true"),
    getRule("--four", "(--three)"),
  ];
  const table = ["--one", "--two", "--three", "--four"]
    .map((name, index) => `(N("${name}") :> ${rules[index]})`)
    .join(" @@ ");
  expect(
    await print(
      [
        `Range(AliasTold(${table}, DOMAIN (${table}), CssViewport)) = {N("--three:true"), N("--four:true")}`,
        `${getRule("--one", "true and (color)")} = Absent`,
        `${getRule("one", "true")} = Absent`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-conditional-3/#dom-css-supports
it("counts an unknown condition of @supports as false", async () => {
  const getSupport = (condition: string) =>
    `CssSupports(CssTokensOf(N("${condition}")), [CssContext EXCEPT !.known = ${VIEW}])`;
  expect(
    await print(
      [
        "(--thumbs)",
        "(--missing)",
        "not (--missing)",
        "unknown(a)",
        "not unknown(a)",
        "(color: red) and (--thumbs)",
      ].map(getSupport),
      { isNative: true },
    ),
  ).toEqual(["TRUE", "FALSE", "TRUE", "FALSE", "TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-conditional-5/#at-supports-condition
it("tells whether everything in a block is supported", async () => {
  const getHold = (block: string) => `AliasHolds(CssTokensOf(N("${block}")), 1)`;
  expect(
    await print(
      [
        "color: red; &:hover { color: blue }",
        "color: nonsense",
        "a:unheard-of { color: red }",
        "@media (color) { color: red }",
        "@nonsense x;",
      ].map(getHold),
      { isNative: true },
    ),
  ).toEqual(["TRUE", "FALSE", "FALSE", "TRUE", "FALSE"]);
});

// https://drafts.csswg.org/mediaqueries-5/#orientation
it("tells the orientation from the sides of the view", async () => {
  const getMatch = (query: string, width: number, height: number) =>
    `CssMediaMetIn(CssMediaQueries(CssTokensOf(N("(orientation: ${query})"))), <<NumFromInt(${width}), NumFromInt(${height})>>)`;
  expect(
    await print(
      [
        getMatch("landscape", 800, 600),
        getMatch("portrait", 800, 600),
        getMatch("portrait", 100, 100),
        getMatch("portrait", 100, 200),
        getMatch("landscape", 100, 200),
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "FALSE", "TRUE", "TRUE", "FALSE"]);
});
