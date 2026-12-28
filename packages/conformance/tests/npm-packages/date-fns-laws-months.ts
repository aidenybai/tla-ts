import { addMonths, subMonths } from "date-fns";
import { TLA } from "tla";

const DAY = 86_400_000;

TLA.forall(TLA.values(0, 27, 30), (day: number) => {
  if (day < 0 || day >= 365) return true;
  const time = Date.UTC(2023, 0, 1) + day * DAY;
  return subMonths(addMonths(time, 1), 1).getTime() === time;
});
