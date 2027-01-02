import { describe, expect, it } from "vite-plus/test";
import { filterLayer, readFilter } from "../../scripts/wpt-filters";
import { createNoise } from "../../scripts/wpt-noise";
import type { Primitive } from "../../scripts/wpt-primitives";
import { print } from "./web-harness";

const SIZE = 100;
const RED = 0xff0000;
const REGION = [0, 0, SIZE, SIZE];
const PLAIN = { inputs: [-1], region: REGION, isLinear: false };
const GREEN_FLOOD = { kind: "flood", ink: { color: "rgb(0, 128, 0)", opacity: 1 } } as const;
const IDENTITY = {
  type: "identity",
  table: [],
  slope: 1,
  intercept: 0,
  amplitude: 1,
  exponent: 1,
  offset: 0,
};

const getInks = (primitives: Primitive[], color: number, ...points: number[]) => {
  const alphas = new Float64Array(SIZE * SIZE);
  const layer = {
    left: 0,
    top: 0,
    matrix: [1, 0, 0, 1, 0, 0],
    guards: null,
    width: SIZE,
    height: SIZE,
    pixels: new Float64Array(SIZE * SIZE),
    alphas,
    unknown: new Map<number, string>(),
    letters: new Map(),
    sample: { across: 0.499, down: 0.499 },
  };
  for (let spot = 0; spot < alphas.length; spot += 1) {
    const places = [spot % SIZE, Math.floor(spot / SIZE)];
    if (places.some((place) => place < 30 || place >= 70)) continue;
    layer.pixels[spot] = color;
    alphas[spot] = 1;
  }
  const steps = readFilter('url("#a")', [1, 0, 0, 1], [{ region: REGION, primitives }]) ?? [];
  filterLayer(layer, alphas, steps, () => undefined);
  return points.map((point) => {
    const spot = point * SIZE + point;
    return alphas[spot] === 0 ? "" : layer.pixels[spot].toString(16).padStart(6, "0");
  });
};

const getHalved = (isLinear: boolean): Primitive => ({
  ...PLAIN,
  isLinear,
  kind: "matrix",
  rows: [
    [0.5, 0, 0, 0, 0],
    [0, 0.5, 0, 0, 0],
    [0, 0, 0.5, 0, 0],
    [0, 0, 0, 1, 0],
  ],
});

const getMorphology = (isDilating: boolean): Primitive => ({
  ...PLAIN,
  kind: "morphology",
  isDilating,
  radii: [5, 5],
});

describe("filter primitives", () => {
  it("cuts a primitive to its region", () => {
    const flood: Primitive = { ...PLAIN, ...GREEN_FLOOD, inputs: [], region: [20, 20, 60, 60] };
    expect(getInks([flood], RED, 15, 25, 65)).toEqual(["", "008000", ""]);
  });

  it("works on linear light where it's told to", () => {
    expect(getInks([getHalved(false)], 0x800000, 50)).toEqual(["400000"]);
    expect(getInks([getHalved(true)], 0x800000, 50)).toEqual(["5c0000"]);
  });

  it("finds the results of earlier primitives", () => {
    const primitives: Primitive[] = [
      { ...PLAIN, ...GREEN_FLOOD, inputs: [] },
      { ...PLAIN, kind: "offset", by: [20, 20], inputs: [-2] },
      { ...PLAIN, kind: "composite", operator: "in", factors: [0, 0, 0, 0], inputs: [0, 1] },
      { ...PLAIN, kind: "merge", inputs: [2, -1] },
    ];
    expect(getInks(primitives, RED, 20, 40, 60, 80, 95)).toEqual([
      "",
      "ff0000",
      "ff0000",
      "008000",
      "",
    ]);
  });

  it("repeats a tile, with its clear parts", () => {
    const tile: Primitive = { ...PLAIN, kind: "tile", tile: [30, 30, 90, 90] };
    expect(getInks([tile], RED, 5, 15, 50, 80, 95)).toEqual(["ff0000", "", "ff0000", "", "ff0000"]);
  });

  it("grows and shrinks what's painted", () => {
    expect(getInks([getMorphology(true)], RED, 23, 27)).toEqual(["", "ff0000"]);
    expect(getInks([getMorphology(false)], RED, 32, 37)).toEqual(["", "ff0000"]);
  });

  it("moves pixels by the channels of a map", () => {
    const primitives: Primitive[] = [
      { ...PLAIN, kind: "flood", ink: { color: "rgb(255, 0, 0)", opacity: 1 }, inputs: [] },
      { ...PLAIN, kind: "displacement", scales: [20, 20], channels: [0, 0], inputs: [-1, 0] },
    ];
    expect(getInks(primitives, RED, 15, 25, 55, 65)).toEqual(["", "ff0000", "ff0000", ""]);
  });

  it("turns a kernel around", () => {
    const convolved: Primitive = {
      ...PLAIN,
      kind: "convolve",
      order: [3, 3],
      kernel: [1, 0, 0, 0, 0, 0, 0, 0, 0],
      divisor: 1,
      bias: 0,
      target: [1, 1],
      edge: "none",
      isAlphaKept: false,
    };
    expect(getInks([convolved], RED, 28, 29, 68, 69)).toEqual(["", "ff0000", "ff0000", ""]);
  });

  it("maps channels by a table", () => {
    const table = { ...IDENTITY, type: "table", table: [1, 0] };
    const functions = [table, table, IDENTITY, IDENTITY];
    expect(getInks([{ ...PLAIN, kind: "transfer", functions }], RED, 50)).toEqual(["00ff00"]);
  });

  it("lights a flat surface by the angle of its light", () => {
    const getLit = (degrees: number): Primitive => ({
      ...PLAIN,
      kind: "light",
      ink: { color: "rgb(255, 255, 255)", opacity: 1 },
      lighting: {
        isSpecular: false,
        surfaceScale: 1,
        constant: 1,
        exponent: 1,
        light: { kind: "distant", azimuth: 0, elevation: (degrees * Math.PI) / 180 },
      },
    });
    expect(getInks([getLit(90)], RED, 50)).toEqual(["ffffff"]);
    expect(getInks([getLit(36.87)], RED, 50)).toEqual(["999999"]);
  });

  it("makes the noise of the draft's own code", () => {
    const noise = { frequencies: [0.05, 0.08], octaves: 3, seed: 0, isFractal: false, tile: null };
    const getValues = (getNoise: ReturnType<typeof createNoise>) =>
      [0, 1, 2, 3].map((channel) => getNoise(channel, 13.5, 7.25).toFixed(8));
    expect(getValues(createNoise(noise))).toEqual([
      "0.44847138",
      "0.37922273",
      "0.33092909",
      "0.61698170",
    ]);
    expect(getValues(createNoise({ ...noise, tile: [-10, 5, 120, 90] }))).toEqual([
      "0.44645186",
      "0.37696797",
      "0.31319277",
      "0.62918119",
    ]);
  });

  it.each([true, false])("reads the references of a filter (native: %s)", async (isNative) => {
    expect(
      await print(
        [
          `Len(FilterUrls(N("url(#one) blur(2px) url(#two)")))`,
          `FilterUrls(N("url(#one)"))[1] = N("#one")`,
          `LET room == FilterRoom(NumFromInt(50), NumFromInt(10), NumFromInt(-20), NumFromInt(30)) IN [i \\in 1..4 |-> NumToInt(room[i])]`,
        ],
        { isNative },
      ),
    ).toEqual(["2", "TRUE", "<<30, 10, 50, 40>>"]);
  });

  it("starts an image primitive without a place where its region does", async () => {
    const getStart = (scale: number, isBoxed: string, axis: number) =>
      `LET whole == [i \\in 1..16 |-> IntV(CASE i \\in {1, 6} -> ${scale} [] i = 13 -> 100 [] i = 14 -> 20 [] OTHER -> 0).value]
           box == [i \\in 1..4 |-> IntV(<<0, 0, 40, 50>>[i]).value]
           own == [i \\in 1..4 |-> IntV(<<60, 40, 200, 120>>[i]).value]
       IN CssNumberText(FilterStart([whole |-> whole, box |-> box, isBoxed |-> ${isBoxed}], own, ${axis})) = `;
    expect(
      await print(
        [
          `${getStart(2, "FALSE", 1)} N("-20")`,
          `${getStart(2, "FALSE", 2)} N("10")`,
          `${getStart(2, "TRUE", 1)} N("-0.5")`,
          `${getStart(-2, "FALSE", 1)} N("-50")`,
        ],
        { isNative: false },
      ),
    ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE"]);
  });
});
