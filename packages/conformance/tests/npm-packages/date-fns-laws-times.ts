import {
  addDays,
  addWeeks,
  areIntervalsOverlapping,
  closestTo,
  differenceInCalendarDays,
  differenceInCalendarISOWeeks,
  differenceInCalendarWeeks,
  differenceInSeconds,
  endOfDay,
  endOfHour,
  endOfMinute,
  endOfSecond,
  endOfWeek,
  fromUnixTime,
  getHours,
  getMilliseconds,
  getMinutes,
  getSeconds,
  isSameDay,
  isSameHour,
  isSameWeek,
  isWithinInterval,
  setHours,
  setMilliseconds,
  setMinutes,
  setSeconds,
  startOfDay,
  startOfHour,
  startOfMinute,
  startOfSecond,
  startOfWeek,
  subDays,
} from "date-fns";
import { TLA } from "tla";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const floorTo = (value: number, size: number) => Math.floor(value / size) * size;
const modulo = (value: number, size: number) => value - floorTo(value, size);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (setHours(count, 5).getTime() === count + (5 - getHours(count)) * 3_600_000 &&
      setMinutes(count, 5).getTime() === count + (5 - getMinutes(count)) * 60_000 &&
      setSeconds(count, 5).getTime() === count + (5 - getSeconds(count)) * 1000),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    setMilliseconds(count, 5).getTime() === count + 5 - getMilliseconds(count),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (startOfSecond(count).getTime() === floorTo(count, 1000) &&
      startOfMinute(count).getTime() === floorTo(count, 60_000) &&
      startOfHour(count).getTime() === floorTo(count, 3_600_000)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (startOfDay(count).getTime() === floorTo(count, DAY) &&
      endOfSecond(count).getTime() === floorTo(count, 1000) + 999 &&
      endOfMinute(count).getTime() === floorTo(count, 60_000) + 59_999),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (endOfHour(count).getTime() === floorTo(count, 3_600_000) + 3_599_999 &&
      endOfDay(count).getTime() === floorTo(count, DAY) + DAY - 1 &&
      getMilliseconds(count) === modulo(count, 1000)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (getSeconds(count) === Math.floor(modulo(count, 60_000) / 1000) &&
      getMinutes(count) === Math.floor(modulo(count, 3_600_000) / 60_000) &&
      getHours(count) === Math.floor(modulo(count, DAY) / 3_600_000)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (startOfWeek(count).getTime() === floorTo(count + 4 * DAY, WEEK) - 4 * DAY &&
      endOfWeek(count).getTime() === floorTo(count + 4 * DAY, WEEK) - 4 * DAY + 7 * DAY - 1 &&
      addDays(count, 3).getTime() === count + 3 * DAY),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (addWeeks(count, 3).getTime() === count + 21 * DAY &&
      subDays(count, 3).getTime() === count - 3 * DAY &&
      isSameDay(count, 5) === (count >= 0 && count < DAY)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (isSameHour(count, 5) === (count >= 0 && count < 3_600_000) &&
      isSameWeek(count, 0) === (count >= -4 * DAY && count < 3 * DAY) &&
      isWithinInterval(count, { start: 0, end: 9 }) === (count >= 0 && count <= 9)),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (areIntervalsOverlapping({ start: 0, end: 9 }, { start: count, end: count + 5 }) ===
      (count < 9 && count > -5) &&
      closestTo(count, [0, 10])?.getTime() === (count <= 5 ? 0 : 10) &&
      fromUnixTime(count).getTime() === count * 1000),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    (differenceInSeconds(count, 5) === Math.trunc((count - 5) / 1000) &&
      differenceInCalendarDays(count, 5) === Math.floor(count / DAY) &&
      differenceInCalendarWeeks(count, 0) === Math.floor((count + 4 * DAY) / (7 * DAY))),
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 1_000, 400_000_000),
  (count: number) =>
    Math.abs(count) >= 4_000_000_000 ||
    differenceInCalendarISOWeeks(count, 0) === Math.floor((count + 3 * DAY) / (7 * DAY)),
);
