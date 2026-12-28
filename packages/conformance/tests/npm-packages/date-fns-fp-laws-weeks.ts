import {
  addBusinessDays,
  eachWeekendOfInterval,
  eachWeekOfInterval,
  endOfISOWeek,
  getDay,
  getISODay,
  getISOWeek,
  isFriday,
  isMonday,
  isSameISOWeek,
  isSaturday,
  isSunday,
  isThursday,
  isTuesday,
  isWednesday,
  isWeekend,
  lastDayOfISOWeek,
  lastDayOfWeek,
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
  setDay,
  setISODay,
  startOfISOWeek,
  startOfISOWeekYear,
  subBusinessDays,
} from "date-fns/fp";
import { TLA } from "tla";

type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const DAY = 86_400_000;

const MONDAY = Date.UTC(2023, 0, 2);

const getNextDays = (from: number, day: number) => {
  const days = day - from;
  return days <= 0 ? days + 7 : days;
};

const getPreviousDays = (from: number, day: number) => {
  const days = from - day;
  return days <= 0 ? days + 7 : days;
};

const isMoment = (week: number, rest: number) => Math.abs(week) < 100 && rest >= 0 && rest < DAY;

const getDateOf = (week: number, day: Weekday, rest: number) =>
  new Date((week * 7 + day - 4) * DAY + rest);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    return getDay(date) === day && isWeekend(date) === (day === 0 || day === 6);
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return (
      isMonday(date) === (day === 1) &&
      startOfISOWeek(date).getTime() === time - rest - ((day + 6) % 7) * DAY
    );
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return (
      lastDayOfISOWeek(date).getTime() === time - rest + (6 - ((day + 6) % 7)) * DAY &&
      setDay(2)(date).getTime() === time + (2 - day) * DAY
    );
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return (
      setISODay(2)(date).getTime() === time + (2 - getISODay(date)) * DAY &&
      isSunday(date) === (day === 0)
    );
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    return isTuesday(date) === (day === 2) && isWednesday(date) === (day === 3);
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    return isThursday(date) === (day === 4) && isFriday(date) === (day === 5);
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return (
      isSaturday(date) === (day === 6) &&
      nextDay(1)(date).getTime() === time + getNextDays(day, 1) * DAY
    );
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return (
      previousDay(1)(date).getTime() === time - getPreviousDays(day, 1) * DAY &&
      isSameISOWeek(0)(date) === (startOfISOWeek(date).getTime() === -3 * DAY)
    );
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return endOfISOWeek(date).getTime() === time - rest + (7 - ((day + 6) % 7)) * DAY - 1;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return lastDayOfWeek(date).getTime() === time - rest + (6 - day) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return nextMonday(date).getTime() === time + getNextDays(day, 1) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return nextTuesday(date).getTime() === time + getNextDays(day, 2) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return nextWednesday(date).getTime() === time + getNextDays(day, 3) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return nextThursday(date).getTime() === time + getNextDays(day, 4) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return nextFriday(date).getTime() === time + getNextDays(day, 5) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return nextSaturday(date).getTime() === time + getNextDays(day, 6) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return nextSunday(date).getTime() === time + getNextDays(day, 0) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return previousMonday(date).getTime() === time - getPreviousDays(day, 1) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return previousTuesday(date).getTime() === time - getPreviousDays(day, 2) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return previousWednesday(date).getTime() === time - getPreviousDays(day, 3) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return previousThursday(date).getTime() === time - getPreviousDays(day, 4) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return previousFriday(date).getTime() === time - getPreviousDays(day, 5) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return previousSaturday(date).getTime() === time - getPreviousDays(day, 6) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return previousSunday(date).getTime() === time - getPreviousDays(day, 0) * DAY;
  },
);

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    return getISODay(date) === (day === 0 ? 7 : day);
  },
);

TLA.forall(
  TLA.values(-3, 0, 4),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (Math.abs(week) > 4 || !isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return (
      eachWeekOfInterval({ start: date, end: time + 7 * DAY })[1].getTime() ===
      time - rest + (7 - day) * DAY
    );
  },
);

TLA.forall(
  TLA.values(-3, 0, 4),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (Math.abs(week) > 4 || !isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return addBusinessDays(1)(date).getTime() === time + (day === 5 ? 3 : day === 6 ? 2 : 1) * DAY;
  },
);

TLA.forall(
  TLA.values(-3, 0, 4),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (Math.abs(week) > 4 || !isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return subBusinessDays(1)(date).getTime() === time - (day === 1 ? 3 : day === 0 ? 2 : 1) * DAY;
  },
);

TLA.forall(
  TLA.values(-3, 0, 4),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (Math.abs(week) > 4 || !isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    const time = date.getTime();
    return eachWeekendOfInterval({ start: time - rest, end: time - rest + 6 * DAY }).length === 2;
  },
);

TLA.forall(
  TLA.values(0, 51, 52, 104, 155),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (week < 0 || week >= 156 || rest < 0 || rest >= DAY) return true;
    const time = MONDAY + (week * 7 + day) * DAY + rest;
    return getISOWeek(time) === (week % 52) + 1;
  },
);

TLA.forall(
  TLA.values(0, 51, 52, 104, 155),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (week < 0 || week >= 156 || rest < 0 || rest >= DAY) return true;
    const time = MONDAY + (week * 7 + day) * DAY + rest;
    return (
      (getISOWeek(time) - 1) * 7 * DAY ===
      startOfISOWeek(time).getTime() - startOfISOWeekYear(time).getTime()
    );
  },
);
