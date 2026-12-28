import { differenceInDays } from "date-fns/fp";
import { TLA } from "tla";

const DAY = 86_400_000;

TLA.forall(TLA.values(0, 1, 45), (count: number) => {
  if (count < 0 || count >= 46) return true;
  return differenceInDays(count * DAY)(0) === count;
});
