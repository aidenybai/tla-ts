import {
  addHoursWithOptions,
  addMillisecondsWithOptions,
  addMinutesWithOptions,
  addSecondsWithOptions,
  addWeeksWithOptions,
  addWithOptions,
  clampWithOptions,
  closestIndexTo,
  compareAsc,
  compareDesc,
  differenceInHoursWithOptions,
  differenceInMilliseconds,
  differenceInMinutesWithOptions,
  eachDayOfIntervalWithOptions,
  eachHourOfIntervalWithOptions,
  eachMinuteOfIntervalWithOptions,
  getOverlappingDaysInIntervals,
  getTime,
  getUnixTime,
  intervalWithOptions,
  isSameMinute,
  isSameSecond,
  maxWithOptions,
  milliseconds,
  minWithOptions,
  setWithOptions,
  subHoursWithOptions,
  subMillisecondsWithOptions,
  subMinutesWithOptions,
  subSecondsWithOptions,
  subWeeksWithOptions,
  subWithOptions,
  toDate,
  transpose,
} from "date-fns/fp";
import { TLA } from "tla";

const DAY = 86_400_000;

const HOUR = 3_600_000;

const MINUTE = 60_000;

const options = { in: (value: Date | number | string) => new Date(value) };

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (milliseconds({ weeks: count, days: 1, hours: count, minutes: 2, seconds: count }) ===
      count * 608_401_000 + 86_520_000 &&
      addWithOptions(options)({ weeks: 1, days: 2, hours: 3, minutes: 4, seconds: 5 })(
        count,
      ).getTime() ===
        count + 788_645_000 &&
      subWithOptions(options)({ weeks: 1, days: 2, hours: 3, minutes: 4, seconds: 5 })(
        count,
      ).getTime() ===
        count - 788_645_000 &&
      addHoursWithOptions(options)(2)(count).getTime() === count + 7_200_000 &&
      subHoursWithOptions(options)(2)(count).getTime() === count - 7_200_000),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (addMinutesWithOptions(options)(2)(count).getTime() === count + 120_000 &&
      subMinutesWithOptions(options)(2)(count).getTime() === count - 120_000 &&
      addSecondsWithOptions(options)(2)(count).getTime() === count + 2000 &&
      subSecondsWithOptions(options)(2)(count).getTime() === count - 2000 &&
      addMillisecondsWithOptions(options)(2)(count).getTime() === count + 2),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (subMillisecondsWithOptions(options)(2)(count).getTime() === count - 2 &&
      subWeeksWithOptions(options)(2)(count).getTime() === count - 14 * DAY &&
      addWeeksWithOptions(options)(2)(count).getTime() === count + 14 * DAY &&
      compareAsc(5)(count) === Math.sign(count - 5) &&
      compareDesc(5)(count) === Math.sign(5 - count)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (toDate(undefined)(count).getTime() === count &&
      getTime(count) === count &&
      maxWithOptions(options)([count, 5]).getTime() === (count > 5 ? count : 5) &&
      minWithOptions(options)([count, 5]).getTime() === (count < 5 ? count : 5) &&
      clampWithOptions(options)({ start: 0, end: 9 })(count).getTime() ===
        (count < 0 ? 0 : count > 9 ? 9 : count)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (closestIndexTo([0, 10])(count) === (count <= 5 ? 0 : 1) &&
      differenceInMilliseconds(5)(count) === count - 5 &&
      differenceInMinutesWithOptions({ roundingMethod: "trunc" })(5)(count) ===
        Math.trunc((count - 5) / 60_000) &&
      differenceInHoursWithOptions(options)(5)(count) === Math.trunc((count - 5) / 3_600_000) &&
      getUnixTime(count) === Math.trunc(count / 1000)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (isSameSecond(5)(count) === (count >= 0 && count < 1000) &&
      isSameMinute(5)(count) === (count >= 0 && count < 60_000) &&
      setWithOptions(options)({ hours: 1, minutes: 2, seconds: 3, milliseconds: 4 })(
        count,
      ).getTime() ===
        Math.floor(count / DAY) * DAY + 3_723_004 &&
      intervalWithOptions(options)(count + 5)(count).end.getTime() === count + 5 &&
      getOverlappingDaysInIntervals({ start: count, end: count + 5 })({ start: 0, end: 10 }) ===
        (count < 10 && count > -5 ? 1 : 0)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (eachDayOfIntervalWithOptions(options)({ start: count, end: count + 2 * DAY }).length === 3 &&
      eachDayOfIntervalWithOptions(options)({ start: count, end: count + 2 * DAY })[1].getTime() ===
        (Math.floor(count / DAY) + 1) * DAY &&
      transpose(Date)(new Date(count)).getTime() === count),
);

TLA.forall(
  TLA.values(-25, -1, 0, 5, 100),
  (count: number) =>
    Math.abs(count) > 1_000 ||
    eachHourOfIntervalWithOptions(options)({
      start: count * HOUR,
      end: count * HOUR + 2 * HOUR,
    })[1].getTime() ===
      count * HOUR + HOUR,
);

TLA.forall(
  TLA.values(-25, -1, 0, 5, 100),
  (count: number) =>
    Math.abs(count) > 100 ||
    eachMinuteOfIntervalWithOptions(options)({
      start: count * MINUTE,
      end: count * MINUTE + 2 * MINUTE,
    })[1].getTime() ===
      count * MINUTE + MINUTE,
);
