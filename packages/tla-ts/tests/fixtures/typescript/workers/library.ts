// A walk across a grid whose late step calls a Node library, so that a worker calls it first.
import { inspect } from "node:util";
const size = 18;
let x = 0;
let y = 0;
let seen = "";
const mix = (seed: number): number => {
  let total = 0;
  for (const round of Array(150).keys()) total = (total * 31 + seed + round) % 1009;
  return total;
};
const show = (): void => {
  if (mix(x * size + y) < 0) return;
  if (x === 16 && y === 15) seen = inspect({ x, y });
};
export const right = (by: 1 | 2): void => {
  if (x + by > size) return;
  x += by;
  show();
};
export const up = (by: 1 | 2): void => {
  if (y + by > size) return;
  y += by;
  show();
};
export const isUnseen = (): boolean => seen === "";
