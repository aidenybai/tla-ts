// A walk that keeps its whole trail, so each state has one path to it, and whose every step does
// enough arithmetic that a check's workers start before its search ends.
type Step = 1 | 2 | 3;

let depth = 0;
let trail = "";

const mix = (seed: number) => {
  let total = 0;
  for (let round = 0; round < 150; round++) total = (total * 31 + seed + round) % 1009;
  return total;
};

export const step = (by: Step) => {
  if (depth === 6) return;
  depth += 1;
  trail = `${trail}${by}:${mix(depth * 3 + by)};`;
};

export const isNamed = () => trail.split(";").length === depth + 1;
