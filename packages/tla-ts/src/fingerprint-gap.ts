import { freeArray } from "./free-array";

const LEAST_BUCKETED = 64;
const MAXIMUM_BUCKET = 32;
const ITEMS_PER_BUCKET = 4;
const LONGEST_NARROW_GAP = 1 << 20;

/** The memory that one thread sorts its runs in. */
export class SortMemory {
  sorted: Int32Array;
  ends: Int32Array;

  constructor() {
    this.sorted = new Int32Array(0);
    this.ends = new Int32Array(0);
  }

  reserve(words: number) {
    if (this.sorted.length >= words) return;
    freeArray(this.sorted);
    this.sorted = new Int32Array(words);
  }

  reserveEnds(count: number) {
    if (this.ends.length >= count) {
      this.ends.fill(0, 0, count);
      return;
    }
    freeArray(this.ends);
    this.ends = new Int32Array(count);
  }
}

const sortFingerprints = (run: BigInt64Array, memory: SortMemory): Int32Array => {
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
  const endCount = ((greatest - least) >>> shift) + 2;
  memory.reserve(size);
  memory.reserveEnds(endCount);
  const sorted = memory.sorted;
  const ends = memory.ends;
  for (let index = 1; index < size; index = (index + 2) | 0) {
    const bucket = (((words[index] - least) >>> shift) + 1) | 0;
    ends[bucket] = (ends[bucket] + 1) | 0;
  }
  let end = 0;
  for (let bucket = 1; bucket < endCount; bucket++) {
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
  /** Where the fingerprints of each run start in each page once a thread has grouped the page by run, and where the last run ends. */
  starts: Int32Array;
  /** The next part and the next page that no thread has taken yet, and how many pages are grouped. */
  next: Int32Array;
}

export interface PlacedRange extends FingerprintRange {
  part: number;
}

const WIDEST_GAP = 0x7fff_ffff_ffff_ffffn;
const FINGERPRINT_RUNS = 256;
const STARTS_PER_PAGE = FINGERPRINT_RUNS + 1;
const FINGERPRINTS_PER_PART = 1 << 20;
const NEXT_PART = 0;
const NEXT_PAGE = 1;
const GROUPED_PAGES = 2;

const getFingerprint = (words: Int32Array, index: number) =>
  (BigInt(words[2 * index + 1]) << 32n) | BigInt(words[2 * index] >>> 0);

const isSameSign = (left: bigint, right: bigint) => left < 0n === right < 0n;

/** Finds the narrowest gap between fingerprints that come in runs, each below the next. */
export const createGapFinder = (memory = new SortMemory()) => {
  let narrowest = Number.POSITIVE_INFINITY;
  let narrowestHigh = LONGEST_NARROW_GAP;
  let widest = WIDEST_GAP;
  let first: bigint | undefined;
  let previous: bigint | undefined;
  const visit = (run: BigInt64Array) => {
    const count = run.length;
    if (count === 0) return;
    const words = sortFingerprints(run, memory);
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

const groupPage = (page: Int32Array, starts: Int32Array, first: number, grouped: Int32Array) => {
  const size = starts[first + FINGERPRINT_RUNS] | 0;
  const ends = new Int32Array(FINGERPRINT_RUNS);
  for (let index = 1; index < size; index = (index + 2) | 0) {
    const run = (page[index] >>> 24) ^ 128;
    ends[run] = (ends[run] + 2) | 0;
  }
  let start = 0;
  for (let run = 0; run < FINGERPRINT_RUNS; run++) {
    const length = ends[run] | 0;
    starts[first + run] = start;
    ends[run] = start;
    start = (start + length) | 0;
  }
  for (let index = 0; index < size; index = (index + 2) | 0) {
    const high = page[index + 1] | 0;
    const run = (high >>> 24) ^ 128;
    const place = ends[run] | 0;
    grouped[place] = page[index];
    grouped[place + 1] = high;
    ends[run] = (place + 2) | 0;
  }
  page.set(grouped.subarray(0, size));
};

const groupPages = (shared: FingerprintParts) => {
  const pages = shared.pages;
  let grouped = new Int32Array(0);
  for (;;) {
    const index = Atomics.add(shared.next, NEXT_PAGE, 1);
    if (index >= pages.length) break;
    if (grouped.length < pages[index].length) grouped = new Int32Array(pages[index].length);
    groupPage(pages[index], shared.starts, index * STARTS_PER_PAGE, grouped);
    if (Atomics.add(shared.next, GROUPED_PAGES, 1) + 1 === pages.length) {
      Atomics.notify(shared.next, GROUPED_PAGES);
    }
  }
  freeArray(grouped);
  for (;;) {
    const count = Atomics.load(shared.next, GROUPED_PAGES);
    if (count >= pages.length) return;
    Atomics.wait(shared.next, GROUPED_PAGES, count);
  }
};

/** Gathers one run after another from grouped pages, in the same memory. */
class RunReader {
  readonly shared: FingerprintParts;
  values: BigInt64Array;
  words: Int32Array;

  constructor(shared: FingerprintParts) {
    this.shared = shared;
    this.values = new BigInt64Array(0);
    this.words = new Int32Array(0);
  }

  read(run: number): BigInt64Array {
    const pages = this.shared.pages;
    const starts = this.shared.starts;
    let size = 0;
    for (let index = run; index < starts.length; index += STARTS_PER_PAGE) {
      size += starts[index + 1] - starts[index];
    }
    if (this.words.length < size) {
      freeArray(this.values);
      this.values = new BigInt64Array(size);
      this.words = new Int32Array(this.values.buffer);
    }
    let place = 0;
    for (let index = 0; index < pages.length; index++) {
      const first = starts[index * STARTS_PER_PAGE + run];
      const last = starts[index * STARTS_PER_PAGE + run + 1];
      this.words.set(pages[index].subarray(first, last), place);
      place += last - first;
    }
    return this.values.subarray(0, size >> 1);
  }

  free() {
    freeArray(this.values);
  }
}

/** Searches parts of the fingerprints until other threads have taken the rest. */
export const searchParts = (shared: FingerprintParts): PlacedRange[] => {
  const ranges: PlacedRange[] = [];
  groupPages(shared);
  const memory = new SortMemory();
  const reader = new RunReader(shared);
  for (;;) {
    const part = Atomics.add(shared.next, NEXT_PART, 1);
    if (part >= shared.parts) break;
    const start = Math.floor((FINGERPRINT_RUNS * part) / shared.parts);
    const end = Math.floor((FINGERPRINT_RUNS * (part + 1)) / shared.parts);
    const finder = createGapFinder(memory);
    for (let run = start; run < end; run++) finder.visit(reader.read(run));
    ranges.push({ ...finder.getRange(), part });
  }
  reader.free();
  return ranges;
};

const setPageSizes = (held: FingerprintPages, starts: Int32Array) => {
  let left = held.size;
  for (let index = 0; index < held.pages.length; index++) {
    const size = Math.min(held.pages[index].length, left);
    starts[index * STARTS_PER_PAGE + FINGERPRINT_RUNS] = size;
    left -= size;
  }
};

export const divideFingerprints = (held: FingerprintPages, threads: number): FingerprintParts => {
  const starts = new Int32Array(new SharedArrayBuffer(4 * STARTS_PER_PAGE * held.pages.length));
  setPageSizes(held, starts);
  return {
    ...held,
    parts: Math.min(FINGERPRINT_RUNS, threads * Math.ceil(held.size / 2 / FINGERPRINTS_PER_PART)),
    starts,
    next: new Int32Array(new SharedArrayBuffer(12)),
  };
};

/** Visits the fingerprints in runs, each below the next, which are only valid during the visit. */
export const visitRuns = (held: FingerprintPages, visit: (run: BigInt64Array) => void) => {
  const starts = new Int32Array(STARTS_PER_PAGE * held.pages.length);
  setPageSizes(held, starts);
  const parts = { ...held, parts: 1, starts, next: new Int32Array(3) };
  groupPages(parts);
  const reader = new RunReader(parts);
  for (let run = 0; run < FINGERPRINT_RUNS; run++) visit(reader.read(run));
  reader.free();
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
