import type { SearchState } from "./search";

const MAZE_MAP = [".......", ".......", "..#.#..", "..#o#..", "..###..", ".......", "......."];
export const MAZE_SQUARES = MAZE_MAP.flatMap((row, y) =>
  [...row].map((kind, x) => ({ x, y, kind, key: `${x},${y}` })),
);
export const MAZE_WALLS = MAZE_SQUARES.filter((square) => square.kind === "#");
export const MAZE_START: Square = { x: 0, y: 6 };
export const MAZE_HEART = { x: 3, y: 3 };

export interface Square {
  x: number;
  y: number;
}

export const DIRECTIONS = [
  { name: "up", move: [0, -1], key: "ArrowUp", glyph: "↑" },
  { name: "left", move: [-1, 0], key: "ArrowLeft", glyph: "←" },
  { name: "down", move: [0, 1], key: "ArrowDown", glyph: "↓" },
  { name: "right", move: [1, 0], key: "ArrowRight", glyph: "→" },
] as const;

export type Direction = (typeof DIRECTIONS)[number];

export const isWall = (square: Square) => MAZE_MAP[square.y]?.[square.x] === "#";

export const getNextSquare = (from: Square, direction: Direction): Square => {
  const next = { x: from.x + direction.move[0], y: from.y + direction.move[1] };
  return MAZE_MAP[next.y]?.[next.x] === undefined || isWall(next) ? from : next;
};

export const getTestMoves = (start: Square) => {
  const paths = new Map<string, Direction[]>([[`${start.x} ${start.y}`, []]]);
  const waiting = [start];
  for (const from of waiting) {
    const moves = paths.get(`${from.x} ${from.y}`) ?? [];
    if (from.x === MAZE_HEART.x && from.y === MAZE_HEART.y) return moves.slice(0, 3);
    for (const direction of DIRECTIONS) {
      const next = getNextSquare(from, direction);
      if (paths.has(`${next.x} ${next.y}`)) continue;
      paths.set(`${next.x} ${next.y}`, [...moves, direction]);
      waiting.push(next);
    }
  }
  return [];
};

export const getStateSquare = (state: SearchState | undefined): Square => {
  const values = new Map(state?.variables.map((variable) => [variable.name, variable.value]));
  return { x: Number(values.get("x")), y: Number(values.get("y")) };
};
