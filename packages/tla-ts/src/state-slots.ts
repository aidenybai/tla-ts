const LINE_WORDS = 16;

/** Looks at the other slots in the same cache line before the next line, as each new line of a large table has to come from memory. `step` starts at 2 and grows by 2. */
export const getNextSlot = (base: number, step: number, wrap: number): number =>
  (step & (LINE_WORDS - 1)) === 0
    ? (base + step) & wrap
    : (base & -LINE_WORDS) | ((base + 2) & (LINE_WORDS - 1));
