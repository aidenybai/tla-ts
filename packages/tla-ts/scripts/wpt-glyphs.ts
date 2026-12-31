import { getWinding } from "./wpt-regions";

/** The outline of a letter in the units of its font, with y up. */
export interface LetterOutline {
  /** How large a unit is in pixels, across and down. */
  scale: number[];
  /** The first point of each contour, and the two controls and the end of each of its curves. */
  contours: number[][];
  /** How many pixels wider the strokes of a letter are that its font has no bold face for. */
  smear?: number;
  /** How many letters back the one is that a mark is on, and where the mark is from there. */
  anchor?: readonly [back: number, across: number, above: number];
  /** The point that a vertical line starts at, for a letter that stands upright in one. */
  origin?: readonly [across: number, above: number];
}

/** A letter's loops on a line of text, and the ends of what they cover. */
export interface PlacedLetter {
  loops: number[][];
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const CURVE_STEPS = 8;

const mixCurve = (from: number, one: number, other: number, end: number, share: number) => {
  const rest = 1 - share;
  return (
    rest ** 3 * from +
    3 * rest ** 2 * share * one +
    3 * rest * share ** 2 * other +
    share ** 3 * end
  );
};

const flattenContour = (contour: readonly number[]) => {
  const loop = contour.slice(0, 2);
  for (let index = 2; index < contour.length; index += 6) {
    const curve = contour.slice(index - 2, index + 6);
    const isLine =
      curve[0] === curve[2] &&
      curve[1] === curve[3] &&
      curve[4] === curve[6] &&
      curve[5] === curve[7];
    const steps = isLine ? 1 : CURVE_STEPS;
    for (let step = 1; step <= steps; step += 1) {
      const share = step / steps;
      loop.push(
        mixCurve(curve[0], curve[2], curve[4], curve[6], share),
        mixCurve(curve[1], curve[3], curve[5], curve[7], share),
      );
    }
  }
  return loop;
};

export const placeLetter = (
  outline: LetterOutline,
  start: number,
  baseline: number,
  middle: number,
): PlacedLetter => {
  const [scaleX, scaleY] = outline.scale;
  const origin = outline.origin;
  const smear = outline.smear ?? 0;
  const shifts = smear === 0 ? [0] : [0, smear / 2, smear];
  const loops = shifts.flatMap((shift) =>
    outline.contours.map((contour) => {
      const loop = flattenContour(contour);
      return loop.map((value, index) =>
        origin === undefined
          ? index % 2 === 0
            ? start + shift + value * scaleX
            : baseline - value * scaleY
          : index % 2 === 0
            ? start + (origin[1] - loop[index + 1]) * scaleY
            : middle - shift - (loop[index - 1] - origin[0]) * scaleX,
      );
    }),
  );
  const across = loops.flatMap((loop) => loop.filter((_value, index) => index % 2 === 0));
  const down = loops.flatMap((loop) => loop.filter((_value, index) => index % 2 === 1));
  return {
    loops,
    left: Math.min(...across),
    top: Math.min(...down),
    right: Math.max(...across),
    bottom: Math.max(...down),
  };
};

export const isInLetter = (letter: PlacedLetter, across: number, down: number) =>
  across >= letter.left &&
  across <= letter.right &&
  down >= letter.top &&
  down <= letter.bottom &&
  letter.loops.reduce((sum, loop) => sum + getWinding(loop, across, down), 0) !== 0;
