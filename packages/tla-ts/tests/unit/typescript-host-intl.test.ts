import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import {
  getCanonicalLocaleAnswer,
  getIntlAnswer,
  getLocaleAnswer,
  NUMBER_FORMAT_SLOTS,
  PLURAL_RULES_SLOTS,
} from "../../src/typescript/spec/host-intl";
import { getHostIntl } from "../../src/typescript/spec/intl";
import {
  applyFunction,
  createModelValue,
  createRecord,
  createSet,
  createTuple,
  valuesEqual,
  type Value,
} from "../../src/values";

type Field = string | number | boolean | undefined;

interface PluralOptions {
  [option: string]: string | number;
}

interface Mutation {
  name: string;
  base: Value;
  mutated: Value;
}

type Parsed = { kind: "value"; value: Value } | { kind: "pairs"; pairs: [Value, Value][] };

const DEFAULTS = new Intl.DateTimeFormat().resolvedOptions();
const TIME = Date.UTC(2024, 1, 3, 15, 4, 5, 678);
const DAY = 86_400_000;

const getUnits = (text: string) =>
  createTuple(Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)));
const getField = (field: Field): Value =>
  field === undefined
    ? createModelValue("Empty")
    : typeof field === "string"
      ? getUnits(field)
      : field;
const getFields = (fields: readonly Field[]) => createTuple(fields.map(getField));
const getLocales = (...tags: string[]) => createTuple(tags.map(getUnits));
const getNumber = (value: number) =>
  createTuple([
    "number",
    getUnits(Object.is(value, -0) ? "0" : String(value)),
    Object.is(value, -0),
  ]);
const getKey = (service: string, config: Value[], method: string, args: Value[]) =>
  createTuple([service, createTuple(config), method, createTuple(args)]);
const getAnswer = (key: Value) => getIntlAnswer(DEFAULTS.timeZone, key);

const getWith = (fields: readonly Field[], index: number, field: Field) =>
  fields.map((value, position) => (position === index ? field : value));

const expectRead = (mutation: Mutation) => {
  const base = getAnswer(mutation.base);
  const mutated = getAnswer(mutation.mutated);
  if (base === undefined || mutated === undefined) {
    throw new Error(`${mutation.name}: no answer`);
  }
  expect(valuesEqual(base, mutated)).toBe(false);
};

const expectRejected = (mutation: Mutation) => {
  expect(getAnswer(mutation.base)).toBeDefined();
  expect(getAnswer(mutation.mutated)).toBeUndefined();
};

const getResolvedField = (value: unknown): Field =>
  typeof value === "string" || typeof value === "number"
    ? value
    : value === false
      ? "false"
      : undefined;

const getNumberSlots = (options: Intl.NumberFormatOptions) => {
  const resolved = new Intl.NumberFormat("en-US", options).resolvedOptions();
  return NUMBER_FORMAT_SLOTS.map((slot) =>
    slot === "currencySign"
      ? resolved.style === "currency"
        ? (options.currencySign ?? "standard")
        : undefined
      : getResolvedField(Reflect.get(resolved, slot)),
  );
};

const getPluralSlots = (options: PluralOptions) => {
  const rules: Intl.PluralRules = Reflect.construct(Intl.PluralRules, ["en-US", options]);
  const resolved = rules.resolvedOptions();
  return PLURAL_RULES_SLOTS.map((slot) => getResolvedField(Reflect.get(resolved, slot)));
};

const getNumberFormatKey = (
  slots: Field[],
  value: Value,
  head: Field[] = ["best fit", undefined],
) =>
  getKey(
    "NumberFormat",
    [getLocales("en-US"), ...head.map(getField), getFields(slots)],
    "formatToParts",
    [value],
  );

const NUMBER_SLOT_CASES: [string, Intl.NumberFormatOptions, Intl.NumberFormatOptions, number][] = [
  ["style", { maximumFractionDigits: 2 }, { style: "percent", maximumFractionDigits: 2 }, 0.5],
  [
    "currency",
    { style: "currency", currency: "USD" },
    { style: "currency", currency: "EUR" },
    -1.5,
  ],
  [
    "currencyDisplay",
    { style: "currency", currency: "USD" },
    { style: "currency", currency: "USD", currencyDisplay: "code" },
    -1.5,
  ],
  [
    "currencySign",
    { style: "currency", currency: "USD" },
    { style: "currency", currency: "USD", currencySign: "accounting" },
    -1.5,
  ],
  ["unit", { style: "unit", unit: "meter" }, { style: "unit", unit: "liter" }, 2],
  [
    "unitDisplay",
    { style: "unit", unit: "meter" },
    { style: "unit", unit: "meter", unitDisplay: "long" },
    2,
  ],
  ["minimumIntegerDigits", {}, { minimumIntegerDigits: 3 }, 2],
  [
    "minimumFractionDigits",
    { maximumFractionDigits: 3 },
    { minimumFractionDigits: 2, maximumFractionDigits: 3 },
    2,
  ],
  ["maximumFractionDigits", {}, { maximumFractionDigits: 1 }, 2.25],
  [
    "minimumSignificantDigits",
    { maximumSignificantDigits: 5 },
    { minimumSignificantDigits: 3, maximumSignificantDigits: 5 },
    2,
  ],
  [
    "maximumSignificantDigits",
    { maximumSignificantDigits: 5 },
    { maximumSignificantDigits: 2 },
    2.25,
  ],
  ["useGrouping", {}, { useGrouping: false }, 12345],
  ["useGrouping", {}, { useGrouping: "min2" }, 1234],
  [
    "notation",
    { maximumFractionDigits: 0 },
    { notation: "scientific", maximumFractionDigits: 0 },
    12345,
  ],
  [
    "compactDisplay",
    { notation: "compact" },
    { notation: "compact", compactDisplay: "long" },
    12345,
  ],
  ["signDisplay", {}, { signDisplay: "always" }, 2],
  [
    "roundingIncrement",
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    { minimumFractionDigits: 2, maximumFractionDigits: 2, roundingIncrement: 5 },
    1.23,
  ],
  [
    "roundingMode",
    { maximumFractionDigits: 0 },
    { maximumFractionDigits: 0, roundingMode: "floor" },
    1.5,
  ],
  [
    "roundingPriority",
    { maximumFractionDigits: 2, maximumSignificantDigits: 2, roundingPriority: "lessPrecision" },
    { maximumFractionDigits: 2, maximumSignificantDigits: 2, roundingPriority: "morePrecision" },
    1.234,
  ],
  [
    "trailingZeroDisplay",
    { minimumFractionDigits: 2 },
    { minimumFractionDigits: 2, trailingZeroDisplay: "stripIfInteger" },
    2,
  ],
];

const PLURAL_SLOT_CASES: [string, PluralOptions, PluralOptions][] = [
  ["type", {}, { type: "ordinal" }],
  ["notation", { notation: "scientific" }, { notation: "engineering" }],
  ["compactDisplay", { notation: "compact" }, { notation: "compact", compactDisplay: "long" }],
  ["minimumIntegerDigits", {}, { minimumIntegerDigits: 3 }],
  [
    "minimumFractionDigits",
    { maximumFractionDigits: 3 },
    { minimumFractionDigits: 1, maximumFractionDigits: 3 },
  ],
  ["maximumFractionDigits", {}, { maximumFractionDigits: 1 }],
  [
    "minimumSignificantDigits",
    { maximumSignificantDigits: 5 },
    { minimumSignificantDigits: 2, maximumSignificantDigits: 5 },
  ],
  ["maximumSignificantDigits", { maximumSignificantDigits: 5 }, { maximumSignificantDigits: 2 }],
  [
    "roundingIncrement",
    { minimumFractionDigits: 2, maximumFractionDigits: 2 },
    { minimumFractionDigits: 2, maximumFractionDigits: 2, roundingIncrement: 5 },
  ],
  ["roundingMode", {}, { roundingMode: "floor" }],
  [
    "roundingPriority",
    { maximumFractionDigits: 2, maximumSignificantDigits: 2, roundingPriority: "lessPrecision" },
    { maximumFractionDigits: 2, maximumSignificantDigits: 2, roundingPriority: "morePrecision" },
  ],
  ["trailingZeroDisplay", {}, { trailingZeroDisplay: "stripIfInteger" }],
];

const DATE_TIME_FIELDS: [string, Field][] = [
  ["localeMatcher", "x"],
  ["calendar", "buddhist"],
  ["numberingSystem", "arab"],
  ["hour12", false],
  ["hourCycle", "h23"],
  ["timeZone", "Asia/Tokyo"],
  ["weekday", "long"],
  ["era", "short"],
  ["year", "2-digit"],
  ["month", "long"],
  ["day", "2-digit"],
  ["dayPeriod", "long"],
  ["hour", "2-digit"],
  ["minute", "2-digit"],
  ["second", "2-digit"],
  ["fractionalSecondDigits", 2],
  ["timeZoneName", "short"],
  ["formatMatcher", "x"],
  ["dateStyle", "full"],
  ["timeStyle", "full"],
];
const NO_DATE_TIME_FIELDS = DATE_TIME_FIELDS.map((): Field => undefined);

const HOUR_FIELDS = getWith(NO_DATE_TIME_FIELDS, 12, "numeric");

const getDateTimeMutations = (
  getKeyOf: (fields: Field[]) => Value,
): (Mutation & { isRejected: boolean })[] =>
  DATE_TIME_FIELDS.map((entry, index) => {
    const base = index === 3 || index === 4 ? HOUR_FIELDS : NO_DATE_TIME_FIELDS;
    return {
      name: entry[0],
      base: getKeyOf(base),
      mutated: getKeyOf(getWith(base, index, entry[1])),
      isRejected: entry[1] === "x",
    };
  });

const INSTANT = createTuple(["Instant", getUnits(String(BigInt(TIME) * 1_000_000n))]);

const getTemporalKey = (kind: string, fields: Field[]) =>
  createTuple([kind, ...fields.map(getField)]);

const ZONED = [String(BigInt(TIME) * 1_000_000n), "UTC", "gregory"];
const getTemporalCases = (kind: string, fields: Field[], mutations: Field[]) =>
  mutations.map((field, index): [string, number, Field[], Field[]] => [
    kind,
    index,
    fields,
    getWith(fields, index, field),
  ]);

const TEMPORAL_READ_CASES = [
  ...getTemporalCases("PlainDate", [2024, 2, 3, "gregory"], [2025, 3, 4, "buddhist"]),
  ...getTemporalCases("PlainYearMonth", [2024, 2, 1, "gregory"], [2025, 3, 1, "buddhist"]),
  ...getTemporalCases("PlainMonthDay", [1972, 2, 3, "gregory"], [1972, 3, 4, "buddhist"]),
  ...getTemporalCases(
    "PlainDateTime",
    [2024, 2, 3, 15, 4, 5, 678, 9, 10, "gregory"],
    [2025, 3, 4, 16, 5, 6, 678, 9, 10, "buddhist"],
  ),
  ...getTemporalCases("PlainTime", [15, 4, 5, 678, 9, 10], [16, 5, 6, 678, 9, 10]),
  ...getTemporalCases("ZonedDateTime", ZONED, ["0", "Asia/Tokyo", "buddhist"]),
  ...getTemporalCases("Instant", [ZONED[0]], ["0"]),
].filter((entry) => entry[2][entry[1]] !== entry[3][entry[1]]);

const TEMPORAL_REJECTED_CASES = [
  ...getTemporalCases("PlainYearMonth", [2024, 2, 1, "gregory"], [2024, 2, 31, "gregory"]),
  ...getTemporalCases("PlainMonthDay", [1972, 2, 3, "gregory"], [300000, 2, 3, "gregory"]),
  ...getTemporalCases(
    "PlainDateTime",
    [2024, 2, 3, 15, 4, 5, 678, 9, 10, "gregory"],
    [2024, 2, 3, 15, 4, 5, 1000, 1000, 1000, "gregory"],
  ),
  ...getTemporalCases("PlainTime", [15, 4, 5, 678, 9, 10], [15, 4, 5, 1000, 1000, 1000]),
].filter((entry) => entry[2][entry[1]] !== entry[3][entry[1]]);

const getTemporalFormatKey = (temporal: Value, fields: Field[] = NO_DATE_TIME_FIELDS) =>
  getKey("Temporal", [getLocales("en-US"), getFields(fields)], "toLocaleString", [temporal]);

const DURATION = ["1", "1", "1", "1", "1", "1", "1", "1", "1", "1"];
const getDuration = (fields: readonly string[]) =>
  createTuple(["duration", createTuple(fields.map(getUnits))]);
const getDurationFormatKey = (
  units: Field[],
  duration: readonly string[],
  head: Field[] = ["best fit", undefined, undefined],
  digits: Field = undefined,
) =>
  getKey(
    "DurationFormat",
    [getLocales("en-US"), ...head.map(getField), getFields(units), getField(digits)],
    "formatToParts",
    [getDuration(duration)],
  );
const NO_DURATION_UNITS = Array.from({ length: 20 }, (): Field => undefined);

const getServiceKey = (
  service: string,
  fields: Field[],
  method: string,
  args: Value[],
  locales = getLocales("en-US"),
) => getKey(service, [locales, getFields(fields)], method, args);

const getOptionMutations = (
  service: string,
  base: Field[],
  method: string,
  cases: [string, number, Field, Value[]][],
) =>
  cases.map((entry): Mutation => ({
    name: `${service} ${entry[0]}`,
    base: getServiceKey(service, base, method, entry[3]),
    mutated: getServiceKey(service, getWith(base, entry[1], entry[2]), method, entry[3]),
  }));

describe("passes each field of a key to the host's Intl", () => {
  describe("a NumberFormat's", () => {
    it.each(NUMBER_SLOT_CASES)("%s", (slot, options, mutated, value) => {
      const base = getNumberSlots(options);
      const slots = getNumberSlots(mutated);
      expect(NUMBER_FORMAT_SLOTS.filter((_slot, index) => base[index] !== slots[index])).toEqual([
        slot,
      ]);
      expectRead({
        name: slot,
        base: getNumberFormatKey(base, getNumber(value)),
        mutated: getNumberFormatKey(slots, getNumber(value)),
      });
    });

    it("reads its requested locales and its numbering system", () => {
      const slots = getNumberSlots({});
      const base = getNumberFormatKey(slots, getNumber(1234.5));
      expectRead({
        name: "locales",
        base,
        mutated: getKey(
          "NumberFormat",
          [getLocales("de-DE"), getField("best fit"), getField(undefined), getFields(slots)],
          "formatToParts",
          [getNumber(1234.5)],
        ),
      });
      expectRead({
        name: "numberingSystem",
        base,
        mutated: getNumberFormatKey(slots, getNumber(1234.5), ["best fit", "arab"]),
      });
    });

    it("passes its locale matcher, which V8 rejects where it isn't one", () => {
      const slots = getNumberSlots({});
      expectRejected({
        name: "localeMatcher",
        base: getNumberFormatKey(slots, getNumber(1)),
        mutated: getNumberFormatKey(slots, getNumber(1), ["x", undefined]),
      });
    });

    it.each([
      ["a Number", getNumber(1.5), getNumber(2.5)],
      ["-0", getNumber(0), getNumber(-0)],
      ["NaN", getNumber(1), getNumber(Number.NaN)],
      ["Infinity", getNumber(1), getNumber(Number.NEGATIVE_INFINITY)],
      [
        "a large BigInt",
        createTuple(["bigint", getUnits("123456789012345678901234567890")]),
        createTuple(["bigint", getUnits("123456789012345678901234567891")]),
      ],
      [
        "a decimal string",
        createTuple(["string", getUnits("12345678901234567890.5")]),
        createTuple(["string", getUnits("12345678901234567890.25")]),
      ],
    ])("reads %s exactly", (name, base, mutated) => {
      const slots = getNumberSlots({ maximumFractionDigits: 3 });
      expectRead({
        name,
        base: getNumberFormatKey(slots, base),
        mutated: getNumberFormatKey(slots, mutated),
      });
    });

    it("reads both ends of a range", () => {
      const slots = getNumberSlots({});
      const getRange = (start: number, end: number) =>
        getKey(
          "NumberFormat",
          [getLocales("en-US"), getField("best fit"), getField(undefined), getFields(slots)],
          "formatRangeToParts",
          [getNumber(start), getNumber(end)],
        );
      expectRead({ name: "start", base: getRange(1, 3), mutated: getRange(2, 3) });
      expectRead({ name: "end", base: getRange(1, 3), mutated: getRange(1, 4) });
    });

    it("stops where its slots aren't what V8 resolves from them", () => {
      const slots = getNumberSlots({});
      expect(getAnswer(getNumberFormatKey(getWith(slots, 1, "USD"), getNumber(1)))).toBeUndefined();
    });
  });

  describe("a PluralRules'", () => {
    const getPluralKey = (
      slots: Field[],
      method: string,
      args: Value[],
      matcher: Field = "best fit",
      locales = getLocales("en-US"),
    ) => getKey("PluralRules", [locales, getField(matcher), getFields(slots)], method, args);

    it.each(PLURAL_SLOT_CASES)("%s", (slot, options, mutated) => {
      const base = getPluralSlots(options);
      const slots = getPluralSlots(mutated);
      expect(PLURAL_RULES_SLOTS.filter((_slot, index) => base[index] !== slots[index])).toEqual([
        slot,
      ]);
      expectRead({
        name: slot,
        base: getPluralKey(base, "resolvedOptions", []),
        mutated: getPluralKey(slots, "resolvedOptions", []),
      });
    });

    it("selects by its type and its digits, and by its argument", () => {
      const slots = getPluralSlots({});
      expectRead({
        name: "type",
        base: getPluralKey(slots, "select", [getNumber(2)]),
        mutated: getPluralKey(getPluralSlots({ type: "ordinal" }), "select", [getNumber(2)]),
      });
      expectRead({
        name: "value",
        base: getPluralKey(slots, "select", [getNumber(1)]),
        mutated: getPluralKey(slots, "select", [getNumber(2)]),
      });
      expectRead({
        name: "range",
        base: getPluralKey(
          slots,
          "selectRange",
          [getNumber(0), getNumber(1)],
          "best fit",
          getLocales("fr"),
        ),
        mutated: getPluralKey(
          slots,
          "selectRange",
          [getNumber(1), getNumber(2)],
          "best fit",
          getLocales("fr"),
        ),
      });
      expectRejected({
        name: "localeMatcher",
        base: getPluralKey(slots, "select", [getNumber(1)]),
        mutated: getPluralKey(slots, "select", [getNumber(1)], "x"),
      });
    });
  });

  describe("a DurationFormat's", () => {
    const unitCases = ["years", "months", "weeks", "days", "hours", "minutes", "seconds"]
      .map((unit, index): [string, number, Field] => [unit, index * 2, "narrow"])
      .concat(
        ["milliseconds", "microseconds", "nanoseconds"].map((unit, index) => [
          unit,
          14 + index * 2,
          "narrow",
        ]),
      );

    it.each(unitCases)("style of %s", (_unit, index, style) => {
      expectRead({
        name: "style",
        base: getDurationFormatKey(NO_DURATION_UNITS, DURATION),
        mutated: getDurationFormatKey(getWith(NO_DURATION_UNITS, index, style), DURATION),
      });
    });

    it.each(unitCases)("display of %s", (_unit, index) => {
      const duration = getWith(DURATION, index / 2, "0").map(String);
      expectRead({
        name: "display",
        base: getDurationFormatKey(NO_DURATION_UNITS, duration),
        mutated: getDurationFormatKey(getWith(NO_DURATION_UNITS, index + 1, "always"), duration),
      });
    });

    it.each(DURATION.map((_field, index) => index))("field %i of the duration", (index) => {
      expectRead({
        name: "field",
        base: getDurationFormatKey(NO_DURATION_UNITS, DURATION),
        mutated: getDurationFormatKey(NO_DURATION_UNITS, getWith(DURATION, index, "2").map(String)),
      });
    });

    it("reads its numbering system, its style, and its fractional digits", () => {
      const duration = ["0", "0", "0", "0", "1", "2", "3", "456", "0", "0"];
      expectRead({
        name: "numberingSystem",
        base: getDurationFormatKey(NO_DURATION_UNITS, DURATION),
        mutated: getDurationFormatKey(NO_DURATION_UNITS, DURATION, ["best fit", "arab", undefined]),
      });
      expectRead({
        name: "style",
        base: getDurationFormatKey(NO_DURATION_UNITS, DURATION),
        mutated: getDurationFormatKey(NO_DURATION_UNITS, DURATION, ["best fit", undefined, "long"]),
      });
      expectRead({
        name: "fractionalDigits",
        base: getDurationFormatKey(NO_DURATION_UNITS, duration, ["best fit", undefined, "digital"]),
        mutated: getDurationFormatKey(
          NO_DURATION_UNITS,
          duration,
          ["best fit", undefined, "digital"],
          1,
        ),
      });
      expectRejected({
        name: "localeMatcher",
        base: getDurationFormatKey(NO_DURATION_UNITS, DURATION),
        mutated: getDurationFormatKey(NO_DURATION_UNITS, DURATION, ["x", undefined, undefined]),
      });
    });
  });

  describe("a DateTimeFormat's", () => {
    const getFormatKey = (fields: Field[]) =>
      getServiceKey("DateTimeFormat", fields, "formatToParts", [getNumber(TIME)]);

    it.each(getDateTimeMutations(getFormatKey))("$name", (mutation) => {
      if (mutation.isRejected) expectRejected(mutation);
      else expectRead(mutation);
    });

    it("reads its time and each end of a range", () => {
      expectRead({
        name: "time",
        base: getFormatKey(NO_DATE_TIME_FIELDS),
        mutated: getServiceKey("DateTimeFormat", NO_DATE_TIME_FIELDS, "formatToParts", [
          getNumber(TIME + DAY),
        ]),
      });
      const getRange = (start: number, end: number) =>
        getServiceKey("DateTimeFormat", NO_DATE_TIME_FIELDS, "formatRangeToParts", [
          getNumber(start),
          getNumber(end),
        ]);
      expectRead({
        name: "start",
        base: getRange(TIME, TIME + DAY),
        mutated: getRange(TIME - DAY, TIME + DAY),
      });
      expectRead({
        name: "end",
        base: getRange(TIME, TIME + DAY),
        mutated: getRange(TIME, TIME + 2 * DAY),
      });
    });
  });

  describe("a Date's", () => {
    const getDateKey = (fields: Field[], method = "toLocaleString", time = TIME) =>
      getServiceKey("Date", fields, method, [getNumber(time)]);

    it.each(getDateTimeMutations((fields) => getDateKey(fields)))("$name", (mutation) => {
      expectRead(mutation);
    });

    it("reads its method and its time", () => {
      expectRead({
        name: "method",
        base: getDateKey(NO_DATE_TIME_FIELDS),
        mutated: getDateKey(NO_DATE_TIME_FIELDS, "toLocaleTimeString"),
      });
      expectRead({
        name: "time",
        base: getDateKey(NO_DATE_TIME_FIELDS),
        mutated: getDateKey(NO_DATE_TIME_FIELDS, "toLocaleString", TIME + 1000),
      });
    });
  });

  describe("a Temporal object's", () => {
    it.each(getDateTimeMutations((fields) => getTemporalFormatKey(INSTANT, fields)))(
      "$name",
      (mutation) => {
        expectRead(mutation);
      },
    );

    it.each(TEMPORAL_READ_CASES)("%s field %i", (kind, _index, base, mutated) => {
      expectRead({
        name: kind,
        base: getTemporalFormatKey(getTemporalKey(kind, base)),
        mutated: getTemporalFormatKey(getTemporalKey(kind, mutated)),
      });
    });

    it.each(TEMPORAL_REJECTED_CASES)(
      "passes %s field %i, which Temporal rejects out of range",
      (kind, _index, base, mutated) => {
        expectRejected({
          name: kind,
          base: getTemporalFormatKey(getTemporalKey(kind, base)),
          mutated: getTemporalFormatKey(getTemporalKey(kind, mutated)),
        });
      },
    );
  });

  it.each([
    ...getOptionMutations(
      "Collator",
      [undefined, undefined, undefined, undefined, undefined, undefined, undefined],
      "compare",
      [
        ["usage", 0, "search", [getUnits("ä"), getUnits("ae")]],
        ["collation", 2, "phonebk", [getUnits("ä"), getUnits("ad")]],
        ["numeric", 3, true, [getUnits("2"), getUnits("10")]],
        ["caseFirst", 4, "upper", [getUnits("a"), getUnits("A")]],
        ["sensitivity", 5, "base", [getUnits("a"), getUnits("á")]],
        ["ignorePunctuation", 6, true, [getUnits("a-b"), getUnits("ab")]],
      ],
    ).map((mutation) => ({
      ...mutation,
      base: setLocales(mutation.base, "de"),
      mutated: setLocales(mutation.mutated, "de"),
    })),
    ...getOptionMutations("ListFormat", [undefined, undefined, undefined], "formatToParts", [
      ["type", 1, "disjunction", [createTuple([getUnits("a"), getUnits("b"), getUnits("c")])]],
      ["style", 2, "narrow", [createTuple([getUnits("a"), getUnits("b"), getUnits("c")])]],
    ]),
    ...getOptionMutations(
      "RelativeTimeFormat",
      [undefined, undefined, undefined, undefined],
      "formatToParts",
      [
        ["numberingSystem", 1, "arab", [getNumber(3), getUnits("day")]],
        ["style", 2, "narrow", [getNumber(3), getUnits("month")]],
        ["numeric", 3, "auto", [getNumber(1), getUnits("day")]],
      ],
    ),
    ...getOptionMutations(
      "DisplayNames",
      [undefined, undefined, "language", undefined, undefined],
      "of",
      [
        ["style", 1, "narrow", [getUnits("en-US")]],
        ["type", 2, "region", [getUnits("de")]],
        ["fallback", 3, "none", [getUnits("xx")]],
        ["languageDisplay", 4, "standard", [getUnits("en-US")]],
      ],
    ),
  ])("$name", (mutation) => {
    expectRead(mutation);
  });

  it.each<[string, number, string, Value[]]>([
    ["Collator", 7, "compare", [getUnits("a"), getUnits("b")]],
    ["ListFormat", 3, "formatToParts", [createTuple([getUnits("a")])]],
    ["RelativeTimeFormat", 4, "formatToParts", [getNumber(1), getUnits("day")]],
    ["Segmenter", 2, "segment", [getUnits("a b")]],
  ])(
    "passes a %s's locale matcher, which V8 rejects where it isn't one",
    (service, count, method, args) => {
      const fields = Array.from({ length: count }, (): Field => undefined);
      const matcher = service === "Collator" ? 1 : 0;
      expectRejected({
        name: service,
        base: getServiceKey(service, fields, method, args),
        mutated: getServiceKey(service, getWith(fields, matcher, "x"), method, args),
      });
    },
  );

  it("reads a DisplayNames' code and locale matcher", () => {
    const fields: Field[] = [undefined, undefined, "language", undefined, undefined];
    expectRead({
      name: "code",
      base: getServiceKey("DisplayNames", fields, "of", [getUnits("de")]),
      mutated: getServiceKey("DisplayNames", fields, "of", [getUnits("fr")]),
    });
    expectRejected({
      name: "localeMatcher",
      base: getServiceKey("DisplayNames", fields, "of", [getUnits("de")]),
      mutated: getServiceKey("DisplayNames", getWith(fields, 0, "x"), "of", [getUnits("de")]),
    });
  });

  it("reads a Segmenter's granularity and text", () => {
    expectRead({
      name: "granularity",
      base: getServiceKey("Segmenter", [undefined, undefined], "segment", [getUnits("Hi there")]),
      mutated: getServiceKey("Segmenter", [undefined, "word"], "segment", [getUnits("Hi there")]),
    });
    expectRead({
      name: "text",
      base: getServiceKey("Segmenter", [undefined, undefined], "segment", [getUnits("Hi there")]),
      mutated: getServiceKey("Segmenter", [undefined, undefined], "segment", [getUnits("Hi")]),
    });
  });

  it("reads the arguments and the locales of a Collator, a ListFormat and a RelativeTimeFormat", () => {
    const collator = (locales: string, left: string, right: string) =>
      getServiceKey(
        "Collator",
        Array.from({ length: 7 }, (): Field => undefined),
        "compare",
        [getUnits(left), getUnits(right)],
        getLocales(locales),
      );
    expectRead({
      name: "locales",
      base: collator("de", "ä", "z"),
      mutated: collator("sv", "ä", "z"),
    });
    expectRead({ name: "left", base: collator("de", "a", "b"), mutated: collator("de", "c", "b") });
    expectRead({
      name: "right",
      base: collator("de", "a", "b"),
      mutated: collator("de", "a", "0"),
    });
    const list = (items: string[]) =>
      getServiceKey("ListFormat", [undefined, undefined, undefined], "formatToParts", [
        createTuple(items.map(getUnits)),
      ]);
    expectRead({ name: "list", base: list(["a", "b"]), mutated: list(["a", "c"]) });
    const relative = (value: number, unit: string) =>
      getServiceKey(
        "RelativeTimeFormat",
        [undefined, undefined, undefined, undefined],
        "formatToParts",
        [getNumber(value), getUnits(unit)],
      );
    expectRead({ name: "value", base: relative(2, "day"), mutated: relative(-0, "day") });
    expectRead({ name: "unit", base: relative(2, "day"), mutated: relative(2, "week") });
  });

  describe("a Locale's", () => {
    const NO_OPTIONS = Array.from({ length: 10 }, (): Field => undefined);
    const getLocaleKey = (tag: string, options: Field[], method = "construct") =>
      getKey("Locale", [getUnits(tag), getFields(options)], method, []);

    it.each(
      ["fr", "Latn", "GB", "buddhist", "phonebk", "mon", "h23", "upper", true, "arab"].map(
        (field, index): [number, Field] => [index, field],
      ),
    )("option %i", (index, field) => {
      expectRead({
        name: String(index),
        base: getLocaleKey("en-US", NO_OPTIONS),
        mutated: getLocaleKey("en-US", getWith(NO_OPTIONS, index, field)),
      });
    });

    it("reads its tag and its method", () => {
      expectRead({
        name: "tag",
        base: getLocaleKey("en-US", NO_OPTIONS),
        mutated: getLocaleKey("en-GB", NO_OPTIONS),
      });
      expectRead({
        name: "method",
        base: getLocaleKey("en", NO_OPTIONS, "maximize"),
        mutated: getLocaleKey("en", NO_OPTIONS, "getWeekInfo"),
      });
    });
  });

  it("reads a string's locales, method, and units", () => {
    const getStringKey = (locales: string, method: string, text: string) =>
      getKey("String", [getLocales(locales)], method, [getUnits(text)]);
    expectRead({
      name: "locales",
      base: getStringKey("en", "toLocaleUpperCase", "i"),
      mutated: getStringKey("tr", "toLocaleUpperCase", "i"),
    });
    expectRead({
      name: "method",
      base: getStringKey("tr", "toLocaleUpperCase", "i"),
      mutated: getStringKey("tr", "toLocaleLowerCase", "i"),
    });
    expectRead({
      name: "units",
      base: getStringKey("tr", "toLocaleUpperCase", "i"),
      mutated: getStringKey("tr", "toLocaleUpperCase", "\ud800"),
    });
  });

  it("reads supportedValuesOf's key, a currency's code, and a locale's tag", () => {
    const getValuesKey = (key: string) => getKey("Intl", [], "supportedValuesOf", [getUnits(key)]);
    expectRead({ name: "key", base: getValuesKey("calendar"), mutated: getValuesKey("currency") });
    expectRead({
      name: "currency",
      base: createTuple(["currencyDigits", getUnits("USD")]),
      mutated: createTuple(["currencyDigits", getUnits("JPY")]),
    });
    const locale = getLocaleAnswer(getUnits("en-us"));
    const other = getLocaleAnswer(getUnits("de"));
    expect(locale !== undefined && other !== undefined && !valuesEqual(locale, other)).toBe(true);
    expect(getLocaleAnswer(getUnits("en-ß"))).toEqual(createRecord([["found", "invalid"]]));
  });

  it("formats a time only for a realm in UTC, as the host's table does", () => {
    const key = getServiceKey("DateTimeFormat", NO_DATE_TIME_FIELDS, "formatToParts", [
      getNumber(TIME),
    ]);
    expect(getIntlAnswer("UTC", key)).toBeDefined();
    expect(getIntlAnswer("Asia/Tokyo", key)).toBeUndefined();
    const number = getNumberFormatKey(getNumberSlots({}), getNumber(1));
    expect(getIntlAnswer("Asia/Tokyo", number)).toEqual(getIntlAnswer("UTC", number));
  });
});

describe("answers for a canonical tag that V8 can't parse what V8 answers for the tag it came from", () => {
  const getResolved = (tag: string) =>
    getAnswer(
      getServiceKey(
        "Collator",
        Array.from({ length: 7 }, (): Field => undefined),
        "resolvedOptions",
        [],
        getLocales(tag),
      ),
    );

  it.each(["min-w-true", "en-w-true", "en-a-true-u-ca-gregory", "de-a-true-b-true"])(
    "%s",
    (tag) => {
      const canonical = Intl.getCanonicalLocales(tag)[0];
      expect(() => Intl.getCanonicalLocales(canonical)).toThrow(RangeError);
      expect(getLocaleAnswer(getUnits(canonical))).toEqual(createRecord([["found", "invalid"]]));
      expect(getCanonicalLocaleAnswer(getUnits(canonical))).toEqual(getLocaleAnswer(getUnits(tag)));
      const resolved = getResolved(new Intl.Collator(tag).resolvedOptions().locale);
      expect(resolved).toBeDefined();
      expect(getResolved(canonical)).toEqual(resolved);
    },
  );

  it("stops at a tag that no tag V8 parses has as its canonical form", () => {
    expect(() => Intl.getCanonicalLocales("en-t-true")).toThrow(RangeError);
    expect(getCanonicalLocaleAnswer(getUnits("en-t"))).toBeUndefined();
    expect(getResolved("en-t")).toBeUndefined();
  });
});

const setLocales = (key: Value, tag: string) => {
  const elements = getSequence(key);
  const config = getSequence(elements[1]);
  return createTuple([
    elements[0],
    createTuple([getLocales(tag), ...config.slice(1)]),
    elements[2],
    elements[3],
  ]);
};

const getSequence = (value: Value) => {
  if (typeof value !== "object" || value.kind !== "Function") throw new Error("not a sequence");
  return value.range;
};

const TOKEN = /\s*(<<|>>|\|->|:>|@@|[[\](){},]|"[^"]*"|-?\d+|\w+)/y;

const parseTable = (text: string, shared: ReadonlyMap<string, Value>) => {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(text); match !== null; match = TOKEN.exec(text))
    tokens.push(match[1]);
  let position = 0;
  const take = (expected?: string) => {
    const token = tokens[position];
    if (expected !== undefined && token !== expected) {
      throw new Error(`expected ${expected} at ${token}`);
    }
    position += 1;
    return token;
  };
  const getList = (end: string) => {
    const values: Value[] = [];
    while (tokens[position] !== end) {
      values.push(getValue());
      if (tokens[position] === ",") take(",");
    }
    take(end);
    return values;
  };
  const getNumberRecord = (value: number) =>
    createRecord([
      ["type", "number"],
      [
        "value",
        createRecord([
          ["k", "int"],
          ["neg", value < 0],
          ["i", value],
          ["m", createTuple([])],
          ["e", 0],
        ]),
      ],
    ]);
  const NAMED = new Map<string, Value>([
    ["TRUE", true],
    ["FALSE", false],
    ["Empty", createModelValue("Empty")],
    ["Undefined", createRecord([["type", "undefined"]])],
    [
      "True",
      createRecord([
        ["type", "boolean"],
        ["value", true],
      ]),
    ],
    [
      "False",
      createRecord([
        ["type", "boolean"],
        ["value", false],
      ]),
    ],
  ]);
  const getPrimary = (): Parsed => {
    const token = take();
    if (token === "(") {
      const inner = getExpression();
      take(")");
      return inner;
    }
    return { kind: "value", value: getValueOf(token) };
  };
  const getValueOf = (token: string): Value => {
    if (token === "<<") return createTuple(getList(">>"));
    if (token === "{") return createSet(getList("}"));
    if (token === "[") {
      const fields: [string, Value][] = [];
      while (tokens[position] !== "]") {
        const name = take();
        take("|->");
        fields.push([name, getValue()]);
        if (tokens[position] === ",") take(",");
      }
      take("]");
      return createRecord(fields);
    }
    if (token.startsWith('"')) return token.slice(1, -1);
    if (/^-?\d+$/.test(token)) return Number(token);
    if (token === "Str" || token === "IntV") {
      take("(");
      const value = getValue();
      take(")");
      if (token === "IntV" && typeof value === "number") return getNumberRecord(value);
      return createRecord([
        ["type", "string"],
        ["value", value],
      ]);
    }
    const named = NAMED.get(token) ?? shared.get(token);
    if (named === undefined) throw new Error(`unknown name ${token}`);
    return named;
  };
  const getValue = (): Value => {
    const parsed = getPrimary();
    if (parsed.kind !== "value") throw new Error("expected a value");
    return parsed.value;
  };
  const getTerm = (): Parsed => {
    const left = getPrimary();
    if (tokens[position] !== ":>") return left;
    take(":>");
    const right = getValue();
    if (left.kind !== "value") throw new Error("expected a key");
    return { kind: "pairs", pairs: [[left.value, right]] };
  };
  const getExpression = (): Parsed => {
    const first = getTerm();
    if (tokens[position] !== "@@") return first;
    const pairs = first.kind === "pairs" ? [...first.pairs] : [];
    while (tokens[position] === "@@") {
      take("@@");
      const next = getTerm();
      if (next.kind === "pairs") pairs.push(...next.pairs);
    }
    return { kind: "pairs", pairs };
  };
  return getExpression();
};

const getTableKeys = (source: string) => {
  const sourceFile = ts.createSourceFile("spec.ts", source, ts.ScriptTarget.Latest, true);
  const words = new Set(source.match(/[A-Za-z_$][\w$]*/g) ?? []);
  const shared = new Map<string, Value>();
  const entries: [Value, Value][] = [];
  const defaults = new Map<string, Value[]>();
  for (const definition of getHostIntl([sourceFile], words).definitions) {
    const body = definition.text.slice(definition.text.indexOf("==") + 2);
    if (definition.name.startsWith("IntlShared")) {
      const parsed = parseTable(body, shared);
      if (parsed.kind === "value") shared.set(definition.name, parsed.value);
    } else if (definition.name.startsWith("IntlTable")) {
      const parsed = parseTable(body, shared);
      if (parsed.kind === "pairs") entries.push(...parsed.pairs);
    } else if (definition.name === "IntlDefaultLocales") {
      const parsed = parseTable(body, shared);
      if (
        parsed.kind !== "value" ||
        typeof parsed.value !== "object" ||
        parsed.value.kind !== "Function"
      ) {
        throw new Error("expected a record");
      }
      for (const [index, service] of parsed.value.domain.entries()) {
        const lists = parsed.value.range[index];
        if (typeof service === "string" && typeof lists === "object" && lists.kind === "Set") {
          defaults.set(service, lists.elements);
        }
      }
    }
  }
  return { entries, defaults };
};

const getCompared = (source: string) => {
  const table = getTableKeys(source);
  const differences: string[] = [];
  let count = 0;
  const ranks = new Map<string, [Value, number][]>();
  for (const [key, answer] of table.entries) {
    const elements = getSequence(key);
    if (elements[2] === "rank") {
      const config = elements[1];
      const configKey = JSON.stringify(config, (_name, value: unknown) =>
        typeof value === "bigint" ? String(value) : value,
      );
      const rank = applyFunction(answer, "rank");
      ranks.set(configKey, [
        ...(ranks.get(configKey) ?? []),
        [key, typeof rank === "number" ? rank : Number.NaN],
      ]);
      continue;
    }
    count += 1;
    const hook = getAnswer(key);
    if (hook === undefined || !valuesEqual(hook, answer)) differences.push(String(count));
    const service = elements[0];
    const lists = typeof service === "string" ? table.defaults.get(service) : undefined;
    const config = elements.length === 4 ? getSequence(elements[1]) : [];
    const requested = config.length > 0 ? getSequence(config[0]) : [undefined];
    for (const list of requested.length === 0 ? (lists ?? []) : []) {
      count += 1;
      const moved = createTuple([
        elements[0],
        createTuple([list, ...config.slice(1)]),
        elements[2],
        elements[3],
      ]);
      const movedAnswer = getAnswer(moved);
      if (movedAnswer === undefined || !valuesEqual(movedAnswer, answer))
        differences.push(`default ${count}`);
    }
  }
  for (const entries of ranks.values()) {
    for (const left of entries) {
      for (const right of entries) {
        count += 1;
        const leftKey = getSequence(left[0]);
        const sign = getAnswer(
          createTuple([
            "Collator",
            leftKey[1],
            "compare",
            createTuple([getSequence(leftKey[3])[0], getSequence(getSequence(right[0])[3])[0]]),
          ]),
        );
        const expected = createRecord([
          ["found", "sign"],
          ["sign", Math.sign(left[1] - right[1]) + 0],
        ]);
        if (sign === undefined || !valuesEqual(sign, expected)) differences.push(`rank ${count}`);
      }
    }
  }
  return { count, differences };
};

describe("answers as the host's Intl table answers, for each key of the table", () => {
  it.each([
    [
      "NumberFormat",
      `const values = [1, -0, 1234.5, NaN, 12345678901234567890n, "1.50"];
      [new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }), new Intl.NumberFormat("zz", { notation: "compact" })]
        .map((format) => values.map((value) => format.format(value)));
      (5).toLocaleString("ja-JP", { style: "currency", currency: "JPY" });`,
    ],
    [
      "NumberFormat ranges and PluralRules",
      `new Intl.NumberFormat("en-US", { maximumSignificantDigits: 2 }).formatRange(1, 3);
      new Intl.PluralRules("en-US", { type: "ordinal" }).select(2);
      new Intl.PluralRules("fr").selectRange(1, 2);`,
    ],
    [
      "Collator, ListFormat, RelativeTimeFormat, DisplayNames and Segmenter",
      `["b", "a", "ä", "Z", "10", "2"].sort(new Intl.Collator("de", { numeric: true }).compare);
      "a".localeCompare("b", "sv", { sensitivity: "base" });
      new Intl.ListFormat("en-US", { type: "disjunction" }).format(["a", "b", "c"]);
      new Intl.RelativeTimeFormat("en-US", { numeric: "auto" }).format(-1, "day");
      new Intl.DisplayNames("en", { type: "region" }).of("US");
      [...new Intl.Segmenter("en-US", { granularity: "word" }).segment("Hi there")];`,
    ],
    [
      "DateTimeFormat",
      `new Intl.DateTimeFormat("en-US", { dateStyle: "full", timeZone: "Asia/Tokyo" }).format(1707000000000);
      new Intl.DateTimeFormat("de", { hour: "numeric", hour12: false }).formatRange(0, 86400000);`,
    ],
    [
      "Date, Locale and String",
      `new Date(1707000000000).toLocaleDateString("en-GB", { weekday: "long" });
      new Date(0).toLocaleTimeString("en-US");
      new Intl.Locale("en", { region: "GB", hourCycle: "h23" }).maximize().getWeekInfo();
      "istanbul".toLocaleUpperCase("tr");
      Intl.supportedValuesOf("calendar");`,
    ],
    [
      "DurationFormat and Temporal",
      `new Intl.DurationFormat("en", { style: "long" }).format({ hours: 1, minutes: 30 });
      new Intl.DurationFormat("fr", { style: "digital", fractionalDigits: 2 }).format("PT1H2M3.456S");
      new Temporal.PlainDate(2024, 2, 3).toLocaleString("en-US", { dateStyle: "long" });
      new Temporal.PlainTime(15, 4, 5).toLocaleString("en-US");
      Temporal.Instant.from("2024-02-03T15:04:05Z").toLocaleString("de-DE", { timeZone: "UTC" });
      new Intl.DateTimeFormat("en-US").format(new Temporal.PlainDateTime(2024, 2, 3, 15, 4));`,
    ],
  ])("for %s", (_name, source) => {
    const compared = getCompared(source);
    expect(compared.count).toBeGreaterThan(0);
    expect(compared.differences).toEqual([]);
  });
});
