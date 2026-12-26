import type { IntlAgreement } from "./host-intl-agreement";
import type { Library, OwnedProperty } from "./library";
import { printCode } from "./code-tree";
import { getNumber } from "./code-store";

// The Node whose realm a recorded host holds, the project's reference, which .node-version pins.
export const REFERENCE_NODE = "26";

export const isReferenceNode = () =>
  globalThis.process?.versions?.node?.split(".")[0] === REFERENCE_NODE;

export interface HostLocale {
  canonical: string;
  lookup: string[];
  bestFit: string[];
  differs: string[];
}

export interface HostGlobal {
  name: string;
  record: string | undefined;
}

export interface HostRealm {
  scriptGlobals: HostGlobal[];
  moduleGlobals: HostGlobal[];
  moduleGlobalNames: string[];
  builtInProperties: { owner: string; key: string; record: string | undefined }[];
  // The realm's properties that the host lacks, such as proposals engine262 has and Node doesn't.
  missingProperties: OwnedProperty[];
  keyOrders: { owner: string; keys: (string | number)[] }[];
  locale: string;
  timeZone: string;
  zoneName: string;
  parseDate?: (text: string) => number;
  isRejectedZone?: (name: string) => boolean;
  getLocale?: (tag: string) => HostLocale | undefined;
  /** Which of the host's Intl answers are Node's, where the host isn't Node. */
  intl?: IntlAgreement;
  recordedLocales: { tag: string; locale?: HostLocale }[];
  builtinModules: string[];
}

export interface RuntimeRealm {
  moduleGlobals: HostRealm["moduleGlobals"];
  missingProperties: HostRealm["missingProperties"];
  keyOrders: HostRealm["keyOrders"];
}

export const getRuntimeRealmKey = (realm: RuntimeRealm) =>
  JSON.stringify([
    realm.moduleGlobals.map((global) => global.name),
    realm.missingProperties,
    realm.keyOrders,
  ]);
const RECORDED_LOCALE_TAGS = [
  "en-US",
  "en",
  "en-GB",
  "ar",
  "de",
  "de-DE",
  "es",
  "es-ES",
  "fr",
  "fr-FR",
  "hi",
  "it",
  "ja",
  "ja-JP",
  "ko",
  "nl",
  "pt",
  "pt-BR",
  "ru",
  "sv",
  "tr",
  "zh",
  "zh-CN",
  "zh-TW",
];

const HOST_TIMERS = ["setInterval", "setImmediate", "queueMicrotask"];

const MODELED_GLOBALS = new Set([
  "global",
  "console",
  "process",
  "performance",
  "navigator",
  "queueMicrotask",
  "setImmediate",
  "clearImmediate",
  "clearTimeout",
  "MessageChannel",
  "atob",
  "btoa",
  "structuredClone",
  "Headers",
  "Response",
]);

const QUIET_CONSTRUCTORS = new Set([
  "TextEncoder",
  "TextDecoder",
  "AbortController",
  "ReadableStream",
]);

const LOCALE_SERVICES = [
  "Collator",
  "DateTimeFormat",
  "DisplayNames",
  "DurationFormat",
  "ListFormat",
  "NumberFormat",
  "PluralRules",
  "RelativeTimeFormat",
  "Segmenter",
].filter((service) => service in Intl);

const getBoolean = (isTrue: boolean) => (isTrue ? "TRUE" : "FALSE");

const isConstructor = (value: unknown) => {
  if (typeof value !== "function") return false;
  try {
    Reflect.construct(String, [], value);
    return true;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return false;
  }
};

const getHostProperty = (
  owner: string,
  name: string,
  descriptor: PropertyDescriptor | undefined,
  host: object | undefined,
) => {
  if (descriptor === undefined) return undefined;
  const isAccessor = !("value" in descriptor);
  const value: unknown = !isAccessor
    ? descriptor.value
    : host === undefined
      ? undefined
      : Reflect.get(host, name);
  const primitive =
    value === undefined
      ? "Undefined"
      : value === null
        ? "Null"
        : typeof value === "boolean"
          ? value
            ? "True"
            : "False"
          : typeof value === "number"
            ? `Num(${printCode(getNumber(value))})`
            : typeof value === "string"
              ? `Str(N(${JSON.stringify(value)}))`
              : undefined;
  const kind =
    (MODELED_GLOBALS.has(name) && host !== undefined) ||
    (owner === "Error" && name === "captureStackTrace")
      ? name
      : isAccessor && host === undefined
        ? "accessor"
        : typeof value === "function" || (typeof value === "object" && value !== null)
          ? typeof value
          : value === undefined && isAccessor
            ? "undefined"
            : primitive !== undefined
              ? "value"
              : undefined;
  return kind === undefined
    ? undefined
    : `[owner |-> "${owner}", name |-> N("${name}"), kind |-> "${kind}", value |-> ${primitive ?? "Undefined"}, isConstructor |-> ${getBoolean(isConstructor(value))}, isQuiet |-> ${getBoolean(owner === "GlobalObject" && QUIET_CONSTRUCTORS.has(name))}, isAccessor |-> ${getBoolean(isAccessor)}, writable |-> ${getBoolean(descriptor.writable === true)}, enumerable |-> ${getBoolean(descriptor.enumerable === true)}, configurable |-> ${getBoolean(descriptor.configurable === true)}]`;
};

export interface RealmQuery {
  properties: OwnedProperty[];
  keys: string[];
  symbols: string[];
  owners: string[];
}

export const getRealmQuery = (library: Library): RealmQuery => ({
  properties: library.properties,
  keys: [
    ...new Set(
      [...library.definitions.values()].flatMap((definition) =>
        [...definition.text.matchAll(/\bSV\("([^"]+)"\)/g)].map((match) => match[1]),
      ),
    ),
  ],
  symbols: [
    ...(
      /WellKnownSymbols ==([^>]*)>>/.exec(
        library.definitions.get("WellKnownSymbols")?.text ?? "",
      )?.[1] ?? ""
    ).matchAll(/"([^"]+)"/g),
  ].map((match) => match[1]),
  owners: [
    ...new Set([
      "GlobalObject",
      ...library.properties.map((property) => property.owner),
      ...[...library.definitions.values()].flatMap((definition) =>
        [...definition.text.matchAll(/\b(?:IntrinsicObject|Ctor)\("([A-Za-z0-9_]+)"/g)].map(
          (match) => match[1],
        ),
      ),
    ]),
  ],
});

const rejectedZoneCache = new WeakMap<object, Map<string, boolean>>();
const MAX_REJECTED_ZONE_CACHE = 4096;

export const hasHostTemporalZonedDateTime = (scriptGlobal: object): boolean => {
  const temporal: unknown = Reflect.get(scriptGlobal, "Temporal");
  if (typeof temporal !== "object" || temporal === null) return false;
  return typeof Reflect.get(temporal, "ZonedDateTime") === "function";
};

export const isRejectedZone = (scriptGlobal: object, name: string) => {
  let cache = rejectedZoneCache.get(scriptGlobal);
  const cached = cache?.get(name);
  if (cached !== undefined) return cached;
  const temporal: unknown = Reflect.get(scriptGlobal, "Temporal");
  if (typeof temporal !== "object" || temporal === null) return false;
  const zoned: unknown = Reflect.get(temporal, "ZonedDateTime");
  if (typeof zoned !== "function") return false;
  let result: boolean;
  try {
    Reflect.construct(zoned, [0n, name]);
    result = false;
  } catch (error) {
    if (Reflect.get(Object(error), "name") !== "RangeError") throw error;
    result = true;
  }
  if (cache === undefined) {
    cache = new Map();
    rejectedZoneCache.set(scriptGlobal, cache);
  }
  if (cache.size < MAX_REJECTED_ZONE_CACHE) cache.set(name, result);
  return result;
};

const readLocale = (tag: string): HostLocale | undefined => {
  const canonical = (() => {
    try {
      return Intl.getCanonicalLocales(tag)[0];
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      return undefined;
    }
  })();
  if (canonical === undefined) return undefined;
  const getSupported = (localeMatcher: string) =>
    LOCALE_SERVICES.filter((service) => {
      const supported: unknown = Reflect.apply(
        Reflect.get(Reflect.get(Intl, service), "supportedLocalesOf"),
        undefined,
        [tag, { localeMatcher }],
      );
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

const getZoneName = () => / \(.*\)$/.exec(new Date(0).toString())?.[0] ?? "";

const getDefaultTag = (environment: NodeJS.ProcessEnv) => {
  const name = environment.LC_ALL ?? environment.LC_MESSAGES ?? environment.LANG ?? "C";
  const tag = name.split(/[.@]/)[0].replaceAll("_", "-");
  return tag === "C" || tag === "POSIX" ? "en-US" : tag;
};

// Bun's default locale is always en-US, and Node's is the environment's.
const getEnvironmentLocale = () => {
  try {
    return Intl.getCanonicalLocales(getDefaultTag(globalThis.process.env))[0] ?? "und";
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return "und";
  }
};

/** A realm that Node recorded, with what the running host tells in place of the recording machine's. */
export const getLiveRealm = (
  recorded: HostRealm,
  createAgreement: (locale: string) => IntlAgreement,
): HostRealm => {
  const locale = getEnvironmentLocale();
  let agreement: IntlAgreement | undefined;
  return {
    ...recorded,
    locale,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    zoneName: getZoneName(),
    parseDate: (text) => Date.parse(text),
    isRejectedZone: hasHostTemporalZonedDateTime(globalThis)
      ? (name) => isRejectedZone(globalThis, name)
      : undefined,
    getLocale: readLocale,
    get intl() {
      return (agreement ??= createAgreement(locale));
    },
  };
};

export const recordHostRealm = (query: RealmQuery): HostRealm => {
  const scriptGlobal: object = process.getBuiltinModule("node:vm").runInNewContext("globalThis");
  const getHostObject = (owner: string): object | undefined => {
    if (owner === "GlobalObject") return scriptGlobal;
    const isPrototype = owner.endsWith("Prototype");
    const base = isPrototype ? owner.slice(0, -"Prototype".length) : owner;
    const namespace = ["Temporal", "Intl"].find((name) => base.startsWith(name) && base !== name);
    const holder: unknown =
      namespace === undefined ? scriptGlobal : Reflect.get(scriptGlobal, namespace);
    const found: unknown =
      base === "TypedArray"
        ? Object.getPrototypeOf(Reflect.get(scriptGlobal, "Int8Array"))
        : typeof holder === "object" && holder !== null
          ? Reflect.get(holder, namespace === undefined ? base : base.slice(namespace.length))
          : undefined;
    if ((typeof found !== "object" && typeof found !== "function") || found === null)
      return undefined;
    const object: unknown = isPrototype ? Reflect.get(found, "prototype") : found;
    return (typeof object === "object" || typeof object === "function") && object !== null
      ? object
      : undefined;
  };
  const realmGlobals = new Set([
    ...query.properties
      .filter((property) => property.owner === "GlobalObject")
      .map((property) => property.key),
    "setTimeout",
    "exports",
    "require",
    "module",
    "__filename",
    "__dirname",
  ]);
  const getHostOnlyGlobals = (names: string[]) =>
    [...names, ...HOST_TIMERS].filter((name) => !realmGlobals.has(name));
  // A Node worker lists the globals V8 adds behind flags, such as WebAssembly, before Node's own.
  const mainGlobals: unknown = Reflect.get(
    Object(process.getBuiltinModule("node:worker_threads").workerData),
    "mainGlobals",
  );
  const moduleGlobalNames: string[] = Array.isArray(mainGlobals)
    ? mainGlobals
    : Object.getOwnPropertyNames(globalThis);
  const known = new Set(query.keys);
  const symbols = query.symbols;
  const localeCache = new Map<string, HostLocale | undefined>();
  const MAX_LOCALE_CACHE = 4096;
  const getLocale = (tag: string): HostLocale | undefined => {
    if (localeCache.has(tag)) return localeCache.get(tag);
    const result = readLocale(tag);
    if (localeCache.size < MAX_LOCALE_CACHE) localeCache.set(tag, result);
    return result;
  };
  let cachedDefaults: Intl.ResolvedDateTimeFormatOptions | undefined;
  const getDefaults = () => (cachedDefaults ??= new Intl.DateTimeFormat().resolvedOptions());
  let cachedScriptGlobals: HostRealm["scriptGlobals"] | undefined;
  let cachedBuiltInProperties: HostRealm["builtInProperties"] | undefined;
  let cachedZoneName: string | undefined;
  let cachedBuiltinModules: string[] | undefined;
  let recordedLocales: HostRealm["recordedLocales"] | undefined;
  return {
    get scriptGlobals() {
      cachedScriptGlobals ??= getHostOnlyGlobals(Object.getOwnPropertyNames(scriptGlobal)).map(
        (name) => ({
          name,
          get record() {
            return getHostProperty(
              "GlobalObject",
              name,
              Object.getOwnPropertyDescriptor(scriptGlobal, name),
              undefined,
            );
          },
        }),
      );
      return cachedScriptGlobals;
    },
    moduleGlobalNames,
    moduleGlobals: getHostOnlyGlobals(moduleGlobalNames).map((name) => ({
      name,
      // Node loads undici to describe FormData, so only a program that names a global reads it.
      get record() {
        // Node warns where code reads localStorage without --localstorage-file.
        return getHostProperty(
          "GlobalObject",
          name,
          Object.getOwnPropertyDescriptor(globalThis, name),
          name === "localStorage" ? undefined : globalThis,
        );
      },
    })),
    get builtInProperties() {
      cachedBuiltInProperties ??= [
        ...new Set(query.properties.map((property) => property.owner)),
      ].flatMap((owner) => {
        const object = owner === "GlobalObject" ? undefined : getHostObject(owner);
        return object === undefined
          ? []
          : Object.getOwnPropertyNames(object)
              .filter((key) => !known.has(key))
              .map((key) => ({
                owner,
                key,
                record: getHostProperty(
                  owner,
                  key,
                  Object.getOwnPropertyDescriptor(object, key),
                  undefined,
                ),
              }));
      });
      return cachedBuiltInProperties;
    },
    missingProperties: query.properties
      .filter((property) => {
        const object = getHostObject(property.owner);
        return object !== undefined && !(property.key in object);
      })
      .map((property) => ({ owner: property.owner, key: property.key })),
    keyOrders: query.owners.flatMap((owner) => {
      const object = getHostObject(owner);
      return object === undefined
        ? []
        : [
            {
              owner,
              keys: Reflect.ownKeys(object).flatMap<string | number>((key) => {
                if (typeof key === "string") return [key];
                const index = symbols.indexOf(key.description ?? "");
                return index === -1 ? [] : [index + 1];
              }),
            },
          ];
    }),
    get locale() {
      return getDefaults().locale;
    },
    get timeZone() {
      return getDefaults().timeZone;
    },
    get zoneName() {
      cachedZoneName ??= getZoneName();
      return cachedZoneName;
    },
    parseDate: (text) => Date.parse(text),
    isRejectedZone: hasHostTemporalZonedDateTime(scriptGlobal)
      ? (name) => isRejectedZone(scriptGlobal, name)
      : undefined,
    getLocale,
    get recordedLocales() {
      recordedLocales ??= RECORDED_LOCALE_TAGS.map((tag) => ({ tag, locale: getLocale(tag) }));
      return recordedLocales;
    },
    get builtinModules() {
      cachedBuiltinModules ??= [...process.getBuiltinModule("node:module").builtinModules];
      return cachedBuiltinModules;
    },
  };
};

// As Node's isBuiltin: an id that builtinModules lists with "node:", such as node:test, loads only with it.
export const isBuiltinModule = (realm: HostRealm, id: string) =>
  id.startsWith("node:")
    ? realm.builtinModules.some((name) => name.replace(/^node:/, "") === id.slice("node:".length))
    : realm.builtinModules.includes(id);
