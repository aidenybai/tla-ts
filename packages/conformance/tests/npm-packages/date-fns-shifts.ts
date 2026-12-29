import {
  add,
  addBusinessDays,
  addDays,
  addHours,
  addISOWeekYears,
  addMilliseconds,
  addMinutes,
  addMonths,
  addQuarters,
  addSeconds,
  addWeeks,
  addYears,
  clamp,
  closestIndexTo,
  closestTo,
  compareAsc,
  compareDesc,
  constructFrom,
  daysToWeeks,
  differenceInBusinessDays,
  differenceInCalendarDays,
  differenceInCalendarISOWeeks,
  differenceInCalendarISOWeekYears,
  differenceInCalendarMonths,
  differenceInCalendarQuarters,
  differenceInCalendarWeeks,
  differenceInCalendarYears,
  differenceInDays,
  differenceInHours,
  differenceInISOWeekYears,
  differenceInMilliseconds,
  differenceInMinutes,
  differenceInMonths,
  differenceInQuarters,
  differenceInSeconds,
  differenceInWeeks,
  differenceInYears,
  fromUnixTime,
  getDate,
  getDaysInMonth,
  getISOWeekYear,
  getTime,
  getUnixTime,
  hoursToMilliseconds,
  hoursToMinutes,
  hoursToSeconds,
  isAfter,
  isBefore,
  isEqual,
  isValid,
  isWeekend,
  max,
  milliseconds,
  millisecondsToHours,
  millisecondsToMinutes,
  millisecondsToSeconds,
  min,
  minutesToHours,
  minutesToMilliseconds,
  minutesToSeconds,
  monthsToQuarters,
  monthsToYears,
  quartersToMonths,
  quartersToYears,
  secondsToHours,
  secondsToMilliseconds,
  secondsToMinutes,
  sub,
  subBusinessDays,
  subDays,
  subHours,
  subISOWeekYears,
  subMilliseconds,
  subMinutes,
  subMonths,
  subQuarters,
  subSeconds,
  subWeeks,
  subYears,
  toDate,
  transpose,
  weeksToDays,
  yearsToDays,
  yearsToMonths,
  yearsToQuarters,
} from "date-fns";

type Day = "2024-01-31" | "2024-02-29" | "2024-12-30" | "2025-03-09";

const checkShifts = (date: Date) =>
  isEqual(subMilliseconds(addMilliseconds(date, 5), 5), date) &&
  isEqual(subSeconds(addSeconds(date, 5), 5), date) &&
  isEqual(subMinutes(addMinutes(date, 5), 5), date) &&
  isEqual(subHours(addHours(date, 5), 5), date) &&
  isEqual(subDays(addDays(date, 5), 5), date) &&
  isEqual(subWeeks(addWeeks(date, 5), 5), date) &&
  addMonths(date, 4) > date &&
  subMonths(date, 4) < date &&
  addQuarters(date, 4) > date &&
  subQuarters(date, 4) < date &&
  addYears(date, 4) > date &&
  subYears(date, 4) < date &&
  getDate(addMonths(date, 1)) === Math.min(getDate(date), getDaysInMonth(addMonths(date, 1))) &&
  isEqual(add(date, { days: 1, hours: 2 }), addHours(addDays(date, 1), 2)) &&
  isEqual(sub(date, { weeks: 1, minutes: 2 }), subMinutes(subWeeks(date, 1), 2)) &&
  getISOWeekYear(addISOWeekYears(date, 1)) === getISOWeekYear(date) + 1 &&
  getISOWeekYear(subISOWeekYears(date, 1)) === getISOWeekYear(date) - 1 &&
  !isWeekend(addBusinessDays(date, 5)) &&
  !isWeekend(subBusinessDays(date, 5)) &&
  isEqual(constructFrom(date, 0), 0) &&
  isEqual(toDate(date), date) &&
  isEqual(transpose(date, Date), date);

const checkDifferences = (date: Date) =>
  differenceInMilliseconds(addMilliseconds(date, 5), date) === 5 &&
  differenceInSeconds(addSeconds(date, 5), date) === 5 &&
  differenceInMinutes(addMinutes(date, 5), date) === 5 &&
  differenceInHours(addHours(date, 5), date) === 5 &&
  differenceInDays(addDays(date, 5), date) === 5 &&
  differenceInWeeks(addWeeks(date, 5), date) === 5 &&
  differenceInCalendarDays(addDays(date, 5), date) === 5 &&
  differenceInCalendarWeeks(addWeeks(date, 5), date) === 5 &&
  differenceInCalendarMonths(addMonths(date, 5), date) === 5 &&
  differenceInCalendarQuarters(addQuarters(date, 5), date) === 5 &&
  differenceInCalendarYears(addYears(date, 5), date) === 5 &&
  differenceInMonths(addMonths(date, 5), date) <= 5 &&
  differenceInQuarters(addQuarters(date, 5), date) <= 5 &&
  differenceInYears(addYears(date, 4), date) === 4 &&
  differenceInCalendarISOWeeks(addWeeks(date, 3), date) === 3 &&
  differenceInCalendarISOWeekYears(addISOWeekYears(date, 2), date) === 2 &&
  differenceInISOWeekYears(addISOWeekYears(date, 2), date) <= 2 &&
  differenceInBusinessDays(addWeeks(date, 1), date) === 5 &&
  compareAsc(date, addDays(date, 1)) === -1 &&
  compareDesc(date, addDays(date, 1)) === 1 &&
  isBefore(date, addDays(date, 1)) &&
  isAfter(date, subDays(date, 1)) &&
  isEqual(max([date, addDays(date, 1)]), addDays(date, 1)) &&
  isEqual(min([date, addDays(date, 1)]), date) &&
  closestIndexTo(date, [addDays(date, 3), subDays(date, 1)]) === 1 &&
  isEqual(closestTo(date, [addDays(date, 3), subDays(date, 1)]) ?? 0, subDays(date, 1)) &&
  isEqual(clamp(addDays(date, 9), { start: date, end: addDays(date, 1) }), addDays(date, 1));

const checkUnits = (date: Date) =>
  daysToWeeks(weeksToDays(3)) === 3 &&
  hoursToMilliseconds(2) === minutesToMilliseconds(hoursToMinutes(2)) &&
  hoursToSeconds(2) === minutesToSeconds(hoursToMinutes(2)) &&
  millisecondsToHours(hoursToMilliseconds(3)) === 3 &&
  millisecondsToMinutes(minutesToMilliseconds(3)) === 3 &&
  millisecondsToSeconds(secondsToMilliseconds(3)) === 3 &&
  minutesToHours(hoursToMinutes(3)) === 3 &&
  secondsToHours(hoursToSeconds(3)) === 3 &&
  secondsToMinutes(minutesToSeconds(3)) === 3 &&
  monthsToQuarters(quartersToMonths(3)) === 3 &&
  monthsToYears(yearsToMonths(3)) === 3 &&
  quartersToYears(yearsToQuarters(3)) === 3 &&
  yearsToDays(4) === 1460 &&
  milliseconds({ hours: 1, minutes: 1 }) === hoursToMilliseconds(1) + minutesToMilliseconds(1) &&
  getTime(date) === date.getTime() &&
  isEqual(fromUnixTime(getUnixTime(date)), date);

let day: Day = "2024-01-31";
let isShiftsRight = checkShifts(new Date(day));
let isDifferencesRight = checkDifferences(new Date(day));
let isUnitsRight = checkUnits(new Date(day));

export const readShifts = (next: Day) => {
  day = next;
  isShiftsRight = checkShifts(new Date(next));
};

export const readDifferences = (next: Day) => {
  day = next;
  isDifferencesRight = checkDifferences(new Date(next));
};

export const readUnits = (next: Day) => {
  day = next;
  isUnitsRight = checkUnits(new Date(next));
};

export const isDayKnown = () => day.startsWith("202") && isValid(new Date(day));

export const areShiftsRight = () => isShiftsRight;

export const areDifferencesRight = () => isDifferencesRight;

export const areUnitsRight = () => isUnitsRight;
