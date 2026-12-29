import { TLA } from "tla";

const cache = new Map<number, number>();

const double = (value: number) => {
  const known = cache.get(value);
  if (known !== undefined) return known;
  cache.set(value, value * 2);
  return value * 2;
};

TLA.forall(TLA.values(1, 2, 3), (value: number) => double(value) === value + value);

TLA.forall((left: number, right: number) => left + right === right + left);

TLA.exists(TLA.values(1, 2, 3), (value) => double(value) === 4);
