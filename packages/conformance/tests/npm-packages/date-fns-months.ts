import { addMonths, differenceInCalendarMonths, endOfMonth, isLastDayOfMonth } from "date-fns";

const start = new Date(2023, 10, 30);
let due = start;
let months = 0;

export const addMonth = () => {
  if (months === 4) return;
  months++;
  due = addMonths(start, months);
};

export const setLastDay = () => {
  due = endOfMonth(due);
};

export const isMonthNeverSkipped = () => differenceInCalendarMonths(due, start) === months;

export const isShortMonthClamped = () => due.getDate() === 30 || isLastDayOfMonth(due);
