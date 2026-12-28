import { Decimal } from "decimal.js";
import { TLA } from "tla";

const isAmount = (count: number) => Math.abs(count) < 5_000_000;

const isByte = (count: number) => Math.abs(count) < 256;

TLA.forall(() => {
  const methods = Decimal.prototype;
  return (
    methods.abs === methods.absoluteValue &&
    methods.clamp === methods.clampedTo &&
    methods.cmp === methods.comparedTo &&
    methods.cos === methods.cosine &&
    methods.cbrt === methods.cubeRoot &&
    methods.dp === methods.decimalPlaces &&
    methods.div === methods.dividedBy &&
    methods.divToInt === methods.dividedToIntegerBy &&
    methods.eq === methods.equals &&
    methods.gt === methods.greaterThan &&
    methods.gte === methods.greaterThanOrEqualTo &&
    methods.cosh === methods.hyperbolicCosine &&
    methods.sinh === methods.hyperbolicSine &&
    methods.tanh === methods.hyperbolicTangent &&
    methods.acos === methods.inverseCosine &&
    methods.acosh === methods.inverseHyperbolicCosine &&
    methods.asinh === methods.inverseHyperbolicSine &&
    methods.atanh === methods.inverseHyperbolicTangent &&
    methods.asin === methods.inverseSine &&
    methods.atan === methods.inverseTangent &&
    methods.isInt === methods.isInteger &&
    methods.isNeg === methods.isNegative &&
    methods.isPos === methods.isPositive &&
    methods.lt === methods.lessThan &&
    methods.lte === methods.lessThanOrEqualTo &&
    methods.log === methods.logarithm &&
    methods.sub === methods.minus &&
    methods.mod === methods.modulo &&
    methods.exp === methods.naturalExponential &&
    methods.ln === methods.naturalLogarithm &&
    methods.neg === methods.negated &&
    methods.add === methods.plus &&
    methods.sd === methods.precision &&
    methods.sin === methods.sine &&
    methods.sqrt === methods.squareRoot &&
    methods.tan === methods.tangent &&
    methods.mul === methods.times &&
    methods.toDP === methods.toDecimalPlaces &&
    methods.toHex === methods.toHexadecimal &&
    methods.pow === methods.toPower &&
    methods.toSD === methods.toSignificantDigits &&
    methods.trunc === methods.truncated &&
    methods.toJSON === methods.valueOf
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const Rounded = Decimal.clone();
  Rounded.set({ precision: 7, rounding: Decimal.ROUND_DOWN });
  return (
    Rounded.add(count, 0).toNumber() === count &&
    Rounded.precision === 7 &&
    Decimal.precision === 20
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return (
    value.negated().toNumber() === -count &&
    value.absoluteValue().toNumber() === Math.abs(count) &&
    Decimal.abs(count).toNumber() === Math.abs(count) &&
    Decimal.sign(count) === Math.sign(count) &&
    value.isZero() === (count === 0) &&
    value.isNegative() === (count < 0 || Object.is(count, -0)) &&
    value.isPositive() === !value.isNegative() &&
    value.isInteger() &&
    value.isFinite() &&
    !value.isNaN() &&
    Decimal.isDecimal(value) &&
    !Decimal.isDecimal(count)
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const tenths = new Decimal(count).dividedBy(10);
  return (
    tenths.ceil().toNumber() === Math.ceil(count / 10) &&
    tenths.floor().toNumber() === Math.floor(count / 10) &&
    tenths.truncated().toNumber() === Math.trunc(count / 10) &&
    tenths.isInteger() === (count % 10 === 0) &&
    Decimal.ceil(tenths).equals(tenths.ceil()) &&
    Decimal.floor(tenths).equals(tenths.floor()) &&
    Decimal.trunc(tenths).equals(tenths.truncated())
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  const nearest = Math.min(Math.max(count, -3), 900);
  return (
    value.clampedTo(-3, 900).toNumber() === nearest &&
    Decimal.clamp(count, -3, 900).toNumber() === nearest
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return (
    value.gt(12) === count > 12 &&
    value.gte(-3) === count >= -3 &&
    value.lt(12) === count < 12 &&
    value.lte(-3) === count <= -3 &&
    value.eq(7) === (count === 7) &&
    value.cmp(7) === Math.sign(count - 7)
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return (
    value.plus(125).toNumber() === count + 125 && Decimal.add(count, 125).toNumber() === count + 125
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return (
    value.minus(125).toNumber() === count - 125 &&
    Decimal.sub(count, 125).toNumber() === count - 125
  );
});

TLA.forall(
  TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340),
  (count: number) => !isAmount(count) || Decimal.sum(count, 125, -3).toNumber() === count + 122,
);

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.times(12).toNumber() === count * 12;
});

TLA.forall(
  TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340),
  (count: number) => !isAmount(count) || Decimal.mul(count, -7).toNumber() === count * -7,
);

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.dividedBy(4).times(4).toNumber() === count;
});

TLA.forall(
  TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340),
  (count: number) => !isAmount(count) || Decimal.div(count, 5).mul(5).toNumber() === count,
);

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.dividedToIntegerBy(7).toNumber() === Math.trunc(count / 7);
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.modulo(9).toNumber() === count % 9 && Decimal.mod(count, 9).toNumber() === count % 9;
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.mod(-9).toNumber() === count % -9;
});

TLA.forall(
  TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340),
  (count: number) =>
    !isAmount(count) ||
    (Decimal.max(count, 7, -7).toNumber() === Math.max(count, 7) &&
      Decimal.min(count, 7, -7).toNumber() === Math.min(count, -7)),
);

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.toPower(1).toNumber() === count && Decimal.pow(count, 1).toNumber() === count;
});

TLA.forall(
  TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340),
  (count: number) =>
    !isAmount(count) || new Decimal(10).pow(2).times(count).toNumber() === count * 100,
);

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.div(10).round().times(10).sub(count).abs().lte(5);
});

TLA.forall(
  TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340),
  (count: number) =>
    !isAmount(count) ||
    Decimal.round(new Decimal(count).div(10)).equals(new Decimal(count).div(10).round()),
);

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return (
    value.div(100).toDecimalPlaces(1, Decimal.ROUND_DOWN).times(10).toNumber() ===
    Math.trunc(count / 10)
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.toNearest(10, Decimal.ROUND_DOWN).toNumber() === Math.trunc(count / 10) * 10;
});

TLA.forall(
  TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340),
  (count: number) =>
    !isAmount(count) || new (Decimal.clone({ precision: 7 }))(count).plus(0).toNumber() === count,
);

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isByte(count)) return true;
  const value = new Decimal(count);
  return (
    value.pow(2).toNumber() === count * count && value.times(count).toNumber() === count * count
  );
});
