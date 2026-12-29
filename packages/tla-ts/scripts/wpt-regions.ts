import type { Bounds } from "./wpt-canvas";

/** A box that a page shows, by its corners in the viewport and its own size. */
export interface Placed {
  quad: number[];
  size: number[];
}

export interface Clip extends Placed {
  radii: number[];
  /** The clip's edge from its corner, where a corner isn't round. */
  contour: number[] | null;
}

export interface Outline {
  isEvenOdd: boolean;
  /** Whether the points outside of the loops are the ones that it holds. */
  isOutside: boolean;
  loops: number[][];
  masks: Mask[];
}

export type Mask = Outline[];

export const getWinding = (loop: readonly number[], pointX: number, pointY: number) => {
  let winding = 0;
  for (let index = 0; index < loop.length; index += 2) {
    const next = (index + 2) % loop.length;
    const fromY = loop[index + 1];
    const toY = loop[next + 1];
    if (fromY <= pointY === toY <= pointY) continue;
    const cross = loop[index] + ((pointY - fromY) / (toY - fromY)) * (loop[next] - loop[index]);
    if (cross > pointX) winding += toY > fromY ? 1 : -1;
  }
  return winding;
};

export const isInOutline = (outline: Outline, pointX: number, pointY: number) => {
  const winding = outline.loops.reduce((sum, loop) => sum + getWinding(loop, pointX, pointY), 0);
  return (outline.isEvenOdd ? winding % 2 !== 0 : winding !== 0) !== outline.isOutside;
};

export const isInMask = (mask: Mask, pointX: number, pointY: number): boolean =>
  mask.some(
    (outline) =>
      isInOutline(outline, pointX, pointY) &&
      outline.masks.every((inner) => isInMask(inner, pointX, pointY)),
  );

export const isInCorners = (gaps: readonly number[], radii: readonly number[]) => {
  for (let corner = 0; corner < 4; corner += 1) {
    const width = radii[corner * 2];
    const height = radii[corner * 2 + 1];
    if (width <= 0 || height <= 0) continue;
    const across = 1 - gaps[corner === 0 || corner === 3 ? 3 : 1] / width;
    const down = 1 - gaps[corner < 2 ? 0 : 2] / height;
    if (across > 0 && down > 0 && across * across + down * down > 1) return false;
  }
  return true;
};

export const EDGE = 1e-6;

interface Placement {
  across: number;
  down: number;
}

export const getSpread = (box: Placed, pointX: number, pointY: number) => {
  const quad = box.quad;
  const determinant =
    (quad[2] - quad[0]) * (quad[7] - quad[1]) - (quad[3] - quad[1]) * (quad[6] - quad[0]);
  if (Math.abs(determinant) < EDGE) return undefined;
  const across =
    ((pointX - quad[0]) * (quad[7] - quad[1]) - (pointY - quad[1]) * (quad[6] - quad[0])) /
    determinant;
  const down =
    ((pointY - quad[1]) * (quad[2] - quad[0]) - (pointX - quad[0]) * (quad[3] - quad[1])) /
    determinant;
  return { across, down };
};

const isShare = (share: number) => share >= -EDGE && share < 1 - EDGE;

export const getPlacement = (
  box: Placed,
  pointX: number,
  pointY: number,
): Placement | undefined => {
  const spread = getSpread(box, pointX, pointY);
  return spread !== undefined && isShare(spread.across) && isShare(spread.down)
    ? { across: spread.across * box.size[0], down: spread.down * box.size[1] }
    : undefined;
};

export const getGaps = (box: Placed, place: Placement) => [
  place.down,
  box.size[0] - place.across,
  box.size[1] - place.down,
  place.across,
];

export const isInClip = (clip: Clip, pointX: number, pointY: number) => {
  const place = getPlacement(clip, pointX, pointY);
  if (place === undefined) return false;
  return clip.contour === null
    ? isInCorners(getGaps(clip, place), clip.radii)
    : getWinding(clip.contour, place.across, place.down) > 0;
};

/** The whole pixels around some boxes, grown on each side. */
export const getBounds = (quads: readonly (readonly number[])[], grown: number): Bounds => {
  const across = quads.flatMap((quad) => quad.filter((_value, index) => index % 2 === 0));
  const down = quads.flatMap((quad) => quad.filter((_value, index) => index % 2 === 1));
  const left = Math.floor(Math.min(...across) - grown);
  const top = Math.floor(Math.min(...down) - grown);
  return {
    left,
    top,
    width: Math.ceil(Math.max(...across) + grown) - left,
    height: Math.ceil(Math.max(...down) + grown) - top,
  };
};

export const growBounds = (bounds: Bounds, grown: number): Bounds => ({
  left: bounds.left - grown,
  top: bounds.top - grown,
  width: bounds.width + 2 * grown,
  height: bounds.height + 2 * grown,
});

export const meetBounds = (one: Bounds, other: Bounds): Bounds => {
  const left = Math.max(one.left, other.left);
  const top = Math.max(one.top, other.top);
  return {
    left,
    top,
    width: Math.max(0, Math.min(one.left + one.width, other.left + other.width) - left),
    height: Math.max(0, Math.min(one.top + one.height, other.top + other.height) - top),
  };
};
