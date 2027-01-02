import { getHostSystem } from "../system";
import { getNodeModules, getNodeParts, type NodeParts } from "./compile";
import { IS_INDEX } from "./util-binding";

const COMPARISONS = "internal/util/comparisons";

const COMPARISON_PARTS: NodeParts = {
  ids: [COMPARISONS],
  isWithoutBuffer: true,
  errors: undefined,
  declarations: [
    { id: "internal/url", names: ["isURL"] },
    { id: "internal/util", names: ["isError"] },
    { id: "internal/util/types", names: ["isFloat16Array", "isFloat32Array", "isFloat64Array"] },
  ],
  primordials: [
    "ArrayBufferIsView",
    "ArrayPrototypePush",
    "DataViewPrototypeGetBuffer",
    "DataViewPrototypeGetByteLength",
    "DataViewPrototypeGetByteOffset",
    "ObjectGetOwnPropertyDescriptor",
    "ObjectGetPrototypeOf",
    "ObjectPrototypeHasOwnProperty",
    "ObjectPrototypePropertyIsEnumerable",
    "ReflectOwnKeys",
    "TypedArrayPrototypeGetBuffer",
    "TypedArrayPrototypeGetByteLength",
    "TypedArrayPrototypeGetByteOffset",
    "TypedArrayPrototypeGetSymbolToStringTag",
  ],
};

const MOST_LEVELS = 500;

const COMPARISON_CHANGES = [
  ["const originalSize = set.size;", "const originalSize = set.size;\n  checkDepth(originalSize);"],
  [
    "wellKnownConstructors.has(val1.constructor)",
    "isWellKnown(wellKnownConstructors, val1, val1.constructor)",
  ],
  [
    "if (memos === null) {\n    return objEquiv(",
    "if (memos?.pairs !== undefined) {\n    return comparePair(",
  ],
  [
    "function handleCycles(",
    `function comparePair(val1, val2, mode, keys1, keys2, memos, iterationType) {
  const pairs = memos.pairs;
  checkDepth(pairs.length);
  for (let index = 0; index < pairs.length; index += 2) {
    if (pairs[index] === val1 && pairs[index + 1] === val2) throw pairs;
  }
  ArrayPrototypePush(pairs, val1, val2);
  const isEqual = objEquiv(val1, val2, mode, keys1, keys2, memos, iterationType);
  pairs.length -= 2;
  return isEqual;
}

function handleCycles(`,
  ],
  [
    "return innerDeepEqual(val1, val2, mode, null);",
    "return innerDeepEqual(val1, val2, mode, { pairs: [] });",
  ],
] as const;

const TYPES = [
  "BigIntObject",
  "BooleanObject",
  "Date",
  "Map",
  "NativeError",
  "NumberObject",
  "Promise",
  "RegExp",
  "Set",
  "StringObject",
  "SymbolObject",
  "WeakMap",
  "WeakSet",
];

// Node's own lib/internal/util/comparisons.js. Node finds a cycle where its stack overflows, and this finds the pair that repeats.
export const getComparisonsText = () => {
  const parts = getNodeParts(COMPARISON_PARTS, getHostSystem());
  const source = parts?.sources[0];
  if (
    parts === undefined ||
    COMPARISON_CHANGES.some((change) => source?.split(change[0]).length !== 2)
  ) {
    return "";
  }
  return `${parts.prelude}function leave() { process.getBuiltinModule("tla-ts:leave"); }
function unmodeled(name) { process.getBuiltinModule("tla-ts:unmodeled:" + name); }
const isType = (value, type) => process.getBuiltinModule("tla-ts:object", value, type);
const isNativeError = (value) => isType(value, "NativeError");
const types = {
${TYPES.map((type) => `  is${type}: (value) => isType(value, "${type}"),\n`).join("")}  isAnyArrayBuffer: (value) => isType(value, "ArrayBuffer") || isType(value, "SharedArrayBuffer"),
  isArrayBufferView: ArrayBufferIsView,
  isBoxedPrimitive: (value) => isType(value, "NumberObject") || isType(value, "StringObject") || isType(value, "BooleanObject") || isType(value, "BigIntObject") || isType(value, "SymbolObject"),
  isFloat16Array,
  isFloat32Array,
  isFloat64Array,
  isCryptoKey: () => false,
  isKeyObject: (value) => hasKeyTag(value) && unmodeled("deep comparison of keys"),
};
const hasKeyTag = (value) => {
  if (value === null || isType(value, "Proxy")) return false;
  const tag = ObjectGetOwnPropertyDescriptor(value, Symbol.toStringTag);
  return tag === undefined ? hasKeyTag(ObjectGetPrototypeOf(value)) : tag.value === "KeyObject";
};
const isNamedBuffer = (value) => typeof value === "function" && !isType(value, "Proxy") && ObjectGetOwnPropertyDescriptor(value, "name")?.value === "Buffer";
const isWellKnown = (known, value, maker) => {
  if (known.has(maker)) return true;
  if (!isNamedBuffer(maker)) return false;
  if (isType(value, "Proxy") || ObjectPrototypeHasOwnProperty(value, "constructor")) unmodeled("deep comparison of an object that holds Buffer as its constructor");
  return true;
};
// Node overflows its stack from about 780 levels on, or from 3,300 once V8 has optimized the comparison.
const checkDepth = (size) => { if (size > ${2 * MOST_LEVELS}) unmodeled("deep comparison of values with more than ${MOST_LEVELS} levels"); };
${IS_INDEX}const getOwnNonIndexProperties = (value, filter) => {
  const keys = ReflectOwnKeys(value);
  const names = [];
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    if (!isIndex(key) && !(filter === 18 && typeof key === "symbol") && ObjectPrototypePropertyIsEnumerable(value, key)) ArrayPrototypePush(names, key);
  }
  return names;
};
const getBytes = (view) =>
  TypedArrayPrototypeGetSymbolToStringTag(view) === "Uint8Array"
    ? view
    : TypedArrayPrototypeGetSymbolToStringTag(view) === undefined
    ? new Uint8Array(DataViewPrototypeGetBuffer(view), DataViewPrototypeGetByteOffset(view), DataViewPrototypeGetByteLength(view))
    : new Uint8Array(TypedArrayPrototypeGetBuffer(view), TypedArrayPrototypeGetByteOffset(view), TypedArrayPrototypeGetByteLength(view));
const compare = (left, right) => {
  const leftBytes = getBytes(left);
  const rightBytes = getBytes(right);
  const leftLength = TypedArrayPrototypeGetByteLength(leftBytes);
  if (leftLength !== TypedArrayPrototypeGetByteLength(rightBytes)) return 1;
  for (let index = 0; index < leftLength; index++) {
    if (leftBytes[index] !== rightBytes[index]) return 1;
  }
  return 0;
};
const bindings = {
  buffer: { compare },
  util: { constants: { ONLY_ENUMERABLE: 2, SKIP_SYMBOLS: 16 }, getOwnNonIndexProperties },
};
const internalBinding = (name) => bindings[name];
const nodeProcess = {};
const internal = {
  buffer: { Buffer: {} },
  "internal/assert": { fail: stop },
  "internal/url": { isURL },
  "internal/util": { isError },
  "internal/util/types": types,
};
${getNodeModules([COMPARISONS], [COMPARISON_CHANGES.reduce((text, change) => text.replace(change[0], () => change[1]), source ?? "")])}module.exports = requireInternal("${COMPARISONS}");
`;
};
