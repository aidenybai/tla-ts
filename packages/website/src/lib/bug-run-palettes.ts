import { getLevel, LEVEL_ROWS } from "./bug-run";
import type { Color } from "./bug-run-renderer";
import { blend, rgb, smooth } from "./sandbox-figure";

export interface Palette {
  top: Color;
  horizon: Color;
  tile: Color;
  otherTile: Color;
  accent: Color;
}

const getColor = (hex: string): Color => {
  const color = rgb(hex);
  return [color[0], color[1], color[2]];
};

const getPalette = (hexes: string[]): Palette => ({
  top: getColor(hexes[0]),
  horizon: getColor(hexes[1]),
  tile: getColor(hexes[2]),
  otherTile: getColor(hexes[3]),
  accent: getColor(hexes[4]),
});

const PALETTES = [
  getPalette(["#170b3b", "#ff8a5c", "#5b4be6", "#a63fc4", "#ffd84d"]),
  getPalette(["#03193d", "#5fe8c0", "#10a3b5", "#2a56c9", "#fff36b"]),
  getPalette(["#1a1060", "#ffb48f", "#4a9bf5", "#7a6cf0", "#fff27a"]),
  getPalette(["#0a2440", "#e6f06a", "#26ad6a", "#0f8296", "#ff8df0"]),
  getPalette(["#08060f", "#3fd6a4", "#3a3a55", "#252538", "#ff5fd0"]),
];

export const getTilePalette = (row: number) => PALETTES[getLevel(row) % PALETTES.length];

export const mixColors = (first: Color, second: Color, share: number): Color => [
  blend(first[0], second[0], share),
  blend(first[1], second[1], share),
  blend(first[2], second[2], share),
];

export const getSkyPalette = (distance: number): Palette => {
  const from = getTilePalette(distance);
  const next = getTilePalette(distance + LEVEL_ROWS);
  const share = smooth(LEVEL_ROWS - 45, LEVEL_ROWS, distance % LEVEL_ROWS);
  return {
    top: mixColors(from.top, next.top, share),
    horizon: mixColors(from.horizon, next.horizon, share),
    tile: mixColors(from.tile, next.tile, share),
    otherTile: mixColors(from.otherTile, next.otherTile, share),
    accent: mixColors(from.accent, next.accent, share),
  };
};
