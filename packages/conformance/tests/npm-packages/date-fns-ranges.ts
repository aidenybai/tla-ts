import {
  addDays,
  addHours,
  addMinutes,
  addMonths,
  addSeconds,
  addWeeks,
  addYears,
  areIntervalsOverlapping,
  eachDayOfInterval,
  eachHourOfInterval,
  eachMinuteOfInterval,
  eachMonthOfInterval,
  eachQuarterOfInterval,
  eachWeekendOfInterval,
  eachWeekendOfMonth,
  eachWeekendOfYear,
  eachWeekOfInterval,
  eachYearOfInterval,
  endOfDay,
  endOfDecade,
  endOfHour,
  endOfISOWeek,
  endOfISOWeekYear,
  endOfMinute,
  endOfMonth,
  endOfQuarter,
  endOfSecond,
  endOfWeek,
  endOfYear,
  getDaysInYear,
  getOverlappingDaysInIntervals,
  interval,
  intervalToDuration,
  isDate,
  isEqual,
  isExists,
  isFirstDayOfMonth,
  isFriday,
  isLastDayOfMonth,
  isLeapYear,
  isMonday,
  isSameDay,
  isSameHour,
  isSameISOWeek,
  isSameISOWeekYear,
  isSameMinute,
  isSameMonth,
  isSameQuarter,
  isSameSecond,
  isSameWeek,
  isSameYear,
  isSaturday,
  isSunday,
  isThursday,
  isTuesday,
  isValid,
  isWednesday,
  isWeekend,
  isWithinInterval,
  lastDayOfDecade,
  lastDayOfISOWeek,
  lastDayOfISOWeekYear,
  lastDayOfMonth,
  lastDayOfQuarter,
  lastDayOfWeek,
  lastDayOfYear,
  nextDay,
  nextFriday,
  nextMonday,
  nextSaturday,
  nextSunday,
  nextThursday,
  nextTuesday,
  nextWednesday,
  previousDay,
  previousFriday,
  previousMonday,
  previousSaturday,
  previousSunday,
  previousThursday,
  previousTuesday,
  previousWednesday,
  roundToNearestHours,
  roundToNearestMinutes,
  startOfDay,
  startOfDecade,
  startOfHour,
  startOfISOWeek,
  startOfISOWeekYear,
  startOfMinute,
  startOfMonth,
  startOfQuarter,
  startOfSecond,
  startOfWeek,
  startOfWeekYear,
  startOfYear,
  subMilliseconds,
} from "date-fns";

type Day = "2024-01-31" | "2024-02-29" | "2024-12-30" | "2025-03-09";

const checkBounds = (date: Date) =>
  startOfSecond(date) <= date &&
  endOfSecond(date) >= date &&
  isEqual(startOfSecond(endOfSecond(date)), startOfSecond(date)) &&
  startOfMinute(date) <= date &&
  endOfMinute(date) >= date &&
  isEqual(startOfMinute(endOfMinute(date)), startOfMinute(date)) &&
  startOfHour(date) <= date &&
  endOfHour(date) >= date &&
  isEqual(startOfHour(endOfHour(date)), startOfHour(date)) &&
  startOfDay(date) <= date &&
  endOfDay(date) >= date &&
  isEqual(startOfDay(endOfDay(date)), startOfDay(date)) &&
  startOfWeek(date) <= date &&
  endOfWeek(date) >= date &&
  isEqual(startOfWeek(endOfWeek(date)), startOfWeek(date)) &&
  startOfISOWeek(date) <= date &&
  endOfISOWeek(date) >= date &&
  isEqual(startOfISOWeek(endOfISOWeek(date)), startOfISOWeek(date)) &&
  startOfMonth(date) <= date &&
  endOfMonth(date) >= date &&
  isEqual(startOfMonth(endOfMonth(date)), startOfMonth(date)) &&
  startOfQuarter(date) <= date &&
  endOfQuarter(date) >= date &&
  isEqual(startOfQuarter(endOfQuarter(date)), startOfQuarter(date)) &&
  startOfYear(date) <= date &&
  endOfYear(date) >= date &&
  isEqual(startOfYear(endOfYear(date)), startOfYear(date)) &&
  startOfISOWeekYear(date) <= date &&
  endOfISOWeekYear(date) >= date &&
  isEqual(startOfISOWeekYear(endOfISOWeekYear(date)), startOfISOWeekYear(date)) &&
  startOfDecade(date) <= date &&
  endOfDecade(date) >= date &&
  isEqual(startOfDecade(endOfDecade(date)), startOfDecade(date)) &&
  startOfWeekYear(date) <= date &&
  isEqual(startOfDay(endOfDecade(date)), startOfDay(lastDayOfDecade(date))) &&
  isEqual(startOfDay(endOfISOWeek(date)), startOfDay(lastDayOfISOWeek(date))) &&
  isEqual(startOfDay(endOfISOWeekYear(date)), startOfDay(lastDayOfISOWeekYear(date))) &&
  isEqual(startOfDay(endOfMonth(date)), startOfDay(lastDayOfMonth(date))) &&
  isEqual(startOfDay(endOfQuarter(date)), startOfDay(lastDayOfQuarter(date))) &&
  isEqual(startOfDay(endOfWeek(date)), startOfDay(lastDayOfWeek(date))) &&
  isEqual(startOfDay(endOfYear(date)), startOfDay(lastDayOfYear(date)));

const checkMatches = (date: Date) =>
  isSameSecond(startOfSecond(date), endOfSecond(date)) &&
  !isSameSecond(date, subMilliseconds(startOfSecond(date), 1)) &&
  isSameMinute(startOfMinute(date), endOfMinute(date)) &&
  !isSameMinute(date, subMilliseconds(startOfMinute(date), 1)) &&
  isSameHour(startOfHour(date), endOfHour(date)) &&
  !isSameHour(date, subMilliseconds(startOfHour(date), 1)) &&
  isSameDay(startOfDay(date), endOfDay(date)) &&
  !isSameDay(date, subMilliseconds(startOfDay(date), 1)) &&
  isSameWeek(startOfWeek(date), endOfWeek(date)) &&
  !isSameWeek(date, subMilliseconds(startOfWeek(date), 1)) &&
  isSameISOWeek(startOfISOWeek(date), endOfISOWeek(date)) &&
  !isSameISOWeek(date, subMilliseconds(startOfISOWeek(date), 1)) &&
  isSameMonth(startOfMonth(date), endOfMonth(date)) &&
  !isSameMonth(date, subMilliseconds(startOfMonth(date), 1)) &&
  isSameQuarter(startOfQuarter(date), endOfQuarter(date)) &&
  !isSameQuarter(date, subMilliseconds(startOfQuarter(date), 1)) &&
  isSameYear(startOfYear(date), endOfYear(date)) &&
  !isSameYear(date, subMilliseconds(startOfYear(date), 1)) &&
  isSameISOWeekYear(startOfISOWeekYear(date), endOfISOWeekYear(date)) &&
  !isSameISOWeekYear(date, subMilliseconds(startOfISOWeekYear(date), 1)) &&
  isFirstDayOfMonth(startOfMonth(date)) &&
  isLastDayOfMonth(endOfMonth(date)) &&
  isLeapYear(date) === (getDaysInYear(date) === 366) &&
  isWeekend(date) === (isSaturday(date) || isSunday(date)) &&
  isMonday(nextMonday(date)) &&
  isMonday(previousMonday(date)) &&
  nextMonday(date) > date &&
  previousMonday(date) < date &&
  isTuesday(nextTuesday(date)) &&
  isTuesday(previousTuesday(date)) &&
  nextTuesday(date) > date &&
  previousTuesday(date) < date &&
  isWednesday(nextWednesday(date)) &&
  isWednesday(previousWednesday(date)) &&
  nextWednesday(date) > date &&
  previousWednesday(date) < date &&
  isThursday(nextThursday(date)) &&
  isThursday(previousThursday(date)) &&
  nextThursday(date) > date &&
  previousThursday(date) < date &&
  isFriday(nextFriday(date)) &&
  isFriday(previousFriday(date)) &&
  nextFriday(date) > date &&
  previousFriday(date) < date &&
  isSaturday(nextSaturday(date)) &&
  isSaturday(previousSaturday(date)) &&
  nextSaturday(date) > date &&
  previousSaturday(date) < date &&
  isSunday(nextSunday(date)) &&
  isSunday(previousSunday(date)) &&
  nextSunday(date) > date &&
  previousSunday(date) < date &&
  isMonday(nextDay(date, 1)) &&
  isMonday(previousDay(date, 1)) &&
  isDate(date) &&
  isValid(date) &&
  isExists(2024, 1, 29) &&
  !isExists(2023, 1, 29);

const checkIntervals = (date: Date) =>
  eachDayOfInterval({ start: date, end: addDays(date, 2) }).length === 3 &&
  eachHourOfInterval({ start: date, end: addHours(date, 2) }).length === 3 &&
  eachMinuteOfInterval({ start: date, end: addMinutes(date, 2) }).length === 3 &&
  eachWeekOfInterval({ start: date, end: addWeeks(date, 2) }).length === 3 &&
  eachMonthOfInterval({ start: date, end: addMonths(date, 2) }).length === 3 &&
  eachQuarterOfInterval({ start: date, end: addMonths(date, 6) }).length === 3 &&
  eachYearOfInterval({ start: date, end: addYears(date, 2) }).length === 3 &&
  eachWeekendOfInterval({ start: date, end: addDays(date, 6) }).length === 2 &&
  eachWeekendOfMonth(date).every((inner) => isWeekend(inner) && isSameMonth(inner, date)) &&
  eachWeekendOfYear(date).length >= 104 &&
  areIntervalsOverlapping(
    { start: date, end: addDays(date, 2) },
    { start: addDays(date, 1), end: addDays(date, 3) },
  ) &&
  getOverlappingDaysInIntervals(
    { start: date, end: addDays(date, 2) },
    { start: addDays(date, 1), end: addDays(date, 3) },
  ) === 1 &&
  isWithinInterval(addDays(date, 1), { start: date, end: addDays(date, 2) }) &&
  !isWithinInterval(addDays(date, 3), { start: date, end: addDays(date, 2) }) &&
  isEqual(interval(date, addDays(date, 1)).start, date) &&
  intervalToDuration({ start: date, end: addHours(addDays(date, 2), 3) }).days === 2 &&
  isEqual(roundToNearestHours(addMinutes(date, 29)), date) &&
  isEqual(roundToNearestMinutes(addSeconds(date, 29)), date);

let day: Day = "2024-01-31";
let isBoundsRight = checkBounds(new Date(day));
let isMatchesRight = checkMatches(new Date(day));
let isIntervalsRight = checkIntervals(new Date(day));

export const readBounds = (next: Day) => {
  day = next;
  isBoundsRight = checkBounds(new Date(next));
};

export const readMatches = (next: Day) => {
  day = next;
  isMatchesRight = checkMatches(new Date(next));
};

export const readIntervals = (next: Day) => {
  day = next;
  isIntervalsRight = checkIntervals(new Date(next));
};

export const isDayKnown = () => day.startsWith("202") && isValid(new Date(day));

export const areBoundsRight = () => isBoundsRight;

export const areMatchesRight = () => isMatchesRight;

export const areIntervalsRight = () => isIntervalsRight;
