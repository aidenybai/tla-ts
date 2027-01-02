import { createGapFinder } from "../fingerprint-gap";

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

export const getFingerprintDistance = (
  distinctStates: number,
  generatedStates: number,
  forEachRun: (visit: (run: BigInt64Array) => void) => void,
) => {
  if (!isActualProbabilityShown(distinctStates, generatedStates)) return undefined;
  const finder = createGapFinder();
  forEachRun(finder.visit);
  return finder.getRange().gap;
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
