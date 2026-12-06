import { TlaTypeScriptError } from "../../errors";
import type { ProgramSystem } from "../system";

export const PROXY_TRAPS = [
  "apply",
  "construct",
  "defineProperty",
  "deleteProperty",
  "get",
  "getOwnPropertyDescriptor",
  "getPrototypeOf",
  "has",
  "isExtensible",
  "ownKeys",
  "preventExtensions",
  "set",
  "setPrototypeOf",
];

export const HOST_MODULES = [
  "node:fs",
  "node:fs/promises",
  "node:os",
  "node:perf_hooks",
  "node:worker_threads",
  "node:child_process",
  "node:cluster",
  "node:dgram",
  "node:net",
  "node:dns",
  "node:dns/promises",
  "node:tls",
  "node:http",
  "node:https",
  "node:http2",
  "node:inspector",
  "node:inspector/promises",
  "node:repl",
  "node:trace_events",
  "node:vm",
  "node:domain",
  "node:module",
  "node:tty",
  "node:_http_agent",
  "node:_http_client",
  "node:_http_common",
  "node:_http_incoming",
  "node:_http_outgoing",
  "node:_http_server",
  "node:_tls_common",
  "node:_tls_wrap",
  "node:test",
  "node:test/reporters",
  "node:sqlite",
  "node:sea",
  "node:wasi",
  "node:ffi",
  "node:crypto",
  "node:stream",
  "node:stream/promises",
  "node:readline",
  "node:readline/promises",
  "node:zlib",
  "node:timers",
  "node:timers/promises",
];

const UNMODELED_MODULES = new Set([
  "crypto",
  "stream",
  "stream/promises",
  "zlib",
  "timers",
  "timers/promises",
]);

const getReason = (label: string) =>
  label === "vm"
    ? "which runs code that a string holds"
    : label === "domain"
      ? "which changes how Node handles a program's errors"
      : label.startsWith("test")
        ? "which times its tests with the host's clock"
        : UNMODELED_MODULES.has(label)
          ? "which it doesn't model yet"
          : "which reads or changes the host";

const WARNING_MODULES = new Set(["node:_tls_common", "node:_tls_wrap", "node:wasi", "node:ffi"]);

const MAIN_THREAD_VALUES = new Map([
  ["isMainThread", "true"],
  ["isInternalThread", "false"],
  ["threadId", "0"],
  ["threadName", '""'],
  ["parentPort", "null"],
  ["workerData", "null"],
  ["resourceLimits", "{}"],
]);

const DATA_EXPORTS = new Set([
  "fs.constants",
  "os.constants",
  "http.METHODS",
  "http.STATUS_CODES",
  "http2.constants",
  "_http_common.methods",
  "sqlite.constants",
  "module.builtinModules",
  "crypto.constants",
  "zlib.constants",
  "zlib.codes",
]);

const getModuleFunctions = () => {
  const names: unknown = Reflect.get(
    Object(process.getBuiltinModule("node:module")),
    "builtinModules",
  );
  const builtins = Array.isArray(names) ? names.map(String) : [];
  const schemeless = builtins.filter((name) => !name.startsWith("node:"));
  const users = builtins.map((name) => name.replace(/^node:/, ""));
  return new Map([
    [
      "module.isBuiltin",
      `isBuiltin(id) {
    return schemeless.has(id) || (typeof id === "string" && id.startsWith("node:") && users.has(id.slice(5)));
  }`,
    ],
    [
      "module.createRequire",
      `createRequire(filenameOrURL) {
    if (typeof filenameOrURL !== "string" || !(filenameOrURL.startsWith("/") || /^file:\\/\\/\\/[^?#%\\\\]*$/.test(filenameOrURL))) {
      stop();
    }
    return stub("module.createRequire's require", function require() {});
  }`,
    ],
    [
      "",
      `const schemeless = new Set(${JSON.stringify(schemeless)});\nconst users = new Set(${JSON.stringify(users)});`,
    ],
  ]);
};

const getPrimitiveText = (value: unknown) =>
  value === undefined || typeof value === "boolean"
    ? String(value)
    : typeof value === "string"
      ? JSON.stringify(value)
      : typeof value === "number"
        ? Object.is(value, -0)
          ? "-0"
          : Number.isFinite(value)
            ? String(value)
            : `${value}`.replace("Infinity", "(1 / 0)").replace("NaN", "(0 / 0)")
        : undefined;

const getDataText = (value: unknown, name: string): string | undefined => {
  if (value === null) return "null";
  if (typeof value !== "object") return getPrimitiveText(value);
  const prototype: unknown = Reflect.getPrototypeOf(value);
  const isArray = Array.isArray(value);
  if (prototype !== (isArray ? Array.prototype : Object.prototype) && prototype !== null) {
    return undefined;
  }
  const properties = Reflect.ownKeys(value)
    .filter((key) => !isArray || key !== "length")
    .map((key) => {
      const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
      if (typeof key !== "string" || descriptor === undefined) return undefined;
      const label = JSON.stringify(`${name}.${key}`);
      if (!("value" in descriptor)) {
        return `${JSON.stringify(key)}: { get: ${descriptor.get === undefined ? "undefined" : `stub(${label}, function () {})`}, set: ${descriptor.set === undefined ? "undefined" : `stub(${label}, function () {})`}, enumerable: ${descriptor.enumerable}, configurable: ${descriptor.configurable} }`;
      }
      const text = getDataText(descriptor.value, `${name}.${key}`);
      return text === undefined
        ? undefined
        : `${JSON.stringify(key)}: { value: ${text}, writable: ${descriptor.writable}, enumerable: ${descriptor.enumerable}, configurable: ${descriptor.configurable} }`;
    });
  if (properties.some((property) => property === undefined)) return undefined;
  const base = isArray ? "[]" : prototype === null ? "{ __proto__: null }" : "{}";
  const text = `Object.defineProperties(${base}, { ${properties.join(", ")} })`;
  return Object.isFrozen(value)
    ? `Object.freeze(${text})`
    : Object.isSealed(value)
      ? `Object.seal(${text})`
      : Object.isExtensible(value)
        ? text
        : `Object.preventExtensions(${text})`;
};

// A worker thread, where the check runs, can't load Node's trace_events.
const getHost = (name: string): object =>
  name === "node:trace_events"
    ? { createTracing: () => undefined, getEnabledCategories: () => undefined }
    : Object(process.getBuiltinModule(name));

const getOwner = (value: unknown) => {
  const names = HOST_MODULES.filter((name) => !WARNING_MODULES.has(name));
  const whole = names.find((name) => getHost(name) === value);
  if (whole !== undefined) return { name: whole, key: undefined };
  for (const name of names) {
    const host = getHost(name);
    const key = Object.keys(host).find((inner) => Reflect.get(host, inner) === value);
    if (key !== undefined) return { name, key };
  }
  return undefined;
};

const getFixedKeys = (prototype: unknown) => {
  const seen = new Set<string>();
  const fixed: string[] = [];
  for (
    let object: unknown = prototype;
    typeof object === "object" && object !== null;
    object = Object.getPrototypeOf(object)
  ) {
    for (const key of Object.getOwnPropertyNames(object)) {
      if (seen.has(key)) continue;
      seen.add(key);
      if (Object.getOwnPropertyDescriptor(object, key)?.writable !== true) fixed.push(key);
    }
  }
  return fixed;
};

export const getHostFacade = (moduleName: string) => (system: ProgramSystem) => {
  if (!system.isHost) return undefined;
  if (WARNING_MODULES.has(moduleName)) {
    throw new TlaTypeScriptError(
      `tla-ts can't print the warning, with Node's process id, that Node prints where a program loads ${moduleName}`,
    );
  }
  const host = getHost(moduleName);
  const label = moduleName.slice("node:".length);
  const values = Object.keys(host).map((key) => {
    const name = JSON.stringify(key);
    const main = label === "worker_threads" ? MAIN_THREAD_VALUES.get(key) : undefined;
    if (main !== undefined) return { key, text: `${name}: ${main}` };
    const value: unknown = Reflect.get(host, key);
    const symbolKey = typeof value === "symbol" ? Symbol.keyFor(value) : undefined;
    if (symbolKey !== undefined)
      return { key, text: `${name}: Symbol.for(${JSON.stringify(symbolKey)})` };
    if ((typeof value !== "object" && typeof value !== "function") || value === null) {
      const primitive = getPrimitiveText(value);
      return { key, text: primitive === undefined ? undefined : `${name}: ${primitive}` };
    }
    const owner = getOwner(value);
    const data = DATA_EXPORTS.has(`${label}.${key}`)
      ? getDataText(value, `${label}.${key}`)
      : undefined;
    const exact = label === "module" ? getModuleFunctions().get(`${label}.${key}`) : undefined;
    if (exact !== undefined) return { key, text: exact };
    const text =
      Reflect.get(globalThis, key) === value
        ? `get ${name}() { return globalThis[${name}]; }`
        : owner?.name === moduleName && owner.key === undefined
          ? `get ${name}() { return module.exports; }`
          : owner !== undefined && (owner.name !== moduleName || owner.key !== key)
            ? `get ${name}() { return require(${JSON.stringify(owner.name)})${owner.key === undefined ? "" : `[${JSON.stringify(owner.key)}]`}; }`
            : data !== undefined
              ? `${name}: ${data}`
              : `${name}: stub(${JSON.stringify(`${label}.${key}`)}, ${typeof value === "function" ? "function () {}" : Array.isArray(value) ? "[]" : "{}"}${typeof value === "function" && Object.hasOwn(value, "prototype") ? `, stub(${JSON.stringify(`${label}.${key}.prototype`)}, {}, undefined, ${JSON.stringify(getFixedKeys(value.prototype))})` : ""})`;
    return { key, text };
  });
  const names = values.flatMap((value) => (value.text === undefined ? [] : [value.key]));
  return {
    kind: "commonjs" as const,
    names,
    isComplete: names.length === values.length,
    text: `"use strict";
const stub = (name, target, prototype, fixed) => {
  const stop = () => process.getBuiltinModule(${JSON.stringify("tla-ts:can't:run Node's ")} + name + ${JSON.stringify(`, ${getReason(label)}`)});
  const proxy = new Proxy(target, { ${PROXY_TRAPS.map((trap) => (trap === "get" ? `get: (_target, key) => (key === "prototype" && prototype !== undefined ? prototype : stop())` : trap === "set" ? `set: (_target, key, value, receiver) => (fixed !== undefined && receiver !== proxy && typeof key === "string" && !fixed.includes(key) ? Reflect.defineProperty(receiver, key, { value, writable: true, enumerable: true, configurable: true }) : stop())` : `${trap}: stop`)).join(", ")} });
  return proxy;
};
${label === "module" ? (getModuleFunctions().get("") ?? "") : ""}
const values = { ${values.flatMap((value) => (value.text === undefined ? [] : [value.text])).join(", ")} };
const stop = () => process.getBuiltinModule(${JSON.stringify(`tla-ts:can't:run Node's ${label}, ${getReason(label)}`)});
module.exports = new Proxy(${typeof host === "function" ? "function () {}" : "{}"}, { ${PROXY_TRAPS.map((trap) => (trap === "get" ? "get: (_target, key) => (Object.hasOwn(values, key) ? values[key] : stop())" : `${trap}: stop`)).join(", ")} });
`,
  };
};
