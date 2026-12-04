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
  if (name === "ErrorCaptureStackTrace") return `${name}: leave`;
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
  [
    "internal/util/inspect",
    `{
  inspect: Object.assign(function inspect() { stop(); }, { custom: Symbol.for("nodejs.util.inspect.custom") }),
  identicalSequenceRange: stop,
}`,
  ],
  ["internal/process/per_thread", "{ platform: process.platform }"],
  ["internal/worker/js_transferable", "{ markTransferMode: () => {} }"],
  ["internal/options", "{ getOptionValue: leave }"],
  [
    "internal/v8/startup_snapshot",
    "{ namespace: { addDeserializeCallback: leave, isBuildingSnapshot: () => false } }",
  ],
  ["binding/url_pattern", '{ URLPattern: unmodeled("URLPattern", function URLPattern() {}) }'],
  ["binding/encoding_binding", "{ toASCII: leave }"],
  ["binding/blob", "{}"],
  ["binding/icu", "{ icuErrName: leave, transcode: leave }"],
  [
    "internal/errors",
    `{
  AbortError: leave,
  codes: new Proxy({}, { get: () => failure }),
  genericNodeError: stop,
  hideStackFrames: (fn) => {
    function wrappedFn(...args) {
      return Reflect.apply(fn, this, args);
    }
    wrappedFn.withoutStackTrace = fn;
    return wrappedFn;
  },
  isErrorStackTraceLimitWritable: leave,
  kEnhanceStackBeforeInspector: Symbol("kEnhanceStackBeforeInspector"),
  overrideStackTrace: new WeakMap(),
  uvErrmapGet: leave,
}`,
  ],
  ["internal/events/abort_listener", "{ addAbortListener: leave }"],
  [
    "internal/event_target",
    `{
  isEventTarget: (obj) => obj?.constructor?.[Symbol.for("nodejs.event_target")],
  kEvents: Symbol("kEvents"),
  kResistStopPropagation: Symbol("kResistStopPropagation"),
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
  "internal/buffer",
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
  return `const native = (check) => {
  const bound = Function.prototype.bind.call(check, undefined);
  Reflect.defineProperty(bound, "name", { value: "" });
  return bound;
};
const getCode = (value) => process.getBuiltinModule("tla-ts:type", value);
module.exports = { ${checks.map((name) => `${name}: native((...values) => { const code = getCode(values[0]); return ${TYPE_CHECKS.get(name) ?? "leave()"}; })`).join(", ")} };
`;
};

const getHostData = (value: unknown) => JSON.stringify(value);

const getUtilBinding = () => {
  const functions = [...PUBLIC_SOURCES].flatMap((id) => {
    const host: object = Object(process.getBuiltinModule(`node:${id}`));
    return Object.keys(host).filter((key) => typeof Reflect.get(host, key) === "function");
  });
  return `const lazyFunctions = new Set(${getHostData([...new Set(functions)])});
module.exports = new Proxy({
  constants: { ALL_PROPERTIES: 0, ONLY_ENUMERABLE: 2 },
  constructSharedArrayBuffer: leave,
  getOwnNonIndexProperties: leave,
  guessHandleType: leave,
  isInsideNodeModules: leave,
  sleep: leave,
  defineLazyProperties: (target, id, keys, enumerable = true) => {
    for (const key of keys) {
      Reflect.defineProperty(target, key, {
        value: unmodeled(key, lazyFunctions.has(key) ? function () {} : {}),
        writable: true,
        enumerable,
        configurable: true,
      });
    }
  },
  privateSymbols: {
    arrow_message_private_symbol: Symbol("arrow_message_private_symbol"),
    decorated_private_symbol: Symbol("decorated_private_symbol"),
    untransferable_object_private_symbol: Symbol("untransferable_object_private_symbol"),
  },
}, { get: (target, key) => (Object.hasOwn(target, key) ? target[key] : leave()) });
`;
};

const getConstantsBinding = () =>
  `module.exports = { os: { signals: { __proto__: null, ...${getHostData(Reflect.get(Object(Reflect.get(Object(process.getBuiltinModule("node:os")), "constants")), "signals"))} } } };\n`;

const getBufferBinding = () => {
  const host: object = Object(Reflect.apply(Reflect.get(process, "binding"), process, ["buffer"]));
  return `${BUFFER_BINDING}module.exports = new Proxy({ ...binding, kMaxLength: ${Reflect.get(host, "kMaxLength")}, kStringMaxLength: ${Reflect.get(host, "kStringMaxLength")} }, { get: (target, key) => (Object.hasOwn(target, key) ? target[key] : leave()) });\n`;
};

const BODIES = new Map([
  ["binding/url", () => URL_BINDING],
  ["binding/util", getUtilBinding],
  ["binding/buffer", getBufferBinding],
  ["binding/constants", getConstantsBinding],
  [
    "binding/string_decoder",
    () =>
      `module.exports = { encodings: ["ascii", "utf8", "base64", "utf16le", "latin1", "hex", "buffer", "base64url"] };\n`,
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
  [
    "buffer",
    `for (const name of ["allocUnsafe", "allocUnsafeSlow"]) {
  module.exports.Buffer[name] = new Proxy(module.exports.Buffer[name], {
    apply: () => process.getBuiltinModule("tla-ts:can't:give the bytes of memory that Node's Buffer." + name + " leaves as it finds them"),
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
]);

const INTERNAL = "node:tla-ts/";

interface NodeFacade {
  kind: "commonjs" | "module";
  names: string[];
  isComplete: boolean;
  text: string;
}

const HELPERS = `const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
const applyBind = Function.prototype.bind.bind(Function.prototype.apply);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
function leave() { process.getBuiltinModule("tla-ts:leave"); }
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
const failure = function () { stop(); };
failure.HideStackFramesError = failure;
function unmodeled(name, target) {
  const stop = () => process.getBuiltinModule("tla-ts:unmodeled:" + name);
  return new Proxy(target, { ${PROXY_TRAPS.map((trap) => `${trap}: stop`).join(", ")} });
}`;

const getRequired = (name: string) =>
  STUBS.has(name) || SOURCES.has(name) || BODIES.has(name)
    ? `${INTERNAL}${name}`
    : PUBLIC_SOURCES.has(name)
      ? `node:${name}`
      : undefined;

// Node's own lib/<id>.js, which runs on the primordials and the modules it requires.
const SHAKEN = new Set(["internal/util", "internal/validators"]);

const getRoots = (id: string, system: ProgramSystem) => [
  ...new Set(
    [...SOURCES, ...PUBLIC_SOURCES].flatMap((other) =>
      getDestructured(getNodeSource(other, system) ?? "", `require\\('${id}'\\)`),
    ),
  ),
];

const getSourceText = (id: string, system: ProgramSystem) => {
  const original = getNodeSource(id, system);
  if (original === undefined) return undefined;
  const source = SHAKEN.has(id) ? getShakenSource(original, getRoots(id, system)) : original;
  const primordials = getDestructured(source, "primordials").map(getPrimordial);
  if (primordials.some((primordial) => primordial === undefined)) return undefined;
  const getTable = (pattern: RegExp, prefix: string) =>
    [...new Set([...source.matchAll(pattern)].map((match) => match[1]))].flatMap((name) => {
      const target = getRequired(`${prefix}${name}`);
      return target === undefined
        ? []
        : [`${JSON.stringify(name)}: () => require(${JSON.stringify(target)})`];
    });
  const modules = getTable(/require\('([^']+)'\)/g, "");
  const bindings = getTable(/internalBinding\('([^']+)'\)/g, "binding/");
  return `"use strict";
${HELPERS}
const primordials = { ${primordials.join(", ")} };
const modules = { ${modules.join(", ")} };
const bindings = { ${bindings.join(", ")} };
((require, internalBinding) => {
${source}
})(
  (name) => (Object.hasOwn(modules, name) ? modules[name]() : leave()),
  (name) => (Object.hasOwn(bindings, name) ? bindings[name]() : leave()),
);
${SETUPS.get(id) ?? ""}`;
};

export const getInternalFacade = (path: string, system: ProgramSystem) => {
  const id = path.slice(INTERNAL.length);
  const stub = STUBS.get(id);
  const body = BODIES.get(id)?.();
  const text =
    !path.startsWith(INTERNAL) || !system.isHost
      ? undefined
      : stub !== undefined
        ? `"use strict";
${HELPERS}
module.exports = new Proxy(${stub}, { get: (target, key) => (Object.hasOwn(target, key) ? target[key] : leave()) });
`
        : body !== undefined
          ? `"use strict";\n${HELPERS}\n${body}`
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

export const LIBRARIES = new Map<string, (system: ProgramSystem) => NodeFacade | undefined>([
  ...[...PUBLIC_SOURCES].map((id) => [`node:${id}`, getPublicSource(id)] as const),
  ...HOST_MODULES.map((name) => [name, getHostFacade(name)] as const),
]);

const getLibrary = (name: string) =>
  LIBRARIES.get(name.endsWith(":commonjs") ? name.slice(0, -":commonjs".length) : name);

// Node's own stripVTControlCharacters from lib/internal/util/inspect.js, on the primordials it reads.
const getStripFunction = (system: ProgramSystem) => {
  const source = getNodeSource("internal/util/inspect", system) ?? "";
  const code = [
    /\nconst ansi = new RegExp\([\s\S]*?\n\);\n/.exec(source)?.[0],
    /\nfunction stripVTControlCharacters\(str\) \{\n[\s\S]*?\n\}\n/.exec(source)?.[0],
  ];
  const primordials = [
    ...new Set(code.join("").match(/\b(?:String|RegExp)Prototype\w+/g) ?? []),
  ].map(getPrimordial);
  return code.some((part) => part === undefined) ||
    primordials.some((primordial) => primordial === undefined)
    ? undefined
    : `${HELPERS}
const { ${primordials.map((primordial) => primordial?.split(":")[0]).join(", ")} } = { ${primordials.join(", ")} };
const validateString = (value) => { if (typeof value !== "string") stop(); };
${code.join("")}export { stripVTControlCharacters };
`;
};

const getUtilFacade = (system: ProgramSystem) => {
  if (!system.isHost) return undefined;
  const strip = getStripFunction(system);
  const host: object = Object(process.getBuiltinModule("node:util"));
  const stubbed = Object.keys(host).filter(
    (key) => key !== "TextEncoder" && (key !== "stripVTControlCharacters" || strip === undefined),
  );
  return {
    kind: "module" as const,
    names: Object.keys(host),
    isComplete: true,
    text: `const host = process.getBuiltinModule("node:util");
export const TextEncoder = host.TextEncoder;
const stub = (name, target) => {
  const stop = () => process.getBuiltinModule("tla-ts:unmodeled:util." + name);
  return new Proxy(target, { ${PROXY_TRAPS.map((trap) => `${trap}: stop`).join(", ")} });
};
${stubbed.map((key) => `export const ${key} = stub(${JSON.stringify(key)}, ${typeof Reflect.get(host, key) === "function" ? "function () {}" : "{}"});\n`).join("")}${strip ?? ""}export default host;
`,
  };
};

export const getBuiltinFacade = (name: string, system: ProgramSystem) => {
  if (name === "node:util") return getUtilFacade(system);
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
