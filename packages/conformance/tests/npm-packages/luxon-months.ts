import { DateTime, Duration } from "luxon";

let day = 1;
let isInFebruary = true;

export const showNextDay = () => {
  day = day === 31 ? 1 : day + 1;
  const shifted = DateTime.utc(2024, 1, day).plus(Duration.fromISO("P1M"));
  isInFebruary = shifted.toISODate() === `2024-02-${String(Math.min(day, 29)).padStart(2, "0")}`;
};

export const isNextMonthFebruary = () => isInFebruary;
