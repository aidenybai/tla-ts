import {
  array,
  base64,
  BASE64_REGEX,
  bic,
  BIC_REGEX,
  bytes,
  check,
  checkItems,
  codePoints,
  creditCard,
  cuid2,
  CUID2_REGEX,
  decimal,
  DECIMAL_REGEX,
  digits,
  DIGITS_REGEX,
  domain,
  DOMAIN_REGEX,
  email,
  EMAIL_REGEX,
  emoji,
  EMOJI_REGEX,
  empty,
  endsWith,
  entries,
  everyItem,
  excludes,
  finite,
  forward,
  type GenericSchema,
  graphemes,
  gtValue,
  hash,
  HEX_COLOR_REGEX,
  hexadecimal,
  HEXADECIMAL_REGEX,
  hexColor,
  imei,
  IMEI_REGEX,
  includes,
  integer,
  ip,
  IP_REGEX,
  ipv4,
  IPV4_REGEX,
  ipv6,
  IPV6_REGEX,
  isbn,
  ISO_DATE_REGEX,
  ISO_DATE_TIME_REGEX,
  ISO_DATE_TIME_SECOND_REGEX,
  ISO_TIME_REGEX,
  ISO_TIME_SECOND_REGEX,
  ISO_TIMESTAMP_REGEX,
  ISO_WEEK_REGEX,
  isoDate,
  isoDateTime,
  isoDateTimeSecond,
  isoTime,
  isoTimeSecond,
  isoTimestamp,
  isoWeek,
  isrc,
  ISRC_REGEX,
  JWS_COMPACT_REGEX,
  jwsCompact,
  ksuid,
  KSUID_REGEX,
  length,
  ltValue,
  mac,
  mac48,
  MAC48_REGEX,
  mac64,
  MAC64_REGEX,
  MAC_REGEX,
  maxBytes,
  maxCodePoints,
  maxEntries,
  maxGraphemes,
  maxLength,
  maxSize,
  maxValue,
  maxWords,
  minBytes,
  minCodePoints,
  minEntries,
  minGraphemes,
  minLength,
  minSize,
  minValue,
  minWords,
  multipleOf,
  NANO_ID_REGEX,
  nanoid,
  nonEmpty,
  nonTrimmed,
  notBytes,
  notCodePoints,
  notEntries,
  notGraphemes,
  notLength,
  notSize,
  notValue,
  notValues,
  notWords,
  number,
  object,
  octal,
  OCTAL_REGEX,
  partialCheck,
  pipe,
  rawCheck,
  record,
  regex,
  RFC_EMAIL_REGEX,
  rfcEmail,
  safeInteger,
  safeParse,
  set,
  size,
  slug,
  SLUG_REGEX,
  someItem,
  startsWith,
  string,
  trimmed,
  ulid,
  ULID_REGEX,
  uuid,
  UUID_REGEX,
  value,
  values,
  words,
} from "valibot";

const isTold = (schema: GenericSchema, good: unknown, bad: unknown) => {
  const result = safeParse(schema, bad);
  return (
    safeParse(schema, good).success &&
    !result.success &&
    result.issues.length === 1 &&
    result.issues[0].kind === "validation"
  );
};

const checkCodes = () =>
  isTold(pipe(string(), base64()), "YWI=", "YWI") &&
  isTold(pipe(string(), bic()), "DEUTDEFF", "DEUT") &&
  isTold(pipe(string(), creditCard()), "4111111111111111", "4111111111111112") &&
  isTold(pipe(string(), cuid2()), "tz4a98xxat96iws9zmbrgj3a", "T-1") &&
  isTold(pipe(string(), decimal()), "1.5", "1.") &&
  isTold(pipe(string(), digits()), "012", "0a") &&
  isTold(pipe(string(), domain()), "example.com", "example") &&
  isTold(pipe(string(), email()), "ada@example.com", "ada@") &&
  isTold(pipe(string(), rfcEmail()), "ada@example.com", "ada@@b") &&
  isTold(pipe(string(), emoji()), "😀", "a") &&
  isTold(pipe(string(), hash(["md5"])), "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1", "a1") &&
  isTold(pipe(string(), hexColor()), "#a1b2c3", "#a1b2c") &&
  isTold(pipe(string(), hexadecimal()), "0xff", "0xfg") &&
  isTold(pipe(string(), imei()), "490154203237518", "490154203237519") &&
  isTold(pipe(string(), isbn()), "9780306406157", "9780306406158") &&
  isTold(pipe(string(), isrc()), "USRC17607839", "USRC1760783") &&
  isTold(pipe(string(), jwsCompact()), "YWI.YWI.YWI", "YWI.YWI") &&
  isTold(pipe(string(), ksuid()), "0ujsswThIGTUYm2K8FjOOfXtY1K", "0uj") &&
  isTold(pipe(string(), nanoid()), "V1StGXR8_Z5jdHi6B-myT", "a b") &&
  isTold(pipe(string(), octal()), "0o17", "0o18") &&
  isTold(pipe(string(), slug()), "a-b", "a--b") &&
  isTold(pipe(string(), ulid()), "01ARZ3NDEKTSV4RRFFQ69G5FAV", "01ARZ") &&
  isTold(pipe(string(), uuid()), "9491d710-3185-4e06-bea0-6a2f275345e0", "9491d710");

const checkAddresses = () =>
  isTold(pipe(string(), ip()), "10.0.0.1", "10.0.0.256") &&
  isTold(pipe(string(), ipv4()), "10.0.0.1", "::1") &&
  isTold(pipe(string(), ipv6()), "::1", "10.0.0.1") &&
  isTold(pipe(string(), mac()), "00:1a:2b:3c:4d:5e", "00:1a") &&
  isTold(pipe(string(), mac48()), "00:1a:2b:3c:4d:5e", "00:1a:2b:3c:4d:5e:6f:70") &&
  isTold(pipe(string(), mac64()), "00:1a:2b:3c:4d:5e:6f:70", "00:1a:2b:3c:4d:5e") &&
  isTold(pipe(string(), isoDate()), "2024-02-29", "2024-13-01") &&
  isTold(pipe(string(), isoDateTime()), "2024-02-29T10:30", "2024-02-29") &&
  isTold(pipe(string(), isoDateTimeSecond()), "2024-02-29T10:30:05", "2024-02-29T10:30") &&
  isTold(pipe(string(), isoTime()), "10:30", "25:00") &&
  isTold(pipe(string(), isoTimeSecond()), "10:30:05", "10:30") &&
  isTold(pipe(string(), isoTimestamp()), "2024-02-29T10:30:05.000Z", "2024-02-29T10:30") &&
  isTold(pipe(string(), isoWeek()), "2024-W09", "2024-W54");

const checkTexts = () =>
  isTold(pipe(string(), bytes(2)), "é", "e") &&
  isTold(pipe(string(), minBytes(2)), "é", "e") &&
  isTold(pipe(string(), maxBytes(1)), "e", "é") &&
  isTold(pipe(string(), notBytes(1)), "é", "e") &&
  isTold(pipe(string(), codePoints(1)), "😀", "ab") &&
  isTold(pipe(string(), minCodePoints(2)), "ab", "😀") &&
  isTold(pipe(string(), maxCodePoints(1)), "😀", "ab") &&
  isTold(pipe(string(), notCodePoints(2)), "😀", "ab") &&
  isTold(pipe(string(), graphemes(1)), "é", "ab") &&
  isTold(pipe(string(), minGraphemes(2)), "ab", "é") &&
  isTold(pipe(string(), maxGraphemes(1)), "é", "ab") &&
  isTold(pipe(string(), notGraphemes(2)), "é", "ab") &&
  isTold(pipe(string(), words("en", 2)), "a b", "a") &&
  isTold(pipe(string(), minWords("en", 2)), "a b", "a") &&
  isTold(pipe(string(), maxWords("en", 1)), "a", "a b") &&
  isTold(pipe(string(), notWords("en", 1)), "a b", "a") &&
  isTold(pipe(string(), length(2)), "ab", "a") &&
  isTold(pipe(string(), minLength(2)), "ab", "a") &&
  isTold(pipe(string(), maxLength(1)), "a", "ab") &&
  isTold(pipe(string(), notLength(1)), "ab", "a") &&
  isTold(pipe(string(), empty()), "", "a") &&
  isTold(pipe(string(), nonEmpty()), "a", "") &&
  isTold(pipe(string(), trimmed()), "a", " a") &&
  isTold(pipe(string(), nonTrimmed()), " a", "a") &&
  isTold(pipe(string(), startsWith("a")), "ab", "ba") &&
  isTold(pipe(string(), endsWith("b")), "ab", "ba") &&
  isTold(pipe(string(), includes("b")), "abc", "ac") &&
  isTold(pipe(string(), excludes("b")), "ac", "abc") &&
  isTold(pipe(string(), regex(/^a+$/)), "aa", "ab") &&
  isTold(
    pipe(
      string(),
      check((input) => input === "a"),
    ),
    "a",
    "b",
  ) &&
  isTold(
    pipe(
      string(),
      rawCheck((context) => {
        if (context.dataset.value !== "a") context.addIssue();
      }),
    ),
    "a",
    "b",
  );

const checkNumbers = () =>
  isTold(pipe(number(), finite()), 1, Infinity) &&
  isTold(pipe(number(), integer()), 1, 1.5) &&
  isTold(pipe(number(), safeInteger()), 1, 2 ** 53) &&
  isTold(pipe(number(), multipleOf(3)), 6, 7) &&
  isTold(pipe(number(), value(2)), 2, 3) &&
  isTold(pipe(number(), values([1, 2])), 2, 3) &&
  isTold(pipe(number(), notValue(2)), 3, 2) &&
  isTold(pipe(number(), notValues([1, 2])), 3, 2) &&
  isTold(pipe(number(), minValue(2)), 2, 1) &&
  isTold(pipe(number(), maxValue(2)), 2, 3) &&
  isTold(pipe(number(), gtValue(2)), 3, 2) &&
  isTold(pipe(number(), ltValue(2)), 1, 2);

const checkCollections = () =>
  isTold(
    pipe(
      array(number()),
      checkItems((item) => item > 0),
    ),
    [1, 2],
    [0, 1],
  ) &&
  isTold(
    pipe(
      array(number()),
      everyItem((item) => item > 0),
    ),
    [1, 2],
    [0, 1],
  ) &&
  isTold(
    pipe(
      array(number()),
      someItem((item) => item > 1),
    ),
    [1, 2],
    [0, 1],
  ) &&
  isTold(pipe(record(string(), number()), entries(1)), { first: 1 }, {}) &&
  isTold(pipe(record(string(), number()), minEntries(1)), { first: 1 }, {}) &&
  isTold(pipe(record(string(), number()), maxEntries(0)), {}, { first: 1 }) &&
  isTold(pipe(record(string(), number()), notEntries(0)), { first: 1 }, {}) &&
  isTold(pipe(set(number()), size(1)), new Set([1]), new Set()) &&
  isTold(pipe(set(number()), minSize(1)), new Set([1]), new Set()) &&
  isTold(pipe(set(number()), maxSize(0)), new Set(), new Set([1])) &&
  isTold(pipe(set(number()), notSize(0)), new Set([1]), new Set()) &&
  isTold(
    pipe(
      object({ first: number(), second: number() }),
      forward(
        partialCheck([["first"], ["second"]], (input) => input.first < input.second),
        ["second"],
      ),
    ),
    { first: 1, second: 2 },
    { first: 2, second: 1 },
  );

const checkPatterns = () =>
  BASE64_REGEX.test("YWI=") &&
  !BASE64_REGEX.test("YWI") &&
  BIC_REGEX.test("DEUTDEFF") &&
  !BIC_REGEX.test("DEUT") &&
  CUID2_REGEX.test("tz4a98xxat96iws9zmbrgj3a") &&
  !CUID2_REGEX.test("T-1") &&
  DECIMAL_REGEX.test("1.5") &&
  !DECIMAL_REGEX.test("1.") &&
  DIGITS_REGEX.test("012") &&
  !DIGITS_REGEX.test("0a") &&
  DOMAIN_REGEX.test("example.com") &&
  !DOMAIN_REGEX.test("example") &&
  EMAIL_REGEX.test("ada@example.com") &&
  !EMAIL_REGEX.test("ada@") &&
  EMOJI_REGEX.test("😀") &&
  !EMOJI_REGEX.test("a") &&
  HEXADECIMAL_REGEX.test("0xff") &&
  !HEXADECIMAL_REGEX.test("0xfg") &&
  HEX_COLOR_REGEX.test("#a1b2c3") &&
  !HEX_COLOR_REGEX.test("#a1b2c") &&
  IMEI_REGEX.test("490154203237518") &&
  !IMEI_REGEX.test("49015420323751") &&
  IPV4_REGEX.test("10.0.0.1") &&
  !IPV4_REGEX.test("::1") &&
  IPV6_REGEX.test("::1") &&
  !IPV6_REGEX.test("10.0.0.1") &&
  IP_REGEX.test("10.0.0.1") &&
  !IP_REGEX.test("10.0.0.256") &&
  ISO_DATE_REGEX.test("2024-02-29") &&
  !ISO_DATE_REGEX.test("2024-13-01") &&
  ISO_DATE_TIME_REGEX.test("2024-02-29T10:30") &&
  !ISO_DATE_TIME_REGEX.test("2024-02-29") &&
  ISO_DATE_TIME_SECOND_REGEX.test("2024-02-29T10:30:05") &&
  !ISO_DATE_TIME_SECOND_REGEX.test("2024-02-29T10:30") &&
  ISO_TIMESTAMP_REGEX.test("2024-02-29T10:30:05.000Z") &&
  !ISO_TIMESTAMP_REGEX.test("2024-02-29T10:30") &&
  ISO_TIME_REGEX.test("10:30") &&
  !ISO_TIME_REGEX.test("25:00") &&
  ISO_TIME_SECOND_REGEX.test("10:30:05") &&
  !ISO_TIME_SECOND_REGEX.test("10:30") &&
  ISO_WEEK_REGEX.test("2024-W09") &&
  !ISO_WEEK_REGEX.test("2024-W54") &&
  ISRC_REGEX.test("USRC17607839") &&
  !ISRC_REGEX.test("USRC1760783") &&
  JWS_COMPACT_REGEX.test("YWI.YWI.YWI") &&
  !JWS_COMPACT_REGEX.test("YWI.YWI") &&
  KSUID_REGEX.test("0ujsswThIGTUYm2K8FjOOfXtY1K") &&
  !KSUID_REGEX.test("0uj") &&
  MAC48_REGEX.test("00:1a:2b:3c:4d:5e") &&
  !MAC48_REGEX.test("00:1a:2b:3c:4d:5e:6f:70") &&
  MAC64_REGEX.test("00:1a:2b:3c:4d:5e:6f:70") &&
  !MAC64_REGEX.test("00:1a:2b:3c:4d:5e") &&
  MAC_REGEX.test("00:1a:2b:3c:4d:5e") &&
  !MAC_REGEX.test("00:1a") &&
  NANO_ID_REGEX.test("V1StGXR8_Z5jdHi6B-myT") &&
  !NANO_ID_REGEX.test("a b") &&
  OCTAL_REGEX.test("0o17") &&
  !OCTAL_REGEX.test("0o18") &&
  RFC_EMAIL_REGEX.test("ada@example.com") &&
  !RFC_EMAIL_REGEX.test("ada@@b") &&
  SLUG_REGEX.test("a-b") &&
  !SLUG_REGEX.test("a--b") &&
  ULID_REGEX.test("01ARZ3NDEKTSV4RRFFQ69G5FAV") &&
  !ULID_REGEX.test("01ARZ") &&
  UUID_REGEX.test("9491d710-3185-4e06-bea0-6a2f275345e0") &&
  !UUID_REGEX.test("9491d710");

let isEveryCodeRight = checkCodes();
let isEveryAddressRight = checkAddresses();
let isEveryTextRight = checkTexts();
let isEveryNumberRight = checkNumbers();
let isEveryListRight = checkCollections();
let isEveryPatternRight = checkPatterns();

const contact = pipe(string(), email(), maxLength(15));
const quantity = pipe(number(), integer(), minValue(1), maxValue(3));

let address = "ada@example.com";
let count = 1;

export const setAddress = (
  next: "ada@example.com" | "bob@example.com" | "ada@" | "a.long@example.com",
) => {
  if (safeParse(contact, next).success) address = next;
};

export const setCount = (next: 0 | 1 | 2 | 3 | 4) => {
  if (safeParse(quantity, next).success) count = next;
};

export const isAddressShort = () => address.includes("@example") && address.length <= 15;

export const isCountInRange = () => count >= 1 && count <= 3;

export const readCodes = () => {
  isEveryCodeRight = checkCodes();
};

export const readAddresses = () => {
  isEveryAddressRight = checkAddresses();
};

export const readTexts = () => {
  isEveryTextRight = checkTexts();
};

export const readNumbers = () => {
  isEveryNumberRight = checkNumbers();
};

export const readCollections = () => {
  isEveryListRight = checkCollections();
};

export const readPatterns = () => {
  isEveryPatternRight = checkPatterns();
};

export const areAllCodesTold = () => isEveryCodeRight;

export const areAllAddressesTold = () => isEveryAddressRight;

export const areAllTextsTold = () => isEveryTextRight;

export const areAllNumbersTold = () => isEveryNumberRight;

export const areAllCollectionsTold = () => isEveryListRight;

export const areAllPatternsTold = () => isEveryPatternRight;
