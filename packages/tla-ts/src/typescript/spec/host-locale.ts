import { HOST_BUILTINS } from "./host-builtins";
import { getUnitsOf } from "./units";
import {
  apply,
  caseOf,
  codeUnits,
  defineOperator,
  onLine,
  recordOf,
  setOf,
  string,
  withInnerLines,
  type CodeNode,
} from "./code-store";
import type { CodeDefinition } from "./code-tree";
import type { HostLocale, HostRealm } from "./realm";

export const LOCALE_METHODS = [
  "toLocaleString",
  "toLocaleDateString",
  "toLocaleTimeString",
  "localeCompare",
];

const TAILORED_CASING = new Set(["az", "el", "hy", "lt", "tr"]);

export const getHostRealmFacts = (realm: HostRealm) =>
  `HostRealmFact(name) ==
  CASE name = "isUtc" -> ${realm.timeZone === "UTC" ? "TRUE" : "FALSE"}
    [] name = "zoneName" -> <<${Array.from(realm.zoneName, (character) => character.charCodeAt(0)).join(", ")}>>
    [] name = "tailorsCase" -> ${TAILORED_CASING.has(new HOST_BUILTINS.Intl.Locale(realm.locale).language) ? "TRUE" : "FALSE"}
    [] name = "isEnglish" -> ${new HOST_BUILTINS.Intl.Locale(realm.locale).language === "en" ? "TRUE" : "FALSE"}`;

export const getLocaleEntry = (locale: HostLocale | undefined) =>
  locale === undefined
    ? recordOf([["found", string("invalid")]])
    : recordOf([
        ["found", string("locale")],
        ["canonical", codeUnits(locale.canonical)],
        ["lookup", setOf(locale.lookup.map(string))],
        ["bestFit", setOf(locale.bestFit.map(string))],
        ["differs", setOf(locale.differs.map(string))],
      ]);

export interface TextSourceInput {
  readonly cacheKey?: string;
  readonly getText: () => string;
}

const localeTagsCache = new Map<string, readonly string[]>();
const MAX_LOCALE_TAGS_CACHE = 1024;

const extractLocaleTags = (text: string): string[] => {
  const out = new Set<string>();
  for (const match of text.matchAll(/["'`]([A-Za-z0-9_-]{1,60})["'`]/g)) {
    out.add(match[1]);
  }
  return [...out];
};

const collectLocaleTags = (input: string | readonly TextSourceInput[]): string[] => {
  if (typeof input === "string") return extractLocaleTags(input);
  const out: string[] = [];
  for (let i = 0; i < input.length; i++) {
    const item = input[i];
    if (item.cacheKey !== undefined) {
      let cached = localeTagsCache.get(item.cacheKey);
      if (cached === undefined) {
        cached = extractLocaleTags(item.getText());
        if (localeTagsCache.size >= MAX_LOCALE_TAGS_CACHE) {
          const oldest = localeTagsCache.keys().next().value;
          if (oldest !== undefined) localeTagsCache.delete(oldest);
        }
        localeTagsCache.set(item.cacheKey, cached);
      }
      for (let j = 0; j < cached.length; j++) out.push(cached[j]);
    } else {
      const extracted = extractLocaleTags(item.getText());
      for (let j = 0; j < extracted.length; j++) out.push(extracted[j]);
    }
  }
  return out;
};

export const getHostLocale = (
  text: string | readonly TextSourceInput[],
  words: ReadonlySet<string>,
  answers: ReadonlySet<string>,
  literals: ReadonlySet<string>,
  realm: HostRealm,
  learned: readonly string[],
): Pick<CodeDefinition, "code" | "text"> => {
  if (
    learned.length === 0 &&
    !["Intl", "toLocaleString", "localeCompare", "toLocaleLowerCase", "toLocaleUpperCase"].some(
      (word) => words.has(word),
    )
  )
    return { text: `HostLocale(tag) == [found |-> "unknown"]` };
  const recorded = new Map(realm.recordedLocales.map((entry) => [entry.tag, entry]));
  const tags = [
    ...new Set([
      ...collectLocaleTags(text),
      ...[...literals].filter((literal) => literal.length <= 60),
      realm.locale,
      ...[...answers].filter((answer) => /^[A-Za-z0-9-]{2,60}$/.test(answer)),
      ...learned,
    ]),
  ].filter((tag) => realm.getLocale !== undefined || recorded.has(tag));
  const entries = new Map<string, CodeNode>();
  for (const tag of tags) {
    const locale = realm.getLocale === undefined ? recorded.get(tag)?.locale : realm.getLocale(tag);
    const entry = getLocaleEntry(locale);
    entries.set(tag, entry);
    if (locale !== undefined && !entries.has(locale.canonical))
      entries.set(locale.canonical, entry);
  }
  return entries.size === 0
    ? { text: `HostLocale(tag) == [found |-> "unknown"]` }
    : {
        code: defineOperator(
          "HostLocale",
          ["tag"],
          onLine(
            withInnerLines(
              caseOf(
                [...entries].map(
                  (pair) => [apply("=", ["tag", codeUnits(pair[0])]), pair[1]] as const,
                ),
                recordOf([["found", string("unknown")]]),
              ),
              4,
            ),
            2,
          ),
        ),
      };
};

export { getUnitsOf };
