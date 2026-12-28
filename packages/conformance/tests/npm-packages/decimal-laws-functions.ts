import { Decimal } from "decimal.js";
import { TLA } from "tla";

type Size = 1 | 2 | 3 | 10;

const isClose = (left: Decimal, right: Decimal.Value) => left.minus(right).abs().lessThan("1e-17");

TLA.forall(
  (size: Size) =>
    Decimal.sqrt(size * size).equals(size) &&
    Decimal.cbrt(size ** 3).equals(size) &&
    Decimal.hypot(3 * size, 4 * size).equals(5 * size) &&
    isClose(Decimal.sqrt(size).times(Decimal.sqrt(size)), size) &&
    isClose(Decimal.cbrt(size).pow(3), size),
);

TLA.forall(
  (size: Size) =>
    isClose(Decimal.exp(Decimal.ln(size)), size) &&
    Decimal.log10(Decimal.pow(10, size)).equals(size) &&
    Decimal.log2(Decimal.pow(2, size)).equals(size) &&
    Decimal.log(Decimal.pow(3, size), 3).equals(size),
);

TLA.forall((size: Size) => {
  const sine = Decimal.sin(size);
  const cosine = Decimal.cos(size);
  return (
    isClose(sine.times(sine).plus(cosine.times(cosine)), 1) &&
    isClose(Decimal.tan(size), sine.div(cosine))
  );
});

TLA.forall((size: Size) => {
  const share = new Decimal(size).div(20);
  return (
    isClose(Decimal.sin(Decimal.asin(share)), share) &&
    isClose(Decimal.cos(Decimal.acos(share)), share) &&
    isClose(Decimal.tan(Decimal.atan(share)), share) &&
    Decimal.atan2(size, 20).equals(Decimal.atan(share))
  );
});

TLA.forall((size: Size) => {
  const share = new Decimal(size).div(20);
  return (
    isClose(Decimal.sinh(Decimal.asinh(size)), size) &&
    isClose(Decimal.cosh(Decimal.acosh(size)), size) &&
    isClose(Decimal.tanh(Decimal.atanh(share)), share)
  );
});

TLA.forall((size: Size) => {
  const Rounded = Decimal.clone();
  Rounded.config({ precision: size, rounding: Decimal.ROUND_DOWN });
  return Rounded.div(2, 3).toString() === `0.${"6".repeat(size)}`;
});
