import {
  DateTime,
  Duration,
  FixedOffsetZone,
  IANAZone,
  Info,
  Interval,
  InvalidZone,
  Settings,
  SystemZone,
  VERSION,
  Zone,
} from "luxon";

const ZONES = ["UTC", "America/New_York", "Asia/Kolkata"] as const;
const DAYS = [0, 1, 2] as const;

type ZoneName = (typeof ZONES)[number];
type Day = (typeof DAYS)[number];

const START = Date.UTC(2024, 2, 9, 12);
const HOUR = 3_600_000;

Settings.now = () => START;

const getTime = (zone: ZoneName, day: Day) =>
  DateTime.fromMillis(START, { zone, locale: "en-US" }).plus({ days: day });

const checkZone = (zone: ZoneName, day: Day) => {
  const named = IANAZone.create(zone);
  const time = getTime(zone, day);
  const fixed = FixedOffsetZone.instance(time.offset);
  return (
    named instanceof Zone &&
    named.isValid &&
    IANAZone.isValidZone(zone) &&
    named.offset(time.toMillis()) === time.offset &&
    time.zoneName === zone &&
    time.setZone(fixed).toISO({ includeOffset: false }) === time.toISO({ includeOffset: false }) &&
    fixed.equals(FixedOffsetZone.instance(time.offset)) &&
    FixedOffsetZone.utcInstance.offset(START) === 0 &&
    time.isInDST === (zone === "America/New_York" && day > 0) &&
    Info.hasDST(zone) === (zone === "America/New_York") &&
    Info.isValidIANAZone(zone) &&
    !IANAZone.isValidZone("nowhere") &&
    !DateTime.fromMillis(START, { zone: "nowhere" }).isValid &&
    !Reflect.construct(InvalidZone, ["nowhere"]).isValid &&
    SystemZone.instance.type === "system"
  );
};

const checkDate = (zone: ZoneName, day: Day) => {
  const time = getTime(zone, day);
  const text = time.toISO() ?? "";
  return (
    DateTime.fromISO(text, { setZone: true }).toMillis() === time.toMillis() &&
    time.day === 9 + day &&
    time.weekday === 6 + day - (day === 2 ? 7 : 0) &&
    time.toFormat("yyyy-LL-dd HH:mm") ===
      `2024-03-${String(9 + day).padStart(2, "0")} ${text.slice(11, 16)}` &&
    time.startOf("month").day === 1 &&
    time.endOf("month").day === 31 &&
    time.weekdayLong === Info.weekdays("long", { locale: "en-US" })[time.weekday - 1] &&
    Info.months("short", { locale: "en-US" })[time.month - 1] === "Mar" &&
    Info.features().relative
  );
};

const checkSpan = (zone: ZoneName, day: Day) => {
  const first = DateTime.fromMillis(START, { zone });
  const time = getTime(zone, day);
  const span = Interval.fromDateTimes(first, time.plus({ hours: 1 }));
  const length = time.diff(first, "hours");
  return (
    span.isValid &&
    span.contains(first) &&
    !span.contains(time.plus({ hours: 1 })) &&
    length instanceof Duration &&
    length.as("hours") * HOUR === time.toMillis() - first.toMillis() &&
    length.hours === day * 24 - (zone === "America/New_York" && day > 0 ? 1 : 0) &&
    Duration.fromISO("P1DT2H").as("hours") === 26 &&
    Duration.fromObject({ minutes: 90 }).shiftTo("hours", "minutes").toISO() === "PT1H30M" &&
    span.splitBy({ days: 1 }).length === day + 1
  );
};

const checkSettings = (zone: ZoneName) => {
  Settings.defaultZone = zone;
  const local = DateTime.fromObject({ year: 2024, month: 3, day: 9 });
  Settings.defaultZone = "system";
  return (
    local.zoneName === zone &&
    DateTime.now().toMillis() === START &&
    Settings.defaultZone.equals(SystemZone.instance) &&
    VERSION.startsWith("3.")
  );
};

const isRightEverywhere = (check: (zone: ZoneName, day: Day) => boolean) =>
  ZONES.every((name) => DAYS.every((index) => check(name, index)));

let zone: ZoneName = "UTC";
let day: Day = 0;
let isEveryZoneRight = isRightEverywhere(checkZone);
let isEveryDateRight = isRightEverywhere(checkDate);
let isEverySpanRight = isRightEverywhere(checkSpan);
let isEverySettingRight = isRightEverywhere(checkSettings);

export const chooseZone = (next: ZoneName) => {
  zone = next;
};

export const chooseDay = (next: Day) => {
  day = next;
};

export const readZone = () => {
  isEveryZoneRight = checkZone(zone, day);
};

export const readDate = () => {
  isEveryDateRight = checkDate(zone, day);
};

export const readSpan = () => {
  isEverySpanRight = checkSpan(zone, day);
};

export const readSettings = () => {
  isEverySettingRight = checkSettings(zone);
};

export const isZoneKept = () => isEveryZoneRight;

export const isDateKept = () => isEveryDateRight;

export const isSpanKept = () => isEverySpanRight;

export const isSettingKept = () => isEverySettingRight;
