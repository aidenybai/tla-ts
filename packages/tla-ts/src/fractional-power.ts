const PRECISION = 160n;
const ONE = 1n << PRECISION;
const ERROR_BITS = 80n;
const MAX_EXPONENT = 1000;

interface Binary {
  mantissa: number;
  exponent: number;
}

interface Power extends Binary {
  isNegative: boolean;
}

const getLogarithm = (value: bigint) => {
  const start = ((value - ONE) << PRECISION) / (value + ONE);
  const square = (start * start) >> PRECISION;
  let sum = 0n;
  let divisor = 1n;
  for (let term = start; term !== 0n; term = (term * square) / ONE) {
    sum += term / divisor;
    divisor += 2n;
  }
  return 2n * sum;
};

const LN2 = getLogarithm(2n * ONE);

const getExponential = (value: bigint) => {
  let sum = 0n;
  let index = 1n;
  for (let term = ONE; term !== 0n; term = ((term * value) >> PRECISION) / index++) sum += term;
  return sum;
};

export const getFractionalPower = (base: Binary, power: Power) => {
  const mantissa = BigInt(base.mantissa);
  const length = mantissa.toString(2).length;
  const top = mantissa * mantissa >= 1n << BigInt(2 * length - 1) ? length : length - 1;
  const fraction = mantissa << (PRECISION - BigInt(top));
  const logarithm = BigInt(base.exponent + top) * ONE + (getLogarithm(fraction) << PRECISION) / LN2;
  const product = (logarithm * BigInt(power.mantissa)) >> BigInt(-power.exponent);
  const exponent = power.isNegative ? -product : product;
  const whole = exponent >> PRECISION;
  if (whole < -MAX_EXPONENT || whole > MAX_EXPONENT) return undefined;
  const result = getExponential(((exponent - (whole << PRECISION)) * LN2) >> PRECISION);
  const error = result >> ERROR_BITS;
  const low = Number(result - error);
  return low === Number(result + error) ? low * 2 ** -160 * 2 ** Number(whole) : undefined;
};
