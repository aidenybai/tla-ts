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
    false,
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

// https://drafts.csswg.org/css-nesting-1/#conditionals
it("keeps keyframes in a scope but not in a style rule", async () => {
  const rules = `CssRulesOf(N("@scope (.a) { @keyframes one {} } .a { @keyframes one {} @scope (.b) { @keyframes one {} } }"), FALSE)`;
  const printed = await print(
    [`<<Len(${rules}[1].rules), Len(${rules}[2].rules), Len(${rules}[2].rules[1].rules)>>`],
    false,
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
