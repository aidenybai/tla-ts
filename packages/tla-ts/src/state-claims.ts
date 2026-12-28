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

/**
 * Whether a chunk at this position or before it sends the state. Threads write without locks, so each
 * word depends on the position and the other half of the hash: words of different writes don't match.
 */
export const isClaimed = (claims: Int32Array, low: number, high: number, position: number) => {
  const base = (high & CLAIM_MASK) * CLAIM_WORDS;
  const claimed = claims[base + 2] | 0;
  return (
    claims[base] === (low ^ Math.imul(claimed ^ high, LOW_FACTOR)) &&
    claims[base + 1] === (high ^ Math.imul(claimed ^ low, HIGH_FACTOR)) &&
    claimed <= position
  );
};

export const claimState = (claims: Int32Array, low: number, high: number, position: number) => {
  const base = (high & CLAIM_MASK) * CLAIM_WORDS;
  claims[base] = low ^ Math.imul(position ^ high, LOW_FACTOR);
  claims[base + 1] = high ^ Math.imul(position ^ low, HIGH_FACTOR);
  claims[base + 2] = position;
};
