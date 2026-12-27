import {
  getDate,
  getDay,
  getDayOfYear,
  getDaysInMonth,
  getDaysInYear,
  getDecade,
  getHours,
  getISODay,
  getISOWeek,
  getISOWeeksInYear,
  getISOWeekYear,
  getMilliseconds,
  getMinutes,
  getMonth,
  getQuarter,
  getSeconds,
  getWeek,
  getWeekOfMonth,
  getWeeksInMonth,
  getWeekYear,
  getYear,
  isValid,
  lastDayOfISOWeekYear,
  lastDayOfMonth,
  lastDayOfYear,
  set,
  setDate,
  setDay,
  setDayOfYear,
  setHours,
  setISODay,
  setISOWeek,
  setISOWeekYear,
  setMilliseconds,
  setMinutes,
  setMonth,
  setQuarter,
  setSeconds,
  setWeek,
  setWeekYear,
  setYear,
  startOfMonth,
} from "date-fns";

type Day = "2024-01-31" | "2024-02-29" | "2024-12-30" | "2025-03-09";

const checkFields = (date: Date) =>
  getMilliseconds(setMilliseconds(date, 7)) === 7 &&
  getSeconds(setSeconds(date, 7)) === 7 &&
  getMinutes(setMinutes(date, 7)) === 7 &&
  getHours(setHours(date, 7)) === 7 &&
  getDate(setDate(date, 7)) === 7 &&
  getDay(setDay(date, 2)) === 2 &&
  getISODay(setISODay(date, 7)) === 7 &&
  getDayOfYear(setDayOfYear(date, 60)) === 60 &&
  getMonth(setMonth(date, 1)) === 1 &&
  getQuarter(setQuarter(date, 3)) === 3 &&
  getYear(setYear(date, 2023)) === 2023 &&
  getWeek(setWeek(date, 9)) === 9 &&
  getISOWeek(setISOWeek(date, 9)) === 9 &&
  getWeekYear(setWeekYear(date, 2023)) === 2023 &&
  getISOWeekYear(setISOWeekYear(date, 2023)) === 2023 &&
  getHours(set(date, { hours: 5, minutes: 6 })) === 5 &&
  getMinutes(set(date, { hours: 5, minutes: 6 })) === 6;

const checkCounts = (date: Date) =>
  getDaysInMonth(date) === getDate(lastDayOfMonth(date)) &&
  getDaysInYear(date) === getDayOfYear(lastDayOfYear(date)) &&
  getDecade(date) === 2020 &&
  getISOWeeksInYear(date) === getISOWeek(lastDayOfISOWeekYear(date)) &&
  getWeekOfMonth(startOfMonth(date)) === 1 &&
  getWeeksInMonth(date) === getWeekOfMonth(lastDayOfMonth(date)) &&
  getISODay(date) === (getDay(date) === 0 ? 7 : getDay(date)) &&
  getQuarter(date) === Math.ceil((getMonth(date) + 1) / 3) &&
  getWeekYear(date) >= getYear(date);

let day: Day = "2024-01-31";
let isFieldsRight = checkFields(new Date(day));
let isCountsRight = checkCounts(new Date(day));

export const readFields = (next: Day) => {
  day = next;
  isFieldsRight = checkFields(new Date(next));
};

export const readCounts = (next: Day) => {
  day = next;
  isCountsRight = checkCounts(new Date(next));
};

export const isDayKnown = () => day.startsWith("202") && isValid(new Date(day));

export const areFieldsRight = () => isFieldsRight;

export const areCountsRight = () => isCountsRight;
