import { z } from "zod";

const isSplit = (schema: z.ZodType, good: unknown, bad: unknown) =>
  schema.safeParse(good).success && !schema.safeParse(bad).success;

const isRead = (schema: z.ZodType, input: unknown, output: unknown) =>
  JSON.stringify(schema.parse(input)) === JSON.stringify(output);

const checkFormats = () =>
  isSplit(z.base64(), "YWI=", "YWI") &&
  isSplit(z.base64url(), "YWI", "YWI=") &&
  isSplit(z.cidrv4(), "10.0.0.0/8", "10.0.0.0") &&
  isSplit(z.creditCard(), "4111111111111111", "4111111111111112") &&
  isSplit(z.cuid(), "ck7k2l0000000qwerty12345", "-") &&
  isSplit(z.cuid2(), "tz4a98xxat96iws9zmbrgj3a", "T-1") &&
  isSplit(z.e164(), "+14155552671", "4155552671") &&
  isSplit(z.email(), "ada@example.com", "ada@") &&
  isSplit(z.emoji(), "😀", "a") &&
  isSplit(z.guid(), "9491d710-3185-4e06-bea0-6a2f275345e0", "9491d710") &&
  isSplit(z.iban(), "GB82WEST12345698765432", "GB82WEST12345698765433") &&
  isSplit(z.ipv4(), "10.0.0.1", "10.0.0.256") &&
  isSplit(z.ksuid(), "0ujsswThIGTUYm2K8FjOOfXtY1K", "0uj") &&
  isSplit(z.mac(), "00:1a:2b:3c:4d:5e", "00:1a") &&
  isSplit(z.nanoid(), "V1StGXR8_Z5jdHi6B-myT", "a b") &&
  isSplit(z.ulid(), "01ARZ3NDEKTSV4RRFFQ69G5FAV", "01ARZ") &&
  isSplit(z.uuid(), "9491d710-3185-4e06-bea0-6a2f275345e0", "9491d710") &&
  isSplit(z.xid(), "9m4e2mr0ui3e8a215n4g", "9m4") &&
  isSplit(
    z.uuidv4(),
    "9491d710-3185-4e06-bea0-6a2f275345e0",
    "9491d710-3185-1e06-bea0-6a2f275345e0",
  ) &&
  isSplit(
    z.uuidv6(),
    "1ec9414c-232a-6b00-b3c8-9e6bdeced846",
    "9491d710-3185-4e06-bea0-6a2f275345e0",
  ) &&
  isSplit(
    z.uuidv7(),
    "018f3b9e-7c1a-7b3e-8c1a-9e6bdeced846",
    "9491d710-3185-4e06-bea0-6a2f275345e0",
  ) &&
  isSplit(z.hex(), "a1", "g") &&
  isSplit(z.hash("md5"), "0123456789abcdef0123456789abcdef", "0123") &&
  isSplit(z.hostname(), "example.com", "a b") &&
  isSplit(z.currencyCode(), "EUR", "EU") &&
  isSplit(z.stringFormat("code", /^a/), "ab", "b") &&
  isSplit(z.jwt(), "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.c2ln", "a.b") &&
  isSplit(z.iso.date(), "2024-02-29", "2023-02-29") &&
  isSplit(z.iso.time(), "10:30:05", "25:00:00") &&
  isSplit(z.iso.datetime(), "2024-02-29T10:30:05Z", "2024-02-29") &&
  isSplit(z.iso.duration(), "P1DT2H", "1D") &&
  z.regexes.date.test("2024-02-29");

const checkFormatClasses = () =>
  z.base64() instanceof z.ZodBase64 &&
  z.base64url() instanceof z.ZodBase64URL &&
  z.cidrv4() instanceof z.ZodCIDRv4 &&
  z.creditCard() instanceof z.ZodCreditCard &&
  z.cuid() instanceof z.ZodCUID &&
  z.cuid2() instanceof z.ZodCUID2 &&
  z.e164() instanceof z.ZodE164 &&
  z.email() instanceof z.ZodEmail &&
  z.emoji() instanceof z.ZodEmoji &&
  z.guid() instanceof z.ZodGUID &&
  z.iban() instanceof z.ZodIBAN &&
  z.ipv4() instanceof z.ZodIPv4 &&
  z.ksuid() instanceof z.ZodKSUID &&
  z.mac() instanceof z.ZodMAC &&
  z.nanoid() instanceof z.ZodNanoID &&
  z.ulid() instanceof z.ZodULID &&
  z.uuid() instanceof z.ZodUUID &&
  z.xid() instanceof z.ZodXID &&
  z.email() instanceof z.ZodStringFormat &&
  z.jwt() instanceof z.ZodJWT &&
  z.hex() instanceof z.ZodCustomStringFormat &&
  z.iso.date() instanceof z.ZodISODate &&
  z.iso.time() instanceof z.ZodISOTime &&
  z.iso.datetime() instanceof z.ZodISODateTime &&
  z.iso.duration() instanceof z.ZodISODuration;

const checkTexts = () =>
  isSplit(z.string().check(z.startsWith("a")), "ab", "ba") &&
  isSplit(z.string().check(z.endsWith("b")), "ab", "ba") &&
  isSplit(z.string().check(z.includes("b")), "abc", "ac") &&
  isSplit(z.string().check(z.regex(/^a+$/)), "aa", "ab") &&
  isSplit(z.string().check(z.length(2)), "ab", "a") &&
  isSplit(z.string().check(z.minLength(2)), "ab", "a") &&
  isSplit(z.string().check(z.maxLength(1)), "a", "ab") &&
  isSplit(z.string().check(z.lowercase()), "a", "A") &&
  isSplit(z.string().check(z.uppercase()), "A", "a") &&
  isRead(z.string().check(z.trim()), " a ", "a") &&
  isRead(z.string().check(z.toLowerCase()), "Ab", "ab") &&
  isRead(z.string().check(z.toUpperCase()), "Ab", "AB") &&
  isRead(z.string().check(z.normalize()), "e\u0301", "\u00e9") &&
  isRead(z.string().check(z.slugify()), "First Page", "first-page") &&
  isRead(z.string().check(z.overwrite((text: string) => `${text}!`)), "a", "a!");

const contact = z.email().max(15);

let address = isSplit(contact, "ada@example.com", "ada@") ? "ada@example.com" : "";

export const setAddress = (
  next: "ada@example.com" | "bob@example.com" | "ada@" | "a.long@example.com",
) => {
  if (contact.safeParse(next).success) address = next;
};

export const isAddressShort = () => address.includes("@example") && address.length <= 15;

let isFormatsRight = checkFormats();
let isFormatClassesRight = checkFormatClasses();
let isTextsRight = checkTexts();

export const readFormats = () => {
  isFormatsRight = checkFormats();
};

export const readFormatClasses = () => {
  isFormatClassesRight = checkFormatClasses();
};

export const readTexts = () => {
  isTextsRight = checkTexts();
};

export const areFormatsRight = () => isFormatsRight;

export const areFormatClassesRight = () => isFormatClassesRight;

export const areTextsRight = () => isTextsRight;
