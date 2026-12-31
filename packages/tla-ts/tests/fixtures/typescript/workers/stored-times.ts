const start = Date.now();
let last = start;
let runs = 0;
export const go = () => {
  if (Date.now() - last <= 100) return;
  last = start;
  runs = (runs + 1) % 3;
};
export const holds = () => runs < 3;
