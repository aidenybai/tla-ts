import { daysToWeeks } from "date-fns/daysToWeeks";
import { monthsToQuarters } from "date-fns/monthsToQuarters";
import { quartersToMonths } from "date-fns/quartersToMonths";
import { weeksToDays } from "date-fns/weeksToDays";

let quarters = 0;
let months = 0;

export const addQuarters = (amount: number) => {
  quarters += amount;
  months += quartersToMonths(amount);
};

export const isEveryMonthCounted = () => months === quarters * 3;

export const isEveryQuarterCounted = () => monthsToQuarters(months) === quarters;

export const isWeekKept = (weeks: number) => daysToWeeks(weeksToDays(weeks)) === weeks;

export const isLessThanAWeekLost = (days: number) => {
  const lost = days - weeksToDays(daysToWeeks(days));
  return days < 0 ? lost > -7 && lost <= 0 : lost >= 0 && lost < 7;
};
