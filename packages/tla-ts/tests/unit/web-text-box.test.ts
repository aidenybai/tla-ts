import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getStyle = (edge: string, trim = "none", mode = "horizontal-tb") =>
  `((N("text-box-edge") :> N("${edge}")) @@ (N("text-box-trim") :> N("${trim}")) @@ (N("writing-mode") :> N("${mode}")) @@ (N("font-size") :> N("100px")) @@ (N("font-family") :> N("Ahem")) @@ (N("line-height") :> N("2")))`;

const getReach = (style: string, isStart: string) =>
  `TrimReach(${style}, ${style}, ${isStart}) \\div 64`;

const getInline = (style: string) =>
  `LET font == TrimInline(${style}, LayoutFont(${style})) IN <<font.ascent \\div 64, font.descent \\div 64>>`;

const CASES: readonly (readonly [string, string])[] = [
  [getReach(getStyle("auto"), "TRUE"), "80"],
  [getReach(getStyle("auto"), "FALSE"), "20"],
  [getReach(getStyle("alphabetic"), "FALSE"), "0"],
  [getReach(getStyle("alphabetic"), "TRUE"), "80"],
  [getReach(getStyle("cap"), "FALSE"), "20"],
  [getReach(getStyle("ex alphabetic", "none", "vertical-lr"), "TRUE"), "0"],
  [getInline(getStyle("alphabetic", "trim-both")), "<<80, 0>>"],
  [getInline(getStyle("alphabetic", "trim-start")), "<<80, 20>>"],
  [getInline(getStyle("alphabetic", "trim-start", "vertical-lr")), "<<80, 0>>"],
];

it("trims to the metrics over and under text", async () => {
  const printed = await print(
    CASES.map((one) => one[0]),
    { isNative: false },
  );
  expect(printed).toEqual(CASES.map((one) => one[1]));
});
