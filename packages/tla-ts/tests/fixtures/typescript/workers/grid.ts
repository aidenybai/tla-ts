// A walk to the far corner of a grid, whose every step does enough arithmetic that a check's
// workers start before its search ends.
type Step = 1 | 2;

const size = 18;

let x = 0;
let y = 0;
let label = "start";

const mix = (seed: number) => {
  let total = 0;
  for (let round = 0; round < 150; round++) total = (total * 31 + seed + round) % 1009;
  return total;
};

export const right = (by: Step) => {
  if (x + by > size) return;
  x += by;
  label = `cell ${x},${y}:${mix(x * size + y)}`;
};

export const up = (by: Step) => {
  if (y + by > size) return;
  y += by;
  label = `cell ${x},${y}:${mix(x * size + y)}`;
};

export const notCorner = () => !(x === size && y === size);

export const isNamed = () => label.startsWith(x + y === 0 ? "start" : "cell");
