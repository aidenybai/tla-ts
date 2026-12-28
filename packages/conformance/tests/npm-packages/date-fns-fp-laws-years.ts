import {
  addISOWeekYears,
  differenceInBusinessDays,
  differenceInCalendarDays,
  differenceInCalendarISOWeekYears,
  differenceInISOWeekYears,
  eachMonthOfInterval,
  eachQuarterOfInterval,
  eachWeekendOfMonth,
  eachWeekendOfYear,
  eachYearOfInterval,
  getDay,
  getISOWeekYear,
  isExists,
  isSameISOWeekYear,
  setISOWeekYear,
  setWeekYear,
  startOfISOWeekYear,
  startOfMonth,
  startOfQuarter,
  startOfWeekYear,
  startOfYear,
  subISOWeekYears,
} from "date-fns/fp";
import { TLA } from "tla";

type Week = -2 | -1 | 0 | 1 | 2;

type Year = 2023 | 2024 | 2025;

type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const DAY = 86_400_000;

const Y2023 = Date.UTC(2023, 0, 1);

const MONDAY = Date.UTC(2023, 0, 2);

const isMoment = (day: number, rest: number) => day >= 0 && day < 365 && rest >= 0 && rest < DAY;

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      setISOWeekYear(2024)(time).getTime() ===
      Date.UTC(2024, 0, 1) + differenceInCalendarDays(startOfISOWeekYear(time))(time) * DAY
    );
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      setWeekYear(2024)(time).getTime() ===
      Date.UTC(2023, 11, 31) + differenceInCalendarDays(startOfWeekYear(time))(time) * DAY
    );
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      addISOWeekYears(1)(time).getTime() ===
      setISOWeekYear(getISOWeekYear(time) + 1)(time).getTime()
    );
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      subISOWeekYears(1)(time).getTime() ===
      setISOWeekYear(getISOWeekYear(time) - 1)(time).getTime()
    );
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return differenceInCalendarISOWeekYears(Y2023)(time) === getISOWeekYear(time) - 2022;
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      differenceInISOWeekYears(Y2023)(time) ===
      getISOWeekYear(time) -
        2022 -
        (time < addISOWeekYears(getISOWeekYear(time) - 2022)(Y2023).getTime() ? 1 : 0)
    );
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return isSameISOWeekYear(Date.UTC(2024, 5, 1))(time) === (getISOWeekYear(time) === 2024);
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      eachMonthOfInterval({ start: time, end: time })[0].getTime() === startOfMonth(time).getTime()
    );
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      eachQuarterOfInterval({ start: time, end: time })[0].getTime() ===
      startOfQuarter(time).getTime()
    );
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      eachYearOfInterval({ start: time, end: time })[0].getTime() === startOfYear(time).getTime()
    );
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      eachWeekendOfMonth(time)[0].getTime() ===
      startOfMonth(time).getTime() +
        (getDay(startOfMonth(time)) === 0 ? 0 : 6 - getDay(startOfMonth(time))) * DAY
    );
  },
);

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return eachWeekendOfYear(time).length >= 104 && eachWeekendOfYear(time).length <= 106;
  },
);

TLA.forall(
  TLA.values(-2, -1, 0, 1, 2),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (week: Week, day: Weekday, rest: number) => {
    if (!isMoment(0, rest)) return true;
    const time = MONDAY + (week * 7 + day) * DAY + rest;
    return (
      differenceInBusinessDays(MONDAY)(time) ===
      (week >= 0 ? week * 5 + Math.min(day, 5) : week * 5 + 4 - Math.max(4 - day, 0))
    );
  },
);

TLA.forall(TLA.values(-1, 0, 1, 28, 29, 32), (day: number) => {
  if (Math.abs(day) > 40) return true;
  return (
    isExists(day)(1)(2023) === (day >= 1 && day <= 28) &&
    isExists(day)(1)(2024) === (day >= 1 && day <= 29)
  );
});
