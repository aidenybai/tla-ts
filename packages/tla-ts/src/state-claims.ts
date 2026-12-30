const CLAIM_COUNT = 1 << 16;
const CLAIM_WORDS = 4;
const CLAIM_MASK = CLAIM_COUNT - 1;
const LOW_FACTOR = 0x9e3779b1;
const HIGH_FACTOR = 0x85ebca77;

/** The position of the states that the main thread has, which comes before every chunk. */
export const MERGED = 0;

/** Where the chunks of a search write which states they send, so that later chunks don't send them too. */
export const createStateClaims = () =>
  new Int32Array(new SharedArrayBuffer(4 * CLAIM_WORDS * CLAIM_COUNT));

/** Whether this chunk or an earlier one sends the state. Threads race, so each word depends on the others. */
export const isClaimed = (claims: Int32Array, low: number, high: number, position: number) => {
  const base = (high & CLAIM_MASK) * CLAIM_WORDS;
  const claimed = claims[base + 2] | 0;
  return (
    claims[base] === (low ^ Math.imul(claimed ^ high, LOW_FACTOR)) &&
    claims[base + 1] === (high ^ Math.imul(claimed ^ low, HIGH_FACTOR)) &&
    claimed <= position
  );
};

/** Reads where states would be claimed at once, so that the reads wait for memory together. */
export const touchClaims = (claims: Int32Array, hashes: Int32Array, count: number): number => {
  let touched = 0;
  for (let index = 0; index < count; index = (index + 1) | 0) {
    touched ^= claims[(hashes[(index << 1) | 1] & CLAIM_MASK) * CLAIM_WORDS];
  }
  return touched;
};

export const claimState = (claims: Int32Array, low: number, high: number, position: number) => {
  const base = (high & CLAIM_MASK) * CLAIM_WORDS;
  claims[base] = low ^ Math.imul(position ^ high, LOW_FACTOR);
  claims[base + 1] = high ^ Math.imul(position ^ low, HIGH_FACTOR);
  claims[base + 2] = position;
};
