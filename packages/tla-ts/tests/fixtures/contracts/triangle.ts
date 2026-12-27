export const triangle = (size: number) => {
  let total = 0;
  for (let index = 1; index <= size; index += 1) total += index;
  return total;
};
