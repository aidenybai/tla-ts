import { format, formatRelative, isSameDay, parse, startOfMinute } from "date-fns";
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
type Early = 0 | 1 | 2;
type Middle = 3 | 4;
type Late = 5 | 6;
type Weekday = Early | Middle | Late;
const MINUTE = 60_000;
const DAY = 86_400_000;
const Y2023 = Date.UTC(2023, 0, 1);
const UNREAD: readonly Name[] = ["arDZ", "arMA", "arSA", "ckb", "gd", "gu", "uz"];
const MISWRITTEN: readonly Name[] = ["ca", "eu", "gl"];
const HOUR = 3_600_000;
const isTime = (hour: number, minute: number) =>
  hour >= 0 && hour < 24 && minute >= 0 && minute < 60;
const isMinute = (minute: number) => minute >= 0 && minute < 1_440;
const readsBack = (name: Name, hour: number, minute: number) => {
  const locale = locales[name];
  const text = format(Y2023 + hour * HOUR + minute * MINUTE, "p", { locale });
  const read = parse(text, "p", Y2023, { locale });
  return (
    read.getHours() === hour &&
    read.getMinutes() === minute &&
    startOfMinute(read).getTime() === read.getTime() &&
    isSameDay(read, Y2023)
  );
};
const joinsTime = (name: Name, hour: number, minute: number) => {
  const locale = locales[name];
  const time = Y2023 + hour * HOUR + minute * MINUTE;
  const joined = locale.formatLong
    .dateTime({ width: "short" })
    .replace("{{date}}", format(time, "P", { locale }))
    .replace("{{time}}", format(time, "p", { locale }));
  return format(time, "Pp", { locale }) === joined;
};
const writesTime = (name: Name, day: Weekday, minute: number) => {
  const locale = locales[name];
  const isOneOClock = minute >= 60 && minute < 120;
  if (isOneOClock && MISWRITTEN.includes(name)) return true;
  const midnight = Y2023 + (day - 3) * DAY;
  const start = midnight + (isOneOClock ? 60 : 0) * MINUTE;
  const time = midnight + minute * MINUTE;
  const text = formatRelative(start, Y2023, { locale });
  const written = text.replace(format(start, "p", { locale }), format(time, "p", { locale }));
  return formatRelative(time, Y2023, { locale }) === written;
};

TLA.forall(
  listNames(slashed),
  TLA.values(0, 1, 9, 11, 12, 23),
  TLA.values(0, 9, 59),
  (name: keyof typeof slashed, hour: number, minute: number) =>
    !isTime(hour, minute) || UNREAD.includes(name) || readsBack(name, hour, minute),
);

TLA.forall(
  listNames(dayFirst),
  TLA.values(0, 1, 9, 11, 12, 23),
  TLA.values(0, 9, 59),
  (name: keyof typeof dayFirst, hour: number, minute: number) =>
    !isTime(hour, minute) || UNREAD.includes(name) || readsBack(name, hour, minute),
);

TLA.forall(
  listNames(dotted),
  TLA.values(0, 1, 9, 11, 12, 23),
  TLA.values(0, 9, 59),
  (name: keyof typeof dotted, hour: number, minute: number) =>
    !isTime(hour, minute) || UNREAD.includes(name) || readsBack(name, hour, minute),
);

TLA.forall(
  listNames(monthFirst),
  TLA.values(0, 1, 9, 11, 12, 23),
  TLA.values(0, 9, 59),
  (name: keyof typeof monthFirst, hour: number, minute: number) =>
    !isTime(hour, minute) || UNREAD.includes(name) || readsBack(name, hour, minute),
);

TLA.forall(
  listNames(yearFirst),
  TLA.values(0, 1, 9, 11, 12, 23),
  TLA.values(0, 9, 59),
  (name: keyof typeof yearFirst, hour: number, minute: number) =>
    !isTime(hour, minute) || UNREAD.includes(name) || readsBack(name, hour, minute),
);

TLA.forall(
  listNames(locales),
  TLA.values(0, 1, 11, 12, 23),
  TLA.values(0, 9, 59),
  (name: Name, hour: number, minute: number) =>
    !isTime(hour, minute) || joinsTime(name, hour, minute),
);

TLA.forall(
  listNames(slashed),
  TLA.values(0, 1, 2, 3),
  TLA.values(0, 60, 119, 720, 1_439),
  (name: keyof typeof slashed, day: Early | 3, minute: number) =>
    !isMinute(minute) || writesTime(name, day, minute),
);

TLA.forall(
  listNames(slashed),
  TLA.values(4, 5, 6),
  TLA.values(0, 60, 119, 720, 1_439),
  (name: keyof typeof slashed, day: 4 | Late, minute: number) =>
    !isMinute(minute) || writesTime(name, day, minute),
);

TLA.forall(
  listNames(dayFirst),
  TLA.values(0, 1, 2, 3),
  TLA.values(0, 60, 119, 720, 1_439),
  (name: keyof typeof dayFirst, day: Early | 3, minute: number) =>
    !isMinute(minute) || writesTime(name, day, minute),
);

TLA.forall(
  listNames(dayFirst),
  TLA.values(4, 5, 6),
  TLA.values(0, 60, 119, 720, 1_439),
  (name: keyof typeof dayFirst, day: 4 | Late, minute: number) =>
    !isMinute(minute) || writesTime(name, day, minute),
);

TLA.forall(
  listNames(dotted),
  TLA.values(0, 1, 2),
  TLA.values(0, 60, 119, 720, 1_439),
  (name: keyof typeof dotted, day: Early, minute: number) =>
    !isMinute(minute) || writesTime(name, day, minute),
);

TLA.forall(
  listNames(dotted),
  TLA.values(3, 4),
  TLA.values(0, 60, 119, 720, 1_439),
  (name: keyof typeof dotted, day: Middle, minute: number) =>
    !isMinute(minute) || writesTime(name, day, minute),
);

TLA.forall(
  listNames(dotted),
  TLA.values(5, 6),
  TLA.values(0, 60, 119, 720, 1_439),
  (name: keyof typeof dotted, day: Late, minute: number) =>
    !isMinute(minute) || writesTime(name, day, minute),
);

TLA.forall(
  listNames(monthFirst),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 60, 119, 720, 1_439),
  (name: keyof typeof monthFirst, day: Weekday, minute: number) =>
    !isMinute(minute) || writesTime(name, day, minute),
);

TLA.forall(
  listNames(yearFirst),
  TLA.values(0, 1, 2, 3, 4, 5, 6),
  TLA.values(0, 60, 119, 720, 1_439),
  (name: keyof typeof yearFirst, day: Weekday, minute: number) =>
    !isMinute(minute) || writesTime(name, day, minute),
);
