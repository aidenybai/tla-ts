import type { ProgramSystem } from "../system";
import { getHostFacade, HOST_MODULES, PROXY_TRAPS } from "./node-host";
import { BUFFER_BINDING } from "./node-buffer";
import { getShakenSource } from "./node-shake";
import { URL_BINDING } from "./node-url";

const PROCESS_EXPORTS = [
  "arch",
  "argv",
  "cwd",
  "env",
  "execPath",
  "exitCode",
  "getBuiltinModule",
  "hrtime",
  "platform",
  "stderr",
  "stdout",
  "version",
  "versions",
];

const PRIMORDIAL_OWNERS = [
  "AggregateError",
  "Array",
  "ArrayBuffer",
  "BigInt",
  "BigInt64Array",
  "BigUint64Array",
  "Boolean",
  "DataView",
  "Date",
  "Error",
  "EvalError",
  "FinalizationRegistry",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "Function",
  "Int16Array",
  "Int32Array",
  "Int8Array",
  "JSON",
  "Map",
  "Math",
  "Number",
  "Object",
  "Promise",
  "RangeError",
  "ReferenceError",
  "Reflect",
  "RegExp",
  "Set",
  "String",
  "Symbol",
  "SyntaxError",
  "TypeError",
  "TypedArray",
  "URIError",
  "Uint16Array",
  "Uint32Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "WeakMap",
  "WeakRef",
  "WeakSet",
].sort((left, right) => right.length - left.length);

const VARARGS_METHODS = new Set([
  "ArrayOf",
  "ArrayPrototypePush",
  "ArrayPrototypeUnshift",
  "MathHypot",
  "MathMax",
  "MathMin",
  "StringFromCharCode",
  "StringFromCodePoint",
  "StringPrototypeConcat",
  "TypedArrayOf",
]);

const GLOBAL_PRIMORDIALS = new Set([
  "Proxy",
  "escape",
  "unescape",
  "decodeURI",
  "decodeURIComponent",
  "encodeURI",
  "encodeURIComponent",
  "globalThis",
  "isFinite",
  "isNaN",
  "parseFloat",
  "parseInt",
]);

const SAFE_PRIMORDIALS = new Map([
  ["SafeMap", "Map"],
  ["SafeSet", "Set"],
  ["SafeWeakMap", "WeakMap"],
  ["SafeWeakSet", "WeakSet"],
  ["SafeWeakRef", "WeakRef"],
  ["SafeFinalizationRegistry", "FinalizationRegistry"],
]);

const getDestructured = (source: string, from: string) =>
  (new RegExp(`const \\{([^}]*)\\} = ${from};`).exec(source)?.[1] ?? "")
    .replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "")
    .split(",")
    .flatMap((entry) => /^\s*(\w+)/.exec(entry)?.[1] ?? []);

const getMemberText = (holder: unknown, member: string) => {
  const symbolKey = member.startsWith("Symbol")
    ? member.charAt(6).toLowerCase() + member.slice(7)
    : "";
  const symbol: unknown = Reflect.get(Symbol, symbolKey);
  if (typeof symbol === "symbol" && Reflect.has(Object(holder), symbol)) {
    return { text: `[Symbol.${symbolKey}]`, key: symbol };
  }
  const key = /^[A-Z_]+$/.test(member) ? member : member.charAt(0).toLowerCase() + member.slice(1);
  return Reflect.has(Object(holder), key) ? { text: `.${key}`, key } : undefined;
};

// Node's primordials, as lib/internal/per_context/primordials.js makes them from the globals.
const getPrimordial = (name: string) => {
  if (name === "AsyncIteratorPrototype") {
    return `${name}: Reflect.getPrototypeOf(Reflect.getPrototypeOf(async function* () {}).prototype)`;
  }
  if (name === "IteratorPrototype") {
    return `${name}: Reflect.getPrototypeOf(Reflect.getPrototypeOf([][Symbol.iterator]()))`;
  }
  if (name === "ErrorCaptureStackTrace") return `${name}: captureStackTrace`;
  if (name === "uncurryThis") return `${name}: uncurryThis`;
  if (GLOBAL_PRIMORDIALS.has(name) && Reflect.has(globalThis, name)) return `${name}: ${name}`;
  const unsafe = SAFE_PRIMORDIALS.get(name);
  if (unsafe !== undefined) {
    const next =
      unsafe === "Map" || unsafe === "Set"
        ? `, uncurryThis(Reflect.getPrototypeOf(new ${unsafe}()[Symbol.iterator]()).next)`
        : "";
    return `${name}: makeSafe(${unsafe}, class ${name} extends ${unsafe} {}${next})`;
  }
  if (name === "SafeArrayIterator" || name === "SafeStringIterator") {
    const owner = name === "SafeArrayIterator" ? "Array" : "String";
    return `${name}: createSafeIterator(uncurryThis(${owner}.prototype[Symbol.iterator]), uncurryThis(Reflect.getPrototypeOf(${owner}.prototype[Symbol.iterator].call(${owner === "Array" ? "[]" : '""'})).next))`;
  }
  const owner = PRIMORDIAL_OWNERS.find((inner) => name.startsWith(inner));
  if (owner === undefined) return undefined;
  const ownerText = owner === "TypedArray" ? "Reflect.getPrototypeOf(Int8Array)" : owner;
  const ownerValue: unknown =
    owner === "TypedArray" ? Reflect.getPrototypeOf(Int8Array) : Reflect.get(globalThis, owner);
  if (name === owner) return `${name}: ${ownerText}`;
  if (name === `${owner}Prototype`) return `${name}: ${ownerText}.prototype`;
  const isPrototype = name.startsWith(`${owner}Prototype`);
  const isApply = VARARGS_METHODS.has(name.slice(0, -"Apply".length));
  const member = name.slice(
    owner.length + (isPrototype ? "Prototype".length : 0),
    isApply ? -"Apply".length : undefined,
  );
  const holder: unknown = isPrototype ? Reflect.get(Object(ownerValue), "prototype") : ownerValue;
  const holderText = isPrototype ? `${ownerText}.prototype` : ownerText;
  const accessor = /^[GS]et[A-Z]/.test(member) ? getMemberText(holder, member.slice(3)) : undefined;
  const descriptor =
    accessor === undefined
      ? undefined
      : Reflect.getOwnPropertyDescriptor(Object(holder), accessor.key);
  if (isPrototype && accessor !== undefined && descriptor !== undefined) {
    const part = member.startsWith("Get") ? "get" : "set";
    return typeof descriptor[part] === "function"
      ? `${name}: uncurryThis(present(Reflect.getOwnPropertyDescriptor(${holderText}, ${accessor.text.startsWith("[") ? accessor.text.slice(1, -1) : JSON.stringify(accessor.text.slice(1))})?.${part}))`
      : undefined;
  }
  const found = getMemberText(holder, member);
  if (found === undefined) return undefined;
  const value: unknown = Reflect.get(Object(holder), found.key);
  if (isPrototype) {
    return typeof value !== "function"
      ? undefined
      : isApply
        ? `${name}: applyBind(present(${holderText}${found.text}))`
        : `${name}: uncurryThis(present(${holderText}${found.text}))`;
  }
  if (typeof value === "function") {
    return isApply
      ? `${name}: applyBind(present(${ownerText}${found.text}), ${ownerText})`
      : owner === "Promise"
        ? `${name}: present(${ownerText}${found.text}).bind(${ownerText})`
        : owner === "TypedArray"
          ? `${name}: uncurryThis(present(${ownerText}${found.text}))`
          : `${name}: present(${ownerText}${found.text})`;
  }
  return typeof value === "number" || typeof value === "symbol"
    ? `${name}: ${ownerText}${found.text}`
    : undefined;
};

const getNodeSource = (id: string, system: ProgramSystem) => {
  const binding: unknown = system.isHost ? Reflect.get(process, "binding") : undefined;
  const source: unknown =
    typeof binding === "function"
      ? Reflect.get(Object(Reflect.apply(binding, process, ["natives"])), id)
      : undefined;
  return typeof source === "string" && process.platform !== "win32" ? source : undefined;
};

const STUBS = new Map([
  ["internal/worker/js_transferable", "{ markTransferMode: () => {} }"],
  ["internal/options", "{ getOptionValue: leave }"],
  [
    "internal/v8/startup_snapshot",
    "{ namespace: { addDeserializeCallback: leave, isBuildingSnapshot: () => false } }",
  ],
  ["binding/url_pattern", '{ URLPattern: unmodeled("URLPattern", function URLPattern() {}) }'],
  ["binding/encoding_binding", "{ toASCII: leave }"],
  ["binding/blob", "{}"],
  ["binding/icu", "{ icuErrName: leave, transcode: leave, getStringWidth: leave }"],
  ["internal/bootstrap/realm", "{ BuiltinModule: { exists: leave } }"],
  ["internal/errors/error_source", "{ getErrorSourceExpression: leave }"],
  [
    "internal/trace_events",
    "{ categoryEnabledChecker: () => () => false, trace: leave, nodeTraceEventCategory: leave, kAsyncBegin: leave, kAsyncEnd: leave, kTraceInstant: leave }",
  ],
  ["internal/events/abort_listener", "{ addAbortListener: leave }"],
  [
    "internal/abort_controller",
    `{
  aborted: unmodeled("aborted", function aborted() {}),
  transferableAbortSignal: unmodeled("transferableAbortSignal", function transferableAbortSignal() {}),
  transferableAbortController: unmodeled("transferableAbortController", function transferableAbortController() {}),
}`,
  ],
  [
    "async_hooks",
    `{
  AsyncResource: class AsyncResource {
    constructor() {
      leave();
    }
  },
}`,
  ],
]);

const SOURCES = new Set([
  "internal/assert",
  "internal/assert/assertion_error",
  "internal/assert/myers_diff",
  "internal/assert/utils",
  "internal/util/colors",
  "internal/buffer",
  "internal/streams/utils",
  "internal/util/comparisons",
  "internal/util/debuglog",
  "internal/util/inspect",
  "internal/constants",
  "internal/querystring",
  "internal/url",
  "internal/util",
  "internal/util/types",
  "internal/validators",
]);

const TYPE_CHECKS = new Map([
  ["isExternal", "false"],
  ["isDate", "code === 26"],
  ["isArgumentsObject", "code === 31"],
  ["isBigIntObject", "code === 41"],
  ["isBooleanObject", "code === 39"],
  ["isNumberObject", "code === 37"],
  ["isStringObject", "code === 38"],
  ["isSymbolObject", "code === 40"],
  ["isNativeError", "code === 30"],
  ["isRegExp", "code === 27"],
  ["isAsyncFunction", "code === 11 || code === 13"],
  ["isGeneratorFunction", "code === 12 || code === 13"],
  ["isGeneratorObject", "code === 33 || code === 34"],
  ["isPromise", "code === 28"],
  ["isMap", "code === 20"],
  ["isSet", "code === 21"],
  ["isMapIterator", "code === 24"],
  ["isSetIterator", "code === 25"],
  ["isWeakMap", "code === 22"],
  ["isWeakSet", "code === 23"],
  ["isArrayBuffer", "code === 35"],
  ["isSharedArrayBuffer", "code === 36"],
  ["isProxy", "code === 29"],
  ["isModuleNamespaceObject", "code === 32"],
  ["isAnyArrayBuffer", "code === 35 || code === 36"],
  ["isBoxedPrimitive", "code >= 37 && code <= 41"],
]);

const getTypesBinding = () => {
  const keys = Object.keys(
    Object(Reflect.get(Object(process.getBuiltinModule("node:util")), "types")),
  );
  const checks = keys.slice(0, keys.indexOf("isArrayBufferView"));
  return `const getCode = (value) => callHost("tla-ts:type", value);
module.exports = { ${checks.map((name) => `${name}: native("", (...values) => { const code = getCode(values[0]); return ${TYPE_CHECKS.get(name) ?? "leave()"}; })`).join(", ")} };
`;
};

const getHostData = (value: unknown) => JSON.stringify(value);

const getLazyPropertiesText = () => {
  const functions = [...PUBLIC_SOURCES].flatMap((id) => {
    const host: object = Object(process.getBuiltinModule(`node:${id}`));
    return Object.keys(host).filter((key) => typeof Reflect.get(host, key) === "function");
  });
  const globals = [...PUBLIC_SOURCES].flatMap((id) => {
    const host: object = Object(process.getBuiltinModule(`node:${id}`));
    return Object.keys(host).filter(
      (key) =>
        Reflect.get(host, key) !== undefined &&
        Reflect.get(host, key) === Reflect.get(globalThis, key),
    );
  });
  return `const lazyFunctions = { __proto__: null, ${[...new Set(functions)].map((name) => `${JSON.stringify(name)}: true`).join(", ")} };
const originalGlobals = { __proto__: null, ${[...new Set(globals)].map((name) => `${JSON.stringify(name)}: ReflectGetOwnPropertyDescriptor(globalThis, ${JSON.stringify(name)}).value`).join(", ")} };
const defineLazyProperties = (target, id, keys, enumerable = true) => {
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    ReflectDefineProperty(target, key, {
      __proto__: null,
      value: key in originalGlobals ? originalGlobals[key] : unmodeled(key, key in lazyFunctions ? function () {} : {}),
      writable: true,
      enumerable,
      configurable: true,
    });
  }
};`;
};

const getUtilBinding = () => `const {
  ArrayPrototypePush,
  Number,
  ObjectPrototypePropertyIsEnumerable,
  ReflectOwnKeys,
  RegExpPrototypeExec,
  Symbol,
} = primordials;
module.exports = stopAtMissing({
  constants: { ALL_PROPERTIES: 0, ONLY_ENUMERABLE: 2, SKIP_SYMBOLS: 16, kPending: 0, kFulfilled: 1, kRejected: 2 },
  getOwnNonIndexProperties: (object, filter) => {
    const keys = ReflectOwnKeys(object);
    const kept = [];
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index];
      if (
        (typeof key === "symbol"
          ? (filter & 16) === 0
          : RegExpPrototypeExec(/^(?:0|[1-9][0-9]*)$/, key) === null || Number(key) >= 4294967295) &&
        ((filter & 2) === 0 || ObjectPrototypePropertyIsEnumerable(object, key))
      ) {
        ArrayPrototypePush(kept, key);
      }
    }
    return kept;
  },
  getProxyDetails: (value) => (callHost("tla-ts:type", value) === 29 ? leave() : undefined),
  getPromiseDetails: leave,
  previewEntries: leave,
  getConstructorName: leave,
  getExternalValue: leave,
  constructSharedArrayBuffer: leave,
  guessHandleType: leave,
  isInsideNodeModules: leave,
  sleep: leave,
  defineLazyProperties,
  privateSymbols: {
    arrow_message_private_symbol: Symbol("arrow_message_private_symbol"),
    decorated_private_symbol: Symbol("decorated_private_symbol"),
    untransferable_object_private_symbol: Symbol("untransferable_object_private_symbol"),
  },
});
`;

const getNullPrototypeText = (value: unknown): string =>
  typeof value === "object" && value !== null
    ? `{ __proto__: null, ${Object.entries(value)
        .map((entry) => `${JSON.stringify(entry[0])}: ${getNullPrototypeText(entry[1])}`)
        .join(", ")} }`
    : JSON.stringify(value);

const getHostOs = (): object => Object(process.getBuiltinModule("node:os"));

const getConstantsBinding = () => {
  const getConstants = (name: string): object =>
    Object(Reflect.get(Object(process.getBuiltinModule(name)), "constants"));
  const crypto = getConstants("node:crypto");
  const cryptoData = Object.fromEntries(
    Object.keys(crypto)
      .filter((key) => key !== "defaultCipherList")
      .map((key) => [key, Reflect.get(crypto, key)]),
  );
  return `const { ObjectHasOwn, ReflectDefineProperty } = primordials;
const crypto = ${getNullPrototypeText(cryptoData)};
module.exports = {
  os: ${getNullPrototypeText(getConstants("node:os"))},
  fs: ${getNullPrototypeText(getConstants("node:fs"))},
  get crypto() {
    if (callHost("tla-ts:loaded", "crypto") && !ObjectHasOwn(crypto, "defaultCipherList")) {
      ReflectDefineProperty(crypto, "defaultCipherList", { __proto__: null, value: ${JSON.stringify(Reflect.get(crypto, "defaultCipherList"))}, writable: true, enumerable: true, configurable: true });
    }
    return crypto;
  },
};
`;
};

const OS_VARYING = new Map([
  ["getCPUs", "os.cpus"],
  ["getFreeMem", "os.freemem"],
  ["getInterfaceAddresses", "os.networkInterfaces"],
  ["getLoadAvg", "os.loadavg"],
  ["getPriority", "os.getPriority"],
  ["getUptime", "os.uptime"],
  ["getUserInfo", "os.userInfo"],
  ["setPriority", "os.setPriority"],
]);

const OS_EXPOSED = new Map([
  ["getAvailableParallelism", "availableParallelism"],
  ["getFreeMem", "freemem"],
  ["getTotalMem", "totalmem"],
]);

const getOsBinding = () => {
  const host = getHostOs();
  const call = (name: string): unknown => Reflect.apply(Reflect.get(host, name), host, []);
  const shared = new Map([
    ["getAvailableParallelism", call("availableParallelism")],
    ["getHomeDirectory", call("homedir")],
    ["getHostname", call("hostname")],
    ["getOSInformation", [call("type"), call("version"), call("release"), call("machine")]],
    ["getTotalMem", call("totalmem")],
  ]);
  const getName = (key: string) => {
    const exposed = OS_EXPOSED.get(key);
    return exposed === undefined
      ? key
      : String(Reflect.get(Object(Reflect.get(host, exposed)), "name"));
  };
  return `module.exports = {
  isBigEndian: ${call("endianness") === "BE"},
  ${[...shared].map((entry) => `${entry[0]}: native(${JSON.stringify(getName(entry[0]))}, () => ${JSON.stringify(entry[1])})`).join(",\n  ")},
  ${[...OS_VARYING].map((entry) => `${entry[0]}: native(${JSON.stringify(getName(entry[0]))}, () => callHost(${JSON.stringify(`tla-ts:can't:read ${entry[1]}, whose value differs from run to run`)}))`).join(",\n  ")},
};
`;
};

const getBufferBinding = () => {
  const host: object = Object(Reflect.apply(Reflect.get(process, "binding"), process, ["buffer"]));
  return `${BUFFER_BINDING}module.exports = stopAtMissing({ ...binding, kMaxLength: ${Reflect.get(host, "kMaxLength")}, kStringMaxLength: ${Reflect.get(host, "kStringMaxLength")} });\n`;
};

const BODIES = new Map([
  [
    "internal/process/per_thread",
    () => `module.exports = stopAtMissing({ platform: ${JSON.stringify(process.platform)} });\n`,
  ],
  [
    "internal/errors",
    () => `const {
  Error,
  ObjectGetOwnPropertyDescriptor,
  ObjectIsExtensible,
  ObjectPrototypeHasOwnProperty,
  Proxy,
  ReflectApply,
  SafeWeakMap,
  Symbol,
} = primordials;
module.exports = stopAtMissing({
  AbortError: leave,
  ErrnoException: failure,
  ExceptionWithHostPort: failure,
  codes: new Proxy({}, { __proto__: null, get: () => failure }),
  isStackOverflowError: leave,
  genericNodeError: stop,
  hideStackFrames: (fn) => {
    function wrappedFn(...args) {
      return ReflectApply(fn, this, args);
    }
    wrappedFn.withoutStackTrace = fn;
    return wrappedFn;
  },
  isErrorStackTraceLimitWritable: () => {
    const desc = ObjectGetOwnPropertyDescriptor(Error, "stackTraceLimit");
    if (desc === undefined) {
      return ObjectIsExtensible(Error);
    }
    return ObjectPrototypeHasOwnProperty(desc, "writable") ? desc.writable : desc.set !== undefined;
  },
  kEnhanceStackBeforeInspector: Symbol("kEnhanceStackBeforeInspector"),
  overrideStackTrace: new SafeWeakMap(),
  uvErrmapGet: leave,
});
`,
  ],
  [
    "internal/event_target",
    () => `const { Symbol, SymbolFor } = primordials;
const kIsEventTarget = SymbolFor("nodejs.event_target");
module.exports = stopAtMissing({
  isEventTarget: (obj) => obj?.constructor?.[kIsEventTarget],
  kEvents: Symbol("kEvents"),
  kResistStopPropagation: Symbol("kResistStopPropagation"),
});
`,
  ],
  [
    "internal/util/debounce",
    () => 'module.exports = unmodeled("debounce", function debounce() {});\n',
  ],
  [
    "internal/util/throttle",
    () => 'module.exports = unmodeled("throttle", function throttle() {});\n',
  ],
  ["binding/url", () => URL_BINDING],
  ["binding/os", getOsBinding],
  [
    "binding/credentials",
    () =>
      `module.exports = { getTempDir: () => ${JSON.stringify(Reflect.apply(Reflect.get(getHostOs(), "tmpdir"), getHostOs(), []))} };\n`,
  ],
  ["binding/util", getUtilBinding],
  ["binding/buffer", getBufferBinding],
  ["binding/constants", getConstantsBinding],
  [
    "binding/string_decoder",
    () =>
      `${BUFFER_BINDING}module.exports = { kIncompleteCharactersStart: 0, kIncompleteCharactersEnd: 4, kMissingBytes: 4, kBufferedBytes: 5, kEncodingField: 6, kNumFields: 7, kSize: 7, encodings: ["ascii", "utf8", "base64", "utf16le", "latin1", "hex", "buffer", "base64url"], decode, flush };\n`,
  ],
  [
    "binding/config",
    () =>
      `module.exports = { hasIntl: ${getHostData(Reflect.get(Object(Reflect.apply(Reflect.get(process, "binding"), process, ["config"])), "hasIntl"))} };\n`,
  ],
  ["binding/types", getTypesBinding],
]);

const SETUPS = new Map([
  ["internal/url", "module.exports.installObjectURLMethods();\n"],
  ["internal/util/debuglog", "module.exports.initializeDebugEnv(nodeDebug);\n"],
  [
    "buffer",
    `const { Proxy } = primordials;
const names = ["allocUnsafe", "allocUnsafeSlow"];
for (let index = 0; index < names.length; index++) {
  const name = names[index];
  module.exports.Buffer[name] = new Proxy(module.exports.Buffer[name], {
    __proto__: null,
    apply: () => callHost("tla-ts:can't:give the bytes of memory that Node's Buffer." + name + " leaves as it finds them"),
  });
}
`,
  ],
]);

const PUBLIC_SOURCES = new Set([
  "path",
  "path/posix",
  "path/win32",
  "events",
  "querystring",
  "url",
  "util/types",
  "buffer",
  "util",
  "string_decoder",
  "os",
  "assert",
  "assert/strict",
  "constants",
]);

const INTERNAL = "node:tla-ts/";

interface NodeFacade {
  kind: "commonjs" | "module";
  names: string[];
  isComplete: boolean;
  text: string;
}

export const PRIMORDIALS = `${INTERNAL}primordials`;

const HELPERS = `const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
const applyBind = Function.prototype.bind.bind(Function.prototype.apply);
const ReflectApply = Reflect.apply;
const getBuiltinModule = process.getBuiltinModule;
const hostProcess = process;
const callHost = (...values) => ReflectApply(getBuiltinModule, hostProcess, values);
const nodeDebug = process.env.NODE_DEBUG;
const OriginalProxy = Proxy;
const ObjectHasOwn = Object.hasOwn;
const FunctionPrototypeBind = uncurryThis(Function.prototype.bind);
const ReflectDefineProperty = Reflect.defineProperty;
const ReflectGetOwnPropertyDescriptor = Reflect.getOwnPropertyDescriptor;
function stop() { callHost("tla-ts:stop"); }
function leave() { callHost("tla-ts:leave"); }
const present = (value) => (value === undefined ? leave() : value);
const createSafeIterator = (factory, next) => {
  class SafeIterator {
    constructor(iterable) {
      this._iterator = factory(iterable);
    }
    next() {
      return next(this._iterator);
    }
    [Symbol.iterator]() {
      return this;
    }
  }
  Object.setPrototypeOf(SafeIterator.prototype, null);
  Object.freeze(SafeIterator.prototype);
  Object.freeze(SafeIterator);
  return SafeIterator;
};
const copyProps = (src, dest) => {
  for (const key of Reflect.ownKeys(src)) {
    if (!Reflect.getOwnPropertyDescriptor(dest, key)) {
      Reflect.defineProperty(dest, key, { __proto__: null, ...Reflect.getOwnPropertyDescriptor(src, key) });
    }
  }
};
const makeSafe = (unsafe, safe, next) => {
  if (next) {
    const dummy = new unsafe();
    for (const key of Reflect.ownKeys(unsafe.prototype)) {
      if (!Reflect.getOwnPropertyDescriptor(safe.prototype, key)) {
        const desc = Reflect.getOwnPropertyDescriptor(unsafe.prototype, key);
        if (typeof desc.value === "function" && desc.value.length === 0 && Function.prototype.call.call(desc.value, dummy)?.next === next) {
          const createIterator = uncurryThis(desc.value);
          const SafeIterator = createSafeIterator(createIterator, next);
          desc.value = function () {
            return new SafeIterator(this);
          };
        }
        Reflect.defineProperty(safe.prototype, key, { __proto__: null, ...desc });
      }
    }
  } else {
    copyProps(unsafe.prototype, safe.prototype);
  }
  copyProps(unsafe, safe);
  Object.setPrototypeOf(safe.prototype, null);
  Object.freeze(safe.prototype);
  Object.freeze(safe);
  return safe;
};
const captureStackTrace = (error, constructorOpt) => {
  callHost("tla-ts:captureStackTrace", error, constructorOpt);
};
const failure = function () { stop(); };
failure.HideStackFramesError = failure;
function unmodeled(name, target) {
  const stop = () => callHost("tla-ts:unmodeled:" + name);
  return new OriginalProxy(target, { __proto__: null, ${PROXY_TRAPS.map((trap) => `${trap}: stop`).join(", ")} });
}
const native = (name, call) => {
  const bound = FunctionPrototypeBind(call, undefined);
  ReflectDefineProperty(bound, "name", { __proto__: null, value: name });
  return bound;
};
const stopAtMissing = (target) =>
  new OriginalProxy(target, { __proto__: null, get: (inner, key) => (ObjectHasOwn(inner, key) ? inner[key] : leave()) });`;

const IMPORTED = `"use strict";
const { primordials, stop, leave, failure, unmodeled, native, stopAtMissing, defineLazyProperties, callHost, nodeDebug } = require(${JSON.stringify(PRIMORDIALS)});`;

const getRequired = (name: string) =>
  STUBS.has(name) || SOURCES.has(name) || BODIES.has(name)
    ? `${INTERNAL}${name}`
    : PUBLIC_SOURCES.has(name)
      ? `node:${name}`
      : undefined;

// Node's own lib/<id>.js, which runs on the primordials and the modules it requires.
const SHAKEN = new Set([
  "internal/util",
  "internal/validators",
  "internal/util/inspect",
  "internal/util/debuglog",
]);

const getRoots = (id: string, system: ProgramSystem) => [
  ...new Set([
    ...[...SOURCES, ...PUBLIC_SOURCES].flatMap((other) =>
      getDestructured(getNodeSource(other, system) ?? "", `require\\('${id}'\\)`),
    ),
    ...[...(SETUPS.get(id) ?? "").matchAll(/module\.exports\.(\w+)/g)].map((match) => match[1]),
  ]),
];

const getPortedSource = (id: string, system: ProgramSystem) => {
  const original = getNodeSource(id, system);
  return original === undefined || !SHAKEN.has(id)
    ? original
    : getShakenSource(original, getRoots(id, system));
};

const getPrimordialNames = (source: string) => getDestructured(source, "primordials");

const getSourceText = (id: string, system: ProgramSystem) => {
  const source = getPortedSource(id, system);
  if (
    source === undefined ||
    getPrimordialNames(source).some((name) => getPrimordial(name) === undefined)
  ) {
    return undefined;
  }
  const getTable = (pattern: RegExp, prefix: string) =>
    [...new Set([...source.matchAll(pattern)].map((match) => match[1]))].flatMap((name) => {
      const target = getRequired(`${prefix}${name}`);
      return target === undefined
        ? []
        : [`${JSON.stringify(name)}: () => require(${JSON.stringify(target)})`];
    });
  const modules = getTable(/require\('([^']+)'\)/g, "");
  const bindings = getTable(/internalBinding\('([^']+)'\)/g, "binding/");
  return `${IMPORTED}
const modules = { __proto__: null, ${modules.join(", ")} };
const bindings = { __proto__: null, ${bindings.join(", ")} };
((require, internalBinding) => {
${source}
})(
  (name) => (name in modules ? modules[name]() : leave()),
  (name) => (name in bindings ? bindings[name]() : leave()),
);
${SETUPS.get(id) ?? ""}`;
};

const getPrimordialsText = (system: ProgramSystem) => {
  const names = new Set([
    ...[...SOURCES, ...PUBLIC_SOURCES].flatMap((id) =>
      getPrimordialNames(getPortedSource(id, system) ?? ""),
    ),
    ...[...BODIES.values()].flatMap((getBody) => getPrimordialNames(getBody())),
    ...[...SETUPS.values()].flatMap(getPrimordialNames),
  ]);
  return `"use strict";
${HELPERS}
${getLazyPropertiesText()}
const primordials = { __proto__: null, ${[...names].flatMap((name) => getPrimordial(name) ?? []).join(", ")} };
Object.freeze(primordials);
module.exports = { __proto__: null, primordials, stop, leave, failure, unmodeled, native, stopAtMissing, defineLazyProperties, callHost, nodeDebug };
`;
};

export const getInternalFacade = (path: string, system: ProgramSystem) => {
  const id = path.slice(INTERNAL.length);
  const stub = STUBS.get(id);
  const body = BODIES.get(id)?.();
  const text =
    !path.startsWith(INTERNAL) || !system.isHost
      ? undefined
      : path === PRIMORDIALS
        ? getPrimordialsText(system)
        : stub !== undefined
          ? `${IMPORTED}\nmodule.exports = stopAtMissing(${stub});\n`
          : body !== undefined
            ? `${IMPORTED}\n${body}`
            : SOURCES.has(id)
              ? getSourceText(id, system)
              : undefined;
  return text === undefined ? undefined : { kind: "commonjs" as const, text };
};

export const isInternalSpecifier = (text: string) => text.startsWith(INTERNAL);

const getPublicSource = (id: string) => (system: ProgramSystem) => {
  const text = getSourceText(id, system);
  const names = Object.keys(Object(process.getBuiltinModule(`node:${id}`)));
  return text === undefined
    ? undefined
    : {
        kind: "commonjs" as const,
        names,
        isComplete: true,
        text: `${text}0 && (${names.map((name) => `exports.${name} = 0`).join(", ")});\n`,
      };
};

const CONSOLE_METHODS = [
  "log",
  "info",
  "debug",
  "warn",
  "error",
  "timeStamp",
  "group",
  "groupCollapsed",
  "groupEnd",
  "createTask",
];

const getConsoleFacade = (system: ProgramSystem) =>
  system.isHost
    ? {
        kind: "commonjs" as const,
        names: CONSOLE_METHODS,
        isComplete: false,
        text: `"use strict";\nmodule.exports = console;\n0 && (${CONSOLE_METHODS.map((name) => `exports.${name} = 0`).join(", ")});\n`,
      }
    : undefined;

export const LIBRARIES = new Map<string, (system: ProgramSystem) => NodeFacade | undefined>([
  ...HOST_MODULES.map((name) => [name, getHostFacade(name)] as const),
  ...[...PUBLIC_SOURCES].map((id) => [`node:${id}`, getPublicSource(id)] as const),
  ...["node:v8", "node:diagnostics_channel"].map((name) => [name, getHostFacade(name)] as const),
  ["node:console", getConsoleFacade],
]);

const getLibrary = (name: string) =>
  LIBRARIES.get(name.endsWith(":commonjs") ? name.slice(0, -":commonjs".length) : name);

export const getBuiltinFacade = (name: string, system: ProgramSystem) => {
  const names =
    name === "node:async_hooks"
      ? ["AsyncLocalStorage", "AsyncResource"]
      : name === "node:process"
        ? PROCESS_EXPORTS
        : undefined;
  const library = getLibrary(name)?.(system);
  return names !== undefined
    ? {
        kind: "module" as const,
        names,
        isComplete: false,
        text: `const host = process.getBuiltinModule(${JSON.stringify(name)});\n${names.map((inner) => `export const ${inner} = host.${inner};\n`).join("")}export default host;\n`,
      }
    : library === undefined || name.endsWith(":commonjs")
      ? library
      : {
          kind: "module" as const,
          names: library.names,
          isComplete: library.isComplete,
          text: `import library from ${JSON.stringify(`${name}:commonjs`)};\nexport default library;\nexport const { ${library.names.join(", ")} } = library;\n`,
        };
};
