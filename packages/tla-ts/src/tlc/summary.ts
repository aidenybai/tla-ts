export const OUT_DEGREE_BUCKETS = 32;

export const getOptimisticProbability = (distinctStates: number, generatedStates: number) =>
  distinctStates * ((generatedStates - distinctStates) / 2 ** 64);

const ACTUAL_PROBABILITY_THRESHOLD = 1e-10;

export const isActualProbabilityShown = (distinctStates: number, generatedStates: number) =>
  getOptimisticProbability(distinctStates, generatedStates) >= ACTUAL_PROBABILITY_THRESHOLD;

const withDecimalPoint = (text: string) => (text.includes(".") ? text : `${text}.0`);

export const toJavaString = (value: number) => {
  const magnitude = Math.abs(value);
  if (magnitude >= 1e-3 && magnitude < 1e7) return withDecimalPoint(String(value));
  const [mantissa, exponent] = value.toExponential().split("e");
  return `${withDecimalPoint(mantissa)}E${exponent.replace("+", "")}`;
};

const isDigit = (character: string | undefined) =>
  character !== undefined && character >= "0" && character <= "9";

export const formatProbability = (value: number) => {
  if (value === 0) return "0.0";
  const text = toJavaString(value);
  let next = 0;
  let digits = 0;
  let result = "";
  while (text[next] === "0") next++;
  while (isDigit(text[next])) {
    result += text[next++];
    digits++;
  }
  if (next === text.length) return result;
  if (text[next] !== ".") return text;
  next++;
  if (digits >= 2) {
    while (isDigit(text[next])) next++;
  } else {
    result += ".";
    if (digits === 0) {
      while (text[next] === "0") result += text[next++];
    }
    while (isDigit(text[next]) && digits < 2) {
      result += text[next++];
      digits++;
    }
    if (isDigit(text[next]) && Number(text[next]) >= 5) result = roundUp(result);
    while (isDigit(text[next])) next++;
  }
  if (next >= text.length) return result;
  if (text[next] === "E") return `${result}${text.slice(next)}`;
  return text;
};

const roundUp = (digits: string): string => {
  const position = digits.length - 1;
  if (position < 0) return "1";
  const last = digits[position];
  const front = digits.slice(0, position);
  if (last === ".") return `${roundUp(front)}.`;
  if (last === "9") return `${roundUp(front)}0`;
  return `${front}${Number(last) + 1}`;
};

export const getActualProbability = (distance: bigint) => {
  let exponent = 0;
  while (10n ** BigInt(exponent + 1) < distance * 10n) exponent++;
  const scale = 10n ** BigInt(exponent + 1);
  const quotient = scale / distance;
  const isRoundedUp = (scale % distance) * 2n >= distance;
  return Number(`${quotient + (isRoundedUp ? 1n : 0n)}e-${exponent + 1}`);
};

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

export const getFingerprintDistance = (
  distinctStates: number,
  generatedStates: number,
  forEachRun: (visit: (run: BigInt64Array) => void) => void,
) => {
  if (!isActualProbabilityShown(distinctStates, generatedStates)) return undefined;
  let narrowest = Number.POSITIVE_INFINITY;
  let narrowestHigh = LONGEST_NARROW_GAP;
  let widest = 0x7fff_ffff_ffff_ffffn;
  let previous: bigint | undefined;
  let scratch = new Int32Array(0);
  const getFingerprint = (words: Int32Array, index: number) =>
    (BigInt(words[2 * index + 1]) << 32n) | BigInt(words[2 * index] >>> 0);
  forEachRun((run) => {
    const count = run.length;
    if (count === 0) return;
    if (scratch.length < 2 * count) scratch = new Int32Array(2 * count);
    const words = sortFingerprints(run, scratch);
    const first = getFingerprint(words, 0);
    if (previous !== undefined && previous < 0n === first < 0n) {
      const gap = first - previous;
      if (gap < widest) widest = gap;
    }
    previous = getFingerprint(words, count - 1);
    let previousHigh = words[1] | 0;
    for (let index = 1; index < count; index = (index + 1) | 0) {
      const high = words[(index << 1) | 1] | 0;
      const highGap = high - previousHigh;
      const isSameHalf = (high ^ previousHigh) >= 0;
      previousHigh = high;
      if (!isSameHalf) continue;
      if (highGap <= narrowestHigh) {
        const gap =
          highGap * 0x1_0000_0000 + (words[2 * index] >>> 0) - (words[2 * index - 2] >>> 0);
        if (gap < narrowest) {
          narrowest = gap;
          narrowestHigh = highGap + 1;
        }
      } else if (highGap > LONGEST_NARROW_GAP) {
        const gap = getFingerprint(words, index) - getFingerprint(words, index - 1);
        if (gap < widest) widest = gap;
      }
    }
  });
  if (narrowest === Number.POSITIVE_INFINITY) return widest;
  const narrow = BigInt(narrowest);
  return narrow < widest ? narrow : widest;
};

export const getOutDegreeSummary = (buckets: number[]) => {
  const observations = buckets.reduce((sum, count) => sum + count, 0);
  if (observations === 0) return undefined;
  const degrees = buckets.flatMap((count, degree) => (count > 0 ? [degree] : []));
  const total = buckets.reduce((sum, count, degree) => sum + count * degree, 0);
  const position = Math.floor(observations * 0.95);
  let cumulativeCount = 0;
  const percentile = degrees.find((degree) => {
    cumulativeCount += buckets[degree];
    return cumulativeCount > position;
  });
  return `The average outdegree of the complete state graph is ${Math.round(total / observations)} (minimum is ${degrees[0]}, the maximum ${degrees[degrees.length - 1]} and the 95th percentile is ${percentile}).`;
};
