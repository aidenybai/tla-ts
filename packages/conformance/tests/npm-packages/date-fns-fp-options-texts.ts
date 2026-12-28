import {
  formatDistanceStrictWithOptions,
  formatDistanceWithOptions,
  formatDurationWithOptions,
  formatISO9075WithOptions,
  formatISOWithOptions,
  formatRelativeWithOptions,
  formatRFC3339WithOptions,
  formatWithOptions,
  getDateWithOptions,
  getHoursWithOptions,
  getMinutesWithOptions,
  getMonthWithOptions,
  getSeconds,
  intervalToDurationWithOptions,
  intlFormatDistanceWithOptions,
  parseISOWithOptions,
  parseJSONWithOptions,
  parseWithOptions,
} from "date-fns/fp";
import { TLA } from "tla";

type Few = 2 | 3 | 4 | 5 | 6;

const DAY = 86_400_000;

const Y2023 = Date.UTC(2023, 0, 1);

Date.now = () => Y2023;

const isMoment = (day: number, rest: number) => day >= 0 && day < 365 && rest >= 0 && rest < DAY;

const pad = (value: number) => String(value).padStart(2, "0");

const getDayText = (time: number) =>
  `2023-${pad(getMonthWithOptions(options)(time) + 1)}-${pad(getDateWithOptions(options)(time))}`;

const getClockText = (time: number) =>
  `${pad(getHoursWithOptions(options)(time))}:${pad(getMinutesWithOptions(options)(time))}:${pad(getSeconds(time))}`;

const options = { in: (value: Date | number | string) => new Date(value) };

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return formatISOWithOptions(options)(time) === `${getDayText(time)}T${getClockText(time)}Z`;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return formatRFC3339WithOptions(options)(time) === `${getDayText(time)}T${getClockText(time)}Z`;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return formatISO9075WithOptions(options)(time) === `${getDayText(time)} ${getClockText(time)}`;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return (
    formatWithOptions(options)("yyyy-MM-dd HH:mm:ss")(time) ===
    `${getDayText(time)} ${getClockText(time)}`
  );
});

TLA.forall(TLA.values(0, 58, 59, 364), (day: number) => {
  if (!isMoment(day, 0)) return true;
  const time = Y2023 + day * DAY;
  return parseISOWithOptions(options)(formatISOWithOptions(options)(time)).getTime() === time;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399), (day: number, second: number) => {
  if (!isMoment(day, second * 1000)) return true;
  const time = Y2023 + day * DAY + second * 1000;
  return parseJSONWithOptions(options)(formatRFC3339WithOptions(options)(time)).getTime() === time;
});

TLA.forall(TLA.values(0, 58, 59, 364), (day: number) => {
  if (!isMoment(day, 0)) return true;
  const time = Y2023 + day * DAY;
  return (
    parseWithOptions(options)(0)("yyyy-MM-dd")(
      formatWithOptions(options)("yyyy-MM-dd")(time),
    ).getTime() === time
  );
});

TLA.forall(
  TLA.values(2, 9, 27),
  (count: number) =>
    count < 2 ||
    count > 27 ||
    formatDistanceWithOptions(options)(0)(count * DAY) === `${count} days`,
);

TLA.forall(
  TLA.values(2, 9, 27),
  (count: number) =>
    count < 2 ||
    count > 27 ||
    formatDistanceStrictWithOptions(options)(0)(count * DAY) === `${count} days`,
);

TLA.forall(
  TLA.values(2, 999),
  (count: number) =>
    count < 2 ||
    count > 1000 ||
    formatDurationWithOptions({ delimiter: " " })({ days: count, hours: 1 }) ===
      `${count} days 1 hour`,
);

TLA.forall(
  TLA.values(2, 6),
  (count: number) =>
    count < 2 ||
    count > 6 ||
    formatRelativeWithOptions(options)(Y2023)(Y2023 + count * DAY) ===
      `${formatWithOptions(options)("EEEE")(Y2023 + count * DAY)} at 12:00 AM`,
);

TLA.forall(
  TLA.values(2, 3, 4, 5, 6),
  (count: Few) =>
    intlFormatDistanceWithOptions({ numeric: "always" })(Y2023)(Y2023 + count * DAY) ===
    `in ${count} days`,
);

TLA.forall(TLA.values(0, 59_999, 86_399_999), (count: number) => {
  if (count < 0 || count >= DAY) return true;
  const parts = intervalToDurationWithOptions(options)({ start: 0, end: count });
  return (
    (parts.hours ?? 0) * 3600 + (parts.minutes ?? 0) * 60 + (parts.seconds ?? 0) ===
    Math.floor(count / 1000)
  );
});
