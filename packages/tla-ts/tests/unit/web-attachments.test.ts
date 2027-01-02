import { describe, expect, it } from "vite-plus/test";
import { paintSketch, WIDTH } from "../../scripts/wpt-painter";
import { print } from "./web-harness";

const FRAGMENT =
  "[x |-> 10, y |-> 20, w |-> 100, h |-> 80, border |-> <<1, 2, 3, 4>>, padding |-> <<5, 6, 7, 8>>, range |-> <<0, 0, 50, 200>>, scroll |-> <<10, 30>>]";

const HALVES = "linear-gradient(to right, rgb(255, 0, 0) 50%, rgb(0, 0, 255) 50%)";

const getBox = (kind: string, left: number, mooring: number[] | null, ground: number[] | null) => ({
  kind,
  key: [0],
  quad: [left, 0, left + 100, 0, left + 100, 50, left, 50],
  size: [100, 50],
  groups: [],
  clips: [],
  masks: [],
  veils: [],
  alpha: 1,
  cover: "",
  color: "rgb(0, 0, 0)",
  corner: [left, 0],
  fill: "rgb(0, 255, 0)",
  area: "border-box",
  ground,
  contours: null,
  hole: null,
  radii: [0, 0, 0, 0, 0, 0, 0, 0],
  borders: [0, 0, 0, 0],
  paddings: [0, 0, 0, 0],
  styles: ["none", "none", "none", "none"],
  colors: ["", "", "", ""],
  backdrop: {
    images: HALVES,
    drawings: [null],
    moorings: [mooring],
    across: "0%",
    down: "0%",
    sizes: "auto",
    repeats: "no-repeat",
    origins: "padding-box",
    blends: "normal",
  },
  frame: null,
  content: null,
  rest: "",
});

const ROOT = { ...getBox("root", 0, null, null), fill: "transparent", backdrop: null };

const getInk = (box: ReturnType<typeof getBox>, across: number, down: number) =>
  paintSketch(JSON.stringify([ROOT, box]), () => undefined)
    .pixels[down * WIDTH + across].toString(16)
    .padStart(6, "0");

describe("attached backgrounds", () => {
  it.each([true, false])("moves with what a box scrolls (native: %s)", async (isNative) => {
    expect(
      await print(
        ["padding-box", "content-box", "border-box"].map(
          (origin) => `SketchScrolled(${FRAGMENT}, N("${origin}"))`,
        ),
        { isNative },
      ),
    ).toEqual(["<<-6, -29, 144, 276>>", "<<2, -24, 130, 264>>", "<<-10, -30, 150, 280>>"]);
  });

  it("spreads an image over the area that holds it", () => {
    expect(getInk(getBox("box", 20, null, null), 60, 10)).toBe("ff0000");
    expect(getInk(getBox("box", 20, [-20, 0, 60, 50], null), 60, 10)).toBe("00ff00");
    expect(getInk(getBox("box", 20, [-20, 0, 60, 50], null), 40, 10)).toBe("0000ff");
  });

  it("puts the fixed background of a body from the body's own corner", () => {
    expect(getInk(getBox("body", 20, [-20, 0, 800, 600], null), 399, 300)).toBe("ff0000");
    expect(getInk(getBox("body", 20, [-20, 0, 800, 600], null), 401, 300)).toBe("0000ff");
  });

  it("paints only the contents that show", () => {
    expect(getInk(getBox("box", 0, null, [10, 10, 20, 20]), 15, 15)).toBe("ff0000");
    expect(getInk(getBox("box", 0, null, [10, 10, 20, 20]), 35, 15)).toBe("ffffff");
  });
});

// https://drafts.csswg.org/css-tables-3/#drawing-cell-backgrounds
it("places the background of a row in a cell by the row", async () => {
  const cell = `[k |-> "box", node |-> [type |-> "object", id |-> 7], x |-> 6400, y |-> 640, w |-> 1280, h |-> 2560, moor |-> <<-6400, 0, 12800, 1280>>]`;
  expect(
    await print(
      [
        `SketchMooring([s |-> [objs |-> <<>>], doc |-> Null], ${cell}, Null, N("scroll"), N("padding-box"))`,
      ],
      { isNative: false },
    ),
  ).toEqual(["<<-6400, 0, 12800, 1280>>"]);
});
