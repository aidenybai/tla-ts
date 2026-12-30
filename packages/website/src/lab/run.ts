import {
  DIRECTIONS,
  getNextSquare,
  MAZE_HEART,
  type MazeMap,
  type Square,
} from "@/components/maze-scene";

export interface Spot {
  square: Square;
  parent: Spot | undefined;
  depth: number;
}

export interface Run {
  spots: Spot[];
  path: Spot[];
  depth: number;
}

export const START: Square = { x: 0, y: 6 };

const getKey = (square: Square) => square.y * 7 + square.x;

export const getRun = (map: MazeMap): Run => {
  const first: Spot = { square: START, parent: undefined, depth: 0 };
  const spots = [first];
  const seen = new Set([getKey(START)]);
  const finish = (last: Spot | undefined): Run => {
    const path: Spot[] = [];
    for (let spot = last; spot; spot = spot.parent) path.unshift(spot);
    return { spots, path, depth: spots[spots.length - 1].depth };
  };
  for (const spot of spots)
    for (const direction of DIRECTIONS) {
      const square = getNextSquare(map, spot.square, direction);
      if (seen.has(getKey(square))) continue;
      seen.add(getKey(square));
      const next = { square, parent: spot, depth: spot.depth + 1 };
      spots.push(next);
      if (square.x === MAZE_HEART.x && square.y === MAZE_HEART.y) return finish(next);
    }
  return finish(undefined);
};
