import {
  addDays,
  addHours,
  constructNow,
  endOfDay,
  endOfToday,
  endOfTomorrow,
  endOfYesterday,
  formatDistanceToNow,
  formatDistanceToNowStrict,
  getDefaultOptions,
  isAfter,
  isBefore,
  isEqual,
  isFuture,
  isPast,
  isSameDay,
  isSameHour,
  isSameISOWeek,
  isSameMinute,
  isSameMonth,
  isSameQuarter,
  isSameSecond,
  isSameWeek,
  isSameYear,
  isSunday,
  isThisHour,
  isThisISOWeek,
  isThisMinute,
  isThisMonth,
  isThisQuarter,
  isThisSecond,
  isThisWeek,
  isThisYear,
  isToday,
  isTomorrow,
  isValid,
  isYesterday,
  setDefaultOptions,
  startOfDay,
  startOfISOWeek,
  startOfToday,
  startOfTomorrow,
  startOfWeek,
  startOfYesterday,
  subDays,
} from "date-fns";

type Day = "2024-01-31" | "2024-02-29" | "2024-12-30" | "2025-03-09";

const now = new Date("2024-02-29T10:30:00Z");
Date.now = () => now.getTime();

const checkDefaults = (date: Date) => {
  setDefaultOptions({ weekStartsOn: 1 });
  const isMondayFirst =
    getDefaultOptions().weekStartsOn === 1 && isEqual(startOfWeek(date), startOfISOWeek(date));
  setDefaultOptions({ weekStartsOn: undefined });
  return isMondayFirst && isSunday(startOfWeek(date));
};

const checkTodays = (date: Date) =>
  isEqual(startOfToday(), startOfDay(now)) &&
  isEqual(startOfTomorrow(), startOfDay(addDays(now, 1))) &&
  isEqual(startOfYesterday(), startOfDay(subDays(now, 1))) &&
  isEqual(endOfToday(), endOfDay(now)) &&
  isEqual(endOfTomorrow(), endOfDay(addDays(now, 1))) &&
  isEqual(endOfYesterday(), endOfDay(subDays(now, 1))) &&
  isToday(date) === isSameDay(date, now) &&
  isTomorrow(addDays(date, 1)) === isSameDay(date, now) &&
  isYesterday(subDays(date, 1)) === isSameDay(date, now) &&
  isEqual(constructNow(date), now) &&
  isPast(date) === isBefore(date, now) &&
  isFuture(date) === isAfter(date, now) &&
  formatDistanceToNow(addDays(now, 3)) === "3 days" &&
  formatDistanceToNowStrict(addHours(now, 5)) === "5 hours";

const checkPeriods = (date: Date) =>
  isThisSecond(date) === isSameSecond(date, now) &&
  isThisMinute(date) === isSameMinute(date, now) &&
  isThisHour(date) === isSameHour(date, now) &&
  isThisWeek(date) === isSameWeek(date, now) &&
  isThisISOWeek(date) === isSameISOWeek(date, now) &&
  isThisMonth(date) === isSameMonth(date, now) &&
  isThisQuarter(date) === isSameQuarter(date, now) &&
  isThisYear(date) === isSameYear(date, now);

let day: Day = "2024-01-31";
let isTodaysRight = checkTodays(new Date(day));
let isPeriodsRight = checkPeriods(new Date(day));
let isDefaultsRight = checkDefaults(new Date(day));

export const readTodays = (next: Day) => {
  day = next;
  isTodaysRight = checkTodays(new Date(next));
};

export const readPeriods = (next: Day) => {
  day = next;
  isPeriodsRight = checkPeriods(new Date(next));
};

export const readDefaults = (next: Day) => {
  day = next;
  isDefaultsRight = checkDefaults(new Date(next));
};

export const isDayKnown = () => day.startsWith("202") && isValid(new Date(day));

export const areTodaysRight = () => isTodaysRight;

export const arePeriodsRight = () => isPeriodsRight;

export const areDefaultsRight = () => isDefaultsRight;
