import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getStyle = (orientation = "mixed", mode = "horizontal-tb") =>
  `((N("text-orientation") :> N("${orientation}")) @@ (N("writing-mode") :> N("${mode}")) @@ (N("font-size") :> N("100px")) @@ (N("font-family") :> N("Ahem")) @@ (N("line-height") :> N("2")) @@ (N("dominant-baseline") :> N("auto")))`;

const getHeight = (word: string, style = getStyle()) =>
  `LET style == ${style} IN BaselineAt(style, LayoutFont(style), N("${word}")) \\div 64`;

const CASES: readonly (readonly [string, string])[] = [
  [getHeight("alphabetic"), "0"],
  [getHeight("text-top"), "80"],
  [getHeight("text-bottom"), "-20"],
  [getHeight("central"), "30"],
  [getHeight("middle"), "40"],
  [getHeight("mathematical"), "40"],
  [getHeight("hanging"), "64"],
  [getHeight("central", getStyle("upright", "vertical-rl")), "0"],
  [getHeight("middle", getStyle("upright", "vertical-rl")), "0"],
  [getHeight("alphabetic", getStyle("mixed", "vertical-rl")), "-30"],
  [getHeight("middle", getStyle("mixed", "vertical-rl")), "10"],
  [
    `LET style == ${getStyle()} IN BaselineMain(style, LayoutFont(style)) = N("alphabetic")`,
    "TRUE",
  ],
  [
    `LET style == ${getStyle("mixed", "vertical-rl")} IN BaselineMain(style, LayoutFont(style)) = N("central")`,
    "TRUE",
  ],
  [
    `<<BaselineMade(50, 10, N("hanging")), BaselineMade(50, 10, N("central")), BaselineMade(50, 10, N("alphabetic"))>>`,
    "<<50, 20, -10>>",
  ],
];

it("places the baselines of text and of boxes without text", async () => {
  const printed = await print(
    CASES.map((one) => one[0]),
    false,
  );
  expect(printed).toEqual(CASES.map((one) => one[1]));
});
