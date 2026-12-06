import {
  createRecord,
  createSet,
  createTuple,
  getSequenceElements,
  isModelValue,
  type Value,
} from "../../values";

type Bag = Record<string, unknown>;

export interface LocaleFacts {
  canonical: string;
  lookup: string[];
  bestFit: string[];
  differs: string[];
}

export const LOCALE_SERVICES = [
  "Collator",
  "DateTimeFormat",
  "DisplayNames",
  "DurationFormat",
  "ListFormat",
  "NumberFormat",
  "PluralRules",
  "RelativeTimeFormat",
  "Segmenter",
];
export const NUMBER_FORMAT_SLOTS = [
  "style",
  "currency",
  "currencyDisplay",
  "currencySign",
  "unit",
  "unitDisplay",
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "useGrouping",
  "notation",
  "compactDisplay",
  "signDisplay",
  "roundingIncrement",
  "roundingMode",
  "roundingPriority",
  "trailingZeroDisplay",
];
export const PLURAL_RULES_SLOTS = [
  "type",
  "notation",
  "compactDisplay",
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "roundingIncrement",
  "roundingMode",
  "roundingPriority",
  "trailingZeroDisplay",
];
export const DURATION_FIELDS = [
  "years",
  "months",
  "weeks",
  "days",
  "hours",
  "minutes",
  "seconds",
  "milliseconds",
  "microseconds",
  "nanoseconds",
];
export const TEMPORAL_FORMAT_OPTIONS = [
  "weekday",
  "era",
  "year",
  "month",
  "day",
  "dayPeriod",
  "hour",
  "minute",
  "second",
  "fractionalSecondDigits",
  "timeZoneName",
  "formatMatcher",
  "dateStyle",
  "timeStyle",
];
export const LOCALE_GETTERS = [
  "baseName",
  "calendar",
  "caseFirst",
  "collation",
  "firstDayOfWeek",
  "hourCycle",
  "language",
  "numberingSystem",
  "numeric",
  "region",
  "script",
];
export const LOCALE_INFO = [
  "getCalendars",
  "getCollations",
  "getHourCycles",
  "getNumberingSystems",
  "getTextInfo",
  "getTimeZones",
  "getWeekInfo",
];
export const DATE_METHODS = ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"];
export const SUPPORTED_VALUES = [
  "calendar",
  "collation",
  "currency",
  "numberingSystem",
  "timeZone",
  "unit",
];
const LOCALE_OPTIONS = [
  "language",
  "script",
  "region",
  "calendar",
  "collation",
  "firstDayOfWeek",
  "hourCycle",
  "caseFirst",
  "numeric",
  "numberingSystem",
];
const DATE_TIME_FORMAT_OPTIONS = [
  "localeMatcher",
  "calendar",
  "numberingSystem",
  "hour12",
  "hourCycle",
  "timeZone",
  ...TEMPORAL_FORMAT_OPTIONS,
];
const SERVICE_OPTIONS = new Map([
  [
    "Collator",
    [
      "usage",
      "localeMatcher",
      "collation",
      "numeric",
      "caseFirst",
      "sensitivity",
      "ignorePunctuation",
    ],
  ],
  ["ListFormat", ["localeMatcher", "type", "style"]],
  ["RelativeTimeFormat", ["localeMatcher", "numberingSystem", "style", "numeric"]],
  ["DisplayNames", ["localeMatcher", "style", "type", "fallback", "languageDisplay"]],
  ["DateTimeFormat", DATE_TIME_FORMAT_OPTIONS],
  ["Segmenter", ["localeMatcher", "granularity"]],
]);
const DURATION_OPTIONS = DURATION_FIELDS.flatMap((field) => [field, `${field}Display`]);
const FORMATS = ["formatToParts", "formatRangeToParts"];
const TEMPORAL_DATES = ["PlainDate", "PlainYearMonth", "PlainMonthDay"];
const INT_LIMIT = 2 ** 30;

export const isHostRejection = (error: unknown) =>
  error instanceof RangeError || error instanceof TypeError || error instanceof SyntaxError;

const construct = (owner: object, name: string, args: unknown[]): unknown => {
  try {
    return Reflect.construct(Reflect.get(owner, name), args);
  } catch (error) {
    if (!isHostRejection(error)) throw error;
    return error;
  }
};

const call = (object: unknown, method: string, args: unknown[]): unknown =>
  Reflect.apply(Reflect.get(Object(object), method), object, args);

const getCanonicalTag = (tag: string) => {
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return undefined;
  }
};

// V8 drops a lone "true" after a singleton from a tag's canonical form, which it then can't parse.
const getParseableTag = (canonical: string) =>
  [canonical, canonical.replaceAll(/-([0-9a-z])(?=-[0-9a-z](?:-|$)|$)/gi, "-$1-true")].find(
    (tag) => getCanonicalTag(tag) === canonical,
  );

export const getLocaleFacts = (tag: string): LocaleFacts | undefined => {
  const canonical = getCanonicalTag(tag);
  if (canonical === undefined) return undefined;
  const getSupported = (localeMatcher: string) =>
    LOCALE_SERVICES.filter((service) => {
      const supported = call(Reflect.get(Intl, service), "supportedLocalesOf", [
        tag,
        { localeMatcher },
      ]);
      return Array.isArray(supported) && supported.length > 0;
    });
  const lookup = getSupported("lookup");
  const bestFit = getSupported("best fit");
  return {
    canonical,
    lookup,
    bestFit,
    differs: LOCALE_SERVICES.filter(
      (service) => lookup.includes(service) !== bestFit.includes(service),
    ),
  };
};

const getElements = (value: Value | undefined) =>
  value === undefined ? undefined : getSequenceElements(value);

const getText = (value: Value | undefined) => {
  const elements = getElements(value);
  if (elements === undefined) return undefined;
  let text = "";
  for (const element of elements) {
    if (typeof element !== "number" || !Number.isInteger(element)) return undefined;
    if (element < 0 || element > 0xffff) return undefined;
    text += String.fromCharCode(element);
  }
  return text;
};

const getTexts = (value: Value | undefined) => {
  const texts = getElements(value)?.map(getText);
  if (texts === undefined) return undefined;
  const strings: string[] = [];
  for (const text of texts) {
    if (text === undefined) return undefined;
    strings.push(text);
  }
  return strings;
};

const getParseableTags = (value: Value | undefined) => {
  const tags = getTexts(value)?.map(getParseableTag);
  return tags !== undefined && tags.every((tag) => tag !== undefined) ? tags : undefined;
};

const getBag = (names: readonly string[], values: readonly Value[] | undefined) => {
  if (values?.length !== names.length) return undefined;
  const bag: Bag = {};
  for (const [index, name] of names.entries()) {
    const value = values[index];
    if (isModelValue(value) && value.name === "Empty") continue;
    const option = typeof value === "boolean" || typeof value === "number" ? value : getText(value);
    if (option === undefined) return undefined;
    bag[name] = option;
  }
  return bag;
};

const getNumberKey = (value: Value | undefined) => {
  const elements = getElements(value);
  const text = getText(elements?.[1]);
  if (elements?.length !== 3 || elements[0] !== "number" || text === undefined) return undefined;
  if (elements[2] === true) return text === "0" ? -0 : undefined;
  const number = Number(text);
  return elements[2] === false && String(number) === text ? number : undefined;
};

const getInteger = (text: string | undefined) =>
  text !== undefined && /^-?\d+$/.test(text) && String(BigInt(text)) === text
    ? BigInt(text)
    : undefined;

const getMathematicalKey = (value: Value | undefined) => {
  const elements = getElements(value);
  if (elements?.[0] === "number") return getNumberKey(value);
  if (elements?.length !== 2) return undefined;
  const text = getText(elements[1]);
  if (elements[0] === "string") return text;
  return elements[0] === "bigint" ? getInteger(text) : undefined;
};

const getTemporal = (kind: string, args: unknown[]) => {
  const temporal: unknown = Reflect.get(globalThis, "Temporal");
  if (typeof temporal !== "object" || temporal === null) return undefined;
  const made = construct(temporal, kind, args);
  return made instanceof Error ? undefined : made;
};

const getTemporalKey = (value: Value | undefined) => {
  const elements = getElements(value);
  const kind = elements?.[0];
  if (elements === undefined || typeof kind !== "string") return undefined;
  const fields = elements.slice(1);
  const integers = fields.filter((field) => typeof field === "number");
  const last = getText(fields[fields.length - 1]);
  if (TEMPORAL_DATES.includes(kind) || kind === "PlainDateTime") {
    const count = kind === "PlainDateTime" ? 9 : 3;
    if (fields.length !== count + 1 || integers.length !== count || last === undefined) {
      return undefined;
    }
    if (kind === "PlainYearMonth")
      return getTemporal(kind, [integers[0], integers[1], last, integers[2]]);
    if (kind === "PlainMonthDay")
      return getTemporal(kind, [integers[1], integers[2], last, integers[0]]);
    return getTemporal(kind, [...integers, last]);
  }
  if (kind === "PlainTime") {
    return fields.length === 6 && integers.length === 6 ? getTemporal(kind, integers) : undefined;
  }
  const epoch = getInteger(getText(fields[0]));
  if (epoch === undefined) return undefined;
  if (kind === "Instant") return fields.length === 1 ? getTemporal(kind, [epoch]) : undefined;
  const timeZone = getText(fields[1]);
  return kind === "ZonedDateTime" &&
    fields.length === 3 &&
    timeZone !== undefined &&
    last !== undefined
    ? getTemporal(kind, [epoch, timeZone, last])
    : undefined;
};

const getDateTimeKey = (value: Value | undefined) =>
  getElements(value)?.[0] === "number" ? getNumberKey(value) : getTemporalKey(value);

const getDurationKey = (value: Value | undefined) => {
  const elements = getElements(value);
  const fields = getTexts(elements?.[1]);
  if (elements?.length !== 2 || elements[0] !== "duration") return undefined;
  if (fields?.length !== DURATION_FIELDS.length) return undefined;
  const duration: Bag = {};
  for (const [index, field] of fields.entries()) {
    const integer = getInteger(field);
    const number = Number(integer);
    if (integer === undefined || !Number.isFinite(number) || BigInt(number) !== integer) {
      return undefined;
    }
    duration[DURATION_FIELDS[index]] = number;
  }
  return duration;
};

const getUnits = (text: string) => {
  const units: Value[] = Array.from({ length: text.length });
  for (let index = 0; index < text.length; index++) units[index] = text.charCodeAt(index);
  return createTuple(units);
};

const getJsValue = (value: unknown): Value | undefined => {
  if (value === undefined) return createRecord([["type", "undefined"]]);
  if (typeof value === "string") {
    return createRecord([
      ["type", "string"],
      ["value", getUnits(value)],
    ]);
  }
  if (typeof value === "boolean") {
    return createRecord([
      ["type", "boolean"],
      ["value", value],
    ]);
  }
  if (typeof value === "number") {
    return Number.isInteger(value) && Math.abs(value) < INT_LIMIT
      ? createRecord([
          ["type", "number"],
          [
            "value",
            createRecord([
              ["k", "int"],
              ["neg", value < 0],
              ["i", value + 0],
              ["m", createTuple([])],
              ["e", 0],
            ]),
          ],
        ])
      : undefined;
  }
  if (!Array.isArray(value)) return undefined;
  const elements = getJsValues(value);
  return elements === undefined ? undefined : createRecord([["elements", elements]]);
};

const getJsValues = (values: readonly unknown[]) => {
  const elements: Value[] = [];
  for (const value of values) {
    const element = getJsValue(value);
    if (element === undefined) return undefined;
    elements.push(element);
  }
  return createTuple(elements);
};

const getFound = (found: string, fields: [string, Value][]) =>
  createRecord([["found", found], ...fields]);

const getValue = (value: unknown) => {
  const jsValue = getJsValue(value);
  return jsValue === undefined ? undefined : getFound("value", [["value", jsValue]]);
};

const getArray = (value: unknown) => {
  const elements = Array.isArray(value) ? getJsValues(value) : undefined;
  return elements === undefined ? undefined : getFound("array", [["elements", elements]]);
};

const getOptions = (value: unknown) => {
  const pairs: Value[] = [];
  for (const entry of Object.entries(Object(value))) {
    const jsValue = getJsValue(entry[1]);
    if (jsValue === undefined) return undefined;
    pairs.push(createTuple([getUnits(entry[0]), jsValue]));
  }
  return getFound("options", [["pairs", createTuple(pairs)]]);
};

const getInfo = (value: unknown) =>
  Array.isArray(value)
    ? getArray(value)
    : typeof value === "object" && value !== null
      ? getOptions(value)
      : getValue(value);

const getParts = (value: unknown) => {
  if (!Array.isArray(value)) return undefined;
  const parts = value.map((part: unknown) =>
    createTuple(
      Object.entries(Object(part)).map((entry) =>
        createTuple([getUnits(entry[0]), getUnits(String(entry[1]))]),
      ),
    ),
  );
  return getFound("parts", [["parts", createTuple(parts)]]);
};

const getError = (error: unknown) =>
  getFound("error", [["error", error instanceof Error ? error.name : "Error"]]);

const getResult = (run: () => unknown, encode: (value: unknown) => Value | undefined) => {
  const result = (() => {
    try {
      return { value: run() };
    } catch (error) {
      return { error };
    }
  })();
  return "error" in result ? getError(result.error) : encode(result.value);
};

const getRequested = (service: string, value: Value | undefined) => {
  const requested = getParseableTags(value);
  if (requested === undefined || requested.length === 0) return requested;
  const isDefault = ["best fit", "lookup"].every((localeMatcher) => {
    const supported = call(Reflect.get(Intl, service), "supportedLocalesOf", [
      requested,
      { localeMatcher },
    ]);
    return Array.isArray(supported) && supported.length === 0;
  });
  return isDefault ? [] : requested;
};

const getSlots = (service: string, config: readonly Value[]) =>
  service === "NumberFormat"
    ? getBag(NUMBER_FORMAT_SLOTS, getElements(config[3]))
    : getBag(PLURAL_RULES_SLOTS, getElements(config[2]));

const getServiceBag = (service: string, config: readonly Value[]): Bag | undefined => {
  if (service === "NumberFormat" || service === "PluralRules") {
    const head =
      service === "NumberFormat" ? ["localeMatcher", "numberingSystem"] : ["localeMatcher"];
    const options = getBag(head, config.slice(1, head.length + 1));
    const slots = getSlots(service, config);
    if (config.length !== head.length + 2 || options === undefined || slots === undefined) {
      return undefined;
    }
    return {
      ...options,
      ...slots,
      ...(slots.useGrouping === "false" ? { useGrouping: false } : {}),
    };
  }
  if (service === "DurationFormat") {
    const options = getBag(["localeMatcher", "numberingSystem", "style"], config.slice(1, 4));
    const units = getBag(DURATION_OPTIONS, getElements(config[4]));
    const digits = getBag(["fractionalDigits"], config.slice(5));
    return config.length === 6 &&
      options !== undefined &&
      units !== undefined &&
      digits !== undefined
      ? { ...options, ...units, ...digits }
      : undefined;
  }
  const names = SERVICE_OPTIONS.get(service);
  return names === undefined || config.length !== 2
    ? undefined
    : getBag(names, getElements(config[1]));
};

const isResolvedAs = (service: string, config: readonly Value[], object: unknown) => {
  if (service !== "NumberFormat" && service !== "PluralRules") return true;
  const slots = getSlots(service, config) ?? {};
  const resolved: object = Object(call(object, "resolvedOptions", []));
  return (service === "NumberFormat" ? NUMBER_FORMAT_SLOTS : PLURAL_RULES_SLOTS).every((slot) => {
    const value: unknown = Reflect.get(resolved, slot);
    const expected =
      slot === "currencySign"
        ? Reflect.get(resolved, "style") === "currency"
          ? (slots.currencySign ?? "standard")
          : undefined
        : value === false
          ? "false"
          : value;
    return expected === slots[slot];
  });
};

const getMethodArguments = (service: string, method: string, args: readonly Value[]) => {
  const count =
    method === "formatRangeToParts" ||
    method === "selectRange" ||
    method === "compare" ||
    service === "RelativeTimeFormat"
      ? 2
      : 1;
  if (args.length !== count) return undefined;
  const values =
    service === "NumberFormat" && FORMATS.includes(method)
      ? args.map(getMathematicalKey)
      : service === "DateTimeFormat" && FORMATS.includes(method)
        ? args.map(getDateTimeKey)
        : service === "PluralRules" && (method === "select" || method === "selectRange")
          ? args.map(getNumberKey)
          : service === "DurationFormat" && method === "formatToParts"
            ? args.map(getDurationKey)
            : service === "ListFormat" && method === "formatToParts"
              ? args.map(getTexts)
              : service === "RelativeTimeFormat" && method === "formatToParts"
                ? [getNumberKey(args[0]), getText(args[1])]
                : (service === "DisplayNames" && method === "of") ||
                    (service === "Segmenter" && method === "segment") ||
                    (service === "Collator" && method === "compare")
                  ? args.map(getText)
                  : [undefined];
  return values.includes(undefined) ? undefined : values;
};

const getSegments = (object: unknown, value: unknown) => {
  const isWord = Reflect.get(Object(call(object, "resolvedOptions", [])), "granularity") === "word";
  const starts: Value[] = [];
  const words: Value[] = [];
  for (const segment of Array.from<unknown>(Object(value))) {
    const index: unknown = Reflect.get(Object(segment), "index");
    if (typeof index !== "number") return undefined;
    starts.push(index);
    if (isWord) words.push(Reflect.get(Object(segment), "isWordLike") === true);
  }
  return getFound("segments", [
    ["starts", createTuple(starts)],
    ["words", createTuple(words)],
  ]);
};

const getServiceAnswer = (
  service: string,
  config: readonly Value[],
  method: string,
  args: readonly Value[],
  timeZone: string,
) => {
  if (service === "DateTimeFormat" && method !== "resolvedOptions" && timeZone !== "UTC") {
    return undefined;
  }
  const requested = getRequested(service, config[0]);
  const bag = getServiceBag(service, config);
  if (requested === undefined || bag === undefined) return undefined;
  const object = construct(Intl, service, [requested, bag]);
  if (object instanceof Error) {
    return service === "DurationFormat" && method === "construct" && args.length === 0
      ? getError(object)
      : undefined;
  }
  if (!isResolvedAs(service, config, object)) return undefined;
  if (method === "construct") {
    return service === "DurationFormat" && args.length === 0 ? getValue(true) : undefined;
  }
  if (method === "resolvedOptions") {
    return args.length === 0 ? getOptions(call(object, method, [])) : undefined;
  }
  const values = getMethodArguments(service, method, args);
  if (values === undefined) return undefined;
  if (method === "segment") return getSegments(object, call(object, method, values));
  if (method === "compare") {
    return getFound("sign", [["sign", Math.sign(Number(call(object, method, values))) + 0]]);
  }
  return getResult(
    () => call(object, method, values),
    FORMATS.includes(method) ? getParts : getValue,
  );
};

const getLocaleObjectAnswer = (
  config: readonly Value[],
  method: string,
  args: readonly Value[],
) => {
  const tag = getText(config[0]);
  const bag = getBag(LOCALE_OPTIONS, getElements(config[1]));
  if (config.length !== 2 || tag === undefined || bag === undefined || args.length > 0) {
    return undefined;
  }
  const locale = construct(Intl, "Locale", [tag, bag]);
  if (locale instanceof Error) return method === "construct" ? getError(locale) : undefined;
  if (method === "construct") return getValue(String(locale));
  if (method === "maximize" || method === "minimize") {
    return getValue(String(call(locale, method, [])));
  }
  if (LOCALE_GETTERS.includes(method)) return getValue(Reflect.get(Object(locale), method));
  return LOCALE_INFO.includes(method)
    ? getResult(() => call(locale, method, []), getInfo)
    : undefined;
};

const getKeyAnswer = (key: readonly Value[], timeZone: string) => {
  const service = key[0];
  const config = getElements(key[1]);
  const method = key[2];
  const args = getElements(key[3]);
  if (key.length !== 4 || typeof service !== "string" || typeof method !== "string") {
    return undefined;
  }
  if (config === undefined || args === undefined) return undefined;
  if (LOCALE_SERVICES.includes(service)) {
    return getServiceAnswer(service, config, method, args, timeZone);
  }
  if (service === "Locale") return getLocaleObjectAnswer(config, method, args);
  if (service === "Intl") {
    const name = getText(args[0]);
    return method === "supportedValuesOf" &&
      config.length === 0 &&
      args.length === 1 &&
      name !== undefined &&
      SUPPORTED_VALUES.includes(name)
      ? getArray(call(Intl, method, [name]))
      : undefined;
  }
  const requested = getParseableTags(config[0]);
  if (requested === undefined || args.length !== 1) return undefined;
  if (service === "String") {
    const text = getText(args[0]);
    return ["toLocaleLowerCase", "toLocaleUpperCase"].includes(method) &&
      config.length === 1 &&
      requested.length > 0 &&
      text !== undefined
      ? getResult(() => call(text, method, [requested]), getValue)
      : undefined;
  }
  const bag =
    config.length === 2 ? getBag(DATE_TIME_FORMAT_OPTIONS, getElements(config[1])) : undefined;
  if (bag === undefined) return undefined;
  if (service === "Date") {
    const time = getNumberKey(args[0]);
    return DATE_METHODS.includes(method) && time !== undefined && timeZone === "UTC"
      ? getResult(() => call(new Date(time), method, [requested, bag]), getValue)
      : undefined;
  }
  const temporal = service === "Temporal" ? getTemporalKey(args[0]) : undefined;
  return method === "toLocaleString" && temporal !== undefined
    ? getResult(() => call(temporal, method, [requested, bag]), getValue)
    : undefined;
};

export const getIntlAnswer = (timeZone: string, key: Value): Value | undefined => {
  const elements = getElements(key);
  if (elements?.[0] !== "currencyDigits") {
    return elements === undefined ? undefined : getKeyAnswer(elements, timeZone);
  }
  const currency = getText(elements[1]);
  return elements.length === 2 && currency !== undefined && /^[A-Z]{3}$/.test(currency)
    ? getFound("digits", [
        [
          "digits",
          new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
            .maximumFractionDigits ?? 0,
        ],
      ])
    : undefined;
};

const getLocaleRecord = (tag: string) => {
  const facts = getLocaleFacts(tag);
  return facts === undefined
    ? createRecord([["found", "invalid"]])
    : createRecord([
        ["found", "locale"],
        ["canonical", getUnits(facts.canonical)],
        ["lookup", createSet(facts.lookup)],
        ["bestFit", createSet(facts.bestFit)],
        ["differs", createSet(facts.differs)],
      ]);
};

export const getLocaleAnswer = (tag: Value): Value | undefined => {
  const text = getText(tag);
  return text === undefined ? undefined : getLocaleRecord(text);
};

export const getCanonicalLocaleAnswer = (canonical: Value): Value | undefined => {
  const text = getText(canonical);
  const tag = text === undefined ? undefined : getParseableTag(text);
  return tag === undefined ? undefined : getLocaleRecord(tag);
};
