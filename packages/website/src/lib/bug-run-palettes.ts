import { getLevel, LEVEL_ROWS } from "./bug-run";
import type { Color } from "./bug-run-renderer";
import { blend, rgb, smooth } from "./sandbox-figure";

export interface Palette {
  top: Color;
  horizon: Color;
  tile: Color;
  otherTile: Color;
  accent: Color;
  /** The color of the robot, which stands out from the tiles. */
  body: Color;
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
  body: getColor(hexes[5]),
});

const PALETTES = [
  getPalette(["#000000", "#34343a", "#e4e4e6", "#d2d2d6", "#1a1a1c", "#1c1c1f"]),
  getPalette(["#000000", "#2c2c32", "#36363b", "#2a2a2f", "#f4f4f4", "#f4f4f4"]),
  getPalette(["#050000", "#6a130d", "#ececee", "#dadade", "#1a1a1c", "#1c1c1f"]),
  getPalette(["#000000", "#b9b9c0", "#1b1b1e", "#141416", "#f4f4f4", "#f4f4f4"]),
  getPalette(["#050000", "#5c0f0a", "#1d1a1b", "#151213", "#f4f4f4", "#f4f4f4"]),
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
    body: getTilePalette(distance).body,
  };
};
