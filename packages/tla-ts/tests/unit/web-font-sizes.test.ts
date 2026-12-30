import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getFace = (isAhem: boolean, scale = 1) =>
  `[face |-> Null, lookups |-> <<>>, font |-> Absent, isAhem |-> ${isAhem ? "TRUE" : "FALSE"}, ranges |-> <<>>,
    scale |-> CssRatio(${scale * 10}, 10), high |-> CssRatio(${isAhem ? 8 : 5}, 10), cap |-> CssRatio(${isAhem ? 8 : 9}, 10),
    ascent |-> CssRatio(${isAhem ? 8 : 9}, 10), descent |-> CssRatio(2, 10), gap |-> PosZero]`;

const getScale = (face: string, value: string) =>
  `CssNumberText(FontAdjusted(${face}, N("${value}")).scale)`;

// https://drafts.csswg.org/css-fonts-5/#font-size-adjust-prop
it("scales a font until its metric is the asked share of the font size", async () => {
  const rows = [
    [getFace(true), "none", "1"],
    [getFace(true), "0.2", "0.25"],
    [getFace(true), "1.6", "2"],
    [getFace(false), "1", "2"],
    [getFace(false), "cap-height 0.45", "0.5"],
    [getFace(true), "ch-width 2", "2"],
    [getFace(false), "ch-width 2", "4"],
    [getFace(false), "ic-width 2", "2"],
    [getFace(true), "0", "0"],
  ];
  const checks = rows.map((row) => `${getScale(row[0], row[1])} = N("${row[2]}")`);
  expect(await print(checks, false)).toEqual(rows.map(() => "TRUE"));
});

// https://drafts.csswg.org/css-fonts-5/#font-size-adjust-prop
it("puts the asked share in place of the font's own size-adjust", async () => {
  const face = getFace(true, 1.5);
  const checks = [`${getScale(face, "none")} = N("1.5")`, `${getScale(face, "0.8")} = N("1")`];
  expect(await print(checks, false)).toEqual(["TRUE", "TRUE"]);
});
