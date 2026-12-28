import { describe, expect, it } from "vite-plus/test";
import { NODE_LOCALE_NAMES } from "../../src/typescript/node-locale-names";
import {
  getCanonicalLocales,
  isLocaleSupported,
  LOCALE_SERVICES,
} from "../../src/typescript/spec/locale-names";
import { isReferenceNode } from "../../src/typescript/spec/realm";

const isRecordingNode = isReferenceNode() && process.versions.bun === undefined;

const getSupported = (service: string, tag: string) => {
  const find: unknown = Reflect.get(Reflect.get(Intl, service), "supportedLocalesOf");
  const found: unknown = typeof find === "function" ? find(tag) : undefined;
  return Array.isArray(found) && found.length > 0;
};

describe("getCanonicalLocales", () => {
  it("gives the canonical tags once each", () => {
    expect(getCanonicalLocales(["EN-us", "en-US", "iw"])).toEqual(["en-US", "he"]);
    expect(getCanonicalLocales("de-de")).toEqual(["de-DE"]);
  });

  it("rejects a tag that isn't valid", () => {
    expect(() => getCanonicalLocales("e")).toThrow("Invalid language tag: e");
  });
});

describe("the recorded locale names", () => {
  it.runIf(isRecordingNode)("are Node's names", () => {
    for (const [tag, canonical] of Object.entries(NODE_LOCALE_NAMES.tags)) {
      expect([tag, ...Intl.getCanonicalLocales(tag)]).toEqual([tag, canonical]);
    }
    for (const [language, canonical] of Object.entries(NODE_LOCALE_NAMES.languages)) {
      if (NODE_LOCALE_NAMES.tags[language] !== undefined) continue;
      expect([language, ...Intl.getCanonicalLocales(language)]).toEqual([language, canonical]);
    }
  });

  it.runIf(isRecordingNode)("are the languages that Node's services support", () => {
    // V8 takes up to 30 ms to look for a language, so this checks a part of them.
    const entries = Object.entries(NODE_LOCALE_NAMES.services);
    for (const [language, supported] of entries.filter((_entry, index) => index % 40 === 0)) {
      const services = LOCALE_SERVICES.map((service) => (getSupported(service, language) ? 1 : 0));
      expect([language, services.join("")]).toEqual([language, supported]);
      expect(isLocaleSupported("Collator", language, "best fit")).toBe(services[0] === 1);
    }
  });
});
