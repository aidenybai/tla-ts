// A walk across a grid whose late step reads a variable by a name it computes, so that a worker reads it first.
const size = 18;
let x = 0;
let y = 0;
let seen: string | undefined = "";
const env = process.env;
const mix = (seed: number): number => {
  let total = 0;
  for (const round of Array(150).keys()) total = (total * 31 + seed + round) % 1009;
  return total;
};
const read = (name: string): void => {
  if (mix(x * size + y) < 0) return;
  if (x === 16 && y === 15) seen = env[["FO", name].join("")];
};
export const right = (by: 1 | 2): void => {
  if (x + by > size) return;
  x += by;
  read("O");
};
export const up = (by: 1 | 2): void => {
  if (y + by > size) return;
  y += by;
  read("O");
};
export const isUnread = (): boolean => seen === "";
