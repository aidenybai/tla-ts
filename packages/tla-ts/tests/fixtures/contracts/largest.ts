export const largest = (values: readonly number[]) => {
  let best = values[0];
  for (let index = 1; index < values.length; index += 1) {
    if (values[index] > best) best = values[index];
  }
  return best;
};
