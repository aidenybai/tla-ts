let count = 0;

export const increment = () => {
  count += 1;
};

export const reset = () => {
  count = 0;
};

export const isNonNegative = () => count >= 0;
