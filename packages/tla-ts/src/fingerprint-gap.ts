import { freeArray } from "./free-array";

const LEAST_BUCKETED = 64;
const MAXIMUM_BUCKET = 32;
const ITEMS_PER_BUCKET = 4;
const LONGEST_NARROW_GAP = 1 << 20;

const sortFingerprints = (run: BigInt64Array, sorted: Int32Array): Int32Array => {
  const count = run.length;
  const words = new Int32Array(run.buffer, run.byteOffset, 2 * count);
  if (count < LEAST_BUCKETED) {
    run.sort();
    return words;
  }
  const size = words.length | 0;
  let least = words[1] | 0;
  let greatest = least;
  for (let index = 3; index < size; index = (index + 2) | 0) {
    const high = words[index] | 0;
    if (high < least) least = high;
    if (high > greatest) greatest = high;
  }
  const bits = 32 - Math.clz32(count / ITEMS_PER_BUCKET);
  const shift = Math.max(32 - Math.clz32(greatest - least) - bits, 0);
  const ends = new Int32Array(((greatest - least) >>> shift) + 2);
  for (let index = 1; index < size; index = (index + 2) | 0) {
    const bucket = (((words[index] - least) >>> shift) + 1) | 0;
    ends[bucket] = (ends[bucket] + 1) | 0;
  }
  let end = 0;
  for (let bucket = 1; bucket < ends.length; bucket++) {
    const items = ends[bucket] | 0;
    if (items > MAXIMUM_BUCKET) {
      run.sort();
      return words;
    }
    end = (end + items) | 0;
    ends[bucket] = end;
  }
  for (let index = 0; index < size; index = (index + 2) | 0) {
    const high = words[index + 1] | 0;
    const bucket = (high - least) >>> shift;
    const position = ends[bucket] | 0;
    ends[bucket] = (position + 1) | 0;
    sorted[position << 1] = words[index] | 0;
    sorted[(position << 1) | 1] = high;
  }
  for (let index = 2; index < size; index = (index + 2) | 0) {
    const low = sorted[index] | 0;
    const high = sorted[index + 1] | 0;
    if (sorted[index - 1] < high) continue;
    let place = index;
    while (
      place > 0 &&
      (sorted[place - 1] > high ||
        (sorted[place - 1] === high && sorted[place - 2] >>> 0 > low >>> 0))
    ) {
      sorted[place] = sorted[place - 2];
      sorted[place + 1] = sorted[place - 1];
      place = (place - 2) | 0;
    }
    if (place === index) continue;
    sorted[place] = low;
    sorted[place + 1] = high;
  }
  return sorted;
};

/** The narrowest gap between the fingerprints of a range of values, and the ends of the range. */
export interface FingerprintRange {
  gap: bigint;
  first: bigint | undefined;
  last: bigint | undefined;
}

export interface FingerprintPages {
  pages: Int32Array[];
  /** The words that the pages hold. */
  size: number;
}

export interface FingerprintParts extends FingerprintPages {
  parts: number;
  /** The next part that no thread has taken yet. */
  next: Int32Array;
}

export interface PlacedRange extends FingerprintRange {
  part: number;
}

const WIDEST_GAP = 0x7fff_ffff_ffff_ffffn;
const FINGERPRINT_RUNS = 256;
const MOST_HELD = 1 << 23;

const getFingerprint = (words: Int32Array, index: number) =>
  (BigInt(words[2 * index + 1]) << 32n) | BigInt(words[2 * index] >>> 0);

const isSameSign = (left: bigint, right: bigint) => left < 0n === right < 0n;

/** Finds the narrowest gap between fingerprints that come in runs, each below the next. */
export const createGapFinder = () => {
  let narrowest = Number.POSITIVE_INFINITY;
  let narrowestHigh = LONGEST_NARROW_GAP;
  let widest = WIDEST_GAP;
  let first: bigint | undefined;
  let previous: bigint | undefined;
  let scratch = new Int32Array(0);
  const visit = (run: BigInt64Array) => {
    const count = run.length;
    if (count === 0) return;
    if (scratch.length < 2 * count) scratch = new Int32Array(2 * count);
    const words = sortFingerprints(run, scratch);
    const least = getFingerprint(words, 0);
    first ??= least;
    if (previous !== undefined && isSameSign(previous, least)) {
      const gap = least - previous;
      if (gap < widest) widest = gap;
    }
    previous = getFingerprint(words, count - 1);
    let previousHigh = words[1] | 0;
    let closest = narrowest;
    let closestHigh = narrowestHigh | 0;
    for (let index = 1; index < count; index = (index + 1) | 0) {
      const high = words[(index << 1) | 1] | 0;
      const highGap = high - previousHigh;
      const isSameHalf = (high ^ previousHigh) >= 0;
      previousHigh = high;
      if (!isSameHalf) continue;
      if (highGap <= closestHigh) {
        const gap =
          highGap * 0x1_0000_0000 + (words[2 * index] >>> 0) - (words[2 * index - 2] >>> 0);
        if (gap < closest) {
          closest = gap;
          closestHigh = (highGap + 1) | 0;
        }
      } else if (highGap > LONGEST_NARROW_GAP) {
        const gap = getFingerprint(words, index) - getFingerprint(words, index - 1);
        if (gap < widest) widest = gap;
      }
    }
    narrowest = closest;
    narrowestHigh = closestHigh;
  };
  const getRange = (): FingerprintRange => {
    const narrow = narrowest === Number.POSITIVE_INFINITY ? widest : BigInt(narrowest);
    return { gap: narrow < widest ? narrow : widest, first, last: previous };
  };
  return { visit, getRange };
};

const collectRuns = (held: FingerprintPages, start: number, end: number) => {
  const sizes = new Int32Array(FINGERPRINT_RUNS);
  let left = held.size;
  for (const page of held.pages) {
    const length = Math.min(page.length, left) | 0;
    left -= length;
    for (let index = 1; index < length; index = (index + 2) | 0) {
      const run = (page[index] >>> 24) ^ 128;
      sizes[run] = (sizes[run] + 2) | 0;
    }
  }
  const ends = new Int32Array(FINGERPRINT_RUNS);
  let total = 0;
  for (let run = start; run < end; run++) {
    ends[run] = total;
    total += sizes[run];
  }
  const values = new BigInt64Array(total >> 1);
  const words = new Int32Array(values.buffer);
  left = held.size;
  for (const page of held.pages) {
    const length = Math.min(page.length, left) | 0;
    left -= length;
    for (let index = 0; index < length; index = (index + 2) | 0) {
      const high = page[index + 1] | 0;
      const run = (high >>> 24) ^ 128;
      if (run < start || run >= end) continue;
      const place = ends[run] | 0;
      words[place] = page[index];
      words[place + 1] = high;
      ends[run] = (place + 2) | 0;
    }
  }
  return { values, sizes };
};

/** Searches parts of the fingerprints until other threads have taken the rest. */
export const searchParts = (shared: FingerprintParts): PlacedRange[] => {
  const ranges: PlacedRange[] = [];
  for (;;) {
    const part = Atomics.add(shared.next, 0, 1);
    if (part >= shared.parts) return ranges;
    const start = Math.floor((FINGERPRINT_RUNS * part) / shared.parts);
    const end = Math.floor((FINGERPRINT_RUNS * (part + 1)) / shared.parts);
    const collected = collectRuns(shared, start, end);
    const finder = createGapFinder();
    let place = 0;
    for (let run = start; run < end; run++) {
      const count = collected.sizes[run] >> 1;
      finder.visit(collected.values.subarray(place, place + count));
      place += count;
    }
    freeArray(collected.values);
    ranges.push({ ...finder.getRange(), part });
  }
};

export const divideFingerprints = (held: FingerprintPages, threads: number): FingerprintParts => {
  const passes = Math.ceil(held.size / 2 / MOST_HELD);
  return {
    ...held,
    parts: Math.min(FINGERPRINT_RUNS, threads * passes),
    next: new Int32Array(new SharedArrayBuffer(4)),
  };
};

export const joinRanges = (ranges: PlacedRange[]): bigint => {
  let narrowest = WIDEST_GAP;
  let previous: bigint | undefined;
  for (const range of ranges.toSorted((left, right) => left.part - right.part)) {
    const first = range.first;
    if (first === undefined) continue;
    if (range.gap < narrowest) narrowest = range.gap;
    if (previous !== undefined && isSameSign(previous, first) && first - previous < narrowest) {
      narrowest = first - previous;
    }
    previous = range.last;
  }
  return narrowest;
};
