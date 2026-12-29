import {
  addLetterInk,
  addUnknownInk,
  createLayer,
  getInkColor,
  mapInk,
  putInk,
} from "./wpt-canvas";
import type { Bounds, Canvas } from "./wpt-canvas";
import { getColorShade, readColor } from "./wpt-colors";
import type { Shade } from "./wpt-colors";

type Step =
  | { kind: "matrix"; rows: number[][] }
  | { kind: "opacity"; share: number }
  | { kind: "blur"; deviation: number }
  | { kind: "shadow"; deviation: number; across: number; down: number; shade: Shade };

const FUNCTION_RE = /([a-z-]+)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g;

const LENGTHS_RE = /(?:\s*-?[\d.]+(?:e[+-]?\d+)?px)+\s*$/;

const TURNS = new Map([
  ["deg", Math.PI / 180],
  ["grad", Math.PI / 200],
  ["rad", 1],
  ["turn", Math.PI * 2],
]);

const getAmount = (text: string) =>
  text === "" ? 1 : text.endsWith("%") ? Number.parseFloat(text) / 100 : Number(text);

const getAngle = (text: string) => {
  const [, number, unit] = /^(-?[\d.e+-]+?)([a-z]+)$/.exec(text) ?? ["", "0", "rad"];
  return Number(number) * (TURNS.get(unit) ?? 1);
};

const getDiagonal = (share: number, added: number) =>
  [0, 1, 2].map((row) =>
    [0, 1, 2, 3].map((column) => (column === row ? share : column === 3 ? added : 0)),
  );

const getHueRows = (angle: number) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [
    [
      0.213 + cos * 0.787 - sin * 0.213,
      0.715 - cos * 0.715 - sin * 0.715,
      0.072 - cos * 0.072 + sin * 0.928,
      0,
    ],
    [
      0.213 - cos * 0.213 + sin * 0.143,
      0.715 + cos * 0.285 + sin * 0.14,
      0.072 - cos * 0.072 - sin * 0.283,
      0,
    ],
    [
      0.213 - cos * 0.213 - sin * 0.787,
      0.715 - cos * 0.715 + sin * 0.715,
      0.072 + cos * 0.928 + sin * 0.072,
      0,
    ],
  ];
};

const getSaturateRows = (share: number, red: number, green: number, blue: number) =>
  [0, 1, 2].map((row) => [
    ...[red, green, blue].map(
      (weight, column) => weight - weight * share + (column === row ? share : 0),
    ),
    0,
  ]);

const SEPIA = [
  [0.393, 0.769, 0.189],
  [0.349, 0.686, 0.168],
  [0.272, 0.534, 0.131],
];

const readShadow = (text: string): Step | undefined => {
  const lengths = LENGTHS_RE.exec(text)?.[0] ?? "";
  const color = readColor(text.slice(0, text.length - lengths.length).trim());
  const [across = 0, down = 0, deviation = 0] = lengths.trim().split(/\s+/).map(Number.parseFloat);
  return color && { kind: "shadow", deviation, across, down, shade: getColorShade(color) };
};

const readStep = (name: string, text: string): Step | undefined => {
  if (name === "blur") return { kind: "blur", deviation: Number.parseFloat(text || "0") };
  if (name === "drop-shadow") return readShadow(text);
  if (name === "hue-rotate") return { kind: "matrix", rows: getHueRows(getAngle(text)) };
  const amount = getAmount(text);
  const whole = Math.min(1, amount);
  if (name === "opacity") return { kind: "opacity", share: whole };
  if (name === "brightness") return { kind: "matrix", rows: getDiagonal(amount, 0) };
  if (name === "contrast") return { kind: "matrix", rows: getDiagonal(amount, 0.5 - amount / 2) };
  if (name === "invert") return { kind: "matrix", rows: getDiagonal(1 - 2 * whole, whole) };
  if (name === "saturate")
    return { kind: "matrix", rows: getSaturateRows(amount, 0.213, 0.715, 0.072) };
  if (name === "grayscale") {
    return { kind: "matrix", rows: getSaturateRows(1 - whole, 0.2126, 0.7152, 0.0722) };
  }
  if (name !== "sepia") return undefined;
  const rows = SEPIA.map((weights, row) => [
    ...weights.map((weight, column) => weight * whole + (column === row ? 1 - whole : 0)),
    0,
  ]);
  return { kind: "matrix", rows };
};

/** The steps of a filter without references (Filter Effects 1 §5.1), or nothing where one is unknown. */
export const readFilter = (text: string): Step[] | undefined => {
  if (text === "none") return [];
  const steps = [...text.matchAll(FUNCTION_RE)].map((match) => readStep(match[1], match[2].trim()));
  const known = steps.filter((step) => step !== undefined);
  return known.length < steps.length || steps.length === 0 ? undefined : known;
};

const getSpreadOf = (deviation: number) => (deviation === 0 ? 0 : Math.ceil(deviation * 3) + 2);

/** How far a filter moves what it's given, where the axes of its element have some scale. */
export const getReach = (steps: readonly Step[], scale: number) =>
  steps.reduce((sum, step) => {
    if (step.kind === "blur") return sum + getSpreadOf(step.deviation * scale);
    if (step.kind !== "shadow") return sum;
    const offset = Math.ceil(Math.hypot(step.across, step.down) * scale);
    return sum + offset + getSpreadOf(step.deviation * scale);
  }, 0);

const applyMatrix = (rows: readonly (readonly number[])[]) => (color: number) => {
  const channels = [65_536, 256, 1].map((unit) => (Math.floor(color / unit) % 256) / 255);
  return rows.reduce((sum, row) => {
    const value = row[0] * channels[0] + row[1] * channels[1] + row[2] * channels[2] + row[3];
    return sum * 256 + Math.round(Math.min(1, Math.max(0, value)) * 255);
  }, 0);
};

const getGaussian = (deviation: number) => {
  const reach = Math.ceil(deviation * 3);
  const weights = Array.from({ length: 2 * reach + 1 }, (_value, index) =>
    Math.exp(-((index - reach) ** 2) / (2 * deviation * deviation)),
  );
  const whole = weights.reduce((sum, weight) => sum + weight, 0);
  return weights.map((weight) => weight / whole);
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

const blurLine = (line: Float64Array, deviation: number) => {
  if (deviation >= 2) {
    const size = Math.floor((deviation * 3 * Math.sqrt(2 * Math.PI)) / 4 + 0.5);
    const half = Math.floor(size / 2);
    const isOdd = size % 2 === 1;
    const first = averageLine(line, half, isOdd ? half : half - 1);
    const second = averageLine(first, isOdd ? half : half - 1, half);
    return averageLine(second, half, half);
  }
  const weights = getGaussian(deviation);
  const reach = (weights.length - 1) / 2;
  const result = new Float64Array(line.length);
  for (let index = 0; index < line.length; index += 1) {
    if (line[index] === 0) continue;
    for (let step = 0; step < weights.length; step += 1) {
      const place = index + step - reach;
      if (place >= 0 && place < line.length) result[place] += line[index] * weights[step];
    }
  }
  return result;
};

const blurPlane = (plane: Float64Array, bounds: Bounds, deviation: number) => {
  for (let row = 0; row < bounds.height; row += 1) {
    const start = row * bounds.width;
    plane.set(blurLine(plane.subarray(start, start + bounds.width), deviation), start);
  }
  const line = new Float64Array(bounds.height);
  for (let column = 0; column < bounds.width; column += 1) {
    for (let row = 0; row < bounds.height; row += 1) line[row] = plane[row * bounds.width + column];
    const blurred = blurLine(line, deviation);
    for (let row = 0; row < bounds.height; row += 1)
      plane[row * bounds.width + column] = blurred[row];
  }
};

const findInks = (
  layer: Canvas,
  alphas: Float64Array,
  getName: (ink: number) => string | undefined,
  reach: number,
) => {
  const names = new Set<string>();
  let [left, right, top, bottom] = [layer.width, -1, layer.height, -1];
  for (let spot = 0; spot < layer.pixels.length; spot += 1) {
    const name = alphas[spot] === 0 ? undefined : getName(layer.pixels[spot]);
    if (name === undefined) continue;
    names.add(name);
    const column = spot % layer.width;
    const row = Math.floor(spot / layer.width);
    left = Math.min(left, column);
    right = Math.max(right, column);
    top = Math.min(top, row);
    bottom = Math.max(bottom, row);
  }
  return {
    name: [...names].join("+"),
    has: (spot: number) => {
      const column = spot % layer.width;
      const row = Math.floor(spot / layer.width);
      return (
        column >= left - reach &&
        column <= right + reach &&
        row >= top - reach &&
        row <= bottom + reach
      );
    },
  };
};

const LEAST_ALPHA = 1 / 512;

const blurLayer = (layer: Canvas, alphas: Float64Array, deviation: number) => {
  if (deviation === 0) return;
  const reach = getSpreadOf(deviation);
  const unknown = findInks(layer, alphas, (ink) => layer.unknown.get(ink), reach);
  const letters = findInks(layer, alphas, (ink) => layer.letters.get(ink)?.shape, reach);
  const planes = [65_536, 256, 1].map((unit) =>
    Float64Array.from(
      layer.pixels,
      (ink, spot) => (Math.floor(Math.max(0, getInkColor(layer, ink)) / unit) % 256) * alphas[spot],
    ),
  );
  for (const plane of [...planes, alphas]) blurPlane(plane, layer, deviation);
  for (let spot = 0; spot < alphas.length; spot += 1) {
    const alpha = alphas[spot];
    if (alpha < LEAST_ALPHA) {
      alphas[spot] = 0;
      continue;
    }
    alphas[spot] = Math.min(1, alpha);
    const color = planes.reduce(
      (sum, plane) => sum * 256 + Math.min(255, Math.round(plane[spot] / alpha)),
      0,
    );
    layer.pixels[spot] = unknown.has(spot)
      ? addUnknownInk(layer, unknown.name, "blurred")
      : letters.has(spot)
        ? addLetterInk(layer, `blurred ${deviation} ${letters.name}`, color)
        : color;
  }
};

const castShadow = (
  layer: Canvas,
  alphas: Float64Array,
  step: Extract<Step, { kind: "shadow" }>,
  axes: readonly number[],
  scale: number,
) => {
  const shadow = createLayer(layer, layer);
  const shades = shadow.alphas ?? new Float64Array(alphas.length);
  const across = Math.round(step.across * axes[0] + step.down * axes[2]);
  const down = Math.round(step.across * axes[1] + step.down * axes[3]);
  for (let row = 0; row < layer.height; row += 1) {
    for (let column = 0; column < layer.width; column += 1) {
      const from = [column - across, row - down];
      if (from[0] < 0 || from[1] < 0 || from[0] >= layer.width || from[1] >= layer.height) continue;
      const source = from[1] * layer.width + from[0];
      const spot = row * layer.width + column;
      shadow.pixels[spot] = mapInk(layer, layer.pixels[source], () => step.shade.value);
      shades[spot] = alphas[source] * step.shade.alpha;
    }
  }
  blurLayer(shadow, shades, step.deviation * scale);
  for (let spot = 0; spot < alphas.length; spot += 1) {
    putInk(shadow, spot, layer.pixels[spot], alphas[spot]);
  }
  layer.pixels.set(shadow.pixels);
  alphas.set(shades);
};

/** Filters a layer in place, where the axes tell how the element's own ones lie in the viewport. */
export const filterLayer = (
  layer: Canvas,
  alphas: Float64Array,
  steps: readonly Step[],
  axes: readonly number[],
) => {
  const scale = getScale(axes);
  for (const step of steps) {
    if (step.kind === "blur") blurLayer(layer, alphas, step.deviation * scale);
    else if (step.kind === "shadow") castShadow(layer, alphas, step, axes, scale);
    else if (step.kind === "opacity") {
      for (let spot = 0; spot < alphas.length; spot += 1) alphas[spot] *= step.share;
    } else {
      const getColor = applyMatrix(step.rows);
      for (let spot = 0; spot < alphas.length; spot += 1) {
        if (alphas[spot] > 0) layer.pixels[spot] = mapInk(layer, layer.pixels[spot], getColor);
      }
    }
  }
};

export const getScale = (axes: readonly number[]) =>
  Math.sqrt(Math.abs(axes[0] * axes[3] - axes[1] * axes[2]));
