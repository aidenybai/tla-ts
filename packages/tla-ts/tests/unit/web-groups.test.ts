import { describe, expect, it } from "vite-plus/test";
import { mixBlended } from "../../scripts/wpt-blends";
import { readFilter } from "../../scripts/wpt-filters";
import { paintSketch, WIDTH } from "../../scripts/wpt-painter";
import { getSpread } from "../../scripts/wpt-regions";

const GROUP = {
  id: "1",
  alpha: 1,
  blend: "normal",
  filter: "none",
  references: [],
  backdrop: "none",
  backdropReferences: [],
  isRoot: false,
  axes: [1, 0, 0, 1],
  clips: [],
  masks: [],
  veils: [],
  box: null,
};

const getClip = (left: number, top: number, size: number) => ({
  quad: [left, top, left + size, top, left + size, top + size, left, top + size],
  size: [size, size],
  radii: [0, 0, 0, 0, 0, 0, 0, 0],
  contour: null,
});

const getBox = (kind: string, place: number, fill: string, groups: object[]) => ({
  kind,
  key: [place],
  ...getClip(place, place, 40),
  corner: [place, place],
  groups,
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

const getInks = (boxes: object[], ...points: number[]) => {
  const rows = [getBox("root", 0, "transparent", []), ...boxes];
  const canvas = paintSketch(JSON.stringify(rows), () => undefined);
  return points.map((point) => canvas.pixels[point * WIDTH + point].toString(16).padStart(6, "0"));
};

const RED = "rgb(255, 0, 0)";
const BLUE = "rgb(0, 0, 255)";

describe("painted frames", () => {
  it("shows a page in the content box of its element, as large as its zoom makes it", () => {
    const rows = [
      getBox("root", 0, "transparent", []),
      { ...getBox("box", 5, BLUE, []), ...getClip(5, 5, 5) },
    ];
    const page = { size: [20, 20], scale: 2, position: "50% 50%", view: [0, 0, 1, 1], rows };
    const frame = { ...getBox("box", 10, RED, []), page };
    expect(getInks([frame], 5, 15, 21, 29, 31, 45, 55)).toEqual([
      "ffffff",
      "ff0000",
      "0000ff",
      "0000ff",
      "ff0000",
      "ff0000",
      "ffffff",
    ]);
  });
});

describe("painted groups", () => {
  it("fades boxes of a group together", () => {
    const groups = [{ ...GROUP, alpha: 0.5 }];
    const boxes = [getBox("box", 10, RED, groups), getBox("box", 30, BLUE, groups)];
    expect(getInks(boxes, 20, 40, 60)).toEqual(["ff8080", "8080ff", "8080ff"]);
  });

  it("blends with what the same context has below", () => {
    const blended = { ...GROUP, id: "2", blend: "multiply" };
    const context = { ...GROUP, id: "3" };
    const ground = getBox("box", 10, "rgb(0, 255, 0)", []);
    expect(getInks([ground, getBox("box", 30, RED, [blended])], 40, 60)).toEqual([
      "000000",
      "ff0000",
    ]);
    expect(getInks([ground, getBox("box", 30, RED, [context, blended])], 40)).toEqual(["ff0000"]);
  });

  it("filters what's painted, and then clips it", () => {
    const blurred = { ...GROUP, filter: "blur(5px)" };
    const [edge, far] = getInks([getBox("box", 30, "rgb(0, 0, 0)", [blurred])], 28, 5);
    expect(edge).not.toBe("ffffff");
    expect(far).toBe("ffffff");
    const clipped = { ...blurred, clips: [getClip(30, 30, 40)] };
    expect(getInks([getBox("box", 30, "rgb(0, 0, 0)", [clipped])], 28)).toEqual(["ffffff"]);
  });

  it("filters what's behind a box within its border", () => {
    const glass = { ...GROUP, backdrop: "invert(1)", box: getClip(30, 30, 40) };
    const boxes = [getBox("box", 10, RED, []), getBox("box", 30, "transparent", [glass])];
    expect(getInks(boxes, 20, 40, 60)).toEqual(["ff0000", "00ffff", "000000"]);
  });

  it("mixes colors by the formulas of the modes", () => {
    const modes = ["screen", "overlay", "color-dodge", "difference", "exclusion", "luminosity"];
    expect(modes.map((mode) => mixBlended(mode, 0x804020, 0x2060c0).toString(16))).toEqual([
      "9088c8",
      "203091",
      "4080dc",
      "6020a0",
      "8070b0",
      "1858b8",
    ]);
  });

  it("refuses a filter that it doesn't know", () => {
    expect(readFilter("invert(1) url(#a)", [1, 0, 0, 1], [])).toBeUndefined();
    expect(readFilter("invert(1) blur(2px)", [1, 0, 0, 1], [])).toHaveLength(2);
    expect(readFilter("melt(1)", [1, 0, 0, 1], [])).toBeUndefined();
    expect(readFilter("none", [1, 0, 0, 1], [])).toEqual([]);
  });

  it("finds places in a box in perspective", () => {
    const box = { quad: [0, 0, 50, 0, 50, 50, 0, 100], size: [100, 100] };
    const middle = getSpread(box, 100 / 3, 100 / 3);
    expect([middle?.across, middle?.down].map((share) => share?.toFixed(6))).toEqual([
      "0.500000",
      "0.500000",
    ]);
    expect(getSpread(box, 40, 70)?.down).toBeGreaterThan(1);
  });
});
