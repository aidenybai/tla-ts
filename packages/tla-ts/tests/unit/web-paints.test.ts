import { expect, it } from "vite-plus/test";
import { getDrawingShade, getPaintShade } from "../../scripts/wpt-paints";
import { runDrawing } from "../../scripts/wpt-sieves";
import type { Reference } from "../../scripts/wpt-filters";
import type { Drawing, Paint } from "../../scripts/wpt-paints";
import type { Primitive } from "../../scripts/wpt-primitives";
import { print } from "./web-harness";

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const RED = 0xff0000;
const LIME = 0x00ff00;
const PURPLE = 0x800080;

const readNothing = () => undefined;

const getBox = (left: number, right: number, paint: Paint) => ({
  isEvenOdd: false,
  edges: [
    [0, 10, left, 0, 1],
    [0, 10, right, 0, -1],
  ],
  paint,
  alpha: 1,
  clips: [],
});

const getGradient = (spread: string, stops: number[][]): Paint => ({
  kind: "linear",
  inverse: IDENTITY,
  from: [0, 0],
  to: [10, 0],
  start: 0,
  end: 0,
  spread,
  stops,
});

const HARD_STOPS = [
  [0, 255, 0, 0, 1],
  [0.5, 255, 0, 0, 1],
  [0.5, 0, 255, 0, 1],
  [1, 0, 255, 0, 1],
];

// https://svgwg.org/svg2-draft/pservers.html#LinearGradientElementSpreadMethodAttribute
it.each([
  ["pad", [RED, LIME, LIME, LIME]],
  ["repeat", [RED, LIME, RED, LIME]],
  ["reflect", [RED, LIME, LIME, RED]],
])("spreads a gradient by %s", (spread, expected) => {
  const gradient = getGradient(spread, HARD_STOPS);
  expect(
    [2, 8, 12, 18].map((across) => getPaintShade(gradient, across, 5, readNothing)?.value),
  ).toEqual(expected);
});

it("mixes the colors between two stops of a gradient", () => {
  const stops = [
    [0, 255, 0, 0, 1],
    [1, 0, 0, 255, 1],
  ];
  expect(getPaintShade(getGradient("pad", stops), 5, 5, readNothing)).toEqual({
    value: PURPLE,
    alpha: 1,
  });
});

it("repeats the tile of a pattern in every direction", () => {
  const drawing: Drawing = {
    size: [10, 10],
    pixels: [10, 10],
    shapes: [
      getBox(0, 5, { kind: "color", color: [255, 0, 0, 255] }),
      getBox(5, 10, { kind: "color", color: [0, 255, 0, 255] }),
    ],
  };
  const pattern: Paint = { kind: "image", inverse: IDENTITY, isRepeated: true, drawing };
  expect(
    [-3, 2, 13, 18].map((across) => getPaintShade(pattern, across, -4, readNothing)?.value),
  ).toEqual([LIME, RED, RED, LIME]);
});

it("stretches a picture over the size of its paint", () => {
  const octets = Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255);
  const picture: Paint = { kind: "picture", inverse: IDENTITY, size: [10, 10], source: "two" };
  const readPicture = () => ({ width: 2, height: 1, octets });
  expect(
    [-1, 2, 7, 11].map((across) => getPaintShade(picture, across, 5, readPicture)?.value),
  ).toEqual([undefined, RED, LIME, undefined]);
});

it("leaves a drawing clear outside of the clips of its shapes", () => {
  const shape = getBox(0, 10, { kind: "color", color: [255, 0, 0, 255] });
  const clip = getBox(0, 5, { kind: "color", color: [0, 0, 0, 255] });
  const drawing = { size: [10, 10], pixels: [10, 10], shapes: [{ ...shape, clips: [clip] }] };
  expect([2, 8].map((across) => getDrawingShade(drawing, across, 5, readNothing).alpha)).toEqual([
    1, 0,
  ]);
});

it("clips a shape by any of some parts, each with cuts of its own", () => {
  const getCut = (left: number, right: number) =>
    getBox(left, right, { kind: "color", color: [0, 0, 0, 255] });
  const shape = {
    ...getBox(0, 10, { kind: "color", color: [255, 0, 0, 255] }),
    clips: [{ any: [[getCut(0, 4), getCut(2, 10)], [getCut(6, 8)]] }],
  };
  const drawing: Drawing = { size: [10, 10], pixels: [10, 10], shapes: [shape] };
  expect(
    [1, 3, 5, 7, 9].map((across) => getDrawingShade(drawing, across, 5, readNothing).alpha),
  ).toEqual([0, 1, 0, 1, 0]);
});

// https://svgwg.org/svg2-draft/types.html#presentation-attribute-css-value
it("cuts pixels, and reads attributes, as the runner's shapes do", async () => {
  const getRow = (left: number, right: number) =>
    `CanvasFillShape(PathPieces(RimCorners(<<IntV(${left}).value, IntV(0).value, IntV(${right}).value, IntV(1).value>>, RimSquare)), FALSE)`;
  expect(
    await print(
      [
        `CanvasClipCover([any |-> <<<<${getRow(0, 2)}, ${getRow(1, 4)}>>, <<${getRow(3, 4)}>>>>], <<0, 0, 4, 1>>)`,
        `SvgHintValue(N("clip-path"), N("inset(0 50 0 0)"))[1].value = N("inset(0px 50px 0px 0px)")`,
        `SvgHintValue(N("transform"), N("rotate(90,)")) = <<>>`,
        `SvgHintValue(N("transform"), N("rotate(90)"))[1].value = N("rotate(90deg)")`,
      ],
      { isNative: false },
    ),
  ).toEqual(["<<0, 256, 0, 256>>", "TRUE", "TRUE", "TRUE"]);
});

it("spreads the gradients of canvases like those of pages", async () => {
  const places = ['StrToNum(N("1.25"))', 'StrToNum(N("2.25"))', 'StrToNum(N("-0.25"))'];
  const printed = await print(
    ["pad", "repeat", "reflect"].map(
      (spread) =>
        `<<${places.map((place) => `CssNumberText(CanvasSpreadAt(N("${spread}"), ${place}))`).join(", ")}>>`,
    ),
    { isNative: false },
  );
  const getText = (text: string) =>
    `<<${Array.from(text, (letter) => letter.charCodeAt(0)).join(", ")}>>`;
  expect(printed).toEqual(
    [
      ["1.25", "2.25", "-0.25"],
      ["0.25", "0.25", "0.75"],
      ["0.75", "0.25", "0.25"],
    ].map((row) => `<<${row.map(getText).join(", ")}>>`),
  );
});

it("takes the light and the region of a shape's mask", () => {
  const getMasked = (isLuminous: boolean) => {
    const drawing = {
      size: [1, 1],
      pixels: [1, 1],
      shapes: [getBox(0, 5, { kind: "color", color: [0, 0, 0, 255] })],
    };
    const region = getBox(2, 10, { kind: "color", color: [0, 0, 0, 255] });
    const shape = {
      ...getBox(0, 10, { kind: "color", color: [255, 0, 0, 255] }),
      veil: { kind: "drawing", region, isLuminous, drawing } as const,
    };
    const masked = { size: [10, 10], pixels: [10, 10], shapes: [shape] };
    return [1, 3, 8].map((across) => getDrawingShade(masked, across, 5, readNothing).alpha);
  };
  expect(getMasked(false)).toEqual([0, 1, 0]);
  expect(getMasked(true)).toEqual([0, 0, 0]);
});

// https://drafts.csswg.org/filter-effects-1/#FilterEffectsRegion
it("runs the filters in a drawing, or finds nothing where one is unknown", () => {
  const sheet = {
    left: 0,
    top: 0,
    width: 10,
    height: 10,
    pixels: new Float64Array(100),
    alphas: null,
    unknown: new Map(),
    letters: new Map(),
    sample: { across: 0.5, down: 0.5 },
    matrix: [1, 0, 0, 1, 0, 0],
    guards: null,
  };
  const inner: Drawing = { size: [1, 1], pixels: [1, 1], shapes: [] };
  const flood: Primitive = {
    kind: "flood",
    ink: { color: "red", opacity: 1 },
    inputs: [],
    region: [2, 0, 6, 10],
    isLinear: false,
  };
  const getAlphas = (references: (Reference | null)[]) => {
    const drawn = getBox(0, 10, {
      kind: "filtered",
      filter: 'url("#f")',
      axes: [1, 0, 0, 1],
      references,
      drawing: inner,
    });
    const ready = runDrawing({ ...inner, shapes: [drawn] }, sheet, readNothing);
    return ready && [1, 3, 7].map((across) => getDrawingShade(ready, across, 5, readNothing).alpha);
  };
  expect(getAlphas([{ region: [0, 0, 10, 10], primitives: [flood] }])).toEqual([0, 1, 0]);
  expect(getAlphas([null])).toBeUndefined();
});
