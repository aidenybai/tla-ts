import { expect, it } from "vite-plus/test";
import { paintSketch, WIDTH } from "../../scripts/wpt-painter";
import { getBox } from "./web-boxes";

const INK = "008000";
const PAPER = "ffffff";

const getColumn = (row: object, across: number, places: readonly number[]) => {
  const canvas = paintSketch(
    JSON.stringify([{ ...getBox(0, 0, 60, "transparent"), ...row }]),
    () => undefined,
  );
  return places.map((down) => canvas.pixels[down * WIDTH + across].toString(16).padStart(6, "0"));
};

const TEXT = {
  kind: "text",
  color: "rgb(0, 128, 0)",
  letters: "X",
  advances: [],
  font: "20px 400 normal",
  isAhem: true,
  isTall: false,
};

// https://drafts.csswg.org/css-fonts-4/#font-metrics-override-desc
it("paints letters around their baseline, wherever a face puts it in the text's box", () => {
  const places = [23, 24, 43, 44];
  expect(getColumn({ ...TEXT, rise: 40 }, 10, places)).toEqual([PAPER, INK, INK, PAPER]);
});

it("paints letters that are higher than the text's box", () => {
  const row = { ...TEXT, quad: [0, 20, 60, 20, 60, 25, 0, 25], size: [60, 5], rise: 5 };
  expect(getColumn(row, 10, [8, 9, 28, 29])).toEqual([PAPER, INK, INK, PAPER]);
});

it("paints letters that are stretched along their line at their whole height", () => {
  const row = { ...TEXT, font: "5px 400 normal", stretch: 4, rise: 40 };
  expect(getColumn(row, 2, [23, 24, 43, 44])).toEqual([PAPER, INK, INK, PAPER]);
});

it("ends the letters without a descender at their baseline", () => {
  const getInks = (letters: string) =>
    getColumn({ ...TEXT, letters, isAhem: false, rise: 40 }, 10, [23, 24, 39, 40, 43, 44]).map(
      (ink) => ink !== PAPER,
    );
  expect(getInks("E")).toEqual([false, true, true, false, false, false]);
  expect(getInks("g")).toEqual([false, true, true, true, true, false]);
});

it("leaves the room that a justified line adds after or before a letter blank", () => {
  const getInks = (blank: number) =>
    [0, 19, 20, 39, 40, 59].map((across) => {
      const row = { ...TEXT, letters: "\u0645", blank, isAhem: false, rise: 40 };
      return getColumn(row, across, [30])[0] !== PAPER;
    });
  expect(getInks(40)).toEqual([true, true, false, false, false, false]);
  expect(getInks(-40)).toEqual([false, false, false, false, true, true]);
  expect(getInks(0)).toEqual([true, true, true, true, true, true]);
});

const getLine = (from: number[], end: number[]) => [...from, ...end, ...end];

const getTriangle = (width: number, height: number) => [
  0,
  0,
  ...getLine([0, 0], [width, 0]),
  ...getLine([width, 0], [0, height]),
  ...getLine([0, height], [0, 0]),
];

it("smears a letter that its font has no bold face for", () => {
  const outline = { scale: [0.02, 0.02], contours: [getTriangle(1000, 1500)], smear: 4 };
  const row = {
    ...TEXT,
    letters: "A",
    isAhem: false,
    advances: [20],
    outlines: [outline],
    rise: 40,
  };
  expect([0, 1, 22, 24, 25].map((across) => getColumn(row, across, [39])[0])).toEqual([
    INK,
    INK,
    INK,
    PAPER,
    PAPER,
  ]);
});

it("fills the outlines of a letter from a font's file, past the text's box too", () => {
  const outline = { scale: [0.02, 0.02], contours: [getTriangle(1000, 1500)] };
  const row = {
    ...TEXT,
    letters: "AB",
    advances: [30, 30],
    outlines: [null, outline],
    isAhem: false,
    quad: [0, 20, 60, 20, 60, 45, 0, 45],
    size: [60, 25],
    rise: 20,
  };
  expect(getColumn(row, 31, [10, 14, 39, 40])).toEqual([PAPER, INK, INK, PAPER]);
  expect(getColumn(row, 45, [20, 39])).toEqual([PAPER, INK]);
  expect(getColumn(row, 10, [30])).toEqual([PAPER]);
});

// https://drafts.csswg.org/css-writing-modes-4/#text-orientation
it("turns the letters of a vertical line, but not those that stand upright", () => {
  const outline = { scale: [0.02, 0.02], contours: [getTriangle(1000, 1500)] };
  const row = {
    ...TEXT,
    isAhem: false,
    isTall: true,
    advances: [60],
    rise: 40,
    middle: 30,
  };
  const getInks = (letter: object, down: number) =>
    [19, 20, 38, 47, 48].map(
      (across) => getColumn({ ...row, outlines: [letter] }, across, [down])[0] === INK,
    );
  expect(getInks(outline, 1)).toEqual([false, true, true, true, false]);
  expect(getInks(outline, 19)).toEqual([false, true, false, false, false]);
  const standing = { ...outline, origin: [500, 1500] };
  expect(getInks(standing, 1)).toEqual([false, true, false, false, false]);
  expect(getInks(standing, 29)).toEqual([false, true, true, false, false]);
});

// https://drafts.csswg.org/css-counter-styles-3/#simple-symbolic
it("leaves the look of a bullet to the browser, and its place within the marker", () => {
  const row = {
    ...getBox(20, 20, 20, "transparent"),
    ...TEXT,
    letters: "\u2022",
    quad: [20, 20, 30, 20, 30, 40, 20, 40],
    size: [10, 20],
    rise: 16,
  };
  const canvas = paintSketch(JSON.stringify([row]), () => undefined, { hasBoxLetters: true });
  const isUnknown = (across: number) => canvas.pixels[30 * WIDTH + across] < 0;
  expect([9, 10, 19, 30, 39, 40].map(isUnknown)).toEqual([false, true, true, true, true, false]);
});

it("draws the letters of a page's own font in the browser's comparison", () => {
  const outline = { scale: [0.02, 0.02], contours: [getTriangle(1000, 1500)] };
  const row = {
    ...TEXT,
    letters: "A",
    isAhem: false,
    advances: [20],
    outlines: [outline],
    rise: 40,
  };
  const sketch = JSON.stringify([{ ...getBox(0, 0, 60, "transparent"), ...row }]);
  const canvas = paintSketch(sketch, () => undefined, { hasBoxLetters: true });
  const inks = [1, 18].map((across) => canvas.pixels[15 * WIDTH + across].toString(16));
  expect(inks).toEqual([INK.replace(/^0+/, () => ""), PAPER]);
});
