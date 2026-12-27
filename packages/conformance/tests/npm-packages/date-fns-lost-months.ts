import { monthsToQuarters } from "date-fns/monthsToQuarters";
import { quartersToMonths } from "date-fns/quartersToMonths";

let months = 0;

export const addMonths = (amount: number) => {
  months += amount;
};

export const isEveryMonthKept = () => quartersToMonths(monthsToQuarters(months)) === months;
