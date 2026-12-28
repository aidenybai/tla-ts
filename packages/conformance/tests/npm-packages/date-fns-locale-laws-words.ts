import { TLA } from "tla";
import { listNames, locales } from "./date-fns-locales";

type Name = keyof typeof locales;
type Quarter = 1 | 2 | 3 | 4;
type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
type Month = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11;
type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
const WIDE = { width: "wide" } as const;
const DATE = { unit: "date" } as const;
const UNREAD_ERAS: readonly Name[] = [
  "az",
  "ckb",
  "cy",
  "eo",
  "gd",
  "gu",
  "hi",
  "ht",
  "is",
  "jaHira",
  "kk",
  "km",
  "kn",
  "mn",
  "sq",
  "ta",
  "te",
  "th",
  "ug",
  "uz",
  "uzCyrl",
  "zhCN",
  "zhHK",
  "zhTW",
];
const UNREAD_QUARTERS: readonly Name[] = [
  "ar",
  "arDZ",
  "arMA",
  "arSA",
  "arTN",
  "az",
  "ckb",
  "gd",
  "hi",
  "lt",
  "ro",
  "sq",
  "th",
  "ug",
  "uz",
  "zhCN",
];
const UNREAD_MONTHS: readonly Name[] = [
  "af",
  "arMA",
  "arSA",
  "az",
  "beTarask",
  "ckb",
  "fy",
  "gd",
  "gl",
  "gu",
  "hi",
  "hy",
  "is",
  "ka",
  "kk",
  "mn",
  "sr",
  "vi",
];
const UNREAD_DAYS: readonly Name[] = [
  "bs",
  "ca",
  "ckb",
  "es",
  "faIR",
  "fy",
  "gd",
  "gl",
  "hr",
  "kk",
  "km",
  "lv",
  "mt",
  "ro",
  "sk",
  "srLatn",
];
const UNREAD_DAY_PERIODS: readonly Name[] = [
  "arDZ",
  "arMA",
  "arSA",
  "az",
  "bg",
  "ckb",
  "gd",
  "gu",
  "mk",
  "ms",
  "oc",
  "sr",
  "sv",
];
const SPELLED: readonly Name[] = ["az", "bn", "hi", "kk"];
const countBack = (name: Name, count: number) => {
  const locale = locales[name];
  const text = locale.localize.ordinalNumber(count, DATE);
  return locale.match.ordinalNumber(text, DATE)?.value;
};

TLA.forall(listNames(locales), TLA.values(0, 1), (name: Name, era: 0 | 1) => {
  const locale = locales[name];
  const found = locale.match.era(locale.localize.era(era, WIDE), WIDE);
  return UNREAD_ERAS.includes(name) || (found?.value === era && found.rest === "");
});

TLA.forall(listNames(locales), TLA.values(1, 2, 3, 4), (name: Name, quarter: Quarter) => {
  const locale = locales[name];
  const found = locale.match.quarter(locale.localize.quarter(quarter, WIDE), WIDE);
  return UNREAD_QUARTERS.includes(name) || (found?.value === quarter && found.rest === "");
});

TLA.forall(
  listNames(locales),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11),
  (name: Name, month: Month) => {
    const locale = locales[name];
    const found = locale.match.month(locale.localize.month(month, WIDE), WIDE);
    return UNREAD_MONTHS.includes(name) || (found?.value === month && found.rest === "");
  },
);

TLA.forall(listNames(locales), TLA.values(0, 1, 2, 3, 4, 5, 6), (name: Name, day: Weekday) => {
  const locale = locales[name];
  const found = locale.match.day(locale.localize.day(day, WIDE), WIDE);
  return UNREAD_DAYS.includes(name) || (found?.value === day && found.rest === "");
});

TLA.forall(listNames(locales), TLA.values("am", "pm"), (name: Name, dayPeriod: "am" | "pm") => {
  const locale = locales[name];
  const found = locale.match.dayPeriod(locale.localize.dayPeriod(dayPeriod, WIDE), WIDE);
  return UNREAD_DAY_PERIODS.includes(name) || (found?.value === dayPeriod && found.rest === "");
});

TLA.forall(
  listNames(locales),
  TLA.values(1, 2, 3, 11, 21, 100, 366),
  (name: Name, count: number) =>
    count < 1 || count > 366 || SPELLED.includes(name) || countBack(name, count) === count,
);

TLA.forall(
  TLA.values("az", "hi", "kk"),
  TLA.values(0, 1, 2),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (name: "az" | "hi" | "kk", tens: 0 | 1 | 2, ones: Digit) => {
    const count = tens * 10 + ones;
    return count === 0 || countBack(name, count) === count;
  },
);

TLA.forall(
  listNames(locales),
  (name: Name) => locales[name].code.replace(/-./g, (letters) => letters[1].toUpperCase()) === name,
);
