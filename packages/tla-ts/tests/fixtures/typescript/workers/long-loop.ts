let isMarked = false;
let total = 0;

const count = (rounds: number) => {
  let round = 0;
  while (round < rounds) round++;
  return round;
};

export const mark = () => {
  if (!isMarked) isMarked = true;
};

export const run = () => {
  if (total === 0) total = count(2_500_000);
};
