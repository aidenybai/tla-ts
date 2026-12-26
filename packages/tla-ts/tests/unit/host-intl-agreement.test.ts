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

  it("doesn't know an answer that differs from Node's", () => {
    const hashes = { "Collator en-US": "?".repeat(1000) };
    const other = createIntlAgreement({ ...INTL_HASHES, hashes }, "en-US");
    expect(other.isKnown("Collator", ["en-US"], {}, "text")).toBe(false);
  });

  it.each([
    ["a locale without a record", "Collator", ["en-NZ"], {}],
    ["two locales", "Collator", ["en-US", "de"], {}],
    ["options without a record", "NumberFormat", ["en-US"], { minimumFractionDigits: 7 }],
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

  it("doesn't know the default locale's answers where Node's isn't en-US", () => {
    const german = createIntlAgreement(INTL_HASHES, "de-DE");
    expect(german.isKnown("Collator", [], {}, "text")).toBe(false);
    expect(agreement.isKnown("Collator", [], {}, "text")).toBe(true);
  });
});
