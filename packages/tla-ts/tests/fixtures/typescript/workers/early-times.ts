let runs = 0;
export const go = () => {
  if (Date.now() < 1e13) runs = (runs + 1) % 3;
};
export const holds = () => runs < 3;
