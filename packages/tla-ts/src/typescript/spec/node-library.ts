import type { ProgramSystem } from "../system";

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

const CHARACTER_CODES = new Map([
  ["CHAR_UPPERCASE_A", 65],
  ["CHAR_LOWERCASE_A", 97],
  ["CHAR_UPPERCASE_Z", 90],
  ["CHAR_LOWERCASE_Z", 122],
  ["CHAR_DOT", 46],
  ["CHAR_FORWARD_SLASH", 47],
  ["CHAR_BACKWARD_SLASH", 92],
  ["CHAR_COLON", 58],
  ["CHAR_QUESTION_MARK", 63],
]);

const PRIMORDIAL_OWNERS = [
  "Array",
  "Boolean",
  "Error",
  "Function",
  "Number",
  "Object",
  "Promise",
  "Reflect",
  "RegExp",
  "String",
  "Symbol",
];

const getDestructured = (source: string, from: string) =>
  [...(new RegExp(`const \\{([^}]*)\\} = ${from};`).exec(source)?.[1] ?? "").matchAll(/\w+/g)].map(
    (match) => match[0],
  );

// Node's primordials: a global, an uncurried method of its prototype, or a static member, bound for Promise.
const getPrimordial = (name: string) => {
  if (name === "AsyncIteratorPrototype") {
    return `${name}: Reflect.getPrototypeOf(Reflect.getPrototypeOf(async function* () {}).prototype)`;
  }
  if (name === "ErrorCaptureStackTrace") return `${name}: leave`;
  const owner = PRIMORDIAL_OWNERS.find((inner) => name.startsWith(inner));
  if (owner === undefined) return undefined;
  if (name === owner) return `${name}: ${owner}`;
  const isPrototype = name.startsWith(`${owner}Prototype`);
  const member = name.slice(owner.length + (isPrototype ? "Prototype".length : 0));
  const key = /^[A-Z_]+$/.test(member) ? member : member.charAt(0).toLowerCase() + member.slice(1);
  const holder: unknown = Reflect.get(globalThis, owner);
  const symbolKey = key.startsWith("symbol") ? key.charAt(6).toLowerCase() + key.slice(7) : "";
  const symbol: unknown = Reflect.get(Symbol, symbolKey);
  if (
    isPrototype &&
    typeof symbol === "symbol" &&
    typeof Reflect.get(Object(Reflect.get(Object(holder), "prototype")), symbol) === "function"
  ) {
    return `${name}: uncurryThis(${owner}.prototype[Symbol.${symbolKey}])`;
  }
  const value: unknown = Reflect.get(
    Object(isPrototype ? Reflect.get(Object(holder), "prototype") : holder),
    key,
  );
  if (isPrototype) {
    return typeof value === "function"
      ? `${name}: uncurryThis(${owner}.prototype.${key})`
      : undefined;
  }
  if (typeof value === "function") {
    return owner === "Promise"
      ? `${name}: ${owner}.${key}.bind(${owner})`
      : `${name}: ${owner}.${key}`;
  }
  return typeof value === "number" || typeof value === "symbol"
    ? `${name}: ${owner}.${key}`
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
    validateObject: (value) => { if (value === null || typeof value !== "object" || Array.isArray(value)) stop(); },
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

// Node's own lib/<id>.js, which runs on the primordials and the internal modules it requires.
const getLibraryFacade = (id: string, source: string, internal: string) => {
  const primordials = getDestructured(source, "primordials").map(getPrimordial);
  if (primordials.some((primordial) => primordial === undefined)) return undefined;
  const names = Object.keys(Object(process.getBuiltinModule(`node:${id}`)));
  return {
    kind: "commonjs" as const,
    names,
    isComplete: true,
    text: `"use strict";
const uncurryThis = Function.prototype.bind.bind(Function.prototype.call);
function stop() { process.getBuiltinModule("tla-ts:stop"); }
function leave() { process.getBuiltinModule("tla-ts:leave"); }
const primordials = { ${primordials.join(", ")} };
const internal = {
${internal}
};
module.exports = ((require, module) => {
${source}
return module.exports;
})((name) => (Object.hasOwn(internal, name) ? internal[name] : leave()), { exports: {} });
0 && (${names.map((name) => `exports.${name} = 0`).join(", ")});
`,
  };
};

const getPathFacade = (system: ProgramSystem) => {
  const source = getNodeSource("path", system);
  if (source === undefined) return undefined;
  const constants = getDestructured(source, "require\\('internal/constants'\\)");
  const requires = [...source.matchAll(/require\('([^']+)'\)/g)].map((match) => match[1]);
  if (
    constants.some((name) => !CHARACTER_CODES.has(name)) ||
    requires.some(
      (name) =>
        ![
          "internal/constants",
          "internal/validators",
          "internal/util",
          "internal/fs/glob",
        ].includes(name),
    )
  ) {
    return undefined;
  }
  return getLibraryFacade(
    "path",
    source,
    `  "internal/constants": { ${constants.map((name) => `${name}: ${CHARACTER_CODES.get(name)}`).join(", ")} },
  "internal/validators": ${VALIDATORS},
  "internal/util": { isWindows: false, getLazy: () => stop },`,
  );
};

const EVENTS_INTERNALS = `  "internal/util": {
    kEmptyObject: Object.freeze({ __proto__: null }),
    spliceOne: (list, index) => {
      for (; index + 1 < list.length; index++) list[index] = list[index + 1];
      list.pop();
    },
  },
  "internal/util/inspect": { inspect: stop, identicalSequenceRange: stop },
  "internal/errors": {
    AbortError: leave,
    codes: { ERR_INVALID_ARG_TYPE: stop, ERR_UNHANDLED_ERROR: stop },
    genericNodeError: stop,
    kEnhanceStackBeforeInspector: Symbol("kEnhanceStackBeforeInspector"),
  },
  "internal/validators": ${VALIDATORS},
  "internal/events/abort_listener": { addAbortListener: leave },
  "internal/event_target": {
    isEventTarget: (obj) => obj?.constructor?.[Symbol.for("nodejs.event_target")],
    kEvents: Symbol("kEvents"),
    kResistStopPropagation: Symbol("kResistStopPropagation"),
  },
  async_hooks: {
    AsyncResource: class AsyncResource {
      constructor() {
        leave();
      }
    },
  },`;

const EVENTS_REQUIRES = [
  "internal/util",
  "internal/util/inspect",
  "internal/errors",
  "internal/validators",
  "internal/events/abort_listener",
  "internal/event_target",
  "internal/fixed_queue",
  "internal/events/symbols",
  "async_hooks",
];

const getEventsFacade = (system: ProgramSystem) => {
  const source = getNodeSource("events", system);
  return source === undefined ||
    [...source.matchAll(/require\('([^']+)'\)/g)].some(
      (match) => !EVENTS_REQUIRES.includes(match[1]),
    )
    ? undefined
    : getLibraryFacade("events", source, EVENTS_INTERNALS);
};

// The module that stands for a built-in module of Node that a program loads, by the module's name.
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

export const LIBRARIES = new Map([
  ["node:path", getPathFacade],
  ["node:events", getEventsFacade],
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
