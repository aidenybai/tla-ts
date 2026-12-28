import {
  format,
  formatDate,
  formatDistance,
  formatDistanceStrict,
  formatDistanceToNow,
  formatDistanceToNowStrict,
  formatDuration,
  formatISO,
  formatISO9075,
  formatISODuration,
  formatRelative,
  formatRFC3339,
  formatRFC7231,
  getDate,
  getDay,
  getDefaultOptions,
  getHours,
  getMinutes,
  getMonth,
  getSeconds,
  intervalToDuration,
  intlFormatDistance,
  lightFormat,
  parse,
  parseISO,
  parseJSON,
  setDefaultOptions,
  startOfWeek,
} from "date-fns";
import { TLA } from "tla";

type Few = 2 | 3 | 4 | 5 | 6;
const DAY = 86_400_000;
const Y2023 = Date.UTC(2023, 0, 1);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
Date.now = () => Y2023;

const isMoment = (day: number, rest: number) => day >= 0 && day < 365 && rest >= 0 && rest < DAY;
const pad = (value: number) => String(value).padStart(2, "0");
const getDayText = (time: number) => `2023-${pad(getMonth(time) + 1)}-${pad(getDate(time))}`;
const getClockText = (time: number) =>
  `${pad(getHours(time))}:${pad(getMinutes(time))}:${pad(getSeconds(time))}`;

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return formatISO(time) === `${getDayText(time)}T${getClockText(time)}Z`;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return formatRFC3339(time) === `${getDayText(time)}T${getClockText(time)}Z`;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return formatISO9075(time) === `${getDayText(time)} ${getClockText(time)}`;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return lightFormat(time, "yyyy-MM-dd HH:mm:ss") === `${getDayText(time)} ${getClockText(time)}`;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return format(time, "yyyy-MM-dd HH:mm:ss") === `${getDayText(time)} ${getClockText(time)}`;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest)) return true;
  const time = Y2023 + day * DAY + rest;
  return formatDate(time, "yyyy-MM-dd") === getDayText(time);
});

TLA.forall(TLA.values(0, 9, 30), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest) || day > 30) return true;
  const time = Y2023 + day * DAY + rest;
  return (
    formatRFC7231(time) ===
    `${DAYS[getDay(time)]}, ${pad(getDate(time))} Jan 2023 ${getClockText(time)} GMT`
  );
});

TLA.forall(TLA.values(0, 9, 30), TLA.values(0, 86_399_999), (day: number, rest: number) => {
  if (!isMoment(day, rest) || day > 30) return true;
  const time = Y2023 + day * DAY + rest;
  return format(time, "EEE d MMM") === `${DAYS[getDay(time)]} ${getDate(time)} Jan`;
});

TLA.forall(TLA.values(0, 58, 59, 364), (day: number) => {
  if (!isMoment(day, 0)) return true;
  const time = Y2023 + day * DAY;
  return parseISO(formatISO(time)).getTime() === time;
});

TLA.forall(TLA.values(0, 3599, 86_399), (second: number) => {
  if (!isMoment(0, second * 1000)) return true;
  const time = Y2023 + second * 1000;
  return parseISO(formatISO(time)).getTime() === time;
});

TLA.forall(TLA.values(0, 58, 59, 364), TLA.values(0, 86_399), (day: number, second: number) => {
  if (!isMoment(day, second * 1000)) return true;
  const time = Y2023 + day * DAY + second * 1000;
  return parseJSON(formatRFC3339(time)).getTime() === time;
});

TLA.forall(TLA.values(0, 58, 59, 364), (day: number) => {
  if (!isMoment(day, 0)) return true;
  const time = Y2023 + day * DAY;
  return parse(formatDate(time, "yyyy-MM-dd"), "yyyy-MM-dd", 0).getTime() === time;
});

TLA.forall(TLA.values(0, 3599, 86_399), (second: number) => {
  if (!isMoment(0, second * 1000)) return true;
  const time = Y2023 + second * 1000;
  return parse(format(time, "HH:mm:ss"), "HH:mm:ss", Y2023).getTime() === time;
});

TLA.forall(
  TLA.values(2, 9, 27),
  (count: number) => count < 2 || count > 27 || formatDistance(count * DAY, 0) === `${count} days`,
);

TLA.forall(
  TLA.values(2, 9, 27),
  (count: number) =>
    count < 2 || count > 27 || formatDistanceStrict(count * DAY, 0) === `${count} days`,
);

TLA.forall(
  TLA.values(2, 9, 27),
  (count: number) =>
    count < 2 ||
    count > 27 ||
    formatDistanceToNow(Y2023 - count * DAY, { addSuffix: true }) === `${count} days ago`,
);

TLA.forall(
  TLA.values(2, 9, 27),
  (count: number) =>
    count < 2 ||
    count > 27 ||
    formatDistanceToNowStrict(Y2023 + count * DAY, { addSuffix: true }) === `in ${count} days`,
);

TLA.forall(
  TLA.values(2, 999),
  (count: number) =>
    count < 2 ||
    count > 1000 ||
    formatDuration({ days: count, hours: 1 }) === `${count} days 1 hour`,
);

TLA.forall(
  TLA.values(0, 1000),
  (count: number) =>
    count < 0 || count > 1000 || formatISODuration({ days: count }) === `P0Y0M${count}DT0H0M0S`,
);

TLA.forall(
  TLA.values(2, 6),
  (count: number) =>
    count < 2 ||
    count > 6 ||
    formatRelative(Y2023 + count * DAY, Y2023) ===
      `${format(Y2023 + count * DAY, "EEEE")} at 12:00 AM`,
);

TLA.forall(
  TLA.values(2, 3, 4, 5, 6),
  (count: Few) => intlFormatDistance(Y2023 + count * DAY, Y2023) === `in ${count} days`,
);

TLA.forall(TLA.values(0, 59_999, 86_399_999), (count: number) => {
  if (count < 0 || count >= DAY) return true;
  const parts = intervalToDuration({ start: 0, end: count });
  return (
    (parts.hours ?? 0) * 3600 + (parts.minutes ?? 0) * 60 + (parts.seconds ?? 0) ===
    Math.floor(count / 1000)
  );
});

TLA.forall(TLA.values(-1, 0, 400_000_000), (count: number) => {
  if (Math.abs(count) >= 4_000_000_000) return true;
  setDefaultOptions({ weekStartsOn: 1 });
  const isSet = getDefaultOptions().weekStartsOn === 1;
  const start = startOfWeek(count).getTime();
  setDefaultOptions({ weekStartsOn: undefined });
  return isSet && start === Math.floor((count + 3 * DAY) / (7 * DAY)) * 7 * DAY - 3 * DAY;
});
