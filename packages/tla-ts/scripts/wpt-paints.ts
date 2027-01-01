import { getInkColor } from "./wpt-canvas";
import type { Canvas } from "./wpt-canvas";
import type { Shade } from "./wpt-colors";
import type { Reference } from "./wpt-filters";
import type { Area } from "./wpt-gradients";
import type { Picture, ReadPicture } from "./wpt-turns";

export interface Edges {
  isEvenOdd: boolean;
  /** Each edge is [top, bottom, x at its top, run, 1 or -1]. */
  edges: number[][];
}

type Cut = Edges | { any: Cut[][] };

interface Shape extends Edges {
  paint: Paint;
  alpha: number;
  clips: Cut[];
  veil?: DrawingVeil;
}

export interface Drawing {
  size: number[];
  pixels: number[];
  shapes: Shape[];
}

export interface DrawingVeil {
  kind: "drawing";
  region: Edges;
  isLuminous: boolean;
  drawing: Drawing;
}

interface GradientPaint {
  kind: "linear" | "radial";
  /** A matrix by columns that takes a point of the shape to one of the gradient. */
  inverse: number[];
  from: number[];
  to: number[];
  start: number;
  end: number;
  spread: string;
  /** Each stop is [place, red, green, blue, alpha]. */
  stops: number[][];
}

export interface FilteredPaint {
  kind: "filtered";
  filter: string;
  axes: number[];
  references: (Reference | null)[];
  drawing: Drawing;
}

export type Paint =
  | { kind: "color"; color: number[] }
  | { kind: "unknown"; what: string }
  | { kind: "image"; inverse: number[]; isRepeated: boolean; drawing: Drawing }
  | { kind: "picture"; inverse: number[]; size: number[]; source: string }
  | FilteredPaint
  | { kind: "layer"; layer: Canvas }
  | GradientPaint;

const NEARLY_ZERO = 1e-9;

const getValue = (channels: readonly number[]) =>
  channels.reduce((sum, channel) => sum * 256 + Math.round(channel), 0);

export const isInEdges = (shape: Edges, pointX: number, pointY: number) => {
  let winding = 0;
  for (const [top, bottom, start, run, way] of shape.edges) {
    if (pointY >= top && pointY < bottom && start + run * (pointY - top) <= pointX) winding += way;
  }
  return shape.isEvenOdd ? winding % 2 !== 0 : winding !== 0;
};

const isInCut = (cut: Cut, pointX: number, pointY: number): boolean =>
  "any" in cut
    ? cut.any.some((part) => part.every((inner) => isInCut(inner, pointX, pointY)))
    : isInEdges(cut, pointX, pointY);

const getMapped = (matrix: readonly number[], pointX: number, pointY: number) => {
  const [across, down, depth] = [0, 1, 3].map(
    (row) => matrix[row] * pointX + matrix[4 + row] * pointY + matrix[12 + row],
  );
  return [across / depth, down / depth];
};

const getRadialPlace = (paint: GradientPaint, across: number, down: number) => {
  const [runX, runY] = [paint.to[0] - paint.from[0], paint.to[1] - paint.from[1]];
  const growth = paint.end - paint.start;
  if (runX === 0 && runY === 0 && growth === 0) return undefined;
  const square = runX * runX + runY * runY - growth * growth;
  const half = across * runX + down * runY + paint.start * growth;
  const rest = across * across + down * down - paint.start * paint.start;
  const isInRadius = (place: number) => paint.start + place * growth >= 0;
  if (Math.abs(square) < NEARLY_ZERO) {
    const place = rest / (2 * half);
    return half !== 0 && isInRadius(place) ? place : undefined;
  }
  const spare = half * half - square * rest;
  if (spare < 0) return undefined;
  const places = [half + Math.sqrt(spare), half - Math.sqrt(spare)].map((sum) => sum / square);
  return places.toSorted((left, right) => right - left).find(isInRadius);
};

const getLinearPlace = (paint: GradientPaint, across: number, down: number) => {
  const [runX, runY] = [paint.to[0] - paint.from[0], paint.to[1] - paint.from[1]];
  return runX === 0 && runY === 0
    ? undefined
    : (across * runX + down * runY) / (runX * runX + runY * runY);
};

const getSpreadPlace = (spread: string, place: number) => {
  const turn = Math.floor(place);
  if (spread === "pad") return place;
  return spread === "repeat" || turn % 2 === 0 ? place - turn : 1 - (place - turn);
};

const getGradientShade = (paint: GradientPaint, pointX: number, pointY: number) => {
  const [across, down] = getMapped(paint.inverse, pointX, pointY);
  const getPlace = paint.kind === "linear" ? getLinearPlace : getRadialPlace;
  const found = getPlace(paint, across - paint.from[0], down - paint.from[1]);
  if (found === undefined) return undefined;
  const place = getSpreadPlace(paint.spread, found);
  const next = paint.stops.findIndex((stop) => stop[0] > place);
  const last = paint.stops[next < 0 ? paint.stops.length - 1 : Math.max(0, next - 1)];
  const other = paint.stops[Math.max(0, next)];
  const share = next > 0 ? (place - last[0]) / (other[0] - last[0]) : 0;
  const mixed = last.map((part, index) =>
    share === 0 ? part : part + (other[index] - part) * share,
  );
  return { value: getValue(mixed.slice(1, 4)), alpha: mixed[4] };
};

export const getPictureShade = (picture: Picture, area: Area, across: number, down: number) => {
  const column = Math.min(picture.width - 1, Math.floor((across / area.width) * picture.width));
  const row = Math.min(picture.height - 1, Math.floor((down / area.height) * picture.height));
  const spot = (row * picture.width + column) * 4;
  const octets = picture.octets;
  return {
    value: octets[spot] * 65_536 + octets[spot + 1] * 256 + octets[spot + 2],
    alpha: octets[spot + 3] / 255,
  };
};

const getLayerShade = (layer: Canvas, pointX: number, pointY: number): Shade | undefined => {
  const column = Math.floor(pointX) - layer.left;
  const row = Math.floor(pointY) - layer.top;
  if (column < 0 || row < 0 || column >= layer.width || row >= layer.height) return undefined;
  const spot = row * layer.width + column;
  return { value: getInkColor(layer, layer.pixels[spot]), alpha: layer.alphas?.[spot] ?? 1 };
};

export const getPaintShade = (
  paint: Paint,
  pointX: number,
  pointY: number,
  readPicture: ReadPicture,
): Shade | undefined => {
  if (paint.kind === "color") {
    return { value: getValue(paint.color.slice(0, 3)), alpha: paint.color[3] / 255 };
  }
  if (paint.kind === "unknown" || paint.kind === "filtered") return undefined;
  if (paint.kind === "layer") return getLayerShade(paint.layer, pointX, pointY);
  if (paint.kind !== "image" && paint.kind !== "picture") {
    return getGradientShade(paint, pointX, pointY);
  }
  const [across, down] = getMapped(paint.inverse, pointX, pointY);
  if (paint.kind === "picture") {
    const picture = readPicture(paint.source);
    const [width, height] = paint.size;
    const isOutside = across < 0 || down < 0 || across >= width || down >= height;
    if (picture === undefined || isOutside) return undefined;
    return getPictureShade(picture, { width, height }, across, down);
  }
  const [width, height] = paint.drawing.size;
  const isOutside = across < 0 || down < 0 || across >= width || down >= height;
  if (!paint.isRepeated && isOutside) return undefined;
  return getDrawingShade(
    paint.drawing,
    across - Math.floor(across / width) * width,
    down - Math.floor(down / height) * height,
    readPicture,
  );
};

export const getLight = (shade: Shade) => {
  const [red, green, blue] = [65_536, 256, 1].map((unit) => Math.floor(shade.value / unit) % 256);
  return (shade.alpha * (0.2126 * red + 0.7152 * green + 0.0722 * blue)) / 255;
};

export const getDrawingAlpha = (
  veil: DrawingVeil,
  pointX: number,
  pointY: number,
  readPicture: ReadPicture,
) => {
  if (!isInEdges(veil.region, pointX, pointY)) return 0;
  const shade = getDrawingShade(veil.drawing, pointX, pointY, readPicture);
  return veil.isLuminous ? getLight(shade) : shade.alpha;
};

export const getDrawingShade = (
  drawing: Drawing,
  across: number,
  down: number,
  readPicture: ReadPicture,
): Shade => {
  const pointX = (across * drawing.pixels[0]) / drawing.size[0];
  const pointY = (down * drawing.pixels[1]) / drawing.size[1];
  let mixed = [0, 0, 0];
  let alpha = 0;
  for (const shape of drawing.shapes) {
    if (!isInEdges(shape, pointX, pointY)) continue;
    if (!shape.clips.every((clip) => isInCut(clip, pointX, pointY))) continue;
    const shade = getPaintShade(shape.paint, pointX, pointY, readPicture);
    if (shade === undefined) continue;
    const share = shape.veil ? getDrawingAlpha(shape.veil, pointX, pointY, readPicture) : 1;
    const top = shade.alpha * shape.alpha * share;
    const below = alpha * (1 - top);
    alpha = top + below;
    if (alpha === 0) continue;
    const channels = [65_536, 256, 1].map((unit) => Math.floor(shade.value / unit) % 256);
    mixed = mixed.map((channel, index) => (channels[index] * top + channel * below) / alpha);
  }
  return { value: getValue(mixed), alpha };
};
