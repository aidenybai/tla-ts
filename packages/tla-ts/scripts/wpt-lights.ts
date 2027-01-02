import { createRaster, setPixel } from "./wpt-rasters";
import type { Raster } from "./wpt-rasters";

export type Light =
  | { kind: "distant"; azimuth: number; elevation: number }
  | { kind: "point"; at: number[] }
  | { kind: "spot"; at: number[]; aim: number[]; exponent: number; cone: number | null };

export interface Lighting {
  isSpecular: boolean;
  surfaceScale: number;
  constant: number;
  exponent: number;
  light: Light | null;
}

const getUnit = (vector: readonly number[]) => {
  const size = Math.hypot(...vector);
  return size === 0 ? [0, 0, 0] : vector.map((part) => part / size);
};

const getDot = (one: readonly number[], other: readonly number[]) =>
  one[0] * other[0] + one[1] * other[1] + one[2] * other[2];

const getSlope = (
  getHeight: (along: number, beside: number) => number,
  along: number,
  beside: number,
  length: number,
  breadth: number,
) => {
  const before = along > 0 ? along - 1 : along;
  const after = along < length - 1 ? along + 1 : along;
  let sum = 0;
  let weights = 0;
  for (let step = -1; step <= 1; step += 1) {
    if (beside + step < 0 || beside + step >= breadth) continue;
    const weight = step === 0 ? 2 : 1;
    sum += weight * (getHeight(after, beside + step) - getHeight(before, beside + step));
    weights += weight;
  }
  return (sum * (after - before === 2 ? 1 : 2)) / weights;
};

const getSource = (light: Light, point: readonly number[]) => {
  if (light.kind !== "distant") {
    return getUnit(light.at.map((place, axis) => place - point[axis]));
  }
  const flat = Math.cos(light.elevation);
  return [
    Math.cos(light.azimuth) * flat,
    Math.sin(light.azimuth) * flat,
    Math.sin(light.elevation),
  ];
};

const getStrength = (light: Light, source: readonly number[]) => {
  if (light.kind !== "spot") return 1;
  const aim = getUnit(light.aim.map((place, axis) => place - light.at[axis]));
  const facing = -getDot(source, aim);
  const isOut = light.cone !== null && facing < Math.cos(light.cone);
  return facing <= 0 || isOut ? 0 : facing ** light.exponent;
};

/** Lights the alpha of an image as a surface (Filter Effects 1 §9.10 and §9.19). */
export const lightRaster = (
  input: Raster,
  lighting: Lighting,
  color: readonly number[],
  region: readonly number[],
  isLinear: boolean,
) => {
  const result = createRaster(input, input.names);
  if (lighting.light === null) return result;
  const light = lighting.light;
  const left = Math.max(0, Math.round(region[0]) - input.left);
  const top = Math.max(0, Math.round(region[1]) - input.top);
  const width = Math.min(input.width, Math.round(region[2]) - input.left) - left;
  const height = Math.min(input.height, Math.round(region[3]) - input.top) - top;
  const getHeight = (column: number, row: number) =>
    input.alphas[(top + row) * input.width + left + column];
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const across = getSlope(getHeight, column, row, width, height);
      const down = getSlope(
        (along, beside) => getHeight(beside, along),
        row,
        column,
        height,
        width,
      );
      const normal = getUnit([-lighting.surfaceScale * across, -lighting.surfaceScale * down, 1]);
      const point = [
        input.left + left + column,
        input.top + top + row,
        lighting.surfaceScale * getHeight(column, row),
      ];
      const source = getSource(light, point);
      const halfway = getUnit([source[0], source[1], source[2] + 1]);
      const facing = Math.max(0, getDot(normal, lighting.isSpecular ? halfway : source));
      const share =
        lighting.constant *
        (lighting.isSpecular ? facing ** lighting.exponent : facing) *
        getStrength(light, source);
      const [red, green, blue] = color.map((channel) => Math.min(1, channel * share));
      const alpha = lighting.isSpecular ? Math.max(red, green, blue) : 1;
      if (alpha === 0) continue;
      const spot = (top + row) * input.width + left + column;
      const over = lighting.isSpecular ? alpha : 1;
      setPixel(result, spot, [red / over, green / over, blue / over, alpha], { isLinear });
    }
  }
  return result;
};
