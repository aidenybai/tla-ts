import { getUnitsOf, joinInHalves } from "./units";
import {
  apply,
  caseOf,
  codeUnits,
  defineOperator,
  numeral,
  onLine,
  recordOf,
  setOf,
  string,
  tuple,
  withInnerLines,
} from "./code-store";
import type { HostRealm } from "./realm";
import { CALENDAR_TABLES } from "../calendars";
import { DATE_FORMATS } from "../date-formats";
import { REJECTED_TIME_ZONES, TIME_ZONE_DATA, TIME_ZONES } from "../time-zones";

export interface TimeZoneTextInput {
  readonly cacheKey?: string;
  readonly getText: () => string;
}

interface CachedZoneText {
  readonly names: readonly string[];
  readonly hasSupportedValuesOf: boolean;
}

const zoneTextCache = new Map<string, CachedZoneText>();
const MAX_ZONE_TEXT_CACHE = 1024;
const rejectedZoneCache = new WeakMap<(zone: string) => boolean, Map<string, boolean>>();
const MAX_REJECTED_ZONE_CACHE = 16384;
let cachedSupportedTimeZones: readonly string[] | undefined;

const extractZoneText = (text: string): CachedZoneText => {
  const unique = new Set<string>();
  for (const match of text.matchAll(/["'`]([^"'`\n]{1,60})["'`]/g)) {
    unique.add(match[1].toLowerCase());
    if (match[1].includes("[")) {
      for (const annotation of match[1].matchAll(/\[!?([^\]=]+)\]/g)) {
        unique.add(annotation[1].toLowerCase());
      }
    }
  }
  return { names: [...unique], hasSupportedValuesOf: /\bsupportedValuesOf\b/.test(text) };
};

export const getHostTimeZone = (
  text: string | readonly TimeZoneTextInput[],
  realm: HostRealm,
): { code?: number; text?: string } => {
  let names: string[];
  let hasSupportedValuesOf = false;
  if (typeof text === "string") {
    const extracted = extractZoneText(text);
    names = [...extracted.names];
    hasSupportedValuesOf = extracted.hasSupportedValuesOf;
  } else {
    const unique = new Set<string>();
    for (let i = 0; i < text.length; i++) {
      const item = text[i];
      let extracted: CachedZoneText;
      if (item.cacheKey !== undefined) {
        const cached = zoneTextCache.get(item.cacheKey);
        if (cached !== undefined) {
          extracted = cached;
        } else {
          extracted = extractZoneText(item.getText());
          if (zoneTextCache.size >= MAX_ZONE_TEXT_CACHE) {
            const oldest = zoneTextCache.keys().next().value;
            if (oldest !== undefined) zoneTextCache.delete(oldest);
          }
          zoneTextCache.set(item.cacheKey, extracted);
        }
      } else {
        extracted = extractZoneText(item.getText());
      }
      if (extracted.hasSupportedValuesOf) hasSupportedValuesOf = true;
      for (let j = 0; j < extracted.names.length; j++) unique.add(extracted.names[j]);
    }
    names = [...unique];
  }
  const prefixes = names.filter((name) => /[/+-]$/.test(name));
  const supported =
    hasSupportedValuesOf && realm.getLocale !== undefined
      ? (cachedSupportedTimeZones ??= Intl.supportedValuesOf("timeZone").map((zone) =>
          zone.toLowerCase(),
        ))
      : [];
  const keys = [
    ...new Set([
      ...names,
      ...supported,
      ...Object.keys(TIME_ZONES).filter((key) => prefixes.some((prefix) => key.startsWith(prefix))),
    ]),
  ].sort();
  const entries = keys.filter((key) => Object.hasOwn(TIME_ZONES, key));
  const isRejectedZone = realm.isRejectedZone;
  let zoneRejectMap: Map<string, boolean> | undefined;
  if (isRejectedZone !== undefined) {
    zoneRejectMap = rejectedZoneCache.get(isRejectedZone);
    if (zoneRejectMap === undefined) {
      zoneRejectMap = new Map<string, boolean>();
      rejectedZoneCache.set(isRejectedZone, zoneRejectMap);
    }
  }
  const rejected: string[] = [];
  if (isRejectedZone !== undefined && zoneRejectMap !== undefined) {
    for (let i = 0; i < names.length; i++) {
      const key = names[i];
      if (Object.hasOwn(TIME_ZONES, key)) continue;
      let isRej = zoneRejectMap.get(key);
      if (isRej === undefined) {
        isRej = isRejectedZone(key) === true;
        if (zoneRejectMap.size >= MAX_REJECTED_ZONE_CACHE) zoneRejectMap.clear();
        zoneRejectMap.set(key, isRej);
      }
      if (isRej) rejected.push(key);
    }
  }
  if (prefixes.length > 0) {
    for (let i = 0; i < REJECTED_TIME_ZONES.length; i++) {
      const name = REJECTED_TIME_ZONES[i];
      for (let j = 0; j < prefixes.length; j++) {
        if (name.startsWith(prefixes[j])) {
          rejected.push(name);
          break;
        }
      }
    }
  }
  const getEntry = (key: string) => {
    const table = { ...TIME_ZONES[key], ...TIME_ZONE_DATA[TIME_ZONES[key].data] };
    const days = table.times.map((time) => Math.floor(time / 86400));
    return recordOf([
      ["found", string("zone")],
      ["id", codeUnits(table.id)],
      ["primary", codeUnits(table.primary)],
      ["offsets", tuple(table.offsets.map(numeral))],
      ["days", tuple(days.map(numeral))],
      ["seconds", tuple(table.times.map((time, index) => numeral(time - days[index] * 86400)))],
      ["isFinal", table.isFinal ? "TRUE" : "FALSE"],
      ["rule", tuple(table.rule.map(numeral))],
    ]);
  };
  const arms = [
    ...entries.map((key) => [apply("=", ["key", codeUnits(key)]), getEntry(key)] as const),
    ...(rejected.length === 0
      ? []
      : [
          [
            apply("\\in", ["key", setOf(rejected.map(codeUnits))]),
            recordOf([["found", string("rejected")]]),
          ] as const,
        ]),
  ];
  return arms.length === 0
    ? { text: `HostTimeZone(key) == [found |-> "unknown"]` }
    : {
        code: defineOperator(
          "HostTimeZone",
          ["key"],
          onLine(withInnerLines(caseOf(arms, recordOf([["found", string("unknown")]])), 4), 2),
        ),
      };
};

export const getHostDateFormat = (words: ReadonlySet<string>, realm: HostRealm) => {
  const isTemporal = words.has("Temporal") && words.has("toLocaleString");
  const isFormat = words.has("DateTimeFormat") && words.has("format");
  const entries =
    realm.locale === "en-US" && realm.timeZone === "UTC"
      ? Object.entries(DATE_FORMATS).filter((entry) => {
          const kind = entry[0].slice(0, entry[0].indexOf("|"));
          return kind.startsWith("DateTimeFormat")
            ? isFormat && (kind === "DateTimeFormat" || words.has("Temporal"))
            : isTemporal && (words.has(kind) || words.has(`to${kind}`));
        })
      : [];
  const getEntry = (format: (typeof DATE_FORMATS)[string]) =>
    format.error === undefined
      ? `[found |-> "format", fields |-> <<${(format.fields ?? []).map((field) => `"${field}"`).join(", ")}>>, styles |-> <<${(format.styles ?? []).map((style, index) => (format.fields?.[index] === "literal" ? getUnitsOf(style) : `"${style}"`)).join(", ")}>>, isZoned |-> ${format.isZoned === true ? "TRUE" : "FALSE"}]`
      : `[found |-> "error", error |-> "${format.error}"]`;
  const table = joinInHalves(
    entries.map((entry) => `("${entry[0]}" :> ${getEntry(entry[1])})`),
    (left, right) => `(${left}\n    @@ ${right})`,
  );
  return table === undefined
    ? `HostDateFormat(key) == [found |-> "unknown"]`
    : `HostDateFormat(key) ==\n  LET table == ${table}\n  IN IF key \\in DOMAIN table THEN table[key] ELSE [found |-> "unknown"]`;
};

export const getHostCalendars = (text: string, words: ReadonlySet<string>) => {
  const names = words.has("Temporal")
    ? Object.keys(CALENDAR_TABLES).filter((name) => new RegExp(name, "i").test(text))
    : [];
  const tables = names.map((name, index) => {
    const years = [...CALENDAR_TABLES[name].years].sort((left, right) => left[0] - right[0]);
    const runs = years.reduce<number[][][]>((grouped, year) => {
      const run = grouped.at(-1);
      if (run !== undefined && run[run.length - 1][0] === year[0] - 1) run.push(year);
      else grouped.push([year]);
      return grouped;
    }, []);
    const monthDays = CALENDAR_TABLES[name].monthDays.flatMap((row, code) =>
      row.map((entry, day) => ({
        days: entry[0],
        isKept: entry[1] === (code >> 1) + 1 && entry[2] === code % 2 && entry[3] === day + 1,
      })),
    );
    return {
      units: getUnitsOf(name),
      runs: runs.map((run, position) => ({
        name: `CalendarYears${index + 1}x${position + 1}`,
        first: run[0][0],
        last: run[run.length - 1][0],
        text: `<<${run.map((year) => `[found |-> "year", start |-> ${year[1]}, leap |-> ${year[2]}, long |-> ${year[3]}]`).join(", ")}>>`,
      })),
      monthDays: {
        name: `CalendarMonthDays${index + 1}`,
        kept: `CalendarMonthDaysKept${index + 1}`,
        days: `<<${monthDays.map((entry) => entry.days).join(", ")}>>`,
        isKept: `<<${monthDays.map((entry) => (entry.isKept ? "TRUE" : "FALSE")).join(", ")}>>`,
      },
    };
  });
  const yearArms = tables.flatMap((table) =>
    table.runs.map(
      (run) =>
        `key[1] = ${table.units} /\\ key[2] >= ${run.first} /\\ key[2] <= ${run.last} -> ${run.name}[key[2] - (${run.first - 1})]`,
    ),
  );
  const monthDayArms = tables.map(
    (table) =>
      `key[1] = ${table.units} -> [found |-> "monthDay", days |-> ${table.monthDays.name}[index], isKept |-> ${table.monthDays.kept}[index]]`,
  );
  return [
    ...tables.flatMap((table) => [
      ...table.runs.map((run) => ({
        name: run.name,
        arity: 0,
        text: `${run.name} == ${run.text}`,
      })),
      {
        name: table.monthDays.name,
        arity: 0,
        text: `${table.monthDays.name} == ${table.monthDays.days}`,
      },
      {
        name: table.monthDays.kept,
        arity: 0,
        text: `${table.monthDays.kept} == ${table.monthDays.isKept}`,
      },
    ]),
    {
      name: "HostCalendarYear",
      arity: 1,
      text:
        yearArms.length === 0
          ? `HostCalendarYear(key) == [found |-> "unknown"]`
          : `HostCalendarYear(key) ==\n  CASE ${yearArms.join("\n    [] ")}\n    [] OTHER -> [found |-> "unknown"]`,
    },
    {
      name: "HostCalendarMonthDay",
      arity: 1,
      text:
        monthDayArms.length === 0
          ? `HostCalendarMonthDay(key) == [found |-> "unknown"]`
          : `HostCalendarMonthDay(key) ==\n  LET index == ((key[2] - 1) * 2 + (IF key[3] THEN 1 ELSE 0)) * 30 + key[4] IN\n  CASE ~(key[2] \\in 1..12 /\\ key[4] \\in 1..30) -> [found |-> "unknown"]\n    [] ${monthDayArms.join("\n    [] ")}\n    [] OTHER -> [found |-> "unknown"]`,
    },
  ];
};
