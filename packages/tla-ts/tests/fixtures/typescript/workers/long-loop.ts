let total = 0;

const spin = (rounds: number) => {
  let sum = 0;
  for (let round = 0; round < rounds; round++) sum = (sum * 31 + round) % 1009;
  return sum;
};

export const run = () => {
  if (total === 0) total = 1 + spin(3_000_000);
};
