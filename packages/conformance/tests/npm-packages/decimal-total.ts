import { Decimal } from "decimal.js";

let total = "0";

export const add = (amount: "0.1" | "0.2") => {
  const next = new Decimal(total).plus(amount);
  if (next.lessThanOrEqualTo(1)) total = next.toString();
};

export const isTotalExact = () => new Decimal(total).times(10).isInteger();
