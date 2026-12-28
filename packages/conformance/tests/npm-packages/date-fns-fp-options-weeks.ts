import {
  addBusinessDaysWithOptions,
  eachWeekendOfIntervalWithOptions,
  eachWeekOfIntervalWithOptions,
  endOfISOWeekWithOptions,
  getDayWithOptions,
  getISODayWithOptions,
  getISOWeekWithOptions,
  isFridayWithOptions,
  isMondayWithOptions,
  isSameISOWeekWithOptions,
  isSaturdayWithOptions,
  isSundayWithOptions,
  isThursdayWithOptions,
  isTuesdayWithOptions,
  isWednesdayWithOptions,
  isWeekendWithOptions,
  lastDayOfISOWeekWithOptions,
  lastDayOfWeekWithOptions,
  nextDayWithOptions,
  nextFridayWithOptions,
  nextMondayWithOptions,
  nextSaturdayWithOptions,
  nextSundayWithOptions,
  nextThursdayWithOptions,
  nextTuesdayWithOptions,
  nextWednesdayWithOptions,
  previousDayWithOptions,
  previousFridayWithOptions,
  previousMondayWithOptions,
  previousSaturdayWithOptions,
  previousSundayWithOptions,
  previousThursdayWithOptions,
  previousTuesdayWithOptions,
  previousWednesdayWithOptions,
  setDayWithOptions,
  setISODayWithOptions,
  startOfISOWeekWithOptions,
  startOfISOWeekYearWithOptions,
  subBusinessDaysWithOptions,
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

const options = { in: (value: Date | number | string) => new Date(value) };

TLA.forall(
  TLA.values(-60, -1, 0, 5),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (!isMoment(week, rest)) return true;
    const date = getDateOf(week, day, rest);
    return (
      getDayWithOptions(options)(date) === day &&
      isWeekendWithOptions(options)(date) === (day === 0 || day === 6)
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
      isMondayWithOptions(options)(date) === (day === 1) &&
      startOfISOWeekWithOptions(options)(date).getTime() === time - rest - ((day + 6) % 7) * DAY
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
      lastDayOfISOWeekWithOptions(options)(date).getTime() ===
        time - rest + (6 - ((day + 6) % 7)) * DAY &&
      setDayWithOptions(options)(2)(date).getTime() === time + (2 - day) * DAY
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
      setISODayWithOptions(options)(2)(date).getTime() ===
        time + (2 - getISODayWithOptions(options)(date)) * DAY &&
      isSundayWithOptions(options)(date) === (day === 0)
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
    return (
      isTuesdayWithOptions(options)(date) === (day === 2) &&
      isWednesdayWithOptions(options)(date) === (day === 3)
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
    return (
      isThursdayWithOptions(options)(date) === (day === 4) &&
      isFridayWithOptions(options)(date) === (day === 5)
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
      isSaturdayWithOptions(options)(date) === (day === 6) &&
      nextDayWithOptions(options)(1)(date).getTime() === time + getNextDays(day, 1) * DAY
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
      previousDayWithOptions(options)(1)(date).getTime() === time - getPreviousDays(day, 1) * DAY &&
      isSameISOWeekWithOptions(options)(0)(date) ===
        (startOfISOWeekWithOptions(options)(date).getTime() === -3 * DAY)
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
      endOfISOWeekWithOptions(options)(date).getTime() ===
      time - rest + (7 - ((day + 6) % 7)) * DAY - 1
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
    return lastDayOfWeekWithOptions(options)(date).getTime() === time - rest + (6 - day) * DAY;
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
    return nextMondayWithOptions(options)(date).getTime() === time + getNextDays(day, 1) * DAY;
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
    return nextTuesdayWithOptions(options)(date).getTime() === time + getNextDays(day, 2) * DAY;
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
    return nextWednesdayWithOptions(options)(date).getTime() === time + getNextDays(day, 3) * DAY;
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
    return nextThursdayWithOptions(options)(date).getTime() === time + getNextDays(day, 4) * DAY;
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
    return nextFridayWithOptions(options)(date).getTime() === time + getNextDays(day, 5) * DAY;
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
    return nextSaturdayWithOptions(options)(date).getTime() === time + getNextDays(day, 6) * DAY;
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
    return nextSundayWithOptions(options)(date).getTime() === time + getNextDays(day, 0) * DAY;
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
      previousMondayWithOptions(options)(date).getTime() === time - getPreviousDays(day, 1) * DAY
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
      previousTuesdayWithOptions(options)(date).getTime() === time - getPreviousDays(day, 2) * DAY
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
      previousWednesdayWithOptions(options)(date).getTime() === time - getPreviousDays(day, 3) * DAY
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
      previousThursdayWithOptions(options)(date).getTime() === time - getPreviousDays(day, 4) * DAY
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
      previousFridayWithOptions(options)(date).getTime() === time - getPreviousDays(day, 5) * DAY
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
      previousSaturdayWithOptions(options)(date).getTime() === time - getPreviousDays(day, 6) * DAY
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
      previousSundayWithOptions(options)(date).getTime() === time - getPreviousDays(day, 0) * DAY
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
    return (
      eachWeekOfIntervalWithOptions(options)({ start: date, end: time + 7 * DAY })[1].getTime() ===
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
    return (
      addBusinessDaysWithOptions(options)(1)(date).getTime() ===
      time + (day === 5 ? 3 : day === 6 ? 2 : 1) * DAY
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
    return (
      subBusinessDaysWithOptions(options)(1)(date).getTime() ===
      time - (day === 1 ? 3 : day === 0 ? 2 : 1) * DAY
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
    return (
      eachWeekendOfIntervalWithOptions(options)({ start: time - rest, end: time - rest + 6 * DAY })
        .length === 2
    );
  },
);

TLA.forall(
  TLA.values(0, 51, 52, 104, 155),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: number, day: Weekday, rest: number) => {
    if (week < 0 || week >= 156 || rest < 0 || rest >= DAY) return true;
    const time = MONDAY + (week * 7 + day) * DAY + rest;
    return getISOWeekWithOptions(options)(time) === (week % 52) + 1;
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
      (getISOWeekWithOptions(options)(time) - 1) * 7 * DAY ===
      startOfISOWeekWithOptions(options)(time).getTime() -
        startOfISOWeekYearWithOptions(options)(time).getTime()
    );
  },
);
