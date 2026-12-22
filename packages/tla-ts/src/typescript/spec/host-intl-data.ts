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
  readonly zoneKeys: readonly string[];
  readonly zonePrefixes: readonly string[];
  readonly rejectedPrefixes: readonly string[];
  readonly otherNames: readonly string[];
  readonly hasSupportedValuesOf: boolean;
}

const TIME_ZONE_KEYS = Object.keys(TIME_ZONES);
const PREFIX_TO_ZONES = new Map<string, string[]>();
const PREFIX_TO_REJECTED = new Map<string, string[]>();
for (let i = 0; i < TIME_ZONE_KEYS.length; i++) {
  const key = TIME_ZONE_KEYS[i];
  for (let j = 0; j < key.length; j++) {
    const ch = key.charCodeAt(j);
    if (ch === 47 || ch === 43 || ch === 45) {
      const prefix = key.slice(0, j + 1);
      let list = PREFIX_TO_ZONES.get(prefix);
      if (list === undefined) {
        list = [];
        PREFIX_TO_ZONES.set(prefix, list);
      }
      list.push(key);
    }
  }
}
for (let i = 0; i < REJECTED_TIME_ZONES.length; i++) {
  const key = REJECTED_TIME_ZONES[i];
  for (let j = 0; j < key.length; j++) {
    const ch = key.charCodeAt(j);
    if (ch === 47 || ch === 43 || ch === 45) {
      const prefix = key.slice(0, j + 1);
      let list = PREFIX_TO_REJECTED.get(prefix);
      if (list === undefined) {
        list = [];
        PREFIX_TO_REJECTED.set(prefix, list);
      }
      list.push(key);
    }
  }
}

const zoneTextCache = new Map<string, CachedZoneText>();
const MAX_ZONE_TEXT_CACHE = 1024;
const rejectedZoneCache = new WeakMap<(zone: string) => boolean, Map<string, boolean>>();
const rejectedFileCache = new WeakMap<(zone: string) => boolean, Map<string, readonly string[]>>();
const MAX_REJECTED_ZONE_CACHE = 16384;
const MAX_REJECTED_FILE_CACHE = 1024;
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
  const zoneKeys: string[] = [];
  const zonePrefixes: string[] = [];
  const rejectedPrefixes: string[] = [];
  const otherNames: string[] = [];
  for (const name of unique) {
    if (Object.hasOwn(TIME_ZONES, name)) {
      zoneKeys.push(name);
    } else {
      otherNames.push(name);
    }
    const last = name.charCodeAt(name.length - 1);
    if (last === 47 || last === 43 || last === 45) {
      if (PREFIX_TO_ZONES.has(name)) zonePrefixes.push(name);
      if (PREFIX_TO_REJECTED.has(name)) rejectedPrefixes.push(name);
    }
  }
  return {
    zoneKeys,
    zonePrefixes,
    rejectedPrefixes,
    otherNames,
    hasSupportedValuesOf: /\bsupportedValuesOf\b/.test(text),
  };
};

export const getHostTimeZone = (
  text: string | readonly TimeZoneTextInput[],
  realm: HostRealm,
): { code?: number; text?: string } => {
  const isRejectedZone = realm.isRejectedZone;
  const entrySet = new Set<string>();
  const rejectedPrefixSet = new Set<string>();
  let rejectedSet: Set<string> | undefined;
  let otherUnique: Set<string> | undefined;
  let zoneRejectMap: Map<string, boolean> | undefined;
  let fileRejectMap: Map<string, readonly string[]> | undefined;
  if (isRejectedZone !== undefined) {
    zoneRejectMap = rejectedZoneCache.get(isRejectedZone);
    if (zoneRejectMap === undefined) {
      zoneRejectMap = new Map<string, boolean>();
      rejectedZoneCache.set(isRejectedZone, zoneRejectMap);
    }
    fileRejectMap = rejectedFileCache.get(isRejectedZone);
    if (fileRejectMap === undefined) {
      fileRejectMap = new Map<string, readonly string[]>();
      rejectedFileCache.set(isRejectedZone, fileRejectMap);
    }
  }
  let hasSupportedValuesOf = false;
  const ingest = (extracted: CachedZoneText, cacheKey?: string) => {
    if (extracted.hasSupportedValuesOf) hasSupportedValuesOf = true;
    const zKeys = extracted.zoneKeys;
    for (let j = 0; j < zKeys.length; j++) entrySet.add(zKeys[j]);
    const zPrefixes = extracted.zonePrefixes;
    for (let j = 0; j < zPrefixes.length; j++) {
      const matched = PREFIX_TO_ZONES.get(zPrefixes[j]);
      if (matched !== undefined) {
        for (let k = 0; k < matched.length; k++) entrySet.add(matched[k]);
      }
    }
    const rPrefixes = extracted.rejectedPrefixes;
    for (let j = 0; j < rPrefixes.length; j++) rejectedPrefixSet.add(rPrefixes[j]);
    if (isRejectedZone !== undefined) {
      if (cacheKey !== undefined && fileRejectMap !== undefined) {
        let fileRej = fileRejectMap.get(cacheKey);
        if (fileRej === undefined) {
          const others = extracted.otherNames;
          const found: string[] = [];
          for (let j = 0; j < others.length; j++) {
            const key = others[j];
            let isRej = zoneRejectMap!.get(key);
            if (isRej === undefined) {
              isRej = isRejectedZone(key) === true;
              if (zoneRejectMap!.size >= MAX_REJECTED_ZONE_CACHE) zoneRejectMap!.clear();
              zoneRejectMap!.set(key, isRej);
            }
            if (isRej) found.push(key);
          }
          fileRej = found;
          if (fileRejectMap.size >= MAX_REJECTED_FILE_CACHE) {
            const oldest = fileRejectMap.keys().next().value;
            if (oldest !== undefined) fileRejectMap.delete(oldest);
          }
          fileRejectMap.set(cacheKey, fileRej);
        }
        if (fileRej.length > 0) {
          rejectedSet ??= new Set<string>();
          for (let j = 0; j < fileRej.length; j++) rejectedSet.add(fileRej[j]);
        }
      } else {
        otherUnique ??= new Set<string>();
        const others = extracted.otherNames;
        for (let j = 0; j < others.length; j++) otherUnique.add(others[j]);
      }
    }
  };
  if (typeof text === "string") {
    ingest(extractZoneText(text));
  } else {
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
      ingest(extracted, item.cacheKey);
    }
  }
  if (hasSupportedValuesOf && realm.getLocale !== undefined) {
    const supported = (cachedSupportedTimeZones ??= Intl.supportedValuesOf("timeZone").map((zone) =>
      zone.toLowerCase(),
    ));
    for (let i = 0; i < supported.length; i++) {
      const zone = supported[i];
      if (Object.hasOwn(TIME_ZONES, zone)) entrySet.add(zone);
    }
  }
  const entries = entrySet.size === 0 ? [] : [...entrySet].sort();
  const rejected: string[] = rejectedSet === undefined ? [] : [...rejectedSet];
  if (isRejectedZone !== undefined && otherUnique !== undefined && otherUnique.size > 0) {
    for (const key of otherUnique) {
      let isRej = zoneRejectMap!.get(key);
      if (isRej === undefined) {
        isRej = isRejectedZone(key) === true;
        if (zoneRejectMap!.size >= MAX_REJECTED_ZONE_CACHE) zoneRejectMap!.clear();
        zoneRejectMap!.set(key, isRej);
      }
      if (isRej && (rejectedSet === undefined || !rejectedSet.has(key))) rejected.push(key);
    }
  }
  if (rejectedPrefixSet.size > 0) {
    const rPrefixes = [...rejectedPrefixSet];
    for (let i = 0; i < REJECTED_TIME_ZONES.length; i++) {
      const name = REJECTED_TIME_ZONES[i];
      for (let j = 0; j < rPrefixes.length; j++) {
        if (name.startsWith(rPrefixes[j])) {
          rejected.push(name);
          break;
        }
      }
    }
  }
  const getEntry = (key: string) => {
    const zone = TIME_ZONES[key];
    const data = TIME_ZONE_DATA[zone.data];
    const times = data.times;
    const tLen = times.length;
    // eslint-disable-next-line unicorn/no-new-array
    const dayNodes = new Array<number>(tLen);
    // eslint-disable-next-line unicorn/no-new-array
    const secondNodes = new Array<number>(tLen);
    for (let i = 0; i < tLen; i++) {
      const t = times[i];
      const d = Math.floor(t / 86400);
      dayNodes[i] = numeral(d);
      secondNodes[i] = numeral(t - d * 86400);
    }
    const offsets = data.offsets;
    const oLen = offsets.length;
    // eslint-disable-next-line unicorn/no-new-array
    const offsetNodes = new Array<number>(oLen);
    for (let i = 0; i < oLen; i++) offsetNodes[i] = numeral(offsets[i]);
    const rule = data.rule;
    const rLen = rule.length;
    // eslint-disable-next-line unicorn/no-new-array
    const ruleNodes = new Array<number>(rLen);
    for (let i = 0; i < rLen; i++) ruleNodes[i] = numeral(rule[i]);
    return recordOf([
      ["found", string("zone")],
      ["id", codeUnits(zone.id)],
      ["primary", codeUnits(zone.primary)],
      ["offsets", tuple(offsetNodes)],
      ["days", tuple(dayNodes)],
      ["seconds", tuple(secondNodes)],
      ["isFinal", data.isFinal ? "TRUE" : "FALSE"],
      ["rule", tuple(ruleNodes)],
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
