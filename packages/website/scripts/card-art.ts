import { createJavaRandom } from "../../tla-ts/src/tlc/random";
import { LOGO_PATH } from "../src/lib/logo";
import type { BugPoint } from "./bug-embeddings";
import { type Place, RED } from "./social-card";

const DIM = "#2b2b2b";
const FAINT = "#5c5c5c";
const GREEN = "#85e89d";
const BLUE = "#79b8ff";

const range = (length: number) => Array.from({ length }, (_item, index) => index);

const FADE = `<defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a0a0a"/><stop offset="1" stop-color="#0a0a0a" stop-opacity="0"/></linearGradient></defs>`;
const fadeFrom = (top: number, height: number) =>
  `${FADE}<rect width="1200" height="${top}" fill="#0a0a0a"/><rect y="${top}" width="1200" height="${height}" fill="url(#fade)"/>`;

const GRAPH_LAYERS = [1, 3, 7, 13, 21];
const FAILING_PATH = [0, 1, 4, 7, 13];

const getState = (layer: number, index: number) => ({
  x: 600 + (index - (GRAPH_LAYERS[layer] - 1) / 2) * 58,
  y: 362 + layer * 58,
});

export const drawStateGraph = () => {
  const links = GRAPH_LAYERS.slice(1).flatMap((count, layer) =>
    range(count).map((index) => {
      const from = Math.round((index * (GRAPH_LAYERS[layer] - 1)) / (count - 1));
      return { layer, from, target: index };
    }),
  );
  const isFailing = (layer: number, index: number) => FAILING_PATH[layer] === index;
  const drawLink = (layer: number, from: number, target: number, color: string, width: number) => {
    const start = getState(layer, from);
    const end = getState(layer + 1, target);
    return `<path d="M${start.x} ${start.y}L${end.x} ${end.y}" stroke="${color}" stroke-width="${width}"/>`;
  };
  return [
    ...links.map((link) => drawLink(link.layer, link.from, link.target, DIM, 2)),
    ...FAILING_PATH.slice(1).map((target, layer) =>
      drawLink(layer, FAILING_PATH[layer], target, RED, 3),
    ),
    ...GRAPH_LAYERS.flatMap((count, layer) =>
      range(count).map((index) => {
        const state = getState(layer, index);
        const isLast = layer === GRAPH_LAYERS.length - 1;
        const color = !isFailing(layer, index) ? FAINT : isLast ? RED : "#ededed";
        return `<circle cx="${state.x}" cy="${state.y}" r="${isFailing(layer, index) ? 9 : 6}" fill="${color}"/>`;
      }),
    ),
  ].join("");
};

const CELL = 30;
const CELL_ROWS = 8;

export const drawWeakLink = () => {
  const random = createJavaRandom(7n);
  const squares = range(CELL_ROWS).flatMap((row) =>
    range(40).map((column) => {
      const isWeak = row === 4 && column === 22;
      const shade = 26 + Math.floor(random.nextDouble() * 34);
      return `<rect x="${column * CELL + 3}" y="${390 + row * CELL + 3}" width="24" height="24" fill="${isWeak ? RED : `rgb(${shade},${shade},${shade})`}"/>`;
    }),
  );
  return `${squares.join("")}${fadeFrom(390, 110)}`;
};

const MAZE = [".......", ".......", "..#.#..", "..#o#..", "..###..", ".......", "......."];
const HEART_PATH = [
  [0, 6],
  [0, 5],
  [0, 4],
  [0, 3],
  [0, 2],
  [0, 1],
  [1, 1],
  [2, 1],
  [3, 1],
  [3, 2],
  [3, 3],
];

export const drawMaze = () => {
  const size = 44;
  const left = 305;
  const drawSquare = (x: number, y: number, color: string, inset: number) =>
    `<rect x="${left + x * size + inset}" y="${322 + y * size + inset}" width="${size - inset * 2}" height="${size - inset * 2}" fill="${color}"/>`;
  return [
    ...range(MAZE.length).flatMap((y) =>
      range(28).map((column) => {
        const x = column - 7;
        const kind = MAZE[y][x];
        const color = kind === "#" ? FAINT : kind === undefined ? "#101010" : "#1c1c1c";
        return drawSquare(x, y, color, 2);
      }),
    ),
    ...HEART_PATH.map((square) => drawSquare(square[0], square[1], BLUE, 16)),
    drawSquare(0, 6, GREEN, 8),
    drawSquare(3, 3, RED, 8),
  ].join("");
};

export const drawMark = () =>
  `<path d="${LOGO_PATH}" fill="#1c1c1c" shape-rendering="crispEdges" transform="translate(780 330) scale(44)"/>`;

const BOTTOM = 610;
const LONGEST_LINK = 120;

export const getPlaces = (points: BugPoint[], top: number): Place[] => {
  const across = points.map((point) => point[0]);
  const down = points.map((point) => point[1]);
  const left = Math.min(...across);
  const first = Math.min(...down);
  const width = Math.max(...across) - left;
  const height = Math.max(...down) - first;
  return points.map((point) => ({
    x: Math.round(20 + ((point[0] - left) / width) * 1160),
    y: Math.round(top + ((point[1] - first) / height) * (BOTTOM - top)),
  }));
};

export const drawBugMap = (points: BugPoint[], places: Place[], color: string) =>
  [
    ...points.flatMap((point, index) => {
      const from = places[index];
      const nearest = places[point[3]];
      return Math.hypot(from.x - nearest.x, from.y - nearest.y) > LONGEST_LINK
        ? []
        : [`<path d="M${from.x} ${from.y}L${nearest.x} ${nearest.y}" stroke="${DIM}"/>`];
    }),
    ...places.map((place) => `<circle cx="${place.x}" cy="${place.y}" r="3.5" fill="${color}"/>`),
  ].join("");
