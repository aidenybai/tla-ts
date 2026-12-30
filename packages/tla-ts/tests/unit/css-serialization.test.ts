import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getChecks = (rows: readonly (readonly string[])[]) =>
  rows.map((row) => {
    const value = `WebStyleValue(N("${row[0]}"), CssTokensOf(N("${row[1]}")))`;
    return row[2] === undefined
      ? `${value} = Absent`
      : `${value} = <<[name |-> N("${row[0]}"), value |-> N("${row[2]}")]>>`;
  });

const checkRows = async (rows: readonly (readonly string[])[]) =>
  expect(await print(getChecks(rows), true)).toEqual(rows.map(() => "TRUE"));

// https://drafts.csswg.org/css-values-5/#calc-mix
it("mixes calculations by their percentages", () =>
  checkRows([
    ["scale", "calc-mix(1 25%, 3 25%, 5, 7)", "calc(4)"],
    ["scale", "calc-mix(1 75%, 3 75%, 5, 7)", "calc(2)"],
    ["scale", "calc-mix(1 calc(150%), 3 100%)", "calc-mix(1 calc(150%), 3 100%)"],
    ["text-indent", "calc-mix(10px 75%, 3em 75%)", "calc-mix(10px 50%, 3em 50%)"],
    ["scale", "calc-mix(1 150%, 3)"],
  ]));

it("writes a clamp() that is open on one side as min() or max()", () =>
  checkRows([
    ["margin-top", "clamp(none, 2px, 3em)", "min(2px, 3em)"],
    ["margin-top", "clamp(1em, 2px, none)", "max(1em, 2px)"],
  ]));

// https://drafts.csswg.org/css-values-4/#ratios
it("writes both numbers of a ratio", () =>
  checkRows([
    ["aspect-ratio", "1.5", "1.5 / 1"],
    ["aspect-ratio", "16 / 9 auto", "auto 16 / 9"],
  ]));

// https://drafts.csswg.org/css-grid-2/#track-listing
it("takes one automatic repetition in a list of tracks", () =>
  checkRows([
    ["grid-template-rows", "subgrid [] [a]", "subgrid [] [a]"],
    ["grid-template-rows", "subgrid repeat(auto-fill, [a]) repeat(auto-fill, [b])"],
  ]));

// https://drafts.csswg.org/css-color-4/#the-hsl-notation
it("clamps the saturation of hsl() at zero, and leaves the parts of hwb() as they are", async () => {
  const rows = [
    [
      "hsla(calc(50deg + (sign(1em - 10px) * 10deg)) -100% 300% / 0.5)",
      "hsl(calc(50deg + (10deg * sign(1em - 10px))) 0 300 / 0.5)",
    ],
    ["hwb(none -6% 87%)", "hwb(none -6% 87%)"],
  ];
  const printed = await print(
    rows.map(
      (row) => `WebStyleValue(N("color"), CssTokensOf(N("${row[0]}")))[1].value = N("${row[1]}")`,
    ),
    true,
  );
  expect(printed).toEqual(["TRUE", "TRUE"]);
});
