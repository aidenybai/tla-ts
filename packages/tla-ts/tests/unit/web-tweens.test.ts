import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const parts = (name: string, text: string) =>
  `CssGivenParts(N("${name}"), CssNoSpace(CssTokensOf(N("${text}"))))`;

const printHalves = async (rows: readonly (readonly [string, string, string, string])[]) =>
  print(
    rows.map((row) => {
      const mixed = `TweenMerged(N("${row[0]}"), Absent, TweenBetween(TweenHalf), ${parts(row[0], row[1])}, ${parts(row[0], row[2])})`;
      return `LET mixed == ${mixed} IN IF mixed = Absent THEN "jumps" ELSE IF CssText(mixed) = N("${row[3]}") THEN "right" ELSE "wrong"`;
    }),
    { isNative: false },
  );

const TRACKS: readonly (readonly [string, string, string, string])[] = [
  ["grid-template-columns", "10px 1fr", "30px 3fr", "20px 2fr"],
  ["grid-template-columns", "10px 1fr", "30px 40px", "20px 40px"],
  ["grid-template-columns", "repeat(2, 10px)", "repeat(2, 30px)", "repeat(2, 20px)"],
];

// https://drafts.csswg.org/css-grid-2/#track-sizing
it("mixes the tracks of a grid one by one", async () => {
  expect(await printHalves(TRACKS)).toEqual(TRACKS.map(() => '"right"'));
});

it("doesn't mix track lists of other lengths or repetitions", async () => {
  const rows = [
    ["grid-template-columns", "10px", "30px 40px", ""],
    ["grid-template-columns", "repeat(2, 10px)", "repeat(3, 30px)", ""],
  ] as const;
  expect(await printHalves(rows)).toEqual(['"jumps"', '"jumps"']);
});

const SHAPES: readonly (readonly [string, string, string, string])[] = [
  [
    "clip-path",
    "path('M 5 5 q 0 80 10 10')",
    "shape(from 15px 15px, curve by 20px 0px with 10px 60px)",
    "shape(from 10px 10px, curve by 15px 5px with 5px 70px)",
  ],
  [
    "clip-path",
    "shape(from 5px 5px, hline to 5px, vline to -5px, close)",
    "path('M 15 15 H 25 V -15 Z')",
    "shape(from 10px 10px, hline to 15px, vline to -10px, close)",
  ],
  [
    "clip-path",
    "shape(from 5px 5px, arc to 15px 15px of 10px large)",
    "path('M 5 5 A 20 30 60 0 1 25 15')",
    "shape(from 5px 5px, arc to 20px 15px of 15px 20px cw large rotate 30deg)",
  ],
  [
    "clip-path",
    "polygon(0px 0px, 9px 0px, 9px 9px)",
    "polygon(round 8px, 0px 0px, 9px 0px, 9px 9px)",
    "polygon(round 4px, 0px 0px, 9px 0px, 9px 9px)",
  ],
];

// https://drafts.csswg.org/css-shapes-1/#funcdef-shape
it("mixes shape() with path(), and fills in what a shape leaves out", async () => {
  expect(await printHalves(SHAPES)).toEqual(SHAPES.map(() => '"right"'));
});

it("doesn't mix commands to a point with commands by a distance", async () => {
  const rows = [
    ["clip-path", "path('M 9 9 h 5')", "shape(from 9px 9px, hline to 5px)", ""],
    ["clip-path", "path(evenodd, 'M 0 0 L 9 9')", "shape(from 0px 0px, line to 9px 9px)", ""],
  ] as const;
  expect(await printHalves(rows)).toEqual(['"jumps"', '"jumps"']);
});

// https://drafts.csswg.org/css-nesting-1/#conditionals
it("keeps keyframes in a scope but not in a style rule", async () => {
  const rules = `CssRulesOf(N("@scope (.a) { @keyframes one {} } .a { @keyframes one {} @scope (.b) { @keyframes one {} } }"), FALSE)`;
  const printed = await print(
    [`<<Len(${rules}[1].rules), Len(${rules}[2].rules), Len(${rules}[2].rules[1].rules)>>`],
    { isNative: false },
  );
  expect(printed).toEqual(["<<1, 1, 0>>"]);
});

// https://drafts.csswg.org/css-transforms-2/#interpolation-of-3d-matrices
it("turns around one axis between two rotations around it", async () => {
  const rows = [
    ["rotate", "10deg", "50deg", "30deg"],
    ["rotate", "none", "x 90deg", "1 0 0 45deg"],
  ] as const;
  expect(await printHalves(rows)).toEqual(['"right"', '"right"']);
});

// https://drafts.csswg.org/css-values-4/#combine-mixed
it("writes an end of a move with the percentage that it goes to", async () => {
  const getEnd = (end: number, from: string, target: string) =>
    `CssText(CssGivenParts(N("translate"), CssNoSpace(CssTokensOf(CssText(LET mixed == TweenGo(N("translate"), Absent, TweenBetween(NumFromInt(${end})), [text |-> Absent, parts |-> ${parts("translate", from)}], [text |-> Absent, parts |-> ${parts("translate", target)}]) IN CssShortest(N("translate"), mixed.parts))))))`;
  const rows = [
    [0, "480px 400px 320px", "240% 160%", "calc(0% + 480px) calc(0% + 400px) 320px"],
    [1, "480px 400px 320px", "240% 160%", "240% 160%"],
    [0, "none", "8px 80% 800px", "0px 0%"],
    [1, "0px 40px 60px", "none", "0px"],
    [1, "calc(100px + 50%) 300px 300px", "200px 50% 100px", "calc(0% + 200px) 50% 100px"],
  ] as const;
  const printed = await print(
    rows.map((row) => `${getEnd(row[0], row[1], row[2])} = N("${row[3]}")`),
    { isNative: false },
  );
  expect(printed).toEqual(rows.map(() => "TRUE"));
});

it("writes the sides of an inset with the percentages that they go to", async () => {
  const getEnd = (from: string, target: string) =>
    `TweenIsTurning(N("clip-path"), ${parts("clip-path", from)}, ${parts("clip-path", target)})`;
  const printed = await print(
    [
      getEnd("inset(50px)", "inset(10px calc(100% - 210px) 5px 10px)"),
      getEnd("inset(50px)", "inset(10px 20px)"),
      getEnd("inset(calc(10% + 50px))", "inset(20%)"),
    ],
    { isNative: false },
  );
  expect(printed).toEqual(["TRUE", "FALSE", "FALSE"]);
});
