import type { Canvas } from "./wpt-canvas";
import type { ReadPicture } from "./wpt-images";
import { getBlurReach, runPrimitives } from "./wpt-primitives";
import type { Primitive } from "./wpt-primitives";
import { cropRaster, readRaster, writeRaster } from "./wpt-rasters";

/** What a filter's reference is about: the primitives of a filter element and the region that they paint in. */
export interface Reference {
  region: number[];
  primitives: Primitive[];
}

interface Step {
  /** How far it can move what it's given. */
  reach: number;
  region: number[] | null;
  primitives: Primitive[];
}

const FUNCTION_RE =
  /url\((?:"(?:[^"\\]|\\.)*"(?:[^()]|\([^()]*\))*|[^)]*)\)|([a-z-]+)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g;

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

const ALPHA_ROW = [0, 0, 0, 1, 0];

const getDiagonal = (share: number, added: number) => [
  ...[0, 1, 2].map((row) => [...[0, 1, 2, 3].map((column) => (column === row ? share : 0)), added]),
  ALPHA_ROW,
];

const getHueRows = (angle: number) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [
    [
      0.213 + cos * 0.787 - sin * 0.213,
      0.715 - cos * 0.715 - sin * 0.715,
      0.072 - cos * 0.072 + sin * 0.928,
      0,
      0,
    ],
    [
      0.213 - cos * 0.213 + sin * 0.143,
      0.715 + cos * 0.285 + sin * 0.14,
      0.072 - cos * 0.072 - sin * 0.283,
      0,
      0,
    ],
    [
      0.213 - cos * 0.213 - sin * 0.787,
      0.715 - cos * 0.715 + sin * 0.715,
      0.072 + cos * 0.928 + sin * 0.072,
      0,
      0,
    ],
    ALPHA_ROW,
  ];
};

const getSaturateRows = (share: number, weights: readonly number[]) => [
  ...[0, 1, 2].map((row) => [
    ...weights.map((weight, column) => weight - weight * share + (column === row ? share : 0)),
    0,
    0,
  ]),
  ALPHA_ROW,
];

const SEPIA = [
  [0.393, 0.769, 0.189],
  [0.349, 0.686, 0.168],
  [0.272, 0.534, 0.131],
];

const getSepiaRows = (share: number) => [
  ...SEPIA.map((weights, row) => [
    ...weights.map((weight, column) => weight * share + (column === row ? 1 - share : 0)),
    0,
    0,
  ]),
  ALPHA_ROW,
];

const getColorRows = (name: string, text: string) => {
  if (name === "hue-rotate") return getHueRows(getAngle(text));
  const amount = getAmount(text);
  const whole = Math.min(1, amount);
  switch (name) {
    case "opacity":
      return [...getDiagonal(1, 0).slice(0, 3), [0, 0, 0, whole, 0]];
    case "brightness":
      return getDiagonal(amount, 0);
    case "contrast":
      return getDiagonal(amount, 0.5 - amount / 2);
    case "invert":
      return getDiagonal(1 - 2 * whole, whole);
    case "saturate":
      return getSaturateRows(amount, [0.213, 0.715, 0.072]);
    case "grayscale":
      return getSaturateRows(1 - whole, [0.2126, 0.7152, 0.0722]);
    case "sepia":
      return getSepiaRows(whole);
    default:
      return undefined;
  }
};

const PLAIN = { inputs: [-1], region: null, isLinear: false };

const createStep = (primitive: Primitive, reach = 0): Step => ({
  reach,
  region: null,
  primitives: [primitive],
});

const getShadow = (text: string, axes: readonly number[]) => {
  const lengths = LENGTHS_RE.exec(text)?.[0] ?? "";
  const color = text.slice(0, text.length - lengths.length).trim();
  const [across = 0, down = 0, given = 0] = lengths.trim().split(/\s+/).map(Number.parseFloat);
  const deviation = given * getScale(axes);
  const shift = [across * axes[0] + down * axes[2], across * axes[1] + down * axes[3]];
  const ink = { color, opacity: 1 };
  const reach = Math.ceil(Math.hypot(shift[0], shift[1])) + getBlurReach(deviation);
  return createStep(
    { ...PLAIN, kind: "shadow", deviations: [deviation, deviation], by: shift, ink },
    reach,
  );
};

const readStep = (name: string, text: string, axes: readonly number[]): Step | undefined => {
  if (name === "drop-shadow") return getShadow(text, axes);
  if (name === "blur") {
    const deviation = Number.parseFloat(text || "0") * getScale(axes);
    const deviations = [deviation, deviation];
    return createStep({ ...PLAIN, kind: "blur", deviations }, getBlurReach(deviation));
  }
  const rows = getColorRows(name, text);
  return rows && createStep({ ...PLAIN, kind: "matrix", rows });
};

/** The steps of a filter (Filter Effects 1 §5), or nothing where one is unknown. The axes are the element's own in the viewport. */
export const readFilter = (
  text: string,
  axes: readonly number[],
  references: readonly (Reference | null)[],
): Step[] | undefined => {
  if (text === "none") return [];
  const own = references.values();
  const steps = [...text.matchAll(FUNCTION_RE)].map((match) => {
    if (match[1] !== undefined) return readStep(match[1], match[2].trim(), axes);
    const reference = own.next().value;
    return reference ? { reach: 0, ...reference } : undefined;
  });
  const known = steps.filter((step) => step !== undefined);
  return known.length < steps.length || steps.length === 0 ? undefined : known;
};

export const getReach = (steps: readonly Step[]) =>
  steps.reduce((sum, step) => sum + step.reach, 0);

export const getRegions = (steps: readonly Step[]) =>
  steps.map((step) => step.region).filter((region) => region !== null);

/** Filters a layer in place. */
export const filterLayer = (
  layer: Canvas,
  alphas: Float64Array,
  steps: readonly Step[],
  readPicture: ReadPicture,
) => {
  let raster = readRaster(layer);
  for (const step of steps) {
    raster = runPrimitives(cropRaster(raster, step.region), step.primitives, readPicture);
  }
  writeRaster(raster, layer, alphas);
};

const getScale = (axes: readonly number[]) =>
  Math.sqrt(Math.abs(axes[0] * axes[3] - axes[1] * axes[2]));
