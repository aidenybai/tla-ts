import { Decimal } from "decimal.js";
import { TLA } from "tla";

const isAmount = (count: number) => Math.abs(count) < 5_000_000;

const isPositiveAmount = (count: number) => count > 0 && count < 5_000_000;

const isByte = (count: number) => Math.abs(count) < 256;

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return (
    value.toNumber() === count &&
    value.toString() === String(count) &&
    new Decimal(value.toString()).equals(count) &&
    value.toFixed() === String(count) &&
    value.toFixed(2) === `${count}.00` &&
    value.toJSON() === value.valueOf() &&
    value.valueOf() === (Object.is(count, -0) ? "-0" : String(count))
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return (
    value.decimalPlaces() === 0 &&
    value.toDecimalPlaces(0).toNumber() === count &&
    value.toDP(3).toNumber() === count
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.precision(true) === String(Math.abs(count)).length;
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.toSignificantDigits(20).equals(count) && value.toSD(7).eq(count);
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return value.dividedBy(100).dp() === (count % 100 === 0 ? 0 : count % 10 === 0 ? 1 : 2);
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isPositiveAmount(count)) return true;
  const value = new Decimal(count);
  return (
    value.dividedBy(100).toFixed(2) ===
    `${Math.floor(count / 100)}.${String(count % 100).padStart(2, "0")}`
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isPositiveAmount(-count)) return true;
  const value = new Decimal(count);
  return (
    value.dividedBy(100).toFixed(2) ===
    `-${Math.floor(-count / 100)}.${String(-count % 100).padStart(2, "0")}`
  );
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return new Decimal(value.toPrecision(9)).eq(count);
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isAmount(count)) return true;
  const value = new Decimal(count);
  return new Decimal(value.toExponential(6)).eq(count);
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (Math.abs(count) >= 64) return true;
  const value = new Decimal(count);
  return new Decimal(value.toBinary()).eq(count);
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isByte(count)) return true;
  const value = new Decimal(count);
  return new Decimal(value.toHexadecimal()).eq(count) && value.toHex() === value.toHexadecimal();
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isByte(count)) return true;
  const value = new Decimal(count);
  return new Decimal(value.toOctal()).eq(count);
});

TLA.forall(TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340), (count: number) => {
  if (!isByte(count)) return true;
  const value = new Decimal(count);
  return value.toFraction()[0].toNumber() === count && value.toFraction()[1].toNumber() === 1;
});
