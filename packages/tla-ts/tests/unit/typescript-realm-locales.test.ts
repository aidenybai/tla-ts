import { describe, expect, it } from "vite-plus/test";
import { HOST_BUILTINS } from "../../src/typescript/spec/host-builtins";
import { recordHostRealm } from "../../src/typescript/spec/realm";

const asked: string[] = [];
const supportedLocalesOf = HOST_BUILTINS.Intl.Collator.supportedLocalesOf;
HOST_BUILTINS.Intl.Collator.supportedLocalesOf = (locales, options) => {
  asked.push(String(locales));
  return supportedLocalesOf(locales, options);
};

const QUERY = { properties: [], keys: [], symbols: [], owners: [] };

describe("record the host's answers of the recorded locale tags as a read first asks for them", () => {
  it("asks the host's Intl nothing as it records the realm", () => {
    recordHostRealm(QUERY);
    expect(asked).toEqual([]);
  });

  it("gives a browser's realm, as JSON, what the host's Intl answers of each tag", () => {
    const realm = recordHostRealm(QUERY);
    const written: { recordedLocales: { tag: string }[] } = JSON.parse(JSON.stringify(realm));
    expect(written.recordedLocales).toEqual(
      written.recordedLocales.map((entry) =>
        JSON.parse(JSON.stringify({ tag: entry.tag, locale: realm.getLocale?.(entry.tag) })),
      ),
    );
    expect(written.recordedLocales.map((entry) => entry.tag)).toContain("en-US");
    expect(asked).toContain("en-US");
  });
});
