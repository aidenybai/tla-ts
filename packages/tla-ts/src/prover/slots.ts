export const createSlots = (count: number) => {
  let free = count;
  const waiting: Record<"obligation" | "spare", (() => void)[]> = { obligation: [], spare: [] };
  return {
    take: (use: keyof typeof waiting) => {
      if (free === 0) return new Promise<void>((resolve) => waiting[use].push(resolve));
      free--;
      return Promise.resolve();
    },
    release: () => {
      const next = waiting.obligation.shift() ?? waiting.spare.shift();
      if (next === undefined) free++;
      else next();
    },
  };
};
