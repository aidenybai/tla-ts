import { isBlendMode, mixBlended } from "./wpt-blends";

export interface Sample {
  across: number;
  down: number;
}

export interface Bounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface LetterInk {
  /** Which letter it is and where, whatever its color. */
  shape: string;
  color: number;
}

export interface Canvas extends Bounds {
  pixels: Float64Array;
  /** How much of each pixel is covered, or nothing where the canvas is opaque. */
  alphas: Float64Array | null;
  unknown: Map<number, string>;
  letters: Map<number, LetterInk>;
  /** Where in each pixel its color is taken, across and down. */
  sample: Sample;
  /** The matrix that maps the page that it shows to the outermost page. */
  matrix: readonly number[];
  /** The pixels that show a frame of another origin, which no SVG filter reads. */
  guards: Uint8Array | null;
}

export const FIRST_LETTER_INK = 2 ** 24;

export const getHash = (text: string) => {
  let hash = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16_777_619) >>> 0;
  }
  return hash;
};

export const createLayer = (canvas: Canvas, bounds: Bounds): Canvas => ({
  left: bounds.left,
  top: bounds.top,
  width: bounds.width,
  height: bounds.height,
  pixels: new Float64Array(bounds.width * bounds.height),
  alphas: new Float64Array(bounds.width * bounds.height),
  unknown: canvas.unknown,
  letters: canvas.letters,
  sample: canvas.sample,
  matrix: canvas.matrix,
  guards: canvas.guards && new Uint8Array(bounds.width * bounds.height),
});

export const addUnknownInk = (canvas: Canvas, what: string, place: string) => {
  const ink = -1 - getHash(`${what} ${place}`);
  canvas.unknown.set(ink, what);
  return ink;
};

export const addLetterInk = (canvas: Canvas, shape: string, color: number) => {
  const ink = FIRST_LETTER_INK + getHash(`${shape} ${color}`);
  if (!canvas.letters.has(ink)) canvas.letters.set(ink, { shape, color });
  return ink;
};

export const getInkColor = (canvas: Canvas, ink: number) => canvas.letters.get(ink)?.color ?? ink;

const mixChannel = (top: number, below: number, share: number, unit: number) => {
  const channel = Math.floor(below / unit) % 256;
  const added = Math.round((Math.floor(top / unit) % 256) * share);
  return (channel - Math.round(channel * share) + added) * unit;
};

const mixColors = (top: number, below: number, share: number) =>
  mixChannel(top, below, share, 65_536) +
  mixChannel(top, below, share, 256) +
  mixChannel(top, below, share, 1);

const isPlainInk = (ink: number) => ink >= 0 && ink < FIRST_LETTER_INK;

const joinInks = (canvas: Canvas, ink: number, below: number, color: number) => {
  const shapes = [ink, below].map((one) => canvas.letters.get(one)?.shape ?? "");
  const shape = shapes[0] === shapes[1] ? shapes[0] : shapes.filter((one) => one !== "").join("+");
  return isPlainInk(below) && color === below ? below : addLetterInk(canvas, shape, color);
};

const joinUnknown = (canvas: Canvas, ink: number, below: number, way: string) =>
  addUnknownInk(
    canvas,
    canvas.unknown.get(ink) ?? canvas.unknown.get(below) ?? "a mix of colors",
    `${ink} ${below} ${way}`,
  );

/** An ink in the shape of what's drawn with another one. */
export const getShapedInk = (canvas: Canvas, drawn: number, ink: number) => {
  if (drawn < 0 || ink < 0) return joinUnknown(canvas, drawn, ink, "shape");
  const letter = canvas.letters.get(drawn);
  return letter === undefined ? ink : addLetterInk(canvas, letter.shape, ink);
};

const mixInks = (canvas: Canvas, ink: number, below: number, share: number) => {
  if (isPlainInk(ink) && isPlainInk(below)) return mixColors(ink, below, share);
  if (ink < 0 || below < 0) return joinUnknown(canvas, ink, below, `${share}`);
  const color = mixColors(getInkColor(canvas, ink), getInkColor(canvas, below), share);
  return joinInks(canvas, ink, below, color);
};

export const putInk = (canvas: Canvas, spot: number, ink: number, alpha: number) => {
  if (alpha === 0) return;
  const below = canvas.pixels[spot];
  const alphas = canvas.alphas;
  if (alpha === 1) {
    const isHidden = ink >= FIRST_LETTER_INK && getInkColor(canvas, ink) === below;
    if (!isHidden || (alphas !== null && alphas[spot] < 1)) canvas.pixels[spot] = ink;
    if (alphas !== null) alphas[spot] = 1;
    if (canvas.guards !== null) canvas.guards[spot] = 0;
    return;
  }
  if (alphas === null) {
    canvas.pixels[spot] = mixInks(canvas, ink, below, alpha);
    return;
  }
  const covered = alphas[spot];
  const total = alpha + covered * (1 - alpha);
  canvas.pixels[spot] = covered === 0 ? ink : mixInks(canvas, ink, below, alpha / total);
  alphas[spot] = total;
};

export const guardSpot = (canvas: Canvas, spot: number) => {
  if (canvas.guards !== null) canvas.guards[spot] = 1;
};

const addLight = (canvas: Canvas, spot: number, ink: number, alpha: number) => {
  const below = canvas.pixels[spot];
  const covered = canvas.alphas === null ? 1 : canvas.alphas[spot];
  const total = Math.min(1, alpha + covered);
  const colors = [getInkColor(canvas, ink), getInkColor(canvas, below)];
  const color = [65_536, 256, 1].reduce((sum, unit) => {
    const [top, ground] = colors.map((one) => Math.floor(one / unit) % 256);
    return sum + Math.min(255, Math.round((top * alpha + ground * covered) / total)) * unit;
  }, 0);
  const isPlain = isPlainInk(ink) && isPlainInk(below);
  canvas.pixels[spot] =
    ink < 0 || below < 0
      ? joinUnknown(canvas, ink, below, "plus-lighter")
      : isPlain
        ? color
        : joinInks(canvas, ink, below, color);
  if (canvas.alphas !== null) canvas.alphas[spot] = total;
};

/** Blends an ink with what's below it (Compositing 1 §10). */
export const blendInk = (
  canvas: Canvas,
  spot: number,
  ink: number,
  alpha: number,
  mode: string,
) => {
  const covered = canvas.alphas === null ? 1 : canvas.alphas[spot];
  if (alpha === 0) return;
  if (mode === "normal" || covered === 0) {
    putInk(canvas, spot, ink, alpha);
    return;
  }
  if (mode === "plus-lighter") {
    addLight(canvas, spot, ink, alpha);
    return;
  }
  const below = canvas.pixels[spot];
  if (ink < 0 || below < 0 || !isBlendMode(mode)) {
    const what = ink < 0 || below < 0 ? ink : addUnknownInk(canvas, `mix-blend-mode:${mode}`, "");
    putInk(canvas, spot, joinUnknown(canvas, what, below, mode), alpha);
    return;
  }
  const color = mixBlended(mode, getInkColor(canvas, ink), getInkColor(canvas, below));
  const blended =
    isPlainInk(ink) && isPlainInk(below) ? color : joinInks(canvas, ink, below, color);
  putInk(canvas, spot, covered === 1 ? blended : mixInks(canvas, blended, ink, covered), alpha);
};
