import { describe, expect, it } from "vite-plus/test";
import { createIntlAgreement } from "../../src/typescript/spec/host-intl-agreement";
import { isReferenceNode } from "../../src/typescript/spec/realm";
import { INTL_HASHES } from "../../src/typescript/intl-hashes";

const CASES: [service: string, locale: string, bag: Record<string, unknown>][] = [
  ["Collator", "en-US", {}],
  ["Collator", "de", { sensitivity: "base" }],
  ["NumberFormat", "en-US", {}],
  ["NumberFormat", "en-US", { style: "decimal", notation: "standard" }],
  ["NumberFormat", "fr", { style: "currency", currency: "EUR", minimumFractionDigits: 0 }],
  ["DateTimeFormat", "en-US", {}],
  ["DateTimeFormat", "en-GB", { dateStyle: "medium", timeStyle: "short" }],
  ["DateTimeFormat", "ja", { year: "numeric", month: "long", day: "numeric" }],
  ["DateTimeFormat", "en-US", { timeZone: "Asia/Tokyo", hour: "numeric", minute: "2-digit" }],
  ["PluralRules", "en", { type: "ordinal" }],
];
const agreement = createIntlAgreement(INTL_HASHES, "en-US");

describe("createIntlAgreement", () => {
  it.runIf(isReferenceNode() && process.versions.bun === undefined).each(CASES)(
    "knows Node's %s in %s with %j",
    (service, locale, bag) => {
      expect(agreement.isKnown(service, [locale], bag, "text")).toBe(true);
      expect(agreement.isKnown(service, [locale], bag, "options")).toBe(true);
    },
  );

  it.runIf(isReferenceNode() && process.versions.bun === undefined).each([
    ["the first of two locales", "Collator", ["en-US", "de"], {}],
    [
      "the first locale that Node supports",
      "NumberFormat",
      ["unknown", "de"],
      { style: "percent" },
    ],
    ["the default for a locale that Node lacks", "NumberFormat", ["unknown"], {}],
    ["digits that no record has", "NumberFormat", ["de"], { minimumFractionDigits: 7 }],
    ["another language's digits", "NumberFormat", ["bo"], { maximumFractionDigits: 1 }],
    ["a numbering system in a tag", "NumberFormat", ["de-DE-u-nu-arab"], { style: "percent" }],
    ["a numbering system in an option", "NumberFormat", ["en-US"], { numberingSystem: "thai" }],
  ])("knows %s", (_name, service, locales, bag) => {
    expect(agreement.isKnown(service, locales, bag, "text")).toBe(true);
    expect(agreement.isKnown(service, locales, bag, "options")).toBe(true);
  });

  it.runIf(isReferenceNode() && process.versions.bun === undefined).each([
    ["Collator", "de-u-kn", "numeric", true],
    ["Collator", "de-u-kf-upper", "caseFirst", "upper"],
    ["DateTimeFormat", "en-US-u-ca-buddhist", "calendar", "buddhist"],
    ["RelativeTimeFormat", "ar-EG-u-nu-latn", "numberingSystem", "latn"],
  ])("knows %s in %s, but not with its own %s", (service, locale, option, value) => {
    expect(agreement.isKnown(service, [locale], {}, "text")).toBe(true);
    expect(agreement.isKnown(service, [locale], {}, "options")).toBe(true);
    expect(agreement.isKnown(service, [locale], { [option]: value }, "text")).toBe(false);
  });

  it
    .runIf(isReferenceNode() && process.versions.bun === undefined)
    .each(["en", "fa", "en-001", "en-GB", "ar-EG", "zh-Hant-TW"])(
    "gives Node's week in %s",
    (locale) => {
      const expected: unknown = Reflect.apply(
        Reflect.get(Intl.Locale.prototype, "getWeekInfo"),
        new Intl.Locale(locale),
        [],
      );
      expect(agreement.getWeekInfo(locale)).toEqual(expected);
    },
  );

  it.each(["en-u-fw-mon", "zh-Hant", "xx"])("doesn't know the week in %s", (locale) => {
    expect(agreement.getWeekInfo(locale)).toBeUndefined();
  });

  it("doesn't know a list whose first supported locale isn't known", () => {
    expect(agreement.isKnown("Collator", ["en-NZ", "en-US"], {}, "text")).toBe(false);
  });

  it("gives Node's digits of a currency", () => {
    const codes = ["JPY", "KWD", "EUR", "AFN", "ZZZ"];
    const expected = codes.map(
      (currency) =>
        new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
          .maximumFractionDigits,
    );
    expect(codes.map(agreement.getCurrencyDigits)).toEqual(expected);
  });

  it("doesn't know an answer that differs from Node's", () => {
    const hashes = { "Collator en-US": "?".repeat(1000) };
    const other = createIntlAgreement({ ...INTL_HASHES, hashes }, "en-US");
    expect(other.isKnown("Collator", ["en-US"], {}, "text")).toBe(false);
  });

  it.each([
    ["a locale without a record", "Collator", ["en-NZ"], {}],
    [
      "options without a record",
      "NumberFormat",
      ["en-US"],
      { trailingZeroDisplay: "stripIfInteger" },
    ],
    ["a numbering system without a record", "NumberFormat", ["en-US"], { numberingSystem: "adlm" }],
    ["the short names of another language", "NumberFormat", ["kn"], { notation: "compact" }],
    ["an option of another service", "Collator", ["en-US"], { style: "percent" }],
    ["a time zone without a record", "DateTimeFormat", ["en-US"], { timeZone: "Etc/GMT+5" }],
    [
      "the name of a zone in another language",
      "DateTimeFormat",
      ["de"],
      { timeZone: "Asia/Tokyo", timeStyle: "full" },
    ],
  ])("doesn't know %s", (_name, service, locales, bag) => {
    expect(agreement.isKnown(service, locales, bag, "text")).toBe(false);
  });

  it("knows a default locale's answers by its own record", () => {
    const german = createIntlAgreement(INTL_HASHES, "de-DE");
    const estonian = createIntlAgreement(INTL_HASHES, "et-EE");
    expect(german.locale).toBe("de-DE");
    expect(german.isKnown("Collator", [], {}, "text")).toBe(true);
    expect(agreement.isKnown("Collator", [], {}, "text")).toBe(true);
    expect(estonian.isKnown("Collator", [], {}, "text")).toBe(false);
  });

  it("doesn't know the options where a locale resolves to another than on Node", () => {
    const resolved = { ...INTL_HASHES.resolved, "Collator de-DE": "de-AT" };
    const other = createIntlAgreement({ ...INTL_HASHES, resolved }, "en-US");
    expect(other.isKnown("Collator", ["de-DE"], {}, "options")).toBe(false);
    expect(other.isKnown("Collator", ["de-DE"], {}, "text")).toBe(true);
  });
});
