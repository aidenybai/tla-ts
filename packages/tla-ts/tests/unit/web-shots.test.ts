import { expect, it } from "vite-plus/test";
import { paintSketch, WIDTH } from "../../scripts/wpt-painter";
import { getBox } from "./web-boxes";

const SHOT = {
  size: [20, 20],
  fit: "fill",
  position: "50% 50%",
  view: [0, 0, 1, 1],
  isClipped: false,
  isWhole: false,
  corner: [0, 0],
};

const getInks = (given: Partial<typeof SHOT>, points: number[][]) => {
  const rows = [getBox(0, 0, 20, "rgb(255, 0, 0)"), getBox(-10, 5, 5, "rgb(0, 0, 255)")];
  const shot = { ...SHOT, ...given, rows };
  const sketch = JSON.stringify([{ ...getBox(100, 100, 40, "transparent"), shot }]);
  const canvas = paintSketch(sketch, () => undefined);
  return points.map((point) =>
    canvas.pixels[point[1] * WIDTH + point[0]].toString(16).padStart(6, "0"),
  );
};

const RED = "ff0000";
const BLUE = "0000ff";
const WHITE = "ffffff";

// https://drafts.csswg.org/css-view-transitions-2/#capture-the-image-algorithm
it("scales the picture of an element with the ink around it", () => {
  const points = [
    [101, 101],
    [139, 139],
    [141, 120],
    [81, 111],
    [91, 111],
  ];
  expect(getInks({}, points)).toEqual([RED, RED, WHITE, BLUE, WHITE]);
});

it("shows nothing outside of a box that clips its picture", () => {
  const points = [
    [101, 101],
    [81, 111],
  ];
  expect(getInks({ isClipped: true }, points)).toEqual([RED, WHITE]);
});

it("places a picture that keeps its size", () => {
  const points = [
    [105, 120],
    [111, 111],
    [129, 129],
    [101, 116],
  ];
  expect(getInks({ fit: "none" }, points)).toEqual([WHITE, RED, RED, BLUE]);
});

it("leaves out what is outside of a page", () => {
  expect(getInks({ isWhole: true }, [[81, 111]])).toEqual([WHITE]);
});

// https://drafts.csswg.org/css-images-5/#propdef-object-view-box
it("fits the part of a picture that object-view-box gives", () => {
  const points = [
    [101, 139],
    [101, 61],
    [101, 59],
    [85, 81],
    [85, 101],
  ];
  const lower = { view: [0, 0.5, 1, 0.5] };
  expect(getInks(lower, points)).toEqual([RED, RED, WHITE, BLUE, WHITE]);
  expect(getInks({ ...lower, isClipped: true }, points)).toEqual([RED, WHITE, WHITE, WHITE, WHITE]);
});

it("paints a page's picture on a white canvas", () => {
  const root = { ...getBox(0, 0, 20, "transparent"), kind: "root", surface: "" };
  const shot = { ...SHOT, isWhole: true, rows: [root] };
  const ground = getBox(100, 100, 40, "rgb(255, 0, 0)");
  const getInk = (given: typeof SHOT) => {
    const sketch = JSON.stringify([
      ground,
      { ...ground, key: [2], fill: "transparent", shot: given },
    ]);
    return paintSketch(sketch, () => undefined).pixels[120 * WIDTH + 120];
  };
  expect(getInk(shot)).toBe(0xffffff);
  expect(getInk({ ...shot, isWhole: false })).toBe(0xff0000);
});

it("keeps a picture on the pixels that its element had in the page", () => {
  const box = getBox(0.4, 0, 20.125, "rgb(255, 0, 0)");
  const shot = { ...SHOT, size: [20.125, 20.125], corner: [0.4, 0], rows: [box] };
  const row = { ...getBox(23.4, 0, 20.125, "transparent"), shot };
  const canvas = paintSketch(JSON.stringify([row]), () => undefined);
  expect([22, 23, 43, 44].map((across) => canvas.pixels[10 * WIDTH + across])).toEqual([
    0xffffff, 0xff0000, 0xff0000, 0xffffff,
  ]);
});

it("shows a letter in an enlarged picture as it shows outside of one", () => {
  const getLetter = (quad: number[]) => ({
    ...getBox(0, 0, 10, ""),
    kind: "text",
    quad,
    size: [8, 17],
    letters: "o",
    advances: [],
    font: "16px 400 normal",
    rise: 14,
    isAhem: false,
    isTall: false,
  });
  const getLetterInks = (row: object) => {
    const canvas = paintSketch(JSON.stringify([row]), () => undefined);
    return [130, 139, 140, 141, 142].map(
      (line) => canvas.letters.get(canvas.pixels[line * WIDTH + 104])?.shape,
    );
  };
  const quad = [100, 100, 116, 100, 116, 151, 100, 151];
  const shot = { ...SHOT, size: [8, 17], rows: [getLetter([0, 0, 8, 0, 8, 17, 0, 17])] };
  const outside = getLetterInks(getLetter(quad));
  expect(outside.map((shape) => shape === undefined)).toEqual([false, false, false, true, true]);
  expect(getLetterInks({ ...getBox(0, 0, 1, "transparent"), quad, size: [8, 17], shot })).toEqual(
    outside,
  );
});
