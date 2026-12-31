import type { MazeMap, MazeView, Square } from "@/components/maze-scene";
import type { Source, Token } from "./site-data";

const ROW = /^(.*?)([.#o]{7})(.*)$/;
const CELL_STYLE = { lineHeight: "1.7", transition: "background-color 150ms ease-out" };
const REACHED_STYLE = {
  backgroundColor: "color-mix(in srgb, var(--syntax-number) 18%, transparent)",
};
const PLAYER_STYLE = {
  backgroundColor: "color-mix(in srgb, var(--syntax-number) 45%, transparent)",
};
const FAILED_STYLE = {
  backgroundColor: "var(--destructive)",
  "--token-light": "var(--background)",
  "--token-dark": "var(--background)",
};
const NO_STYLE = {};

export type MapLights = Pick<MazeView, "player" | "trail" | "reached" | "isHeartTaken">;

const hasSquare = (squares: Square[], square: Square) =>
  squares.some((other) => other.x === square.x && other.y === square.y);

const getLight = (lights: MapLights, square: Square): Record<string, string> => {
  const isOnTrail = hasSquare(lights.trail, square);
  if (isOnTrail && lights.isHeartTaken) return FAILED_STYLE;
  if (hasSquare([lights.player], square)) return PLAYER_STYLE;
  return isOnTrail || hasSquare(lights.reached, square) ? REACHED_STYLE : NO_STYLE;
};

/** Splits each row of the map into its squares, and colors the ones the robot has been to. */
export const lightMap = (source: Source, map: MazeMap, lights: MapLights): Source => {
  let rowCount = 0;
  const lightToken = (token: Token): Token[] => {
    const row = ROW.exec(token.content);
    if (!row || rowCount === map.length) return [token];
    const y = rowCount;
    rowCount += 1;
    return [
      { ...token, content: row[1] },
      ...[...row[2]].map((content, x) => ({
        content,
        style: { ...token.style, ...CELL_STYLE, ...getLight(lights, { x, y }) },
      })),
      { ...token, content: row[3] },
    ];
  };
  return { code: source.code, lines: source.lines.map((line) => line.flatMap(lightToken)) };
};
