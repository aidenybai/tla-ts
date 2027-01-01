import { mixChannels } from "./wpt-blends";
import { getColorShade, readColor } from "./wpt-colors";
import type { Shade } from "./wpt-colors";
import { getPictureLayer } from "./wpt-images";
import type { Content } from "./wpt-images";
import type { ReadPicture } from "./wpt-turns";
import { lightRaster } from "./wpt-lights";
import type { Lighting } from "./wpt-lights";
import { createNoise } from "./wpt-noise";
import type { Noise } from "./wpt-noise";
import { getDrawingShade } from "./wpt-paints";
import type { Drawing } from "./wpt-paints";
import {
  combineRasters,
  createRaster,
  cropRaster,
  getMark,
  getPixel,
  joinMarks,
  moveRaster,
  setPixel,
  spreadRaster,
  toLinear,
} from "./wpt-rasters";
import type { Pixel, Raster } from "./wpt-rasters";

interface Ink {
  color: string;
  opacity: number;
}

interface Transfer {
  type: string;
  table: number[];
  slope: number;
  intercept: number;
  amplitude: number;
  exponent: number;
  offset: number;
}

type Work =
  | { kind: "source" }
  | { kind: "flood"; ink: Ink }
  | { kind: "matrix"; rows: number[][] }
  | { kind: "transfer"; functions: Transfer[] }
  | { kind: "offset"; by: number[] }
  | { kind: "merge" }
  | { kind: "blend"; mode: string }
  | { kind: "composite"; operator: string; factors: number[] }
  | { kind: "blur"; deviations: number[] }
  | { kind: "shadow"; deviations: number[]; by: number[]; ink: Ink }
  | { kind: "morphology"; isDilating: boolean; radii: number[] }
  | { kind: "tile"; tile: number[] }
  | { kind: "displacement"; scales: number[]; channels: number[] }
  | {
      kind: "convolve";
      order: number[];
      kernel: number[];
      divisor: number;
      bias: number;
      target: number[];
      edge: string;
      isAlphaKept: boolean;
    }
  | { kind: "light"; lighting: Lighting; ink: Ink }
  | { kind: "noise"; noise: Noise; from: number[]; scales: number[] }
  | { kind: "picture"; content: Content; area: number[] }
  | { kind: "drawing"; drawing: Drawing }
  | { kind: "unknown"; what: string };

export type Primitive = Work & {
  /** Where its inputs come from: another primitive by its place, -1 for the source, or -2 for its alpha. */
  inputs: number[];
  /** Its left, top, right and bottom, or nothing where it has no bounds. */
  region: number[] | null;
  isLinear: boolean;
};

const averageLine = (line: Float64Array, before: number, after: number) => {
  const size = before + after + 1;
  const result = new Float64Array(line.length);
  let sum = 0;
  for (let index = -after; index < line.length; index += 1) {
    if (index + after < line.length) sum += line[index + after];
    if (index - before - 1 >= 0) sum -= line[index - before - 1];
    if (index >= 0) result[index] = sum / size;
  }
  return result;
};

const getGaussian = (deviation: number) => {
  const reach = Math.ceil(deviation * 3);
  const weights = Array.from({ length: 2 * reach + 1 }, (_value, index) =>
    Math.exp(-((index - reach) ** 2) / (2 * deviation * deviation)),
  );
  const whole = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / whole);
};

const MIDDLE = 0.499;

const LEAST_BOXED = 2;

const blurLine = (line: Float64Array, deviation: number) => {
  if (deviation >= LEAST_BOXED) {
    const size = Math.floor((deviation * 3 * Math.sqrt(2 * Math.PI)) / 4 + 0.5);
    const half = Math.floor(size / 2);
    const short = size % 2 === 1 ? half : half - 1;
    return averageLine(averageLine(averageLine(line, half, short), short, half), half, half);
  }
  const weights = getGaussian(deviation);
  const reach = (weights.length - 1) / 2;
  const result = new Float64Array(line.length);
  for (let index = 0; index < line.length; index += 1) {
    if (line[index] === 0) continue;
    const first = Math.max(0, reach - index);
    const last = Math.min(weights.length, line.length - index + reach);
    for (let step = first; step < last; step += 1) {
      result[index + step - reach] += line[index] * weights[step];
    }
  }
  return result;
};

const changeLines = (
  plane: Float64Array,
  width: number,
  changes: readonly ((line: Float64Array) => Float64Array)[],
) => {
  const result = Float64Array.from(plane);
  const height = plane.length / width;
  for (let row = 0; row < height; row += 1) {
    result.set(changes[0](result.subarray(row * width, (row + 1) * width)), row * width);
  }
  const line = new Float64Array(height);
  for (let column = 0; column < width; column += 1) {
    for (let row = 0; row < height; row += 1) line[row] = result[row * width + column];
    const changed = changes[1](line);
    for (let row = 0; row < height; row += 1) result[row * width + column] = changed[row];
  }
  return result;
};

export const getBlurReach = (deviation: number) =>
  deviation <= 0 ? 0 : Math.ceil(deviation * 3) + 2;

const blurRaster = (input: Raster, deviations: readonly number[], isLinear: boolean) => {
  if (deviations.every((deviation) => deviation <= 0)) return input;
  const changes = deviations.map(
    (deviation) => (line: Float64Array) => (deviation <= 0 ? line : blurLine(line, deviation)),
  );
  return spreadRaster(
    input,
    isLinear,
    deviations.map(getBlurReach),
    `blurred ${deviations.join(" ")}`,
    (plane) => changeLines(plane, input.width, changes),
  );
};

const getExtreme = (radius: number, isDilating: boolean) => (line: Float64Array) => {
  const pick = isDilating ? Math.max : Math.min;
  return line.map((_value, index) => {
    let extreme = isDilating ? 0 : 1;
    for (let place = index - radius; place <= index + radius; place += 1) {
      extreme = pick(extreme, line[place] ?? 0);
    }
    return extreme;
  });
};

const getShadePixel = (shade: Shade, opacity: number): Pixel => [
  Math.floor(shade.value / 65_536) / 255,
  (Math.floor(shade.value / 256) % 256) / 255,
  (shade.value % 256) / 255,
  shade.alpha * opacity,
];

const readInk = (ink: Ink): Pixel | undefined => {
  const color = readColor(ink.color);
  return color && getShadePixel(getColorShade(color), ink.opacity);
};

const drawRaster = (
  like: Raster,
  getShade: (pointX: number, pointY: number) => Shade | undefined,
) => {
  const result = createRaster(like, like.names);
  for (let spot = 0; spot < result.alphas.length; spot += 1) {
    const pointX = like.left + (spot % like.width) + MIDDLE;
    const pointY = like.top + Math.floor(spot / like.width) + MIDDLE;
    const shade = getShade(pointX, pointY);
    if (shade !== undefined) setPixel(result, spot, getShadePixel(shade, 1), { isLinear: false });
  }
  return result;
};

const fillRaster = (like: Raster, pixel: Pixel | undefined, what: string) => {
  const result = createRaster(like, like.names);
  const mark = pixel === undefined ? getMark(like.names, what, { isUnknown: true }) : 0;
  for (let spot = 0; spot < result.alphas.length; spot += 1) {
    setPixel(result, spot, pixel ?? [0, 0, 0, 1], { isLinear: false });
    result.marks[spot] = mark;
  }
  return result;
};

const getAlphaOf = (input: Raster): Raster => ({
  ...input,
  reds: new Float64Array(input.alphas.length),
  greens: new Float64Array(input.alphas.length),
  blues: new Float64Array(input.alphas.length),
});

const getCovered = (pixels: readonly Pixel[], shares: readonly number[]): Pixel => {
  const alpha = pixels.reduce((sum, pixel, index) => sum + pixel[3] * shares[index], 0);
  if (alpha === 0) return [0, 0, 0, 0];
  const [red, green, blue] = [0, 1, 2].map(
    (channel) =>
      pixels.reduce((sum, pixel, index) => sum + pixel[channel] * pixel[3] * shares[index], 0) /
      alpha,
  );
  return [red, green, blue, alpha];
};

const getArithmetic = (top: Pixel, below: Pixel, factors: readonly number[]): Pixel => {
  const [red, green, blue, alpha] = [0, 1, 2, 3].map((channel) => {
    const one = channel === 3 ? top[3] : top[channel] * top[3];
    const other = channel === 3 ? below[3] : below[channel] * below[3];
    const value = factors[0] * one * other + factors[1] * one + factors[2] * other + factors[3];
    return Math.min(1, Math.max(0, value));
  });
  return alpha === 0
    ? [0, 0, 0, 0]
    : [Math.min(1, red / alpha), Math.min(1, green / alpha), Math.min(1, blue / alpha), alpha];
};

const SHARES = new Map<string, (top: number, below: number) => number[]>([
  ["over", (top) => [1, 1 - top]],
  ["in", (_top, below) => [below, 0]],
  ["out", (_top, below) => [1 - below, 0]],
  ["atop", (top, below) => [below, 1 - top]],
  ["xor", (top, below) => [1 - below, 1 - top]],
  ["lighter", () => [1, 1]],
]);

const composeRasters = (
  top: Raster,
  below: Raster,
  operator: string,
  factors: readonly number[],
  isLinear: boolean,
) => {
  const getShares = SHARES.get(operator);
  const result = combineRasters([top, below], isLinear, (pixels) =>
    getShares === undefined
      ? getArithmetic(pixels[0], pixels[1], factors)
      : getCovered(pixels, getShares(pixels[0][3], pixels[1][3])),
  );
  if (operator !== "over") return result;
  for (let spot = 0; spot < result.marks.length; spot += 1) {
    if (top.alphas[spot] >= 1) result.marks[spot] = top.marks[spot];
  }
  return result;
};

const getTransferred = (transfer: Transfer, value: number) => {
  const table = transfer.table;
  if (transfer.type === "linear") return transfer.slope * value + transfer.intercept;
  if (transfer.type === "gamma") {
    return transfer.amplitude * value ** transfer.exponent + transfer.offset;
  }
  if (table.length === 0) return value;
  if (transfer.type === "discrete") {
    return table[Math.min(table.length - 1, Math.floor(value * table.length))];
  }
  if (transfer.type !== "table") return value;
  const spans = table.length - 1;
  const index = Math.min(spans, Math.floor(value * spans));
  const next = table[Math.min(spans, index + 1)];
  return table[index] + (value * spans - index) * (next - table[index]);
};

const tileRaster = (input: Raster, tile: readonly number[]) => {
  const result = createRaster(input, input.names);
  const [left, top, right, bottom] = tile.map(Math.round);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return result;
  const wrap = (place: number, start: number, size: number) =>
    start + ((((place - start) % size) + size) % size);
  for (let spot = 0; spot < result.alphas.length; spot += 1) {
    const column = wrap(input.left + (spot % input.width), left, width) - input.left;
    const row = wrap(input.top + Math.floor(spot / input.width), top, height) - input.top;
    if (column < 0 || row < 0 || column >= input.width || row >= input.height) continue;
    copyPixel(result, spot, input, row * input.width + column);
  }
  return result;
};

const copyPixel = (result: Raster, spot: number, input: Raster, from: number) => {
  result.reds[spot] = input.reds[from];
  result.greens[spot] = input.greens[from];
  result.blues[spot] = input.blues[from];
  result.alphas[spot] = input.alphas[from];
  result.marks[spot] = input.marks[from];
};

const displaceRaster = (
  input: Raster,
  map: Raster,
  scales: readonly number[],
  channels: readonly number[],
  isLinear: boolean,
) => {
  const result = createRaster(input, input.names);
  for (let spot = 0; spot < result.alphas.length; spot += 1) {
    const pixel = getPixel(map, spot, isLinear);
    const column = Math.floor((spot % input.width) + 0.5 + scales[0] * (pixel[channels[0]] - 0.5));
    const row = Math.floor(
      Math.floor(spot / input.width) + 0.5 + scales[1] * (pixel[channels[1]] - 0.5),
    );
    if (column < 0 || row < 0 || column >= input.width || row >= input.height) continue;
    const from = row * input.width + column;
    copyPixel(result, spot, input, from);
    result.marks[spot] = joinMarks(input.names, [input.marks[from], map.marks[spot]]);
  }
  return result;
};

const getEdged = (place: number, start: number, end: number, edge: string) => {
  if (place >= start && place < end) return place;
  if (edge === "none") return -1;
  const size = end - start;
  if (edge === "wrap") return start + ((((place - start) % size) + size) % size);
  if (edge === "duplicate") return Math.min(end - 1, Math.max(start, place));
  const offset = (((place - start) % (2 * size)) + 2 * size) % (2 * size);
  return start + (offset < size ? offset : 2 * size - 1 - offset);
};

const convolveRaster = (
  input: Raster,
  work: Extract<Work, { kind: "convolve" }>,
  region: readonly number[] | null,
  isLinear: boolean,
) => {
  const bounds = region ?? [
    input.left,
    input.top,
    input.left + input.width,
    input.top + input.height,
  ];
  const left = Math.max(0, Math.round(bounds[0]) - input.left);
  const top = Math.max(0, Math.round(bounds[1]) - input.top);
  const right = Math.min(input.width, Math.round(bounds[2]) - input.left);
  const bottom = Math.min(input.height, Math.round(bounds[3]) - input.top);
  const [across, down] = work.order;
  const result = createRaster(input, input.names);
  for (let row = top; row < bottom; row += 1) {
    for (let column = left; column < right; column += 1) {
      const sums = [0, 0, 0, 0];
      const marks: number[] = [];
      for (let line = 0; line < down; line += 1) {
        const fromY = getEdged(row - work.target[1] + line, top, bottom, work.edge);
        for (let step = 0; step < across; step += 1) {
          const fromX = getEdged(column - work.target[0] + step, left, right, work.edge);
          if (fromX < 0 || fromY < 0) continue;
          const weight = work.kernel[(down - line - 1) * across + across - step - 1];
          const from = fromY * input.width + fromX;
          const pixel = getPixel(input, from, isLinear);
          if (pixel[3] === 0 || weight === 0) continue;
          const cover = work.isAlphaKept ? 1 : pixel[3];
          for (let channel = 0; channel < 3; channel += 1) {
            sums[channel] += pixel[channel] * cover * weight;
          }
          sums[3] += pixel[3] * weight;
          marks.push(input.marks[from]);
        }
      }
      const spot = row * input.width + column;
      const alpha = work.isAlphaKept
        ? input.alphas[spot]
        : Math.min(1, Math.max(0, sums[3] / work.divisor + work.bias * input.alphas[spot]));
      if (alpha <= 0) continue;
      const over = work.isAlphaKept ? 1 : alpha;
      const added = work.bias * (work.isAlphaKept ? 1 : input.alphas[spot]);
      const [red, green, blue] = sums.map((sum) => (sum / work.divisor + added) / over);
      setPixel(result, spot, [red, green, blue, alpha], { isLinear });
      result.marks[spot] = joinMarks(input.names, marks);
    }
  }
  return result;
};

const makeNoise = (like: Raster, work: Extract<Work, { kind: "noise" }>, isLinear: boolean) => {
  const result = createRaster(like, like.names);
  const getNoise = createNoise(work.noise);
  for (let spot = 0; spot < result.alphas.length; spot += 1) {
    const pointX = (like.left + (spot % like.width) - work.from[0]) / work.scales[0];
    const pointY = (like.top + Math.floor(spot / like.width) - work.from[1]) / work.scales[1];
    const [red, green, blue, alpha] = [0, 1, 2, 3].map((channel) =>
      Math.min(1, Math.max(0, getNoise(channel, pointX, pointY))),
    );
    if (alpha > 0) setPixel(result, spot, [red, green, blue, alpha], { isLinear });
  }
  return result;
};

const applyPrimitive = (
  primitive: Primitive,
  inputs: readonly Raster[],
  like: Raster,
  readPicture: ReadPicture,
): Raster => {
  const input = inputs[0] ?? like;
  const isLinear = primitive.isLinear;
  switch (primitive.kind) {
    case "source":
      return input;
    case "flood":
      return fillRaster(like, readInk(primitive.ink), `flood-color:${primitive.ink.color}`);
    case "matrix":
      return combineRasters([input], isLinear, (pixels) => {
        const [red, green, blue, alpha] = primitive.rows.map((row) =>
          pixels[0].reduce((sum, value, index) => sum + value * row[index], row[4]),
        );
        return [red, green, blue, alpha];
      });
    case "transfer":
      return combineRasters([input], isLinear, (pixels) => {
        const [red, green, blue, alpha] = pixels[0].map((value, index) =>
          getTransferred(primitive.functions[index], value),
        );
        return [red, green, blue, alpha];
      });
    case "offset":
      return moveRaster(input, Math.round(primitive.by[0]), Math.round(primitive.by[1]));
    case "merge":
      return inputs.reduce(
        (below, top) => composeRasters(top, below, "over", [], isLinear),
        createRaster(like, like.names),
      );
    case "blend":
      return combineRasters(inputs, isLinear, (pixels) => {
        const top = pixels[0];
        const below = pixels[1];
        const mixed = mixChannels(primitive.mode, top.slice(0, 3), below.slice(0, 3));
        const [red, green, blue] = mixed.map(
          (channel, index) => channel * below[3] + top[index] * (1 - below[3]),
        );
        return getCovered([[red, green, blue, top[3]], below], [1, 1 - top[3]]);
      });
    case "composite":
      return composeRasters(inputs[0], inputs[1], primitive.operator, primitive.factors, isLinear);
    case "blur":
      return blurRaster(input, primitive.deviations, isLinear);
    case "shadow": {
      const ink = readInk(primitive.ink);
      const blurred = blurRaster(getAlphaOf(input), primitive.deviations, isLinear);
      const moved = moveRaster(blurred, Math.round(primitive.by[0]), Math.round(primitive.by[1]));
      const flood = fillRaster(like, ink, `flood-color:${primitive.ink.color}`);
      const shadow = composeRasters(flood, moved, "in", [], isLinear);
      return composeRasters(input, shadow, "over", [], isLinear);
    }
    case "morphology": {
      const radii = primitive.radii.map(Math.round);
      if (radii.every((radius) => radius <= 0)) return input;
      const changes = radii.map((radius) => getExtreme(Math.max(0, radius), primitive.isDilating));
      return spreadRaster(input, isLinear, radii, `spread ${radii.join(" ")}`, (plane) =>
        changeLines(plane, input.width, changes),
      );
    }
    case "tile":
      return tileRaster(input, primitive.tile);
    case "displacement":
      return displaceRaster(inputs[0], inputs[1], primitive.scales, primitive.channels, isLinear);
    case "convolve":
      return convolveRaster(input, primitive, primitive.region, isLinear);
    case "light": {
      const ink = readInk(primitive.ink);
      if (ink === undefined) return fillRaster(like, ink, `lighting-color:${primitive.ink.color}`);
      const colors = ink.slice(0, 3).map((channel) => (isLinear ? toLinear(channel) : channel));
      const region = primitive.region ?? [0, 0, 0, 0];
      return lightRaster(input, primitive.lighting, colors, region, isLinear);
    }
    case "noise":
      return makeNoise(like, primitive, isLinear);
    case "picture": {
      const layer = getPictureLayer(primitive.content, readPicture);
      const what = `a picture: ${primitive.content.source.slice(0, 80)}`;
      if (layer === undefined) return fillRaster(like, undefined, what);
      const [left, top, right, bottom] = primitive.area;
      const size = { width: right - left, height: bottom - top };
      return drawRaster(like, (pointX, pointY) =>
        layer.getShade(size, pointX - left, pointY - top),
      );
    }
    case "drawing":
      return drawRaster(like, (pointX, pointY) =>
        getDrawingShade(primitive.drawing, pointX, pointY, readPicture),
      );
    case "unknown":
      return fillRaster(like, undefined, primitive.what);
  }
};

const getInput = (source: Raster, done: readonly Raster[], place: number) =>
  place === -1 ? source : place === -2 ? getAlphaOf(source) : done[place];

/** Runs the primitives of a filter on an image, whose last one is the result (Filter Effects 1 §9.3). */
export const runPrimitives = (
  source: Raster,
  primitives: readonly Primitive[],
  readPicture: ReadPicture,
) => {
  const done: Raster[] = [];
  for (const primitive of primitives) {
    const inputs = primitive.inputs.map((place) => getInput(source, done, place));
    done.push(cropRaster(applyPrimitive(primitive, inputs, source, readPicture), primitive.region));
  }
  return done.at(-1) ?? createRaster(source, source.names);
};
