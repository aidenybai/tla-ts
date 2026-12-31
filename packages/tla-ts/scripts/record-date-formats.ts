import { writeFileSync } from "node:fs";
import { join } from "node:path";

type Value = string | boolean | number;

const KEYS = [
  "hour12",
  "hourCycle",
  "weekday",
  "era",
  "year",
  "month",
  "day",
  "hour",
  "minute",
  "second",
  "fractionalSecondDigits",
  "dateStyle",
  "timeStyle",
  "dayPeriod",
];

const STYLES = ["full", "long", "medium", "short"];
const CYCLES: Record<string, Value>[] = [
  { hour12: true },
  { hour12: false },
  ...["h11", "h12", "h23", "h24"].map((hourCycle) => ({ hourCycle })),
];
const COMPONENTS: Record<string, Value[]> = {
  weekday: ["long", "short", "narrow"],
  era: ["long", "short", "narrow"],
  year: ["numeric", "2-digit"],
  month: ["numeric", "2-digit", "long", "short", "narrow"],
  day: ["numeric", "2-digit"],
  hour: ["numeric", "2-digit"],
  minute: ["numeric", "2-digit"],
  second: ["numeric", "2-digit"],
  fractionalSecondDigits: [1, 2, 3],
};

const BAGS: Record<string, Value>[] = [
  {},
  ...STYLES.map((dateStyle) => ({ dateStyle })),
  ...STYLES.map((timeStyle) => ({ timeStyle })),
  ...STYLES.flatMap((dateStyle) => STYLES.map((timeStyle) => ({ dateStyle, timeStyle }))),
  ...Object.entries(COMPONENTS).flatMap((entry) =>
    entry[1].map((value) => ({ [entry[0]]: value })),
  ),
  ...CYCLES,
  ...CYCLES.flatMap((cycle) => [
    { ...cycle, hour: "numeric" },
    ...STYLES.map((timeStyle) => ({ ...cycle, timeStyle })),
  ]),
];

const FORMAT_BAGS: Record<string, Value>[] = [
  ...["long", "short", "narrow"].flatMap((dayPeriod): Record<string, Value>[] => [
    { dayPeriod },
    { hour: "numeric", dayPeriod },
  ]),
  { hour: "numeric", minute: "numeric", second: "numeric" },
  { minute: "numeric", second: "numeric" },
  ...[1, 2, 3].map((fractionalSecondDigits) => ({
    minute: "numeric",
    second: "numeric",
    fractionalSecondDigits,
  })),
];

const KINDS = [
  "PlainDate",
  "PlainTime",
  "PlainDateTime",
  "PlainYearMonth",
  "PlainMonthDay",
  "Instant",
  "DateTimeFormat",
  ...["PlainDate", "PlainTime", "PlainDateTime", "PlainYearMonth", "PlainMonthDay"].map(
    (kind) => `DateTimeFormat.${kind}`,
  ),
];
const CALENDARS = ["iso8601", "gregory"];

interface Sample {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
}

const makeDate = (calendar: string, sample: Sample) =>
  new Temporal.PlainDate(sample.year, sample.month, sample.day, calendar);

const makeTime = (sample: Sample) =>
  new Temporal.PlainTime(sample.hour, sample.minute, sample.second, sample.millisecond);

const makeInstant = (calendar: string, sample: Sample) =>
  makeDate(calendar, sample).toPlainDateTime(makeTime(sample)).toZonedDateTime("UTC").toInstant();

const make = (kind: string, calendar: string, sample: Sample) => {
  const date = makeDate(calendar, sample);
  const time = makeTime(sample);
  if (kind === "PlainDate") return date;
  if (kind === "PlainTime") return time;
  if (kind === "PlainDateTime") return date.toPlainDateTime(time);
  if (kind === "PlainYearMonth") return date.toPlainYearMonth();
  if (kind === "PlainMonthDay") return date.toPlainMonthDay();
  return makeInstant(calendar, sample);
};

const format = (kind: string, calendar: string, sample: Sample, bag: Record<string, Value>) => {
  try {
    if (kind === "DateTimeFormat") {
      const time = Date.UTC(
        sample.year,
        sample.month - 1,
        sample.day,
        sample.hour,
        sample.minute,
        sample.second,
        sample.millisecond,
      );
      return { text: new Intl.DateTimeFormat("en", { timeZone: "UTC", ...bag }).format(time) };
    }
    if (kind.startsWith("DateTimeFormat.")) {
      const formatter = new Intl.DateTimeFormat("en", { timeZone: "UTC", ...bag });
      const object = make(kind.slice("DateTimeFormat.".length), calendar, sample);
      return { text: String(Reflect.apply(formatter.format, formatter, [object])) };
    }
    return { text: make(kind, calendar, sample).toLocaleString("en", bag) };
  } catch (error) {
    return { error: error instanceof Error ? error.name : "Error" };
  }
};

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const render = (field: string, style: string, sample: Sample) => {
  const pad = (value: number) =>
    style === "2-digit" ? String(value).padStart(2, "0").slice(-2) : String(value);
  const weekday = new Temporal.PlainDate(sample.year, sample.month, sample.day).dayOfWeek - 1;
  const named = (name: string) =>
    style === "long" ? name : style === "short" ? name.slice(0, 3) : name.slice(0, 1);
  const hour = sample.hour;
  switch (field) {
    case "year":
      return pad(sample.year);
    case "month":
      return ["numeric", "2-digit"].includes(style)
        ? pad(sample.month)
        : named(MONTHS[sample.month - 1]);
    case "day":
      return pad(sample.day);
    case "weekday":
      return named(WEEKDAYS[weekday]);
    case "era":
      return style === "long" ? "Anno Domini" : style === "short" ? "AD" : "A";
    case "dayPeriod":
      return !style.startsWith("flexible")
        ? hour < 12
          ? "AM"
          : "PM"
        : hour < 12
          ? "in the morning"
          : hour === 12
            ? style === "flexible narrow"
              ? "n"
              : "noon"
            : hour < 18
              ? "in the afternoon"
              : hour < 21
                ? "in the evening"
                : "at night";
    case "minute":
      return pad(sample.minute);
    case "second":
      return pad(sample.second);
    case "fraction":
      return String(sample.millisecond).padStart(3, "0").slice(0, Number(style));
    default: {
      const [cycle, width] = style.split(" ");
      const value =
        cycle === "h23"
          ? hour
          : cycle === "h24"
            ? hour || 24
            : cycle === "h11"
              ? hour % 12
              : hour % 12 || 12;
      return width === "2-digit" ? String(value).padStart(2, "0") : String(value);
    }
  }
};

interface Part {
  field: string;
  style: string;
}

const renderAll = (parts: Part[], sample: Sample) =>
  parts
    .map((part) => (part.field === "literal" ? part.style : render(part.field, part.style, sample)))
    .join("");

const FIRST: Sample = {
  year: 2001,
  month: 11,
  day: 23,
  hour: 14,
  minute: 35,
  second: 47,
  millisecond: 987,
};
const TOKENS: Part[][] = ["weekday", "month", "era"].flatMap((entry) =>
  ["long", "short", "narrow"].map((style) => [{ field: entry, style }]),
);

const getCandidates = (text: string): Part[][] => {
  if (text === "") return [[]];
  const options: { part: Part; length: number }[] = [];
  for (const [part] of TOKENS) {
    const value = render(part.field, part.style, FIRST);
    if (text.startsWith(value) && !/[A-Za-z]/.test(text.charAt(value.length))) {
      options.push({ part, length: value.length });
    }
  }
  if (text.startsWith("AM") || text.startsWith("PM")) {
    options.push({ part: { field: "dayPeriod", style: "short" }, length: 2 });
  }
  for (const style of ["flexible long", "flexible narrow"]) {
    const value = render("dayPeriod", style, FIRST);
    if (text.startsWith(value)) {
      options.push({ part: { field: "dayPeriod", style }, length: value.length });
    }
  }
  const digits = /^\d+/.exec(text)?.[0];
  if (digits !== undefined) {
    const numeric: Part[] = [
      ...["numeric", "2-digit"].flatMap((style) =>
        ["year", "month", "day", "minute", "second"].map((field) => ({ field, style })),
      ),
      ...["h11", "h12", "h23", "h24"].flatMap((cycle) =>
        ["numeric", "2-digit"].map((width) => ({ field: "hour", style: `${cycle} ${width}` })),
      ),
      ...["1", "2", "3"].map((style) => ({ field: "fraction", style })),
    ];
    for (const part of numeric) {
      if (render(part.field, part.style, FIRST) === digits)
        options.push({ part, length: digits.length });
    }
  }
  if (options.length > 0) {
    return options.flatMap((option) =>
      getCandidates(text.slice(option.length)).map((rest) => [option.part, ...rest]),
    );
  }
  const literal = /^[^\dA-Z]+|^[A-Za-z]+/.exec(text)?.[0] ?? text.charAt(0);
  const periodStart = ["in the", "noon", "at night", "n"]
    .map((word) => literal.indexOf(` ${word}`))
    .filter((position) => position >= 0)
    .map((position) => position + 1);
  return [...new Set([literal.length, ...periodStart])].flatMap((length) =>
    getCandidates(text.slice(length)).map((rest) => [
      { field: "literal", style: literal.slice(0, length) },
      ...rest,
    ]),
  );
};

const getSamples = () => {
  let seed = 12345;
  const next = (limit: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % limit;
  };
  return Array.from({ length: 200 }, (_value, position): Sample => {
    const year = position < 3 ? [1583, 2000, 9999][position] : 1583 + next(8417);
    const month = 1 + next(12);
    return {
      year,
      month,
      day: 1 + next(new Temporal.PlainYearMonth(year, month).daysInMonth),
      hour: position % 24,
      minute: next(60),
      second: next(60),
      millisecond: next(1000),
    };
  });
};
const SAMPLES = getSamples();

const merge = (parts: Part[]) => {
  const merged: Part[] = [];
  for (const part of parts) {
    const last = merged.at(-1);
    if (last?.field === "literal" && part.field === "literal") {
      merged[merged.length - 1] = { field: "literal", style: last.style + part.style };
    } else {
      merged.push(part);
    }
  }
  return merged;
};

const getKey = (kind: string, calendar: string, bag: Record<string, Value>) =>
  [
    kind,
    calendar,
    ...KEYS.filter((key) => key in bag).map((key) => `${key}=${String(bag[key])}`),
  ].join("|");

const entries: string[] = [];
for (const kind of KINDS) {
  for (const calendar of kind === "DateTimeFormat" ? ["gregory"] : CALENDARS) {
    for (const bag of kind.startsWith("DateTimeFormat") ? [...BAGS, ...FORMAT_BAGS] : BAGS) {
      const first = format(kind, calendar, FIRST, bag);
      const key = getKey(kind, calendar, bag);
      if (first.error !== undefined) {
        const isSteady = SAMPLES.every(
          (sample) => format(kind, calendar, sample, bag).error === first.error,
        );
        if (isSteady)
          entries.push(`  ${JSON.stringify(key)}: ${JSON.stringify({ error: first.error })},`);
        continue;
      }
      const pattern = getCandidates(first.text)
        .map(merge)
        .find((parts) =>
          SAMPLES.every(
            (sample) => format(kind, calendar, sample, bag).text === renderAll(parts, sample),
          ),
        );
      if (pattern === undefined) {
        if (process.env.DEBUG_FORMATS && key === process.env.DEBUG_FORMATS) {
          const candidates = getCandidates(first.text).map(merge);
          console.error(
            JSON.stringify(first.text),
            candidates.length,
            JSON.stringify(candidates.slice(0, 3)),
          );
          for (const parts of candidates.slice(0, 3)) {
            const bad = SAMPLES.find(
              (sample) => format(kind, calendar, sample, bag).text !== renderAll(parts, sample),
            );
            if (bad)
              console.error(
                JSON.stringify(bad),
                JSON.stringify(format(kind, calendar, bad, bag).text),
                JSON.stringify(renderAll(parts, bad)),
              );
          }
        }
        continue;
      }
      const isZoned = SAMPLES.slice(0, 40).every((sample) => {
        const zoned = format(kind, calendar, sample, { ...bag, timeZone: "America/New_York" });
        if (kind !== "Instant") return zoned.text === renderAll(pattern, sample);
        const shifted = makeInstant(calendar, sample).toZonedDateTimeISO("America/New_York");
        return (
          zoned.text ===
          renderAll(pattern, {
            year: shifted.year,
            month: shifted.month,
            day: shifted.day,
            hour: shifted.hour,
            minute: shifted.minute,
            second: shifted.second,
            millisecond: shifted.millisecond,
          })
        );
      });
      entries.push(
        `  ${JSON.stringify(key)}: ${JSON.stringify({
          fields: pattern.map((part) => part.field),
          styles: pattern.map((part) => part.style),
          isZoned,
        })},`,
      );
    }
  }
}

const header = `// Generated by scripts/record-date-formats.ts from Node ${process.version}. Do not edit.
// How Temporal's toLocaleString formats in English, by the kind of object, its calendar, and the
// options that a bag gives, in a fixed order: the error that it throws, or the fields of its
// pattern with their styles, where a literal's style is its text, and whether the time zone option
// gives an instant's fields and leaves the pattern as it is.

export interface DateFormat {
  error?: string;
  fields?: string[];
  styles?: string[];
  isZoned?: boolean;
}

export const DATE_FORMATS: Record<string, DateFormat> = {
`;
writeFileSync(
  join(import.meta.dirname, "..", "src", "typescript", "date-formats.ts"),
  `${header}${entries.join("\n")}\n};\n`,
);
console.log(entries.length);
