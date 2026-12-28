import {
  add,
  addHours,
  addMilliseconds,
  addMinutes,
  addSeconds,
  addWeeks,
  clamp,
  closestIndexTo,
  compareAsc,
  compareDesc,
  constructFrom,
  daysToWeeks,
  differenceInHours,
  differenceInMilliseconds,
  differenceInMinutes,
  eachDayOfInterval,
  eachHourOfInterval,
  eachMinuteOfInterval,
  getOverlappingDaysInIntervals,
  getTime,
  getUnixTime,
  hoursToMilliseconds,
  hoursToMinutes,
  hoursToSeconds,
  interval,
  isAfter,
  isBefore,
  isDate,
  isEqual,
  isSameMinute,
  isSameSecond,
  isValid,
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
  set,
  sub,
  subHours,
  subMilliseconds,
  subMinutes,
  subSeconds,
  subWeeks,
  toDate,
  transpose,
  weeksToDays,
  yearsToMonths,
  yearsToQuarters,
} from "date-fns/fp";
import { TLA } from "tla";

const DAY = 86_400_000;

const HOUR = 3_600_000;

const MINUTE = 60_000;

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (daysToWeeks(count) === Math.trunc(count / 7) &&
      weeksToDays(count) === count * 7 &&
      hoursToMilliseconds(count) === count * 3_600_000 &&
      hoursToMinutes(count) === count * 60 &&
      hoursToSeconds(count) === count * 3_600),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (millisecondsToHours(count) === Math.trunc(count / 3_600_000) &&
      millisecondsToMinutes(count) === Math.trunc(count / 60_000) &&
      millisecondsToSeconds(count) === Math.trunc(count / 1000) &&
      minutesToHours(count) === Math.trunc(count / 60) &&
      minutesToMilliseconds(count) === count * 60_000),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (minutesToSeconds(count) === count * 60 &&
      monthsToQuarters(count) === Math.trunc(count / 3) &&
      monthsToYears(count) === Math.trunc(count / 12) &&
      quartersToMonths(count) === count * 3 &&
      quartersToYears(count) === Math.trunc(count / 4)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (secondsToHours(count) === Math.trunc(count / 3_600) &&
      secondsToMilliseconds(count) === count * 1000 &&
      secondsToMinutes(count) === Math.trunc(count / 60) &&
      yearsToMonths(count) === count * 12 &&
      yearsToQuarters(count) === count * 4),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (milliseconds({ weeks: count, days: 1, hours: count, minutes: 2, seconds: count }) ===
      count * 608_401_000 + 86_520_000 &&
      add({ weeks: 1, days: 2, hours: 3, minutes: 4, seconds: 5 })(count).getTime() ===
        count + 788_645_000 &&
      sub({ weeks: 1, days: 2, hours: 3, minutes: 4, seconds: 5 })(count).getTime() ===
        count - 788_645_000 &&
      addHours(2)(count).getTime() === count + 7_200_000 &&
      subHours(2)(count).getTime() === count - 7_200_000),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (addMinutes(2)(count).getTime() === count + 120_000 &&
      subMinutes(2)(count).getTime() === count - 120_000 &&
      addSeconds(2)(count).getTime() === count + 2000 &&
      subSeconds(2)(count).getTime() === count - 2000 &&
      addMilliseconds(2)(count).getTime() === count + 2),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (subMilliseconds(2)(count).getTime() === count - 2 &&
      subWeeks(2)(count).getTime() === count - 14 * DAY &&
      addWeeks(2)(count).getTime() === count + 14 * DAY &&
      compareAsc(5)(count) === Math.sign(count - 5) &&
      compareDesc(5)(count) === Math.sign(5 - count)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (isAfter(5)(count) === count > 5 &&
      isBefore(5)(count) === count < 5 &&
      isEqual(5)(count) === (count === 5) &&
      isValid(count) &&
      isDate(toDate(undefined)(count)) &&
      constructFrom(count)(5).getTime() === count),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (toDate(undefined)(count).getTime() === count &&
      getTime(count) === count &&
      max([count, 5]).getTime() === (count > 5 ? count : 5) &&
      min([count, 5]).getTime() === (count < 5 ? count : 5) &&
      clamp({ start: 0, end: 9 })(count).getTime() === (count < 0 ? 0 : count > 9 ? 9 : count)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (closestIndexTo([0, 10])(count) === (count <= 5 ? 0 : 1) &&
      differenceInMilliseconds(5)(count) === count - 5 &&
      differenceInMinutes(5)(count) === Math.trunc((count - 5) / 60_000) &&
      differenceInHours(5)(count) === Math.trunc((count - 5) / 3_600_000) &&
      getUnixTime(count) === Math.trunc(count / 1000)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (isSameSecond(5)(count) === (count >= 0 && count < 1000) &&
      isSameMinute(5)(count) === (count >= 0 && count < 60_000) &&
      set({ hours: 1, minutes: 2, seconds: 3, milliseconds: 4 })(count).getTime() ===
        Math.floor(count / DAY) * DAY + 3_723_004 &&
      interval(count + 5)(count).end.getTime() === count + 5 &&
      getOverlappingDaysInIntervals({ start: count, end: count + 5 })({ start: 0, end: 10 }) ===
        (count < 10 && count > -5 ? 1 : 0)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (eachDayOfInterval({ start: count, end: count + 2 * DAY }).length === 3 &&
      eachDayOfInterval({ start: count, end: count + 2 * DAY })[1].getTime() ===
        (Math.floor(count / DAY) + 1) * DAY &&
      transpose(Date)(new Date(count)).getTime() === count),
);

TLA.forall(
  TLA.values(-25, -1, 0, 5, 100),
  (count: number) =>
    Math.abs(count) > 1_000 ||
    eachHourOfInterval({ start: count * HOUR, end: count * HOUR + 2 * HOUR })[1].getTime() ===
      count * HOUR + HOUR,
);

TLA.forall(
  TLA.values(-25, -1, 0, 5, 100),
  (count: number) =>
    Math.abs(count) > 100 ||
    eachMinuteOfInterval({
      start: count * MINUTE,
      end: count * MINUTE + 2 * MINUTE,
    })[1].getTime() ===
      count * MINUTE + MINUTE,
);
