const TYPES = [
  "ArgumentsObject",
  "ArrayBuffer",
  "AsyncFunction",
  "BigIntObject",
  "BooleanObject",
  "Date",
  "External",
  "GeneratorFunction",
  "GeneratorObject",
  "Map",
  "MapIterator",
  "ModuleNamespaceObject",
  "NativeError",
  "NumberObject",
  "Promise",
  "Proxy",
  "RegExp",
  "Set",
  "SetIterator",
  "SharedArrayBuffer",
  "StringObject",
  "SymbolObject",
  "WeakMap",
  "WeakSet",
];

export const IS_INDEX = `const isIndex = (key) => {
  if (typeof key === "symbol") return false;
  const index = key >>> 0;
  return index !== 4294967295 && String(index) === key;
};
`;

// Node's internalBinding('types') and internalBinding('util') at v26.15.1: src/node_types.cc, src/node_util.cc.
export const UTIL_BINDINGS = `const isType = (value, type) => process.getBuiltinModule("tla-ts:object", value, type);
const makeTypeCheck = (check) => ObjectDefineProperty({ check() { return check(arguments[0]); } }.check, "name", { __proto__: null, value: "" });
const typesBinding = {
${TYPES.map((type) => `  is${type}: makeTypeCheck((value) => isType(value, "${type}")),\n`).join("")}  isAnyArrayBuffer: makeTypeCheck((value) => isType(value, "ArrayBuffer") || isType(value, "SharedArrayBuffer")),
  isBoxedPrimitive: makeTypeCheck((value) => isType(value, "NumberObject") || isType(value, "StringObject") || isType(value, "BooleanObject") || isType(value, "BigIntObject") || isType(value, "SymbolObject")),
};
const getSlots = (value) => process.getBuiltinModule("tla-ts:object", value, "slots");
${IS_INDEX}const utilBinding = {
  constants: { kPending: 0, kFulfilled: 1, kRejected: 2, ALL_PROPERTIES: 0, ONLY_ENUMERABLE: 2 },
  privateSymbols: {
    arrow_message_private_symbol: Symbol("node:arrowMessage"),
    decorated_private_symbol: Symbol("node:decorated"),
  },
  getOwnNonIndexProperties: (value, filter) => {
    const keys = ReflectOwnKeys(value);
    const names = [];
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index];
      if (!isIndex(key) && (filter === 0 || ObjectPrototypePropertyIsEnumerable(value, key))) ArrayPrototypePush(names, key);
    }
    return names;
  },
  getPromiseDetails: (value) => (isType(value, "Promise") ? getSlots(value) : undefined),
  getProxyDetails: (value, isFull = true) => {
    if (!isType(value, "Proxy")) return undefined;
    const details = getSlots(value);
    return isFull ? details : details[0];
  },
  previewEntries: (value, isIterator) => {
    if (isType(value, "WeakMap") || isType(value, "WeakSet")) unmodeled("util.inspect of a WeakMap's or WeakSet's entries");
    if (!isType(value, "Map") && !isType(value, "Set") && !isType(value, "MapIterator") && !isType(value, "SetIterator")) return undefined;
    const details = getSlots(value);
    return isIterator ? details : details[0];
  },
  getConstructorName: (value) => process.getBuiltinModule("tla-ts:object", value, "constructor"),
  getExternalValue: leave,
  defineLazyProperties: (target, id, keys, enumerable = true) => {
    for (let index = 0; index < keys.length; index++) {
      ObjectDefineProperty(target, keys[index], { __proto__: null, value: requireInternal(id)[keys[index]], writable: true, enumerable, configurable: true });
    }
  },
  constructSharedArrayBuffer: leave,
  guessHandleType: leave,
  sleep: leave,
  parseEnv: () => unmodeled("util.parseEnv"),
  getCallSites: () => unmodeled("util.getCallSites"),
  markPromiseAsHandled: () => unmodeled("util.markPromiseAsHandled"),
};
`;

export const UTIL_BINDING_PRIMORDIALS = [
  "ArrayPrototypePush",
  "ObjectDefineProperty",
  "ObjectPrototypePropertyIsEnumerable",
  "ReflectOwnKeys",
  "String",
  "Symbol",
];
