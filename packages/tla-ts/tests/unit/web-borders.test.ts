import { expect, it } from "vite-plus/test";
import { compareSketches, paintSketch, WIDTH } from "../../scripts/wpt-painter";
import { getBox } from "./web-boxes";

const getSides = (style: string, color: string, places: readonly number[]) => {
  const sketch = JSON.stringify([
    {
      ...getBox(0, 0, 100, "transparent"),
      borders: [10, 10, 10, 10],
      styles: [style, style, style, style],
      colors: [color, color, color, color],
    },
  ]);
  const canvas = paintSketch(sketch, () => undefined);
  return places.map((place) => canvas.pixels[place * WIDTH + 50].toString(16).padStart(6, "0"));
};

const OUTER_TOP = 2;
const INNER_TOP = 7;
const INNER_BOTTOM = 92;
const OUTER_BOTTOM = 97;
const PLACES = [OUTER_TOP, INNER_TOP, INNER_BOTTOM, OUTER_BOTTOM];

// https://chromium.googlesource.com/chromium/src/+/main/third_party/blink/renderer/core/paint/box_border_painter.cc
it("gives a border of black two shades that differ from black", () => {
  expect(getSides("groove", "rgb(0, 0, 0)", PLACES)).toEqual([
    "545454",
    "a8a8a8",
    "545454",
    "a8a8a8",
  ]);
  expect(getSides("ridge", "rgb(0, 0, 0)", PLACES)).toEqual([
    "a8a8a8",
    "545454",
    "a8a8a8",
    "545454",
  ]);
});

it("darkens one side of a border and lightens the other, unless it is very light", () => {
  const ends = [OUTER_TOP, OUTER_BOTTOM];
  expect(getSides("inset", "rgb(0, 128, 0)", ends)).toEqual(["002c00", "00d400"]);
  expect(getSides("outset", "rgb(0, 128, 0)", ends)).toEqual(["00d400", "002c00"]);
  expect(getSides("inset", "rgb(255, 255, 255)", ends)).toEqual(["ababab", "ffffff"]);
  expect(getSides("solid", "rgb(0, 128, 0)", ends)).toEqual(["008000", "008000"]);
});

it("goes on with a wavy line from one box to the next", () => {
  const getWave = (left: number, width: number) => ({
    ...getBox(left, 0, width, "transparent"),
    quad: [left, 0, left + width, 0, left + width, 30, left, 30],
    size: [width, 30],
    borders: [30, 0, 0, 0],
    styles: ["wavy", "", "", ""],
    colors: ["rgb(0, 128, 0)", "", "", ""],
    phase: left,
  });
  const getDifferences = (...boxes: readonly (readonly [number, number])[]) =>
    compareSketches(
      JSON.stringify(boxes.map((box) => getWave(box[0], box[1]))),
      JSON.stringify([getWave(0, 100)]),
      () => undefined,
    );
  expect(getDifferences([0, 50], [50, 50])).toEqual(getDifferences([0, 100]));
  expect(getDifferences([0, 50])).not.toEqual(getDifferences([0, 100]));
  const canvas = paintSketch(JSON.stringify([getWave(0, 100)]), () => undefined);
  expect([5, 15, 25].map((down) => canvas.pixels[down * WIDTH + 15] === 0x00_80_00)).toEqual([
    false,
    false,
    true,
  ]);
});
