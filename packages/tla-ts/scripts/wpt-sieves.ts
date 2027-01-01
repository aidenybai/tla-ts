import { createLayer, putInk } from "./wpt-canvas";
import type { Canvas } from "./wpt-canvas";
import { filterLayer, getReach, getRegions, readFilter } from "./wpt-filters";
import { getDrawingShade } from "./wpt-paints";
import type { Drawing, FilteredPaint, Paint } from "./wpt-paints";
import { getBounds, getPoint, growBounds, meetBounds } from "./wpt-regions";
import type { ReadPicture } from "./wpt-turns";

export const MOST_MOVED = 800;

const runFilter = (
  paint: FilteredPaint,
  canvas: Canvas,
  readPicture: ReadPicture,
): Paint | undefined => {
  const drawing = runDrawing(paint.drawing, canvas, readPicture);
  const steps = readFilter(paint.filter, paint.axes, paint.references);
  if (drawing === undefined || steps === undefined) return undefined;
  const regions = getRegions(steps);
  const layer = createLayer(
    canvas,
    regions.length === 0
      ? growBounds(canvas, getReach(steps))
      : meetBounds(getBounds(regions, 0), growBounds(canvas, getReach(steps) + MOST_MOVED)),
  );
  for (let spot = 0; spot < layer.pixels.length; spot += 1) {
    const [pointX, pointY] = getPoint(layer, spot);
    const shade = getDrawingShade(drawing, pointX, pointY, readPicture);
    putInk(layer, spot, shade.value, shade.alpha);
  }
  if (layer.alphas !== null) filterLayer(layer, layer.alphas, steps, readPicture);
  return { kind: "layer", layer };
};

const runPaint = (paint: Paint, canvas: Canvas, readPicture: ReadPicture): Paint | undefined => {
  if (paint.kind === "filtered") return runFilter(paint, canvas, readPicture);
  if (paint.kind !== "image") return paint;
  const drawing = runDrawing(paint.drawing, canvas, readPicture);
  return drawing === undefined ? undefined : { ...paint, drawing };
};

/** A drawing in the pixels of a canvas with the results of its filters, or nothing where one is unknown. */
export const runDrawing = (
  drawing: Drawing,
  canvas: Canvas,
  readPicture: ReadPicture,
): Drawing | undefined => {
  const shapes = drawing.shapes.flatMap((shape) => {
    const paint = runPaint(shape.paint, canvas, readPicture);
    return paint === undefined ? [] : [{ ...shape, paint }];
  });
  return shapes.length < drawing.shapes.length ? undefined : { ...drawing, shapes };
};
