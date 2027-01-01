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
    { isNative: false },
  );
  expect(printed).toEqual(CASES.map((one) => one[1]));
});

it("places ideographic baselines from a font's table, or an em apart, or at the edges of its text", async () => {
  const getPlaces = (bases: string) =>
    `LET font == [faces |-> <<[ranges |-> <<>>, scale |-> OneNum, font |-> [units |-> 1000, bases |-> ${bases}]]>>, size |-> 6400, up |-> "none", ascent |-> 5120, descent |-> 1280, high |-> 3200]
     IN [i \\in 1..4 |-> BaselineAt(Empty, font, <<N("ideographic-over"), N("ideographic"), N("ideographic-ink-over"), N("ideographic-ink")>>[i]) \\div 64] \\o <<>>`;
  const printed = await print(
    [
      getPlaces(
        '((N("idtp") :> 750) @@ (N("ideo") :> -50) @@ (N("icft") :> 650) @@ (N("icfb") :> 50))',
      ),
      getPlaces('(N("ideo") :> -50)'),
      getPlaces("<<>>"),
    ],
    { isNative: false },
  );
  expect(printed).toEqual(["<<75, -5, 65, 5>>", "<<95, -5, 95, -5>>", "<<80, -20, 80, -20>>"]);
});
