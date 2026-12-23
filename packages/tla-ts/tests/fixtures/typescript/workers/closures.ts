// A walk over a grid that logs its last two steps as closures, so a step's state keeps a closure
// that the search placed in an earlier state, and whose every step does enough arithmetic that a
// check's workers start before its search ends.
const size = 16;

let x = 0;
let y = 0;
const log: (() => number)[] = [];

const mix = (seed: number) => {
  let total = 0;
  for (let round = 0; round < 150; round++) total = (total * 31 + seed + round) % 1009;
  return total;
};

export const right = () => {
  if (x === size) return;
  x += 1;
  const value = mix(x);
  log.push(() => value % 4);
  if (log.length > 2) log.shift();
};

export const up = () => {
  if (y === size) return;
  y += 1;
  const value = mix(y);
  log.push(() => value % 4);
  if (log.length > 2) log.shift();
};

export const isShort = () => log.length <= 2;
