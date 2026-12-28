import {
  addMonthsWithOptions,
  addQuartersWithOptions,
  addYearsWithOptions,
  differenceInCalendarMonthsWithOptions,
  differenceInCalendarQuartersWithOptions,
  differenceInCalendarYearsWithOptions,
  differenceInDaysWithOptions,
  differenceInMonthsWithOptions,
  differenceInQuartersWithOptions,
  differenceInWeeksWithOptions,
  differenceInYearsWithOptions,
  endOfDecadeWithOptions,
  endOfISOWeekYearWithOptions,
  endOfMonthWithOptions,
  endOfQuarterWithOptions,
  endOfYearWithOptions,
  getDateWithOptions,
  getDayOfYearWithOptions,
  getDaysInMonthWithOptions,
  getDaysInYearWithOptions,
  getDayWithOptions,
  getDecadeWithOptions,
  getISOWeeksInYearWithOptions,
  getISOWeekWithOptions,
  getISOWeekYearWithOptions,
  getMonthWithOptions,
  getQuarterWithOptions,
  getWeekOfMonthWithOptions,
  getWeeksInMonthWithOptions,
  getWeekWithOptions,
  getWeekYearWithOptions,
  getYearWithOptions,
  isFirstDayOfMonthWithOptions,
  isLastDayOfMonthWithOptions,
  isLeapYearWithOptions,
  isSameMonthWithOptions,
  isSameQuarterWithOptions,
  isSameYearWithOptions,
  lastDayOfDecadeWithOptions,
  lastDayOfISOWeekYearWithOptions,
  lastDayOfMonthWithOptions,
  lastDayOfQuarterWithOptions,
  lastDayOfYearWithOptions,
  setDateWithOptions,
  setDayOfYearWithOptions,
  setISOWeekWithOptions,
  setMonthWithOptions,
  setQuarterWithOptions,
  setWeekWithOptions,
  setYearWithOptions,
  startOfDecadeWithOptions,
  startOfISOWeekWithOptions,
  startOfISOWeekYearWithOptions,
  startOfMonthWithOptions,
  startOfQuarterWithOptions,
  startOfWeekWithOptions,
  startOfWeekYearWithOptions,
  startOfYearWithOptions,
  subMonthsWithOptions,
  subQuartersWithOptions,
  subYearsWithOptions,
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

const options = { in: (value: Date | number | string) => new Date(value) };

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      startOfQuarterWithOptions(options)(time).getTime() ===
        Date.UTC(
          getYearWithOptions(options)(time),
          getMonthWithOptions(options)(time) - (getMonthWithOptions(options)(time) % 3),
          1,
        ) &&
      endOfQuarterWithOptions(options)(time).getTime() ===
        Date.UTC(
          getYearWithOptions(options)(time),
          getMonthWithOptions(options)(time) - (getMonthWithOptions(options)(time) % 3) + 3,
          1,
        ) -
          1 &&
      lastDayOfQuarterWithOptions(options)(time).getTime() ===
        Date.UTC(
          getYearWithOptions(options)(time),
          getMonthWithOptions(options)(time) - (getMonthWithOptions(options)(time) % 3) + 3,
          0,
        )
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
      startOfYearWithOptions(options)(time).getTime() ===
        Date.UTC(getYearWithOptions(options)(time), 0, 1) &&
      endOfYearWithOptions(options)(time).getTime() ===
        Date.UTC(getYearWithOptions(options)(time) + 1, 0, 1) - 1 &&
      lastDayOfYearWithOptions(options)(time).getTime() ===
        Date.UTC(getYearWithOptions(options)(time) + 1, 0, 0)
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
      startOfDecadeWithOptions(options)(time).getTime() === Date.UTC(2020, 0, 1) &&
      endOfDecadeWithOptions(options)(time).getTime() === Date.UTC(2030, 0, 1) - 1 &&
      lastDayOfDecadeWithOptions(options)(time).getTime() === Date.UTC(2029, 11, 31)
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
      getDecadeWithOptions(options)(time) === 2020 &&
      getYearWithOptions(options)(time) === (time < Y2024 ? 2023 : time < Y2025 ? 2024 : 2025) &&
      getQuarterWithOptions(options)(time) ===
        Math.floor(getMonthWithOptions(options)(time) / 3) + 1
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
      getDateWithOptions(options)(time) ===
        Math.floor(
          (time -
            Date.UTC(getYearWithOptions(options)(time), getMonthWithOptions(options)(time), 1)) /
            DAY,
        ) +
          1 &&
      getDayOfYearWithOptions(options)(time) ===
        Math.floor((time - Date.UTC(getYearWithOptions(options)(time), 0, 1)) / DAY) + 1 &&
      getDaysInMonthWithOptions(options)(time) ===
        new Date(
          Date.UTC(getYearWithOptions(options)(time), getMonthWithOptions(options)(time) + 1, 0),
        ).getUTCDate()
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
      getDaysInYearWithOptions(options)(time) ===
        (getYearWithOptions(options)(time) === 2024 ? 366 : 365) &&
      isLeapYearWithOptions(options)(time) === (getYearWithOptions(options)(time) === 2024) &&
      isFirstDayOfMonthWithOptions(options)(time) === (getDateWithOptions(options)(time) === 1)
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
      isLastDayOfMonthWithOptions(options)(time) ===
        (getDateWithOptions(options)(time) === getDaysInMonthWithOptions(options)(time)) &&
      setDateWithOptions(options)(5)(time).getTime() ===
        time + (5 - getDateWithOptions(options)(time)) * DAY &&
      setDayOfYearWithOptions(options)(5)(time).getTime() ===
        time + (5 - getDayOfYearWithOptions(options)(time)) * DAY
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
      setYearWithOptions(options)(2023)(time).getTime() ===
        Date.UTC(2023, getMonthWithOptions(options)(time), getDateWithOptions(options)(time)) +
          modulo(time, DAY) &&
      subMonthsWithOptions(options)(1)(time).getMonth() ===
        (getMonthWithOptions(options)(time) + 11) % 12 &&
      subQuartersWithOptions(options)(1)(time).getTime() ===
        subMonthsWithOptions(options)(3)(time).getTime()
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
      subYearsWithOptions(options)(1)(time).getTime() ===
        subMonthsWithOptions(options)(12)(time).getTime() &&
      differenceInCalendarMonthsWithOptions(options)(Y2023)(time) ===
        (getYearWithOptions(options)(time) - 2023) * 12 + getMonthWithOptions(options)(time) &&
      differenceInCalendarQuartersWithOptions(options)(Y2023)(time) ===
        (getYearWithOptions(options)(time) - 2023) * 4 + getQuarterWithOptions(options)(time) - 1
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
      differenceInCalendarYearsWithOptions(options)(Y2023)(time) ===
        getYearWithOptions(options)(time) - 2023 &&
      differenceInMonthsWithOptions(options)(Y2023)(time) ===
        differenceInCalendarMonthsWithOptions(options)(Y2023)(time) &&
      differenceInYearsWithOptions(options)(Y2023)(time) ===
        getYearWithOptions(options)(time) - 2023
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
      isSameMonthWithOptions(options)(Y2024)(time) ===
        (getYearWithOptions(options)(time) === 2024 && getMonthWithOptions(options)(time) === 0) &&
      isSameQuarterWithOptions(options)(Y2024)(time) ===
        (getYearWithOptions(options)(time) === 2024 &&
          getQuarterWithOptions(options)(time) === 1) &&
      isSameYearWithOptions(options)(Y2024)(time) === (getYearWithOptions(options)(time) === 2024)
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
      startOfISOWeekYearWithOptions(options)(time).getTime() ===
        startOfISOWeekWithOptions(options)(
          Date.UTC(getISOWeekYearWithOptions(options)(time), 0, 4),
        ).getTime() &&
      endOfISOWeekYearWithOptions(options)(time).getTime() ===
        startOfISOWeekWithOptions(options)(
          Date.UTC(getISOWeekYearWithOptions(options)(time) + 1, 0, 4),
        ).getTime() -
          1 &&
      lastDayOfISOWeekYearWithOptions(options)(time).getTime() ===
        endOfISOWeekYearWithOptions(options)(time).getTime() - DAY + 1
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
      getWeekYearWithOptions(options)(time) ===
        getYearWithOptions(options)(startOfWeekWithOptions(options)(time).getTime() + 6 * DAY) &&
      startOfWeekYearWithOptions(options)(time).getTime() ===
        startOfWeekWithOptions(options)(
          Date.UTC(getWeekYearWithOptions(options)(time), 0, 1),
        ).getTime()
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
      startOfMonthWithOptions(options)(time).getTime() ===
      Date.UTC(getYearWithOptions(options)(time), getMonthWithOptions(options)(time), 1)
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
      endOfMonthWithOptions(options)(time).getTime() ===
      Date.UTC(getYearWithOptions(options)(time), getMonthWithOptions(options)(time) + 1, 1) - 1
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
      lastDayOfMonthWithOptions(options)(time).getTime() ===
      Date.UTC(getYearWithOptions(options)(time), getMonthWithOptions(options)(time) + 1, 0)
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
      addMonthsWithOptions(options)(1)(time).getMonth() ===
      (getMonthWithOptions(options)(time) + 1) % 12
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
      addQuartersWithOptions(options)(1)(time).getTime() ===
      addMonthsWithOptions(options)(3)(time).getTime()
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
      addYearsWithOptions(options)(1)(time).getTime() ===
      addMonthsWithOptions(options)(12)(time).getTime()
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
      getISOWeeksInYearWithOptions(options)(time) === (time < Date.UTC(2025, 11, 29) ? 52 : 53)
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
      (getWeekWithOptions(options)(time) - 1) * 7 * DAY <=
      time - startOfWeekYearWithOptions(options)(time).getTime()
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
      setISOWeekWithOptions(options)(1)(time).getTime() +
        (getISOWeekWithOptions(options)(time) - 1) * 7 * DAY ===
      time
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
      setWeekWithOptions(options)(1)(time).getTime() +
        (getWeekWithOptions(options)(time) - 1) * 7 * DAY ===
      time
    );
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return getMonthWithOptions(options)(setMonthWithOptions(options)(1)(time)) === 1;
  },
);

TLA.forall(
  TLA.values(0, 58, 59, 425, 730, 1095),
  TLA.values(0, 86_399_999),
  (day: number, rest: number) => {
    if (!isMoment(day, rest)) return true;
    const time = getTimeOf(day, rest);
    return (
      getMonthWithOptions(options)(setQuarterWithOptions(options)(1)(time)) ===
      getMonthWithOptions(options)(time) % 3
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
      differenceInQuartersWithOptions(options)(Y2023)(time) ===
      Math.floor(differenceInMonthsWithOptions(options)(Y2023)(time) / 3)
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
      getWeekOfMonthWithOptions(options)(time) ===
      Math.ceil(
        (getDateWithOptions(options)(time) +
          getDayWithOptions(options)(startOfMonthWithOptions(options)(time))) /
          7,
      )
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
      getWeeksInMonthWithOptions(options)(time) ===
      Math.ceil(
        (getDaysInMonthWithOptions(options)(time) +
          getDayWithOptions(options)(startOfMonthWithOptions(options)(time))) /
          7,
      )
    );
  },
);

TLA.forall(TLA.values(0, 86_399_999, 2_147_483_647), (count: number) => {
  if (count < 0 || count >= 1096 * DAY) return true;
  const time = Y2023 + count;
  return differenceInDaysWithOptions(options)(Y2023)(time) === Math.floor((time - Y2023) / DAY);
});

TLA.forall(TLA.values(0, 86_399_999, 2_147_483_647), (count: number) => {
  if (count < 0 || count >= 1096 * DAY) return true;
  const time = Y2023 + count;
  return (
    differenceInWeeksWithOptions(options)(Y2023)(time) === Math.floor((time - Y2023) / (7 * DAY))
  );
});
