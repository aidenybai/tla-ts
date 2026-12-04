import type { ProgramSystem } from "../system";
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

const VALIDATORS = `{
  validateBoolean: (value) => { if (typeof value !== "boolean") stop(); },
  validateFunction: (value) => { if (typeof value !== "function") stop(); },
  validateString: (value) => { if (typeof value !== "string") stop(); },
  kValidateObjectAllowNullable: 1,
  kValidateObjectAllowArray: 2,
  kValidateObjectAllowFunction: 4,
  kValidateObjectAllowObjects: 6,
  kValidateObjectAllowObjectsAndNull: 7,
  validateObject: (value, name, options = 0) => {
    if ((options & 1) === 0 && value === null) stop();
    if ((options & 2) === 0 && Array.isArray(value)) stop();
    if (typeof value !== "object" && ((options & 4) === 0 || typeof value !== "function")) stop();
  },
  validateNumber: (value, name, min = undefined, max) => {
    if (typeof value !== "number") stop();
    if ((min != null && value < min) || (max != null && value > max) || ((min != null || max != null) && Number.isNaN(value))) stop();
  },
  validateInteger: (value, name, min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER) => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) stop();
  },
  validateAbortSignal: (signal) => {
    if (signal !== undefined && (signal === null || typeof signal !== "object" || !("aborted" in signal))) stop();
  },
}`;

const STUBS = new Map([
  ["internal/validators", VALIDATORS],
  [
    "internal/util",
    `{
  isWindows: false,
  getLazy: () => stop,
  kEmptyObject: Object.freeze({ __proto__: null }),
  kEnumerableProperty: Object.freeze({ __proto__: null, enumerable: true }),
  getConstructorOf: (obj) => {
    while (obj) {
      const descriptor = Object.getOwnPropertyDescriptor(obj, "constructor");
      if (descriptor !== undefined && typeof descriptor.value === "function" && descriptor.value.name !== "") {
        return descriptor.value;
      }
      obj = Object.getPrototypeOf(obj);
    }
    return null;
  },
  removeColors: (str) => String.prototype.replace.call(str, /\\u001b\\[\\d\\d?m/g, ""),
  SideEffectFreeRegExpPrototypeSymbolReplace: leave,
  spliceOne: (list, index) => {
    for (; index + 1 < list.length; index++) list[index] = list[index + 1];
    list.pop();
  },
}`,
  ],
  [
    "internal/util/inspect",
    `{
  inspect: Object.assign(function inspect() { stop(); }, { custom: Symbol.for("nodejs.util.inspect.custom") }),
  identicalSequenceRange: stop,
}`,
  ],
  ["internal/process/per_thread", "{ platform: process.platform }"],
  ["internal/worker/js_transferable", "{ markTransferMode: () => {} }"],
  ["buffer", '{ Buffer: unmodeled("Buffer", function Buffer() {}) }'],
  ["binding/url_pattern", '{ URLPattern: unmodeled("URLPattern", function URLPattern() {}) }'],
  ["binding/encoding_binding", "{ toASCII: leave }"],
  ["binding/util", "{ isInsideNodeModules: leave }"],
  ["binding/blob", "{}"],
  [
    "internal/errors",
    `{
  AbortError: leave,
  codes: new Proxy({}, { get: () => stop }),
  genericNodeError: stop,
  kEnhanceStackBeforeInspector: Symbol("kEnhanceStackBeforeInspector"),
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

const SOURCES = new Set(["internal/constants", "internal/querystring", "internal/url"]);

const BODIES = new Map([["binding/url", URL_BINDING]]);

const SETUPS = new Map([["internal/url", "module.exports.installObjectURLMethods();\n"]]);

const PUBLIC_SOURCES = new Set(["path", "events", "querystring", "url"]);

const INTERNAL = "node:tla-ts/";

interface NodeFacade {
  kind: "commonjs" | "module";
  names: string[];
  isComplete: boolean;
  text: string;
}

const PROXY_TRAPS = [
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
const getSourceText = (id: string, system: ProgramSystem) => {
  const source = getNodeSource(id, system);
  if (source === undefined) return undefined;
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
  const body = BODIES.get(id);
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

const THREAD_DEPENDENT_EXPORTS = new Set([
  "isMainThread",
  "isInternalThread",
  "threadId",
  "threadName",
  "parentPort",
  "workerData",
  "resourceLimits",
]);

const getHostFacade = (id: string) => (system: ProgramSystem) => {
  if (!system.isHost) return undefined;
  const host: object = Object(process.getBuiltinModule(`node:${id}`));
  const values = Object.keys(host).map((key) => {
    if (id === "worker_threads" && THREAD_DEPENDENT_EXPORTS.has(key))
      return { key, text: undefined };
    const value: unknown = Reflect.get(host, key);
    const stub = `stub(${JSON.stringify(`${id}.${key}`)}`;
    return {
      key,
      text:
        value !== undefined && Reflect.get(globalThis, key) === value
          ? `get ${key}() { return globalThis.${key}; }`
          : value !== undefined && process.getBuiltinModule(`node:${id}/${key}`) === value
            ? `get ${key}() { return require(${JSON.stringify(`node:${id}/${key}`)}); }`
            : typeof value === "function"
              ? `${key}: ${stub}, function () {})`
              : typeof value === "object" && value !== null
                ? `${key}: ${stub}, ${Array.isArray(value) ? "[]" : "{}"})`
                : value === undefined ||
                    typeof value === "string" ||
                    typeof value === "number" ||
                    typeof value === "boolean"
                  ? `${key}: ${typeof value === "string" ? JSON.stringify(value) : Object.is(value, -0) ? "-0" : String(value)}`
                  : undefined,
    };
  });
  const names = values.flatMap((value) => (value.text === undefined ? [] : [value.key]));
  return {
    kind: "commonjs" as const,
    names,
    isComplete: names.length === values.length,
    text: `"use strict";
const stub = (name, target) => {
  const stop = () => process.getBuiltinModule("tla-ts:host:" + name);
  return new Proxy(target, { ${PROXY_TRAPS.map((trap) => `${trap}: stop`).join(", ")} });
};
const values = { ${values.flatMap((value) => (value.text === undefined ? [] : [value.text])).join(", ")} };
const stop = () => process.getBuiltinModule(${JSON.stringify(`tla-ts:host:${id}`)});
module.exports = new Proxy(${typeof host === "function" ? "function () {}" : "{}"}, { ${PROXY_TRAPS.map((trap) => (trap === "get" ? "get: (_target, key) => (Object.hasOwn(values, key) ? values[key] : stop())" : `${trap}: stop`)).join(", ")} });
`,
  };
};

export const LIBRARIES = new Map<string, (system: ProgramSystem) => NodeFacade | undefined>([
  ...[...PUBLIC_SOURCES].map((id) => [`node:${id}`, getPublicSource(id)] as const),
  ...[
    "fs",
    "fs/promises",
    "os",
    "perf_hooks",
    "worker_threads",
    "child_process",
    "net",
    "dns",
    "dns/promises",
    "http",
    "https",
    "module",
    "tty",
  ].map((id) => [`node:${id}`, getHostFacade(id)] as const),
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
    : `const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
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
