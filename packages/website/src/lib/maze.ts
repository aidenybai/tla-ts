export const MAZE_MAP = [
  ".......",
  ".......",
  "..#.#..",
  "..#o#..",
  "..###..",
  ".......",
  ".......",
];
export const MAZE_HEART = { x: 3, y: 3 };
export const MAZE_START = { x: 0, y: 6 };

export interface Square {
  x: number;
  y: number;
}

const SEARCH_MOVES = [
  [1, 0],
  [-1, 0],
  [0, -1],
  [0, 1],
];

const getKey = (square: Square) => `${square.x},${square.y}`;

export const searchMaze = () => {
  const parents = new Map<string, Square | undefined>([[getKey(MAZE_START), undefined]]);
  const visited = [MAZE_START];
  for (const from of visited) {
    for (const move of SEARCH_MOVES) {
      const next = { x: from.x + move[0], y: from.y + move[1] };
      const kind = MAZE_MAP[next.y]?.[next.x];
      if (kind === undefined || kind === "#" || parents.has(getKey(next))) continue;
      parents.set(getKey(next), from);
      visited.push(next);
      if (kind !== "o") continue;
      const trace = [next];
      for (let parent = parents.get(getKey(next)); parent; parent = parents.get(getKey(parent)))
        trace.unshift(parent);
      return { trace, visited };
    }
  }
  return { trace: [MAZE_START], visited };
};
