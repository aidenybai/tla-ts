import { expect, it } from "vite-plus/test";
import { paintSketch, WIDTH } from "../../scripts/wpt-painter";

const getBox = (left: number, top: number, size: number, fill: string) => ({
  kind: "box",
  key: [1],
  quad: [left, top, left + size, top, left + size, top + size, left, top + size],
  size: [size, size],
  radii: [0, 0, 0, 0, 0, 0, 0, 0],
  corner: [left, top],
  groups: [],
  clips: [],
  masks: [],
  veils: [],
  alpha: 1,
  cover: "",
  color: "rgb(0, 0, 0)",
  fill,
  area: "border-box",
  ground: null,
  contours: null,
  hole: null,
  borders: [0, 0, 0, 0],
  paddings: [0, 0, 0, 0],
  styles: ["none", "none", "none", "none"],
  colors: ["", "", "", ""],
  backdrop: null,
  frame: null,
  content: null,
  rest: "",
});

const SHOT = { size: [20, 20], fit: "fill", position: "50% 50%", isClipped: false, isWhole: false };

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
