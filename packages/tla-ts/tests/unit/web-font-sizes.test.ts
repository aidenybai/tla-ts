import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getFace = (options: { isAhem: boolean }, scale = 1) =>
  `[face |-> Null, lookups |-> <<>>, font |-> Absent, isAhem |-> ${options.isAhem ? "TRUE" : "FALSE"}, ranges |-> <<>>,
    scale |-> CssRatio(${scale * 10}, 10), high |-> CssRatio(${options.isAhem ? 8 : 5}, 10), cap |-> CssRatio(${options.isAhem ? 8 : 9}, 10),
    ascent |-> CssRatio(${options.isAhem ? 8 : 9}, 10), descent |-> CssRatio(2, 10), gap |-> PosZero]`;

const getScale = (face: string, value: string) =>
  `CssNumberText(FontAdjusted(${face}, N("${value}")).scale)`;

// https://drafts.csswg.org/css-fonts-5/#font-size-adjust-prop
it("scales a font until its metric is the asked share of the font size", async () => {
  const rows = [
    [getFace({ isAhem: true }), "none", "1"],
    [getFace({ isAhem: true }), "0.2", "0.25"],
    [getFace({ isAhem: true }), "1.6", "2"],
    [getFace({ isAhem: false }), "1", "2"],
    [getFace({ isAhem: false }), "cap-height 0.45", "0.5"],
    [getFace({ isAhem: true }), "ch-width 2", "2"],
    [getFace({ isAhem: false }), "ch-width 2", "4"],
    [getFace({ isAhem: false }), "ic-width 2", "2"],
    [getFace({ isAhem: true }), "0", "0"],
  ];
  const checks = rows.map((row) => `${getScale(row[0], row[1])} = N("${row[2]}")`);
  expect(await print(checks, { isNative: false })).toEqual(rows.map(() => "TRUE"));
});

// https://drafts.csswg.org/css-fonts-5/#font-size-adjust-prop
it("puts the asked share in place of the font's own size-adjust", async () => {
  const face = getFace({ isAhem: true }, 1.5);
  const checks = [`${getScale(face, "none")} = N("1.5")`, `${getScale(face, "0.8")} = N("1")`];
  expect(await print(checks, { isNative: false })).toEqual(["TRUE", "TRUE"]);
});

// https://w3c.github.io/mathml-core/#the-math-script-level-property
it("scales scripts in math by the constants of their font", async () => {
  const getShare = (above: number, depth: number, scripts: string) =>
    `CssNumberText(FontDeeper(NumFromInt(${above}), NumFromInt(${depth}), ${scripts})) = `;
  const scripts = '<<StrToNum(N("0.8")), StrToNum(N("0.4"))>>';
  expect(
    await print(
      [
        `${getShare(0, 1, scripts)}N("0.8")`,
        `${getShare(0, 2, scripts)}N("0.4")`,
        `${getShare(1, 2, scripts)}N("0.5")`,
        `${getShare(2, 3, scripts)}N("0.71")`,
        `${getShare(0, 2, "Absent")}N("0.5041")`,
      ],
      { isNative: true },
    ),
  ).toEqual(Array.from({ length: 5 }, () => "TRUE"));
});
