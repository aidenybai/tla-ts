import {
  addISOWeekYearsWithOptions,
  differenceInBusinessDaysWithOptions,
  differenceInCalendarDaysWithOptions,
  differenceInCalendarISOWeekYearsWithOptions,
  differenceInISOWeekYearsWithOptions,
  eachMonthOfIntervalWithOptions,
  eachQuarterOfIntervalWithOptions,
  eachWeekendOfMonthWithOptions,
  eachWeekendOfYearWithOptions,
  eachYearOfIntervalWithOptions,
  getDayWithOptions,
  getISOWeekYearWithOptions,
  isSameISOWeekYearWithOptions,
  setISOWeekYearWithOptions,
  setWeekYearWithOptions,
  startOfISOWeekYearWithOptions,
  startOfMonthWithOptions,
  startOfQuarterWithOptions,
  startOfWeekYearWithOptions,
  startOfYearWithOptions,
  subISOWeekYearsWithOptions,
} from "date-fns/fp";
import { TLA } from "tla";

type Week = -2 | -1 | 0 | 1 | 2;

type Year = 2023 | 2024 | 2025;

type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const DAY = 86_400_000;

const Y2023 = Date.UTC(2023, 0, 1);

const MONDAY = Date.UTC(2023, 0, 2);

const isMoment = (day: number, rest: number) => day >= 0 && day < 365 && rest >= 0 && rest < DAY;

const options = { in: (value: Date | number | string) => new Date(value) };

TLA.forall(
  TLA.values(2023, 2024, 2025),
  TLA.values(0, 58, 59, 364),
  TLA.values(0, 86_399_999),
  (year: Year, day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = Date.UTC(year, 0, 1) + day * DAY + rest;
    return (
      setISOWeekYearWithOptions(options)(2024)(time).getTime() ===
      Date.UTC(2024, 0, 1) +
        differenceInCalendarDaysWithOptions(options)(startOfISOWeekYearWithOptions(options)(time))(
          time,
        ) *
          DAY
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
      setWeekYearWithOptions(options)(2024)(time).getTime() ===
      Date.UTC(2023, 11, 31) +
        differenceInCalendarDaysWithOptions(options)(startOfWeekYearWithOptions(options)(time))(
          time,
        ) *
          DAY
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
      addISOWeekYearsWithOptions(options)(1)(time).getTime() ===
      setISOWeekYearWithOptions(options)(getISOWeekYearWithOptions(options)(time) + 1)(
        time,
      ).getTime()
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
      subISOWeekYearsWithOptions(options)(1)(time).getTime() ===
      setISOWeekYearWithOptions(options)(getISOWeekYearWithOptions(options)(time) - 1)(
        time,
      ).getTime()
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
      differenceInCalendarISOWeekYearsWithOptions(options)(Y2023)(time) ===
      getISOWeekYearWithOptions(options)(time) - 2022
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
      differenceInISOWeekYearsWithOptions(options)(Y2023)(time) ===
      getISOWeekYearWithOptions(options)(time) -
        2022 -
        (time <
        addISOWeekYearsWithOptions(options)(getISOWeekYearWithOptions(options)(time) - 2022)(
          Y2023,
        ).getTime()
          ? 1
          : 0)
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
      isSameISOWeekYearWithOptions(options)(Date.UTC(2024, 5, 1))(time) ===
      (getISOWeekYearWithOptions(options)(time) === 2024)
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
      eachMonthOfIntervalWithOptions(options)({ start: time, end: time })[0].getTime() ===
      startOfMonthWithOptions(options)(time).getTime()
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
      eachQuarterOfIntervalWithOptions(options)({ start: time, end: time })[0].getTime() ===
      startOfQuarterWithOptions(options)(time).getTime()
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
      eachYearOfIntervalWithOptions(options)({ start: time, end: time })[0].getTime() ===
      startOfYearWithOptions(options)(time).getTime()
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
      eachWeekendOfMonthWithOptions(options)(time)[0].getTime() ===
      startOfMonthWithOptions(options)(time).getTime() +
        (getDayWithOptions(options)(startOfMonthWithOptions(options)(time)) === 0
          ? 0
          : 6 - getDayWithOptions(options)(startOfMonthWithOptions(options)(time))) *
          DAY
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
      eachWeekendOfYearWithOptions(options)(time).length >= 104 &&
      eachWeekendOfYearWithOptions(options)(time).length <= 106
    );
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
      differenceInBusinessDaysWithOptions(options)(MONDAY)(time) ===
      (week >= 0 ? week * 5 + Math.min(day, 5) : week * 5 + 4 - Math.max(4 - day, 0))
    );
  },
);
