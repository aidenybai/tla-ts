import {
  constructNow,
  endOfToday,
  endOfTomorrow,
  endOfYesterday,
  isFuture,
  isPast,
  isSameMonth,
  isSameQuarter,
  isSameYear,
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
  isYesterday,
  startOfToday,
  startOfTomorrow,
  startOfYesterday,
} from "date-fns";
import { TLA } from "tla";

type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
const DAY = 86_400_000;
const WEEK = 7 * DAY;
let clock = 0;
Date.now = () => clock;

const readAt = <Result>(now: number, read: () => Result) => {
  const before = clock;
  clock = now;
  const result = read();
  clock = before;
  return result;
};

const isNear = (time: number) => Math.abs(time) < 4_000_000_000;
const getDays = (time: number) => Math.floor(time / DAY);

TLA.forall(TLA.values(-86_400_001, -1, 0, 5, 400_000_000), (now: number) => {
  if (!isNear(now)) return true;
  return readAt(now, () => constructNow(0).getTime()) === now;
});

TLA.forall(TLA.values(-86_400_001, -1, 0, 5, 400_000_000), (now: number) => {
  if (!isNear(now)) return true;
  return (
    readAt(now, () => startOfToday().getTime()) === getDays(now) * DAY &&
    readAt(now, () => endOfToday().getTime()) === getDays(now) * DAY + DAY - 1
  );
});

TLA.forall(TLA.values(-86_400_001, -1, 0, 5, 400_000_000), (now: number) => {
  if (!isNear(now)) return true;
  return (
    readAt(now, () => startOfTomorrow().getTime()) === getDays(now) * DAY + DAY &&
    readAt(now, () => endOfTomorrow().getTime()) === getDays(now) * DAY + 2 * DAY - 1
  );
});

TLA.forall(TLA.values(-86_400_001, -1, 0, 5, 400_000_000), (now: number) => {
  if (!isNear(now)) return true;
  return (
    readAt(now, () => startOfYesterday().getTime()) === getDays(now) * DAY - DAY &&
    readAt(now, () => endOfYesterday().getTime()) === getDays(now) * DAY - 1
  );
});

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return (
      readAt(now, () => isFuture(time)) === time > now &&
      readAt(now, () => isPast(time)) === time < now
    );
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return readAt(now, () => isToday(time)) === (getDays(time) === getDays(now));
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return readAt(now, () => isTomorrow(time)) === (getDays(time) === getDays(now) + 1);
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return readAt(now, () => isYesterday(time)) === (getDays(time) === getDays(now) - 1);
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return (
      readAt(now, () => isThisSecond(time)) ===
      (Math.floor(time / 1_000) === Math.floor(now / 1_000))
    );
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return (
      readAt(now, () => isThisMinute(time)) ===
      (Math.floor(time / 60_000) === Math.floor(now / 60_000))
    );
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return (
      readAt(now, () => isThisHour(time)) ===
      (Math.floor(time / 3_600_000) === Math.floor(now / 3_600_000))
    );
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return (
      readAt(now, () => isThisWeek(time)) ===
      (Math.floor((time + 4 * DAY) / WEEK) === Math.floor((now + 4 * DAY) / WEEK))
    );
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return readAt(now, () => isThisMonth(time)) === isSameMonth(time, now);
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return readAt(now, () => isThisQuarter(time)) === isSameQuarter(time, now);
  },
);

TLA.forall(
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  TLA.values(-86_400_001, -1, 0, 5, 400_000_000),
  (now: number, time: number) => {
    if (!isNear(now) || !isNear(time)) return true;
    return readAt(now, () => isThisYear(time)) === isSameYear(time, now);
  },
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  TLA.values(-259_200_000, 0, 345_599_999),
  (day: Weekday, rest: number, time: number) => {
    if (rest < 0 || rest >= DAY || time < -3 * DAY || time >= 4 * DAY) return true;
    return readAt((day - 3) * DAY + rest, () => isThisISOWeek(time));
  },
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  TLA.values(-400_000_000, -259_200_001, 345_600_000, 400_000_000),
  (day: Weekday, rest: number, time: number) => {
    if (rest < 0 || rest >= DAY || !isNear(time)) return true;
    if (time >= -3 * DAY && time < 4 * DAY) return true;
    return !readAt((day - 3) * DAY + rest, () => isThisISOWeek(time));
  },
);
