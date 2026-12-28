export let count = 0;

export const increment = (n: number) => {
  if (n > 0) count += n;
};

export const reset = () => {
  count = 0;
};
