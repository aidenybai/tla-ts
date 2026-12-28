import {
  addDaysWithOptions,
  addWeeksWithOptions,
  areIntervalsOverlappingWithOptions,
  closestToWithOptions,
  differenceInCalendarDaysWithOptions,
  differenceInCalendarISOWeeksWithOptions,
  differenceInCalendarWeeksWithOptions,
  differenceInSecondsWithOptions,
  endOfDayWithOptions,
  endOfHourWithOptions,
  endOfMinuteWithOptions,
  endOfSecondWithOptions,
  endOfWeekWithOptions,
  fromUnixTimeWithOptions,
  getHoursWithOptions,
  getMilliseconds,
  getMinutesWithOptions,
  getSeconds,
  isSameDayWithOptions,
  isSameHourWithOptions,
  isSameWeekWithOptions,
  isWithinIntervalWithOptions,
  setHoursWithOptions,
  setMillisecondsWithOptions,
  setMinutesWithOptions,
  setSecondsWithOptions,
  startOfDayWithOptions,
  startOfHourWithOptions,
  startOfMinuteWithOptions,
  startOfSecondWithOptions,
  startOfWeekWithOptions,
  subDaysWithOptions,
} from "date-fns/fp";
import { TLA } from "tla";

const DAY = 86_400_000;

const WEEK = 7 * DAY;

const floorTo = (value: number, size: number) => Math.floor(value / size) * size;

const modulo = (value: number, size: number) => value - floorTo(value, size);

const options = { in: (value: Date | number | string) => new Date(value) };

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (setHoursWithOptions(options)(5)(count).getTime() ===
      count + (5 - getHoursWithOptions(options)(count)) * 3_600_000 &&
      setMinutesWithOptions(options)(5)(count).getTime() ===
        count + (5 - getMinutesWithOptions(options)(count)) * 60_000 &&
      setSecondsWithOptions(options)(5)(count).getTime() ===
        count + (5 - getSeconds(count)) * 1000),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    setMillisecondsWithOptions(options)(5)(count).getTime() === count + 5 - getMilliseconds(count),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (startOfSecondWithOptions(options)(count).getTime() === floorTo(count, 1000) &&
      startOfMinuteWithOptions(options)(count).getTime() === floorTo(count, 60_000) &&
      startOfHourWithOptions(options)(count).getTime() === floorTo(count, 3_600_000)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (startOfDayWithOptions(options)(count).getTime() === floorTo(count, DAY) &&
      endOfSecondWithOptions(options)(count).getTime() === floorTo(count, 1000) + 999 &&
      endOfMinuteWithOptions(options)(count).getTime() === floorTo(count, 60_000) + 59_999),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (endOfHourWithOptions(options)(count).getTime() === floorTo(count, 3_600_000) + 3_599_999 &&
      endOfDayWithOptions(options)(count).getTime() === floorTo(count, DAY) + DAY - 1 &&
      getMilliseconds(count) === modulo(count, 1000)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (startOfWeekWithOptions(options)(count).getTime() ===
      floorTo(count + 4 * DAY, WEEK) - 4 * DAY &&
      endOfWeekWithOptions(options)(count).getTime() ===
        floorTo(count + 4 * DAY, WEEK) - 4 * DAY + 7 * DAY - 1 &&
      addDaysWithOptions(options)(3)(count).getTime() === count + 3 * DAY),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (addWeeksWithOptions(options)(3)(count).getTime() === count + 21 * DAY &&
      subDaysWithOptions(options)(3)(count).getTime() === count - 3 * DAY &&
      isSameDayWithOptions(options)(5)(count) === (count >= 0 && count < DAY)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (isSameHourWithOptions(options)(5)(count) === (count >= 0 && count < 3_600_000) &&
      isSameWeekWithOptions(options)(0)(count) === (count >= -4 * DAY && count < 3 * DAY) &&
      isWithinIntervalWithOptions(options)({ start: 0, end: 9 })(count) ===
        (count >= 0 && count <= 9)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (areIntervalsOverlappingWithOptions(options)({ start: count, end: count + 5 })({
      start: 0,
      end: 9,
    }) === (count < 9 && count > -5) &&
      closestToWithOptions(options)([0, 10])(count)?.getTime() === (count <= 5 ? 0 : 10) &&
      fromUnixTimeWithOptions(options)(count).getTime() === count * 1000),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (differenceInSecondsWithOptions({ roundingMethod: "trunc" })(5)(count) ===
      Math.trunc((count - 5) / 1000) &&
      differenceInCalendarDaysWithOptions(options)(5)(count) === Math.floor(count / DAY) &&
      differenceInCalendarWeeksWithOptions(options)(0)(count) ===
        Math.floor((count + 4 * DAY) / (7 * DAY))),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    differenceInCalendarISOWeeksWithOptions(options)(0)(count) ===
      Math.floor((count + 3 * DAY) / (7 * DAY)),
);
