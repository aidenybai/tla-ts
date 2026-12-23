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
import type { HostTimeZones } from "./host-intl-data";
import type { TimeZoneData, TimeZoneTable } from "../time-zones";

const getZoneRecord = (zone: TimeZoneTable, data: TimeZoneData) => {
  const days: number[] = [];
  const seconds: number[] = [];
  for (const time of data.times) {
    const day = Math.floor(time / 86400);
    days.push(numeral(day));
    seconds.push(numeral(time - day * 86400));
  }
  const offsets = data.offsets.map(numeral);
  const rule = data.rule.map(numeral);
  return recordOf([
    ["found", string("zone")],
    ["id", codeUnits(zone.id)],
    ["primary", codeUnits(zone.primary)],
    ["offsets", tuple(offsets)],
    ["days", tuple(days)],
    ["seconds", tuple(seconds)],
    ["isFinal", data.isFinal ? "TRUE" : "FALSE"],
    ["rule", tuple(rule)],
  ]);
};

export const defineHostTimeZone = (host: HostTimeZones) => {
  const arms = [
    ...host.zones.map(
      (item) =>
        [apply("=", ["key", codeUnits(item.key)]), getZoneRecord(item.zone, item.data)] as const,
    ),
    ...(host.rejected.length === 0
      ? []
      : [
          [
            apply("\\in", ["key", setOf(host.rejected.map(codeUnits))]),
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
