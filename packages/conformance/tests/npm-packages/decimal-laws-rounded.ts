import { Decimal } from "decimal.js";
import { TLA } from "tla";

TLA.forall(TLA.values(-105, 0, 9), (count: number) => {
  if (Math.abs(count) >= 5_000_000) return true;
  return new Decimal(count).div(10).round().times(10).sub(count).abs().lt(5);
});
