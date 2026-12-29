import DefaultDecimal, { Decimal } from "decimal.js";

type Amount = "-1.5" | "0" | "0.25" | "2" | "8";

const NUMBERS = { "-1.5": -1.5, "0": 0, "0.25": 0.25, "2": 2, "8": 8 } satisfies Record<
  Amount,
  number
>;
const Short = Decimal.clone({ precision: 5, rounding: Decimal.ROUND_HALF_UP });

let amount: Amount = "0";
let isEveryOrderRight = true;
let isEverySumRight = true;
let isEveryRoundingRight = true;
let isEveryTextRight = true;
let isEveryRootRight = true;
let isEveryCurveRight = true;
let isEverySettingRight = true;
let isEveryDrawRight = true;
let chance = 0;

Math.random = () => chance;

const isNear = (left: Decimal, right: Decimal.Value) => left.minus(right).abs().lessThan("0.001");

export const choose = (next: Amount) => {
  amount = next;
};

export const compareWith = (other: Amount) => {
  const value = new Decimal(amount);
  const order = Math.sign(NUMBERS[amount] - NUMBERS[other]);
  isEveryOrderRight =
    value.comparedTo(other) === order &&
    value.equals(other) === (order === 0) &&
    value.greaterThan(other) === order > 0 &&
    value.greaterThanOrEqualTo(other) === order >= 0 &&
    value.lessThan(other) === order < 0 &&
    value.lessThanOrEqualTo(other) === order <= 0 &&
    Decimal.max(amount, other).equals(order >= 0 ? amount : other) &&
    Decimal.min(amount, other).equals(order <= 0 ? amount : other) &&
    value.clampedTo(0, 2).equals(Math.min(Math.max(NUMBERS[amount], 0), 2)) &&
    Decimal.clamp(amount, 0, 2).equals(value.clampedTo(0, 2)) &&
    Decimal.sign(amount) === Math.sign(NUMBERS[amount]);
};

export const combineWith = (other: Amount) => {
  const value = new Decimal(amount);
  const sum = value.plus(other);
  const product = value.times(other);
  isEverySumRight =
    sum.equals(NUMBERS[amount] + NUMBERS[other]) &&
    sum.minus(other).equals(value) &&
    product.equals(NUMBERS[amount] * NUMBERS[other]) &&
    Decimal.add(amount, other).equals(sum) &&
    Decimal.sum(amount, other, 1).equals(sum.plus(1)) &&
    Decimal.sub(amount, other).equals(value.minus(other)) &&
    Decimal.mul(amount, other).equals(product) &&
    value.negated().plus(value).isZero() &&
    value.absoluteValue().equals(Math.abs(NUMBERS[amount])) &&
    Decimal.abs(amount).equals(value.absoluteValue()) &&
    (other === "0"
      ? !value.dividedBy(other).isFinite() && value.modulo(other).isNaN()
      : product.dividedBy(other).equals(value) &&
        Decimal.div(product, other).equals(value) &&
        value.dividedToIntegerBy(other).times(other).plus(value.modulo(other)).equals(value) &&
        Decimal.mod(amount, other).equals(value.modulo(other)));
};

export const roundAmount = () => {
  const value = new Decimal(amount);
  const number = NUMBERS[amount];
  isEveryRoundingRight =
    value.ceil().equals(Math.ceil(number)) &&
    value.floor().equals(Math.floor(number)) &&
    value.truncated().equals(Math.trunc(number)) &&
    Decimal.ceil(amount).equals(value.ceil()) &&
    Decimal.floor(amount).equals(value.floor()) &&
    Decimal.trunc(amount).equals(value.truncated()) &&
    Decimal.round(amount).equals(value.round()) &&
    value.round().minus(value).abs().lessThanOrEqualTo(0.5) &&
    value.toDecimalPlaces(1, Decimal.ROUND_DOWN).decimalPlaces() <= 1 &&
    value.toDecimalPlaces(1, Decimal.ROUND_UP).abs().greaterThanOrEqualTo(value.abs()) &&
    value.toNearest(0.5).modulo(0.5).isZero() &&
    value.toSignificantDigits(1).precision() === 1 &&
    value.isInteger() === Number.isInteger(number) &&
    value.isNegative() === number < 0 &&
    value.isPositive() === number >= 0 &&
    value.isZero() === (number === 0);
};

export const writeAmount = () => {
  const value = new Decimal(amount);
  const fraction = value.toFraction();
  isEveryTextRight =
    value.toString() === amount &&
    value.valueOf() === amount &&
    value.toJSON() === amount &&
    value.toNumber() === NUMBERS[amount] &&
    value.toFixed(3) === NUMBERS[amount].toFixed(3) &&
    value.toExponential(2) === NUMBERS[amount].toExponential(2) &&
    value.toPrecision(3) === NUMBERS[amount].toPrecision(3) &&
    new Decimal(value.toBinary()).equals(value) &&
    new Decimal(value.toOctal()).equals(value) &&
    new Decimal(value.toHexadecimal()).equals(value) &&
    fraction[0].dividedBy(fraction[1]).equals(value) &&
    Object.prototype.toString.call(value) === "[object Decimal]" &&
    Decimal.isDecimal(value) &&
    !Decimal.isDecimal(amount);
};

export const findRoots = () => {
  const size = new Short(amount).abs();
  const power = size.naturalExponential();
  isEveryRootRight =
    isNear(size.squareRoot().toPower(2), size) &&
    isNear(size.cubeRoot().toPower(3), size) &&
    isNear(power.naturalLogarithm(), size) &&
    isNear(Short.exp(size), power) &&
    isNear(Short.ln(power), size) &&
    isNear(Short.sqrt(size), size.squareRoot()) &&
    isNear(Short.cbrt(size), size.cubeRoot()) &&
    isNear(Short.pow(2, size).logarithm(2), size) &&
    isNear(Short.log(Short.pow(2, size), 2), size) &&
    isNear(Short.log2(Short.pow(2, size)), size) &&
    isNear(Short.log10(Short.pow(10, size)), size) &&
    isNear(Short.hypot(size.times(3), size.times(4)), size.times(5));
};

export const followCurves = () => {
  const angle = new Short(amount).dividedBy(10);
  const sine = angle.sine();
  const cosine = angle.cosine();
  const steep = angle.hyperbolicSine();
  const flat = angle.hyperbolicCosine();
  isEveryCurveRight =
    isNear(sine.toPower(2).plus(cosine.toPower(2)), 1) &&
    isNear(angle.tangent().times(cosine), sine) &&
    isNear(sine.inverseSine(), angle) &&
    isNear(Short.acos(cosine), angle.abs()) &&
    isNear(cosine.inverseCosine(), angle.abs()) &&
    isNear(angle.tangent().inverseTangent(), angle) &&
    isNear(flat.toPower(2).minus(steep.toPower(2)), 1) &&
    isNear(angle.hyperbolicTangent().times(flat), steep) &&
    isNear(steep.inverseHyperbolicSine(), angle) &&
    isNear(flat.inverseHyperbolicCosine().toPower(2), angle.toPower(2)) &&
    isNear(angle.hyperbolicTangent().inverseHyperbolicTangent(), angle) &&
    isNear(Short.sin(angle), sine) &&
    isNear(Short.cos(angle), cosine) &&
    isNear(Short.tan(angle), angle.tangent()) &&
    isNear(Short.sinh(angle), steep) &&
    isNear(Short.cosh(angle), flat) &&
    isNear(Short.tanh(angle), angle.hyperbolicTangent()) &&
    isNear(Short.asin(sine), angle) &&
    isNear(Short.atan(Short.tan(angle)), angle) &&
    isNear(Short.atan2(sine, cosine), angle) &&
    isNear(Short.asinh(steep), angle) &&
    isNear(Short.acosh(flat).toPower(2), angle.toPower(2)) &&
    isNear(Short.atanh(Short.tanh(angle)), angle);
};

export const readSettings = () => {
  const Local = Decimal.clone({ defaults: true, precision: 3 });
  const third = new Local(1).dividedBy(3).toString();
  Local.set({ precision: 4, rounding: Local.ROUND_UP });
  const sameClass = Local.config({ modulo: Local.EUCLID });
  isEverySettingRight =
    DefaultDecimal === Decimal &&
    third === "0.333" &&
    new Local(1).dividedBy(3).toString() === "0.3334" &&
    sameClass === Local &&
    new Local(-1.5).modulo(2).toString() === "0.5" &&
    Decimal.precision === 20 &&
    Decimal.rounding === Decimal.ROUND_HALF_UP &&
    Decimal.modulo === Decimal.ROUND_DOWN &&
    Decimal.toExpNeg === -7 &&
    Decimal.toExpPos === 21 &&
    Decimal.maxE === 9e15 &&
    Decimal.minE === -9e15 &&
    !Decimal.crypto &&
    new Decimal(2.5).toDecimalPlaces(0, Decimal.ROUND_CEIL).equals(3) &&
    new Decimal(2.5).toDecimalPlaces(0, Decimal.ROUND_FLOOR).equals(2) &&
    new Decimal(2.5).toDecimalPlaces(0, Decimal.ROUND_HALF_DOWN).equals(2) &&
    new Decimal(3.5).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN).equals(4) &&
    new Decimal(-2.5).toDecimalPlaces(0, Decimal.ROUND_HALF_CEIL).equals(-2) &&
    new Decimal(-2.5).toDecimalPlaces(0, Decimal.ROUND_HALF_FLOOR).equals(-3);
};

export const drawFraction = (tenths: 0 | 5 | 9) => {
  chance = tenths / 10;
  const fraction = Decimal.random(5);
  isEveryDrawRight =
    fraction.greaterThanOrEqualTo(0) &&
    fraction.lessThan(1) &&
    fraction.decimalPlaces() <= 5 &&
    fraction.times(10).equals(tenths);
  chance = 0;
};

export const isOrderKept = () => isEveryOrderRight;

export const isEverySumExact = () => isEverySumRight;

export const isEveryRoundingClose = () => isEveryRoundingRight;

export const isEveryTextKept = () => isEveryTextRight;

export const isEveryRootClose = () => isEveryRootRight;

export const isEveryCurveClose = () => isEveryCurveRight;

export const isEverySettingKept = () => isEverySettingRight;

export const isEveryDrawFraction = () => isEveryDrawRight;
