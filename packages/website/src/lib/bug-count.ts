import type { Place } from "./bug-map";

const TEXT = "1,000+";
const FONT = '160px "Whole Earth Modern", "Whole Earth Fallback", Georgia, serif';
const WIDTH = 720;
const HEIGHT = 240;
const LAYERS = 2;

const drawText = (context: CanvasRenderingContext2D, pitch: number) => {
  context.clearRect(0, 0, WIDTH, HEIGHT);
  let left = pitch * 2;
  for (const letter of TEXT) {
    context.fillText(letter, left, HEIGHT / 2);
    left += Math.round(context.measureText(letter).width / pitch) * pitch;
  }
  return context.getImageData(0, 0, WIDTH, HEIGHT).data;
};

const getCells = (context: CanvasRenderingContext2D, pitch: number) => {
  const pixels = drawText(context, pitch);
  const cells: { across: number; down: number }[] = [];
  for (let down = pitch / 2; down < HEIGHT; down += pitch)
    for (let across = pitch / 2; across < WIDTH; across += pitch)
      if (pixels[(Math.floor(down) * WIDTH + Math.floor(across)) * 4 + 3] > 127)
        cells.push({ across, down });
  return cells;
};

export const getCountFormation = (places: Place[], reach: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return undefined;
  context.font = FONT;
  context.textBaseline = "middle";
  let pitch = Math.sqrt(getCells(context, 1).length / places.length);
  while (getCells(context, pitch).length > places.length) pitch += 0.02;
  const cells = getCells(context, pitch);
  if (cells.length === 0) return undefined;
  const left = Math.min(...cells.map((cell) => cell.across));
  const right = Math.max(...cells.map((cell) => cell.across));
  const top = Math.min(...cells.map((cell) => cell.down));
  const bottom = Math.max(...cells.map((cell) => cell.down));
  const scale = (2 * reach) / (right - left);
  const spots = Array.from({ length: places.length }, (_place, index) => ({
    cell: cells[index % cells.length],
    layer: Math.min(LAYERS - 1, Math.floor(index / cells.length)),
  })).toSorted((first, second) => first.cell.across - second.cell.across);
  const formation: Place[] = [];
  const order = [...places.keys()].toSorted(
    (first, second) => places[first][0] - places[second][0],
  );
  for (const [rank, index] of order.entries()) {
    const spot = spots[rank];
    formation[index] = [
      (spot.cell.across - (left + right) / 2) * scale,
      (spot.cell.down - (top + bottom) / 2) * scale,
      -spot.layer * pitch * scale,
    ];
  }
  return { places: formation, size: pitch * scale * 0.86 };
};
