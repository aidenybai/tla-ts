import { TlaError } from "../../errors";
import { isErrorNamed } from "../../realm-checks";
import { HOST_BUILTINS } from "./host-builtins";
import type { Library, OwnedProperty } from "./library";
import { printCode } from "./code-tree";
import { getNumber } from "./code-store";
import { getUnitsOf } from "./units";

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

export interface MissingProperty {
  owner: string;
  key: string | number;
}

// Node 22 registers Symbol.dispose and Symbol.asyncDispose itself, because its V8 lacks them.
export interface RegisteredSymbol {
  name: string;
  key: string;
  id: number;
}

export interface HostRealm {
  scriptGlobals: HostGlobal[];
  moduleGlobals: HostGlobal[];
  moduleGlobalNames: string[];
  builtInProperties: { owner: string; key: string; record: string | undefined }[];
  // The realm's properties that the host lacks, such as proposals engine262 has and Node doesn't.
  missingProperties: MissingProperty[];
  registeredSymbols: RegisteredSymbol[];
  keyOrders: { owner: string; keys: (string | number)[] }[];
  locale: string;
  timeZone: string;
  zoneName: string;
  parseDate?: (text: string) => number;
  isRejectedZone?: (name: string) => boolean;
  getLocale?: (tag: string) => HostLocale | undefined;
  recordedLocales: { tag: string; locale?: HostLocale }[];
  builtinModules: string[];
}

export interface RuntimeRealm {
  moduleGlobals: HostRealm["moduleGlobals"];
  missingProperties: HostRealm["missingProperties"];
  registeredSymbols: HostRealm["registeredSymbols"];
  keyOrders: HostRealm["keyOrders"];
}

export const getRuntimeRealmKey = (realm: RuntimeRealm) =>
  JSON.stringify([
    realm.moduleGlobals.map((global) => global.name),
    realm.missingProperties,
    realm.registeredSymbols,
    realm.keyOrders,
  ]);

const getKeyText = (key: string | number) =>
  typeof key === "string" ? `Str(${getUnitsOf(key)})` : `Sym(${key})`;

export const getHostRealmText = (realm: RuntimeRealm) => {
  const globals = realm.moduleGlobals.map((global) => getUnitsOf(global.name));
  const keyOrders = realm.keyOrders.map(
    (order) => `[name |-> "${order.owner}", keys |-> <<${order.keys.map(getKeyText).join(", ")}>>]`,
  );
  const missing = realm.missingProperties.map(
    (property) => `<<"${property.owner}", ${getKeyText(property.key)}>>`,
  );
  const registered = realm.registeredSymbols.map(
    (symbol) =>
      `<<${getKeyText(symbol.name)}, ${getKeyText(symbol.key)}, ${getKeyText(symbol.id)}>>`,
  );
  return `HostRealm == [missingProperties |-> <<${missing.join(", ")}>>, registeredSymbols |-> <<${registered.join(", ")}>>, keyOrders |-> <<${keyOrders.join(",\n  ")}>>, globals |-> {${globals.join(", ")}}]`;
};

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
  "setInterval",
  "clearInterval",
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
    if (!isErrorNamed(error, "TypeError")) throw error;
    return false;
  }
};

interface HostProperty {
  type: string;
  value: unknown;
  isConstructor: boolean;
  isAccessor: boolean;
  isRead: boolean;
  isWritable: boolean;
  isEnumerable: boolean;
  isConfigurable: boolean;
}

const readHostProperty = (
  name: string,
  descriptor: PropertyDescriptor | undefined,
  host: object | undefined,
): HostProperty | undefined => {
  if (descriptor === undefined) return undefined;
  const isAccessor = !("value" in descriptor);
  const value: unknown = !isAccessor
    ? descriptor.value
    : host === undefined
      ? undefined
      : Reflect.get(host, name);
  return {
    type: typeof value,
    value,
    isConstructor: isConstructor(value),
    isAccessor,
    isRead: host !== undefined,
    isWritable: descriptor.writable === true,
    isEnumerable: descriptor.enumerable === true,
    isConfigurable: descriptor.configurable === true,
  };
};

const getPropertyRecord = (owner: string, name: string, property: HostProperty | undefined) => {
  if (property === undefined) return undefined;
  const value = property.value;
  const primitive =
    property.type === "undefined"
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
    (MODELED_GLOBALS.has(name) && property.isRead) ||
    (owner === "Error" && name === "captureStackTrace")
      ? name
      : property.isAccessor && !property.isRead
        ? "accessor"
        : property.type === "function" || (property.type === "object" && value !== null)
          ? property.type
          : property.type === "undefined" && property.isAccessor
            ? "undefined"
            : primitive !== undefined
              ? "value"
              : undefined;
  return kind === undefined
    ? undefined
    : `[owner |-> "${owner}", name |-> N("${name}"), kind |-> "${kind}", value |-> ${primitive ?? "Undefined"}, isConstructor |-> ${getBoolean(property.isConstructor)}, isQuiet |-> ${getBoolean(owner === "GlobalObject" && QUIET_CONSTRUCTORS.has(name))}, isAccessor |-> ${getBoolean(property.isAccessor)}, writable |-> ${getBoolean(property.isWritable)}, enumerable |-> ${getBoolean(property.isEnumerable)}, configurable |-> ${getBoolean(property.isConfigurable)}]`;
};

// Node warns where code reads localStorage without --localstorage-file.
const UNREAD_GLOBAL = "localStorage";

const COMMON_JS_NAMES = ["exports", "require", "module", "__filename", "__dirname"];

export const hasNodeFlags = () =>
  Boolean(process.env.NODE_OPTIONS) ||
  process.execArgv.some((argument) => !/^--(?:stack-size|max-old-space-size)=\d+$/.test(argument));

export const getOwnGlobals = (): HostGlobal[] => {
  // A Node worker lists the globals V8 adds behind flags, such as WebAssembly, before Node's own.
  const mainGlobals: unknown = Reflect.get(
    Object(process.getBuiltinModule("node:worker_threads").workerData),
    "mainGlobals",
  );
  const names: string[] = Array.isArray(mainGlobals)
    ? mainGlobals
    : Object.getOwnPropertyNames(globalThis);
  return names.map((name) => ({
    name,
    // Node loads undici to describe FormData, so only a program that names a global reads it.
    get record() {
      return getPropertyRecord(
        "GlobalObject",
        name,
        readHostProperty(
          name,
          Object.getOwnPropertyDescriptor(globalThis, name),
          name === UNREAD_GLOBAL ? undefined : globalThis,
        ),
      );
    },
  }));
};

const GLOBALS_READER = `
const isConstructor = (value) => {
  if (typeof value !== "function") return false;
  try {
    Reflect.construct(String, [], value);
    return true;
  } catch {
    return false;
  }
};
const properties = Object.getOwnPropertyNames(globalThis).map((name) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
  const isAccessor = !("value" in descriptor);
  const isRead = name !== "${UNREAD_GLOBAL}";
  const value = isAccessor ? (isRead ? globalThis[name] : undefined) : descriptor.value;
  return [name, {
    type: typeof value,
    value: Object(value) === value || typeof value === "symbol" ? undefined : value,
    isConstructor: isConstructor(value),
    isAccessor,
    isRead,
    isWritable: descriptor.writable === true,
    isEnumerable: descriptor.enumerable === true,
    isConfigurable: descriptor.configurable === true,
  }];
});
process.getBuiltinModule("node:worker_threads").parentPort.postMessage(properties);`;

export const readNewGlobals = async (order: readonly string[]): Promise<HostGlobal[]> => {
  const threads = process.getBuiltinModule("node:worker_threads");
  const worker = new threads.Worker(GLOBALS_READER, { eval: true, stdout: true, stderr: true });
  const read = await new Promise<Map<string, HostProperty>>((resolve, reject) => {
    worker.once("message", (properties: [string, HostProperty][]) => resolve(new Map(properties)));
    worker.once("error", reject);
    worker.once("exit", (code) =>
      reject(new TlaError(`the thread that reads Node's globals exited with code ${code}`)),
    );
  });
  await worker.terminate();
  for (const name of COMMON_JS_NAMES) read.delete(name);
  return [...new Set([...order, ...read.keys()])].flatMap((name) => {
    const property = read.get(name);
    return property === undefined
      ? []
      : [{ name, record: getPropertyRecord("GlobalObject", name, property) }];
  });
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

export const recordHostRealm = (
  query: RealmQuery,
  globals: readonly HostGlobal[] = getOwnGlobals(),
): HostRealm => {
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
    ...COMMON_JS_NAMES,
  ]);
  const getHostOnlyGlobals = (names: string[]) =>
    [...names, ...HOST_TIMERS].filter((name) => !realmGlobals.has(name));
  const moduleGlobalNames = globals.map((global) => global.name);
  const globalsByName = new Map(globals.map((global) => [global.name, global]));
  const known = new Set(query.keys);
  const symbols = query.symbols;
  const hostSymbol = Object(Reflect.get(scriptGlobal, "Symbol"));
  const registeredSymbols = ["dispose", "asyncDispose"]
    .filter((name) => !(name in hostSymbol))
    .map((name) => ({
      name,
      key: `nodejs.${name}`,
      id: symbols.indexOf(`Symbol.${name}`) + 1,
    }));
  const localeCache = new Map<string, HostLocale | undefined>();
  const MAX_LOCALE_CACHE = 4096;
  const getLocale = (tag: string): HostLocale | undefined => {
    if (localeCache.has(tag)) return localeCache.get(tag);
    const canonical = (() => {
      try {
        return HOST_BUILTINS.Intl.getCanonicalLocales(tag)[0];
      } catch (error) {
        if (!(error instanceof HOST_BUILTINS.RangeError)) throw error;
        return undefined;
      }
    })();
    if (canonical === undefined) {
      if (localeCache.size < MAX_LOCALE_CACHE) localeCache.set(tag, undefined);
      return undefined;
    }
    const getSupported = (localeMatcher: string) =>
      LOCALE_SERVICES.filter((service) => {
        const supported: unknown = Reflect.apply(
          Reflect.get(Reflect.get(HOST_BUILTINS.Intl, service), "supportedLocalesOf"),
          undefined,
          [tag, { localeMatcher }],
        );
        return Array.isArray(supported) && supported.length > 0;
      });
    const lookup = getSupported("lookup");
    const bestFit = getSupported("best fit");
    const result: HostLocale = {
      canonical,
      lookup,
      bestFit,
      differs: LOCALE_SERVICES.filter(
        (service) => lookup.includes(service) !== bestFit.includes(service),
      ),
    };
    if (localeCache.size < MAX_LOCALE_CACHE) localeCache.set(tag, result);
    return result;
  };
  let cachedDefaults: Intl.ResolvedDateTimeFormatOptions | undefined;
  const getDefaults = () =>
    (cachedDefaults ??= new HOST_BUILTINS.Intl.DateTimeFormat().resolvedOptions());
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
            return getPropertyRecord(
              "GlobalObject",
              name,
              readHostProperty(
                name,
                Object.getOwnPropertyDescriptor(scriptGlobal, name),
                undefined,
              ),
            );
          },
        }),
      );
      return cachedScriptGlobals;
    },
    moduleGlobalNames,
    moduleGlobals: getHostOnlyGlobals(moduleGlobalNames).map(
      (name) => globalsByName.get(name) ?? { name, record: undefined },
    ),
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
                record: getPropertyRecord(
                  owner,
                  key,
                  readHostProperty(key, Object.getOwnPropertyDescriptor(object, key), undefined),
                ),
              }));
      });
      return cachedBuiltInProperties;
    },
    missingProperties: [
      ...query.properties
        .filter((property) => {
          const object = getHostObject(property.owner);
          return (
            object !== undefined &&
            !(property.key in object) &&
            (property.owner !== "ErrorPrototype" || property.key !== "stack")
          );
        })
        .map((property) => ({ owner: property.owner, key: property.key })),
      ...registeredSymbols.map((symbol) => ({
        owner: symbol.name === "dispose" ? "IteratorPrototype" : "AsyncIteratorPrototype",
        key: symbol.id,
      })),
    ],
    registeredSymbols,
    keyOrders: query.owners.flatMap((owner) => {
      const object = getHostObject(owner);
      return object === undefined
        ? []
        : [
            {
              owner,
              keys: [
                ...Reflect.ownKeys(object).flatMap<string | number>((key) => {
                  if (typeof key === "string") return [key];
                  const index = symbols.indexOf(key.description ?? "");
                  return index === -1 ? [] : [index + 1];
                }),
                ...(owner === "Symbol" ? registeredSymbols.map((symbol) => symbol.name) : []),
              ],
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
      cachedZoneName ??= / \(.*\)$/.exec(new HOST_BUILTINS.Date(0).toString())?.[0] ?? "";
      return cachedZoneName;
    },
    parseDate: (text) => HOST_BUILTINS.Date.parse(text),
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
