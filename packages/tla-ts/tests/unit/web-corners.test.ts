import { describe, expect, it } from "vite-plus/test";
import { compareBlended, compareSketches, paintSketch, WIDTH } from "../../scripts/wpt-painter";
import { print } from "./web-harness";

const getNumber = (value: number) => `StrToNum(N("${value}"))`;

const getList = (values: readonly number[]) => `<<${values.map(getNumber).join(", ")}>>`;

const getPairs = (pairs: readonly (readonly number[])[]) => `<<${pairs.map(getList).join(", ")}>>`;

const BOX = getList([0, 0, 100, 100]);

const FLAT = getList([0, 0, 0, 0]);

const NOTCHES = "<<NumNeg(PosInf), NumNeg(PosInf), NumNeg(PosInf), NumNeg(PosInf)>>";

const getRow = (kind: string, contours: number[][] | null, hole: number[][] | null) => ({
  kind,
  corner: [0, 0],
  key: [0],
  quad: [0, 0, 40, 0, 40, 40, 0, 40],
  size: [40, 40],
  groups: [],
  clips: [],
  masks: [],
  veils: [],
  alpha: 1,
  cover: "",
  color: "rgb(0, 0, 0)",
  fill: kind === "root" ? "transparent" : "rgb(0, 0, 0)",
  area: "border-box",
  ground: null,
  contours,
  hole,
  radii: [0, 0, 0, 0, 0, 0, 0, 0],
  borders: [0, 0, 0, 0],
  paddings: [0, 0, 0, 0],
  styles: ["none", "none", "none", "none"],
  colors: ["", "", "", ""],
  backdrop: null,
  frame: null,
  content: null,
  rest: "",
});

const getSketch = (contour: number[] | null, hole: number[] | null) =>
  JSON.stringify([
    getRow("root", null, null),
    getRow(
      "box",
      contour === null ? null : [contour, contour, contour],
      hole === null ? null : [hole],
    ),
  ]);

const isInked = (sketch: string, across: number, down: number) =>
  paintSketch(sketch, () => undefined).pixels[down * WIDTH + across] === 0;

describe("shaped corners", () => {
  it.each([true, false])("keeps opposite corners apart (native: %s)", async (isNative) => {
    const opposite = getPairs([
      [80, 80],
      [0, 0],
      [80, 80],
      [0, 0],
    ]);
    const getFirst = (curve: string) =>
      `LayoutUnits(RimFitted(${opposite}, ${getList([100, 100])}, <<${curve}, ${curve}, ${curve}, ${curve}>>)[1][1])`;
    expect(
      await print(["NumNeg(PosInf)", "NumNeg(OneNum)", "PosZero"].map(getFirst), { isNative }),
    ).toEqual([String(50 * 64), String(Math.floor(50 * Math.SQRT2 * 64)), String(80 * 64)]);
  });

  it.each([true, false])("cuts each corner out of an edge (native: %s)", async (isNative) => {
    const pairs = getPairs([
      [40, 40],
      [40, 40],
      [40, 40],
      [40, 40],
    ]);
    const getWinding = (outs: string, across: number, down: number) =>
      `PathWinding(${getList([across, down])}, PathLoop([points |-> RimOutline(${BOX}, ${pairs}, ${NOTCHES}, ${outs})])) > 0`;
    const inner = getList([-5, -5, -5, -5]);
    const gone = getList([-20, -20, -20, -20]);
    expect(
      await print(
        [
          getWinding(FLAT, 50, 10),
          getWinding(FLAT, 10, 10),
          getWinding(inner, 50, 50),
          getWinding(inner, 44, 44),
          getWinding(gone, 30, 50),
          getWinding(gone, 50, 50),
        ],
        { isNative },
      ),
    ).toEqual(["TRUE", "FALSE", "TRUE", "FALSE", "FALSE", "FALSE"]);
  });

  it.each([true, false])("notes corners that a style names (native: %s)", async (isNative) => {
    expect(
      await print(
        ["corner: bevel 40px", "corner-top: 4px", "border-radius: 4px", "color: red"].map(
          (style) => `RimIsInText(N("${style}"))`,
        ),
        { isNative },
      ),
    ).toEqual(["TRUE", "TRUE", "TRUE", "FALSE"]);
  });
});

describe("shaped borders", () => {
  const square = `[pieces |-> PathPieces(RimCorners(${getList([0, 0, 20, 20])}, RimSquare)), isEvenOdd |-> FALSE]`;
  const getRoom = (far: number) =>
    `LET room == ShapedRoom([x |-> 0, y |-> 0, w |-> 0, h |-> 0], [shape |-> ${square}, far |-> ${getNumber(far)}], ${getList([0, 0])}) IN <<room.x \\div 64, room.y \\div 64, room.w \\div 64, room.h \\div 64>>`;

  it.each([true, false])("grows with the miters of its stroke (native: %s)", async (isNative) => {
    expect(await print([0, 5].map(getRoom), { isNative })).toEqual([
      "<<0, 0, 20, 20>>",
      "<<-5, -5, 30, 30>>",
    ]);
  });
});

describe("the painter's contours", () => {
  it("fills what an edge winds around once", () => {
    const crossed = [0, 0, 40, 0, 40, 40, 0, 40, 0, 0, 0, 20, 20, 20, 20, 0, 0, 0];
    expect(isInked(getSketch(crossed, null), 10, 10)).toBe(false);
    expect(isInked(getSketch(crossed, null), 30, 10)).toBe(true);
  });

  it("cuts a shadow by the box that casts it", () => {
    const hole = [10, 10, 30, 10, 30, 30, 10, 30];
    expect(isInked(getSketch(null, hole), 20, 20)).toBe(false);
    expect(isInked(getSketch(null, hole), 5, 20)).toBe(true);
  });

  it("shows a border outside of its inner path", () => {
    const loops = [[10, 10, 30, 10, 30, 30, 10, 30]];
    const mask = [{ isEvenOdd: false, isOutside: true, loops, masks: [] }];
    const sketch = JSON.stringify([{ ...getRow("box", null, null), masks: [mask] }]);
    expect(isInked(sketch, 20, 20)).toBe(false);
    expect(isInked(sketch, 5, 20)).toBe(true);
  });

  it("blends the pixels that an edge crosses", () => {
    const getHalf = (edge: number) => getSketch([0, 0, edge, 0, edge, 40, 0, 40], null);
    expect(compareSketches(getHalf(20.3), getHalf(20.6), () => undefined)).toMatchObject({
      kind: "different",
      pixels: 40,
      difference: 255,
    });
    expect(compareBlended(getHalf(20.3), getHalf(20.6), () => undefined)).toMatchObject({
      kind: "different",
      pixels: 40,
      difference: 64,
    });
  });
});

// https://drafts.csswg.org/css-masking-1/#the-clip-path
it("has the boxes of an inline box that one line holds", async () => {
  const getOuts = (word: string, ends: string) =>
    `[i \\in 1..4 |-> NumToInt(RimOuts([k |-> "inline", ends |-> ${ends}, edges |-> [margin |-> <<64, 0, 0, 0>>, border |-> <<128, 0, 0, 0>>, padding |-> <<192, 0, 0, 0>>]], N("${word}"))[i])] = `;
  const whole = "<<TRUE, TRUE>>";
  expect(
    await print(
      [
        `${getOuts("margin-box", whole)}<<1, 0, 0, 0>>`,
        `${getOuts("padding-box", whole)}<<-2, 0, 0, 0>>`,
        `${getOuts("content-box", whole)}<<-5, 0, 0, 0>>`,
        `${getOuts("content-box", "<<TRUE, FALSE>>")}<<0, 0, 0, 0>>`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE"]);
});

// https://drafts.csswg.org/css-ui-4/#outline-props
it("tells when an outline's inner curve isn't its outer one less its width", async () => {
  const getNested = (outs: readonly number[]) =>
    `LET four(side) == <<side, side, side, side>>
     IN RimIsNested(four(<<NumFromInt(10), NumFromInt(10)>>), <<NumFromInt(50), NumFromInt(50)>>, <<${outs.map((out) => `four(NumFromInt(${out}))`).join(", ")}>>)`;
  expect(
    await print(
      [
        [200, 0],
        [2, 0],
        [0, -5, -20],
      ].map(getNested),
      { isNative: false },
    ),
  ).toEqual(["FALSE", "TRUE", "TRUE"]);
});
