import type { Expression } from "../ast";
import {
  TlaSequenceLimitError,
  TlaStepEngineDifferenceError,
  TlaStepEngineFallback,
} from "../errors";
import {
  CODE_KINDS,
  findStoredTreeByName,
  getLazyDefinitionList,
  getStoredBody,
  type StoredCodeView,
} from "../lazy-body";
import { printDefinition } from "../printer";
import {
  combineFunctions,
  createFunction,
  createRecord,
  createSet,
  createSortedFunction,
  createSortedRecord,
  createTuple,
  EMPTY_SET,
  getPageRecord,
  getRecordShape,
  getStringOrderEpoch,
  isCanonicalPage,
  isFunctionValue,
  isModelValue,
  MAXIMUM_ARRAY_LENGTH,
  setFunctionValue,
  stringToUnits,
  TextUnits,
  toFiniteFunction,
  updateFunction,
  valuesEqual,
  writePageRecords,
  type FunctionValue,
  type Value,
} from "../values";
import { callTla, getGlobalValue, getTlaDefinition, type Program } from "./program";
import { registers, STATE } from "./engine";
import { MOST_NATIVE_LIMBS } from "./limbs";
import { createSuspendingCode, isSuspended, passFrame, suspend } from "./suspending-code";
import { STEP_ENGINE_MODE } from "./mode";
import {
  createField,
  createShape,
  DECLARATIVE_KINDS,
  FIELDS,
  findRecordKey,
  getField,
  getFieldOf,
  getFunction,
  getList,
  getNumber,
  getString,
  insertRecordKey,
  lookup,
  type Field,
} from "./heap";
import {
  ABRUPT,
  abrupt,
  cross,
  crossRecord,
  crossResult,
  crossState,
  getIteratedResult,
  HELPERS,
  loopContinues,
  NIterated,
  getFragment,
  getHookFragment,
  getCachedDomTablesJson,
  initProgramFragmentCache,
  recordCachedDomTablesJson,
  recordProgramFragmentMeta,
  type CachedDomTablesJson,
  type Fragment,
  runCode,
  runFragment,
  toNative,
  toResult,
  toValue,
  runInstantiate,
  completionFromTla,
  runLoop,
  tryFinallyThen,
  setCrossingKeyObserver,
  toIterated,
  toObject,
  registerProgramModuleNodeFast,
  type NativePorts,
  type Port,
  type PortArgs,
  type Rep,
  type Slot,
} from "./native-code";
import {
  addClockTimes,
  CLOCK_RANGE_C,
  CLOCK_TOP_C,
  CLOCK_ZERO_NATIVE,
  clockBoundFromTla,
  type ClockBoundNative,
  clockBoundToTla,
  clockMinNative,
  clockSumNative,
  FIELD_BOUNDS,
  FIELD_CLOCK,
  isClockTime,
  isClockTimeLess,
} from "./native-clock";
import {
  acquireEnvBindingMap,
  BudgetedNativeHeap,
  getFrameTla,
  isRandomStringKey,
  type NativeHeap,
  NBinding,
  NFrame,
  UNINIT_THIS,
  unwrapHeapRow,
} from "./native-heap";
import {
  ABSENT,
  dataDesc,
  EMPTY,
  fromTla,
  isEmptyModel,
  getBucket,
  getPropertyKey,
  getType,
  isData,
  isPlain,
  NCallee,
  NCompletion,
  NCtx,
  NDesc,
  NEnvBase,
  NLocalBase,
  NObj,
  NRecord,
  NRef,
  NSym,
  numberFromTla,
  numberToTla,
  Raw,
  rawBigIntFromTla,
  rawBigIntToTla,
  namesToUnits,
  toList,
  toTla,
  unitsToString,
  UNRESOLVABLE,
  type NativeValue,
  type NKey,
} from "./native-values";
import { createTypedArrays, NBuffer } from "./typed-arrays";

type Result = NativeValue | typeof ABRUPT;

const CALLABLE = new Set(["function", "builtin", "bound", "proxy", "wrapped"]);
const GET_EXOTIC = new Set(["proxy", "arguments", "typedArray", "namespace", "string"]);
const OWN_EXOTIC = new Set(["proxy", "string", "arguments", "typedArray", "namespace"]);
const DEFINE_EXOTIC = new Set(["proxy", "array", "string", "arguments", "typedArray", "namespace"]);
const MUTATORS = new Map([
  [
    "Array",
    new Set(["copyWithin", "fill", "pop", "push", "reverse", "shift", "sort", "splice", "unshift"]),
  ],
  ["Map", new Set(["clear", "delete", "set"])],
  ["Set", new Set(["add", "clear", "delete"])],
  ["WeakMap", new Set(["delete", "set"])],
  ["WeakSet", new Set(["add", "delete"])],
]);

const BUILTIN_REPS: Rep[] = ["state", "raw", "raw", "raw", "raw", "raw"];

const heap = () => registers.nativeHeap;

const isWrapped = (value: NativeValue) =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  value instanceof NSym;

const INDEX_KEY = /^(?:0|[1-9]\d*)$/;
const NO_ENVIRONMENT = 0;

const NONE: unique symbol = Symbol("none");
const SCANNED_INDICES = 100;
const SPARSE_ELEMENTS_MOST = 2 ** 23;
const CREATE_LIST_FROM_ARRAY_LIKE_LIMIT = 10_000_000;

const isPrimitive = (value: unknown) =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  value === undefined ||
  value === null;

const isUnitsOf = (units: Value, text: string) => {
  if (
    typeof units !== "object" ||
    units.kind !== "Function" ||
    units.domain.length !== text.length
  ) {
    return false;
  }
  for (let index = 0; index < text.length; index++) {
    if (units.range[index] !== text.charCodeAt(index)) return false;
  }
  return true;
};

const compareUnitsTo = (units: Value, text: string) => {
  if (typeof units !== "object" || units.kind !== "Function") {
    throw new TlaStepEngineFallback("an export name that isn't code units");
  }
  const length = Math.min(units.domain.length, text.length);
  for (let index = 0; index < length; index++) {
    const unit = units.range[index];
    if (typeof unit !== "number")
      throw new TlaStepEngineFallback("a code unit that isn't a number");
    if (unit !== text.charCodeAt(index)) return unit - text.charCodeAt(index);
  }
  return units.domain.length - text.length;
};

const hasSortedUnits = (names: Value[], text: string) => {
  let low = 0;
  let high = names.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const comparison = compareUnitsTo(names[middle], text);
    if (comparison === 0) return true;
    if (comparison < 0) low = middle + 1;
    else high = middle - 1;
  }
  return false;
};

const CONSOLE_METHODS = new Set([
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
]);
const NAVIGATOR_STOP_KEYS = new Set([
  "userAgent",
  "platform",
  "language",
  "constructor",
  "hardwareConcurrency",
  "languages",
  "locks",
]);

const checkLocalExport = (record: Value, name: string, localName: string | undefined) => {
  const local = getList(getFieldOf(record, FIELDS.localExports)).find((entry) =>
    isUnitsOf(getFieldOf(entry, FIELDS.exportName), name),
  );
  if (
    (local === undefined ? undefined : unitsToString(getFieldOf(local, FIELDS.localName))) !==
    localName
  ) {
    throw new TlaStepEngineDifferenceError(
      `The step engine reads the local export ${name} as ${String(localName)}, where its module record has another`,
    );
  }
};

// V8's String::kMaxLength on 64-bit, past which Node throws "Invalid string length".
const STRING_MOST = 2 ** 29 - 24;
const SUBSTITUTION_UNITS_LIMIT = 1 << 22;
const getPieceCount = (text: string, separator: string) => {
  if (separator.length === 0) return text.length;
  let count = 1;
  if (separator.length === 1) {
    const unit = separator.charCodeAt(0);
    for (let index = 0; index < text.length; index++) {
      if (text.charCodeAt(index) === unit) count++;
    }
    return count;
  }
  for (
    let index = text.indexOf(separator);
    index !== -1;
    index = text.indexOf(separator, index + separator.length)
  ) {
    count++;
  }
  return count;
};
const ASCII = /^\p{ASCII}*$/u;
const LATIN1 = /^[\u0000-\u00ff]*$/;
const NUMBER_TESTS = new Map([
  ["isFinite", Number.isFinite],
  ["isInteger", Number.isInteger],
  ["isNaN", Number.isNaN],
  ["isSafeInteger", Number.isSafeInteger],
]);
const MATH_EXACT = new Map([
  ["abs", Math.abs],
  ["ceil", Math.ceil],
  ["floor", Math.floor],
  ["round", Math.round],
  ["sign", Math.sign],
  ["trunc", Math.trunc],
]);
const MATH_OTHERS = new Set([
  "atan2",
  "hypot",
  "imul",
  "max",
  "min",
  "pow",
  "random",
  "sumPrecise",
]);

interface TypePair {
  value: NativeValue;
  term: Value;
  isWrong: boolean;
  isPending: boolean;
  isSeen: boolean;
  users: TypePair[];
}

interface TypeWalk {
  types: readonly Value[];
  pairs: Map<number, TypePair>;
  pending: TypePair[];
}

interface StrayPath {
  outer: StrayPath | undefined;
  key: NKey;
}

interface StrayPart {
  value: NativeValue;
  term: Value;
  path: StrayPath | undefined;
}

const DESCRIPTOR_FIELDS = ["enumerable", "configurable", "value", "writable", "get", "set"];

const COLLECTIONS = new Map([
  ["Map", ["map", "mapData"]],
  ["Set", ["set", "setData"]],
  ["WeakMap", ["weakMap", "weakMapData"]],
  ["WeakSet", ["weakSet", "weakSetData"]],
]);

const MS_PER_MINUTE = 60_000;
const MAX_TIME = 8.64e15;

const DATE_FIELDS = new Map<string, (date: Date) => number>([
  ["Date", (date) => date.getUTCDate()],
  ["Day", (date) => date.getUTCDay()],
  ["FullYear", (date) => date.getUTCFullYear()],
  ["Hours", (date) => date.getUTCHours()],
  ["Milliseconds", (date) => date.getUTCMilliseconds()],
  ["Minutes", (date) => date.getUTCMinutes()],
  ["Month", (date) => date.getUTCMonth()],
  ["Seconds", (date) => date.getUTCSeconds()],
]);

const clipTime = (time: number) =>
  Number.isFinite(time) && Math.abs(time) <= MAX_TIME ? Math.trunc(time) + 0 : Number.NaN;

const ARRAY_ITERATOR_NEXT = createTuple(["ArrayIterator", "next"]);
const MAP_ITERATOR_NEXT = createTuple(["MapIterator", "next"]);
const SET_ITERATOR_NEXT = createTuple(["SetIterator", "next"]);
const REGEXP_EXEC = createTuple(["RegExp", "exec"]);
const DOM_GET_ID = createTuple(["Module", "domGet"]);
const DOM_SET_ID = createTuple(["Module", "domSet"]);

const isRandomStringVal = (value: NativeValue): value is Value =>
  typeof value === "object" &&
  value !== null &&
  "kind" in value &&
  value.kind === "Function" &&
  getField(value, FIELDS.type) === "string" &&
  getField(value, FIELDS.host) === "random" &&
  getField(value, FIELDS.parts) !== undefined;

const concatRandomString = (left: string | Value, right: string | Value): Value => {
  const leftParts =
    typeof left === "string"
      ? left.length === 0
        ? []
        : [createRecord([["units", stringToUnits(left)]])]
      : getList(getFieldOf(left, FIELDS.parts));
  const rightParts =
    typeof right === "string"
      ? right.length === 0
        ? []
        : [createRecord([["units", stringToUnits(right)]])]
      : getList(getFieldOf(right, FIELDS.parts));
  let joined: Value[];
  if (leftParts.length > 0 && rightParts.length > 0) {
    const lastLeftUnits = getField(leftParts[leftParts.length - 1], FIELDS.units);
    const firstRightUnits = getField(rightParts[0], FIELDS.units);
    if (lastLeftUnits !== undefined && firstRightUnits !== undefined) {
      joined = [
        ...leftParts.slice(0, -1),
        createRecord([
          ["units", createTuple([...getList(lastLeftUnits), ...getList(firstRightUnits)])],
        ]),
        ...rightParts.slice(1),
      ];
    } else {
      joined = [...leftParts, ...rightParts];
    }
  } else {
    joined = [...leftParts, ...rightParts];
  }
  return createRecord([
    ["type", "string"],
    ["host", "random"],
    ["parts", createTuple(joined)],
  ]);
};
const REGEXP_SPECIES = createTuple(["RegExp", "species"]);
const REGEXP_FLAGS = createTuple(["RegExp", "flags"]);
const REGEXP_FLAG_GETTERS = [
  "hasIndices",
  "global",
  "ignoreCase",
  "multiline",
  "dotAll",
  "unicode",
  "unicodeSets",
  "sticky",
].map((flagName) => ({ flagName, id: createTuple(["RegExp", flagName]) }));
const FUNCTION_HAS_INSTANCE = createTuple(["Function", "hasInstance"]);
const MODULE_REQUIRE_ID = createTuple(["Module", "require"]);
const MODULE_HOST_STOP_ID = createTuple(["Module", "hostStop"]);
const FIELD_MATCHER = createField("matcher");
const FIELD_TARGETS = createField("targets");
const FIELD_FILENAME = createField("filename");
const FIELD_DIRNAME = createField("dirname");
const COMMONJS_TRAPS = [
  "getPrototypeOf",
  "setPrototypeOf",
  "isExtensible",
  "preventExtensions",
  "getOwnPropertyDescriptor",
  "defineProperty",
  "has",
  "get",
  "set",
  "deleteProperty",
  "ownKeys",
  "apply",
  "construct",
] as const;
const NODE_BUILTINS = new Set([
  "node:async_hooks",
  "async_hooks",
  "node:crypto",
  "crypto",
  "node:stream",
  "stream",
  "node:process",
  "process",
]);
const EXACT_NODE_TYPES = new Map([
  ["BigIntObject", ["bigint"]],
  ["BooleanObject", ["boolean"]],
  ["Date", ["date"]],
  ["External", []],
  ["GeneratorObject", ["generator", "asyncGenerator"]],
  ["Map", ["map"]],
  ["MapIterator", ["mapIterator"]],
  ["ModuleNamespaceObject", ["namespace"]],
  ["NativeError", ["error"]],
  ["NumberObject", ["number"]],
  ["Promise", ["promise"]],
  ["RegExp", ["regexp"]],
  ["Set", ["set"]],
  ["SetIterator", ["setIterator"]],
  ["StringObject", ["string"]],
  ["SymbolObject", ["symbol"]],
  ["WeakMap", ["weakMap"]],
  ["WeakSet", ["weakSet"]],
]);
const NODE_TYPE_CLASSES = new Map([
  ...EXACT_NODE_TYPES,
  ["ArrayBuffer", ["arrayBuffer"]],
  ["SharedArrayBuffer", ["arrayBuffer"]],
  ["AsyncFunction", ["function"]],
  ["GeneratorFunction", ["function"]],
  ["Proxy", ["proxy"]],
]);
const TEXT_ENCODER_GET = createTuple(["Module", "textEncoderGet"]);
const TEXT_ENCODER_SLOTS = createRecord([["hostName", stringToUnits("TextEncoder")]]);
const UTF8_ENCODER = new TextEncoder();
const MAX_DATA_BLOCK_BYTES = 67_108_864;
const MOST_ZEROED_BYTES = 65_536;
const MOST_NATIVE_FACTOR_BITS = 2 ** 29 - 64;
const MOST_NATIVE_POWER_BITS = 15 * MOST_NATIVE_LIMBS;
const MOST_NATIVE_SHIFT = 1_000_000n;
const DATA_BLOCK_PAGE_SIZE = 256;
const MOST_POOL_BYTES = 2_147_483_647;
const SYNC_LOOP = createRecord([
  ["iterationKind", "iterate"],
  ["iteratorKind", "sync"],
]);
const ARRAY_SPECIES = createTuple(["Array", "species"]);
const PROMISE_SPECIES = createTuple(["Promise", "species"]);

const isBigInt = (value: NativeValue): value is Value =>
  typeof value === "object" &&
  value !== null &&
  "kind" in value &&
  getField(value, FIELDS.type) === "bigint";

const getBigInt = (value: Value) => rawBigIntFromTla(getFieldOf(value, FIELDS.value));

const compareMagnitudes = (left: Value[], right: Value[]) => {
  if (left.length !== right.length) return left.length < right.length ? -1 : 1;
  for (let index = left.length - 1; index >= 0; index--) {
    const leftLimb = getNumber(left[index]);
    const rightLimb = getNumber(right[index]);
    if (leftLimb !== rightLimb) return leftLimb < rightLimb ? -1 : 1;
  }
  return 0;
};

const isBigIntLess = (left: Value, right: Value) => {
  const leftBigInt = getFieldOf(left, FIELDS.value);
  const rightBigInt = getFieldOf(right, FIELDS.value);
  const isLeftNegative = getField(leftBigInt, FIELDS.neg) === true;
  if (isLeftNegative !== (getField(rightBigInt, FIELDS.neg) === true)) return isLeftNegative;
  const leftMagnitude = getList(getFieldOf(leftBigInt, FIELDS.mag));
  const rightMagnitude = getList(getFieldOf(rightBigInt, FIELDS.mag));
  return isLeftNegative
    ? compareMagnitudes(rightMagnitude, leftMagnitude) < 0
    : compareMagnitudes(leftMagnitude, rightMagnitude) < 0;
};

const bigIntToTla = (value: bigint) =>
  registers.constants.makeTyped(["bigint", rawBigIntToTla(value)]);

const isLargeFactor = (value: bigint) => BigInt.asIntN(MOST_NATIVE_FACTOR_BITS, value) !== value;

const isNativeShift = (amount: bigint) =>
  amount >= -MOST_NATIVE_SHIFT && amount <= MOST_NATIVE_SHIFT;

const applyBigInt = (left: bigint, operator: Value, right: bigint): Value | typeof NONE => {
  switch (operator) {
    case "+":
      return bigIntToTla(left + right);
    case "-":
      return bigIntToTla(left - right);
    case "*":
      return isLargeFactor(left) || isLargeFactor(right) ? NONE : bigIntToTla(left * right);
    case "/":
      return right === 0n ? NONE : bigIntToTla(left / right);
    case "%":
      return right === 0n ? NONE : bigIntToTla(left % right);
    case "**":
      return right < 0n ||
        BigInt.asIntN(Math.floor(MOST_NATIVE_POWER_BITS / Math.max(Number(right), 1)), left) !==
          left
        ? NONE
        : bigIntToTla(left ** right);
    case "<<":
      return isNativeShift(right) ? bigIntToTla(left << right) : NONE;
    case ">>":
      return isNativeShift(right) ? bigIntToTla(left >> right) : NONE;
    case "&":
      return bigIntToTla(left & right);
    case "|":
      return bigIntToTla(left | right);
    case "^":
      return bigIntToTla(left ^ right);
    default:
      return NONE;
  }
};

const getRelativeIndex = (value: NativeValue, length: number, fallback: number) => {
  if (value === undefined) return fallback;
  const integer = Math.trunc(getNumber(value)) || 0;
  return integer < 0 ? Math.max(length + integer, 0) : Math.min(integer, length);
};

const isOptionalNumber = (value: NativeValue) => value === undefined || typeof value === "number";

const isOptionalStringOrNumber = (value: NativeValue) =>
  typeof value === "string" || isOptionalNumber(value);

const isHostValue = (value: NativeValue) =>
  typeof value === "object" &&
  value !== null &&
  "kind" in value &&
  getField(value, FIELDS.host) !== undefined;

const isCount = (value: NativeValue): value is FunctionValue =>
  typeof value === "object" &&
  value !== null &&
  "kind" in value &&
  getField(value, FIELDS.host) === "count";

const checkFetched = (value: Result): Result => {
  if (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    getField(value, FIELDS.host) === "random"
  ) {
    throw new TlaStepEngineFallback("a built-in's read of a value made from Math.random");
  }
  return value;
};

const LOCALE_METHODS = new Set([
  "toLocaleString",
  "toLocaleDateString",
  "toLocaleTimeString",
  "localeCompare",
]);
const PROGRAM_METHODS = new Set([...LOCALE_METHODS, "processGet", "nextTick", "getBuiltinModule"]);

const FIELD_LAST = createField("last");
const FIELD_RANDOMS = createField("randoms");
const FIELD_KEPT_RANDOMS = createField("keptRandoms");
const FIELD_HELD_RANDOMS = createField("heldRandoms");
const FIELD_RANDOM_STATE = createField("randomState");
const FIELD_MARKER = createField("marker");
const FIELD_OPS = createField("ops");
const FIELD_ASYNC_RESOURCE = createField("asyncResource");
const FIELD_STACK = createField("stack");
const FIELD_TRACE = createField("trace");
const FIELD_HEADER = createField("header");
const FIELD_HOST_MESSAGE = createField("hostMessage");
const FIELD_DROPPED = createField("dropped");
const FIELD_LIMIT = createField("limit");
const FIELD_AT = createField("at");
const FIELD_IS_NEW = createField("isNew");
const FIELD_SITE = createField("site");
const FIELD_MAY_HAVE_ASYNC_FRAMES = createField("mayHaveAsyncFrames");
const FIELD_INITIAL_NAME = createField("initialName");
const FIELD_NAMING = createField("naming");
const FIELD_SFI = createField("sfi");
const FIELD_INFERRED = createField("inferred");
const FIELD_NAME_LOOKUP = createField("nameLookup");
const FIELD_MADE_BY = createField("madeBy");
const FIELD_DETACHED = createField("detached");
const FIELD_BYTE_LENGTH = createField("byteLength");
const FIELD_MAX = createField("max");
const STACK_NATIVE_ERRORS = new Set([
  "TypeError",
  "ReferenceError",
  "SyntaxError",
  "RangeError",
  "EvalError",
  "URIError",
]);
const STACK_SHOWN_ARRAY_METHODS = new Set([
  "map",
  "forEach",
  "filter",
  "some",
  "every",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flatMap",
  "reduce",
  "reduceRight",
  "sort",
  "toSorted",
  "join",
  "from",
]);
const STACK_SHOWN_OBJECT_METHODS = new Set(["assign", "keys", "fromEntries", "groupBy"]);
const STACK_NATURAL_NAMES: Record<string, string> = {
  map: "Map",
  set: "Set",
  weakMap: "WeakMap",
  weakSet: "WeakSet",
  weakRef: "WeakRef",
  promise: "Promise",
  date: "Date",
  regexp: "RegExp",
  boolean: "Boolean",
  number: "Number",
  dataView: "DataView",
  array: "Array",
  function: "Function",
  builtin: "Function",
  bound: "Function",
};
const isShownStackBuiltin = (builtin: string, method: string): boolean => {
  switch (builtin) {
    case "Error":
    case "AggregateError":
      return method === "constructor";
    case "NativeError":
      return STACK_NATIVE_ERRORS.has(method);
    case "Array":
      return STACK_SHOWN_ARRAY_METHODS.has(method);
    case "String":
      return method === "replace" || method === "replaceAll" || method === "constructor";
    case "Number":
      return method === "constructor";
    case "JSON":
      return method === "parse" || method === "stringify";
    case "Promise":
      return method === "constructor" || method === "resolve";
    case "Map":
      return method === "forEach" || method === "groupBy";
    case "Set":
      return method === "forEach";
    case "Module":
      return method === "captureStackTrace";
    case "Object":
      return STACK_SHOWN_OBJECT_METHODS.has(method);
    default:
      return false;
  }
};
const isAsciiIdentifier = (text: string): boolean | typeof NONE => {
  const len = text.length;
  if (len === 0) return false;
  const c0 = text.charCodeAt(0);
  if (c0 >= 128) return NONE;
  if (!((c0 >= 65 && c0 <= 90) || (c0 >= 97 && c0 <= 122) || c0 === 36 || c0 === 95)) {
    return false;
  }
  for (let i = 1; i < len; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128) return NONE;
    if (!(
      (c >= 65 && c <= 90) ||
      (c >= 97 && c <= 122) ||
      c === 36 ||
      c === 95 ||
      (c >= 48 && c <= 57)
    )) {
      return false;
    }
  }
  return true;
};
const ASYNC_RESOURCE_SLOTS = createRecord([["asyncResource", true]]);
const ZERO_BLOCK_PAGE_256 = createTuple(Array.from({ length: 256 }, () => 0));
const UNWRITTEN_BYTES = [...new Int32Array(DATA_BLOCK_PAGE_SIZE).fill(-1)];
const UNWRITTEN_PAGE = createTuple(UNWRITTEN_BYTES.slice());
const ZERO_BLOCK_CACHE_BY_CONSTANTS = new WeakMap<object, Map<number, FunctionValue>>();
const getZeroBlock = (byteLen: number): FunctionValue => {
  const constants = registers.constants;
  let cache = ZERO_BLOCK_CACHE_BY_CONSTANTS.get(constants);
  if (byteLen <= 1024 && cache !== undefined) {
    const cached = cache.get(byteLen);
    if (cached !== undefined) return cached;
  }
  const fullPages = Math.floor(byteLen / DATA_BLOCK_PAGE_SIZE);
  const rest = byteLen % DATA_BLOCK_PAGE_SIZE;
  const pages: Value[] = [];
  for (let i = 0; i < fullPages; i++) pages.push(ZERO_BLOCK_PAGE_256);
  if (rest > 0) pages.push(createTuple(Array.from({ length: rest }, () => 0)));
  const block = constants.makeDataBlock([
    byteLen,
    pages.length === 0 ? constants.emptyTuple : createTuple(pages),
  ]);
  if (byteLen <= 1024) {
    if (cache === undefined) {
      cache = new Map();
      ZERO_BLOCK_CACHE_BY_CONSTANTS.set(constants, cache);
    }
    if (cache.size < 128) cache.set(byteLen, block);
  }
  return block;
};

const PROCESS_KEYS = new Set([
  "argv",
  "env",
  "platform",
  "arch",
  "version",
  "versions",
  "cwd",
  "execPath",
  "stdin",
  "stdout",
  "stderr",
  "exitCode",
]);
const VARYING_PROCESS_KEYS = new Set([
  "pid",
  "ppid",
  "uptime",
  "memoryUsage",
  "cpuUsage",
  "threadCpuUsage",
  "resourceUsage",
  "availableMemory",
  "constrainedMemory",
]);

interface IteratorStep {
  value: NativeValue;
  isDone: boolean;
}

interface DomTablesNative {
  kinds: Map<string, string[]>;
  members: Map<string, Set<string>>;
  optional: Set<string>;
  initials: Set<number>;
}

interface RunModuleSubgraphModSnap {
  readonly status: string;
  readonly env: number;
  readonly cycleRoot: number;
  readonly namespace: Value;
  readonly dfsAncestorIndex: number;
}

interface RunModuleLoadedIndirectExport {
  readonly request: Value;
  readonly isNamespace: boolean;
  readonly isDeferred: boolean;
  readonly isSource: boolean;
  readonly importName: Value;
  readonly importNameKey: string;
}

interface RunModuleLoadedModMeta {
  readonly m: number;
  readonly fileId: number;
  readonly localExports: Value;
  readonly indirectExports: Value;
  readonly starExports: Value;
  readonly localExportMap: ReadonlyMap<string, Value>;
  readonly indirectExportMap: ReadonlyMap<string, RunModuleLoadedIndirectExport>;
  readonly starRequests: readonly Value[];
  readonly loadedByReqKey: ReadonlyMap<string, number>;
  readonly status: string;
  readonly env: number;
  readonly cycleRoot: number;
  readonly namespace: Value;
  readonly dfsAncestorIndex: number;
}

interface RunModuleNonPrefixCheck {
  readonly fileId: number;
  readonly bodyCodeId: number;
  readonly sig: string;
}

interface RunModuleSubgraphSnapshot {
  readonly entryState: FunctionValue;
  readonly rootFileId: number;
  readonly modCount: number;
  readonly postLibLinkState: FunctionValue;
  readonly postLibLinkMods: readonly RunModuleSubgraphModSnap[];
  readonly postLibLinkIndex: number;
  readonly postLibEvalIndex?: number;
  readonly preEvalObjectSize: number;
  readonly preEvalEnvSize: number;
  readonly rootEnvId: number;
  readonly evalCapPromiseId: number;
  readonly evalCapResolveCellId: number;
  readonly isPreRootEval?: boolean;
  readonly postLibEvalState: FunctionValue | undefined;
  readonly postLibEvalMods: readonly RunModuleSubgraphModSnap[] | undefined;
  readonly loadedModMeta?: readonly RunModuleLoadedModMeta[];
  readonly nonPrefixChecks?: readonly RunModuleNonPrefixCheck[];
  readonly postEvalObjectSize: number;
  readonly postEvalEnvSize: number;
}

const MAX_PREFIX_MODULE_NODE_CACHE = 16;
const prefixModuleNodeCache = new Map<string, Map<number, Value>>();
const moduleNodeDefIndexCache = new WeakMap<
  NonNullable<ReturnType<typeof getStoredBody>>["stored"],
  Int32Array
>();

const getModuleNodeDefIndex = (
  stored: NonNullable<ReturnType<typeof getStoredBody>>["stored"],
): Int32Array => {
  let index = moduleNodeDefIndexCache.get(stored);
  if (index !== undefined) return index;
  index = new Int32Array(stored.code.texts.length);
  index.fill(-1);
  const defNodes = stored.definitionNodes;
  const codeNames = stored.code.names;
  for (let i = 0; i < defNodes.length; i++) {
    const tid = codeNames[defNodes[i]];
    if (index[tid] === -1) index[tid] = i;
  }
  moduleNodeDefIndexCache.set(stored, index);
  return index;
};

const getPrefixModuleNodeMap = (prefixKey: string): Map<number, Value> => {
  let map = prefixModuleNodeCache.get(prefixKey);
  if (map !== undefined) {
    prefixModuleNodeCache.delete(prefixKey);
    prefixModuleNodeCache.set(prefixKey, map);
    return map;
  }
  if (prefixModuleNodeCache.size >= MAX_PREFIX_MODULE_NODE_CACHE) {
    const oldest = prefixModuleNodeCache.keys().next().value;
    if (oldest !== undefined) prefixModuleNodeCache.delete(oldest);
  }
  map = new Map();
  prefixModuleNodeCache.set(prefixKey, map);
  return map;
};

const MAX_RUN_MODULE_SUBGRAPH_CACHE = 16;
const runModuleSubgraphCache = new Map<string, RunModuleSubgraphSnapshot>();

const VERIFIED_HOST_OPS = [
  "ProgramHostProcess@ProgramCode",
  "ProgramHostNavigator@ProgramCode",
  "ProgramHostDefaultStackTraceLimit@ProgramCode",
] as const;

const VERIFIED_HOST_OP_SET = new Set<string>(VERIFIED_HOST_OPS);

const getRunModuleHostSignature = (program: Program): string => {
  let sig = "";
  for (let i = 0; i < VERIFIED_HOST_OPS.length; i++) {
    const def = getTlaDefinition(program, VERIFIED_HOST_OPS[i]);
    if (def?.kind === "Operator") {
      const printed = printDefinition(def).replace(/\bUnits\d+\b/g, (u) => {
        const uDef = getTlaDefinition(program, `${u}@ProgramCode`);
        return uDef?.kind === "Operator" ? printDefinition(uDef).slice(u.length) : u;
      });
      sig += `${i}:${printed}\0`;
    }
  }
  return sig;
};

const getEnvRecordFromState = (state: FunctionValue, envId: number): Value => {
  const envs = getFieldOf(state, FIELDS.envs);
  const pages = getList(getFieldOf(envs, FIELDS.pages));
  const pageIdx = (envId - 1) >>> 8;
  const slot = (envId - 1) & 255;
  const page = pages[pageIdx];
  return isCanonicalPage(page) ? getPageRecord(page, slot) : getList(page)[slot];
};

const replaceRootModInState = (state: FunctionValue, rootModRec: Value): FunctionValue =>
  getFunction(
    updateFunction(state, ["modules"], 0, (modsVal) => {
      const list = getList(modsVal).slice();
      list[0] = rootModRec;
      return createTuple(list);
    }),
  );

const replaceEnvAndRootModInState = (
  state: FunctionValue,
  envId: number,
  envRec: Value,
  rootModRec: Value,
): FunctionValue => {
  const withEnv = updateFunction(state, ["envs"], 0, (envsVal) =>
    updateFunction(envsVal, ["pages"], 0, (pagesVal) => {
      const pages = getList(pagesVal).slice();
      const pageIdx = (envId - 1) >>> 8;
      const slot = (envId - 1) & 255;
      const page = pages[pageIdx];
      if (isCanonicalPage(page)) {
        pages[pageIdx] = writePageRecords(page, [slot], [envRec]);
      } else {
        const list = getList(page).slice();
        list[slot] = envRec;
        pages[pageIdx] = createTuple(list);
      }
      return createTuple(pages);
    }),
  );
  return replaceRootModInState(getFunction(withEnv), rootModRec);
};

const RM_JOBS_FIELD = createField("jobs");

const detachedCleanContainers = new WeakSet<object>();

const detachCrossRunValue = (
  value: Value,
  memo: Map<object, Value>,
  skipUnwrappedRows = false,
  onLazy?: () => void,
): Value => {
  if (typeof value !== "object" || value === null) return value;
  if (value instanceof TextUnits || isCanonicalPage(value)) return value;
  const unwrapped = unwrapHeapRow(value);
  if (unwrapped !== value) {
    if (skipUnwrappedRows) return unwrapped;
    const cached = memo.get(value);
    if (cached !== undefined) return cached;
    const detached = detachCrossRunValue(unwrapped, memo, false, onLazy);
    memo.set(value, detached);
    return detached;
  }
  if (value.kind === "LazyFunction") {
    onLazy?.();
    const finite = toFiniteFunction(value);
    return detachCrossRunValue(finite, memo, skipUnwrappedRows, onLazy);
  }
  if (value.kind === "Function") {
    if ("log" in value) return value;
    const domain = value.domain;
    const len = domain.length;
    if (len >= 4 && detachedCleanContainers.has(value)) return value;
    if (len >= 3) {
      const cached = memo.get(value);
      if (cached !== undefined) return cached;
    }
    const range = value.range;
    let newDomain: Value[] | undefined;
    let newRange: Value[] | undefined;
    for (let i = 0; i < len; i++) {
      const d = domain[i];
      if (typeof d === "object" && d !== null && !(d instanceof TextUnits)) {
        const dd = detachCrossRunValue(d, memo, skipUnwrappedRows, onLazy);
        if (dd !== d) {
          if (newDomain === undefined) newDomain = domain.slice();
          newDomain[i] = dd;
        }
      }
      const r = range[i];
      if (typeof r === "object" && r !== null && !(r instanceof TextUnits)) {
        const dr = detachCrossRunValue(r, memo, skipUnwrappedRows, onLazy);
        if (dr !== r) {
          if (newRange === undefined) newRange = range.slice();
          newRange[i] = dr;
        }
      }
    }
    if (newDomain === undefined && newRange === undefined) {
      if (len >= 4) detachedCleanContainers.add(value);
      if (len >= 3) memo.set(value, value);
      return value;
    }
    const cloned = createSortedFunction(newDomain ?? domain, newRange ?? range);
    cloned.writtenKeys = value.writtenKeys;
    cloned.functionClass = value.functionClass;
    cloned.shape = value.shape;
    cloned.flags = value.flags;
    if (len >= 4) detachedCleanContainers.add(cloned);
    if (len >= 3) memo.set(value, cloned);
    return cloned;
  }
  if (value.kind === "Set") {
    const elements = value.elements;
    const len = elements.length;
    if (len >= 4 && detachedCleanContainers.has(value)) return value;
    if (len >= 3) {
      const cached = memo.get(value);
      if (cached !== undefined) return cached;
    }
    let newElements: Value[] | undefined;
    for (let i = 0; i < len; i++) {
      const el = elements[i];
      if (typeof el === "object" && el !== null && !(el instanceof TextUnits)) {
        const de = detachCrossRunValue(el, memo, skipUnwrappedRows, onLazy);
        if (de !== el) {
          if (newElements === undefined) newElements = elements.slice();
          newElements[i] = de;
        }
      }
    }
    if (newElements === undefined) {
      if (len >= 4) detachedCleanContainers.add(value);
      if (len >= 3) memo.set(value, value);
      return value;
    }
    const cloned = createSet(newElements);
    if (len >= 4) detachedCleanContainers.add(cloned);
    if (len >= 3) memo.set(value, cloned);
    return cloned;
  }
  return value;
};

const detachModSnaps = (
  mods: readonly RunModuleSubgraphModSnap[],
  memo: Map<object, Value>,
  skipUnwrappedRows: boolean,
): readonly RunModuleSubgraphModSnap[] =>
  mods.map((m) => ({
    status: m.status,
    env: m.env,
    cycleRoot: m.cycleRoot,
    namespace: detachCrossRunValue(m.namespace, memo, skipUnwrappedRows),
    dfsAncestorIndex: m.dfsAncestorIndex,
  }));

const detachLoadedModMeta = (
  metas: readonly RunModuleLoadedModMeta[] | undefined,
  memo: Map<object, Value>,
  skipUnwrappedRows: boolean,
): readonly RunModuleLoadedModMeta[] | undefined => {
  if (metas === undefined) return undefined;
  return metas.map((meta) => {
    const localExportMap = new Map<string, Value>();
    for (const [k, v] of meta.localExportMap) {
      localExportMap.set(k, detachCrossRunValue(v, memo, skipUnwrappedRows));
    }
    const indirectExportMap = new Map<string, RunModuleLoadedIndirectExport>();
    for (const [k, v] of meta.indirectExportMap) {
      indirectExportMap.set(k, {
        request: detachCrossRunValue(v.request, memo, skipUnwrappedRows),
        isNamespace: v.isNamespace,
        isDeferred: v.isDeferred,
        isSource: v.isSource,
        importName: detachCrossRunValue(v.importName, memo, skipUnwrappedRows),
        importNameKey: v.importNameKey,
      });
    }
    return {
      m: meta.m,
      fileId: meta.fileId,
      localExports: detachCrossRunValue(meta.localExports, memo, skipUnwrappedRows),
      indirectExports: detachCrossRunValue(meta.indirectExports, memo, skipUnwrappedRows),
      starExports: detachCrossRunValue(meta.starExports, memo, skipUnwrappedRows),
      localExportMap,
      indirectExportMap,
      starRequests: meta.starRequests.map((r) => detachCrossRunValue(r, memo, skipUnwrappedRows)),
      loadedByReqKey: meta.loadedByReqKey,
      status: meta.status,
      env: meta.env,
      cycleRoot: meta.cycleRoot,
      namespace: detachCrossRunValue(meta.namespace, memo, skipUnwrappedRows),
      dfsAncestorIndex: meta.dfsAncestorIndex,
    };
  });
};

const saveRunModuleSubgraphSnapshot = (
  key: string,
  snap: RunModuleSubgraphSnapshot,
  extraKey?: string,
): RunModuleSubgraphSnapshot => {
  const memo = new Map<object, Value>();
  let entryHeapHadLazy = false;
  const markHeapLazy = () => {
    entryHeapHadLazy = true;
  };
  let detachedEntry = snap.entryState;
  {
    const domain = snap.entryState.domain;
    const range = snap.entryState.range;
    let newRange: Value[] | undefined;
    for (let i = 0; i < domain.length; i++) {
      const k = domain[i];
      const r = range[i];
      const onLazy = k === "objs" || k === "envs" ? markHeapLazy : undefined;
      const dr = detachCrossRunValue(r, memo, false, onLazy);
      if (dr !== r) {
        if (newRange === undefined) newRange = range.slice();
        newRange[i] = dr;
      }
    }
    if (newRange !== undefined) {
      const cloned = createSortedFunction(domain, newRange);
      cloned.writtenKeys = snap.entryState.writtenKeys;
      cloned.functionClass = snap.entryState.functionClass;
      cloned.shape = snap.entryState.shape;
      cloned.flags = snap.entryState.flags;
      detachedEntry = cloned;
    }
  }
  const skipRows = !entryHeapHadLazy;
  const detached: RunModuleSubgraphSnapshot = {
    ...snap,
    entryState: detachedEntry,
    postLibLinkState: getFunction(detachCrossRunValue(snap.postLibLinkState, memo, true)),
    postLibLinkMods: detachModSnaps(snap.postLibLinkMods, memo, true),
    postLibEvalState:
      snap.postLibEvalState !== undefined
        ? getFunction(detachCrossRunValue(snap.postLibEvalState, memo, true))
        : undefined,
    postLibEvalMods:
      snap.postLibEvalMods !== undefined
        ? detachModSnaps(snap.postLibEvalMods, memo, true)
        : undefined,
    loadedModMeta: detachLoadedModMeta(snap.loadedModMeta, memo, true),
  };
  void skipRows;
  const put = (k: string) => {
    if (runModuleSubgraphCache.has(k)) runModuleSubgraphCache.delete(k);
    else if (runModuleSubgraphCache.size >= MAX_RUN_MODULE_SUBGRAPH_CACHE) {
      const oldest = runModuleSubgraphCache.keys().next().value;
      if (oldest !== undefined) runModuleSubgraphCache.delete(oldest);
    }
    runModuleSubgraphCache.set(k, detached);
  };
  put(key);
  if (extraKey !== undefined && extraKey !== key) put(extraKey);
  return detached;
};

const getRunModuleSubgraphSnapshot = (key: string): RunModuleSubgraphSnapshot | undefined => {
  const hit = runModuleSubgraphCache.get(key);
  if (hit !== undefined) {
    runModuleSubgraphCache.delete(key);
    runModuleSubgraphCache.set(key, hit);
  }
  return hit;
};

export const createNativePorts = (program: Program): NativePorts => {
  const typedArrays = createTypedArrays();
  const ports = new Map<string, Port>();
  const natives: NativePorts = {
    program,
    ports,
    fragments: new Map(),
    templates: new Map(),
    calls: [],
    callKeys: [],
    bodies: [],
    bodyKeys: [],
    declarations: new Map(),
    declarationKeys: new Map(),
    suspending: new Map(),
    instantiations: [],
    instantiationKeys: [],
    iterations: [],
    iterationKeys: [],
  };
  const cachedProgramMeta = initProgramFragmentCache(natives);
  const define = <const Params extends readonly Rep[]>(
    name: string,
    params: Params,
    result: Rep,
    run: (...args: PortArgs<Params>) => Slot,
  ) => ports.set(name, { params, ret: result, run });
  const crossing = (name: string, reps: Rep[], args: Slot[]): Result =>
    crossResult(program, `${name}@ESRuntime`, reps, args);
  const crossingState = (name: string, reps: Rep[], args: Slot[]): typeof STATE =>
    crossState(program, `${name}@ESRuntime`, reps, args);
  const crossingRecord = (name: string, reps: Rep[], args: Slot[]) =>
    crossRecord(program, `${name}@ESRuntime`, reps, args);
  const pure = (name: string, args: NativeValue[]) =>
    callTla(program, `${name}@ESRuntime`, args.map(toTla));
  const emptyTuple = () => registers.constants.emptyTuple;
  const isUninitialized = (value: NativeValue) => value === EMPTY;

  const isStrictlyEqual = (left: NativeValue, right: NativeValue): boolean => {
    if (!isPlain(left) || !isPlain(right)) return pure("IsStrictlyEqual", [left, right]) === true;
    return left === right;
  };
  const isHtmlDdaId = (() => {
    const realms = getList(heap().getField(FIELDS.realms));
    const found = lookup(getFieldOf(realms[0], FIELDS.intrinsics), "IsHTMLDDA");
    return typeof found === "number" ? found : -1;
  })();
  const toBoolean = (value: NativeValue): boolean => {
    switch (typeof value) {
      case "undefined":
        return false;
      case "boolean":
        return value;
      case "number":
        return value !== 0 && !Number.isNaN(value);
      case "string":
        return value.length > 0;
      default:
    }
    if (value === null) return false;
    if (value instanceof NObj) return value.id !== isHtmlDdaId;
    if (value instanceof NSym) return true;
    return pure("ToBooleanValue", [value]) === true;
  };
  define("IsObject", ["n"], "raw", (value: NativeValue) => value instanceof NObj);
  define("IsNullish", ["n"], "raw", (value: NativeValue) => value === undefined || value === null);
  define("IsSymbol", ["n"], "raw", (value: NativeValue) => value instanceof NSym);
  define(
    "IsPropertyKey",
    ["n"],
    "raw",
    (value: NativeValue) => typeof value === "string" || value instanceof NSym,
  );
  define("ToBooleanValue", ["n"], "raw", toBoolean);
  define("IsStrictlyEqual", ["n", "n"], "raw", isStrictlyEqual);
  define("Bool", ["raw"], "n", (value: Value) => value === true);
  define("IntV", ["raw"], "n", (value: Value) => getNumber(value));
  define("WithLex", ["n", "raw"], "n", (context: NativeValue, environment: Value) =>
    context instanceof NCtx && typeof environment === "number"
      ? new NCtx(environment, context.var, context.priv, context.func, context.gen)
      : fromTla(callTla(program, "WithLex@ESRuntime", [toTla(context), environment])),
  );
  define("Num", ["raw"], "n", (value: Value) => numberFromTla(value));
  define(
    "Reference",
    ["n", "n", "raw", "n"],
    "n",
    (base: NativeValue, name: NativeValue, strict: Value, thisValue: NativeValue) =>
      new NRef(base, name, strict === true, thisValue),
  );
  define("EnvBase", ["raw"], "n", (environment: Value) => new NEnvBase(getNumber(environment)));
  const isPropertyReference = (reference: NRef) =>
    !(reference.base instanceof NEnvBase) &&
    !(reference.base instanceof NLocalBase) &&
    reference.base !== UNRESOLVABLE;
  define("IsPropertyReference", ["n"], "raw", (reference: NativeValue) =>
    isPropertyReference(toRef(reference)),
  );
  define(
    "IsUnresolvableReference",
    ["n"],
    "raw",
    (reference: NativeValue) => toRef(reference).base === UNRESOLVABLE,
  );
  const getThisValue = (reference: NRef) =>
    reference.this === EMPTY ? reference.base : reference.this;
  define("GetThisValue", ["n"], "n", (reference: NativeValue) => getThisValue(toRef(reference)));

  const toCtx = (value: NativeValue) => {
    if (!(value instanceof NCtx)) throw new TlaStepEngineFallback("a context that isn't one");
    return value;
  };
  const toRef = (value: NativeValue) => {
    if (!(value instanceof NRef)) throw new TlaStepEngineFallback("a reference that isn't one");
    return value;
  };
  const getId = (value: NativeValue) => {
    if (!(value instanceof NObj)) throw new TlaStepEngineFallback("an object that isn't one");
    return value.id;
  };
  const isCallable = (value: NativeValue) => {
    if (!(value instanceof NObj)) return false;
    const objectClass = heap().getClass(value.id);
    if (!CALLABLE.has(objectClass)) return false;
    return objectClass !== "proxy" || getField(heap().getSlots(value.id), FIELDS.callable) === true;
  };
  define("IsCallable", ["state", "n"], "raw", (_state: unknown, value: NativeValue) =>
    isCallable(value),
  );
  const hasString = (set: Value, text: string | undefined) => {
    if (typeof set !== "object" || set.kind !== "Set") {
      throw new TlaStepEngineFallback("a type term's set that isn't listed");
    }
    for (let index = 0; index < set.elements.length; index++) {
      if (getString(set.elements[index]) === text) return true;
    }
    return false;
  };
  const getChainValue = (start: NObj, key: NKey): NativeValue => {
    for (let current = start; ;) {
      if (heap().getClass(current.id) === "proxy") return EMPTY;
      const descriptor = heap().getOwn(current.id, key);
      if (descriptor !== undefined) return isData(descriptor) ? descriptor.value : EMPTY;
      const proto = heap().getProto(current.id);
      if (!(proto instanceof NObj)) return undefined;
      current = proto;
    }
  };
  const getTypePair = (walk: TypeWalk, value: NObj, id: number) => {
    const key = value.id * walk.types.length + id - 1;
    const known = walk.pairs.get(key);
    if (known !== undefined) return known;
    const pair = {
      value,
      term: walk.types[id - 1],
      isWrong: false,
      isPending: true,
      isSeen: false,
      users: [],
    };
    walk.pairs.set(key, pair);
    walk.pending.push(pair);
    return pair;
  };
  const isAt = (
    value: NObj,
    key: NKey,
    term: Value,
    walk: TypeWalk | undefined,
    user: TypePair | undefined,
  ) => {
    const found = getChainValue(value, key);
    return found === EMPTY || isOfTerm(found, term, walk, user);
  };
  const getArrayLength = (value: NObj) => {
    if (heap().getClass(value.id) !== "array") return -1;
    const length = getChainValue(value, "length");
    if (typeof length !== "number")
      throw new TlaStepEngineFallback("an array length of another rep");
    return length;
  };
  const isOfTerm = (
    value: NativeValue,
    term: Value,
    walk: TypeWalk | undefined,
    user: TypePair | undefined,
  ): boolean => {
    const kind = getString(getFieldOf(term, FIELDS.kind));
    if (kind === "any") return true;
    if (kind === "kind") {
      return hasString(
        getFieldOf(term, FIELDS.kinds),
        value instanceof NObj ? (isCallable(value) ? "function" : "object") : getType(value),
      );
    }
    if (kind === "literal") return isStrictlyEqual(value, fromTla(getFieldOf(term, FIELDS.value)));
    if (kind === "ref") {
      if (walk === undefined || user === undefined) {
        throw new TlaStepEngineFallback("a type term's reference outside its table");
      }
      const id = getNumber(getFieldOf(term, FIELDS.id));
      if (!(value instanceof NObj)) return isOfTerm(value, walk.types[id - 1], walk, user);
      const pair = getTypePair(walk, value, id);
      if (pair.isWrong) return false;
      pair.users.push(user);
      return true;
    }
    if (kind === "union" || kind === "all") {
      const types = getList(getFieldOf(term, FIELDS.types));
      const isUnion = kind === "union";
      for (let index = 0; index < types.length; index++) {
        if (isOfTerm(value, types[index], walk, user) === isUnion) return isUnion;
      }
      return !isUnion;
    }
    if (!(value instanceof NObj)) {
      return kind === "object" && hasString(getFieldOf(term, FIELDS.primitives), getType(value));
    }
    if (heap().getClass(value.id) === "proxy") return true;
    if (kind === "array") {
      const length = getArrayLength(value);
      const element = getFieldOf(term, FIELDS.element);
      if (length < 0) return false;
      for (let index = 0; index < length; index++) {
        if (!isAt(value, String(index), element, walk, user)) return false;
      }
      return true;
    }
    if (kind === "tuple") {
      const types = getList(getFieldOf(term, FIELDS.types));
      if (getArrayLength(value) !== types.length) return false;
      for (let index = 0; index < types.length; index++) {
        if (!isAt(value, String(index), types[index], walk, user)) return false;
      }
      return true;
    }
    const keys = getList(getFieldOf(term, FIELDS.keys));
    const types = getList(getFieldOf(term, FIELDS.types));
    for (let index = 0; index < keys.length; index++) {
      const key = fromTla(keys[index]);
      if (typeof key !== "string")
        throw new TlaStepEngineFallback("a type term's key of another rep");
      if (!isAt(value, key, types[index], walk, user)) return false;
    }
    return true;
  };
  const settleTypes = (walk: TypeWalk) => {
    for (let pair = walk.pending.pop(); pair !== undefined; pair = walk.pending.pop()) {
      pair.isPending = false;
      if (pair.isWrong || isOfTerm(pair.value, pair.term, walk, pair)) continue;
      pair.isWrong = true;
      for (const user of pair.users) {
        if (user.isWrong || user.isPending) continue;
        user.isPending = true;
        walk.pending.push(user);
      }
    }
  };
  const createTypeWalk = (value: NativeValue, term: Value) => {
    const isTable = getString(getFieldOf(term, FIELDS.kind)) === "table";
    const root: TypePair = {
      value,
      term: isTable ? getFieldOf(term, FIELDS.type) : term,
      isWrong: false,
      isPending: true,
      isSeen: false,
      users: [],
    };
    const walk: TypeWalk = {
      types: isTable ? getList(getFieldOf(term, FIELDS.types)) : [],
      pairs: new Map(),
      pending: [root],
    };
    return { root, walk };
  };
  const isOfType = (value: NativeValue, term: Value): boolean => {
    if (getString(getFieldOf(term, FIELDS.kind)) !== "table") {
      return isOfTerm(value, term, undefined, undefined);
    }
    const checked = createTypeWalk(value, term);
    settleTypes(checked.walk);
    return !checked.root.isWrong;
  };
  const getReturnedText = (value: NativeValue): Value =>
    value instanceof NObj
      ? heap().getClass(value.id) === "array"
        ? "an array"
        : isCallable(value)
          ? "a function"
          : "an object"
      : callTla(program, "ReturnedText@ProgramCode", [emptyTuple(), toTla(value)]);
  const getStrayText = (value: NativeValue, term: Value, outerPath: Value): string => {
    const checked = createTypeWalk(value, term);
    const walk = checked.walk;
    const types = walk.types;
    const isHeld = (part: NativeValue, partTerm: Value) => {
      for (;;) {
        settleTypes(walk);
        const isInside = isOfTerm(part, partTerm, walk, checked.root);
        if (walk.pending.length === 0) return isInside;
      }
    };
    const isStray = (part: NObj, key: NKey, partTerm: Value) => {
      const found = getChainValue(part, key);
      return found !== EMPTY && !isHeld(found, partTerm);
    };
    const getKey = (key: Value): NKey => {
      const native = fromTla(key);
      if (!isKey(native)) throw new TlaStepEngineFallback("a type term's key of another rep");
      return native;
    };
    const isNear = (part: NObj, partTerm: Value) => {
      const written =
        getString(getFieldOf(partTerm, FIELDS.kind)) === "ref"
          ? types[getNumber(getFieldOf(partTerm, FIELDS.id)) - 1]
          : partTerm;
      const kind = getString(getFieldOf(written, FIELDS.kind));
      if (kind !== "object") return kind === "all" || kind === "array" || kind === "tuple";
      const keyTypes = getList(getFieldOf(written, FIELDS.types));
      return !getList(getFieldOf(written, FIELDS.keys)).some(
        (key, index) =>
          getString(getFieldOf(keyTypes[index], FIELDS.kind)) === "literal" &&
          isStray(part, getKey(key), keyTypes[index]),
      );
    };
    const getInnerParts = (part: StrayPart, inner: NObj, kind: string): StrayPart[] => {
      const parts: StrayPart[] = [];
      const addPart = (key: NKey, innerTerm: Value) => {
        if (!isStray(inner, key, innerTerm)) return;
        parts.push({
          value: getChainValue(inner, key),
          term: innerTerm,
          path: { outer: part.path, key },
        });
      };
      if (kind === "array") {
        const element = getFieldOf(part.term, FIELDS.element);
        const length = getArrayLength(inner);
        for (let index = 0; index < length; index++) addPart(String(index), element);
        return parts;
      }
      const innerTerms = getList(getFieldOf(part.term, FIELDS.types));
      if (kind === "tuple") {
        if (getArrayLength(inner) !== innerTerms.length) return parts;
        for (let index = 0; index < innerTerms.length; index++) {
          addPart(String(index), innerTerms[index]);
        }
        return parts;
      }
      const keys = getList(getFieldOf(part.term, FIELDS.keys));
      for (let index = 0; index < keys.length; index++) {
        addPart(getKey(keys[index]), innerTerms[index]);
      }
      return parts;
    };
    const getStrayParts = (part: StrayPart): StrayPart[] => {
      const kind = getString(getFieldOf(part.term, FIELDS.kind));
      if (kind === "ref") {
        const id = getNumber(getFieldOf(part.term, FIELDS.id));
        if (part.value instanceof NObj) getTypePair(walk, part.value, id).isSeen = true;
        return [{ value: part.value, term: types[id - 1], path: part.path }];
      }
      const isUnion = kind === "union";
      if (isUnion || kind === "all") {
        const inner = part.value;
        if (isUnion && !(inner instanceof NObj)) return [];
        const found = getList(getFieldOf(part.term, FIELDS.types)).filter((innerTerm) =>
          isUnion ? inner instanceof NObj && isNear(inner, innerTerm) : !isHeld(inner, innerTerm),
        );
        if (isUnion && found.length !== 1) return [];
        return found.map((innerTerm) => ({ value: inner, term: innerTerm, path: part.path }));
      }
      return part.value instanceof NObj &&
        (kind === "array" || kind === "tuple" || kind === "object")
        ? getInnerParts(part, part.value, kind)
        : [];
    };
    const isSeen = (part: StrayPart) =>
      part.value instanceof NObj &&
      getString(getFieldOf(part.term, FIELDS.kind)) === "ref" &&
      getTypePair(walk, part.value, getNumber(getFieldOf(part.term, FIELDS.id))).isSeen;
    let last: StrayPart = { value, term: checked.root.term, path: undefined };
    const todo = [last];
    for (let part = todo.pop(); part !== undefined; part = todo.pop()) {
      if (isSeen(part)) continue;
      last = part;
      const parts = getStrayParts(part);
      if (parts.length === 0) break;
      for (let index = parts.length - 1; index >= 0; index--) todo.push(parts[index]);
    }
    const keys: NKey[] = [];
    for (let path = last.path; path !== undefined; path = path.outer) keys.push(path.key);
    let written = getString(outerPath);
    for (let index = keys.length - 1; index >= 0; index--) {
      const name = getString(callTla(program, "PathWith@ProgramCode", ["", toTla(keys[index])]));
      written += written === "" || name.startsWith("[") ? name : `.${name}`;
    }
    return written === "" ? "" : ` whose ${written} is ${getString(getReturnedText(last.value))}`;
  };
  define(
    "IsOfType",
    ["state", "n", "raw"],
    "raw",
    (_state: unknown, value: NativeValue, term: Value) => isOfType(value, term),
  );
  define("ReturnedText", ["state", "n"], "raw", (_state: unknown, value: NativeValue) =>
    getReturnedText(value),
  );
  define(
    "StrayText",
    ["state", "n", "raw", "raw"],
    "raw",
    (_state: unknown, value: NativeValue, term: Value, outerPath: Value) =>
      getStrayText(value, term, outerPath),
  );
  const isKey = (key: NativeValue): key is NKey => typeof key === "string" || key instanceof NSym;
  const toKey = (name: NativeValue): NKey | undefined =>
    isKey(name) ? name : typeof name === "number" ? String(name) : undefined;
  const getVFromResolved = (h: NativeHeap, key: NKey, receiver: NativeValue): Result => {
    for (let current = h.resolvedObj!; ;) {
      const objectClass =
        h.objectValidEpoch[current.id] === h.objectEpoch
          ? h.objectClass[current.id]!
          : h.getClass(current.id);
      if (objectClass === "namespace" && typeof key === "string") {
        const value = getExportFast(h, current.id, key);
        if (value !== NONE) return value;
      }
      if (objectClass === "typedArray" && typeof key === "string" && INDEX_KEY.test(key)) {
        const element = typedArrays.read(current.id, Number(key));
        if (element !== undefined) return element;
      }
      if (objectClass === "proxy") {
        const proxySlots = heap().getSlots(current.id);
        const handler = fromTla(getFieldOf(proxySlots, FIELDS.handler));
        const target = fromTla(getFieldOf(proxySlots, FIELDS.target));
        if (handler instanceof NObj && target instanceof NObj) {
          const handlerClass = heap().getClass(handler.id);
          const targetClass = heap().getClass(target.id);
          if (
            typeof key === "string" &&
            handlerClass === "ordinary" &&
            targetClass === "ordinary"
          ) {
            const trap = heap().getOwn(handler.id, "get");
            if (
              trap !== undefined &&
              isData(trap) &&
              trap.value instanceof NObj &&
              heap().getClass(trap.value.id) === "builtin" &&
              valuesEqual(
                getFieldOf(heap().getSlots(trap.value.id), FIELDS.id),
                TEXT_ENCODER_GET,
              ) &&
              heap().getOwn(target.id, key) === undefined
            ) {
              if (key === "encode")
                return fromTla(getFieldOf(heap().getSlots(trap.value.id), FIELDS.data));
              if (key === "encoding") return "utf-8";
            }
          }
          if (!OWN_EXOTIC.has(targetClass) && targetClass !== "error") {
            const trap = getChainData(handler, "get");
            if (trap === undefined || trap === null) {
              current = target;
              continue;
            }
            if (
              trap !== NONE &&
              isCallable(trap) &&
              (current !== receiver ||
                (trap instanceof NObj &&
                  heap().getClass(trap.id) === "builtin" &&
                  getList(getFieldOf(heap().getSlots(trap.id), FIELDS.id))[0] === "Module"))
            ) {
              const result = callFunction(trap, handler, [target, key, receiver]);
              if (result === ABRUPT) return ABRUPT;
              const targetDesc = heap().getOwn(target.id, key);
              if (
                targetDesc !== undefined &&
                targetDesc.configurable === false &&
                ((isData(targetDesc) &&
                  targetDesc.writable === false &&
                  !isSameNative(result, targetDesc.value)) ||
                  (!isData(targetDesc) &&
                    (targetDesc.get === undefined || targetDesc.get === ABSENT) &&
                    result !== undefined))
              ) {
                return crossing("ThrowTypeError", ["state"], [STATE]);
              }
              return result;
            }
          }
        }
      }
      const isExotic =
        objectClass === "typedArray"
          ? key !== "length"
          : objectClass !== "string" && GET_EXOTIC.has(objectClass);
      const hasHostMessage =
        objectClass === "error" &&
        key === "message" &&
        getField(heap().getSlots(current.id), FIELDS.hostMessage) !== undefined;
      if (isExotic || hasHostMessage) {
        return crossing("GetV", ["state", "n", "n", "n"], [STATE, current, key, receiver]);
      }
      const descriptor =
        heap().getOwn(current.id, key) ??
        (objectClass === "string" ? getStringIndex(current.id, key) : undefined);
      if (descriptor === undefined) {
        const proto = heap().getProto(current.id);
        if (!(proto instanceof NObj)) return undefined;
        current = proto;
        continue;
      }
      if (isData(descriptor)) return descriptor.value;
      if (descriptor.get === undefined || descriptor.get === ABSENT) return undefined;
      return callFunction(descriptor.get, receiver, []);
    }
  };
  const getV = (start: NObj, key: NativeValue, receiver: NativeValue): Result => {
    if (!isKey(key)) {
      return crossing("GetV", ["state", "n", "n", "n"], [STATE, start, key, receiver]);
    }
    const h = registers.nativeHeap;
    const found = h.findOrdinaryProperty(start, key);
    if (found !== undefined) {
      if (found.value !== ABSENT || found.writable !== ABSENT) return found.value;
      if (found.get === undefined || found.get === ABSENT) return undefined;
      return callFunction(found.get, receiver, []);
    }
    if (h.resolvedObj === undefined) return undefined;
    return getVFromResolved(h, key, receiver);
  };
  const getStringIndex = (id: number, key: NKey) => {
    if (typeof key !== "string" || !INDEX_KEY.test(key)) return undefined;
    const units = getList(getFieldOf(heap().getSlots(id), FIELDS.data));
    const index = Number(key);
    return index < units.length
      ? dataDesc(String.fromCharCode(getNumber(units[index])), false, true, false)
      : undefined;
  };
  const getPrimitive = (value: NativeValue, key: NativeValue, receiver: NativeValue): Result => {
    if (typeof value === "string") {
      if (key === "length") return value.length;
      if (typeof key === "string" && INDEX_KEY.test(key) && Number(key) < value.length) {
        return value[Number(key)];
      }
    }
    const prototype =
      typeof value === "string"
        ? "StringPrototype"
        : typeof value === "number"
          ? "NumberPrototype"
          : typeof value === "boolean"
            ? "BooleanPrototype"
            : "SymbolPrototype";
    return getV(intrinsic(prototype), key, receiver);
  };
  const get = (target: NativeValue, key: NativeValue): Result =>
    target instanceof NObj
      ? checkFetched(getV(target, key, target))
      : crossing("Get", ["state", "n", "n"], [STATE, target, key]);
  define(
    "Get",
    ["state", "n", "n"],
    "result",
    (_state: unknown, target: NativeValue, key: NativeValue) => get(target, key),
  );
  define("IteratorValue", ["state", "n"], "result", (_state: unknown, result: NativeValue) =>
    result instanceof NObj
      ? getV(result, "value", result)
      : crossing("IteratorValue", ["state", "n"], [STATE, result]),
  );
  define(
    "GetValueProperty",
    ["state", "n", "n"],
    "result",
    (_state: unknown, value: NativeValue, key: NativeValue) =>
      value instanceof NObj
        ? checkFetched(getV(value, key, value))
        : isWrapped(value) && isKey(key)
          ? checkFetched(getPrimitive(value, key, value))
          : crossing("GetValueProperty", ["state", "n", "n"], [STATE, value, key]),
  );
  define(
    "RequireObjectCoercible",
    ["state", "n"],
    "result",
    (_state: unknown, value: NativeValue) =>
      value === undefined || value === null
        ? crossing("RequireObjectCoercible", ["state", "n"], [STATE, value])
        : value,
  );
  const hasFunctionDefined = getTlaDefinition(program, "FunctionDefined@ESRuntime") !== undefined;
  const markNameLookup = (
    h: NativeHeap,
    target: NativeValue,
    mode: "slow" | "unknown" | "prototype",
  ) => {
    if (!(target instanceof NObj)) return;
    const tid = target.id;
    if (h.getClass(tid) !== "function") return;
    const slots = h.getSlots(tid);
    const curVal = getField(slots, FIELD_NAME_LOOKUP);
    const cur = curVal === undefined ? "fast" : curVal;
    if (cur === "prototype" || (mode === "unknown" && cur === "slow")) return;
    h.setSlots(tid, combineFunctions(createRecord([["nameLookup", mode]]), getFunction(slots)));
  };
  const defineOwn = (id: number, key: NKey, descriptor: NDesc): Result | undefined => {
    const current = heap().getOwn(id, key);
    if (current === undefined) {
      if (!heap().isExtensible(id)) {
        heap().writeObject(id);
        return false;
      }
      const isAccessor = descriptor.get !== ABSENT || descriptor.set !== ABSENT;
      heap().putOwn(
        id,
        key,
        isAccessor
          ? new NDesc(
              ABSENT,
              ABSENT,
              descriptor.get === ABSENT ? undefined : descriptor.get,
              descriptor.set === ABSENT ? undefined : descriptor.set,
              descriptor.enumerable === true,
              descriptor.configurable === true,
            )
          : dataDesc(
              descriptor.value === ABSENT ? undefined : descriptor.value,
              descriptor.writable === true,
              descriptor.enumerable === true,
              descriptor.configurable === true,
            ),
      );
      return true;
    }
    if (
      isBuiltinGetter(current, MODULE_HOST_STOP_ID) ||
      !isPlain(descriptor.value) ||
      !isPlain(descriptor.get) ||
      !isPlain(descriptor.set) ||
      !isPlain(current.value) ||
      !isPlain(current.get) ||
      !isPlain(current.set)
    ) {
      return undefined;
    }
    const isAccessor = descriptor.get !== ABSENT || descriptor.set !== ABSENT;
    const isGeneric = !isAccessor && !isData(descriptor);
    const isCurrentAccessor = !isData(current);
    const h = heap();
    h.writeObject(id);
    if (isGeneric && descriptor.enumerable === ABSENT && descriptor.configurable === ABSENT) {
      return true;
    }
    if (
      current.configurable === false &&
      (descriptor.configurable === true ||
        (descriptor.enumerable !== ABSENT && descriptor.enumerable !== current.enumerable) ||
        (!isGeneric && isAccessor !== isCurrentAccessor) ||
        (isCurrentAccessor &&
          ((descriptor.get !== ABSENT && !Object.is(descriptor.get, current.get)) ||
            (descriptor.set !== ABSENT && !Object.is(descriptor.set, current.set)))) ||
        (!isCurrentAccessor &&
          current.writable === false &&
          (descriptor.writable === true ||
            (descriptor.value !== ABSENT && !Object.is(descriptor.value, current.value)))))
    ) {
      return false;
    }
    const base =
      !isCurrentAccessor && isAccessor
        ? new NDesc(
            ABSENT,
            ABSENT,
            undefined,
            undefined,
            current.enumerable === true,
            current.configurable === true,
          )
        : isCurrentAccessor && isData(descriptor)
          ? dataDesc(undefined, false, current.enumerable === true, current.configurable === true)
          : current;
    const pick = (field: NativeValue, fallback: NativeValue) =>
      field === ABSENT ? fallback : field;
    h.putOwn(
      id,
      key,
      new NDesc(
        pick(descriptor.value, base.value),
        pick(descriptor.writable, base.writable),
        pick(descriptor.get, base.get),
        pick(descriptor.set, base.set),
        pick(descriptor.enumerable, base.enumerable),
        pick(descriptor.configurable, base.configurable),
      ),
    );
    if (hasFunctionDefined && h.getClass(id) === "function") {
      const isAttrChange =
        (descriptor.enumerable !== ABSENT && descriptor.enumerable !== current.enumerable) ||
        (descriptor.configurable !== ABSENT && descriptor.configurable !== current.configurable) ||
        (descriptor.writable !== ABSENT && descriptor.writable !== current.writable) ||
        (descriptor.get !== ABSENT &&
          (current.get === ABSENT || !Object.is(descriptor.get, current.get))) ||
        (descriptor.set !== ABSENT &&
          (current.set === ABSENT || !Object.is(descriptor.set, current.set)));
      if (descriptor.value !== ABSENT || isAttrChange) {
        if (key === "name" || key === "length") {
          markNameLookup(h, h.getRef(id), "slow");
        } else if (key === "prototype" && !isCurrentAccessor) {
          if (isAttrChange) markNameLookup(h, h.getRef(id), "unknown");
          const protoVal = descriptor.value === ABSENT ? current.value : descriptor.value;
          markNameLookup(h, protoVal, "prototype");
        } else if (isCurrentAccessor || isAccessor) {
          markNameLookup(h, h.getRef(id), "unknown");
        }
      }
    }
    return true;
  };
  const mayPassElementsLimit = (id: number, added: number) =>
    100 * heap().getMostBuckets(id) + added > SPARSE_ELEMENTS_MOST;
  const canAppendDirectly = (id: number, length: number, added: number) => {
    const nativeHeap = heap();
    const total = length + added;
    if (nativeHeap.isRandomKeyed[id] || !nativeHeap.isExtensible(id) || total > 0xfffffffe)
      return false;
    if (total > MAXIMUM_ARRAY_LENGTH && mayPassElementsLimit(id, added)) return false;
    const arrayPrototypeId = nativeHeap.getArrayPrototypeId();
    const objectPrototypeId = nativeHeap.getObjectPrototypeId();
    if (arrayPrototypeId < 0 || objectPrototypeId < 0) return false;
    const proto = nativeHeap.getProto(id);
    if (!(proto instanceof NObj) || proto.id !== arrayPrototypeId) return false;
    const parent = nativeHeap.getProto(arrayPrototypeId);
    if (!(parent instanceof NObj) || parent.id !== objectPrototypeId) return false;
    for (let index = length; index < total; index++) {
      const key = String(index);
      if (
        nativeHeap.getOwn(arrayPrototypeId, key) !== undefined ||
        nativeHeap.getOwn(objectPrototypeId, key) !== undefined
      ) {
        return false;
      }
    }
    return true;
  };
  const defineIndex = (id: number, key: string, descriptor: NDesc): Result | undefined => {
    const length = heap().getOwn(id, "length");
    if (length === undefined || typeof length.value !== "number") return undefined;
    const index = Number(key);
    if (
      (index >= MAXIMUM_ARRAY_LENGTH || length.value > MAXIMUM_ARRAY_LENGTH) &&
      mayPassElementsLimit(id, 1)
    ) {
      return undefined;
    }
    if (index >= length.value && length.writable === false) return false;
    const defined = defineOwn(id, key, descriptor);
    if (defined === undefined || defined === false) return defined;
    if (index >= length.value) {
      heap().putOwn(
        id,
        "length",
        new NDesc(
          index + 1,
          length.writable,
          length.get,
          length.set,
          length.enumerable,
          length.configurable,
        ),
      );
    }
    return true;
  };
  const dropIndex = (id: number, index: number) => {
    const key = String(index);
    const found = heap().getOwn(id, key);
    if (found === undefined) return true;
    if (found.configurable === false) return false;
    heap().dropOwn(id, key);
    return true;
  };
  const setArrayLength = (id: number, descriptor: NDesc): Result | undefined => {
    const value = descriptor.value;
    if (value === ABSENT) return defineOwn(id, "length", descriptor);
    if (typeof value !== "number" || value >>> 0 !== value) return undefined;
    const length = value >>> 0;
    if (length > MAXIMUM_ARRAY_LENGTH && mayPassElementsLimit(id, 0)) return undefined;
    const old = heap().getOwn(id, "length");
    if (old === undefined || typeof old.value !== "number") return undefined;
    const updated = new NDesc(
      length,
      descriptor.writable,
      descriptor.get,
      descriptor.set,
      descriptor.enumerable,
      descriptor.configurable,
    );
    if (length >= old.value) return defineOwn(id, "length", updated);
    if (old.writable === false) return false;
    const isWritable = descriptor.writable !== false;
    const defined = defineOwn(
      id,
      "length",
      isWritable
        ? updated
        : new NDesc(
            length,
            true,
            updated.get,
            updated.set,
            updated.enumerable,
            updated.configurable,
          ),
    );
    if (defined !== true) return defined;
    let end = length;
    if (old.value - length <= SCANNED_INDICES) {
      for (let index = old.value - 1; index >= length; index--) {
        if (!dropIndex(id, index)) {
          end = index + 1;
          break;
        }
      }
    } else {
      const indices = heap()
        .getIndexKeys(id)
        .map(Number)
        .filter((index) => index >= length)
        .sort((left, right) => right - left);
      for (const index of indices) {
        if (!dropIndex(id, index)) {
          end = index + 1;
          break;
        }
      }
    }
    heap().putOwn(
      id,
      "length",
      dataDesc(end, isWritable, old.enumerable === true, old.configurable === true),
    );
    return end === length;
  };
  const defineOwnProperty = (target: NativeValue, key: NativeValue, descriptor: NDesc): Result => {
    const id = getId(target);
    if (heap().getClass(id) === "array" && key === "length") {
      return (
        setArrayLength(id, descriptor) ??
        crossing("DefineOwnProperty", ["state", "n", "n", "n"], [STATE, target, key, descriptor])
      );
    }
    if (heap().getClass(id) === "array" && typeof key === "string" && getBucket(key) >= 0) {
      return (
        defineIndex(id, key, descriptor) ??
        crossing("DefineOwnProperty", ["state", "n", "n", "n"], [STATE, target, key, descriptor])
      );
    }
    const objectClass = heap().getClass(id);
    const isOrdinary =
      !DEFINE_EXOTIC.has(objectClass) || (objectClass === "array" && key !== "length");
    return (
      (!isOrdinary || !isKey(key) ? undefined : defineOwn(id, key, descriptor)) ??
      crossing("DefineOwnProperty", ["state", "n", "n", "n"], [STATE, target, key, descriptor])
    );
  };
  const createDataProperty = (target: NativeValue, key: NativeValue, value: NativeValue) =>
    defineOwnProperty(target, key, dataDesc(value, true, true, true));
  const createDataPropertyOrThrow = (
    target: NativeValue,
    key: NativeValue,
    value: NativeValue,
  ): Result => {
    const result = createDataProperty(target, key, value);
    if (result === ABRUPT) return ABRUPT;
    if (result === false) return crossing("ThrowTypeError", ["state"], [STATE]);
    return true;
  };
  define(
    "CreateDataProperty",
    ["state", "n", "n", "n"],
    "result",
    (_state: unknown, target: NativeValue, key: NativeValue, value: NativeValue) =>
      createDataProperty(target, key, value),
  );
  define(
    "CreateDataPropertyOrThrow",
    ["state", "n", "n", "n"],
    "result",
    (_state: unknown, target: NativeValue, key: NativeValue, value: NativeValue) =>
      createDataPropertyOrThrow(target, key, value),
  );
  const getOwnNamedData = (id: number, key: NativeValue, exotic: Set<string>) => {
    if (typeof key !== "string") return undefined;
    const h = heap();
    if (h.objectValidEpoch[id] !== h.objectEpoch) h.checkObjectSlow(id);
    if (h.objectIsExotic[id] !== 0) return undefined;
    if (exotic === SET_CLASSES && h.objectClass[id] === "array") return undefined;
    const descriptor = h.getOwnUnchecked(id, key);
    return descriptor !== undefined && isData(descriptor) ? descriptor : undefined;
  };
  const SET_CLASSES = new Set([...GET_EXOTIC, "array"]);
  define(
    "PropertyValue",
    ["state", "n", "n", "raw"],
    "result",
    (_state: unknown, value: NativeValue, key: NativeValue, position: Value) => {
      if (value instanceof NObj && (typeof key === "string" || key instanceof NSym)) {
        const h = registers.nativeHeap;
        const found = h.findOrdinaryProperty(value, key);
        if (found !== undefined) {
          if (found.value !== ABSENT || found.writable !== ABSENT) return found.value;
          if (found.get === undefined || found.get === ABSENT) return undefined;
          return callFunction(found.get, value, []);
        }
        if (h.resolvedObj === undefined) return undefined;
        if (h.resolvedObjClass === "namespace" && typeof key === "string") {
          const val = getExportFast(h, h.resolvedObj.id, key);
          return val !== NONE
            ? val
            : crossing("GetV", ["state", "n", "n", "n"], [STATE, h.resolvedObj, key, value]);
        }
        return getVFromResolved(h, key, value);
      }
      if (isWrapped(value) && isKey(key)) return getPrimitive(value, key, value);
      return crossing("PropertyValue", ["state", "n", "n", "raw"], [STATE, value, key, position]);
    },
  );
  define("ToObject", ["state", "n"], "result", (_state: unknown, value: NativeValue) =>
    value instanceof NObj ? value : crossing("ToObject", ["state", "n"], [STATE, value]),
  );
  define("OrdinaryObjectCreate", ["state", "n"], "result", (_state: unknown, proto: NativeValue) =>
    heap().getRef(heap().allocObject(proto, "ordinary", registers.constants.makeNone([true]))),
  );
  define(
    "ArrayCreate",
    ["state", "raw", "n"],
    "result",
    (_state: unknown, length: Value, proto: NativeValue) => {
      const id = heap().allocObject(proto, "array", registers.constants.makeNone([true]));
      heap().putOwn(id, "length", dataDesc(getNumber(length), true, false, false));
      return heap().getRef(id);
    },
  );

  const isDeclarative = (id: number) => DECLARATIVE_KINDS.has(heap().getKind(id));
  const getImportedBinding = (binding: NBinding): NativeValue | typeof NONE => {
    const h = registers.nativeHeap;
    let cur = binding;
    for (;;) {
      const environment = h.getModuleEnvId(cur.importMod);
      if (environment === 0) return NONE;
      if (h.kind[environment] !== "module" && h.getKind(environment) !== "module") return NONE;
      const found = h.getBinding(environment, cur.importName!);
      if (found === undefined) return NONE;
      if (found.importMod >= 0) {
        cur = found;
        continue;
      }
      return found.init ? found.value : NONE;
    }
  };
  const localExportNames = new Map<number, Map<string, string>>();
  const getLocalExportsForNode = (node: Value): Map<string, string> => {
    const fileId = getNumber(getFieldOf(node, FIELDS.file));
    let names = localExportNames.get(fileId);
    if (names !== undefined) return names;
    const importedNames = new Set(
      getList(getFieldOf(node, FIELDS.imports)).map((entry) =>
        unitsToString(getFieldOf(entry, FIELDS.localName)),
      ),
    );
    names = new Map<string, string>();
    for (const entry of getList(getFieldOf(node, FIELDS.exports))) {
      const localName = unitsToString(getFieldOf(entry, FIELDS.localName));
      if (getFieldOf(entry, FIELDS.form) !== "local" || importedNames.has(localName)) continue;
      const exportName = unitsToString(getFieldOf(entry, FIELDS.exportName));
      if (!names.has(exportName)) names.set(exportName, localName);
    }
    localExportNames.set(fileId, names);
    return names;
  };
  const getExportFast = (h: NativeHeap, id: number, name: string): NativeValue | typeof NONE => {
    if (STEP_ENGINE_MODE !== "differential" && name !== "then") {
      const entry = h.namespaceCache[id];
      if (entry !== undefined) {
        const curSlots = h.objectValidEpoch[id] === h.objectEpoch ? h.slots[id] : h.getSlots(id);
        if (entry.slots === curSlots) {
          const localName = entry.localExports.get(name);
          if (localName !== undefined) {
            const found = h.getBinding(entry.envId, localName);
            if (found !== undefined) {
              if (found.importMod >= 0) return getImportedBinding(found);
              if (found.init) return found.value;
            }
          }
        }
      }
    }
    return getExport(id, name);
  };
  const getExport = (id: number, name: string): NativeValue | typeof NONE => {
    const h = registers.nativeHeap;
    const slots = h.getSlots(id);
    if (getField(slots, FIELDS.deferred) !== false || name === "then") return NONE;
    const record = lookup(h.getField(FIELDS.modules), getFieldOf(slots, FIELDS.module));
    const isSourceText = record !== undefined && getField(record, FIELDS.kind) !== "synthetic";
    const localExports = isSourceText
      ? getLocalExportsForNode(getFieldOf(record, FIELDS.node))
      : undefined;
    const localName = localExports?.get(name);
    if (
      (localName === undefined || STEP_ENGINE_MODE === "differential") &&
      !hasSortedUnits(getList(getFieldOf(slots, FIELDS.exports)), name)
    ) {
      if (localName === undefined) return undefined;
      throw new TlaStepEngineDifferenceError(
        `The step engine reads the local export ${name}, where its namespace doesn't export it`,
      );
    }
    if (!isSourceText) return NONE;
    if (STEP_ENGINE_MODE === "differential") checkLocalExport(record, name, localName);
    const environment = getNumber(getField(record, FIELDS.env));
    if (localName === undefined || environment === 0 || h.getKind(environment) !== "module")
      return NONE;
    if (STEP_ENGINE_MODE !== "differential" && localExports !== undefined) {
      h.namespaceCache[id] = { slots, envId: environment, localExports };
    }
    const found = h.getBinding(environment, localName);
    if (found === undefined) return NONE;
    if (found.importMod >= 0) return getImportedBinding(found);
    return found.init ? found.value : NONE;
  };
  const isSameNative = (left: NativeValue, right: NativeValue) =>
    isPlain(left) && isPlain(right)
      ? Object.is(left, right)
      : pure("SameValue", [left, right]) === true;
  const hasOrdinaryProperty = (start: NObj, key: NKey): boolean | undefined => {
    const h = heap();
    if (h.findOrdinaryProperty(start, key) !== undefined) return true;
    return h.resolvedObj === undefined ? false : undefined;
  };
  const hasProperty = (start: NObj, key: NKey, isPureOnly = false): Result | undefined => {
    const h = heap();
    if (h.findOrdinaryProperty(start, key) !== undefined) return true;
    if (h.resolvedObj === undefined) return false;
    for (let current = h.resolvedObj; ;) {
      const objectClass = heap().getClass(current.id);
      if (objectClass === "proxy") {
        const proxySlots = heap().getSlots(current.id);
        const handler = fromTla(getFieldOf(proxySlots, FIELDS.handler));
        const target = fromTla(getFieldOf(proxySlots, FIELDS.target));
        if (!(handler instanceof NObj) || !(target instanceof NObj)) return undefined;
        const targetClass = heap().getClass(target.id);
        if (OWN_EXOTIC.has(targetClass) || targetClass === "error") return undefined;
        const trap = getChainData(handler, "has");
        if (trap === undefined || trap === null) {
          current = target;
          continue;
        }
        if (trap === NONE || !isCallable(trap)) return undefined;
        if (isPureOnly) {
          if (
            !(trap instanceof NObj) ||
            heap().getClass(trap.id) !== "builtin" ||
            getList(getFieldOf(heap().getSlots(trap.id), FIELDS.id))[0] !== "Module"
          ) {
            return undefined;
          }
        }
        const result = callFunction(trap, handler, [target, key]);
        if (result === ABRUPT) return ABRUPT;
        if (toBoolean(result)) return true;
        const targetDesc = heap().getOwn(target.id, key);
        if (
          targetDesc !== undefined &&
          (targetDesc.configurable === false || !heap().isExtensible(target.id))
        ) {
          return crossing("ThrowTypeError", ["state"], [STATE]);
        }
        return false;
      }
      if (GET_EXOTIC.has(objectClass) || objectClass === "error") return undefined;
      if (heap().getOwn(current.id, key) !== undefined) return true;
      const proto = heap().getProto(current.id);
      if (!(proto instanceof NObj)) return false;
      current = proto;
    }
  };
  const getGlobalDeclarations = (id: number) =>
    getNumber(heap().getEnvironmentField(id, "declRec"));
  const getBinding = (id: number, kind: string, name: string) => {
    if (DECLARATIVE_KINDS.has(kind)) return heap().getBinding(id, name);
    if (kind !== "global") return undefined;
    const declared = heap().getBinding(getGlobalDeclarations(id), name);
    if (declared !== undefined) return declared;
    const objectEnv = getNumber(heap().getEnvironmentField(id, "objRec"));
    const global = fromTla(heap().getEnvironmentField(objectEnv, "obj"));
    return global instanceof NObj && hasOrdinaryProperty(global, name) === true
      ? global
      : undefined;
  };
  const readBinding = (binding: NBinding | NObj, kind: string, name: string) => {
    if (binding instanceof NObj) return getV(binding, name, binding);
    if (kind === "module" && binding.importMod >= 0) return getImportedBinding(binding);
    return binding.init ? binding.value : NONE;
  };
  define(
    "IdentifierValue",
    ["state", "raw", "units", "raw", "raw"],
    "result",
    (_state: unknown, start: Value, name: string, strict: Value, position: Value) => {
      const h = registers.nativeHeap;
      const binding = h.findBinding(typeof start === "number" ? start : getNumber(start), name);
      if (binding !== undefined) {
        if (binding.importMod < 0) {
          if (binding.init) return binding.value;
        } else if (h.resolvedEnvKind === "module") {
          const value = getImportedBinding(binding);
          if (value !== NONE) return value;
        } else if (binding.init) {
          return binding.value;
        }
      } else if (h.resolvedEnvKind === "global") {
        const id = h.resolvedEnvId;
        const declared = h.getBinding(getGlobalDeclarations(id), name);
        if (declared !== undefined) {
          if (declared.init) return declared.value;
        } else {
          const objectEnv = getNumber(h.getEnvironmentField(id, "objRec"));
          const global = fromTla(h.getEnvironmentField(objectEnv, "obj"));
          if (global instanceof NObj) {
            const has = hasProperty(global, name, true);
            if (has === ABRUPT) return ABRUPT;
            if (has === true) return getV(global, name, global);
          }
        }
      }
      return crossing(
        "IdentifierValue",
        ["state", "raw", "raw", "raw", "raw"],
        [STATE, start, stringToUnits(name), strict, position],
      );
    },
  );
  const getIdentifierReference = (start: number, name: string, strict: Value): Result => {
    let id = start;
    while (id !== 0) {
      const h = heap();
      const binding = h.findBinding(id, name);
      if (binding !== undefined) {
        return new NRef(new NEnvBase(h.resolvedEnvId), name, strict === true, EMPTY);
      }
      id = h.resolvedEnvId;
      if (id === 0) break;
      if (h.resolvedEnvKind === "global") {
        if (h.getBinding(getGlobalDeclarations(id), name) !== undefined) {
          return new NRef(new NEnvBase(id), name, strict === true, EMPTY);
        }
        const objectEnv = getNumber(h.getEnvironmentField(id, "objRec"));
        const global = fromTla(h.getEnvironmentField(objectEnv, "obj"));
        if (global instanceof NObj) {
          const has = hasProperty(global, name);
          if (has === ABRUPT) return ABRUPT;
          if (has === true) {
            return new NRef(new NEnvBase(id), name, strict === true, EMPTY);
          }
          if (has === false) {
            id = heap().getOuter(id);
            continue;
          }
        }
      }
      break;
    }
    if (id === 0) return new NRef(UNRESOLVABLE, name, strict === true, EMPTY);
    return crossing(
      "GetIdentifierReference",
      ["state", "raw", "raw", "raw"],
      [STATE, id, stringToUnits(name), strict],
    );
  };
  define(
    "ResolveBinding",
    ["state", "n", "units", "raw"],
    "result",
    (_state: unknown, context: NativeValue, name: string, strict: Value) =>
      getIdentifierReference(toCtx(context).lex, name, strict),
  );
  const hasThisBinding = (h: ReturnType<typeof heap>, id: number) => {
    const kind = h.getKind(id);
    if (kind === "function") return h.getEnvironmentField(id, "thisStatus") !== "lexical";
    return kind === "global" || kind === "module";
  };
  const getThisEnvironment = (start: number) => {
    const h = heap();
    let id = start;
    while (!hasThisBinding(h, id)) id = h.getOuter(id);
    return id;
  };
  define("GetThisEnvironment", ["state", "raw"], "raw", (_state: unknown, start: Value) =>
    getThisEnvironment(getNumber(start)),
  );
  define(
    "ResolveThisBinding",
    ["state", "n"],
    "result",
    (_state: unknown, context: NativeValue) => {
      const h = registers.nativeHeap;
      const resolved = h.resolveThisBinding(
        context instanceof NCtx ? context.lex : toCtx(context).lex,
      );
      return resolved === UNINIT_THIS
        ? crossing("GetThisBinding", ["state", "raw"], [STATE, h.resolvedEnvId])
        : resolved;
    },
  );
  const initializeBinding = (id: number, name: string, value: NativeValue) => {
    if (!isDeclarative(id)) return false;
    const found = heap().getBinding(id, name);
    if (found === undefined) heap().writeEnvironment(id);
    else
      heap().setBinding(
        id,
        name,
        new NBinding(value, found.mutable, true, found.strict, found.deletable),
      );
    return true;
  };
  const createBindings = (id: number, names: string[], hasDuplicates: boolean) => {
    if (!isDeclarative(id))
      throw new TlaStepEngineFallback("CreateBindings of another environment");
    for (let index = 0; index < names.length; index++) {
      const name = names[index];
      if (heap().getBinding(id, name) !== undefined) continue;
      heap().setBinding(id, name, new NBinding(undefined, true, hasDuplicates, false, false));
    }
  };
  define(
    "CreateBindings",
    ["state", "raw", "names", "raw", "raw"],
    "state",
    (
      _state: unknown,
      environment: Value,
      names: string[],
      _strict: Value,
      hasDuplicates: Value,
    ) => {
      createBindings(getNumber(environment), names, hasDuplicates === true);
      return STATE;
    },
  );
  define(
    "CreateVarBindings",
    ["state", "raw", "names", "raw", "raw", "raw"],
    "state",
    (
      _state: unknown,
      environment: Value,
      names: string[],
      paramEnv: Value,
      copy: Value,
      copied: Value,
    ): Slot => {
      const id = getNumber(environment);
      if (names.length === 0) return STATE;
      if (copy === true || !isDeclarative(id)) {
        return crossingState(
          "CreateVarBindings",
          ["state", "raw", "raw", "raw", "raw", "raw"],
          [STATE, environment, namesToUnits(names), paramEnv, copy, copied],
        );
      }
      for (let index = 0; index < names.length; index++) {
        const name = names[index];
        heap().setBinding(id, name, new NBinding(undefined, true, false, false, false));
        initializeBinding(id, name, undefined);
      }
      return STATE;
    },
  );
  interface DecodedLexicalDecl {
    readonly isConst: boolean;
    readonly names: readonly string[];
  }
  const lexicalDeclCache = new WeakMap<object, readonly DecodedLexicalDecl[]>();
  define(
    "CreateLexicalDeclarations",
    ["state", "raw", "raw", "raw"],
    "state",
    (_state: unknown, environment: Value, entries: Value, start: Value) => {
      const h = registers.nativeHeap;
      const id = typeof environment === "number" ? environment : getNumber(environment);
      if (!isDeclarative(id))
        throw new TlaStepEngineFallback("declarations in another environment");
      let decoded: readonly DecodedLexicalDecl[] | undefined;
      if (typeof entries === "object" && entries !== null) {
        decoded = lexicalDeclCache.get(entries);
      }
      if (decoded === undefined) {
        const list = getList(entries);
        const built: DecodedLexicalDecl[] = Array.from({ length: list.length });
        for (let i = 0; i < list.length; i++) {
          const entry = list[i];
          const isConst = getFieldOf(entry, FIELDS.isConst) === true;
          const rawNames = getList(getFieldOf(entry, FIELDS.names));
          const strNames: string[] = Array.from({ length: rawNames.length });
          for (let j = 0; j < rawNames.length; j++) {
            strNames[j] = unitsToString(rawNames[j]);
          }
          built[i] = { isConst, names: strNames };
        }
        decoded = built;
        if (typeof entries === "object" && entries !== null) {
          lexicalDeclCache.set(entries, decoded);
        }
      }
      const startIndex = (typeof start === "number" ? start : getNumber(start)) - 1;
      if (
        h.envValidEpoch[id] === h.envEpoch &&
        h.envLazyMode[id] !== 0 &&
        h.bindingsTla[id] === 0 &&
        !Array.isArray(h.bindings[id])
      ) {
        let map = h.bindings[id] as Map<string, NBinding> | undefined;
        let total = map === undefined ? 0 : map.size;
        for (let index = startIndex; index < decoded.length; index++) {
          total += decoded[index].names.length;
        }
        if (total > 0 && total < 64) {
          if (map === undefined) {
            map = acquireEnvBindingMap();
            h.bindings[id] = map;
          }
          for (let index = startIndex; index < decoded.length; index++) {
            const decl = decoded[index];
            const isConst = decl.isConst;
            const names = decl.names;
            for (let j = 0; j < names.length; j++) {
              map.set(
                names[j],
                isConst
                  ? new NBinding(undefined, false, false, true, false)
                  : new NBinding(undefined, true, false, false, false),
              );
            }
          }
          return STATE;
        }
      }
      for (let index = startIndex; index < decoded.length; index++) {
        const decl = decoded[index];
        const isConst = decl.isConst;
        const names = decl.names;
        for (let j = 0; j < names.length; j++) {
          h.setBinding(
            id,
            names[j],
            isConst
              ? new NBinding(undefined, false, false, true, false)
              : new NBinding(undefined, true, false, false, false),
          );
        }
      }
      return STATE;
    },
  );
  const allocDeclarative = (outer: number) =>
    registers.nativeHeap.allocDeclarativeEnvironment(
      outer,
      registers.constants.declarativeEnvironment,
    );
  define(
    "PlainInstantiation",
    ["state", "n", "names", "n", "raw"],
    "record",
    (
      _state: unknown,
      contextValue: NativeValue,
      names: string[],
      args: NativeValue,
      strict: Value,
    ) => {
      const context = contextValue instanceof NCtx ? contextValue : toCtx(contextValue);
      const lex = context.lex;
      const h = registers.nativeHeap;
      const values = Array.isArray(args) ? args : toList(args);
      const nameCount = names.length;
      if (
        h.envValidEpoch[lex] === h.envEpoch &&
        h.bindings[lex] === undefined &&
        h.bindingsTla[lex] === 0 &&
        h.envLazyMode[lex] !== 0 &&
        h.kind[lex] === "function"
      ) {
        if (nameCount > 0 && nameCount < 64) {
          const map = acquireEnvBindingMap();
          const valCount = values.length;
          for (let index = 0; index < nameCount; index++) {
            map.set(
              names[index],
              new NBinding(index < valCount ? values[index] : undefined, true, true, false, false),
            );
          }
          h.bindings[lex] = map;
        } else if (nameCount >= 64) {
          const valCount = values.length;
          for (let index = 0; index < nameCount; index++) {
            h.setBinding(
              lex,
              names[index],
              new NBinding(index < valCount ? values[index] : undefined, true, true, false, false),
            );
          }
        }
      } else {
        createBindings(lex, names, false);
        const valCount = values.length;
        for (let index = 0; index < nameCount; index++) {
          if (!initializeBinding(lex, names[index], index < valCount ? values[index] : undefined)) {
            throw new TlaStepEngineFallback("arguments bound in another environment");
          }
        }
      }
      if (strict === true) {
        return new NRecord({
          ctx:
            context.var === lex
              ? context
              : new NCtx(lex, lex, context.priv, context.func, context.gen),
        });
      }
      const environment = allocDeclarative(lex);
      return new NRecord({
        ctx: new NCtx(environment, lex, context.priv, context.func, context.gen),
      });
    },
  );
  define(
    "InitializeBoundName",
    ["state", "n", "units", "n", "raw", "raw"],
    "result",
    (
      _state: unknown,
      context: NativeValue,
      name: string,
      value: NativeValue,
      environment: Value,
      strict: Value,
    ) =>
      environment !== 0 && initializeBinding(getNumber(environment), name, value)
        ? EMPTY
        : crossing(
            "InitializeBoundName",
            ["state", "n", "raw", "n", "raw", "raw"],
            [STATE, context, stringToUnits(name), value, environment, strict],
          ),
  );
  define(
    "LocalInitialize",
    ["state", "raw", "n"],
    "result",
    (_state: unknown, slot: Value, value: NativeValue) => {
      localInitialize(getNumber(slot), value);
      return EMPTY;
    },
  );
  const localInitialize = (slot: number, value: NativeValue) => {
    const frame = heap().getFrame();
    if (slot >= 1 && slot <= frame.length) frame[slot - 1] = value;
    heap().frameTla = undefined;
  };

  const getValue = (reference: NativeValue): Result => {
    if (typeof reference !== "object" || reference === null || !(reference instanceof NRef)) {
      return reference;
    }
    const base = reference.base;
    if (typeof base === "object" && base !== null) {
      if (base instanceof NLocalBase) {
        const currentHeap = registers.nativeHeap;
        const frame = currentHeap.frame ?? currentHeap.getFrame();
        const found = frame[base.slot - 1];
        if (!isUninitialized(found)) return found;
      } else if (base instanceof NObj) {
        const key = toKey(reference.name);
        if (key !== undefined) return getV(base, key, getThisValue(reference));
        if (reference.this === EMPTY && isRandomStringKey(reference.name)) {
          const randomKey = reference.name;
          let current: NObj = base;
          for (;;) {
            const cls = heap().getClass(current.id);
            if (cls === "proxy" && isEmptyDomProxyForRandom(current, "get", base, randomKey)) {
              return undefined;
            }
            if (GET_EXOTIC.has(cls) || cls === "error") break;
            const own = heap().getOwnRandom(current.id, randomKey);
            if (own === null) break;
            if (own !== undefined) {
              if (isData(own)) return own.value;
              if (own.get === undefined || own.get === ABSENT) return undefined;
              return callFunction(own.get, getThisValue(reference), []);
            }
            const proto = heap().getProto(current.id);
            if (!(proto instanceof NObj)) return undefined;
            current = proto;
          }
        }
      } else if (base instanceof NEnvBase && typeof reference.name === "string") {
        const kind = heap().getKind(base.env);
        if (kind === "global") {
          const declared = heap().getBinding(getGlobalDeclarations(base.env), reference.name);
          if (declared !== undefined) {
            const value = readBinding(declared, kind, reference.name);
            if (value !== NONE) return value;
          } else {
            const objectEnv = getNumber(heap().getEnvironmentField(base.env, "objRec"));
            const global = fromTla(heap().getEnvironmentField(objectEnv, "obj"));
            if (global instanceof NObj) {
              const has = hasProperty(global, reference.name, true);
              if (has === ABRUPT) return ABRUPT;
              if (has === true) return getV(global, reference.name, global);
              if (has === false && !reference.strict) return undefined;
            }
          }
        } else {
          const binding = getBinding(base.env, kind, reference.name);
          if (binding !== undefined) {
            const value = readBinding(binding, kind, reference.name);
            if (value !== NONE) return value;
          }
        }
      }
    } else if (isWrapped(base)) {
      const key = toKey(reference.name);
      if (key !== undefined) return getPrimitive(base, key, getThisValue(reference));
    }
    return crossing("GetValue", ["state", "n"], [STATE, reference]);
  };
  define("GetValue", ["state", "n"], "result", (_state: unknown, reference: NativeValue) =>
    getValue(reference),
  );
  define("GetValueThen", ["result"], "result", (result: Result) =>
    result === ABRUPT ? ABRUPT : getValue(result),
  );
  const putOwnData = (object: NObj, name: string, value: NativeValue) => {
    if (
      name === "prototype" &&
      hasFunctionDefined &&
      value instanceof NObj &&
      heap().getClass(object.id) === "function" &&
      heap().getClass(value.id) === "function"
    ) {
      return false;
    }
    const descriptor = getOwnNamedData(object.id, name, SET_CLASSES);
    if (descriptor?.writable !== true) return false;
    heap().putOwn(
      object.id,
      name,
      new NDesc(
        value,
        descriptor.writable,
        descriptor.get,
        descriptor.set,
        descriptor.enumerable,
        descriptor.configurable,
      ),
    );
    return true;
  };
  const putValue = (reference: NativeValue, value: NativeValue): Result => {
    if (typeof reference === "object" && reference !== null && reference instanceof NRef) {
      const base = reference.base;
      const name = reference.name;
      if (typeof base === "object" && base !== null) {
        if (base instanceof NLocalBase) {
          const currentHeap = registers.nativeHeap;
          const frame = currentHeap.frame ?? currentHeap.getFrame();
          if (
            base.slot >= 1 &&
            base.slot <= frame.length &&
            !isUninitialized(frame[base.slot - 1]) &&
            !base.constant
          ) {
            frame[base.slot - 1] = value;
            currentHeap.frameTla = undefined;
            return EMPTY;
          }
        } else if (base instanceof NObj) {
          if (
            reference.this === EMPTY &&
            typeof name === "string" &&
            putOwnData(base, name, value)
          ) {
            return EMPTY;
          }
          const key = toKey(name);
          if (key !== undefined) {
            const written = setV(base, key, value, getThisValue(reference));
            if (written === ABRUPT) return ABRUPT;
            return written === false && reference.strict
              ? crossing("SetFailure", ["state", "n", "n"], [STATE, base, key])
              : EMPTY;
          }
          if (reference.this === EMPTY && isRandomStringKey(name)) {
            const baseClass = heap().getClass(base.id);
            if (!GET_EXOTIC.has(baseClass) && baseClass !== "error") {
              const own = heap().getOwnRandom(base.id, name);
              if (own !== null) {
                if (own !== undefined) {
                  if (
                    isData(own) &&
                    own.writable === true &&
                    heap().putOwnRandom(
                      base.id,
                      name,
                      new NDesc(
                        value,
                        own.writable,
                        own.get,
                        own.set,
                        own.enumerable,
                        own.configurable,
                      ),
                    )
                  ) {
                    return EMPTY;
                  }
                } else if (heap().isExtensible(base.id)) {
                  let isClear = true;
                  for (
                    let proto = heap().getProto(base.id);
                    proto instanceof NObj;
                    proto = heap().getProto(proto.id)
                  ) {
                    const protoClass = heap().getClass(proto.id);
                    if (
                      protoClass === "proxy" &&
                      isEmptyDomProxyForRandom(proto, "set", base, name)
                    ) {
                      break;
                    }
                    if (GET_EXOTIC.has(protoClass) || protoClass === "error") {
                      isClear = false;
                      break;
                    }
                    const inherited = heap().getOwnRandom(proto.id, name);
                    if (inherited !== undefined) {
                      isClear = false;
                      break;
                    }
                  }
                  if (
                    isClear &&
                    heap().putOwnRandom(base.id, name, dataDesc(value, true, true, true))
                  ) {
                    return EMPTY;
                  }
                }
              }
            }
          }
        } else if (base instanceof NEnvBase && typeof name === "string") {
          const kind = heap().getKind(base.env);
          const binding = getBinding(base.env, kind, name);
          if (binding instanceof NObj) {
            if (putOwnData(binding, name, value)) return EMPTY;
            const written = setV(binding, name, value, binding);
            if (written === ABRUPT) return ABRUPT;
            return written === false && reference.strict
              ? crossing("SetFailure", ["state", "n", "n"], [STATE, binding, name])
              : EMPTY;
          } else if (binding?.init && binding.mutable) {
            heap().setBinding(
              kind === "global" ? getGlobalDeclarations(base.env) : base.env,
              name,
              new NBinding(value, true, true, binding.strict, binding.deletable),
            );
            return EMPTY;
          }
        }
      } else if (base === UNRESOLVABLE && !reference.strict && isKey(name)) {
        const globalEnv = getNumber(heap().getField(FIELDS.globalEnv));
        const objectEnv = getNumber(heap().getEnvironmentField(globalEnv, "objRec"));
        const global = fromTla(heap().getEnvironmentField(objectEnv, "obj"));
        if (global instanceof NObj) {
          const written = setV(global, name, value, global);
          if (written === ABRUPT) return ABRUPT;
          return EMPTY;
        }
      }
    }
    return crossing("PutValue", ["state", "n", "n"], [STATE, reference, value]);
  };
  define(
    "PutValue",
    ["state", "n", "n"],
    "result",
    (_state: unknown, reference: NativeValue, value: NativeValue) => putValue(reference, value),
  );
  define("PutValueThen", ["n", "result"], "result", (reference: NativeValue, result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    return putValue(reference, result) === ABRUPT ? ABRUPT : result;
  });
  const initializeReferenced = (reference: NRef, value: NativeValue): Result => {
    const base = reference.base;
    if (base instanceof NLocalBase) {
      localInitialize(base.slot, value);
      return EMPTY;
    }
    if (!(base instanceof NEnvBase)) throw new TlaStepEngineFallback("a base of another kind");
    const environment = base.env;
    const name = getString(reference.name);
    return initializeBinding(environment, name, value)
      ? EMPTY
      : crossing(
          "InitializeBinding",
          ["state", "raw", "raw", "n"],
          [STATE, environment, stringToUnits(name), value],
        );
  };
  define(
    "InitializeReferencedBinding",
    ["state", "n", "n"],
    "result",
    (_state: unknown, reference: NativeValue, value: NativeValue) =>
      initializeReferenced(toRef(reference), value),
  );
  define(
    "BindReference",
    ["state", "n", "n", "raw"],
    "result",
    (_state: unknown, reference: NativeValue, value: NativeValue, environment: Value) =>
      getNumber(environment) === NO_ENVIRONMENT
        ? putValue(reference, value)
        : initializeReferenced(toRef(reference), value),
  );
  define(
    "InitializeReferencedThen",
    ["n", "result"],
    "result",
    (reference: NativeValue, result: Result) =>
      result === ABRUPT ? ABRUPT : initializeReferenced(toRef(reference), result),
  );
  const callThisValue = (reference: NativeValue): NativeValue => {
    if (!(reference instanceof NRef)) return undefined;
    const base = reference.base;
    if (base instanceof NLocalBase || base === UNRESOLVABLE) return undefined;
    if (!(base instanceof NEnvBase)) return getThisValue(reference);
    return heap().getKind(base.env) === "object" &&
      heap().getEnvironmentField(base.env, "withEnv") === true
      ? fromTla(heap().getEnvironmentField(base.env, "obj"))
      : undefined;
  };
  define("CalleeThen", ["result"], "result", (result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    if (result instanceof NRef) {
      const base = result.base;
      if (base instanceof NObj && typeof result.name === "string" && result.this === EMPTY) {
        const h = registers.nativeHeap;
        const found = h.findOrdinaryProperty(base, result.name);
        if (found !== undefined && (found.value !== ABSENT || found.writable !== ABSENT)) {
          return new NCallee(found.value, base);
        }
        if (found === undefined && h.resolvedObj === undefined) {
          return new NCallee(undefined, base);
        }
        if (found === undefined && h.resolvedObjClass === "namespace") {
          const nsVal = getExportFast(h, h.resolvedObj!.id, result.name);
          if (nsVal !== NONE) return new NCallee(nsVal, base);
          const crossed = crossing(
            "GetV",
            ["state", "n", "n", "n"],
            [STATE, h.resolvedObj!, result.name, base],
          );
          if (crossed === ABRUPT) return ABRUPT;
          return new NCallee(crossed, base);
        }
        const callee =
          found === undefined
            ? getVFromResolved(h, result.name, base)
            : getV(base, result.name, base);
        if (callee === ABRUPT) return ABRUPT;
        return new NCallee(callee, base);
      }
      if (base instanceof NLocalBase) {
        const currentHeap = registers.nativeHeap;
        const frame = currentHeap.frame ?? currentHeap.getFrame();
        const found = frame[base.slot - 1];
        if (!isUninitialized(found)) return new NCallee(found, undefined);
      }
    }
    const callee = getValue(result);
    if (callee === ABRUPT) return ABRUPT;
    return new NCallee(callee, callThisValue(result));
  });
  define("ReturnValueThen", ["result"], "result", (result: Result) =>
    result === ABRUPT
      ? ABRUPT
      : abrupt(new NCompletion("return", result, registers.constants.empty)),
  );
  define("ThrowAtThen", ["raw", "result"], "result", (site: Value, result: Result) =>
    result === ABRUPT
      ? ABRUPT
      : abrupt(
          new NCompletion(
            "throw",
            result,
            createRecord([
              ["kind", "throw"],
              ["site", site],
            ]),
          ),
        ),
  );
  define("IsExiting", ["state"], "raw", () => !isEmptyModel(heap().getField(FIELDS.exitCode)));
  define("UpdateEmptyThen", ["n", "result"], "result", (value: NativeValue, result: Result) => {
    if (result !== ABRUPT) return result === EMPTY ? value : result;
    const completion = heap().completion;
    return completion.value === EMPTY
      ? abrupt(new NCompletion(completion.type, value, completion.target))
      : ABRUPT;
  });
  define(
    "MemberKeyThen",
    ["n", "raw", "result"],
    "result",
    (base: NativeValue, strict: Value, result: Result) =>
      result === ABRUPT ? ABRUPT : new NRef(base, result, strict === true, EMPTY),
  );
  define("BreakTargetThen", ["result"], "result", (result: Result) => {
    if (result !== ABRUPT) return result;
    const completion = heap().completion;
    if (completion.type !== "break" || !isEmptyModel(completion.target)) return ABRUPT;
    return completion.value === EMPTY ? undefined : completion.value;
  });
  define(
    "EqualityRightThen",
    ["n", "raw", "result"],
    "result",
    (left: NativeValue, operator: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      if (operator === "===" || operator === "!==") {
        const leftPlain =
          typeof left !== "object" || left === null || left instanceof NObj || left instanceof NSym;
        const rightPlain =
          typeof result !== "object" ||
          result === null ||
          result instanceof NObj ||
          result instanceof NSym;
        if (leftPlain && rightPlain) {
          return operator === "===" ? left === result : left !== result;
        }
        if (!isHostValue(left) && !isHostValue(result)) {
          const eq = isStrictlyEqual(left, result);
          return operator === "===" ? eq : !eq;
        }
        if (
          (isClockTime(left) && rightPlain && typeof result !== "number") ||
          (leftPlain && typeof left !== "number" && isClockTime(result))
        ) {
          return operator === "!==";
        }
      }
      if (
        (operator === "==" || operator === "!=") &&
        !isHostValue(left) &&
        !isHostValue(result) &&
        !(left instanceof Raw) &&
        !(result instanceof Raw)
      ) {
        const isNullishLeft = left === null || left === undefined;
        const isNullishRight = result === null || result === undefined;
        if (isNullishLeft && isNullishRight) return operator === "==";
        if (isNullishLeft || isNullishRight) return operator === "!=";
        if (
          (typeof left === "number" && typeof result === "number") ||
          (typeof left === "string" && typeof result === "string") ||
          (typeof left === "boolean" && typeof result === "boolean") ||
          (left instanceof NObj && result instanceof NObj) ||
          (left instanceof NSym && result instanceof NSym)
        ) {
          const isEqual = isStrictlyEqual(left, result);
          return operator === "==" ? isEqual : !isEqual;
        }
      }
      return crossing("EqualityRightThen", ["n", "raw", "result"], [left, operator, result]);
    },
  );
  const isClockOutcomesReplaced =
    program.context.environment.substitutions.has("ClockOutcomes@ESRuntime");
  define(
    "RelationalRightThen",
    ["n", "raw", "result"],
    "result",
    (left: NativeValue, operator: Value, right: Result) => {
      if (right === ABRUPT) return ABRUPT;
      if (operator === "in" && right instanceof NObj) {
        const key = toKey(left);
        const has = key === undefined ? undefined : hasProperty(right, key);
        if (has !== undefined) return has;
      }
      if (operator === "instanceof" && right instanceof NObj) {
        const hasInstance = getChainData(right, hasInstanceSymbol);
        if (hasInstance !== NONE) {
          if (
            hasInstance === undefined ||
            hasInstance === null ||
            (hasInstance instanceof NObj &&
              heap().getClass(hasInstance.id) === "builtin" &&
              valuesEqual(
                getFieldOf(heap().getSlots(hasInstance.id), FIELDS.id),
                FUNCTION_HAS_INSTANCE,
              ))
          ) {
            if (heap().getClass(right.id) === "bound") {
              return crossing("InstanceofOperator", ["state", "n", "n"], [STATE, left, right]);
            }
            if (!isCallable(right)) {
              if (hasInstance === undefined || hasInstance === null) {
                return crossing("InstanceofOperator", ["state", "n", "n"], [STATE, left, right]);
              }
              return false;
            }
            if (!(left instanceof NObj)) return false;
            const proto = getChainData(right, "prototype");
            if (!(proto instanceof NObj)) {
              return crossing("OrdinaryHasInstance", ["state", "n", "n"], [STATE, right, left]);
            }
            let current: NativeValue = left;
            for (;;) {
              if (heap().getClass(current.id) === "proxy") {
                const proxySlots = heap().getSlots(current.id);
                const handler = fromTla(getFieldOf(proxySlots, FIELDS.handler));
                const target = fromTla(getFieldOf(proxySlots, FIELDS.target));
                if (
                  handler instanceof NObj &&
                  target instanceof NObj &&
                  getChainData(handler, "getPrototypeOf") === undefined
                ) {
                  current = target;
                  continue;
                }
                return crossing(
                  "OrdinaryHasInstance",
                  ["state", "n", "n"],
                  [STATE, right, current],
                );
              }
              const nextProto = heap().getProto(current.id);
              if (!(nextProto instanceof NObj)) return false;
              if (nextProto === proto) return true;
              current = nextProto;
            }
          }
          if (isCallable(hasInstance)) {
            const result = callFunction(hasInstance, right, [left]);
            return result === ABRUPT ? ABRUPT : toBoolean(result);
          }
        }
      }
      if (
        (typeof left === "number" && typeof right === "number") ||
        (typeof left === "string" && typeof right === "string")
      ) {
        switch (operator) {
          case "<":
            return left < right;
          case ">":
            return left > right;
          case "<=":
            return left <= right;
          case ">=":
            return left >= right;
          default:
        }
      }
      if (isBigInt(left) && isBigInt(right)) {
        switch (operator) {
          case "<":
            return isBigIntLess(left, right);
          case ">":
            return isBigIntLess(right, left);
          case "<=":
            return !isBigIntLess(right, left);
          case ">=":
            return !isBigIntLess(left, right);
          default:
        }
      }
      if (
        !isClockOutcomesReplaced &&
        (operator === "<" || operator === ">" || operator === "<=" || operator === ">=")
      ) {
        const isLess =
          operator === "<" || operator === ">="
            ? isClockTimeLess(heap(), left, right)
            : isClockTimeLess(heap(), right, left);
        if (isLess !== undefined) return isLess === (operator === "<" || operator === ">");
      }
      return crossing("RelationalRightThen", ["n", "raw", "result"], [left, operator, right]);
    },
  );
  define(
    "UpdateValueThen",
    ["raw", "raw", "result"],
    "result",
    (isIncrement: Value, isPostfix: Value, reference: Result) => {
      if (reference === ABRUPT) return ABRUPT;
      if (typeof reference !== "object" || reference === null || !(reference instanceof NRef)) {
        return crossing(
          "UpdateValueThen",
          ["raw", "raw", "result"],
          [isIncrement, isPostfix, reference],
        );
      }
      const base = reference.base;
      if (
        typeof base === "object" &&
        base !== null &&
        base instanceof NLocalBase &&
        !base.constant
      ) {
        const currentHeap = registers.nativeHeap;
        const frame = currentHeap.frame ?? currentHeap.getFrame();
        const index = base.slot - 1;
        if (index >= 0 && index < frame.length) {
          const old = frame[index];
          if (typeof old === "number") {
            const updated = isIncrement === true ? old + 1 : old - 1;
            frame[index] = updated;
            currentHeap.frameTla = undefined;
            return isPostfix === true ? old : updated;
          }
        }
      }
      const value = getValue(reference);
      if (value === ABRUPT) return ABRUPT;
      const delta = isIncrement === true ? 1 : -1;
      const isCounted = isCount(value);
      const old =
        typeof value === "number" || isBigInt(value) || isCounted
          ? value
          : crossing("ToNumeric", ["state", "n"], [STATE, value]);
      if (old === ABRUPT) return ABRUPT;
      const updated = isCounted
        ? updateFunction(value, ["by"], 0, (offset) => getNumber(offset) + delta)
        : isBigInt(old)
          ? bigIntToTla(getBigInt(old) + BigInt(delta))
          : getNumber(old) + delta;
      if (putValue(reference, updated) === ABRUPT) return ABRUPT;
      return isPostfix === true ? old : updated;
    },
  );
  define(
    "CreateDataThen",
    ["n", "n", "result"],
    "result",
    (target: NativeValue, key: NativeValue, result: Result) =>
      result === ABRUPT ? ABRUPT : createDataPropertyOrThrow(target, key, result),
  );
  define(
    "ArrayElementResult",
    ["n", "n", "result"],
    "result",
    (target: NativeValue, key: NativeValue, result: Result) =>
      result === ABRUPT ? ABRUPT : createDataPropertyOrThrow(target, key, result),
  );
  define("ArrayLiteralThen", ["n", "result"], "result", (array: NativeValue, result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    const id = getId(array);
    const length = heap().getOwn(id, "length");
    if (length === undefined) throw new TlaStepEngineFallback("an array without a length");
    const count = getNumber(result instanceof Raw ? result.value : result);
    heap().putOwn(
      id,
      "length",
      new NDesc(
        count,
        length.writable,
        length.get,
        length.set,
        length.enumerable,
        length.configurable,
      ),
    );
    return array;
  });

  define(
    "CodeFunctionCreate",
    ["state", "n", "raw", "raw", "raw", "raw"],
    "record",
    (
      _state: unknown,
      proto: NativeValue,
      code: Value,
      isLexicalThis: Value,
      environment: Value,
      priv: Value,
    ) => {
      const strict = getFieldOf(code, FIELDS.strict);
      const thisMode = isLexicalThis === true ? "lexical" : strict === true ? "strict" : "global";
      const empty = registers.constants.empty;
      const slots = registers.constants.makeSlots([
        heap().realmId,
        getFieldOf(code, FIELDS.kind),
        emptyTuple(),
        code,
        environment,
        priv,
        thisMode,
        strict,
        registers.constants.undefinedValue,
        "base",
        false,
        false,
        emptyTuple(),
        emptyTuple(),
        empty,
        empty,
        getFieldOf(code, FIELDS.sourceText),
      ]);
      const id = heap().allocObject(proto, "function", slots);
      heap().putOwn(
        id,
        "length",
        dataDesc(getNumber(getField(code, FIELDS.length)), false, false, true),
      );
      return new NRecord({ v: heap().getRef(id) });
    },
  );
  const getFunctionName = (name: NativeValue) => {
    if (typeof name === "string") return name;
    if (!(name instanceof NSym)) return unitsToString(getFieldOf(toTla(name), FIELDS.description));
    const description = lookup(heap().getField(FIELDS.syms), name.id);
    if (description === undefined) throw new TlaStepEngineFallback("a symbol beyond the state's");
    return getField(description, FIELDS.type) === "undefined"
      ? ""
      : `[${unitsToString(getFieldOf(description, FIELDS.value))}]`;
  };
  define(
    "SetFunctionName",
    ["state", "n", "n", "units"],
    "state",
    (_state: unknown, func: NativeValue, name: NativeValue, prefix: string) => {
      const units = getFunctionName(name);
      heap().putOwn(
        getId(func),
        "name",
        dataDesc(prefix === "" ? units : `${prefix} ${units}`, false, false, true),
      );
      return STATE;
    },
  );

  const definePropertyOrThrow = (
    target: NativeValue,
    key: NativeValue,
    descriptor: NDesc,
  ): Result => {
    const defined = defineOwnProperty(target, key, descriptor);
    if (defined === ABRUPT) return ABRUPT;
    return defined === false ? crossing("ThrowTypeError", ["state"], [STATE]) : true;
  };
  define("ToPropertyKeyThen", ["result"], "result", (result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    const key = toKey(result);
    return key ?? crossing("ToPropertyKey", ["state", "n"], [STATE, result]);
  });
  define("MakeClassConstructor", ["state", "n"], "state", (_state: unknown, func: NativeValue) => {
    const id = getId(func);
    heap().setSlots(
      id,
      updateFunction(heap().getSlots(id), ["classCtor"], 0, () => true),
    );
    return STATE;
  });
  define("ClassParents", ["state", "n"], "result", (_state: unknown, superclass: NativeValue) => {
    if (superclass === null) {
      return createRecord([
        ["proto", registers.constants.nullValue],
        ["ctor", toTla(intrinsic("FunctionPrototype"))],
      ]);
    }
    if (!isConstructor(superclass)) {
      return crossing("ExtendsValueError", ["state", "n"], [STATE, superclass]);
    }
    const proto = get(superclass, "prototype");
    if (proto === ABRUPT) return ABRUPT;
    if (!(proto instanceof NObj) && proto !== null) {
      return crossing("ExtendsPrototypeError", ["state", "n"], [STATE, proto]);
    }
    return createRecord([
      ["proto", toTla(proto)],
      ["ctor", toTla(superclass)],
    ]);
  });
  define("FunctionNameUnits", ["state", "n"], "raw", (_state: unknown, name: NativeValue) =>
    stringToUnits(getFunctionName(name)),
  );
  define(
    "Alloc",
    ["state", "raw"],
    "record",
    (_state: unknown, record: Value) =>
      new NRecord({ v: heap().getRef(heap().allocRecord(record)) }),
  );
  define("ToStr", ["state", "n"], "result", (_state: unknown, value: NativeValue) =>
    isPrimitive(value) ? String(value) : crossing("ToStr", ["state", "n"], [STATE, value]),
  );
  define("ReturnedToStr", ["state", "n"], "result", (_state: unknown, value: NativeValue) =>
    isPrimitive(value) ? String(value) : crossing("ReturnedToStr", ["state", "n"], [STATE, value]),
  );
  define("CopyDataThen", ["n", "result"], "result", (target: NativeValue, result: Result) =>
    result === ABRUPT ? ABRUPT : copyDataProperties(target, result),
  );
  define(
    "CreateUnmappedArgumentsObject",
    ["state", "n"],
    "record",
    (_state: unknown, args: NativeValue) => {
      const list = toList(args);
      const id = heap().allocObject(
        intrinsic("ObjectPrototype"),
        "ordinary",
        createRecord([["argumentsData", true]]),
      );
      heap().putOwn(id, "length", dataDesc(list.length, true, false, true));
      for (let index = 0; index < list.length; index++) {
        const value = list[index];
        heap().putOwn(id, String(index), dataDesc(value, true, true, true));
      }
      heap().putOwn(
        id,
        iteratorSymbol,
        dataDesc(intrinsic("ArrayProto_values"), true, false, true),
      );
      const thrower = intrinsic("ThrowTypeError");
      heap().putOwn(id, "callee", new NDesc(ABSENT, ABSENT, thrower, thrower, false, false));
      return new NRecord({ v: heap().getRef(id) });
    },
  );
  define(
    "MakeMethod",
    ["state", "n", "n"],
    "state",
    (_state: unknown, func: NativeValue, home: NativeValue) => {
      const id = getId(func);
      heap().setSlots(
        id,
        updateFunction(heap().getSlots(id), ["home"], 0, () => toTla(home)),
      );
      return STATE;
    },
  );
  const defineElementOn = (
    home: NativeValue,
    element: NativeValue,
    isEnumerable: boolean,
  ): Result => {
    const record = toTla(element);
    const key = fromTla(getFieldOf(record, FIELDS.key));
    if (getType(key) === "private") return element;
    if (
      isKey(key) &&
      heap().getClass(getId(home)) === "function" &&
      heap().getOwn(getId(home), key) !== undefined
    ) {
      return crossing("DefineElementOn", ["n", "result", "raw"], [home, element, isEnumerable]);
    }
    const kind = getField(record, FIELDS.kind);
    const descriptor =
      kind === "method"
        ? dataDesc(fromTla(getFieldOf(record, FIELDS.value)), true, isEnumerable, true)
        : kind === "getter"
          ? new NDesc(
              ABSENT,
              ABSENT,
              fromTla(getFieldOf(record, FIELDS.get)),
              ABSENT,
              isEnumerable,
              true,
            )
          : new NDesc(
              ABSENT,
              ABSENT,
              ABSENT,
              fromTla(getFieldOf(record, FIELDS.set)),
              isEnumerable,
              true,
            );
    return definePropertyOrThrow(home, key, descriptor) === ABRUPT ? ABRUPT : element;
  };
  define(
    "DefineElementOn",
    ["n", "result", "raw"],
    "result",
    (home: NativeValue, result: Result, isEnumerable: Value) =>
      result === ABRUPT ? ABRUPT : defineElementOn(home, result, isEnumerable === true),
  );
  define(
    "DefineElementsOn",
    ["state", "n", "raw"],
    "result",
    (_state: unknown, home: NativeValue, elements: Value) => {
      for (const element of getList(elements)) {
        if (defineElementOn(home, fromTla(element), false) === ABRUPT) return ABRUPT;
      }
      return EMPTY;
    },
  );
  define(
    "CreateMethodProperty",
    ["state", "n", "n", "n"],
    "result",
    (_state: unknown, target: NativeValue, key: NativeValue, value: NativeValue) =>
      definePropertyOrThrow(target, key, dataDesc(value, true, false, true)),
  );
  define(
    "MakeConstructor",
    ["state", "n", "raw", "n"],
    "state",
    (_state: unknown, func: NativeValue, writable: Value, prototype: NativeValue) => {
      const id = getId(func);
      heap().setSlots(
        id,
        updateFunction(heap().getSlots(id), ["constructor"], 0, () => true),
      );
      let made = prototype;
      if (prototype === EMPTY) {
        const object = heap().allocObject(
          intrinsic("ObjectPrototype"),
          "ordinary",
          registers.constants.makeNone([true]),
        );
        heap().putOwn(object, "constructor", dataDesc(func, writable === true, false, true));
        made = heap().getRef(object);
      }
      heap().putOwn(id, "prototype", dataDesc(made, writable === true, false, false));
      return STATE;
    },
  );
  define("ElementRecord", ["raw", "raw"], "raw", (kind: Value, key: Value) => {
    const constants = registers.constants;
    return constants.makeElementRecord([
      kind,
      key,
      constants.undefinedValue,
      constants.undefinedValue,
      constants.undefinedValue,
      constants.empty,
      constants.empty,
      constants.emptyTuple,
      constants.empty,
      constants.emptyTuple,
    ]);
  });
  define("PrivateMethodsOf", ["raw", "raw"], "raw", (elements: Value, acc: Value) => {
    const list = getList(elements);
    if (list.length === 0) return acc;
    let out: Value[] | undefined;
    for (let i = 0; i < list.length; i++) {
      const element = list[i];
      const kind = getFieldOf(element, FIELDS.kind);
      if (kind === "staticBlock" || kind === "field") continue;
      const key = getFieldOf(element, FIELDS.key);
      if (getFieldOf(key, FIELDS.type) !== "private") continue;
      if (out === undefined) out = getList(acc).slice();
      const constants = registers.constants;
      if (kind === "method") {
        out.push(
          constants.makePrivateElement([
            key,
            "method",
            getFieldOf(element, FIELDS.value),
            constants.undefinedValue,
            constants.undefinedValue,
          ]),
        );
      } else if (kind === "accessor") {
        out.push(
          constants.makePrivateElement([
            key,
            "accessor",
            constants.undefinedValue,
            getFieldOf(element, FIELDS.get),
            getFieldOf(element, FIELDS.set),
          ]),
        );
      } else {
        const eGet = getFieldOf(element, FIELDS.get);
        const eSet = getFieldOf(element, FIELDS.set);
        const keyId = getFieldOf(key, FIELDS.id);
        let foundIndex = -1;
        for (let j = 0; j < out.length; j++) {
          if (valuesEqual(getFieldOf(getFieldOf(out[j], FIELDS.key), FIELDS.id), keyId)) {
            foundIndex = j;
            break;
          }
        }
        if (foundIndex < 0) {
          out.push(
            constants.makePrivateElement([key, "accessor", constants.undefinedValue, eGet, eSet]),
          );
        } else {
          const existing = out[foundIndex];
          const isGetUndefined = valuesEqual(eGet, constants.undefinedValue);
          out[foundIndex] = constants.makePrivateElement([
            key,
            "accessor",
            constants.undefinedValue,
            isGetUndefined ? getFieldOf(existing, FIELDS.get) : eGet,
            isGetUndefined ? eSet : getFieldOf(existing, FIELDS.set),
          ]);
        }
      }
    }
    return out === undefined ? acc : createTuple(out);
  });
  define(
    "AddPrivateMethods",
    ["state", "n", "raw"],
    "result",
    (_state: unknown, target: NativeValue, methods: Value) =>
      getList(methods).length === 0
        ? EMPTY
        : crossing("AddPrivateMethods", ["state", "n", "raw"], [STATE, target, methods]),
  );
  define(
    "StaticElementsEvaluation",
    ["state", "n", "raw"],
    "result",
    (_state: unknown, func: NativeValue, elements: Value) =>
      getList(elements).length === 0
        ? EMPTY
        : crossing("StaticElementsEvaluation", ["state", "n", "raw"], [STATE, func, elements]),
  );
  define(
    "NewPrivateEnvironment",
    ["state", "raw", "raw"],
    "record",
    (_state: unknown, outer: Value, names: Value) => {
      if (getList(names).length > 0) {
        return crossingRecord(
          "NewPrivateEnvironment",
          ["state", "raw", "raw"],
          [STATE, outer, names],
        );
      }
      heap().setField("privateCount", heap().getField(FIELDS.privateCount));
      return new NRecord({
        env: createRecord([
          ["outer", outer],
          ["names", registers.constants.emptyTuple],
        ]),
      });
    },
  );
  define(
    "NewDeclarativeEnvironment",
    ["state", "raw"],
    "record",
    (_state: unknown, outer: Value) =>
      new NRecord({ e: new Raw(allocDeclarative(getNumber(outer))) }),
  );
  define("NewCatchEnvironment", ["state", "raw"], "record", (_state: unknown, outer: Value) => {
    const id = registers.nativeHeap.allocEnvironment(
      "catch",
      getNumber(outer),
      registers.constants.declarativeEnvironment,
      ["catch", outer],
    );
    return new NRecord({ e: new Raw(id) });
  });
  define(
    "CreateImmutableBinding",
    ["state", "raw", "units", "raw"],
    "result",
    (_state: unknown, environment: Value, name: string, strict: Value) => {
      const id = getNumber(environment);
      if (!isDeclarative(id)) {
        return crossing(
          "CreateImmutableBinding",
          ["state", "raw", "raw", "raw"],
          [STATE, environment, stringToUnits(name), strict],
        );
      }
      heap().setBinding(id, name, new NBinding(undefined, false, false, strict === true, false));
      return EMPTY;
    },
  );
  define(
    "BlockBindNames",
    ["state", "raw", "names", "raw"],
    "state",
    (_state: unknown, environment: Value, names: string[], isConst: Value) => {
      const id = getNumber(environment);
      if (!isDeclarative(id)) {
        return crossingState(
          "BlockBindNames",
          ["state", "raw", "raw", "raw"],
          [STATE, environment, namesToUnits(names), isConst],
        );
      }
      const current = heap();
      for (let index = 0; index < names.length; index++) {
        const name = names[index];
        if (isConst === true) {
          current.setBinding(id, name, new NBinding(undefined, false, false, true, false));
        } else if (current.getBinding(id, name) === undefined) {
          current.setBinding(id, name, new NBinding(undefined, true, false, false, false));
        }
      }
      return STATE;
    },
  );
  define(
    "InitializeBinding",
    ["state", "raw", "units", "n"],
    "result",
    (_state: unknown, environment: Value, name: string, value: NativeValue) =>
      initializeBinding(getNumber(environment), name, value)
        ? EMPTY
        : crossing(
            "InitializeBinding",
            ["state", "raw", "raw", "n"],
            [STATE, environment, stringToUnits(name), value],
          ),
  );
  define("O", ["state", "n"], "raw", (_state: unknown, value: NativeValue) =>
    heap().getObjectRecord(getId(value)),
  );
  define(
    "SetO",
    ["state", "n", "raw"],
    "state",
    (_state: unknown, value: NativeValue, record: Value) => {
      heap().setObjectRecord(getId(value), record);
      return STATE;
    },
  );
  define(
    "GiveFunctionPrototype",
    ["state", "raw", "n"],
    "state",
    (_state: unknown, type: Value, func: NativeValue): Slot => {
      const id = getId(func);
      const slots = heap().getSlots(id);
      if (type !== "FunctionDeclaration" && type !== "FunctionExpression") {
        if (
          type === "GeneratorDeclaration" ||
          type === "GeneratorExpression" ||
          type === "GeneratorMethod" ||
          type === "AsyncGeneratorDeclaration" ||
          type === "AsyncGeneratorExpression" ||
          type === "AsyncGeneratorMethod"
        ) {
          const protoName =
            type === "GeneratorDeclaration" ||
            type === "GeneratorExpression" ||
            type === "GeneratorMethod"
              ? "GeneratorPrototype"
              : "AsyncGeneratorPrototype";
          const prototype = heap().allocObject(
            heap().getRef(getNumber(lookup(heap().getField(FIELDS.realm), protoName))),
            "ordinary",
            registers.constants.makeNone([true]),
          );
          heap().putOwn(id, "prototype", dataDesc(heap().getRef(prototype), true, false, false));
          return STATE;
        }
        return STATE;
      }
      if (getField(slots, FIELDS.strict) !== true) {
        return crossingState("GiveFunctionPrototype", ["state", "raw", "n"], [STATE, type, func]);
      }
      heap().setSlots(
        id,
        updateFunction(slots, ["constructor"], 0, () => true),
      );
      const prototype = heap().allocObject(
        heap().getRef(getNumber(lookup(heap().getField(FIELDS.realm), "ObjectPrototype"))),
        "ordinary",
        registers.constants.makeNone([true]),
      );
      heap().putOwn(prototype, "constructor", dataDesc(func, true, false, true));
      heap().putOwn(id, "prototype", dataDesc(heap().getRef(prototype), true, false, false));
      return STATE;
    },
  );

  define(
    "CallNamedAt",
    ["raw", "n", "n", "result", "raw"],
    "result",
    (site: Value, func: NativeValue, thisValue: NativeValue, result: Result, text: Value) => {
      if (result === ABRUPT) return ABRUPT;
      if (func instanceof NObj) {
        const h = registers.nativeHeap;
        const funcId = func.id;
        const cls =
          h.objectValidEpoch[funcId] === h.objectEpoch
            ? h.objectClass[funcId]!
            : h.getClass(funcId);
        if (cls === "function") {
          return callFunctionObject(h, func, funcId, thisValue, result, site);
        }
        if (cls === "builtin") {
          return callBuiltinObject(h, func, funcId, thisValue, result, site);
        }
        if (
          cls === "bound" ||
          (cls === "proxy" && getField(h.getSlots(funcId), FIELDS.callable) === true)
        ) {
          return callOtherObject(cls, func, thisValue, result, site);
        }
      }
      return crossing(
        "CallNamedAt",
        ["raw", "n", "n", "result", "raw"],
        [site, func, thisValue, result, text],
      );
    },
  );
  define(
    "CallArgumentsAt",
    ["raw", "n", "n", "result"],
    "result",
    (site: Value, func: NativeValue, thisValue: NativeValue, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      if (func instanceof NObj) {
        const h = registers.nativeHeap;
        const funcId = func.id;
        const cls =
          h.objectValidEpoch[funcId] === h.objectEpoch
            ? h.objectClass[funcId]!
            : h.getClass(funcId);
        if (cls === "function") {
          return callFunctionObject(h, func, funcId, thisValue, result, site);
        }
        if (cls === "builtin") {
          return callBuiltinObject(h, func, funcId, thisValue, result, site);
        }
        if (
          cls === "bound" ||
          (cls === "proxy" && getField(h.getSlots(funcId), FIELDS.callable) === true)
        ) {
          return callOtherObject(cls, func, thisValue, result, site);
        }
      }
      return crossing(
        "CallArgumentsAt",
        ["raw", "n", "n", "result"],
        [site, func, thisValue, result],
      );
    },
  );
  const runJobsKey =
    program.context.environment.substitutions.get("RunJobs@ESRuntime") ?? "RunJobs@ESRuntime";
  const runJobs = (): Result => {
    for (;;) {
      if (
        !isEmptyModel(heap().getField(FIELDS.exitCode)) ||
        !getList(heap().getField(FIELDS.waiters)).every((waiter) =>
          isEmptyModel(getFieldOf(waiter, FIELDS.deadline)),
        )
      ) {
        return crossResult(program, runJobsKey, ["state"], [STATE]);
      }
      const jobs = getList(heap().getField(FIELDS.jobs));
      if (jobs.length === 0) return undefined;
      if (runJobsKey !== "RunJobs@ESRuntime") {
        return crossResult(program, runJobsKey, ["state"], [STATE]);
      }
      const job = jobs[0];
      const task = heap().getField(FIELDS.task);
      const contextFrame = heap().getField(FIELDS.contextFrame);
      heap().setField("jobs", createTuple(jobs.slice(1)));
      heap().setField(
        "contextFrame",
        getFieldOf(
          getFieldOf(job, FIELDS.kind) === "reaction" ? getFieldOf(job, RM_FIELDS.reaction) : job,
          FIELDS.contextFrame,
        ),
      );
      if (runJob(job) === ABRUPT) return ABRUPT;
      heap().setField("task", task);
      heap().setField("contextFrame", contextFrame);
    }
  };
  define("RunJobs", ["state"], "result", runJobs);
  define("RunTasks", ["state"], "result", () =>
    getList(heap().getField(FIELDS.tasks)).length === 0
      ? undefined
      : crossing("RunTasks", ["state"], [STATE]),
  );
  define("UnhandledRejection", ["state"], "result", () =>
    heap().hasUnhandledRejection() ? crossing("UnhandledRejection", ["state"], [STATE]) : undefined,
  );
  define("UncaughtThen", ["result"], "result", (result: Result) => {
    if (result !== ABRUPT) return result;
    const completion = heap().completion;
    return completion.type !== "throw" ||
      !isEmptyModel(heap().getField(FIELDS.exitCode)) ||
      (!isEmptyModel(completion.target) &&
        getFieldOf(completion.target, FIELDS.kind) === "rejection")
      ? ABRUPT
      : abrupt(new NCompletion("throw", completion.value, createRecord([["kind", "uncaught"]])));
  });
  define(
    "Call",
    ["state", "n", "n", "n"],
    "result",
    (_state: unknown, func: NativeValue, thisValue: NativeValue, args: NativeValue) => {
      if (func instanceof NObj) {
        const h = registers.nativeHeap;
        const funcId = func.id;
        const cls =
          h.objectValidEpoch[funcId] === h.objectEpoch
            ? h.objectClass[funcId]!
            : h.getClass(funcId);
        if (cls === "function") {
          return callFunctionObject(
            h,
            func,
            funcId,
            thisValue,
            args,
            registers.constants.emptyTuple,
          );
        }
        if (cls === "builtin") {
          return callBuiltinObject(
            h,
            func,
            funcId,
            thisValue,
            args,
            registers.constants.emptyTuple,
          );
        }
      }
      return crossing("Call", ["state", "n", "n", "n"], [STATE, func, thisValue, args]);
    },
  );

  const createPerIteration = (contextValue: NativeValue, lets: Value): Result => {
    const names = getList(lets);
    if (names.length === 0) return contextValue;
    const context = toCtx(contextValue);
    const last = context.lex;
    if (!isDeclarative(last)) {
      return crossing(
        "CreatePerIterationEnvironment",
        ["state", "n", "raw"],
        [STATE, contextValue, lets],
      );
    }
    const environment = allocDeclarative(heap().getOuter(last));
    for (let index = 0; index < names.length; index++) {
      const name = unitsToString(names[index]);
      const found = heap().getBinding(last, name);
      if (found === undefined || !found.init) {
        return crossing(
          "CopyPerIterationBindings",
          ["state", "n", "raw", "raw", "raw"],
          [STATE, contextValue, last, environment, createTuple(names.slice(index))],
        );
      }
      heap().setBinding(environment, name, new NBinding(found.value, true, true, false, false));
    }
    return new NCtx(environment, context.var, context.priv, context.func, context.gen);
  };
  define(
    "CreatePerIterationEnvironment",
    ["state", "n", "raw"],
    "result",
    (_state: unknown, context: NativeValue, lets: Value) => createPerIteration(context, lets),
  );
  define(
    "InstantiateDeclarations",
    ["state", "n", "raw", "raw", "raw"],
    "state",
    (_state: unknown, context: NativeValue, environment: Value, entries: Value, start: Value) => {
      const list = getList(entries);
      for (let index = getNumber(start); index <= list.length; index++) {
        const entry = list[index - 1];
        const made = runInstantiate(natives, context, getNumber(getField(entry, FIELDS.code)));
        const value = made === ABRUPT ? heap().completion.value : made;
        const mode = getField(entry, FIELDS.mode);
        if (mode === "local") {
          localInitialize(getNumber(getField(entry, FIELDS.slot)), value);
          continue;
        }
        const units = getFieldOf(entry, FIELDS.name);
        const name = unitsToString(units);
        const id = getNumber(environment);
        if (mode !== "mutable") {
          if (!initializeBinding(id, name, value)) {
            crossing(
              "InitializeBinding",
              ["state", "raw", "raw", "n"],
              [STATE, environment, units, value],
            );
          }
          continue;
        }
        const found = isDeclarative(id) ? heap().getBinding(id, name) : undefined;
        if (found?.init === true && found.mutable) {
          heap().setBinding(
            id,
            name,
            new NBinding(value, true, true, found.strict, found.deletable),
          );
        } else {
          crossing(
            "SetMutableBinding",
            ["state", "raw", "raw", "n", "raw"],
            [STATE, environment, units, value, false],
          );
        }
      }
      return STATE;
    },
  );
  const throwStringLength = () =>
    crossing(
      "ThrowMessage",
      ["state", "raw", "raw"],
      [STATE, "RangeError", stringToUnits("Invalid string length")],
    );
  const applyBinary = (
    left: NativeValue,
    operator: Value,
    right: NativeValue,
  ): Result | typeof NONE => {
    if (typeof left === "number" && typeof right === "number") {
      switch (operator) {
        case "+":
          return left + right;
        case "-":
          return left - right;
        case "*":
          return left * right;
        case "/":
          return left / right;
        case "%":
          return left % right;
        case "<<":
          return left << right;
        case ">>":
          return left >> right;
        case ">>>":
          return left >>> right;
        case "&":
          return left & right;
        case "^":
          return left ^ right;
        case "|":
          return left | right;
        default:
          return NONE;
      }
    }
    if (
      operator === "+" &&
      (typeof left === "string" || typeof right === "string") &&
      isPrimitive(left) &&
      isPrimitive(right)
    ) {
      const leftText = String(left);
      const rightText = String(right);
      return leftText.length + rightText.length > STRING_MOST
        ? throwStringLength()
        : leftText + rightText;
    }
    if (
      operator === "+" &&
      ((typeof left === "string" && isRandomStringVal(right)) ||
        (isRandomStringVal(left) && typeof right === "string"))
    ) {
      return concatRandomString(left, right);
    }
    if (isBigInt(left) && isBigInt(right)) {
      return applyBigInt(getBigInt(left), operator, getBigInt(right));
    }
    if (operator === "+" || operator === "-") {
      const time = addClockTimes(left, operator, right);
      if (time !== undefined) return time;
    }
    return NONE;
  };
  define(
    "BinaryRightThen",
    ["n", "raw", "result"],
    "result",
    (left: NativeValue, operator: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      const value = applyBinary(left, operator, result);
      return value === NONE
        ? crossing("BinaryRightThen", ["n", "raw", "result"], [left, operator, result])
        : value;
    },
  );
  define(
    "CompoundThen",
    ["n", "n", "raw", "result"],
    "result",
    (reference: NativeValue, old: NativeValue, operator: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      const value = applyBinary(old, operator, result);
      if (value === ABRUPT) return ABRUPT;
      if (value === NONE) {
        return crossing(
          "CompoundThen",
          ["n", "n", "raw", "result"],
          [reference, old, operator, result],
        );
      }
      return putValue(reference, value) === ABRUPT ? ABRUPT : value;
    },
  );
  define("UnaryThen", ["raw", "result"], "result", (operator: Value, value: Result) => {
    if (value === ABRUPT) return ABRUPT;
    if (operator === "!") return !toBoolean(value);
    if (operator === "void") return undefined;
    if (typeof value === "number") {
      if (operator === "-") return -value;
      if (operator === "+") return value;
      if (operator === "~") return ~value;
    }
    if (isBigInt(value)) {
      if (operator === "-") return bigIntToTla(-getBigInt(value));
      if (operator === "~") return bigIntToTla(~getBigInt(value));
    }
    return crossing("UnaryThen", ["raw", "result"], [operator, value]);
  });
  const typeOf = (value: NativeValue): string | undefined => {
    if (value === null) return "object";
    if (value instanceof NObj) {
      if (value.id === isHtmlDdaId) return "undefined";
      return isCallable(value) ? "function" : "object";
    }
    if (value instanceof NSym) return "symbol";
    if (isPrimitive(value)) return getType(value);
    return isBigInt(value) ? "bigint" : undefined;
  };
  define("TypeofThen", ["result"], "result", (reference: Result) => {
    if (reference === ABRUPT) return ABRUPT;
    if (reference instanceof NRef && reference.base === UNRESOLVABLE) return "undefined";
    const value = getValue(reference);
    if (value === ABRUPT) return ABRUPT;
    return typeOf(value) ?? crossing("TypeofThen", ["result"], [value]);
  });
  const getIterator = (value: NativeValue, text: Value | undefined): Result => {
    if (!(value instanceof NObj)) {
      return text === undefined
        ? crossing("GetIterator", ["state", "n", "raw"], [STATE, value, "sync"])
        : crossing("GetIteratorNamed", ["state", "n", "raw"], [STATE, value, text]);
    }
    const method = getV(value, iteratorSymbol, value);
    if (method === ABRUPT) return ABRUPT;
    if (!isCallable(method)) {
      if (text === undefined) return crossing("ThrowTypeError", ["state"], [STATE]);
      const units = createTuple([...getList(text), ...getList(stringToUnits(" is not iterable"))]);
      return crossing("ThrowMessage", ["state", "raw", "raw"], [STATE, "TypeError", units]);
    }
    const iterator = callFunction(method, value, []);
    if (iterator === ABRUPT) return ABRUPT;
    if (!(iterator instanceof NObj))
      throw new TlaStepEngineFallback("an iterator that isn't an object");
    const next = get(iterator, "next");
    if (next === ABRUPT) return ABRUPT;
    return createRecord([
      ["kind", "js"],
      ["iterator", toTla(iterator)],
      ["next", toTla(next)],
      ["done", false],
    ]);
  };
  define(
    "GetIteratorNamed",
    ["state", "n", "raw"],
    "result",
    (_state: unknown, value: NativeValue, text: Value) => getIterator(value, text),
  );
  const getSymbol = (name: string) => {
    const symbol = fromTla(
      getGlobalValue(program, { kind: "Identifier", name, location: { line: 0, column: 0 } }),
    );
    if (!(symbol instanceof NSym)) throw new TlaStepEngineFallback(`${name} that isn't a symbol`);
    return symbol;
  };
  const iteratorSymbol = getSymbol("SymIterator@ESRuntime");
  const speciesSymbol = getSymbol("SymSpecies@ESRuntime");
  const hasInstanceSymbol = getSymbol("SymHasInstance@ESRuntime");
  const matchSymbol = getSymbol("SymMatch@ESRuntime");
  const regExpMethods = new Map([
    ["match", { symbol: matchSymbol, id: createTuple(["RegExp", "match"]) }],
    [
      "replace",
      { symbol: getSymbol("SymReplace@ESRuntime"), id: createTuple(["RegExp", "replace"]) },
    ],
    ["split", { symbol: getSymbol("SymSplit@ESRuntime"), id: createTuple(["RegExp", "split"]) }],
  ]);
  const isConcatSpreadableSymbol = getSymbol("SymIsConcatSpreadable@ESRuntime");
  const toStringTagSymbol = getSymbol("SymToStringTag@ESRuntime");

  const iterate = (context: NativeValue, value: NativeValue): typeof ABRUPT => {
    const currentHeap = registers.nativeHeap;
    const completion = currentHeap.iterateCompletion;
    completion.value = value;
    completion.target = registers.constants.empty;
    completion.ctx = context;
    currentHeap.completion = completion;
    return ABRUPT;
  };
  define(
    "Iterate",
    ["state", "n", "n"],
    "result",
    (_state: unknown, context: NativeValue, value: NativeValue) => iterate(context, value),
  );
  define(
    "ForIncrementThen",
    ["n", "raw", "n", "result"],
    "result",
    (context: NativeValue, _loop: Value, value: NativeValue, result: Result) =>
      result === ABRUPT ? ABRUPT : iterate(context, value),
  );
  define(
    "LoopFrom",
    ["state", "n", "raw", "n", "raw"],
    "result",
    (_state: unknown, context: NativeValue, loop: Value, value: NativeValue, count: Value) =>
      count === 0
        ? runLoop(natives, context, loop, value)
        : crossing(
            "LoopFrom",
            ["state", "n", "raw", "n", "raw"],
            [STATE, context, loop, value, count],
          ),
  );
  define("ResultThen", ["n", "result"], "result", (value: NativeValue, result: Result) =>
    result === ABRUPT ? ABRUPT : value,
  );
  define("IteratorComplete", ["state", "n"], "result", (_state: unknown, target: NativeValue) => {
    const done = get(target, "done");
    return done === ABRUPT ? ABRUPT : new Raw(toBoolean(done));
  });
  define(
    "ForInOfStatementThen",
    ["n", "raw", "n", "n", "result"],
    "result",
    (
      context: NativeValue,
      loop: Value,
      iteratorRecord: NativeValue,
      value: NativeValue,
      result: Result,
    ): Slot => {
      if (result !== ABRUPT) return iterate(context, result === EMPTY ? value : result);
      const completion = heap().completion;
      if (loopContinues(completion, getFieldOf(loop, FIELDS.labels))) {
        return iterate(context, completion.value === EMPTY ? value : completion.value);
      }
      abrupt(
        completion.value === EMPTY
          ? new NCompletion(completion.type, value, completion.target)
          : completion,
      );
      return getField(loop, FIELDS.iterationKind) === "enumerate" ||
        hasNoReturnMethod(toTla(iteratorRecord))
        ? ABRUPT
        : crossing("ForInOfClose", ["raw", "n", "result"], [loop, iteratorRecord, ABRUPT]);
    },
  );
  define(
    "ForDeclarationThen",
    ["n", "raw", "result"],
    "result",
    (loopContext: NativeValue, loop: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      const lets = getFieldOf(loop, FIELDS.lets);
      if (getList(lets).length === 0) return runLoop(natives, loopContext, loop, undefined);
      const context = createPerIteration(loopContext, lets);
      return context === ABRUPT ? ABRUPT : runLoop(natives, context, loop, undefined);
    },
  );
  define("LabelThen", ["raw", "result"], "result", (label: Value, result: Result) =>
    result === ABRUPT &&
    heap().completion.type === "break" &&
    valuesEqual(heap().completion.target, label)
      ? heap().completion.value
      : result,
  );
  define("AssignToThen", ["n", "result"], "result", (value: NativeValue, result: Result) =>
    result === ABRUPT ? ABRUPT : putValue(result, value),
  );
  define("ProtoSetterThen", ["n", "result"], "result", (object: NativeValue, result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    if (!(result instanceof NObj) && result !== null) return EMPTY;
    const updated = setPrototypeOf(object, result);
    if (updated !== NONE) return EMPTY;
    return crossing("ProtoSetterThen", ["n", "result"], [object, result]);
  });
  define(
    "ForInOfHeadThen",
    ["n", "raw", "result"],
    "result",
    (context: NativeValue, loop: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      const iterationKind = getField(loop, FIELDS.iterationKind);
      if (iterationKind === "enumerate") {
        if (result === undefined || result === null) return undefined;
        if (!(result instanceof NObj)) {
          return crossing("ForInOfHeadThen", ["n", "raw", "result"], [context, loop, result]);
        }
        const iteratorId = heap().allocObject(
          intrinsic("ForInIteratorPrototype"),
          "forInIterator",
          registers.constants.makeForInIterator([
            toTla(result),
            false,
            EMPTY_SET,
            registers.constants.emptyTuple,
          ]),
        );
        const iteratorRecord = registers.constants.makeJsIterator([
          "js",
          toTla(heap().getRef(iteratorId)),
          toTla(intrinsic("ForInIteratorPrototype_next")),
          false,
        ]);
        return runLoop(
          natives,
          context,
          updateFunction(loop, ["it"], 0, () => iteratorRecord),
          undefined,
        );
      }
      if (iterationKind !== "iterate") {
        return crossing("ForInOfHeadThen", ["n", "raw", "result"], [context, loop, result]);
      }
      const text = getField(loop, FIELDS.text);
      const iteratorRecord = getIterator(
        result,
        text === undefined || isEmptyModel(text) ? undefined : text,
      );
      if (iteratorRecord === ABRUPT) return ABRUPT;
      return runLoop(
        natives,
        context,
        updateFunction(loop, ["it"], 0, () => toTla(iteratorRecord)),
        undefined,
      );
    },
  );

  define("GetIteratorSpread", ["state", "n"], "result", (_state: unknown, value: NativeValue) => {
    if (!(value instanceof NObj)) {
      return crossing("GetIteratorSpread", ["state", "n"], [STATE, value]);
    }
    const method = getV(value, iteratorSymbol, value);
    if (method === ABRUPT) return ABRUPT;
    if (!isCallable(method)) {
      return crossing("GetIteratorSpread", ["state", "n"], [STATE, value]);
    }
    const iterator = callFunction(method, value, []);
    if (iterator === ABRUPT) return ABRUPT;
    if (!(iterator instanceof NObj)) {
      return crossing("GetIteratorSpread", ["state", "n"], [STATE, value]);
    }
    const next = get(iterator, "next");
    if (next === ABRUPT) return ABRUPT;
    return registers.constants.makeJsIterator(["js", toTla(iterator), toTla(next), false]);
  });
  define(
    "GetIterator",
    ["state", "n", "raw"],
    "result",
    (_state: unknown, value: NativeValue, kind: Value) =>
      kind === "sync"
        ? getIterator(value, undefined)
        : crossing("GetIterator", ["state", "n", "raw"], [STATE, value, kind]),
  );
  define(
    "ResolveBindingIn",
    ["state", "n", "units", "raw", "raw"],
    "result",
    (_state: unknown, context: NativeValue, name: string, environment: Value, strict: Value) =>
      getIdentifierReference(
        environment === 0 ? toCtx(context).lex : getNumber(environment),
        name,
        strict,
      ),
  );
  const setDone = (iteratorRecord: Value) =>
    updateFunction(iteratorRecord, ["done"], 0, () => true);
  const isResumable = (next: NativeValue): next is NObj => {
    if (!(next instanceof NObj) || heap().getClass(next.id) !== "builtin") return false;
    const id = getFieldOf(heap().getSlots(next.id), FIELDS.id);
    return (
      valuesEqual(id, ARRAY_ITERATOR_NEXT) ||
      valuesEqual(id, SET_ITERATOR_NEXT) ||
      valuesEqual(id, MAP_ITERATOR_NEXT)
    );
  };
  const resumeIterator = (
    next: NObj,
    iterator: NativeValue,
  ): IteratorStep | typeof NONE | typeof ABRUPT => {
    const slots = heap().getSlots(next.id);
    const id = getFieldOf(slots, FIELDS.id);
    const realmId = heap().realmId;
    enterRealm(getFieldOf(slots, FIELDS.realm));
    const resumed = valuesEqual(id, ARRAY_ITERATOR_NEXT)
      ? arrayIteratorResume(iterator)
      : collectionIteratorResume(iterator, valuesEqual(id, MAP_ITERATOR_NEXT));
    enterRealm(realmId);
    return resumed;
  };
  const stepIterator = (iteratorRecord: Value): IteratorStep | typeof NONE | typeof ABRUPT => {
    if (getField(iteratorRecord, FIELDS.kind) !== "js") return NONE;
    const next = fromTla(getFieldOf(iteratorRecord, FIELDS.next));
    const iterator = fromTla(getFieldOf(iteratorRecord, FIELDS.iterator));
    if (isResumable(next)) return resumeIterator(next, iterator);
    const result = callFunction(next, iterator, []);
    if (result === ABRUPT) return ABRUPT;
    if (!(result instanceof NObj)) {
      crossing("IteratorResultError", ["state", "n"], [STATE, result]);
      return ABRUPT;
    }
    const done = get(result, "done");
    if (done === ABRUPT) return ABRUPT;
    if (toBoolean(done)) return { value: undefined, isDone: true };
    const value = get(result, "value");
    return value === ABRUPT ? ABRUPT : { value, isDone: false };
  };
  define(
    "IteratorNextForBinding",
    ["state", "raw"],
    "iterated",
    (_state: unknown, iteratorRecord: Value) => {
      if (getField(iteratorRecord, FIELDS.done) === true)
        return new NIterated(undefined, undefined, iteratorRecord);
      const stepped = stepIterator(iteratorRecord);
      if (stepped === NONE) {
        return cross(program, "IteratorNextForBinding@ESRuntime", ["state", "raw"], "iterated", [
          STATE,
          iteratorRecord,
        ]);
      }
      if (stepped === ABRUPT) return toIterated(ABRUPT, setDone(iteratorRecord));
      return stepped.isDone
        ? new NIterated(undefined, undefined, setDone(iteratorRecord))
        : new NIterated(stepped.value, undefined, iteratorRecord);
    },
  );
  define(
    "IteratorBindThen",
    ["n", "raw", "raw", "result"],
    "iterated",
    (reference: NativeValue, environment: Value, iteratorRecord: Value, result: Result) => {
      if (result === ABRUPT) return toIterated(ABRUPT, iteratorRecord);
      const bound =
        environment === 0
          ? putValue(reference, result)
          : initializeReferenced(toRef(reference), result);
      return toIterated(bound, iteratorRecord);
    },
  );
  define("WithIt", ["result", "raw"], "iterated", (result: Result, iteratorRecord: Value) =>
    toIterated(result, iteratorRecord),
  );
  define("IteratorEndThen", ["iterated"], "result", (iterated: NIterated) => {
    const iteratorRecord = iterated.it;
    if (
      getField(iteratorRecord, FIELDS.done) === true ||
      getField(iteratorRecord, FIELDS.kind) === "list"
    ) {
      return getIteratedResult(iterated);
    }
    return hasNoReturnMethod(iteratorRecord)
      ? getIteratedResult(iterated)
      : cross(program, "IteratorEndThen@ESRuntime", ["iterated"], "result", [iterated]);
  });
  // Flat shape-indexed caches (8 ints per func slot shape, 4 ints per body shape) so
  // plain functions, arrows, methods, constructors, and async functions all hit in O(1).
  let funcSlotsTable = new Int32Array(256 * 8);
  let bodySlotsTable = new Int32Array(256 * 4);
  const ensureFuncSlotsShape = (sShape: number): number => {
    const base = sShape << 3;
    if (base + 8 > funcSlotsTable.length) {
      let nextLen = funcSlotsTable.length;
      while (nextLen < base + 8) nextLen *= 2;
      const grown = new Int32Array(nextLen);
      grown.set(funcSlotsTable);
      funcSlotsTable = grown;
    }
    if (funcSlotsTable[base] === 0) {
      const rIdx = FIELDS.realm.slots[sShape];
      const cIdx = FIELDS.classCtor.slots[sShape];
      const bIdx = FIELDS.body.slots[sShape];
      const eIdx = FIELDS.env.slots[sShape];
      const pIdx = FIELDS.priv.slots[sShape];
      const mIdx = FIELDS.thisMode.slots[sShape];
      if (rIdx >= 0 && cIdx >= 0 && bIdx >= 0 && eIdx >= 0 && pIdx >= 0 && mIdx >= 0) {
        funcSlotsTable[base] = 1;
        funcSlotsTable[base + 1] = rIdx;
        funcSlotsTable[base + 2] = cIdx;
        funcSlotsTable[base + 3] = bIdx;
        funcSlotsTable[base + 4] = eIdx;
        funcSlotsTable[base + 5] = pIdx;
        funcSlotsTable[base + 6] = mIdx;
      } else {
        funcSlotsTable[base] = -1;
      }
    }
    return base;
  };
  const ensureBodySlotsShape = (bShape: number): number => {
    const base = bShape << 2;
    if (base + 4 > bodySlotsTable.length) {
      let nextLen = bodySlotsTable.length;
      while (nextLen < base + 4) nextLen *= 2;
      const grown = new Int32Array(nextLen);
      grown.set(bodySlotsTable);
      bodySlotsTable = grown;
    }
    if (bodySlotsTable[base] === 0) {
      const iIdx = FIELDS.id.slots[bShape];
      const bareIdx = FIELDS.bare.slots[bShape];
      if (iIdx >= 0) {
        bodySlotsTable[base] = 1;
        bodySlotsTable[base + 1] = iIdx;
        bodySlotsTable[base + 2] = bareIdx;
      } else {
        bodySlotsTable[base] = -1;
      }
    }
    return base;
  };
  interface CachedFuncCallInfo {
    readonly realmId: Value;
    readonly isClassCtor: boolean;
    readonly isBare: boolean;
    readonly bodyId: number;
    readonly closure: number;
    readonly priv: Value;
    readonly mode: Value;
    readonly modeKind: number;
    bareCtx: NCtx | undefined;
    frag: Fragment | undefined;
    isResultRep: boolean;
  }
  const funcCallInfoCache = new WeakMap<object, CachedFuncCallInfo>();
  const getFuncCallInfo = (slots: Value): CachedFuncCallInfo => {
    if (typeof slots === "object" && slots !== null) {
      const cached = funcCallInfoCache.get(slots);
      if (cached !== undefined) return cached;
    }
    let funcRealmId: Value;
    let body: Value;
    let closure: number;
    let priv: Value;
    let mode: Value;
    let isClassCtor = false;
    if (typeof slots === "object" && slots.kind === "Function" && slots.shape > 0) {
      const sShape = slots.shape;
      let base = sShape << 3;
      if (base >= funcSlotsTable.length || funcSlotsTable[base] === 0) {
        base = ensureFuncSlotsShape(sShape);
      }
      if (funcSlotsTable[base] === 1) {
        const range = slots.range;
        funcRealmId = range[funcSlotsTable[base + 1]];
        isClassCtor = range[funcSlotsTable[base + 2]] === true;
        body = range[funcSlotsTable[base + 3]];
        closure = getNumber(range[funcSlotsTable[base + 4]]);
        priv = range[funcSlotsTable[base + 5]];
        mode = range[funcSlotsTable[base + 6]];
      } else {
        const rIdx = FIELDS.realm.slots[sShape];
        funcRealmId = rIdx >= 0 ? slots.range[rIdx] : getFieldOf(slots, FIELDS.realm);
        isClassCtor = getFieldFast(slots, FIELDS.classCtor) === true;
        body = getFieldFast(slots, FIELDS.body);
        closure = getNumber(getFieldFast(slots, FIELDS.env));
        priv = getFieldFast(slots, FIELDS.priv);
        mode = getFieldFast(slots, FIELDS.thisMode);
      }
    } else {
      funcRealmId = getFieldOf(slots, FIELDS.realm);
      isClassCtor = getFieldFast(slots, FIELDS.classCtor) === true;
      body = getFieldFast(slots, FIELDS.body);
      closure = getNumber(getFieldFast(slots, FIELDS.env));
      priv = getFieldFast(slots, FIELDS.priv);
      mode = getFieldFast(slots, FIELDS.thisMode);
    }
    let isBare = false;
    let bodyId = -1;
    if (!isClassCtor) {
      if (typeof body === "object" && body.kind === "Function" && body.shape > 0) {
        const bShape = body.shape;
        let bBase = bShape << 2;
        if (bBase >= bodySlotsTable.length || bodySlotsTable[bBase] === 0) {
          bBase = ensureBodySlotsShape(bShape);
        }
        if (bodySlotsTable[bBase] === 1) {
          const bareSlot = bodySlotsTable[bBase + 2];
          isBare = bareSlot >= 0 && body.range[bareSlot] === true;
          bodyId = getNumber(body.range[bodySlotsTable[bBase + 1]]);
        } else {
          const bareSlot = FIELDS.bare.slots[bShape];
          isBare =
            bareSlot >= 0 ? body.range[bareSlot] === true : getField(body, FIELDS.bare) === true;
          const idSlot = FIELDS.id.slots[bShape];
          bodyId = getNumber(idSlot >= 0 ? body.range[idSlot] : getFieldOf(body, FIELDS.id));
        }
      } else {
        isBare = getField(body, FIELDS.bare) === true;
        bodyId = getNumber(getFieldOf(body, FIELDS.id));
      }
    }
    const info: CachedFuncCallInfo = {
      realmId: funcRealmId,
      isClassCtor,
      isBare,
      bodyId,
      closure,
      priv,
      mode,
      modeKind: mode === "strict" ? 0 : mode === "lexical" ? 1 : 2,
      bareCtx: undefined,
      frag: undefined,
      isResultRep: false,
    };
    if (typeof slots === "object" && slots !== null) funcCallInfoCache.set(slots, info);
    return info;
  };
  interface CachedBuiltinCallInfo {
    readonly realmId: Value;
    readonly id: Value;
    readonly builtin: string;
    readonly method: string;
    readonly isMutator: boolean;
    readonly isLegacyRegExp: boolean;
    /** 0 = normal, 1 = Map non-throwing, 2 = Set non-throwing, 3 = always non-throwing, 4 = Array.pop, 5 = Array.push */
    readonly fastLeafKind: number;
  }
  const builtinCallInfoCache = new WeakMap<object, CachedBuiltinCallInfo>();
  const getBuiltinCallInfo = (slots: Value): CachedBuiltinCallInfo => {
    const cached =
      typeof slots === "object" && slots !== null ? builtinCallInfoCache.get(slots) : undefined;
    if (cached !== undefined) return cached;
    let funcRealmId: Value;
    let id: Value;
    if (typeof slots === "object" && slots.kind === "Function" && slots.shape > 0) {
      const shape = slots.shape;
      const realmSlot = FIELDS.realm.slots[shape];
      funcRealmId = realmSlot >= 0 ? slots.range[realmSlot] : getFieldOf(slots, FIELDS.realm);
      const idSlot = FIELDS.id.slots[shape];
      id = idSlot >= 0 ? slots.range[idSlot] : getFieldOf(slots, FIELDS.id);
    } else {
      funcRealmId = getFieldOf(slots, FIELDS.realm);
      id = getFieldOf(slots, FIELDS.id);
    }
    const pair = getList(id);
    const builtin = getString(pair[0]);
    const method = getString(pair[1]);
    let fastLeafKind = 0;
    if (
      builtin === "Map" &&
      (method === "get" ||
        method === "has" ||
        method === "delete" ||
        method === "set" ||
        method === "size" ||
        method === "clear")
    ) {
      fastLeafKind = 1;
    } else if (
      builtin === "Set" &&
      (method === "has" ||
        method === "add" ||
        method === "delete" ||
        method === "size" ||
        method === "clear")
    ) {
      fastLeafKind = 2;
    } else if (builtin === "Array" && method === "pop") {
      fastLeafKind = 4;
    } else if (builtin === "Array" && method === "push") {
      fastLeafKind = 5;
    } else if (
      (builtin === "Array" && method === "isArray") ||
      (builtin === "Object" && method === "is") ||
      (builtin === "Number" &&
        (method === "isNaN" || method === "isInteger" || method === "isFinite"))
    ) {
      fastLeafKind = 3;
    }
    const info: CachedBuiltinCallInfo = {
      realmId: funcRealmId,
      id,
      builtin,
      method,
      isMutator: MUTATORS.get(builtin)?.has(method) === true,
      isLegacyRegExp: builtin === "RegExp" && method.startsWith("legacy"),
      fastLeafKind,
    };
    if (typeof slots === "object" && slots !== null) builtinCallInfoCache.set(slots, info);
    return info;
  };
  const framePool: NFrame[] = [];
  const ctxPool: NCtx[] = [];
  const EMPTY_NATIVE_ARGS: NativeValue[] = [];
  const callBuiltinObject = (
    h: NativeHeap,
    func: NObj,
    funcId: number,
    thisValue: NativeValue,
    args: NativeValue,
    site: Value,
  ): Result => {
    let bInfo = h.funcCallInfo[funcId] as CachedBuiltinCallInfo | undefined;
    if (bInfo === undefined) {
      bInfo = getBuiltinCallInfo(h.slots[funcId] as Value);
      h.funcCallInfo[funcId] = bInfo;
    }
    const prevRealmId = h.realmId;
    const funcRealmId = bInfo.realmId;
    const fastLeafKind = bInfo.fastLeafKind;
    if (fastLeafKind !== 0 && isProgramCallBuiltin && !isHostValue(thisValue)) {
      let argList: NativeValue[] | undefined;
      let singlePushItem: NativeValue = undefined;
      let hasSinglePushItem = false;
      if (Array.isArray(args)) {
        argList = args;
      } else if (
        typeof args === "object" &&
        args !== null &&
        "kind" in args &&
        args.kind === "Function" &&
        args.functionClass === "tuple"
      ) {
        const tupleRange = args.range;
        const tupleLen = tupleRange.length;
        if (tupleLen === 0) {
          argList = EMPTY_NATIVE_ARGS;
        } else if (fastLeafKind === 5 && tupleLen === 1) {
          singlePushItem = fromTla(tupleRange[0]);
          hasSinglePushItem = true;
        } else if (tupleLen === 1) {
          argList = [fromTla(tupleRange[0])];
        } else {
          argList = toList(args);
        }
      }
      if (argList !== undefined || hasSinglePushItem) {
        if (fastLeafKind === 4 || fastLeafKind === 5) {
          if (thisValue instanceof NObj) {
            const targetId = thisValue.id;
            if (h.getClass(targetId) === "array" && !h.isRandomKeyed[targetId]) {
              let hasHostArg = false;
              if (hasSinglePushItem) {
                hasHostArg = isHostValue(singlePushItem);
              } else {
                const list = argList!;
                for (let i = 0; i < list.length; i++) {
                  if (isHostValue(list[i])) {
                    hasHostArg = true;
                    break;
                  }
                }
              }
              if (!hasHostArg) {
                const length = h.getOwn(targetId, "length");
                if (
                  length !== undefined &&
                  isData(length) &&
                  length.writable === true &&
                  typeof length.value === "number"
                ) {
                  const len = length.value;
                  if (fastLeafKind === 4) {
                    if (len === 0) {
                      if (funcRealmId !== prevRealmId) enterRealm(funcRealmId);
                      h.putOwn(targetId, "length", dataDesc(0, true, false, false));
                      if (funcRealmId !== prevRealmId) enterRealm(prevRealmId);
                      return undefined;
                    }
                    const key = String(len - 1);
                    const last = h.getOwn(targetId, key);
                    if (last !== undefined && isData(last) && last.configurable === true) {
                      if (funcRealmId !== prevRealmId) enterRealm(funcRealmId);
                      h.dropOwn(targetId, key);
                      h.putOwn(targetId, "length", dataDesc(len - 1, true, false, false));
                      if (funcRealmId !== prevRealmId) enterRealm(prevRealmId);
                      return last.value;
                    }
                  } else {
                    const itemCount = hasSinglePushItem ? 1 : argList!.length;
                    if (funcRealmId !== prevRealmId) enterRealm(funcRealmId);
                    const isDirect = canAppendDirectly(targetId, len, itemCount);
                    if (isDirect) {
                      if (hasSinglePushItem) {
                        h.putOwn(targetId, String(len), dataDesc(singlePushItem, true, true, true));
                      } else if (argList !== undefined) {
                        for (let index = 0; index < itemCount; index++) {
                          h.putOwn(
                            targetId,
                            String(len + index),
                            dataDesc(argList[index], true, true, true),
                          );
                        }
                      }
                      h.putOwn(targetId, "length", dataDesc(len + itemCount, true, false, false));
                    }
                    if (funcRealmId !== prevRealmId) enterRealm(prevRealmId);
                    if (isDirect) return len + itemCount;
                  }
                }
              }
            }
          }
        } else {
          const list = argList!;
          const canSkipFrame =
            fastLeafKind === 3 ||
            (thisValue instanceof NObj &&
              h.getClass(thisValue.id) === (fastLeafKind === 1 ? "map" : "set"));
          if (canSkipFrame) {
            let hasHostArg = false;
            for (let i = 0; i < list.length; i++) {
              if (isHostValue(list[i]) && !isClockTime(list[i])) {
                hasHostArg = true;
                break;
              }
            }
            if (!hasHostArg) {
              if (funcRealmId !== prevRealmId) enterRealm(funcRealmId);
              if (
                isModelCallBuiltin &&
                bInfo.isMutator &&
                thisValue instanceof NObj &&
                thisValue.id <= h.objectMark
              ) {
                h.isWritten = true;
              }
              const fastRes =
                fastLeafKind === 1 || fastLeafKind === 2
                  ? runCollectionMethod(
                      bInfo.builtin,
                      bInfo.method,
                      thisValue,
                      list.length > 0 ? list[0] : undefined,
                      list.length > 1 ? list[1] : undefined,
                    )
                  : runBuiltin(bInfo.builtin, bInfo.method, thisValue, list, undefined);
              if (fastRes !== NONE) {
                if (funcRealmId !== prevRealmId) enterRealm(prevRealmId);
                return fastRes;
              }
              if (funcRealmId !== prevRealmId) enterRealm(prevRealmId);
            }
          }
        }
      }
    }
    const callers = h.isCallersRead ? h.callers : h.getCallers();
    const frame =
      framePool.length > 0
        ? framePool.pop()!.reset(func, args, thisValue, site, callers, false)
        : new NFrame(func, args, thisValue, site, callers);
    h.callers = frame;
    h.isCallersRead = true;
    if (funcRealmId !== prevRealmId) enterRealm(funcRealmId);
    const result = callBuiltinWithInfo(frame, bInfo);
    const afterHeap = registers.nativeHeap;
    if (funcRealmId !== prevRealmId) enterRealm(prevRealmId);
    afterHeap.callers = callers;
    afterHeap.isCallersRead = true;
    if (frame.tla === undefined && framePool.length < 128 && afterHeap.callers !== frame) {
      frame.clear();
      framePool.push(frame);
    }
    return result;
  };
  const callOtherObject = (
    objectClass: string,
    func: NObj,
    thisValue: NativeValue,
    args: NativeValue,
    site: Value,
  ): Result => {
    if (objectClass === "bound") {
      const slots = heap().getSlots(func.id);
      const target = fromTla(getFieldOf(slots, FIELDS.target));
      if (!(target instanceof NObj)) {
        return crossing(
          "CallObjectAt",
          ["state", "n", "n", "n", "raw"],
          [STATE, func, thisValue, args, site],
        );
      }
      const boundThis = fromTla(getFieldOf(slots, FIELDS.this));
      const boundArgs = toList(fromTla(getFieldOf(slots, FIELDS.args)));
      const callArgs = toList(args);
      const mergedArgs =
        boundArgs.length === 0
          ? callArgs
          : callArgs.length === 0
            ? boundArgs
            : [...boundArgs, ...callArgs];
      return callObjectAt(target, boundThis, mergedArgs, site);
    }
    if (objectClass === "proxy") {
      if (isCallable(func)) {
        const slots = heap().getSlots(func.id);
        const handler = fromTla(getFieldOf(slots, FIELDS.handler));
        const target = fromTla(getFieldOf(slots, FIELDS.target));
        if (handler instanceof NObj && target instanceof NObj) {
          const callArgs = toList(args);
          if (
            getList(site).length > 0 &&
            heap().getClass(target.id) === "builtin" &&
            valuesEqual(getFieldOf(heap().getSlots(target.id), FIELDS.id), MODULE_REQUIRE_ID)
          ) {
            const firstArg = callArgs.length > 0 ? callArgs[0] : undefined;
            const referrer = getFieldOf(heap().getSlots(target.id), FIELDS.data);
            const referrerNode =
              getModuleNodeFast(referrer) ?? callTla(program, moduleNodeKey, [referrer]);
            const targets = getFieldOf(referrerNode, FIELD_TARGETS);
            if (
              typeof firstArg !== "string" ||
              NODE_BUILTINS.has(firstArg) ||
              lookup(targets, toCodeUnitSequence(firstArg)) === undefined
            ) {
              return crossing(
                "CallObjectAt",
                ["state", "n", "n", "n", "raw"],
                [STATE, func, thisValue, args, site],
              );
            }
          }
          const trap = getChainData(handler, "apply");
          if (trap === undefined || trap === null) {
            return callObjectAt(target, thisValue, callArgs, site);
          }
          if (trap instanceof NObj && isCallable(trap)) {
            return callObjectAt(
              trap,
              handler,
              [target, thisValue, createArrayFromList(callArgs)],
              site,
            );
          }
        }
      }
      return crossing(
        "CallObjectAt",
        ["state", "n", "n", "n", "raw"],
        [STATE, func, thisValue, args, site],
      );
    }
    return crossing(
      "CallObjectAt",
      ["state", "n", "n", "n", "raw"],
      [STATE, func, thisValue, args, site],
    );
  };
  const newSloppyEnvironment = (
    nativeHeap: NativeHeap,
    func: NObj,
    closure: number,
    thisValue: NativeValue,
  ) => {
    if (thisValue === undefined || thisValue === null) {
      const globalEnv = getNumber(nativeHeap.getField(FIELDS.globalEnv));
      return nativeHeap.allocFunctionEnvironment(
        closure,
        registers.constants.functionEnvironment,
        true,
        fromTla(nativeHeap.getEnvironmentField(globalEnv, "this")),
        func,
      );
    }
    const environment = newFunctionEnvironment(func, nativeHeap.getSlots(func.id), undefined);
    bindThis(environment, toObject(crossing("ToObject", ["state", "n"], [STATE, thisValue])));
    return environment;
  };
  const callFunctionObject = (
    h: NativeHeap,
    func: NObj,
    funcId: number,
    thisValue: NativeValue,
    args: NativeValue,
    site: Value,
  ): Result => {
    const callers = h.isCallersRead ? h.callers : h.getCallers();
    const frame =
      framePool.length > 0
        ? framePool.pop()!.reset(func, args, thisValue, site, callers, false)
        : new NFrame(func, args, thisValue, site, callers);
    h.callers = frame;
    h.isCallersRead = true;
    const prevRealmId = h.realmId;
    let info = h.funcCallInfo[funcId] as CachedFuncCallInfo | undefined;
    if (info === undefined) {
      info = getFuncCallInfo(h.slots[funcId] as Value);
      h.funcCallInfo[funcId] = info;
    }
    const funcRealmId = info.realmId;
    if (funcRealmId !== prevRealmId) enterRealm(funcRealmId);
    const envSize = h.environmentSize;
    let result: Result;
    if (info.isClassCtor) {
      result = crossing(
        "OrdinaryCallRun",
        ["state", "n", "n", "n"],
        [STATE, func, thisValue, args],
      );
    } else {
      const closure = info.closure;
      const priv = info.priv;
      let context: NCtx;
      let pooledCtx: NCtx | undefined;
      if (info.isBare) {
        const cachedCtx = info.bareCtx;
        if (cachedCtx !== undefined && cachedCtx.func === func) {
          context = cachedCtx;
        } else {
          context = new NCtx(closure, closure, priv, func, null);
          info.bareCtx = context;
        }
      } else {
        const modeKind = info.modeKind;
        const hasThis = modeKind !== 1;
        const environment =
          modeKind === 2 && !(thisValue instanceof NObj)
            ? newSloppyEnvironment(h, func, closure, thisValue)
            : h.allocFunctionEnvironment(
                closure,
                registers.constants.functionEnvironment,
                hasThis,
                hasThis ? thisValue : undefined,
                func,
              );
        context =
          ctxPool.length > 0
            ? ctxPool.pop()!.reset(environment, environment, priv, func, null)
            : new NCtx(environment, environment, priv, func, null);
        pooledCtx = context;
      }
      let callArgs: NativeValue[];
      if (Array.isArray(args)) {
        callArgs = args;
      } else if (
        args === registers.constants.emptyTuple ||
        (typeof args === "object" &&
          args !== null &&
          "kind" in args &&
          args.kind === "Function" &&
          args.functionClass === "tuple" &&
          args.range.length === 0)
      ) {
        callArgs = EMPTY_NATIVE_ARGS;
      } else {
        callArgs = toList(args);
      }
      const bodyId = info.bodyId;
      const cachedFrag = info.frag;
      let runRes: Result;
      if (cachedFrag !== undefined) {
        runRes = info.isResultRep
          ? (cachedFrag.run(HELPERS, cachedFrag.refs, STATE, func, context, callArgs, bodyId) as
              | NativeValue
              | typeof ABRUPT)
          : toResult(
              cachedFrag.run(HELPERS, cachedFrag.refs, STATE, func, context, callArgs, bodyId),
            );
      } else {
        const tableFrag = natives.calls[bodyId];
        if (tableFrag !== undefined && tableFrag !== null) {
          info.frag = tableFrag;
          info.isResultRep = tableFrag.rep === "result";
          runRes = info.isResultRep
            ? (tableFrag.run(HELPERS, tableFrag.refs, STATE, func, context, callArgs, bodyId) as
                | NativeValue
                | typeof ABRUPT)
            : toResult(
                tableFrag.run(HELPERS, tableFrag.refs, STATE, func, context, callArgs, bodyId),
              );
        } else {
          runRes = runCode(natives, bodyId, func, context, callArgs);
          const loadedFrag = natives.calls[bodyId];
          if (loadedFrag !== undefined && loadedFrag !== null) {
            info.frag = loadedFrag;
            info.isResultRep = loadedFrag.rep === "result";
          }
        }
      }
      if (runRes !== ABRUPT) {
        result = undefined;
      } else {
        const completion = registers.nativeHeap.completion;
        result = completion.type === "return" ? completion.value : ABRUPT;
      }
      if (
        pooledCtx !== undefined &&
        result !== ABRUPT &&
        registers.nativeHeap.envsHeld <= envSize &&
        ctxPool.length < 128
      ) {
        pooledCtx.clear();
        ctxPool.push(pooledCtx);
      }
    }
    const afterHeap = registers.nativeHeap;
    if (result === ABRUPT && afterHeap.completion.type === "tailcall") {
      throw new TlaStepEngineFallback("a tail call");
    }
    if (afterHeap.environmentSize !== envSize && afterHeap.envsHeld <= envSize) {
      afterHeap.truncateEnvironments(envSize);
    }
    if (funcRealmId !== prevRealmId) enterRealm(prevRealmId);
    afterHeap.callers = callers;
    afterHeap.isCallersRead = true;
    if (frame.tla === undefined && framePool.length < 128 && afterHeap.callers !== frame) {
      frame.clear();
      framePool.push(frame);
    }
    return result;
  };
  const callObjectAt = (
    func: NObj,
    thisValue: NativeValue,
    args: NativeValue,
    site: Value,
  ): Result => {
    const h = registers.nativeHeap;
    const funcId = func.id;
    const objectClass =
      h.objectValidEpoch[funcId] === h.objectEpoch ? h.objectClass[funcId]! : h.getClass(funcId);
    if (objectClass === "function") {
      return callFunctionObject(h, func, funcId, thisValue, args, site);
    }
    if (objectClass === "builtin") {
      return callBuiltinObject(h, func, funcId, thisValue, args, site);
    }
    return callOtherObject(objectClass, func, thisValue, args, site);
  };
  const enterRealm = (id: Value) => {
    const h = heap();
    if (id === h.realmId) return;
    const realms = h.getField(FIELDS.realms);
    const realm =
      typeof realms === "object" && realms.kind === "Function" && typeof id === "number"
        ? realms.range[id - 1]
        : undefined;
    if (realm === undefined) throw new TlaStepEngineFallback("a realm beyond the state's");
    h.realmId = id;
    h.setField("realm", getFieldOf(realm, FIELDS.intrinsics));
    h.setField("globalEnv", getFieldOf(realm, FIELDS.globalEnv));
  };
  const callBuiltinKey =
    program.context.environment.substitutions.get("CallBuiltin@ESRuntime") ??
    "CallBuiltin@ESRuntime";
  const stackTraceLimitKey =
    program.context.environment.substitutions.get("HostDefaultStackTraceLimit@ESRuntime") ??
    "HostDefaultStackTraceLimit@ESRuntime";
  const isModelCallBuiltin = callBuiltinKey.startsWith("ModelCallBuiltin@");
  const isProgramCallBuiltin =
    isModelCallBuiltin || callBuiltinKey.startsWith("ProgramCallBuiltin@");
  const hasClockRead = program.context.environment.definitions.has("ClockRead@ESRuntime");
  const hasRandomCall = program.context.environment.definitions.has("RandomCall@ESRuntime");
  const hasFormatStack = program.context.environment.definitions.has("FormatStack@ESRuntime");
  const hostFileLocationKey =
    program.context.environment.substitutions.get("HostFileLocation@ESRuntime") ??
    "HostFileLocation@ESRuntime";
  const hostEntryFramesKey =
    program.context.environment.substitutions.get("HostEntryFrames@ESRuntime") ??
    "HostEntryFrames@ESRuntime";
  const decodeStoredUnitsNode = (code: StoredCodeView, node: number): string | null | undefined => {
    const k = code.kinds[node];
    if (k === CODE_KINDS.Units) return code.texts[code.names[node]];
    if (k === CODE_KINDS.Identifier && code.texts[code.names[node]] === "Empty") return null;
    if (k === CODE_KINDS.Tuple) {
      const f = code.firsts[node];
      const c = code.counts[node];
      const ops = code.operands;
      const kinds = code.kinds;
      const names = code.names;
      const texts = code.texts;
      let out = "";
      for (let i = 0; i < c; i++) {
        const elem = ops[f + i];
        if (kinds[elem] !== CODE_KINDS.Number) return undefined;
        out += String.fromCharCode(Number(texts[names[elem]]));
      }
      return out;
    }
    if (k === CODE_KINDS.Apply && code.counts[node] === 1) {
      const opName = code.texts[code.names[node]];
      if (opName === "N") {
        const arg = code.operands[code.firsts[node]];
        if (code.kinds[arg] === CODE_KINDS.String) return code.texts[code.names[arg]];
      }
    }
    return undefined;
  };
  let cachedHostFileLocations: Map<number, string | null> | undefined;
  let cachedHostFileLocationsParsed = false;
  let cachedHostEntryFrames: string[] | null | undefined;
  const parseHostFileLocationsFast = () => {
    cachedHostFileLocationsParsed = true;
    const def = getTlaDefinition(program, hostFileLocationKey);
    const lazy = def !== undefined ? getStoredBody(def) : undefined;
    if (lazy === undefined) return;
    const code = lazy.stored.code;
    const body = lazy.stored.bodyNodes[lazy.tree];
    if (code.kinds[body] !== CODE_KINDS.Case) return;
    const hasOther = code.names[body] === 1;
    const count = code.counts[body];
    const armCount = (count - (hasOther ? 1 : 0)) >> 1;
    const first = code.firsts[body];
    const ops = code.operands;
    const kinds = code.kinds;
    const names = code.names;
    const texts = code.texts;
    const map = new Map<number, string | null>();
    for (let arm = 0; arm < armCount; arm++) {
      const cond = ops[first + 2 * arm];
      const rhs = ops[first + 2 * arm + 1];
      if (
        kinds[cond] !== CODE_KINDS.Apply ||
        code.counts[cond] !== 2 ||
        texts[names[cond]] !== "="
      ) {
        return;
      }
      const cf = code.firsts[cond];
      const lhs = ops[cf];
      const numNode = ops[cf + 1];
      if (kinds[lhs] !== CODE_KINDS.Identifier || kinds[numNode] !== CODE_KINDS.Number) return;
      const fid = Number(texts[names[numNode]]);
      const decoded = decodeStoredUnitsNode(code, rhs);
      if (decoded === undefined) return;
      map.set(fid, decoded);
    }
    cachedHostFileLocations = map;
  };
  const getHostFileLocation = (fileId: number): string | null => {
    if (!cachedHostFileLocationsParsed) parseHostFileLocationsFast();
    if (cachedHostFileLocations === undefined) cachedHostFileLocations = new Map();
    let loc = cachedHostFileLocations.get(fileId);
    if (loc === undefined) {
      const val = callTla(program, hostFileLocationKey, [fileId]);
      loc = valuesEqual(val, registers.constants.empty) ? null : unitsToString(val);
      cachedHostFileLocations.set(fileId, loc);
    }
    return loc;
  };
  const getHostEntryFrames = (): string[] | null => {
    if (cachedHostEntryFrames === undefined) {
      const isKnown = !valuesEqual(
        callTla(program, hostEntryFramesKey, [false]),
        registers.constants.empty,
      );
      const isAsync =
        isKnown &&
        cross(program, "IsAsyncGraph@ESRuntime", ["state", "raw", "raw"], "raw", [
          STATE,
          createTuple([1]),
          EMPTY_SET,
        ]) === true;
      const frames = callTla(program, hostEntryFramesKey, [isAsync]);
      cachedHostEntryFrames = valuesEqual(frames, registers.constants.empty)
        ? null
        : getList(frames).map(unitsToString);
    }
    return cachedHostEntryFrames;
  };
  const getStackHolder = (start: NativeValue): NObj | undefined => {
    let current = start;
    while (current instanceof NObj) {
      const currentClass = heap().getClass(current.id);
      if (currentClass === "proxy") return undefined;
      if (currentClass === "error") return current;
      const slots = heap().getSlots(current.id);
      if (getField(slots, FIELD_TRACE) !== undefined || getField(slots, FIELD_STACK) !== undefined)
        return current;
      current = heap().getProto(current.id);
    }
    return undefined;
  };
  const formatStackNative = (errorObj: NObj, trace: Value, limit: number): string | typeof NONE => {
    if (getField(trace, FIELDS.realm) !== 1 || heap().realmId !== 1) return NONE;
    const h = heap();
    const gErr = getChainData(intrinsic("GlobalObject"), "Error");
    if (gErr === NONE) return NONE;
    if (gErr !== undefined && gErr !== null) {
      if (!(gErr instanceof NObj)) return NONE;
      const p = getChainData(gErr, "prepareStackTrace");
      if (p === NONE || isCallable(p)) return NONE;
    }
    const q = getChainData(intrinsic("Error"), "prepareStackTrace");
    if (q === NONE || isCallable(q)) return NONE;
    let chain: NativeValue = errorObj;
    while (chain instanceof NObj) {
      if (h.getClass(chain.id) === "proxy") return NONE;
      chain = h.getProto(chain.id);
    }
    const getErrorData = (start: NObj, prop: string): NativeValue | typeof NONE => {
      let cur: NativeValue = start;
      while (cur instanceof NObj) {
        const cls = h.getClass(cur.id);
        if (GET_EXOTIC.has(cls)) return NONE;
        const own = h.getOwn(cur.id, prop);
        if (own !== undefined) return isData(own) ? own.value : NONE;
        if (prop === "message" && getField(h.getSlots(cur.id), FIELD_HOST_MESSAGE) !== undefined)
          return NONE;
        cur = h.getProto(cur.id);
      }
      return undefined;
    };
    const nameVal = getErrorData(errorObj, "name");
    if (nameVal === NONE || (nameVal !== undefined && typeof nameVal !== "string")) return NONE;
    const msgVal = getErrorData(errorObj, "message");
    if (msgVal === NONE || (msgVal !== undefined && typeof msgVal !== "string")) return NONE;
    const nameStr = nameVal === undefined ? "Error" : nameVal;
    const msgStr = msgVal === undefined ? "" : msgVal;
    const header = nameStr === "" ? msgStr : msgStr === "" ? nameStr : `${nameStr}: ${msgStr}`;
    if (limit === 0) return header;

    const empty = registers.constants.empty;
    const nullVal = registers.constants.nullValue;
    const globalObjId = intrinsic("GlobalObject").id;

    const ownDataValue = (objId: number, key: NKey): NativeValue | typeof ABSENT => {
      const d = h.getOwn(objId, key);
      return d !== undefined && isData(d) ? d.value : ABSENT;
    };
    const dataOnChainStr = (objId: number, key: string): string | undefined => {
      let cur: NativeValue = h.getRef(objId);
      while (cur instanceof NObj) {
        if (h.getClass(cur.id) === "proxy") return undefined;
        const d = h.getOwn(cur.id, key);
        if (d !== undefined) {
          return isData(d) && typeof d.value === "string" ? d.value : undefined;
        }
        cur = h.getProto(cur.id);
      }
      return undefined;
    };
    const literalName = (naming: Value): string | typeof NONE => {
      const sfi = getFieldOf(naming, FIELD_SFI);
      const sfiStr = unitsToString(sfi);
      if (sfiStr.length > 0) return sfiStr;
      const inf = getFieldOf(naming, FIELD_INFERRED);
      if (valuesEqual(inf, empty)) return NONE;
      return unitsToString(inf);
    };
    const sfiNameOf = (fnVal: NativeValue): string | typeof NONE => {
      if (!(fnVal instanceof NObj)) return NONE;
      const cls = h.getClass(fnVal.id);
      const fSlots = h.getSlots(fnVal.id);
      if (cls === "builtin") return unitsToString(getFieldOf(fSlots, FIELD_INITIAL_NAME));
      if (cls === "function") {
        const body = getField(fSlots, FIELDS.body);
        const naming = body !== undefined ? getField(body, FIELD_NAMING) : undefined;
        if (naming !== undefined) return literalName(naming);
      }
      return NONE;
    };
    const functionName = (fId: number): string | typeof NONE => {
      const cls = h.getClass(fId);
      const fSlots = h.getSlots(fId);
      const ownName = h.getOwn(fId, "name");
      const isStr = ownName !== undefined && isData(ownName) && typeof ownName.value === "string";
      if (cls === "builtin") {
        return isStr
          ? (ownName.value as string)
          : unitsToString(getFieldOf(fSlots, FIELD_INITIAL_NAME));
      }
      if (cls === "function") {
        const body = getField(fSlots, FIELDS.body);
        const naming = body !== undefined ? getField(body, FIELD_NAMING) : undefined;
        if (naming === undefined) return NONE;
        const nk = getFieldOf(naming, FIELD_NAMING);
        if (nk === "instanceInit" || nk === "staticInit") {
          return unitsToString(getFieldOf(naming, FIELD_SFI));
        }
        if (isStr && ((ownName.value as string).length > 0 || nk !== "anonymous")) {
          return ownName.value as string;
        }
        let lookupMode = getField(fSlots, FIELD_NAME_LOOKUP);
        if (lookupMode === undefined) {
          const ownKeys = h.getOwnKeys(fId);
          let added = 0;
          for (let ki = 0; ki < ownKeys.length; ki++) {
            const k = ownKeys[ki];
            if (typeof k === "string" && getBucket(k) >= 0) continue;
            if (
              k !== "length" &&
              k !== "name" &&
              k !== "prototype" &&
              k !== "arguments" &&
              k !== "caller"
            ) {
              added++;
            }
          }
          lookupMode = added >= 16 ? "unknown" : "fast";
        }
        if (lookupMode === "slow") {
          const read = dataOnChainStr(fId, "name");
          return read !== undefined ? read : literalName(naming);
        }
        const lit = literalName(naming);
        if (lit === NONE) return NONE;
        if (lookupMode === "fast") return lit;
        const read = dataOnChainStr(fId, "name");
        return read !== undefined && read === lit ? lit : NONE;
      }
      return NONE;
    };
    const constructorName = (objId: number): string | typeof NONE => {
      // ChainConstructorName
      let a: string | typeof NONE | undefined;
      let cur: NativeValue = h.getRef(objId);
      while (cur instanceof NObj) {
        if (h.getClass(cur.id) === "proxy") break;
        const tag = ownDataValue(cur.id, toStringTagSymbol);
        if (typeof tag === "string") {
          a = tag;
          break;
        }
        if (cur.id !== objId) {
          const c = ownDataValue(cur.id, "constructor");
          if (c instanceof NObj) {
            const cCls = h.getClass(c.id);
            if (cCls === "function" || cCls === "builtin") {
              const sn = sfiNameOf(c);
              if (sn === NONE) return NONE;
              if (sn !== "" && sn !== "Object") {
                a = sn;
                break;
              }
            }
          }
        }
        cur = h.getProto(cur.id);
      }
      const cls = h.getClass(objId);
      if (a === undefined) {
        if (cls === "ordinary") a = "Object";
        else if (cls === "error") a = "Error";
        else if (Object.hasOwn(STACK_NATURAL_NAMES, cls)) a = STACK_NATURAL_NAMES[cls];
        else return NONE;
      }
      // MapConstructorName
      const oSlots = h.getSlots(objId);
      let b: string | typeof NONE;
      const madeBy = getField(oSlots, FIELD_MADE_BY);
      if (madeBy !== undefined) {
        const maker = valuesEqual(madeBy, empty) ? NONE : literalName(madeBy);
        if (maker === NONE) return NONE;
        b = maker === "Object" ? "" : maker;
      } else if (cls === "ordinary" || cls === "error") {
        b = "";
      } else if (cls === "generator") {
        const ctx = getFieldOf(oSlots, FIELDS.ctx);
        const sn = sfiNameOf(fromTla(getFieldOf(ctx, FIELDS.fn)));
        if (sn === NONE) return NONE;
        b = sn === "Object" ? "" : sn;
      } else if (Object.hasOwn(STACK_NATURAL_NAMES, cls)) {
        b = STACK_NATURAL_NAMES[cls];
      } else {
        return NONE;
      }
      return b === "" || b === a ? a : NONE;
    };
    const typeName = (v: NativeValue): string | typeof NONE => {
      if (typeof v === "number") return "Number";
      if (typeof v === "string") return "String";
      if (typeof v === "boolean") return "Boolean";
      if (v instanceof NSym) return "Symbol";
      if (isBigInt(v)) return "BigInt";
      if (!(v instanceof NObj)) return NONE;
      const cls = h.getClass(v.id);
      if (cls === "proxy") return "Proxy";
      if (cls === "function" || cls === "builtin") {
        const fn = functionName(v.id);
        if (fn === NONE) return NONE;
        if (fn !== "") return fn;
      }
      return constructorName(v.id);
    };
    const holdsFunction = (d: NDesc, fId: number): boolean =>
      isData(d)
        ? d.value instanceof NObj && d.value.id === fId
        : (d.get instanceof NObj && d.get.id === fId) ||
          (d.set instanceof NObj && d.set.id === fId);
    const inferMethodName = (start: NObj, fId: number): string | typeof NONE => {
      let count = 0;
      let key = "";
      let cur: NativeValue = start;
      while (cur instanceof NObj) {
        const cls = h.getClass(cur.id);
        if (cls === "proxy") break;
        if (cls === "string" || cls === "typedArray" || cls === "module") return NONE;
        const keys = h.getOwnKeys(cur.id);
        for (let ki = 0; ki < keys.length; ki++) {
          const k = keys[ki];
          if (typeof k !== "string" || getBucket(k) >= 0) continue;
          const d = h.getOwn(cur.id, k);
          if (d !== undefined && d.enumerable === true && holdsFunction(d, fId)) {
            if (count === 0) {
              count = 1;
              key = k;
            } else if (key !== k) {
              count = 2;
              key = "";
            }
          }
        }
        cur = h.getProto(cur.id);
      }
      return count === 1 ? key : "";
    };
    const lookupMethodName = (start: NObj, fId: number, name: string): string | typeof NONE => {
      if (name === "") return inferMethodName(start, fId);
      let cur: NativeValue = start;
      while (cur instanceof NObj) {
        if (h.getClass(cur.id) === "proxy") break;
        const d = h.getOwn(cur.id, name);
        if (d !== undefined) {
          return holdsFunction(d, fId) ? name : inferMethodName(start, fId);
        }
        cur = h.getProto(cur.id);
      }
      return inferMethodName(start, fId);
    };
    const methodName = (fId: number, v: NativeValue): string | typeof NONE => {
      const fClass = h.getClass(fId);
      const fSlots = h.getSlots(fId);
      let naming: Value | undefined;
      if (fClass === "function") {
        const body = getField(fSlots, FIELDS.body);
        naming = body !== undefined ? getField(body, FIELD_NAMING) : undefined;
        if (naming !== undefined) {
          const nk = getFieldOf(naming, FIELD_NAMING);
          if (nk === "instanceInit" || nk === "staticInit") return "";
        }
      }
      let start: NObj;
      if (typeof v === "number") start = intrinsic("NumberPrototype");
      else if (typeof v === "string") start = intrinsic("StringPrototype");
      else if (typeof v === "boolean") start = intrinsic("BooleanPrototype");
      else if (v instanceof NSym) start = intrinsic("SymbolPrototype");
      else if (isBigInt(v)) start = intrinsic("BigIntPrototype");
      else if (v instanceof NObj) start = v;
      else return NONE;
      let literal: string;
      if (fClass === "builtin") {
        literal = unitsToString(getFieldOf(fSlots, FIELD_INITIAL_NAME));
      } else if (naming !== undefined) {
        literal = unitsToString(getFieldOf(naming, FIELD_SFI));
      } else {
        return NONE;
      }
      if (literal.length > 4 && (literal.startsWith("get ") || literal.startsWith("set "))) {
        return lookupMethodName(start, fId, literal.slice(4));
      }
      if (literal.length > 0) return lookupMethodName(start, fId, literal);
      if (fClass === "builtin") return inferMethodName(start, fId);
      const inferredVal = getFieldOf(naming!, FIELD_INFERRED);
      if (!valuesEqual(inferredVal, empty)) {
        const infStr = unitsToString(inferredVal);
        const dot = infStr.lastIndexOf(".");
        return lookupMethodName(start, fId, dot >= 0 ? infStr.slice(dot + 1) : infStr);
      }
      const inf = inferMethodName(start, fId);
      if (inf === NONE) return NONE;
      // KeysHolding(s, start, f) \subseteq {inf}
      let cur: NativeValue = start;
      while (cur instanceof NObj) {
        const cls = h.getClass(cur.id);
        if (cls === "proxy") break;
        if (cls === "string" || cls === "typedArray" || cls === "module") return NONE;
        const keys = h.getOwnKeys(cur.id);
        for (let ki = 0; ki < keys.length; ki++) {
          const k = keys[ki];
          if (typeof k !== "string") continue;
          const d = h.getOwn(cur.id, k);
          if (d !== undefined && holdsFunction(d, fId) && k !== inf) return NONE;
        }
        cur = h.getProto(cur.id);
      }
      return inf;
    };
    const locationText = (pos: Value): string | typeof NONE => {
      const list = getList(pos);
      if (list.length !== 4) return NONE;
      const fileId = (list[0] as number) * 65536 + (list[1] as number);
      const loc = getHostFileLocation(fileId);
      if (loc === null) return NONE;
      return `${loc}:${list[2] as number}:${list[3] as number}`;
    };
    const callText = (
      fId: number,
      thisVal: NativeValue,
      isNew: boolean,
      loc: string,
    ): string | typeof NONE => {
      const name = functionName(fId);
      if (name === NONE) return NONE;
      const isTop =
        thisVal === undefined ||
        thisVal === null ||
        (thisVal instanceof NObj && thisVal.id === globalObjId);
      if (!isNew && !isTop) {
        const tn = typeName(thisVal);
        if (tn === NONE) return NONE;
        const mn = methodName(fId, thisVal);
        if (mn === NONE) return NONE;
        if (name !== "") {
          const isId = isAsciiIdentifier(name);
          if (isId === NONE) return NONE;
          const prefix = isId && tn !== "" && tn !== name ? `${tn}.` : "";
          const endsWithMn =
            mn === "" ||
            name === mn ||
            (name.length > mn.length &&
              name.endsWith(mn) &&
              (name.charCodeAt(name.length - mn.length - 1) === 32 ||
                name.charCodeAt(name.length - mn.length - 1) === 46));
          const suffix = !endsWithMn ? ` [as ${mn}]` : "";
          return `${prefix}${name}${suffix} (${loc})`;
        }
        const prefix = tn !== "" ? `${tn}.` : "";
        return `${prefix}${mn !== "" ? mn : "<anonymous>"} (${loc})`;
      }
      if (isNew) {
        return `new ${name === "" ? "<anonymous>" : name} (${loc})`;
      }
      return name !== "" ? `${name} (${loc})` : loc;
    };

    let e = getFieldOf(trace, FIELDS.callers);
    const atVal = getField(trace, FIELD_AT);
    let pos: Value = atVal !== undefined ? atVal : registers.constants.emptyTuple;
    let skipping = atVal === undefined;
    const target = getFieldOf(trace, FIELDS.target);
    const targetIsEmpty = valuesEqual(target, empty);
    const lines: string[] = [];

    const visitFrame = (
      kind: "function" | "builtin" | "default" | "top" | "host",
      fId: number,
      fTla: Value | undefined,
      thisVal: NativeValue,
      isNew: boolean,
      framePos: Value,
      hostText?: string,
    ): boolean => {
      if (lines.length >= limit) return true;
      if (skipping) {
        if (
          targetIsEmpty ||
          ((kind === "function" || kind === "builtin" || kind === "default") &&
            fTla !== undefined &&
            valuesEqual(fTla, target))
        ) {
          skipping = false;
        }
        return true;
      }
      let line: string | typeof NONE;
      if (kind === "host") {
        line = hostText!;
      } else if (kind === "top") {
        line = locationText(framePos);
      } else if (kind === "builtin") {
        line = callText(fId, thisVal, isNew, "<anonymous>");
      } else if (kind === "default") {
        const loc = locationText(getFieldOf(h.getSlots(fId), FIELDS.data));
        line = loc === NONE ? NONE : callText(fId, thisVal, isNew, loc);
      } else {
        const loc = locationText(framePos);
        line = loc === NONE ? NONE : callText(fId, thisVal, isNew, loc);
      }
      if (line === NONE) return false;
      lines.push(line);
      return true;
    };

    while (lines.length < limit) {
      if (valuesEqual(e, nullVal)) {
        const task = getFieldOf(trace, FIELDS.task);
        const taskKind = getFieldOf(task, FIELDS.kind);
        if (taskKind === "main") {
          if (!visitFrame("top", -1, undefined, undefined, false, pos)) return NONE;
          if (lines.length < limit) {
            const entryFrames = getHostEntryFrames();
            if (entryFrames === null) return NONE;
            for (let ei = 0; ei < entryFrames.length && lines.length < limit; ei++) {
              visitFrame(
                "host",
                -1,
                undefined,
                undefined,
                false,
                registers.constants.emptyTuple,
                entryFrames[ei],
              );
            }
          }
        } else if (taskKind === "reaction" && getList(pos).length === 0) {
          if (getFieldOf(task, FIELD_MAY_HAVE_ASYNC_FRAMES) === true) return NONE;
        } else {
          return NONE;
        }
        break;
      }
      const fTla = getFieldOf(e, FIELDS.f);
      const fNative = fromTla(fTla);
      if (!(fNative instanceof NObj)) return NONE;
      const fId = fNative.id;
      const thisVal = fromTla(getFieldOf(e, FIELDS.this));
      const isNew = getFieldOf(e, FIELD_IS_NEW) === true;
      const nextE = getFieldOf(e, FIELDS.next);
      const site = getFieldOf(e, FIELD_SITE);
      const oClass = h.getClass(fId);
      if (oClass === "function") {
        if (!visitFrame("function", fId, fTla, thisVal, isNew, pos)) return NONE;
      } else if (oClass === "builtin") {
        let bInfo = h.funcCallInfo[fId] as CachedBuiltinCallInfo | undefined;
        if (bInfo === undefined) {
          bInfo = getBuiltinCallInfo(h.getSlots(fId));
          h.funcCallInfo[fId] = bInfo;
        }
        const bBuiltin = bInfo.builtin;
        const bMethod = bInfo.method;
        if (
          (bBuiltin === "Function" && (bMethod === "call" || bMethod === "apply")) ||
          (bBuiltin === "Reflect" && (bMethod === "apply" || bMethod === "construct"))
        ) {
          // HiddenBuiltins: skip
        } else if (
          bBuiltin === "Generator" &&
          (bMethod === "next" || bMethod === "return" || bMethod === "throw")
        ) {
          return NONE;
        } else if (isShownStackBuiltin(bBuiltin, bMethod)) {
          if (!visitFrame("builtin", fId, fTla, thisVal, isNew, pos)) return NONE;
        } else if (bBuiltin === "Class" && bMethod === "default") {
          if (thisVal instanceof NObj && thisVal.id === fId) {
            if (!visitFrame("default", fId, fTla, thisVal, isNew, pos)) return NONE;
          }
        } else if (skipping && !targetIsEmpty && !valuesEqual(fTla, target)) {
          // Skipping until target frame
        } else {
          return NONE;
        }
      } else if (skipping && !targetIsEmpty && !valuesEqual(fTla, target)) {
        // Skipping until target frame
      } else {
        return NONE;
      }
      e = nextE;
      pos = site;
    }
    return lines.length === 0 ? header : `${header}\n    at ${lines.join("\n    at ")}`;
  };
  const hostBuiltinModuleKey =
    program.context.environment.substitutions.get("HostBuiltinModule@ESRuntime") ??
    "HostBuiltinModule@ESRuntime";
  const hasHostBuiltinModule = program.context.environment.definitions.has(hostBuiltinModuleKey);
  const hostProcessKey =
    program.context.environment.substitutions.get("HostProcess@ESRuntime") ??
    "HostProcess@ESRuntime";
  let cachedHostProcessKnown: boolean | undefined;
  let cachedHostProcessKeys: Set<string> | undefined;
  const isHostProcessKnown = (): boolean => {
    if (cachedHostProcessKnown === undefined) {
      cachedHostProcessKnown = callTla(program, hostProcessKey, ["known"]) === true;
    }
    return cachedHostProcessKnown;
  };
  const getHostProcessKeys = (): Set<string> => {
    if (cachedHostProcessKeys === undefined) {
      const keysVal = callTla(program, hostProcessKey, ["keys"]);
      const set = new Set<string>();
      if (typeof keysVal === "object" && keysVal.kind === "Set") {
        for (let i = 0; i < keysVal.elements.length; i++) {
          set.add(unitsToString(keysVal.elements[i]));
        }
      }
      cachedHostProcessKeys = set;
    }
    return cachedHostProcessKeys;
  };
  const clockRead = (clock: "date" | "perf"): Value => {
    const timeRecord = heap().getField(FIELDS.time);
    const nodesFn = getFunction(getFieldOf(timeRecord, FIELDS.nodes));
    const boundsFn = getFunction(getFieldOf(timeRecord, FIELD_BOUNDS));
    const last = getNumber(getFieldOf(timeRecord, FIELD_LAST));
    const existingIds = new Set<number>();
    for (let i = 0; i < nodesFn.domain.length; i++) {
      existingIds.add(getNumber(nodesFn.domain[i]));
    }
    let k = 1;
    while (existingIds.has(k)) k++;
    const oldCount = boundsFn.domain.length;
    const oldKeys: number[] = Array.from({ length: oldCount });
    let zeroIdx = -1;
    let lastIdx = -1;
    for (let i = 0; i < oldCount; i++) {
      const key = getNumber(boundsFn.domain[i]);
      oldKeys[i] = key;
      if (key === 0) zeroIdx = i;
      if (key === last) lastIdx = i;
    }
    const dMatrix: ClockBoundNative[][] = Array.from({ length: oldCount });
    for (let i = 0; i < oldCount; i++) {
      const rowFn = getFunction(boundsFn.range[i]);
      const row: ClockBoundNative[] = Array.from({ length: oldCount });
      for (let j = 0; j < oldCount; j++) {
        row[j] = clockBoundFromTla(rowFn.range[j]);
      }
      dMatrix[i] = row;
    }
    const up0: ClockBoundNative = {
      isInf: false,
      c: clock === "perf" ? CLOCK_TOP_C : CLOCK_RANGE_C,
      ns: true,
      tla: undefined,
    };
    const down0: ClockBoundNative =
      clock === "perf"
        ? CLOCK_ZERO_NATIVE
        : { isInf: false, c: CLOCK_RANGE_C, ns: true, tla: undefined };
    const newRow: ClockBoundNative[] = Array.from({ length: oldCount });
    const zeroRow = dMatrix[zeroIdx];
    for (let j = 0; j < oldCount; j++) {
      newRow[j] = clockSumNative(up0, zeroRow[j]);
    }
    const newCol: ClockBoundNative[] = Array.from({ length: oldCount });
    const useLast = clock === "perf" && lastIdx >= 0 && lastIdx !== zeroIdx;
    for (let i = 0; i < oldCount; i++) {
      const via0 = clockSumNative(dMatrix[i][zeroIdx], down0);
      newCol[i] = useLast ? clockMinNative(via0, dMatrix[i][lastIdx]) : via0;
    }
    let insertAt = oldCount;
    for (let i = 0; i < oldCount; i++) {
      if (k < oldKeys[i]) {
        insertAt = i;
        break;
      }
    }
    const newCount = oldCount + 1;
    const newDomain: Value[] = Array.from({ length: newCount });
    for (let i = 0; i < insertAt; i++) newDomain[i] = oldKeys[i];
    newDomain[insertAt] = k;
    for (let i = insertAt; i < oldCount; i++) newDomain[i + 1] = oldKeys[i];
    const zeroBoundTla = clockBoundToTla(CLOCK_ZERO_NATIVE);
    const newBoundsRange: Value[] = Array.from({ length: newCount });
    for (let ni = 0; ni < newCount; ni++) {
      const rowValues: Value[] = Array.from({ length: newCount });
      if (ni === insertAt) {
        for (let nj = 0; nj < insertAt; nj++) rowValues[nj] = clockBoundToTla(newRow[nj]);
        rowValues[insertAt] = zeroBoundTla;
        for (let nj = insertAt; nj < oldCount; nj++) {
          rowValues[nj + 1] = clockBoundToTla(newRow[nj]);
        }
      } else {
        const oi = ni < insertAt ? ni : ni - 1;
        const origRow = dMatrix[oi];
        const colI = newCol[oi];
        for (let nj = 0; nj < newCount; nj++) {
          if (nj === insertAt) {
            rowValues[nj] = clockBoundToTla(colI);
          } else {
            const oj = nj < insertAt ? nj : nj - 1;
            rowValues[nj] = clockBoundToTla(
              clockMinNative(origRow[oj], clockSumNative(colI, newRow[oj])),
            );
          }
        }
      }
      newBoundsRange[ni] = createSortedFunction(newDomain, rowValues);
    }
    const newBounds = createSortedFunction(newDomain, newBoundsRange);
    const zeroBigInt = rawBigIntToTla(0n);
    const newNode = createRecord([
      ["clock", clock],
      ["kind", "read"],
      ["p", 0],
      ["n", 0],
      ["c", zeroBigInt],
    ]);
    let nodeInsertAt = nodesFn.domain.length;
    for (let i = 0; i < nodesFn.domain.length; i++) {
      if (k < getNumber(nodesFn.domain[i])) {
        nodeInsertAt = i;
        break;
      }
    }
    const newNodesDomain: Value[] = Array.from({ length: nodesFn.domain.length + 1 });
    const newNodesRange: Value[] = Array.from({ length: nodesFn.range.length + 1 });
    for (let i = 0; i < nodeInsertAt; i++) {
      newNodesDomain[i] = nodesFn.domain[i];
      newNodesRange[i] = nodesFn.range[i];
    }
    newNodesDomain[nodeInsertAt] = k;
    newNodesRange[nodeInsertAt] = newNode;
    for (let i = nodeInsertAt; i < nodesFn.domain.length; i++) {
      newNodesDomain[i + 1] = nodesFn.domain[i];
      newNodesRange[i + 1] = nodesFn.range[i];
    }
    let isContiguousNodes = true;
    for (let i = 0; i < newNodesDomain.length; i++) {
      if (newNodesDomain[i] !== i + 1) {
        isContiguousNodes = false;
        break;
      }
    }
    const newNodes = isContiguousNodes
      ? createTuple(newNodesRange)
      : createSortedFunction(newNodesDomain, newNodesRange);
    const nextLast = clock === "perf" ? k : last;
    let nextTime = updateFunction(timeRecord, ["nodes"], 0, () => newNodes);
    nextTime = updateFunction(nextTime, ["bounds"], 0, () => newBounds);
    if (nextLast !== last) nextTime = updateFunction(nextTime, ["last"], 0, () => nextLast);
    heap().setField("time", nextTime);
    return createRecord([
      ["type", "number"],
      ["host", "clock"],
      ["clock", clock],
      ["p", k],
      ["n", 0],
      ["c", zeroBigInt],
    ]);
  };
  const randomCall = (): Value => {
    const mathObj = intrinsic("Math");
    const slots = heap().getSlots(mathObj.id);
    const last = getField(slots, FIELD_RANDOMS) ?? 0;
    const id = getNumber(last) + 1;
    const held = getField(slots, FIELD_HELD_RANDOMS);
    const randomState = getFieldOf(slots, FIELD_RANDOM_STATE);
    heap().setSlots(
      mathObj.id,
      createRecord([
        ["randomState", randomState],
        ["randoms", id],
        ["keptRandoms", getField(slots, FIELD_KEPT_RANDOMS) ?? last],
        ...(held === undefined ? [] : [["heldRandoms", held] satisfies [string, Value]]),
      ]),
    );
    return createRecord([
      ["type", "number"],
      ["host", "random"],
      ["id", id],
    ]);
  };
  const runHostReceiverBuiltin = (
    builtin: string,
    method: string,
    thisValue: Value,
    args: NativeValue[],
  ): Result | typeof NONE => {
    if (!hasRandomCall) return NONE;
    if (getField(thisValue, FIELDS.host) !== "random") return NONE;
    const type = getField(thisValue, FIELDS.type);
    if (builtin === "Number" && method === "toString" && type === "number") {
      const a1 = args.length > 0 ? args[0] : undefined;
      let radix: number;
      if (a1 === undefined) {
        radix = 10;
      } else if (typeof a1 === "number" && Number.isFinite(a1)) {
        radix = Math.trunc(a1);
        if (radix < 2 || radix > 36) return NONE;
      } else {
        return NONE;
      }
      return createRecord([
        ["type", "string"],
        ["host", "random"],
        [
          "parts",
          createTuple([
            createRecord([
              [
                "marker",
                createRecord([
                  ["id", getFieldOf(thisValue, FIELDS.id)],
                  [
                    "ops",
                    createTuple([
                      createRecord([
                        ["op", "toString"],
                        ["args", createTuple([radix])],
                      ]),
                    ]),
                  ],
                ]),
              ],
            ]),
          ]),
        ],
      ]);
    }
    if (builtin === "String" && method === "slice" && type === "string") {
      const parts = getList(getFieldOf(thisValue, FIELDS.parts));
      if (parts.length !== 1) return NONE;
      const marker = getField(parts[0], FIELD_MARKER);
      if (marker === undefined) return NONE;
      const a1 = args.length > 0 ? args[0] : undefined;
      const a2 = args.length > 1 ? args[1] : undefined;
      const st =
        a1 === undefined
          ? 0
          : typeof a1 === "number" && Number.isFinite(a1)
            ? Math.trunc(a1)
            : undefined;
      if (st === undefined || st < -0x7fffffff || st > 0x7fffffff) return NONE;
      let bounds: Value[];
      if (a2 === undefined) {
        bounds = [st];
      } else if (typeof a2 === "number" && Number.isFinite(a2)) {
        const en = Math.trunc(a2);
        if (en < -0x7fffffff || en > 0x7fffffff) return NONE;
        bounds = [st, en];
      } else {
        return NONE;
      }
      const prevOps = getList(getFieldOf(marker, FIELD_OPS));
      const nextOps = createTuple([
        ...prevOps,
        createRecord([
          ["op", "slice"],
          ["args", createTuple(bounds)],
        ]),
      ]);
      const nextMarker = updateFunction(marker, ["ops"], 0, () => nextOps);
      return createRecord([
        ["type", "string"],
        ["host", "random"],
        ["parts", createTuple([createRecord([["marker", nextMarker]])])],
      ]);
    }
    return NONE;
  };
  const crossBuiltin = (frame: NFrame, operator: string, id: Value) => {
    const caller = getFrameTla(frame);
    const receiver = getFieldOf(caller, FIELDS.this);
    const undefinedValue = registers.constants.undefinedValue;
    return crossResult(program, operator, BUILTIN_REPS, [
      STATE,
      getFieldOf(caller, FIELDS.f),
      id,
      frame.isNew ? undefinedValue : receiver,
      getFieldOf(caller, FIELDS.args),
      frame.isNew ? receiver : undefinedValue,
    ]);
  };
  const callBuiltinWithInfo = (frame: NFrame, info: CachedBuiltinCallInfo): Result => {
    const func = frame.func;
    const id = info.id;
    if (!isProgramCallBuiltin) return crossBuiltin(frame, callBuiltinKey, id);
    const builtin = info.builtin;
    const method = info.method;
    if (info.isLegacyRegExp) {
      return crossBuiltin(frame, callBuiltinKey, id);
    }
    const thisValue = frame.isNew ? undefined : frame.this;
    const newTarget = frame.isNew ? frame.this : undefined;
    const args = Array.isArray(frame.args) ? frame.args : toList(frame.args);
    for (let i = 0; i < args.length; i++) {
      if (isHostValue(args[i])) return crossBuiltin(frame, callBuiltinKey, id);
    }
    if (isHostValue(thisValue)) {
      const hostResult = runHostReceiverBuiltin(builtin, method, thisValue as Value, args);
      if (hostResult !== NONE) return hostResult;
      return crossBuiltin(frame, callBuiltinKey, id);
    }
    if (
      isModelCallBuiltin &&
      info.isMutator &&
      thisValue instanceof NObj &&
      thisValue.id <= heap().objectMark
    ) {
      heap().isWritten = true;
    }
    const native =
      builtin === "Class" && method === "default"
        ? constructByDefault(func, args, newTarget)
        : (builtin === "Error" && method === "constructor") || builtin === "NativeError"
          ? constructError(func, args, newTarget)
          : builtin === "Module"
            ? runModuleBuiltin(method, func, thisValue, args, newTarget)
            : builtin === "Promise"
              ? runPromiseBuiltin(method, func, thisValue, args, newTarget)
              : builtin === "Await"
                ? runAwaitBuiltin(method, func, args)
                : runBuiltin(builtin, method, thisValue, args, newTarget);
    if (native !== NONE) return native;
    const operator = PROGRAM_METHODS.has(method) ? undefined : builtinOperators.get(builtin);
    if (operator === undefined) {
      return crossBuiltin(frame, "ProgramCallBuiltin@ProgramCode", id);
    }
    return crossBuiltin(frame, operator, method);
  };
  const callBuiltin = (frame: NFrame): Result => {
    const h = heap();
    const funcId = frame.func.id;
    let bInfo = h.funcCallInfo[funcId] as CachedBuiltinCallInfo | undefined;
    if (bInfo === undefined) {
      bInfo = getBuiltinCallInfo(h.getSlots(funcId));
      h.funcCallInfo[funcId] = bInfo;
    }
    return callBuiltinWithInfo(frame, bInfo);
  };
  const runPrimitiveMethod = (
    builtin: string,
    method: string,
    thisValue: NativeValue,
    args: NativeValue[],
  ): Result | typeof NONE => {
    if (!args.every(isOptionalStringOrNumber)) return NONE;
    const first = args.length > 0 ? args[0] : undefined;
    const second = args.length > 1 ? args[1] : undefined;
    if (builtin === "String" && method === "fromCharCode" && args.length <= 1024) {
      if (args.every((argument) => typeof argument === "number")) {
        return String.fromCharCode(...(args as number[]));
      }
      return NONE;
    }
    if (builtin === "String" && typeof thisValue === "string") {
      switch (method) {
        case "at":
        case "charAt":
        case "charCodeAt":
        case "codePointAt":
          return isOptionalNumber(first) ? thisValue[method](first ?? 0) : NONE;
        case "includes":
        case "startsWith":
        case "endsWith":
        case "indexOf":
        case "lastIndexOf":
          return typeof first === "string" && isOptionalNumber(second)
            ? thisValue[method](first, second)
            : NONE;
        case "replace": {
          if (typeof first !== "string" || typeof second !== "string") return NONE;
          if (second.includes("$") && thisValue.length * second.length > SUBSTITUTION_UNITS_LIMIT) {
            return NONE;
          }
          const replaced = thisValue.replace(first, second);
          return replaced.length > SUBSTITUTION_UNITS_LIMIT ? NONE : replaced;
        }
        case "split":
          if (
            (first === undefined || typeof first === "string") &&
            (second === undefined ||
              (typeof second === "number" &&
                Number.isInteger(second) &&
                second >= 0 &&
                second <= 0xffffffff))
          ) {
            if (second === 0) return createArrayFromList([]);
            if (
              first !== undefined &&
              thisValue.length >= MAXIMUM_ARRAY_LENGTH &&
              (second === undefined || second > MAXIMUM_ARRAY_LENGTH)
            ) {
              const pieces = Math.min(getPieceCount(thisValue, first), second ?? Infinity);
              if (pieces > MAXIMUM_ARRAY_LENGTH) {
                throw new TlaSequenceLimitError(pieces, MAXIMUM_ARRAY_LENGTH);
              }
            }
            return createArrayFromList(
              first === undefined ? [thisValue] : thisValue.split(first, second),
            );
          }
          return NONE;
        case "slice":
        case "substring":
          return isOptionalNumber(first) && isOptionalNumber(second)
            ? thisValue[method](first ?? 0, second)
            : NONE;
        case "padStart":
        case "padEnd":
          if (!isOptionalNumber(first) || (second !== undefined && typeof second !== "string"))
            return NONE;
          return first !== undefined && first > STRING_MOST && second !== ""
            ? throwStringLength()
            : thisValue[method](first ?? 0, second);
        case "repeat": {
          if (!isOptionalNumber(first)) return NONE;
          const count = Math.trunc(first ?? 0) || 0;
          if (count < 0 || count === Infinity) return NONE;
          return thisValue.length * count > STRING_MOST
            ? throwStringLength()
            : thisValue.repeat(count);
        }
        case "concat": {
          if (!args.every((argument) => typeof argument === "string")) return NONE;
          let length = thisValue.length;
          for (let index = 0; index < args.length; index++) length += args[index].length;
          return length > STRING_MOST ? throwStringLength() : thisValue.concat(...args);
        }
        case "toLowerCase":
        case "toUpperCase":
          return LATIN1.test(thisValue) ? thisValue[method]() : NONE;
        case "trim":
        case "trimStart":
        case "trimEnd":
          return ASCII.test(thisValue) ? thisValue[method]() : NONE;
        default:
          return NONE;
      }
    }
    if (builtin === "Number" && method === "toString" && typeof thisValue === "number") {
      if (!isOptionalNumber(first)) return NONE;
      const radix = first === undefined ? 10 : Math.trunc(first) || 0;
      if (radix < 2 || radix > 36) return NONE;
      return radix === 10 || Number.isSafeInteger(thisValue)
        ? thisValue.toString(radix)
        : unitsToString(
            callTla(program, "NumToStringRadix@ESNumber", [
              getFieldOf(numberToTla(thisValue), FIELDS.value),
              radix,
            ]),
          );
    }
    const numberTest = builtin === "Number" ? NUMBER_TESTS.get(method) : undefined;
    if (numberTest !== undefined) return typeof first === "number" && numberTest(first);
    if (builtin === "NumberGlobal") {
      if (method === "isNaN" || method === "isFinite") {
        return typeof first === "number" ? globalThis[method](first) : NONE;
      }
      if (method === "parseInt" && typeof first === "string" && isOptionalNumber(second)) {
        const integer = Number.parseInt(first, second);
        // V8 can round a large integer in a nondecimal radix differently from ESNumber.tla.
        return Number.isSafeInteger(integer) || Number.isNaN(integer) ? integer : NONE;
      }
      return NONE;
    }
    const mathExact = builtin === "Math" ? MATH_EXACT.get(method) : undefined;
    if (mathExact !== undefined) return typeof first === "number" ? mathExact(first) : NONE;
    if (builtin === "Math" && !MATH_OTHERS.has(method) && typeof first === "number") {
      return fromTla(
        registers.constants.makeTyped([
          "number",
          callTla(program, "MathOf@ESRuntime", [
            method,
            getFieldOf(numberToTla(first), FIELDS.value),
          ]),
        ]),
      );
    }
    if (builtin === "Math" && method === "imul") {
      return typeof first === "number" && typeof second === "number"
        ? Math.imul(first, second)
        : NONE;
    }
    if (builtin === "Math" && (method === "max" || method === "min")) {
      const numbers = args.filter((argument) => typeof argument === "number");
      return numbers.length === args.length ? Math[method](...numbers) : NONE;
    }
    return NONE;
  };
  const isNodeType = (value: NativeValue, type: NativeValue): boolean | typeof NONE => {
    if (typeof type !== "string" || type === "slots" || type === "constructor") return NONE;
    if (!(value instanceof NObj)) return false;
    const objectClass = heap().getClass(value.id);
    if (type === "ArgumentsObject") {
      return (
        objectClass === "arguments" ||
        (objectClass === "ordinary" &&
          lookup(heap().getSlots(value.id), "argumentsData") !== undefined)
      );
    }
    const classes = NODE_TYPE_CLASSES.get(type);
    if (classes === undefined) return NONE;
    if (!classes.includes(objectClass)) return false;
    return EXACT_NODE_TYPES.has(type) ? true : NONE;
  };
  const setPrototypeOf = (target: NativeValue, proto: NativeValue): Result | typeof NONE => {
    if (!(proto instanceof NObj) && proto !== null) return NONE;
    if (proto instanceof NObj && heap().getClass(proto.id) === "function") return NONE;
    if (isWrapped(target)) return target;
    if (!(target instanceof NObj) || heap().getClass(target.id) === "proxy") return NONE;
    if (heap().getProto(target.id) === proto) return target;
    if (!heap().isExtensible(target.id) || heap().getClass(target.id) === "immutableProto") {
      return NONE;
    }
    for (
      let current: NativeValue = proto;
      current instanceof NObj;
      current = heap().getProto(current.id)
    ) {
      if (current === target) return NONE;
      if (heap().getClass(current.id) === "proxy") break;
    }
    heap().setProto(target.id, proto);
    return target;
  };
  const getOwnPropertyDescriptor = (
    target: NativeValue,
    name: NativeValue,
  ): Result | typeof NONE => {
    const key = toKey(name);
    if (!(target instanceof NObj) || key === undefined) return NONE;
    const objectClass = heap().getClass(target.id);
    if (OWN_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
    const descriptor = heap().getOwn(target.id, key);
    if (descriptor === undefined) return undefined;
    if (isBuiltinGetter(descriptor, MODULE_HOST_STOP_ID)) return NONE;
    const id = heap().allocObject(
      intrinsic("ObjectPrototype"),
      "ordinary",
      registers.constants.makeNone([true]),
    );
    const fields: [string, NativeValue][] = [
      ["value", descriptor.value],
      ["writable", descriptor.writable],
      ["get", descriptor.get],
      ["set", descriptor.set],
      ["enumerable", descriptor.enumerable],
      ["configurable", descriptor.configurable],
    ];
    for (const [field, value] of fields) {
      if (value !== ABSENT) heap().putOwn(id, field, dataDesc(value, true, true, true));
    }
    return heap().getRef(id);
  };
  const readDescriptor = (target: NativeValue): NDesc | undefined => {
    if (!(target instanceof NObj)) return undefined;
    const read = (field: string): NativeValue | undefined | typeof NONE => {
      for (
        let current: NativeValue = target;
        current instanceof NObj;
        current = heap().getProto(current.id)
      ) {
        const objectClass = heap().getClass(current.id);
        if (GET_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
        const own = heap().getOwn(current.id, field);
        if (own !== undefined) return isData(own) ? own.value : NONE;
      }
      return ABSENT;
    };
    const values: NativeValue[] = [];
    for (const field of DESCRIPTOR_FIELDS) {
      const found = read(field);
      if (found === NONE) return undefined;
      values.push(found);
    }
    const enumerable = values[0];
    const configurable = values[1];
    const value = values[2];
    const writable = values[3];
    const getter = values[4];
    const setter = values[5];
    const flag = (field: NativeValue) => (field === ABSENT ? ABSENT : toBoolean(field));
    const isMethod = (field: NativeValue) =>
      field === ABSENT || field === undefined || isCallable(field);
    if (!isMethod(getter) || !isMethod(setter)) return undefined;
    if ((getter !== ABSENT || setter !== ABSENT) && (value !== ABSENT || writable !== ABSENT)) {
      return undefined;
    }
    return new NDesc(value, flag(writable), getter, setter, flag(enumerable), flag(configurable));
  };
  const defineProperty = (
    target: NativeValue,
    name: NativeValue,
    attributes: NativeValue,
  ): Result | typeof NONE => {
    const key = toKey(name);
    const descriptor = readDescriptor(attributes);
    if (!(target instanceof NObj) || key === undefined || descriptor === undefined) return NONE;
    const defined = defineOwnProperty(target, key, descriptor);
    if (defined === ABRUPT) return ABRUPT;
    return defined === false
      ? crossing("DefineFailure", ["state", "n", "n"], [STATE, target, key])
      : target;
  };
  const construct = (
    builtin: string,
    args: NativeValue[],
    newTarget: NativeValue,
  ): Result | typeof NONE => {
    const first = args.length > 0 ? args[0] : undefined;
    if (builtin === "String" && newTarget === undefined) {
      if (args.length === 0) return "";
      return typeof first === "string" ||
        typeof first === "number" ||
        typeof first === "boolean" ||
        first === undefined ||
        first === null
        ? String(first)
        : NONE;
    }
    if (builtin === "Number" && newTarget === undefined) {
      if (args.length === 0) return 0;
      if (typeof first === "number") return first;
      if (typeof first === "string") return Number(first);
      if (typeof first === "boolean") return first ? 1 : 0;
      if (first === null) return 0;
      if (first === undefined) return Number.NaN;
      if (isBigInt(first)) return Number(getBigInt(first));
      return NONE;
    }
    if (builtin === "Boolean" && newTarget === undefined) {
      return toBoolean(first);
    }
    if (builtin === "BigInt") {
      return newTarget === undefined &&
        args.every((argument) => isPlain(argument)) &&
        typeof first === "number" &&
        Number.isInteger(first)
        ? callTla(program, "BigInt@ESRuntime", [
            callTla(program, "IntegralNumberToBigInt@ESRuntime", [
              getFieldOf(numberToTla(first), FIELDS.value),
            ]),
          ])
        : NONE;
    }
    if (builtin === "Proxy") {
      if (newTarget === undefined) return crossing("ThrowTypeError", ["state"], [STATE]);
      const second = args.length > 1 ? args[1] : undefined;
      if (!(first instanceof NObj) || !(second instanceof NObj)) {
        return crossing("ThrowTypeError", ["state"], [STATE]);
      }
      return heap().getRef(
        heap().allocObject(
          null,
          "proxy",
          createRecord([
            ["callable", isCallable(first)],
            ["constructor", isConstructor(first)],
            ["handler", toTla(second)],
            ["target", toTla(first)],
          ]),
        ),
      );
    }
    if (builtin === "Symbol") {
      if (newTarget !== undefined) return NONE;
      if (first !== undefined && typeof first !== "string") return NONE;
      const desc = first === undefined ? registers.constants.undefinedValue : toTla(first);
      const syms = getList(heap().getField(FIELDS.syms));
      const symbol = heap().getSymbol(syms.length + 1);
      heap().setField("syms", createTuple([...syms, desc]));
      return symbol;
    }
    if (builtin === "ArrayBuffer") {
      const second = args.length > 1 ? args[1] : undefined;
      if (second !== undefined || newTarget === undefined) return NONE;
      const byteLen =
        first === undefined
          ? 0
          : typeof first === "number" &&
              Number.isInteger(first) &&
              first >= 0 &&
              first <= MOST_ZEROED_BYTES
            ? first + 0
            : -1;
      if (byteLen < 0) return NONE;
      const prototype = getConstructedPrototype(newTarget);
      if (prototype === undefined) return NONE;
      const constants = registers.constants;
      return heap().getRef(
        heap().allocObject(
          prototype,
          "arrayBuffer",
          constants.makeArrayBufferSlots([
            getZeroBlock(byteLen),
            false,
            false,
            false,
            constants.empty,
          ]),
        ),
      );
    }
    if (builtin === "DataView") {
      if (
        newTarget === undefined ||
        !(first instanceof NObj) ||
        heap().getClass(first.id) !== "arrayBuffer"
      ) {
        return NONE;
      }
      const second = args.length > 1 ? args[1] : undefined;
      const third = args.length > 2 ? args[2] : undefined;
      const offset =
        second === undefined
          ? 0
          : typeof second === "number" && Number.isInteger(second) && second >= 0
            ? second + 0
            : -1;
      if (offset < 0) return NONE;
      if (
        third !== undefined &&
        (typeof third !== "number" || !Number.isInteger(third) || third < 0)
      ) {
        return NONE;
      }
      const bufSlots = heap().getSlots(first.id);
      if (getFieldOf(bufSlots, FIELD_DETACHED) === true) return NONE;
      const bufLen = getNumber(getFieldOf(getFieldOf(bufSlots, FIELDS.data), FIELDS.size));
      if (offset > bufLen) return NONE;
      const isFixed = isEmptyModel(getFieldOf(bufSlots, FIELD_MAX));
      const viewLen: Value =
        third !== undefined ? third + 0 : isFixed ? bufLen - offset : registers.constants.empty;
      if (typeof viewLen === "number" && offset + viewLen > bufLen) return NONE;
      const prototype = getConstructedPrototype(newTarget);
      if (prototype === undefined) return NONE;
      return heap().getRef(
        heap().allocObject(
          prototype,
          "dataView",
          registers.constants.makeDataViewSlots([toTla(first), offset, viewLen]),
        ),
      );
    }
    if (builtin === "Date") {
      if (args.length !== 1) return NONE;
      const slots = typeof first === "number" ? clipTime(first) : getDateSlots(first);
      const prototype = getConstructedPrototype(newTarget);
      if (slots === undefined || prototype === undefined) return NONE;
      return heap().getRef(
        heap().allocObject(
          prototype,
          "date",
          typeof slots === "number"
            ? slots
            : registers.constants.makeData([getFieldOf(slots, FIELDS.data)]),
        ),
      );
    }
    const collection = COLLECTIONS.get(builtin);
    if (collection === undefined) return NONE;
    const prototype = getConstructedPrototype(newTarget);
    if (prototype === undefined) return NONE;
    if (first === undefined || first === null) {
      const data = builtin === "WeakSet" ? createSet([]) : emptyTuple();
      return heap().getRef(
        heap().allocObject(prototype, collection[0], createRecord([[collection[1], data]])),
      );
    }
    if ((builtin === "Map" || builtin === "Set") && first instanceof NObj) {
      const isMap = builtin === "Map";
      const adder = getChainData(prototype, isMap ? "set" : "add");
      const iterMethod = getChainData(first, iteratorSymbol);
      if (adder !== NONE && isCallable(adder) && iterMethod !== NONE && isCallable(iterMethod)) {
        const created = heap().getRef(
          heap().allocObject(
            prototype,
            collection[0],
            createRecord([[collection[1], emptyTuple()]]),
          ),
        );
        const iterator = callFunction(iterMethod, first, []);
        if (iterator === ABRUPT) return ABRUPT;
        if (!(iterator instanceof NObj)) return crossing("ThrowTypeError", ["state"], [STATE]);
        const next = get(iterator, "next");
        if (next === ABRUPT) return ABRUPT;
        let record: Value | undefined;
        const getRecord = () =>
          (record ??= createRecord([
            ["kind", "js"],
            ["iterator", toTla(iterator)],
            ["next", toTla(next)],
            ["done", false],
          ]));
        const closeAbrupt = (): Result =>
          hasNoReturnMethod(getRecord())
            ? ABRUPT
            : crossing("ForInOfClose", ["raw", "raw", "result"], [SYNC_LOOP, getRecord(), ABRUPT]);
        const resumable = isResumable(next) ? next : undefined;
        for (;;) {
          let value: NativeValue;
          if (resumable !== undefined) {
            const resumed = resumeIterator(resumable, iterator);
            if (resumed === ABRUPT) return ABRUPT;
            if (resumed === NONE) {
              return crossing(
                "AddFromIterator",
                ["state", "n", "raw", "n", "raw"],
                [STATE, created, getRecord(), adder, isMap],
              );
            }
            if (resumed.isDone) break;
            value = resumed.value;
          } else {
            const result = callFunction(next, iterator, []);
            if (result === ABRUPT) return ABRUPT;
            if (!(result instanceof NObj)) {
              return crossing("IteratorResultError", ["state", "n"], [STATE, result]);
            }
            const done = get(result, "done");
            if (done === ABRUPT) return ABRUPT;
            if (toBoolean(done)) break;
            const found = get(result, "value");
            if (found === ABRUPT) return ABRUPT;
            value = found;
          }
          if (isMap) {
            if (!(value instanceof NObj)) {
              crossing("ThrowTypeError", ["state"], [STATE]);
              return closeAbrupt();
            }
            const entryKey = get(value, "0");
            if (entryKey === ABRUPT) return closeAbrupt();
            const entryValue = get(value, "1");
            if (entryValue === ABRUPT) return closeAbrupt();
            if (callFunction(adder, created, [entryKey, entryValue]) === ABRUPT)
              return closeAbrupt();
          } else if (callFunction(adder, created, [value]) === ABRUPT) {
            return closeAbrupt();
          }
        }
        return created;
      }
    }
    return NONE;
  };
  const getConstructedPrototype = (newTarget: NativeValue) => {
    if (!(newTarget instanceof NObj)) return undefined;
    const objectClass = heap().getClass(newTarget.id);
    const prototype =
      CALLABLE.has(objectClass) && objectClass !== "proxy"
        ? heap().getOwn(newTarget.id, "prototype")
        : undefined;
    return prototype !== undefined && isData(prototype) && prototype.value instanceof NObj
      ? prototype.value
      : undefined;
  };
  const getDateSlots = (value: NativeValue) =>
    value instanceof NObj && heap().getClass(value.id) === "date"
      ? heap().getStoredSlots(value.id)
      : undefined;
  const getLocalTime = (slots: Value) =>
    numberFromTla(
      callTla(program, "LocalTime@ESRuntime", [
        getFieldOf(
          typeof slots === "number" ? toTla(slots) : getFieldOf(slots, FIELDS.data),
          FIELDS.value,
        ),
      ]),
    );
  const runDateMethod = (
    method: string,
    thisValue: NativeValue,
    args: NativeValue[],
  ): Result | typeof NONE => {
    if (method === "now") {
      if (hasClockRead) return clockRead("date");
      const clock = getNumber(heap().getField(FIELD_CLOCK));
      heap().setField("clock", clock + 1);
      return clock;
    }
    const slots = getDateSlots(thisValue);
    const time =
      slots === undefined || typeof slots === "number"
        ? slots
        : fromTla(getFieldOf(slots, FIELDS.data));
    if (slots === undefined || typeof time !== "number" || !(thisValue instanceof NObj))
      return NONE;
    if (method === "getTime" || method === "valueOf") return time;
    const isUtc = method.startsWith("getUTC");
    const readField = method.startsWith("get")
      ? DATE_FIELDS.get(method.slice(isUtc ? 6 : 3))
      : undefined;
    if (readField !== undefined) {
      return Number.isNaN(time) ? time : readField(new Date(isUtc ? time : getLocalTime(slots)));
    }
    if (method === "getTimezoneOffset") {
      return Number.isNaN(time) ? time : (time - getLocalTime(slots)) / MS_PER_MINUTE;
    }
    if (method !== "setTime" || typeof args[0] !== "number") return NONE;
    const clipped = clipTime(args[0]);
    heap().setSlots(thisValue.id, clipped);
    return clipped;
  };
  const symbolFor = (key: string): Result => {
    const description = toTla(key);
    const registry = heap().getField(FIELDS.symbolRegistry);
    const found = getList(registry).find((entry) =>
      valuesEqual(getFieldOf(entry, FIELDS.key), description),
    );
    if (found !== undefined) return fromTla(getFieldOf(found, FIELDS.symbol));
    const syms = getList(heap().getField(FIELDS.syms));
    const symbol = heap().getSymbol(syms.length + 1);
    heap().setField("syms", createTuple([...syms, description]));
    heap().setField(
      "symbolRegistry",
      createTuple([
        ...getList(registry),
        createRecord([
          ["key", description],
          ["symbol", toTla(symbol)],
        ]),
      ]),
    );
    return symbol;
  };
  const runCollectionMethod = (
    builtin: string,
    method: string,
    target: NativeValue,
    key: NativeValue,
    value: NativeValue,
  ): Result | typeof NONE => {
    const isMap = builtin === "Map";
    if (!(target instanceof NObj) || heap().getClass(target.id) !== (isMap ? "map" : "set")) {
      return NONE;
    }
    if (method !== "size" && method !== "clear" && !isPlain(key)) return NONE;
    const current = heap();
    const data = current.getCollection(target.id, isMap ? FIELDS.mapData : FIELDS.setData);
    if (data === undefined) return NONE;
    switch (method) {
      case "size":
        return data.size;
      case "has":
        return data.has(key);
      case "get":
        return data.get(key);
      case "clear":
        data.clear();
        current.writeObject(target.id);
        return undefined;
      case "delete":
        if (!data.delete(key)) return false;
        current.writeObject(target.id);
        return true;
      case "add":
      case "set":
        if (data.put(key, value)) current.writeObject(target.id);
        return target;
      default:
        return NONE;
    }
  };
  const createArrayFromList = (values: NativeValue[]) => {
    const id = heap().allocObject(
      intrinsic("ArrayPrototype"),
      "array",
      registers.constants.makeNone([true]),
    );
    heap().putOwn(id, "length", dataDesc(values.length, true, false, false));
    for (let index = 0; index < values.length; index++) {
      heap().putOwn(id, String(index), dataDesc(values[index], true, true, true));
    }
    return heap().getRef(id);
  };
  const hasOrdinaryKeys = (target: NativeValue): target is NObj => {
    if (!(target instanceof NObj)) return false;
    const kind = heap().getClass(target.id);
    return !GET_EXOTIC.has(kind) && kind !== "error";
  };
  const getEnumerableProperties = (target: NObj, method: "keys" | "values" | "entries"): Result => {
    const keys = heap().getOwnKeys(target.id, "strings");
    const items: NativeValue[] = [];
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index];
      const descriptor = heap().getOwn(target.id, key);
      if (descriptor?.enumerable !== true) continue;
      if (method === "keys") {
        items.push(key);
        continue;
      }
      const value = checkFetched(isData(descriptor) ? descriptor.value : getV(target, key, target));
      if (value === ABRUPT) return ABRUPT;
      items.push(method === "values" ? value : createArrayFromList([key, value]));
    }
    return createArrayFromList(items);
  };
  const setOrThrow = (target: NObj, key: NKey, value: NativeValue) => {
    const written = setV(target, key, value, target);
    return written === false
      ? crossing("SetFailure", ["state", "n", "n"], [STATE, target, key])
      : written;
  };
  const setLength = (target: NObj, length: number, result: NativeValue): Result =>
    setOrThrow(target, "length", length) === ABRUPT ? ABRUPT : result;
  const pushArray = (target: NativeValue, items: NativeValue[]): Result | typeof NONE => {
    if (!(target instanceof NObj)) return NONE;
    const h = heap();
    const id = target.id;
    if (h.getClass(id) !== "array") return NONE;
    const length = h.getOwn(id, "length");
    if (length === undefined || !isData(length) || typeof length.value !== "number") return NONE;
    const len = length.value;
    const itemCount = items.length;
    const newLength = len + itemCount;
    if (newLength > Number.MAX_SAFE_INTEGER) return NONE;
    if (length.writable === true && canAppendDirectly(id, len, itemCount)) {
      for (let index = 0; index < itemCount; index++) {
        h.putOwn(id, String(len + index), dataDesc(items[index], true, true, true));
      }
      h.putOwn(id, "length", dataDesc(newLength, true, false, false));
      return newLength;
    }
    for (let index = 0; index < itemCount; index++) {
      if (setOrThrow(target, String(len + index), items[index]) === ABRUPT) return ABRUPT;
    }
    const after = h.getOwn(id, "length");
    if (
      after !== undefined &&
      isData(after) &&
      after.value === newLength &&
      after.writable === true
    ) {
      return newLength;
    }
    return setLength(target, newLength, newLength);
  };
  const popArray = (target: NativeValue): Result | typeof NONE => {
    if (!(target instanceof NObj)) return NONE;
    const h = heap();
    const id = target.id;
    if (h.getClass(id) !== "array") return NONE;
    const length = h.getOwn(id, "length");
    if (length === undefined || !isData(length) || typeof length.value !== "number") return NONE;
    const len = length.value;
    if (len === 0) {
      if (length.writable === true) {
        h.putOwn(id, "length", dataDesc(0, true, false, false));
        return undefined;
      }
      return setLength(target, 0, undefined);
    }
    const key = String(len - 1);
    const last = h.getOwn(id, key);
    if (last === undefined || !isData(last) || last.configurable !== true) return NONE;
    h.dropOwn(id, key);
    if (length.writable === true) {
      h.putOwn(id, "length", dataDesc(len - 1, true, false, false));
      return last.value;
    }
    return setLength(target, len - 1, last.value);
  };
  const shiftArray = (target: NativeValue): Result | typeof NONE => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== "array") return NONE;
    const length = heap().getOwn(target.id, "length");
    if (
      length === undefined ||
      !isData(length) ||
      typeof length.value !== "number" ||
      length.writable !== true
    ) {
      return NONE;
    }
    const len = length.value;
    if (len === 0) return setLength(target, 0, undefined);
    if (len === 1) {
      const first = heap().getOwn(target.id, "0");
      if (first === undefined || !isData(first) || first.configurable !== true) return NONE;
      heap().dropOwn(target.id, "0");
      return setLength(target, 0, first.value);
    }
    if (len > CREATE_LIST_FROM_ARRAY_LIKE_LIMIT) return NONE;
    const values: NativeValue[] = Array.from({ length: len });
    const enums: boolean[] = Array.from({ length: len });
    for (let index = 0; index < len; index++) {
      const own = heap().getOwn(target.id, String(index));
      if (
        own === undefined ||
        !isData(own) ||
        own.configurable !== true ||
        (index < len - 1 && own.writable !== true)
      ) {
        return NONE;
      }
      values[index] = own.value;
      enums[index] = own.enumerable === true;
    }
    for (let index = 0; index < len - 1; index++) {
      heap().putOwn(
        target.id,
        String(index),
        dataDesc(values[index + 1], true, enums[index], true),
      );
    }
    heap().dropOwn(target.id, String(len - 1));
    return setLength(target, len - 1, values[0]);
  };
  const createCollectionIterator = (
    isMap: boolean,
    method: string,
    target: NativeValue,
  ): Result | typeof NONE => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== (isMap ? "map" : "set")) {
      return NONE;
    }
    const kind = method === "entries" ? "key+value" : method === "keys" ? "key" : "value";
    const id = heap().allocObject(
      intrinsic(isMap ? "MapIteratorPrototype" : "SetIteratorPrototype"),
      isMap ? "mapIterator" : "setIterator",
      createRecord([
        ["collection", toTla(target)],
        ["index", 0],
        ["kind", kind],
      ]),
    );
    return heap().getRef(id);
  };
  const collectionIteratorResume = (
    target: NativeValue,
    isMap: boolean,
  ): IteratorStep | typeof NONE => {
    const expectedClass = isMap ? "mapIterator" : "setIterator";
    if (!(target instanceof NObj) || heap().getClass(target.id) !== expectedClass) return NONE;
    const slots = heap().getSlots(target.id);
    const collection = fromTla(getFieldOf(slots, FIELDS.collection));
    if (collection === undefined) return { value: undefined, isDone: true };
    if (!(collection instanceof NObj)) return NONE;
    const startIndex = getNumber(getFieldOf(slots, FIELDS.index));
    const kind = getString(getFieldOf(slots, FIELDS.kind));
    const field = isMap ? FIELDS.mapData : FIELDS.setData;
    const data = heap().getCollection(collection.id, field);
    let foundIndex = -1;
    let entry: Value | undefined;
    if (data !== undefined) {
      const length = data.length;
      for (let pos = startIndex; pos < length; pos++) {
        const candidate = data.getEntry(pos);
        if (!isEmptyModel(candidate)) {
          foundIndex = pos;
          entry = candidate;
          break;
        }
      }
    } else {
      const list = getList(getFieldOf(heap().getSlots(collection.id), field));
      for (let pos = startIndex; pos < list.length; pos++) {
        const candidate = list[pos];
        if (!isEmptyModel(candidate)) {
          foundIndex = pos;
          entry = candidate;
          break;
        }
      }
    }
    if (foundIndex === -1 || entry === undefined) {
      heap().setSlots(
        target.id,
        updateFunction(slots, ["collection"], 0, () => registers.constants.undefinedValue),
      );
      return { value: undefined, isDone: true };
    }
    heap().setSlots(
      target.id,
      updateFunction(slots, ["index"], 0, () => foundIndex + 1),
    );
    const key = fromTla(isMap ? getFieldOf(entry, FIELDS.key) : entry);
    const value = fromTla(isMap ? getFieldOf(entry, FIELDS.value) : entry);
    if (kind === "key") return { value: key, isDone: false };
    if (kind === "value") return { value, isDone: false };
    return { value: createArrayFromList([key, value]), isDone: false };
  };
  const collectionIteratorNext = (target: NativeValue, isMap: boolean): Result | typeof NONE => {
    const resumed = collectionIteratorResume(target, isMap);
    return resumed === NONE ? NONE : createIterResult(resumed.value, resumed.isDone);
  };
  const parseJson = (text: NativeValue, reviver: NativeValue): Result | typeof NONE => {
    if (typeof text !== "string" || text.length > MAXIMUM_ARRAY_LENGTH || isCallable(reviver)) {
      return NONE;
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      if (error instanceof SyntaxError) return NONE;
      throw error;
    }
    if (isPrimitive(value)) return value;
    return Array.isArray(value) && value.every(isPrimitive) ? createArrayFromList(value) : NONE;
  };
  const stringifyJson = (
    value: NativeValue,
    replacer: NativeValue,
    space: NativeValue,
  ): Result | typeof NONE => {
    if (replacer !== undefined || space !== undefined) return NONE;
    const stack: number[] = [];
    const serialize = (val: NativeValue): string | undefined | typeof NONE => {
      if (val === undefined || val instanceof NSym) return undefined;
      if (val === null) return "null";
      if (typeof val === "boolean") return val ? "true" : "false";
      if (typeof val === "number") return Number.isFinite(val) ? String(val) : "null";
      if (typeof val === "string") return JSON.stringify(val);
      if (!(val instanceof NObj)) return NONE;
      const cls = heap().getClass(val.id);
      if (cls !== "ordinary" && cls !== "array") return NONE;
      if (isCallable(val)) return undefined;
      const toJson = getChainData(val, "toJSON");
      if (toJson === NONE || isCallable(toJson)) return NONE;
      if (stack.includes(val.id)) return NONE;
      stack.push(val.id);
      if (cls === "array") {
        const dense = readPureDenseArray(val);
        if (dense === undefined) {
          stack.pop();
          return NONE;
        }
        const parts: string[] = Array.from({ length: dense.length });
        for (let i = 0; i < dense.length; i++) {
          const elem = serialize(dense[i]);
          if (elem === NONE) {
            stack.pop();
            return NONE;
          }
          parts[i] = elem === undefined ? "null" : elem;
        }
        stack.pop();
        return `[${parts.join(",")}]`;
      }
      if (!hasOrdinaryKeys(val)) {
        stack.pop();
        return NONE;
      }
      const keys = heap().getOwnKeys(val.id, "strings");
      const parts: string[] = [];
      for (let i = 0; i < keys.length; i++) {
        const key = keys[i] as string;
        const desc = heap().getOwn(val.id, key);
        if (desc === undefined || !desc.enumerable) continue;
        if (!isData(desc)) {
          stack.pop();
          return NONE;
        }
        const serialized = serialize(desc.value);
        if (serialized === NONE) {
          stack.pop();
          return NONE;
        }
        if (serialized !== undefined) {
          parts.push(`${JSON.stringify(key)}:${serialized}`);
        }
      }
      stack.pop();
      return `{${parts.join(",")}}`;
    };
    const serialized = serialize(value);
    if (serialized === NONE) return NONE;
    const wrapper = heap().allocObject(
      intrinsic("ObjectPrototype"),
      "ordinary",
      registers.constants.makeNone([true]),
    );
    heap().putOwn(wrapper, "", dataDesc(value, true, true, true));
    return serialized;
  };
  const indexOfArray = (
    target: NativeValue,
    searchElement: NativeValue,
    fromIndex: NativeValue,
  ): Result | typeof NONE => {
    if (!isOptionalNumber(fromIndex)) return NONE;
    if (isHostValue(searchElement) || searchElement instanceof Raw) return NONE;
    const dense = readPureDenseArray(target);
    if (dense === undefined) return NONE;
    const length = dense.length;
    if (length === 0) return -1;
    const start = getRelativeIndex(fromIndex, length, 0);
    if (typeof searchElement === "number" && Number.isNaN(searchElement)) return -1;
    const searchIsObj = searchElement instanceof NObj;
    const searchIsSym = searchElement instanceof NSym;
    const searchIsBigInt = isBigInt(searchElement);
    const searchBigInt = searchIsBigInt ? getBigInt(searchElement) : 0n;
    for (let i = start; i < length; i++) {
      const elem = dense[i];
      if (isHostValue(elem) || elem instanceof Raw) return NONE;
      if (elem === searchElement) return i;
      if (searchIsObj) {
        if (elem instanceof NObj && elem.id === searchElement.id) return i;
      } else if (searchIsSym) {
        if (elem instanceof NSym && elem.id === searchElement.id) return i;
      } else if (searchIsBigInt) {
        if (isBigInt(elem) && getBigInt(elem) === searchBigInt) return i;
      }
    }
    return -1;
  };
  const includesArray = (
    target: NativeValue,
    searchElement: NativeValue,
    fromIndex: NativeValue,
  ): Result | typeof NONE => {
    if (!isOptionalNumber(fromIndex)) return NONE;
    if (isHostValue(searchElement) || searchElement instanceof Raw) return NONE;
    const dense = readPureDenseArray(target);
    if (dense === undefined) return NONE;
    const length = dense.length;
    if (length === 0) return false;
    const start = getRelativeIndex(fromIndex, length, 0);
    const searchIsNaN = typeof searchElement === "number" && Number.isNaN(searchElement);
    const searchIsObj = searchElement instanceof NObj;
    const searchIsSym = searchElement instanceof NSym;
    const searchIsBigInt = isBigInt(searchElement);
    const searchBigInt = searchIsBigInt ? getBigInt(searchElement) : 0n;
    for (let i = start; i < length; i++) {
      const elem = dense[i];
      if (isHostValue(elem) || elem instanceof Raw) return NONE;
      if (elem === searchElement) return true;
      if (searchIsNaN) {
        if (typeof elem === "number" && Number.isNaN(elem)) return true;
      } else if (searchIsObj) {
        if (elem instanceof NObj && elem.id === searchElement.id) return true;
      } else if (searchIsSym) {
        if (elem instanceof NSym && elem.id === searchElement.id) return true;
      } else if (searchIsBigInt) {
        if (isBigInt(elem) && getBigInt(elem) === searchBigInt) return true;
      }
    }
    return false;
  };
  const forEachCollection = (
    isMap: boolean,
    target: NativeValue,
    callback: NativeValue,
    thisArg: NativeValue,
  ): Result | typeof NONE => {
    if (
      !(target instanceof NObj) ||
      heap().getClass(target.id) !== (isMap ? "map" : "set") ||
      !isCallable(callback)
    ) {
      return NONE;
    }
    const field = isMap ? FIELDS.mapData : FIELDS.setData;
    for (let index = 0; ; index++) {
      const current = heap();
      const data = current.getCollection(target.id, field);
      let entry: Value;
      if (data !== undefined) {
        if (index >= data.length) return undefined;
        entry = data.getEntry(index);
      } else {
        const entries = getList(getFieldOf(current.getSlots(target.id), field));
        if (index >= entries.length) return undefined;
        entry = entries[index];
      }
      if (isEmptyModel(entry)) continue;
      const callArgs: NativeValue[] = isMap
        ? [fromTla(getFieldOf(entry, FIELDS.value)), fromTla(getFieldOf(entry, FIELDS.key)), target]
        : [fromTla(entry), fromTla(entry), target];
      if (callFunction(callback, thisArg, callArgs) === ABRUPT) return ABRUPT;
    }
  };
  const createIterResult = (value: NativeValue, isDone: boolean) => {
    const result = heap().allocObject(
      intrinsic("ObjectPrototype"),
      "ordinary",
      registers.constants.makeNone([true]),
    );
    heap().putOwn(result, "value", dataDesc(value, true, true, true));
    heap().putOwn(result, "done", dataDesc(isDone, true, true, true));
    return heap().getRef(result);
  };
  const yieldThen = (result: Result): Result =>
    result === ABRUPT ? ABRUPT : suspend("yield", result);
  const yieldStarThen = (context: NativeValue, result: Result): Result => {
    if (result === ABRUPT) return ABRUPT;
    const iterator = getIterator(result, undefined);
    return iterator === ABRUPT ? ABRUPT : yieldStarLoop(context, toTla(iterator), undefined);
  };
  const yieldStarLoop = (context: NativeValue, iterator: Value, received: NativeValue): Result =>
    yieldStarInnerThen(
      context,
      iterator,
      callFunction(
        fromTla(getFieldOf(iterator, FIELDS.next)),
        fromTla(getFieldOf(iterator, FIELDS.iterator)),
        [received],
      ),
    );
  const yieldStarInnerThen = (context: NativeValue, iterator: Value, inner: Result): Result => {
    if (inner === ABRUPT) return ABRUPT;
    if (!(inner instanceof NObj)) return crossing("ThrowTypeError", ["state"], [STATE]);
    const done = get(inner, "done");
    if (done === ABRUPT) return ABRUPT;
    return toBoolean(done) ? get(inner, "value") : yieldStarYield(context, iterator, inner);
  };
  const yieldStarYield = (context: NativeValue, iterator: Value, inner: NObj): Result => {
    suspend("yieldDelegate", inner);
    return passFrame("YieldStarResumeThen", [toTla(context), "sync", iterator]);
  };
  const yieldStarResumeThen = (context: NativeValue, iterator: Value, received: Slot) =>
    yieldStarLoop(context, iterator, toNative(received));
  const suspendingCode = createSuspendingCode(
    natives,
    new Map<string, (...args: Slot[]) => Result>([
      ["AwaitThen", (result) => (result === ABRUPT ? ABRUPT : suspend("await", toNative(result)))],
      [
        "LoopFromThen",
        (loop, _count, result) => {
          if (result !== ABRUPT) return toNative(result);
          const completion = heap().completion;
          return completion.type === "iterate"
            ? runLoop(natives, completion.ctx, toTla(toNative(loop)), completion.value)
            : ABRUPT;
        },
      ],
      [
        "TryFinallyThen",
        (completion, result) =>
          toResult(tryFinallyThen(completionFromTla(toValue(completion)), result)),
      ],
      ["YieldThen", (_context, result) => yieldThen(toResult(result))],
      ["YieldStarThen", (context, result) => yieldStarThen(toNative(context), toResult(result))],
      [
        "YieldStarResumeThen",
        (context, _kind, iterator, received) =>
          yieldStarResumeThen(toNative(context), toValue(iterator), received),
      ],
    ]),
  );
  const generatorStep = (generator: NObj, result: Result): Result => {
    const completion = heap().completion;
    const isStopped = result !== ABRUPT || !isSuspended();
    const slots = updateFunction(heap().getSlots(generator.id), ["state"], 0, () =>
      isStopped ? "completed" : "suspendedYield",
    );
    heap().setSlots(
      generator.id,
      updateFunction(slots, ["frames"], 0, () =>
        createTuple(isStopped ? [] : heap().suspendedFrames),
      ),
    );
    if (!isStopped) {
      heap().envsHeld = heap().environmentSize;
      return completion.target === "yieldDelegate"
        ? completion.value
        : createIterResult(completion.value, false);
    }
    if (result !== ABRUPT) return createIterResult(undefined, true);
    return completion.type === "return"
      ? createIterResult(completion.value, true)
      : abrupt(completion);
  };
  const getGeneratorRun = (generator: NObj, slots: Value) => {
    if (getFieldOf(slots, FIELDS.state) === "suspendedStart") {
      const body = getFieldOf(slots, FIELDS.body);
      const context = toCtx(fromTla(getFieldOf(slots, FIELDS.ctx)));
      const fragment = suspendingCode.getBody(body);
      if (fragment === null) return undefined;
      return () =>
        toResult(
          fragment.run(
            HELPERS,
            fragment.refs,
            STATE,
            new NCtx(context.lex, context.var, context.priv, context.func, generator),
            fromTla(body),
          ),
        );
    }
    const frames = getList(getFieldOf(slots, FIELDS.frames));
    const steps = suspendingCode.getFrameSteps(frames);
    return steps === undefined ? undefined : (value: Result) => resumeFrames(frames, steps, value);
  };
  const resumeFrames = (frames: Value[], steps: ((result: Result) => Result)[], value: Result) => {
    let result: Result = value;
    for (let index = 0; index < steps.length; index++) {
      result = steps[index](result);
      if (result === ABRUPT && isSuspended()) {
        heap().suspendedFrames.push(...frames.slice(index + 1));
        return ABRUPT;
      }
    }
    return result;
  };
  const generatorResume = (generator: NativeValue, value: NativeValue): Result | typeof NONE => {
    if (!(generator instanceof NObj) || heap().getClass(generator.id) !== "generator") return NONE;
    const slots = heap().getSlots(generator.id);
    const state = getFieldOf(slots, FIELDS.state);
    if (state === "executing") return NONE;
    if (state === "completed") return createIterResult(undefined, true);
    const run = getGeneratorRun(generator, slots);
    if (run === undefined) return NONE;
    heap().setSlots(
      generator.id,
      updateFunction(slots, ["state"], 0, () => "executing"),
    );
    return generatorStep(generator, run(value));
  };
  const forInIteratorNext = (target: NativeValue): Result | typeof NONE => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== "forInIterator") return NONE;
    const slots = heap().getSlots(target.id);
    let current = fromTla(getFieldOf(slots, FIELDS.object));
    if (current === null) return createIterResult(undefined, true);
    let isVisited = getFieldOf(slots, FIELDS.visited) === true;
    const visitedValue = getFieldOf(slots, FIELDS.visitedKeys);
    if (typeof visitedValue !== "object" || visitedValue.kind !== "Set") return NONE;
    const visitedSet = new Set<string>();
    const visitedList: Value[] = [];
    for (const element of visitedValue.elements) {
      const text = fromTla(element);
      if (typeof text !== "string") return NONE;
      visitedSet.add(text);
      visitedList.push(element);
    }
    let remaining: string[] | undefined;
    if (isVisited) {
      const list = getList(getFieldOf(slots, FIELDS.remaining));
      remaining = [];
      for (let index = 0; index < list.length; index++) {
        const text = fromTla(list[index]);
        if (typeof text !== "string") return NONE;
        remaining.push(text);
      }
    }
    let isDirty = false;
    const saveState = (nextRemaining: readonly NKey[], nextStart: number) => {
      const tail: Value[] = [];
      for (let index = nextStart; index < nextRemaining.length; index++) {
        tail.push(toTla(nextRemaining[index]));
      }
      heap().setSlots(
        target.id,
        registers.constants.makeForInIterator([
          toTla(current),
          isVisited,
          visitedList.length === 0 ? EMPTY_SET : createSet(visitedList),
          tail.length === 0 ? registers.constants.emptyTuple : createTuple(tail),
        ]),
      );
    };
    for (;;) {
      if (current === null) {
        if (isDirty) saveState([], 0);
        return createIterResult(undefined, true);
      }
      if (!hasOrdinaryKeys(current)) {
        if (isDirty) saveState(remaining ?? [], 0);
        return NONE;
      }
      const keys: readonly NKey[] = remaining ?? heap().getOwnKeys(current.id, "strings");
      for (let index = 0; index < keys.length; index++) {
        const key = keys[index];
        if (typeof key !== "string" || visitedSet.has(key)) continue;
        const descriptor = heap().getOwn(current.id, key);
        if (descriptor === undefined) continue;
        visitedSet.add(key);
        visitedList.push(toTla(key));
        if (descriptor.enumerable !== true) {
          isDirty = true;
          continue;
        }
        isVisited = true;
        saveState(keys, index + 1);
        return createIterResult(key, false);
      }
      current = heap().getProto(current.id);
      isVisited = false;
      remaining = undefined;
      isDirty = true;
    }
  };
  const bindFunction = (
    target: NativeValue,
    boundThis: NativeValue,
    boundArgs: NativeValue[],
  ): Result | typeof NONE => {
    if (!(target instanceof NObj) || !isCallable(target)) return NONE;
    const objectClass = heap().getClass(target.id);
    if (OWN_EXOTIC.has(objectClass) || objectClass === "proxy") return NONE;
    const ownLength = heap().getOwn(target.id, "length");
    if (ownLength !== undefined && !isData(ownLength)) return NONE;
    const rawName = getChainData(target, "name");
    if (rawName === NONE || !isPlain(rawName)) return NONE;
    if (ownLength !== undefined && !isPlain(ownLength.value)) return NONE;
    let boundLength = 0;
    if (ownLength !== undefined && typeof ownLength.value === "number") {
      const value = ownLength.value;
      if (value === Number.POSITIVE_INFINITY) boundLength = Number.POSITIVE_INFINITY;
      else if (value !== Number.NEGATIVE_INFINITY && !Number.isNaN(value)) {
        const adjusted = Math.trunc(value) - boundArgs.length;
        boundLength = adjusted < 0 ? 0 : adjusted + 0;
      }
    }
    const boundName = typeof rawName === "string" ? `bound ${rawName}` : "bound ";
    const prototype = heap().getProto(target.id);
    const id = heap().allocObject(
      prototype,
      "bound",
      registers.constants.makeBoundSlots([
        toTla(target),
        toTla(boundThis),
        toTla(boundArgs),
        isConstructor(target),
      ]),
    );
    heap().putOwn(id, "length", dataDesc(boundLength, false, false, true));
    heap().putOwn(id, "name", dataDesc(boundName, false, false, true));
    return heap().getRef(id);
  };
  const toCodeUnitSequence = (text: string) =>
    text.length === 0 ? registers.constants.emptyTuple : stringToUnits(text);
  const isBuiltinGetter = (descriptor: NDesc | undefined, id: Value) =>
    descriptor !== undefined &&
    descriptor.get instanceof NObj &&
    heap().getClass(descriptor.get.id) === "builtin" &&
    valuesEqual(getFieldOf(heap().getSlots(descriptor.get.id), FIELDS.id), id);
  const regExpBuiltinExec = (target: NativeValue, input: NativeValue): Result | typeof NONE => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== "regexp") return NONE;
    if (typeof input !== "string") return NONE;
    const ownLastIndex = heap().getOwn(target.id, "lastIndex");
    if (
      ownLastIndex === undefined ||
      !isData(ownLastIndex) ||
      typeof ownLastIndex.value !== "number"
    ) {
      return NONE;
    }
    const slots = heap().getSlots(target.id);
    const foldedSingles = getFieldOf(slots, FIELDS.foldedSingles);
    if (
      typeof foldedSingles !== "object" ||
      foldedSingles.kind !== "Set" ||
      foldedSingles.elements.length > 0
    ) {
      return NONE;
    }
    const flags = unitsToString(getFieldOf(slots, FIELDS.flags));
    if (flags.includes("d") || flags.includes("v")) return NONE;
    const groups = getList(getFieldOf(slots, FIELDS.groups));
    for (let index = 0; index < groups.length; index++) {
      if (!isModelValue(getFieldOf(groups[index], FIELDS.name))) return NONE;
    }
    const source = unitsToString(getFieldOf(slots, FIELDS.source));
    let compiled: RegExp;
    try {
      compiled = new RegExp(source, flags);
    } catch {
      return NONE;
    }
    const isGlobal = flags.includes("g");
    const isSticky = flags.includes("y");
    const rawLastIndex = ownLastIndex.value;
    const clampedIndex =
      !isGlobal && !isSticky
        ? 0
        : rawLastIndex <= 0 || Number.isNaN(rawLastIndex)
          ? 0
          : rawLastIndex >= Number.MAX_SAFE_INTEGER
            ? Number.MAX_SAFE_INTEGER
            : Math.trunc(rawLastIndex);
    compiled.lastIndex = clampedIndex;
    const match = clampedIndex > input.length ? null : compiled.exec(input);
    if (match === null) {
      if (isGlobal || isSticky) {
        if (setOrThrow(target, "lastIndex", 0) === ABRUPT) return ABRUPT;
      }
      return null;
    }
    const end = match.index + match[0].length;
    if (isGlobal || isSticky) {
      if (setOrThrow(target, "lastIndex", end) === ABRUPT) return ABRUPT;
    }
    if (getFieldOf(slots, FIELDS.realm) === heap().realmId) {
      const wasWritten = heap().isWritten;
      const constructor = intrinsic("RegExp");
      const constructorSlots = getFunction(heap().getSlots(constructor.id));
      const isLegacy = getFieldOf(slots, FIELDS.legacy) === true;
      let nextData: Value = registers.constants.empty;
      if (isLegacy) {
        const parens: Value[] = [];
        for (let index = 1; index <= 9; index++) {
          const capture = match[index];
          parens.push(
            capture === undefined ? registers.constants.emptyTuple : toCodeUnitSequence(capture),
          );
        }
        const lastCapture = match.length <= 1 ? undefined : match[match.length - 1];
        nextData = registers.constants.makeLegacyRegExp([
          toCodeUnitSequence(input),
          toCodeUnitSequence(match[0]),
          lastCapture === undefined
            ? registers.constants.emptyTuple
            : toCodeUnitSequence(lastCapture),
          toCodeUnitSequence(input.slice(0, match.index)),
          toCodeUnitSequence(input.slice(end)),
          createTuple(parens),
        ]);
      }
      const shape = getRecordShape(constructorSlots.domain);
      const range = constructorSlots.range.slice();
      range[FIELDS.data.slots[shape]] = nextData;
      const nextSlots = createSortedRecord(constructorSlots.domain, range, shape);
      nextSlots.writtenKeys = constructorSlots.writtenKeys;
      heap().setSlots(constructor.id, nextSlots);
      heap().isWritten = wasWritten;
    }
    const values: NativeValue[] = [];
    values.length = match.length;
    for (let index = 0; index < match.length; index++) values[index] = match[index];
    const array = createArrayFromList(values);
    heap().putOwn(array.id, "index", dataDesc(match.index, true, true, true));
    heap().putOwn(array.id, "input", dataDesc(input, true, true, true));
    heap().putOwn(array.id, "groups", dataDesc(undefined, true, true, true));
    return array;
  };
  const applyReplaceTemplate = (
    matched: string,
    input: string,
    position: number,
    captures: (string | undefined)[],
    template: string,
  ): string | undefined => {
    if (!template.includes("$")) {
      return template.length > SUBSTITUTION_UNITS_LIMIT ? undefined : template;
    }
    let out = "";
    const length = template.length;
    for (let index = 0; index < length; index++) {
      let piece: string;
      if (template.charCodeAt(index) !== 36 || index + 1 >= length) {
        piece = template[index];
      } else {
        const next = template.charCodeAt(index + 1);
        if (next === 36) {
          piece = "$";
          index++;
        } else if (next === 38) {
          piece = matched;
          index++;
        } else if (next === 96) {
          piece = input.slice(0, position);
          index++;
        } else if (next === 39) {
          piece = input.slice(position + matched.length);
          index++;
        } else if (next >= 48 && next <= 57) {
          const firstDigit = next - 48;
          const secondDigit = index + 2 < length ? template.charCodeAt(index + 2) - 48 : -1;
          let capIndex = firstDigit;
          let consumed = 1;
          if (
            secondDigit >= 0 &&
            secondDigit <= 9 &&
            firstDigit * 10 + secondDigit > 0 &&
            firstDigit * 10 + secondDigit <= captures.length
          ) {
            capIndex = firstDigit * 10 + secondDigit;
            consumed = 2;
          }
          if (capIndex > 0 && capIndex <= captures.length) {
            piece = captures[capIndex - 1] ?? "";
            index += consumed;
          } else {
            piece = "$";
          }
        } else {
          piece = "$";
        }
      }
      if (out.length + piece.length > SUBSTITUTION_UNITS_LIMIT) return undefined;
      out += piece;
    }
    return out;
  };
  const advanceStringIndex = (input: string, index: number, isUnicode: boolean) => {
    if (!isUnicode || index + 1 >= input.length) return index + 1;
    const lead = input.charCodeAt(index);
    if (lead >= 0xd800 && lead <= 0xdbff) {
      const trail = input.charCodeAt(index + 1);
      if (trail >= 0xdc00 && trail <= 0xdfff) return index + 2;
    }
    return index + 1;
  };
  const isPlainRegExp = (target: NativeValue): target is NObj => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== "regexp") return false;
    const regExpProto = intrinsic("RegExpPrototype");
    if (heap().getProto(target.id) !== regExpProto) return false;
    if (
      heap().getOwn(target.id, "exec") !== undefined ||
      heap().getOwn(target.id, "flags") !== undefined
    ) {
      return false;
    }
    const execMethod = getChainData(target, "exec");
    if (
      !(execMethod instanceof NObj) ||
      heap().getClass(execMethod.id) !== "builtin" ||
      !valuesEqual(getFieldOf(heap().getSlots(execMethod.id), FIELDS.id), REGEXP_EXEC)
    ) {
      return false;
    }
    if (!isBuiltinGetter(heap().getOwn(regExpProto.id, "flags"), REGEXP_FLAGS)) return false;
    for (let index = 0; index < REGEXP_FLAG_GETTERS.length; index++) {
      const getter = REGEXP_FLAG_GETTERS[index];
      if (
        heap().getOwn(target.id, getter.flagName) !== undefined ||
        !isBuiltinGetter(heap().getOwn(regExpProto.id, getter.flagName), getter.id)
      ) {
        return false;
      }
    }
    const ownLastIndex = heap().getOwn(target.id, "lastIndex");
    if (
      ownLastIndex === undefined ||
      !isData(ownLastIndex) ||
      typeof ownLastIndex.value !== "number"
    ) {
      return false;
    }
    const slots = heap().getSlots(target.id);
    const foldedSingles = getFieldOf(slots, FIELDS.foldedSingles);
    if (
      typeof foldedSingles !== "object" ||
      foldedSingles.kind !== "Set" ||
      foldedSingles.elements.length > 0
    ) {
      return false;
    }
    const flags = unitsToString(getFieldOf(slots, FIELDS.flags));
    if (flags.includes("d") || flags.includes("v")) return false;
    const groups = getList(getFieldOf(slots, FIELDS.groups));
    for (let index = 0; index < groups.length; index++) {
      if (!isModelValue(getFieldOf(groups[index], FIELDS.name))) return false;
    }
    return true;
  };
  const execRegExpRepeatedly = (
    target: NObj,
    input: string,
  ): NObj[] | typeof NONE | typeof ABRUPT => {
    const flags = unitsToString(getFieldOf(heap().getSlots(target.id), FIELDS.flags));
    const isGlobal = flags.includes("g");
    const isFullUnicode = flags.includes("u");
    if (isGlobal && setOrThrow(target, "lastIndex", 0) === ABRUPT) return ABRUPT;
    const results: NObj[] = [];
    for (;;) {
      const execResult = regExpBuiltinExec(target, input);
      if (execResult === NONE) return NONE;
      if (execResult === ABRUPT) return ABRUPT;
      if (execResult === null) break;
      const matchObj = toObject(execResult);
      results.push(matchObj);
      if (!isGlobal) break;
      const matched = getChainData(matchObj, "0");
      if (matched === "") {
        const lastIdx = getChainData(target, "lastIndex");
        if (typeof lastIdx !== "number") throw new TlaStepEngineFallback("regexp lastIndex");
        const nextIdx = advanceStringIndex(input, Math.trunc(lastIdx) || 0, isFullUnicode);
        if (setOrThrow(target, "lastIndex", nextIdx) === ABRUPT) return ABRUPT;
      }
    }
    return results;
  };
  const regExpReplace = (
    target: NativeValue,
    input: NativeValue,
    replaceValue: NativeValue,
  ): Result | typeof NONE => {
    if (typeof input !== "string") return NONE;
    const isFunctional = isCallable(replaceValue);
    if (!isFunctional && typeof replaceValue !== "string") return NONE;
    if (!isPlainRegExp(target)) return NONE;
    const results = execRegExpRepeatedly(target, input);
    if (results === NONE || results === ABRUPT) return results;
    if (results.length === 0) return input;
    let out = "";
    let nextSourcePos = 0;
    for (let index = 0; index < results.length; index++) {
      const matchObj = results[index];
      const matchLen = getOrdinaryLength(matchObj) ?? 0;
      const matched = String(getChainData(matchObj, "0") ?? "");
      const rawPos = getChainData(matchObj, "index");
      const position = Math.max(
        0,
        Math.min(typeof rawPos === "number" ? Math.trunc(rawPos) : 0, input.length),
      );
      const captures: (string | undefined)[] = [];
      for (let cap = 1; cap < matchLen; cap++) {
        const value = getChainData(matchObj, String(cap));
        captures.push(value === undefined ? undefined : String(value));
      }
      let replacement: string;
      if (isFunctional) {
        const callArgs: NativeValue[] = [matched, ...captures, position, input];
        const callRes = callFunction(replaceValue, undefined, callArgs);
        if (callRes === ABRUPT) return ABRUPT;
        if (typeof callRes === "string") replacement = callRes;
        else if (
          typeof callRes === "number" ||
          typeof callRes === "boolean" ||
          callRes === null ||
          callRes === undefined
        ) {
          replacement = String(callRes);
        } else {
          throw new TlaStepEngineFallback("regexp functional replace non-primitive return");
        }
      } else if (typeof replaceValue === "string") {
        const substituted = applyReplaceTemplate(matched, input, position, captures, replaceValue);
        if (substituted === undefined) {
          throw new TlaStepEngineFallback("regexp replacement past the substitution limit");
        }
        replacement = substituted;
      } else {
        return NONE;
      }
      if (position >= nextSourcePos) {
        out += input.slice(nextSourcePos, position) + replacement;
        nextSourcePos = position + matched.length;
      }
    }
    return nextSourcePos < input.length ? out + input.slice(nextSourcePos) : out;
  };
  const getUnmodifiedRegExp = (target: NativeValue): RegExp | undefined => {
    if (!isPlainRegExp(target)) return undefined;
    const constructor = intrinsic("RegExp");
    const slots = heap().getSlots(target.id);
    const flags = unitsToString(getFieldOf(slots, FIELDS.flags));
    // V8 matches \B inside a surrogate pair with the u flag, where the spec doesn't look.
    if (
      flags.includes("u") ||
      flags.includes("y") ||
      heap().getOwn(target.id, "lastIndex")?.writable !== true ||
      getChainData(target, "constructor") !== constructor ||
      getChainData(target, matchSymbol) === NONE ||
      !isBuiltinGetter(heap().getOwn(constructor.id, speciesSymbol), REGEXP_SPECIES)
    ) {
      return undefined;
    }
    try {
      return new RegExp(unitsToString(getFieldOf(slots, FIELDS.source)), flags);
    } catch {
      return undefined;
    }
  };
  const putArrayItems = (array: NObj, values: readonly NativeValue[]) => {
    heap().putOwn(array.id, "length", dataDesc(values.length, true, false, false));
    for (let index = 0; index < values.length; index++) {
      heap().putOwn(array.id, String(index), dataDesc(values[index], true, true, true));
    }
    return array;
  };
  const regExpMatch = (target: NObj, input: string): Result | typeof NONE => {
    const array = createArrayFromList([]);
    const results = execRegExpRepeatedly(target, input);
    if (results === NONE || results === ABRUPT) return results;
    if (results.length === 0) return null;
    return putArrayItems(
      array,
      results.map((result) => String(getChainData(result, "0"))),
    );
  };
  const regExpSplit = (target: NObj, compiled: RegExp, input: string): Result | typeof NONE => {
    const slots = heap().getSlots(target.id);
    const splitter = HELPERS.createRegExp([
      getFieldOf(slots, FIELDS.source),
      stringToUnits(`${compiled.flags}y`),
      getFieldOf(slots, FIELD_MATCHER),
      getFieldOf(slots, FIELDS.groups),
      getFieldOf(slots, FIELDS.foldedSingles),
    ]);
    const array = createArrayFromList([]);
    const scanner = new RegExp(compiled, `${compiled.flags.replace("g", "")}g`);
    const pieces: (string | undefined)[] = [];
    let pieceStart = 0;
    while (scanner.lastIndex < input.length) {
      const match = scanner.exec(input);
      if (match === null || match.index === input.length) {
        heap().putOwn(splitter.id, "lastIndex", dataDesc(0, true, false, false));
        break;
      }
      heap().putOwn(splitter.id, "lastIndex", dataDesc(match.index, true, false, false));
      const result = regExpBuiltinExec(splitter, input);
      if (result === NONE || result === ABRUPT) return result;
      const end = match.index + match[0].length;
      scanner.lastIndex = end === pieceStart ? end + 1 : end;
      if (end === pieceStart) continue;
      pieces.push(input.slice(pieceStart, match.index), ...match.slice(1));
      pieceStart = end;
    }
    return putArrayItems(array, [...pieces, input.slice(pieceStart)]);
  };
  const runRegExpMethod = (
    method: string,
    thisValue: NativeValue,
    first: NativeValue,
    second: NativeValue,
  ): Result | typeof NONE => {
    if (method === "exec") return regExpBuiltinExec(thisValue, first);
    if (method === "replace") return regExpReplace(thisValue, first, second);
    if (!(thisValue instanceof NObj) || heap().getClass(thisValue.id) !== "regexp") return NONE;
    if (typeof first !== "string") return NONE;
    if (method === "match" || method === "split") {
      const compiled = getUnmodifiedRegExp(thisValue);
      if (compiled === undefined || first === "" || second !== undefined) return NONE;
      if (method === "split") return regExpSplit(thisValue, compiled, first);
      return compiled.global ? regExpMatch(thisValue, first) : regExpBuiltinExec(thisValue, first);
    }
    if (method !== "test") return NONE;
    const execMethod = getChainData(thisValue, "exec");
    if (
      !(execMethod instanceof NObj) ||
      heap().getClass(execMethod.id) !== "builtin" ||
      !valuesEqual(getFieldOf(heap().getSlots(execMethod.id), FIELDS.id), REGEXP_EXEC)
    ) {
      return NONE;
    }
    const result = regExpBuiltinExec(thisValue, first);
    if (result === NONE || result === ABRUPT) return result;
    return result !== null;
  };
  const createTypedArray = (
    prototype: NObj,
    bufferPrototype: NObj,
    name: string,
    length: number,
    block: FunctionValue,
  ) => {
    const constants = registers.constants;
    const typedArrayId = heap().allocObject(
      prototype,
      "typedArray",
      constants.makeTypedArraySlots([constants.undefinedValue, name, 0, 0, 0]),
    );
    const bufferId = heap().allocObject(
      bufferPrototype,
      "arrayBuffer",
      constants.makeArrayBufferSlots([block, false, false, false, constants.empty]),
    );
    heap().setSlots(
      typedArrayId,
      constants.makeTypedArraySlots([
        toTla(heap().getRef(bufferId)),
        name,
        getNumber(getFieldOf(block, FIELDS.size)),
        0,
        length,
      ]),
    );
    return heap().getRef(typedArrayId);
  };
  const getBufferSlots = (id: number) => {
    const stored = heap().getBufferSlots(id);
    return stored instanceof NBuffer ? stored.slots : stored;
  };
  const constructBufferView = (
    prototype: NObj,
    name: string,
    elementSize: number,
    buffer: NObj,
    offsetValue: NativeValue,
    lengthValue: NativeValue,
  ): Result | typeof NONE => {
    const slots = getBufferSlots(buffer.id);
    if (getFieldOf(slots, FIELD_DETACHED) === true) return NONE;
    if (lengthValue === undefined && !isEmptyModel(getFieldOf(slots, FIELD_MAX))) return NONE;
    const size = getNumber(getFieldOf(getFieldOf(slots, FIELDS.data), FIELDS.size));
    const offset = offsetValue === undefined ? 0 : offsetValue;
    if (typeof offset !== "number" || !Number.isInteger(offset / elementSize) || offset < 0) {
      return NONE;
    }
    const length = lengthValue === undefined ? (size - offset) / elementSize : lengthValue;
    if (
      typeof length !== "number" ||
      !Number.isInteger(length) ||
      length < 0 ||
      offset + length * elementSize > size
    ) {
      return NONE;
    }
    return heap().getRef(
      heap().allocObject(
        prototype,
        "typedArray",
        registers.constants.makeTypedArraySlots([
          toTla(buffer),
          name,
          length * elementSize + 0,
          offset + 0,
          length + 0,
        ]),
      ),
    );
  };
  const constructTypedArray = (
    name: string,
    args: NativeValue[],
    newTarget: NativeValue,
  ): Result | typeof NONE => {
    const elementSize = typedArrays.getElementSize(name);
    if (elementSize === undefined) return NONE;
    const lengthValue = args[0];
    const length =
      lengthValue === undefined
        ? 0
        : typeof lengthValue === "number" &&
            Number.isInteger(lengthValue) &&
            lengthValue >= 0 &&
            lengthValue * elementSize <= MOST_ZEROED_BYTES
          ? lengthValue + 0
          : -1;
    const prototype = getConstructedPrototype(newTarget);
    if (
      prototype !== undefined &&
      lengthValue instanceof NObj &&
      heap().getClass(lengthValue.id) === "arrayBuffer"
    ) {
      return constructBufferView(prototype, name, elementSize, lengthValue, args[1], args[2]);
    }
    const bufferPrototype = getConstructedPrototype(intrinsic("ArrayBuffer"));
    return length < 0 || prototype === undefined || bufferPrototype === undefined
      ? NONE
      : createTypedArray(
          prototype,
          bufferPrototype,
          name,
          length,
          getZeroBlock(length * elementSize),
        );
  };
  const textEncode = (thisValue: NativeValue, input: NativeValue): Result | typeof NONE => {
    if (!(thisValue instanceof NObj) || heap().getClass(thisValue.id) !== "proxy") return NONE;
    const target = fromTla(getFieldOf(heap().getSlots(thisValue.id), FIELDS.target));
    if (!(target instanceof NObj) || !valuesEqual(heap().getSlots(target.id), TEXT_ENCODER_SLOTS)) {
      return NONE;
    }
    const text = input === undefined ? "" : typeof input === "string" ? input : undefined;
    if (text === undefined) return NONE;
    const uint8ArrayPrototype = getConstructedPrototype(intrinsic("Uint8Array"));
    const arrayBufferPrototype = getConstructedPrototype(intrinsic("ArrayBuffer"));
    if (uint8ArrayPrototype === undefined || arrayBufferPrototype === undefined) return NONE;
    const bytes = UTF8_ENCODER.encode(text);
    if (bytes.length > MAX_DATA_BLOCK_BYTES) return NONE;
    const pages: Value[] = [];
    for (let offset = 0; offset < bytes.length; offset += DATA_BLOCK_PAGE_SIZE) {
      const end = Math.min(offset + DATA_BLOCK_PAGE_SIZE, bytes.length);
      const page: number[] = [];
      page.length = end - offset;
      for (let index = offset; index < end; index++) page[index - offset] = bytes[index];
      pages.push(createTuple(page));
    }
    return createTypedArray(
      uint8ArrayPrototype,
      arrayBufferPrototype,
      "Uint8Array",
      bytes.length,
      registers.constants.makeDataBlock([
        bytes.length,
        pages.length === 0 ? registers.constants.emptyTuple : createTuple(pages),
      ]),
    );
  };
  const joinArray = (target: NativeValue, separatorValue: NativeValue): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    if (
      length === undefined ||
      (separatorValue !== undefined && typeof separatorValue !== "string")
    ) {
      return NONE;
    }
    const separator = separatorValue === undefined ? "," : separatorValue;
    if (length === 0) return "";
    const object = toObject(target);
    const parts: string[] = [];
    parts.length = length;
    let joinedLength = (length - 1) * separator.length;
    for (let index = 0; index < length; index++) {
      const value = getChainData(object, String(index));
      if (value === NONE) return NONE;
      if (value === undefined || value === null) {
        parts[index] = "";
      } else if (
        typeof value === "string" ||
        typeof value === "number" ||
        typeof value === "boolean"
      ) {
        parts[index] = String(value);
      } else {
        return NONE;
      }
      joinedLength += parts[index].length;
    }
    return joinedLength > STRING_MOST ? throwStringLength() : parts.join(separator);
  };
  const createBuiltinObject = (
    id: Value,
    length: number,
    name: string,
    isConstruct: boolean,
    data: Value,
  ) => {
    const objectId = heap().allocObject(
      intrinsic("FunctionPrototype"),
      "builtin",
      createRecord([
        ["constructor", isConstruct],
        ["data", data],
        ["id", id],
        ["initialName", toCodeUnitSequence(name)],
        ["realm", heap().realmId],
      ]),
    );
    heap().putOwn(objectId, "length", dataDesc(length, false, false, true));
    heap().putOwn(objectId, "name", dataDesc(name, false, false, true));
    return heap().getRef(objectId);
  };
  const createStoppingProxy = (
    target: NObj,
    name: string,
    allowed: readonly { trap: string; method: string; data?: Value }[],
  ) => {
    const handlerId = heap().allocObject(null, "ordinary", registers.constants.makeNone([true]));
    const stop = createBuiltinObject(MODULE_HOST_STOP_ID, 0, "", false, toCodeUnitSequence(name));
    const stopDesc = dataDesc(stop, true, true, true);
    for (let index = 0; index < COMMONJS_TRAPS.length; index++) {
      heap().putOwn(handlerId, COMMONJS_TRAPS[index], stopDesc);
    }
    const empty = registers.constants.empty;
    for (let index = 0; index < allowed.length; index++) {
      const entry = allowed[index];
      const trapFn = createBuiltinObject(
        createTuple(["Module", entry.method]),
        0,
        "",
        false,
        entry.data ?? empty,
      );
      heap().putOwn(handlerId, entry.trap, dataDesc(trapFn, true, true, true));
    }
    const handler = heap().getRef(handlerId);
    const proxyId = heap().allocObject(
      null,
      "proxy",
      createRecord([
        ["callable", isCallable(target)],
        ["constructor", isConstructor(target)],
        ["handler", toTla(handler)],
        ["target", toTla(target)],
      ]),
    );
    return heap().getRef(proxyId);
  };
  const noPrivateEnvironment = createRecord([
    ["names", emptyTuple()],
    ["outer", registers.constants.nullValue],
  ]);
  const moduleNodeKey =
    program.context.environment.substitutions.get("ModuleNode@ESRuntime") ?? "ModuleNode@ESRuntime";
  const exportEntryShape = createShape([
    "exportName",
    "form",
    "importName",
    "localName",
    "request",
  ]);
  const noAttributesValue = createFunction([]);
  const evalConstCache = new Map<number, Value>();
  interface EvalRecordShapePlan {
    readonly fieldIds: Int32Array;
    readonly shape: ReturnType<typeof createShape>;
  }
  let cachedDispatchLazy: ReturnType<typeof getStoredBody> | null | undefined;
  let cachedDispatchDefIndex: Int32Array | undefined;
  let recordShapePlans: EvalRecordShapePlan[] = [];
  let recordShapeEpoch = -1;
  const getDispatchInfo = () => {
    if (cachedDispatchLazy !== undefined) {
      return cachedDispatchLazy === null
        ? undefined
        : { lazy: cachedDispatchLazy, defIndex: cachedDispatchDefIndex! };
    }
    const env = program.context.environment;
    const dispatchDef = env.definitions.get(moduleNodeKey);
    if (dispatchDef === undefined || dispatchDef.kind !== "Operator") {
      cachedDispatchLazy = null;
      return undefined;
    }
    const dispatchLazy = getStoredBody(dispatchDef);
    if (dispatchLazy === undefined) {
      cachedDispatchLazy = null;
      return undefined;
    }
    let defIndex = getModuleNodeDefIndex(dispatchLazy.stored);
    if (env.constants.size > 0 || env.replacedDefinitions.size > 0) {
      const textIds = dispatchLazy.stored.code.textIds;
      let cloned: Int32Array | undefined;
      const excludeName = (shortName: string) => {
        if (textIds !== undefined) {
          const tid = textIds.get(shortName);
          if (tid !== undefined && tid < defIndex.length && defIndex[tid] !== -1) {
            cloned ??= defIndex.slice();
            cloned[tid] = -1;
          }
        }
      };
      for (const k of env.constants.keys()) {
        excludeName(k.endsWith("@ProgramCode") ? k.slice(0, -12) : k);
      }
      for (const k of env.replacedDefinitions.keys()) {
        if (k.endsWith("@ProgramCode")) excludeName(k.slice(0, -12));
      }
      if (cloned !== undefined) defIndex = cloned;
    }
    cachedDispatchLazy = dispatchLazy;
    cachedDispatchDefIndex = defIndex;
    return { lazy: dispatchLazy, defIndex };
  };
  const getModuleNodeFast = (fileIdVal: Value): Value | undefined => {
    if (typeof fileIdVal !== "number") return undefined;
    const dispatchInfo = getDispatchInfo();
    if (dispatchInfo === undefined) return undefined;
    const dispatchLazy = dispatchInfo.lazy;
    const defIndex = dispatchInfo.defIndex;
    const envDefs = program.context.environment.definitions;
    const stored = dispatchLazy.stored;
    const defNodes = stored.definitionNodes;
    const bodyNodes = stored.bodyNodes;
    const code = stored.code;
    const kinds = code.kinds;
    const names = code.names;
    const firsts = code.firsts;
    const counts = code.counts;
    const operands = code.operands;
    const texts = code.texts;
    // Walk binary dispatch tree of ProgramModuleNode(id)
    let cur = bodyNodes[dispatchLazy.tree];
    while (kinds[cur] === CODE_KINDS.Let) {
      cur = operands[firsts[cur] + counts[cur] - 1];
    }
    let steps = 0;
    while (kinds[cur] === CODE_KINDS.If && ++steps < 64) {
      const f = firsts[cur];
      const cond = operands[f];
      if (kinds[cond] !== CODE_KINDS.Apply || counts[cond] !== 2) return undefined;
      const op = texts[names[cond]];
      const cf = firsts[cond];
      const rhs = operands[cf + 1];
      if (kinds[rhs] !== CODE_KINDS.Number) return undefined;
      const rhsNum = Number(texts[names[rhs]]);
      if (op === "<=") {
        cur = fileIdVal <= rhsNum ? operands[f + 1] : operands[f + 2];
      } else if (op === "=") {
        cur = fileIdVal === rhsNum ? operands[f + 1] : operands[f + 2];
      } else {
        return undefined;
      }
    }
    if (kinds[cur] !== CODE_KINDS.Identifier) return undefined;
    const leafNameId = names[cur];
    let targetTree = leafNameId < defIndex.length ? defIndex[leafNameId] : -1;
    if (targetTree >= 0 && counts[defNodes[targetTree]] !== 1) targetTree = -1;
    if (targetTree < 0) {
      const leafName = texts[leafNameId];
      const targetDef = envDefs.get(`${leafName}@ProgramCode`) ?? envDefs.get(leafName);
      if (
        targetDef === undefined ||
        targetDef.kind !== "Operator" ||
        targetDef.params.length !== 0
      ) {
        return undefined;
      }
      const targetLazy = getStoredBody(targetDef);
      if (targetLazy === undefined || targetLazy.stored !== stored) return undefined;
      targetTree = targetLazy.tree;
    }
    const prefixKey = stored.prefixKey;
    const prefixTreeCount = stored.prefixTreeCount ?? 0;
    const isPrefixNode = prefixKey !== undefined && targetTree < prefixTreeCount;
    const stringOrderEpoch = getStringOrderEpoch();
    const prefixNodeCacheKey =
      isPrefixNode && prefixKey !== undefined ? `${prefixKey}\0${stringOrderEpoch}` : undefined;
    if (prefixNodeCacheKey !== undefined) {
      const hit = getPrefixModuleNodeMap(prefixNodeCacheKey).get(fileIdVal);
      if (hit !== undefined) return hit;
    }
    if (recordShapeEpoch !== stringOrderEpoch) {
      recordShapePlans = [];
      recordShapeEpoch = stringOrderEpoch;
    }
    const empty = registers.constants.empty;
    const emptySeq = registers.constants.emptyTuple;
    const evalNode = (node: number): Value | undefined => {
      switch (kinds[node]) {
        case CODE_KINDS.Number: {
          const n = Number(texts[names[node]]);
          return Number.isSafeInteger(n) ? n : undefined;
        }
        case CODE_KINDS.String:
          return texts[names[node]];
        case CODE_KINDS.Units:
          return stringToUnits(texts[names[node]]);
        case CODE_KINDS.Identifier: {
          const nameId = names[node];
          const cached = evalConstCache.get(nameId);
          if (cached !== undefined) return cached;
          const name = texts[nameId];
          if (name === "TRUE") return true;
          if (name === "FALSE") return false;
          if (name === "Empty") return empty;
          if (name === "Undefined") return registers.constants.undefinedValue;
          if (name === "Null") return registers.constants.nullValue;
          if (name === "NoAttributes") return noAttributesValue;
          const subTree = nameId < defIndex.length ? defIndex[nameId] : -1;
          if (subTree >= 0) {
            if (counts[defNodes[subTree]] !== 1) return undefined;
            const val = evalNode(bodyNodes[subTree]);
            if (val !== undefined) evalConstCache.set(nameId, val);
            return val;
          }
          const subDef = envDefs.get(`${name}@ProgramCode`) ?? envDefs.get(name);
          if (subDef === undefined || subDef.kind !== "Operator" || subDef.params.length !== 0) {
            return undefined;
          }
          const subLazy = getStoredBody(subDef);
          if (subLazy === undefined) {
            const subBody = subDef.body;
            if (subBody.kind === "Number") {
              const n = Number(subBody.value);
              if (Number.isSafeInteger(n)) {
                evalConstCache.set(nameId, n);
                return n;
              }
            }
            return undefined;
          }
          if (subLazy.stored !== stored) return undefined;
          const val = evalNode(bodyNodes[subLazy.tree]);
          if (val !== undefined) evalConstCache.set(nameId, val);
          return val;
        }
        case CODE_KINDS.Tuple: {
          const count = counts[node];
          if (count === 0) return emptySeq;
          const f = firsts[node];
          // eslint-disable-next-line unicorn/no-new-array
          const items = new Array<Value>(count);
          for (let i = 0; i < count; i++) {
            const v = evalNode(operands[f + i]);
            if (v === undefined) return undefined;
            items[i] = v;
          }
          return createTuple(items);
        }
        case CODE_KINDS.SetEnumeration: {
          const count = counts[node];
          if (count === 0) return EMPTY_SET;
          const f = firsts[node];
          // eslint-disable-next-line unicorn/no-new-array
          const items = new Array<Value>(count);
          for (let i = 0; i < count; i++) {
            const v = evalNode(operands[f + i]);
            if (v === undefined) return undefined;
            items[i] = v;
          }
          return createSet(items);
        }
        case CODE_KINDS.Record: {
          const count = counts[node];
          const f = firsts[node];
          let plan: EvalRecordShapePlan | undefined;
          for (let p = 0; p < recordShapePlans.length; p++) {
            const candidate = recordShapePlans[p];
            if (candidate.fieldIds.length !== count) continue;
            let match = true;
            for (let i = 0; i < count; i++) {
              if (candidate.fieldIds[i] !== names[operands[f + i]]) {
                match = false;
                break;
              }
            }
            if (match) {
              plan = candidate;
              break;
            }
          }
          if (plan === undefined) {
            const fieldIds = new Int32Array(count);
            // eslint-disable-next-line unicorn/no-new-array
            const fieldNames = new Array<string>(count);
            for (let i = 0; i < count; i++) {
              const fid = names[operands[f + i]];
              fieldIds[i] = fid;
              fieldNames[i] = texts[fid];
            }
            const shape = createShape(fieldNames);
            plan = { fieldIds, shape };
            if (recordShapePlans.length < 32) recordShapePlans.push(plan);
          }
          // eslint-disable-next-line unicorn/no-new-array
          const values = new Array<Value>(count);
          for (let i = 0; i < count; i++) {
            const fieldNode = operands[f + i];
            const v = evalNode(operands[firsts[fieldNode]]);
            if (v === undefined) return undefined;
            values[i] = v;
          }
          return plan.shape(values);
        }
        case CODE_KINDS.Apply: {
          const op = texts[names[node]];
          const count = counts[node];
          const f = firsts[node];
          if (op === "StringUnits" && count === 1) {
            const s = evalNode(operands[f]);
            return typeof s === "string" ? stringToUnits(s) : undefined;
          }
          if (op === "+" && count === 2) {
            const a = evalNode(operands[f]);
            const b = evalNode(operands[f + 1]);
            if (typeof a !== "number" || typeof b !== "number") return undefined;
            const sum = a + b;
            return Number.isSafeInteger(sum) ? sum : undefined;
          }
          if (op === "-" && count === 1) {
            const a = evalNode(operands[f]);
            return typeof a === "number" ? -a : undefined;
          }
          if (op === ":>" && count === 2) {
            const k = evalNode(operands[f]);
            const v = evalNode(operands[f + 1]);
            if (k === undefined || v === undefined) return undefined;
            return createFunction([[k, v]]);
          }
          if (op === "@@" && count === 2) {
            // Fast path: flatten @@ chains of distinct Units :> Value pairs into a single createFunction call.
            const stack: number[] = [operands[f + 1], operands[f]];
            const entries: [Value, Value][] = [];
            const seenUnitKeys = new Set<string>();
            let flatOk = true;
            while (stack.length > 0) {
              const curNode = stack.pop()!;
              if (kinds[curNode] === CODE_KINDS.Apply && counts[curNode] === 2) {
                const curOp = texts[names[curNode]];
                const cf = firsts[curNode];
                if (curOp === "@@") {
                  stack.push(operands[cf + 1], operands[cf]);
                  continue;
                }
                if (curOp === ":>") {
                  const keyNode = operands[cf];
                  let rawKey: string | undefined;
                  if (kinds[keyNode] === CODE_KINDS.Units) {
                    rawKey = texts[names[keyNode]];
                  } else if (
                    kinds[keyNode] === CODE_KINDS.Apply &&
                    counts[keyNode] === 1 &&
                    texts[names[keyNode]] === "StringUnits" &&
                    kinds[operands[firsts[keyNode]]] === CODE_KINDS.String
                  ) {
                    rawKey = texts[names[operands[firsts[keyNode]]]];
                  }
                  if (rawKey !== undefined) {
                    const v = evalNode(operands[cf + 1]);
                    if (v === undefined) return undefined;
                    if (!seenUnitKeys.has(rawKey)) {
                      seenUnitKeys.add(rawKey);
                      entries.push([stringToUnits(rawKey), v]);
                    }
                    continue;
                  }
                }
              }
              flatOk = false;
              break;
            }
            if (flatOk && entries.length > 0) {
              return createFunction(entries);
            }
            const a = evalNode(operands[f]);
            const b = evalNode(operands[f + 1]);
            if (
              a === undefined ||
              b === undefined ||
              typeof a !== "object" ||
              a.kind !== "Function" ||
              typeof b !== "object" ||
              b.kind !== "Function"
            ) {
              return undefined;
            }
            return combineFunctions(a, b);
          }
          if (op === "LocalExport" && count === 2) {
            const exportName = evalNode(operands[f]);
            const localName = evalNode(operands[f + 1]);
            if (exportName === undefined || localName === undefined) return undefined;
            return exportEntryShape([exportName, "local", emptySeq, localName, empty]);
          }
          if (op === "ExportEntry" && count === 5) {
            const exportName = evalNode(operands[f]);
            const request = evalNode(operands[f + 1]);
            const form = evalNode(operands[f + 2]);
            const importName = evalNode(operands[f + 3]);
            const localName = evalNode(operands[f + 4]);
            if (
              exportName === undefined ||
              request === undefined ||
              form === undefined ||
              importName === undefined ||
              localName === undefined
            ) {
              return undefined;
            }
            return exportEntryShape([exportName, form, importName, localName, request]);
          }
          return undefined;
        }
        default:
          return undefined;
      }
    };
    const evaluated = evalNode(bodyNodes[targetTree]);
    if (evaluated !== undefined && prefixNodeCacheKey !== undefined) {
      getPrefixModuleNodeMap(prefixNodeCacheKey).set(fileIdVal, evaluated);
    }
    return evaluated;
  };
  registerProgramModuleNodeFast(program, getModuleNodeFast);
  const isFileInPrefix = (fileId: number): boolean => {
    const envDefs = program.context.environment.definitions;
    const dispatchDef = envDefs.get(moduleNodeKey);
    if (dispatchDef === undefined || dispatchDef.kind !== "Operator") return false;
    const dispatchLazy = getStoredBody(dispatchDef);
    if (dispatchLazy === undefined) return false;
    const stored = dispatchLazy.stored;
    const prefixKey = stored.prefixKey;
    const prefixTreeCount = stored.prefixTreeCount ?? 0;
    if (prefixKey === undefined || prefixTreeCount <= 0) return false;
    const code = stored.code;
    const kinds = code.kinds;
    const names = code.names;
    const firsts = code.firsts;
    const counts = code.counts;
    const operands = code.operands;
    const texts = code.texts;
    let cur = stored.bodyNodes[dispatchLazy.tree];
    while (kinds[cur] === CODE_KINDS.Let) {
      cur = operands[firsts[cur] + counts[cur] - 1];
    }
    let steps = 0;
    while (kinds[cur] === CODE_KINDS.If && ++steps < 64) {
      const f = firsts[cur];
      const cond = operands[f];
      if (kinds[cond] !== CODE_KINDS.Apply || counts[cond] !== 2) return false;
      const op = texts[names[cond]];
      const cf = firsts[cond];
      const rhs = operands[cf + 1];
      if (kinds[rhs] !== CODE_KINDS.Number) return false;
      const rhsNum = Number(texts[names[rhs]]);
      if (op === "<=") {
        cur = fileId <= rhsNum ? operands[f + 1] : operands[f + 2];
      } else if (op === "=") {
        cur = fileId === rhsNum ? operands[f + 1] : operands[f + 2];
      } else {
        return false;
      }
    }
    if (kinds[cur] !== CODE_KINDS.Identifier) return false;
    const leafName = texts[names[cur]];
    const targetDef = envDefs.get(`${leafName}@ProgramCode`) ?? envDefs.get(leafName);
    if (targetDef === undefined || targetDef.kind !== "Operator" || targetDef.params.length !== 0) {
      return false;
    }
    const targetLazy = getStoredBody(targetDef);
    return (
      targetLazy !== undefined && targetLazy.stored === stored && targetLazy.tree < prefixTreeCount
    );
  };
  const findDispatchLeafTree = (
    dispatchKey: string,
    idNum: number,
  ):
    | {
        stored: NonNullable<ReturnType<typeof getStoredBody>>["stored"] | undefined;
        tree: number;
        leafNode?: number;
        leafExpr?: Expression;
      }
    | undefined => {
    const dispatchDef =
      program.context.environment.replacedDefinitions.get(dispatchKey) ??
      program.context.environment.definitions.get(dispatchKey);
    if (dispatchDef === undefined || dispatchDef.kind !== "Operator") return undefined;
    const dispatchLazy = getStoredBody(dispatchDef);
    if (dispatchLazy === undefined) {
      let expr: Expression = dispatchDef.body;
      while (expr.kind === "Let") expr = expr.body;
      let steps = 0;
      while (expr.kind === "If" && ++steps < 64) {
        const cond: Expression = expr.condition;
        if (cond.kind !== "Apply" || cond.args.length !== 2) break;
        const rhs: Expression = cond.args[1];
        if (rhs.kind !== "Number") break;
        if (cond.operator === "<=") {
          expr = idNum <= rhs.value ? expr.consequent : expr.alternative;
        } else if (cond.operator === "=") {
          expr = idNum === rhs.value ? expr.consequent : expr.alternative;
        } else {
          break;
        }
      }
      const leafName =
        expr.kind === "Identifier" ? expr.name : expr.kind === "Apply" ? expr.operator : undefined;
      if (leafName !== undefined) {
        const targetDef =
          getTlaDefinition(program, `${leafName}@ProgramCode`) ??
          getTlaDefinition(program, leafName);
        if (targetDef !== undefined && targetDef.kind === "Operator") {
          const targetLazy = getStoredBody(targetDef);
          if (targetLazy !== undefined) {
            return { stored: targetLazy.stored, tree: targetLazy.tree };
          }
        }
      }
      return { stored: undefined, tree: -1, leafExpr: expr };
    }
    const stored = dispatchLazy.stored;
    const code = stored.code;
    const kinds = code.kinds;
    const names = code.names;
    const firsts = code.firsts;
    const counts = code.counts;
    const operands = code.operands;
    const texts = code.texts;
    let cur = stored.bodyNodes[dispatchLazy.tree];
    while (kinds[cur] === CODE_KINDS.Let) {
      cur = operands[firsts[cur] + counts[cur] - 1];
    }
    let steps = 0;
    while (kinds[cur] === CODE_KINDS.If && ++steps < 64) {
      const f = firsts[cur];
      const cond = operands[f];
      if (kinds[cond] !== CODE_KINDS.Apply || counts[cond] !== 2) break;
      const op = texts[names[cond]];
      const cf = firsts[cond];
      const rhs = operands[cf + 1];
      if (kinds[rhs] !== CODE_KINDS.Number) break;
      const rhsNum = Number(texts[names[rhs]]);
      if (op === "<=") {
        cur = idNum <= rhsNum ? operands[f + 1] : operands[f + 2];
      } else if (op === "=") {
        cur = idNum === rhsNum ? operands[f + 1] : operands[f + 2];
      } else {
        break;
      }
    }
    if (kinds[cur] === CODE_KINDS.Identifier || kinds[cur] === CODE_KINDS.Apply) {
      const leafName = texts[names[cur]];
      const targetDef =
        getTlaDefinition(program, `${leafName}@ProgramCode`) ?? getTlaDefinition(program, leafName);
      if (targetDef !== undefined && targetDef.kind === "Operator") {
        const targetLazy = getStoredBody(targetDef);
        if (targetLazy !== undefined && targetLazy.stored === stored) {
          return { stored, tree: targetLazy.tree };
        }
      }
    }
    return { stored, tree: -1, leafNode: cur };
  };
  const hashNonPrefixModule = (fileId: number, bodyCodeId: number): string | undefined => {
    const modHit = findDispatchLeafTree(moduleNodeKey, fileId);
    const declHit = findDispatchLeafTree("ProgramModuleDeclarations@ProgramCode", fileId);
    const bodyHit = findDispatchLeafTree("ProgramRunBody@ProgramCode", bodyCodeId);
    if (modHit === undefined || declHit === undefined || bodyHit === undefined) return undefined;
    if (modHit.stored === undefined || modHit.tree < 0) return undefined;
    const stored = modHit.stored;
    if (
      (declHit.stored !== undefined && declHit.stored !== stored) ||
      (bodyHit.stored !== undefined && bodyHit.stored !== stored)
    ) {
      return undefined;
    }
    const prefixTreeCount = stored.prefixTreeCount ?? 0;
    const code = stored.code;
    const kinds = code.kinds;
    const names = code.names;
    const firsts = code.firsts;
    const counts = code.counts;
    const operands = code.operands;
    const texts = code.texts;
    const visited = new Set<number>();
    const treeStack: number[] = [modHit.tree];
    const nodeStack: number[] = [];
    if (declHit.tree >= 0) treeStack.push(declHit.tree);
    else if (declHit.leafNode !== undefined) nodeStack.push(declHit.leafNode);
    if (bodyHit.tree >= 0) treeStack.push(bodyHit.tree);
    else if (bodyHit.leafNode !== undefined) nodeStack.push(bodyHit.leafNode);
    let h1 = 0x811c9dc5 | 0;
    let h2 = 0x01000193 | 0;
    const mix = (v: number) => {
      h1 = Math.imul(h1 ^ v, 0x01000193);
      h2 = Math.imul(h2 ^ (v + 0x9e3779b9), 0x85ebca6b);
    };
    const mixStr = (s: string) => {
      mix(s.length);
      for (let i = 0; i < s.length; i++) mix(s.charCodeAt(i));
    };
    let nodeBudget = 50000;
    const mixExpr = (expr: Expression): boolean => {
      if (--nodeBudget < 0) return false;
      mixStr(expr.kind);
      switch (expr.kind) {
        case "Identifier":
          mixStr(expr.name);
          return true;
        case "Number":
          mixStr(expr.text ?? String(expr.value));
          return true;
        case "String":
          mixStr(expr.value);
          return true;
        case "Apply":
          mixStr(expr.operator);
          mix(expr.args.length);
          for (let i = 0; i < expr.args.length; i++) {
            if (!mixExpr(expr.args[i])) return false;
          }
          return true;
        case "Tuple":
          mix(expr.elements.length);
          for (let i = 0; i < expr.elements.length; i++) {
            if (!mixExpr(expr.elements[i])) return false;
          }
          return true;
        case "Record":
          mix(expr.fields.length);
          for (let i = 0; i < expr.fields.length; i++) {
            mixStr(expr.fields[i].name);
            if (!mixExpr(expr.fields[i].value)) return false;
          }
          return true;
        case "FieldAccess":
          mixStr(expr.field);
          return mixExpr(expr.record);
        default:
          return false;
      }
    };
    if (declHit.leafExpr !== undefined && !mixExpr(declHit.leafExpr)) return undefined;
    if (bodyHit.leafExpr !== undefined && !mixExpr(bodyHit.leafExpr)) return undefined;
    const drainNodes = () => {
      while (nodeStack.length > 0) {
        if (--nodeBudget < 0) return false;
        const n = nodeStack.pop()!;
        const k = kinds[n];
        const c = counts[n];
        mix((k << 16) ^ c);
        const nm = names[n];
        if (nm >= 0) {
          const txt = texts[nm];
          mixStr(txt);
          if (k === CODE_KINDS.Identifier || k === CODE_KINDS.Apply) {
            const subDef = getTlaDefinition(program, `${txt}@ProgramCode`);
            if (subDef !== undefined && subDef.kind === "Operator") {
              const subLazy = getStoredBody(subDef);
              if (
                subLazy !== undefined &&
                subLazy.stored === stored &&
                !visited.has(subLazy.tree)
              ) {
                treeStack.push(subLazy.tree);
              }
            }
          }
        }
        const f = firsts[n];
        for (let i = c - 1; i >= 0; i--) nodeStack.push(operands[f + i]);
      }
      return true;
    };
    if (!drainNodes()) return undefined;
    while (treeStack.length > 0) {
      const t = treeStack.pop()!;
      if (visited.has(t)) continue;
      visited.add(t);
      if (t < prefixTreeCount) {
        mix(-1 - t);
        continue;
      }
      mix(0x55aa55aa);
      nodeStack.push(stored.bodyNodes[t]);
      if (!drainNodes()) return undefined;
    }
    return `${h1 >>> 0}:${h2 >>> 0}:${visited.size}`;
  };
  const verifyNonPrefixChecks = (
    checks: readonly RunModuleNonPrefixCheck[] | undefined,
  ): boolean => {
    if (checks === undefined || checks.length === 0) return true;
    for (let i = 0; i < checks.length; i++) {
      const c = checks[i];
      if (hashNonPrefixModule(c.fileId, c.bodyCodeId) !== c.sig) return false;
    }
    return true;
  };
  const requireCommonJsFile = (targetId: Value, parent: Value): Result | typeof NONE => {
    const required = heap().getField(FIELDS.required);
    const existing = lookup(required, targetId);
    if (existing !== undefined) {
      if (getField(existing, FIELDS.loaded) === true) {
        const mod = fromTla(getFieldOf(existing, FIELDS.module));
        return mod instanceof NObj ? getV(mod, "exports", mod) : NONE;
      }
      return NONE;
    }
    const node = getModuleNodeFast(targetId) ?? callTla(program, moduleNodeKey, [targetId]);
    if (getField(node, FIELDS.kind) !== "commonjs") return NONE;
    const code = getFieldOf(node, FIELDS.code);
    if (isModelValue(code)) return NONE;
    const objectProto = intrinsic("ObjectPrototype");
    const noneSlots = registers.constants.makeNone([true]);
    const exportsId = heap().allocObject(objectProto, "ordinary", noneSlots);
    const exportsObj = heap().getRef(exportsId);
    const moduleId = heap().allocObject(objectProto, "ordinary", noneSlots);
    const moduleObj = heap().getRef(moduleId);
    heap().putOwn(moduleId, "exports", dataDesc(exportsObj, true, true, true));
    const requireObj = createBuiltinObject(MODULE_REQUIRE_ID, 1, "require", true, targetId);
    const moduleProxy = createStoppingProxy(moduleObj, "module", [
      { trap: "get", method: "moduleExportsGet" },
      { trap: "set", method: "moduleExportsSet" },
    ]);
    const requireProxy = createStoppingProxy(requireObj, "require", [
      { trap: "apply", method: "requireApply" },
    ]);
    const strict = getFieldOf(code, FIELDS.strict);
    const thisMode = strict === true ? "strict" : "global";
    const empty = registers.constants.empty;
    const fnSlots = registers.constants.makeSlots([
      heap().realmId,
      getFieldOf(code, FIELDS.kind),
      emptyTuple(),
      code,
      heap().getField(FIELDS.globalEnv),
      noPrivateEnvironment,
      thisMode,
      strict,
      registers.constants.undefinedValue,
      "base",
      false,
      false,
      emptyTuple(),
      emptyTuple(),
      empty,
      empty,
      getFieldOf(code, FIELDS.sourceText),
    ]);
    const fnId = heap().allocObject(intrinsic("FunctionPrototype"), "function", fnSlots);
    heap().putOwn(
      fnId,
      "length",
      dataDesc(getNumber(getField(code, FIELDS.length)), false, false, true),
    );
    const fnObj = heap().getRef(fnId);
    const entry = createRecord([
      ["loaded", false],
      ["module", toTla(moduleObj)],
      ["parent", parent],
    ]);
    heap().setField(
      "required",
      combineFunctions(
        createFunction([[targetId, entry]]),
        getFunction(heap().getField(FIELDS.required)),
      ),
    );
    const filename = unitsToString(getFieldOf(node, FIELD_FILENAME));
    const dirname = unitsToString(getFieldOf(node, FIELD_DIRNAME));
    const callResult = callFunction(fnObj, exportsObj, [
      exportsObj,
      requireProxy,
      moduleProxy,
      filename,
      dirname,
    ]);
    if (callResult === ABRUPT) {
      const currentRequired = getFunction(heap().getField(FIELDS.required));
      const pairs: [Value, Value][] = [];
      for (let index = 0; index < currentRequired.domain.length; index++) {
        const key = currentRequired.domain[index];
        if (!valuesEqual(key, targetId)) pairs.push([key, currentRequired.range[index]]);
      }
      heap().setField("required", pairs.length === 0 ? emptyTuple() : createFunction(pairs));
      return ABRUPT;
    }
    heap().setField(
      "required",
      updateFunction(heap().getField(FIELDS.required), [targetId, "loaded"], 0, () => true),
    );
    return getV(moduleObj, "exports", moduleObj);
  };
  const readDomTablesFromStored = (): DomTablesNative | undefined => {
    const kindsDef = getTlaDefinition(program, "HostDomKinds@ProgramCode");
    const membersDef = getTlaDefinition(program, "HostDomMembers@ProgramCode");
    const optionalDef = getTlaDefinition(program, "HostDomOptional@ProgramCode");
    if (kindsDef === undefined || membersDef === undefined || optionalDef === undefined) {
      return undefined;
    }
    const kindsStored = getStoredBody(kindsDef);
    const membersStored = getStoredBody(membersDef);
    const optionalStored = getStoredBody(optionalDef);
    if (kindsStored === undefined || membersStored === undefined || optionalStored === undefined) {
      return undefined;
    }
    const resolveNode = (
      code: StoredCodeView,
      node: number,
    ): { code: StoredCodeView; node: number } | undefined => {
      let currentCode = code;
      let currentNode = node;
      for (let hops = 0; hops < 8; hops++) {
        const kind = currentCode.kinds[currentNode];
        if (kind === CODE_KINDS.Definition) {
          const count = currentCode.counts[currentNode];
          if (count === 0) return undefined;
          currentNode = currentCode.operands[currentCode.firsts[currentNode] + count - 1];
          continue;
        }
        if (kind === CODE_KINDS.Identifier) {
          const refName = currentCode.texts[currentCode.names[currentNode]];
          const fastTree =
            currentCode === kindsStored.stored.code
              ? findStoredTreeByName(kindsStored.stored, refName)
              : -1;
          if (fastTree !== -1) {
            currentNode = kindsStored.stored.bodyNodes[fastTree];
            continue;
          }
          const refDef = getTlaDefinition(program, `${refName}@ProgramCode`);
          if (refDef === undefined) return undefined;
          const refStored = getStoredBody(refDef);
          if (refStored === undefined) return undefined;
          currentCode = refStored.stored.code;
          currentNode = refStored.stored.bodyNodes[refStored.tree];
          continue;
        }
        return { code: currentCode, node: currentNode };
      }
      return undefined;
    };
    const readUnitsString = (code: StoredCodeView, node: number): string | undefined => {
      const resolved = resolveNode(code, node);
      if (resolved === undefined) return undefined;
      const resolvedCode = resolved.code;
      const resolvedNode = resolved.node;
      const kind = resolvedCode.kinds[resolvedNode];
      if (kind === CODE_KINDS.Units) return resolvedCode.texts[resolvedCode.names[resolvedNode]];
      if (
        kind === CODE_KINDS.Apply &&
        resolvedCode.counts[resolvedNode] === 1 &&
        resolvedCode.texts[resolvedCode.names[resolvedNode]] === "StringUnits"
      ) {
        const arg = resolvedCode.operands[resolvedCode.firsts[resolvedNode]];
        if (resolvedCode.kinds[arg] === CODE_KINDS.String) {
          return resolvedCode.texts[resolvedCode.names[arg]];
        }
      }
      if (kind === CODE_KINDS.Tuple) {
        const count = resolvedCode.counts[resolvedNode];
        if (count === 0) return "";
        const first = resolvedCode.firsts[resolvedNode];
        const codes: number[] = Array.from({ length: count });
        for (let index = 0; index < count; index++) {
          const elem = resolvedCode.operands[first + index];
          if (resolvedCode.kinds[elem] !== CODE_KINDS.Number) return undefined;
          codes[index] = Number(resolvedCode.texts[resolvedCode.names[elem]]);
        }
        return String.fromCharCode(...codes);
      }
      return undefined;
    };
    const readStringSet = (
      code: StoredCodeView,
      node: number,
      isUnits: boolean,
    ): string[] | undefined => {
      const resolved = resolveNode(code, node);
      if (resolved === undefined) return undefined;
      const resolvedCode = resolved.code;
      const resolvedNode = resolved.node;
      if (resolvedCode.kinds[resolvedNode] !== CODE_KINDS.SetEnumeration) return undefined;
      const first = resolvedCode.firsts[resolvedNode];
      const count = resolvedCode.counts[resolvedNode];
      const result: string[] = Array.from({ length: count });
      for (let index = 0; index < count; index++) {
        const elem = resolvedCode.operands[first + index];
        if (isUnits) {
          const text = readUnitsString(resolvedCode, elem);
          if (text === undefined) return undefined;
          result[index] = text;
        } else {
          const elemResolved = resolveNode(resolvedCode, elem);
          if (
            elemResolved === undefined ||
            elemResolved.code.kinds[elemResolved.node] !== CODE_KINDS.String
          ) {
            return undefined;
          }
          result[index] = elemResolved.code.texts[elemResolved.code.names[elemResolved.node]];
        }
      }
      return result;
    };
    const kinds = new Map<string, string[]>();
    const visitKinds = (code: StoredCodeView, node: number): boolean => {
      const resolved = resolveNode(code, node);
      if (resolved === undefined) return false;
      const resolvedCode = resolved.code;
      const resolvedNode = resolved.node;
      if (resolvedCode.kinds[resolvedNode] !== CODE_KINDS.Apply) return false;
      const op = resolvedCode.texts[resolvedCode.names[resolvedNode]];
      const first = resolvedCode.firsts[resolvedNode];
      const count = resolvedCode.counts[resolvedNode];
      if (op === "@@" && count === 2) {
        // Right first so left overrides right, matching TLA+ @@ semantics.
        return (
          visitKinds(resolvedCode, resolvedCode.operands[first + 1]) &&
          visitKinds(resolvedCode, resolvedCode.operands[first])
        );
      }
      if (op === ":>" && count === 2) {
        const key = readUnitsString(resolvedCode, resolvedCode.operands[first]);
        const owners = readStringSet(resolvedCode, resolvedCode.operands[first + 1], false);
        if (key === undefined || owners === undefined) return false;
        kinds.set(key, owners);
        return true;
      }
      return false;
    };
    if (!visitKinds(kindsStored.stored.code, kindsStored.stored.bodyNodes[kindsStored.tree])) {
      return undefined;
    }
    const membersResolved = resolveNode(
      membersStored.stored.code,
      membersStored.stored.bodyNodes[membersStored.tree],
    );
    if (
      membersResolved === undefined ||
      membersResolved.code.kinds[membersResolved.node] !== CODE_KINDS.Record
    ) {
      return undefined;
    }
    const members = new Map<string, Set<string>>();
    const membersCode = membersResolved.code;
    const membersFirst = membersCode.firsts[membersResolved.node];
    const membersCount = membersCode.counts[membersResolved.node];
    for (let index = 0; index < membersCount; index++) {
      const fieldNode = membersCode.operands[membersFirst + index];
      if (
        membersCode.kinds[fieldNode] !== CODE_KINDS.Field ||
        membersCode.counts[fieldNode] !== 1
      ) {
        return undefined;
      }
      const owner = membersCode.texts[membersCode.names[fieldNode]];
      const namesList = readStringSet(
        membersCode,
        membersCode.operands[membersCode.firsts[fieldNode]],
        true,
      );
      if (namesList === undefined) return undefined;
      members.set(owner, new Set(namesList));
    }
    const optionalList = readStringSet(
      optionalStored.stored.code,
      optionalStored.stored.bodyNodes[optionalStored.tree],
      true,
    );
    if (optionalList === undefined) return undefined;
    const initials = new Set<number>();
    for (const memberSet of members.values()) {
      for (const member of memberSet) {
        if (member.length > 0) initials.add(member.charCodeAt(0));
      }
    }
    return { kinds, members, optional: new Set(optionalList), initials };
  };
  let domTablesCache: DomTablesNative | null | undefined;
  const recordDomTables = (cacheKey: string | undefined, value: DomTablesNative | null) => {
    if (cacheKey === undefined) return;
    if (value === null) {
      recordCachedDomTablesJson(cacheKey, null);
      return;
    }
    const json: CachedDomTablesJson = {
      kinds: [...value.kinds.entries()],
      members: [...value.members.entries()].map(([owner, set]) => [owner, [...set]]),
      optional: [...value.optional],
    };
    recordCachedDomTablesJson(cacheKey, json);
  };
  const getDomTables = (): DomTablesNative | null => {
    if (domTablesCache !== undefined) return domTablesCache;
    const cacheKey = program.context.environment.programCodeCacheKey;
    const cachedJson = getCachedDomTablesJson(cacheKey);
    if (cachedJson !== undefined) {
      if (cachedJson === null) {
        domTablesCache = null;
        return null;
      }
      const kinds = new Map<string, string[]>();
      for (let i = 0; i < cachedJson.kinds.length; i++) {
        const [k, v] = cachedJson.kinds[i];
        kinds.set(k, v as string[]);
      }
      const members = new Map<string, Set<string>>();
      const initials = new Set<number>();
      for (let i = 0; i < cachedJson.members.length; i++) {
        const [owner, names] = cachedJson.members[i];
        members.set(owner, new Set(names));
        for (let j = 0; j < names.length; j++) {
          if (names[j].length > 0) initials.add(names[j].charCodeAt(0));
        }
      }
      domTablesCache = { kinds, members, optional: new Set(cachedJson.optional), initials };
      return domTablesCache;
    }
    const env = program.context.environment;
    if (
      !env.definitions.has("HostDomKinds@ProgramCode") &&
      !env.replacedDefinitions.has("HostDomKinds@ProgramCode")
    ) {
      domTablesCache = null;
      recordDomTables(cacheKey, null);
      return null;
    }
    const fromStored = readDomTablesFromStored();
    if (fromStored !== undefined) {
      domTablesCache = fromStored;
      recordDomTables(cacheKey, fromStored);
      return fromStored;
    }
    const kindsVal = getFunction(callTla(program, "HostDomKinds@ProgramCode", []));
    const membersVal = getFunction(callTla(program, "HostDomMembers@ProgramCode", []));
    const optionalVal = callTla(program, "HostDomOptional@ProgramCode", []);
    const kinds = new Map<string, string[]>();
    for (let index = 0; index < kindsVal.domain.length; index++) {
      const key = unitsToString(kindsVal.domain[index]);
      const ownersVal = kindsVal.range[index];
      const owners: string[] = [];
      if (typeof ownersVal === "object" && ownersVal.kind === "Set") {
        for (let ownerIdx = 0; ownerIdx < ownersVal.elements.length; ownerIdx++) {
          owners.push(getString(ownersVal.elements[ownerIdx]));
        }
      }
      kinds.set(key, owners);
    }
    const members = new Map<string, Set<string>>();
    for (let index = 0; index < membersVal.domain.length; index++) {
      const owner = getString(membersVal.domain[index]);
      const setVal = membersVal.range[index];
      const names = new Set<string>();
      if (typeof setVal === "object" && setVal.kind === "Set") {
        for (let nameIdx = 0; nameIdx < setVal.elements.length; nameIdx++) {
          names.add(unitsToString(setVal.elements[nameIdx]));
        }
      }
      members.set(owner, names);
    }
    const optional = new Set<string>();
    if (typeof optionalVal === "object" && optionalVal.kind === "Set") {
      for (let index = 0; index < optionalVal.elements.length; index++) {
        optional.add(unitsToString(optionalVal.elements[index]));
      }
    }
    const initials = new Set<number>();
    for (const memberSet of members.values()) {
      for (const member of memberSet) {
        if (member.length > 0) initials.add(member.charCodeAt(0));
      }
    }
    domTablesCache = { kinds, members, optional, initials };
    recordDomTables(cacheKey, domTablesCache);
    return domTablesCache;
  };
  const domOwnText = (object: NObj, key: string): string | undefined => {
    const descriptor = heap().getOwn(object.id, key);
    return descriptor !== undefined && isData(descriptor) && typeof descriptor.value === "string"
      ? descriptor.value
      : undefined;
  };
  const hasDomOwners = (
    kind: NativeValue,
    receiver: NativeValue,
    key: NativeValue,
  ): "empty" | "nonOptional" | "stop" | undefined => {
    if (key === toStringTagSymbol) return "nonOptional";
    if (typeof key !== "string") {
      if (!isRandomStringKey(key)) return "empty";
      const tables = getDomTables();
      if (tables === null) return "empty";
      const parts = getList(getFieldOf(key, FIELDS.parts));
      if (parts.length > 0) {
        const lead = getField(parts[0], FIELDS.units);
        if (lead !== undefined) {
          const leadUnits = getList(lead);
          if (
            leadUnits.length > 0 &&
            typeof leadUnits[0] === "number" &&
            !tables.initials.has(leadUnits[0])
          ) {
            return "empty";
          }
        }
      }
      return undefined;
    }
    const tables = getDomTables();
    if (tables === null) return "empty";
    if (typeof kind !== "string") return undefined;
    let kindKey: string;
    let fallbackKey: string;
    if (kind !== "node") {
      kindKey = kind;
      fallbackKey = "";
    } else if (receiver instanceof NObj && heap().getClass(receiver.id) !== "proxy") {
      const namespace = domOwnText(receiver, "namespaceURI");
      const local = domOwnText(receiver, "localName");
      const name = domOwnText(receiver, "nodeName");
      if (namespace !== undefined && local !== undefined) {
        kindKey = `${namespace} ${local}`;
        fallbackKey = namespace;
      } else if (namespace === undefined && name !== undefined) {
        kindKey = name;
        fallbackKey = "";
      } else {
        kindKey = "#node";
        fallbackKey = "";
      }
    } else {
      kindKey = "#node";
      fallbackKey = "";
    }
    const owners =
      tables.kinds.get(kindKey) ?? tables.kinds.get(fallbackKey) ?? tables.kinds.get("");
    if (owners === undefined || owners.length === 0) return "empty";
    let isMatched = false;
    for (let index = 0; index < owners.length; index++) {
      if (tables.members.get(owners[index])?.has(key) === true) {
        isMatched = true;
        break;
      }
    }
    if (!isMatched) return "empty";
    return !tables.optional.has(key) ? "nonOptional" : "stop";
  };
  const isEmptyDomProxyForRandom = (
    proxyObj: NObj,
    trapName: "get" | "set",
    receiver: NObj,
    key: Value,
  ): boolean => {
    if (!isProgramCallBuiltin) return false;
    const proxySlots = heap().getSlots(proxyObj.id);
    const handler = fromTla(getFieldOf(proxySlots, FIELDS.handler));
    const target = fromTla(getFieldOf(proxySlots, FIELDS.target));
    if (!(handler instanceof NObj) || !(target instanceof NObj)) return false;
    if (heap().getClass(handler.id) !== "ordinary" || heap().getProto(handler.id) !== null) {
      return false;
    }
    const trap = heap().getOwn(handler.id, trapName);
    if (trap === undefined || !isData(trap) || !(trap.value instanceof NObj)) return false;
    const trapFn = trap.value;
    if (heap().getClass(trapFn.id) !== "builtin") return false;
    const trapSlots = heap().getSlots(trapFn.id);
    if (
      !valuesEqual(getFieldOf(trapSlots, FIELDS.id), trapName === "get" ? DOM_GET_ID : DOM_SET_ID)
    ) {
      return false;
    }
    const kind = fromTla(getFieldOf(trapSlots, FIELDS.data));
    if (hasDomOwners(kind, receiver, key) !== "empty") return false;
    for (
      let object: NativeValue = target;
      object instanceof NObj;
      object = heap().getProto(object.id)
    ) {
      const objectClass = heap().getClass(object.id);
      if (GET_EXOTIC.has(objectClass) || objectClass === "error") return false;
      if (heap().getOwnRandom(object.id, key) !== undefined) return false;
    }
    return true;
  };
  const readPureDenseArray = (list: NativeValue): NativeValue[] | undefined => {
    if (!(list instanceof NObj) || heap().getClass(list.id) !== "array") return undefined;
    const lengthDesc = heap().getOwn(list.id, "length");
    if (
      lengthDesc === undefined ||
      !isData(lengthDesc) ||
      typeof lengthDesc.value !== "number" ||
      !Number.isInteger(lengthDesc.value) ||
      lengthDesc.value < 0 ||
      lengthDesc.value > CREATE_LIST_FROM_ARRAY_LIKE_LIMIT
    ) {
      return undefined;
    }
    const length = lengthDesc.value;
    const values: NativeValue[] = [];
    for (let index = 0; index < length; index++) {
      const own = heap().getOwn(list.id, String(index));
      if (own === undefined || !isData(own)) return undefined;
      values.push(own.value);
    }
    return values;
  };

  const readView = (view: NativeValue, key: NativeValue, kind: NativeValue) => {
    if (!(view instanceof NObj)) return NONE;
    const viewClass = heap().getClass(view.id);
    if (viewClass !== "typedArray" && viewClass !== "dataView") return NONE;
    if (kind !== undefined && kind !== viewClass) return NONE;
    const slots = heap().getSlots(view.id);
    const buffer = fromTla(getFieldOf(slots, FIELDS.buffer));
    if (key === "buffer") return buffer;
    const length = getFieldOf(slots, FIELD_BYTE_LENGTH);
    if (!(buffer instanceof NObj) || typeof length !== "number") return NONE;
    const offset = getNumber(getFieldOf(slots, FIELDS.byteOffset));
    const size = getNumber(
      getFieldOf(getFieldOf(getBufferSlots(buffer.id), FIELDS.data), FIELDS.size),
    );
    return offset + length > size ? NONE : offset;
  };

  const hasNodePool = (constructor: NativeValue, bufferClass: NativeValue) => {
    if (!(constructor instanceof NObj) || !(bufferClass instanceof NObj)) return false;
    const setting = heap().getOwn(constructor.id, "poolSize");
    if (setting === undefined || !isData(setting) || typeof setting.value !== "number") {
      return false;
    }
    const superclass = heap().getProto(bufferClass.id);
    return (
      setting.value >= 0 &&
      setting.value < MOST_POOL_BYTES &&
      superclass instanceof NObj &&
      superclass.id === intrinsic("Uint8Array").id
    );
  };

  const allocateUnwritten = (values: NativeValue[]) => {
    const size = values[1];
    const isPooled = values.length > 2;
    if (
      typeof size !== "number" ||
      !Number.isInteger(size) ||
      size < 0 ||
      size > MOST_ZEROED_BYTES ||
      (isPooled && !hasNodePool(values[2], values[3]))
    ) {
      return NONE;
    }
    const pages: Value[] = [];
    for (let left = size; left > 0; left -= DATA_BLOCK_PAGE_SIZE) {
      pages.push(
        left < DATA_BLOCK_PAGE_SIZE ? createTuple(UNWRITTEN_BYTES.slice(0, left)) : UNWRITTEN_PAGE,
      );
    }
    const constants = registers.constants;
    const block = constants.makeDataBlock([size + 0, createTuple(pages)]);
    const slots: Value[] = [block, false, false, false, constants.empty];
    if (isPooled) slots.push(true);
    return heap().getRef(
      heap().allocObject(
        intrinsic("ArrayBufferPrototype"),
        "arrayBuffer",
        isPooled ? constants.makePooledBufferSlots(slots) : constants.makeArrayBufferSlots(slots),
      ),
    );
  };

  const alignBuffer = (buffer: NativeValue, alignment: NativeValue) => {
    if (!(buffer instanceof NObj) || typeof alignment !== "number") return NONE;
    if (alignment > 8) {
      heap().setSlots(
        buffer.id,
        combineFunctions(
          getFunction(heap().getSlots(buffer.id)),
          createRecord([["isAligned", true]]),
        ),
      );
    }
    return 0;
  };

  const runModuleBuiltin = (
    method: string,
    func: NObj,
    thisValue: NativeValue,
    args: NativeValue[],
    newTarget: NativeValue,
  ): Result | typeof NONE => {
    const first = args.length > 0 ? args[0] : undefined;
    const second = args.length > 1 ? args[1] : undefined;
    const third = args.length > 2 ? args[2] : undefined;
    const fourth = args.length > 3 ? args[3] : undefined;
    if (method === "asyncResourceGet") {
      if (second === "runInAsyncScope") {
        return fromTla(getFieldOf(getFieldOf(heap().getSlots(func.id), FIELDS.data), FIELDS.run));
      }
      if (second === "emitDestroy") {
        return fromTla(
          getFieldOf(getFieldOf(heap().getSlots(func.id), FIELDS.data), FIELDS.destroy),
        );
      }
      return NONE;
    }
    if (method === "asyncRun" || method === "asyncDestroy") {
      const list = readPureDenseArray(third);
      if (
        list === undefined ||
        !(second instanceof NObj) ||
        heap().getClass(second.id) !== "proxy"
      ) {
        return NONE;
      }
      const target = fromTla(getFieldOf(heap().getSlots(second.id), FIELDS.target));
      if (
        !(target instanceof NObj) ||
        getField(heap().getSlots(target.id), FIELD_ASYNC_RESOURCE) === undefined
      ) {
        return NONE;
      }
      if (method === "asyncDestroy") return second;
      const savedDesc = heap().getOwn(target.id, "contextFrame");
      if (savedDesc === undefined || !isData(savedDesc)) return NONE;
      const prevFrame = heap().getField(FIELDS.contextFrame);
      heap().setField("contextFrame", toTla(savedDesc.value));
      const fn = list.length > 0 ? list[0] : undefined;
      const callThis = list.length > 1 ? list[1] : undefined;
      const callArgs = list.length > 2 ? list.slice(2) : [];
      try {
        return callFunction(fn, callThis, callArgs);
      } finally {
        heap().setField("contextFrame", prevFrame);
      }
    }
    if (method === "asyncResourceClassGet") {
      return (second === "name" || second === "length") && first instanceof NObj
        ? getV(first, second, first)
        : NONE;
    }
    if (method === "asyncResourceConstruct") {
      const list = readPureDenseArray(second);
      if (
        list !== undefined &&
        first instanceof NObj &&
        third instanceof NObj &&
        heap().getClass(third.id) === "proxy"
      ) {
        const proxyTarget = fromTla(getFieldOf(heap().getSlots(third.id), FIELDS.target));
        if (proxyTarget instanceof NObj && proxyTarget.id === first.id) {
          return constructObjectAt(first, list, first, emptyTuple());
        }
      }
      return NONE;
    }
    if (method === "asyncResource") {
      if (
        !(newTarget instanceof NObj) ||
        newTarget.id !== func.id ||
        typeof first !== "string" ||
        (second !== undefined && !(second instanceof NObj))
      ) {
        return NONE;
      }
      if (second instanceof NObj) {
        const trigger = get(second, "triggerAsyncId");
        if (trigger === ABRUPT) return ABRUPT;
        if (trigger !== undefined) return NONE;
        const manual = get(second, "requireManualDestroy");
        if (manual === ABRUPT) return ABRUPT;
      }
      const instanceId = heap().allocObject(null, "ordinary", ASYNC_RESOURCE_SLOTS);
      const contextFrame = fromTla(heap().getField(FIELDS.contextFrame));
      heap().putOwn(instanceId, "contextFrame", dataDesc(contextFrame, true, true, true));
      const data = getFieldOf(heap().getSlots(func.id), FIELDS.data);
      return createStoppingProxy(heap().getRef(instanceId), "AsyncResource", [
        { trap: "get", method: "asyncResourceGet", data },
      ]);
    }
    if (method === "textEncode") return textEncode(thisValue, first);
    if (method === "hostGlobal") {
      return fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
    }
    if (method === "domGet") {
      const kind = fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
      if (first instanceof NObj && hasDomOwners(kind, third, second) === "empty") {
        return getV(first, second, third);
      }
      return NONE;
    }
    if (method === "domSet") {
      const kind = fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
      if (
        first instanceof NObj &&
        isKey(second) &&
        hasDomOwners(kind, fourth, second) === "empty"
      ) {
        return setV(first, second, third, fourth);
      }
      return NONE;
    }
    if (method === "domHas") {
      const kind = fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
      const status = hasDomOwners(kind, undefined, second);
      const isInherited =
        first instanceof NObj && isKey(second) ? hasProperty(first, second) : undefined;
      if (status === "empty" || isInherited === true) return isInherited ?? NONE;
      if (status === "nonOptional" && kind !== "node") return true;
      return NONE;
    }
    if (method === "replaceableGet") {
      const cell = fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
      if (cell instanceof NObj) {
        return fromTla(getFieldOf(heap().getSlots(cell.id), FIELDS.value));
      }
      return NONE;
    }
    if (method === "replaceableSet") {
      const cell = fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
      const values = readPureDenseArray(third);
      if (cell instanceof NObj && values !== undefined) {
        const nextVal = values.length > 0 ? values[0] : undefined;
        heap().setSlots(
          cell.id,
          updateFunction(heap().getSlots(cell.id), ["value"], 0, () => toTla(nextVal)),
        );
        return undefined;
      }
      return NONE;
    }
    if (method === "queueMicrotask") {
      const values = readPureDenseArray(third);
      if (values !== undefined && values.length > 0 && isCallable(values[0])) {
        const jobs = getList(heap().getField(FIELDS.jobs));
        heap().setField(
          "jobs",
          createTuple([
            ...jobs,
            createRecord([
              ["kind", "microtask"],
              ["callback", toTla(values[0])],
              ["contextFrame", heap().getField(FIELDS.contextFrame)],
            ]),
          ]),
        );
        return undefined;
      }
      return NONE;
    }
    if (method === "hostMethodGet") {
      return (second === "name" || second === "length") && first instanceof NObj
        ? getV(first, second, first)
        : NONE;
    }
    if (method === "hostGet") {
      if (first instanceof NObj) {
        if (second === hasInstanceSymbol && isCallable(first)) {
          const fnProto = intrinsic("FunctionPrototype");
          return getV(fnProto, hasInstanceSymbol, fnProto);
        }
        if (second !== "name" && second !== "length" && isKey(second)) {
          const own = heap().getOwn(first.id, second);
          if (own !== undefined && isData(own)) return own.value;
        }
      }
      return NONE;
    }
    if (method === "processGet") {
      if (second === toStringTagSymbol) return "process";
      if (first instanceof NObj && typeof second === "string") {
        if (second === "getBuiltinModule" || second === "hrtime" || second === "exit") {
          return getV(first, second, first);
        }
        if (isHostProcessKnown()) {
          if (PROCESS_KEYS.has(second)) return getV(first, second, first);
          if (!VARYING_PROCESS_KEYS.has(second) && !getHostProcessKeys().has(second)) {
            return getV(first, second, first);
          }
        }
      }
      return NONE;
    }
    if (method === "performanceNow") {
      if (hasClockRead && second instanceof NObj && heap().getClass(second.id) === "proxy") {
        const data = fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
        const target = fromTla(getFieldOf(heap().getSlots(second.id), FIELDS.target));
        if (data instanceof NObj && target instanceof NObj && target.id === data.id) {
          return clockRead("perf");
        }
      }
      return NONE;
    }
    if (method === "hrtimeGet") {
      if (second === "bigint") {
        return fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
      }
      return NONE;
    }
    if (method === "asyncHooksGet") {
      return first instanceof NObj && (second === "AsyncResource" || second === "AsyncLocalStorage")
        ? getV(first, second, first)
        : NONE;
    }
    if (method === "getBuiltinModule") {
      const values = readPureDenseArray(third);
      if (values !== undefined) {
        const modName = values[0];
        if (modName === "tla-ts:view") return readView(values[1], values[2], values[3]);
        if (modName === "tla-ts:unsafe") return allocateUnwritten(values);
        if (modName === "tla-ts:align") return alignBuffer(values[1], values[2]);
        if (modName === "node:process" || modName === "process") {
          return fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
        }
        if (modName === "node:async_hooks" || modName === "async_hooks") {
          const existing = lookup(heap().getField(FIELDS.required), 0);
          if (existing !== undefined) {
            const modObj = fromTla(getFieldOf(existing, FIELDS.module));
            if (modObj instanceof NObj) return getV(modObj, "exports", modObj);
            return NONE;
          }
          const empty = registers.constants.empty;
          const makeHostMethod = (
            mName: string,
            mLen: number,
            mCtor: boolean,
            stopName: string,
            mMethod: string,
            mData: Value,
          ) => {
            const stopUnits = toCodeUnitSequence(stopName);
            const fn = createBuiltinObject(MODULE_HOST_STOP_ID, mLen, mName, mCtor, stopUnits);
            return createStoppingProxy(fn, stopName, [
              { trap: "get", method: "hostMethodGet", data: stopUnits },
              { trap: "apply", method: mMethod, data: mData },
            ]);
          };
          const runProxy = makeHostMethod(
            "runInAsyncScope",
            2,
            false,
            "AsyncResource",
            "asyncRun",
            empty,
          );
          const destroyProxy = makeHostMethod(
            "emitDestroy",
            0,
            false,
            "AsyncResource",
            "asyncDestroy",
            empty,
          );
          const resourceFn = createBuiltinObject(
            createTuple(["Module", "asyncResource"]),
            1,
            "AsyncResource",
            true,
            createRecord([
              ["destroy", toTla(destroyProxy)],
              ["run", toTla(runProxy)],
            ]),
          );
          const resourceProxy = createStoppingProxy(resourceFn, "AsyncResource", [
            { trap: "get", method: "asyncResourceClassGet" },
            { trap: "construct", method: "asyncResourceConstruct" },
          ]);
          const hooksId = heap().allocObject(
            null,
            "ordinary",
            registers.constants.makeNone([true]),
          );
          heap().putOwn(hooksId, "AsyncResource", dataDesc(resourceProxy, true, true, true));
          const storageFn = createBuiltinObject(
            MODULE_HOST_STOP_ID,
            0,
            "",
            true,
            toCodeUnitSequence("AsyncLocalStorage"),
          );
          const storageProxy = createStoppingProxy(storageFn, "AsyncLocalStorage", [
            { trap: "construct", method: "asyncLocalStorageConstruct" },
            { trap: "get", method: "asyncLocalStorageClassGet" },
          ]);
          heap().putOwn(hooksId, "AsyncLocalStorage", dataDesc(storageProxy, true, true, true));
          const hooksProxy = createStoppingProxy(heap().getRef(hooksId), "async_hooks", [
            { trap: "get", method: "asyncHooksGet" },
          ]);
          const moduleId = heap().allocObject(
            intrinsic("ObjectPrototype"),
            "ordinary",
            registers.constants.makeNone([true]),
          );
          heap().putOwn(moduleId, "exports", dataDesc(hooksProxy, true, true, true));
          const moduleRef = heap().getRef(moduleId);
          heap().setField(
            "required",
            combineFunctions(
              createFunction([
                [
                  0,
                  createRecord([
                    ["loaded", true],
                    ["module", toTla(moduleRef)],
                  ]),
                ],
              ]),
              getFunction(heap().getField(FIELDS.required)),
            ),
          );
          return hooksProxy;
        }
        if (modName === "tla-ts:dom") {
          if (getDomTables() === null) return undefined;
          if (values[1] === "jobs") return runJobs();
          const kindVal = toTla(values.length > 1 ? values[1] : undefined);
          const targetId = heap().allocObject(
            intrinsic("ObjectPrototype"),
            "ordinary",
            registers.constants.makeNone([true]),
          );
          const handlerId = heap().allocObject(
            null,
            "ordinary",
            registers.constants.makeNone([true]),
          );
          const domTraps: readonly (readonly [string, string])[] = [
            ["get", "domGet"],
            ["set", "domSet"],
            ["has", "domHas"],
          ];
          for (let i = 0; i < domTraps.length; i++) {
            const trapFn = createBuiltinObject(
              createTuple(["Module", domTraps[i][1]]),
              0,
              "",
              false,
              kindVal,
            );
            heap().putOwn(handlerId, domTraps[i][0], dataDesc(trapFn, true, true, true));
          }
          const handler = heap().getRef(handlerId);
          return heap().getRef(
            heap().allocObject(
              null,
              "proxy",
              createRecord([
                ["callable", false],
                ["constructor", false],
                ["handler", toTla(handler)],
                ["target", toTla(heap().getRef(targetId))],
              ]),
            ),
          );
        }
        if (modName === "tla-ts:object") {
          return isNodeType(values[1], values[2]);
        }
        if (modName === "tla-ts:util") {
          const existing = lookup(heap().getField(FIELDS.required), -1);
          if (existing !== undefined) {
            const modObj = fromTla(getFieldOf(existing, FIELDS.module));
            if (modObj instanceof NObj) return getV(modObj, "exports", modObj);
            return NONE;
          }
          const targetId = heap().allocObject(
            null,
            "ordinary",
            registers.constants.makeNone([true]),
          );
          const proxy = createStoppingProxy(heap().getRef(targetId), "util", [
            { trap: "get", method: "utilGet" },
          ]);
          const moduleId = heap().allocObject(
            intrinsic("ObjectPrototype"),
            "ordinary",
            registers.constants.makeNone([true]),
          );
          heap().putOwn(moduleId, "exports", dataDesc(proxy, true, true, true));
          const moduleRef = heap().getRef(moduleId);
          heap().setField(
            "required",
            combineFunctions(
              createFunction([
                [
                  -1,
                  createRecord([
                    ["module", toTla(moduleRef)],
                    ["loaded", true],
                  ]),
                ],
              ]),
              getFunction(heap().getField(FIELDS.required)),
            ),
          );
          return proxy;
        }
        if (typeof modName === "string" && !modName.startsWith("tla-ts:") && hasHostBuiltinModule) {
          const file = callTla(program, hostBuiltinModuleKey, [toCodeUnitSequence(modName)]);
          if (file === 0) return undefined;
          if (typeof file === "number" && file > 0) {
            return requireCommonJsFile(file, 0);
          }
        }
      }
      return NONE;
    }
    if (method === "hostConstruct") {
      if (first instanceof NObj && third instanceof NObj && heap().getClass(third.id) === "proxy") {
        const proxyTarget = fromTla(getFieldOf(heap().getSlots(third.id), FIELDS.target));
        const targetSlots = heap().getSlots(first.id);
        const tid = getField(targetSlots, FIELDS.id);
        if (
          proxyTarget instanceof NObj &&
          proxyTarget.id === first.id &&
          tid !== undefined &&
          valuesEqual(tid, createTuple(["Module", "hostQuietConstructor"]))
        ) {
          const list = readPureDenseArray(second);
          if (list !== undefined) {
            const nameUnits = getFieldOf(targetSlots, FIELDS.data);
            const name = unitsToString(nameUnits);
            if (name === "TextEncoder") {
              const instanceId = heap().allocObject(
                null,
                "ordinary",
                createRecord([["hostName", nameUnits]]),
              );
              const encode = createBuiltinObject(
                createTuple(["Module", "textEncode"]),
                0,
                "encode",
                false,
                registers.constants.empty,
              );
              return createStoppingProxy(heap().getRef(instanceId), "TextEncoder", [
                { trap: "get", method: "textEncoderGet", data: toTla(encode) },
              ]);
            }
            if (
              name === "ReadableStream" &&
              (list.length === 0 ||
                (list[0] === undefined && (list.length < 2 || list[1] === undefined)))
            ) {
              const instanceId = heap().allocObject(
                null,
                "ordinary",
                createRecord([["hostName", nameUnits]]),
              );
              const instanceRef = heap().getRef(instanceId);
              return heap().getRef(
                heap().allocObject(
                  null,
                  "proxy",
                  createRecord([
                    ["callable", false],
                    ["constructor", false],
                    ["handler", heap().getField(FIELDS.hostHandler)],
                    ["target", toTla(instanceRef)],
                  ]),
                ),
              );
            }
            if (name === "TextDecoder") {
              const label =
                list.length === 0 || list[0] === undefined
                  ? "utf-8"
                  : typeof list[0] === "string"
                    ? list[0]
                    : undefined;
              const opts = list.length > 1 ? list[1] : undefined;
              if (
                (label === "utf-8" ||
                  label === "utf8" ||
                  label === "unicode-1-1-utf-8" ||
                  label === "unicode11utf8" ||
                  label === "unicode20utf8" ||
                  label === "x-unicode20utf8") &&
                (opts === undefined || opts === null)
              ) {
                const instanceId = heap().allocObject(
                  null,
                  "ordinary",
                  createRecord([["hostName", nameUnits]]),
                );
                const instanceRef = heap().getRef(instanceId);
                return heap().getRef(
                  heap().allocObject(
                    null,
                    "proxy",
                    createRecord([
                      ["callable", false],
                      ["constructor", false],
                      ["handler", heap().getField(FIELDS.hostHandler)],
                      ["target", toTla(instanceRef)],
                    ]),
                  ),
                );
              }
            }
          }
        }
      }
      return NONE;
    }
    if (method === "utilGet") {
      if (second === "TextEncoder") {
        const own = heap().getOwn(intrinsic("GlobalObject").id, "TextEncoder");
        if (own !== undefined && isData(own) && own.value instanceof NObj) {
          const val = own.value;
          if (heap().getClass(val.id) === "proxy") {
            const target = fromTla(getFieldOf(heap().getSlots(val.id), FIELDS.target));
            if (target instanceof NObj) {
              const targetSlots = heap().getSlots(target.id);
              const tid = getField(targetSlots, FIELDS.id);
              if (
                tid !== undefined &&
                valuesEqual(tid, createTuple(["Module", "hostQuietConstructor"])) &&
                unitsToString(getFieldOf(targetSlots, FIELDS.data)) === "TextEncoder"
              ) {
                return val;
              }
            }
          }
        }
      }
      return NONE;
    }
    if (method === "consoleGet") {
      return first instanceof NObj && typeof second === "string" && CONSOLE_METHODS.has(second)
        ? getV(first, second, first)
        : NONE;
    }
    if (method === "performanceGet") {
      return first instanceof NObj && second === "now" ? getV(first, second, first) : NONE;
    }
    if (method === "navigatorGet") {
      return first instanceof NObj &&
        (typeof second !== "string" || !NAVIGATOR_STOP_KEYS.has(second))
        ? getV(first, second, third)
        : NONE;
    }
    if (method === "requireApply") {
      return isCallable(first) ? applyFunction(first, second, third) : NONE;
    }
    if (method === "moduleExportsGet") {
      return second === "exports" && first instanceof NObj ? getV(first, "exports", first) : NONE;
    }
    if (method === "moduleExportsSet") {
      if (second !== "exports" || !(first instanceof NObj)) return NONE;
      return setOrThrow(first, "exports", third) === ABRUPT ? ABRUPT : true;
    }
    if (method === "require") {
      if (typeof first !== "string" || NODE_BUILTINS.has(first)) return NONE;
      const referrer = getFieldOf(heap().getSlots(func.id), FIELDS.data);
      const referrerNode =
        getModuleNodeFast(referrer) ?? callTla(program, moduleNodeKey, [referrer]);
      const targets = getFieldOf(referrerNode, FIELD_TARGETS);
      const targetId = lookup(targets, toCodeUnitSequence(first));
      if (targetId === undefined) return NONE;
      return requireCommonJsFile(targetId, referrer);
    }
    return NONE;
  };
  const runBuiltin = (
    builtin: string,
    method: string,
    thisValue: NativeValue,
    args: NativeValue[],
    newTarget: NativeValue,
  ): Result | typeof NONE => {
    const first = args.length > 0 ? args[0] : undefined;
    const second = args.length > 1 ? args[1] : undefined;
    if (method === "constructor") {
      return builtin === "Array"
        ? constructArray(args, newTarget)
        : construct(builtin, args, newTarget);
    }
    switch (builtin) {
      case "Array":
        switch (method) {
          case "push":
            return pushArray(thisValue, args);
          case "pop":
            return popArray(thisValue);
          case "shift":
            return shiftArray(thisValue);
          case "fill":
            return fillArray(thisValue, first, second, args.length > 2 ? args[2] : undefined);
          case "join":
            return joinArray(thisValue, first);
          case "includes":
            return includesArray(thisValue, first, second);
          case "indexOf":
            return indexOfArray(thisValue, first, second);
          case "every":
          case "some":
          case "forEach":
          case "find":
            return visitArray(method, thisValue, first, second);
          case "values":
            return thisValue instanceof NObj
              ? heap().getRef(
                  heap().allocObject(
                    intrinsic("ArrayIteratorPrototype"),
                    "arrayIterator",
                    registers.constants.makeArrayIterator([
                      toTla(thisValue),
                      getFieldOf(numberToTla(0), FIELDS.value),
                      "value",
                      "suspended",
                    ]),
                  ),
                )
              : NONE;
          case "map":
            return mapArray(thisValue, first, second);
          case "filter":
            return filterArray(thisValue, first, second);
          case "concat":
            return concatArray(thisValue, args);
          case "flatMap":
            return flatMapArray(thisValue, first, second);
          case "isArray": {
            if (!(first instanceof NObj)) return false;
            const objectClass = heap().getClass(first.id);
            return objectClass === "proxy" ? NONE : objectClass === "array";
          }
          case "reduce":
          case "reduceRight":
            return reduceArray(method, thisValue, args);
          case "sort":
            return sortArray(thisValue, first);
          case "from":
            return arrayFrom(thisValue, first, second, args.length > 2 ? args[2] : undefined);
          case "slice":
            return sliceArray(thisValue, first, second);
          case "splice":
            return spliceArray(thisValue, args);
          default:
            return NONE;
        }
      case "Object":
        switch (method) {
          case "keys":
          case "values":
          case "entries":
            return hasOrdinaryKeys(first) ? getEnumerableProperties(first, method) : NONE;
          case "getOwnPropertyNames":
          case "getOwnPropertySymbols": {
            if (!hasOrdinaryKeys(first)) return NONE;
            const kind = method === "getOwnPropertyNames" ? "strings" : "symbols";
            return createArrayFromList(heap().getOwnKeys(first.id, kind));
          }
          case "getPrototypeOf":
            return first instanceof NObj && heap().getClass(first.id) !== "proxy"
              ? heap().getProto(first.id)
              : NONE;
          case "create": {
            if (!(
              (first instanceof NObj && heap().getClass(first.id) !== "function") ||
              first === null
            )) {
              return NONE;
            }
            if (second === undefined) {
              return heap().getRef(
                heap().allocObject(first, "ordinary", registers.constants.makeNone([true])),
              );
            }
            if (!(second instanceof NObj) || !hasOrdinaryKeys(second)) return NONE;
            const keys = heap().getOwnKeys(second.id);
            const entries: [NKey, NDesc][] = [];
            for (let ki = 0; ki < keys.length; ki++) {
              const k = keys[ki];
              const own = heap().getOwn(second.id, k);
              if (own === undefined || !own.enumerable) continue;
              if (!isData(own)) return NONE;
              const desc = readDescriptor(own.value);
              if (desc === undefined) return NONE;
              entries.push([k, desc]);
            }
            const createdId = heap().allocObject(
              first,
              "ordinary",
              registers.constants.makeNone([true]),
            );
            for (let ei = 0; ei < entries.length; ei++) {
              const res = defineOwn(createdId, entries[ei][0], entries[ei][1]);
              if (res === ABRUPT) return ABRUPT;
            }
            return heap().getRef(createdId);
          }
          case "assign":
            return first instanceof NObj ? assignSources(first, args.slice(1)) : NONE;
          case "is":
            return isPlain(first) && isPlain(second) ? Object.is(first, second) : NONE;
          case "setPrototypeOf":
            return setPrototypeOf(first, second);
          case "getOwnPropertyDescriptor":
            return getOwnPropertyDescriptor(first, second);
          case "defineProperty":
            return defineProperty(first, second, args[2]);
          case "hasOwn": {
            if (!(first instanceof NObj)) return NONE;
            const key = toKey(second);
            if (key === undefined) return NONE;
            const objectClass = heap().getClass(first.id);
            if (OWN_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
            return heap().getOwn(first.id, key) !== undefined;
          }
          case "hasOwnProperty": {
            if (!(thisValue instanceof NObj)) return NONE;
            const key = toKey(first);
            if (key === undefined) return NONE;
            const objectClass = heap().getClass(thisValue.id);
            if (OWN_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
            return heap().getOwn(thisValue.id, key) !== undefined;
          }
          case "propertyIsEnumerable": {
            if (!(thisValue instanceof NObj)) return NONE;
            const key = toKey(first);
            if (key === undefined) return NONE;
            const objectClass = heap().getClass(thisValue.id);
            if (OWN_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
            const desc = heap().getOwn(thisValue.id, key);
            return desc !== undefined && desc.enumerable;
          }
          default:
            return NONE;
        }
      case "Function":
        switch (method) {
          case "call":
            return isCallable(thisValue) ? callFunction(thisValue, first, args.slice(1)) : NONE;
          case "apply":
            return isCallable(thisValue) ? applyFunction(thisValue, first, second) : NONE;
          case "bind":
            return bindFunction(thisValue, first, args.slice(1));
          default:
            return NONE;
        }
      case "Map":
        switch (method) {
          case "forEach":
            return forEachCollection(true, thisValue, first, second);
          case "clear":
          case "delete":
          case "get":
          case "has":
          case "set":
          case "size":
            return runCollectionMethod(builtin, method, thisValue, first, second);
          case "values":
          case "keys":
          case "entries":
            return createCollectionIterator(true, method, thisValue);
          default:
            return NONE;
        }
      case "Set":
        switch (method) {
          case "forEach":
            return forEachCollection(false, thisValue, first, second);
          case "add":
          case "clear":
          case "delete":
          case "has":
          case "size":
            return runCollectionMethod(builtin, method, thisValue, first, second);
          case "values":
          case "entries":
            return createCollectionIterator(false, method, thisValue);
          default:
            return NONE;
        }
      case "String": {
        const regExpMethod = regExpMethods.get(method);
        if (regExpMethod !== undefined && typeof thisValue === "string" && first instanceof NObj) {
          const called = getChainData(first, regExpMethod.symbol);
          if (
            called instanceof NObj &&
            heap().getClass(called.id) === "builtin" &&
            valuesEqual(getFieldOf(heap().getSlots(called.id), FIELDS.id), regExpMethod.id)
          ) {
            return runRegExpMethod(method, first, thisValue, second);
          }
          if (method === "replace" && called !== NONE && isCallable(called)) {
            return callFunction(called, first, [thisValue, second]);
          }
        }
        return runPrimitiveMethod(builtin, method, thisValue, args);
      }
      case "Number":
      case "NumberGlobal":
        return runPrimitiveMethod(builtin, method, thisValue, args);
      case "Math":
        if (method === "random" && hasRandomCall) return randomCall();
        return runPrimitiveMethod(builtin, method, thisValue, args);
      case "Symbol":
        return method === "for" && typeof first === "string" ? symbolFor(first) : NONE;
      case "Error":
        if (method === "isError") {
          return first instanceof NObj && heap().getClass(first.id) === "error";
        }
        if (hasFormatStack) {
          if (method === "setStack") {
            const holder = getStackHolder(thisValue);
            if (holder === undefined) return undefined;
            const slots = heap().getSlots(holder.id);
            heap().setSlots(
              holder.id,
              combineFunctions(createFunction([["stack", toTla(first)]]), getFunction(slots)),
            );
            return undefined;
          }
          if (method === "getStack") {
            const holder = getStackHolder(thisValue);
            if (holder === undefined) return undefined;
            const slots = heap().getSlots(holder.id);
            const existingStack = getField(slots, FIELD_STACK);
            if (existingStack !== undefined) return fromTla(existingStack);
            const trace = getField(slots, FIELD_TRACE);
            if (
              trace === undefined ||
              getField(trace, FIELD_DROPPED) !== undefined ||
              getField(trace, FIELD_HEADER) !== undefined
            ) {
              return NONE;
            }
            const limit = getField(trace, FIELD_LIMIT);
            if (typeof limit === "number" && limit < 0) return undefined;
            if (typeof limit === "number" && limit >= 0) {
              const text = formatStackNative(holder, trace, limit);
              if (text !== NONE) {
                heap().setSlots(
                  holder.id,
                  combineFunctions(createFunction([["stack", toTla(text)]]), getFunction(slots)),
                );
                return text;
              }
            }
            return NONE;
          }
        }
        return NONE;
      case "ArrayIterator":
        return method === "next" ? arrayIteratorNext(thisValue) : NONE;
      case "Generator":
        return method === "next" ? generatorResume(thisValue, first) : NONE;
      case "MapIterator":
        return method === "next" ? collectionIteratorNext(thisValue, true) : NONE;
      case "SetIterator":
        return method === "next" ? collectionIteratorNext(thisValue, false) : NONE;
      case "ForInIterator":
        return method === "next" ? forInIteratorNext(thisValue) : NONE;
      case "RegExp":
        return runRegExpMethod(method, thisValue, first, second);
      case "Date":
        return runDateMethod(method, thisValue, args);
      case "JSON":
        if (method === "parse") return parseJson(first, second);
        if (method === "stringify") {
          return stringifyJson(first, second, args.length > 2 ? args[2] : undefined);
        }
        return NONE;
      case "ArrayBuffer":
        if (method === "isView") {
          if (!(first instanceof NObj)) return false;
          const cls = heap().getClass(first.id);
          return cls === "typedArray" || cls === "dataView";
        }
        return NONE;
      case "TypedArray":
        if (
          method === "from" &&
          thisValue instanceof NObj &&
          thisValue.id === intrinsic("Uint8Array").id &&
          typeof first === "string" &&
          (second === undefined || isCallable(second))
        ) {
          // Verify String.prototype[Symbol.iterator] is the untouched builtin String.iterator
          // and StringIteratorPrototype.next is untouched, and no UTF-16 surrogates exist.
          const strIter = getChainData(intrinsic("StringPrototype"), iteratorSymbol);
          if (strIter instanceof NObj && heap().getClass(strIter.id) === "builtin") {
            const strIterInfo = getBuiltinCallInfo(heap().getSlots(strIter.id));
            const strIterNext = getChainData(intrinsic("StringIteratorPrototype"), "next");
            const strIterNextOk =
              strIterNext instanceof NObj &&
              heap().getClass(strIterNext.id) === "builtin" &&
              getBuiltinCallInfo(heap().getSlots(strIterNext.id)).builtin === "StringIterator" &&
              getBuiltinCallInfo(heap().getSlots(strIterNext.id)).method === "next";
            if (
              strIterInfo.builtin === "String" &&
              strIterInfo.method === "iterator" &&
              strIterNextOk
            ) {
              let hasSurrogate = false;
              const len = first.length;
              for (let i = 0; i < len; i++) {
                const c = first.charCodeAt(i);
                if (c >= 0xd800 && c <= 0xdfff) {
                  hasSurrogate = true;
                  break;
                }
              }
              if (!hasSurrogate) {
                const constants = registers.constants;
                const third = args.length > 2 ? args[2] : undefined;
                const typedArrayId = heap().allocObject(
                  intrinsic("Uint8ArrayPrototype"),
                  "typedArray",
                  constants.makeTypedArraySlots([constants.undefinedValue, "Uint8Array", 0, 0, 0]),
                );
                const bufferId = heap().allocObject(
                  intrinsic("ArrayBufferPrototype"),
                  "arrayBuffer",
                  constants.makeArrayBufferSlots([
                    getZeroBlock(len),
                    false,
                    false,
                    false,
                    constants.empty,
                  ]),
                );
                const bufferRef = heap().getRef(bufferId);
                heap().setSlots(
                  typedArrayId,
                  constants.makeTypedArraySlots([toTla(bufferRef), "Uint8Array", len, 0, len]),
                );
                const bytes = new Uint8Array(len);
                for (let i = 0; i < len; i++) {
                  const elem =
                    second !== undefined ? callFunction(second, third, [first[i], i]) : first[i];
                  if (elem === ABRUPT) return ABRUPT;
                  if (typeof elem === "number") {
                    bytes[i] = Number.isFinite(elem) ? Math.trunc(elem) & 0xff : 0;
                  } else if (typeof elem === "string") {
                    const n = Number(elem);
                    bytes[i] = Number.isFinite(n) ? Math.trunc(n) & 0xff : 0;
                  } else if (typeof elem === "boolean") {
                    bytes[i] = elem ? 1 : 0;
                  } else if (elem === null || elem === undefined) {
                    bytes[i] = 0;
                  } else {
                    throw new TlaStepEngineFallback("TypedArray.from non-primitive mapped value");
                  }
                }
                const pages: Value[] = [];
                for (let offset = 0; offset < len; offset += DATA_BLOCK_PAGE_SIZE) {
                  const end = Math.min(offset + DATA_BLOCK_PAGE_SIZE, len);
                  const page = new Array<number>(end - offset);
                  for (let idx = offset; idx < end; idx++) page[idx - offset] = bytes[idx];
                  pages.push(createTuple(page));
                }
                heap().setSlots(
                  bufferId,
                  constants.makeArrayBufferSlots([
                    constants.makeDataBlock([
                      len,
                      pages.length === 0 ? constants.emptyTuple : createTuple(pages),
                    ]),
                    false,
                    false,
                    false,
                    constants.empty,
                  ]),
                );
                return heap().getRef(typedArrayId);
              }
            }
          }
          return NONE;
        }
        if (
          method === "from" &&
          thisValue instanceof NObj &&
          thisValue.id === intrinsic("Uint8Array").id &&
          first instanceof NObj &&
          heap().getClass(first.id) === "ordinary" &&
          (second === undefined || isCallable(second))
        ) {
          let noIter = true;
          for (let cur: NativeValue = first; cur instanceof NObj; cur = heap().getProto(cur.id)) {
            if (heap().getClass(cur.id) !== "ordinary") {
              noIter = false;
              break;
            }
            const iterDesc = heap().getOwn(cur.id, iteratorSymbol);
            if (iterDesc !== undefined) {
              if (!isData(iterDesc) || (iterDesc.value !== undefined && iterDesc.value !== null)) {
                noIter = false;
              }
              break;
            }
          }
          if (noIter) {
            const lenDesc = heap().getOwn(first.id, "length");
            if (
              lenDesc !== undefined &&
              isData(lenDesc) &&
              typeof lenDesc.value === "number" &&
              Number.isInteger(lenDesc.value) &&
              lenDesc.value >= 0 &&
              lenDesc.value <= 4096
            ) {
              const len = lenDesc.value;
              const constants = registers.constants;
              const third = args.length > 2 ? args[2] : undefined;
              const typedArrayId = heap().allocObject(
                intrinsic("Uint8ArrayPrototype"),
                "typedArray",
                constants.makeTypedArraySlots([constants.undefinedValue, "Uint8Array", 0, 0, 0]),
              );
              const bufferId = heap().allocObject(
                intrinsic("ArrayBufferPrototype"),
                "arrayBuffer",
                constants.makeArrayBufferSlots([
                  getZeroBlock(len),
                  false,
                  false,
                  false,
                  constants.empty,
                ]),
              );
              const bufferRef = heap().getRef(bufferId);
              heap().setSlots(
                typedArrayId,
                constants.makeTypedArraySlots([toTla(bufferRef), "Uint8Array", len, 0, len]),
              );
              const bytes = new Uint8Array(len);
              for (let i = 0; i < len; i++) {
                const rawVal = checkFetched(getV(first, String(i), first));
                if (rawVal === ABRUPT) return ABRUPT;
                const elem =
                  second !== undefined ? callFunction(second, third, [rawVal, i]) : rawVal;
                if (elem === ABRUPT) return ABRUPT;
                if (typeof elem === "number") {
                  bytes[i] = Number.isFinite(elem) ? Math.trunc(elem) & 0xff : 0;
                } else if (typeof elem === "string") {
                  const n = Number(elem);
                  bytes[i] = Number.isFinite(n) ? Math.trunc(n) & 0xff : 0;
                } else if (typeof elem === "boolean") {
                  bytes[i] = elem ? 1 : 0;
                } else if (elem === null || elem === undefined) {
                  bytes[i] = 0;
                } else {
                  throw new TlaStepEngineFallback("TypedArray.from non-primitive mapped value");
                }
              }
              const pages: Value[] = [];
              for (let offset = 0; offset < len; offset += DATA_BLOCK_PAGE_SIZE) {
                const end = Math.min(offset + DATA_BLOCK_PAGE_SIZE, len);
                const page = new Array<number>(end - offset);
                for (let idx = offset; idx < end; idx++) page[idx - offset] = bytes[idx];
                pages.push(createTuple(page));
              }
              heap().setSlots(
                bufferId,
                constants.makeArrayBufferSlots([
                  constants.makeDataBlock([
                    len,
                    pages.length === 0 ? constants.emptyTuple : createTuple(pages),
                  ]),
                  false,
                  false,
                  false,
                  constants.empty,
                ]),
              );
              return heap().getRef(typedArrayId);
            }
          }
          return NONE;
        }
        if (newTarget !== undefined) return constructTypedArray(method, args, newTarget);
        if (thisValue instanceof NObj && heap().getClass(thisValue.id) === "typedArray") {
          if (method === "length") return typedArrays.getLength(thisValue.id) ?? NONE;
          if (method === "byteLength") return typedArrays.getByteLength(thisValue.id) ?? NONE;
          if (method === "toStringTag") {
            return getString(getFieldOf(heap().getSlots(thisValue.id), FIELDS.name));
          }
          if (method === "sort" && first === undefined && typedArrays.sort(thisValue.id)) {
            return thisValue;
          }
          if (
            method === "fill" &&
            isPrimitive(first) &&
            second === undefined &&
            args[2] === undefined &&
            typedArrays.fill(thisValue.id, Number(first))
          ) {
            return thisValue;
          }
        }
        return NONE;
      case "Reflect":
        if (method === "apply") {
          return isCallable(first) && args[2] instanceof NObj
            ? applyFunction(first, second, args[2])
            : NONE;
        }
        if (method === "ownKeys") {
          return hasOrdinaryKeys(first) ? createArrayFromList(heap().getOwnKeys(first.id)) : NONE;
        }
        if (method === "defineProperty") {
          const key = toKey(second);
          const descriptor = readDescriptor(args[2]);
          if (!(first instanceof NObj) || key === undefined || descriptor === undefined) {
            return NONE;
          }
          return defineOwnProperty(first, key, descriptor);
        }
        return NONE;
      case "Module":
        return method === "textEncode" ? textEncode(thisValue, first) : NONE;
      case "WeakMap":
      case "WeakSet":
        break;
      default:
        return NONE;
    }
    if (!(thisValue instanceof NObj)) return NONE;
    const isMap = builtin === "WeakMap";
    if (heap().getClass(thisValue.id) !== (isMap ? "weakMap" : "weakSet")) return NONE;
    if (!(first instanceof NObj)) {
      if (first instanceof NSym) return NONE;
      if (isMap && method === "get") return undefined;
      if (method === "has" || method === "delete") return false;
      return NONE;
    }
    const slots = heap().getSlots(thisValue.id);
    const field = isMap ? FIELDS.weakMapData : FIELDS.weakSetData;
    const data = getFieldOf(slots, field);
    const key = toTla(first);
    if (isMap) {
      const position = findRecordKey(data, key);
      const found =
        position === undefined
          ? lookup(data, key)
          : position === -1
            ? undefined
            : getFunction(data).range[position];
      if (method === "get") return found === undefined ? undefined : fromTla(found);
      if (method === "has") return found !== undefined;
      if (method !== "set") return NONE;
      const value = toTla(second);
      const written =
        position === -1
          ? insertRecordKey(slots, getFunction(data), key, value)
          : position !== undefined
            ? setFunctionValue(getFunction(data), position, value)
            : found === undefined
              ? combineFunctions(createFunction([[key, value]]), getFunction(data))
              : updateFunction(data, [key], 0, () => value);
      heap().setSlots(
        thisValue.id,
        updateFunction(slots, [field.name], 0, () => written),
      );
      return thisValue;
    }
    if (typeof data !== "object" || data.kind !== "Set") return NONE;
    const isMember = data.elements.some((element) => valuesEqual(element, key));
    if (method === "has") return isMember;
    if (method === "delete") {
      if (!isMember) return false;
      const written = createSet(data.elements.filter((element) => !valuesEqual(element, key)));
      heap().setSlots(
        thisValue.id,
        updateFunction(slots, [field.name], 0, () => written),
      );
      return true;
    }
    if (method !== "add") return NONE;
    const written = isMember ? data : createSet([...data.elements, key]);
    heap().setSlots(
      thisValue.id,
      updateFunction(slots, [field.name], 0, () => written),
    );
    return thisValue;
  };
  const setWithOwn = (
    start: NObj,
    key: NKey,
    value: NativeValue,
    receiver: NativeValue,
    startOwn: NDesc | undefined,
  ): Result => {
    let current = start;
    let own = startOwn;
    for (;;) {
      if (own === undefined) {
        const proto = heap().getProto(current.id);
        if (!(proto instanceof NObj)) {
          own = dataDesc(undefined, true, true, true);
          continue;
        }
        if (GET_EXOTIC.has(heap().getClass(proto.id))) {
          return setV(proto, key, value, receiver);
        }
        current = proto;
        own = heap().getOwn(proto.id, key);
        continue;
      }
      if (isData(own)) {
        if (own.writable !== true) return false;
        if (!(receiver instanceof NObj)) return false;
        if (OWN_EXOTIC.has(heap().getClass(receiver.id))) break;
        const existing = heap().getOwn(receiver.id, key);
        if (existing === undefined)
          return defineOwnProperty(receiver, key, dataDesc(value, true, true, true));
        if (existing.get !== ABSENT || existing.set !== ABSENT || existing.writable !== true)
          return false;
        return defineOwnProperty(
          receiver,
          key,
          new NDesc(value, ABSENT, ABSENT, ABSENT, ABSENT, ABSENT),
        );
      }
      if (own.set === undefined || own.set === ABSENT) return false;
      return callFunction(own.set, receiver, [value]) === ABRUPT ? ABRUPT : true;
    }
    return crossing(
      "OrdinarySetWithOwnDescriptor",
      ["state", "n", "n", "n", "n", "n"],
      [STATE, current, key, value, receiver, own],
    );
  };
  const setV = (target: NObj, key: NKey, value: NativeValue, receiver: NativeValue): Result => {
    const objectClass = heap().getClass(target.id);
    if (!GET_EXOTIC.has(objectClass)) {
      return setWithOwn(target, key, value, receiver, heap().getOwn(target.id, key));
    }
    if (objectClass === "proxy") {
      const proxySlots = heap().getSlots(target.id);
      const handler = fromTla(getFieldOf(proxySlots, FIELDS.handler));
      const innerTarget = fromTla(getFieldOf(proxySlots, FIELDS.target));
      if (handler instanceof NObj && innerTarget instanceof NObj) {
        const targetClass = heap().getClass(innerTarget.id);
        if (!OWN_EXOTIC.has(targetClass) && targetClass !== "error") {
          const trap = getChainData(handler, "set");
          if (trap === undefined || trap === null) {
            return setV(innerTarget, key, value, receiver);
          }
          if (trap !== NONE && isCallable(trap)) {
            const result = callFunction(trap, handler, [innerTarget, key, value, receiver]);
            if (result === ABRUPT) return ABRUPT;
            if (!toBoolean(result)) return false;
            const targetDesc = heap().getOwn(innerTarget.id, key);
            if (
              targetDesc !== undefined &&
              targetDesc.configurable === false &&
              ((isData(targetDesc) &&
                targetDesc.writable === false &&
                !isSameNative(value, targetDesc.value)) ||
                (!isData(targetDesc) &&
                  (targetDesc.set === undefined || targetDesc.set === ABSENT)))
            ) {
              return crossing("ThrowTypeError", ["state"], [STATE]);
            }
            return true;
          }
        }
      }
    }
    if (
      objectClass === "typedArray" &&
      target === receiver &&
      typeof key === "string" &&
      isPrimitive(value) &&
      INDEX_KEY.test(key) &&
      typedArrays.write(target.id, Number(key), Number(value))
    ) {
      return true;
    }
    return crossing("SetV", ["state", "n", "n", "n", "n"], [STATE, target, key, value, receiver]);
  };
  const copyOwnProperties = (target: NObj, source: NObj, mode: "assign" | "spread"): Result => {
    const keys = heap().getOwnKeys(source.id);
    for (let index = 0; index < keys.length; index++) {
      const key = keys[index];
      const descriptor = heap().getOwn(source.id, key);
      if (descriptor?.enumerable !== true) continue;
      const value = checkFetched(isData(descriptor) ? descriptor.value : getV(source, key, source));
      if (value === ABRUPT) return ABRUPT;
      if (mode === "spread") {
        if (createDataPropertyOrThrow(target, key, value) === ABRUPT) return ABRUPT;
        continue;
      }
      if (setOrThrow(target, key, value) === ABRUPT) return ABRUPT;
    }
    return target;
  };
  const assignSources = (target: NObj, sources: NativeValue[]): Result => {
    for (let index = 0; index < sources.length; index++) {
      const source = sources[index];
      if (source === undefined || source === null) continue;
      if (!hasOrdinaryKeys(source)) {
        return crossing(
          "AssignSources",
          ["state", "n", "n"],
          [STATE, target, sources.slice(index)],
        );
      }
      if (copyOwnProperties(target, source, "assign") === ABRUPT) return ABRUPT;
    }
    return target;
  };
  const copyDataProperties = (target: NativeValue, source: NativeValue): Result => {
    if (source === undefined || source === null) return target;
    if (!(target instanceof NObj) || !hasOrdinaryKeys(source)) {
      return crossing("CopyDataProperties", ["state", "n", "n", "n"], [STATE, target, source, []]);
    }
    return copyOwnProperties(target, source, "spread");
  };

  const isConstructor = (value: NativeValue) =>
    value instanceof NObj &&
    CALLABLE.has(heap().getClass(value.id)) &&
    getField(heap().getSlots(value.id), FIELDS.constructor) === true;
  const constructObjectAt = (
    func: NObj,
    args: NativeValue,
    newTarget: NativeValue,
    site: Value,
  ): Result => {
    const objectClass = heap().getClass(func.id);
    if (objectClass === "bound") {
      const slots = heap().getSlots(func.id);
      const target = fromTla(getFieldOf(slots, FIELDS.target));
      if (!(target instanceof NObj)) {
        return crossing(
          "ConstructObjectAt",
          ["state", "n", "n", "n", "raw"],
          [STATE, func, args, newTarget, site],
        );
      }
      const boundArgs = toList(fromTla(getFieldOf(slots, FIELDS.args)));
      const callArgs = toList(args);
      const mergedArgs =
        boundArgs.length === 0
          ? callArgs
          : callArgs.length === 0
            ? boundArgs
            : [...boundArgs, ...callArgs];
      return constructObjectAt(target, mergedArgs, newTarget === func ? target : newTarget, site);
    }
    if (objectClass === "builtin") {
      const h = heap();
      const callers = h.getCallers();
      const frame = new NFrame(func, args, newTarget, site, callers, true);
      h.setCallers(frame);
      const prevRealmId = h.realmId;
      const funcRealmId = getFieldOf(h.getSlots(func.id), FIELDS.realm);
      if (funcRealmId !== prevRealmId) enterRealm(funcRealmId);
      const result = callBuiltin(frame);
      const afterHeap = heap();
      if (funcRealmId !== prevRealmId) enterRealm(prevRealmId);
      afterHeap.setCallers(callers);
      return result;
    }
    if (objectClass === "proxy") {
      if (isConstructor(func)) {
        const slots = heap().getSlots(func.id);
        const handler = fromTla(getFieldOf(slots, FIELDS.handler));
        const target = fromTla(getFieldOf(slots, FIELDS.target));
        if (handler instanceof NObj && target instanceof NObj) {
          const trap = getChainData(handler, "construct");
          if (trap === undefined || trap === null) {
            return constructObjectAt(target, args, newTarget, site);
          }
          if (trap instanceof NObj && isCallable(trap)) {
            const result = callObjectAt(
              trap,
              handler,
              [target, createArrayFromList(toList(args)), newTarget],
              site,
            );
            if (result === ABRUPT) return ABRUPT;
            if (!(result instanceof NObj)) return crossing("ThrowTypeError", ["state"], [STATE]);
            return result;
          }
        }
      }
      return crossing(
        "ConstructObjectAt",
        ["state", "n", "n", "n", "raw"],
        [STATE, func, args, newTarget, site],
      );
    }
    if (objectClass !== "function") {
      return crossing(
        "ConstructObjectAt",
        ["state", "n", "n", "n", "raw"],
        [STATE, func, args, newTarget, site],
      );
    }
    const callers = heap().getCallers();
    const realmId = heap().realmId;
    heap().setCallers(new NFrame(func, args, newTarget, site, callers, true));
    const result = ordinaryConstruct(func, toList(args), newTarget);
    enterRealm(realmId);
    heap().setCallers(callers);
    return result;
  };
  const getRealmIntrinsic = (func: NObj, name: string) => {
    const objectClass = heap().getClass(func.id);
    if (objectClass !== "builtin" && objectClass !== "function" && objectClass !== "wrapped") {
      throw new TlaStepEngineFallback("the realm of a bound function or a proxy");
    }
    const realms = heap().getField(FIELDS.realms);
    const id = getFieldOf(heap().getSlots(func.id), FIELDS.realm);
    const realm =
      typeof realms === "object" && realms.kind === "Function" && typeof id === "number"
        ? realms.range[id - 1]
        : undefined;
    if (realm === undefined) throw new TlaStepEngineFallback("a realm beyond the state's");
    return heap().getRef(getNumber(lookup(getFieldOf(realm, FIELDS.intrinsics), name)));
  };
  const getConstructorNaming = (constructor: NObj): Value => {
    const slots = heap().getSlots(constructor.id);
    if (heap().getClass(constructor.id) === "builtin") {
      const name = getFieldOf(slots, FIELD_INITIAL_NAME);
      return createRecord([
        ["sfi", name],
        ["inferred", name],
      ]);
    }
    return getField(getFieldOf(slots, FIELDS.body), FIELD_NAMING) ?? registers.constants.empty;
  };
  const ordinaryConstruct = (func: NObj, args: NativeValue[], newTarget: NativeValue): Result => {
    const slots = heap().getSlots(func.id);
    const isBase = getField(slots, FIELDS.ctorKind) === "base";
    let thisValue: NativeValue = EMPTY;
    if (isBase) {
      if (!(newTarget instanceof NObj)) {
        return crossing(
          "OrdinaryConstruct",
          ["state", "n", "n", "n"],
          [STATE, func, args, newTarget],
        );
      }
      const proto = get(newTarget, "prototype");
      if (proto === ABRUPT) return ABRUPT;
      const none =
        newTarget === func
          ? registers.constants.makeMadeBy([true, getConstructorNaming(func)])
          : registers.constants.makeNone([true]);
      thisValue = heap().getRef(
        heap().allocObject(
          proto instanceof NObj ? proto : getRealmIntrinsic(newTarget, "ObjectPrototype"),
          "ordinary",
          none,
        ),
      );
    }
    const callerRealm = heap().realmId;
    const callers = heap().getCallers();
    enterRealm(getFieldOf(slots, FIELDS.realm));
    const environment = newFunctionEnvironment(func, slots, newTarget);
    const context = new NCtx(environment, environment, getFieldOf(slots, FIELDS.priv), func, null);
    if (isBase) {
      if (getFieldOf(slots, FIELDS.thisMode) !== "lexical") bindThis(environment, thisValue);
      const initialized = initializeInstanceElements(toObject(thisValue), func);
      if (initialized === ABRUPT) {
        enterRealm(callerRealm);
        heap().setCallers(callers);
        return ABRUPT;
      }
    }
    const result = runCode(
      natives,
      getNumber(getFieldOf(getFieldOf(slots, FIELDS.body), FIELDS.id)),
      func,
      context,
      args,
    );
    enterRealm(callerRealm);
    heap().setCallers(callers);
    if (result === ABRUPT) {
      const completion = heap().completion;
      if (completion.type === "tailcall") throw new TlaStepEngineFallback("a tail call");
      if (completion.type !== "return") return ABRUPT;
      if (completion.value instanceof NObj) return completion.value;
      if (isBase) return thisValue;
      if (completion.value !== undefined) return crossing("DerivedReturnError", ["state"], [STATE]);
    } else if (isBase) return thisValue;
    return getThisBinding(environment);
  };
  const newFunctionEnvironment = (func: NObj, slots: Value, newTarget: NativeValue) => {
    const constants = registers.constants;
    const environment = getNumber(getFieldOf(slots, FIELDS.env));
    return heap().allocEnvironment("function", environment, constants.functionEnvironment, [
      "function",
      environment,
      constants.undefinedValue,
      getFieldOf(slots, FIELDS.thisMode) === "lexical" ? "lexical" : "uninitialized",
      toTla(func),
      toTla(newTarget),
    ]);
  };
  const bindThis = (environment: number, value: NativeValue) => {
    heap().setEnvironmentField(environment, "this", toTla(value));
    heap().setEnvironmentField(environment, "thisStatus", "initialized");
  };
  const getThisBinding = (environment: number): Result =>
    heap().getEnvironmentField(environment, "thisStatus") === "uninitialized"
      ? crossing("GetThisBinding", ["state", "raw"], [STATE, environment])
      : fromTla(heap().getEnvironmentField(environment, "this"));
  const initializeInstanceElements = (target: NObj, constructor: NativeValue): Result => {
    const slots = heap().getSlots(getId(constructor));
    const methods = getField(slots, FIELDS.privateMethods);
    if (methods !== undefined && getList(methods).length > 0) {
      return crossing(
        "InitializeInstanceElements",
        ["state", "n", "n"],
        [STATE, target, constructor],
      );
    }
    const initializers = getField(slots, FIELDS.initializers);
    if (
      callInitializers(target, initializers === undefined ? [] : getInitializers(initializers)) ===
      ABRUPT
    ) {
      return ABRUPT;
    }
    const fields = getField(slots, FIELDS.fields);
    for (const field of fields === undefined ? [] : getList(fields)) {
      const key = fromTla(
        getFieldOf(
          field,
          getField(field, FIELDS.kind) === "accessor" ? FIELDS.storage : FIELDS.key,
        ),
      );
      if (!isKey(key) || getList(getFieldOf(field, FIELDS.initializers)).length > 0) {
        const result = crossing(
          "InitializeFieldOrAccessor",
          ["state", "n", "raw"],
          [STATE, target, field],
        );
        if (result === ABRUPT) return ABRUPT;
        continue;
      }
      const init = getFieldOf(field, FIELDS.init);
      const value = isEmptyModel(init) ? undefined : callFunction(fromTla(init), target, []);
      if (value === ABRUPT) return ABRUPT;
      if (createDataPropertyOrThrow(target, key, value) === ABRUPT) return ABRUPT;
      if (callInitializers(target, getInitializers(getFieldOf(field, FIELDS.extra))) === ABRUPT)
        return ABRUPT;
    }
    return EMPTY;
  };
  const getInitializers = (list: Value): NativeValue[] =>
    isEmptyModel(list)
      ? []
      : toList(fromTla(getFieldOf(heap().getSlots(getId(fromTla(list))), FIELDS.initializers)));
  const callInitializers = (receiver: NativeValue, functions: NativeValue[]): Result => {
    for (const func of functions) if (callFunction(func, receiver, []) === ABRUPT) return ABRUPT;
    return EMPTY;
  };
  const callFunction = (func: NativeValue, thisValue: NativeValue, args: NativeValue[]): Result => {
    if (func instanceof NObj) {
      const h = registers.nativeHeap;
      const funcId = func.id;
      const cls =
        h.objectValidEpoch[funcId] === h.objectEpoch ? h.objectClass[funcId]! : h.getClass(funcId);
      if (cls === "function") {
        return callFunctionObject(h, func, funcId, thisValue, args, registers.constants.emptyTuple);
      }
      if (cls === "builtin") {
        return callBuiltinObject(h, func, funcId, thisValue, args, registers.constants.emptyTuple);
      }
      if (
        cls === "bound" ||
        (cls === "proxy" && getField(h.getSlots(funcId), FIELDS.callable) === true)
      ) {
        return callOtherObject(cls, func, thisValue, args, registers.constants.emptyTuple);
      }
    }
    return crossing("Call", ["state", "n", "n", "n"], [STATE, func, thisValue, args]);
  };
  const applyFunction = (
    func: NativeValue,
    thisValue: NativeValue,
    list: NativeValue,
  ): Result | typeof NONE => {
    if (list === undefined || list === null) return callFunction(func, thisValue, []);
    if (!(list instanceof NObj)) return NONE;
    const listClass = heap().getClass(list.id);
    if (listClass !== "ordinary" && listClass !== "array") return NONE;
    const length = heap().getOwn(list.id, "length");
    if (
      length === undefined ||
      !isData(length) ||
      typeof length.value !== "number" ||
      !Number.isInteger(length.value) ||
      length.value < 0 ||
      length.value > CREATE_LIST_FROM_ARRAY_LIKE_LIMIT
    ) {
      return NONE;
    }
    const values: NativeValue[] = Array.from({ length: length.value });
    for (let index = 0; index < values.length; index++) {
      const value = checkFetched(getV(list, String(index), list));
      if (value === ABRUPT) return ABRUPT;
      values[index] = value;
    }
    return callFunction(func, thisValue, values);
  };
  define(
    "NewNamedAt",
    ["raw", "n", "result", "raw"],
    "result",
    (site: Value, constructor: NativeValue, result: Result, text: Value) => {
      if (result === ABRUPT) return ABRUPT;
      if (!isConstructor(constructor)) {
        return crossing(
          "NewNamedAt",
          ["raw", "n", "result", "raw"],
          [site, constructor, result, text],
        );
      }
      return constructObjectAt(toObject(constructor), result, constructor, site);
    },
  );
  define(
    "SuperCallAt",
    ["raw", "raw", "n", "n", "result"],
    "result",
    (site: Value, thisEnv: Value, func: NativeValue, newTarget: NativeValue, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      if (!isConstructor(func)) {
        return crossing(
          "SuperCallAt",
          ["raw", "raw", "n", "n", "result"],
          [site, thisEnv, func, newTarget, result],
        );
      }
      const made = constructObjectAt(toObject(func), result, newTarget, site);
      if (made === ABRUPT) return ABRUPT;
      const environment = getNumber(thisEnv);
      if (heap().getEnvironmentField(environment, "thisStatus") === "initialized") {
        return crossing("BindThisValue", ["state", "raw", "n"], [STATE, environment, made]);
      }
      bindThis(environment, made);
      const initialized = initializeInstanceElements(
        toObject(made),
        fromTla(heap().getEnvironmentField(environment, "fn")),
      );
      return initialized === ABRUPT ? ABRUPT : made;
    },
  );

  const visitArray = (
    method: string,
    target: NativeValue,
    callback: NativeValue,
    thisArg: NativeValue,
  ): Result | typeof NONE => {
    if (
      !(target instanceof NObj) ||
      heap().getClass(target.id) !== "array" ||
      !isCallable(callback)
    ) {
      return NONE;
    }
    for (
      let current: NativeValue = target;
      current instanceof NObj;
      current = heap().getProto(current.id)
    ) {
      const objectClass = heap().getClass(current.id);
      if (GET_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
    }
    const length = heap().getOwn(target.id, "length");
    if (length === undefined || !isData(length) || typeof length.value !== "number") return NONE;
    for (let index = 0; index < length.value; index++) {
      const key = String(index);
      if (method !== "find" && !hasIndex(target, key)) continue;
      const value = checkFetched(getV(target, key, target));
      if (value === ABRUPT) return ABRUPT;
      const result = callFunction(callback, thisArg, [value, index, target]);
      if (result === ABRUPT) return ABRUPT;
      if (method === "every" && !toBoolean(result)) return false;
      if ((method === "some" || method === "find") && toBoolean(result)) {
        return method === "some" ? true : value;
      }
    }
    return method === "every" ? true : method === "some" ? false : undefined;
  };
  const intrinsic = (name: string) =>
    heap().getRef(getNumber(lookup(heap().getField(FIELDS.realm), name)));
  const arrayIteratorResume = (target: NativeValue): IteratorStep | typeof NONE | typeof ABRUPT => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== "arrayIterator") return NONE;
    const slots = heap().getSlots(target.id);
    const kind = getField(slots, FIELDS.kind);
    if (getField(slots, FIELDS.state) === "completed") return { value: undefined, isDone: true };
    const iterated = fromTla(getFieldOf(slots, FIELDS.iterated));
    if (kind !== "value" && kind !== "key") return NONE;
    if (!(iterated instanceof NObj && heap().getClass(iterated.id) === "array")) return NONE;
    const length = heap().getOwn(iterated.id, "length");
    const next = numberFromTla(getFieldOf(slots, FIELDS.next));
    if (length === undefined || !isData(length) || typeof length.value !== "number") return NONE;
    if (next >= length.value) {
      heap().setSlots(
        target.id,
        updateFunction(slots, ["state"], 0, () => "completed"),
      );
      return { value: undefined, isDone: true };
    }
    heap().setSlots(
      target.id,
      updateFunction(slots, ["next"], 0, () => getFieldOf(numberToTla(next + 1), FIELDS.value)),
    );
    if (kind === "key") return { value: next, isDone: false };
    const found = checkFetched(getV(iterated, String(next), iterated));
    return found === ABRUPT ? ABRUPT : { value: found, isDone: false };
  };
  const arrayIteratorNext = (target: NativeValue): Result | typeof NONE => {
    const resumed = arrayIteratorResume(target);
    if (resumed === NONE || resumed === ABRUPT) return resumed;
    const result = heap().allocObject(
      intrinsic("ObjectPrototype"),
      "ordinary",
      registers.constants.makeNone([true]),
    );
    heap().putOwn(result, "value", dataDesc(resumed.value, true, true, true));
    heap().putOwn(result, "done", dataDesc(resumed.isDone, true, true, true));
    return heap().getRef(result);
  };
  define(
    "IteratorToList",
    ["state", "raw", "n"],
    "result",
    (_state: unknown, iteratorRecord: Value, acc: NativeValue) => {
      const items = toList(acc).slice();
      if (getField(iteratorRecord, FIELDS.kind) === "list") {
        const rest = getList(getFieldOf(iteratorRecord, FIELDS.list));
        for (let index = 0; index < rest.length; index++) items.push(fromTla(rest[index]));
        return items;
      }
      for (;;) {
        const stepped = stepIterator(iteratorRecord);
        if (stepped === NONE) {
          return crossing(
            "IteratorToList",
            ["state", "raw", "raw"],
            [STATE, iteratorRecord, createTuple(items.map(toTla))],
          );
        }
        if (stepped === ABRUPT) return ABRUPT;
        if (stepped.isDone) return items;
        items.push(stepped.value);
      }
    },
  );
  define(
    "SpreadIntoArray",
    ["state", "n", "raw", "raw"],
    "result",
    (_state: unknown, array: NativeValue, iterator: Value, start: Value) => {
      for (let index = getNumber(start); ; index++) {
        const stepped = stepIterator(iterator);
        if (stepped === NONE) {
          return crossing(
            "SpreadIntoArray",
            ["state", "n", "raw", "raw"],
            [STATE, array, iterator, index],
          );
        }
        if (stepped === ABRUPT) return ABRUPT;
        if (stepped.isDone) return new Raw(index);
        if (createDataPropertyOrThrow(array, String(index), stepped.value) === ABRUPT) {
          return ABRUPT;
        }
      }
    },
  );
  const getOrdinaryLength = (target: NativeValue) => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== "array") return undefined;
    for (
      let current: NativeValue = target;
      current instanceof NObj;
      current = heap().getProto(current.id)
    ) {
      const objectClass = heap().getClass(current.id);
      if (GET_EXOTIC.has(objectClass) || objectClass === "error") return undefined;
    }
    const length = heap().getOwn(target.id, "length");
    return length !== undefined && isData(length) && typeof length.value === "number"
      ? length.value
      : undefined;
  };
  const getChainData = (target: NObj, key: NKey): NativeValue | typeof NONE => {
    const h = heap();
    const own = h.findOrdinaryProperty(target, key);
    if (own !== undefined) return isData(own) ? own.value : NONE;
    return h.resolvedObj === undefined ? undefined : NONE;
  };
  const hasNoReturnMethod = (iteratorRecord: Value) => {
    const iterator = fromTla(getFieldOf(iteratorRecord, FIELDS.iterator));
    const method = iterator instanceof NObj ? getChainData(iterator, "return") : NONE;
    return method === undefined || method === null;
  };
  const arraySpeciesCreate = (target: NObj, length: number): NObj | typeof NONE => {
    const array = intrinsic("Array");
    if (getChainData(target, "constructor") !== array) return NONE;
    const slots = heap().getSlots(array.id);
    if (getField(slots, FIELDS.realm) !== heap().realmId) return NONE;
    const species = heap().getOwn(array.id, speciesSymbol);
    const getter = species === undefined ? undefined : species.get;
    if (
      !(getter instanceof NObj) ||
      heap().getClass(getter.id) !== "builtin" ||
      !valuesEqual(getFieldOf(heap().getSlots(getter.id), FIELDS.id), ARRAY_SPECIES)
    ) {
      return NONE;
    }
    const prototype = heap().getOwn(array.id, "prototype");
    if (prototype === undefined || !isData(prototype) || !(prototype.value instanceof NObj)) {
      return NONE;
    }
    const id = heap().allocObject(prototype.value, "array", registers.constants.makeNone([true]));
    heap().putOwn(id, "length", dataDesc(length, true, false, false));
    return heap().getRef(id);
  };
  const flatMapArray = (
    target: NativeValue,
    callback: NativeValue,
    thisArg: NativeValue,
  ): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    if (length === undefined || !isCallable(callback)) return NONE;
    const made = arraySpeciesCreate(toObject(target), 0);
    if (made === NONE) return NONE;
    let targetIndex = 0;
    for (let index = 0; index < length; index++) {
      const key = String(index);
      if (!hasIndex(toObject(target), key)) continue;
      const value = checkFetched(getV(toObject(target), key, target));
      if (value === ABRUPT) return ABRUPT;
      const mapped = callFunction(callback, thisArg, [value, index, target]);
      if (mapped === ABRUPT) return ABRUPT;
      if (mapped instanceof NObj && heap().getClass(mapped.id) === "array") {
        const innerLength = getOrdinaryLength(mapped);
        if (innerLength === undefined)
          throw new TlaStepEngineFallback("flatMap inner array length");
        for (let innerIndex = 0; innerIndex < innerLength; innerIndex++) {
          const innerKey = String(innerIndex);
          if (!hasIndex(mapped, innerKey)) continue;
          const innerValue = checkFetched(getV(mapped, innerKey, mapped));
          if (innerValue === ABRUPT) return ABRUPT;
          if (createDataPropertyOrThrow(made, String(targetIndex++), innerValue) === ABRUPT) {
            return ABRUPT;
          }
        }
      } else if (mapped instanceof NObj && heap().getClass(mapped.id) === "proxy") {
        throw new TlaStepEngineFallback("flatMap returned a proxy");
      } else if (createDataPropertyOrThrow(made, String(targetIndex++), mapped) === ABRUPT) {
        return ABRUPT;
      }
    }
    return made;
  };
  const mapArray = (
    target: NativeValue,
    callback: NativeValue,
    thisArg: NativeValue,
  ): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    if (length === undefined || !isCallable(callback)) return NONE;
    const made = arraySpeciesCreate(toObject(target), length);
    if (made === NONE) return NONE;
    for (let index = 0; index < length; index++) {
      const key = String(index);
      if (!hasIndex(toObject(target), key)) continue;
      const value = checkFetched(getV(toObject(target), key, target));
      if (value === ABRUPT) return ABRUPT;
      const result = callFunction(callback, thisArg, [value, index, target]);
      if (result === ABRUPT) return ABRUPT;
      if (createDataPropertyOrThrow(made, key, result) === ABRUPT) return ABRUPT;
    }
    return made;
  };
  const filterArray = (
    target: NativeValue,
    callback: NativeValue,
    thisArg: NativeValue,
  ): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    if (length === undefined || !isCallable(callback)) return NONE;
    const made = arraySpeciesCreate(toObject(target), 0);
    if (made === NONE) return NONE;
    let to = 0;
    for (let index = 0; index < length; index++) {
      const key = String(index);
      if (!hasIndex(toObject(target), key)) continue;
      const value = checkFetched(getV(toObject(target), key, target));
      if (value === ABRUPT) return ABRUPT;
      const selected = callFunction(callback, thisArg, [value, index, target]);
      if (selected === ABRUPT) return ABRUPT;
      if (toBoolean(selected)) {
        if (createDataPropertyOrThrow(made, String(to++), value) === ABRUPT) return ABRUPT;
      }
    }
    return made;
  };
  const getSpreadLength = (item: NObj): number | false | typeof NONE => {
    const spreadable = getChainData(item, isConcatSpreadableSymbol);
    if (spreadable === NONE) return NONE;
    const objectClass = heap().getClass(item.id);
    if (spreadable === undefined && objectClass === "proxy") return NONE;
    if (spreadable === undefined ? objectClass !== "array" : !toBoolean(spreadable)) return false;
    return getOrdinaryLength(item) ?? NONE;
  };
  const concatArray = (target: NativeValue, args: NativeValue[]): Result | typeof NONE => {
    if (!(target instanceof NObj)) return NONE;
    const items: NativeValue[] = [target, ...args];
    for (let index = 0; index < items.length; index++) {
      const item = items[index];
      if (item instanceof NObj && getSpreadLength(item) === NONE) return NONE;
    }
    const made = arraySpeciesCreate(target, 0);
    if (made === NONE) return NONE;
    let outIndex = 0;
    for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
      const item = items[itemIndex];
      const length = item instanceof NObj ? getSpreadLength(item) : false;
      if (length === NONE)
        throw new TlaStepEngineFallback("a concat item went exotic during the copy");
      if (length !== false && item instanceof NObj) {
        for (let index = 0; index < length; index++) {
          const key = String(index);
          if (!hasIndex(item, key)) continue;
          const value = checkFetched(getV(item, key, item));
          if (value === ABRUPT) return ABRUPT;
          if (createDataPropertyOrThrow(made, String(outIndex + index), value) === ABRUPT) {
            return ABRUPT;
          }
        }
        outIndex += length;
      } else if (createDataPropertyOrThrow(made, String(outIndex++), item) === ABRUPT) {
        return ABRUPT;
      }
    }
    return setOrThrow(made, "length", outIndex) === ABRUPT ? ABRUPT : made;
  };
  const fillArray = (
    target: NativeValue,
    value: NativeValue,
    start: NativeValue,
    end: NativeValue,
  ): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    if (length === undefined || !isOptionalNumber(start) || !isOptionalNumber(end)) return NONE;
    const array = toObject(target);
    let index = getRelativeIndex(start, length, 0);
    const final = getRelativeIndex(end, length, length);
    if (length > MAXIMUM_ARRAY_LENGTH && mayPassElementsLimit(array.id, final - index)) return NONE;
    const element = dataDesc(value, true, true, true);
    for (; index < final; index++) {
      const key = String(index);
      const own = heap().getOwn(array.id, key);
      if (own === undefined) {
        if (!heap().isExtensible(array.id) || hasOrdinaryProperty(array, key) !== false) break;
      } else if (own.writable !== true || own.enumerable !== true || own.configurable !== true) {
        break;
      }
      heap().putOwn(array.id, key, element);
    }
    for (; index < final; index++) {
      if (setOrThrow(array, String(index), value) === ABRUPT) return ABRUPT;
    }
    return array;
  };
  const sliceArray = (
    target: NativeValue,
    start: NativeValue,
    end: NativeValue,
  ): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    if (length === undefined || !isOptionalNumber(start) || !isOptionalNumber(end)) return NONE;
    const first = getRelativeIndex(start, length, 0);
    const final = getRelativeIndex(end, length, length);
    const count = Math.max(final - first, 0);
    const made = arraySpeciesCreate(toObject(target), count);
    if (made === NONE) return NONE;
    for (let index = first; index < final; index++) {
      const key = String(index);
      if (!hasIndex(toObject(target), key)) continue;
      const value = checkFetched(getV(toObject(target), key, target));
      if (value === ABRUPT) return ABRUPT;
      if (createDataPropertyOrThrow(made, String(index - first), value) === ABRUPT) {
        return ABRUPT;
      }
    }
    heap().putOwn(made.id, "length", dataDesc(count, true, false, false));
    return made;
  };
  const hasIndex = (target: NObj, key: string) => {
    const isPresent = hasOrdinaryProperty(target, key);
    if (isPresent === undefined)
      throw new TlaStepEngineFallback("an array whose prototype went exotic");
    return isPresent;
  };
  const moveIndex = (target: NObj, source: number, destination: number): Result => {
    const sourceKey = String(source);
    const destinationKey = String(destination);
    if (!hasIndex(target, sourceKey)) {
      return dropIndex(target.id, destination)
        ? true
        : crossing("ThrowTypeError", ["state"], [STATE]);
    }
    const value = checkFetched(getV(target, sourceKey, target));
    if (value === ABRUPT) return ABRUPT;
    return setOrThrow(target, destinationKey, value);
  };
  const spliceArray = (target: NativeValue, args: NativeValue[]): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    const start = args.length > 0 ? args[0] : undefined;
    const count = args.length > 1 ? args[1] : undefined;
    if (length === undefined || !isOptionalNumber(start) || !isOptionalNumber(count)) return NONE;
    const first = getRelativeIndex(start, length, 0);
    const itemCount = Math.max(args.length - 2, 0);
    const deleteCount =
      args.length === 0
        ? 0
        : args.length === 1
          ? length - first
          : Math.min(
              Math.max(count === undefined ? 0 : Math.trunc(getNumber(count)) || 0, 0),
              length - first,
            );
    const newLength = length - deleteCount + itemCount;
    const array = toObject(target);
    const made = arraySpeciesCreate(array, deleteCount);
    if (made === NONE) return NONE;
    for (let index = first; index < first + deleteCount; index++) {
      const key = String(index);
      if (!hasIndex(array, key)) continue;
      const value = checkFetched(getV(array, key, target));
      if (value === ABRUPT) return ABRUPT;
      if (createDataPropertyOrThrow(made, String(index - first), value) === ABRUPT) return ABRUPT;
    }
    heap().putOwn(made.id, "length", dataDesc(deleteCount, true, false, false));
    const moveCount = length - deleteCount - first;
    if (itemCount < deleteCount) {
      for (let index = 0; index < moveCount; index++) {
        const moved = moveIndex(array, first + deleteCount + index, first + itemCount + index);
        if (moved !== true) return moved;
      }
      for (let index = length - 1; index >= newLength; index--) {
        if (!dropIndex(array.id, index)) return crossing("ThrowTypeError", ["state"], [STATE]);
      }
    } else if (deleteCount < itemCount) {
      for (let index = 0; index < moveCount; index++) {
        const moved = moveIndex(array, length - 1 - index, newLength - 1 - index);
        if (moved !== true) return moved;
      }
    }
    for (let index = 0; index < itemCount; index++) {
      if (setOrThrow(array, String(first + index), args[index + 2]) === ABRUPT) return ABRUPT;
    }
    return setLength(array, newLength, made);
  };
  const getStackTraceLimit = (): Value | typeof NONE => {
    let current: NativeValue = intrinsic("Error");
    while (current instanceof NObj) {
      if (heap().getClass(current.id) === "proxy") return -1;
      const own = heap().getOwn(current.id, "stackTraceLimit");
      if (own !== undefined) {
        if (!isData(own)) return -1;
        if (typeof own.value !== "number") return isPlain(own.value) ? -1 : NONE;
        const limit = Math.trunc(own.value) || 0;
        return limit >= 2_147_483_647 ? 2_147_483_647 : limit < 0 ? 0 : limit;
      }
      current = heap().getProto(current.id);
    }
    return callTla(program, stackTraceLimitKey, [1]);
  };
  const getBuiltinName = (value: Value) => {
    const func = fromTla(value);
    if (!(func instanceof NObj) || heap().getClass(func.id) !== "builtin") return "";
    const info = getBuiltinCallInfo(heap().getSlots(func.id));
    return `${info.builtin}.${info.method}`;
  };
  const mayHaveAsyncFrames = (start: Value): boolean | typeof NONE => {
    let promise = start;
    for (let count = heap().objectSize; count >= 0; count--) {
      const target = fromTla(promise);
      if (!(target instanceof NObj) || heap().getClass(target.id) !== "promise") return false;
      const slots = heap().getSlots(target.id);
      const reactions = getList(getFieldOf(slots, RM_FIELDS.fulfillReactions));
      if (getFieldOf(slots, RM_FIELDS.state) !== "pending" || reactions.length !== 1) return false;
      const reaction = reactions[0];
      const handler = getFieldOf(reaction, RM_FIELDS.handler);
      const name = getBuiltinName(handler);
      if (
        name === "Await.fulfilled" ||
        name === "Promise.allResolve" ||
        name === "Promise.allSettledResolve"
      ) {
        return true;
      }
      const rejected = getList(getFieldOf(slots, RM_FIELDS.rejectReactions))[0];
      if (getBuiltinName(getFieldOf(rejected, RM_FIELDS.handler)) === "Promise.anyReject") {
        return true;
      }
      if (name === "Promise.resolveFunction") {
        const cell = getFieldOf(heap().getSlots(getId(fromTla(handler))), FIELDS.data);
        promise = getFieldOf(heap().getSlots(getId(fromTla(cell))), RM_FIELDS.promise);
        if (isEmptyModel(promise)) return true;
        continue;
      }
      const capability = getFieldOf(reaction, RM_FIELDS.capability);
      if (isEmptyModel(capability)) return false;
      promise = getFieldOf(capability, RM_FIELDS.promise);
    }
    return NONE;
  };
  const getStackTask = (callers: Value): Value | typeof NONE => {
    const task = heap().getField(FIELDS.task);
    if (getField(task, FIELDS.kind) !== "reaction") return task;
    let frame = callers;
    for (
      let next = getFieldOf(frame, FIELDS.next);
      !valuesEqual(next, registers.constants.nullValue);
      next = getFieldOf(frame, FIELDS.next)
    ) {
      frame = next;
    }
    const handler = getFieldOf(frame, FIELDS.f);
    const name = getBuiltinName(handler);
    let promise = getFieldOf(task, RM_FIELDS.promise);
    if (name === "Await.fulfilled" || name === "Await.rejected") {
      const data = getFieldOf(heap().getSlots(getId(fromTla(handler))), FIELDS.data);
      const owner = getFieldOf(data, FIELDS.owner);
      if (getFieldOf(owner, FIELDS.kind) !== "async") return NONE;
      promise = getFieldOf(getFieldOf(owner, RM_FIELDS.capability), RM_FIELDS.promise);
    }
    const isFollowed = mayHaveAsyncFrames(promise);
    return isFollowed === NONE
      ? NONE
      : createRecord([
          ["kind", "reaction"],
          ["mayHaveAsyncFrames", isFollowed],
        ]);
  };
  const constructError = (
    func: NObj,
    args: NativeValue[],
    newTarget: NativeValue,
  ): Result | typeof NONE => {
    const target = newTarget === undefined ? func : newTarget;
    const message = args.length > 0 ? args[0] : undefined;
    const options = args.length > 1 ? args[1] : undefined;
    if (
      !(target instanceof NObj) ||
      !(
        message === undefined ||
        message === null ||
        typeof message === "string" ||
        typeof message === "number" ||
        typeof message === "boolean"
      )
    ) {
      return NONE;
    }
    const hasCause = options instanceof NObj ? hasOrdinaryProperty(options, "cause") : false;
    const ownCause =
      hasCause === true && options instanceof NObj ? heap().getOwn(options.id, "cause") : undefined;
    if (hasCause === undefined || (hasCause && (ownCause === undefined || !isData(ownCause)))) {
      return NONE;
    }
    const targetClass = heap().getClass(target.id);
    const prototype =
      targetClass === "function" || targetClass === "builtin"
        ? heap().getOwn(target.id, "prototype")
        : undefined;
    if (prototype === undefined || !isData(prototype) || !(prototype.value instanceof NObj)) {
      return NONE;
    }
    const limit = getStackTraceLimit();
    if (limit === NONE) return NONE;
    const callers = heap().getCallersTla();
    const task = getStackTask(callers);
    if (task === NONE) return NONE;
    const empty = registers.constants.empty;
    const id = heap().allocObject(prototype.value, "error", createRecord([["data", empty]]));
    const stack = heap().getSlots(intrinsic("ErrorPrototype").id);
    heap().putOwn(
      id,
      "stack",
      new NDesc(
        ABSENT,
        ABSENT,
        fromTla(getFieldOf(stack, FIELDS.stackGet)),
        fromTla(getFieldOf(stack, FIELDS.stackSet)),
        false,
        true,
      ),
    );
    if (message !== undefined)
      heap().putOwn(id, "message", dataDesc(String(message), true, false, true));
    if (ownCause !== undefined)
      heap().putOwn(id, "cause", dataDesc(ownCause.value, true, false, true));
    const trace = createRecord([
      ["callers", callers],
      ["target", toTla(target)],
      ["limit", limit],
      ["task", task],
      ["realm", heap().realmId],
    ]);
    heap().setSlots(
      id,
      createRecord(
        target.id === func.id
          ? [
              ["data", empty],
              ["trace", trace],
              ["madeBy", getConstructorNaming(target)],
            ]
          : [
              ["data", empty],
              ["trace", trace],
            ],
      ),
    );
    return heap().getRef(id);
  };
  const constructArray = (args: NativeValue[], newTarget: NativeValue): Result | typeof NONE => {
    if (newTarget !== undefined && newTarget !== intrinsic("Array")) return NONE;
    const first = args.length > 0 ? args[0] : undefined;
    if (args.length !== 1 || typeof first !== "number") return createArrayFromList(args);
    const length = first >>> 0;
    if (length !== first) return NONE;
    const made = createArrayFromList([]);
    heap().putOwn(made.id, "length", dataDesc(length, true, false, false));
    return made;
  };
  const reduceArray = (
    method: string,
    target: NativeValue,
    args: NativeValue[],
  ): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    const callback = args.length > 0 ? args[0] : undefined;
    if (length === undefined || !isCallable(callback)) return NONE;
    const object = toObject(target);
    const step = method === "reduce" ? 1 : -1;
    const bound = method === "reduce" ? length : -1;
    let index = method === "reduce" ? 0 : length - 1;
    let accumulator: Result = args.length > 1 ? args[1] : undefined;
    if (args.length < 2) {
      while (index !== bound && !hasIndex(object, String(index))) {
        index += step;
      }
      if (index === bound) return NONE;
      accumulator = checkFetched(getV(object, String(index), target));
      if (accumulator === ABRUPT) return ABRUPT;
      index += step;
    }
    for (; index !== bound; index += step) {
      const key = String(index);
      if (!hasIndex(object, key)) continue;
      const value = checkFetched(getV(object, key, target));
      if (value === ABRUPT) return ABRUPT;
      accumulator = callFunction(callback, undefined, [accumulator, value, index, target]);
      if (accumulator === ABRUPT) return ABRUPT;
    }
    return accumulator;
  };
  const arrayFrom = (
    constructor: NativeValue,
    items: NativeValue,
    mapper: NativeValue,
    thisArg: NativeValue,
  ): Result | typeof NONE => {
    if (mapper !== undefined && !isCallable(mapper)) return NONE;
    if (constructor !== intrinsic("Array") || !(items instanceof NObj)) return NONE;
    const method = getChainData(items, iteratorSymbol);
    if (method === NONE || !isCallable(method)) return NONE;
    const made = createArrayFromList([]);
    const iterator = callFunction(method, items, []);
    if (iterator === ABRUPT) return ABRUPT;
    if (!(iterator instanceof NObj)) return crossing("ThrowTypeError", ["state"], [STATE]);
    const next = get(iterator, "next");
    if (next === ABRUPT) return ABRUPT;
    const record = createRecord([
      ["kind", "js"],
      ["iterator", toTla(iterator)],
      ["next", toTla(next)],
      ["done", false],
    ]);
    const resumable = isResumable(next) ? next : undefined;
    let index = 0;
    for (; ; index++) {
      let value: NativeValue;
      if (resumable !== undefined) {
        const resumed = resumeIterator(resumable, iterator);
        if (resumed === ABRUPT) return ABRUPT;
        if (resumed === NONE) {
          return crossing(
            "ArrayFromIterator",
            ["state", "n", "raw", "n", "n", "raw"],
            [STATE, made, record, mapper, thisArg, getFieldOf(numberToTla(index), FIELDS.value)],
          );
        }
        if (resumed.isDone) break;
        value = resumed.value;
      } else {
        const result = callFunction(next, iterator, []);
        if (result === ABRUPT) return ABRUPT;
        if (!(result instanceof NObj)) {
          return crossing("IteratorResultError", ["state", "n"], [STATE, result]);
        }
        const done = get(result, "done");
        if (done === ABRUPT) return ABRUPT;
        if (toBoolean(done)) break;
        const found = get(result, "value");
        if (found === ABRUPT) return ABRUPT;
        value = found;
      }
      const mapped = mapper === undefined ? value : callFunction(mapper, thisArg, [value, index]);
      const written =
        mapped === ABRUPT ? ABRUPT : createDataPropertyOrThrow(made, String(index), mapped);
      if (written === ABRUPT) {
        return hasNoReturnMethod(record)
          ? ABRUPT
          : crossing("ForInOfClose", ["raw", "raw", "result"], [SYNC_LOOP, record, ABRUPT]);
      }
    }
    const length = heap().getOwn(made.id, "length");
    if (length !== undefined && isData(length) && length.value === index && length.writable) {
      return made;
    }
    return setLength(made, index, made);
  };
  const compareElements = (
    left: NativeValue,
    right: NativeValue,
    comparator: NativeValue,
  ): number | typeof ABRUPT => {
    if (comparator !== undefined) {
      const called = callFunction(comparator, undefined, [left, right]);
      if (called === ABRUPT) return ABRUPT;
      const order =
        typeof called === "number" ? called : crossing("ToNumber", ["state", "n"], [STATE, called]);
      if (order === ABRUPT) return ABRUPT;
      const number = getNumber(order);
      return Number.isNaN(number) ? 0 : number;
    }
    const leftText = toSortString(left);
    if (leftText === ABRUPT) return ABRUPT;
    const rightText = toSortString(right);
    if (rightText === ABRUPT) return ABRUPT;
    return leftText < rightText ? -1 : rightText < leftText ? 1 : 0;
  };
  const toSortString = (value: NativeValue): string | typeof ABRUPT => {
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      return String(value);
    }
    const text = crossing("ToStr", ["state", "n"], [STATE, value]);
    return text === ABRUPT ? ABRUPT : getString(text);
  };
  const isSortedBefore = (
    left: NativeValue,
    right: NativeValue,
    comparator: NativeValue,
  ): boolean | typeof ABRUPT => {
    const order = compareElements(left, right, comparator);
    return order === ABRUPT ? ABRUPT : order < 0;
  };
  const insertionSort = (
    values: NativeValue[],
    comparator: NativeValue,
    low: number,
    start: number,
    high: number,
  ): typeof ABRUPT | undefined => {
    for (let current = start; current < high; current++) {
      const pivot = values[current];
      let left = low;
      let right = current;
      while (left < right) {
        const middle = left + Math.floor((right - left) / 2);
        const isBefore = isSortedBefore(pivot, values[middle], comparator);
        if (isBefore === ABRUPT) return ABRUPT;
        if (isBefore) right = middle;
        else left = middle + 1;
      }
      for (let index = current; index > left; index--) values[index] = values[index - 1];
      values[left] = pivot;
    }
    return undefined;
  };
  const countRun = (values: NativeValue[], comparator: NativeValue): number | typeof ABRUPT => {
    if (values.length === 1) return 1;
    const isDescending = isSortedBefore(values[1], values[0], comparator);
    if (isDescending === ABRUPT) return ABRUPT;
    let end = 2;
    for (; end < values.length; end++) {
      const isBefore = isSortedBefore(values[end], values[end - 1], comparator);
      if (isBefore === ABRUPT) return ABRUPT;
      if (isBefore !== isDescending) break;
    }
    if (isDescending) {
      for (let left = 0, right = end - 1; left < right; left++, right--) {
        const swapped = values[left];
        values[left] = values[right];
        values[right] = swapped;
      }
    }
    return end;
  };
  const sortArray = (target: NativeValue, comparator: NativeValue): Result | typeof NONE => {
    if (comparator !== undefined && !isCallable(comparator)) return NONE;
    const length = getOrdinaryLength(target);
    if (length === undefined || length >= 64) return NONE;
    const object = toObject(target);
    const items: NativeValue[] = [];
    for (let index = 0; index < length; index++) {
      const key = String(index);
      if (!hasIndex(object, key)) continue;
      const value = checkFetched(getV(object, key, target));
      if (value === ABRUPT) return ABRUPT;
      items.push(value);
    }
    const sorted = items.filter((item) => item !== undefined);
    if (sorted.length >= 8) {
      const run = countRun(sorted, comparator);
      if (run === ABRUPT || insertionSort(sorted, comparator, 0, run, sorted.length) === ABRUPT) {
        return ABRUPT;
      }
    } else if (insertionSort(sorted, comparator, 0, 1, sorted.length) === ABRUPT) {
      return ABRUPT;
    }
    for (let index = 0; index < items.length; index++) {
      const value = index < sorted.length ? sorted[index] : undefined;
      if (setOrThrow(object, String(index), value) === ABRUPT) return ABRUPT;
    }
    for (let index = items.length; index < length; index++) {
      if (heap().getOwn(object.id, String(index)) === undefined) continue;
      return crossing(
        "DeleteIndices",
        ["state", "n", "raw", "raw", "raw"],
        [
          STATE,
          object,
          getFieldOf(numberToTla(index), FIELDS.value),
          getFieldOf(numberToTla(length), FIELDS.value),
          1,
        ],
      );
    }
    return object;
  };
  const constructByDefault = (
    func: NObj,
    args: NativeValue[],
    newTarget: NativeValue,
  ): Result | typeof NONE => {
    if (!(newTarget instanceof NObj)) return NONE;
    let made: Result;
    if (getField(heap().getSlots(func.id), FIELDS.ctorKind) === "derived") {
      const parent = heap().getProto(func.id);
      if (!isConstructor(parent)) return NONE;
      made = constructObjectAt(toObject(parent), args, newTarget, emptyTuple());
    } else {
      const prototype = heap().getOwn(newTarget.id, "prototype");
      if (
        heap().getClass(newTarget.id) === "proxy" ||
        prototype === undefined ||
        !isData(prototype) ||
        !(prototype.value instanceof NObj)
      ) {
        return NONE;
      }
      const slots =
        newTarget === func
          ? registers.constants.makeMadeBy([true, getConstructorNaming(func)])
          : registers.constants.makeNone([true]);
      made = heap().getRef(heap().allocObject(prototype.value, "ordinary", slots));
    }
    if (made === ABRUPT) return ABRUPT;
    return initializeInstanceElements(toObject(made), func) === ABRUPT ? ABRUPT : made;
  };
  const builtinOperators = new Map<string, string>();
  if (cachedProgramMeta?.builtinOperators !== undefined) {
    for (let i = 0; i < cachedProgramMeta.builtinOperators.length; i++) {
      builtinOperators.set(
        cachedProgramMeta.builtinOperators[i][0],
        cachedProgramMeta.builtinOperators[i][1],
      );
    }
  } else {
    const dispatch = getTlaDefinition(program, "ProgramCallBuiltin@ProgramCode");
    let cases = dispatch?.kind === "Operator" ? dispatch.body : undefined;
    while (cases?.kind === "If") cases = cases.alternative;
    for (const arm of cases?.kind === "Case" ? cases.arms : []) {
      const name = arm.condition.kind === "Apply" ? arm.condition.args[1] : undefined;
      if (name?.kind === "String" && arm.body.kind === "Apply")
        builtinOperators.set(name.value, arm.body.operator);
    }
    recordProgramFragmentMeta(natives, { builtinOperators: [...builtinOperators] });
  }
  const getFieldFast = (record: Value, field: Field): Value => {
    if (typeof record === "object" && record.kind === "Function") {
      const shape = record.shape;
      if (shape > 0) {
        const slot = field.slots[shape];
        if (slot >= 0) return record.range[slot];
      }
    }
    return getFieldOf(record, field);
  };
  define("ModuleAt", ["state", "raw"], "raw", (_state: unknown, id: Value) => {
    const module = lookup(heap().getField(FIELDS.modules), id);
    if (module === undefined) throw new TlaStepEngineFallback("a module that isn't loaded");
    return module;
  });
  define("ModuleContext", ["raw"], "n", (environment: Value) => {
    const id = getNumber(environment);
    return new NCtx(id, id, registers.constants.noPrivateEnvironment, null, null);
  });
  define("CallerThis", ["state"], "n", () => {
    const callers = heap().getCallers();
    return callers instanceof NFrame ? callers.this : fromTla(getFieldOf(callers, FIELDS.this));
  });
  define("ScriptContext", ["state"], "n", () => {
    const id = getNumber(heap().getField(FIELDS.globalEnv));
    return new NCtx(id, id, registers.constants.noPrivateEnvironment, null, null);
  });
  let hasInitializedActionHelpers = false;
  let hasActionHelpers = true;
  const checkHasActionHelpers = () => {
    if (!hasInitializedActionHelpers) {
      hasInitializedActionHelpers = true;
      const renderedComponents = getTlaDefinition(program, "RenderedComponents@ProgramCode");
      const renderedHooks = getTlaDefinition(program, "RenderedHooks@ProgramCode");
      hasActionHelpers = !(
        renderedComponents?.kind === "Operator" &&
        renderedComponents.params.length === 0 &&
        renderedComponents.body.kind === "SetEnumeration" &&
        renderedComponents.body.elements.length === 0 &&
        renderedHooks?.kind === "Operator" &&
        renderedHooks.params.length === 0 &&
        renderedHooks.body.kind === "SetEnumeration" &&
        renderedHooks.body.elements.length === 0
      );
    }
    return hasActionHelpers;
  };
  define("CreateArrayFromList", ["state", "n"], "result", (_state: unknown, values: NativeValue) =>
    createArrayFromList(toList(values)),
  );
  define("NewRecord", ["state", "n"], "record", (_state: unknown, pairs: NativeValue) => {
    const entries = toList(pairs);
    const id = heap().allocObject(
      intrinsic("ObjectPrototype"),
      "ordinary",
      registers.constants.makeNone([true]),
    );
    for (let index = 0; index < entries.length; index++) {
      const entry = toList(entries[index]);
      heap().putOwn(id, getPropertyKey(entry[0]), dataDesc(entry[1], true, true, true));
    }
    return new NRecord({ v: heap().getRef(id) });
  });
  const getModelPort = (name: string) => {
    const port = ports.get(name);
    if (port === undefined) throw new TlaStepEngineFallback(`a model call without ${name}`);
    return port;
  };
  const readModelBinding = (name: string): Result => {
    const context = getFragment(natives, "ModelContext@ProgramCode");
    if (context === null) throw new TlaStepEngineFallback("a model context that doesn't compile");
    const reference = getModelPort("ResolveBinding").run(
      STATE,
      toNative(runFragment(context, [])),
      name,
      true,
    );
    return reference === ABRUPT ? ABRUPT : getValue(toNative(reference));
  };
  define("BindingValue", ["state", "raw"], "result", (_state: unknown, name: Value) =>
    readModelBinding(unitsToString(name)),
  );
  const hasRethrow = getTlaDefinition(program, "ModelRethrow@ProgramCode") !== undefined;
  const rethrowModel = (): Slot => {
    const rethrow = getFragment(natives, "ModelRethrow@ProgramCode");
    if (rethrow === null) throw new TlaStepEngineFallback("ModelRethrow that doesn't compile");
    return runFragment(rethrow, []);
  };
  const settleModel = (result: Slot): Slot => {
    const promise =
      result instanceof NObj && heap().getClass(result.id) === "promise" ? result : undefined;
    if (promise !== undefined) {
      const slots = heap().getSlots(promise.id);
      if (getFieldOf(slots, FIELDS.isHandled) !== true) {
        heap().setSlots(
          promise.id,
          updateFunction(slots, ["isHandled"], 0, () => true),
        );
      }
    }
    const settle = getFragment(natives, "SettleJobs@ProgramCode");
    if (settle === null) throw new TlaStepEngineFallback("SettleJobs that doesn't compile");
    const thrown = result === ABRUPT ? heap().completion : undefined;
    const settled = runFragment(settle, []);
    const rethrown = settled === ABRUPT || !hasRethrow ? settled : rethrowModel();
    if (!isEmptyModel(heap().getField(FIELDS.exitCode))) {
      throw new TlaStepEngineFallback("a checked call that exits");
    }
    if (rethrown === ABRUPT) return ABRUPT;
    if (thrown !== undefined) return abrupt(thrown);
    if (promise === undefined) return result;
    const slots = heap().getSlots(promise.id);
    return getFieldOf(slots, FIELDS.state) === "rejected"
      ? abrupt(
          new NCompletion(
            "throw",
            fromTla(getFieldOf(slots, FIELDS.result)),
            registers.constants.empty,
          ),
        )
      : result;
  };
  define("SettleModel", ["result"], "result", settleModel);
  define(
    "ModelCall",
    ["state", "raw", "n"],
    "result",
    (_state: unknown, name: Value, args: NativeValue) => {
      const text = unitsToString(name);
      if (text.startsWith("module.exports.")) {
        throw new TlaStepEngineFallback("a model call of module.exports");
      }
      const func = readModelBinding(text);
      const helper = checkHasActionHelpers()
        ? callTla(program, "ActionHelper@ProgramCode", [name])
        : registers.constants.emptyTuple;
      const isPlainCall = getList(helper).length === 0;
      const target =
        func === ABRUPT || isPlainCall ? func : readModelBinding(unitsToString(helper));
      const result =
        target === ABRUPT
          ? ABRUPT
          : getModelPort("Call").run(
              STATE,
              target,
              undefined,
              isPlainCall ? toList(args) : [toNative(func), ...toList(args)],
            );
      return settleModel(result);
    },
  );
  define(
    "PathCall",
    ["state", "raw", "raw", "n"],
    "result",
    (_state: unknown, path: Value, isNew: Value, args: NativeValue) => {
      const names = getList(path);
      let value = readModelBinding(unitsToString(names[0]));
      let thisValue: NativeValue = undefined;
      for (let index = 1; index < names.length && value !== ABRUPT; index++) {
        if (!(value instanceof NObj)) {
          throw new TlaStepEngineFallback("a constructor read from a value that isn't an object");
        }
        thisValue = value;
        value = get(value, unitsToString(names[index]));
      }
      if (value === ABRUPT) return ABRUPT;
      if (!isCallable(value) || (isNew !== false && !isConstructor(value))) {
        throw new TlaStepEngineFallback("a path call of no function or of no constructor");
      }
      return settleModel(
        isNew === false
          ? getModelPort("Call").run(STATE, value, thisValue, toList(args))
          : constructObjectAt(toObject(value), toList(args), value, emptyTuple()),
      );
    },
  );
  define("Completed", ["result"], "result", (result: Result) => {
    if (result === ABRUPT && heap().completion.type === "throw") {
      throw new TlaStepEngineFallback("a model call that throws");
    }
    return result;
  });

  const RM_FIELDS = {
    requests: createField("requests"),
    phases: createField("phases"),
    imports: createField("imports"),
    exports: createField("exports"),
    hasTopLevelAwait: createField("hasTopLevelAwait"),
    targets: createField("targets"),
    specifier: createField("specifier"),
    attributes: createField("attributes"),
    request: createField("request"),
    phase: createField("phase"),
    form: createField("form"),
    exportName: createField("exportName"),
    localName: createField("localName"),
    importName: createField("importName"),
    isNamespace: createField("isNamespace"),
    isDeferred: createField("isDeferred"),
    isSource: createField("isSource"),
    resolve: createField("resolve"),
    reject: createField("reject"),
    state: createField("state"),
    namespace: createField("namespace"),
    moduleIds: createField("moduleIds"),
    fulfillReactions: createField("fulfillReactions"),
    isHandled: createField("isHandled"),
    promise: createField("promise"),
    rejectReactions: createField("rejectReactions"),
    result: createField("result"),
    typeChecks: createField("typeChecks"),
    reaction: createField("reaction"),
    argument: createField("argument"),
    handler: createField("handler"),
    capability: createField("capability"),
    thenMethod: createField("then"),
    thenable: createField("thenable"),
    callback: createField("callback"),
    owner: createField("owner"),
  };
  const RM_SHAPES = {
    cellSlots: createShape(["reject", "resolve"]),
    promiseCellSlots: createShape(["promise"]),
    promiseSlots: createShape([
      "fulfillReactions",
      "isHandled",
      "rejectReactions",
      "result",
      "state",
    ]),
    capability: createShape(["promise", "reject", "resolve"]),
    reaction: createShape(["capability", "contextFrame", "handler", "type"]),
    reactionJob: createShape(["argument", "kind", "reaction"]),
    thenableJob: createShape(["contextFrame", "kind", "promise", "then", "thenable"]),
    reactionTask: createShape(["kind", "promise"]),
    otherTask: createShape(["kind"]),
    asyncOwner: createShape(["capability", "f", "kind", "this"]),
    awaited: createShape(["frames", "owner"]),
    localExport: createShape(["exportName", "localName"]),
    indirectExport: createShape([
      "exportName",
      "importName",
      "isDeferred",
      "isNamespace",
      "isSource",
      "request",
    ]),
    starExport: createShape(["request"]),
    namespaceSlots: createShape(["deferred", "exports", "module"]),
    importTarget: createShape(["module", "name", "type"]),
    moduleRecord: createShape([
      "asyncOrder",
      "asyncParents",
      "capability",
      "cycleRoot",
      "deferredNamespace",
      "dfsAncestorIndex",
      "env",
      "error",
      "hasTLA",
      "imports",
      "indirectExports",
      "kind",
      "loaded",
      "localExports",
      "meta",
      "moduleSource",
      "namespace",
      "node",
      "pendingAsync",
      "phases",
      "requests",
      "starExports",
      "status",
      "value",
    ]),
  };
  const PROMISE_CAPABILITY_EXECUTOR_ID = createTuple(["Promise", "capabilityExecutor"]);
  const PROMISE_RESOLVE_FN_ID = createTuple(["Promise", "resolveFunction"]);
  const PROMISE_REJECT_FN_ID = createTuple(["Promise", "rejectFunction"]);
  const AWAIT_FULFILLED_ID = createTuple(["Await", "fulfilled"]);
  const AWAIT_REJECTED_ID = createTuple(["Await", "rejected"]);
  const createResolvingFunctions = (promise: Value) => {
    const resolveCellId = heap().allocObject(null, "cell", RM_SHAPES.promiseCellSlots([promise]));
    const cell = toTla(heap().getRef(resolveCellId));
    const resolve = createBuiltinObject(PROMISE_RESOLVE_FN_ID, 1, "", false, cell);
    const reject = createBuiltinObject(PROMISE_REJECT_FN_ID, 1, "", false, cell);
    return { resolveCellId, resolve, reject };
  };
  const createPromise = (prototype: NObj) => {
    const undefinedValue = registers.constants.undefinedValue;
    const promise = heap().getRef(
      heap().allocObject(
        prototype,
        "promise",
        RM_SHAPES.promiseSlots([
          registers.constants.emptyTuple,
          false,
          registers.constants.emptyTuple,
          undefinedValue,
          "pending",
        ]),
      ),
    );
    return { promise, ...createResolvingFunctions(toTla(promise)) };
  };
  const newPromiseCapability = (prototype: NObj) => {
    const undefinedValue = registers.constants.undefinedValue;
    const cellId = heap().allocObject(
      null,
      "cell",
      RM_SHAPES.cellSlots([undefinedValue, undefinedValue]),
    );
    createBuiltinObject(PROMISE_CAPABILITY_EXECUTOR_ID, 2, "", false, toTla(heap().getRef(cellId)));
    const made = createPromise(prototype);
    const resolve = toTla(made.resolve);
    const reject = toTla(made.reject);
    heap().setSlots(cellId, RM_SHAPES.cellSlots([reject, resolve]));
    return {
      promise: made.promise,
      resolveCellId: made.resolveCellId,
      record: RM_SHAPES.capability([toTla(made.promise), reject, resolve]),
    };
  };
  const appendJobs = (jobs: Value[]) => {
    if (jobs.length === 0) return;
    heap().setField("jobs", createTuple([...getList(heap().getField(FIELDS.jobs)), ...jobs]));
  };
  const constructPromise = (executor: NativeValue, newTarget: NativeValue) => {
    const prototype = getConstructedPrototype(newTarget);
    if (prototype === undefined || !isCallable(executor)) return NONE;
    const made = createPromise(prototype);
    if (callFunction(executor, undefined, [made.resolve, made.reject]) !== ABRUPT) {
      return made.promise;
    }
    return callFunction(made.reject, undefined, [heap().completion.value]) === ABRUPT
      ? ABRUPT
      : made.promise;
  };
  const settlePromise = (func: NObj, method: string, value: NativeValue) => {
    const cell = fromTla(getFieldOf(heap().getSlots(func.id), FIELDS.data));
    if (!(cell instanceof NObj)) return NONE;
    const target = getFieldOf(heap().getSlots(cell.id), RM_FIELDS.promise);
    if (isEmptyModel(target)) return undefined;
    const promise = fromTla(target);
    if (!(promise instanceof NObj) || value === promise) return NONE;
    const slots = heap().getSlots(promise.id);
    if (getField(slots, RM_FIELDS.typeChecks) !== undefined) return NONE;
    const isFulfilled = method === "resolveFunction";
    if (isFulfilled && value instanceof NObj) {
      const then = getChainData(value, "then");
      if (then === NONE) return NONE;
      if (isCallable(then)) {
        heap().setSlots(cell.id, RM_SHAPES.promiseCellSlots([registers.constants.empty]));
        appendJobs([
          RM_SHAPES.thenableJob([
            heap().getField(FIELDS.contextFrame),
            "thenable",
            target,
            toTla(then),
            toTla(value),
          ]),
        ]);
        return undefined;
      }
    }
    const argument = toTla(value);
    const reactions = getList(
      getFieldOf(slots, isFulfilled ? RM_FIELDS.fulfillReactions : RM_FIELDS.rejectReactions),
    );
    heap().setSlots(cell.id, RM_SHAPES.promiseCellSlots([registers.constants.empty]));
    heap().setSlots(
      promise.id,
      RM_SHAPES.promiseSlots([
        registers.constants.emptyTuple,
        getFieldOf(slots, RM_FIELDS.isHandled),
        registers.constants.emptyTuple,
        argument,
        isFulfilled ? "fulfilled" : "rejected",
      ]),
    );
    appendJobs(
      reactions.map((reaction) => RM_SHAPES.reactionJob([argument, "reaction", reaction])),
    );
    return undefined;
  };
  const getSpeciesPromisePrototype = (target: NObj) => {
    const constructor = intrinsic("Promise");
    if (getChainData(target, "constructor") !== constructor) return undefined;
    if (getField(heap().getSlots(constructor.id), FIELDS.realm) !== heap().realmId) {
      return undefined;
    }
    const species = heap().getOwn(constructor.id, speciesSymbol);
    return isBuiltinGetter(species, PROMISE_SPECIES)
      ? getConstructedPrototype(constructor)
      : undefined;
  };
  const addPromiseReactions = (
    target: NativeValue,
    onFulfilled: NativeValue,
    onRejected: NativeValue,
  ) => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== "promise") return NONE;
    if (getField(heap().getSlots(target.id), RM_FIELDS.typeChecks) !== undefined) return NONE;
    const prototype = getSpeciesPromisePrototype(target);
    if (prototype === undefined) return NONE;
    const capability = newPromiseCapability(prototype);
    appendReactions(target, onFulfilled, onRejected, capability.record);
    return capability.promise;
  };
  const appendReactions = (
    target: NObj,
    onFulfilled: NativeValue,
    onRejected: NativeValue,
    capability: Value,
  ) => {
    const slots = heap().getSlots(target.id);
    const state = getFieldOf(slots, RM_FIELDS.state);
    const result = getFieldOf(slots, RM_FIELDS.result);
    const fulfillReactions = getFieldOf(slots, RM_FIELDS.fulfillReactions);
    const rejectReactions = getFieldOf(slots, RM_FIELDS.rejectReactions);
    const createReaction = (type: string, handler: NativeValue) =>
      RM_SHAPES.reaction([
        capability,
        heap().getField(FIELDS.contextFrame),
        isCallable(handler) ? toTla(handler) : registers.constants.empty,
        type,
      ]);
    const isPending = state === "pending";
    heap().setSlots(
      target.id,
      RM_SHAPES.promiseSlots([
        isPending
          ? createTuple([...getList(fulfillReactions), createReaction("fulfill", onFulfilled)])
          : fulfillReactions,
        true,
        isPending
          ? createTuple([...getList(rejectReactions), createReaction("reject", onRejected)])
          : rejectReactions,
        result,
        state,
      ]),
    );
    if (!isPending) {
      const reaction =
        state === "fulfilled"
          ? createReaction("fulfill", onFulfilled)
          : createReaction("reject", onRejected);
      appendJobs([RM_SHAPES.reactionJob([result, "reaction", reaction])]);
    }
  };
  const getPromisePrototype = () => {
    const prototype = getConstructedPrototype(intrinsic("Promise"));
    if (prototype === undefined) throw new TlaStepEngineFallback("a Promise without a prototype");
    return prototype;
  };
  const resolvePromise = (value: NativeValue): Result => {
    if (value instanceof NObj && heap().getClass(value.id) === "promise") {
      const constructor = get(value, "constructor");
      if (constructor === ABRUPT) return ABRUPT;
      if (constructor === intrinsic("Promise")) return value;
    }
    const made = newPromiseCapability(getPromisePrototype());
    const resolve = fromTla(getFieldOf(made.record, RM_FIELDS.resolve));
    return callFunction(resolve, undefined, [value]) === ABRUPT ? ABRUPT : made.promise;
  };
  const runJob = (job: Value): Result => {
    const kind = getFieldOf(job, FIELDS.kind);
    if (kind === "microtask") {
      heap().setField("task", RM_SHAPES.otherTask(["microtask"]));
      return callFunction(fromTla(getFieldOf(job, RM_FIELDS.callback)), undefined, []);
    }
    if (kind === "thenable") {
      const made = createResolvingFunctions(getFieldOf(job, RM_FIELDS.promise));
      heap().setField("task", RM_SHAPES.otherTask(["thenable"]));
      const result = callFunction(
        fromTla(getFieldOf(job, RM_FIELDS.thenMethod)),
        fromTla(getFieldOf(job, RM_FIELDS.thenable)),
        [made.resolve, made.reject],
      );
      return result === ABRUPT
        ? callFunction(made.reject, undefined, [heap().completion.value])
        : result;
    }
    const reaction = getFieldOf(job, RM_FIELDS.reaction);
    const capability = getFieldOf(reaction, RM_FIELDS.capability);
    const handler = getFieldOf(reaction, RM_FIELDS.handler);
    const argument = fromTla(getFieldOf(job, RM_FIELDS.argument));
    const isBare = isEmptyModel(capability);
    if (!isEmptyModel(handler)) {
      heap().setField(
        "task",
        RM_SHAPES.reactionTask([
          "reaction",
          isBare ? registers.constants.empty : getFieldOf(capability, RM_FIELDS.promise),
        ]),
      );
    }
    const result = isEmptyModel(handler)
      ? argument
      : callFunction(fromTla(handler), undefined, [argument]);
    if (isBare) return undefined;
    const isRejected =
      result === ABRUPT ||
      (isEmptyModel(handler) && getFieldOf(reaction, FIELDS.type) !== "fulfill");
    return callFunction(
      fromTla(getFieldOf(capability, isRejected ? RM_FIELDS.reject : RM_FIELDS.resolve)),
      undefined,
      [result === ABRUPT ? heap().completion.value : result],
    );
  };
  const asyncFunctionStep = (owner: Value, stepped: Result) => {
    let result = stepped;
    while (result === ABRUPT && isSuspended()) {
      const frames = heap().suspendedFrames;
      const awaited = resolvePromise(heap().completion.value);
      if (awaited !== ABRUPT) {
        awaitPromise(owner, frames, toObject(awaited));
        return;
      }
      const steps = suspendingCode.getFrameSteps(frames);
      if (steps === undefined) {
        throw new TlaStepEngineFallback("a rejected await whose frames don't compile");
      }
      result = resumeFrames(frames, steps, ABRUPT);
    }
    const completion = heap().completion;
    const capability = getFieldOf(owner, RM_FIELDS.capability);
    const isRejected = result === ABRUPT && completion.type !== "return";
    callFunction(
      fromTla(getFieldOf(capability, isRejected ? RM_FIELDS.reject : RM_FIELDS.resolve)),
      undefined,
      [result === ABRUPT ? completion.value : undefined],
    );
  };
  const awaitPromise = (owner: Value, frames: Value[], promise: NObj) => {
    if (getField(heap().getSlots(promise.id), RM_FIELDS.typeChecks) !== undefined) {
      throw new TlaStepEngineFallback("an await of a promise whose type is checked");
    }
    const data = RM_SHAPES.awaited([createTuple(frames), owner]);
    const onFulfilled = createBuiltinObject(AWAIT_FULFILLED_ID, 1, "", false, data);
    const onRejected = createBuiltinObject(AWAIT_REJECTED_ID, 1, "", false, data);
    appendReactions(promise, onFulfilled, onRejected, registers.constants.empty);
  };
  const getAwaitResumption = (func: NativeValue) => {
    const data = getFieldOf(heap().getSlots(toObject(func).id), FIELDS.data);
    const owner = getFieldOf(data, RM_FIELDS.owner);
    if (getFieldOf(owner, FIELDS.kind) !== "async") return undefined;
    const frames = getList(getFieldOf(data, FIELDS.frames));
    const steps = suspendingCode.getFrameSteps(frames);
    return steps === undefined
      ? undefined
      : (method: string, args: NativeValue[]) => {
          const argument = args.length > 0 ? args[0] : undefined;
          const result =
            method === "fulfilled"
              ? argument
              : abrupt(new NCompletion("throw", argument, registers.constants.empty));
          asyncFunctionStep(owner, resumeFrames(frames, steps, result));
          return undefined;
        };
  };
  natives.getAwaitResumption = getAwaitResumption;
  natives.getSuspendingLoop = suspendingCode.getSuspendingLoop;
  define(
    "NewPromiseCapability",
    ["state", "n"],
    "result",
    (_state: unknown, constructor: NativeValue) =>
      constructor === intrinsic("Promise")
        ? fromTla(newPromiseCapability(getPromisePrototype()).record)
        : crossing("NewPromiseCapability", ["state", "n"], [STATE, constructor]),
  );
  define("AsyncFunctionStep", ["raw", "result"], "result", (owner: Value, result: Result) => {
    asyncFunctionStep(owner, result);
    return undefined;
  });
  const runAwaitBuiltin = (method: string, func: NObj, args: NativeValue[]) => {
    const resume = getAwaitResumption(func);
    return resume === undefined ? NONE : resume(method, args);
  };
  natives.getAsyncCode = (key) => {
    const body = suspendingCode.getAsyncBody(key);
    if (body === null) return null;
    return {
      rep: "result",
      slotCount: body.slotCount,
      arity: 4,
      isCrossing: true,
      refs: body.refs,
      run: (helpers, refs, _state, func, context, args) => {
        const made = newPromiseCapability(getPromisePrototype());
        const caller = heap().getCallers();
        const owner = RM_SHAPES.asyncOwner([
          made.record,
          toTla(toNative(func)),
          "async",
          caller instanceof NFrame ? toTla(toNative(caller.this)) : getFieldOf(caller, FIELDS.this),
        ]);
        asyncFunctionStep(owner, toResult(body.run(helpers, refs, STATE, func, context, args)));
        return abrupt(new NCompletion("return", made.promise, registers.constants.empty));
      },
    };
  };
  const runPromiseBuiltin = (
    method: string,
    func: NObj,
    thisValue: NativeValue,
    args: NativeValue[],
    newTarget: NativeValue,
  ): Result | typeof NONE => {
    const first = args.length > 0 ? args[0] : undefined;
    switch (method) {
      case "constructor":
        return constructPromise(first, newTarget);
      case "resolveFunction":
      case "rejectFunction":
        return settlePromise(func, method, first);
      case "then":
        return addPromiseReactions(thisValue, first, args.length > 1 ? args[1] : undefined);
      case "resolve":
        return thisValue === intrinsic("Promise") ? resolvePromise(first) : NONE;
      case "catch": {
        if (!(thisValue instanceof NObj)) return NONE;
        const then = get(thisValue, "then");
        return then === ABRUPT ? ABRUPT : callFunction(then, thisValue, [undefined, first]);
      }
      default:
        return NONE;
    }
  };

  define("RunModuleNode", ["state", "raw"], "result", (_state: unknown, rootNode: Value) => {
    const h = heap();
    const constants = registers.constants;
    const empty = constants.empty;
    const emptySeq = constants.emptyTuple;
    const undefinedVal = constants.undefinedValue;
    const existingModules = getList(h.getField(FIELDS.modules));
    if (existingModules.length > 0) {
      throw new TlaStepEngineFallback("RunModuleNode with pre-loaded modules");
    }
    if (getField(rootNode, FIELDS.kind) !== "module") {
      throw new TlaStepEngineFallback("RunModuleNode of non-source module");
    }
    const entryState = h.materialize();

    interface ModEntry {
      m: number;
      node: Value;
      fileId: number;
      requests: Value[];
      phases: Value[];
      imports: Value[];
      localExports: Value;
      indirectExports: Value;
      starExports: Value;
      localExportMap: Map<string, Value>;
      indirectExportMap: Map<
        string,
        {
          request: Value;
          isNamespace: boolean;
          isDeferred: boolean;
          isSource: boolean;
          importName: Value;
          importNameKey: string;
        }
      >;
      starRequests: Value[];
      loaded: Value;
      loadedByReqKey: Map<string, number>;
      status: string;
      env: number;
      cycleRoot: number;
      namespace: Value;
      capability: Value;
      dfsAncestorIndex: number;
      dirty: boolean;
    }

    const mods: ModEntry[] = [];
    const tlaModules: Value[] = [];
    const fileToMod = new Map<number, number>();
    let moduleIds = h.getField(RM_FIELDS.moduleIds);
    const realmId = h.realmId;

    const getRequestKey = (req: Value): string => {
      const spec = unitsToString(getFieldOf(req, RM_FIELDS.specifier));
      const attrs = getFieldOf(req, RM_FIELDS.attributes);
      if (!isFunctionValue(attrs) || (Array.isArray(attrs.domain) && attrs.domain.length === 0)) {
        return spec;
      }
      throw new TlaStepEngineFallback("module request with import attributes");
    };

    const buildTlaMod = (mod: ModEntry): Value => {
      if (mod.node === empty) {
        return updateFunction(tlaModules[mod.m - 1], ["namespace"], 0, () => mod.namespace);
      }
      return RM_SHAPES.moduleRecord([
        0,
        emptySeq,
        mod.capability,
        mod.cycleRoot,
        empty,
        mod.dfsAncestorIndex,
        mod.env,
        empty,
        false,
        getFieldOf(mod.node, RM_FIELDS.imports),
        mod.indirectExports,
        "source",
        mod.loaded,
        mod.localExports,
        empty,
        empty,
        mod.namespace,
        mod.node,
        0,
        getFieldOf(mod.node, RM_FIELDS.phases),
        getFieldOf(mod.node, RM_FIELDS.requests),
        mod.starExports,
        mod.status,
        undefinedVal,
      ]);
    };

    const flushModules = (): Value => {
      for (let i = 0; i < mods.length; i++) {
        if (mods[i].dirty) {
          tlaModules[i] = buildTlaMod(mods[i]);
          mods[i].dirty = false;
        }
      }
      const tuple = createTuple(tlaModules);
      h.setField("modules", tuple);
      return tuple;
    };

    const syncModulesAfterBody = (flushed: Value) => {
      const current = h.getField(FIELDS.modules);
      if (current === flushed) return;
      const list = getList(current);
      if (list.length !== mods.length) {
        throw new TlaStepEngineFallback("module body loaded additional modules");
      }
      for (let i = 0; i < list.length; i++) {
        if (list[i] !== tlaModules[i]) {
          tlaModules[i] = list[i];
          const ns = getFieldOf(list[i], RM_FIELDS.namespace);
          mods[i].namespace = ns;
          const meta = getField(list[i], createField("meta"));
          if (meta !== undefined && !isEmptyModel(meta)) {
            throw new TlaStepEngineFallback("module body initialized import.meta");
          }
        }
      }
    };

    const loadModuleNode = (node: Value): number => {
      if (getField(node, FIELDS.kind) !== "module") {
        throw new TlaStepEngineFallback("RunModuleNode imported non-source module");
      }
      if (getFieldOf(node, RM_FIELDS.hasTopLevelAwait) === true) {
        throw new TlaStepEngineFallback("RunModuleNode with top-level await");
      }
      const fileVal = getFieldOf(node, FIELDS.file);
      const fileId = getNumber(fileVal);
      const existing = fileToMod.get(fileId);
      if (existing !== undefined) return existing;

      const imports = getList(getFieldOf(node, RM_FIELDS.imports));
      const exportsList = getList(getFieldOf(node, RM_FIELDS.exports));
      const importByLocal = new Map<string, Value>();
      for (let i = 0; i < imports.length; i++) {
        const imp = imports[i];
        const lk = unitsToString(getFieldOf(imp, RM_FIELDS.localName));
        if (!importByLocal.has(lk)) importByLocal.set(lk, imp);
      }

      const localExportsArr: Value[] = [];
      const indirectExportsArr: Value[] = [];
      const starExportsArr: Value[] = [];
      const localExportMap = new Map<string, Value>();
      const indirectExportMap = new Map<
        string,
        {
          request: Value;
          isNamespace: boolean;
          isDeferred: boolean;
          isSource: boolean;
          importName: Value;
          importNameKey: string;
        }
      >();
      const starRequests: Value[] = [];

      for (let i = 0; i < exportsList.length; i++) {
        const e = exportsList[i];
        const form = getString(getFieldOf(e, RM_FIELDS.form));
        if (form === "local") {
          const localName = getFieldOf(e, RM_FIELDS.localName);
          const localKey = unitsToString(localName);
          const exportName = getFieldOf(e, RM_FIELDS.exportName);
          const exportKey = unitsToString(exportName);
          const imp = importByLocal.get(localKey);
          if (imp === undefined) {
            localExportsArr.push(RM_SHAPES.localExport([exportName, localName]));
            if (!localExportMap.has(exportKey)) localExportMap.set(exportKey, localName);
          } else {
            const req = getFieldOf(imp, RM_FIELDS.request);
            const isNs = getFieldOf(imp, RM_FIELDS.isNamespace) === true;
            const isDef = isNs && getField(imp, RM_FIELDS.isDeferred) === true;
            const isSrc = getFieldOf(imp, RM_FIELDS.isSource) === true;
            const impName = getFieldOf(imp, RM_FIELDS.importName);
            indirectExportsArr.push(
              RM_SHAPES.indirectExport([exportName, impName, isDef, isNs, isSrc, req]),
            );
            if (!indirectExportMap.has(exportKey)) {
              indirectExportMap.set(exportKey, {
                request: req,
                isNamespace: isNs,
                isDeferred: isDef,
                isSource: isSrc,
                importName: impName,
                importNameKey: isNs || isSrc ? "" : unitsToString(impName),
              });
            }
          }
        } else if (form === "name" || form === "namespace") {
          const exportName = getFieldOf(e, RM_FIELDS.exportName);
          const exportKey = unitsToString(exportName);
          const req = getFieldOf(e, RM_FIELDS.request);
          const isNs = form === "namespace";
          const impName = getFieldOf(e, RM_FIELDS.importName);
          indirectExportsArr.push(
            RM_SHAPES.indirectExport([exportName, impName, false, isNs, false, req]),
          );
          if (!indirectExportMap.has(exportKey)) {
            indirectExportMap.set(exportKey, {
              request: req,
              isNamespace: isNs,
              isDeferred: false,
              isSource: false,
              importName: impName,
              importNameKey: isNs ? "" : unitsToString(impName),
            });
          }
        } else if (form === "star") {
          const req = getFieldOf(e, RM_FIELDS.request);
          starExportsArr.push(RM_SHAPES.starExport([req]));
          starRequests.push(req);
        } else {
          throw new TlaStepEngineFallback(`unknown export form ${form}`);
        }
      }

      const m = mods.length + 1;
      const entry: ModEntry = {
        m,
        node,
        fileId,
        requests: getList(getFieldOf(node, RM_FIELDS.requests)),
        phases: getList(getFieldOf(node, RM_FIELDS.phases)),
        imports,
        localExports: createTuple(localExportsArr),
        indirectExports: createTuple(indirectExportsArr),
        starExports: createTuple(starExportsArr),
        localExportMap,
        indirectExportMap,
        starRequests,
        loaded: emptySeq,
        loadedByReqKey: new Map(),
        status: "new",
        env: 0,
        cycleRoot: 0,
        namespace: empty,
        capability: empty,
        dfsAncestorIndex: 0,
        dirty: true,
      };
      mods.push(entry);
      tlaModules.push(empty);
      fileToMod.set(fileId, m);
      const idKey = createTuple([realmId, fileVal]);
      moduleIds = combineFunctions(createFunction([[idKey, m]]), getFunction(moduleIds));
      return m;
    };

    const fulfillCapabilityWithUndefined = (cap: { promise: NObj; resolveCellId: number }) => {
      const pSlots = h.getSlots(cap.promise.id);
      const reactions = getList(getFieldOf(pSlots, RM_FIELDS.fulfillReactions));
      if (reactions.length > 0) {
        throw new TlaStepEngineFallback("promise capability has fulfill reactions");
      }
      const isHandled = getFieldOf(pSlots, RM_FIELDS.isHandled);
      h.setSlots(cap.resolveCellId, RM_SHAPES.promiseCellSlots([empty]));
      h.setSlots(
        cap.promise.id,
        RM_SHAPES.promiseSlots([emptySeq, isHandled, emptySeq, undefinedVal, "fulfilled"]),
      );
    };

    // Phase 1: LoadModuleNode + LoadRequestedModules
    const rootM = loadModuleNode(rootNode);
    const loadCap = newPromiseCapability(getPromisePrototype());
    const visitedLoad = new Set<number>();
    const visitedLoadOrder: number[] = [];

    const innerLoad = (m: number) => {
      const mod = mods[m - 1];
      if (mod.status !== "new" || visitedLoad.has(m)) return;
      visitedLoad.add(m);
      visitedLoadOrder.push(m);
      const targets = getFieldOf(mod.node, RM_FIELDS.targets);
      for (let i = 0; i < mod.requests.length; i++) {
        const req = mod.requests[i];
        const reqKey = getRequestKey(req);
        let targetM = mod.loadedByReqKey.get(reqKey);
        if (targetM === undefined) {
          const specVal = getFieldOf(req, RM_FIELDS.specifier);
          const targetFileId = lookup(targets, specVal);
          if (targetFileId === undefined) {
            throw new TlaStepEngineFallback("unresolved module specifier");
          }
          const targetNode =
            getModuleNodeFast(targetFileId) ?? callTla(program, moduleNodeKey, [targetFileId]);
          targetM = loadModuleNode(targetNode);
          mod.loadedByReqKey.set(reqKey, targetM);
          mod.loaded = combineFunctions(createFunction([[req, targetM]]), getFunction(mod.loaded));
          mod.dirty = true;
        }
        innerLoad(targetM);
      }
    };

    const restoreLoadedMeta = (
      metas: readonly RunModuleLoadedModMeta[],
      snapState: FunctionValue,
    ) => {
      const snapModsList = getList(getFieldOf(snapState, FIELDS.modules));
      for (let i = 0; i < metas.length; i++) {
        const meta = metas[i];
        const entry: ModEntry = {
          m: meta.m,
          node: empty,
          fileId: meta.fileId,
          requests: [],
          phases: [],
          imports: [],
          localExports: meta.localExports,
          indirectExports: meta.indirectExports,
          starExports: meta.starExports,
          localExportMap: new Map(meta.localExportMap),
          indirectExportMap: new Map(meta.indirectExportMap),
          starRequests: meta.starRequests.slice(),
          loaded: emptySeq,
          loadedByReqKey: new Map(meta.loadedByReqKey),
          status: meta.status,
          env: meta.env,
          cycleRoot: meta.cycleRoot,
          namespace: meta.namespace,
          capability: empty,
          dfsAncestorIndex: meta.dfsAncestorIndex,
          dirty: false,
        };
        mods.push(entry);
        tlaModules.push(snapModsList[meta.m - 1] ?? empty);
        fileToMod.set(meta.fileId, meta.m);
      }
    };

    // Inspect prefix & root targets BEFORE loading 66-75 library modules so cache hits skip innerLoad completely!
    let rmPrefixKey: string | undefined;
    let isFullPrefix = false;
    {
      const envDefs = program.context.environment.definitions as Map<string, unknown> & {
        forEachOwnAndLayers?: (
          visitDef: (def: unknown) => void,
          visitLayer: (defs: readonly unknown[], deleted: ReadonlySet<string> | undefined) => void,
        ) => void;
      };
      if (envDefs.forEachOwnAndLayers !== undefined) {
        envDefs.forEachOwnAndLayers(
          () => {},
          (layerDefs) => {
            if (rmPrefixKey !== undefined) return;
            const meta = getLazyDefinitionList(layerDefs as never);
            const stored = meta?.lazyBodies.stored;
            const pk = stored?.prefixKey;
            if (pk !== undefined && stored !== undefined) {
              rmPrefixKey = pk;
              const prefDefs = stored.prefixTreeCount ?? 0;
              isFullPrefix = prefDefs > 100;
            }
          },
        );
      }
    }

    const rootMod0 = mods[0];
    let allRootPhasesEval = true;
    const rootTargetsVal = getFieldOf(rootMod0.node, RM_FIELDS.targets);
    const rootTargetFileIds: number[] = [];
    let rootTargetsOk = true;
    for (let i = 0; i < rootMod0.requests.length; i++) {
      const req = rootMod0.requests[i];
      getRequestKey(req);
      const tf = lookup(rootTargetsVal, getFieldOf(req, RM_FIELDS.specifier));
      if (typeof tf !== "number") {
        rootTargetsOk = false;
        break;
      }
      rootTargetFileIds.push(tf);
    }
    const rootPhaseTargetFileIds: number[] = [];
    for (let i = 0; i < rootMod0.phases.length; i++) {
      const p = rootMod0.phases[i];
      if (getString(getFieldOf(p, RM_FIELDS.phase)) !== "evaluation") {
        allRootPhasesEval = false;
        break;
      }
      const pReq = getFieldOf(p, RM_FIELDS.request);
      const tf = lookup(rootTargetsVal, getFieldOf(pReq, RM_FIELDS.specifier));
      if (typeof tf !== "number") {
        rootTargetsOk = false;
        break;
      }
      rootPhaseTargetFileIds.push(tf);
    }

    const canEarlyPreEval =
      STEP_ENGINE_MODE !== "differential" &&
      !(h instanceof BudgetedNativeHeap) &&
      rmPrefixKey !== undefined &&
      isFullPrefix &&
      rootM === 1 &&
      allRootPhasesEval &&
      rootTargetsOk &&
      rootTargetFileIds.length >= 1;

    const rmHostSig =
      rmPrefixKey !== undefined && isFullPrefix ? getRunModuleHostSignature(program) : "";
    const earlyFullKey =
      canEarlyPreEval && rmPrefixKey !== undefined
        ? `${rmPrefixKey}\0EF\0${rootMod0.fileId}\0${rootTargetFileIds.join(",")}\0${rootPhaseTargetFileIds.join(",")}\0${rmHostSig}`
        : undefined;
    const firstReqKey =
      canEarlyPreEval &&
      rmPrefixKey !== undefined &&
      rootPhaseTargetFileIds.length >= 1 &&
      rootPhaseTargetFileIds[0] === rootTargetFileIds[0] &&
      isFileInPrefix(rootTargetFileIds[0])
        ? `${rmPrefixKey}\0R0\0${rootMod0.fileId}\0${rootTargetFileIds[0]}\0${rmHostSig}`
        : undefined;

    let earlyFullHit: RunModuleSubgraphSnapshot | undefined;
    let firstReqHit: RunModuleSubgraphSnapshot | undefined;
    if (earlyFullKey !== undefined) {
      const cand = getRunModuleSubgraphSnapshot(earlyFullKey);
      if (
        cand !== undefined &&
        cand.isPreRootEval === true &&
        cand.postLibEvalState !== undefined &&
        cand.loadedModMeta !== undefined &&
        cand.rootFileId === rootMod0.fileId &&
        verifyNonPrefixChecks(cand.nonPrefixChecks) &&
        valuesEqual(entryState, cand.entryState)
      ) {
        earlyFullHit = cand;
      }
    }
    if (earlyFullHit === undefined && firstReqKey !== undefined) {
      const cand0 = getRunModuleSubgraphSnapshot(firstReqKey);
      if (
        cand0 !== undefined &&
        cand0.isPreRootEval === true &&
        cand0.postLibEvalState !== undefined &&
        cand0.loadedModMeta !== undefined &&
        cand0.rootFileId === rootMod0.fileId &&
        valuesEqual(entryState, cand0.entryState)
      ) {
        firstReqHit = cand0;
      }
    }

    let earlyLinkIndex = 0;
    let earlyEvalIndex = 0;
    let loadCapFulfilled = false;
    let shouldRecordFirstReq = false;

    if (
      earlyFullHit !== undefined &&
      earlyFullHit.loadedModMeta !== undefined &&
      earlyFullHit.postLibEvalState !== undefined
    ) {
      restoreLoadedMeta(earlyFullHit.loadedModMeta, earlyFullHit.postLibEvalState);
      const loadedPairs: [Value, Value][] = [];
      for (let i = 0; i < rootMod0.requests.length; i++) {
        const req = rootMod0.requests[i];
        const reqKey = getRequestKey(req);
        const targetM = fileToMod.get(rootTargetFileIds[i]);
        if (targetM === undefined) {
          throw new TlaStepEngineFallback("early subgraph missing target module");
        }
        if (!rootMod0.loadedByReqKey.has(reqKey)) {
          rootMod0.loadedByReqKey.set(reqKey, targetM);
          loadedPairs.push([req, targetM]);
        }
      }
      if (loadedPairs.length > 0) rootMod0.loaded = createFunction(loadedPairs);
      rootMod0.status = "unlinked";
      rootMod0.dirty = true;
      tlaModules[0] = buildTlaMod(rootMod0);
      rootMod0.dirty = false;
      loadCapFulfilled = true;
    } else if (
      firstReqHit !== undefined &&
      firstReqHit.loadedModMeta !== undefined &&
      firstReqHit.postLibEvalState !== undefined
    ) {
      restoreLoadedMeta(firstReqHit.loadedModMeta, firstReqHit.postLibEvalState);
      const req0 = rootMod0.requests[0];
      const req0Key = getRequestKey(req0);
      const req0M = fileToMod.get(rootTargetFileIds[0]);
      if (req0M === undefined) {
        throw new TlaStepEngineFallback("first-req subgraph missing target module");
      }
      rootMod0.loadedByReqKey.set(req0Key, req0M);
      rootMod0.loaded = createFunction([[req0, req0M]]);
      rootMod0.status = "unlinked";
      rootMod0.dirty = true;
      tlaModules[0] = buildTlaMod(rootMod0);
      rootMod0.dirty = false;
      const patched0 = replaceRootModInState(firstReqHit.postLibEvalState, tlaModules[0]);
      h.restart(patched0);
      moduleIds = h.getField(RM_FIELDS.moduleIds);
      for (let i = 0; i < tlaModules.length; i++) {
        const curList = getList(h.getField(FIELDS.modules));
        if (i < curList.length) tlaModules[i] = curList[i];
      }
      earlyLinkIndex = firstReqHit.postLibLinkIndex;
      earlyEvalIndex = firstReqHit.postLibEvalIndex ?? mods.length;
      loadCapFulfilled = true;
      // Load ONLY rootMod0.requests[1..] (e.g. 1-2 tiny harness files!)
      for (let i = 1; i < rootMod0.requests.length; i++) {
        const req = rootMod0.requests[i];
        const reqKey = getRequestKey(req);
        let targetM = rootMod0.loadedByReqKey.get(reqKey);
        if (targetM === undefined) {
          const specVal = getFieldOf(req, RM_FIELDS.specifier);
          const targetFileId = lookup(rootTargetsVal, specVal);
          if (targetFileId === undefined) {
            throw new TlaStepEngineFallback("unresolved module specifier");
          }
          const targetNode =
            getModuleNodeFast(targetFileId) ?? callTla(program, moduleNodeKey, [targetFileId]);
          targetM = loadModuleNode(targetNode);
          rootMod0.loadedByReqKey.set(reqKey, targetM);
          rootMod0.loaded = combineFunctions(
            createFunction([[req, targetM]]),
            getFunction(rootMod0.loaded),
          );
          rootMod0.dirty = true;
        }
        innerLoad(targetM);
      }
      for (let i = 0; i < visitedLoadOrder.length; i++) {
        const mod = mods[visitedLoadOrder[i] - 1];
        if (mod.status === "new") {
          mod.status = "unlinked";
          mod.dirty = true;
        }
      }
      h.setField("moduleIds", moduleIds);
      flushModules();
    } else if (firstReqKey !== undefined && rootMod0.requests.length > 1) {
      // Load ONLY req0 first so we can record a clean firstReqKey snapshot (without req1.. in modules/moduleIds)!
      visitedLoad.add(rootM);
      visitedLoadOrder.push(rootM);
      const req0 = rootMod0.requests[0];
      const req0Key = getRequestKey(req0);
      const req0FileId = rootTargetFileIds[0];
      const req0Node =
        getModuleNodeFast(req0FileId) ?? callTla(program, moduleNodeKey, [req0FileId]);
      const req0M = loadModuleNode(req0Node);
      rootMod0.loadedByReqKey.set(req0Key, req0M);
      rootMod0.loaded = combineFunctions(
        createFunction([[req0, req0M]]),
        getFunction(rootMod0.loaded),
      );
      rootMod0.dirty = true;
      innerLoad(req0M);
      for (let i = 0; i < visitedLoadOrder.length; i++) {
        const mod = mods[visitedLoadOrder[i] - 1];
        if (mod.status === "new") {
          mod.status = "unlinked";
          mod.dirty = true;
        }
      }
      visitedLoadOrder.length = 0;
      h.setField("moduleIds", moduleIds);
      flushModules();
      fulfillCapabilityWithUndefined(loadCap);
      loadCapFulfilled = true;
      // Check if req0's loaded subgraph is closed (no back-edge to rootM) and entirely inside prefix
      let req0Closed = mods.length >= 4;
      for (let i = 1; i < mods.length && req0Closed; i++) {
        const mEntry = mods[i];
        if (!isFileInPrefix(mEntry.fileId)) {
          req0Closed = false;
          break;
        }
        for (let j = 0; j < mEntry.requests.length; j++) {
          if (mEntry.loadedByReqKey.get(getRequestKey(mEntry.requests[j])) === rootM) {
            req0Closed = false;
            break;
          }
        }
        for (let j = 0; j < mEntry.phases.length && req0Closed; j++) {
          const pReq = getFieldOf(mEntry.phases[j], RM_FIELDS.request);
          if (
            getString(getFieldOf(mEntry.phases[j], RM_FIELDS.phase)) !== "evaluation" ||
            mEntry.loadedByReqKey.get(getRequestKey(pReq)) === rootM
          ) {
            req0Closed = false;
            break;
          }
        }
      }
      if (req0Closed) {
        shouldRecordFirstReq = true;
      } else {
        // Not eligible for firstReqKey: finish loading rootMod0.requests[1..] right now
        for (let i = 1; i < rootMod0.requests.length; i++) {
          const req = rootMod0.requests[i];
          const reqKey = getRequestKey(req);
          let targetM = rootMod0.loadedByReqKey.get(reqKey);
          if (targetM === undefined) {
            const specVal = getFieldOf(req, RM_FIELDS.specifier);
            const targetFileId = lookup(rootTargetsVal, specVal);
            if (targetFileId === undefined) {
              throw new TlaStepEngineFallback("unresolved module specifier");
            }
            const targetNode =
              getModuleNodeFast(targetFileId) ?? callTla(program, moduleNodeKey, [targetFileId]);
            targetM = loadModuleNode(targetNode);
            rootMod0.loadedByReqKey.set(reqKey, targetM);
            rootMod0.loaded = combineFunctions(
              createFunction([[req, targetM]]),
              getFunction(rootMod0.loaded),
            );
            rootMod0.dirty = true;
          }
          innerLoad(targetM);
        }
        for (let i = 0; i < visitedLoadOrder.length; i++) {
          const mod = mods[visitedLoadOrder[i] - 1];
          if (mod.status === "new") {
            mod.status = "unlinked";
            mod.dirty = true;
          }
        }
        h.setField("moduleIds", moduleIds);
        flushModules();
      }
    } else {
      innerLoad(rootM);
      for (let i = 0; i < visitedLoadOrder.length; i++) {
        const mod = mods[visitedLoadOrder[i] - 1];
        if (mod.status === "new") {
          mod.status = "unlinked";
          mod.dirty = true;
        }
      }
      h.setField("moduleIds", moduleIds);
      flushModules();
      fulfillCapabilityWithUndefined(loadCap);
      loadCapFulfilled = true;
    }
    void loadCapFulfilled;

    // Check eligibility for closed non-entry library subgraph snapshot (skips re-linking & re-evaluating library modules).
    let subgraphKey: string | undefined;
    let cachedSubgraph: RunModuleSubgraphSnapshot | undefined = earlyFullHit;
    let allSubInPrefix = false;
    if (cachedSubgraph === undefined && !shouldRecordFirstReq) {
      if (rmPrefixKey !== undefined && isFullPrefix && rootM === 1 && mods.length >= 4) {
        let hasBackEdgeToRoot = false;
        allSubInPrefix = true;
        for (let i = 1; i < mods.length && !hasBackEdgeToRoot; i++) {
          const mEntry = mods[i];
          if (allSubInPrefix && !isFileInPrefix(mEntry.fileId)) allSubInPrefix = false;
          for (let j = 0; j < mEntry.requests.length; j++) {
            if (mEntry.loadedByReqKey.get(getRequestKey(mEntry.requests[j])) === rootM) {
              hasBackEdgeToRoot = true;
              break;
            }
          }
          for (let j = 0; j < mEntry.phases.length && !hasBackEdgeToRoot; j++) {
            const pReq = getFieldOf(mEntry.phases[j], RM_FIELDS.request);
            if (mEntry.loadedByReqKey.get(getRequestKey(pReq)) === rootM) {
              hasBackEdgeToRoot = true;
              break;
            }
          }
        }
        if (!hasBackEdgeToRoot && allSubInPrefix) {
          const rootMod = mods[0];
          const subIds: number[] = [];
          for (let i = 1; i < mods.length; i++) subIds.push(mods[i].fileId);
          // Only record effective link/eval roots (targets not already visited via earlier requests/phases).
          const seenLink = new Uint8Array(mods.length + 1);
          const visitLinkDfs = (m: number) => {
            if (m <= 0 || m > mods.length || seenLink[m] !== 0) return;
            seenLink[m] = 1;
            const entry = mods[m - 1];
            for (let j = 0; j < entry.requests.length; j++) {
              const tM = entry.loadedByReqKey.get(getRequestKey(entry.requests[j]));
              if (tM !== undefined) visitLinkDfs(tM);
            }
          };
          const rootReqIds: number[] = [];
          for (let i = 0; i < rootMod.requests.length; i++) {
            const tM = rootMod.loadedByReqKey.get(getRequestKey(rootMod.requests[i])) ?? -1;
            if (tM <= 0 || seenLink[tM] === 0) {
              rootReqIds.push(tM);
              if (tM > 0) visitLinkDfs(tM);
            }
          }
          const seenEvalDfs = new Uint8Array(mods.length + 1);
          const visitEvalDfs = (m: number) => {
            if (m <= 0 || m > mods.length || seenEvalDfs[m] !== 0) return;
            seenEvalDfs[m] = 1;
            const entry = mods[m - 1];
            for (let j = 0; j < entry.phases.length; j++) {
              const tM = entry.loadedByReqKey.get(
                getRequestKey(getFieldOf(entry.phases[j], RM_FIELDS.request)),
              );
              if (tM !== undefined) visitEvalDfs(tM);
            }
          };
          const rootPhaseIds: number[] = [];
          for (let i = 0; i < rootMod.phases.length; i++) {
            const tM =
              rootMod.loadedByReqKey.get(
                getRequestKey(getFieldOf(rootMod.phases[i], RM_FIELDS.request)),
              ) ?? -1;
            if (tM <= 0 || seenEvalDfs[tM] === 0) {
              rootPhaseIds.push(tM);
              if (tM > 0) visitEvalDfs(tM);
            }
          }
          subgraphKey = `${rmPrefixKey}\0${rootMod.fileId}\0${subIds.join(",")}\0${rootReqIds.join(",")}\0${rootPhaseIds.join(",")}\0${rmHostSig}`;
          if (firstReqHit === undefined) {
            const candidate = getRunModuleSubgraphSnapshot(subgraphKey);
            if (
              candidate !== undefined &&
              candidate.rootFileId === rootMod.fileId &&
              candidate.modCount === mods.length &&
              valuesEqual(entryState, candidate.entryState) &&
              !(
                h instanceof BudgetedNativeHeap &&
                Math.max(
                  candidate.postEvalObjectSize + candidate.postEvalEnvSize,
                  candidate.preEvalObjectSize + candidate.preEvalEnvSize,
                ) >= h.maxSize
              )
            ) {
              cachedSubgraph = candidate;
            }
          }
        }
      }
    }

    const snapshotLoadedModMeta = (): RunModuleLoadedModMeta[] => {
      const out: RunModuleLoadedModMeta[] = Array.from({ length: mods.length - 1 });
      for (let i = 1; i < mods.length; i++) {
        const mod = mods[i];
        out[i - 1] = {
          m: mod.m,
          fileId: mod.fileId,
          localExports: mod.localExports,
          indirectExports: mod.indirectExports,
          starExports: mod.starExports,
          localExportMap: new Map(mod.localExportMap),
          indirectExportMap: new Map(mod.indirectExportMap),
          starRequests: mod.starRequests.slice(),
          loadedByReqKey: new Map(mod.loadedByReqKey),
          status: mod.status,
          env: mod.env,
          cycleRoot: mod.cycleRoot,
          namespace: mod.namespace,
          dfsAncestorIndex: mod.dfsAncestorIndex,
        };
      }
      return out;
    };

    const syncTlaModulesFromHeap = () => {
      const curList = getList(h.getField(FIELDS.modules));
      for (let i = 0; i < curList.length && i < tlaModules.length; i++) {
        tlaModules[i] = curList[i];
      }
    };

    const snapshotSubMods = (): RunModuleSubgraphModSnap[] => {
      const out: RunModuleSubgraphModSnap[] = Array.from({ length: mods.length - 1 });
      for (let i = 1; i < mods.length; i++) {
        const mod = mods[i];
        out[i - 1] = {
          status: mod.status,
          env: mod.env,
          cycleRoot: mod.cycleRoot,
          namespace: mod.namespace,
          dfsAncestorIndex: mod.dfsAncestorIndex,
        };
      }
      return out;
    };

    const restoreSubMods = (snaps: readonly RunModuleSubgraphModSnap[]) => {
      for (let i = 1; i < mods.length; i++) {
        const mod = mods[i];
        const snap = snaps[i - 1];
        mod.status = snap.status;
        mod.env = snap.env;
        mod.cycleRoot = snap.cycleRoot;
        mod.namespace = snap.namespace;
        mod.dfsAncestorIndex = snap.dfsAncestorIndex;
        mod.dirty = false;
      }
    };

    // Export resolution helpers (100% matching 88-modules.tla)
    type ResolveOutcome =
      | { kind: "null" }
      | { kind: "ambiguous" }
      | {
          kind: "binding";
          module: number;
          name: Value;
          nameKey: string;
          namespace: boolean;
          deferred: boolean;
          source: boolean;
        };

    const resolveExport = (
      m: number,
      nameVal: Value,
      nameKey: string,
      visited: Set<string>,
    ): ResolveOutcome => {
      const pairKey = `${m}\0${nameKey}`;
      if (visited.has(pairKey)) return { kind: "null" };
      visited.add(pairKey);
      const mod = mods[m - 1];
      const localName = mod.localExportMap.get(nameKey);
      if (localName !== undefined) {
        return {
          kind: "binding",
          module: m,
          name: localName,
          nameKey: unitsToString(localName),
          namespace: false,
          deferred: false,
          source: false,
        };
      }
      const indirect = mod.indirectExportMap.get(nameKey);
      if (indirect !== undefined) {
        const targetM = mod.loadedByReqKey.get(getRequestKey(indirect.request));
        if (targetM === undefined) throw new TlaStepEngineFallback("missing loaded module");
        if (indirect.isNamespace) {
          return {
            kind: "binding",
            module: targetM,
            name: emptySeq,
            nameKey: "",
            namespace: true,
            deferred: indirect.isDeferred,
            source: false,
          };
        }
        if (indirect.isSource) {
          return {
            kind: "binding",
            module: targetM,
            name: emptySeq,
            nameKey: "",
            namespace: false,
            deferred: false,
            source: true,
          };
        }
        return resolveExport(targetM, indirect.importName, indirect.importNameKey, visited);
      }
      if (nameKey === "default") return { kind: "null" };
      let starRes: ResolveOutcome = { kind: "null" };
      for (let i = 0; i < mod.starRequests.length; i++) {
        const targetM = mod.loadedByReqKey.get(getRequestKey(mod.starRequests[i]));
        if (targetM === undefined) throw new TlaStepEngineFallback("missing star module");
        const r = resolveExport(targetM, nameVal, nameKey, visited);
        if (r.kind === "ambiguous") return r;
        if (r.kind === "null") continue;
        if (starRes.kind === "null") {
          starRes = r;
        } else if (
          starRes.module !== r.module ||
          starRes.nameKey !== r.nameKey ||
          starRes.namespace !== r.namespace ||
          starRes.deferred !== r.deferred ||
          starRes.source !== r.source
        ) {
          return { kind: "ambiguous" };
        }
      }
      return starRes;
    };

    const getExportedNames = (m: number, visited: Set<number>): Value[] => {
      if (visited.has(m)) return [];
      visited.add(m);
      const mod = mods[m - 1];
      const names: Value[] = [];
      const seen = new Set<string>();
      const localList = getList(mod.localExports);
      for (let i = 0; i < localList.length; i++) {
        const en = getFieldOf(localList[i], RM_FIELDS.exportName);
        names.push(en);
        seen.add(unitsToString(en));
      }
      const indList = getList(mod.indirectExports);
      for (let i = 0; i < indList.length; i++) {
        const en = getFieldOf(indList[i], RM_FIELDS.exportName);
        names.push(en);
        seen.add(unitsToString(en));
      }
      for (let i = 0; i < mod.starRequests.length; i++) {
        const targetM = mod.loadedByReqKey.get(getRequestKey(mod.starRequests[i]));
        if (targetM === undefined) throw new TlaStepEngineFallback("missing star module");
        const more = getExportedNames(targetM, visited);
        for (let j = 0; j < more.length; j++) {
          const key = unitsToString(more[j]);
          if (key !== "default" && !seen.has(key)) {
            seen.add(key);
            names.push(more[j]);
          }
        }
      }
      return names;
    };

    const getOrCreateNamespace = (m: number): NObj => {
      const mod = mods[m - 1];
      if (!isEmptyModel(mod.namespace)) {
        const existing = fromTla(mod.namespace);
        if (existing instanceof NObj) return existing;
        throw new TlaStepEngineFallback("invalid namespace object");
      }
      const allNames = getExportedNames(m, new Set());
      const pairs: { key: string; value: Value }[] = [];
      for (let i = 0; i < allNames.length; i++) {
        const nv = allNames[i];
        const nk = unitsToString(nv);
        if (resolveExport(m, nv, nk, new Set()).kind === "binding") {
          pairs.push({ key: nk, value: nv });
        }
      }
      pairs.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const sorted: Value[] = [];
      let prev: string | undefined;
      for (let i = 0; i < pairs.length; i++) {
        if (pairs[i].key !== prev) {
          prev = pairs[i].key;
          sorted.push(pairs[i].value);
        }
      }
      const nsId = h.allocObject(
        null,
        "namespace",
        RM_SHAPES.namespaceSlots([false, createTuple(sorted), m]),
      );
      h.ext[nsId] = false;
      h.putOwn(nsId, toStringTagSymbol, dataDesc("Module", false, false, false));
      const nsRef = h.getRef(nsId);
      mod.namespace = toTla(nsRef);
      mod.dirty = true;
      return nsRef;
    };

    // Phase 2: ModuleLink (InnerModuleLinking + InitializeEnvironment + ProgramModuleDeclarations)
    const linkStack: number[] = [];
    let linkIndex = earlyLinkIndex;
    const globalEnv = getNumber(h.getField(FIELDS.globalEnv));
    let recordedPostLibLinkState: FunctionValue | undefined;
    let recordedPostLibLinkMods: RunModuleSubgraphModSnap[] | undefined;
    let recordedPostLibLinkIndex = 0;
    let unverifiedLinkCrossing = false;
    const evalStack: number[] = [];
    let evalIndex = earlyEvalIndex;
    let libAlreadyEvaluated = false;

    const validateRootLinks = (mod: (typeof mods)[number]) => {
      const indList = getList(mod.indirectExports);
      for (let i = 0; i < indList.length; i++) {
        const en = getFieldOf(indList[i], RM_FIELDS.exportName);
        if (resolveExport(rootM, en, unitsToString(en), new Set()).kind !== "binding") {
          throw new TlaStepEngineFallback("unresolvable indirect export");
        }
      }
      for (let i = 0; i < mod.imports.length; i++) {
        const imp = mod.imports[i];
        const isSrc = getFieldOf(imp, RM_FIELDS.isSource) === true;
        const isNs = getFieldOf(imp, RM_FIELDS.isNamespace) === true;
        const isDef = isNs && getField(imp, RM_FIELDS.isDeferred) === true;
        if (isSrc || isDef) {
          throw new TlaStepEngineFallback("source or deferred import");
        }
        if (!isNs) {
          const targetM = mod.loadedByReqKey.get(
            getRequestKey(getFieldOf(imp, RM_FIELDS.request)),
          )!;
          const impName = getFieldOf(imp, RM_FIELDS.importName);
          const res = resolveExport(targetM, impName, unitsToString(impName), new Set());
          if (res.kind !== "binding" || res.source || res.deferred) {
            throw new TlaStepEngineFallback("unresolvable or special import");
          }
        }
      }
    };

    const evalSubModule = (m: number) => {
      const mod = mods[m - 1];
      if (
        mod.status === "evaluating" ||
        mod.status === "evaluating-async" ||
        mod.status === "evaluated"
      ) {
        return;
      }
      const myIndex = evalIndex++;
      mod.status = "evaluating";
      mod.dfsAncestorIndex = myIndex;
      mod.dirty = true;
      evalStack.push(m);
      const seenEval = new Set<number>();
      for (let i = 0; i < mod.phases.length; i++) {
        const p = mod.phases[i];
        const phaseStr = getString(getFieldOf(p, RM_FIELDS.phase));
        if (phaseStr !== "evaluation") {
          throw new TlaStepEngineFallback(`non-evaluation phase ${phaseStr}`);
        }
        const targetM = mod.loadedByReqKey.get(getRequestKey(getFieldOf(p, RM_FIELDS.request)))!;
        if (seenEval.has(targetM)) continue;
        seenEval.add(targetM);
        evalSubModule(targetM);
        const targetMod = mods[targetM - 1];
        if (
          targetMod.status === "evaluating" &&
          targetMod.dfsAncestorIndex < mod.dfsAncestorIndex
        ) {
          mod.dfsAncestorIndex = targetMod.dfsAncestorIndex;
          mod.dirty = true;
        }
      }
      const flushed = flushModules();
      const bodyVal = getFieldOf(mod.node, FIELDS.body);
      const bodyCodeId = getNumber(getFieldOf(bodyVal, FIELDS.code));
      const moduleCtx = new NCtx(mod.env, mod.env, constants.noPrivateEnvironment, null, null);
      const bodyFrag = getHookFragment(
        natives,
        "ProgramRunBody@ProgramCode",
        [h.state, empty, bodyVal],
        bodyCodeId,
      );
      if (bodyFrag === null) {
        throw new TlaStepEngineFallback(`RunBody ${bodyCodeId} did not compile`);
      }
      const bodyResult = runFragment(bodyFrag, [moduleCtx, fromTla(bodyVal)]);
      if (bodyResult === ABRUPT) {
        throw new TlaStepEngineFallback(`RunBody ${bodyCodeId} threw`);
      }
      syncModulesAfterBody(flushed);
      if (mod.dfsAncestorIndex === myIndex) {
        for (;;) {
          const top = evalStack.pop()!;
          const topMod = mods[top - 1];
          topMod.status = "evaluated";
          topMod.cycleRoot = m;
          topMod.dirty = true;
          if (top === m) break;
        }
      }
    };

    const canPreEvalLib =
      STEP_ENGINE_MODE !== "differential" &&
      (subgraphKey !== undefined || earlyFullHit !== undefined || shouldRecordFirstReq) &&
      allRootPhasesEval &&
      !(h instanceof BudgetedNativeHeap);

    const innerLink = (m: number) => {
      const mod = mods[m - 1];
      if (
        mod.status === "linking" ||
        mod.status === "linked" ||
        mod.status === "evaluating-async" ||
        mod.status === "evaluated"
      ) {
        return;
      }
      const myIndex = linkIndex++;
      mod.status = "linking";
      mod.dfsAncestorIndex = myIndex;
      mod.dirty = true;
      linkStack.push(m);
      if (
        m === rootM &&
        canPreEvalLib &&
        cachedSubgraph !== undefined &&
        cachedSubgraph.isPreRootEval === true &&
        cachedSubgraph.postLibEvalState !== undefined &&
        cachedSubgraph.postLibEvalMods !== undefined
      ) {
        validateRootLinks(mod);
        flushModules();
        const patchedEval = replaceRootModInState(cachedSubgraph.postLibEvalState, tlaModules[0]);
        h.restart(patchedEval);
        syncTlaModulesFromHeap();
        restoreSubMods(cachedSubgraph.postLibEvalMods);
        linkIndex = cachedSubgraph.postLibLinkIndex;
        libAlreadyEvaluated = true;
      } else if (m === rootM && cachedSubgraph !== undefined) {
        flushModules();
        const patchedLink = replaceRootModInState(cachedSubgraph.postLibLinkState, tlaModules[0]);
        h.restart(patchedLink);
        syncTlaModulesFromHeap();
        restoreSubMods(cachedSubgraph.postLibLinkMods);
        linkIndex = cachedSubgraph.postLibLinkIndex;
      } else {
        const trackCrossings =
          m === rootM && subgraphKey !== undefined && cachedSubgraph === undefined;
        const prevObs = trackCrossings
          ? setCrossingKeyObserver((key) => {
              if (key.endsWith("@ProgramCode") && !VERIFIED_HOST_OP_SET.has(key)) {
                unverifiedLinkCrossing = true;
              }
            })
          : undefined;
        try {
          for (let i = 0; i < mod.requests.length; i++) {
            const targetM = mod.loadedByReqKey.get(getRequestKey(mod.requests[i]))!;
            innerLink(targetM);
            const targetMod = mods[targetM - 1];
            if (
              targetMod.status === "linking" &&
              targetMod.dfsAncestorIndex < mod.dfsAncestorIndex
            ) {
              mod.dfsAncestorIndex = targetMod.dfsAncestorIndex;
              mod.dirty = true;
            }
          }
        } finally {
          if (trackCrossings) setCrossingKeyObserver(prevObs);
        }
        if (trackCrossings && !unverifiedLinkCrossing) {
          flushModules();
          recordedPostLibLinkState = h.materialize();
          recordedPostLibLinkMods = snapshotSubMods();
          recordedPostLibLinkIndex = linkIndex;
          if (canPreEvalLib && subgraphKey !== undefined) {
            validateRootLinks(mod);
            const preRandoms = getField(recordedPostLibLinkState, FIELD_RANDOMS);
            const preRandomState = getField(recordedPostLibLinkState, FIELD_RANDOM_STATE);
            const preClock = getField(recordedPostLibLinkState, FIELD_CLOCK);
            const preExitCode = getField(recordedPostLibLinkState, FIELDS.exitCode);
            const preJobs = getField(recordedPostLibLinkState, RM_JOBS_FIELD);
            let unverifiedPreEvalCrossing = false;
            const prevEvalObs = setCrossingKeyObserver((key) => {
              if (key.endsWith("@ProgramCode") && !VERIFIED_HOST_OP_SET.has(key)) {
                unverifiedPreEvalCrossing = true;
              }
            });
            try {
              const seenEval = new Set<number>();
              for (let i = 0; i < mod.phases.length; i++) {
                const targetM = mod.loadedByReqKey.get(
                  getRequestKey(getFieldOf(mod.phases[i], RM_FIELDS.request)),
                )!;
                if (seenEval.has(targetM)) continue;
                seenEval.add(targetM);
                evalSubModule(targetM);
              }
            } finally {
              setCrossingKeyObserver(prevEvalObs);
            }
            flushModules();
            const postState = h.materialize();
            const isPureEval =
              !unverifiedPreEvalCrossing &&
              (preRandoms === undefined ||
                valuesEqual(getField(postState, FIELD_RANDOMS)!, preRandoms)) &&
              (preRandomState === undefined ||
                valuesEqual(getField(postState, FIELD_RANDOM_STATE)!, preRandomState)) &&
              (preClock === undefined ||
                valuesEqual(getField(postState, FIELD_CLOCK)!, preClock)) &&
              (preExitCode === undefined ||
                valuesEqual(getField(postState, FIELDS.exitCode)!, preExitCode)) &&
              (preJobs === undefined || valuesEqual(getField(postState, RM_JOBS_FIELD)!, preJobs));
            const nonPrefixChecks: RunModuleNonPrefixCheck[] | undefined = undefined;
            const canEarlyCache = isPureEval && allSubInPrefix;
            const savedDetached = saveRunModuleSubgraphSnapshot(
              subgraphKey,
              {
                entryState,
                rootFileId: mods[0].fileId,
                modCount: mods.length,
                postLibLinkState: recordedPostLibLinkState,
                postLibLinkMods: recordedPostLibLinkMods,
                postLibLinkIndex: recordedPostLibLinkIndex,
                postLibEvalIndex: evalIndex,
                preEvalObjectSize: 0,
                preEvalEnvSize: 0,
                rootEnvId: 0,
                evalCapPromiseId: 0,
                evalCapResolveCellId: 0,
                isPreRootEval: true,
                postLibEvalState: isPureEval ? postState : undefined,
                postLibEvalMods: isPureEval ? snapshotSubMods() : undefined,
                loadedModMeta: canEarlyCache ? snapshotLoadedModMeta() : undefined,
                nonPrefixChecks,
                postEvalObjectSize: h.objectSize,
                postEvalEnvSize: h.environmentSize,
              },
              canEarlyCache ? earlyFullKey : undefined,
            );
            if (
              isPureEval &&
              allSubInPrefix &&
              firstReqKey !== undefined &&
              rootMod0.requests.length === 1
            ) {
              if (runModuleSubgraphCache.has(firstReqKey))
                runModuleSubgraphCache.delete(firstReqKey);
              runModuleSubgraphCache.set(firstReqKey, savedDetached);
            }
            if (savedDetached.postLibEvalState !== undefined) {
              const patchedSelf = replaceRootModInState(
                savedDetached.postLibEvalState,
                tlaModules[0],
              );
              h.restart(patchedSelf);
              syncTlaModulesFromHeap();
            }
            libAlreadyEvaluated = true;
          }
        }
      }
      // InitializeEnvironment
      const indList = getList(mod.indirectExports);
      for (let i = 0; i < indList.length; i++) {
        const en = getFieldOf(indList[i], RM_FIELDS.exportName);
        if (resolveExport(m, en, unitsToString(en), new Set()).kind !== "binding") {
          throw new TlaStepEngineFallback("unresolvable indirect export");
        }
      }
      const envId = h.allocEnvironment("module", globalEnv, constants.moduleEnvironment, [
        "module",
        globalEnv,
        m,
      ]);
      h.envsHeld = h.environmentSize;
      mod.env = envId;
      mod.dirty = true;
      // BindImports
      for (let i = 0; i < mod.imports.length; i++) {
        const imp = mod.imports[i];
        const isSrc = getFieldOf(imp, RM_FIELDS.isSource) === true;
        const isNs = getFieldOf(imp, RM_FIELDS.isNamespace) === true;
        const isDef = isNs && getField(imp, RM_FIELDS.isDeferred) === true;
        if (isSrc || isDef) {
          throw new TlaStepEngineFallback("source or deferred import");
        }
        const targetM = mod.loadedByReqKey.get(getRequestKey(getFieldOf(imp, RM_FIELDS.request)))!;
        const localName = unitsToString(getFieldOf(imp, RM_FIELDS.localName));
        if (isNs) {
          const nsObj = getOrCreateNamespace(targetM);
          h.setBinding(envId, localName, new NBinding(nsObj, false, true, true, false));
        } else {
          const impName = getFieldOf(imp, RM_FIELDS.importName);
          const res = resolveExport(targetM, impName, unitsToString(impName), new Set());
          if (res.kind !== "binding" || res.source || res.deferred) {
            throw new TlaStepEngineFallback("unresolvable or special import");
          }
          if (res.namespace) {
            const nsObj = getOrCreateNamespace(res.module);
            h.setBinding(envId, localName, new NBinding(nsObj, false, true, true, false));
          } else {
            const target = RM_SHAPES.importTarget([res.module, res.name, "import"]);
            h.setBinding(envId, localName, new NBinding(target, false, true, true, false));
          }
        }
      }
      // Run ProgramModuleDeclarations natively on the same NativeHeap!
      const flushed = flushModules();
      const moduleCtx = new NCtx(envId, envId, constants.noPrivateEnvironment, null, null);
      const declFrag = getHookFragment(
        natives,
        "ProgramModuleDeclarations@ProgramCode",
        [h.state, empty, mod.node],
        mod.fileId,
      );
      if (declFrag === null) {
        throw new TlaStepEngineFallback(`ModuleDeclarations ${mod.fileId} did not compile`);
      }
      const declResult = runFragment(declFrag, [moduleCtx, fromTla(mod.node)]);
      if (declResult === ABRUPT) {
        throw new TlaStepEngineFallback(`ModuleDeclarations ${mod.fileId} threw`);
      }
      syncModulesAfterBody(flushed);

      if (mod.dfsAncestorIndex === myIndex) {
        for (;;) {
          const top = linkStack.pop()!;
          const topMod = mods[top - 1];
          topMod.status = "linked";
          topMod.dirty = true;
          if (top === m) break;
        }
      }
    };
    if (shouldRecordFirstReq && firstReqKey !== undefined) {
      // Link & evaluate ONLY req0 (m = 2) first, save firstReqKey snapshot, then load & continue requests[1..]
      const req0M = rootMod0.loadedByReqKey.get(getRequestKey(rootMod0.requests[0]))!;
      let unverifiedR0 = false;
      const prevObsR0 = setCrossingKeyObserver((key) => {
        if (key.endsWith("@ProgramCode") && !VERIFIED_HOST_OP_SET.has(key)) {
          unverifiedR0 = true;
        }
      });
      let postLinkR0: FunctionValue | undefined;
      let postLinkModsR0: RunModuleSubgraphModSnap[] | undefined;
      let postLinkIdxR0 = 0;
      try {
        innerLink(req0M);
        flushModules();
        postLinkR0 = h.materialize();
        postLinkModsR0 = snapshotSubMods();
        postLinkIdxR0 = linkIndex;
        evalSubModule(req0M);
      } finally {
        setCrossingKeyObserver(prevObsR0);
      }
      flushModules();
      const postEvalR0 = h.materialize();
      const preRandomsR0 = getField(postLinkR0!, FIELD_RANDOMS);
      const preRandomStateR0 = getField(postLinkR0!, FIELD_RANDOM_STATE);
      const preClockR0 = getField(postLinkR0!, FIELD_CLOCK);
      const preExitCodeR0 = getField(postLinkR0!, FIELDS.exitCode);
      const preJobsR0 = getField(postLinkR0!, RM_JOBS_FIELD);
      const isPureR0 =
        !unverifiedR0 &&
        (preRandomsR0 === undefined ||
          valuesEqual(getField(postEvalR0, FIELD_RANDOMS)!, preRandomsR0)) &&
        (preRandomStateR0 === undefined ||
          valuesEqual(getField(postEvalR0, FIELD_RANDOM_STATE)!, preRandomStateR0)) &&
        (preClockR0 === undefined || valuesEqual(getField(postEvalR0, FIELD_CLOCK)!, preClockR0)) &&
        (preExitCodeR0 === undefined ||
          valuesEqual(getField(postEvalR0, FIELDS.exitCode)!, preExitCodeR0)) &&
        (preJobsR0 === undefined || valuesEqual(getField(postEvalR0, RM_JOBS_FIELD)!, preJobsR0));
      if (isPureR0) {
        const detachedR0 = saveRunModuleSubgraphSnapshot(firstReqKey, {
          entryState,
          rootFileId: rootMod0.fileId,
          modCount: mods.length,
          postLibLinkState: postLinkR0!,
          postLibLinkMods: postLinkModsR0!,
          postLibLinkIndex: postLinkIdxR0,
          postLibEvalIndex: evalIndex,
          preEvalObjectSize: 0,
          preEvalEnvSize: 0,
          rootEnvId: 0,
          evalCapPromiseId: 0,
          evalCapResolveCellId: 0,
          isPreRootEval: true,
          postLibEvalState: postEvalR0,
          postLibEvalMods: snapshotSubMods(),
          loadedModMeta: snapshotLoadedModMeta(),
          postEvalObjectSize: h.objectSize,
          postEvalEnvSize: h.environmentSize,
        });
        if (detachedR0.postLibEvalState !== undefined) {
          h.restart(replaceRootModInState(detachedR0.postLibEvalState, tlaModules[0]));
          syncTlaModulesFromHeap();
        }
      }
      // Now load rootMod0.requests[1..] (e.g. 1-2 tiny harness files!)
      for (let i = 1; i < rootMod0.requests.length; i++) {
        const req = rootMod0.requests[i];
        const reqKey = getRequestKey(req);
        let targetM = rootMod0.loadedByReqKey.get(reqKey);
        if (targetM === undefined) {
          const specVal = getFieldOf(req, RM_FIELDS.specifier);
          const targetFileId = lookup(rootTargetsVal, specVal);
          if (targetFileId === undefined) {
            throw new TlaStepEngineFallback("unresolved module specifier");
          }
          const targetNode =
            getModuleNodeFast(targetFileId) ?? callTla(program, moduleNodeKey, [targetFileId]);
          targetM = loadModuleNode(targetNode);
          rootMod0.loadedByReqKey.set(reqKey, targetM);
          rootMod0.loaded = combineFunctions(
            createFunction([[req, targetM]]),
            getFunction(rootMod0.loaded),
          );
          rootMod0.dirty = true;
        }
        innerLoad(targetM);
      }
      for (let i = 0; i < visitedLoadOrder.length; i++) {
        const mod = mods[visitedLoadOrder[i] - 1];
        if (mod.status === "new") {
          mod.status = "unlinked";
          mod.dirty = true;
        }
      }
      h.setField("moduleIds", moduleIds);
      flushModules();
      // Compute subgraphKey & allSubInPrefix now that requests[1..] are loaded
      let hasBack = false;
      allSubInPrefix = true;
      for (let i = 1; i < mods.length && !hasBack; i++) {
        const mEntry = mods[i];
        if (allSubInPrefix && !isFileInPrefix(mEntry.fileId)) allSubInPrefix = false;
        for (let j = 0; j < mEntry.requests.length; j++) {
          if (mEntry.loadedByReqKey.get(getRequestKey(mEntry.requests[j])) === rootM) {
            hasBack = true;
            break;
          }
        }
        for (let j = 0; j < mEntry.phases.length && !hasBack; j++) {
          const pReq = getFieldOf(mEntry.phases[j], RM_FIELDS.request);
          if (mEntry.loadedByReqKey.get(getRequestKey(pReq)) === rootM) {
            hasBack = true;
            break;
          }
        }
      }
      if (!hasBack && allSubInPrefix && rmPrefixKey !== undefined) {
        const subIds: number[] = [];
        for (let i = 1; i < mods.length; i++) subIds.push(mods[i].fileId);
        subgraphKey = `${rmPrefixKey}\0${rootMod0.fileId}\0${subIds.join(",")}\0${rootTargetFileIds.join(",")}\0${rootPhaseTargetFileIds.join(",")}\0${rmHostSig}`;
      }
    }
    innerLink(rootM);

    // Phase 3: ModuleEvaluate (InnerModuleEvaluation + ExecuteModule -> ProgramRunBody)
    const evalCap = newPromiseCapability(getPromisePrototype());
    mods[rootM - 1].capability = evalCap.record;
    mods[rootM - 1].dirty = true;

    const innerEval = (m: number) => {
      const mod = mods[m - 1];
      if (
        mod.status === "evaluating" ||
        mod.status === "evaluating-async" ||
        mod.status === "evaluated"
      ) {
        return;
      }
      const myIndex = evalIndex++;
      mod.status = "evaluating";
      mod.dfsAncestorIndex = myIndex;
      mod.dirty = true;
      evalStack.push(m);

      // BuildEvaluationList
      const canUseEvalSnap =
        !libAlreadyEvaluated &&
        m === rootM &&
        cachedSubgraph !== undefined &&
        cachedSubgraph.isPreRootEval !== true &&
        cachedSubgraph.postLibEvalState !== undefined &&
        cachedSubgraph.postLibEvalMods !== undefined &&
        h.objectSize === cachedSubgraph.preEvalObjectSize &&
        h.environmentSize === cachedSubgraph.preEvalEnvSize &&
        mod.env === cachedSubgraph.rootEnvId &&
        evalCap.promise.id === cachedSubgraph.evalCapPromiseId &&
        evalCap.resolveCellId === cachedSubgraph.evalCapResolveCellId;
      if (
        canUseEvalSnap &&
        cachedSubgraph !== undefined &&
        cachedSubgraph.postLibEvalState !== undefined &&
        cachedSubgraph.postLibEvalMods !== undefined
      ) {
        flushModules();
        const curPreState = h.materialize();
        const curRootEnvRec = getEnvRecordFromState(curPreState, mod.env);
        const patchedEval = replaceEnvAndRootModInState(
          cachedSubgraph.postLibEvalState,
          mod.env,
          curRootEnvRec,
          tlaModules[0],
        );
        h.restart(patchedEval);
        syncTlaModulesFromHeap();
        restoreSubMods(cachedSubgraph.postLibEvalMods);
      } else if (!libAlreadyEvaluated || m !== rootM) {
        const recordEvalSnap =
          !libAlreadyEvaluated &&
          m === rootM &&
          subgraphKey !== undefined &&
          cachedSubgraph === undefined &&
          recordedPostLibLinkState !== undefined &&
          recordedPostLibLinkMods !== undefined;
        let preEvalObjectSize = 0;
        let preEvalEnvSize = 0;
        let preEvalRootEnv: Value | undefined;
        let preRandoms: Value | undefined;
        let preRandomState: Value | undefined;
        let preClock: Value | undefined;
        let preExitCode: Value | undefined;
        let preJobs: Value | undefined;
        let unverifiedEvalCrossing = false;
        if (recordEvalSnap) {
          flushModules();
          const preState = h.materialize();
          preEvalObjectSize = h.objectSize;
          preEvalEnvSize = h.environmentSize;
          preEvalRootEnv = getEnvRecordFromState(preState, mod.env);
          preRandoms = getField(preState, FIELD_RANDOMS);
          preRandomState = getField(preState, FIELD_RANDOM_STATE);
          preClock = getField(preState, FIELD_CLOCK);
          preExitCode = getField(preState, FIELDS.exitCode);
          preJobs = getField(preState, RM_JOBS_FIELD);
        }
        const prevObs = recordEvalSnap
          ? setCrossingKeyObserver((key) => {
              if (key.endsWith("@ProgramCode") && !VERIFIED_HOST_OP_SET.has(key)) {
                unverifiedEvalCrossing = true;
              }
            })
          : undefined;
        try {
          const seenEval = new Set<number>();
          for (let i = 0; i < mod.phases.length; i++) {
            const p = mod.phases[i];
            const phaseStr = getString(getFieldOf(p, RM_FIELDS.phase));
            if (phaseStr !== "evaluation") {
              throw new TlaStepEngineFallback(`non-evaluation phase ${phaseStr}`);
            }
            const targetM = mod.loadedByReqKey.get(
              getRequestKey(getFieldOf(p, RM_FIELDS.request)),
            )!;
            if (seenEval.has(targetM)) continue;
            seenEval.add(targetM);
            innerEval(targetM);
            const targetMod = mods[targetM - 1];
            if (
              targetMod.status === "evaluating" &&
              targetMod.dfsAncestorIndex < mod.dfsAncestorIndex
            ) {
              mod.dfsAncestorIndex = targetMod.dfsAncestorIndex;
              mod.dirty = true;
            }
          }
        } finally {
          if (recordEvalSnap) setCrossingKeyObserver(prevObs);
        }
        if (
          recordEvalSnap &&
          subgraphKey !== undefined &&
          recordedPostLibLinkState !== undefined &&
          recordedPostLibLinkMods !== undefined &&
          preEvalRootEnv !== undefined
        ) {
          flushModules();
          const postState = h.materialize();
          const isPureEval =
            !unverifiedEvalCrossing &&
            valuesEqual(getEnvRecordFromState(postState, mod.env), preEvalRootEnv) &&
            (preRandoms === undefined ||
              valuesEqual(getField(postState, FIELD_RANDOMS)!, preRandoms)) &&
            (preRandomState === undefined ||
              valuesEqual(getField(postState, FIELD_RANDOM_STATE)!, preRandomState)) &&
            (preClock === undefined || valuesEqual(getField(postState, FIELD_CLOCK)!, preClock)) &&
            (preExitCode === undefined ||
              valuesEqual(getField(postState, FIELDS.exitCode)!, preExitCode)) &&
            (preJobs === undefined || valuesEqual(getField(postState, RM_JOBS_FIELD)!, preJobs));
          saveRunModuleSubgraphSnapshot(subgraphKey, {
            entryState,
            rootFileId: mods[0].fileId,
            modCount: mods.length,
            postLibLinkState: recordedPostLibLinkState,
            postLibLinkMods: recordedPostLibLinkMods,
            postLibLinkIndex: recordedPostLibLinkIndex,
            preEvalObjectSize,
            preEvalEnvSize,
            rootEnvId: mod.env,
            evalCapPromiseId: evalCap.promise.id,
            evalCapResolveCellId: evalCap.resolveCellId,
            postLibEvalState: isPureEval ? postState : undefined,
            postLibEvalMods: isPureEval ? snapshotSubMods() : undefined,
            postEvalObjectSize: h.objectSize,
            postEvalEnvSize: h.environmentSize,
          });
        }
      }

      // ExecuteModule -> ProgramRunBody natively on the same NativeHeap!
      const flushed = flushModules();
      const bodyVal = getFieldOf(mod.node, FIELDS.body);
      const bodyCodeId = getNumber(getFieldOf(bodyVal, FIELDS.code));
      const moduleCtx = new NCtx(mod.env, mod.env, constants.noPrivateEnvironment, null, null);
      const bodyFrag = getHookFragment(
        natives,
        "ProgramRunBody@ProgramCode",
        [h.state, empty, bodyVal],
        bodyCodeId,
      );
      if (bodyFrag === null) {
        throw new TlaStepEngineFallback(`RunBody ${bodyCodeId} did not compile`);
      }
      const bodyResult = runFragment(bodyFrag, [moduleCtx, fromTla(bodyVal)]);
      if (bodyResult === ABRUPT) {
        throw new TlaStepEngineFallback(`RunBody ${bodyCodeId} threw`);
      }
      syncModulesAfterBody(flushed);

      if (mod.dfsAncestorIndex === myIndex) {
        for (;;) {
          const top = evalStack.pop()!;
          const topMod = mods[top - 1];
          topMod.status = "evaluated";
          topMod.cycleRoot = m;
          topMod.dirty = true;
          if (top === m) break;
        }
      }
    };
    innerEval(rootM);
    flushModules();
    fulfillCapabilityWithUndefined(evalCap);
    return evalCap.promise;
  });

  return natives;
};
