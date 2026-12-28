import { Decimal } from "decimal.js";
import { TLA } from "tla";

const isAmount = (count: number) => Math.abs(count) < 5_000_000;

const isPositiveAmount = (count: number) => count > 0 && count < 5_000_000;

TLA.forall(
  TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340),
  TLA.values(-4_999_999, -105, -10, 0, 1, 9, 100, 12_340),
  (count: number, other: number) => {
    if (!isAmount(count) || !isAmount(other)) return true;
    const value = new Decimal(count);
    return (
      value.comparedTo(other) === Math.sign(count - other) &&
      value.equals(other) === (count === other) &&
      value.greaterThan(other) === count > other &&
      value.greaterThanOrEqualTo(other) === count >= other &&
      value.lessThan(other) === count < other &&
      value.lessThanOrEqualTo(other) === count <= other
    );
  },
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(count) ||
    !isPositiveAmount(other) ||
    new Decimal(count).add(other).toNumber() === count + other,
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(count) ||
    !isPositiveAmount(other) ||
    new Decimal(count).sub(other).toNumber() === count - other,
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(count) ||
    !isPositiveAmount(other) ||
    Decimal.max(count, other).toNumber() === Math.max(count, other),
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(count) ||
    !isPositiveAmount(other) ||
    Decimal.min(count, other).toNumber() === Math.min(count, other),
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(count) ||
    !isPositiveAmount(-other) ||
    new Decimal(count).add(other).toNumber() === count + other,
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(count) ||
    !isPositiveAmount(-other) ||
    new Decimal(count).sub(other).toNumber() === count - other,
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(count) ||
    !isPositiveAmount(-other) ||
    Decimal.max(count, other).toNumber() === Math.max(count, other),
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(count) ||
    !isPositiveAmount(-other) ||
    Decimal.min(count, other).toNumber() === Math.min(count, other),
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(-count) ||
    !isPositiveAmount(other) ||
    new Decimal(count).add(other).toNumber() === count + other,
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(-count) ||
    !isPositiveAmount(other) ||
    new Decimal(count).sub(other).toNumber() === count - other,
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(-count) ||
    !isPositiveAmount(other) ||
    Decimal.max(count, other).toNumber() === Math.max(count, other),
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(-count) ||
    !isPositiveAmount(other) ||
    Decimal.min(count, other).toNumber() === Math.min(count, other),
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(-count) ||
    !isPositiveAmount(-other) ||
    new Decimal(count).add(other).toNumber() === count + other,
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(-count) ||
    !isPositiveAmount(-other) ||
    new Decimal(count).sub(other).toNumber() === count - other,
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(-count) ||
    !isPositiveAmount(-other) ||
    Decimal.max(count, other).toNumber() === Math.max(count, other),
);

TLA.forall(
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  TLA.values(-4_999_999, -10, 0, 7, 12_340),
  (count: number, other: number) =>
    !isPositiveAmount(-count) ||
    !isPositiveAmount(-other) ||
    Decimal.min(count, other).toNumber() === Math.min(count, other),
);
