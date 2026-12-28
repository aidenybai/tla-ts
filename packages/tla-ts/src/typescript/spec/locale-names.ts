import { NODE_LOCALE_NAMES } from "../node-locale-names";
import { HOST_BUILTINS } from "./host-builtins";

export interface RecordedLocaleNames {
  /** The canonical tag of each tag that is an alias as a whole, in lowercase. */
  tags: Record<string, string>;
  /** The canonical tag of each language that has another name. */
  languages: Record<string, string>;
  scripts: Record<string, string>;
  regions: Record<string, string>;
  /** The region of a language and a region that was split, where it isn't the usual one. */
  languageRegions: Record<string, string>;
  /** Whether each of LOCALE_SERVICES supports a language, as a 1 or a 0, for each language that any supports. */
  services: Record<string, string>;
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

const isBun = globalThis.process?.versions?.bun !== undefined;

const LOCALE_TAG =
  /^(?<language>[a-z]{2,8})(?:-(?<script>[a-z]{4}))?(?:-(?<region>[a-z]{2}|\d{3}))?(?<variants>(?:-(?:[a-z\d]{5,8}|\d[a-z\d]{3}))*)(?<rest>-.*)?$/i;

const getLocaleParts = (tag: string) => LOCALE_TAG.exec(tag)?.groups;

const VARIANTS: Record<string, string> = {
  aaland: "",
  arevela: "",
  arevmda: "",
  heploc: "alalc97",
  polytoni: "polyton",
  posix: "",
};

// V8 replaces the subtags that CLDR renamed, and JavaScriptCore only some languages.
const getNodeCanonical = (tag: string, canonical: string) => {
  const whole = NODE_LOCALE_NAMES.tags[tag.toLowerCase()];
  if (whole !== undefined) return whole;
  const given = getLocaleParts(tag);
  const made = getLocaleParts(canonical);
  if (given === undefined || made === undefined) return canonical;
  const code = given.language.toLowerCase();
  const own = getLocaleParts(NODE_LOCALE_NAMES.languages[code] ?? code);
  if (own === undefined) return canonical;
  const variants = given.variants.toLowerCase().split("-").slice(1);
  const language = own.language === "hy" && variants.includes("arevmda") ? "hyw" : own.language;
  const script =
    given.script === undefined
      ? own.script
      : (NODE_LOCALE_NAMES.scripts[made.script] ?? made.script);
  const region =
    given.region === undefined
      ? (own.region ?? (variants.includes("aaland") ? "AX" : undefined))
      : (NODE_LOCALE_NAMES.languageRegions[`${language}-${made.region}`] ??
        NODE_LOCALE_NAMES.regions[made.region] ??
        made.region);
  const renamed = variants
    .filter((variant) => variant !== "hepburn" || !variants.includes("heploc"))
    .map((variant) => VARIANTS[variant] ?? variant)
    .toSorted();
  return `${[language, script, region, ...renamed].filter(Boolean).join("-")}${made.rest ?? ""}`;
};

/** The canonical tags that Node gives. */
export const getCanonicalLocales = (locales: string | readonly string[]): string[] => {
  const tags = typeof locales === "string" ? [locales] : locales;
  if (!isBun) return HOST_BUILTINS.Intl.getCanonicalLocales([...tags]);
  return [
    ...new Set(
      tags.map((tag) => getNodeCanonical(tag, HOST_BUILTINS.Intl.getCanonicalLocales(tag)[0])),
    ),
  ];
};

const isNodeLocaleSupported = (service: string, canonical: string) =>
  NODE_LOCALE_NAMES.services[canonical.split("-")[0]]?.[LOCALE_SERVICES.indexOf(service)] === "1";

/** Whether Node's constructor of a service supports any of the canonical tags, which Node reads as they're written. */
export const isAnyLocaleSupported = (
  service: string,
  canonical: readonly string[],
  localeMatcher: string,
  written: unknown = canonical,
) => {
  if (isBun) return canonical.some((tag) => isNodeLocaleSupported(service, tag));
  const found: unknown = Reflect.apply(
    Reflect.get(Reflect.get(HOST_BUILTINS.Intl, service), "supportedLocalesOf"),
    undefined,
    [written, { localeMatcher }],
  );
  return Array.isArray(found) && found.length > 0;
};

/** Whether Node's constructor of a service supports a canonical tag. */
export const isLocaleSupported = (service: string, canonical: string, localeMatcher: string) =>
  isAnyLocaleSupported(service, [canonical], localeMatcher);
