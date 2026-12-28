import {
  addMonths,
  addQuarters,
  addYears,
  differenceInCalendarMonths,
  differenceInCalendarQuarters,
  differenceInCalendarYears,
  differenceInDays,
  differenceInMonths,
  differenceInQuarters,
  differenceInWeeks,
  differenceInYears,
  endOfDecade,
  endOfISOWeekYear,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  getDate,
  getDay,
  getDayOfYear,
  getDaysInMonth,
  getDaysInYear,
  getDecade,
  getISOWeek,
  getISOWeeksInYear,
  getISOWeekYear,
  getMonth,
  getQuarter,
  getWeek,
  getWeekOfMonth,
  getWeeksInMonth,
  getWeekYear,
  getYear,
  isFirstDayOfMonth,
  isLastDayOfMonth,
  isLeapYear,
  isSameMonth,
  isSameQuarter,
  isSameYear,
  lastDayOfDecade,
  lastDayOfISOWeekYear,
  lastDayOfMonth,
  lastDayOfQuarter,
  lastDayOfYear,
  setDate,
  setDayOfYear,
  setISOWeek,
  setMonth,
  setQuarter,
  setWeek,
  setYear,
  startOfDecade,
  startOfISOWeek,
  startOfISOWeekYear,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfWeekYear,
  startOfYear,
  subMonths,
  subQuarters,
  subYears,
} from "date-fns/fp";
import { TLA } from "tla";

const DAY = 86_400_000;

const floorTo = (value: number, size: number) => Math.floor(value / size) * size;

const modulo = (value: number, size: number) => value - floorTo(value, size);

const Y2023 = Date.UTC(2023, 0, 1);

const Y2024 = Date.UTC(2024, 0, 1);

const Y2025 = Date.UTC(2025, 0, 1);

const isMoment = (day: number, rest: number) => day >= 0 && day < 1096 && rest >= 0 && rest < DAY;

const getTimeOf = (day: number, rest: number) => Y2023 + day * DAY + rest;

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      startOfQuarter(time).getTime() ===
        Date.UTC(getYear(time), getMonth(time) - (getMonth(time) % 3), 1) &&
      endOfQuarter(time).getTime() ===
        Date.UTC(getYear(time), getMonth(time) - (getMonth(time) % 3) + 3, 1) - 1 &&
      lastDayOfQuarter(time).getTime() ===
        Date.UTC(getYear(time), getMonth(time) - (getMonth(time) % 3) + 3, 0)
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      startOfYear(time).getTime() === Date.UTC(getYear(time), 0, 1) &&
      endOfYear(time).getTime() === Date.UTC(getYear(time) + 1, 0, 1) - 1 &&
      lastDayOfYear(time).getTime() === Date.UTC(getYear(time) + 1, 0, 0)
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      startOfDecade(time).getTime() === Date.UTC(2020, 0, 1) &&
      endOfDecade(time).getTime() === Date.UTC(2030, 0, 1) - 1 &&
      lastDayOfDecade(time).getTime() === Date.UTC(2029, 11, 31)
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      getDecade(time) === 2020 &&
      getYear(time) === (time < Y2024 ? 2023 : time < Y2025 ? 2024 : 2025) &&
      getQuarter(time) === Math.floor(getMonth(time) / 3) + 1
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      getDate(time) === Math.floor((time - Date.UTC(getYear(time), getMonth(time), 1)) / DAY) + 1 &&
      getDayOfYear(time) === Math.floor((time - Date.UTC(getYear(time), 0, 1)) / DAY) + 1 &&
      getDaysInMonth(time) === new Date(Date.UTC(getYear(time), getMonth(time) + 1, 0)).getUTCDate()
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      getDaysInYear(time) === (getYear(time) === 2024 ? 366 : 365) &&
      isLeapYear(time) === (getYear(time) === 2024) &&
      isFirstDayOfMonth(time) === (getDate(time) === 1)
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      isLastDayOfMonth(time) === (getDate(time) === getDaysInMonth(time)) &&
      setDate(5)(time).getTime() === time + (5 - getDate(time)) * DAY &&
      setDayOfYear(5)(time).getTime() === time + (5 - getDayOfYear(time)) * DAY
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      setYear(2023)(time).getTime() ===
        Date.UTC(2023, getMonth(time), getDate(time)) + modulo(time, DAY) &&
      subMonths(1)(time).getMonth() === (getMonth(time) + 11) % 12 &&
      subQuarters(1)(time).getTime() === subMonths(3)(time).getTime()
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      subYears(1)(time).getTime() === subMonths(12)(time).getTime() &&
      differenceInCalendarMonths(Y2023)(time) === (getYear(time) - 2023) * 12 + getMonth(time) &&
      differenceInCalendarQuarters(Y2023)(time) ===
        (getYear(time) - 2023) * 4 + getQuarter(time) - 1
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      differenceInCalendarYears(Y2023)(time) === getYear(time) - 2023 &&
      differenceInMonths(Y2023)(time) === differenceInCalendarMonths(Y2023)(time) &&
      differenceInYears(Y2023)(time) === getYear(time) - 2023
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      isSameMonth(Y2024)(time) === (getYear(time) === 2024 && getMonth(time) === 0) &&
      isSameQuarter(Y2024)(time) === (getYear(time) === 2024 && getQuarter(time) === 1) &&
      isSameYear(Y2024)(time) === (getYear(time) === 2024)
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      startOfISOWeekYear(time).getTime() ===
        startOfISOWeek(Date.UTC(getISOWeekYear(time), 0, 4)).getTime() &&
      endOfISOWeekYear(time).getTime() ===
        startOfISOWeek(Date.UTC(getISOWeekYear(time) + 1, 0, 4)).getTime() - 1 &&
      lastDayOfISOWeekYear(time).getTime() === endOfISOWeekYear(time).getTime() - DAY + 1
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      getWeekYear(time) === getYear(startOfWeek(time).getTime() + 6 * DAY) &&
      startOfWeekYear(time).getTime() === startOfWeek(Date.UTC(getWeekYear(time), 0, 1)).getTime()
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return startOfMonth(time).getTime() === Date.UTC(getYear(time), getMonth(time), 1);
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return endOfMonth(time).getTime() === Date.UTC(getYear(time), getMonth(time) + 1, 1) - 1;
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return lastDayOfMonth(time).getTime() === Date.UTC(getYear(time), getMonth(time) + 1, 0);
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return addMonths(1)(time).getMonth() === (getMonth(time) + 1) % 12;
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      addMonths(1)(time).getDate() === Math.min(getDate(time), getDaysInMonth(addMonths(1)(time)))
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return addQuarters(1)(time).getTime() === addMonths(3)(time).getTime();
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return addYears(1)(time).getTime() === addMonths(12)(time).getTime();
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return getISOWeeksInYear(time) === (time < Date.UTC(2025, 11, 29) ? 52 : 53);
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (getWeek(time) - 1) * 7 * DAY <= time - startOfWeekYear(time).getTime();
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return time - startOfWeekYear(time).getTime() < getWeek(time) * 7 * DAY;
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return setISOWeek(1)(time).getTime() + (getISOWeek(time) - 1) * 7 * DAY === time;
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return setWeek(1)(time).getTime() + (getWeek(time) - 1) * 7 * DAY === time;
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return getMonth(setMonth(1)(time)) === 1;
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return getDate(setMonth(0)(time)) === getDate(time);
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return getMonth(setQuarter(1)(time)) === getMonth(time) % 3;
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return differenceInQuarters(Y2023)(time) === Math.floor(differenceInMonths(Y2023)(time) / 3);
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return getWeekOfMonth(time) === Math.ceil((getDate(time) + getDay(startOfMonth(time))) / 7);
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      getWeeksInMonth(time) === Math.ceil((getDaysInMonth(time) + getDay(startOfMonth(time))) / 7)
    );
  },
);

TLA.forall(TLA.values(0, 86_399_999, 2_147_483_647), (count: number) => {
  if (count < 0 || count >= 1096 * DAY) return true;
  const time = Y2023 + count;
  return differenceInDays(Y2023)(time) === Math.floor((time - Y2023) / DAY);
});

TLA.forall(TLA.values(0, 86_399_999, 2_147_483_647), (count: number) => {
  if (count < 0 || count >= 1096 * DAY) return true;
  const time = Y2023 + count;
  return getISOWeekYear(time) === getYear(startOfISOWeek(time).getTime() + 3 * DAY);
});

TLA.forall(TLA.values(0, 86_399_999, 2_147_483_647), (count: number) => {
  if (count < 0 || count >= 1096 * DAY) return true;
  const time = Y2023 + count;
  return differenceInWeeks(Y2023)(time) === Math.floor((time - Y2023) / (7 * DAY));
});
