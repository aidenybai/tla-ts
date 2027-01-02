import { getNextSlot } from "./state-slots";
const CLAIM_COUNT = 1 << 16;
const CLAIM_WORDS = 4;
const CLAIM_MASK = CLAIM_COUNT - 1;
const LOW_FACTOR = 0x9e3779b1;
const HIGH_FACTOR = 0x85ebca77;

/** The states that a chunk of a search doesn't send. */
export interface SentStates {
  claims: Int32Array;
  /** The first state of the chunk. */
  first: number;
  /** The states that the main thread has, as in `StateTable`. */
  coordHashes: Int32Array | undefined;
  coordMask: number;
  /** How many states of the chunk the main thread had already merged. */
  found: number;
  sent: { hasZero: boolean };
}

const NO_SLOTS = new Int32Array(0);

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

/** Claims the states of a batch that no chunk sends, moves them to its start and returns how many there are. */
export const keepUnsent = (
  search: SentStates,
  hashes: Int32Array,
  places: Int32Array,
  count: number,
): number => {
  const claims = search.claims;
  const first = search.first | 0;
  const slots = search.coordHashes ?? NO_SLOTS;
  const mask = slots.length === 0 ? 0 : (search.coordMask << 1) | 1;
  let found = 0;
  let kept = 0;
  for (let place = 0; place < count; place = (place + 1) | 0) {
    const low = hashes[place << 1] | 0;
    const high = hashes[(place << 1) | 1] | 0;
    if ((low | high) === 0) {
      if (search.sent.hasZero) continue;
      search.sent.hasZero = true;
    } else {
      const base = (high & CLAIM_MASK) << 2;
      const claimed = claims[base + 2] | 0;
      if (
        claimed <= first &&
        claims[base] === (low ^ Math.imul(claimed ^ high, LOW_FACTOR)) &&
        claims[base + 1] === (high ^ Math.imul(claimed ^ low, HIGH_FACTOR))
      ) {
        continue;
      }
      let isMerged = false;
      if (mask !== 0 && low !== 0 && high !== 0) {
        let slot = (low << 1) & mask;
        for (let step = 2; ; step = (step + 2) | 0) {
          const storedLow = slots[slot] | 0;
          const storedHigh = slots[slot + 1] | 0;
          if (storedLow === low && storedHigh === high) {
            isMerged = true;
            break;
          }
          if ((storedLow | storedHigh) === 0) break;
          slot = getNextSlot(slot, step, mask);
        }
      }
      const position = isMerged ? MERGED : first;
      claims[base] = low ^ Math.imul(position ^ high, LOW_FACTOR);
      claims[base + 1] = high ^ Math.imul(position ^ low, HIGH_FACTOR);
      claims[base + 2] = position;
      if (isMerged) {
        found = (found + 1) | 0;
        continue;
      }
    }
    if (kept !== place) {
      hashes[kept << 1] = low;
      hashes[(kept << 1) | 1] = high;
      places[kept] = places[place] | 0;
    }
    kept = (kept + 1) | 0;
  }
  if (found !== 0) search.found += found;
  return kept;
};
