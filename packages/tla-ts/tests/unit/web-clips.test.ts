import { expect, it } from "vite-plus/test";
import { paintSketch, WIDTH } from "../../scripts/wpt-painter";
import { getPlacement } from "../../scripts/wpt-regions";
import { getBox } from "./web-boxes";

const BLUE = "0000ff";
const RED = "ff0000";
const GREEN = "008000";
const WHITE = "ffffff";

const getColors = (rows: readonly object[], places: readonly (readonly number[])[]) => {
  const canvas = paintSketch(JSON.stringify(rows), () => undefined);
  return places.map((place) =>
    canvas.pixels[place[1] * WIDTH + place[0]].toString(16).padStart(6, "0"),
  );
};

const getBordered = (style: string, area: string) => ({
  ...getBox(0, 0, 100, "rgb(0, 0, 255)"),
  area,
  borders: [30, 30, 30, 30],
  styles: [style, style, style, style],
  colors: ["transparent", "transparent", "transparent", "transparent"],
});

const getText = (cutters: readonly string[]) => ({
  ...getBox(0, 40, 20, "transparent"),
  kind: "text",
  key: [2],
  color: "rgba(0, 0, 0, 0)",
  letters: "X",
  advances: [],
  font: "20px 400 normal",
  rise: 16,
  isAhem: true,
  isTall: false,
  cutters,
});

const EDGE = [50, 5];
const RIM = [50, 15];
const MIDDLE = [50, 50];

// https://drafts.csswg.org/css-backgrounds-4/#background-clip
it("clips a background to what a border paints, whatever its color", () => {
  const places = [EDGE, RIM, MIDDLE];
  expect(getColors([getBordered("solid", "border-area")], places)).toEqual([BLUE, BLUE, WHITE]);
  expect(getColors([getBordered("double", "border-area")], places)).toEqual([BLUE, WHITE, WHITE]);
  expect(getColors([getBordered("double", "border-box")], places)).toEqual([BLUE, BLUE, BLUE]);
});

it("clips a color with the last layer and each image with its own", () => {
  const row = {
    ...getBordered("solid", "border-area, content-box"),
    fill: "rgb(255, 0, 0)",
    backdrop: {
      images: "linear-gradient(rgb(0, 128, 0), rgb(0, 128, 0)), none",
      drawings: [null, null],
      moorings: [null, null],
      across: "0%",
      down: "0%",
      sizes: "auto",
      repeats: "repeat",
      origins: "padding-box",
      blends: "normal",
    },
  };
  expect(getColors([row], [RIM, MIDDLE])).toEqual([GREEN, RED]);
});

it("clips a background to the letters of the text that names its box", () => {
  const row = { ...getBox(0, 0, 100, "rgb(0, 0, 255)"), area: "text", name: "7" };
  const places = [
    [10, 50],
    [10, 70],
    [50, 50],
  ];
  expect(getColors([row, getText(["7"])], places)).toEqual([BLUE, WHITE, WHITE]);
  expect(getColors([row, getText(["8"])], places)).toEqual([WHITE, WHITE, WHITE]);
});

it("joins the border's area with that of the text", () => {
  const row = { ...getBordered("double", "border-area text"), name: "7" };
  const inBetween = [15, 50];
  expect(getColors([row, getText(["7"])], [EDGE, inBetween, MIDDLE])).toEqual([BLUE, BLUE, WHITE]);
  expect(getColors([row], [EDGE, inBetween, MIDDLE])).toEqual([BLUE, WHITE, WHITE]);
});

// https://drafts.csswg.org/compositing-2/#background-blend-mode
it("blends the images of a box with its color, and not with what the box is on", () => {
  const getBlended = (fill: string) => ({
    ...getBox(0, 0, 100, fill),
    backdrop: {
      images: "linear-gradient(rgb(255, 0, 0), rgb(255, 0, 0))",
      drawings: [null],
      moorings: [null],
      across: "0%",
      down: "0%",
      sizes: "auto",
      repeats: "repeat",
      origins: "padding-box",
      blends: "difference",
    },
  });
  const below = getBox(0, 0, 100, "rgb(0, 0, 255)");
  const getMiddle = (fill: string) => getColors([below, getBlended(fill)], [[50, 50]]);
  expect(getMiddle("rgb(255, 255, 0)")).toEqual(["00ff00"]);
  expect(getMiddle("transparent")).toEqual(["ff0000"]);
});

it("ends a clip without other edges where its one edge is", () => {
  const far = 4_194_304;
  const clip = { quad: [-far, -far, far, -far, far, 140, -far, 140], size: [2 * far, far + 140] };
  expect(getPlacement(clip, 16.5, 139.5)).toBeDefined();
  expect(getPlacement(clip, 16.5, 140.5)).toBeUndefined();
});

// https://drafts.csswg.org/css-overflow-4/#overflow-control
it("shows a picture past its box where nothing clips it", () => {
  const picture = {
    width: 40,
    height: 40,
    octets: new Uint8Array(40 * 40 * 4).map((_value, index) => (index % 4 === 3 ? 255 : 0)),
  };
  const box = {
    ...getBox(0, 0, 100, "transparent"),
    paddings: [40, 40, 40, 40],
    content: {
      source: "a",
      paint: "",
      fit: "none",
      position: "0% 0%",
      view: [0, 0, 1, 1],
      drawing: null,
    },
  };
  const getPixels = (row: object) => {
    const canvas = paintSketch(JSON.stringify([row]), () => picture);
    return [45, 65, 85].map((place) => canvas.pixels[place * WIDTH + place]);
  };
  expect(getPixels(box)).toEqual([0, 0xffffff, 0xffffff]);
  expect(getPixels({ ...box, isOpen: true })).toEqual([0, 0, 0xffffff]);
});
