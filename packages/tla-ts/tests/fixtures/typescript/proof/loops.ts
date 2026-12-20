// Loops of each kind: literal bounds, which unroll, and arrays, sets and ranges of unknown size,
// which become quantifiers, set images and sequences.
let grid: number[] = [];
let tags: Set<number> = new Set();
let steps = 0;
let isFlagged = false;

export const fill = (n: number) => {
  const row: number[] = [];
  for (let i = 0; i < n; i++) row.push(i);
  grid = row;
};

export const tally = (xs: number[]) => {
  for (const x of xs) {
    if (x < 0) continue;
    tags.add(x);
  }
  for (const x of xs) {
    if (x > 1000) {
      isFlagged = true;
      break;
    }
  }
  steps += xs.length;
};

export const settle = () => {
  let remaining = 3;
  outer: while (remaining > 0) {
    remaining -= 1;
    for (const bonus of [1, 2]) {
      if (bonus === 2 && remaining === 1) continue outer;
      steps += bonus;
    }
  }
  let tries = 0;
  do {
    steps += 1;
    tries += 1;
  } while (tries < 2);
};

export const isNonNegative = () => steps >= 0 && grid.every((cell) => cell >= 0);

export const hasNoNegativeTag = () => !tags.has(-1);

export const flagsLargeTags = () => !tags.has(2000) || isFlagged;

export const isGridNatural = () => {
  for (const cell of grid) {
    if (cell < 0) return false;
  }
  return true;
};
