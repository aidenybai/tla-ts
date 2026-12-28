import { format, formatRelative, getWeek, parse, startOfWeek } from "date-fns";
import { TLA } from "tla";
import {
  dayFirst,
  dotted,
  listNames,
  locales,
  monthFirst,
  slashed,
  yearFirst,
} from "./date-fns-locales";

type Name = keyof typeof locales;
type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
type Year = 2020 | 2021 | 2022 | 2023 | 2024 | 2025 | 2026;
const DAY = 86_400_000;
const Y2023 = Date.UTC(2023, 0, 1);
const isDate = (day: number) => day >= 0 && day < 365;
const readsBack = (name: Name, day: number) => {
  const locale = locales[name];
  const time = Y2023 + day * DAY;
  return parse(format(time, "P", { locale }), "P", Y2023, { locale }).getTime() === time;
};
const writesDate = (name: Name, day: number) => {
  if (day < 7) return true;
  const locale = locales[name];
  const time = Y2023 + day * DAY;
  return (
    formatRelative(time, Y2023, { locale }) ===
    format(time, name === "zhCN" ? "PP p" : "P", { locale })
  );
};

TLA.forall(
  listNames(slashed),
  TLA.values(0, 9, 30, 58, 364),
  (name: keyof typeof slashed, day: number) => !isDate(day) || readsBack(name, day),
);

TLA.forall(
  listNames(dayFirst),
  TLA.values(0, 9, 30, 58, 364),
  (name: keyof typeof dayFirst, day: number) => !isDate(day) || readsBack(name, day),
);

TLA.forall(
  listNames(dotted),
  TLA.values(0, 9, 30, 58, 364),
  (name: keyof typeof dotted, day: number) => !isDate(day) || readsBack(name, day),
);

TLA.forall(
  listNames(monthFirst),
  TLA.values(0, 9, 30, 58, 364),
  (name: keyof typeof monthFirst, day: number) => !isDate(day) || readsBack(name, day),
);

TLA.forall(
  listNames(yearFirst),
  TLA.values(0, 9, 30, 58, 364),
  (name: keyof typeof yearFirst, day: number) => !isDate(day) || readsBack(name, day),
);

TLA.forall(
  listNames(slashed),
  TLA.values(7, 58, 364),
  (name: keyof typeof slashed, day: number) => !isDate(day) || writesDate(name, day),
);

TLA.forall(
  listNames(dayFirst),
  TLA.values(7, 58, 364),
  (name: keyof typeof dayFirst, day: number) => !isDate(day) || writesDate(name, day),
);

TLA.forall(
  listNames(dotted),
  TLA.values(7, 58, 364),
  (name: keyof typeof dotted, day: number) => !isDate(day) || writesDate(name, day),
);

TLA.forall(
  listNames(monthFirst),
  TLA.values(7, 58, 364),
  (name: keyof typeof monthFirst, day: number) => !isDate(day) || writesDate(name, day),
);

TLA.forall(
  listNames(yearFirst),
  TLA.values(7, 58, 364),
  (name: keyof typeof yearFirst, day: number) => !isDate(day) || writesDate(name, day),
);

TLA.forall(
  listNames(locales),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 86_399_999),
  (name: Name, day: Weekday, rest: number) => {
    if (rest < 0 || rest >= DAY) return true;
    const locale = locales[name];
    return (
      startOfWeek(Y2023 + day * DAY + rest, { locale }).getDay() === locale.options?.weekStartsOn
    );
  },
);

TLA.forall(
  listNames(locales),
  TLA.values(2020, 2021, 2022, 2023, 2024, 2025, 2026),
  (name: Name, year: Year) => {
    const locale = locales[name];
    const first = startOfWeek(Date.UTC(year, 0, locale.options?.firstWeekContainsDate ?? 1), {
      locale,
    });
    return getWeek(first, { locale }) === 1 && getWeek(first.getTime() - 1, { locale }) > 51;
  },
);
