import { addLetterInk, addUnknownInk } from "./wpt-canvas";
import type { Bounds, Canvas } from "./wpt-canvas";

interface Mark {
  name: string;
  isUnknown: boolean;
}

/** An image that a filter works on, whose colors are sRGB between 0 and 1 without the alpha in them. */
export interface Raster extends Bounds {
  reds: Float64Array;
  greens: Float64Array;
  blues: Float64Array;
  alphas: Float64Array;
  /** Which letters or unknown things each pixel comes from, as places in the list of marks from 1 on. */
  marks: Int32Array;
  names: Mark[];
}

export type Pixel = [red: number, green: number, blue: number, alpha: number];

export const createRaster = (bounds: Bounds, names: Mark[]): Raster => {
  const size = bounds.width * bounds.height;
  return {
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
    reds: new Float64Array(size),
    greens: new Float64Array(size),
    blues: new Float64Array(size),
    alphas: new Float64Array(size),
    marks: new Int32Array(size),
    names,
  };
};

interface MarkOptions {
  isUnknown: boolean;
}

export const getMark = (names: Mark[], name: string, options: MarkOptions) => {
  const known = names.findIndex(
    (mark) => mark.name === name && mark.isUnknown === options.isUnknown,
  );
  return known === -1 ? names.push({ name, isUnknown: options.isUnknown }) : known + 1;
};

export const readRaster = (canvas: Canvas): Raster => {
  const raster = createRaster(canvas, []);
  const marks = new Map<string, number>();
  for (let spot = 0; spot < canvas.pixels.length; spot += 1) {
    const alpha = canvas.alphas?.[spot] ?? 1;
    if (alpha === 0) continue;
    const ink = canvas.pixels[spot];
    const letter = canvas.letters.get(ink);
    const color = ink < 0 ? 0 : (letter?.color ?? ink);
    const name = ink < 0 ? canvas.unknown.get(ink) : letter?.shape;
    raster.reds[spot] = Math.floor(color / 65_536) / 255;
    raster.greens[spot] = (Math.floor(color / 256) % 256) / 255;
    raster.blues[spot] = (color % 256) / 255;
    raster.alphas[spot] = alpha;
    if (name === undefined) continue;
    const mark = marks.get(name) ?? getMark(raster.names, name, { isUnknown: ink < 0 });
    marks.set(name, mark);
    raster.marks[spot] = mark;
  }
  return raster;
};

const LEAST_ALPHA = 1 / 512;

const getByte = (channel: number) => Math.round(Math.min(1, Math.max(0, channel)) * 255);

/** Puts a raster into a layer of the same size. */
export const writeRaster = (raster: Raster, layer: Canvas, alphas: Float64Array) => {
  for (let spot = 0; spot < alphas.length; spot += 1) {
    const alpha = raster.alphas[spot];
    alphas[spot] = alpha < LEAST_ALPHA ? 0 : Math.min(1, alpha);
    if (alpha < LEAST_ALPHA) continue;
    const color =
      getByte(raster.reds[spot]) * 65_536 +
      getByte(raster.greens[spot]) * 256 +
      getByte(raster.blues[spot]);
    const mark = raster.names.at(raster.marks[spot] - 1);
    layer.pixels[spot] =
      raster.marks[spot] === 0 || mark === undefined
        ? color
        : mark.isUnknown
          ? addUnknownInk(layer, mark.name, `${color}`)
          : addLetterInk(layer, mark.name, color);
  }
};

export const toLinear = (channel: number) =>
  channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

const fromLinear = (channel: number) =>
  channel <= 0.003_130_8 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055;

const clampShare = (share: number) => Math.min(1, Math.max(0, share));

export const getPixel = (raster: Raster, spot: number, isLinear: boolean): Pixel => {
  const alpha = raster.alphas[spot];
  if (alpha === 0) return [0, 0, 0, 0];
  const colors = [raster.reds[spot], raster.greens[spot], raster.blues[spot]];
  const [red, green, blue] = isLinear ? colors.map(toLinear) : colors;
  return [red, green, blue, alpha];
};

interface PixelOptions {
  isLinear: boolean;
}

export const setPixel = (raster: Raster, spot: number, pixel: Pixel, options: PixelOptions) => {
  const [red, green, blue] = pixel
    .slice(0, 3)
    .map((channel) => (options.isLinear ? fromLinear(clampShare(channel)) : clampShare(channel)));
  raster.reds[spot] = red;
  raster.greens[spot] = green;
  raster.blues[spot] = blue;
  raster.alphas[spot] = clampShare(pixel[3]);
};

export const joinMarks = (names: Mark[], marks: readonly number[]) => {
  const own = [...new Set(marks.filter((mark) => mark > 0))];
  if (own.length < 2) return own[0] ?? 0;
  const parts = own.map((mark) => names[mark - 1]);
  return getMark(names, parts.map((mark) => mark.name).join("+"), {
    isUnknown: parts.some((mark) => mark.isUnknown),
  });
};

/** Makes a raster whose pixels each come from the ones at the same place in others. */
export const combineRasters = (
  inputs: readonly Raster[],
  isLinear: boolean,
  getCombined: (pixels: Pixel[], spot: number) => Pixel,
) => {
  const result = createRaster(inputs[0], inputs[0].names);
  for (let spot = 0; spot < result.alphas.length; spot += 1) {
    const pixels = inputs.map((input) => getPixel(input, spot, isLinear));
    const pixel = getCombined(pixels, spot);
    if (pixel[3] <= 0) continue;
    setPixel(result, spot, pixel, { isLinear });
    const marks = inputs.map((input) => (input.alphas[spot] > 0 ? input.marks[spot] : 0));
    result.marks[spot] = joinMarks(result.names, marks);
  }
  return result;
};

/** Makes a raster whose pixels each come from an area of another, which its marks reach through. */
export const spreadRaster = (
  input: Raster,
  isLinear: boolean,
  reach: readonly number[],
  name: string,
  changePlane: (plane: Float64Array) => Float64Array,
) => {
  const result = createRaster(input, input.names);
  const size = input.alphas.length;
  const planes = [0, 1, 2, 3].map(() => new Float64Array(size));
  for (let spot = 0; spot < size; spot += 1) {
    if (input.alphas[spot] === 0) continue;
    const pixel = getPixel(input, spot, isLinear);
    for (let channel = 0; channel < 3; channel += 1)
      planes[channel][spot] = pixel[channel] * pixel[3];
    planes[3][spot] = pixel[3];
  }
  const [reds, greens, blues, alphas] = planes.map(changePlane);
  const mark = findMarks(input, reach, name);
  for (let spot = 0; spot < size; spot += 1) {
    const alpha = clampShare(alphas[spot]);
    if (alpha <= 0) continue;
    setPixel(result, spot, [reds[spot] / alpha, greens[spot] / alpha, blues[spot] / alpha, alpha], {
      isLinear,
    });
    result.marks[spot] = mark(spot);
  }
  return result;
};

const findMarks = (input: Raster, reach: readonly number[], name: string) => {
  const found = new Set<number>();
  let [left, right, top, bottom] = [input.width, -1, input.height, -1];
  for (let spot = 0; spot < input.marks.length; spot += 1) {
    if (input.marks[spot] === 0 || input.alphas[spot] === 0) continue;
    found.add(input.marks[spot]);
    left = Math.min(left, spot % input.width);
    right = Math.max(right, spot % input.width);
    top = Math.min(top, Math.floor(spot / input.width));
    bottom = Math.floor(spot / input.width);
  }
  if (found.size === 0) return () => 0;
  const parts = [...found].map((mark) => input.names[mark - 1]);
  const joined = getMark(input.names, `${name} ${parts.map((mark) => mark.name).join("+")}`, {
    isUnknown: parts.some((mark) => mark.isUnknown),
  });
  return (spot: number) => {
    const column = spot % input.width;
    const row = Math.floor(spot / input.width);
    const isAcross = column >= left - reach[0] && column <= right + reach[0];
    return isAcross && row >= top - reach[1] && row <= bottom + reach[1] ? joined : 0;
  };
};

/** Clears what lies outside of a rectangle, given by its left, top, right and bottom in the viewport. */
export const cropRaster = (raster: Raster, region: readonly number[] | null): Raster => {
  if (region === null) return raster;
  const alphas = Float64Array.from(raster.alphas, (alpha, spot) => {
    const across = raster.left + (spot % raster.width) + 0.5;
    const down = raster.top + Math.floor(spot / raster.width) + 0.5;
    const isIn = across >= region[0] && down >= region[1] && across < region[2] && down < region[3];
    return isIn ? alpha : 0;
  });
  return { ...raster, alphas };
};

/** Moves an image by whole pixels. */
export const moveRaster = (raster: Raster, across: number, down: number): Raster => {
  const result = createRaster(raster, raster.names);
  const planes = ["reds", "greens", "blues", "alphas", "marks"] as const;
  for (let row = Math.max(0, down); row < raster.height + Math.min(0, down); row += 1) {
    const from = (row - down) * raster.width + Math.max(0, -across);
    const start = row * raster.width + Math.max(0, across);
    const count = raster.width - Math.abs(across);
    if (count <= 0) return result;
    for (const plane of planes) {
      result[plane].set(raster[plane].subarray(from, from + count), start);
    }
  }
  return result;
};
