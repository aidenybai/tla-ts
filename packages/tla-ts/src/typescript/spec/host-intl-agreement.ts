import { isError } from "../../realm-checks";
import { isLocaleSupported } from "./locale-names";
type Bag = Record<string, unknown>;
type Plan = [option: string, values: readonly unknown[]][];
export type AnswerGroup = "text" | "options";

export interface RecordedIntl {
  /** The hashes of Node's answers, by service and locale, or the locale that has the same ones. */
  hashes: Record<string, string>;
  /** The hashes of Node's answers to the options in BASIC_PLANS, by service and any other language. */
  basicHashes: Record<string, string>;
  /** The locale that each service resolves a locale to, where it's another one. */
  resolved: Record<string, string>;
  /** The hash of each time zone's offsets and names. */
  zones: Record<string, string>;
  /** What Intl.supportedValuesOf gives. */
  values: Record<string, readonly string[]>;
  /** What getWeekInfo gives each language alone and each region, as the first day and then the weekend's. */
  weeks: Record<string, readonly number[]>;
  /** The fraction digits of each currency that has other than two. */
  currencyDigits: Record<string, number>;
}

export interface IntlAgreement {
  /** The locale of a service that a program gives none. */
  locale: string;
  isKnown: (service: string, locales: readonly string[], bag: Bag, group: AnswerGroup) => boolean;
  getSupportedValues: (key: string) => readonly string[] | undefined;
  /** What Node's getWeekInfo gives a locale's tag. */
  getWeekInfo: (tag: string) => { firstDay: number; weekend: readonly number[] } | undefined;
  /** The fraction digits that Node gives a currency's code. */
  getCurrencyDigits: (code: string) => number;
}

const HASH_LENGTH = 4;
const DEFAULT_CURRENCY_DIGITS = 2;
const GROUPS: readonly AnswerGroup[] = ["text", "options"];
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const NONE = undefined;
const NUMERIC = [NONE, "numeric", "2-digit"];
const HOUR_12 = [NONE, true, false];
const STYLES = [NONE, "full", "long", "medium", "short"];
const FRACTION = [NONE, 0, 1, 2, 3];
const LENGTHS = [NONE, "long", "short", "narrow"];
const CURRENCIES =
  "USD EUR GBP JPY CNY INR KRW BRL CAD AUD CHF SEK NOK DKK PLN CZK HUF RUB TRY MXN ZAR SGD HKD NZD THB ILS AED SAR VND IDR TWD UAH PHP MYR KWD CLP XXX BTC".split(
    " ",
  );
const UNITS =
  "acre bit byte celsius centimeter day degree fahrenheit fluid-ounce foot gallon gigabit gigabyte gram hectare hour inch kilobit kilobyte kilogram kilometer liter megabit megabyte meter microsecond mile mile-scandinavian milliliter millimeter millisecond minute month nanosecond ounce percent petabyte pound second stone terabit terabyte week yard year kilometer-per-hour mile-per-hour meter-per-second liter-per-kilometer mile-per-gallon".split(
    " ",
  );

const CALENDARS =
  "buddhist chinese coptic dangi ethioaa ethiopic gregory hebrew indian islamic-civil islamic-tbla islamic-umalqura iso8601 japanese persian roc".split(
    " ",
  );
const NUMBERING_SYSTEMS =
  "latn arab arabext beng deva fullwide gujr guru hanidec khmr knda laoo mlym mymr orya tamldec telu thai tibt".split(
    " ",
  );

const PLANS: Record<string, readonly Plan[]> = {
  DateTimeFormat: [
    [
      ["weekday", LENGTHS],
      ["year", NUMERIC],
      ["month", [...NUMERIC, "long", "short", "narrow"]],
      ["day", NUMERIC],
      ["hour12", HOUR_12],
    ],
    [
      ["hour", NUMERIC],
      ["minute", NUMERIC],
      ["second", NUMERIC],
      ["timeZoneName", [NONE, "short"]],
      ["hour12", HOUR_12],
    ],
    [
      ["dateStyle", STYLES],
      ["timeStyle", STYLES],
      ["hour12", HOUR_12],
    ],
    [
      ["weekday", [NONE, "long", "short"]],
      ["year", [NONE, "numeric"]],
      ["month", ["numeric", "2-digit", "long", "short"]],
      ["day", ["numeric", "2-digit"]],
      ["hour", ["numeric", "2-digit"]],
      ["minute", ["numeric", "2-digit"]],
      ["second", NUMERIC],
      ["hour12", HOUR_12],
    ],
    [
      ["hourCycle", ["h11", "h12", "h23", "h24"]],
      ["year", [NONE, "numeric"]],
      ["month", [NONE, "numeric"]],
      ["day", [NONE, "numeric"]],
      ["hour", [NONE, "numeric"]],
      ["minute", [NONE, "numeric"]],
      ["second", [NONE, "numeric"]],
    ],
    [
      ["fractionalSecondDigits", [1, 2, 3]],
      ["hour", [NONE, "numeric"]],
      ["minute", [NONE, "numeric"]],
      ["second", [NONE, "numeric"]],
    ],
    [
      ["dayPeriod", ["long", "short", "narrow"]],
      ["hour", [NONE, "numeric"]],
      ["minute", [NONE, "numeric"]],
    ],
    [
      ["era", ["long", "short", "narrow"]],
      ["year", [NONE, "numeric"]],
      ["month", [NONE, "numeric", "long"]],
      ["day", [NONE, "numeric"]],
    ],
    [
      ["timeZoneName", ["short"]],
      ["year", ["numeric"]],
      ["month", ["numeric"]],
      ["day", ["numeric"]],
      ["hour", ["numeric"]],
      ["minute", ["numeric"]],
      ["second", ["numeric"]],
      ["hour12", HOUR_12],
    ],
    [
      ["calendar", CALENDARS],
      ["year", [NONE, "numeric"]],
      ["month", [NONE, "numeric", "long"]],
      ["day", [NONE, "numeric"]],
    ],
    [
      ["calendar", CALENDARS],
      ["dateStyle", ["full", "long", "medium", "short"]],
    ],
    [["numberingSystem", NUMBERING_SYSTEMS]],
  ],
  NumberFormat: [
    [
      ["style", [NONE, "percent"]],
      ["notation", [NONE, "compact"]],
      ["compactDisplay", [NONE, "long"]],
      ["minimumFractionDigits", FRACTION],
      ["maximumFractionDigits", FRACTION],
      ["useGrouping", [NONE, false]],
    ],
    [
      ["style", [NONE, "percent"]],
      ["notation", [NONE, "compact", "scientific", "engineering"]],
      ["maximumSignificantDigits", [1, 2, 3, 4, 5]],
    ],
    [
      ["style", [NONE, "percent"]],
      ["signDisplay", ["auto", "never", "always", "exceptZero", "negative"]],
      ["maximumFractionDigits", FRACTION],
    ],
    [["minimumIntegerDigits", [1, 2, 3, 4]]],
    [
      ["style", [NONE, "percent"]],
      ["notation", ["scientific", "engineering"]],
    ],
    [
      ["style", ["currency"]],
      ["currency", CURRENCIES],
      ["currencyDisplay", [NONE, "narrowSymbol", "code", "name"]],
      ["minimumFractionDigits", [NONE, 0, 2]],
      ["maximumFractionDigits", [NONE, 0, 2]],
    ],
    [
      ["style", ["currency"]],
      ["currency", CURRENCIES],
      ["currencySign", [NONE, "accounting"]],
      ["notation", [NONE, "compact"]],
    ],
    [
      ["style", ["unit"]],
      ["unit", UNITS],
      ["unitDisplay", LENGTHS],
    ],
    [
      ["numberingSystem", NUMBERING_SYSTEMS],
      ["style", [NONE, "percent"]],
    ],
  ],
  PluralRules: [[["type", [NONE, "cardinal", "ordinal"]]]],
  ListFormat: [
    [
      ["type", [NONE, "conjunction", "disjunction", "unit"]],
      ["style", LENGTHS],
    ],
  ],
  RelativeTimeFormat: [
    [
      ["numeric", [NONE, "always", "auto"]],
      ["style", LENGTHS],
    ],
    [["numberingSystem", NUMBERING_SYSTEMS]],
  ],
  DisplayNames: [
    [
      ["type", ["region", "language", "currency", "script"]],
      ["style", LENGTHS],
      ["fallback", [NONE, "code", "none"]],
    ],
  ],
  DurationFormat: [[["style", [NONE, "long", "short", "narrow", "digital"]]]],
  Collator: [
    [
      ["numeric", [NONE, true, false]],
      ["sensitivity", [NONE, "base", "accent", "case", "variant"]],
      ["usage", [NONE, "sort", "search"]],
    ],
    [
      ["caseFirst", ["upper", "lower", "false"]],
      ["numeric", [NONE, true, false]],
    ],
  ],
  Segmenter: [[["granularity", [NONE, "grapheme", "word", "sentence"]]]],
};

const BASIC_PLANS: Record<string, readonly Plan[]> = {
  NumberFormat: [[["style", [NONE, "percent"]]]],
  PluralRules: PLANS.PluralRules,
  DurationFormat: PLANS.DurationFormat,
};

const TIMES = [0, 951_782_400_000, 1_612_346_400_000, 1_757_249_109_987];
const NUMBERS = [0, -0, 1, -1.5, 0.256, 1234.5, -98_765.4321, 1e7, 2_500_000_000, NaN, Infinity];
const COUNTS = [
  0, 1, 2, 3, 4, 5, 6, 8, 10, 11, 12, 13, 20, 21, 22, 23, 80, 100, 101, 1000, 1e6, 0.5, 1.5,
];
const RELATIVE_UNITS = ["second", "minute", "hour", "day", "week", "month", "quarter", "year"];
const LISTS = [[], ["a"], ["a", "b"], ["a", "b", "c"], ["one", "two", "three", "four"]];
const DURATIONS = [
  { hours: 1, minutes: 2, seconds: 3 },
  { years: 1, months: 2, weeks: 3, days: 4 },
  { hours: 10, milliseconds: 5 },
  { minutes: 1 },
];
const TEXTS = ["Hello, world. How are you?", "日本語の文。二つ目", "👩‍👩‍👧 e\u0301", "3.14 it's a-b"];
const NAMES: Record<string, readonly string[]> = {
  region: "US GB DE FR JP CN IN BR CA AU TR RU KR ES IT MX SE NL CH ZA 419 ZZ".split(" "),
  language: "en en-US en-GB de fr es ja zh zh-Hant pt pt-BR ru ar hi ko it tr sv nl xx".split(" "),
  currency: CURRENCIES,
  script: "Latn Arab Cyrl Hans Hant Jpan Kore Deva Grek Hebr Zzzz".split(" "),
};

const PROBES: Record<string, (format: object, bag: Bag) => unknown[]> = {
  DateTimeFormat: (format) => getFormatted(format, TIMES),
  NumberFormat: (format) => getFormatted(format, NUMBERS),
  PluralRules: (rules) => COUNTS.map((count) => call(rules, "select", count)),
  ListFormat: (format) => LISTS.map((list) => call(format, "formatToParts", list)),
  RelativeTimeFormat: (format) =>
    RELATIVE_UNITS.flatMap((unit) =>
      [-2, -1, -0, 0, 1, 2, 5, 1.5, 21].map((count) => call(format, "formatToParts", count, unit)),
    ),
  DisplayNames: (names, bag) => NAMES[String(bag.type)].map((code) => call(names, "of", code)),
  DurationFormat: (format) => DURATIONS.map((duration) => call(format, "formatToParts", duration)),
  Collator: (collator) =>
    COLLATED.flatMap((left) => COLLATED.map((right) => call(collator, "compare", left, right))),
  Segmenter: (segmenter) =>
    TEXTS.map((text) => {
      const segments: unknown = call(segmenter, "segment", text);
      return Array.from(Object(segments), (segment) => JSON.stringify(segment));
    }),
};
const COLLATED = [
  "",
  "a",
  "A",
  "ä",
  "b",
  "z",
  "Z",
  "é",
  "ß",
  "ss",
  "10",
  "2",
  "_",
  " ",
  "ö",
  "å",
  "i",
  "I",
  "ı",
  "中",
  "文",
  "я",
];

const call = (object: object, method: string, ...inputs: unknown[]): unknown => {
  try {
    return Reflect.apply(Reflect.get(object, method), object, inputs);
  } catch (error) {
    return isError(error) ? `!${error.name}` : "!";
  }
};

const getFormatted = (format: object, values: readonly number[]) =>
  values.flatMap((value) => [call(format, "format", value), call(format, "formatToParts", value)]);

const getHash = (text: string) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash ^= hash >>> 12;
  let digits = "";
  for (let position = 0; position < HASH_LENGTH; position++) {
    digits += DIGITS[(hash >>> (position * 6)) & 63];
  }
  return digits;
};

const getGroupHash = (service: string, locale: string, bag: Bag, group: AnswerGroup) => {
  const Constructor: unknown = Reflect.get(Intl, service);
  if (typeof Constructor !== "function") return getHash("missing");
  let format: object;
  try {
    const zoned = service === "DateTimeFormat" ? { timeZone: "UTC", ...bag } : bag;
    format = Reflect.construct(Constructor, [locale, zoned]);
  } catch (error) {
    return getHash(isError(error) ? error.name : "");
  }
  const answers =
    group === "options"
      ? Object.entries(Object(call(format, "resolvedOptions"))).filter(
          (entry) => entry[0] !== "locale",
        )
      : PROBES[service](format, bag);
  return getHash(
    JSON.stringify(answers, (_key, value: unknown) =>
      typeof value === "number" ? (Object.is(value, -0) ? "-0" : String(value)) : value,
    ),
  );
};

const getResolvedLocale = (service: string, locale: string | readonly string[]) => {
  const Constructor: unknown = Reflect.get(Intl, service);
  if (typeof Constructor !== "function") return undefined;
  const bag = service === "DisplayNames" ? { type: "region" } : {};
  const options = call(Reflect.construct(Constructor, [locale, bag]), "resolvedOptions");
  return String(Reflect.get(Object(options), "locale"));
};

const getSize = (plan: Plan) => plan.reduce((size, entry) => size * entry[1].length, 1);

const getPlanBag = (plan: Plan, index: number) => {
  const bag: Bag = {};
  let rest = index;
  for (const entry of plan) {
    const value = entry[1][rest % entry[1].length];
    rest = Math.floor(rest / entry[1].length);
    if (value !== undefined) bag[entry[0]] = value;
  }
  return bag;
};

const ZONE_YEARS = Array.from({ length: 68 }, (_value, index) => 1970 + index);
const ZONE_MONTHS = [0, 3, 6, 9, 10];

const getZoneHash = (zone: string) => {
  try {
    const format = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      dateStyle: "short",
      timeStyle: "full",
    });
    return getHash(
      ZONE_YEARS.flatMap((year) =>
        ZONE_MONTHS.map((month) => format.format(Date.UTC(year, month, 3))),
      ).join("\n"),
    );
  } catch (error) {
    return isError(error) ? error.name : "";
  }
};

const recordCurrencyDigits = () => {
  const letters = Array.from({ length: 26 }, (_letter, index) => DIGITS[index]);
  const codes = letters.flatMap((first) =>
    letters.flatMap((second) => letters.map((third) => first + second + third)),
  );
  return Object.fromEntries(
    codes.flatMap((currency) => {
      const format = new Intl.NumberFormat("en", { style: "currency", currency });
      const digits = format.resolvedOptions().maximumFractionDigits ?? DEFAULT_CURRENCY_DIGITS;
      return digits === DEFAULT_CURRENCY_DIGITS ? [] : [[currency, digits]];
    }),
  );
};

const recordWeeks = (languages: readonly string[]) => {
  const letters = Array.from({ length: 26 }, (_letter, index) => DIGITS[index]);
  const regions = letters.flatMap((first) => letters.map((second) => first + second));
  const getWeek = (tag: string) => {
    const week = Object(call(new Intl.Locale(tag), "getWeekInfo"));
    return [week.firstDay, ...week.weekend];
  };
  return Object.fromEntries([
    ...languages.map((language) => [language, getWeek(language)]),
    ...["001", "150", "419", ...regions]
      .filter((region) => new Intl.Locale(`en-${region}`).region === region)
      .map((region) => [region, getWeek(`en-${region}`)]),
  ]);
};

const getPlanHashes = (service: string, locale: string, plans: readonly Plan[]) => {
  let made = "";
  for (const plan of plans) {
    const size = getSize(plan);
    for (let index = 0; index < size; index++) {
      const bag = getPlanBag(plan, index);
      for (const group of GROUPS) made += getGroupHash(service, locale, bag, group);
    }
  }
  return made;
};

/** The answers of the Node that runs it. */
export const recordIntl = (
  locales: readonly string[],
  languages: readonly string[],
): RecordedIntl => {
  const hashes: Record<string, string> = {};
  const basicHashes: Record<string, string> = {};
  for (const service of Object.keys(BASIC_PLANS)) {
    for (const language of languages) {
      if (locales.includes(language) || getResolvedLocale(service, language) !== language) continue;
      basicHashes[`${service} ${language}`] = getPlanHashes(
        service,
        language,
        BASIC_PLANS[service],
      );
    }
  }
  const resolved: Record<string, string> = {};
  for (const service of Object.keys(PLANS)) {
    const owners = new Map<string, string>();
    for (const locale of locales) {
      const made = getPlanHashes(service, locale, PLANS[service]);
      const owner = owners.get(made);
      hashes[`${service} ${locale}`] = owner ?? made;
      if (owner === undefined) owners.set(made, locale);
      const name = getResolvedLocale(service, locale);
      if (name !== undefined && name !== locale) resolved[`${service} ${locale}`] = name;
    }
  }
  const values: Record<string, readonly string[]> = {};
  for (const key of ["calendar", "currency", "timeZone"] as const) {
    values[key] = Intl.supportedValuesOf(key);
  }
  const zones = Object.fromEntries(values.timeZone.map((zone) => [zone, getZoneHash(zone)]));
  return {
    hashes,
    basicHashes,
    resolved,
    zones,
    values,
    weeks: recordWeeks(languages),
    currencyDigits: recordCurrencyDigits(),
  };
};

const DEFAULTS: Record<string, Bag> = {
  NumberFormat: {
    style: "decimal",
    notation: "standard",
    compactDisplay: "short",
    currencyDisplay: "symbol",
    currencySign: "standard",
    localeMatcher: "best fit",
  },
  DateTimeFormat: { localeMatcher: "best fit", formatMatcher: "best fit" },
  Collator: { localeMatcher: "best fit" },
  PluralRules: { localeMatcher: "best fit", notation: "standard" },
};

const getZonelessBag = (service: string, bag: Bag) => {
  const defaults = DEFAULTS[service] ?? { localeMatcher: "best fit" };
  return Object.fromEntries(
    Object.entries(bag).filter(
      (entry) =>
        entry[0] !== "timeZone" && entry[1] !== undefined && entry[1] !== defaults[entry[0]],
    ),
  );
};

const getPosition = (plans: readonly Plan[], bag: Bag) => {
  const count = Object.keys(bag).length;
  let start = 0;
  for (const plan of plans) {
    let index = 0;
    let scale = 1;
    let known = 0;
    for (const entry of plan) {
      const place = entry[1].indexOf(bag[entry[0]]);
      if (place === -1) {
        index = -1;
        break;
      }
      if (bag[entry[0]] !== undefined) known++;
      index += place * scale;
      scale *= entry[1].length;
    }
    if (index !== -1 && known === count) return start + index;
    start += getSize(plan);
  }
  return undefined;
};

const DIGIT_OPTIONS = new Set([
  "minimumIntegerDigits",
  "minimumFractionDigits",
  "maximumFractionDigits",
  "minimumSignificantDigits",
  "maximumSignificantDigits",
  "roundingIncrement",
  "roundingMode",
  "roundingPriority",
  "signDisplay",
  "trailingZeroDisplay",
  "useGrouping",
]);

const getDigitlessBag = (service: string, bag: Bag) => {
  // V8 gives another roundingPriority than its own option where it strips zeros.
  if (service !== "NumberFormat" && service !== "PluralRules") return undefined;
  if (bag.trailingZeroDisplay === "stripIfInteger") return undefined;
  const kept = Object.entries(bag).filter(
    (entry) =>
      !DIGIT_OPTIONS.has(entry[0]) || (entry[0] === "useGrouping" && bag.notation === "compact"),
  );
  return kept.length === Object.keys(bag).length ? undefined : Object.fromEntries(kept);
};

const UNICODE_OPTIONS: Record<string, Record<string, string>> = {
  NumberFormat: { nu: "numberingSystem" },
  RelativeTimeFormat: { nu: "numberingSystem" },
  DateTimeFormat: { ca: "calendar", hc: "hourCycle", nu: "numberingSystem" },
  Collator: { kf: "caseFirst", kn: "numeric" },
};

const getKeyword = (service: string, tag: string) => {
  const parts = /^(.+?)-u-([a-z][a-z\d])(?:-(.+))?$/.exec(tag);
  const option = parts === null ? undefined : UNICODE_OPTIONS[service]?.[parts[2]];
  if (parts === null || option === undefined) return undefined;
  const value = option === "numeric" ? parts[3] !== "false" : parts[3];
  return { tag: parts[1], option, value };
};

const isNamingZone = (bag: Bag) =>
  bag.timeZoneName !== undefined || bag.timeStyle === "full" || bag.timeStyle === "long";

/** Tells which of the running host's answers are also Node's. */
export const createIntlAgreement = (recorded: RecordedIntl, locale: string): IntlAgreement => {
  const isZoneAgreed = (zone: unknown, bag: Bag, tag: string) =>
    zone === "UTC" ||
    (typeof zone === "string" &&
      recorded.zones[zone] === getZoneHash(zone) &&
      (!isNamingZone(bag) || tag === "en-US"));
  return {
    locale,
    isKnown: (service, locales, bag, group) => {
      if (PLANS[service] === undefined) return false;
      const matcher = String(bag.localeMatcher ?? "best fit");
      const used = locales.find((name) => isLocaleSupported(service, name, matcher)) ?? locale;
      const keyword = getKeyword(service, used);
      if (keyword !== undefined && bag[keyword.option] !== undefined) return false;
      const tag = keyword?.tag ?? used;
      const isOnlyLocale = locales.length === 0 || (locales.length === 1 && locales[0] === used);
      if (!isOnlyLocale && getResolvedLocale(service, locales) !== getResolvedLocale(service, used))
        return false;
      // oxlint-disable-next-line tla-ts/no-joined-keys -- the recorded table's keys are this text
      const key = `${service} ${tag}`;
      const basic = recorded.basicHashes[key];
      const own = recorded.hashes[key] ?? basic;
      if (own === undefined) return false;
      const plans = basic === undefined ? PLANS[service] : BASIC_PLANS[service];
      const hashes = recorded.hashes[`${service} ${own}`] ?? own;
      if (
        group === "options" &&
        getResolvedLocale(service, used) !==
          (keyword === undefined ? (recorded.resolved[key] ?? tag) : used)
      )
        return false;
      const timeZone = bag.timeZone;
      const options = getZonelessBag(service, bag);
      if (keyword !== undefined) options[keyword.option] = keyword.value;
      if (timeZone !== undefined && !isZoneAgreed(timeZone, options, tag)) return false;
      const isAgreed = (agreed: Bag, answers: AnswerGroup) => {
        const position = getPosition(plans, agreed);
        if (position === undefined) return undefined;
        const start = (position * GROUPS.length + GROUPS.indexOf(answers)) * HASH_LENGTH;
        const hash = getGroupHash(service, tag, agreed, answers);
        return hashes.slice(start, start + HASH_LENGTH) === hash;
      };
      const isOwnAgreed = isAgreed(options, group);
      if (isOwnAgreed !== undefined) return isOwnAgreed;
      const digitless = getDigitlessBag(service, options);
      return (
        digitless !== undefined && GROUPS.every((answers) => isAgreed(digitless, answers) === true)
      );
    },
    getSupportedValues: (key) => recorded.values[key],
    getWeekInfo: (tag) => {
      const parts = /^([a-z]{2,3})(-[A-Z][a-z]{3})?(?:-([A-Z]{2}|\d{3}))?$/.exec(tag);
      if (parts === null || (parts[2] !== undefined && parts[3] === undefined)) return undefined;
      const week = recorded.weeks[parts[3] ?? parts[1]];
      return week === undefined ? undefined : { firstDay: week[0], weekend: week.slice(1) };
    },
    getCurrencyDigits: (code) => recorded.currencyDigits[code] ?? DEFAULT_CURRENCY_DIGITS,
  };
};
