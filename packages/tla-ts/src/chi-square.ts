import { TlaEvaluationError } from "./errors";

const EPSILON = 10e-15;

const LANCZOS_G = 607 / 128;

const LANCZOS = [
  0.9999999999999971, 57.15623566586292, -59.59796035547549, 14.136097974741746,
  -0.4919138160976202, 3.399464998481189e-5, 4.652362892704858e-5, -9.837447530487956e-5,
  1.580887032249125e-4, -2.1026444172410488e-4, 2.1743961811521265e-4, -1.643181065367639e-4,
  8.441822398385275e-5, -2.6190838401581408e-5, 3.6899182659531625e-6,
];

const HALF_LOG_2_PI = 0.5 * Math.log(2 * Math.PI);

const NUMBER_FORMAT = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 3,
  roundingMode: "halfEven",
});

const getLogGamma = (halves: number) => {
  if (halves <= 8) {
    let product = Number.isInteger(halves) ? 1 : Math.sqrt(Math.PI);
    for (let factor = halves - 1; factor > 0; factor--) product *= factor;
    return Math.log(product);
  }
  let sum = 0;
  for (let index = LANCZOS.length - 1; index > 0; index--) sum += LANCZOS[index] / (halves + index);
  const shifted = halves + LANCZOS_G + 0.5;
  return (
    (halves + 0.5) * Math.log(shifted) -
    shifted +
    HALF_LOG_2_PI +
    Math.log((sum + LANCZOS[0]) / halves)
  );
};

const getSeries = (shape: number, value: number) => {
  let term = 1 / shape;
  let sum = term;
  for (let index = 1; Math.abs(term / sum) > EPSILON; index++) {
    term *= value / (shape + index);
    sum += term;
  }
  return sum;
};

const getContinuedFraction = (shape: number, value: number) => {
  let result = 1 - shape + value;
  let numerator = result;
  let denominator = 0;
  for (let index = 1; ; index++) {
    const partialDenominator = 2 * index + 1 - shape + value;
    const partialNumerator = index * (shape - index);
    denominator = 1 / (partialDenominator + partialNumerator * denominator);
    numerator = partialDenominator + partialNumerator / numerator;
    const change = numerator * denominator;
    result *= change;
    if (!(Math.abs(change - 1) >= EPSILON)) return result;
  }
};

const getRegularizedGammaP = (shape: number, value: number) => {
  if (value === 0) return 0;
  const scale = Math.exp(-value + shape * Math.log(value) - getLogGamma(shape));
  return value >= shape + 1
    ? 1 - scale * (1 / getContinuedFraction(shape, value))
    : scale * getSeries(shape, value);
};

const getChiSquare = (expected: number[], observed: number[]) => {
  const expectedSum = expected.reduce((sum, count) => sum + count, 0);
  const observedSum = observed.reduce((sum, count) => sum + count, 0);
  const ratio = expectedSum === observedSum ? 1 : observedSum / expectedSum;
  return expected.reduce((sum, count, index) => {
    const deviation = observed[index] - ratio * count;
    return sum + (deviation * deviation) / (ratio * count);
  }, 0);
};

export const isChiSquareRejected = (expected: number[], observed: number[], alpha: number) => {
  // Deviation from TLC: Commons Math accepts the significance level NaN, which passes every distribution.
  if (!(alpha > 0 && alpha <= 0.5)) {
    throw new TlaEvaluationError(
      `out of bounds significance level ${NUMBER_FORMAT.format(alpha)}, must be between 0 and 0.5`,
    );
  }
  const shape = (expected.length - 1) / 2;
  if (shape <= 0) throw new TlaEvaluationError(`shape (${shape})`);
  if (expected.length !== observed.length) {
    throw new TlaEvaluationError(
      `${NUMBER_FORMAT.format(expected.length)} != ${NUMBER_FORMAT.format(observed.length)}`,
    );
  }
  const invalidExpected = expected.find((count) => count <= 0);
  if (invalidExpected !== undefined) {
    throw new TlaEvaluationError(
      `${NUMBER_FORMAT.format(invalidExpected)} is smaller than, or equal to, the minimum (0)`,
    );
  }
  const invalidObserved = observed.find((count) => count < 0);
  if (invalidObserved !== undefined) {
    throw new TlaEvaluationError(
      `${NUMBER_FORMAT.format(invalidObserved)} is smaller than the minimum (0)`,
    );
  }
  return 1 - getRegularizedGammaP(shape, getChiSquare(expected, observed) / 2) < alpha;
};
