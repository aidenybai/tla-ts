import { Decimal } from "decimal.js";

let total = "0";
let tenths = 0;

export const add = (amount: "0.1" | "0.2") => {
  const next = new Decimal(total).plus(amount);
  if (next.greaterThan(1)) return;
  total = next.toString();
  tenths += amount === "0.1" ? 1 : 2;
};

export const isTotalExact = () => new Decimal(total).times(10).equals(tenths);
