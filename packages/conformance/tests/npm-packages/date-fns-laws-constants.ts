import {
  addDays,
  addMonths,
  addWeeks,
  constructFrom,
  hoursToMilliseconds,
  hoursToMinutes,
  hoursToSeconds,
  isValid,
  minutesToMilliseconds,
  minutesToSeconds,
  quartersToMonths,
  secondsToMilliseconds,
  weeksToDays,
  yearsToMonths,
  yearsToQuarters,
} from "date-fns";
import {
  constructFromSymbol,
  daysInWeek,
  daysInYear,
  maxTime,
  millisecondsInDay,
  millisecondsInHour,
  millisecondsInMinute,
  millisecondsInSecond,
  millisecondsInWeek,
  minTime,
  minutesInDay,
  minutesInHour,
  minutesInMonth,
  minutesInYear,
  monthsInQuarter,
  monthsInYear,
  quartersInYear,
  secondsInDay,
  secondsInHour,
  secondsInMinute,
  secondsInMonth,
  secondsInQuarter,
  secondsInWeek,
  secondsInYear,
} from "date-fns/constants";
import { TLA } from "tla";

const isCount = (count: number) => Math.abs(count) < 1_000_000;

TLA.forall(TLA.values(-999_999, -1, 0, 1, 999_999), (count: number) => {
  if (!isCount(count)) return true;
  return (
    hoursToMilliseconds(count) === count * millisecondsInHour &&
    minutesToMilliseconds(count) === count * millisecondsInMinute &&
    secondsToMilliseconds(count) === count * millisecondsInSecond &&
    hoursToMinutes(count) === count * minutesInHour &&
    hoursToSeconds(count) === count * secondsInHour &&
    minutesToSeconds(count) === count * secondsInMinute
  );
});

TLA.forall(TLA.values(-999_999, -1, 0, 1, 999_999), (count: number) => {
  if (!isCount(count)) return true;
  return (
    weeksToDays(count) === count * daysInWeek &&
    yearsToMonths(count) === count * monthsInYear &&
    yearsToQuarters(count) === count * quartersInYear &&
    quartersToMonths(count) === count * monthsInQuarter
  );
});

TLA.forall(TLA.values(-999_999, -1, 0, 1, 999_999), (count: number) => {
  if (!isCount(count)) return true;
  return (
    addDays(0, count).getTime() === count * millisecondsInDay &&
    addWeeks(0, count).getTime() === count * millisecondsInWeek &&
    addDays(0, count).getTime() === count * secondsInDay * millisecondsInSecond &&
    addWeeks(0, count).getTime() === count * secondsInWeek * millisecondsInSecond &&
    addDays(0, count).getTime() === count * minutesInDay * millisecondsInMinute
  );
});

TLA.forall(TLA.values(minTime - 1, minTime, 0, maxTime, maxTime + 1), (time: number) => {
  if (Math.abs(time) > 2 * maxTime) return true;
  return isValid(new Date(time)) === (time >= minTime && time <= maxTime);
});

TLA.forall(TLA.values(-1, 0, 1_000), (time: number) => {
  const reference = Object.assign(new Date(0), {
    [constructFromSymbol]: (value: Date | number | string) => new Date(Number(value) + 1),
  });
  return !isCount(time) || constructFrom(reference, time).getTime() === time + 1;
});

TLA.forall(TLA.values(0, 1, 2, 3), (quarter: 0 | 1 | 2 | 3) => {
  const month = Math.round(secondsInYear / monthsInYear);
  return (
    Math.round(daysInYear * secondsInDay) === secondsInYear &&
    secondsInMonth === month &&
    secondsInQuarter === secondsInMonth * monthsInQuarter &&
    minutesInMonth === 30 * minutesInDay &&
    minutesInYear === 365 * minutesInDay &&
    addMonths(0, quarter * monthsInQuarter).getUTCMonth() === quarter * monthsInQuarter
  );
});
