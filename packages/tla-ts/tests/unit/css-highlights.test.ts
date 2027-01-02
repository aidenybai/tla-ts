import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getSpecificity = (selector: string) =>
  `LET list == CssParse(N("${selector}")) IN IF list = Absent THEN Absent ELSE CssSpecificity(list[1])`;

// https://drafts.csswg.org/css-pseudo-4/#selectordef-highlight-highlight-name-selector
it("takes an asterisk for all custom highlights, which counts for nothing", async () => {
  const selectors = ["::highlight(*)", "div::highlight(*)", "div::highlight(one)"];
  const invalid = ["::highlight()", "::highlight(* one)", "::highlight(**)", "::selection(*)"];
  expect(await print([...selectors, ...invalid].map(getSpecificity), { isNative: true })).toEqual([
    "<<0, 0, 0>>",
    "<<0, 0, 1>>",
    "<<0, 0, 2>>",
    ...invalid.map(() => "Absent"),
  ]);
});

it("applies a rule with an asterisk to custom highlights alone", async () => {
  const targets = ["::highlight(one)", "::highlight(\\\\*)", "::selection", ""];
  expect(
    await print(
      targets.map((target) => `CssIsForAll(N("::highlight(*)"), <<>>, N("${target}"))`),
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE", "FALSE"]);
});

it("cuts a text where a highlight starts, from either end", async () => {
  const font =
    '[size |-> 1024, faces |-> <<>>, exact |-> Absent, advance |-> 512, ascent |-> 896, descent |-> 192, line |-> 1088, up |-> "none", high |-> 512]';
  const getCut = (isBack: string) =>
    `LET cut == ViewTextCut(0, N("abcd"), [x |-> 640, y |-> 0, w |-> 2048, h |-> 1088, from |-> 1, to |-> 5, hyphen |-> 0, case |-> N("none"), isShut |-> FALSE, isBack |-> ${isBack}, mode |-> N("horizontal-tb"), line |-> <<0, 0, 9, 9>>, font |-> ${font}], 2, 4) IN <<cut.x, cut.w, cut.from, cut.to, cut.line[1]>>`;
  expect(await print([getCut("FALSE"), getCut("TRUE")], { isNative: false })).toEqual([
    "<<1152, 1024, 2, 4, -512>>",
    "<<1152, 1024, 2, 4, -512>>",
  ]);
});
