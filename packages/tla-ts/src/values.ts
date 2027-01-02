import type { Expression } from "./ast";
import {
  isVirtualMachineError,
  TlaAliasFormatError,
  TlaEvaluationError,
  TlaFeatureUnsupportedError,
  TlaModuleError,
  TlaArrayLimitError,
  TlaSequenceLimitError,
  TlaSetBoundError,
  TlaStoppedAttemptError,
} from "./errors";
import type { GraphReviver } from "./graph-codec";
import { getJavaHashCode } from "./java-hash";
import { prettyPrint } from "./pretty-print";
import { isEvalException, withProcessException } from "./tlc/messages";
import type { TlcVersion } from "./tlc/version";

export interface ModelValue {
  kind: "ModelValue";
  name: string;
  type: string | undefined;
  rank: number;
  hash: number;
  fingerprint: number;
}

export interface LazySet {
  enumerated?: SetValue;
  isCached?: boolean;
  flags?: number;
}

export interface SetValue {
  kind: "Set";
  elements: Value[];
  writtenElements: Value[] | undefined;
  hash: number;
  fingerprint: number;
  flags: number;
  fpCache: number;
  costNode?: number;
}

export interface MixedSetValue extends LazySet {
  kind: "MixedSet";
  elements: Value[];
}

export interface FunctionValue {
  kind: "Function";
  domain: Value[];
  range: Value[];
  hash: number;
  fingerprint: number;
  writtenKeys: Value[] | undefined;
  functionClass: "tuple" | "record" | undefined;
  shape: number;
  flags: number;
  fpCache: number;
  costModel?: ValueCostModel;
}

export interface IntervalValue {
  kind: "Interval";
  low: number;
  high: number;
}

interface InfiniteSetValue {
  kind: "InfiniteSet";
  name: "Nat" | "Int" | "STRING" | "Any";
}

interface SetCost {
  node: number | undefined;
  charges: ChargeTable;
  isConverted: boolean;
}

// A sixth field on RecordSetValue cost recset about 1.5% with no V8 mechanism found, so the cost model is one field.
interface CostedSet {
  cost: SetCost | undefined;
}

export interface SubsetValue extends LazySet, CostedSet {
  kind: "Subset";
  base: Value;
}

export interface KSubsetValue extends LazySet, CostedSet {
  kind: "KSubset";
  base: Value;
  size: number;
}

interface FunctionSetValue extends LazySet, CostedSet {
  kind: "FunctionSet";
  domain: Value;
  range: Value;
  hasFilter: boolean;
}

interface RecordSetValue extends LazySet, CostedSet {
  kind: "RecordSet";
  names: string[];
  sets: Value[];
  hasFilter: boolean;
}

interface ProductSetValue extends LazySet, CostedSet {
  kind: "ProductSet";
  factors: Value[];
  hasFilter: boolean;
}

export type CartesianProduct = FunctionSetValue | RecordSetValue | ProductSetValue;

interface SequenceSetValue extends LazySet {
  kind: "SequenceSet";
  base: Value;
}

export interface SetOperationValue extends LazySet, CostedSet {
  kind: "SetOperation";
  operator: "\\cup" | "\\cap" | "\\";
  left: Value;
  right: Value;
  hasFilter: boolean;
}

interface FilteredSetSource {
  names: string;
  predicate: string;
}

export interface FilteredSetValue extends LazySet {
  kind: "FilteredSet";
  base: Value;
  test: (element: Value, isMember: boolean) => boolean;
  isPassObserved?: true;
  startPass?: (isMaterialized: boolean) => FilterPass;
  charges?: ChargeTable;
  source?: FilteredSetSource;
  enumerateCompiled?: () => SetValue | undefined;
}

// TLC's SetPredValue#convertAndCache replaces inVal, which toString prints and CallStackTool copies, with the filtered elements.
export const getFilterInput = (value: FilteredSetValue) =>
  value.isCached && value.enumerated ? value.enumerated : value.base;

interface FilterPass {
  test: (element: Value) => boolean;
  end: () => void;
}

export interface UnionValue extends LazySet, CostedSet {
  kind: "Union";
  base: Value;
}

interface LazyFunctionParameter {
  name: string;
  domain: Value;
}

export interface LazyFunctionSource {
  parameters: LazyFunctionParameter[];
  body: string;
}

interface CostTable {
  secondary: number[];
  counted: number;
}

export interface ValueCostModel {
  costs: CostTable;
  node: number;
}

interface CostModel {
  charges: ChargeTable;
  node: number;
  chargeConstruction: (
    charges: ChargeTable,
    node: number,
    sets: Value[],
    knownSize: number | undefined,
    drawn?: number,
  ) => void;
}

export interface LazyFunctionValue {
  kind: "LazyFunction";
  domain: Value;
  // TLC's FcnLambdaValue#apply takes its caller's EvalControl.KeepLazy, and toFcnRcd, which omits it, uses the control it was built in.
  apply: (argument: Value, isKeepLazy?: boolean) => Value;
  boundTupleLengths?: (number | undefined)[];
  // Set when an application has an effect or is counted under -coverage, so converting to a tuple applies again as TLC does.
  isApplicationObserved: boolean;
  source?: LazyFunctionSource;
  enumerated?: FunctionValue;
  flags?: number;
}

interface OperatorFields {
  kind: "Operator";
  name: string;
  arity: number;
  call: (args: Value[]) => Value;
  expression?: Expression;
}

interface OpLambdaValue extends OperatorFields {
  javaClass: "OpLambdaValue";
}

interface MethodValue extends OperatorFields {
  javaClass: "MethodValue";
  signature: string;
}

export type OperatorValue = OpLambdaValue | MethodValue;

export interface CountedLazyFunctionValue extends LazyFunctionValue {
  costModel: CostModel;
}

interface LazyFunctionCopy extends LazyFunctionValue {
  original: LazyFunctionValue;
  path: Value[];
  depth: number;
  newValue: Value;
  applyBody: (argument: Value) => Value;
}

export type Value =
  | boolean
  | number
  | string
  | ModelValue
  | SetValue
  | MixedSetValue
  | FunctionValue
  | IntervalValue
  | InfiniteSetValue
  | SubsetValue
  | KSubsetValue
  | FunctionSetValue
  | RecordSetValue
  | ProductSetValue
  | SequenceSetValue
  | SetOperationValue
  | FilteredSetValue
  | UnionValue
  | LazyFunctionValue
  | OperatorValue;

export type ObjectValue = Exclude<Value, boolean | number | string>;

type ConvertibleSetValue =
  | MixedSetValue
  | SubsetValue
  | KSubsetValue
  | FunctionSetValue
  | RecordSetValue
  | ProductSetValue
  | SequenceSetValue
  | SetOperationValue
  | FilteredSetValue
  | UnionValue;

export const isCartesianProduct = (value: ObjectValue) =>
  value.kind === "FunctionSet" || value.kind === "RecordSet" || value.kind === "ProductSet";

const isLazySet = (value: ObjectValue): value is ConvertibleSetValue =>
  value.kind !== "ModelValue" &&
  value.kind !== "Set" &&
  value.kind !== "Function" &&
  value.kind !== "Interval" &&
  value.kind !== "InfiniteSet" &&
  value.kind !== "LazyFunction";

export const MAXIMUM_INTEGER = 2147483647;

// A set that TLC has normalized, which it prints in sorted order, or a record TLC has sorted.
const VALUE_NORMALIZED = 1;
export const VALUE_SCALAR_RANGE = 2;
// A value that compareWithItself walked, as TLC's equals and compareTo do once.
const VALUE_SELF_COMPARED = 4;
// A set or function that markNormalized walked, every set within which TLC has normalized.
const VALUE_DEEPLY_NORMALIZED = 8;
const VALUE_CANONICAL = 16;
const VALUE_KEYS_ORDERLESS = 32;
export const VALUE_PAGE = 64;
const VALUE_ENUMERATED_WITHIN = 128;
export const VALUE_LAZY_RANGE = 256;
const VALUE_NORMALIZE_ON_BUILD = 512;
const VALUE_MARK_ON_BUILD = 1024;
export const VALUE_UNSORTED = 2048;
export const VALUE_UNSHARED = 4096;
export const VALUE_TEXT_UNITS = 8192;

const SORTED_WITHIN = VALUE_SELF_COMPARED | VALUE_DEEPLY_NORMALIZED | VALUE_ENUMERATED_WITHIN;

export interface SharedParts {
  keys: Value[];
  items: Value[];
}

export abstract class LazyRangeFunction {
  fpCache = 0;
  abstract getSharedParts(): SharedParts | undefined;
  isDifferentFromBase?(base: FunctionValue): boolean | undefined;
}

export const markCanonical = (value: FunctionValue) => {
  value.flags |= VALUE_CANONICAL;
  return value;
};

export const isCanonical = (value: Value) =>
  typeof value === "object" && value.kind === "Function" && (value.flags & VALUE_CANONICAL) !== 0;

export const PAGE_BITS = 8;
export const PAGE_SIZE = 1 << PAGE_BITS;
export const WEAK_MAP_BITS = 2;
export const PROMISE_BITS = WEAK_MAP_BITS + PAGE_SIZE / 32;
export const WEAK_CLASS_BITS = PROMISE_BITS + PAGE_SIZE / 32;
export const ENTRY_CLASS_BITS = WEAK_CLASS_BITS + PAGE_SIZE / 32;
export const REJECTION_BITS = ENTRY_CLASS_BITS + PAGE_SIZE / 32;
export const CLOCK_BITS = REJECTION_BITS + PAGE_SIZE / 32;
export const EDGE_STARTS = CLOCK_BITS + PAGE_SIZE / 32;

const hasClassBits = (edges: Int32Array) => {
  for (let word = PROMISE_BITS; word < CLOCK_BITS; word++) {
    if (edges[word] !== 0) return true;
  }
  return false;
};

const hasAnyMaterializedRecord = (records: (Value | undefined)[]) => {
  for (let index = 0; index < records.length; index++) {
    if (records[index] !== undefined) return true;
  }
  return false;
};

const hasRejectionBits = (edges: Int32Array) => {
  for (let word = REJECTION_BITS; word < CLOCK_BITS; word++) {
    if (edges[word] !== 0) return true;
  }
  return false;
};

const hasClockBits = (edges: Int32Array) => {
  for (let word = CLOCK_BITS; word < EDGE_STARTS; word++) {
    if (edges[word] !== 0) return true;
  }
  return false;
};

export class CanonicalPage implements FunctionValue {
  readonly kind = "Function";
  domain: Value[];
  hash: number;
  fingerprint = 0;
  writtenKeys: Value[] | undefined = undefined;
  functionClass: FunctionValue["functionClass"] = "tuple";
  shape = 0;
  flags = VALUE_CANONICAL | VALUE_PAGE;
  fpCache = 0;
  edges: Int32Array;
  locations: (Int32Array | undefined)[];
  plans: (Int32Array | undefined)[];
  sources: Value[];
  records: (Value | undefined)[];
  hashes: Int32Array;
  fingerprints: Int32Array;
  makeRecord: (page: CanonicalPage, slot: number) => Value;
  writtenSlots: Int32Array | undefined;
  made: Value[] | undefined = undefined;
  origin: CanonicalPage | undefined = undefined;
  findStored: ((record: Value) => Value) | undefined = undefined;
  hasRejection: boolean;
  hasClock: boolean;
  hasClassBits: boolean;
  hasMaterializedRecords: boolean;

  constructor(
    edges: Int32Array,
    locations: (Int32Array | undefined)[],
    plans: (Int32Array | undefined)[],
    sources: Value[],
    records: (Value | undefined)[],
    hashes: Int32Array,
    fingerprints: Int32Array,
    hash: number,
    makeRecord: (page: CanonicalPage, slot: number) => Value,
    writtenSlots: Int32Array | undefined,
    source?: CanonicalPage,
  ) {
    this.domain = getIntervalDomain(records.length);
    this.hash = hash;
    this.edges = edges;
    this.locations = locations;
    this.plans = plans;
    this.sources = sources;
    this.records = records;
    this.hashes = hashes;
    this.fingerprints = fingerprints;
    this.makeRecord = makeRecord;
    this.writtenSlots = writtenSlots;
    this.hasRejection = source === undefined ? hasRejectionBits(edges) : source.hasRejection;
    this.hasClock = source === undefined ? hasClockBits(edges) : source.hasClock;
    this.hasClassBits = source === undefined ? hasClassBits(edges) : source.hasClassBits;
    this.hasMaterializedRecords = hasAnyMaterializedRecord(records);
  }

  get range(): Value[] {
    if (this.made !== undefined) return this.made;
    const made = this.records.map((record, slot) => record ?? makePageRecord(this, slot));
    this.records = made;
    this.made = made;
    this.hasMaterializedRecords = made.length > 0;
    return made;
  }
}

export const isCanonicalPage = (value: Value): value is CanonicalPage =>
  value instanceof CanonicalPage;

const makePageRecord = (page: CanonicalPage, slot: number): Value => {
  const made =
    page.origin === undefined ? page.makeRecord(page, slot) : getPageRecord(page.origin, slot);
  const isNormalized = (page.flags & VALUE_NORMALIZE_ON_BUILD) !== 0;
  const isMarked = (page.flags & VALUE_MARK_ON_BUILD) !== 0;
  const record =
    page.findStored === undefined || isNormalized || isMarked ? made : page.findStored(made);
  page.records[slot] = record;
  page.hasMaterializedRecords = true;
  if (isNormalized) normalizeDeeply(record);
  if (isMarked) markNormalized(record);
  return record;
};

export const getPageRecord = (page: CanonicalPage, slot: number) =>
  page.records[slot] ?? makePageRecord(page, slot);

export const isWrittenSlot = (page: CanonicalPage, slot: number) =>
  page.writtenSlots !== undefined && ((page.writtenSlots[slot >> 5] >>> (slot & 31)) & 1) === 1;

/** Whether any of the 32 slots from a multiple of 32 is written. */
export const hasWrittenSlots = (page: CanonicalPage, slot: number) =>
  page.writtenSlots !== undefined && page.writtenSlots[slot >> 5] !== 0;

const getSlotHash = (page: CanonicalPage, slot: number) => {
  const record = page.records[slot];
  return record !== undefined && isWrittenSlot(page, slot)
    ? getReadyHash(record)
    : page.hashes[slot];
};

export const getPageHash = (page: CanonicalPage) => {
  let hash = FUNCTION_HASH_SEED;
  for (let slot = 0; slot < page.records.length; slot++) {
    const record = page.records[slot];
    const slotHash =
      record !== undefined && isWrittenSlot(page, slot) ? getValueHash(record) : page.hashes[slot];
    if (slotHash === UNFINGERPRINTABLE_HASH) return UNFINGERPRINTABLE_HASH;
    hash = (hash + finalizeHash((TUPLE_KEY_HASH_MULS[slot] + slotHash) | 0)) | 0;
  }
  return hash;
};

const isPageHashReady = (page: CanonicalPage) =>
  page.hash !== UNREADY_HASH && page.hash !== UNFINGERPRINTABLE_HASH;

const writePageRecord = (page: CanonicalPage, slot: number, record: Value) =>
  writePageRecords(page, [slot], [record]);

export const writePageRecords = (page: CanonicalPage, slots: number[], values: Value[]) => {
  const writtenSlots = page.writtenSlots?.slice() ?? new Int32Array(PAGE_SIZE / 32);
  const records = page.records.slice();
  for (let index = 0; index < slots.length; index++) {
    const slot = slots[index];
    writtenSlots[slot >> 5] |= 1 << (slot & 31);
    records[slot] = values[index];
  }
  const written = new CanonicalPage(
    page.edges,
    page.locations,
    page.plans,
    page.sources,
    records,
    page.hashes,
    page.fingerprints,
    UNREADY_HASH,
    page.makeRecord,
    writtenSlots,
    page,
  );
  written.flags = VALUE_PAGE;
  written.origin = page.origin ?? page;
  return written;
};

export const truncatePage = (page: CanonicalPage, count: number) => {
  const writtenSlots = page.writtenSlots?.slice();
  let isWritten = false;
  if (writtenSlots !== undefined) {
    for (let slot = count; slot < page.records.length; slot++) {
      writtenSlots[slot >> 5] &= ~(1 << (slot & 31));
    }
    for (let word = 0; word < writtenSlots.length; word++) {
      isWritten ||= writtenSlots[word] !== 0;
    }
  }
  const truncated = new CanonicalPage(
    page.edges,
    page.locations,
    page.plans,
    page.sources,
    page.records.slice(0, count),
    page.hashes,
    page.fingerprints,
    UNREADY_HASH,
    page.makeRecord,
    isWritten ? writtenSlots : undefined,
    page,
  );
  truncated.flags = VALUE_PAGE;
  truncated.origin = page.origin ?? page;
  if (!isPageHashReady(page)) return truncated;
  let hash = page.hash;
  for (let slot = count; slot < page.records.length; slot++) {
    hash = (hash - getEntryContribution(getNumberHash(slot + 1), getSlotHash(page, slot))) | 0;
  }
  truncated.hash = hash;
  return truncated;
};

export const appendPageRecord = (page: CanonicalPage, record: Value) =>
  page.records.length === PAGE_SIZE
    ? createTuple(page.range.concat([record]))
    : writePageRecord(page, page.records.length, record);

export const isNormalizedSet = (set: SetValue | MixedSetValue) =>
  set.kind === "MixedSet" ? set.enumerated !== undefined : (set.flags & VALUE_NORMALIZED) !== 0;

export const setNormalized = (set: SetValue, isNormalized: boolean) => {
  set.flags = isNormalized ? set.flags | VALUE_NORMALIZED : set.flags & ~VALUE_NORMALIZED;
};

// TLC's SetEnumValue sorts itself as elements(), size(), compareTo or equals reads it, and member then searches it by halves.
export const markSortedSet = (value: Value) => {
  if (typeof value === "object" && value.kind === "Set") markSorted(value);
};

export const getSortedFiniteElements = (set: Value) => {
  markSortedSet(set);
  return toFiniteSet(set).elements;
};

export const DEFAULT_SET_BOUND = 1000000;
const VALUE_VEC_CAPACITY = 10;

let setBound = DEFAULT_SET_BOUND;

export const getSetBound = () => setBound;

export const getMaximumSetSize = () => Math.max(setBound, VALUE_VEC_CAPACITY);

export const getSetBoundMessage = () =>
  `Attempted to construct a set with too many elements (>${setBound}).`;

export const addBoundedElement = <Element>(elements: Element[], element: Element) => {
  if (elements.length === getMaximumSetSize()) throw new TlaSetBoundError(getSetBoundMessage());
  elements.push(element);
};

export const isBeyondSetBound = (value: Value): value is IntervalValue =>
  typeof value === "object" &&
  value.kind === "Interval" &&
  value.high - value.low >= getMaximumSetSize();

export const forEachElement = (
  elements: IntervalValue | Value[],
  visit: (element: Value) => void,
) => {
  if (Array.isArray(elements)) {
    for (let index = 0; index < elements.length; index++) visit(elements[index]);
    return;
  }
  for (let element = elements.low; element <= elements.high; element++) visit(element);
};
export const MINIMUM_INTEGER = -2147483648;
export const MAXIMUM_ENUMERATED_SUBSET_BASE = 30;
const MAXIMUM_BUILT_SUBSET_BASE = 20;
// V8's FixedArray::kMaxLength on Node 24, past which an array throws where TLC under its heap runs out of memory.
export const MAXIMUM_ARRAY_LENGTH = 2 ** 27;
export const MAXIMUM_JAVA_ARRAY_LENGTH = 2 ** 31 - 3;

const createAllocationError = (size: number) =>
  new TlaArrayLimitError(
    size,
    MAXIMUM_ARRAY_LENGTH,
    size > MAXIMUM_JAVA_ARRAY_LENGTH ? "Requested array size exceeds VM limit" : "Java heap space",
  );

export const isSetValue = (value: Value) =>
  typeof value === "object" &&
  value.kind !== "ModelValue" &&
  value.kind !== "Function" &&
  value.kind !== "LazyFunction" &&
  value.kind !== "Operator";

export const isReducibleSet = (value: Value): value is SetValue | MixedSetValue | IntervalValue =>
  typeof value === "object" &&
  (value.kind === "Set" || value.kind === "MixedSet" || value.kind === "Interval");

export const isFunctionValue = (value: Value): value is FunctionValue | LazyFunctionValue =>
  typeof value === "object" && (value.kind === "Function" || value.kind === "LazyFunction");

export const isModelValue = (value: Value): value is ModelValue =>
  typeof value === "object" && value.kind === "ModelValue";

export const isEnumeratedSet = (value: Value): value is SetValue | MixedSetValue =>
  typeof value === "object" && (value.kind === "Set" || value.kind === "MixedSet");

const describeKind = (value: Value) => {
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return "integer";
  if (typeof value === "string") return "string";
  if (value.kind === "ModelValue") return "model value";
  if (value.kind === "Operator") return "operator";
  return isSetValue(value) ? "set" : "function";
};

export const isTlcInteger = (value: number) =>
  Number.isInteger(value) && value <= MAXIMUM_INTEGER && value >= MINIMUM_INTEGER;

export const normalizeUnsortedFunction = (functionValue: FunctionValue) => {
  if ((functionValue.flags & VALUE_UNSORTED) === 0) return;
  const domain = functionValue.domain.slice();
  const range = functionValue.range.slice();
  sortPairsLikeFcnRcdValue(domain, range);
  for (let index = 0; index < domain.length; index++) {
    functionValue.domain[index] = domain[index];
    functionValue.range[index] = range[index];
  }
  functionValue.flags &= ~VALUE_UNSORTED;
};

export const forgetWrittenOrder = (functionValue: FunctionValue) => {
  normalizeUnsortedFunction(functionValue);
  functionValue.writtenKeys = undefined;
};

const setWrittenOrder = (functionValue: FunctionValue, keys: Value[]) => {
  functionValue.writtenKeys = keys;
  return functionValue;
};

const getWrittenKeys = (functionValue: FunctionValue) =>
  (functionValue.hash !== 0 || functionValue.fingerprint !== 0
    ? undefined
    : functionValue.writtenKeys) ?? functionValue.domain;

export const getPrintedCopy = (value: Value): Value => {
  if (typeof value !== "object") return value;
  if (value.kind === "Set") {
    const elements = value.elements.map(getPrintedCopy);
    return elements.every((element, index) => element === value.elements[index])
      ? value
      : { ...value, elements };
  }
  if (value.kind !== "Function" || (value.flags & VALUE_PAGE) !== 0) return value;
  const range = value.range.map(getPrintedCopy);
  const keys = getWrittenKeys(value);
  return keys === value.domain && range.every((item, index) => item === value.range[index])
    ? value
    : {
        ...value,
        range,
        hash: 0,
        fingerprint: 0,
        fpCache: 0,
        writtenKeys: keys === value.domain ? undefined : keys,
      };
};

const getKeyPositions = (domain: Value[]) => {
  const positions = new Map<Value, number>();
  for (let index = 0; index < domain.length; index++) {
    const key = domain[index];
    if (!positions.has(key)) positions.set(key, index);
  }
  return positions;
};

export const getWrittenPairs = (functionValue: FunctionValue): [Value, Value][] => {
  const keys = getWrittenKeys(functionValue);
  const domain = functionValue.domain;
  const range = functionValue.range;
  if (keys === domain) return domain.map((key, index) => [key, range[index]]);
  const positions = getKeyPositions(domain);
  return keys.map((key) => [key, range[positions.get(key) ?? -1]]);
};

export const getPrintedPairs = (functionValue: FunctionValue): [Value, Value][] =>
  functionValue.domain.every((key) => typeof key === "number")
    ? functionValue.domain.map((key, index) => [key, functionValue.range[index]])
    : getWrittenPairs(functionValue);

export const createWrittenRecord = (
  names: Value[],
  writtenIndexes: number[],
  writtenRange: Value[],
  writtenNames: Value[],
  shape = 0,
) => {
  // eslint-disable-next-line unicorn/no-new-array
  const range = new Array<Value>(writtenIndexes.length);
  for (let index = 0; index < writtenIndexes.length; index++) {
    range[index] = writtenRange[writtenIndexes[index]];
  }
  return setWrittenOrder(createSortedRecord(names, range, shape), writtenNames);
};

// TLC's SetOfRcdsValue#member, SetOfFcnsValue#member and FcnRcdValue#toRcd normalize the record or function they check in place, and compareTo and equals normalize both sides once they convert the other.
const forgetOwnWrittenOrder = (value: Value) => {
  if (typeof value !== "object" || value.kind !== "Function") return;
  forgetWrittenOrder(value);
  if (value.functionClass === "record") value.flags |= VALUE_NORMALIZED;
};

const isRecordDomain = (domain: Value[]) => {
  for (let index = 0; index < domain.length; index++) {
    if (typeof domain[index] !== "string") return false;
  }
  return true;
};

const isScalarValue = (value: Value) => typeof value !== "object" || value.kind === "ModelValue";

const hasCompoundKeys = (domain: Value[]) => {
  if (domain.length === 0) return false;
  const last = domain[domain.length - 1];
  return typeof last === "object" && last.kind !== "ModelValue";
};

const isRecordMismatch = (left: Value[], right: Value[]) =>
  left.length > 0 && right.length > 0 && isRecordDomain(left) !== isRecordDomain(right);

// TLC's RecordValue#equals and #compareTo fail on a value that doesn't convert to a record before they normalize the record.
const compareWrittenLikeTlc = (
  left: FunctionValue,
  right: FunctionValue,
  leftWrittenKeys: Value[] | undefined,
  rightWrittenKeys: Value[] | undefined,
  isEquality: boolean,
) => {
  left.writtenKeys = leftWrittenKeys;
  right.writtenKeys = rightWrittenKeys;
  stopFirstAttempt();
  return compareOrEqualLikeTlc(left, right, isEquality);
};

const hasUnequalPage = (left: Value[], right: Value[]) => {
  for (let index = 0; index < left.length; index++) {
    const leftPage = left[index];
    const rightPage = right[index];
    if (!isCanonicalPage(leftPage) || !isCanonicalPage(rightPage)) return false;
    if (!isPageHashReady(leftPage) || !isPageHashReady(rightPage)) return false;
    if (leftPage.hash !== rightPage.hash) return true;
  }
  return false;
};

const compareRanges = (leftRange: Value[], rightRange: Value[], isEquality: boolean): number => {
  const length = leftRange.length;
  for (let index = 0; index < length; index++) {
    const leftValue = leftRange[index];
    const rightValue = rightRange[index];
    if (leftValue === rightValue) {
      if (typeof leftValue !== "object") continue;
      if (leftValue instanceof SortedFunction && (leftValue.flags & VALUE_SELF_COMPARED) !== 0) {
        continue;
      }
      if (leftValue.kind !== "ModelValue") compareWithItself(leftValue, isEquality);
      continue;
    }
    if (typeof leftValue === "number" && typeof rightValue === "number") {
      return isEquality ? 1 : leftValue - rightValue;
    }
    if (typeof leftValue === "string" && typeof rightValue === "string") {
      return isEquality ? 1 : compareStrings(leftValue, rightValue);
    }
    if (typeof leftValue === "boolean" && typeof rightValue === "boolean") {
      return isEquality || leftValue ? 1 : -1;
    }
    let comparison: number;
    if (leftValue instanceof SortedFunction && rightValue instanceof SortedFunction) {
      comparison = compareFunctions(leftValue, rightValue, isEquality);
    } else if (
      isEquality &&
      isCanonicalPage(leftValue) &&
      isCanonicalPage(rightValue) &&
      hasUnequalPage(leftRange, rightRange)
    ) {
      return 1;
    } else {
      comparison = isEquality
        ? valuesEqual(leftValue, rightValue)
          ? 0
          : 1
        : compareValues(leftValue, rightValue);
    }
    if (comparison !== 0) return comparison;
  }
  return 0;
};

const areAligned = (left: SortedFunction, right: SortedFunction): boolean => {
  if (left.writtenKeys !== undefined || right.writtenKeys !== undefined) return false;
  const functionClass = left.functionClass;
  if (functionClass !== right.functionClass) return false;
  if (functionClass === "tuple") return true;
  const shape = left.shape;
  return shape > 0 && shape === right.shape && functionClass === "record";
};

const compareAligned = (left: SortedFunction, right: SortedFunction, isEquality: boolean) => {
  if (left.shape > 0 && left.functionClass === "record") {
    left.flags |= VALUE_NORMALIZED;
    right.flags |= VALUE_NORMALIZED;
  }
  const length = left.domain.length;
  const otherLength = right.domain.length;
  return length === otherLength
    ? compareRanges(left.range, right.range, isEquality)
    : length - otherLength;
};

// Deviation from TLC 1.7.4: compare domains before ranges to avoid false type errors on unequal domains (tlaplus/tlaplus#652).
const compareFunctions = (
  left: FunctionValue,
  right: FunctionValue,
  isEquality: boolean,
): number => {
  if (
    left instanceof SortedFunction &&
    right instanceof SortedFunction &&
    areAligned(left, right)
  ) {
    return compareAligned(left, right, isEquality);
  }
  if (left.functionClass === "record") left.flags |= VALUE_NORMALIZED;
  if (right.functionClass === "record") right.flags |= VALUE_NORMALIZED;
  const sharedFlags = left.flags & right.flags;
  if ((sharedFlags & VALUE_TEXT_UNITS) !== 0) {
    const leftText = (left as TextUnits).text;
    const rightText = (right as TextUnits).text;
    const length = leftText.length;
    if (length !== rightText.length) return length - rightText.length;
    if (leftText === rightText) return 0;
    if (isEquality) return 1;
    return leftText < rightText ? -1 : 1;
  }
  if (
    ((left.flags | right.flags) & VALUE_TEXT_UNITS) !== 0 &&
    left.functionClass === "tuple" &&
    right.functionClass === "tuple" &&
    left.writtenKeys === undefined &&
    right.writtenKeys === undefined
  ) {
    const leftIsText = (left.flags & VALUE_TEXT_UNITS) !== 0;
    const leftLen = leftIsText
      ? (left as TextUnits).length
      : (left.flags & VALUE_PAGE) !== 0
        ? (left as CanonicalPage).records.length
        : left.domain.length;
    const rightLen = !leftIsText
      ? (right as TextUnits).length
      : (right.flags & VALUE_PAGE) !== 0
        ? (right as CanonicalPage).records.length
        : right.domain.length;
    if (
      leftLen !== rightLen &&
      leftLen <= MAXIMUM_ARRAY_LENGTH &&
      rightLen <= MAXIMUM_ARRAY_LENGTH
    ) {
      return leftLen - rightLen;
    }
  }
  if ((sharedFlags & VALUE_PAGE) !== 0) {
    const leftPage = left as CanonicalPage;
    const rightPage = right as CanonicalPage;
    const length = leftPage.records.length;
    if (length !== rightPage.records.length) return length - rightPage.records.length;
    const leftWritten = leftPage.writtenSlots;
    const rightWritten = rightPage.writtenSlots;
    if ((leftPage.origin ?? leftPage) === (rightPage.origin ?? rightPage)) {
      if (leftWritten === undefined && rightWritten === undefined) return 0;
      const wordCount = (length + 31) >>> 5;
      for (let word = 0; word < wordCount; word++) {
        let mask = (leftWritten?.[word] ?? 0) | (rightWritten?.[word] ?? 0);
        while (mask !== 0) {
          const bit = mask & -mask;
          const slot = (word << 5) + 31 - Math.clz32(bit);
          mask ^= bit;
          if (slot >= length) break;
          const leftValue = getPageRecord(leftPage, slot);
          const rightValue = getPageRecord(rightPage, slot);
          if (leftValue === rightValue) {
            if (
              typeof leftValue === "object" &&
              leftValue.kind !== "ModelValue" &&
              !(
                (leftValue.kind === "Function" || leftValue.kind === "Set") &&
                (leftValue.flags & VALUE_SELF_COMPARED) !== 0
              )
            ) {
              compareWithItself(leftValue, isEquality);
            }
            continue;
          }
          const valueComparison = isEquality
            ? valuesEqual(leftValue, rightValue)
              ? 0
              : 1
            : compareValues(leftValue, rightValue);
          if (valueComparison !== 0) return valueComparison;
        }
      }
      return 0;
    }
    if (
      leftWritten === undefined &&
      rightWritten === undefined &&
      areSameIntegers(leftPage.edges, rightPage.edges) &&
      areSameReferences(leftPage.sources, rightPage.sources)
    ) {
      return 0;
    }
    if (
      isEquality &&
      leftPage.hash !== 0 &&
      rightPage.hash !== 0 &&
      leftPage.hash !== UNFINGERPRINTABLE_HASH &&
      rightPage.hash !== UNFINGERPRINTABLE_HASH &&
      leftPage.hash !== rightPage.hash
    ) {
      return 1;
    }
    if (
      isEquality &&
      leftPage.fingerprint !== 0 &&
      rightPage.fingerprint !== 0 &&
      leftPage.fingerprint !== rightPage.fingerprint
    ) {
      return 1;
    }
    const isSameRealm =
      leftPage.edges[0] === rightPage.edges[0] && leftPage.edges[1] === rightPage.edges[1];
    for (let slot = 0; slot < length; slot++) {
      const leftRec = leftPage.records[slot];
      const rightRec = rightPage.records[slot];
      if (leftRec !== undefined && leftRec === rightRec) {
        if (
          typeof leftRec === "object" &&
          leftRec.kind !== "ModelValue" &&
          !(
            (leftRec.kind === "Function" || leftRec.kind === "Set") &&
            (leftRec.flags & VALUE_SELF_COMPARED) !== 0
          )
        ) {
          compareWithItself(leftRec, isEquality);
        }
        continue;
      }
      const leftWrittenSlot = isWrittenSlot(leftPage, slot);
      const rightWrittenSlot = isWrittenSlot(rightPage, slot);
      if (
        isSameRealm &&
        leftPage.sources[slot] === rightPage.sources[slot] &&
        !leftWrittenSlot &&
        !rightWrittenSlot &&
        areSameEdges(leftPage.edges, rightPage.edges, slot)
      ) {
        continue;
      }
      if (isEquality && !leftWrittenSlot && !rightWrittenSlot) {
        const lh = leftPage.hashes[slot];
        const rh = rightPage.hashes[slot];
        if (
          lh !== 0 &&
          rh !== 0 &&
          lh !== UNFINGERPRINTABLE_HASH &&
          rh !== UNFINGERPRINTABLE_HASH &&
          lh !== rh
        ) {
          return 1;
        }
        const lf = leftPage.fingerprints[slot];
        const rf = rightPage.fingerprints[slot];
        if (lf !== 0 && rf !== 0 && lf !== rf) return 1;
      }
      const leftValue = leftRec ?? makePageRecord(leftPage, slot);
      const rightValue = rightRec ?? makePageRecord(rightPage, slot);
      if (leftValue === rightValue) continue;
      const valueComparison = isEquality
        ? valuesEqual(leftValue, rightValue)
          ? 0
          : 1
        : compareValues(leftValue, rightValue);
      if (valueComparison !== 0) return valueComparison;
    }
    return 0;
  }
  const leftWrittenKeys = left.writtenKeys;
  const rightWrittenKeys = right.writtenKeys;
  const leftShape = left.shape;
  if (
    !(
      leftShape > 0 &&
      leftShape === right.shape &&
      leftWrittenKeys === undefined &&
      rightWrittenKeys === undefined
    )
  ) {
    if (leftWrittenKeys !== undefined || rightWrittenKeys !== undefined) {
      if (literalSort === "building") {
        throw new TlaEvaluationError("The set literal holds a function in written order");
      }
      normalizeUnsortedFunction(left);
      normalizeUnsortedFunction(right);
      if (leftWrittenKeys !== undefined) left.writtenKeys = undefined;
      if (rightWrittenKeys !== undefined) right.writtenKeys = undefined;
    }
    if (
      (left.costModel !== undefined || right.costModel !== undefined) &&
      left.functionClass !== right.functionClass
    ) {
      return compareWrittenLikeTlc(left, right, leftWrittenKeys, rightWrittenKeys, isEquality);
    }
    const leftDomain = left.domain;
    const rightDomain = right.domain;
    if (leftDomain.length !== rightDomain.length) {
      return isRecordMismatch(leftDomain, rightDomain)
        ? compareWrittenLikeTlc(left, right, leftWrittenKeys, rightWrittenKeys, isEquality)
        : leftDomain.length - rightDomain.length;
    }
    const isBothTuples = left.functionClass === "tuple" && right.functionClass === "tuple";
    let isSameRecordShape = isBothTuples;
    if (!isBothTuples) {
      const resolvedLeftShape =
        leftShape > 0 ? leftShape : left.functionClass === "record" ? getShape(left) : 0;
      isSameRecordShape =
        resolvedLeftShape > 0 &&
        resolvedLeftShape ===
          (right.shape > 0 ? right.shape : right.functionClass === "record" ? getShape(right) : 0);
    }
    if (!isSameRecordShape && leftDomain !== rightDomain) {
      for (let index = 0; index < leftDomain.length; index++) {
        const leftKey = leftDomain[index];
        const rightKey = rightDomain[index];
        if (typeof leftKey !== typeof rightKey) {
          return compareWrittenLikeTlc(left, right, leftWrittenKeys, rightWrittenKeys, isEquality);
        }
        if (leftKey === rightKey && typeof leftKey !== "object") continue;
        const keyComparison = isEquality
          ? typeof leftKey !== "object"
            ? 1
            : valuesEqual(leftKey, rightKey)
              ? 0
              : 1
          : compareValues(leftKey, rightKey);
        if (keyComparison === 0) continue;
        // TLC compares a model value key with a tuple's or record's keys as an integer or a string, which fails.
        return isModelValue(leftKey) === isModelValue(rightKey)
          ? keyComparison
          : compareWrittenLikeTlc(left, right, leftWrittenKeys, rightWrittenKeys, isEquality);
      }
    } else if (!isSameRecordShape && hasCompoundKeys(leftDomain)) {
      for (let index = 0; index < leftDomain.length; index++) {
        const key = leftDomain[index];
        if (
          typeof key !== "object" ||
          ((key.kind === "Function" || key.kind === "Set") &&
            (key.flags & VALUE_SELF_COMPARED) !== 0)
        ) {
          continue;
        }
        compareWithItself(key, isEquality);
      }
    }
  }
  return compareRanges(left.range, right.range, isEquality);
};

const compareSets = (left: SetValue, right: SetValue) => {
  if (literalSort !== "building") {
    markSorted(left);
    markSorted(right);
  }
  const leftElements = left.elements;
  const rightElements = right.elements;
  if (leftElements.length !== rightElements.length)
    return leftElements.length - rightElements.length;
  for (let index = 0; index < leftElements.length; index++) {
    const comparison = compareValues(leftElements[index], rightElements[index]);
    if (comparison !== 0) return comparison;
  }
  return 0;
};

const areSetsEqual = (left: SetValue, right: SetValue) => {
  if (literalSort !== "building") {
    markSorted(left);
    markSorted(right);
  }
  const leftElements = left.elements;
  const rightElements = right.elements;
  if (leftElements.length !== rightElements.length) return false;
  for (let index = 0; index < leftElements.length; index++) {
    const leftElement = leftElements[index];
    const rightElement = rightElements[index];
    const isEqual =
      typeof leftElement === "object"
        ? valuesEqual(leftElement, rightElement)
        : compareValues(leftElement, rightElement) === 0;
    if (!isEqual) return false;
  }
  return true;
};

const getModelValueType = (value: Value) => (isModelValue(value) ? value.type : undefined);

const describeModelValueTypes = (left: Value, right: Value, isEquality: boolean) => {
  const action = getComparisonVerb(isEquality);
  if (isModelValue(left) && isModelValue(right)) {
    return `Attempted to ${action} the differently-typed model values ${prettyPrint(formatValue(left))} and ${prettyPrint(formatValue(right))}`;
  }
  if (getModelValueType(left) !== undefined) {
    return `Attempted to ${action}${isEquality ? "" : " the"} typed model value ${prettyPrint(formatValue(left))} and non-model value\n${prettyPrint(formatValue(right))}`;
  }
  return `Attempted to ${action} the typed model value ${prettyPrint(formatValue(right))} and the non-model value\n${prettyPrint(formatValue(left))}`;
};

const checkModelValueTypes = (left: Value, right: Value, isEquality: boolean) => {
  const leftType = getModelValueType(left);
  const rightType = getModelValueType(right);
  if (leftType === undefined && rightType === undefined) return;
  if (
    isModelValue(left) &&
    isModelValue(right) &&
    (leftType === undefined || rightType === undefined || leftType === rightType)
  ) {
    return;
  }
  throw createAttemptError(describeModelValueTypes, left, right, isEquality);
};

export interface LazyStringList {
  readonly length: number;
  get(index: number): string;
}

interface IndexedStringBatch {
  readonly baseRank: number;
  readonly count: number;
  readonly texts: readonly string[] | undefined;
  readonly lazyTexts: LazyStringList | undefined;
  readonly slots: Int32Array;
  readonly mask: number;
  readonly skipped: Int32Array;
}

interface PlainStringSegment {
  readonly baseRank: number;
  readonly texts: readonly string[];
  readonly hashes?: readonly number[] | Int32Array;
}

interface StringOrder {
  ranks: Map<string, number>;
  batches: IndexedStringBatch[];
  segments: (PlainStringSegment | IndexedStringBatch)[];
  tailBase: number;
  tailTexts: string[];
  tailHashes: number[];
  totalCount: number;
  searchRank: number | undefined;
  unorderedString: string | undefined;
}

export const hashUniqueString = (text: string): number => {
  const len = text.length;
  let h = (2166136261 ^ len) | 0;
  if (len <= 16) {
    for (let i = 0; i < len; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  } else {
    for (let i = 0; i < 8; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    for (let i = len - 8; i < len; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h;
};

const uniqueStringHashesCache = new WeakMap<
  readonly string[],
  { readonly len: number; readonly hashes: Int32Array }
>();

export const registerUniqueStringHashes = (texts: readonly string[], hashes: Int32Array): void => {
  uniqueStringHashesCache.set(texts, { len: texts.length, hashes });
};

const getUniqueStringHashes = (texts: readonly string[]): Int32Array => {
  const len = texts.length;
  const cached = uniqueStringHashesCache.get(texts);
  if (cached !== undefined && cached.len === len) return cached.hashes;
  const hashes = new Int32Array(len);
  for (let i = 0; i < len; i++) hashes[i] = hashUniqueString(texts[i]);
  uniqueStringHashesCache.set(texts, { len, hashes });
  return hashes;
};

const uniqueStringIndexCache = new WeakMap<
  readonly string[],
  { readonly len: number; readonly slots: Int32Array | null }
>();

export const buildUniqueStringIndex = (texts: readonly string[]): Int32Array | undefined => {
  const len = texts.length;
  if (len === 0) return undefined;
  const cached = uniqueStringIndexCache.get(texts);
  if (cached !== undefined && cached.len === len) {
    return cached.slots ?? undefined;
  }
  let cap = 16;
  const needed = len * 2;
  while (cap < needed) cap <<= 1;
  const mask = cap - 1;
  const slots = new Int32Array(cap);
  const hashes = new Int32Array(len);
  for (let i = 0; i < len; i++) {
    const text = texts[i];
    const h = hashUniqueString(text);
    hashes[i] = h;
    let slot = h & mask;
    for (;;) {
      const entry = slots[slot];
      if (entry === 0) {
        slots[slot] = i + 1;
        break;
      }
      if (texts[entry - 1] === text) {
        uniqueStringIndexCache.set(texts, { len, slots: null });
        return undefined;
      }
      slot = (slot + 1) & mask;
    }
  }
  uniqueStringHashesCache.set(texts, { len, hashes });
  uniqueStringIndexCache.set(texts, { len, slots });
  return slots;
};

const countLessThan = (sorted: Int32Array, value: number): number => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

const probeStringIndex = (
  texts: readonly string[],
  slots: Int32Array,
  mask: number,
  target: string,
  hash: number,
): number => {
  let slot = hash & mask;
  for (;;) {
    const entry = slots[slot];
    if (entry === 0) return -1;
    const idx = entry - 1;
    if (texts[idx] === target) return idx;
    slot = (slot + 1) & mask;
  }
};

const probeLazyStringIndex = (
  texts: LazyStringList,
  slots: Int32Array,
  mask: number,
  target: string,
  hash: number,
): number => {
  let slot = hash & mask;
  for (;;) {
    const entry = slots[slot];
    if (entry === 0) return -1;
    const idx = entry - 1;
    if (texts.get(idx) === target) return idx;
    slot = (slot + 1) & mask;
  }
};

const createStringOrder = (): StringOrder => ({
  ranks: new Map(),
  batches: [],
  segments: [],
  tailBase: 0,
  tailTexts: [],
  tailHashes: [],
  totalCount: 0,
  searchRank: undefined,
  unorderedString: undefined,
});

const stringOrder = createStringOrder();

const lookupBatchRank = (text: string): number | undefined => {
  const batches = stringOrder.batches;
  const hash = hashUniqueString(text);
  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b];
    const idx =
      batch.lazyTexts !== undefined
        ? probeLazyStringIndex(batch.lazyTexts, batch.slots, batch.mask, text, hash)
        : probeStringIndex(batch.texts!, batch.slots, batch.mask, text, hash);
    if (idx !== -1) {
      const rank =
        batch.skipped.length === 0
          ? batch.baseRank + idx
          : batch.baseRank + idx - countLessThan(batch.skipped, idx);
      stringOrder.ranks.set(text, rank);
      return rank;
    }
  }
  return undefined;
};

const hasStringInBatches = (text: string): boolean => {
  const batches = stringOrder.batches;
  const hash = hashUniqueString(text);
  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b];
    const idx =
      batch.lazyTexts !== undefined
        ? probeLazyStringIndex(batch.lazyTexts, batch.slots, batch.mask, text, hash)
        : probeStringIndex(batch.texts!, batch.slots, batch.mask, text, hash);
    if (idx !== -1) return true;
  }
  return false;
};

const hasStringRank = (text: string): boolean =>
  stringOrder.ranks.has(text) || (stringOrder.batches.length > 0 && hasStringInBatches(text));

const lookupStringRank = (text: string): number | undefined => {
  const rank = stringOrder.ranks.get(text);
  if (rank !== undefined) return rank;
  return stringOrder.batches.length === 0 ? undefined : lookupBatchRank(text);
};

export interface StringInterner {
  (text: string): void;
  internUniqueBatch?: (
    texts: readonly string[],
    precomputedSlots?: Int32Array,
    lazyTexts?: LazyStringList,
  ) => void;
}

let stringOrderEpoch = 0;

export const getStringOrderEpoch = () => stringOrderEpoch;

export const resetStringOrder = (): StringInterner => {
  stringOrderEpoch++;
  const ranks = new Map<string, number>();
  const batches: IndexedStringBatch[] = [];
  const segments: (PlainStringSegment | IndexedStringBatch)[] = [];
  const tailTexts: string[] = [];
  const tailHashes: number[] = [];
  stringOrder.ranks = ranks;
  stringOrder.batches = batches;
  stringOrder.segments = segments;
  stringOrder.tailBase = 0;
  stringOrder.tailTexts = tailTexts;
  stringOrder.tailHashes = tailHashes;
  stringOrder.totalCount = 0;
  stringOrder.searchRank = undefined;
  stringOrder.unorderedString = undefined;
  modelValues.clear();
  isTypedModelValueCreated = false;
  hasStreamedSet = false;
  const intern: StringInterner = (text: string) => {
    if (!hasStringRank(text)) {
      ranks.set(text, stringOrder.totalCount++);
      stringOrder.tailTexts.push(text);
      stringOrder.tailHashes.push(hashUniqueString(text));
    }
  };
  intern.internUniqueBatch = (
    texts: readonly string[],
    precomputedSlots?: Int32Array,
    lazyTexts?: LazyStringList,
  ) => {
    const len = lazyTexts !== undefined ? lazyTexts.length : texts.length;
    if (len === 0) return;
    const total = stringOrder.totalCount;
    const slots =
      len >= 256
        ? (precomputedSlots ??
          (lazyTexts === undefined && len >= 4096 && len > total * 2
            ? buildUniqueStringIndex(texts)
            : undefined))
        : undefined;
    if (slots !== undefined) {
      if (stringOrder.tailTexts.length > 0) {
        segments.push({
          baseRank: stringOrder.tailBase,
          texts: stringOrder.tailTexts,
          hashes:
            stringOrder.tailHashes.length === stringOrder.tailTexts.length
              ? stringOrder.tailHashes
              : undefined,
        });
        stringOrder.tailTexts = [];
        stringOrder.tailHashes = [];
      }
      const mask = slots.length - 1;
      const skippedList: number[] = [];
      if (len > total) {
        for (let s = 0; s < segments.length; s++) {
          const seg = segments[s];
          if ("slots" in seg) {
            const segLazy = seg.lazyTexts;
            const segTexts = seg.texts;
            const segLen = segLazy !== undefined ? segLazy.length : segTexts!.length;
            const segHashes =
              segLazy === undefined && segLen >= 16 ? getUniqueStringHashes(segTexts!) : undefined;
            const segSkipped = seg.skipped;
            let skipPos = 0;
            const skipLen = segSkipped.length;
            for (let i = 0; i < segLen; i++) {
              if (skipPos < skipLen && segSkipped[skipPos] === i) {
                skipPos++;
                continue;
              }
              const text = segLazy !== undefined ? segLazy.get(i) : segTexts![i];
              const hash = segHashes !== undefined ? segHashes[i] : hashUniqueString(text);
              const idx =
                lazyTexts !== undefined
                  ? probeLazyStringIndex(lazyTexts, slots, mask, text, hash)
                  : probeStringIndex(texts, slots, mask, text, hash);
              if (idx !== -1) skippedList.push(idx);
            }
          } else {
            const segTexts = seg.texts;
            const segHashes =
              seg.hashes ?? (segTexts.length >= 16 ? getUniqueStringHashes(segTexts) : undefined);
            for (let i = 0; i < segTexts.length; i++) {
              const text = segTexts[i];
              const hash = segHashes !== undefined ? segHashes[i] : hashUniqueString(text);
              const idx =
                lazyTexts !== undefined
                  ? probeLazyStringIndex(lazyTexts, slots, mask, text, hash)
                  : probeStringIndex(texts, slots, mask, text, hash);
              if (idx !== -1) skippedList.push(idx);
            }
          }
        }
        if (skippedList.length > 1) skippedList.sort((a, b) => a - b);
      } else {
        const batchCount = batches.length;
        const hasRanks = ranks.size > 0;
        const textHashes =
          lazyTexts === undefined && len >= 16 ? getUniqueStringHashes(texts) : undefined;
        if (batchCount === 1) {
          const batch0 = batches[0];
          const bLazy = batch0.lazyTexts;
          const bTexts = batch0.texts;
          const bSlots = batch0.slots;
          const bMask = batch0.mask;
          for (let i = 0; i < len; i++) {
            const text = lazyTexts !== undefined ? lazyTexts.get(i) : texts[i];
            if (hasRanks && ranks.has(text)) {
              skippedList.push(i);
              continue;
            }
            const hash = textHashes !== undefined ? textHashes[i] : hashUniqueString(text);
            const idx =
              bLazy !== undefined
                ? probeLazyStringIndex(bLazy, bSlots, bMask, text, hash)
                : probeStringIndex(bTexts!, bSlots, bMask, text, hash);
            if (idx !== -1) skippedList.push(i);
          }
        } else {
          for (let i = 0; i < len; i++) {
            const text = lazyTexts !== undefined ? lazyTexts.get(i) : texts[i];
            if (hasRanks && ranks.has(text)) {
              skippedList.push(i);
              continue;
            }
            if (batchCount > 0) {
              const hash = textHashes !== undefined ? textHashes[i] : hashUniqueString(text);
              for (let b = 0; b < batchCount; b++) {
                const batch = batches[b];
                const idx =
                  batch.lazyTexts !== undefined
                    ? probeLazyStringIndex(batch.lazyTexts, batch.slots, batch.mask, text, hash)
                    : probeStringIndex(batch.texts!, batch.slots, batch.mask, text, hash);
                if (idx !== -1) {
                  skippedList.push(i);
                  break;
                }
              }
            }
          }
        }
      }
      const skipped = Int32Array.from(skippedList);
      const count = len - skipped.length;
      const batch: IndexedStringBatch = {
        baseRank: total,
        count,
        texts: lazyTexts !== undefined ? undefined : texts,
        lazyTexts,
        slots,
        mask,
        skipped,
      };
      batches.push(batch);
      segments.push(batch);
      const nextTotal = total + count;
      stringOrder.tailBase = nextTotal;
      stringOrder.totalCount = nextTotal;
      return;
    }
    const tail = stringOrder.tailTexts;
    const tHashes = stringOrder.tailHashes;
    const textHashes =
      lazyTexts === undefined && len >= 16 ? getUniqueStringHashes(texts) : undefined;
    if (batches.length === 0 && len >= 256 && total <= 32768) {
      let rank = total;
      if (rank === 0) {
        for (let i = 0; i < len; i++) {
          const text = lazyTexts !== undefined ? lazyTexts.get(i) : texts[i];
          ranks.set(text, rank++);
          tail.push(text);
          tHashes.push(textHashes !== undefined ? textHashes[i] : hashUniqueString(text));
        }
        stringOrder.totalCount = rank;
        return;
      }
      for (let i = 0; i < len; i++) {
        const text = lazyTexts !== undefined ? lazyTexts.get(i) : texts[i];
        if (ranks.has(text)) continue;
        ranks.set(text, rank++);
        tail.push(text);
        tHashes.push(textHashes !== undefined ? textHashes[i] : hashUniqueString(text));
      }
      stringOrder.totalCount = rank;
      return;
    }
    const batchCount = batches.length;
    let rank = stringOrder.totalCount;
    for (let i = 0; i < len; i++) {
      const text = lazyTexts !== undefined ? lazyTexts.get(i) : texts[i];
      if (ranks.has(text)) continue;
      if (batchCount > 0) {
        const hash = textHashes !== undefined ? textHashes[i] : hashUniqueString(text);
        let found = false;
        for (let b = 0; b < batchCount; b++) {
          const batch = batches[b];
          const idx =
            batch.lazyTexts !== undefined
              ? probeLazyStringIndex(batch.lazyTexts, batch.slots, batch.mask, text, hash)
              : probeStringIndex(batch.texts!, batch.slots, batch.mask, text, hash);
          if (idx !== -1) {
            found = true;
            break;
          }
        }
        if (found) continue;
        ranks.set(text, rank++);
        tail.push(text);
        tHashes.push(hash);
        continue;
      }
      ranks.set(text, rank++);
      tail.push(text);
      tHashes.push(textHashes !== undefined ? textHashes[i] : hashUniqueString(text));
    }
    stringOrder.totalCount = rank;
  };
  return intern;
};

export const setStringOrder = (texts: Iterable<string>) => {
  const intern = resetStringOrder();
  for (const text of texts) intern(text);
};

export const freezeStringOrder = () => {
  stringOrder.searchRank = stringOrder.totalCount;
  stringOrder.unorderedString = undefined;
};

export const thawStringOrder = () => {
  stringOrder.searchRank = undefined;
  stringOrder.unorderedString = undefined;
};

export const truncateStringOrder = (count: number) => {
  if (count >= stringOrder.totalCount) return;
  if (count >= stringOrder.tailBase) {
    const keep = count - stringOrder.tailBase;
    const tail = stringOrder.tailTexts;
    const ranks = stringOrder.ranks;
    for (let i = keep; i < tail.length; i++) ranks.delete(tail[i]);
    tail.length = keep;
    stringOrder.totalCount = count;
    return;
  }
  const kept = getRankedStrings(0).slice(0, count);
  setStringOrder(kept);
};

export const getUnorderedString = () => stringOrder.unorderedString;

let isVersion174 = false;

export const shouldCheckProductEmptiness = () => !isVersion174;

const printing = { isExpanded: true, isViewPrinted: false };

export const isLazyValueExpanded = () => printing.isExpanded;

interface ValueOptions {
  version?: TlcVersion;
  maxSetSize?: number;
  isLazyValueExpanded?: boolean;
  isViewPrinted?: boolean;
}

export const setValueOptions = (options: ValueOptions) => {
  isVersion174 = options.version === "1.7.4";
  setBound = options.maxSetSize ?? DEFAULT_SET_BOUND;
  printing.isExpanded = options.isLazyValueExpanded ?? true;
  printing.isViewPrinted = options.isViewPrinted ?? false;
};

const viewTexts = new WeakMap<Record<string, Value>, (level: number | undefined) => string>();

export const setViewText = (
  state: Record<string, Value>,
  getText: (level: number | undefined) => string,
) => {
  if (printing.isViewPrinted) viewTexts.set(state, getText);
  return state;
};

const aliasNames = new WeakMap<Record<string, Value>, string>();
const aliasedStates = new WeakMap<Record<string, Value>, () => Record<string, Value>>();

export const ALIAS_EVAL_ERROR = "_ALIASEvalError";

export const setAliasName = (state: Record<string, Value>, alias: string) => {
  aliasNames.set(state, alias);
  return state;
};

export const setAliasedState = (
  record: Record<string, Value>,
  getState: () => Record<string, Value>,
) => {
  aliasedStates.set(record, getState);
  return record;
};

export const getDiffBase = (state: Record<string, Value>, previous: Record<string, Value>) =>
  aliasedStates.has(state) ? previous : (aliasedStates.get(previous)?.() ?? previous);

export const rankString = (text: string) => {
  if (lookupStringRank(text) === undefined) {
    stringOrder.ranks.set(text, stringOrder.totalCount++);
    stringOrder.tailTexts.push(text);
  }
  return text;
};

export const getStringRank = (text: string) => {
  let rank = lookupStringRank(text);
  if (rank === undefined) {
    rank = stringOrder.totalCount++;
    stringOrder.ranks.set(text, rank);
    stringOrder.tailTexts.push(text);
  }
  return rank;
};

export const getRankedCount = () => stringOrder.totalCount;

export const getRankedStrings = (start = 0): string[] => {
  const tailBase = stringOrder.tailBase;
  if (start >= tailBase) return stringOrder.tailTexts.slice(start - tailBase);
  const out: string[] = [];
  const segments = stringOrder.segments;
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s];
    if ("slots" in seg) {
      const segEnd = seg.baseRank + seg.count;
      if (segEnd <= start) continue;
      const segLazy = seg.lazyTexts;
      const segTexts = seg.texts;
      const segLen = segLazy !== undefined ? segLazy.length : segTexts!.length;
      const segSkipped = seg.skipped;
      let skipPos = 0;
      const skipLen = segSkipped.length;
      let rank = seg.baseRank;
      for (let i = 0; i < segLen; i++) {
        if (skipPos < skipLen && segSkipped[skipPos] === i) {
          skipPos++;
          continue;
        }
        if (rank >= start) out.push(segLazy !== undefined ? segLazy.get(i) : segTexts![i]);
        rank++;
      }
    } else {
      const segTexts = seg.texts;
      const segEnd = seg.baseRank + segTexts.length;
      if (segEnd <= start) continue;
      const from = start > seg.baseRank ? start - seg.baseRank : 0;
      for (let i = from; i < segTexts.length; i++) out.push(segTexts[i]);
    }
  }
  const tail = stringOrder.tailTexts;
  for (let i = 0; i < tail.length; i++) out.push(tail[i]);
  return out;
};

const compareStrings = (left: string, right: string) => {
  if (left === right) return 0;
  const ranks = stringOrder.ranks;
  let leftRank = ranks.get(left);
  if (leftRank === undefined && stringOrder.batches.length > 0) leftRank = lookupBatchRank(left);
  let rightRank = ranks.get(right);
  if (rightRank === undefined && stringOrder.batches.length > 0) rightRank = lookupBatchRank(right);
  const searchRank = stringOrder.searchRank;
  if (
    searchRank !== undefined &&
    (leftRank === undefined || leftRank >= searchRank) &&
    (rightRank === undefined || rightRank >= searchRank)
  ) {
    stringOrder.unorderedString ??= left;
  }
  if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank;
  if (leftRank !== undefined) return -1;
  if (rightRank !== undefined) return 1;
  return left < right ? -1 : 1;
};

export const isOverriddenSet = (value: Value): value is InfiniteSetValue | SequenceSetValue =>
  typeof value === "object" && (value.kind === "InfiniteSet" || value.kind === "SequenceSet");

const isOverriddenComparison = (left: Value, right: Value) =>
  (isOverriddenSet(left) || isOverriddenSet(right)) &&
  !(
    typeof left === "object" &&
    left.kind === "SequenceSet" &&
    typeof right === "object" &&
    right.kind === "SequenceSet"
  );

// TLC formats a message as it throws, which can run a spec's Print, so a first attempt that may be retried defers it.
let attempt: "none" | "deferring" | "stopping" = "none";
// V8 frees an array's backing store when its length drops to 0, so the log keeps its own count and clears slots in place.
const attemptSortedSets: Array<SetValue | undefined> = [];
let attemptSortedCount = 0;

const markSorted = (set: SetValue) => {
  if ((set.flags & VALUE_NORMALIZED) !== 0) return;
  set.flags |= VALUE_NORMALIZED;
  if (attempt === "stopping") attemptSortedSets[attemptSortedCount++] = set;
  const elements = set.writtenElements ?? set.elements;
  if (elements.length > 1 && (hasTypedModelValues() || hasUnsortedPart(elements))) {
    sortComparedElements(elements);
  }
};

const hasUnsortedPart = (elements: Value[]): boolean => {
  for (let index = 0; index < elements.length; index++) {
    const element = elements[index];
    if (typeof element !== "object" || (element.kind !== "Set" && element.kind !== "Function")) {
      continue;
    }
    if ((element.flags & SORTED_WITHIN) !== 0 || isHashed(element)) continue;
    if (element.kind === "Set") {
      if ((element.flags & VALUE_NORMALIZED) === 0 || hasUnsortedPart(element.elements))
        return true;
    } else if (
      element.writtenKeys !== undefined ||
      (hasCompoundKeys(element.domain) && hasUnsortedPart(element.domain)) ||
      ((element.flags & VALUE_SCALAR_RANGE) === 0 && hasUnsortedPart(element.range))
    ) {
      return true;
    }
  }
  return false;
};

// TLC's ValueVec#sort compares the elements it sorts, and a comparison sorts each set it reaches in place, which decides the order a symmetry permutes a set in.
const sortComparedElements = (elements: Value[]) => {
  for (let index = 0; index < elements.length; index++) {
    const element = elements[index];
    if (typeof element === "object" && element.kind !== "ModelValue") {
      sortConvertedLiteral(elements);
      return;
    }
  }
};

const forgetAttemptSortedSets = (sortedMark: number) => {
  for (let index = sortedMark; index < attemptSortedCount; index++) {
    attemptSortedSets[index] = undefined;
  }
  attemptSortedCount = sortedMark;
};

const unmarkAttemptSortedSets = (sortedMark: number) => {
  for (let index = sortedMark; index < attemptSortedCount; index++) {
    const set = attemptSortedSets[index];
    if (set !== undefined) set.flags &= ~VALUE_NORMALIZED;
  }
  forgetAttemptSortedSets(sortedMark);
};

export const stopFirstAttempt = () => {
  if (attempt === "stopping") throw new TlaStoppedAttemptError();
};

// A closure written where the error throws would make V8 keep the throwing function's locals in a context on every call.
const getAttemptMessage = <Args extends unknown[]>(
  describe: (...args: Args) => string,
  ...args: Args
) => (attempt === "none" ? describe(...args) : () => describe(...args));

const createAttemptError = <Args extends unknown[]>(
  describe: (...args: Args) => string,
  ...args: Args
) => new TlaEvaluationError(getAttemptMessage(describe, ...args));

const describeSetAgainstOverridden = (verb: string, left: Value, right: Value) =>
  `Attempted to ${verb} the set ${prettyPrint(formatValue(toFiniteSet(left)))} with the value:\n${prettyPrint(formatValue(right))}`;

// TLC's message comes from the compareTo of the left value's class, which converts a set to a SetEnumValue and a tuple to a FcnRcdValue.
const describeComparison = (left: Value, right: Value) => {
  const receiver = prettyPrint(formatValue(left));
  const other = prettyPrint(formatValue(right));
  if (typeof left === "boolean")
    return `Attempted to compare boolean ${receiver} with non-boolean:\n${other}`;
  if (typeof left === "number")
    return `Attempted to compare integer ${receiver} with non-integer:\n${other}`;
  if (typeof left === "string")
    return `Attempted to compare string ${receiver} with non-string:\n${other}`;
  if (isOverriddenSet(left))
    return `Attempted to compare overridden value ${receiver} with non-overridden value:\n${other}`;
  if (isSetValue(left)) return describeSetAgainstOverridden("compare", left, right);
  if (left.kind === "Function" && left.functionClass === "record")
    return `Attempted to compare record:\n${receiver}\nwith non-record\n${other}`;
  if (left.kind === "Function")
    return `Attempted to compare the function ${receiver} with the value:\n${other}`;
  return `Attempted to compare ${describeKind(left)} ${formatValue(left)} with ${describeKind(right)} ${formatValue(right)}`;
};

const createComparisonError = (left: Value, right: Value) =>
  createAttemptError(describeComparison, left, right);

const describeOverriddenSets = (left: Value, right: Value) =>
  `Attempted to compare ${prettyPrint(formatValue(left))} with the value\n${prettyPrint(formatValue(right))}`;

const createOverriddenComparisonError = (left: Value, right: Value) =>
  new TlaModuleError(getAttemptMessage(describeOverriddenSets, left, right));

const compareOverriddenSets = (
  left: Value,
  right: Value,
  verb: "compare" | "check equality of",
) => {
  if (!isOverriddenSet(left)) {
    const set = isEnumeratedSet(left) ? left : convertAndCacheReceiver(left);
    throw createAttemptError(describeSetAgainstOverridden, verb, set, right);
  }
  if (!isOverriddenSet(right)) throw createComparisonError(left, right);
  const leftName = left.kind === "InfiniteSet" ? left.name : undefined;
  const rightName = right.kind === "InfiniteSet" ? right.name : undefined;
  if (leftName !== undefined && leftName === rightName) return 0;
  if ((leftName === "Nat" && rightName === "Int") || (leftName === "Int" && rightName === "Nat")) {
    return leftName === "Nat" ? -1 : 1;
  }
  throw createOverriddenComparisonError(left, right);
};

export const ANY_SET: InfiniteSetValue = { kind: "InfiniteSet", name: "Any" };

const isHashed = (value: SetValue | FunctionValue) =>
  value.fingerprint !== 0 || (value.hash !== 0 && value.hash !== UNFINGERPRINTABLE_HASH);

// TLC's equals and compareTo walk a value compared with itself, sorting its sets and evaluating its lazy functions; equals stops at an empty set of functions, records or tuples, and compareTo enumerates such a set.
const compareWithItself = (value: Value, isEquality: boolean): boolean => {
  if (typeof value !== "object") return true;
  switch (value.kind) {
    case "ModelValue":
      return true;
    // TLC's IntervalValue#equals and compareTo size the interval, which fails past 32 bits.
    case "Interval":
      getIntervalSize(value.low, value.high);
      return true;
    case "SequenceSet":
      return compareWithItself(value.base, false);
    case "InfiniteSet":
      if (value === ANY_SET) throw createOverriddenComparisonError(value, value);
      return true;
    case "LazyFunction":
      return compareWithItself(toFiniteFunction(value), isEquality);
    case "Function": {
      if ((value.flags & VALUE_SELF_COMPARED) !== 0 || isHashed(value)) return true;
      if (value.functionClass === "record") value.flags |= VALUE_NORMALIZED;
      if (value.writtenKeys !== undefined) {
        if (literalSort === "building") {
          throw new TlaEvaluationError("The set literal holds a function in written order");
        }
        forgetWrittenOrder(value);
      }
      const domain = value.domain;
      const range = value.range;
      const sets = setTrace.sets;
      sets?.push(value);
      let isInnerSettled = true;
      for (let index = 0; index < domain.length; index++) {
        isInnerSettled = compareWithItself(domain[index], isEquality) && isInnerSettled;
      }
      for (let index = 0; index < range.length; index++) {
        isInnerSettled = compareWithItself(range[index], isEquality) && isInnerSettled;
      }
      sets?.pop();
      if (isInnerSettled) value.flags |= VALUE_SELF_COMPARED;
      return isInnerSettled;
    }
    case "Set": {
      if ((value.flags & VALUE_SELF_COMPARED) !== 0 || isHashed(value)) return true;
      if ((value.flags & VALUE_NORMALIZED) === 0 && literalSort === "building") {
        throw new TlaEvaluationError("The set literal holds an unsorted set");
      }
      value.flags |= VALUE_NORMALIZED;
      const elements = value.elements;
      const sets = setTrace.sets;
      sets?.push(value);
      let isInnerSettled = true;
      for (let index = 0; index < elements.length; index++) {
        isInnerSettled = compareWithItself(elements[index], isEquality) && isInnerSettled;
      }
      sets?.pop();
      if (isInnerSettled) value.flags |= VALUE_SELF_COMPARED;
      return isInnerSettled;
    }
  }
  const sets = setTrace.sets;
  sets?.push(value);
  const isSettled = compareLazySetWithItself(value, isEquality);
  sets?.pop();
  return isSettled;
};

const stopSortOfLazySet = (value: Value) => {
  if (
    (typeof value === "object" && value.kind === "FilteredSet" && showsSort(value, true)) ||
    isDeeplyNormalizedSet(value)
  ) {
    throw new TlaEvaluationError("The set literal holds a lazy set");
  }
};

const stopSortOfLazySets = (left: Value, right: Value) => {
  if (literalSort !== "building") return;
  stopSortOfLazySet(left);
  stopSortOfLazySet(right);
};

const compareLazySetWithItself = (value: ObjectValue, isEquality: boolean): boolean => {
  if (literalSort === "building") stopSortOfLazySet(value);
  switch (value.kind) {
    case "Subset":
      return compareWithItself(value.base, isEquality);
    case "KSubset": {
      const charges = value.cost?.charges;
      if (isEitherEmpty(value, value, charges)) return areBothEmpty(value, value, charges);
      return value.size === 0 || compareWithItself(value.base, isEquality);
    }
    case "FunctionSet": {
      if (!isEquality) break;
      const charges = value.cost?.charges;
      // TLC asks both sides, here one set, about emptiness.
      const isUnit = isChargedEmpty(charges, value.domain);
      const isOtherUnit = isChargedEmpty(charges, value.domain);
      if (isUnit || isOtherUnit) return false;
      const isEmpty = isChargedEmpty(charges, value.range);
      const isOtherEmpty = isChargedEmpty(charges, value.range);
      if (isEmpty || isOtherEmpty) return false;
      compareWithItself(value.domain, isEquality);
      compareWithItself(value.range, isEquality);
      return false;
    }
    case "RecordSet":
    case "ProductSet": {
      if (!isEquality) break;
      const charges = value.cost?.charges;
      const isEmpty = isChargedEmpty(charges, value);
      const isOtherEmpty = isChargedEmpty(charges, value);
      if (isEmpty || isOtherEmpty) return false;
      const parts = value.kind === "RecordSet" ? value.sets : value.factors;
      for (let index = 0; index < parts.length; index++) {
        compareWithItself(parts[index], isEquality);
      }
      return false;
    }
  }
  const charged = getChargedSet(value);
  compareWithItself(
    charged &&
      (literalSort !== "none" || charged.kind === "SetOperation" || charged.kind === "Union")
      ? toFramedSet(charged, true, toCachedSet)
      : toCachedSet(value),
    isEquality,
  );
  return false;
};

// TLC compares sizes before elements, and listing a set of functions between integer intervals can't fail.
const getComparableSize = (set: Value): number | undefined => {
  if (typeof set !== "object") return undefined;
  if (set.kind === "Set") {
    return set.elements.length < 2 || (set.flags & VALUE_NORMALIZED) !== 0
      ? set.elements.length
      : undefined;
  }
  if (
    set.kind !== "FunctionSet" ||
    typeof set.domain !== "object" ||
    set.domain.kind !== "Interval" ||
    typeof set.range !== "object" ||
    set.range.kind !== "Interval" ||
    getChargedSet(set) !== undefined
  ) {
    return undefined;
  }
  const size = getStreamedSize(set);
  return size === undefined || size > getMaximumSetSize() ? undefined : size;
};

const compareConvertedSets = (left: ObjectValue, right: ObjectValue, isEquality: boolean) => {
  const leftSize = getComparableSize(left);
  const rightSize = leftSize === undefined ? undefined : getComparableSize(right);
  if (leftSize !== undefined && rightSize !== undefined && leftSize !== rightSize) {
    cacheSet(left);
    return leftSize - rightSize;
  }
  const leftCharged = left.kind === "Set" ? undefined : getChargedSet(left);
  const rightCharged = right.kind === "Set" ? undefined : getChargedSet(right);
  const leftSet = leftCharged ? toFramedSet(leftCharged, true, toCachedSet) : toCachedSet(left);
  const rightSet = toArgumentSet(right, rightCharged);
  if (!isEquality) return compareSets(leftSet, rightSet);
  return areSetsEqual(leftSet, rightSet) ? 0 : 1;
};

export const compareValues = (left: Value, right: Value): number => {
  if (left === right) {
    compareWithItself(left, false);
    return 0;
  }
  if (typeof left === "object" && typeof right === "object") {
    const leftKind = left.kind;
    const rightKind = right.kind;
    if (leftKind === "Function" && rightKind === "Function")
      return compareFunctions(left, right, false);
    if (leftKind === "Set" && rightKind === "Set") return compareSets(left, right);
    if (leftKind === "Interval" && rightKind === "Interval") {
      const size = getIntervalSize(left.low, left.high);
      const otherSize = getIntervalSize(right.low, right.high);
      return size !== otherSize || size === 0 ? size - otherSize : left.low - right.low;
    }
    if (leftKind === "ModelValue" && rightKind === "ModelValue") {
      if (left.type !== undefined && right.type !== undefined) {
        checkModelValueTypes(left, right, false);
      }
      return left.rank - right.rank;
    }
    if (leftKind === "ModelValue" || rightKind === "ModelValue") {
      if (leftKind === "Function" && left.functionClass === "tuple") toFunctionRecord(left);
      if (rightKind === "Function" && right.functionClass === "tuple" && right.costModel) {
        stopFirstAttempt();
      }
      checkModelValueTypes(left, right, false);
      return leftKind === "ModelValue" ? -1 : 1;
    }
    if (leftKind === "SequenceSet" && rightKind === "SequenceSet") {
      return compareReceiver(left.base, right.base);
    }
    stopSortOfLazySets(left, right);
    if (isPowerSet(left) && isPowerSet(right)) {
      const difference = comparePowerSets(left, right);
      if (difference !== undefined) return difference;
    }
    if (isSetValue(left) && isSetValue(right) && isOverriddenComparison(left, right)) {
      return compareOverriddenSets(left, right, "compare");
    }
    const isLeftSet = isSetValue(left);
    if (isLeftSet !== isSetValue(right)) {
      throw createComparisonError(left, right);
    }
    if (leftKind === "Interval" && rightKind === "Set") {
      if (literalSort !== "building") markSorted(right);
      const difference = getCardinality(left) - right.elements.length;
      if (difference !== 0) return difference;
    }
    if (leftKind === "Set" && rightKind === "Interval") {
      if (literalSort !== "building") markSorted(left);
      const difference = left.elements.length - getCardinality(right);
      if (difference !== 0) return difference;
    }
    if (isLeftSet) return compareConvertedSets(left, right, false);
    if (leftKind === "Function" && isTupleAgainstConvertedLambda(left, right)) {
      return compareFunctionLikeTlc(left, right, false);
    }
    return compareFunctions(toFiniteFunction(left), toFiniteFunction(right), false);
  }
  if (typeof left === "number" && typeof right === "number") return left - right;
  if (typeof left === "string" && typeof right === "string") return compareStrings(left, right);
  if (typeof left === "boolean" && typeof right === "boolean") return left < right ? -1 : 1;
  checkModelValueTypes(left, right, false);
  if (isModelValue(left)) return -1;
  if (isModelValue(right)) return 1;
  throw createComparisonError(left, right);
};

const modelValues = new Map<string, ModelValue>();

let isTypedModelValueCreated = false;

export const hasTypedModelValues = () => isTypedModelValueCreated;

const MAXIMUM_MODEL_VALUES = 32768;

export const createModelValue = (name: string): ModelValue => {
  const known = modelValues.get(name);
  if (known) return known;
  if (modelValues.size === MAXIMUM_MODEL_VALUES) {
    throw new TlaFeatureUnsupportedError(
      `TLC supports at most ${MAXIMUM_MODEL_VALUES} model values, but model value ${name} exceeds this limit.`,
    );
  }
  const type = name.length > 2 && name[1] === "_" ? name[0] : undefined;
  if (type !== undefined) isTypedModelValueCreated = true;
  const value: ModelValue = {
    kind: "ModelValue",
    name,
    type,
    rank: getStringRank(name),
    hash: finalizeHash(combineHash(hashString(name), 0x6d)),
    fingerprint: finalizeFingerprint(fingerprintString(name) ^ 0x3c),
  };
  modelValues.set(name, value);
  return value;
};

export const getModelValues = () => [...modelValues.values()];

export const truncateModelValues = (count: number) => {
  if (count >= modelValues.size) return;
  for (const name of [...modelValues.keys()].slice(count)) modelValues.delete(name);
};

// V8 would pretenure an object literal's allocation site, so this is a class.
class SortedSet implements SetValue {
  readonly kind = "Set";
  elements: Value[];
  writtenElements: Value[] | undefined = undefined;
  hash = 0;
  fingerprint = 0;
  flags = 0;
  fpCache = 0;

  constructor(elements: Value[]) {
    this.elements = elements;
  }
}

export const createSortedSet = (elements: Value[]): SetValue => new SortedSet(elements);

export const createNormalizedSet = (elements: Value[]): SetValue => {
  const set = createSortedSet(elements);
  set.flags = VALUE_NORMALIZED;
  return set;
};

// V8 would pretenure an object literal's allocation site, as for SortedSet, and Bun allocates a class that another extends at half the speed.
export class SortedFunction implements FunctionValue {
  declare readonly nominal: true;
  readonly kind = "Function";
  domain: Value[];
  range: Value[];
  hash = 0;
  fingerprint = 0;
  writtenKeys: Value[] | undefined = undefined;
  functionClass: FunctionValue["functionClass"] = undefined;
  shape = 0;
  flags = 0;
  fpCache = 0;

  constructor(domain: Value[], range: Value[]) {
    this.domain = domain;
    this.range = range;
  }
}

export const createSortedFunction = (domain: Value[], range: Value[]): FunctionValue =>
  new SortedFunction(domain, range);

interface ShapeTrieNode {
  shape: number;
  firstKey: string | undefined;
  firstChild: ShapeTrieNode | undefined;
  next: Map<string, ShapeTrieNode> | undefined;
}

const shapeNames: string[][] = [[]];
const shapeKeyHashes: Int32Array[] = [new Int32Array(0)];
const shapeKeyHashMuls: Int32Array[] = [new Int32Array(0)];
const shapeKeyFingerprints: Int32Array[] = [new Int32Array(0)];
const shapeKeyFingerprintMuls: Int32Array[] = [new Int32Array(0)];
const shapeTrieRoot: ShapeTrieNode = {
  shape: 0,
  firstKey: undefined,
  firstChild: undefined,
  next: undefined,
};
const fieldSlots = new Map<string, number[]>();

export const getRecordShape = (names: Value[]) => {
  const length = names.length;
  let node = shapeTrieRoot;
  let index = 0;
  for (; index < length; index++) {
    const field = names[index];
    if (typeof field !== "string") return 0;
    if (field === node.firstKey) {
      node = node.firstChild!;
      continue;
    }
    const next = node.next?.get(field);
    if (next === undefined) break;
    node = next;
  }
  if (index === length && node.shape > 0) return node.shape;
  for (let rest = index; rest < length; rest++) {
    if (typeof names[rest] !== "string") return 0;
  }
  if (length > 1) {
    if (length === 2) {
      if (names[0] === names[1]) return 0;
    } else if (new Set(names).size !== length) {
      return 0;
    }
  }
  for (; index < length; index++) {
    const field = names[index] as string;
    const child: ShapeTrieNode = {
      shape: 0,
      firstKey: undefined,
      firstChild: undefined,
      next: undefined,
    };
    if (node.firstKey === undefined) {
      node.firstKey = field;
      node.firstChild = child;
    } else {
      let map = node.next;
      if (map === undefined) {
        map = new Map();
        node.next = map;
      }
      map.set(field, child);
    }
    node = child;
  }
  const fields: string[] = [];
  const hashes = new Int32Array(length);
  const hashMuls = new Int32Array(length);
  const fingerprints = new Int32Array(length);
  const fingerprintMuls = new Int32Array(length);
  for (let slot = 0; slot < length; slot++) {
    const field = names[slot] as string;
    fields.push(field);
    const fieldHash = hashString(field);
    const fieldFingerprint = fingerprintString(field);
    hashes[slot] = fieldHash;
    hashMuls[slot] = Math.imul(fieldHash, 0x27d4eb2d);
    fingerprints[slot] = fieldFingerprint;
    fingerprintMuls[slot] = Math.imul(fieldFingerprint, 0x165667b1);
  }
  const shape = shapeNames.length;
  shapeNames.push(fields);
  shapeKeyHashes[shape] = hashes;
  shapeKeyHashMuls[shape] = hashMuls;
  shapeKeyFingerprints[shape] = fingerprints;
  shapeKeyFingerprintMuls[shape] = fingerprintMuls;
  node.shape = shape;
  for (const [field, slots] of fieldSlots) slots[shape] = fields.indexOf(field);
  return shape;
};

export const getShape = (value: FunctionValue) => {
  if (value instanceof SortedFunction && value.shape > 0) return value.shape;
  if (value.shape > 0 || value.functionClass !== "record") return value.shape;
  value.shape = getRecordShape(value.domain);
  return value.shape;
};

const getHeldValues = (value: ObjectValue): Value[] => {
  switch (value.kind) {
    case "Set":
    case "MixedSet":
      return value.elements;
    case "Function":
      return [...value.domain, ...value.range];
    case "Subset":
    case "KSubset":
    case "SequenceSet":
    case "FilteredSet":
    case "Union":
      return [value.base];
    case "FunctionSet":
      return [value.domain, value.range];
    case "RecordSet":
      return value.sets;
    case "ProductSet":
      return value.factors;
    case "SetOperation":
      return [value.left, value.right];
    case "LazyFunction":
      return [value.domain];
    default:
      return [];
  }
};

export const hasShapedNames = (value: Value, checked: WeakSet<object>): boolean => {
  if (typeof value !== "object" || checked.has(value)) return true;
  checked.add(value);
  if (value.kind !== "Function") {
    return getHeldValues(value).every((inner) => hasShapedNames(inner, checked));
  }
  const names = shapeNames[value.shape];
  if (
    value.shape > 0 &&
    (names.length !== value.domain.length ||
      names.some((name, index) => name !== value.domain[index]))
  ) {
    return false;
  }
  const range = value instanceof CanonicalPage ? value.records : value.range;
  return range.every((inner) => inner === undefined || hasShapedNames(inner, checked));
};

export const getFieldSlots = (field: string) => {
  const known = fieldSlots.get(field);
  if (known !== undefined) return known;
  const slots = shapeNames.map((fields) => fields.indexOf(field));
  fieldSlots.set(field, slots);
  return slots;
};

type FunctionClass = "lambda" | "tuple" | "record";

export const setFunctionClass = (
  functionValue: FunctionValue,
  functionClass: FunctionValue["functionClass"],
) => {
  if (functionClass !== undefined) functionValue.functionClass = functionClass;
  return functionValue;
};

export const getFunctionClass = (value: Value): FunctionClass | undefined =>
  typeof value !== "object"
    ? undefined
    : value.kind === "LazyFunction"
      ? "lambda"
      : value.kind === "Function"
        ? value.functionClass
        : undefined;

const isObservedLambda = (value: Value) =>
  typeof value === "object" &&
  value.kind === "LazyFunction" &&
  value.isApplicationObserved &&
  value.enumerated === undefined;

// TLC's TupleValue converts the other side with toTuple, which applies a lazy function again on every comparison and collects a domain other than an interval under -maxSetSize.
const isLambdaPastBound = (value: LazyFunctionValue) =>
  value.enumerated === undefined &&
  !(typeof value.domain === "object" && value.domain.kind === "Interval") &&
  isStreamedPastBound(value.domain);

const isTupleAgainstConvertedLambda = (left: FunctionValue, right: Value) =>
  left.functionClass === "tuple" &&
  (isObservedLambda(right) ||
    (typeof right === "object" && right.kind === "LazyFunction" && isLambdaPastBound(right)));

const isCachedSet = (value: ObjectValue) => isLazySet(value) && value.isCached === true;

export const getLazySets = (values: readonly Value[]): LazySet[] | undefined => {
  const pending = [...values];
  const visited = new Set<ObjectValue>();
  const sets: LazySet[] = [];
  for (let value = pending.pop(); value !== undefined; value = pending.pop()) {
    if (typeof value !== "object" || visited.has(value)) continue;
    visited.add(value);
    switch (value.kind) {
      case "ModelValue":
      case "Interval":
      case "InfiniteSet":
        continue;
      case "Set":
        for (const element of value.elements) pending.push(element);
        continue;
      case "Function":
        for (const argument of value.domain) pending.push(argument);
        for (const result of value.range) pending.push(result);
        continue;
      case "Subset":
      case "KSubset":
      case "SequenceSet":
      case "Union":
        pending.push(value.base);
        break;
      case "SetOperation":
        pending.push(value.left, value.right);
        break;
      case "FunctionSet":
        pending.push(value.domain, value.range);
        break;
      case "RecordSet":
        pending.push(...value.sets);
        break;
      case "ProductSet":
        pending.push(...value.factors);
        break;
      default:
        return undefined;
    }
    sets.push(value);
  }
  return sets;
};

export const forgetConversions = (sets: readonly LazySet[]) => {
  const conversions = sets.map((set) => ({
    enumerated: set.enumerated,
    isCached: set.isCached,
  }));
  for (const set of sets) {
    set.enumerated = undefined;
    set.isCached = undefined;
  }
  return () => {
    for (const [index, conversion] of conversions.entries()) Object.assign(sets[index], conversion);
  };
};

let hasStreamedSet = false;

const STREAMED_SET_MADE = 2;
const TYPED_MODEL_VALUE_MADE = 4;

export const getValueFlags = () =>
  (hasStreamedSet ? STREAMED_SET_MADE : 0) |
  (isTypedModelValueCreated ? TYPED_MODEL_VALUE_MADE : 0);

export const raiseValueFlags = (flags: number) => {
  hasStreamedSet ||= (flags & STREAMED_SET_MADE) !== 0;
  isTypedModelValueCreated ||= (flags & TYPED_MODEL_VALUE_MADE) !== 0;
};

export const restoreValueFlags = (flags: number) => {
  hasStreamedSet = (flags & STREAMED_SET_MADE) !== 0;
  isTypedModelValueCreated = (flags & TYPED_MODEL_VALUE_MADE) !== 0;
};

export const getModelValueCount = () => modelValues.size;

export const markStreamedSet = <Streamed extends UnionValue | SetOperationValue | FilteredSetValue>(
  value: Streamed,
) => {
  hasStreamedSet = true;
  return value;
};

const STREAMING_KINDS = new Set<ObjectValue["kind"]>([
  "Union",
  "SetOperation",
  "FilteredSet",
  "ProductSet",
  "RecordSet",
  "FunctionSet",
]);

const isCacheableSet = (value: Value): value is ConvertibleSetValue =>
  hasStreamedSet &&
  typeof value === "object" &&
  isLazySet(value) &&
  STREAMING_KINDS.has(value.kind);

// TLC's convertAndCache keeps the set a lazy set converts to once it has converted it, so a caller marks a set only after converting it.
const cacheSet = (value: Value) => {
  if (isCacheableSet(value)) value.isCached = true;
};

const DEEPLY_NORMALIZED_KINDS = new Set<ObjectValue["kind"]>([
  "Union",
  "SetOperation",
  "ProductSet",
  "RecordSet",
  "FunctionSet",
  "Subset",
  "KSubset",
]);

const isDeeplyNormalizedSet = (value: Value): value is ConvertibleSetValue =>
  typeof value === "object" && isLazySet(value) && DEEPLY_NORMALIZED_KINDS.has(value.kind);

// TLC's convertAndCache deep-normalizes the set it keeps, which sorts the functions and records inside it in place.
const normalizeCachedSet = (value: Value) => {
  if (
    isDeeplyNormalizedSet(value) &&
    value.enumerated !== undefined &&
    (value.enumerated.flags & VALUE_ENUMERATED_WITHIN) === 0
  ) {
    normalizeDeeply(value.enumerated);
  }
};

export const isSameFingerprintValue = (left: Value, right: Value): boolean => {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object") return false;
  if (left.kind !== right.kind) return false;
  if (left.kind === "ModelValue") return left.name === (right as ModelValue).name;
  if (left.kind === "Function") {
    const leftFn = left as FunctionValue;
    const rightFn = right as FunctionValue;
    const sharedFlags = leftFn.flags & rightFn.flags;
    if ((sharedFlags & VALUE_TEXT_UNITS) !== 0) {
      return (leftFn as TextUnits).text === (rightFn as TextUnits).text;
    }
    if (
      ((leftFn.flags | rightFn.flags) & VALUE_TEXT_UNITS) !== 0 &&
      leftFn.functionClass === "tuple" &&
      rightFn.functionClass === "tuple"
    ) {
      const leftLen =
        (leftFn.flags & VALUE_TEXT_UNITS) !== 0
          ? (leftFn as TextUnits).length
          : (leftFn.flags & VALUE_PAGE) !== 0
            ? (leftFn as CanonicalPage).records.length
            : leftFn.domain.length;
      const rightLen =
        (rightFn.flags & VALUE_TEXT_UNITS) !== 0
          ? (rightFn as TextUnits).length
          : (rightFn.flags & VALUE_PAGE) !== 0
            ? (rightFn as CanonicalPage).records.length
            : rightFn.domain.length;
      if (leftLen !== rightLen) return false;
    }
    if ((sharedFlags & VALUE_PAGE) !== 0) {
      const leftPage = leftFn as CanonicalPage;
      const rightPage = rightFn as CanonicalPage;
      const length = leftPage.records.length;
      if (length !== rightPage.records.length) return false;
      const leftWritten = leftPage.writtenSlots;
      const rightWritten = rightPage.writtenSlots;
      if ((leftPage.origin ?? leftPage) === (rightPage.origin ?? rightPage)) {
        if (leftWritten === undefined && rightWritten === undefined) return true;
        const wordCount = (length + 31) >>> 5;
        for (let word = 0; word < wordCount; word++) {
          let mask = (leftWritten?.[word] ?? 0) | (rightWritten?.[word] ?? 0);
          while (mask !== 0) {
            const bit = mask & -mask;
            const slot = (word << 5) + 31 - Math.clz32(bit);
            mask ^= bit;
            if (slot >= length) break;
            if (
              !isSameFingerprintValue(getPageRecord(leftPage, slot), getPageRecord(rightPage, slot))
            ) {
              return false;
            }
          }
        }
        return true;
      }
      if (
        leftWritten === undefined &&
        rightWritten === undefined &&
        areSameIntegers(leftPage.edges, rightPage.edges) &&
        areSameReferences(leftPage.sources, rightPage.sources)
      ) {
        return true;
      }
      if (
        leftPage.hash !== 0 &&
        rightPage.hash !== 0 &&
        leftPage.hash !== UNFINGERPRINTABLE_HASH &&
        rightPage.hash !== UNFINGERPRINTABLE_HASH &&
        leftPage.hash !== rightPage.hash
      ) {
        return false;
      }
      if (
        leftPage.fingerprint !== 0 &&
        rightPage.fingerprint !== 0 &&
        leftPage.fingerprint !== rightPage.fingerprint
      ) {
        return false;
      }
      const isSameRealm =
        leftPage.edges[0] === rightPage.edges[0] && leftPage.edges[1] === rightPage.edges[1];
      for (let slot = 0; slot < length; slot++) {
        const leftRec = leftPage.records[slot];
        const rightRec = rightPage.records[slot];
        if (leftRec !== undefined && leftRec === rightRec) continue;
        const leftWrittenSlot = isWrittenSlot(leftPage, slot);
        const rightWrittenSlot = isWrittenSlot(rightPage, slot);
        if (
          isSameRealm &&
          leftPage.sources[slot] === rightPage.sources[slot] &&
          !leftWrittenSlot &&
          !rightWrittenSlot &&
          areSameEdges(leftPage.edges, rightPage.edges, slot)
        ) {
          continue;
        }
        if (!leftWrittenSlot && !rightWrittenSlot) {
          const lh = leftPage.hashes[slot];
          const rh = rightPage.hashes[slot];
          if (
            lh !== 0 &&
            rh !== 0 &&
            lh !== UNFINGERPRINTABLE_HASH &&
            rh !== UNFINGERPRINTABLE_HASH &&
            lh !== rh
          ) {
            return false;
          }
          const lf = leftPage.fingerprints[slot];
          const rf = rightPage.fingerprints[slot];
          if (lf !== 0 && rf !== 0 && lf !== rf) return false;
        }
        const leftValue = leftRec ?? makePageRecord(leftPage, slot);
        const rightValue = rightRec ?? makePageRecord(rightPage, slot);
        if (!isSameFingerprintValue(leftValue, rightValue)) return false;
      }
      return true;
    }
    if (
      ((leftFn.flags | rightFn.flags) & (VALUE_UNSORTED | VALUE_PAGE)) !== 0 ||
      leftFn.writtenKeys !== undefined ||
      rightFn.writtenKeys !== undefined
    ) {
      return valuesEqual(leftFn, rightFn);
    }
    if (
      leftFn.hash !== 0 &&
      rightFn.hash !== 0 &&
      leftFn.hash !== UNFINGERPRINTABLE_HASH &&
      rightFn.hash !== UNFINGERPRINTABLE_HASH &&
      leftFn.hash !== rightFn.hash
    ) {
      return false;
    }
    if (
      leftFn.fingerprint !== 0 &&
      rightFn.fingerprint !== 0 &&
      leftFn.fingerprint !== rightFn.fingerprint
    ) {
      return false;
    }
    const leftShape = leftFn.shape;
    const rightShape = rightFn.shape;
    if (leftShape > 0 && rightShape > 0 && leftShape !== rightShape) return false;
    if (leftFn instanceof LazyRangeFunction && leftFn.isDifferentFromBase !== undefined) {
      const diff = leftFn.isDifferentFromBase(rightFn);
      if (diff !== undefined) return !diff;
    }
    if (rightFn instanceof LazyRangeFunction && rightFn.isDifferentFromBase !== undefined) {
      const diff = rightFn.isDifferentFromBase(leftFn);
      if (diff !== undefined) return !diff;
    }
    const leftRange = leftFn.range;
    const rightRange = rightFn.range;
    const len = leftRange.length;
    if (len !== rightRange.length) return false;
    if (!(leftShape > 0 && leftShape === rightShape)) {
      const isBothTuples = leftFn.functionClass === "tuple" && rightFn.functionClass === "tuple";
      if (!isBothTuples && leftFn.domain !== rightFn.domain) {
        const leftDomain = leftFn.domain;
        const rightDomain = rightFn.domain;
        for (let i = 0; i < len; i++) {
          if (!isSameFingerprintValue(leftDomain[i], rightDomain[i])) return false;
        }
      }
    }
    for (let i = 0; i < len; i++) {
      if (!isSameFingerprintValue(leftRange[i], rightRange[i])) return false;
    }
    return true;
  }
  if (left.kind === "Set") {
    const leftSet = left as SetValue;
    const rightSet = right as SetValue;
    if ((leftSet.flags & rightSet.flags & VALUE_NORMALIZED) === 0) {
      return valuesEqual(leftSet, rightSet);
    }
    const leftEls = leftSet.elements;
    const rightEls = rightSet.elements;
    if (leftEls.length !== rightEls.length) return false;
    if (
      leftSet.hash !== 0 &&
      rightSet.hash !== 0 &&
      leftSet.hash !== UNFINGERPRINTABLE_HASH &&
      rightSet.hash !== UNFINGERPRINTABLE_HASH &&
      leftSet.hash !== rightSet.hash
    ) {
      return false;
    }
    if (
      leftSet.fingerprint !== 0 &&
      rightSet.fingerprint !== 0 &&
      leftSet.fingerprint !== rightSet.fingerprint
    ) {
      return false;
    }
    for (let i = 0; i < leftEls.length; i++) {
      if (!isSameFingerprintValue(leftEls[i], rightEls[i])) return false;
    }
    return true;
  }
  return valuesEqual(left, right);
};

export const valuesEqual = (left: Value, right: Value): boolean => {
  if (left === right) {
    if (left instanceof SortedFunction && (left.flags & VALUE_SELF_COMPARED) !== 0) return true;
    if (
      typeof left === "object" &&
      left.kind !== "ModelValue" &&
      !(
        (left.kind === "Function" || left.kind === "Set") &&
        (left.flags & VALUE_SELF_COMPARED) !== 0
      )
    ) {
      compareWithItself(left, true);
    }
    return true;
  }
  if (typeof left !== "object" || typeof right !== "object") {
    if (typeof left === typeof right) return false;
    if (typeof left === "object" || typeof right === "object") {
      checkModelValueTypes(left, right, true);
    }
    return compareValues(left, right) === 0;
  }
  if (left.kind === "Function" && right.kind === "Function")
    return compareFunctions(left, right, true) === 0;
  if (left.kind === "Set" && right.kind === "Set") return areSetsEqual(left, right);
  if (isEnumeratedSet(left) && isEnumeratedSet(right)) {
    return areSetsEqual(toFiniteSet(left), toFiniteSet(right));
  }
  // TLC's IntervalValue#equals sizes the argument only when the receiver is empty.
  if (left.kind === "Interval" && right.kind === "Interval") {
    return getIntervalSize(left.low, left.high) === 0
      ? getIntervalSize(right.low, right.high) === 0
      : left.low === right.low && left.high === right.high;
  }
  // TLC's IntervalValue#equals converts the interval and calls SetEnumValue#equals, which sorts the set even when the sizes differ, as compareTo does.
  if (left.kind === "Interval" && right.kind === "Set") {
    if (literalSort !== "building") markSorted(right);
    if (getCardinality(left) !== right.elements.length) return false;
  }
  if (left.kind === "Set" && right.kind === "Interval") {
    if (literalSort !== "building") markSorted(left);
    if (left.elements.length !== getCardinality(right)) return false;
  }
  if (isModelValue(left) || isModelValue(right)) {
    if (left.kind === "LazyFunction") toFiniteFunction(left);
    if (left.kind !== "MixedSet" && left.kind !== "Operator" && isLazySet(left)) {
      convertAndCacheReceiver(left);
    }
    if (left.kind === "Function" && left.functionClass === "tuple") toFunctionRecord(left);
    checkModelValueTypes(left, right, true);
    return isModelValue(left) && isModelValue(right) && left.name === right.name;
  }
  if (isPowerSet(left) && isPowerSet(right)) {
    const isEqual = arePowerSetsEqual(left, right);
    if (isEqual !== undefined) return isEqual;
  }
  if (left.kind === "FunctionSet" && right.kind === "FunctionSet") {
    const charges = left.cost?.charges ?? right.cost?.charges;
    const isUnit = isChargedEmpty(charges, left.domain);
    const isOtherUnit = isChargedEmpty(charges, right.domain);
    if (isUnit || isOtherUnit) return isUnit === isOtherUnit;
    const isEmpty = isChargedEmpty(charges, left.range);
    const isOtherEmpty = isChargedEmpty(charges, right.range);
    if (isEmpty || isOtherEmpty) return isEmpty === isOtherEmpty;
    return isReceiverEqual(left.domain, right.domain) && isReceiverEqual(left.range, right.range);
  }
  if (left.kind === "RecordSet" && right.kind === "RecordSet") {
    const charges = left.cost?.charges ?? right.cost?.charges;
    if (isChargedEmpty(charges, left)) return isChargedEmpty(charges, right);
    if (isChargedEmpty(charges, right)) return false;
    return (
      left.names.length === right.names.length &&
      left.names.every(
        (name, index) =>
          name === right.names[index] && isReceiverEqual(left.sets[index], right.sets[index]),
      )
    );
  }
  if (left.kind === "ProductSet" && right.kind === "ProductSet") {
    const charges = left.cost?.charges ?? right.cost?.charges;
    if (isChargedEmpty(charges, left)) return isChargedEmpty(charges, right);
    if (isChargedEmpty(charges, right)) return false;
    return (
      left.factors.length === right.factors.length &&
      left.factors.every((factor, index) => isReceiverEqual(factor, right.factors[index]))
    );
  }
  if (isOverriddenComparison(left, right) && isSetValue(left) && isSetValue(right)) {
    return compareOverriddenSets(left, right, "check equality of") === 0;
  }
  if (left.kind === "Function" && isTupleAgainstConvertedLambda(left, right)) {
    return compareFunctionLikeTlc(left, right, true) === 0;
  }
  if (isFunctionValue(left) && isFunctionValue(right)) {
    return compareFunctions(toFiniteFunction(left), toFiniteFunction(right), true) === 0;
  }
  if (left.kind === "SequenceSet" && right.kind === "SequenceSet") {
    return compareReceiver(left.base, right.base) === 0;
  }
  if (isSetValue(left) && isSetValue(right)) {
    stopSortOfLazySets(left, right);
    return compareConvertedSets(left, right, true) === 0;
  }
  return compareValues(left, right) === 0;
};

const areSameEdges = (left: Int32Array, right: Int32Array, slot: number) => {
  const leftStart = left[EDGE_STARTS + slot];
  const rightStart = right[EDGE_STARTS + slot];
  const length = left[EDGE_STARTS + slot + 1] - leftStart;
  if (length !== right[EDGE_STARTS + slot + 1] - rightStart) return false;
  for (let index = 0; index < length; index++) {
    if (left[leftStart + index] !== right[rightStart + index]) return false;
  }
  return true;
};

const areSameIntegers = (left: Int32Array, right: Int32Array) => {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
};

const areSameReferences = (left: Value[], right: Value[]) => {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) return false;
  }
  return true;
};

const createSameValueCheck = (isClassSensitive: boolean) => {
  const areSameValues = (left: Value[], right: Value[]) => {
    if (left === right) return true;
    const length = left.length;
    if (length !== right.length) return false;
    for (let index = 0; index < length; index++) {
      const leftItem = left[index];
      const rightItem = right[index];
      if (leftItem === rightItem) continue;
      if (typeof leftItem !== "object" || typeof rightItem !== "object") return false;
      if (!isSame(leftItem, rightItem)) return false;
    }
    return true;
  };
  const areSamePages = (left: CanonicalPage, right: CanonicalPage) => {
    if (
      left.writtenSlots === undefined &&
      right.writtenSlots === undefined &&
      areSameIntegers(left.edges, right.edges) &&
      areSameReferences(left.sources, right.sources)
    ) {
      return true;
    }
    const isSameRealm = left.edges[0] === right.edges[0] && left.edges[1] === right.edges[1];
    for (let slot = 0; slot < left.domain.length; slot++) {
      const record = left.records[slot];
      if (record !== undefined && record === right.records[slot]) continue;
      const leftHash = getSlotHash(left, slot);
      const rightHash = getSlotHash(right, slot);
      if (leftHash !== UNREADY_HASH && rightHash !== UNREADY_HASH && leftHash !== rightHash) {
        return false;
      }
      if (
        isSameRealm &&
        left.sources[slot] === right.sources[slot] &&
        !isWrittenSlot(left, slot) &&
        !isWrittenSlot(right, slot) &&
        areSameEdges(left.edges, right.edges, slot)
      ) {
        continue;
      }
      if (!isSame(getPageRecord(left, slot), getPageRecord(right, slot))) return false;
    }
    return true;
  };
  const isSame = (leftValue: Value, rightValue: Value): boolean => {
    let left = leftValue;
    let right = rightValue;
    for (;;) {
      if (left === right) return true;
      if (typeof left !== "object" || typeof right !== "object") return false;
      if (left.kind === "Function" && right.kind === "Function") {
        const bothFlags = left.flags & right.flags;
        if ((bothFlags & VALUE_TEXT_UNITS) !== 0) {
          return (left as TextUnits).text === (right as TextUnits).text;
        }
        if (
          ((left.flags | right.flags) & VALUE_TEXT_UNITS) !== 0 &&
          left.functionClass === "tuple" &&
          right.functionClass === "tuple"
        ) {
          const leftLen =
            (left.flags & VALUE_TEXT_UNITS) !== 0
              ? (left as TextUnits).length
              : (left.flags & VALUE_PAGE) !== 0
                ? (left as CanonicalPage).records.length
                : left.domain.length;
          const rightLen =
            (right.flags & VALUE_TEXT_UNITS) !== 0
              ? (right as TextUnits).length
              : (right.flags & VALUE_PAGE) !== 0
                ? (right as CanonicalPage).records.length
                : right.domain.length;
          if (leftLen !== rightLen) return false;
        }
        if (left.hash !== 0 && right.hash !== 0 && left.hash !== right.hash) return false;
        if (
          left.fingerprint !== 0 &&
          right.fingerprint !== 0 &&
          left.fingerprint !== right.fingerprint
        ) {
          return false;
        }
        if (left.shape > 0 && right.shape > 0) {
          if (left.shape !== right.shape) return false;
          if (isClassSensitive && left.functionClass !== right.functionClass) return false;
          return areSameValues(left.range, right.range);
        }
        if (isClassSensitive) {
          if (left.functionClass !== right.functionClass) return false;
          if (
            left.domain !== right.domain &&
            isIntervalDomain(left.domain) !== isIntervalDomain(right.domain)
          ) {
            return false;
          }
        }
        if (!areSameValues(left.domain, right.domain)) return false;
        return (bothFlags & VALUE_PAGE) !== 0 && isCanonicalPage(left) && isCanonicalPage(right)
          ? areSamePages(left, right)
          : areSameValues(left.range, right.range);
      }
      if (left.kind === "Set" && right.kind === "Set") {
        if (left.hash !== 0 && right.hash !== 0 && left.hash !== right.hash) return false;
        if (
          left.fingerprint !== 0 &&
          right.fingerprint !== 0 &&
          left.fingerprint !== right.fingerprint
        ) {
          return false;
        }
        return areSameValues(left.elements, right.elements);
      }
      if (left.kind === "Interval" && right.kind === "Interval")
        return left.low > left.high
          ? right.low > right.high
          : left.low === right.low && left.high === right.high;
      if (left.kind === "LazyFunction" && left.enumerated) {
        left = left.enumerated;
        continue;
      }
      if (right.kind === "LazyFunction" && right.enumerated) {
        right = right.enumerated;
        continue;
      }
      return getValueKey(left) === getValueKey(right);
    }
  };
  return isSame;
};

export const isSameValue = createSameValueCheck(false);

export const isInterchangeableValue = createSameValueCheck(true);

/** Whether two values are alike down to parts they share. It says no when that takes more than following functions. */
export const isSharedTree = (left: Value, right: Value): boolean => {
  if (left === right) return true;
  if (!(left instanceof SortedFunction) || !(right instanceof SortedFunction)) return false;
  const shape = left.shape;
  if (shape !== right.shape || (shape <= 0 && left.domain !== right.domain)) return false;
  if (left.functionClass !== right.functionClass) return false;
  if (((left.flags | right.flags) & VALUE_UNSORTED) !== 0) return false;
  const leftRange = left.range;
  const rightRange = right.range;
  const length = leftRange.length;
  if (length !== rightRange.length) return false;
  for (let index = 0; index < length; index++) {
    const leftPart = leftRange[index];
    const rightPart = rightRange[index];
    if (leftPart !== rightPart && !isSharedTree(leftPart, rightPart)) return false;
  }
  return true;
};

const areSameForms = (left: Value[] | undefined, right: Value[] | undefined) => {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index++) {
    if (!isSameForm(left[index], right[index])) return false;
  }
  return true;
};

export const isSameForm = (left: Value, right: Value): boolean => {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object") return false;
  if (left.kind === "Set" && right.kind === "Set") {
    return (
      areSameForms(left.writtenElements, right.writtenElements) &&
      areSameForms(left.elements, right.elements)
    );
  }
  if (left.kind !== "Function" || right.kind !== "Function") return false;
  if (left instanceof TextUnits && right instanceof TextUnits) return left.text === right.text;
  return (
    left.constructor === right.constructor &&
    left.functionClass === right.functionClass &&
    areSameForms(left.writtenKeys, right.writtenKeys) &&
    areSameForms(left.domain, right.domain) &&
    areSameForms(left.range, right.range)
  );
};

const canonicalizeElements = (elements: Value[], canonicalize: (value: Value) => Value) => {
  for (let index = 0; index < elements.length; index++) {
    elements[index] = canonicalize(elements[index]);
  }
};

const hasUnhashedLazyPart = (value: Value): boolean => {
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "Set":
      if (value.hash !== 0) return false;
      for (let index = 0; index < value.elements.length; index++) {
        if (hasUnhashedLazyPart(value.elements[index])) return true;
      }
      return false;
    case "Function":
      if (value.hash !== 0 || value instanceof TextUnits) return false;
      if (value instanceof CanonicalPage) {
        const records = value.records;
        for (let index = 0; index < records.length; index++) {
          const record = records[index];
          if (record !== undefined && hasUnhashedLazyPart(record)) return true;
        }
        return false;
      }
      for (let index = 0; index < value.domain.length; index++) {
        if (hasUnhashedLazyPart(value.domain[index]) || hasUnhashedLazyPart(value.range[index])) {
          return true;
        }
      }
      return false;
    case "ModelValue":
    case "Interval":
    case "InfiniteSet":
      return false;
    default:
      return true;
  }
};

const isShareable = (value: Value): value is SetValue | FunctionValue =>
  value instanceof SortedFunction
    ? (value.flags & VALUE_UNSHARED) === 0
    : typeof value === "object" &&
      (value.kind === "Set" || value.kind === "Function") &&
      (value.flags & VALUE_UNSHARED) === 0;

export class KeptValues {
  count = 0;
  pages: CanonicalPage[] = [];

  release() {
    for (const page of this.pages) page.findStored = undefined;
    this.pages = [];
  }
}

export const createCanonicalizer = (isViewed = false, kept = new KeptValues()) => {
  let slots = new Int32Array(1 << 11);
  let shift = 22;
  const values: Value[] = [];
  const insert = (hash: number, position: number) => {
    const mask = slots.length - 1;
    let slot = (Math.imul(hash, 0x9e3779b1) >>> shift) << 1;
    while (slots[slot + 1] !== 0) slot = (slot + 2) & mask;
    slots[slot] = hash;
    slots[slot + 1] = position + 1;
  };
  const findStored = (value: Value, hash: number) => {
    const mask = slots.length - 1;
    for (
      let slot = (Math.imul(hash, 0x9e3779b1) >>> shift) << 1;
      slots[slot + 1] !== 0;
      slot = (slot + 2) & mask
    ) {
      if (slots[slot] !== hash) continue;
      const stored = values[slots[slot + 1] - 1];
      if (stored === value || isInterchangeableValue(stored, value)) return stored;
    }
    return undefined;
  };
  const findStoredRecord = (record: Value) =>
    isShareable(record) ? (findStored(record, getValueHash(record)) ?? record) : record;
  const canonicalize = (value: Value): Value => {
    if (!isShareable(value)) return value;
    const hash = getValueHash(value);
    const stored = findStored(value, hash);
    if (stored !== undefined) return stored;
    if (value.kind === "Set") {
      canonicalizeElements(value.elements, canonicalize);
      kept.count += value.elements.length;
    } else if (value instanceof TextUnits) {
      kept.count += value.length * 2;
    } else if (value instanceof CanonicalPage) {
      const records = value.records;
      for (let index = 0; index < records.length; index++) {
        const record = records[index];
        if (record !== undefined) records[index] = canonicalize(record);
      }
      value.findStored = findStoredRecord;
      kept.pages.push(value);
      kept.count += records.length * 2;
    } else {
      if (value.shape === 0 && value.functionClass !== "tuple") {
        canonicalizeElements(value.domain, canonicalize);
      }
      canonicalizeElements(value.range, canonicalize);
      kept.count += value.domain.length + value.range.length;
    }
    values.push(value);
    if (values.length * 4 > slots.length) {
      const oldSlots = slots;
      slots = new Int32Array(oldSlots.length * 2);
      shift--;
      for (let offset = 0; offset < oldSlots.length; offset += 2) {
        const entry = oldSlots[offset + 1];
        if (entry !== 0) insert(oldSlots[offset], entry - 1);
      }
      insert(hash, values.length - 1);
    } else {
      insert(hash, values.length - 1);
    }
    return value;
  };
  // TLC only deep-normalizes a state under a VIEW, which leaves its filters unconverted.
  if (isViewed) {
    return (state: Value[]) => {
      for (let index = 0; index < state.length; index++) {
        if (!hasUnhashedLazyPart(state[index])) state[index] = canonicalize(state[index]);
      }
      return state;
    };
  }
  return (state: Value[]) => {
    for (let index = 0; index < state.length; index++) state[index] = canonicalize(state[index]);
    return state;
  };
};

interface TlcFunction {
  domain: Value[];
  range: Value[];
  low: number | undefined;
}

const getIntervalLow = (value: Value, domain: Value[]) =>
  getFunctionClass(value) === "tuple" ? 1 : getDomainInterval(domain)?.low;

export const toFunctionRecord = (value: FunctionValue | LazyFunctionValue) => {
  if (
    value.kind === "Function" &&
    value.costModel !== undefined &&
    value.functionClass !== undefined
  ) {
    stopFirstAttempt();
    addCost(value.costModel.costs, value.costModel.node, value.range.length);
  }
  // TLC's RecordValue#toFcnRcd normalizes the record in place.
  if (value.kind === "Function" && value.functionClass === "record") value.writtenKeys = undefined;
  return toFiniteFunction(value);
};

const getConvertedCostModel = (value: FunctionValue) =>
  value.costModel !== undefined &&
  value.functionClass === undefined &&
  getDomainInterval(value.domain) === undefined
    ? value.costModel
    : undefined;

const chargeConversionFromFunction = (value: FunctionValue | LazyFunctionValue) => {
  if (value.kind !== "Function") return;
  const costModel = getConvertedCostModel(value);
  if (costModel === undefined) return;
  stopFirstAttempt();
  addCost(costModel.costs, costModel.node, value.range.length);
};

export const getTupleCostModel = (value: Value | undefined) => {
  if (typeof value !== "object") return undefined;
  if (value.kind === "LazyFunction") {
    return isCountedLazyFunction(value) && value.costModel.node >= 0
      ? value.costModel.charges.costModels[value.costModel.node]
      : undefined;
  }
  return value.kind === "Function" ? getConvertedCostModel(value) : undefined;
};

const toTlcFunction = (value: Value) => {
  if (!isFunctionValue(value)) return undefined;
  const functionValue = toFunctionRecord(value);
  return {
    domain: functionValue.domain,
    range: functionValue.range,
    low: getIntervalLow(value, functionValue.domain),
  };
};

export const toTlcRecord = (value: Value) => {
  if (!isFunctionValue(value)) return undefined;
  forgetOwnWrittenOrder(value);
  const functionValue = toFiniteFunction(value);
  // Deviation from TLC: FcnLambdaValue#toRcd and FcnRcdValue#toRcd return null for a function on an interval, so RecordValue#equals fails on [i \in 1..0 |-> i] but not on the equal <<>>.
  if (!isRecordDomain(functionValue.domain)) return undefined;
  chargeConversionFromFunction(functionValue);
  return functionValue;
};

const compareModelValueWith = (modelValue: ModelValue, other: Value, isEquality: boolean) => {
  checkModelValueTypes(other, modelValue, isEquality);
  return 1;
};

const SCALAR_KINDS = {
  number: { name: "integer", other: "non-integer", equality: "check equality of" },
  string: { name: "string", other: "non-string", equality: "check equality of" },
  boolean: { name: "boolean", other: "non-boolean", equality: "compare equality of" },
};

const describeScalarMismatch = (
  left: number | string | boolean,
  right: Value,
  isEquality: boolean,
) => {
  const kind =
    SCALAR_KINDS[
      typeof left === "number" ? "number" : typeof left === "string" ? "string" : "boolean"
    ];
  return `Attempted to ${isEquality ? kind.equality : "compare"} ${kind.name} ${prettyPrint(formatValue(left))} with ${kind.other}:\n${prettyPrint(formatValue(right))}`;
};

const getComparisonVerb = (isEquality: boolean) => (isEquality ? "check equality of" : "compare");

// Deviation from TLC: a string precedence bug in MethodValue#compareTo and #equals leaves only the other value in the message.
const describeOperatorComparison = (isEquality: boolean, left: Value, right: Value) =>
  `Attempted to ${getComparisonVerb(isEquality)} operator ${prettyPrint(formatValue(left))} with value:\n${prettyPrint(formatValue(right))}`;

const describeFunctionComparison = (isEquality: boolean, left: Value, right: Value) =>
  `Attempted to ${getComparisonVerb(isEquality)} the function ${prettyPrint(formatValue(left))} with the value:\n${prettyPrint(formatValue(right))}`;

const describeNonIntegerKey = (isEquality: boolean, hasLow: boolean, key: Value) =>
  `Attempted to compare ${isEquality ? "an " : ""}integer with non-integer${isEquality || hasLow ? ":" : ""}\n${prettyPrint(formatValue(key))}.`;

const describeRecordComparison = (isEquality: boolean, left: Value, right: Value) =>
  `Attempted to ${getComparisonVerb(isEquality)} record:\n${prettyPrint(formatValue(left))}\nwith non-record\n${prettyPrint(formatValue(right))}`;

const describeSetComparison = (isEquality: boolean, left: Value, right: Value) =>
  `Attempted to ${getComparisonVerb(isEquality)} the set ${prettyPrint(formatValue(left))} with the value:\n${prettyPrint(formatValue(right))}`;

const compareTlcFunctions = (
  functionValue: TlcFunction,
  left: Value,
  right: Value,
  isEquality: boolean,
) => {
  const other = toTlcFunction(right);
  if (!other) {
    if (isModelValue(right)) return compareModelValueWith(right, left, isEquality);
    throw createAttemptError(describeFunctionComparison, isEquality, left, right);
  }
  forgetOwnWrittenOrder(left);
  forgetOwnWrittenOrder(right);
  if (functionValue.range.length !== other.range.length)
    return functionValue.range.length - other.range.length;
  const compareRanges = () => compareElementsLikeTlc(functionValue.range, other.range, isEquality);
  if (functionValue.low !== undefined && functionValue.range.length === 0) return 0;
  if (functionValue.low !== undefined && other.low !== undefined) {
    return functionValue.low === other.low ? compareRanges() : functionValue.low - other.low;
  }
  const intervalLow = functionValue.low ?? other.low;
  if (intervalLow === undefined) {
    return (
      compareElementsLikeTlc(functionValue.domain, other.domain, isEquality) || compareRanges()
    );
  }
  const keys = functionValue.low === undefined ? functionValue.domain : other.domain;
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    if (typeof key !== "number") {
      throw createAttemptError(
        describeNonIntegerKey,
        isEquality,
        functionValue.low !== undefined,
        key,
      );
    }
    const difference =
      functionValue.low === undefined ? key - (intervalLow + index) : intervalLow + index - key;
    if (difference !== 0) return difference;
  }
  return compareRanges();
};

const compareElementsLikeTlc = (left: Value[], right: Value[], isEquality: boolean) => {
  const sets = setTrace.sets;
  for (let index = 0; index < left.length; index++) {
    sets?.push(left[index]);
    const comparison = compareOrEqualLikeTlc(left[index], right[index], isEquality);
    sets?.pop();
    if (comparison !== 0) return comparison;
  }
  return 0;
};

const compareFunctionLikeTlc = (
  left: FunctionValue | LazyFunctionValue,
  right: Value,
  isEquality: boolean,
) => {
  const functionValue = toFiniteFunction(left);
  if (getFunctionClass(left) === "tuple") {
    const tuple = isFunctionValue(right) ? getSequenceElements(right) : undefined;
    if (!tuple) {
      return compareTlcFunctions({ ...toFunctionRecord(left), low: 1 }, left, right, isEquality);
    }
    return (
      functionValue.range.length - tuple.length ||
      compareElementsLikeTlc(functionValue.range, tuple, isEquality)
    );
  }
  if (getFunctionClass(left) === "record") {
    const record = toTlcRecord(right);
    if (!record) {
      if (isModelValue(right)) return compareModelValueWith(right, left, isEquality);
      throw createAttemptError(describeRecordComparison, isEquality, left, right);
    }
    forgetOwnWrittenOrder(left);
    return (
      functionValue.domain.length - record.domain.length ||
      compareElementsLikeTlc(functionValue.domain, record.domain, isEquality) ||
      compareElementsLikeTlc(functionValue.range, record.range, isEquality)
    );
  }
  return compareTlcFunctions(
    { ...functionValue, low: getIntervalLow(left, functionValue.domain) },
    functionValue,
    right,
    isEquality,
  );
};

const isComparedByClass = (left: ObjectValue, right: Value) =>
  isOverriddenSet(left) ||
  isOverriddenSet(right) ||
  (isPowerSet(left) && isPowerSet(right)) ||
  (typeof right === "object" &&
    left.kind === right.kind &&
    (left.kind === "Interval" ||
      left.kind === "FunctionSet" ||
      left.kind === "RecordSet" ||
      left.kind === "ProductSet"));

export const toSetEnumLikeTlc = (value: Value) => toArgumentSet(value, getChargedSet(value));

const getSetElementsLikeTlc = (left: SetValue | MixedSetValue, right: Value) => {
  const other = isEnumeratedSet(right) ? right : toSetEnumLikeTlc(right);
  return { elements: getSortedFiniteElements(left), otherElements: getSortedFiniteElements(other) };
};

const compareSetLikeTlc = (
  givenLeft: ObjectValue,
  right: Value,
  isGivenEquality: boolean,
): number => {
  let left = givenLeft;
  let isEquality = isGivenEquality;
  for (;;) {
    // TLC's UserValue#compareTo puts STRING, Nat, Int and Seq(S) after any model value, typed or not.
    if (isOverriddenSet(left) && isModelValue(right)) return 1;
    // TLC's SetOfFcnsValue, SetOfRcdsValue and SetOfTuplesValue compare their elements, though they test equality by component.
    if (
      !isEquality &&
      (left.kind === "FunctionSet" || left.kind === "RecordSet" || left.kind === "ProductSet")
    ) {
      left = convertAndCacheReceiver(left);
      isEquality = false;
      continue;
    }
    if (isComparedByClass(left, right)) {
      if (!isEquality) return compareValues(left, right);
      return valuesEqual(left, right) ? 0 : 1;
    }
    if (!isEnumeratedSet(left)) {
      left = convertAndCacheReceiver(left);
      continue;
    }
    if (!isSetValue(right)) {
      if (isModelValue(right)) return compareModelValueWith(right, left, isEquality);
      throw createAttemptError(describeSetComparison, isEquality, left, right);
    }
    const sets = getSetElementsLikeTlc(left, right);
    return (
      sets.elements.length - sets.otherElements.length ||
      compareElementsLikeTlc(sets.elements, sets.otherElements, isEquality)
    );
  }
};

const hasComponentSetWithin = (set: Value): boolean => {
  if (typeof set !== "object") return false;
  switch (set.kind) {
    case "Set":
      return hasCompoundKeys(set.elements) && set.elements.some(holdsComponentSet);
    case "MixedSet":
      return set.elements.some(holdsComponentSet);
    case "Subset":
    case "KSubset":
    case "FilteredSet":
      return hasComponentSetWithin(set.base);
    case "FunctionSet":
      return hasComponentSetWithin(set.domain) || hasComponentSetWithin(set.range);
    case "RecordSet":
      return set.sets.some(hasComponentSetWithin);
    case "ProductSet":
      return set.factors.some(hasComponentSetWithin);
    case "SetOperation":
      return hasComponentSetWithin(set.left) || hasComponentSetWithin(set.right);
    case "Union":
      return !isEnumeratedSet(set.base) || set.base.elements.some(hasComponentSetWithin);
    default:
      return false;
  }
};

// TLC's SetOfFcnsValue, SetOfRcdsValue, SetOfTuplesValue and SubsetValue test equality by component, which can fail on two sets that compareTo tells apart by size.
const holdsComponentSet = (value: Value): boolean => {
  if (typeof value !== "object") return false;
  if (value.kind === "Function") return hasComponentSetInFunction(value);
  if (value.kind === "LazyFunction") {
    return isLambdaPastBound(value) || hasComponentSetInFunction(toFiniteFunction(value));
  }
  return isCartesianProduct(value) || isPowerSet(value) || hasComponentSetWithin(value);
};

const hasComponentSetInFunction = (value: FunctionValue): boolean => {
  if ((value.flags & (VALUE_TEXT_UNITS | VALUE_SCALAR_RANGE)) === 0) {
    const range = value.range;
    for (let index = 0; index < range.length; index++) {
      if (holdsComponentSet(range[index])) return true;
    }
  }
  const functionClass = value.functionClass;
  return (
    functionClass !== "tuple" &&
    functionClass !== "record" &&
    hasCompoundKeys(value.domain) &&
    value.domain.some(holdsComponentSet)
  );
};

const compareOrEqualLikeTlc = (left: Value, right: Value, isEquality: boolean): number => {
  if (typeof left !== "object") {
    if (typeof right === typeof left) {
      if (!isEquality) return compareValues(left, right);
      return left === right ? 0 : 1;
    }
    if (isModelValue(right)) return compareModelValueWith(right, left, isEquality);
    throw createAttemptError(describeScalarMismatch, left, right, isEquality);
  }
  if (left.kind === "ModelValue") {
    if (left.type !== undefined) checkModelValueTypes(left, right, isEquality);
    if (!isModelValue(right)) return -1;
    if (!isEquality) return left.rank - right.rank;
    return left.name === right.name ? 0 : 1;
  }
  if (left.kind === "Operator") {
    throw createAttemptError(describeOperatorComparison, isEquality, left, right);
  }
  if (isFunctionValue(left)) return compareFunctionLikeTlc(left, right, isEquality);
  return compareSetLikeTlc(left, right, isEquality);
};

const compareLikeTlc = (left: Value, right: Value) => compareOrEqualLikeTlc(left, right, false);

const equalsLikeTlc = (left: Value, right: Value) => compareOrEqualLikeTlc(left, right, true) === 0;

const sortLikeTlc = (elements: Value[]) => {
  const sorted: Value[] = [];
  for (const element of elements) {
    const found = searchLikeTlc(element, sorted);
    if (!found.isFound) sorted.splice(found.index, 0, element);
  }
  return sorted;
};

const createConvertedSet = (elements: Value[], isSorted: boolean) =>
  createSortedSet(isSorted ? elements : sortLikeTlc(elements));

export const callTracedMethod = <Result>(receiver: Value, method: () => Result) => {
  const sets = setTrace.sets;
  if (sets === undefined) return method();
  sets.push(receiver);
  const result = method();
  sets.pop();
  return result;
};

// TLC compares the first key with each other key, then insertion-sorts the rest.
const sortPairsLikeFcnRcdValue = (domain: Value[], range: Value[]) => {
  for (let index = 1; index < domain.length; index++) {
    const first = domain[0];
    const key = domain[index];
    if (callTracedMethod(first, () => compareLikeTlc(first, key)) > 0) {
      domain[0] = key;
      domain[index] = first;
      const firstValue = range[0];
      range[0] = range[index];
      range[index] = firstValue;
    }
  }
  for (let index = 2; index < domain.length; index++) {
    const key = domain[index];
    const value = range[index];
    let position = index;
    while (
      position > 0 &&
      callTracedMethod(key, () => compareLikeTlc(key, domain[position - 1])) < 0
    ) {
      domain[position] = domain[position - 1];
      range[position] = range[position - 1];
      position--;
    }
    domain[position] = key;
    range[position] = value;
  }
};

export const sortLikeFcnRcdValue = (domain: Value[], range: Value[]) => {
  sortPairsLikeFcnRcdValue(domain, range);
  return createSortedFunction(domain, range);
};

export const isMixedSet = (value: Value) => typeof value === "object" && value.kind === "MixedSet";

export const hasLazyKeys = (domain: Value) =>
  isMixedSet(domain) ||
  (typeof domain === "object" && domain.kind === "ProductSet" && domain.factors.some(isMixedSet));

const compareSharedParts = (left: Value, right: Value) => {
  if (typeof left !== "object" || typeof right !== "object") return;
  if (left.kind === "Function" && right.kind === "Function") {
    if ((left.flags & right.flags & VALUE_SELF_COMPARED) !== 0) return;
    if (left.functionClass === undefined) compareSharedPrefix(left.domain, right.domain);
    compareSharedPrefix(left.range, right.range);
  } else if (left.kind === "Set" && right.kind === "Set") {
    compareSharedPrefix(left.elements, right.elements);
  }
};

const compareSharedPrefix = (left: Value[], right: Value[]) => {
  if (left.length !== right.length) return;
  for (let index = 0; index < left.length; index++) {
    const part = left[index];
    if (part !== right[index]) {
      compareSharedParts(part, right[index]);
      return;
    }
    if (
      typeof part !== "object" ||
      ((part.kind === "Function" || part.kind === "Set") &&
        (part.flags & VALUE_SELF_COMPARED) !== 0)
    ) {
      continue;
    }
    compareWithItself(part, false);
  }
};

const createDrawnFunction = (keys: Value[], range: Value[]) => {
  for (let index = 1; index < keys.length; index++) {
    compareSharedParts(keys[index - 1], keys[index]);
  }
  return createSortedFunction(keys, range);
};

const sortDrawnFunction = (keys: Value[], range: Value[]) => sortLikeFcnRcdValue([...keys], range);

// TLC's FcnLambdaValue#toFcnRcd sorts the keys even when they are drawn in order, which compares each part that two keys share with itself.
export const createConstructedFunction = (domain: Value, keys: Value[], range: Value[]) => {
  const kind = typeof domain === "object" ? domain.kind : undefined;
  if (kind === "MixedSet" || (kind !== "Interval" && hasTypedModelValues())) {
    return sortDrawnFunction(keys, range);
  }
  if (kind === "Interval" || kind === "Set") return createSortedFunction(keys, range);
  return computeLikeTlcOnFailure(createDrawnFunction, sortDrawnFunction, keys, range);
};

const searchLikeTlc = (element: Value, sorted: Value[]) => {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = low + ((high - low) >> 1);
    const comparison = callTracedMethod(element, () => compareLikeTlc(element, sorted[middle]));
    if (comparison === 0) return { index: middle, isFound: true };
    if (comparison < 0) high = middle;
    else low = middle + 1;
  }
  return { index: low, isFound: false };
};

const isElementOfLikeTlc = (element: Value, elements: Value[]) =>
  elements.some((member) => callTracedMethod(member, () => equalsLikeTlc(member, element)));

export const getWrittenElements = (set: SetValue | MixedSetValue) =>
  set.kind === "MixedSet"
    ? (set.enumerated?.elements ?? set.elements)
    : isNormalizedSet(set)
      ? set.elements
      : (set.writtenElements ?? set.elements);

const MAXIMUM_MARK_DEPTH = 1000;

const markNormalizedWithin = (
  value: Value,
  depth: number,
  deeper: Value[] | undefined,
): Value[] | undefined => {
  if (typeof value !== "object") return deeper;
  const kind = value.kind;
  if (kind !== "Function" && kind !== "Set") return deeper;
  if ((value.flags & VALUE_DEEPLY_NORMALIZED) !== 0) return deeper;
  if (depth === MAXIMUM_MARK_DEPTH) {
    const pending = deeper ?? [];
    pending.push(value);
    return pending;
  }
  let pending = deeper;
  if (kind === "Set") {
    value.flags |= VALUE_NORMALIZED | VALUE_DEEPLY_NORMALIZED;
    const elements = value.elements;
    for (let index = 0; index < elements.length; index++) {
      const element = elements[index];
      if (
        typeof element === "object" &&
        (element.kind === "Function" || element.kind === "Set") &&
        (element.flags & VALUE_DEEPLY_NORMALIZED) === 0
      ) {
        pending = markNormalizedWithin(element, depth + 1, pending);
      }
    }
    return pending;
  }
  forgetWrittenOrder(value);
  value.flags |= VALUE_DEEPLY_NORMALIZED;
  const flags = value.flags;
  if ((flags & VALUE_PAGE) !== 0 && value instanceof CanonicalPage) {
    value.flags |= VALUE_MARK_ON_BUILD;
    if (!value.hasMaterializedRecords) return pending;
    const records = value.records;
    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (
        record !== undefined &&
        typeof record === "object" &&
        (record.kind === "Function" || record.kind === "Set") &&
        (record.flags & VALUE_DEEPLY_NORMALIZED) === 0
      ) {
        pending = markNormalizedWithin(record, depth + 1, pending);
      }
    }
    return pending;
  }
  if ((flags & VALUE_LAZY_RANGE) !== 0 && value instanceof LazyRangeFunction) {
    const parts = value.getSharedParts();
    if (parts !== undefined) {
      value.flags |= VALUE_MARK_ON_BUILD;
      if ((value.flags & VALUE_NORMALIZE_ON_BUILD) !== 0) normalizeParts(parts);
      const keys = parts.keys;
      for (let index = 0; index < keys.length; index++) {
        const key = keys[index];
        if (
          typeof key === "object" &&
          (key.kind === "Function" || key.kind === "Set") &&
          (key.flags & VALUE_DEEPLY_NORMALIZED) === 0
        ) {
          pending = markNormalizedWithin(key, depth + 1, pending);
        }
      }
      const items = parts.items;
      for (let index = 0; index < items.length; index++) {
        const item = items[index];
        if (
          typeof item === "object" &&
          (item.kind === "Function" || item.kind === "Set") &&
          (item.flags & VALUE_DEEPLY_NORMALIZED) === 0
        ) {
          pending = markNormalizedWithin(item, depth + 1, pending);
        }
      }
      return pending;
    }
  }
  if (value.shape === 0 && value.functionClass !== "tuple") {
    const domain = value.domain;
    for (let index = 0; index < domain.length; index++) {
      const key = domain[index];
      if (
        typeof key === "object" &&
        (key.kind === "Function" || key.kind === "Set") &&
        (key.flags & VALUE_DEEPLY_NORMALIZED) === 0
      ) {
        pending = markNormalizedWithin(key, depth + 1, pending);
      }
    }
  }
  if ((flags & VALUE_SCALAR_RANGE) !== 0) return pending;
  const range = value.range;
  for (let index = 0; index < range.length; index++) {
    const item = range[index];
    if (
      typeof item === "object" &&
      (item.kind === "Function" || item.kind === "Set") &&
      (item.flags & VALUE_DEEPLY_NORMALIZED) === 0
    ) {
      pending = markNormalizedWithin(item, depth + 1, pending);
    }
  }
  return pending;
};

export const markNormalized = (value: Value): void => {
  if (
    typeof value !== "object" ||
    (value.kind !== "Function" && value.kind !== "Set") ||
    (value.flags & VALUE_DEEPLY_NORMALIZED) !== 0
  ) {
    return;
  }
  const deeper = markNormalizedWithin(value, 0, undefined);
  for (let inner = deeper?.pop(); inner !== undefined; inner = deeper?.pop()) {
    markNormalizedWithin(inner, 0, deeper);
  }
};

const normalizeDeeplyWithin = (
  value: Value,
  depth: number,
  deeper: Value[] | undefined,
  walked: (SetValue | FunctionValue)[],
): Value[] | undefined => {
  if (typeof value !== "object") return deeper;
  if (depth === MAXIMUM_MARK_DEPTH) {
    const pending = deeper ?? [];
    pending.push(value);
    return pending;
  }
  // TLC's deepNormalize adds the source of each value it walks to the fingerprint trace of an error under it.
  const sets = setTrace.sets;
  if (sets === undefined) return normalizeChildrenWithin(value, depth, deeper, walked);
  sets.push(value);
  const pending = normalizeChildrenWithin(value, depth, deeper, walked);
  sets.pop();
  return pending;
};

const normalizeChildrenWithin = (
  value: ObjectValue,
  depth: number,
  deeper: Value[] | undefined,
  walked: (SetValue | FunctionValue)[],
): Value[] | undefined => {
  let pending = deeper;
  switch (value.kind) {
    case "Set": {
      if ((value.flags & VALUE_ENUMERATED_WITHIN) !== 0) return pending;
      value.flags |= VALUE_NORMALIZED | VALUE_ENUMERATED_WITHIN;
      walked.push(value);
      const elements = value.elements;
      const isDirect = setTrace.sets === undefined && depth + 1 < MAXIMUM_MARK_DEPTH;
      for (let index = 0; index < elements.length; index++) {
        const element = elements[index];
        if (typeof element !== "object" || element.kind === "ModelValue") continue;
        if (
          (element.kind === "Function" || element.kind === "Set") &&
          (element.flags & VALUE_ENUMERATED_WITHIN) !== 0
        ) {
          continue;
        }
        pending = isDirect
          ? normalizeChildrenWithin(element, depth + 1, pending, walked)
          : normalizeDeeplyWithin(element, depth + 1, pending, walked);
      }
      return pending;
    }
    case "MixedSet":
      for (let index = 0; index < value.elements.length; index++) {
        const element = value.elements[index];
        if (!isScalarValue(element)) {
          pending = normalizeDeeplyWithin(element, depth + 1, pending, walked);
        }
      }
      toFiniteSet(value);
      return pending;
    case "Function": {
      if ((value.flags & VALUE_ENUMERATED_WITHIN) !== 0) return pending;
      value.flags |= VALUE_NORMALIZED | VALUE_ENUMERATED_WITHIN;
      walked.push(value);
      // TLC normalizes a function's values here, but only sorts its domain, and FcnRcdValue#sort compares its keys only when it holds two unsorted ones.
      const isKeyCompared = value.writtenKeys !== undefined && value.domain.length > 1;
      forgetWrittenOrder(value);
      const flags = value.flags;
      if ((flags & VALUE_LAZY_RANGE) !== 0) {
        value.flags |= VALUE_NORMALIZE_ON_BUILD;
        return pending;
      }
      if ((flags & VALUE_PAGE) !== 0 && value instanceof CanonicalPage) {
        value.flags |= VALUE_NORMALIZE_ON_BUILD;
        if (!value.hasMaterializedRecords) return pending;
        const records = value.records;
        const isDirect = setTrace.sets === undefined && depth + 1 < MAXIMUM_MARK_DEPTH;
        for (let index = 0; index < records.length; index++) {
          const record = records[index];
          if (record === undefined || typeof record !== "object" || record.kind === "ModelValue") {
            continue;
          }
          if (
            (record.kind === "Function" || record.kind === "Set") &&
            (record.flags & VALUE_ENUMERATED_WITHIN) !== 0
          ) {
            continue;
          }
          pending = isDirect
            ? normalizeChildrenWithin(record, depth + 1, pending, walked)
            : normalizeDeeplyWithin(record, depth + 1, pending, walked);
        }
        return pending;
      }
      if (isKeyCompared) {
        const domain = value.domain;
        for (let index = 0; index < domain.length; index++) {
          const key = domain[index];
          if (!isScalarValue(key)) markNormalized(key);
        }
      }
      if ((flags & VALUE_SCALAR_RANGE) !== 0) return pending;
      const range = value.range;
      const isDirect = setTrace.sets === undefined && depth + 1 < MAXIMUM_MARK_DEPTH;
      for (let index = 0; index < range.length; index++) {
        const item = range[index];
        if (typeof item !== "object" || item.kind === "ModelValue") continue;
        if (
          (item.kind === "Function" || item.kind === "Set") &&
          (item.flags & VALUE_ENUMERATED_WITHIN) !== 0
        ) {
          continue;
        }
        pending = isDirect
          ? normalizeChildrenWithin(item, depth + 1, pending, walked)
          : normalizeDeeplyWithin(item, depth + 1, pending, walked);
      }
      return pending;
    }
    case "LazyFunction": {
      if (value.enumerated) {
        return normalizeDeeplyWithin(value.enumerated, depth + 1, pending, walked);
      }
      const copies = getLazyFunctionCopies(value);
      for (let index = copies.length - 1; index >= 0; index--) {
        const copy = copies[index];
        pending = normalizeDeeplyWithin(copy.newValue, depth + 1, pending, walked);
        for (let step = 0; step < copy.path.length; step++) {
          pending = normalizeDeeplyWithin(copy.path[step], depth + 1, pending, walked);
        }
      }
      return normalizeDeeplyWithin(value.domain, depth + 1, pending, walked);
    }
    case "FilteredSet":
      return normalizeDeeplyWithin(getFilterInput(value), depth + 1, pending, walked);
    case "Subset":
    case "KSubset":
    case "Union":
      return normalizeDeeplyWithin(value.base, depth + 1, pending, walked);
    case "SetOperation":
      pending = normalizeDeeplyWithin(value.left, depth + 1, pending, walked);
      return normalizeDeeplyWithin(value.right, depth + 1, pending, walked);
    case "FunctionSet":
      pending = normalizeDeeplyWithin(value.domain, depth + 1, pending, walked);
      return normalizeDeeplyWithin(value.range, depth + 1, pending, walked);
    case "RecordSet":
    case "ProductSet": {
      const sets = value.kind === "RecordSet" ? value.sets : value.factors;
      for (let index = 0; index < sets.length; index++) {
        pending = normalizeDeeplyWithin(sets[index], depth + 1, pending, walked);
      }
      return pending;
    }
    default:
      return pending;
  }
};

const rollbackNormalized = (walked: (SetValue | FunctionValue)[]) => {
  for (let index = 0; index < walked.length; index++) {
    walked[index].flags &= ~VALUE_ENUMERATED_WITHIN;
  }
};

export const normalizeDeeply = (value: Value): void => {
  if (typeof value !== "object" || value.kind === "ModelValue") return;
  if (
    (value.kind === "Function" || value.kind === "Set") &&
    (value.flags & VALUE_ENUMERATED_WITHIN) !== 0
  ) {
    return;
  }
  const walked: (SetValue | FunctionValue)[] = [];
  try {
    const deeper = normalizeDeeplyWithin(value, 0, undefined, walked);
    for (let inner = deeper?.pop(); inner !== undefined; inner = deeper?.pop()) {
      normalizeDeeplyWithin(inner, 0, deeper, walked);
    }
  } catch (error) {
    rollbackNormalized(walked);
    throw error;
  }
};

const normalizeParts = (parts: SharedParts) => {
  for (let index = 0; index < parts.keys.length; index++) {
    if (!isScalarValue(parts.keys[index])) markNormalized(parts.keys[index]);
  }
  const walked: (SetValue | FunctionValue)[] = [];
  try {
    let deeper: Value[] | undefined;
    for (let index = 0; index < parts.items.length; index++) {
      const item = parts.items[index];
      if (!isScalarValue(item)) deeper = normalizeDeeplyWithin(item, 1, deeper, walked);
    }
    for (let inner = deeper?.pop(); inner !== undefined; inner = deeper?.pop()) {
      normalizeDeeplyWithin(inner, 0, deeper, walked);
    }
  } catch (error) {
    rollbackNormalized(walked);
    throw error;
  }
};

export const finishLazyRange = (value: FunctionValue, made: FunctionValue) => {
  value.flags &= ~VALUE_LAZY_RANGE;
  if ((value.flags & VALUE_NORMALIZE_ON_BUILD) !== 0) normalizeDeeply(made);
  if ((value.flags & VALUE_MARK_ON_BUILD) !== 0) markNormalized(made);
};

export const normalizeShallowly = (value: Value): void => {
  if (typeof value !== "object" || isCachedSet(value)) return;
  if (value.kind === "Set") {
    markSorted(value);
    return;
  }
  if (value.kind === "MixedSet") {
    toFiniteSet(value);
    return;
  }
  const sets = setTrace.sets;
  sets?.push(value);
  switch (value.kind) {
    case "FilteredSet":
    case "Subset":
    case "KSubset":
      normalizeShallowly(value.base);
      break;
    case "SetOperation":
      if (value.operator !== "\\cup") {
        normalizeShallowly(value.left);
        normalizeShallowly(value.right);
      }
      break;
    case "FunctionSet":
      normalizeShallowly(value.domain);
      normalizeShallowly(value.range);
      break;
    case "RecordSet":
      for (const item of value.sets) normalizeShallowly(item);
      break;
    case "ProductSet":
      for (const item of value.factors) normalizeShallowly(item);
  }
  sets?.pop();
};

export const isUnenumeratedSet = (value: Value): value is ConvertibleSetValue =>
  typeof value === "object" && isLazySet(value) && value.enumerated === undefined;

// TLC's SetEnumValue#equals enumerates the right side before it sorts a set literal on the left.
const isFailingLikeTlc = (left: Value, right: Value) =>
  typeof left === "object" &&
  ((left.kind === "Function" && isTupleAgainstConvertedLambda(left, right)) ||
    (isSetValue(left) &&
      !isModelValue(right) &&
      (isComparedByClass(left, right) ||
        (isSetValue(right) &&
          (isUnenumeratedSet(left) ? left.kind !== "MixedSet" : isUnenumeratedSet(right))))));

export const isEqualLikeTlc = (left: Value, right: Value) =>
  typeof left !== "object" && typeof left === typeof right
    ? left === right
    : computeLikeTlcOnFailure(valuesEqual, equalsLikeTlc, left, right, isFailingLikeTlc);

export const isChargedEqual = (charges: ChargeTable, left: Value, right: Value) =>
  charges.hasHashedSet && (hasLazyPart(left) || hasLazyPart(right))
    ? equalsLikeTlc(left, right)
    : isEqualLikeTlc(left, right);

export const isReceiverEqual = (left: Value, right: Value) => {
  const sets = setTrace.sets;
  if (sets === undefined) return isEqualLikeTlc(left, right);
  sets.push(left);
  const isEqual = isEqualLikeTlc(left, right);
  sets.pop();
  return isEqual;
};

export const compareReceiver = (left: Value, right: Value) => {
  const sets = setTrace.sets;
  if (sets === undefined) return compareLikeTlc(left, right);
  sets.push(left);
  const comparison = compareLikeTlc(left, right);
  sets.pop();
  return comparison;
};

// TLC's ValueVec#sort binary-searches the elements before each one, and only typed model values compare with a neighbor but throw against an element further back.
const isStrictlySorted = (elements: Value[]) => {
  const isTyped = hasTypedModelValues();
  for (let index = 1; index < elements.length; index++) {
    let low = isTyped ? 0 : index - 1;
    while (low < index) {
      const middle = (low + index) >>> 1;
      if (compareValues(elements[index], elements[middle]) <= 0) return false;
      low = middle + 1;
    }
  }
  return true;
};

const isAscendingIntegers = (elements: Value[]) => {
  for (let index = 0; index < elements.length; index++) {
    const element = elements[index];
    const previous = index > 0 ? elements[index - 1] : undefined;
    if (typeof element !== "number" || (typeof previous === "number" && previous >= element)) {
      return false;
    }
  }
  return true;
};

const MAXIMUM_INSERTION_SORT_LENGTH = 32;

export const createSet = (elements: Value[]): SetValue => {
  if (elements.length < 2 || isStrictlySorted(elements)) return createSortedSet(elements);
  if (elements.length > MAXIMUM_INSERTION_SORT_LENGTH && !hasTypedModelValues()) {
    const sorted = [...elements].sort(compareValues);
    // TLC makes each element after the first a compareTo receiver, which keeps a set it converts.
    for (let index = 1; index < elements.length; index++) cacheSet(elements[index]);
    const unique = [sorted[0]];
    for (let index = 1; index < sorted.length; index++) {
      if (compareValues(unique[unique.length - 1], sorted[index]) !== 0) unique.push(sorted[index]);
    }
    return createSortedSet(unique);
  }
  const sorted = [elements[0]];
  for (let index = 1; index < elements.length; index++) {
    const element = elements[index];
    let low = 0;
    let high = sorted.length;
    let middle = 0;
    let comparison = 0;
    while (low < high) {
      middle = (low + high) >>> 1;
      comparison = compareValues(element, sorted[middle]);
      if (comparison === 0) break;
      if (comparison < 0) high = middle;
      else low = middle + 1;
    }
    if (comparison === 0) continue;
    const insertion = comparison < 0 ? middle : middle + 1;
    sorted.push(element);
    for (let position = sorted.length - 1; position > insertion; position--) {
      sorted[position] = sorted[position - 1];
    }
    sorted[insertion] = element;
  }
  for (let index = 1; index < elements.length; index++) cacheSet(elements[index]);
  return createSortedSet(sorted);
};

// TLC sorts a set literal only once an operation needs it sorted, so building one keeps it unsorted where the sort would evaluate a lazy function or a filter, convert a lazy set, or sort a function or set in place, and sorting it later compares in TLC's order only where it would evaluate a lazy function or a filter.
let literalSort: "none" | "building" | "converting" = "none";

export const createEnumeratedSet = (elements: Value[]): SetValue | MixedSetValue => {
  if (isAscendingIntegers(elements)) return createSortedSet(elements);
  // A lazy set that TLC's sort converts sorts what is inside it, so a literal holding one stays unsorted until an operation sorts it.
  for (let index = 0; index < elements.length; index++) {
    if (isDeeplyNormalizedSet(elements[index])) return { kind: "MixedSet", elements };
  }
  const outerSort = literalSort;
  literalSort = "building";
  try {
    const set = computeLikeTlcOnFailure<Value[], undefined, SetValue | MixedSetValue>(
      createSet,
      (mixed) => ({ kind: "MixedSet", elements: mixed }),
      elements,
      undefined,
    );
    if (set.kind === "Set" && set.elements !== elements) set.writtenElements = elements;
    return set;
  } finally {
    literalSort = outerSort;
  }
};

const sortConvertedLiteral = (elements: Value[]) => {
  const outerSort = literalSort;
  literalSort = "converting";
  try {
    return createSet(elements).elements;
  } finally {
    literalSort = outerSort;
  }
};

export const EMPTY_SET = createSortedSet([]);

export const getSortedDifference = (left: SetValue, right: SetValue): SetValue => {
  if (left.elements.length === 0 || right.elements.length === 0) return left;
  const leftElements = left.elements;
  const rightElements = right.elements;
  const kept: Value[] = [];
  let rightIndex = 0;
  for (let leftIndex = 0; leftIndex < leftElements.length; leftIndex++) {
    const element = leftElements[leftIndex];
    while (
      rightIndex < rightElements.length &&
      compareValues(rightElements[rightIndex], element) < 0
    ) {
      rightIndex++;
    }
    if (
      rightIndex < rightElements.length &&
      compareValues(rightElements[rightIndex], element) === 0
    ) {
      continue;
    }
    kept.push(element);
  }
  return kept.length === leftElements.length ? left : createSortedSet(kept);
};

export const getSortedIntersection = (left: SetValue, right: SetValue): SetValue => {
  const leftElements = left.elements;
  const rightElements = right.elements;
  const kept: Value[] = [];
  let rightIndex = 0;
  for (let leftIndex = 0; leftIndex < leftElements.length; leftIndex++) {
    const element = leftElements[leftIndex];
    while (
      rightIndex < rightElements.length &&
      compareValues(rightElements[rightIndex], element) < 0
    ) {
      rightIndex++;
    }
    if (
      rightIndex < rightElements.length &&
      compareValues(rightElements[rightIndex], element) === 0
    ) {
      kept.push(element);
    }
  }
  return kept.length === leftElements.length ? left : createSortedSet(kept);
};

export const getSortedUnion = (left: SetValue, right: SetValue): SetValue => {
  if (left.elements.length === 0) return right;
  if (right.elements.length === 0) return left;
  const leftElements = left.elements;
  const rightElements = right.elements;
  const merged: Value[] = [];
  const added: Value[] = [];
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < leftElements.length && rightIndex < rightElements.length) {
    const comparison = compareValues(leftElements[leftIndex], rightElements[rightIndex]);
    if (comparison < 0) merged.push(leftElements[leftIndex++]);
    else if (comparison > 0) {
      added.push(rightElements[rightIndex]);
      merged.push(rightElements[rightIndex++]);
    } else {
      merged.push(leftElements[leftIndex++]);
      rightIndex++;
    }
  }
  while (leftIndex < leftElements.length) merged.push(leftElements[leftIndex++]);
  while (rightIndex < rightElements.length) {
    added.push(rightElements[rightIndex]);
    merged.push(rightElements[rightIndex++]);
  }
  if (added.length === 0) return left;
  const union = createSortedSet(merged);
  if (left.hash !== 0 && left.hash !== UNFINGERPRINTABLE_HASH) {
    let hash = left.hash;
    let index = 0;
    for (; index < added.length; index++) {
      const elementHash = getValueHash(added[index]);
      if (elementHash === UNFINGERPRINTABLE_HASH) break;
      hash = (hash + getElementContribution(elementHash)) | 0;
    }
    if (index === added.length) union.hash = hash;
  }
  if (left.fingerprint !== 0) {
    let fingerprint = left.fingerprint;
    for (let index = 0; index < added.length; index++) {
      fingerprint = (fingerprint + getElementFingerprint(added[index])) | 0;
    }
    union.fingerprint = fingerprint;
  }
  return union;
};

// TLC insertion-sorts the keys and reports a repeated one at the position where it finds it.
export const getRepeatedKey = (written: Value[]) => {
  const keys = [...written];
  for (let index = 1; index < keys.length; index++) {
    const comparison = compareValues(keys[0], keys[index]);
    if (comparison === 0) return keys[index];
    if (comparison > 0) {
      const first = keys[0];
      keys[0] = keys[index];
      keys[index] = first;
    }
  }
  for (let index = 2; index < keys.length; index++) {
    const key = keys[index];
    let position = index;
    let comparison = -1;
    while (position > 0 && (comparison = compareValues(key, keys[position - 1])) < 0) {
      keys[position] = keys[position - 1];
      position--;
    }
    if (comparison === 0) return keys[index];
    keys[position] = key;
  }
  return undefined;
};

export const createFunction = (pairs: [Value, Value][]): FunctionValue => {
  const sorted =
    pairs.length < 2 ? pairs : [...pairs].sort((left, right) => compareValues(left[0], right[0]));
  const domain: Value[] = [];
  const range: Value[] = [];
  for (const pair of sorted) {
    if (domain.length > 0 && compareValues(domain[domain.length - 1], pair[0]) === 0) continue;
    domain.push(pair[0]);
    range.push(pair[1]);
  }
  return createSortedFunction(domain, range);
};

export interface ValueOrder {
  strings: readonly string[];
  modelValues: readonly Pick<ModelValue, "name" | "rank">[];
}

/** The strings and model values whose order the values depend on. */
export const getValueOrder = (values: Iterable<Value>): ValueOrder => {
  const strings = new Set<string>();
  const foundModelValues = new Map<string, ModelValue>();
  const visited = new Set<Value>();
  const visit = (value: Value, isSorted: boolean) => {
    if (typeof value === "string" && isSorted) strings.add(value);
    if (isModelValue(value)) foundModelValues.set(value.name, value);
    if (typeof value !== "object" || (value.kind !== "Set" && value.kind !== "Function")) return;
    if (!isSorted && visited.has(value)) return;
    visited.add(value);
    if (value.kind === "Set") {
      for (const element of value.elements) visit(element, true);
      return;
    }
    if (!isIntervalDomain(value.domain)) for (const key of value.domain) visit(key, true);
    for (const item of value.range) visit(item, isSorted);
  };
  for (const value of values) visit(value, false);
  return {
    strings: [...strings].toSorted(compareValues),
    modelValues: Array.from(foundModelValues.values(), (value) => ({
      name: value.name,
      rank: value.rank,
    })),
  };
};

export const isValueOrderKept = (
  order: ValueOrder,
  getConstant: (name: string) => Value | undefined,
) =>
  order.strings.every(
    (text, index) => index === 0 || compareStrings(order.strings[index - 1], text) < 0,
  ) &&
  order.modelValues.every((modelValue) => {
    const value = getConstant(modelValue.name);
    return (
      value !== undefined &&
      isModelValue(value) &&
      value.name === modelValue.name &&
      value.rank === modelValue.rank
    );
  });

/** Sorts values that another string order sorted and gives each model value its constant's value, and keeps the parts they share. */
export const createValueSorter = (getConstant: (name: string) => Value | undefined) => {
  const sorted = new Map<Value, Value>();
  const sortElements = (elements: Value[]) => {
    const parts = elements.map(sortValue);
    return parts.every((part, index) => part === elements[index]) ? elements : parts;
  };
  const sortOnce = (value: SetValue | FunctionValue) => {
    if (value.kind === "Set") {
      const elements = sortElements(value.elements);
      return elements === value.elements && isStrictlySorted(elements)
        ? value
        : createSet(elements);
    }
    const range = sortElements(value.range);
    const domain = isIntervalDomain(value.domain) ? value.domain : sortElements(value.domain);
    if (domain === value.domain && (isIntervalDomain(domain) || isStrictlySorted(domain))) {
      return range === value.range
        ? value
        : setFunctionClass(createSortedFunction(domain, range), value.functionClass);
    }
    return setFunctionClass(
      createFunction(domain.map((key, index) => [key, range[index]])),
      value.functionClass,
    );
  };
  const sortValue = (value: Value): Value => {
    if (isModelValue(value)) return getConstant(value.name) ?? value;
    if (typeof value !== "object" || (value.kind !== "Set" && value.kind !== "Function")) {
      return value;
    }
    const known = sorted.get(value);
    if (known !== undefined) return known;
    const result = sortOnce(value);
    sorted.set(value, result);
    return result;
  };
  return (value: Value) => {
    const result = sortValue(value);
    normalizeDeeply(result);
    return result;
  };
};

const isOrderless = (value: Value): boolean =>
  typeof value !== "object" ||
  (value.kind === "ModelValue" && value.type === undefined) ||
  (value.kind === "Function" &&
    ((value.flags & VALUE_SELF_COMPARED) !== 0 ||
      (value.writtenKeys === undefined &&
        value.domain.every(isOrderlessKey) &&
        value.range.every(isOrderless))));

const isOrderlessKey = (key: Value) => !isModelValue(key) && isOrderless(key);

const hasOrderlessKeys = (functionValue: FunctionValue) => {
  if ((functionValue.flags & VALUE_KEYS_ORDERLESS) !== 0) return true;
  if ((functionValue.flags & VALUE_UNSORTED) !== 0 || !functionValue.domain.every(isOrderless)) {
    return false;
  }
  functionValue.flags |= VALUE_KEYS_ORDERLESS;
  return true;
};

const mergeSorted = (
  domain: Value[],
  range: Value[],
  otherDomain: Value[],
  otherRange: Value[],
): [Value[], Value[]] | undefined => {
  const isOtherShorter = otherDomain.length <= domain.length;
  const longKeys = isOtherShorter ? domain : otherDomain;
  const longValues = isOtherShorter ? range : otherRange;
  const shortKeys = isOtherShorter ? otherDomain : domain;
  const shortValues = isOtherShorter ? otherRange : range;
  // eslint-disable-next-line unicorn/no-new-array
  const mergedKeys = new Array<Value>(longKeys.length + shortKeys.length);
  // eslint-disable-next-line unicorn/no-new-array
  const mergedValues = new Array<Value>(mergedKeys.length);
  let taken = 0;
  let written = 0;
  for (let index = 0; index < shortKeys.length; index++) {
    const key = shortKeys[index];
    let low = taken;
    let high = longKeys.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const comparison = compareValues(longKeys[middle], key);
      if (comparison === 0) return undefined;
      if (comparison < 0) low = middle + 1;
      else high = middle;
    }
    for (; taken < low; taken++, written++) {
      mergedKeys[written] = longKeys[taken];
      mergedValues[written] = longValues[taken];
    }
    mergedKeys[written] = key;
    mergedValues[written++] = shortValues[index];
  }
  for (; taken < longKeys.length; taken++, written++) {
    mergedKeys[written] = longKeys[taken];
    mergedValues[written] = longValues[taken];
  }
  return [mergedKeys, mergedValues];
};

const combineFunctionsLikeTlc = (left: FunctionValue, right: FunctionValue) => {
  const leftPairs = getWrittenPairs(left);
  const pairs: [Value, Value][] = [];
  for (const pair of leftPairs) addBoundedElement(pairs, pair);
  for (const pair of getWrittenPairs(right)) {
    if (!leftPairs.some((leftPair) => isEqualLikeTlc(pair[0], leftPair[0]))) {
      addBoundedElement(pairs, pair);
    }
  }
  return createWrittenFunction(pairs);
};

const attemptCombine = (left: FunctionValue, right: FunctionValue) => {
  const shorter = left.domain.length < right.domain.length ? left : right;
  if (shorter.domain.some(holdsComponentSet)) stopFirstAttempt();
  return combineSortedFunctions(left, right);
};

export const combineFunctions = (left: FunctionValue, right: FunctionValue): FunctionValue => {
  if (left.domain.length + right.domain.length > getMaximumSetSize()) {
    return combineFunctionsLikeTlc(left, right);
  }
  return hasCompoundKeys(left.domain) && hasCompoundKeys(right.domain)
    ? computeLikeTlcOnFailure(attemptCombine, combineFunctionsLikeTlc, left, right)
    : combineSortedFunctions(left, right);
};

const combineSortedFunctions = (left: FunctionValue, right: FunctionValue): FunctionValue => {
  if (
    left.domain.length === 1 &&
    right.domain.length > 0 &&
    hasOrderlessKeys(left) &&
    hasOrderlessKeys(right)
  ) {
    const singleKey = left.domain[0];
    const singleValue = left.range[0];
    const rightDomain = right.domain;
    const rightLength = rightDomain.length;
    let low = 0;
    let high = rightLength;
    let found = -1;
    let isComparable = true;
    try {
      while (low < high) {
        const middle = (low + high) >> 1;
        const comparison = compareValues(rightDomain[middle], singleKey);
        if (comparison === 0) {
          found = middle;
          break;
        }
        if (comparison < 0) low = middle + 1;
        else high = middle;
      }
    } catch (error) {
      if (!(error instanceof TlaEvaluationError)) throw error;
      isComparable = false;
    }
    if (isComparable) {
      if (found === -1) {
        const inserted = insertSortedEntry(right, low, singleKey, singleValue);
        if (inserted !== undefined) return inserted;
      } else {
        const rightKeys = getWrittenKeys(right);
        const replacedKey = rightDomain[found];
        const nextDomain =
          rightDomain instanceof IntervalElements || replacedKey !== singleKey
            ? rightDomain.slice()
            : rightDomain;
        if (replacedKey !== singleKey) nextDomain[found] = singleKey;
        const replacedRange = right.range.slice();
        replacedRange[found] = singleValue;
        const replaced = createSortedFunction(nextDomain, replacedRange);
        replaced.flags |= VALUE_KEYS_ORDERLESS;
        if (rightKeys === rightDomain && found === 0) return replaced;
        const nextKeys: Value[] = [];
        nextKeys.length = rightLength;
        nextKeys[0] = singleKey;
        let out = 1;
        for (let index = 0; index < rightLength; index++) {
          const item = rightKeys[index];
          if (item !== replacedKey) nextKeys[out++] = item;
        }
        let isSortedOrder = true;
        for (let index = 0; index < rightLength; index++) {
          if (nextKeys[index] !== nextDomain[index]) {
            isSortedOrder = false;
            break;
          }
        }
        return isSortedOrder ? replaced : setWrittenOrder(replaced, nextKeys);
      }
    }
  }
  const leftKeys = getWrittenKeys(left);
  const rightKeys = getWrittenKeys(right);
  const dropped =
    findDroppedKeys(left, right) ??
    new Set(rightKeys.filter((key) => leftKeys.some((leftKey) => isEqualLikeTlc(key, leftKey))));
  const keys = leftKeys.concat(
    dropped.size === 0 ? rightKeys : rightKeys.filter((key) => !dropped.has(key)),
  );
  const merged = mergeCombined(left, right, dropped);
  if (!merged) {
    const leftPairs = getWrittenPairs(left);
    const addedPairs = getWrittenPairs(right).filter((pair) => !dropped.has(pair[0]));
    return createWrittenFunction([...leftPairs, ...addedPairs]);
  }
  const combined = createSortedFunction(merged[0], merged[1]);
  combined.flags |= VALUE_KEYS_ORDERLESS;
  for (let index = 0; index < keys.length; index++) {
    if (keys[index] !== combined.domain[index]) return setWrittenOrder(combined, keys);
  }
  return combined;
};

export const createKeyedFunction = (keys: Value[], values: Value[]) => {
  if (keys.length === 0 || keys.length > values.length || keys.length > getMaximumSetSize()) {
    return undefined;
  }
  // eslint-disable-next-line unicorn/no-new-array
  const pairs = new Array<[Value, Value]>(keys.length);
  for (let index = 0; index < keys.length; index++) {
    const key = keys[index];
    if (!isFunctionValue(key) || !isOrderless(key)) return undefined;
    pairs[index] = [key, values[index]];
  }
  const keyed = createFunction(pairs);
  keyed.flags |= VALUE_KEYS_ORDERLESS;
  const kept = keyed.domain.length === keys.length ? undefined : new Set(keyed.domain);
  const written = kept === undefined ? keys : keys.filter((key) => kept.delete(key));
  for (let index = 0; index < written.length; index++) {
    if (written[index] !== keyed.domain[index]) return setWrittenOrder(keyed, written);
  }
  return keyed;
};

export const insertSortedEntry = (
  functionValue: FunctionValue,
  position: number,
  key: Value,
  value: Value,
) => {
  const domain = functionValue.domain;
  const range = functionValue.range;
  const length = domain.length;
  if (length + 1 > getMaximumSetSize() || !isOrderless(key) || !hasOrderlessKeys(functionValue)) {
    return undefined;
  }
  const keys = getWrittenKeys(functionValue);
  // eslint-disable-next-line unicorn/no-new-array
  const insertedDomain = new Array<Value>(length + 1);
  // eslint-disable-next-line unicorn/no-new-array
  const insertedRange = new Array<Value>(length + 1);
  for (let index = 0; index < position; index++) {
    insertedDomain[index] = domain[index];
    insertedRange[index] = range[index];
  }
  insertedDomain[position] = key;
  insertedRange[position] = value;
  for (let index = position; index < length; index++) {
    insertedDomain[index + 1] = domain[index];
    insertedRange[index + 1] = range[index];
  }
  const inserted = createSortedFunction(insertedDomain, insertedRange);
  inserted.flags |= VALUE_KEYS_ORDERLESS;
  for (let index = 0; index <= length; index++) {
    if ((index === 0 ? key : keys[index - 1]) !== insertedDomain[index]) {
      return setWrittenOrder(inserted, [key].concat(keys));
    }
  }
  return inserted;
};

const findDroppedKeys = (left: FunctionValue, right: FunctionValue) => {
  if (!hasOrderlessKeys(left) || !hasOrderlessKeys(right)) return undefined;
  const dropped = new Set<Value>();
  try {
    for (const key of left.domain) {
      const index = findSortedIndex(right.domain, key);
      if (index !== -1) dropped.add(right.domain[index]);
    }
  } catch (error) {
    // TLC's loop reports whatever equality fails as it always has.
    if (error instanceof TlaEvaluationError) return undefined;
    throw error;
  }
  return dropped;
};

const mergeCombined = (left: FunctionValue, right: FunctionValue, dropped: Set<Value>) => {
  const addedDomain =
    dropped.size === 0 ? right.domain : right.domain.filter((key) => !dropped.has(key));
  const addedRange =
    dropped.size === 0
      ? right.range
      : right.range.filter((_value, index) => !dropped.has(right.domain[index]));
  if (
    !hasOrderlessKeys(left) ||
    !(dropped.size === 0 ? hasOrderlessKeys(right) : addedDomain.every(isOrderless))
  ) {
    return undefined;
  }
  try {
    return mergeSorted(left.domain, left.range, addedDomain, addedRange);
  } catch (error) {
    if (error instanceof TlaEvaluationError) return undefined;
    throw error;
  }
};

const getPairKeys = (pairs: [Value, Value][]) => {
  // eslint-disable-next-line unicorn/no-new-array
  const keys = new Array<Value>(pairs.length);
  for (let index = 0; index < pairs.length; index++) keys[index] = pairs[index][0];
  return keys;
};

const setWrittenPairsOrder = (functionValue: FunctionValue, pairs: [Value, Value][]) => {
  const domain = functionValue.domain;
  if (domain.length !== pairs.length) return functionValue;
  for (let index = 0; index < pairs.length; index++) {
    if (pairs[index][0] !== domain[index])
      return setWrittenOrder(functionValue, getPairKeys(pairs));
  }
  return functionValue;
};

const createSortedWrittenFunction = (pairs: [Value, Value][]) =>
  setWrittenPairsOrder(createFunction(pairs), pairs);

const getPairRange = (pairs: [Value, Value][]) => {
  // eslint-disable-next-line unicorn/no-new-array
  const range = new Array<Value>(pairs.length);
  for (let index = 0; index < pairs.length; index++) range[index] = pairs[index][1];
  return range;
};

export const createSortedPairsFunction = (pairs: [Value, Value][]) =>
  createSortedFunction(getPairKeys(pairs), getPairRange(pairs));

export const sortWrittenPairsLikeTlc = (pairs: [Value, Value][]) =>
  setWrittenPairsOrder(sortLikeFcnRcdValue(getPairKeys(pairs), getPairRange(pairs)), pairs);

const createUnsortedFunction = (domain: Value[], range: Value[]) => {
  const functionValue = createSortedFunction(domain, range);
  functionValue.writtenKeys = domain;
  functionValue.flags |= VALUE_UNSORTED;
  return functionValue;
};

const createUnsortedPairsFunction = (pairs: [Value, Value][]) =>
  createUnsortedFunction(getPairKeys(pairs), getPairRange(pairs));

const sortWrittenPairsUnlessFailing = (pairs: [Value, Value][]) =>
  computeLikeTlcOnFailure(sortWrittenPairsLikeTlc, createUnsortedPairsFunction, pairs, undefined);

// Array#sort can skip the pair of typed model values that TLC's FcnRcdValue#sort fails on.
export const createWrittenFunction = (pairs: [Value, Value][]) =>
  pairs.some((pair) => hasLazyPart(pair[0])) || isTypedModelValueCreated
    ? sortWrittenPairsUnlessFailing(pairs)
    : computeLikeTlcOnFailure(
        createSortedWrittenFunction,
        sortWrittenPairsUnlessFailing,
        pairs,
        undefined,
      );

class IntervalElements extends Array<Value> {
  static override get [Symbol.species]() {
    return Array;
  }

  readonly interval: IntervalValue;

  constructor(interval: IntervalValue) {
    super(Math.max(interval.high - interval.low + 1, 0));
    this.interval = interval;
    for (let index = 0; index < this.length; index++) this[index] = interval.low + index;
  }
}

const MAX_SHARED_INTERVAL_LENGTH = 1024;
const intervalDomains: IntervalElements[] = [];

const getIntervalDomain = (length: number): Value[] => {
  const shared = intervalDomains[length];
  if (shared) return shared;
  const domain = new IntervalElements({ kind: "Interval", low: 1, high: length });
  if (length <= MAX_SHARED_INTERVAL_LENGTH) intervalDomains[length] = domain;
  return domain;
};

export const getDomainOfInterval = (interval: IntervalValue): Value[] =>
  interval.low === 1 && interval.high >= 0
    ? getIntervalDomain(interval.high)
    : new IntervalElements(interval);

const INTERVAL_MARK = "IntervalElements";

interface IntervalMark {
  kind: typeof INTERVAL_MARK;
  low: number;
  high: number;
}

const isIntervalMark = (value: object): value is IntervalMark =>
  Reflect.get(value, "kind") === INTERVAL_MARK;

export const getPlainValues = (values: Value[]): unknown[] => {
  const copies = new Map<object, unknown>();
  const copy = (value: unknown): unknown => {
    if (typeof value !== "object" || value === null) return value;
    const known = copies.get(value);
    if (known !== undefined) return known;
    if (value instanceof IntervalElements) {
      const mark: IntervalMark = {
        kind: INTERVAL_MARK,
        low: value.interval.low,
        high: value.interval.high,
      };
      copies.set(value, mark);
      return mark;
    }
    if (Array.isArray(value)) {
      const array: unknown[] = [];
      copies.set(value, array);
      for (const item of value) array.push(copy(item));
      return array;
    }
    const object: Record<string, unknown> = {};
    copies.set(value, object);
    for (const [key, item] of Object.entries(value)) object[key] = key === "shape" ? 0 : copy(item);
    return object;
  };
  return values.map(copy);
};

export const PLAIN_VALUE_REVIVER: GraphReviver = {
  keys: ["kind", "low", "high"],
  revive: (object) =>
    isIntervalMark(object)
      ? getDomainOfInterval({ kind: "Interval", low: object.low, high: object.high })
      : object,
};

export const getIntervalElements = (value: IntervalValue): Value[] => {
  if (getCardinality(value) > MAXIMUM_ARRAY_LENGTH) {
    throw new TlaArrayLimitError(getCardinality(value), MAXIMUM_ARRAY_LENGTH);
  }
  if (value.low === 1 && value.high >= 1) return getIntervalDomain(value.high);
  const elements: number[] = [];
  for (let element = value.low; element <= value.high; element++) elements.push(element);
  return elements;
};

const isIntervalDomain = (domain: Value[]) => domain instanceof IntervalElements;

// TLC's FcnLambdaValue#toFcnRcd streams the domain it has sized and sorts the keys only once an operation needs them sorted.
export const getFunctionDomain = (set: Value, isBounded = true): Value[] => {
  const elements = isBounded
    ? convertArgumentSet(set).elements
    : getUnsortedUnboundedComponent(set);
  return isIntervalDomain(elements) && !(typeof set === "object" && set.kind === "Interval")
    ? [...elements]
    : elements;
};

const UNITS_CHUNK = 8192;

export const decodeCodeUnits = (elements: readonly number[]): string => {
  if (elements.length <= UNITS_CHUNK) return String.fromCharCode(...elements);
  let text = "";
  for (let start = 0; start < elements.length; start += UNITS_CHUNK) {
    text += String.fromCharCode(...elements.slice(start, start + UNITS_CHUNK));
  }
  return text;
};

export const parsePrintedUnits = (text = ""): string =>
  decodeCodeUnits((text.match(/\d+/g) ?? []).map(Number));

const getCodeUnits = (text: string) => {
  // eslint-disable-next-line unicorn/no-new-array
  const units = new Array<Value>(text.length);
  for (let index = 0; index < text.length; index++) units[index] = text.charCodeAt(index);
  return units;
};

/** Enumerable domain and range let structuredClone send a complete tuple to a worker. */
export class TextUnits implements FunctionValue {
  readonly kind = "Function";
  domain = getIntervalDomain(0);
  range = this.domain;
  hash = 0;
  fingerprint = 0;
  writtenKeys: Value[] | undefined = undefined;
  functionClass: FunctionValue["functionClass"] = "tuple";
  shape = 0;
  flags =
    VALUE_SELF_COMPARED | VALUE_DEEPLY_NORMALIZED | VALUE_ENUMERATED_WITHIN | VALUE_TEXT_UNITS;
  fpCache = 0;
  readonly #text: string;

  constructor(text: string) {
    this.#text = text;
    Object.defineProperties(this, TEXT_UNIT_FIELDS);
  }

  get length() {
    return this.#text.length;
  }

  get text() {
    return this.#text;
  }
}

const checkUnitsLength = (units: TextUnits) => {
  if (units.length > MAXIMUM_ARRAY_LENGTH) {
    throw new TlaSequenceLimitError(units.length, MAXIMUM_ARRAY_LENGTH);
  }
};

const TEXT_UNIT_FIELDS = {
  domain: {
    get(this: TextUnits) {
      checkUnitsLength(this);
      const domain = getIntervalDomain(this.length);
      Object.defineProperty(this, "domain", { value: domain, writable: true });
      return domain;
    },
  },
  range: {
    get(this: TextUnits) {
      checkUnitsLength(this);
      const range = getCodeUnits(this.text);
      Object.defineProperty(this, "range", { value: range, writable: true });
      return range;
    },
  },
};

const SCALAR_TUPLE_FLAGS =
  VALUE_SCALAR_RANGE | VALUE_SELF_COMPARED | VALUE_DEEPLY_NORMALIZED | VALUE_ENUMERATED_WITHIN;

export const createTuple = (elements: Value[]): FunctionValue => {
  const tuple = setFunctionClass(
    createSortedFunction(getIntervalDomain(elements.length), elements),
    "tuple",
  );
  if (elements.length === 0) tuple.flags |= SCALAR_TUPLE_FLAGS;
  return tuple;
};

export const createScalarTuple = (elements: Value[]): FunctionValue => {
  const tuple = setFunctionClass(
    createSortedFunction(getIntervalDomain(elements.length), elements),
    "tuple",
  );
  tuple.flags |= SCALAR_TUPLE_FLAGS;
  return tuple;
};

export const stringToUnits = (text: string): FunctionValue => {
  if (text.length > MAX_SHARED_INTERVAL_LENGTH) return new TextUnits(text);
  return createScalarTuple(getCodeUnits(text));
};

export const copySequence = (source: FunctionValue) => {
  if (source instanceof TextUnits) return stringToUnits(source.text);
  const range = source.range;
  if (!isIntervalDomain(source.domain)) return createTuple(range.slice());

  let isScalar = (source.flags & VALUE_SCALAR_RANGE) !== 0;
  if (!isScalar) {
    isScalar = true;
    for (let index = 0; index < range.length; index++) {
      if (!isScalarValue(range[index])) {
        isScalar = false;
        break;
      }
    }
    if (isScalar) source.flags |= VALUE_SCALAR_RANGE;
  }
  return setFunctionClass(
    createSortedFunction(source.domain, isScalar ? range : range.slice()),
    "tuple",
  );
};

export const createRecord = (fields: [string, Value][]): FunctionValue =>
  setFunctionClass(createFunction(fields), "record");

export const createSortedRecord = (names: Value[], range: Value[], shape = 0) => {
  const record = setFunctionClass(createSortedFunction(names, range), "record");
  record.shape = shape;
  return record;
};

const createNormalizedRecord = (names: Value[], range: Value[]) => {
  const record = createSortedRecord(names, range);
  record.flags |= VALUE_NORMALIZED;
  return record;
};

export const setCostModel = (value: FunctionValue, costModel: ValueCostModel | undefined) => {
  if (costModel !== undefined) value.costModel = costModel;
  return value;
};

export const getElementCostModel = (cost: SetCost | undefined) =>
  cost?.node === undefined || cost.isConverted ? undefined : cost.charges.costModels[cost.node];

const setCostModels = (elements: FunctionValue[], cost: SetCost | undefined) => {
  const costModel = getElementCostModel(cost);
  if (costModel === undefined) return elements;
  for (let index = 0; index < elements.length; index++) elements[index].costModel = costModel;
  return elements;
};

export const isTlcEnumerable = (value: Value) => isSetValue(value) && !isOverriddenSet(value);

// Deviation from TLC: UnionValue$Enumerator prints itself, a Java object identity, where tla-ts prints the union it enumerates.
const formatUnion = (value: UnionValue) => `UNION(${formatValue(value.base)})`;

const describeUnenumerableUnion = (value: UnionValue) =>
  `Attempted to enumerate the nonenumerable set:\n${formatUnion(value)}`;

const describeUnenumerableUnionSet = (set: Value, index: number, union: UnionValue) =>
  index === 0
    ? "Attempted to enumerate UNION(s), but some element of s is nonenumerable."
    : `Attempted to enumerate the nonenumerable set:\n${prettyPrint(formatValue(set))}\nwhen enumerating:\n${prettyPrint(formatUnion(union))}`;

const getUnionSet = (set: Value, index: number, union: UnionValue) => {
  if (isTlcEnumerable(set)) return set;
  // TLC's UnionValue.Enumerator checks the first set as elements() opens it, so the failure names the union as its source.
  if (index === 0) setTrace.sets?.push(union);
  throw createAttemptError(describeUnenumerableUnionSet, set, index, union);
};

// TLC converts UNION without a pass over its base first, so a filter's predicate must not run here.
const hasEnumerableElements = (value: Value): boolean => {
  if (isEnumeratedSet(value)) return getWrittenElements(value).every(isEnumerable);
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "Subset":
    case "KSubset":
      return true;
    case "FilteredSet":
      return hasEnumerableElements(value.base);
    case "SetOperation":
      if (value.operator !== "\\cup") return hasEnumerableElements(getDrawnSet(value));
      return hasEnumerableElements(value.left) && hasEnumerableElements(value.right);
    case "Union":
      if (isEnumeratedSet(value.base)) {
        return getWrittenElements(value.base).every(hasEnumerableElements);
      }
      return (
        typeof value.base === "object" &&
        value.base.kind === "Subset" &&
        hasEnumerableElements(value.base.base)
      );
    default:
      return false;
  }
};

export const isEnumerable = (value: Value): boolean => {
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "Set":
    case "MixedSet":
    case "Interval":
      return true;
    case "InfiniteSet":
    case "SequenceSet":
      return false;
    case "Subset":
      return isEnumerable(value.base) || hasEmptyFunctionBase(value);
    case "KSubset":
      return value.size <= 0 || isEnumerable(value.base);
    case "FilteredSet":
      return isEnumerable(value.base);
    case "FunctionSet":
      return (
        (isEnumerable(value.domain) && isEnumerable(value.range)) ||
        getEmptiness(value.domain) === true ||
        getEmptiness(value) === true
      );
    case "RecordSet":
      return value.sets.every(isEnumerable) || getEmptiness(value) === true;
    case "ProductSet":
      return value.factors.every(isEnumerable) || getEmptiness(value) === true;
    case "Union":
      return (
        isEnumerable(value.base) &&
        (hasEnumerableElements(value.base) ||
          (!isEnumeratedSet(value.base) &&
            !someOpenedElement(
              value.base,
              openSetStream(value.base),
              (element) => !isEnumerable(element),
            )))
      );
    case "SetOperation":
      if (value.operator === "\\cup") return isEnumerable(value.left) && isEnumerable(value.right);
      if (value.operator === "\\cap") return isEnumerable(value.left) || isEnumerable(value.right);
      return isEnumerable(value.left);
    default:
      return false;
  }
};

const getEmptiness = (value: Value): boolean | undefined => {
  if (typeof value !== "object") return undefined;
  switch (value.kind) {
    case "Set":
    case "MixedSet":
      return value.elements.length === 0;
    case "Interval":
      return value.low > value.high;
    case "InfiniteSet":
      return value.name === "Any" ? undefined : false;
    case "Subset":
    case "SequenceSet":
      return false;
    case "KSubset":
      return value.size > 0 ? undefined : value.size < 0;
    case "FunctionSet": {
      const isUnit = getEmptiness(value.domain);
      if (isUnit === undefined) return undefined;
      return isUnit ? false : getEmptiness(value.range);
    }
    case "RecordSet":
    case "ProductSet": {
      for (const part of value.kind === "RecordSet" ? value.sets : value.factors) {
        const isEmpty = getEmptiness(part);
        if (isEmpty !== false) return isEmpty;
      }
      return false;
    }
    case "SetOperation":
    case "FilteredSet":
    case "Union":
      return isEnumerable(value) ? toFiniteSet(value).elements.length === 0 : undefined;
    default:
      return undefined;
  }
};

const getListLength = (list: Value[] | LazySubsets) =>
  Array.isArray(list) ? list.length : getLazySubsetCount(list);

const getCartesianProduct = <Element>(
  lists: (Value[] | LazySubsets)[],
  isBounded: boolean,
  createElement: (combination: Value[]) => Element,
) => {
  const total = lists.reduce((product, list) => product * getListLength(list), 1);
  if (isBounded && total > getMaximumSetSize()) {
    // TLC's toSetEnum doesn't catch the -maxSetSize failure, so the set it enumerates adds no frame.
    setTrace.sets?.pop();
    throw new TlaSetBoundError(getSetBoundMessage());
  }
  if (total > MAXIMUM_ARRAY_LENGTH) throw new TlaArrayLimitError(total, MAXIMUM_ARRAY_LENGTH);
  // eslint-disable-next-line unicorn/no-new-array
  const elements = new Array<Element>(total);
  if (total === 0) return elements;
  const lengths = lists.map(getListLength);
  const positions = lists.map(() => 0);
  let combination = lists.map((list) => (Array.isArray(list) ? list[0] : getLazySubsetAt(list, 0)));
  for (let count = 0; ; count++) {
    elements[count] = createElement(combination);
    if (count + 1 === total) return elements;
    combination = combination.slice();
    for (let index = lists.length - 1; index >= 0; index--) {
      const list = lists[index];
      const position = positions[index] + 1 === lengths[index] ? 0 : positions[index] + 1;
      positions[index] = position;
      combination[index] = Array.isArray(list) ? list[position] : getLazySubsetAt(list, position);
      if (position !== 0) break;
    }
  }
};

const advanceCombination = (indices: number[], length: number) => {
  for (let position = indices.length - 1; position >= 0; position--) {
    if (indices[position] < length - indices.length + position) {
      indices[position]++;
      for (let next = position + 1; next < indices.length; next++) {
        indices[next] = indices[next - 1] + 1;
      }
      return true;
    }
  }
  return false;
};

const retreatCombination = (indices: number[], length: number) => {
  for (let position = indices.length - 1; position >= 0; position--) {
    if (indices[position] > (position === 0 ? 0 : indices[position - 1] + 1)) {
      indices[position]--;
      for (let next = position + 1; next < indices.length; next++) {
        indices[next] = length - indices.length + next;
      }
      return true;
    }
  }
  return false;
};

export interface LazySubsets {
  kind: "LazySubsets";
  base: Value[];
  smallest: number;
  largest: number;
  count: number;
  costNode: number | undefined;
  cursor: number;
  indices: number[];
}

export const getLazySubsets = (
  value: Value,
  maximum = 2 ** MAXIMUM_BUILT_SUBSET_BASE,
): LazySubsets | undefined => {
  if (!isPowerSet(value) || isOverriddenSet(value.base)) return undefined;
  const sets = setTrace.sets;
  sets?.push(value);
  const base = value.kind === "Subset" ? getSubsetBase(value) : getKSubsetBase(value);
  sets?.pop();
  if (base === undefined) return undefined;
  const isPower = value.kind === "Subset";
  const count = isPower
    ? 2 ** base.length
    : Number(getBinomialCoefficient(base.length, value.size));
  if (count <= maximum) return undefined;
  return {
    kind: "LazySubsets",
    base,
    smallest: isPower ? 0 : value.size,
    largest: isPower ? base.length : value.size,
    count,
    costNode: value.cost?.node,
    cursor: -1,
    indices: [],
  };
};

export const getLazySubsetCount = (subsets: LazySubsets) => subsets.count;

export const getLazySubsetAt = (subsets: LazySubsets, index: number): SetValue => {
  if (index === subsets.cursor - 1) {
    if (!retreatCombination(subsets.indices, subsets.base.length)) {
      const size = subsets.indices.length - 1;
      subsets.indices = Array.from(
        { length: size },
        (_value, position) => subsets.base.length - size + position,
      );
    }
    subsets.cursor--;
  } else if (index < subsets.cursor) subsets.cursor = -1;
  while (subsets.cursor < index) {
    if (subsets.cursor === -1) {
      subsets.indices = Array.from({ length: subsets.smallest }, (_value, position) => position);
    } else if (!advanceCombination(subsets.indices, subsets.base.length)) {
      subsets.indices = Array.from(
        { length: subsets.indices.length + 1 },
        (_value, position) => position,
      );
    }
    subsets.cursor++;
  }
  const subset = createNormalizedSet(subsets.indices.map((baseIndex) => subsets.base[baseIndex]));
  return subsets.costNode === undefined ? subset : { ...subset, costNode: subsets.costNode };
};

export const someSubset = (
  base: Value[],
  smallest: number,
  largest: number,
  visit: (subset: SetValue) => boolean,
  costNode: number | undefined,
) => {
  for (let size = smallest; size <= largest; size++) {
    // eslint-disable-next-line unicorn/no-new-array
    const indices = new Array<number>(size);
    for (let index = 0; index < size; index++) indices[index] = index;
    do {
      // eslint-disable-next-line unicorn/no-new-array
      const elements = new Array<Value>(size);
      for (let position = 0; position < size; position++)
        elements[position] = base[indices[position]];
      const subset = createNormalizedSet(elements);
      if (visit(costNode === undefined ? subset : { ...subset, costNode })) return true;
    } while (advanceCombination(indices, base.length));
  }
  return false;
};

const getSortedSubsets = (
  base: Value[],
  smallest: number,
  largest: number,
  costNode: number | undefined,
) => {
  const subsets: SetValue[] = [];
  someSubset(
    base,
    smallest,
    largest,
    (subset) => {
      subsets.push(subset);
      return false;
    },
    costNode,
  );
  return subsets;
};

const describeUnenumerableSubsetBase = (value: SubsetValue) =>
  `Attempted to compute the value of an expression of form\nSUBSET S, but S is a non-enumerable value:\n${prettyPrint(formatValue(value.base))}`;

export const getSubsetBaseSize = (
  value: SubsetValue,
  version: TlcVersion = isVersion174 ? "1.7.4" : "master",
  charges?: ChargeTable,
) => {
  const base = value.base;
  // TLC's FcnRcdValue#size sorts the function in place, where RecordValue#size keeps a record's field order.
  if (typeof base === "object" && base.kind === "Function" && base.functionClass !== "record") {
    forgetWrittenOrder(base);
  }
  const sets = setTrace.sets;
  sets?.push(value);
  const size = getCardinality(base, version, charges);
  sets?.pop();
  return size;
};

// TLC's SubsetValue#elements sizes S before it converts it.
export const convertSubsetBase = (
  value: SubsetValue | KSubsetValue,
  charges: ChargeTable | undefined,
): SubsetValue | KSubsetValue => {
  if (value.kind === "KSubset") {
    const opened = openKSubsetBase(value, charges);
    const kBase = opened === undefined ? createSortedSet([]) : toSetEnumLikeTlc(opened);
    return { ...value, base: kBase, enumerated: undefined };
  }
  const size = getSubsetBaseSize(value, undefined, charges);
  if (!isSetValue(value.base)) return value;
  const base = size === 0 ? createSortedSet([]) : toSetEnumLikeTlc(value.base);
  return { ...value, base, enumerated: undefined };
};

// TLC's UnionValue#isFinite enumerates the sets it unites even after convertAndCache keeps their elements.
const hasObservedFiniteCheck = (value: Value): boolean => {
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "Union":
      return hasObservedPass(value.base);
    case "SetOperation":
      return hasObservedFiniteCheck(value.left) || hasObservedFiniteCheck(value.right);
    case "Subset":
    case "KSubset":
      return hasObservedFiniteCheck(value.base);
    default:
      return false;
  }
};

const isBaseEnumerated = (value: SubsetValue | KSubsetValue, charges: ChargeTable | undefined) => {
  // TLC's KSubsetValue#elements enumerates S even after convertAndCache keeps the subsets.
  if (value.kind === "KSubset") {
    return (
      charges !== undefined || hasObservedPass(value.base) || hasObservedFiniteCheck(value.base)
    );
  }
  // TLC's SubsetValue#elements enumerates S until convertAndCache keeps the subsets.
  return charges
    ? value.cost?.isConverted === false
    : value.enumerated === undefined && hasObservedPass(value.base);
};

export const shareSubsetBase = (value: Value, charges?: ChargeTable) =>
  isPowerSet(value) && isBaseEnumerated(value, charges)
    ? convertTracedSubsetBase(value, charges)
    : value;

const convertTracedSubsetBase = (
  value: SubsetValue | KSubsetValue,
  charges: ChargeTable | undefined,
) => {
  const sets = setTrace.sets;
  sets?.push(value);
  const shared = convertSubsetBase(value, charges);
  sets?.pop();
  return shared;
};

// TLC's KSubsetValue#elements(Ordering) checks for subsets before it calls elements(), which checks again.
export const shareOrderedSubsetBase = (value: Value, charges?: ChargeTable) => {
  if (typeof value !== "object" || value.kind !== "KSubset" || !isBaseEnumerated(value, charges)) {
    return shareSubsetBase(value, charges);
  }
  return hasNoKSubsets(value, charges)
    ? createSortedSet([])
    : convertTracedSubsetBase(value, charges);
};

const shareSubsetBases = (values: Value[], charges: ChargeTable) =>
  values.map((value) => shareSubsetBase(value, charges));

const getSubsetBase = (value: SubsetValue) => {
  if (getSubsetBaseSize(value) === 0) return [];
  if (!isSetValue(value.base)) throw createAttemptError(describeUnenumerableSubsetBase, value);
  return toFiniteSet(value.base).elements;
};

export const getBinomialCoefficient = (size: number, chosen: number) => {
  let result = chosen < 0 || chosen > size ? 0n : 1n;
  for (let index = 1; index <= Math.min(chosen, size - chosen); index++) {
    result = (result * BigInt(size - index + 1)) / BigInt(index);
  }
  return result;
};

const getKSubsetCount = (value: KSubsetValue, version?: TlcVersion, charges?: ChargeTable) =>
  value.size <= 0
    ? BigInt(value.size === 0 ? 1 : 0)
    : getBinomialCoefficient(getCardinality(value.base, version, charges), value.size);

const isKSubsetBaseFinite = (value: KSubsetValue, charges: ChargeTable | undefined) => {
  if (charges) return charges.isFinite(value.base);
  const isBaseCharged =
    value.cost !== undefined && typeof value.base === "object" && isCachedSet(value.base);
  return isBaseCharged || isFiniteSet(value.base);
};

const hasNoKSubsets = (value: KSubsetValue, charges?: ChargeTable) =>
  value.size < 0 ||
  (isKSubsetBaseFinite(value, charges) &&
    getCardinality(value.base, undefined, charges) < value.size);

const isEitherEmpty = (left: KSubsetValue, right: KSubsetValue, charges: ChargeTable | undefined) =>
  hasNoKSubsets(left, charges) || hasNoKSubsets(right, charges);

const areBothEmpty = (left: KSubsetValue, right: KSubsetValue, charges: ChargeTable | undefined) =>
  hasNoKSubsets(left, charges) && hasNoKSubsets(right, charges);

const describeKSubsetOverflow = (value: KSubsetValue) =>
  `k=${value.size} and n=${getCardinality(value.base)}`;

const MAXIMUM_LONG = 2n ** 63n - 1n;

// TLC's KSubsetValue#elements sizes S as it looks for a subset, as it opens the enumerator and as it counts the subsets.
const openKSubsetBase = (value: KSubsetValue, charges: ChargeTable | undefined) => {
  if (hasNoKSubsets(value, charges)) return undefined;
  if (value.size === 0) return createSortedSet([]);
  getCardinality(value.base, undefined, charges);
  const count = getKSubsetCount(value, undefined, charges);
  if (count > MAXIMUM_LONG) throw createAttemptError(describeKSubsetOverflow, value);
  if (count > MAXIMUM_INTEGER) throw new TlaEvaluationError("Subset too large.");
  return value.base;
};

const getKSubsetBase = (value: KSubsetValue) => {
  const base = openKSubsetBase(value, undefined);
  return base === undefined ? undefined : toFiniteSet(base).elements;
};

export const getKSubsetDrawElements = (value: KSubsetValue, charges: ChargeTable | undefined) => {
  if (hasNoKSubsets(value, charges)) return undefined;
  // Deviation from TLC: RandomSubsetGenerator throws a NullPointerException on an infinite S, where kSubset(0, S) is {{}}.
  if (value.size === 0 && !isFiniteSet(value.base)) return [];
  return getSortedFiniteElements(charges ? toSetEnumLikeTlc(value.base) : value.base);
};

export const isPowerSet = (value: Value): value is SubsetValue | KSubsetValue =>
  typeof value === "object" && (value.kind === "Subset" || value.kind === "KSubset");

const compareBigInts = (left: bigint, right: bigint) => (left < right ? -1 : left > right ? 1 : 0);

const areBasesFinite = (
  left: SubsetValue | KSubsetValue,
  right: SubsetValue | KSubsetValue,
  charges: ChargeTable | undefined,
) =>
  charges
    ? charges.isFinite(left.base) && charges.isFinite(right.base)
    : isFiniteSet(left.base) && isFiniteSet(right.base);

const compareWithPowerSet = (
  left: KSubsetValue,
  right: SubsetValue,
  charges: ChargeTable | undefined,
) => {
  if (hasNoKSubsets(left, charges)) return -1;
  if (areBasesFinite(left, right, charges)) {
    const difference = compareBigInts(
      getKSubsetCount(left, undefined, charges),
      2n ** BigInt(getCardinality(right.base, undefined, charges)),
    );
    if (difference !== 0) return difference;
  }
  return left.size === 0 && isChargedEmpty(charges, right.base) ? 0 : undefined;
};

const compareKSubsets = (
  left: KSubsetValue,
  right: KSubsetValue,
  charges: ChargeTable | undefined,
) => {
  if (isEitherEmpty(left, right, charges)) {
    if (areBothEmpty(left, right, charges)) return 0;
    return hasNoKSubsets(left, charges) ? -1 : 1;
  }
  if (left.size === right.size) {
    return left.size === 0 ? 0 : compareReceiver(left.base, right.base);
  }
  if (areBasesFinite(left, right, charges)) {
    const difference = compareBigInts(
      getKSubsetCount(left, undefined, charges),
      getKSubsetCount(right, undefined, charges),
    );
    if (difference !== 0) return difference;
  }
  return isReceiverEqual(left.base, right.base) ? left.size - right.size : undefined;
};

const comparePowerSets = (left: SubsetValue | KSubsetValue, right: SubsetValue | KSubsetValue) => {
  if (left.kind === "Subset") {
    return right.kind === "Subset"
      ? compareReceiver(left.base, right.base)
      : -compareReceiver(right, left);
  }
  const charges = left.cost?.charges ?? right.cost?.charges;
  return right.kind === "KSubset"
    ? compareKSubsets(left, right, charges)
    : compareWithPowerSet(left, right, charges);
};

const arePowerSetsEqual = (left: SubsetValue | KSubsetValue, right: SubsetValue | KSubsetValue) => {
  if (left.kind === "Subset") {
    return right.kind === "Subset"
      ? isReceiverEqual(left.base, right.base)
      : isReceiverEqual(right, left);
  }
  if (right.kind === "KSubset") {
    const charges = left.cost?.charges ?? right.cost?.charges;
    if (isEitherEmpty(left, right, charges)) return areBothEmpty(left, right, charges);
    return left.size === right.size && (left.size === 0 || isReceiverEqual(left.base, right.base));
  }
  const difference = comparePowerSets(left, right);
  return difference === undefined ? undefined : difference === 0;
};

const describeUnenumerableFunctionSet = (part: string, set: Value) =>
  `Attempted to enumerate a set of the form [D -> R],but the ${part}:\n${prettyPrint(formatValue(set))}\ncannot be enumerated.`;

const describeUnenumerableComponent = (value: RecordSetValue | ProductSetValue, index: number) =>
  value.kind === "RecordSet"
    ? `Attempted to enumerate a set of the form [l1 : v1, ..., ln : vn],\nbut can't enumerate the value of the \`${value.names[index]}' field:\n${prettyPrint(formatValue(value.sets[index]))}`
    : `Attempted to enumerate a set of the form s1 \\X s2 ... \\X sn,\nbut can't enumerate s${index}:\n${prettyPrint(formatValue(value.factors[index]))}`;

export const getProductComponent = (value: CartesianProduct, index: number) =>
  value.kind === "FunctionSet"
    ? value.range
    : value.kind === "RecordSet"
      ? value.sets[index]
      : value.factors[index];

const getEnumerableComponent = (value: CartesianProduct, index: number) => {
  const set = getProductComponent(value, index);
  if (value.kind !== "FunctionSet" && isOverriddenSet(set)) {
    throw createAttemptError(describeUnenumerableComponent, value, index);
  }
  return set;
};

const getComponentElements = (
  value: RecordSetValue | ProductSetValue,
  getElements: (set: Value) => Value[] | LazySubsets,
  isBounded: boolean,
) => {
  const sets = value.kind === "RecordSet" ? value.sets : value.factors;
  const lists: (Value[] | LazySubsets)[] = [];
  let isPastBound = false;
  for (let index = 0; index < sets.length; index++) {
    const set = getEnumerableComponent(value, index);
    markSortedSet(set);
    if (isBounded && isStreamedPastBound(set)) {
      isPastBound = true;
      continue;
    }
    const elements = getElements(set);
    if (getListLength(elements) === 0) return [[]];
    lists.push(elements);
  }
  if (isPastBound) {
    setTrace.sets?.pop();
    throw new TlaSetBoundError(getSetBoundMessage());
  }
  return lists;
};

const describeUnenumerableIntersection = (value: SetOperationValue) =>
  `Attempted to enumerate S \\cap T when neither S:\n${prettyPrint(formatValue(value.left))}\nnor T:\n${prettyPrint(formatValue(value.right))}\nis enumerable`;

const describeUnenumerableDifference = (value: SetOperationValue) =>
  `Attempted to enumerate S \\ T when S:\n${prettyPrint(formatValue(value.left))}\nis not enumerable.`;

// TLC's toSetEnum marks a filter, an intersection or a difference as normalized when the sets it reads are, and then never sorts it.
const sortUnlessNormalized = (elements: Value[], isNormalized: boolean) =>
  isNormalized ? elements : toFiniteSet(createEnumeratedSet(elements)).elements;

const enumerateSetOperation = (value: SetOperationValue, opened: OpenedStream | undefined) => {
  if (value.operator === "\\cap" && !isTlcEnumerable(value.left) && !isTlcEnumerable(value.right)) {
    throw createAttemptError(describeUnenumerableIntersection, value);
  }
  if (value.operator === "\\" && !isTlcEnumerable(value.left)) {
    throw createAttemptError(describeUnenumerableDifference, value);
  }
  if (value.operator === "\\cup") return enumerateUnion(value, opened);
  const isLeftEnumerated = value.operator === "\\" || isTlcEnumerable(value.left);
  const enumerated = isLeftEnumerated ? value.left : value.right;
  const other = isLeftEnumerated ? value.right : value.left;
  const isNormalized = isConvertedNormalizedLikeTlc(value);
  const kept: Value[] = [];
  const keep = (element: Value) => {
    if (isElementOf(element, other) === (value.operator === "\\cap")) {
      addBoundedElement(kept, element);
    }
    return false;
  };
  if (typeof enumerated === "object" && enumerated.kind === "Interval")
    forEachElement(enumerated, keep);
  else someOpenedElement(enumerated, opened ?? openSetStream(enumerated), keep);
  return sortUnlessNormalized(kept, isNormalized);
};

// TLC's toSetEnum leaves [S -> T], [l : S] or S \X T unsorted when its sets read as normalized before it enumerates them, as Value#isNormalized reads them.
const isNormalizedLikeTlc = (value: Value): boolean => {
  if (typeof value !== "object" || isCachedSet(value)) return true;
  switch (value.kind) {
    case "Set":
    case "MixedSet":
      return isNormalizedSet(value);
    case "Interval":
      return true;
    case "FilteredSet":
      return isNormalizedLikeTlc(value.base);
    case "SetOperation":
      return (
        value.operator !== "\\cup" &&
        isNormalizedLikeTlc(value.left) &&
        (value.operator === "\\" || isNormalizedLikeTlc(value.right))
      );
    case "FunctionSet":
      return isNormalizedLikeTlc(value.domain) && isNormalizedLikeTlc(value.range);
    case "RecordSet":
      return value.sets.every(isNormalizedLikeTlc);
    case "ProductSet":
      return value.factors.every(isNormalizedLikeTlc);
    case "Operator":
      throw new TlaEvaluationError(
        value.javaClass === "MethodValue"
          ? "It is a TLC bug: Attempted to normalize an operator."
          : "Should not normalize an operator.",
      );
    default:
      return false;
  }
};

const findSortedPart = (value: Value, isAnyLazy: boolean, isUnsortedFound: boolean) => {
  if (typeof value !== "object" || value.kind === "ModelValue") return false;
  const pending: Value[] = [value];
  for (let inner = pending.pop(); inner !== undefined; inner = pending.pop()) {
    if (typeof inner !== "object") continue;
    switch (inner.kind) {
      case "Set":
        if (isUnsortedFound && inner.elements.length > 1 && !isNormalizedSet(inner)) return true;
        if (isAnyLazy && (inner.flags & VALUE_SELF_COMPARED) !== 0) break;
        for (let index = 0; index < inner.elements.length; index++) {
          pending.push(inner.elements[index]);
        }
        break;
      case "Function":
        if (isUnsortedFound && inner.writtenKeys !== undefined) return true;
        if (isAnyLazy && (inner.flags & VALUE_SELF_COMPARED) !== 0) break;
        for (let index = 0; index < inner.domain.length; index++) {
          pending.push(inner.domain[index], inner.range[index]);
        }
        break;
      case "InfiniteSet":
        if (isAnyLazy && inner === ANY_SET) return true;
        break;
      case "ModelValue":
      case "Interval":
        break;
      default:
        return true;
    }
  }
  return false;
};

export const hasLazyPart = (value: Value) => findSortedPart(value, false, false);

const hasSortedPart = (values: Value[], isConverted: boolean) => {
  for (let index = 0; index < values.length; index++) {
    if (findSortedPart(values[index], true, isConverted)) return true;
  }
  return false;
};

const showsComponentSort = (sets: Value[], isConverted: boolean) => {
  for (let index = 0; index < sets.length; index++) {
    if (showsSort(sets[index], isConverted)) return true;
  }
  return false;
};

// TLC can't compare a record with a tuple of the same size, so sorted elements between two records of one size hold no tuple.
const isRecordRun = (first: Value | undefined, last: Value | undefined) =>
  typeof first === "object" &&
  typeof last === "object" &&
  first.kind === "Function" &&
  last.kind === "Function" &&
  first.functionClass === "record" &&
  last.functionClass === "record" &&
  first.range.length === last.range.length;

const mixesTuplesAndFunctions = (elements: Value[]) => {
  if (isRecordRun(elements[0], elements[elements.length - 1])) return false;
  let hasTuple = false;
  let hasFunction = false;
  for (let index = 0; index < elements.length; index++) {
    const element = elements[index];
    if (typeof element !== "object" || element.kind !== "Function") return false;
    if (element.functionClass === "tuple") hasTuple = true;
    else hasFunction = true;
    if (hasTuple && hasFunction) return true;
  }
  return false;
};

const showsSort = (value: Value, isConverted: boolean): boolean => {
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "Set":
      return mixesTuplesAndFunctions(value.elements) || hasSortedPart(value.elements, isConverted);
    case "MixedSet":
      return true;
    case "FilteredSet":
    case "Subset":
    case "KSubset":
    case "Union":
      return showsSort(value.base, isConverted);
    case "SetOperation":
      return showsSort(value.left, isConverted) || showsSort(value.right, isConverted);
    case "FunctionSet":
      return showsSort(value.domain, isConverted) || showsSort(value.range, isConverted);
    case "RecordSet":
      return showsComponentSort(value.sets, isConverted);
    case "ProductSet":
      return showsComponentSort(value.factors, isConverted);
    case "Operator":
      // TLC's toSetEnum reads OpLambdaValue#isNormalized, which throws, where its elements() doesn't.
      return isConverted;
    default:
      return false;
  }
};

// TLC sorts the sets it enumerates unless their parts were normalized, which sorts the records inside in place, and a typed model value makes that sort throw.
const isSortedLikeTlc = (value: Value, isConverted: boolean) =>
  !(isTypedModelValueCreated || showsSort(value, isConverted)) || isNormalizedLikeTlc(value);

// TLC's toSetEnum reads whether the sets it combines are normalized before it enumerates them.
const isConvertedSortedLikeTlc = (value: Value) => {
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "ProductSet":
    case "FunctionSet":
    case "RecordSet":
      return isSortedLikeTlc(value, true);
    case "FilteredSet":
    case "SetOperation":
      isNormalizedLikeTlc(value);
      return true;
    case "MixedSet":
    case "Union":
    case "Subset":
    case "KSubset":
      return true;
    default:
      return false;
  }
};

// TLC's toSetEnum gives the set it builds the mark that its parts read before it enumerates them.
const isConvertedNormalizedLikeTlc = (value: Value) => {
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "SetOperation":
    case "FilteredSet":
    case "FunctionSet":
    case "RecordSet":
    case "ProductSet":
      return isNormalizedLikeTlc(value);
    case "Subset":
    case "KSubset":
    case "MixedSet":
      return true;
    default:
      return false;
  }
};

// TLC's elements() streams [S -> T], [l : S], S \X T and set filters past -maxSetSize, which bounds only toSetEnum.
const listUnboundedSet = (value: Value, isStreamed: boolean): Value[] => {
  if (
    typeof value !== "object" ||
    (value.kind !== "FunctionSet" &&
      value.kind !== "RecordSet" &&
      value.kind !== "ProductSet" &&
      value.kind !== "FilteredSet") ||
    value.enumerated
  ) {
    return convertArgumentSet(value).elements;
  }
  const isSorted = isConvertedSortedLikeTlc(value);
  if (isStreamed && !isSorted && isCartesianProduct(value)) return getStreamedElements(value);
  const isNormalized = isConvertedNormalizedLikeTlc(value);
  // TLC's toSetEnum frames the set only as its elements() opens it.
  const opened = setTrace.sets ? openOperandStream(value, false) : undefined;
  const set = collectUnboundedSet(value, opened, isSorted);
  setNormalized(set, isNormalized);
  return set.elements;
};

const getUnboundedElements = (value: Value) => listUnboundedSet(value, false);

// TLC's toSetEnum lists a product inside a product with elements(), which sorts nothing, and sorts the outer set once.
const getUnsortedUnboundedComponent = (value: Value) => listUnboundedSet(value, true);

const collectUnboundedSet = (
  value: CartesianProduct | FilteredSetValue,
  opened: OpenedStream | undefined,
  isSorted: boolean,
) => {
  const outerSort = literalSort;
  literalSort = "none";
  let elements: Value[];
  try {
    elements = enumerateSet(value, false, getUnsortedUnboundedComponent, opened);
  } finally {
    literalSort = outerSort;
  }
  const set = createConvertedSet(elements, isSorted);
  if (elements.length <= getMaximumSetSize()) value.enumerated = set;
  return set;
};

export const getStreamedSize = (set: Value): number | undefined => {
  if (typeof set !== "object") return undefined;
  switch (set.kind) {
    case "Set":
      return set.elements.length;
    case "Interval":
      return Math.max(0, set.high - set.low + 1);
    case "Subset": {
      const base = getStreamedSize(set.base);
      return base === undefined ? undefined : 2 ** base;
    }
    case "KSubset": {
      const base = set.size <= 0 ? 0 : getStreamedSize(set.base);
      return base === undefined ? undefined : Number(getBinomialCoefficient(base, set.size));
    }
    case "FunctionSet": {
      const domain = getStreamedSize(set.domain);
      if (domain === undefined) return undefined;
      if (domain === 0) return 1;
      const range = getStreamedSize(set.range);
      return range === undefined ? undefined : range ** domain;
    }
    case "RecordSet":
    case "ProductSet": {
      const components = set.kind === "RecordSet" ? set.sets : set.factors;
      let size = 1;
      for (let index = 0; index < components.length; index++) {
        const componentSize = getStreamedSize(components[index]);
        if (componentSize === undefined) return undefined;
        if (componentSize === 0) return 0;
        size *= componentSize;
      }
      return size;
    }
    default:
      return undefined;
  }
};

// TLC streams a component into the product it collects, so the product fails past -maxSetSize before the component is built.
const isStreamedPastBound = (set: Value) => (getStreamedSize(set) ?? 0) > getMaximumSetSize();

// TLC streams SUBSET S into a product it collects, so the product fails past -maxSetSize before SUBSET S overflows.
const getCollectedComponent = (set: Value) => {
  const shared = shareSubsetBase(set);
  return getLazySubsets(shared, getMaximumSetSize()) ?? getUnboundedElements(shared);
};

const getUnsortedComponent = (set: Value) =>
  typeof set === "object" && isCartesianProduct(set)
    ? getUnsortedUnboundedComponent(set)
    : getCollectedComponent(set);

const describeNonSet = (value: Value) => `Expected a set but found ${formatValue(value)}`;

const describeUnenumerableFilterBase = (value: FilteredSetValue) =>
  `Attempted to enumerate { x \\in S : p(x) } when S:\n${prettyPrint(formatValue(value.base))}\nis not enumerable`;

const describeUnenumerableSet = (value: Value) =>
  `Attempted to enumerate the non-enumerable set ${formatValue(value)}`;

const enumerateSet = (
  value: Value,
  isBounded = true,
  getElements = isBounded ? getCollectedComponent : getUnboundedElements,
  opened?: OpenedStream,
): Value[] => {
  if (typeof value !== "object") throw createAttemptError(describeNonSet, value);
  const product = getPredicatedProduct(value);
  if (product) {
    // TLC's toSetEnum asks whether the parts are normalized before it draws from them, which sorts a set literal.
    const isApart = isStreamedApart(product);
    const elements = getPulledElements(getProductStream(product, opened), isBounded);
    return isApart ? sortLikeTlc(elements) : elements;
  }
  switch (value.kind) {
    case "Set":
      return value.elements;
    case "MixedSet":
      if (literalSort === "building") {
        throw new TlaEvaluationError("The set literal holds an unsorted set");
      }
      return computeLikeTlcOnFailure(sortConvertedLiteral, sortLikeTlc, value.elements, undefined);
    case "Interval":
      if (getCardinality(value) > MAXIMUM_ARRAY_LENGTH) {
        throw createAllocationError(getCardinality(value));
      }
      return getDomainOfInterval(value);
    case "Subset": {
      // TLC's SubsetValue#toSetEnum takes size() before it enumerates the base, so an overflow precedes the base's -maxSetSize failure.
      if (getSubsetBaseSize(value) > MAXIMUM_ENUMERATED_SUBSET_BASE) {
        throw createAttemptError(describeOverflow, value);
      }
      const base = getSubsetBase(value);
      if (2 ** base.length > MAXIMUM_ARRAY_LENGTH) {
        throw new TlaArrayLimitError(2 ** base.length, MAXIMUM_ARRAY_LENGTH);
      }
      return getSortedSubsets(base, 0, base.length, value.cost?.node);
    }
    case "KSubset": {
      getCardinality(value);
      const base = getKSubsetBase(value);
      return base ? getSortedSubsets(base, value.size, value.size, value.cost?.node) : [];
    }
    case "FunctionSet": {
      if (shouldCheckProductEmptiness() && isEmptySet(value)) return [];
      if (isOverriddenSet(value.domain)) {
        throw createAttemptError(describeUnenumerableFunctionSet, "domain D", value.domain);
      }
      if (typeof value.domain === "object" && value.domain.kind === "Interval") {
        getEnumeratedDomainSize(value);
      }
      markSortedSet(value.domain);
      const domain = getFunctionDomain(value.domain);
      if ((domain.length > 0 || isVersion174) && isOverriddenSet(value.range)) {
        throw createAttemptError(describeUnenumerableFunctionSet, "range R", value.range);
      }
      if (domain.length > 0) markSortedSet(value.range);
      if (isBounded && domain.length > 0 && isStreamedPastBound(value.range)) {
        setTrace.sets?.pop();
        throw new TlaSetBoundError(getSetBoundMessage());
      }
      const range = domain.length === 0 ? [] : getElements(value.range);
      return setCostModels(
        getCartesianProduct(
          domain.map(() => range),
          isBounded,
          (combination) => createSortedFunction(domain, combination),
        ),
        value.cost,
      );
    }
    case "RecordSet": {
      if (shouldCheckProductEmptiness() && isEmptySet(value)) return [];
      const fields = getComponentElements(value, getElements, isBounded);
      return setCostModels(
        getCartesianProduct(fields, isBounded, (combination) =>
          createNormalizedRecord(value.names, combination),
        ),
        value.cost,
      );
    }
    case "ProductSet": {
      if (shouldCheckProductEmptiness() && isEmptySet(value)) return [];
      const factors = getComponentElements(value, getElements, isBounded);
      return setCostModels(getCartesianProduct(factors, isBounded, createTuple), value.cost);
    }
    case "FilteredSet": {
      if (!isSetValue(value.base) || isOverriddenSet(value.base)) {
        throw createAttemptError(describeUnenumerableFilterBase, value);
      }
      const isNormalized = isConvertedNormalizedLikeTlc(value);
      const pass = value.startPass?.(true);
      const test = pass?.test ?? getPlainTest(value);
      const kept: Value[] = [];
      someOpenedElement(value.base, opened ?? openSetStream(value.base), (element) => {
        if (!test(element)) return false;
        if (isBounded) addBoundedElement(kept, element);
        else kept.push(element);
        return false;
      });
      pass?.end();
      return sortUnlessNormalized(kept, isNormalized);
    }
    case "Union":
      return enumerateUnion(value, opened);
    case "SetOperation":
      return enumerateSetOperation(value, opened);
    case "InfiniteSet":
    case "SequenceSet":
      throw createAttemptError(describeUnenumerableSet, value);
    default:
      throw createAttemptError(describeNonSet, value);
  }
};

export const toFiniteSet = (value: Value, isSortedRead?: boolean): SetValue => {
  if (typeof value === "object" && value.kind === "Set") return value;
  if (typeof value === "object" && value.kind === "Interval") {
    return createSortedSet(enumerateSet(value));
  }
  const lazy = typeof value === "object" && isLazySet(value) ? value : undefined;
  if (lazy?.enumerated) return lazy.enumerated;
  return convertSet(value, lazy, false, isSortedRead);
};

const sortConvertedSet = (value: Value, elements: Value[]) => {
  try {
    return createSortedSet(sortLikeTlc(elements));
  } catch (error) {
    if (error instanceof TlaEvaluationError && typeof value === "object") {
      error.unsortedSet ??= value;
    }
    throw error;
  }
};

const convertSet = (
  value: Value,
  lazy: ConvertibleSetValue | undefined,
  isFramedAsOpened: boolean,
  isSortedRead?: boolean,
) => {
  if (literalSort !== "none" && lazy !== undefined && hasObservedPass(lazy)) {
    throw new TlaEvaluationError("The set literal holds a filter");
  }
  if (lazy?.kind === "FilteredSet" && lazy.enumerateCompiled) {
    const compiled = lazy.enumerateCompiled();
    lazy.enumerateCompiled = undefined;
    if (compiled) {
      lazy.enumerated = compiled;
      return compiled;
    }
  }
  const sets = setTrace.sets;
  if (!isFramedAsOpened) sets?.push(value);
  const isSorted = isSortedRead ?? isConvertedSortedLikeTlc(value);
  const isNormalized = isConvertedNormalizedLikeTlc(value);
  const getElements = isSorted ? undefined : getUnsortedComponent;
  const outerSort = literalSort;
  literalSort = lazy?.kind === "MixedSet" ? outerSort : "none";
  let elements: Value[];
  try {
    elements = isFramedAsOpened
      ? enumerateSet(value, true, getElements, openOperandStream(value, false))
      : enumerateSet(value, true, getElements);
  } finally {
    literalSort = outerSort;
  }
  if (!isFramedAsOpened) sets?.pop();
  const set = isSorted ? createSortedSet(elements) : sortConvertedSet(value, elements);
  setNormalized(set, isNormalized);
  if (lazy) lazy.enumerated = set;
  return set;
};

// TLC's toSetEnum frames a set only as its elements() opens it, which for [S -> T] sorts S.
export const convertArgumentSet = (value: Value, isSortedRead?: boolean) => {
  if (
    typeof value === "object" &&
    (value.kind === "SetOperation" ||
      value.kind === "Union" ||
      value.kind === "RecordSet" ||
      value.kind === "ProductSet")
  ) {
    return setTrace.sets !== undefined && !value.enumerated
      ? convertSet(value, value, true, isSortedRead)
      : toFiniteSet(value, isSortedRead);
  }
  return toFiniteSet(value, isSortedRead);
};

// TLC's toSetEnum keeps nothing, so a filter inside runs again on the next conversion.
const toArgumentSet = (value: Value, charged: CostedSetValue | undefined) => {
  const isRepeated =
    typeof value === "object" &&
    isLazySet(value) &&
    !value.enumerated &&
    (hasObservedPass(value) || hasObservedFiniteCheck(value));
  if (typeof value === "object" && value.kind === "FilteredSet" && value.charges) {
    drainChargedSet(value.charges, value, true);
  }
  const set = charged
    ? toChargedSet(charged, false, convertArgumentSet)
    : convertArgumentSet(value);
  if (isRepeated) value.enumerated = undefined;
  return set;
};

export type CostedSetValue =
  | SubsetValue
  | KSubsetValue
  | FunctionSetValue
  | RecordSetValue
  | ProductSetValue
  | SetOperationValue
  | UnionValue;

export const getChargedSet = (value: Value): CostedSetValue | undefined => {
  if (typeof value !== "object") return undefined;
  switch (value.kind) {
    case "Subset":
    case "KSubset":
    case "FunctionSet":
    case "RecordSet":
    case "ProductSet":
    case "SetOperation":
    case "Union":
      return value.cost?.isConverted === false ? value : undefined;
    default:
      return undefined;
  }
};

export const getSetCharges = (value: Value) =>
  typeof value === "object" && "cost" in value ? value.cost?.charges : undefined;

export const isFiniteSetLikeTlc = (value: Value) =>
  (getChargedSet(value)?.cost?.charges?.isFinite ?? isFiniteSet)(value);

export const hasSetCost = (charges: ChargeTable, value: Value) =>
  getValueNode(charges, value) !== undefined || isCostedSet(charges, value);

export const isCostedSet = (charges: ChargeTable, value: Value) => {
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "Subset":
    case "KSubset":
    case "FunctionSet":
    case "RecordSet":
    case "ProductSet":
    case "SetOperation":
    case "Union":
      return value.cost !== undefined && (value.cost.node !== undefined || !value.cost.isConverted);
    case "FilteredSet":
      return value.isCached === true && getValueNode(charges, value) !== undefined;
    default:
      return false;
  }
};

const normalizeElements = (elements: Value[]) => {
  for (let index = 0; index < elements.length; index++) normalizeDeeply(elements[index]);
};

const listElements = (value: ConvertibleSetValue) => {
  if (isCartesianProduct(value)) return getPulledElements(openProductStream(value), true);
  const elements: Value[] = [];
  const add = (element: Value) => {
    addBoundedElement(elements, element);
    return false;
  };
  someOpenedElement(value, openSetStream(value), add, elements);
  return elements;
};

const convertDeeplyNormalizedSet = (value: ConvertibleSetValue, isSortedRead: boolean) => {
  const set = toFiniteSet(value, isSortedRead);
  normalizeDeeply(set);
  return set;
};

const reconvertNormalizedSet = (value: ConvertibleSetValue, isSortedRead: boolean) => {
  value.enumerated = undefined;
  normalizeElements(computeOnFailure(listElements, () => [], value, undefined));
  return toFiniteSet(value, isSortedRead);
};

// TLC's convertAndCache normalizes the elements in the order it lists them before it sorts the set, so an element fails before a comparison does.
const convertNormalizedSet = (value: Value, isSortedRead?: boolean) =>
  isDeeplyNormalizedSet(value) &&
  value.kind !== "Subset" &&
  value.enumerated === undefined &&
  !hasObservedPass(value)
    ? computeOnFailure(
        convertDeeplyNormalizedSet,
        reconvertNormalizedSet,
        value,
        isSortedRead ?? isConvertedSortedLikeTlc(value),
      )
    : toFiniteSet(value, isSortedRead);

const toCachedSet = (value: Value, isSortedRead?: boolean) => {
  if (typeof value === "object" && value.kind === "FilteredSet") {
    if (value.charges) drainChargedSet(value.charges, value, true);
    const set = toFiniteSet(value);
    markSorted(set);
    value.isCached = true;
    return set;
  }
  const set = convertNormalizedSet(value, isSortedRead);
  cacheSet(value);
  normalizeCachedSet(value);
  return set;
};

const convertAndCacheReceiver = (value: Value) => {
  const charged = getChargedSet(value);
  return charged ? toFramedSet(charged, true, toCachedSet) : toCachedSet(value);
};

// TLC's lazy sets give the set that toSetEnum builds their cost model, so enumerating it again charges them.
export const toChargedFiniteSet = (value: Value) => {
  const charged = getChargedSet(value);
  if (!charged) return toFiniteSet(value);
  const cost = charged.cost;
  const set = toFramedSet(charged, false, toFiniteSet);
  if (cost?.node !== undefined) cost.charges.values.set(set, cost.node);
  return set;
};

// TLC's lazy sets convert and cache themselves to fingerprint or permute, so only the first conversion charges.
export const convertAndCacheSet = (value: Value) => {
  const charged = getChargedSet(value);
  if (typeof value === "object" && value.kind === "FilteredSet" && value.charges) {
    drainChargedSet(value.charges, value, true);
  }
  const set = charged ? toFramedSet(charged, true, toFiniteSet) : convertNormalizedSet(value);
  cacheSet(value);
  return set;
};

// TLC frames a set as it sizes, compares or fingerprints it, but not as toSetEnum converts it.
const toFramedSet = (
  value: CostedSetValue,
  isCached: boolean,
  convert: (value: Value, isSortedRead?: boolean) => SetValue,
) => {
  const sets = setTrace.sets;
  sets?.push(value);
  const set = toChargedSet(value, isCached, convert);
  sets?.pop();
  return set;
};

const toChargedSet = (
  value: CostedSetValue,
  isCached: boolean,
  convert: (value: Value, isSortedRead?: boolean) => SetValue,
) => {
  // TLC's SetEnumValue#member scans an unsorted literal, so a literal whose sort charges a set stays unsorted.
  if (literalSort !== "none") throw new TlaEvaluationError("The set literal holds a charged set");
  const cost = value.cost;
  if (cost?.isConverted !== false) return convert(value);
  // TLC reads whether the sets are normalized before it normalizes them.
  const isSortedRead = isConvertedSortedLikeTlc(value);
  stopFirstAttempt();
  const set = cost.charges.convertCharged(value, convert, isSortedRead, isCached);
  if (isCached) cost.isConverted = true;
  return set;
};

interface ListStream {
  kind: "List";
  elements: Value[];
  position: number;
}

interface IntervalStream {
  kind: "Interval";
  low: number;
  high: number;
  next: number;
}

interface SubsetStream {
  kind: "Subsets";
  subsets: LazySubsets;
  position: number;
}

interface FilterStream {
  kind: "Filter";
  set: FilteredSetValue;
  base: ElementStream;
  test: (element: Value) => boolean;
  end: (() => void) | undefined;
}

interface ProductStream {
  kind: "Product";
  set: CartesianProduct;
  costModel: ValueCostModel | undefined;
  domain: Value[];
  parts: ElementStream[];
  current: Value[];
  isDone: boolean;
}

interface ConcatenatedStream {
  kind: "Concatenated";
  left: ElementStream;
  right: ElementStream;
}

interface SelectedStream {
  kind: "Selected";
  base: ElementStream;
  other: Value;
  isIntersection: boolean;
}

interface UnionedStream {
  kind: "Unioned";
  union: UnionValue;
  base: ElementStream;
  part: ElementStream | undefined;
}

type ElementStream =
  | ListStream
  | IntervalStream
  | SubsetStream
  | FilterStream
  | ProductStream
  | ConcatenatedStream
  | SelectedStream
  | UnionedStream;

interface CupStream {
  kind: "Cup";
  left: OpenedStream | undefined;
  right: OpenedStream | undefined;
}

type OpenedStream = ElementStream | CupStream;

type FilterPredicate = (filter: FilteredSetValue) => boolean;

const isPredicated = (value: Value, matches?: FilterPredicate): boolean => {
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "FilteredSet":
      return (
        value.isCached !== true && (!matches || matches(value) || isPredicated(value.base, matches))
      );
    case "SetOperation":
      return (
        value.hasFilter &&
        value.isCached !== true &&
        (isPredicated(value.left, matches) || isPredicated(value.right, matches))
      );
    case "Union":
      return (
        value.isCached !== true &&
        (isEnumeratedSet(value.base)
          ? hasPredicatedSet(value.base.elements, matches)
          : isPredicated(value.base, matches))
      );
    case "FunctionSet":
    case "RecordSet":
    case "ProductSet":
      return isPredicatedProduct(value, matches);
    default:
      return false;
  }
};

const isPredicatedProduct = (value: CartesianProduct, matches?: FilterPredicate) =>
  value.hasFilter &&
  value.isCached !== true &&
  !value.enumerated &&
  (value.kind === "FunctionSet"
    ? isPredicated(value.domain, matches) || isPredicated(value.range, matches)
    : hasPredicatedSet(value.kind === "RecordSet" ? value.sets : value.factors, matches));

const hasPredicatedSet = (sets: Value[], matches?: FilterPredicate) => {
  for (let index = 0; index < sets.length; index++) {
    if (isPredicated(sets[index], matches)) return true;
  }
  return false;
};

const isObservedFilter = (value: FilteredSetValue) => value.isPassObserved === true;

export const hasObservedPass = (value: Value) => isPredicated(value, isObservedFilter);

export const createFunctionSet = (
  domain: Value,
  range: Value,
  cost: SetCost | undefined,
): FunctionSetValue => ({
  kind: "FunctionSet",
  domain,
  range,
  hasFilter: isPredicated(domain) || isPredicated(range),
  cost,
});

export const createRecordSet = (
  names: string[],
  sets: Value[],
  cost: SetCost | undefined,
): RecordSetValue => ({
  kind: "RecordSet",
  names,
  sets,
  hasFilter: hasPredicatedSet(sets),
  cost,
});

export const createProductSet = (factors: Value[], cost: SetCost | undefined): ProductSetValue => ({
  kind: "ProductSet",
  factors,
  hasFilter: hasPredicatedSet(factors),
  cost,
});

export const createSetOperation = (
  operator: SetOperationValue["operator"],
  left: Value,
  right: Value,
  cost: SetCost | undefined,
): SetOperationValue => ({
  kind: "SetOperation",
  operator,
  left,
  right,
  hasFilter: isPredicated(left) || isPredicated(right),
  cost,
});

export const createUnion = (base: Value, cost: SetCost | undefined): UnionValue => ({
  kind: "Union",
  base,
  cost,
});

const getPredicatedProduct = (value: ObjectValue) =>
  isCartesianProduct(value) && isPredicatedProduct(value) ? value : undefined;

const EMPTY_STREAM: ListStream = { kind: "List", elements: [], position: 0 };

const getPlainTest = (value: FilteredSetValue) => (element: Value) => value.test(element, false);

const getEnumeratedDomain = (domain: Value) => {
  const repeatedDomain =
    typeof domain === "object" && isLazySet(domain) && !domain.enumerated && hasObservedPass(domain)
      ? domain
      : undefined;
  const elements = getFunctionDomain(domain);
  if (repeatedDomain) repeatedDomain.enumerated = undefined;
  return elements;
};

const getChargedDomain = (domain: Value) => {
  const charged = getChargedSet(domain);
  return charged ? getFunctionDomain(toArgumentSet(domain, charged)) : getEnumeratedDomain(domain);
};

const openProductParts = (stream: ProductStream | ChargedProductStream) => {
  const value = stream.set;
  if (value.kind === "RecordSet") return value.sets.length;
  if (value.kind === "ProductSet") return value.factors.length;
  if (isOverriddenSet(value.domain)) {
    throw createAttemptError(describeUnenumerableFunctionSet, "domain D", value.domain);
  }
  markSortedSet(value.domain);
  stream.domain =
    stream.kind === "ChargedProduct"
      ? getChargedDomain(value.domain)
      : getEnumeratedDomain(value.domain);
  if ((stream.domain.length > 0 || isVersion174) && isOverriddenSet(value.range)) {
    throw createAttemptError(describeUnenumerableFunctionSet, "range R", value.range);
  }
  return stream.domain.length;
};

// TLC's elements() checks that the set has an element and reads the first element of each component, which nextElement continues.
const openProductStream = (value: CartesianProduct): ElementStream => {
  if (shouldCheckProductEmptiness() && isEmptySet(value)) return EMPTY_STREAM;
  const stream: ProductStream = {
    kind: "Product",
    set: value,
    costModel: getElementCostModel(value.cost),
    domain: [],
    parts: [],
    current: [],
    isDone: false,
  };
  const count = openProductParts(stream);
  for (let index = 0; index < count; index++) {
    const part = openPart(getEnumerableComponent(value, index));
    const element = getNextElement(part);
    if (element === undefined) return EMPTY_STREAM;
    stream.parts.push(part);
    stream.current.push(element);
  }
  return stream;
};

const openPart = (value: Value): ElementStream => {
  if (typeof value !== "object") return openListPart(value);
  if (value.kind === "Interval") {
    return { kind: "Interval", low: value.low, high: value.high, next: value.low };
  }
  const sets = setTrace.sets;
  if (value.kind === "FilteredSet" && !isCachedSet(value)) {
    sets?.push(value);
    if (!isTlcEnumerable(value.base)) toFiniteSet(value);
    const base = openPart(value.base);
    const pass = value.startPass?.(false);
    const stream: FilterStream = {
      kind: "Filter",
      set: value,
      base,
      test: pass?.test ?? getPlainTest(value),
      end: pass?.end,
    };
    sets?.pop();
    return stream;
  }
  if (value.kind === "Union" && !isCachedSet(value)) return openStreamedPart(value);
  if (value.kind === "SetOperation" && isPredicated(value)) {
    return hasObservedPass(value) || setTrace.sets !== undefined
      ? openStreamedPart(value)
      : computeLikeTlcOnFailure(openListPart, openStreamedPart, value, undefined);
  }
  if (
    isCartesianProduct(value) &&
    (isPredicatedProduct(value) || (!value.enumerated && isStreamedPastBound(value)))
  ) {
    sets?.push(value);
    const stream = openProductStream(value);
    sets?.pop();
    return stream;
  }
  const shared = shareSubsetBase(value);
  if (shared === value && isPowerSet(value) && value.enumerated) {
    return { kind: "List", elements: value.enumerated.elements, position: 0 };
  }
  if (isPowerSet(value) && isStreamedPastBound(shared)) {
    const subsets = getLazySubsets(shared, getMaximumSetSize());
    if (subsets) return { kind: "Subsets", subsets, position: 0 };
  }
  return openListPart(shared);
};

const openListPart = (value: Value): ElementStream => {
  markSortedSet(value);
  return {
    kind: "List",
    elements:
      typeof value === "object" && value.kind === "Set"
        ? value.elements
        : getStreamedElements(value),
    position: 0,
  };
};

const openStreamedPart = (value: SetOperationValue | UnionValue) => {
  const sets = setTrace.sets;
  sets?.push(value);
  const stream = value.kind === "Union" ? openUnionPart(value) : openOperationPart(value);
  sets?.pop();
  return stream;
};

const openOperationPart = (value: SetOperationValue): ElementStream => {
  if (value.operator === "\\cup") {
    if (!isTlcEnumerable(value.left) || !isTlcEnumerable(value.right)) toFiniteSet(value);
    return { kind: "Concatenated", left: openPart(value.left), right: openPart(value.right) };
  }
  const isLeftDrawn = value.operator === "\\" || isTlcEnumerable(value.left);
  const drawn = isLeftDrawn ? value.left : value.right;
  if (!isTlcEnumerable(drawn)) toFiniteSet(value);
  return {
    kind: "Selected",
    base: openPart(drawn),
    other: isLeftDrawn ? value.right : value.left,
    isIntersection: value.operator === "\\cap",
  };
};

const openNextUnionPart = (value: UnionValue, base: ElementStream, index: number) => {
  const set = getNextElement(base);
  return set === undefined ? undefined : openPart(getUnionSet(set, index, value));
};

const openUnionPart = (value: UnionValue): UnionedStream => {
  if (!isTlcEnumerable(value.base)) throw createAttemptError(describeUnenumerableUnion, value);
  const base = openPart(value.base);
  return {
    kind: "Unioned",
    union: value,
    base,
    part: openNextUnionPart(value, base, 0),
  };
};

const restartPart = (stream: ProductStream, index: number) => {
  resetStream(stream.parts[index]);
  const element = getNextElement(stream.parts[index]);
  if (element === undefined) stream.isDone = true;
  else stream.current[index] = element;
};

const resetStream = (stream: ElementStream): void => {
  switch (stream.kind) {
    case "Interval":
      stream.next = stream.low;
      return;
    case "List":
    case "Subsets":
      stream.position = 0;
      return;
    case "Filter": {
      resetStream(stream.base);
      const pass = stream.set.startPass?.(false);
      stream.test = pass?.test ?? getPlainTest(stream.set);
      stream.end = pass?.end;
      return;
    }
    case "Product":
      stream.isDone = false;
      for (let index = 0; index < stream.parts.length; index++) restartPart(stream, index);
      return;
    case "Concatenated":
      resetStream(stream.left);
      resetStream(stream.right);
      return;
    case "Selected":
      resetStream(stream.base);
      return;
    case "Unioned":
      resetStream(stream.base);
      stream.part = openNextUnionPart(stream.union, stream.base, 0);
  }
};

const getNextElement = (stream: ElementStream): Value | undefined => {
  switch (stream.kind) {
    case "Interval":
      return stream.next <= stream.high ? stream.next++ : undefined;
    case "List":
      return stream.position < stream.elements.length
        ? stream.elements[stream.position++]
        : undefined;
    case "Subsets":
      return stream.position < getLazySubsetCount(stream.subsets)
        ? getLazySubsetAt(stream.subsets, stream.position++)
        : undefined;
    case "Filter":
      for (
        let element = getNextElement(stream.base);
        element !== undefined;
        element = getNextElement(stream.base)
      ) {
        if (stream.test(element)) return element;
      }
      stream.end?.();
      return undefined;
    case "Product": {
      if (stream.isDone) return undefined;
      const elements = [...stream.current];
      stream.isDone = stream.parts.length === 0;
      for (let index = stream.parts.length - 1; index >= 0 && !stream.isDone; index--) {
        const element = getNextElement(stream.parts[index]);
        if (element !== undefined) {
          stream.current[index] = element;
          break;
        }
        if (index === 0) stream.isDone = true;
        else restartPart(stream, index);
      }
      const set = stream.set;
      return setCostModel(
        set.kind === "FunctionSet"
          ? createSortedFunction(stream.domain, elements)
          : set.kind === "RecordSet"
            ? createNormalizedRecord(set.names, elements)
            : createTuple(elements),
        stream.costModel,
      );
    }
    case "Concatenated":
      return getNextElement(stream.left) ?? getNextElement(stream.right);
    case "Selected":
      for (
        let element = getNextElement(stream.base);
        element !== undefined;
        element = getNextElement(stream.base)
      ) {
        if (isElementOf(element, stream.other) === stream.isIntersection) return element;
      }
      return undefined;
    case "Unioned":
      while (stream.part !== undefined) {
        const element = getNextElement(stream.part);
        if (element !== undefined) return element;
        stream.part = openNextUnionPart(stream.union, stream.base, 1);
      }
      return undefined;
  }
};

const somePulledElement = (stream: ElementStream, visit: (element: Value) => boolean) => {
  for (
    let element = getNextElement(stream);
    element !== undefined;
    element = getNextElement(stream)
  ) {
    if (visit(element)) return true;
  }
  return false;
};

export interface ChargeTable {
  values: WeakMap<object, number>;
  costs: CostTable;
  costModels: ValueCostModel[];
  isMember: typeof isElementOf;
  convertCharged: (
    set: CostedSetValue,
    convert: (value: Value, isSortedRead: boolean) => SetValue,
    isSortedRead: boolean,
    isCached: boolean,
  ) => SetValue;
  chargeIsEmpty: (set: Value) => void;
  isFinite: (set: Value) => boolean;
  hasHashedSet: boolean;
}

export const addCost = (costs: CostTable, node: number, cost: number) => {
  costs.secondary[node] += cost;
  costs.counted += cost;
};

interface PlainStream {
  kind: "Plain";
  part: ElementStream;
}

interface ChargedLeafStream {
  kind: "ChargedLeaf";
  node: number;
  part: ElementStream;
}

interface ChargedProductStream {
  kind: "ChargedProduct";
  node: number | undefined;
  costModel: ValueCostModel | undefined;
  set: CartesianProduct;
  domain: Value[];
  parts: ChargedStream[];
  current: Value[];
  isDone: boolean;
}

interface ChargedUnionStream {
  kind: "ChargedUnion";
  node: number | undefined;
  left: ChargedStream;
  right: ChargedStream;
}

interface ChargedSelectedStream {
  kind: "ChargedSelected";
  base: ChargedStream;
  other: Value;
  isIntersection: boolean;
}

interface ChargedFilterStream {
  kind: "ChargedFilter";
  node: number;
  set: FilteredSetValue;
  base: ChargedStream;
}

interface ChargedUnionedStream {
  kind: "ChargedUnioned";
  node: number | undefined;
  union: UnionValue;
  base: ChargedStream;
  part: ChargedStream | undefined;
}

type ChargedStream =
  | PlainStream
  | ChargedLeafStream
  | ChargedProductStream
  | ChargedUnionStream
  | ChargedSelectedStream
  | ChargedFilterStream
  | ChargedUnionedStream;

const EMPTY_CHARGED_STREAM: PlainStream = { kind: "Plain", part: EMPTY_STREAM };

export const getValueNode = (charges: ChargeTable, value: Value) => {
  if (typeof value !== "object") return undefined;
  switch (value.kind) {
    case "Subset":
    case "KSubset":
    case "FunctionSet":
    case "RecordSet":
    case "ProductSet":
    case "SetOperation":
    case "Union":
      return value.cost?.node;
    case "Set":
      return charges.values.get(value) ?? value.costNode;
    default:
      return charges.values.get(value);
  }
};

const hasUnsizedOperation = (value: Value): boolean => {
  if (!isTlcEnumerable(value)) return true;
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "MixedSet":
      return !isNormalizedSet(value);
    case "SetOperation":
    case "Union":
      return !isKeptLikeTlc(value);
    case "FunctionSet":
    case "RecordSet":
    case "ProductSet":
      return isUnkeptProduct(value) && hasUnsizedComponent(value);
    case "Subset":
      return (
        value.cost?.isConverted === false &&
        (isPredicated(value.base) || hasUnsizedOperation(value.base))
      );
    case "KSubset":
      return (
        isPredicated(value.base) ||
        hasUnsizedOperation(value.base) ||
        hasObservedFiniteCheck(value.base)
      );
    default:
      return false;
  }
};

const isUnkeptProduct = (value: CartesianProduct) =>
  value.isCached !== true && !isKeptLikeTlc(value);

const hasUnsizedComponent = (value: CartesianProduct) =>
  value.kind === "FunctionSet"
    ? hasUnsizedOperation(value.domain) || hasUnsizedOperation(value.range)
    : (value.kind === "RecordSet" ? value.sets : value.factors).some(hasUnsizedOperation);

const getStreamableProduct = (value: ObjectValue) =>
  isCartesianProduct(value) && (isPredicatedProduct(value) || hasUnsizedOperation(value))
    ? value
    : undefined;

const getChargedProduct = (charges: ChargeTable, value: Value) => {
  const product = typeof value === "object" ? getStreamableProduct(value) : undefined;
  return product && hasChargedParts(charges, product) ? product : undefined;
};

const hasChargedParts = (charges: ChargeTable, product: CartesianProduct) => {
  if (product.kind === "FunctionSet") {
    return isChargedPart(charges, product.range);
  }
  const sets = product.kind === "RecordSet" ? product.sets : product.factors;
  for (let index = 0; index < sets.length; index++) {
    if (!isChargedPart(charges, sets[index])) return false;
  }
  return true;
};

export const getDrawnSet = (value: SetOperationValue) =>
  value.operator === "\\" || isTlcEnumerable(value.left) ? value.left : value.right;

const isKeptLikeTlc = (value: SetOperationValue | UnionValue | CartesianProduct) =>
  value.enumerated !== undefined && value.cost?.isConverted !== false;

const isChargedOperation = (charges: ChargeTable, value: SetOperationValue): boolean => {
  if (isKeptLikeTlc(value)) return false;
  if (value.operator !== "\\cup") {
    const drawn = getDrawnSet(value);
    return isTlcEnumerable(drawn) && isChargedPart(charges, drawn);
  }
  return (
    isCostedSet(charges, value) &&
    isTlcEnumerable(value.left) &&
    isTlcEnumerable(value.right) &&
    !isBeyondSetBound(value.left) &&
    !isBeyondSetBound(value.right) &&
    isChargedPart(charges, value.left) &&
    isChargedPart(charges, value.right)
  );
};

const isChargedUnion = (charges: ChargeTable, value: UnionValue): boolean => {
  if (isKeptLikeTlc(value)) return false;
  if (!isCostedSet(charges, value) || !isTlcEnumerable(value.base)) return false;
  if (!isEnumeratedSet(value.base)) return isChargedPart(charges, value.base);
  const sets = value.base.elements;
  for (let index = 0; index < sets.length; index++) {
    if (!isTlcEnumerable(sets[index])) return true;
    if (!isChargedPart(charges, sets[index])) return false;
  }
  return true;
};

const isChargedPart = (charges: ChargeTable, value: Value): boolean => {
  if (typeof value !== "object") return true;
  if (value.kind === "Union") {
    return value.cost?.isConverted !== false || isChargedUnion(charges, value);
  }
  if (value.kind === "SetOperation") {
    return isKeptLikeTlc(value) || isChargedOperation(charges, value);
  }
  if (value.kind !== "FunctionSet" && value.kind !== "RecordSet" && value.kind !== "ProductSet") {
    return true;
  }
  return !isCostedSet(charges, value) || !isUnkeptProduct(value) || hasChargedParts(charges, value);
};

const isChargedBase = (charges: ChargeTable, value: Value) =>
  typeof value === "object" &&
  (value.kind === "FilteredSet" ||
    isPowerSet(value) ||
    (value.kind === "SetOperation"
      ? isChargedOperation(charges, value)
      : value.kind === "Union"
        ? isChargedUnion(charges, value)
        : getChargedProduct(charges, value) !== undefined));

const getChargedFilterNode = (charges: ChargeTable, value: FilteredSetValue) =>
  isCachedSet(value) || !isChargedBase(charges, value.base)
    ? undefined
    : getValueNode(charges, value);

const openNextChargedUnionPart = (
  charges: ChargeTable,
  union: UnionValue,
  base: ChargedStream,
  index: number,
) => {
  const set = getNextChargedElement(charges, base);
  return set === undefined ? undefined : openChargedPart(charges, getUnionSet(set, index, union));
};

const openChargedPart = (charges: ChargeTable, value: Value): ChargedStream => {
  const node =
    typeof value !== "object" || value.kind === "FilteredSet" || isPowerSet(value)
      ? undefined
      : getValueNode(charges, value);
  const sets = setTrace.sets;
  if (
    typeof value === "object" &&
    (value.kind === "SetOperation" || value.kind === "Union") &&
    isKeptLikeTlc(value)
  ) {
    const part = openPart(value);
    return node === undefined ? { kind: "Plain", part } : { kind: "ChargedLeaf", node, part };
  }
  if (typeof value === "object" && value.kind === "FilteredSet") {
    const filterNode = getChargedFilterNode(charges, value);
    if (filterNode === undefined) {
      const keptNode = value.isCached ? getValueNode(charges, value) : undefined;
      return keptNode === undefined
        ? { kind: "Plain", part: openPart(value) }
        : { kind: "ChargedLeaf", node: keptNode, part: openPart(value) };
    }
    sets?.push(value);
    if (!isTlcEnumerable(value.base)) toFiniteSet(value);
    const stream: ChargedFilterStream = {
      kind: "ChargedFilter",
      node: filterNode,
      set: value,
      base: openChargedPart(charges, value.base),
    };
    sets?.pop();
    return stream;
  }
  if (typeof value === "object" && value.kind === "SetOperation" && value.operator !== "\\cup") {
    sets?.push(value);
    const drawn = getDrawnSet(value);
    const stream: ChargedSelectedStream = {
      kind: "ChargedSelected",
      base: openChargedPart(charges, drawn),
      other: drawn === value.left ? value.right : value.left,
      isIntersection: value.operator === "\\cap",
    };
    sets?.pop();
    return stream;
  }
  if (
    typeof value === "object" &&
    value.kind === "SetOperation" &&
    (node !== undefined || isChargedOperation(charges, value))
  ) {
    sets?.push(value);
    const stream: ChargedUnionStream = {
      kind: "ChargedUnion",
      node,
      left: openChargedPart(charges, value.left),
      right: openChargedPart(charges, value.right),
    };
    sets?.pop();
    return stream;
  }
  if (typeof value === "object" && value.kind === "Union" && isChargedUnion(charges, value)) {
    sets?.push(value);
    const base = openChargedPart(charges, value.base);
    const part = openNextChargedUnionPart(charges, value, base, 0);
    sets?.pop();
    return { kind: "ChargedUnioned", node, union: value, base, part };
  }
  if (
    typeof value === "object" &&
    isCartesianProduct(value) &&
    isUnkeptProduct(value) &&
    isCostedSet(charges, value)
  ) {
    sets?.push(value);
    const stream = openChargedProduct(charges, value, node);
    sets?.pop();
    return stream;
  }
  const isSubset = isPowerSet(value);
  if (
    isSubset &&
    value.kind === "Subset" &&
    value.cost?.node !== undefined &&
    value.cost.isConverted
  ) {
    return { kind: "ChargedLeaf", node: value.cost.node, part: openPart(value) };
  }
  const part = openPart(isSubset && value.cost ? convertTracedSubsetBase(value, charges) : value);
  return node === undefined ? { kind: "Plain", part } : { kind: "ChargedLeaf", node, part };
};

// TLC's isEmpty asks S \cup T, S \cap T, S \ T or { x \in S : p(x) } for its first element, which opens its enumerator.
export const isChargedEmpty = (charges: ChargeTable | undefined, value: Value): boolean => {
  if (!charges || typeof value !== "object") return isEmptySet(value);
  stopFirstAttempt();
  switch (value.kind) {
    case "SetOperation":
      if (!isChargedOperation(charges, value)) return isEmptyLikeTlc(charges, value);
      break;
    case "FilteredSet":
      if (getChargedFilterNode(charges, value) === undefined) return isEmptyLikeTlc(charges, value);
      break;
    case "RecordSet":
    case "ProductSet":
    case "FunctionSet":
      break;
    case "Union":
      if (!isChargedUnion(charges, value)) return isEmptyLikeTlc(charges, value);
      break;
    case "KSubset":
      return hasNoKSubsets(value, charges);
    default:
      return isEmptySet(value);
  }
  const sets = setTrace.sets;
  sets?.push(value);
  const isEmpty =
    value.kind === "SetOperation" || value.kind === "FilteredSet" || value.kind === "Union"
      ? getNextChargedElement(charges, openChargedPart(charges, value)) === undefined
      : value.kind === "FunctionSet"
        ? !isChargedEmpty(charges, value.domain) && isChargedEmpty(charges, value.range)
        : hasChargedEmptySet(charges, value.kind === "RecordSet" ? value.sets : value.factors);
  sets?.pop();
  return isEmpty;
};

const isEmptyLikeTlc = (charges: ChargeTable, value: Value) => {
  const sets = setTrace.sets;
  sets?.push(value);
  charges.chargeIsEmpty(value);
  const isEmpty = isEmptySet(value);
  sets?.pop();
  return isEmpty;
};

const hasChargedEmptySet = (charges: ChargeTable, sets: Value[]) => {
  for (let index = 0; index < sets.length; index++) {
    if (isChargedEmpty(charges, sets[index])) return true;
  }
  return false;
};

const openChargedProduct = (
  charges: ChargeTable,
  value: CartesianProduct,
  node: number | undefined,
): ChargedStream => {
  if (shouldCheckProductEmptiness() && isChargedEmpty(charges, value)) return EMPTY_CHARGED_STREAM;
  const stream: ChargedProductStream = {
    kind: "ChargedProduct",
    node,
    costModel: node === undefined ? undefined : charges.costModels[node],
    set: value,
    domain: [],
    parts: [],
    current: [],
    isDone: false,
  };
  const count = openProductParts(stream);
  for (let index = 0; index < count; index++) {
    const part = openChargedPart(charges, getEnumerableComponent(value, index));
    const element = getNextChargedElement(charges, part);
    if (element === undefined) return EMPTY_CHARGED_STREAM;
    stream.parts.push(part);
    stream.current.push(element);
  }
  return stream;
};

const restartChargedPart = (charges: ChargeTable, stream: ChargedProductStream, index: number) => {
  resetChargedStream(charges, stream.parts[index]);
  const element = getNextChargedElement(charges, stream.parts[index]);
  if (element === undefined) stream.isDone = true;
  else stream.current[index] = element;
};

const resetChargedStream = (charges: ChargeTable, stream: ChargedStream): void => {
  switch (stream.kind) {
    case "Plain":
    case "ChargedLeaf":
      resetStream(stream.part);
      return;
    case "ChargedProduct":
      stream.isDone = false;
      for (let index = 0; index < stream.parts.length; index++)
        restartChargedPart(charges, stream, index);
      return;
    case "ChargedUnion":
      resetChargedStream(charges, stream.left);
      resetChargedStream(charges, stream.right);
      return;
    case "ChargedSelected":
    case "ChargedFilter":
      resetChargedStream(charges, stream.base);
      return;
    case "ChargedUnioned":
      resetChargedStream(charges, stream.base);
      stream.part = openNextChargedUnionPart(charges, stream.union, stream.base, 0);
  }
};

const getNextChargedElement = (charges: ChargeTable, stream: ChargedStream): Value | undefined => {
  switch (stream.kind) {
    case "Plain":
      return getNextElement(stream.part);
    case "ChargedLeaf":
      addCost(charges.costs, stream.node, 1);
      return getNextElement(stream.part);
    case "ChargedProduct": {
      if (stream.isDone) return undefined;
      const elements = [...stream.current];
      if (stream.node !== undefined) {
        addCost(charges.costs, stream.node, Math.max(stream.parts.length, 1));
      }
      stream.isDone = stream.parts.length === 0;
      for (let index = stream.parts.length - 1; index >= 0 && !stream.isDone; index--) {
        const element = getNextChargedElement(charges, stream.parts[index]);
        if (element !== undefined) {
          stream.current[index] = element;
          break;
        }
        if (index === 0) stream.isDone = true;
        else restartChargedPart(charges, stream, index);
      }
      const set = stream.set;
      return setCostModel(
        set.kind === "FunctionSet"
          ? createSortedFunction(stream.domain, elements)
          : set.kind === "RecordSet"
            ? createNormalizedRecord(set.names, elements)
            : createTuple(elements),
        stream.costModel,
      );
    }
    case "ChargedUnion":
      if (stream.node !== undefined) addCost(charges.costs, stream.node, 1);
      return (
        getNextChargedElement(charges, stream.left) ?? getNextChargedElement(charges, stream.right)
      );
    case "ChargedSelected":
      return getNextSelectedElement(charges, stream);
    case "ChargedFilter":
      return getNextFilteredElement(charges, stream);
    case "ChargedUnioned":
      return getNextUnionedElement(charges, stream);
  }
};

// V8 runs getNextChargedElement about 0.8% slower on PS under -coverage with this loop inline.
const getNextSelectedElement = (charges: ChargeTable, stream: ChargedSelectedStream) => {
  for (
    let element = getNextChargedElement(charges, stream.base);
    element !== undefined;
    element = getNextChargedElement(charges, stream.base)
  ) {
    if (charges.isMember(element, stream.other) === stream.isIntersection) return element;
  }
  return undefined;
};

const getNextFilteredElement = (charges: ChargeTable, stream: ChargedFilterStream) => {
  for (
    let element = getNextChargedElement(charges, stream.base);
    element !== undefined;
    element = getNextChargedElement(charges, stream.base)
  ) {
    addCost(charges.costs, stream.node, 1);
    if (stream.set.test(element, false)) return element;
  }
  return undefined;
};

// TLC's UnionValue enumerator recurses into the next set, and every frame charges as it returns.
const getNextUnionedElement = (
  charges: ChargeTable,
  stream: ChargedUnionedStream,
): Value | undefined => {
  let element: Value | undefined;
  let frames = 0;
  while (stream.part !== undefined && element === undefined) {
    element = getNextChargedElement(charges, stream.part);
    if (element === undefined) {
      stream.part = openNextChargedUnionPart(charges, stream.union, stream.base, 1);
    }
    if (stream.part !== undefined) frames++;
  }
  if (stream.node !== undefined) addCost(charges.costs, stream.node, frames);
  return element;
};

const drainChargedStream = (charges: ChargeTable, stream: ChargedStream) => {
  const elements: Value[] = [];
  for (
    let element = getNextChargedElement(charges, stream);
    element !== undefined;
    element = getNextChargedElement(charges, stream)
  ) {
    addBoundedElement(elements, element);
  }
  return elements;
};

const drainChargedFilter = (charges: ChargeTable, value: FilteredSetValue, isKept: boolean) => {
  const node = getChargedFilterNode(charges, value);
  if (
    node === undefined ||
    value.enumerated ||
    !isTlcEnumerable(value.base) ||
    literalSort !== "none"
  ) {
    return undefined;
  }
  stopFirstAttempt();
  const isNormalized = isConvertedNormalizedLikeTlc(value);
  const sets = setTrace.sets;
  sets?.push(value);
  const elements = drainChargedStream(charges, {
    kind: "ChargedFilter",
    node,
    set: value,
    base: openChargedPart(charges, value.base),
  });
  sets?.pop();
  addCost(charges.costs, node, elements.length);
  const set = createSortedSet(sortUnlessNormalized(elements, isNormalized));
  setNormalized(set, isNormalized);
  if (isKept) value.enumerated = set;
  return set.elements;
};

const openChargedStream = (charges: ChargeTable, value: Value) => {
  if (typeof value !== "object") return undefined;
  const hasStream =
    value.kind === "FilteredSet"
      ? !value.enumerated &&
        isTlcEnumerable(value.base) &&
        getChargedFilterNode(charges, value) !== undefined
      : value.kind === "SetOperation"
        ? isChargedOperation(charges, value)
        : value.kind === "Union"
          ? isChargedUnion(charges, value)
          : isCartesianProduct(value) &&
            isCostedSet(charges, value) &&
            getChargedProduct(charges, value) !== undefined;
  return hasStream ? openChargedPart(charges, value) : undefined;
};

// TLC's x' \in S draws S through its enumerator, which charges its draws, and keeps nothing.
export const forEachChargedElement = (
  charges: ChargeTable,
  value: Value,
  visit: (element: Value) => void,
) => {
  const stream = openChargedStream(charges, value);
  if (!stream) return false;
  for (;;) {
    const element = getNextChargedElement(charges, stream);
    if (element === undefined) return true;
    visit(element);
  }
};

export const everyChargedElement = (
  charges: ChargeTable,
  value: Value,
  test: (element: Value) => boolean,
) => {
  const stream = openChargedStream(charges, value);
  if (!stream) return undefined;
  for (;;) {
    const element = getNextChargedElement(charges, stream);
    if (element === undefined) return true;
    if (!test(element)) return false;
  }
};

export const isStreamedSubset = (charges: ChargeTable, subset: Value, superset: Value) => {
  const stream = openChargedStream(charges, subset);
  if (!stream) return undefined;
  for (;;) {
    const item = getNextChargedElement(charges, stream);
    if (item === undefined) return true;
    if (!charges.isMember(item, superset)) return false;
  }
};

const isChargedUnionMember = (charges: ChargeTable, element: Value, base: Value) => {
  const stream = openChargedStream(charges, base);
  if (!stream) return undefined;
  for (;;) {
    const set = getNextChargedElement(charges, stream);
    if (set === undefined) return false;
    if (charges.isMember(element, set)) return true;
  }
};

export const isChargedMember = (
  charges: ChargeTable,
  element: Value,
  set: SubsetValue | UnionValue,
) => {
  const sets = setTrace.sets;
  sets?.push(set);
  const member =
    set.kind === "Subset"
      ? isStreamedSubset(charges, element, set.base)
      : isChargedUnionMember(charges, element, set.base);
  sets?.pop();
  return member;
};

// TLC's toSetEnum drains the enumerator of [S -> T], [a : S], S \X T, S \cup T, S \cap T, S \ T or { x \in S : p(x) }, which charges its draws, then charges the set its size. It keeps nothing, but convertAndCache keeps what it drains.
export const drainChargedSet = (
  charges: ChargeTable,
  value: Value,
  isKept: boolean,
  isCached = false,
) => {
  if (typeof value !== "object") return undefined;
  if (value.kind === "FilteredSet") return drainChargedFilter(charges, value, isKept);
  const node = getValueNode(charges, value);
  const drained =
    value.kind === "SetOperation"
      ? isChargedOperation(charges, value)
        ? value
        : undefined
      : value.kind === "Union"
        ? isChargedUnion(charges, value)
          ? value
          : undefined
        : isCartesianProduct(value) && isCostedSet(charges, value)
          ? getChargedProduct(charges, value)
          : undefined;
  if (drained === undefined) return undefined;
  const isApart =
    isCartesianProduct(drained) && (isStreamedApart(drained) || !isConvertedSortedLikeTlc(drained));
  const isNormalized = isConvertedNormalizedLikeTlc(drained);
  const sets = setTrace.sets;
  sets?.push(value);
  const stream = openChargedPart(charges, drained);
  sets?.pop();
  const elements = drainChargedStream(charges, stream);
  if (node !== undefined) addCost(charges.costs, node, elements.length);
  if (isCached) normalizeElements(elements);
  const set =
    drained.kind === "SetOperation" || drained.kind === "Union"
      ? createSortedSet(sortUnlessNormalized(elements, isNormalized))
      : drained.kind === "RecordSet" && !isApart
        ? createSet(elements)
        : createConvertedSet(elements, !isApart);
  setNormalized(set, isNormalized);
  if (isKept) drained.enumerated = set;
  return set.elements;
};

// TLC's FcnLambdaValue#toFcnRcd streams its domain once, so a filter inside runs only once more.
const drainObservedDomain = (charges: ChargeTable, domain: Value) => {
  const product = getChargedProduct(charges, domain);
  return product && drainChargedStream(charges, openChargedPart(charges, product));
};

const getProductStream = (value: CartesianProduct, opened: OpenedStream | undefined) =>
  opened === undefined || opened.kind === "Cup" ? openProductStream(value) : opened;

const getPulledElements = (stream: ElementStream, isBounded: boolean) => {
  const elements: Value[] = [];
  somePulledElement(stream, (element) => {
    if (isBounded) addBoundedElement(elements, element);
    else elements.push(element);
    return false;
  });
  return elements;
};

const openStream = (value: Value, isEager: boolean): OpenedStream | undefined => {
  if (typeof value !== "object" || isCachedSet(value)) return undefined;
  switch (value.kind) {
    case "MixedSet":
      toFiniteSet(value);
      return undefined;
    case "FilteredSet":
      if (!isTlcEnumerable(value.base)) toFiniteSet(value);
      return openOperandStream(value.base, isEager);
    case "Union": {
      if (!isEnumeratedSet(value.base)) return openUnionPart(value);
      const unionSets = toFiniteSet(value.base).elements;
      return unionSets.length > 0
        ? openOperandStream(getUnionSet(unionSets[0], 0, value), isEager)
        : undefined;
    }
    case "SetOperation": {
      if (value.operator === "\\" && !isTlcEnumerable(value.left)) toFiniteSet(value);
      if (
        value.operator === "\\cap" &&
        !isTlcEnumerable(value.left) &&
        !isTlcEnumerable(value.right)
      ) {
        toFiniteSet(value);
      }
      if (value.operator === "\\cup") {
        if (!isTlcEnumerable(value.left) || !isTlcEnumerable(value.right)) toFiniteSet(value);
        const left = openOperandStream(value.left, true);
        const right = openOperandStream(value.right, true);
        return left || right ? { kind: "Cup", left, right } : undefined;
      }
      return openOperandStream(
        value.operator === "\\cap" && !isTlcEnumerable(value.left) ? value.right : value.left,
        isEager,
      );
    }
    case "FunctionSet":
    case "RecordSet":
    case "ProductSet":
      if (isPredicatedProduct(value)) return openProductStream(value);
      if (isEager) openCombinedStream(value);
      return undefined;
    case "Subset":
      if (isEager) openCombinedStream(value);
      return undefined;
    case "KSubset": {
      if (!isEager) return undefined;
      const shared = shareSubsetBase(value);
      if (shared !== value) return openPart(shared);
      if (!value.enumerated) getKSubsetBase(value);
      return undefined;
    }
    default:
      return undefined;
  }
};

// TLC's elements() does this work up front, which shows only in frames or before S \cup T streams its other operand.
const openCombinedStream = (value: SubsetValue | CartesianProduct) => {
  switch (value.kind) {
    case "Subset": {
      const base = value.base;
      if (value.enumerated || (typeof base === "object" && base.kind === "Set")) return;
      if (typeof base === "object" && base.kind === "Interval") {
        getCardinality(base);
        return;
      }
      getSubsetBase(value);
      return;
    }
    case "FunctionSet": {
      if (value.enumerated || (shouldCheckProductEmptiness() && isEmptySet(value))) return;
      const domain = value.domain;
      openOperandStream(domain, true);
      if (isOverriddenSet(domain)) {
        throw createAttemptError(describeUnenumerableFunctionSet, "domain D", domain);
      }
      if (typeof domain === "object" && isLazySet(domain)) convertArgumentSet(domain);
      const isEmpty = isEmptySet(domain);
      if ((!isEmpty || isVersion174) && isOverriddenSet(value.range)) {
        throw createAttemptError(describeUnenumerableFunctionSet, "range R", value.range);
      }
      if (isEmpty) return;
      // TLC allocates per element of an interval domain that its enumerator never lists.
      if (typeof domain === "object" && domain.kind === "Interval") getEnumeratedDomainSize(value);
      openOperandStream(value.range, true);
      return;
    }
    case "RecordSet":
    case "ProductSet": {
      if (value.enumerated || (shouldCheckProductEmptiness() && isEmptySet(value))) return;
      const sets = value.kind === "RecordSet" ? value.sets : value.factors;
      for (let index = 0; index < sets.length; index++) {
        const component = getEnumerableComponent(value, index);
        openOperandStream(component, true);
        if (!shouldCheckProductEmptiness() && isEmptySet(component)) return;
      }
    }
  }
};

export const getEnumeratedDomainSize = (set: FunctionSetValue) => {
  const size = getCardinality(set.domain);
  if (size > MAXIMUM_ARRAY_LENGTH) {
    setTrace.sets?.push(set);
    throw createAllocationError(size);
  }
  return size;
};

const openOperandStream = (value: Value, isEager: boolean) => {
  const sets = setTrace.sets;
  sets?.push(value);
  const opened = openStream(value, isEager || sets !== undefined);
  sets?.pop();
  return opened;
};

const openSetStream = (value: Value) =>
  typeof value !== "object" || isCachedSet(value) ? undefined : openOperandStream(value, false);

const describeUnenumerableCup = (union: SetOperationValue) =>
  `Attempted to enumerate S \\cup T when S:\n${prettyPrint(formatValue(union.left))}\nand T:\n${prettyPrint(formatValue(union.right))}\nare not both enumerable`;

const enumerateUnion = (
  union: SetOperationValue | UnionValue,
  opened: OpenedStream | undefined,
) => {
  const elements: Value[] = [];
  const add = (element: Value) => {
    addBoundedElement(elements, element);
    return false;
  };
  if (union.kind === "Union") {
    someOpenedElement(union, opened ?? openSetStream(union), add, elements);
  } else {
    if (!isTlcEnumerable(union.left) || !isTlcEnumerable(union.right)) {
      throw createAttemptError(describeUnenumerableCup, union);
    }
    const cup = opened?.kind === "Cup" ? opened : undefined;
    const left = cup ? cup.left : openOperandStream(union.left, true);
    const right = cup ? cup.right : openOperandStream(union.right, true);
    someOpenedElement(union.left, left, add, elements);
    someOpenedElement(union.right, right, add, elements);
  }
  return toFiniteSet(createEnumeratedSet(elements)).elements;
};

// TLC's toSetEnum keeps nothing, so a filter whose pass observes something runs it again on the next pass.
const toBoundSet = (value: Value) => {
  if (
    typeof value !== "object" ||
    value.kind !== "FilteredSet" ||
    value.isPassObserved !== true ||
    value.isCached === true ||
    value.enumerated
  ) {
    return toFiniteSet(value);
  }
  const set = toFiniteSet(value);
  value.enumerated = undefined;
  return set;
};

export const getNormalizedSetElements = (value: Value, isBounded: boolean) => {
  markSortedSet(value);
  if (
    typeof value !== "object" ||
    (value.kind !== "SetOperation" &&
      value.kind !== "Union" &&
      (!isBounded ||
        (value.kind !== "FunctionSet" &&
          value.kind !== "RecordSet" &&
          value.kind !== "ProductSet"))) ||
    value.enumerated
  ) {
    return isBounded ? toBoundSet(value).elements : getUnboundedElements(value);
  }
  const isRepeated = (value.kind === "Union" || value.hasFilter) && hasObservedPass(value);
  const isSorted = isConvertedSortedLikeTlc(value);
  const isNormalized = isConvertedNormalizedLikeTlc(value);
  // TLC frames the set as its elements() opens the stream, but not as toSetEnum collects it.
  const elements = enumerateSet(
    value,
    true,
    isSorted ? undefined : getUnsortedComponent,
    setTrace.sets ? openOperandStream(value, false) : undefined,
  );
  const set = createConvertedSet(elements, isSorted);
  setNormalized(set, isNormalized);
  if (!isRepeated) value.enumerated = set;
  return set.elements;
};

// TLC frames a set as its elements() opens the stream, but not as it streams it.
export const someStreamedElement = (value: Value, visit: (element: Value) => boolean): boolean =>
  someOpenedElement(value, openSetStream(value), visit);

export const getStreamedElements = (value: Value) => {
  const opened = openSetStream(value);
  const elements: Value[] = [];
  someOpenedElement(value, opened, (element) => {
    elements.push(element);
    return false;
  });
  return elements;
};

export const isSettledValue = (value: Value): boolean => {
  if (typeof value !== "object") return true;
  switch (value.kind) {
    case "ModelValue":
    case "Interval":
      return true;
    case "Set":
      return value.elements.every(isSettledValue);
    case "Function":
      return (
        value.writtenKeys === undefined &&
        value.domain.every(isSettledValue) &&
        value.range.every(isSettledValue)
      );
    case "SetOperation":
      return (
        value.operator !== "\\cup" && isSettledValue(value.left) && isSettledValue(value.right)
      );
    case "FilteredSet":
      return isSettledValue(value.base);
    case "ProductSet":
      return value.factors.every(isSettledValue);
    default:
      return false;
  }
};

export const canMixElements = (value: Value): boolean => {
  if (typeof value !== "object") return false;
  switch (value.kind) {
    case "Set":
      return mixesTuplesAndFunctions(value.elements) || hasLazyPart(value);
    case "MixedSet":
    case "SetOperation":
    case "Union":
      return true;
    case "FilteredSet":
    case "Subset":
    case "KSubset":
      return canMixElements(value.base);
    case "FunctionSet":
      return canMixElements(value.domain) || canMixElements(value.range);
    case "RecordSet":
      return value.sets.some(canMixElements);
    case "ProductSet":
      return value.factors.some(canMixElements);
    default:
      return false;
  }
};

const isProductStreamedApart = (value: CartesianProduct): boolean =>
  value.kind === "FunctionSet"
    ? isStreamedApart(value.range)
    : (value.kind === "RecordSet" ? value.sets : value.factors).some(isStreamedApart);

const isStreamedApart = (value: Value): boolean => {
  if (typeof value !== "object" || isCachedSet(value)) return false;
  if (value.kind === "Union") return true;
  if (value.kind === "MixedSet") return !isNormalizedSet(value);
  if (value.kind === "FilteredSet" || isPowerSet(value)) return isStreamedApart(value.base);
  if (value.kind === "SetOperation") {
    return (
      value.operator === "\\cup" || isStreamedApart(value.left) || isStreamedApart(value.right)
    );
  }
  return isCartesianProduct(value) && isProductStreamedApart(value);
};

const someOpenedElement = (
  value: Value,
  opened: OpenedStream | undefined,
  visit: (element: Value) => boolean,
  collected?: Value[],
): boolean => {
  if (collected !== undefined && isBeyondSetBound(value))
    throw new TlaSetBoundError(getSetBoundMessage());
  if (typeof value !== "object" || isCachedSet(value))
    return toFiniteSet(value).elements.some(visit);
  markSortedSet(value);
  if (value.kind === "Union") {
    if (!isEnumeratedSet(value.base)) {
      return somePulledElement(opened?.kind === "Unioned" ? opened : openUnionPart(value), visit);
    }
    const sets = toFiniteSet(value.base).elements;
    for (let index = 0; index < sets.length; index++) {
      const set = getUnionSet(sets[index], index, value);
      const part = index === 0 ? opened : openSetStream(set);
      if (someOpenedElement(set, part, visit, collected)) return true;
    }
    return false;
  }
  if (value.kind === "FilteredSet" && isTlcEnumerable(value.base)) {
    const pass = value.startPass?.(false);
    if (pass) {
      if (
        someOpenedElement(value.base, opened, (element) => pass.test(element) && visit(element))
      ) {
        return true;
      }
      pass.end();
      return false;
    }
    return someOpenedElement(
      value.base,
      opened,
      (element) => value.test(element, false) && visit(element),
    );
  }
  if (isCartesianProduct(value)) {
    if (opened !== undefined) return somePulledElement(getProductStream(value, opened), visit);
    if (isProductStreamedApart(value)) {
      return enumerateSet(value, false, getStreamedElements).some(visit);
    }
    if (!value.enumerated) {
      if (!isSortedLikeTlc(value, false) || isStreamedPastBound(value)) {
        return somePulledElement(openProductStream(value), visit);
      }
      const stream = setTrace.sets ? openOperandStream(value, false) : undefined;
      const set = collectUnboundedSet(value, stream, true);
      setNormalized(set, isNormalizedLikeTlc(value));
      return set.elements.some(visit);
    }
  }
  if (value.kind === "Subset" && value.enumerated === undefined) {
    const shared = shareSubsetBase(value);
    if (shared !== value) return someOpenedElement(shared, undefined, visit, collected);
    const size = getSubsetBaseSize(value);
    if (
      size > MAXIMUM_BUILT_SUBSET_BASE ||
      (collected !== undefined && 2 ** size > getMaximumSetSize() - collected.length)
    ) {
      const base = getSubsetBase(value);
      return someSubset(base, 0, base.length, visit, value.cost?.node);
    }
  }
  if (value.kind === "KSubset") {
    if (opened !== undefined && opened.kind !== "Cup") return somePulledElement(opened, visit);
    const shared = shareSubsetBase(value);
    if (shared !== value) return someOpenedElement(shared, undefined, visit, collected);
    if (value.enumerated === undefined) {
      const base = getKSubsetBase(value);
      return (
        base !== undefined && someSubset(base, value.size, value.size, visit, value.cost?.node)
      );
    }
  }
  if (value.kind === "Interval") {
    for (let element = value.low; element <= value.high; element++) {
      if (visit(element)) return true;
    }
    return false;
  }
  if (value.kind !== "SetOperation") return getUnboundedElements(value).some(visit);
  if (value.operator === "\\cup") {
    if (!isTlcEnumerable(value.left) || !isTlcEnumerable(value.right)) {
      return toFiniteSet(value).elements.some(visit);
    }
    const cup = opened?.kind === "Cup" ? opened : undefined;
    return (
      someOpenedElement(value.left, cup?.left, visit) ||
      someOpenedElement(value.right, cup?.right, visit)
    );
  }
  const isLeftEnumerated = value.operator === "\\" || isTlcEnumerable(value.left);
  const enumerated = isLeftEnumerated ? value.left : value.right;
  const other = isLeftEnumerated ? value.right : value.left;
  if (!isTlcEnumerable(enumerated)) return toFiniteSet(value).elements.some(visit);
  return someOpenedElement(
    enumerated,
    opened,
    (element) => isElementOf(element, other) === (value.operator === "\\cap") && visit(element),
  );
};

const isAnyElement = () => true;

const describeNonSetEmptiness = (value: Value) =>
  `Shouldn't call isEmpty() on value ${prettyPrint(formatValue(value))}`;

export const isEmptySet = (value: Value): boolean => {
  if (typeof value !== "object" || !isSetValue(value)) {
    setTrace.sets?.push(value);
    throw createAttemptError(describeNonSetEmptiness, value);
  }
  switch (value.kind) {
    case "Set":
    case "MixedSet":
      return value.elements.length === 0;
    case "Interval":
      return getIntervalSize(value.low, value.high) === 0;
    case "InfiniteSet":
      if (value.name === "Any") {
        throw new TlaEvaluationError("Shouldn't call isEmpty() on value ANY");
      }
      return false;
    case "Subset":
    case "SequenceSet":
      return false;
  }
  const sets = setTrace.sets;
  if (sets === undefined) return isEmptyComposite(value);
  sets.push(value);
  const isEmpty = isEmptyComposite(value);
  sets.pop();
  return isEmpty;
};

const isEmptyComposite = (
  value:
    | KSubsetValue
    | ProductSetValue
    | RecordSetValue
    | FunctionSetValue
    | UnionValue
    | SetOperationValue
    | FilteredSetValue,
): boolean => {
  switch (value.kind) {
    case "KSubset":
      return hasNoKSubsets(value);
    case "ProductSet":
      return value.factors.some(isEmptySet);
    case "RecordSet":
      return value.sets.some(isEmptySet);
    case "FunctionSet":
      return !isEmptySet(value.domain) && isEmptySet(value.range);
    default:
      return !someStreamedElement(value, isAnyElement);
  }
};

const getProductCardinality = (
  sets: Value[],
  version: TlcVersion | undefined,
  charges: ChargeTable | undefined,
  describe: () => string,
) =>
  sets.reduce<number>((product, set) => {
    const size = product * getCardinality(set, version, charges);
    if (size > MAXIMUM_INTEGER) throw createAttemptError(describe);
    return size;
  }, 1);

const describeOverflow = (value: Value) =>
  `Overflow when computing the number of elements in:\n${prettyPrint(formatValue(value))}`;

const describeScalarCardinality = (value: Value) =>
  `Attempted to compute the number of elements in the ${describeKind(value)} ${prettyPrint(formatValue(value))}.`;

const describeModelValueCardinality = (value: Value) =>
  `Attempted to compute the number of elements in the model value ${prettyPrint(formatValue(value))}.`;

const describeOverriddenCardinality = (value: Value) =>
  `Attempted to compute the number of elements in the overridden value ${prettyPrint(formatValue(value))}.`;

export const getIntervalSize = (low: number, high: number) => {
  const size = Math.max(0, high - low + 1);
  if (size > MAXIMUM_INTEGER) {
    throw new TlaEvaluationError(
      `Size of interval value exceeds the maximum representable size (32bits): ${low}..${high}.`,
    );
  }
  return size;
};

export const getCardinality = (
  value: Value,
  version?: TlcVersion,
  charges?: ChargeTable,
): number => {
  if (typeof value !== "object") throw createAttemptError(describeScalarCardinality, value);
  switch (value.kind) {
    case "ModelValue":
      throw createAttemptError(describeModelValueCardinality, value);
    case "Operator":
      throw createAttemptError(describeScalarCardinality, value);
    case "Function":
      return value.domain.length;
    case "LazyFunction":
      return getLazyDomainSize(value, version);
    case "Interval":
      return getIntervalSize(value.low, value.high);
    case "InfiniteSet":
    case "SequenceSet":
      throw createAttemptError(describeOverriddenCardinality, value);
    case "Subset":
    case "KSubset":
    case "FunctionSet":
    case "RecordSet":
    case "ProductSet": {
      const sets = setTrace.sets;
      sets?.push(value);
      const size = getCombinedCardinality(value, version, charges);
      sets?.pop();
      return size;
    }
    case "SetOperation":
    case "Union": {
      const sets = setTrace.sets;
      sets?.push(value);
      const set = charges ? toChargedSet(value, true, toCachedSet) : toCachedSet(value);
      sets?.pop();
      return set.elements.length;
    }
    default:
      markSortedSet(value);
      return toCachedSet(value).elements.length;
  }
};

// TLC's FcnParams#size sizes each bound set in turn and never asks whether their product is empty.
export const getParametersSize = (sets: Value[], version?: TlcVersion, charges?: ChargeTable) => {
  let size = 1;
  for (let index = 0; index < sets.length; index++) {
    size *= getCardinality(sets[index], version, charges);
    if (size > MAXIMUM_INTEGER) return undefined;
  }
  return size;
};

// TLC's FcnParams$Enumerator checks each bound set in turn and stops at the first empty one.
const checkParametersEnumerable = (sets: Value[]) => {
  for (let index = 0; index < sets.length; index++) {
    if (!isSetValue(sets[index])) {
      throw new TlaEvaluationError("The domains of the parameters must be enumerable.");
    }
    if (isEmptySet(sets[index])) return;
  }
};

const describeParametersOverflow = (sets: Value[], source: LazyFunctionSource | undefined) =>
  `Overflow when computing the number of elements in:\n${source === undefined ? formatValue(createProductSet(sets, undefined)) : formatLazyParameters(source)}`;

export const createParametersOverflowError = (
  sets: Value[],
  source: LazyFunctionSource | undefined,
) => createAttemptError(describeParametersOverflow, sets, source);

const getLazyParameterDomains = (value: LazyFunctionValue) =>
  value.boundTupleLengths !== undefined &&
  typeof value.domain === "object" &&
  value.domain.kind === "ProductSet"
    ? value.domain.factors
    : undefined;

const getLazyDomainSize = (
  value: LazyFunctionValue,
  version?: TlcVersion,
  charges?: ChargeTable,
) => {
  const domains = getLazyParameterDomains(value);
  if (!domains) return getCardinality(value.domain, version, charges);
  const size = getParametersSize(domains, version, charges);
  if (size === undefined) throw createParametersOverflowError(domains, value.source);
  return size;
};

const getCombinedCardinality = (
  value: SubsetValue | KSubsetValue | CartesianProduct,
  version: TlcVersion | undefined,
  charges: ChargeTable | undefined,
) => {
  switch (value.kind) {
    case "Subset": {
      const size = getSubsetBaseSize(value, version, charges);
      if (size >= 31) throw createAttemptError(describeOverflow, value);
      return 2 ** size;
    }
    case "KSubset": {
      const count = getKSubsetCount(value, version, charges);
      if (count > MAXIMUM_INTEGER) throw createAttemptError(describeKSubsetOverflow, value);
      return Number(count);
    }
    case "FunctionSet": {
      if (version !== "1.7.4") {
        if (isChargedEmpty(charges, value.domain)) return 1;
        if (isChargedEmpty(charges, value.range)) return 0;
        if (getCardinality(value.range, version, charges) === 1) return 1;
      }
      const domainSize = getCardinality(value.domain, version, charges);
      const rangeSize = getCardinality(value.range, version, charges);
      if (rangeSize <= 1) return domainSize === 0 ? 1 : rangeSize;
      let size = 1;
      for (let index = 0; index < domainSize; index++) {
        size *= rangeSize;
        if (size > MAXIMUM_INTEGER) throw createAttemptError(describeOverflow, value);
      }
      return size;
    }
    case "RecordSet":
      if (version !== "1.7.4" && isChargedEmpty(charges, value)) return 0;
      return getProductCardinality(value.sets, version, charges, () => describeOverflow(value));
    case "ProductSet":
      if (version !== "1.7.4" && isChargedEmpty(charges, value)) return 0;
      return getProductCardinality(
        value.factors,
        version,
        charges,
        () =>
          `Overflow when computing the number of elements in ${prettyPrint(formatValue(value))}`,
      );
  }
};

const describeInfiniteCheck = (value: Value) =>
  `Attempted to check if the set ${prettyPrint(formatValue(value))}is finite.`;

export const createInfiniteCheckError = (value: SetOperationValue) =>
  new TlaEvaluationError(describeInfiniteCheck(value));

export const createInfiniteFilterError = (value: FilteredSetValue) =>
  new TlaEvaluationError(
    `Attempted to check if expression of form {x \\in S : p(x)} is a finite set, but cannot check if S:\n${prettyPrint(formatValue(value.base))}\nis finite.`,
  );

export const isFiniteSet = (value: Value): boolean => {
  const sets = setTrace.sets;
  sets?.push(value);
  const isFinite = checkFiniteSet(value);
  sets?.pop();
  return isFinite;
};

const checkFiniteSet = (value: Value): boolean => {
  if (typeof value !== "object" || value.kind === "ModelValue" || value.kind === "Operator") {
    throw new TlaEvaluationError(
      `Attempted to check if the ${describeKind(value)} ${prettyPrint(formatValue(value))} is a finite set.`,
    );
  }
  switch (value.kind) {
    case "Set":
    case "MixedSet":
    case "Interval":
    case "Function":
      return true;
    case "LazyFunction":
      throw new TlaEvaluationError(
        `Attempted to check if the function:\n${prettyPrint(formatValue(value))}\nis a finite set.`,
      );
    case "InfiniteSet":
      return false;
    case "SequenceSet":
      return isFiniteSet(value.base) && isEmptySet(value.base);
    case "Subset":
      return isFiniteSet(value.base);
    case "KSubset":
      return value.size <= 0 || isFiniteSet(value.base);
    case "FunctionSet": {
      const isFiniteDomain = isFiniteSet(value.domain);
      if (isFiniteDomain && isEmptySet(value.domain)) return true;
      const isFiniteRange = isFiniteSet(value.range);
      if (isFiniteRange && isEmptySet(value.range)) return true;
      return isFiniteRange && (isFiniteDomain || getCardinality(value.range) === 1);
    }
    case "RecordSet":
    case "ProductSet": {
      const parts = value.kind === "RecordSet" ? value.sets : value.factors;
      let isAllFinite = true;
      for (const part of parts) {
        if (!isFiniteSet(part)) isAllFinite = false;
        else if (isEmptySet(part)) return true;
      }
      return isAllFinite;
    }
    case "Union":
      if (!isTlcEnumerable(value.base)) {
        throw new TlaEvaluationError(
          `Attempted to check if the nonenumerable set:\n${formatUnion(value)}\nis a finite set.`,
        );
      }
      return !someOpenedElement(
        value.base,
        openSetStream(value.base),
        (element) => !isFiniteSet(element),
      );
    case "SetOperation":
      if (value.operator === "\\cup") return isFiniteSet(value.left) && isFiniteSet(value.right);
      if (value.operator === "\\cap") {
        if (!isFiniteSet(value.left) && !isFiniteSet(value.right)) {
          throw createInfiniteCheckError(value);
        }
        return true;
      }
      if (isFiniteSet(value.left)) return true;
      if (!isFiniteSet(value.right)) throw createInfiniteCheckError(value);
      return false;
    case "FilteredSet":
      if (!isFiniteSet(getFilterInput(value))) {
        throw createInfiniteFilterError(value);
      }
      return true;
  }
};

const findStringIndex = (sortedValues: Value[], target: string, targetRank: number) => {
  const ranks = stringOrder.ranks;
  let low = 0;
  let high = sortedValues.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const element = sortedValues[middle];
    const rank = typeof element === "string" ? ranks.get(element) : undefined;
    const comparison = rank === undefined ? compareValues(element, target) : rank - targetRank;
    if (comparison === 0) return middle;
    if (comparison < 0) low = middle + 1;
    else high = middle - 1;
  }
  return -1;
};

export const findSortedIndex = (sortedValues: Value[], target: Value, compare = compareValues) => {
  if (compare === compareValues && typeof target === "string") {
    const targetRank = lookupStringRank(target);
    const searchRank = stringOrder.searchRank;
    if (targetRank !== undefined && (searchRank === undefined || targetRank < searchRank)) {
      return findStringIndex(sortedValues, target, targetRank);
    }
  }
  let low = 0;
  let high = sortedValues.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const comparison = compare(sortedValues[middle], target);
    if (comparison === 0) return middle;
    if (comparison < 0) low = middle + 1;
    else high = middle - 1;
  }
  return -1;
};

// TLC's UnionValue#union compares an element only with the ones added before it, never with itself.
const compareDistinct = (left: Value, right: Value) =>
  left === right ? 0 : compareValues(left, right);

export const createUnsortedCopy = (set: SetValue, added: Value[]): SetValue => {
  const elements = set.elements;
  if (elements.length > getMaximumSetSize()) throw new TlaSetBoundError(getSetBoundMessage());
  const isAdded = new Uint8Array(elements.length);
  const written = added.filter((element) => {
    const index = findSortedIndex(elements, element, compareDistinct);
    if (isAdded[index] === 1) return false;
    isAdded[index] = 1;
    return true;
  });
  const copy = createSortedSet(elements);
  if (written.some((element, index) => element !== elements[index])) {
    copy.writtenElements = written;
  }
  return copy;
};

const isSequenceDomain = (keys: Value[]) =>
  (keys instanceof IntervalElements && keys.interval.low === 1) ||
  keys.every((key, index) => key === index + 1);

const getDomainTest = (value: LazyFunctionValue) => {
  const charges = isCountedLazyFunction(value)
    ? value.costModel.charges
    : getChargedSet(value.domain)?.cost?.charges;
  return charges?.isMember ?? isElementOf;
};

// TLC's FcnLambdaValue#toTuple applies the function at 1, 2, ... until a key breaks the run, and caches nothing.
const getAppliedSequenceElements = (value: LazyFunctionValue) => {
  const isMember = getDomainTest(value);
  if (isMember !== isElementOf) stopFirstAttempt();
  const keys = toArgumentSet(value.domain, getChargedSet(value.domain)).elements;
  const elements: Value[] = [];
  for (let index = 0; index < keys.length; index++) {
    if (keys[index] !== index + 1) return undefined;
    elements.push(applyFunctionWith(value, keys[index], undefined, isMember, undefined));
  }
  if (isCountedLazyFunction(value) && value.costModel.node >= 0) {
    addCost(value.costModel.charges.costs, value.costModel.node, keys.length);
  }
  return elements;
};

const checkTupleDomain = (value: LazyFunctionValue) => {
  if (!isSetValue(value.domain) || isOverriddenSet(value.domain)) {
    throw new TlaEvaluationError(
      "To convert a function of form [x \\in S |-> f(x)] to a tuple, the set S must be enumerable.",
    );
  }
};

const getSequenceDomainLength = (value: LazyFunctionValue) => {
  const domain = value.domain;
  if (typeof domain === "object" && domain.kind === "Interval") {
    if (domain.high < domain.low) return 0;
    return domain.low === 1 ? domain.high : undefined;
  }
  const keys = convertArgumentSet(domain).elements;
  return isSequenceDomain(keys) ? keys.length : undefined;
};

export const getSequenceLength = (value: Value) => {
  if (!isFunctionValue(value)) return undefined;
  if (value instanceof TextUnits) return value.length;
  if (value.kind === "LazyFunction") {
    if (value.boundTupleLengths !== undefined) return undefined;
    checkTupleDomain(value);
    if (!value.enumerated) return getSequenceDomainLength(value);
  }
  const finite = toFiniteFunction(value);
  return isSortedSequenceDomain(finite.domain) ? finite.range.length : undefined;
};

export const getSequenceElements = (value: Value): Value[] | undefined => {
  if (typeof value !== "object") return undefined;
  if (value.kind === "Function") {
    if (value.functionClass === "tuple" && value.costModel === undefined) return value.range;
    if (!isSortedSequenceDomain(value.domain)) return undefined;
    chargeConversionFromFunction(value);
    return value.range;
  }
  if (value.kind !== "LazyFunction") return undefined;
  if (value.boundTupleLengths !== undefined) return undefined;
  checkTupleDomain(value);
  // Applying once and keeping the values is the same as TLC's toTuple when nothing observes an application.
  if (
    !value.enumerated &&
    (value.isApplicationObserved || getSequenceDomainLength(value) === undefined)
  ) {
    return getAppliedSequenceElements(value);
  }
  const functionValue = toFiniteFunction(value);
  if (!isSortedSequenceDomain(functionValue.domain)) return undefined;
  if (isCountedLazyFunction(value) && value.costModel.node >= 0) {
    addCost(value.costModel.charges.costs, value.costModel.node, functionValue.range.length);
  }
  return functionValue.range;
};

export const isSortedSequenceDomain = (domain: Value[]) =>
  domain.length === 0 || (domain[0] === 1 && domain[domain.length - 1] === domain.length);

const describeNonSetMembership = (element: Value, value: Value) => {
  const functionClass = isFunctionValue(value) ? getFunctionClass(value) : undefined;
  if (functionClass === "tuple") return "Attempted to check set membership in a tuple value.";
  // Deviation from TLC: a string precedence bug in MethodValue#member drops the message's first line.
  if (typeof value === "object" && value.kind === "Operator") {
    return `Attempted to check if the value:\n${prettyPrint(formatValue(element))}\nis an element of operator ${prettyPrint(formatValue(value))}`;
  }
  const prefix = `Attempted to check if the value:\n${prettyPrint(formatValue(element))}\nis an element of the`;
  if (!isFunctionValue(value))
    return `${prefix} ${describeKind(value)} ${prettyPrint(formatValue(value))}`;
  if (functionClass === "record") {
    return `Attempted to check if element:\n${prettyPrint(formatValue(element))}\nis in the record:\n${prettyPrint(formatValue(value))}`;
  }
  return `${prefix} function ${prettyPrint(formatValue(value))}`;
};

interface TracedCallStack {
  expressions: unknown[];
  isFrozen: boolean;
  sources: WeakMap<ObjectValue, unknown>;
  fingerprint?: unknown;
}

export const setTrace: { sets: Value[] | undefined; callStack?: TracedCallStack } = {
  sets: undefined,
};

export interface TraceMark {
  depth: number;
  length: number;
  isFrozen: boolean;
  fingerprint: unknown;
}

export const markTrace = (): TraceMark | undefined => {
  const sets = setTrace.sets;
  const callStack = setTrace.callStack;
  if (sets === undefined && callStack === undefined) return undefined;
  return {
    depth: sets?.length ?? 0,
    length: callStack?.expressions.length ?? 0,
    isFrozen: callStack?.isFrozen ?? false,
    fingerprint: callStack?.fingerprint,
  };
};

// TLC drops the FingerprintException of an exception it swallows, while its CallStackTool stays frozen where the exception left it.
export const dropFingerprint = (mark: TraceMark | undefined) => {
  if (mark === undefined) return;
  if (setTrace.sets) setTrace.sets.length = mark.depth;
  if (setTrace.callStack) setTrace.callStack.fingerprint = mark.fingerprint;
};

const resetTrace = (mark: TraceMark | undefined) => {
  dropFingerprint(mark);
  const callStack = setTrace.callStack;
  if (mark === undefined || !callStack) return;
  callStack.expressions.length = mark.length;
  callStack.isFrozen = mark.isFrozen;
};

export const computeLikeTlcOnFailure = <Left, Right, Result>(
  compute: (left: Left, right: Right) => Result,
  computeLikeTlc: (left: Left, right: Right) => Result,
  left: Left,
  right: Right,
  isInnerFailingLikeTlc?: (left: Left, right: Right) => boolean,
): Result => {
  const mark = markTrace();
  const sortedMark = attemptSortedCount;
  const outerAttempt = attempt;
  attempt = "stopping";
  try {
    const result = compute(left, right);
    attempt = outerAttempt;
    if (outerAttempt !== "stopping" && attemptSortedCount !== sortedMark) {
      forgetAttemptSortedSets(sortedMark);
    }
    return result;
  } catch (error) {
    attempt = outerAttempt;
    if (!(error instanceof TlaStoppedAttemptError)) {
      if (!(error instanceof TlaEvaluationError)) throw error;
      if (isInnerFailingLikeTlc?.(left, right)) throw formatUnlessAttempt(error);
    }
    resetTrace(mark);
    unmarkAttemptSortedSets(sortedMark);
    return computeLikeTlc(left, right);
  }
};

export const computeOnFailure = <Left, Right, Result>(
  compute: (left: Left, right: Right) => Result,
  onFailure: (left: Left, right: Right) => Result,
  left: Left,
  right: Right,
): Result => {
  const mark = markTrace();
  const outerAttempt = attempt;
  attempt = "deferring";
  try {
    const result = compute(left, right);
    attempt = outerAttempt;
    return result;
  } catch (error) {
    attempt = outerAttempt;
    if (!(error instanceof TlaEvaluationError)) throw error;
    resetTrace(mark);
    return onFailure(left, right);
  }
};

const formatUnlessAttempt = (error: TlaEvaluationError) => {
  if (attempt === "none") error.formatMessage();
  return error;
};

export const isFingerprintedSince = (depth: number) =>
  (setTrace.sets ?? [])
    .slice(depth)
    .some((set) => typeof set === "object" && setTrace.callStack?.sources.has(set) === true);

export const isElementOf = (element: Value, set: Value): boolean =>
  isElementOfWith(element, set, isElementOf);

export const isElementOfWith = (
  element: Value,
  set: Value,
  isMember: typeof isElementOf,
): boolean => {
  const sets = setTrace.sets;
  if (sets === undefined) return isElementOfSet(element, set, isMember);
  sets.push(set);
  const isElement = isElementOfSet(element, set, isMember);
  sets.pop();
  return isElement;
};

export const isElementOfSetLikeTlc = (element: Value, set: SetValue): boolean => {
  const sets = setTrace.sets;
  sets?.push(set);
  const isElement = isInSortedSetLikeTlc(element, set);
  sets?.pop();
  return isElement;
};

export const getElementIndexLikeTlc = (element: Value, set: SetValue) => {
  const sets = setTrace.sets;
  sets?.push(set);
  const result = searchLikeTlc(element, set.elements);
  sets?.pop();
  return result.isFound ? result.index : -1;
};

const isIntegerInSortedSet = (element: number, set: SetValue) => {
  const elements = set.elements;
  let low = 0;
  let high = elements.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const probe = elements[middle];
    if (typeof probe !== "number") return undefined;
    if (probe === element) return true;
    if (probe < element) low = middle + 1;
    else high = middle - 1;
  }
  return false;
};

const isInWrittenElements = (element: Value, members: Value[]) => {
  for (let index = 0; index < members.length; index++) {
    if (valuesEqual(members[index], element)) return true;
  }
  return false;
};

// TLC's ValueVec#search starts at the upper middle element, unlike the Arrays.binarySearch of FcnRcdValue#select, and -coverage counts what it compares.
const isInSortedElements = (element: Value, elements: Value[]) => {
  if (typeof element === "string") return findSortedIndex(elements, element) !== -1;
  let low = 0;
  let high = elements.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const comparison = compareValues(elements[middle], element);
    if (comparison === 0) return true;
    if (comparison < 0) low = middle + 1;
    else high = middle;
  }
  return false;
};

const isTupleInSortedSet = (items: Value[], set: SetValue) => {
  const elements = set.elements;
  let low = 0;
  let high = elements.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const member = elements[middle];
    let comparison: number;
    if (
      member instanceof SortedFunction &&
      member.functionClass === "tuple" &&
      member.writtenKeys === undefined
    ) {
      const length = member.domain.length;
      comparison =
        length === items.length ? compareRanges(member.range, items, false) : length - items.length;
    } else {
      comparison = compareValues(member, createTuple(items));
    }
    if (comparison === 0) return true;
    if (comparison < 0) low = middle + 1;
    else high = middle;
  }
  return false;
};

const isTupleInSortedSetLikeTlc = (items: Value[], set: SetValue) =>
  isInSortedSetLikeTlc(createTuple(items), set);

/** Does the same as `isElementOf` for a tuple of the items, which it builds only if it has to. */
export const isTupleElementOf = (items: Value[], set: Value): boolean =>
  set instanceof SortedSet &&
  (set.flags & VALUE_NORMALIZED) !== 0 &&
  setTrace.sets === undefined &&
  !isTypedModelValueCreated
    ? computeLikeTlcOnFailure(isTupleInSortedSet, isTupleInSortedSetLikeTlc, items, set)
    : isElementOf(createTuple(items), set);

const isInSortedSet = (element: Value, set: SetValue) =>
  isNormalizedSet(set) || isScalarValue(element)
    ? isInSortedElements(element, set.elements)
    : isInWrittenElements(element, getWrittenElements(set));

const isInSortedSetLikeTlc = (element: Value, set: SetValue) =>
  isNormalizedSet(set)
    ? searchLikeTlc(element, set.elements).isFound
    : isElementOfLikeTlc(element, getWrittenElements(set));

const describeTypedModelValueMember = (modelValue: ModelValue, set: Value) =>
  `Attempted to check if the typed model value ${prettyPrint(formatValue(modelValue))} is an element of\n${prettyPrint(formatValue(set))}`;

const isModelValueMember = (modelValue: ModelValue, set: Value): false => {
  if (modelValue.type !== undefined) {
    throw createAttemptError(describeTypedModelValueMember, modelValue, set);
  }
  return false;
};

// The common cases stay small enough for V8 to inline.
const isElementOfSet = (element: Value, set: Value, isMember: typeof isElementOf): boolean => {
  if (typeof element === "number" && typeof set === "object") {
    if (set.kind === "Set" && !isTypedModelValueCreated)
      return isIntegerInSortedSet(element, set) ?? isElementOfAnySet(element, set, isMember);
    if (set.kind === "Interval") return element >= set.low && element <= set.high;
  }
  return isElementOfAnySet(element, set, isMember);
};

const describeUnenumerableSubsetMember = (element: Value, set: SubsetValue | KSubsetValue) =>
  `Attempted to check if the non-enumerable value\n${prettyPrint(formatValue(element))}\nis element of\n${prettyPrint(formatValue(set))}`;

const isIntervalInSortedSet = (interval: IntervalValue, set: SetValue) => {
  const elements = set.elements;
  let low = 0;
  let high = elements.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const probe = elements[middle];
    if (typeof probe !== "number") return undefined;
    if (probe < interval.low) low = middle + 1;
    else high = middle;
  }
  for (let element = interval.low; element <= interval.high; element++, low++) {
    if (low === elements.length) return false;
    const probe = elements[low];
    if (probe !== element) return typeof probe === "number" ? false : undefined;
  }
  return true;
};

export const isIntervalSubset = (
  interval: IntervalValue,
  set: Value,
  isMember: typeof isElementOf,
) => {
  const isWithin =
    typeof set === "object" &&
    (set.kind === "Interval"
      ? set.low <= interval.low && set.high >= interval.high
      : set.kind === "InfiniteSet" &&
        (set.name === "Int" || (set.name === "Nat" && interval.low >= 0)));
  if (isWithin) return true;
  const isContained =
    typeof set === "object" && set.kind === "Set"
      ? isIntervalInSortedSet(interval, set)
      : undefined;
  if (isContained !== undefined) return isContained;
  for (let element = interval.low; element <= interval.high; element++) {
    if (!isMember(element, set)) return false;
  }
  return true;
};

const isStreamedSubsetMember = (
  element: Value,
  set: SubsetValue | KSubsetValue,
  isMember: typeof isElementOf,
) => {
  if (!isSetValue(element) || isOverriddenSet(element)) {
    throw createAttemptError(describeUnenumerableSubsetMember, element, set);
  }
  return !someStreamedElement(element, (item) => !isMember(item, set.base));
};

const isPowerSetMember = (
  element: Value,
  set: SubsetValue | KSubsetValue,
  isMember: typeof isElementOf,
) => {
  if (typeof element === "object" && element.kind === "Interval") {
    return isIntervalSubset(element, set.base, isMember);
  }
  markSortedSet(element);
  return isReducibleSet(element)
    ? areElementsOf(toFiniteSet(element).elements, set.base, isMember)
    : isStreamedSubsetMember(element, set, isMember);
};

const describeNonFunctionMember = (element: Value, set: FunctionSetValue) =>
  `Attempted to check if \n${formatValue(element)}\nwhich is not a TLC function value, is in the set of functions:\n${prettyPrint(formatValue(set))}`;

const describeNonRecordMember = (element: Value, set: RecordSetValue) =>
  `Attempted to check if non-record\n${formatValue(element)}\nis in the set of records:\n${prettyPrint(formatValue(set))}`;

const describeNonTupleMember = (element: Value, set: ProductSetValue) =>
  `Attempted to check if non-tuple\n${prettyPrint(formatValue(element))}\nis in the set of tuples:\n${prettyPrint(formatValue(set))}`;

const getFunctionSetMemberRange = (element: Value, set: FunctionSetValue) => {
  if (!isFunctionValue(element)) {
    if (isModelValue(element)) return isModelValueMember(element, set);
    throw createAttemptError(describeNonFunctionMember, element, set);
  }
  forgetOwnWrittenOrder(element);
  const functionValue = toFunctionRecord(element);
  const low = getIntervalLow(element, functionValue.domain);
  const isDomain =
    low === undefined
      ? isReceiverEqual(set.domain, createSortedSet(functionValue.domain))
      : isEqualLikeTlc(
          { kind: "Interval", low, high: low + functionValue.domain.length - 1 },
          set.domain,
        );
  return isDomain && functionValue.range;
};

const isRecordSetMember = (element: Value, set: RecordSetValue, isMember: typeof isElementOf) => {
  forgetOwnWrittenOrder(element);
  const functionValue = isFunctionValue(element) ? toFiniteFunction(element) : undefined;
  // Deviation from TLC: FcnLambdaValue#toRcd and FcnRcdValue#toRcd return null for a function on an interval, so SetOfRcdsValue#member fails on [i \in 1..0 |-> i] but not on the equal <<>>.
  if (!functionValue || !isRecordDomain(functionValue.domain)) {
    if (isModelValue(element)) return isModelValueMember(element, set);
    throw createAttemptError(describeNonRecordMember, element, set);
  }
  chargeConversionFromFunction(functionValue);
  if (functionValue.domain.length !== set.names.length) return false;
  for (let index = 0; index < set.names.length; index++) {
    if (
      set.names[index] !== functionValue.domain[index] ||
      !isMember(functionValue.range[index], set.sets[index])
    ) {
      return false;
    }
  }
  return true;
};

const getProductSetMemberElements = (element: Value, set: ProductSetValue) => {
  const elements = isFunctionValue(element) ? getSequenceElements(element) : undefined;
  if (elements === undefined) {
    const isFunction =
      isFunctionValue(element) &&
      toFunctionRecord(element).domain.every((key) => typeof key === "number");
    if (isModelValue(element)) return isModelValueMember(element, set);
    if (isFunction) return false;
    throw createAttemptError(describeNonTupleMember, element, set);
  }
  return elements.length === set.factors.length && elements;
};

// TLC's SetPredValue#member catches an EvalException, but not the FingerprintException a base with a source turns it into.
const isCaughtFilterError = (error: unknown, depth: number) =>
  error instanceof TlaEvaluationError && isEvalException(error) && !isFingerprintedSince(depth);

const describeUndecidedFilterMember = (element: Value, set: FilteredSetValue) =>
  `Cannot decide if element:\n${prettyPrint(formatValue(element))}\n is element of:\n${prettyPrint(formatValue(set.base))}\nand satisfies the predicate ${set.source?.predicate}`;

const getUnionMemberSets = (base: SetValue | MixedSetValue) => {
  const sets = toFiniteSet(base).elements;
  if (sets.length > 1) {
    for (const inner of sets) {
      if (typeof inner === "object" && inner.kind === "Set") inner.flags |= VALUE_NORMALIZED;
    }
  }
  return sets;
};

const describeUnenumerableUnionMember = (element: Value, set: UnionValue) =>
  `Attempted to check if:\n ${prettyPrint(formatValue(element))}\nis an element of the non-enumerable set:\n ${prettyPrint(formatUnion(set))}`;

const isStreamedUnionMember = (element: Value, set: UnionValue, isMember: typeof isElementOf) => {
  if (!isTlcEnumerable(set.base)) {
    throw createAttemptError(describeUnenumerableUnionMember, element, set);
  }
  return someStreamedElement(set.base, (inner) => isMember(element, inner));
};

const describeNonSequenceMember = (element: Value, set: SequenceSetValue) =>
  `Attempted to check if the value:\n${prettyPrint(formatValue(element))}\nis an element of ${prettyPrint(formatValue(set))}.`;

const getSequenceSetMemberElements = (element: Value, set: SequenceSetValue) => {
  const elements = getSequenceElements(element);
  if (elements === undefined) {
    if (isModelValue(element)) return isModelValueMember(element, set);
    throw new TlaModuleError(getAttemptMessage(describeNonSequenceMember, element, set));
  }
  return elements;
};

const describeIntervalMember = (element: Value, set: IntervalValue) =>
  `Attempted to check if the value:\n${prettyPrint(formatValue(element))}\nis in the integer interval ${prettyPrint(formatValue(set))}`;

const describeInfiniteSetMember = (element: Value, set: InfiniteSetValue) =>
  `Attempted to check if the value:\n${prettyPrint(formatValue(element))}\nis an element of ${set.name}.`;

const areElementsOf = (elements: Value[], set: Value, isMember: typeof isElementOf) => {
  for (let index = 0; index < elements.length; index++) {
    if (!isMember(elements[index], set)) return false;
  }
  return true;
};

const isElementOfAnySet = (element: Value, set: Value, isMember: typeof isElementOf): boolean => {
  if (typeof set !== "object") throw createAttemptError(describeNonSetMembership, element, set);
  switch (set.kind) {
    case "Set":
      // TLC's ValueVec#search makes the element the receiver of a sorted set's comparisons, and each member the receiver of an unsorted one's.
      return isTypedModelValueCreated || isObservedLambda(element) || isCacheableSet(element)
        ? isInSortedSetLikeTlc(element, set)
        : computeLikeTlcOnFailure(isInSortedSet, isInSortedSetLikeTlc, element, set);
    case "MixedSet":
      return set.enumerated
        ? searchLikeTlc(element, set.enumerated.elements).isFound
        : isTypedModelValueCreated || isObservedLambda(element) || isCacheableSet(element)
          ? isElementOfLikeTlc(element, set.elements)
          : computeLikeTlcOnFailure(isInWrittenElements, isElementOfLikeTlc, element, set.elements);
    case "Interval":
      if (typeof element === "number") return element >= set.low && element <= set.high;
      if (set.low <= set.high && (!isModelValue(element) || element.type !== undefined)) {
        throw createAttemptError(describeIntervalMember, element, set);
      }
      return false;
    case "InfiniteSet": {
      if (set.name === "Any") return true;
      if (isModelValue(element)) return isModelValueMember(element, set);
      const isMemberType =
        set.name === "STRING" ? typeof element === "string" : typeof element === "number";
      if (!isMemberType) {
        throw new TlaModuleError(getAttemptMessage(describeInfiniteSetMember, element, set));
      }
      return set.name !== "Nat" || (typeof element === "number" && element >= 0);
    }
    case "Subset":
      return isPowerSetMember(element, set, isMember);
    case "KSubset":
      return (
        !hasNoKSubsets(set) &&
        getCardinality(element) === set.size &&
        isPowerSetMember(element, set, isMember)
      );
    case "FunctionSet": {
      const range = getFunctionSetMemberRange(element, set);
      return range !== false && areElementsOf(range, set.range, isMember);
    }
    case "RecordSet":
      return isRecordSetMember(element, set, isMember);
    case "ProductSet": {
      const elements = getProductSetMemberElements(element, set);
      if (elements === false) return false;
      for (let index = 0; index < elements.length; index++) {
        if (!isMember(elements[index], set.factors[index])) return false;
      }
      return true;
    }
    case "FilteredSet": {
      if (set.isCached) return isMember(element, toFiniteSet(set));
      const depth = setTrace.sets?.length ?? 0;
      try {
        return isMember(element, set.base) && set.test(element, true);
      } catch (error) {
        if (!isCaughtFilterError(error, depth)) throw error;
        throw createAttemptError(describeUndecidedFilterMember, element, set);
      }
    }
    case "Union": {
      if (!isReducibleSet(set.base) || set.base.kind === "Interval") {
        return isStreamedUnionMember(element, set, isMember);
      }
      const sets = getUnionMemberSets(set.base);
      for (let index = 0; index < sets.length; index++) {
        if (isMember(element, sets[index])) return true;
      }
      return false;
    }
    case "SetOperation":
      if (set.operator === "\\cup")
        return isMember(element, set.left) || isMember(element, set.right);
      return (
        isMember(element, set.left) && isMember(element, set.right) === (set.operator === "\\cap")
      );
    case "SequenceSet": {
      const elements = getSequenceSetMemberElements(element, set);
      return elements !== false && areElementsOf(elements, set.base, isMember);
    }
    default:
      throw createAttemptError(describeNonSetMembership, element, set);
  }
};

export const isUpdatedElementOf = (element: Value, member: Value, set: Value): boolean => {
  if (
    typeof element !== "object" ||
    typeof member !== "object" ||
    typeof set !== "object" ||
    element.kind !== "Function" ||
    member.kind !== "Function" ||
    set.kind !== "FunctionSet" ||
    element.domain !== member.domain
  )
    return isElementOf(element, set);
  const range = element.range;
  for (let index = 0; index < range.length; index++) {
    const item = range[index];
    const previous = member.range[index];
    if (item !== previous && !isUpdatedElementOf(item, previous, set.range)) return false;
  }
  return true;
};

const isCountedLazyFunction = (value: LazyFunctionValue): value is CountedLazyFunctionValue =>
  "costModel" in value;

export const getLazyFunctionNode = (value: LazyFunctionValue) =>
  isCountedLazyFunction(value) ? value.costModel.node : -1;

const isLazyFunctionCopy = (value: LazyFunctionValue): value is LazyFunctionCopy =>
  "original" in value;

const getLazyFunctionCopies = (value: LazyFunctionValue) => {
  const copies: LazyFunctionCopy[] = [];
  for (let current = value; isLazyFunctionCopy(current); current = current.original) {
    copies.push(current);
  }
  return copies;
};

export const rebaseLazyFunction = (
  value: LazyFunctionValue,
  rebind: (base: LazyFunctionValue) => LazyFunctionValue | undefined,
) => {
  const copies = getLazyFunctionCopies(value);
  const rebound = rebind(copies.length === 0 ? value : copies[copies.length - 1].original);
  if (rebound === undefined) return undefined;
  let current = rebound;
  for (let index = copies.length - 1; index >= 0; index--) {
    const copy = copies[index];
    current = copyLazyFunction(current, copy.path, copy.depth, copy.newValue);
    current.enumerated = copy.enumerated;
  }
  return current;
};

// TLC evaluates the body at every key of an EXCEPT copy, then applies its EXCEPTs.
const getCopiedValue = (copy: LazyFunctionCopy, copies: LazyFunctionCopy[], key: Value) => {
  let value = copy.applyBody(key);
  for (let index = copies.length - 1; index >= 0; index--) {
    const older = copies[index];
    if (isEqualLikeTlc(older.path[older.depth], key)) {
      value = takeExcept(value, older.path, older.depth + 1, older.newValue);
    }
  }
  return value;
};

const describeNonFunction = (value: Value) => `Expected a function but found ${formatValue(value)}`;

// TLC's FcnParams$Enumerator moves the first parameter fastest.
const advanceParameters = (parts: ElementStream[], current: Value[]) => {
  for (let index = 0; index < parts.length; index++) {
    const element = getNextElement(parts[index]);
    if (element !== undefined) {
      current[index] = element;
      return true;
    }
    if (index === parts.length - 1) return false;
    resetStream(parts[index]);
    current[index] = getNextElement(parts[index]) ?? current[index];
  }
  return false;
};

const forEachParameterKey = (domains: Value[], visit: (key: Value) => void) => {
  const parts: ElementStream[] = [];
  const current: Value[] = [];
  for (let index = 0; index < domains.length; index++) {
    const part = openPart(domains[index]);
    const element = getNextElement(part);
    if (element === undefined) return;
    parts.push(part);
    current.push(element);
  }
  let hasNext = true;
  while (hasNext) {
    const key = createTuple([...current]);
    hasNext = advanceParameters(parts, current);
    visit(key);
  }
};

export const toFiniteFunction = (value: Value): FunctionValue => {
  if (typeof value === "object" && value.kind === "Function") return value;
  if (typeof value === "object" && value.kind === "LazyFunction") {
    if (value.enumerated) return value.enumerated;
    if (literalSort !== "none")
      throw new TlaEvaluationError("The set literal holds a lazy function");
    const model = isCountedLazyFunction(value) ? value.costModel : undefined;
    if (model) stopFirstAttempt();
    // TLC's FcnLambdaValue#toFcnRcd sizes its domain, which enumerates a filter under -maxSetSize, and then streams it.
    getLazyDomainSize(value, undefined, model?.charges);
    if (!isSetValue(value.domain)) {
      throw new TlaEvaluationError("The domains of formal parameters must be enumerable.");
    }
    const parameters = getLazyParameterDomains(value);
    if (parameters) checkParametersEnumerable(parameters);
    const domains = model && parameters ? shareSubsetBases(parameters, model.charges) : parameters;
    const drained =
      model && !domains ? drainObservedDomain(model.charges, value.domain) : undefined;
    const source =
      domains || drained ? value.domain : shareSubsetBase(value.domain, model?.charges);
    const isMixed = model !== undefined && canMixElements(value.domain);
    const domain =
      drained ??
      (domains
        ? []
        : isMixed && typeof source === "object" && isCartesianProduct(source)
          ? getStreamedElements(source)
          : getFunctionDomain(source, false));
    const copy = isLazyFunctionCopy(value) ? value : undefined;
    const copies = copy && getLazyFunctionCopies(copy);
    let drawn = 0;
    const applyAt = (key: Value) => {
      drawn++;
      return copy && copies ? getCopiedValue(copy, copies, key) : value.apply(key);
    };
    const range: Value[] = [];
    try {
      if (domains) {
        forEachParameterKey(domains, (key) => {
          domain.push(key);
          range.push(applyAt(key));
        });
      } else {
        for (let index = 0; index < domain.length; index++) range.push(applyAt(domain[index]));
      }
    } catch (error) {
      // TLC's FcnLambdaValue#toFcnRcd charges each domain element it draws, so a body that fails keeps the charges before it.
      if (!(error instanceof TlaStoppedAttemptError) && !drained)
        model?.chargeConstruction(
          model.charges,
          model.node,
          domains ?? [source],
          domain.length,
          drawn,
        );
      throw error;
    }
    if (!drained) {
      model?.chargeConstruction(model.charges, model.node, domains ?? [source], domain.length);
    } else if (model && model.node >= 0) {
      addCost(model.charges.costs, model.node, domain.length);
    }
    // TLC's FcnRcdValue#normalize compares the keys even when they are drawn in order, which charges tuples and functions.
    value.enumerated =
      domains || (isMixed && typeof domain[0] === "object")
        ? sortLikeFcnRcdValue([...domain], range)
        : createConstructedFunction(source, domain, range.slice());
    setCostModel(value.enumerated, model?.charges.costModels[model.node]);
    return value.enumerated;
  }
  throw createAttemptError(describeNonFunction, value);
};

export const describeMissingArgument = (
  functionValue: Value,
  argument: Value,
  version?: TlcVersion,
) => {
  // TLC sorts the sets inside a value as it formats it, so formatting a function that the message leaves out can fail.
  const showFunction = () => prettyPrint(formatValue(functionValue));
  const showArgument = () => prettyPrint(formatValue(argument));
  const is174 = version === "1.7.4";
  switch (getFunctionClass(functionValue)) {
    case "lambda":
      return `In applying the function\n${showFunction()},\nthe first argument is:\n${showArgument()}\nwhich is not in its domain.\n`;
    case "tuple":
      if (typeof argument !== "number") {
        return is174
          ? "Attempted to apply tuple to a non-integer argument."
          : `Attempted to access tuple at a non integral index: ${showArgument()}`;
      }
      return is174
        ? `Attempted to apply tuple\n${showFunction()}\nto integer ${argument} which is out of domain.`
        : `Attempted to access index ${argument} of tuple\n${showFunction()}\nwhich is out of bounds.`;
    case "record":
      if (typeof argument !== "string") {
        return is174
          ? `Attempted to apply record to a non-string value ${showArgument()}.`
          : `Attempted to access record by a non-string argument: ${showArgument()}`;
      }
      return is174
        ? `Attempted to apply the record\n${showFunction()}\nto nonexistent record field ${argument}.`
        : `Attempted to access nonexistent field '${argument}' of record\n${showFunction()}`;
    default:
      return `Attempted to apply function:\n${showFunction()}\nto argument ${showArgument()}, which is not in the domain of the function.`;
  }
};

const describeExceptKey = (functionValue: FunctionValue, argument: Value) => {
  if (!isVersion174) return describeMissingArgument(functionValue, argument);
  const shown = prettyPrint(formatValue(argument));
  return getFunctionClass(functionValue) === "tuple"
    ? `Attempted to apply tuple to a non-integer argument ${shown}.`
    : `Attempted to apply record to a non-string argument ${shown}.`;
};

const findIdenticalKey = (domain: Value[], argument: Value) => {
  const length = domain.length;
  const first = domain[0];
  if (typeof argument === "number" && typeof first === "number") {
    const offset = argument - first;
    if (offset >= 0 && offset < length && domain[offset] === argument) return offset;
    if (length <= 8) {
      for (let index = 0; index < length; index++) {
        if (domain[index] === argument) return index;
      }
      return -1;
    }
    let low = 0;
    let high = length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const probe = domain[mid];
      if (typeof probe !== "number") return -1;
      if (probe === argument) return mid;
      if (probe < argument) low = mid + 1;
      else high = mid - 1;
    }
    return -1;
  }
  if (length <= 8) {
    for (let index = 0; index < length; index++) {
      if (domain[index] === argument) return index;
    }
    return -1;
  }
  if (typeof argument === "string" && typeof first === "string") {
    const ranks = stringOrder.ranks;
    const searchRank = stringOrder.searchRank;
    if (searchRank === undefined) {
      const argRank = lookupStringRank(argument);
      let low = 0;
      let high = length - 1;
      while (low <= high) {
        const mid = (low + high) >> 1;
        const probe = domain[mid];
        if (typeof probe !== "string") return -1;
        if (probe === argument) return mid;
        const probeRank =
          ranks.get(probe) ??
          (stringOrder.batches.length === 0 ? undefined : lookupBatchRank(probe));
        let isLess: boolean;
        if (probeRank !== undefined && argRank !== undefined) isLess = probeRank < argRank;
        else if (probeRank !== undefined) isLess = true;
        else if (argRank !== undefined) isLess = false;
        else isLess = probe < argument;
        if (isLess) low = mid + 1;
        else high = mid - 1;
      }
      return -1;
    }
    let low = 0;
    let high = length - 1;
    while (low <= high) {
      const mid = (low + high) >> 1;
      const probe = domain[mid];
      if (typeof probe !== "string") return -1;
      if (probe === argument) return mid;
      if (compareStrings(probe, argument) < 0) low = mid + 1;
      else high = mid - 1;
    }
    return -1;
  }
  return -1;
};

export const createNonIntegerKeyError = (argument: Value) =>
  new TlaEvaluationError(
    `Attempted to apply function with integer domain to the non-integer argument ${prettyPrint(formatValue(argument))}`,
  );

const LINEAR_SEARCH_LIMIT = 32;

const findDomainIndex = (functionValue: FunctionValue, argument: Value) =>
  findSortedIndex(functionValue.domain, argument);

const findPlainKeyIndex = (functionValue: FunctionValue, argument: Value) =>
  holdsComponentSet(argument) ? undefined : findDomainIndex(functionValue, argument);

const isBinarySearched = (functionValue: FunctionValue) =>
  !isVersion174 &&
  functionValue.domain.length >= LINEAR_SEARCH_LIMIT &&
  (functionValue.flags & VALUE_UNSORTED) === 0 &&
  getWrittenKeys(functionValue) === functionValue.domain;

const findKeyLikeTlc = (functionValue: FunctionValue, argument: Value) => {
  const keys = getWrittenKeys(functionValue);
  const domain = functionValue.domain;
  if (isBinarySearched(functionValue)) {
    const found = findSortedIndex(keys, argument, (key, target) =>
      callTracedMethod(key, () => compareLikeTlc(key, target)),
    );
    // TLC's FcnRcdValue#selectBinarySearch checks the key it finds with equals, too.
    return found !== -1 && callTracedMethod(keys[found], () => equalsLikeTlc(keys[found], argument))
      ? found
      : -1;
  }
  const index = keys.findIndex((key) => callTracedMethod(key, () => equalsLikeTlc(key, argument)));
  return index === -1 || keys === domain ? index : domain.indexOf(keys[index]);
};

export const findKeyIndexLikeTlc = (
  functionValue: FunctionValue,
  argument: Value,
  describeWrongKey: (functionValue: FunctionValue, argument: Value) => string,
) => {
  if (typeof argument === "string" && functionValue.shape > 0) {
    return getFieldSlots(argument)[functionValue.shape];
  }
  const domain = functionValue.domain;
  if (typeof argument !== typeof domain[0]) {
    const functionClass = getFunctionClass(functionValue);
    const keyType =
      functionClass === "tuple" ? "number" : functionClass === "record" ? "string" : undefined;
    if (keyType !== undefined && typeof argument !== keyType) {
      throw new TlaEvaluationError(describeWrongKey(functionValue, argument));
    }
    if (
      keyType === undefined &&
      !isVersion174 &&
      typeof argument !== "number" &&
      isIntervalDomain(domain)
    ) {
      throw createNonIntegerKeyError(argument);
    }
  }
  if (isTypedModelValueCreated || (functionValue.flags & VALUE_UNSORTED) !== 0) {
    return findKeyLikeTlc(functionValue, argument);
  }
  const identical = findIdenticalKey(domain, argument);
  if (identical !== -1 && !holdsComponentSet(argument)) {
    if (typeof argument === "object") compareWithItself(argument, true);
    return identical;
  }
  return (
    computeOnFailure(findPlainKeyIndex, findKeyLikeTlc, functionValue, argument) ??
    computeLikeTlcOnFailure(attemptSelect, findKeyLikeTlc, functionValue, argument)
  );
};

const attemptSelect = (functionValue: FunctionValue, argument: Value) => {
  if (isBinarySearched(functionValue)) {
    const found = findDomainIndex(functionValue, argument);
    return found !== -1 && valuesEqual(functionValue.domain[found], argument) ? found : -1;
  }
  const keys = getWrittenKeys(functionValue);
  for (let index = 0; index < keys.length; index++) {
    if (valuesEqual(keys[index], argument)) {
      return keys === functionValue.domain ? index : findDomainIndex(functionValue, keys[index]);
    }
  }
  return -1;
};

export const findCountedKeyIndex: typeof findKeyIndexLikeTlc = (
  functionValue,
  argument,
  describeWrongKey,
) => {
  if (
    typeof argument !== "object" ||
    typeof functionValue.domain[0] !== "object" ||
    isTypedModelValueCreated ||
    (functionValue.flags & VALUE_UNSORTED) !== 0
  ) {
    return findKeyIndexLikeTlc(functionValue, argument, describeWrongKey);
  }
  return getChargedSet(argument) !== undefined
    ? findKeyLikeTlc(functionValue, argument)
    : computeLikeTlcOnFailure(attemptSelect, findKeyLikeTlc, functionValue, argument);
};

// Where isElementOf(key, getDomain(f)) and then applyFunction(f, key) find key, by the same comparisons made once, or undefined where only they decide it like TLC.
export const findDomainPosition = (functionValue: FunctionValue, key: Value) => {
  if (
    setTrace.sets !== undefined ||
    setTrace.callStack !== undefined ||
    isTypedModelValueCreated ||
    functionValue instanceof CanonicalPage ||
    (functionValue.flags & VALUE_UNSORTED) !== 0
  ) {
    return undefined;
  }
  const domain = functionValue.domain;
  if (typeof key === "number") {
    let low = 0;
    let high = domain.length - 1;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const probe = domain[middle];
      if (typeof probe !== "number") return undefined;
      if (probe === key) return middle;
      if (probe < key) low = middle + 1;
      else high = middle - 1;
    }
    return -1;
  }
  return typeof key === "object" && key.kind === "Function" && !(domain instanceof IntervalElements)
    ? computeOnFailure<FunctionValue, Value, number | undefined>(
        findPlainKeyIndex,
        () => undefined,
        functionValue,
        key,
      )
    : undefined;
};

export const findKeyPosition = (functionValue: FunctionValue, argument: Value) =>
  findKeyIndexLikeTlc(functionValue, argument, describeMissingArgument);

export const getKeyPosition = (functionValue: FunctionValue, argument: Value) => {
  const position = findKeyIndexLikeTlc(functionValue, argument, describeMissingArgument);
  if (position === -1) {
    throw new TlaEvaluationError(describeMissingArgument(functionValue, argument));
  }
  return position;
};

const describeBoundArgument = (
  functionValue: LazyFunctionValue,
  position: string,
  shown: Value,
  problem: string,
) =>
  `In applying the function\n${prettyPrint(formatValue(functionValue))},\nthe ${position} is:\n${prettyPrint(formatValue(shown))}\nwhich ${problem}.\n`;

const createArgumentListError = (functionValue: LazyFunctionValue, argument: Value) =>
  new TlaEvaluationError(
    describeBoundArgument(
      functionValue,
      "argument list",
      argument,
      "does not match its formal parameter",
    ),
  );

const createBoundDomainError = (argument: Value) =>
  new TlaEvaluationError(
    `Attempted to apply a function to ${formatValue(argument)}, which is not in its domain`,
  );

const createBoundNonMemberError = (
  functionValue: LazyFunctionValue,
  index: number,
  element: Value,
  tupleLength: number | undefined,
) =>
  new TlaEvaluationError(
    describeBoundArgument(
      functionValue,
      `argument number ${index + 1}`,
      element,
      tupleLength === undefined
        ? `is not in the function's domain ${formatValue(functionValue.domain)}`
        : "is not in its domain",
    ),
  );

export const toBoundTuple = (value: Value, elements: Value[]) =>
  typeof value === "object" && value.kind === "Function" && value.functionClass === "tuple"
    ? value
    : createTuple(elements);

const checkBoundTuple = (
  functionValue: LazyFunctionValue,
  index: number,
  element: Value,
  tupleLength: number | undefined,
) => {
  if (tupleLength === undefined) return element;
  const elements = getSequenceElements(element);
  if (elements === undefined || elements.length !== tupleLength) {
    throw new TlaEvaluationError(
      describeBoundArgument(
        functionValue,
        `argument number ${index + 1}`,
        element,
        "does not match its formal parameter",
      ),
    );
  }
  return toBoundTuple(element, elements);
};

// Deviation from TLC: FcnLambdaValue#apply indexes past an argument tuple shorter than the bounds and ignores a longer one, where this rejects the list.
const checkBoundArguments = (
  functionValue: LazyFunctionValue,
  tupleLengths: (number | undefined)[],
  argument: Value,
) => {
  const domain = functionValue.domain;
  const elements = getSequenceElements(argument);
  if (elements === undefined) throw createArgumentListError(functionValue, argument);
  if (typeof domain !== "object" || domain.kind !== "ProductSet") {
    throw createBoundDomainError(argument);
  }
  let components = elements;
  for (let index = 0; index < tupleLengths.length; index++) {
    if (index >= elements.length) throw createArgumentListError(functionValue, argument);
    const element = elements[index];
    const tupleLength = tupleLengths[index];
    if (!isElementOf(element, domain.factors[index])) {
      throw createBoundNonMemberError(functionValue, index, element, tupleLength);
    }
    const tuple = checkBoundTuple(functionValue, index, element, tupleLength);
    if (tuple !== element) {
      if (components === elements) components = [...elements];
      components[index] = tuple;
    }
  }
  if (elements.length > tupleLengths.length) {
    throw createArgumentListError(functionValue, argument);
  }
  return components === elements ? toBoundTuple(argument, elements) : createTuple(components);
};

const checkBoundArgumentsWith = (
  functionValue: LazyFunctionValue,
  tupleLengths: (number | undefined)[],
  argument: Value,
  isMember: typeof isElementOf,
) => {
  const domain = functionValue.domain;
  const elements = getSequenceElements(argument);
  if (elements === undefined) throw createArgumentListError(functionValue, argument);
  if (typeof domain !== "object" || domain.kind !== "ProductSet") {
    throw createBoundDomainError(argument);
  }
  let components = elements;
  for (let index = 0; index < tupleLengths.length; index++) {
    if (index >= elements.length) throw createArgumentListError(functionValue, argument);
    const element = elements[index];
    const tupleLength = tupleLengths[index];
    if (!isMember(element, domain.factors[index])) {
      throw createBoundNonMemberError(functionValue, index, element, tupleLength);
    }
    const tuple = checkBoundTuple(functionValue, index, element, tupleLength);
    if (tuple !== element) {
      if (components === elements) components = [...elements];
      components[index] = tuple;
    }
  }
  if (elements.length > tupleLengths.length) {
    throw createArgumentListError(functionValue, argument);
  }
  return components === elements ? toBoundTuple(argument, elements) : createTuple(components);
};

const checkLazyArgumentWith = (
  functionValue: LazyFunctionValue,
  argument: Value,
  isMember: typeof isElementOf,
) => {
  const tupleLengths = functionValue.boundTupleLengths;
  if (tupleLengths !== undefined) {
    return checkBoundArgumentsWith(functionValue, tupleLengths, argument, isMember);
  }
  if (!isMember(argument, functionValue.domain)) {
    throw new TlaEvaluationError(describeMissingArgument(functionValue, argument));
  }
  return argument;
};

const applyLazyBody = (
  functionValue: LazyFunctionValue,
  body: LazyFunctionValue,
  argument: Value,
  isMember: typeof isElementOf,
  isKeepLazy: boolean | undefined,
) => body.apply(checkLazyArgumentWith(functionValue, argument, isMember), isKeepLazy);

const selectLazyBody = (
  functionValue: LazyFunctionValue,
  body: LazyFunctionValue,
  argument: Value,
  isMember: typeof isElementOf,
) => {
  if (
    functionValue.boundTupleLengths !== undefined &&
    getSequenceElements(argument) === undefined
  ) {
    throw createArgumentListError(functionValue, argument);
  }
  return isMember(argument, functionValue.domain) ? body.apply(argument) : undefined;
};

const applyUncheckedBody = (
  _functionValue: LazyFunctionValue,
  body: LazyFunctionValue,
  argument: Value,
  _isMember: typeof isElementOf,
  isKeepLazy: boolean | undefined,
) => body.apply(argument, isKeepLazy);

// TLC compares the argument with each EXCEPT, and checks the domain only when none ends at it.
const applyExcepts = <Result extends Value | undefined>(
  functionValue: LazyFunctionValue,
  argument: Value,
  isMember: typeof isElementOf,
  evaluateBody: (
    functionValue: LazyFunctionValue,
    body: LazyFunctionValue,
    argument: Value,
    isMember: typeof isElementOf,
    isKeepLazy: boolean | undefined,
  ) => Result,
  isKeepLazy: boolean | undefined,
): Result | Value => {
  let deeper: LazyFunctionCopy[] | undefined;
  let current: LazyFunctionValue = functionValue;
  while (isLazyFunctionCopy(current)) {
    if (isEqualLikeTlc(current.path[current.depth], argument)) {
      if (current.depth === current.path.length - 1) break;
      if (deeper === undefined) deeper = [];
      deeper.push(current);
    }
    current = current.original;
  }
  const below = isLazyFunctionCopy(current)
    ? current.newValue
    : evaluateBody(functionValue, current, argument, isMember, isKeepLazy);
  if (deeper === undefined || below === undefined) return below;
  let value: Value = below;
  for (let index = deeper.length - 1; index >= 0; index--) {
    const copy = deeper[index];
    value = takeExcept(value, copy.path, copy.depth + 1, copy.newValue);
  }
  return value;
};

// TLC's builtins apply a function under EvalControl.Clear, and f[x] under the control it evaluates in.
export const applyFunction = (
  functionValue: Value,
  argument: Value,
  describeMissing?: (functionValue: FunctionValue, argument: Value) => string,
  isGivenKeepLazy = false,
): Value => {
  let currentFunctionValue = functionValue;
  let isKeepLazy = isGivenKeepLazy;
  for (;;) {
    if (typeof currentFunctionValue === "object" && currentFunctionValue.kind === "LazyFunction") {
      if (currentFunctionValue.enumerated) {
        currentFunctionValue = currentFunctionValue.enumerated;
        isKeepLazy = false;
        continue;
      }
      if (isLazyFunctionCopy(currentFunctionValue)) {
        return applyExcepts(currentFunctionValue, argument, isElementOf, applyLazyBody, isKeepLazy);
      }
      const tupleLengths = currentFunctionValue.boundTupleLengths;
      if (tupleLengths !== undefined) {
        return currentFunctionValue.apply(
          checkBoundArguments(currentFunctionValue, tupleLengths, argument),
          isKeepLazy,
        );
      }
      if (!isElementOf(argument, currentFunctionValue.domain)) {
        throw new TlaEvaluationError(describeMissingArgument(currentFunctionValue, argument));
      }
      return currentFunctionValue.apply(argument, isKeepLazy);
    }
    if (typeof currentFunctionValue !== "object" || currentFunctionValue.kind !== "Function") {
      throw new TlaEvaluationError(
        `Attempted to apply ${formatValue(currentFunctionValue)}, which is not a function`,
      );
    }
    if (
      typeof argument === "number" &&
      currentFunctionValue instanceof TextUnits &&
      Number.isInteger(argument) &&
      argument >= 1 &&
      argument <= currentFunctionValue.length
    ) {
      return currentFunctionValue.text.charCodeAt(argument - 1);
    }
    const describe = describeMissing ?? describeMissingArgument;
    const position = findKeyIndexLikeTlc(currentFunctionValue, argument, describe);
    if (position === -1) throw new TlaEvaluationError(describe(currentFunctionValue, argument));
    return currentFunctionValue.range[position];
  }
};

export const applyFunctionWith = (
  functionValue: Value,
  argument: Value,
  describeMissing: ((functionValue: FunctionValue, argument: Value) => string) | undefined,
  isMember: typeof isElementOf,
  isKeepLazy: boolean | undefined,
) => {
  if (
    typeof functionValue !== "object" ||
    functionValue.kind !== "LazyFunction" ||
    functionValue.enumerated !== undefined
  ) {
    const applied =
      typeof functionValue === "object" && functionValue.kind === "LazyFunction"
        ? functionValue.enumerated
        : functionValue;
    if (
      typeof argument === "object" &&
      typeof applied === "object" &&
      applied.kind === "Function"
    ) {
      const describe = describeMissing ?? describeMissingArgument;
      const position = findCountedKeyIndex(applied, argument, describe);
      if (position === -1) throw new TlaEvaluationError(describe(applied, argument));
      return applied.range[position];
    }
    return applyFunction(functionValue, argument, describeMissing, isKeepLazy);
  }
  if (isLazyFunctionCopy(functionValue)) {
    return applyExcepts(functionValue, argument, isMember, applyLazyBody, isKeepLazy);
  }
  return functionValue.apply(checkLazyArgumentWith(functionValue, argument, isMember), isKeepLazy);
};

export const getDomainInterval = (domain: Value[]) =>
  domain instanceof IntervalElements ? domain.interval : undefined;

const isSortedRecord = (record: FunctionValue) =>
  record.hash !== 0 ||
  record.fingerprint !== 0 ||
  (record.flags & (VALUE_NORMALIZED | VALUE_DEEPLY_NORMALIZED)) !== 0;

export const getDomain = (functionValue: Value): Value => {
  if (
    typeof functionValue === "object" &&
    functionValue.kind === "LazyFunction" &&
    functionValue.enumerated === undefined
  ) {
    return functionValue.domain;
  }
  const finite = toFiniteFunction(functionValue);
  const interval = getDomainInterval(finite.domain);
  if (interval) return interval;
  const set = createSortedSet(finite.domain);
  if (finite.functionClass === "record" && !isSortedRecord(finite)) {
    if (finite.writtenKeys) set.writtenElements = finite.writtenKeys;
    return set;
  }
  set.flags |= VALUE_NORMALIZED;
  return set;
};

// TLC's FcnRcdValue#getDomain normalizes the function in place, unlike RecordValue#getDomain and the snapshot Bags#BagToSet reads.
export const getDomainLikeTlc = (functionValue: FunctionValue | LazyFunctionValue) => {
  if (functionValue.kind === "Function" && functionValue.functionClass === undefined) {
    forgetWrittenOrder(functionValue);
  }
  if (
    functionValue.kind === "LazyFunction" &&
    functionValue.enumerated === undefined &&
    isCountedLazyFunction(functionValue)
  ) {
    const domains = getLazyParameterDomains(functionValue);
    // TLC's FcnLambdaValue#getDomain builds a product without a cost model, but its sets keep theirs.
    if (domains) {
      return createProductSet(domains, {
        node: undefined,
        charges: functionValue.costModel.charges,
        isConverted: false,
      });
    }
  }
  return getDomain(functionValue);
};

const copyLazyFunction = (
  functionValue: LazyFunctionValue,
  path: Value[],
  depth: number,
  newValue: Value,
) => {
  // Deviation from TLC: FcnLambdaValue#takeExcept builds its copy with new FcnLambdaValue(this), which drops cm, so TLC counts none of the copy's evaluations of the body, not even the second one at a key whose EXCEPT goes deeper.
  const copy: LazyFunctionCopy = {
    kind: "LazyFunction",
    domain: functionValue.domain,
    apply: (key, isKeepLazy) =>
      applyExcepts(copy, key, isElementOf, applyUncheckedBody, isKeepLazy),
    source: functionValue.source,
    boundTupleLengths: functionValue.boundTupleLengths,
    isApplicationObserved: functionValue.isApplicationObserved,
    original: functionValue,
    path,
    depth,
    newValue,
    applyBody: isLazyFunctionCopy(functionValue) ? functionValue.applyBody : functionValue.apply,
  };
  return isCountedLazyFunction(functionValue)
    ? Object.assign(copy, { costModel: functionValue.costModel })
    : copy;
};

const getExceptTarget = (value: Value) => {
  if (!isFunctionValue(value)) {
    throw new TlaEvaluationError(
      `Attempted to apply EXCEPT construct to the value ${prettyPrint(formatValue(value))}.`,
    );
  }
  return toFiniteFunction(value);
};

const selectPath = (value: Value, path: Value[], depth: number) => {
  let selected = value;
  for (let index = depth; index < path.length; index++) {
    const argument = path[index];
    if (
      typeof selected === "object" &&
      selected.kind === "LazyFunction" &&
      selected.enumerated === undefined
    ) {
      const applied = applyExcepts(
        selected,
        argument,
        getDomainTest(selected),
        selectLazyBody,
        undefined,
      );
      if (applied === undefined) return undefined;
      selected = applied;
      continue;
    }
    const finite = getExceptTarget(selected);
    const position = findKeyIndexLikeTlc(finite, argument, describeExceptKey);
    if (position === -1) return undefined;
    selected = finite.range[position];
  }
  return selected;
};

const takeExcept = (value: Value, path: Value[], depth: number, newValue: Value): Value => {
  if (depth === path.length) return newValue;
  if (
    typeof value === "object" &&
    value.kind === "LazyFunction" &&
    value.enumerated === undefined
  ) {
    return copyLazyFunction(value, path, depth, newValue);
  }
  const finite = getExceptTarget(value);
  const position = findKeyIndexLikeTlc(finite, path[depth], describeExceptKey);
  if (position === -1) return finite;
  return setFunctionValue(
    finite,
    position,
    takeExcept(finite.range[position], path, depth + 1, newValue),
  );
};

const findExceptPosition = (finite: FunctionValue, key: Value) => {
  if (typeof key === "string") {
    const shape = finite.shape > 0 ? finite.shape : getShape(finite);
    if (shape > 0) return getFieldSlots(key)[shape];
  }
  const domain = finite.domain;
  if (
    typeof key === "number" &&
    !isTypedModelValueCreated &&
    (finite.flags & VALUE_UNSORTED) === 0 &&
    domain instanceof IntervalElements
  ) {
    const low = domain.interval.low;
    return key >= low && key <= domain.interval.high && (key | 0) === key ? key - low : -1;
  }
  return findKeyIndexLikeTlc(finite, key, describeExceptKey);
};

interface ExceptScan {
  functionValue: FunctionValue;
  key: Value;
}

// TLC's RecordValue#equals fails on a tuple or a function that the other values' equals convert, so a key comparison can fail with the key as receiver only where the key holds a record.
const holdsRecord = (value: Value): boolean => {
  if (typeof value !== "object" || value.kind === "ModelValue") return false;
  if (value.kind === "Set") {
    const elements = value.elements;
    for (let index = 0; index < elements.length; index++) {
      if (holdsRecord(elements[index])) return true;
    }
    return false;
  }
  if (value.kind !== "Function") return true;
  if ((value.flags & VALUE_TEXT_UNITS) !== 0) return false;
  if (value.functionClass === "record") return true;
  const range = value.range;
  for (let index = 0; index < range.length; index++) {
    if (holdsRecord(range[index])) return true;
  }
  if (value.functionClass === "tuple") return false;
  const domain = value.domain;
  for (let index = 0; index < domain.length; index++) {
    if (holdsRecord(domain[index])) return true;
  }
  return false;
};

const updateFunctionAt = (
  functionValue: Value,
  path: Value[],
  depth: number,
  getNewValue: (previous: Value) => Value,
  scans: ExceptScan[] | undefined,
): Value => {
  if (depth === path.length) return getNewValue(functionValue);
  if (
    typeof functionValue === "object" &&
    functionValue.kind === "LazyFunction" &&
    functionValue.enumerated === undefined
  ) {
    const selected = selectPath(functionValue, path, depth);
    return selected === undefined
      ? functionValue
      : copyLazyFunction(functionValue, path, depth, getNewValue(selected));
  }
  const finite = getExceptTarget(functionValue);
  const key = path[depth];
  const position = findExceptPosition(finite, key);
  if (position === -1) return finite;
  if (
    scans !== undefined &&
    finite.functionClass === undefined &&
    !isIntervalDomain(finite.domain) &&
    holdsRecord(key)
  ) {
    scans.push({ functionValue: finite, key });
  }
  if (!(finite instanceof CanonicalPage)) {
    return setFunctionValue(
      finite,
      position,
      updateFunctionAt(finite.range[position], path, depth + 1, getNewValue, scans),
    );
  }
  return writePageRecord(
    finite,
    position,
    updateFunctionAt(getPageRecord(finite, position), path, depth + 1, getNewValue, scans),
  );
};

// TLC's FcnRcdValue#takeExcept finds each key again, after the new value, with the key as the receiver of equals.
const scanKeysLikeTakeExcept = (scan: ExceptScan) => {
  const key = scan.key;
  const keys = getWrittenKeys(scan.functionValue);
  for (let index = 0; index < keys.length; index++) {
    const domainKey = keys[index];
    if (callTracedMethod(key, () => equalsLikeTlc(key, domainKey))) return;
  }
};

export const updateFunction = (
  functionValue: Value,
  path: Value[],
  depth: number,
  getNewValue: (previous: Value) => Value,
): Value => {
  if (depth === path.length - 1) {
    const key = path[depth];
    if (typeof key !== "object") {
      if (
        typeof functionValue === "object" &&
        functionValue.kind === "Function" &&
        !(functionValue instanceof CanonicalPage)
      ) {
        const position = findExceptPosition(functionValue, key);
        if (position === -1) return functionValue;
        return setFunctionValue(
          functionValue,
          position,
          getNewValue(functionValue.range[position]),
        );
      }
      return updateFunctionAt(functionValue, path, depth, getNewValue, undefined);
    }
  }
  let isRecordKeyed = false;
  for (let index = depth; index < path.length && !isRecordKeyed; index++) {
    const segment = path[index];
    if (typeof segment === "object") isRecordKeyed = holdsRecord(segment);
  }
  if (!isRecordKeyed) return updateFunctionAt(functionValue, path, depth, getNewValue, undefined);
  const scans: ExceptScan[] = [];
  let isFound = false;
  const updated = updateFunctionAt(
    functionValue,
    path,
    depth,
    (previous) => {
      isFound = true;
      return getNewValue(previous);
    },
    scans,
  );
  if (isFound) {
    for (let index = 0; index < scans.length; index++) scanKeysLikeTakeExcept(scans[index]);
  }
  return updated;
};

// TLC's takeExcept builds a new value at each level of a path it finds, so none of them keeps the source or cost model of the value it updates.
const copyExceptPath = (value: Value, positions: number[], depth: number): Value => {
  if (depth === positions.length || typeof value !== "object" || value.kind !== "Function") {
    return value;
  }
  const position = positions[depth];
  return value instanceof CanonicalPage
    ? writePageRecord(
        value,
        position,
        copyExceptPath(getPageRecord(value, position), positions, depth + 1),
      )
    : copyFunctionValue(
        value,
        position,
        copyExceptPath(value.range[position], positions, depth + 1),
      );
};

interface TracedUpdate {
  path: Value[];
  getNewValue: (previous: Value) => Value;
  findKeyIndex: typeof findKeyIndexLikeTlc;
  scans: ExceptScan[];
  positions: number[];
}

const updateTracedAt = (functionValue: Value, depth: number, update: TracedUpdate): Value => {
  const path = update.path;
  if (depth === path.length) return update.getNewValue(functionValue);
  if (
    typeof functionValue === "object" &&
    functionValue.kind === "LazyFunction" &&
    functionValue.enumerated === undefined
  ) {
    const selected = selectPath(functionValue, path, depth);
    return selected === undefined
      ? functionValue
      : copyLazyFunction(functionValue, path, depth, update.getNewValue(selected));
  }
  const finite = getExceptTarget(functionValue);
  const key = path[depth];
  const position =
    typeof key === "object"
      ? update.findKeyIndex(finite, key, describeExceptKey)
      : findExceptPosition(finite, key);
  if (position === -1) return finite;
  update.positions.push(position);
  if (
    typeof key === "object" &&
    finite.functionClass === undefined &&
    !isIntervalDomain(finite.domain)
  ) {
    update.scans.push({ functionValue: finite, key });
  }
  return finite instanceof CanonicalPage
    ? writePageRecord(
        finite,
        position,
        updateTracedAt(getPageRecord(finite, position), depth + 1, update),
      )
    : setFunctionValue(finite, position, updateTracedAt(finite.range[position], depth + 1, update));
};

export const updateTracedFunction = (
  functionValue: Value,
  path: Value[],
  getNewValue: (previous: Value) => Value,
  findKeyIndex: typeof findKeyIndexLikeTlc,
): Value => {
  let isFound = false;
  const update: TracedUpdate = {
    path,
    getNewValue: (previous) => {
      isFound = true;
      return getNewValue(previous);
    },
    findKeyIndex,
    scans: [],
    positions: [],
  };
  const updated = updateTracedAt(functionValue, 0, update);
  if (!isFound) return updated;
  for (let index = 0; index < update.scans.length; index++) {
    scanKeysLikeTakeExcept(update.scans[index]);
  }
  return copyExceptPath(updated, update.positions, 0);
};

const UNREADY_HASH = 0;

// TLC fingerprints a value only with its state, so EXCEPT hashes what it stores as getValueHash does, but gives up where that would convert a lazy value or sort a set.
const getReadyHash = (value: Value): number => {
  if (value instanceof SortedFunction && value.hash !== 0 && (value.flags & VALUE_UNSORTED) === 0) {
    return value.hash;
  }
  if (typeof value !== "object" || value.kind === "ModelValue") return getValueHash(value);
  if (value.kind === "LazyFunction") {
    return value.enumerated === undefined ? UNREADY_HASH : getReadyHash(value.enumerated);
  }
  if (value.kind === "Set") {
    if (!isNormalizedSet(value)) return UNREADY_HASH;
    if (value.hash !== 0) return value.hash;
    const elements = value.elements;
    let hash = SET_HASH_SEED;
    for (let index = 0; index < elements.length; index++) {
      const elementHash = getReadyHash(elements[index]);
      if (elementHash === UNREADY_HASH || elementHash === UNFINGERPRINTABLE_HASH) {
        return elementHash;
      }
      hash = (hash + getElementContribution(elementHash)) | 0;
    }
    value.hash = hash;
    return hash;
  }
  if (value.kind !== "Function" || (value.flags & VALUE_UNSORTED) !== 0) return UNREADY_HASH;
  if (value.hash !== 0 || (value.flags & VALUE_PAGE) !== 0) return value.hash;
  if (value.writtenKeys !== undefined) return UNREADY_HASH;
  let hash = FUNCTION_HASH_SEED;
  const shape = value.shape;
  const domain = value.domain;
  const range = value.range;
  const length = domain.length;
  if (shape > 0) {
    const keyHashes = shapeKeyHashes[shape];
    for (let index = 0; index < length; index++) {
      const itemHash = getReadyHash(range[index]);
      if (itemHash === UNREADY_HASH || itemHash === UNFINGERPRINTABLE_HASH) return itemHash;
      hash = (hash + getEntryContribution(keyHashes[index], itemHash)) | 0;
    }
  } else if (value.functionClass === "tuple" && length <= TUPLE_KEY_LIMIT) {
    for (let index = 0; index < length; index++) {
      const itemHash = getReadyHash(range[index]);
      if (itemHash === UNREADY_HASH || itemHash === UNFINGERPRINTABLE_HASH) return itemHash;
      hash = (hash + getEntryContribution(TUPLE_KEY_HASHES[index], itemHash)) | 0;
    }
  } else {
    for (let index = 0; index < length; index++) {
      const keyHash = getReadyHash(domain[index]);
      if (keyHash === UNREADY_HASH || keyHash === UNFINGERPRINTABLE_HASH) return keyHash;
      const itemHash = getReadyHash(range[index]);
      if (itemHash === UNREADY_HASH || itemHash === UNFINGERPRINTABLE_HASH) return itemHash;
      hash = (hash + getEntryContribution(keyHash, itemHash)) | 0;
    }
  }
  value.hash = hash;
  return hash;
};

export const setRecordFields = (source: FunctionValue, range: Value[]) => {
  const changed = setFunctionClass(
    createSortedFunction(source.domain, range),
    source.functionClass,
  );
  const shape = source.shape;
  changed.shape = shape;
  let isInnerHashed = source.hash !== 0 && source.hash !== UNFINGERPRINTABLE_HASH;
  let isFingerprinted = source.fingerprint !== 0;
  if (!isInnerHashed && !isFingerprinted) return changed;
  let hash = source.hash;
  let fingerprint = source.fingerprint;
  const keyHashes = shape > 0 ? shapeKeyHashes[shape] : undefined;
  const keyFingerprints = shape > 0 ? shapeKeyFingerprints[shape] : undefined;
  for (let index = 0; index < range.length; index++) {
    const previous = source.range[index];
    const next = range[index];
    if (next === previous) continue;
    const nextHash = getReadyHash(next);
    if (nextHash === UNREADY_HASH || nextHash === UNFINGERPRINTABLE_HASH) {
      isInnerHashed = false;
      isFingerprinted = false;
      break;
    }
    if (isInnerHashed) {
      const keyHash =
        keyHashes !== undefined ? keyHashes[index] : getValueHash(source.domain[index]);
      hash =
        (hash -
          getEntryContribution(keyHash, getValueHash(previous)) +
          getEntryContribution(keyHash, nextHash)) |
        0;
    }
    if (isFingerprinted) {
      const keyFingerprint =
        keyFingerprints !== undefined
          ? keyFingerprints[index]
          : getValueFingerprint(source.domain[index]);
      fingerprint =
        (fingerprint -
          getEntryFingerprintOf(keyFingerprint, getValueFingerprint(previous)) +
          getEntryFingerprintOf(keyFingerprint, getValueFingerprint(next))) |
        0;
    }
  }
  if (isInnerHashed) changed.hash = hash;
  if (isFingerprinted) changed.fingerprint = fingerprint;
  return changed;
};

export const createChangedFunction = (source: FunctionValue, range: Value[]) => {
  const changed = setFunctionClass(
    createSortedFunction(source.domain, range),
    source.functionClass,
  );
  const shape = source.shape;
  changed.shape = shape;
  let isInnerHashed = source.hash !== 0 && source.hash !== UNFINGERPRINTABLE_HASH;
  if (!isInnerHashed) return changed;
  let hash = source.hash;
  const keyHashes = shape > 0 ? shapeKeyHashes[shape] : undefined;
  const isSmallTuple =
    keyHashes === undefined && source.functionClass === "tuple" && range.length <= TUPLE_KEY_LIMIT;
  for (let index = 0; index < range.length && isInnerHashed; index++) {
    const previous = source.range[index];
    const next = range[index];
    if (next === previous) continue;
    const nextHash = getReadyHash(next);
    if (nextHash === UNREADY_HASH || nextHash === UNFINGERPRINTABLE_HASH) {
      isInnerHashed = false;
      break;
    }
    const keyHash =
      keyHashes !== undefined
        ? keyHashes[index]
        : isSmallTuple
          ? TUPLE_KEY_HASHES[index]
          : getValueHash(source.domain[index]);
    hash =
      (hash -
        getEntryContribution(keyHash, getValueHash(previous)) +
        getEntryContribution(keyHash, nextHash)) |
      0;
  }
  if (isInnerHashed) changed.hash = hash;
  return changed;
};

const isHashedFunction = (value: Value): value is FunctionValue =>
  typeof value === "object" &&
  value.kind === "Function" &&
  value.hash !== 0 &&
  value.hash !== UNFINGERPRINTABLE_HASH;

export const hashInsertedEntry = (
  holder: Value,
  functionValue: FunctionValue,
  inserted: FunctionValue,
  key: Value,
  value: Value,
) => {
  if (
    typeof holder !== "object" ||
    holder.kind !== "Function" ||
    holder instanceof CanonicalPage ||
    inserted.writtenKeys !== undefined
  ) {
    return;
  }
  const isHolderHashed = holder.hash !== 0 && holder.hash !== UNFINGERPRINTABLE_HASH;
  if ((!isHolderHashed && holder.fingerprint === 0) || !isHashedFunction(functionValue)) return;
  const domain = functionValue.domain;
  const range = functionValue.range;
  let isFingerprinted = holder.fingerprint !== 0 && functionValue.fingerprint !== 0;
  for (let index = 0; index < domain.length; index++) {
    const entryKey = domain[index];
    const entryValue = range[index];
    if (!isHashedFunction(entryKey) || !isHashedFunction(entryValue)) return;
    isFingerprinted &&= entryKey.fingerprint !== 0 && entryValue.fingerprint !== 0;
  }
  const keyHash = getReadyHash(key);
  if (keyHash === UNREADY_HASH || keyHash === UNFINGERPRINTABLE_HASH) return;
  const valueHash = getReadyHash(value);
  if (valueHash === UNREADY_HASH || valueHash === UNFINGERPRINTABLE_HASH) return;
  const hash = (functionValue.hash + getEntryContribution(keyHash, valueHash)) | 0;
  inserted.hash = hash;
  if (isFingerprinted && hash !== UNREADY_HASH && hash !== UNFINGERPRINTABLE_HASH) {
    inserted.fingerprint = (functionValue.fingerprint + getEntryFingerprint(key, value)) | 0;
  }
};

export const setFunctionValue = (finite: FunctionValue, position: number, next: Value) =>
  finite.range[position] === next && finite.writtenKeys === undefined
    ? finite
    : copyFunctionValue(finite, position, next);

const copyFunctionValue = (finite: FunctionValue, position: number, next: Value) => {
  const previous = finite.range[position];
  const range = finite.range.slice();
  range[position] = next;
  if ((finite.flags & VALUE_UNSORTED) !== 0)
    return createUnsortedFunction(finite.domain.slice(), range);
  const updated = setFunctionClass(
    createSortedFunction(finite.domain, range),
    finite.functionClass,
  );
  updated.writtenKeys = finite.writtenKeys;
  if (finite.functionClass === "record" && isSortedRecord(finite)) {
    updated.flags |= VALUE_NORMALIZED;
  }
  const shape = finite.shape > 0 ? finite.shape : getShape(finite);
  updated.shape = shape;
  const isInnerHashed = finite.hash !== 0 && finite.hash !== UNFINGERPRINTABLE_HASH;
  if (!isInnerHashed && finite.fingerprint === 0) return updated;
  if (previous === next) {
    updated.hash = finite.hash;
    updated.fingerprint = finite.fingerprint;
    return updated;
  }
  const nextHash = getReadyHash(next);
  if (nextHash === UNREADY_HASH || nextHash === UNFINGERPRINTABLE_HASH) return updated;
  const isSmallTuple =
    shape === 0 && finite.functionClass === "tuple" && position < TUPLE_KEY_LIMIT;
  if (isInnerHashed) {
    const keyHash =
      shape > 0
        ? shapeKeyHashes[shape][position]
        : isSmallTuple
          ? TUPLE_KEY_HASHES[position]
          : getValueHash(finite.domain[position]);
    updated.hash =
      (finite.hash -
        getEntryContribution(keyHash, getValueHash(previous)) +
        getEntryContribution(keyHash, nextHash)) |
      0;
  }
  if (finite.fingerprint !== 0) {
    const keyFingerprint =
      shape > 0
        ? shapeKeyFingerprints[shape][position]
        : isSmallTuple
          ? TUPLE_KEY_FINGERPRINTS[position]
          : getValueFingerprint(finite.domain[position]);
    updated.fingerprint =
      (finite.fingerprint -
        getEntryFingerprintOf(keyFingerprint, getValueFingerprint(previous)) +
        getEntryFingerprintOf(keyFingerprint, getValueFingerprint(next))) |
      0;
  }
  return updated;
};

const HASH_SEED = 0x811c9dc5;

const finalizeHash = (hash: number) => {
  const first = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  const second = Math.imul(first ^ (first >>> 13), 0xc2b2ae35);
  return second ^ (second >>> 16);
};

export const combineHash = (hash: number, value: number) => Math.imul(hash ^ value, 0x01000193);

const hashString = (value: string) => {
  let hash = HASH_SEED;
  for (let index = 0; index < value.length; index++)
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
  return finalizeHash(hash);
};

const SET_HASH_SEED = 0x73a5c3e1;
const FUNCTION_HASH_SEED = 0x66d1b4f7;

const getElementContribution = (elementHash: number) =>
  finalizeHash((elementHash + 0x9e3779b9) | 0);

export const getEntryContribution = (keyHash: number, valueHash: number) =>
  finalizeHash((Math.imul(keyHash, 0x27d4eb2d) + valueHash) | 0);

const UNFINGERPRINTABLE_HASH = 0x2f6b1c4d;

export const isUnfingerprintableHash = (hash: number) => hash === UNFINGERPRINTABLE_HASH;

const hashEntries = (
  shape: number,
  functionClass: FunctionValue["functionClass"],
  domain: Value[],
  range: Value[],
) => {
  let hash = FUNCTION_HASH_SEED;
  const length = domain.length;
  if (shape > 0) {
    const keyHashMuls = shapeKeyHashMuls[shape];
    for (let index = 0; index < length; index++) {
      const itemHash = getValueHash(range[index]);
      if (itemHash === UNFINGERPRINTABLE_HASH) return UNFINGERPRINTABLE_HASH;
      hash = (hash + finalizeHash((keyHashMuls[index] + itemHash) | 0)) | 0;
    }
  } else if (functionClass === "tuple" && length <= TUPLE_KEY_LIMIT) {
    for (let index = 0; index < length; index++) {
      const itemHash = getValueHash(range[index]);
      if (itemHash === UNFINGERPRINTABLE_HASH) return UNFINGERPRINTABLE_HASH;
      hash = (hash + finalizeHash((TUPLE_KEY_HASH_MULS[index] + itemHash) | 0)) | 0;
    }
  } else {
    for (let index = 0; index < length; index++) {
      const keyHash = getValueHash(domain[index]);
      if (keyHash === UNFINGERPRINTABLE_HASH) return UNFINGERPRINTABLE_HASH;
      const itemHash = getValueHash(range[index]);
      if (itemHash === UNFINGERPRINTABLE_HASH) return UNFINGERPRINTABLE_HASH;
      hash = (hash + getEntryContribution(keyHash, itemHash)) | 0;
    }
  }
  return hash;
};

const computeValueHash = (value: SetValue | FunctionValue) => {
  if ((value.flags & VALUE_PAGE) !== 0 && value instanceof CanonicalPage) return getPageHash(value);
  if ((value.flags & VALUE_TEXT_UNITS) !== 0 && value instanceof TextUnits) {
    const text = value.text;
    const length = text.length;
    let hash = FUNCTION_HASH_SEED;
    const tableLimit = length < TUPLE_KEY_LIMIT ? length : TUPLE_KEY_LIMIT;
    for (let index = 0; index < tableLimit; index++) {
      const code = text.charCodeAt(index);
      const charHash = code < 256 ? BYTE_HASHES[code] : finalizeHash(code ^ 0x5bd1e995);
      hash = (hash + finalizeHash((TUPLE_KEY_HASH_MULS[index] + charHash) | 0)) | 0;
    }
    for (let index = tableLimit; index < length; index++) {
      const code = text.charCodeAt(index);
      const charHash = code < 256 ? BYTE_HASHES[code] : finalizeHash(code ^ 0x5bd1e995);
      hash = (hash + getEntryContribution(finalizeHash((index + 1) ^ 0x5bd1e995), charHash)) | 0;
    }
    return hash;
  }
  if (value.kind === "Set") {
    const elements = value.elements;
    let hash = SET_HASH_SEED;
    for (let index = 0; index < elements.length; index++) {
      const elementHash = getValueHash(elements[index]);
      if (elementHash === UNFINGERPRINTABLE_HASH) return UNFINGERPRINTABLE_HASH;
      hash = (hash + getElementContribution(elementHash)) | 0;
    }
    return hash;
  }
  return hashEntries(value.shape, value.functionClass, value.domain, value.range);
};

const INTERVAL_PREFIX_SIZE = 1025;

const createIntervalPrefix = (getContribution: (element: number) => number) => {
  const prefix = new Int32Array(INTERVAL_PREFIX_SIZE);
  let sum = 0;
  for (let index = 0; index < INTERVAL_PREFIX_SIZE - 1; index++) {
    sum = (sum + getContribution(index)) | 0;
    prefix[index + 1] = sum;
  }
  return prefix;
};

const INTERVAL_HASH_PREFIX = createIntervalPrefix((element) =>
  getElementContribution(finalizeHash(element ^ 0x5bd1e995)),
);

const getIntervalHash = (value: IntervalValue) => {
  const end = value.low + getIntervalSize(value.low, value.high);
  if (value.low >= 0 && end < INTERVAL_PREFIX_SIZE)
    return (SET_HASH_SEED + INTERVAL_HASH_PREFIX[end] - INTERVAL_HASH_PREFIX[value.low]) | 0;
  let hash = SET_HASH_SEED;
  for (let element = value.low; element < end; element++) {
    hash = (hash + getElementContribution(getValueHash(element))) | 0;
  }
  return hash;
};

export const createUnfingerprintableError = (value: Value) =>
  new TlaEvaluationError(
    `TLC has found a state in which the value of a variable contains ${prettyPrint(formatValue(value))}`,
  );

export const fingerprintValue = (value: Value): void => {
  if (typeof value !== "object" || value.kind === "ModelValue" || value.kind === "Interval") return;
  callTracedMethod(value, () => {
    if (value.kind === "InfiniteSet" || value.kind === "SequenceSet") {
      throw createUnfingerprintableError(value);
    }
    if (value.kind === "Set") value.flags |= VALUE_NORMALIZED;
    if (
      (value.kind === "Set" || value.kind === "Function") &&
      value.hash !== 0 &&
      value.hash !== UNFINGERPRINTABLE_HASH
    ) {
      return;
    }
    if (value.kind === "Set") {
      for (const item of value.elements) fingerprintValue(item);
      return;
    }
    if (isSetValue(value)) {
      const set = isEnumerable(value) ? convertAndCacheSet(value) : toFiniteSet(value);
      normalizeCachedSet(value);
      fingerprintValue(set);
      return;
    }
    const functionValue = toFiniteFunction(value);
    if (functionValue !== value) {
      fingerprintValue(functionValue);
      return;
    }
    normalizeUnsortedFunction(functionValue);
    for (const [index, argument] of functionValue.domain.entries()) {
      fingerprintValue(argument);
      fingerprintValue(functionValue.range[index]);
    }
  });
};

export const getFingerprintError = (value: Value) => {
  if (typeof value !== "object" || value.kind === "ModelValue") return undefined;
  try {
    if (getValueHash(value) === UNFINGERPRINTABLE_HASH) fingerprintValue(value);
    return undefined;
  } catch (error) {
    if (!(error instanceof TlaEvaluationError)) throw error;
    return error;
  }
};

export const getFingerprintFailure = <Input>(
  fingerprint: (input: Input) => unknown,
  input: Input,
  callStack: TracedCallStack,
) => {
  const outerSets = setTrace.sets;
  const outerCallStack = setTrace.callStack;
  const receivers: Value[] = [];
  setTrace.sets = receivers;
  setTrace.callStack = callStack;
  try {
    fingerprint(input);
    return undefined;
  } catch (error) {
    if (!(error instanceof TlaEvaluationError)) throw error;
    return { error, receivers };
  } finally {
    setTrace.sets = outerSets;
    setTrace.callStack = outerCallStack;
  }
};

const BYTE_HASHES = Int32Array.from({ length: 256 }, (_unused, code) =>
  finalizeHash(code ^ 0x5bd1e995),
);

export const getNumberHash = (value: number) =>
  value >= 0 && value < 256 ? BYTE_HASHES[value] : finalizeHash(value ^ 0x5bd1e995);

const TUPLE_KEY_LIMIT = 1024;
const TUPLE_KEY_HASHES = Int32Array.from({ length: TUPLE_KEY_LIMIT }, (_unused, index) =>
  finalizeHash((index + 1) ^ 0x5bd1e995),
);
const TUPLE_KEY_HASH_MULS = Int32Array.from({ length: TUPLE_KEY_LIMIT }, (_unused, index) =>
  Math.imul(TUPLE_KEY_HASHES[index], 0x27d4eb2d),
);

const hasEnumerableParameters = (value: LazyFunctionValue) => {
  const domains = getLazyParameterDomains(value);
  if (!domains) return isEnumerable(value.domain);
  for (let index = 0; index < domains.length; index++) {
    if (!isEnumerable(domains[index])) return false;
  }
  return true;
};

export const getValueHash = (value: Value): number => {
  let current = value;
  for (;;) {
    if (typeof current === "number") return getNumberHash(current);
    if (typeof current === "boolean") return current ? 0x2b7e1516 : 0x28aed2a6;
    if (typeof current === "string") return hashString(current);
    if (current instanceof SortedFunction) {
      if (current.hash !== 0) return current.hash;
      if ((current.flags & VALUE_UNSORTED) !== 0) return UNFINGERPRINTABLE_HASH;
      const hash = hashEntries(current.shape, current.functionClass, current.domain, current.range);
      current.hash = hash;
      if (hash !== UNFINGERPRINTABLE_HASH) current.flags |= VALUE_SELF_COMPARED;
      return hash;
    }
    if (current.kind === "Set" || current.kind === "Function") {
      // TLC sorts a set in place as it fingerprints it, also a union that inherited its hash, so every lookup marks it.
      if (current.kind === "Set") current.flags |= VALUE_NORMALIZED;
      if (current.hash === 0) {
        if ((current.flags & VALUE_UNSORTED) !== 0) return UNFINGERPRINTABLE_HASH;
        current.hash = computeValueHash(current);
        if (current.hash !== UNFINGERPRINTABLE_HASH) current.flags |= VALUE_SELF_COMPARED;
      }
      return current.hash;
    }
    if (current.kind === "ModelValue") return current.hash;
    if (current.kind === "LazyFunction") {
      if (hasEnumerableParameters(current)) {
        current = toFiniteFunction(current);
        continue;
      }
      return UNFINGERPRINTABLE_HASH;
    }
    if (current.kind === "Interval") return getIntervalHash(current);
    if (!isEnumerable(current)) return UNFINGERPRINTABLE_HASH;
    const charges = getSetCharges(current);
    if (charges) charges.hasHashedSet = true;
    current = convertAndCacheSet(current);
  }
};

// TLC's SubsetValue#elementsNormalized enumerates SUBSET f of an empty function without converting f to a set.
const hasEmptyFunctionBase = (value: SubsetValue) => {
  const base = value.base;
  if (typeof base !== "object") return false;
  if (base.kind === "Function") return base.domain.length === 0;
  return base.kind === "LazyFunction" && getEmptiness(base.domain) === true;
};

const finalizeFingerprint = (hash: number) => {
  const first = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  const second = Math.imul(first ^ (first >>> 12), 0x297a2d39);
  return second ^ (second >>> 15);
};

const BYTE_FINGERPRINTS = Int32Array.from({ length: 256 }, (_unused, code) =>
  finalizeFingerprint(code ^ 0x68e31da4),
);

const TUPLE_KEY_FINGERPRINTS = Int32Array.from({ length: TUPLE_KEY_LIMIT }, (_unused, index) =>
  finalizeFingerprint((index + 1) ^ 0x68e31da4),
);
const TUPLE_KEY_FINGERPRINT_MULS = Int32Array.from({ length: TUPLE_KEY_LIMIT }, (_unused, index) =>
  Math.imul(TUPLE_KEY_FINGERPRINTS[index], 0x165667b1),
);

const fingerprintString = (value: string) => {
  let hash = 0x9747b28c;
  for (let index = 0; index < value.length; index++)
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x5bd1e995);
  return finalizeFingerprint(hash);
};

const getElementFingerprint = (element: Value) =>
  finalizeFingerprint((getValueFingerprint(element) + 0x7f4a7c15) | 0);

export const getEntryFingerprintOf = (keyFingerprint: number, valueFingerprint: number) =>
  finalizeFingerprint((Math.imul(keyFingerprint, 0x165667b1) + valueFingerprint) | 0);

const getEntryFingerprint = (key: Value, value: Value) =>
  getEntryFingerprintOf(getValueFingerprint(key), getValueFingerprint(value));

const SET_FINGERPRINT_SEED = 0x1b873593;
const FUNCTION_FINGERPRINT_SEED = 0x4cf5ad43;

const getPageFingerprint = (page: CanonicalPage) => {
  let fingerprint = FUNCTION_FINGERPRINT_SEED;
  for (let slot = 0; slot < page.records.length; slot++) {
    const record = page.records[slot];
    const recordFingerprint =
      (record !== undefined && isWrittenSlot(page, slot)) ||
      page.hashes[slot] === UNFINGERPRINTABLE_HASH
        ? getValueFingerprint(getPageRecord(page, slot))
        : page.fingerprints[slot];
    fingerprint =
      (fingerprint +
        finalizeFingerprint((TUPLE_KEY_FINGERPRINT_MULS[slot] + recordFingerprint) | 0)) |
      0;
  }
  return fingerprint;
};

export const getFunctionKeyHashMuls = (fn: FunctionValue): Int32Array | undefined =>
  fn.shape > 0
    ? shapeKeyHashMuls[fn.shape]
    : fn.functionClass === "tuple" && fn.domain.length <= TUPLE_KEY_LIMIT
      ? TUPLE_KEY_HASH_MULS
      : undefined;

export const getFunctionKeyFingerprintMuls = (fn: FunctionValue): Int32Array | undefined =>
  fn.shape > 0
    ? shapeKeyFingerprintMuls[fn.shape]
    : fn.functionClass === "tuple" && fn.domain.length <= TUPLE_KEY_LIMIT
      ? TUPLE_KEY_FINGERPRINT_MULS
      : undefined;

const fingerprintEntries = (
  shape: number,
  functionClass: FunctionValue["functionClass"],
  domain: Value[],
  range: Value[],
) => {
  let fingerprint = FUNCTION_FINGERPRINT_SEED;
  const length = domain.length;
  if (shape > 0) {
    const keyFingerprintMuls = shapeKeyFingerprintMuls[shape];
    for (let index = 0; index < length; index++) {
      fingerprint =
        (fingerprint +
          finalizeFingerprint(
            (keyFingerprintMuls[index] + getValueFingerprint(range[index])) | 0,
          )) |
        0;
    }
  } else if (functionClass === "tuple" && length <= TUPLE_KEY_LIMIT) {
    for (let index = 0; index < length; index++) {
      fingerprint =
        (fingerprint +
          finalizeFingerprint(
            (TUPLE_KEY_FINGERPRINT_MULS[index] + getValueFingerprint(range[index])) | 0,
          )) |
        0;
    }
  } else {
    for (let index = 0; index < length; index++) {
      fingerprint = (fingerprint + getEntryFingerprint(domain[index], range[index])) | 0;
    }
  }
  return fingerprint;
};

const computeValueFingerprint = (value: SetValue | FunctionValue) => {
  if ((value.flags & VALUE_PAGE) !== 0 && value instanceof CanonicalPage) {
    return getPageFingerprint(value);
  }
  if ((value.flags & VALUE_TEXT_UNITS) !== 0 && value instanceof TextUnits) {
    const text = value.text;
    const length = text.length;
    let fingerprint = FUNCTION_FINGERPRINT_SEED;
    const tableLimit = length < TUPLE_KEY_LIMIT ? length : TUPLE_KEY_LIMIT;
    for (let index = 0; index < tableLimit; index++) {
      const code = text.charCodeAt(index);
      const charFingerprint =
        code < 256 ? BYTE_FINGERPRINTS[code] : finalizeFingerprint(code ^ 0x68e31da4);
      fingerprint =
        (fingerprint +
          finalizeFingerprint((TUPLE_KEY_FINGERPRINT_MULS[index] + charFingerprint) | 0)) |
        0;
    }
    for (let index = tableLimit; index < length; index++) {
      const code = text.charCodeAt(index);
      const charFingerprint =
        code < 256 ? BYTE_FINGERPRINTS[code] : finalizeFingerprint(code ^ 0x68e31da4);
      fingerprint =
        (fingerprint +
          getEntryFingerprintOf(finalizeFingerprint((index + 1) ^ 0x68e31da4), charFingerprint)) |
        0;
    }
    return fingerprint;
  }
  if (value.kind === "Set") {
    const elements = value.elements;
    let fingerprint = SET_FINGERPRINT_SEED;
    for (let index = 0; index < elements.length; index++) {
      fingerprint = (fingerprint + getElementFingerprint(elements[index])) | 0;
    }
    return fingerprint;
  }
  return fingerprintEntries(value.shape, value.functionClass, value.domain, value.range);
};

const INTERVAL_FINGERPRINT_PREFIX = createIntervalPrefix((element) =>
  finalizeFingerprint((finalizeFingerprint(element ^ 0x68e31da4) + 0x7f4a7c15) | 0),
);

const getIntervalFingerprint = (value: IntervalValue) => {
  const end = value.low + getIntervalSize(value.low, value.high);
  if (value.low >= 0 && end < INTERVAL_PREFIX_SIZE) {
    return (
      (SET_FINGERPRINT_SEED +
        INTERVAL_FINGERPRINT_PREFIX[end] -
        INTERVAL_FINGERPRINT_PREFIX[value.low]) |
      0
    );
  }
  let fingerprint = SET_FINGERPRINT_SEED;
  for (let element = value.low; element < end; element++) {
    fingerprint = (fingerprint + getElementFingerprint(element)) | 0;
  }
  return fingerprint;
};

export const getValueFingerprint = (value: Value): number => {
  let current = value;
  for (;;) {
    if (typeof current === "number") {
      return current >= 0 && current < 256
        ? BYTE_FINGERPRINTS[current]
        : finalizeFingerprint(current ^ 0x68e31da4);
    }
    if (typeof current === "boolean") return current ? 0x3b9aca07 : 0x1f123bb5;
    if (typeof current === "string") return fingerprintString(current);
    if (current instanceof SortedFunction) {
      if (current.fingerprint === 0) {
        current.fingerprint = fingerprintEntries(
          current.shape,
          current.functionClass,
          current.domain,
          current.range,
        );
      }
      return current.fingerprint;
    }
    if (current.kind === "Set" || current.kind === "Function") {
      if (current.fingerprint === 0) current.fingerprint = computeValueFingerprint(current);
      return current.fingerprint;
    }
    if (current.kind === "ModelValue") return current.fingerprint;
    if (current.kind === "LazyFunction") {
      current = toFiniteFunction(current);
      continue;
    }
    if (current.kind === "Interval") return getIntervalFingerprint(current);
    if (!isEnumerable(current)) return fingerprintString(getValueKey(current));
    current = toFiniteSet(current);
  }
};

const computeHashAndFingerprint = (value: SetValue | FunctionValue): number => {
  if ((value.flags & VALUE_PAGE) !== 0) {
    const page = value as CanonicalPage;
    const hash = getPageHash(page);
    page.hash = hash;
    if (hash !== UNFINGERPRINTABLE_HASH) {
      page.flags |= VALUE_SELF_COMPARED;
      if (page.fingerprint === 0) page.fingerprint = getPageFingerprint(page);
    }
    return hash;
  }
  if ((value.flags & VALUE_TEXT_UNITS) !== 0) {
    const text = (value as TextUnits).text;
    const length = text.length;
    let hash = FUNCTION_HASH_SEED;
    let fingerprint = FUNCTION_FINGERPRINT_SEED;
    const tableLimit = length < TUPLE_KEY_LIMIT ? length : TUPLE_KEY_LIMIT;
    for (let index = 0; index < tableLimit; index++) {
      const code = text.charCodeAt(index);
      const charHash = code < 256 ? BYTE_HASHES[code] : finalizeHash(code ^ 0x5bd1e995);
      const charFingerprint =
        code < 256 ? BYTE_FINGERPRINTS[code] : finalizeFingerprint(code ^ 0x68e31da4);
      hash = (hash + finalizeHash((TUPLE_KEY_HASH_MULS[index] + charHash) | 0)) | 0;
      fingerprint =
        (fingerprint +
          finalizeFingerprint((TUPLE_KEY_FINGERPRINT_MULS[index] + charFingerprint) | 0)) |
        0;
    }
    for (let index = tableLimit; index < length; index++) {
      const code = text.charCodeAt(index);
      const charHash = code < 256 ? BYTE_HASHES[code] : finalizeHash(code ^ 0x5bd1e995);
      const charFingerprint =
        code < 256 ? BYTE_FINGERPRINTS[code] : finalizeFingerprint(code ^ 0x68e31da4);
      hash = (hash + getEntryContribution(finalizeHash((index + 1) ^ 0x5bd1e995), charHash)) | 0;
      fingerprint =
        (fingerprint +
          getEntryFingerprintOf(finalizeFingerprint((index + 1) ^ 0x68e31da4), charFingerprint)) |
        0;
    }
    value.hash = hash;
    value.fingerprint = fingerprint;
    return hash;
  }
  if (value.kind === "Set") {
    const elements = value.elements;
    let hash = SET_HASH_SEED;
    let fingerprint = SET_FINGERPRINT_SEED;
    for (let index = 0; index < elements.length; index++) {
      const element = elements[index];
      const elementHash = ensureValueHashAndFingerprint(element);
      if (elementHash === UNFINGERPRINTABLE_HASH) {
        value.hash = UNFINGERPRINTABLE_HASH;
        return UNFINGERPRINTABLE_HASH;
      }
      hash = (hash + getElementContribution(elementHash)) | 0;
      fingerprint = (fingerprint + getElementFingerprint(element)) | 0;
    }
    value.hash = hash;
    value.fingerprint = fingerprint;
    value.flags |= VALUE_SELF_COMPARED;
    return hash;
  }
  let hash = FUNCTION_HASH_SEED;
  let fingerprint = FUNCTION_FINGERPRINT_SEED;
  const shape = value.shape;
  const domain = value.domain;
  const range = value.range;
  const length = domain.length;
  const keyHashMuls =
    shape > 0
      ? shapeKeyHashMuls[shape]
      : value.functionClass === "tuple" && length <= TUPLE_KEY_LIMIT
        ? TUPLE_KEY_HASH_MULS
        : undefined;
  if (keyHashMuls !== undefined) {
    const keyFingerprintMuls =
      shape > 0 ? shapeKeyFingerprintMuls[shape] : TUPLE_KEY_FINGERPRINT_MULS;
    for (let index = 0; index < length; index++) {
      const item = range[index];
      let itemHash: number;
      let itemFp: number;
      const itemType = typeof item;
      if (itemType === "number") {
        const num = item as number;
        if (num >= 0 && num < 256) {
          itemHash = BYTE_HASHES[num];
          itemFp = BYTE_FINGERPRINTS[num];
        } else {
          itemHash = finalizeHash(num ^ 0x5bd1e995);
          if (itemHash === UNFINGERPRINTABLE_HASH) {
            value.hash = UNFINGERPRINTABLE_HASH;
            return UNFINGERPRINTABLE_HASH;
          }
          itemFp = finalizeFingerprint(num ^ 0x68e31da4);
        }
      } else if (itemType === "object") {
        const obj = item as ObjectValue;
        const objKind = obj.kind;
        if (objKind === "Function" || objKind === "Set") {
          if (objKind === "Set") obj.flags |= VALUE_NORMALIZED;
          let objHash = obj.hash;
          if (objHash === 0) {
            if ((obj.flags & VALUE_UNSORTED) !== 0) {
              value.hash = UNFINGERPRINTABLE_HASH;
              return UNFINGERPRINTABLE_HASH;
            }
            objHash = computeHashAndFingerprint(obj);
            if (objHash === UNFINGERPRINTABLE_HASH) {
              value.hash = UNFINGERPRINTABLE_HASH;
              return UNFINGERPRINTABLE_HASH;
            }
            itemHash = objHash;
            itemFp = obj.fingerprint;
          } else {
            if (objHash === UNFINGERPRINTABLE_HASH) {
              value.hash = UNFINGERPRINTABLE_HASH;
              return UNFINGERPRINTABLE_HASH;
            }
            itemHash = objHash;
            let objFp = obj.fingerprint;
            if (objFp === 0) {
              objFp = computeValueFingerprint(obj);
              obj.fingerprint = objFp;
            }
            itemFp = objFp;
          }
        } else if (objKind === "ModelValue") {
          itemHash = obj.hash;
          itemFp = obj.fingerprint;
        } else {
          itemHash = ensureValueHashAndFingerprint(obj);
          if (itemHash === UNFINGERPRINTABLE_HASH) {
            value.hash = UNFINGERPRINTABLE_HASH;
            return UNFINGERPRINTABLE_HASH;
          }
          itemFp = getValueFingerprint(obj);
        }
      } else if (itemType === "string") {
        const str = item as string;
        let strH = HASH_SEED;
        let strF = 0x9747b28c;
        for (let charIndex = 0; charIndex < str.length; charIndex++) {
          const code = str.charCodeAt(charIndex);
          strH = Math.imul(strH ^ code, 0x01000193);
          strF = Math.imul(strF ^ code, 0x5bd1e995);
        }
        itemHash = finalizeHash(strH);
        if (itemHash === UNFINGERPRINTABLE_HASH) {
          value.hash = UNFINGERPRINTABLE_HASH;
          return UNFINGERPRINTABLE_HASH;
        }
        itemFp = finalizeFingerprint(strF);
      } else {
        itemHash = item ? 0x2b7e1516 : 0x28aed2a6;
        itemFp = item ? 0x3b9aca07 : 0x1f123bb5;
      }
      hash = (hash + finalizeHash((keyHashMuls[index] + itemHash) | 0)) | 0;
      fingerprint =
        (fingerprint + finalizeFingerprint((keyFingerprintMuls[index] + itemFp) | 0)) | 0;
    }
  } else {
    for (let index = 0; index < length; index++) {
      const key = domain[index];
      let keyHash: number;
      let keyFp: number;
      const keyType = typeof key;
      if (keyType === "object") {
        const obj = key as ObjectValue;
        const objKind = obj.kind;
        if (objKind === "Function" || objKind === "Set") {
          if (objKind === "Set") obj.flags |= VALUE_NORMALIZED;
          let objHash = obj.hash;
          if (objHash === 0) {
            if ((obj.flags & VALUE_UNSORTED) !== 0) {
              value.hash = UNFINGERPRINTABLE_HASH;
              return UNFINGERPRINTABLE_HASH;
            }
            objHash = computeHashAndFingerprint(obj);
            if (objHash === UNFINGERPRINTABLE_HASH) {
              value.hash = UNFINGERPRINTABLE_HASH;
              return UNFINGERPRINTABLE_HASH;
            }
            keyHash = objHash;
            keyFp = obj.fingerprint;
          } else {
            if (objHash === UNFINGERPRINTABLE_HASH) {
              value.hash = UNFINGERPRINTABLE_HASH;
              return UNFINGERPRINTABLE_HASH;
            }
            keyHash = objHash;
            let objFp = obj.fingerprint;
            if (objFp === 0) {
              objFp = computeValueFingerprint(obj);
              obj.fingerprint = objFp;
            }
            keyFp = objFp;
          }
        } else if (objKind === "ModelValue") {
          keyHash = obj.hash;
          keyFp = obj.fingerprint;
        } else {
          keyHash = ensureValueHashAndFingerprint(obj);
          if (keyHash === UNFINGERPRINTABLE_HASH) {
            value.hash = UNFINGERPRINTABLE_HASH;
            return UNFINGERPRINTABLE_HASH;
          }
          keyFp = getValueFingerprint(obj);
        }
      } else if (keyType === "string") {
        const str = key as string;
        let strH = HASH_SEED;
        let strF = 0x9747b28c;
        for (let charIndex = 0; charIndex < str.length; charIndex++) {
          const code = str.charCodeAt(charIndex);
          strH = Math.imul(strH ^ code, 0x01000193);
          strF = Math.imul(strF ^ code, 0x5bd1e995);
        }
        keyHash = finalizeHash(strH);
        if (keyHash === UNFINGERPRINTABLE_HASH) {
          value.hash = UNFINGERPRINTABLE_HASH;
          return UNFINGERPRINTABLE_HASH;
        }
        keyFp = finalizeFingerprint(strF);
      } else if (keyType === "number") {
        const num = key as number;
        if (num >= 0 && num < 256) {
          keyHash = BYTE_HASHES[num];
          keyFp = BYTE_FINGERPRINTS[num];
        } else {
          keyHash = finalizeHash(num ^ 0x5bd1e995);
          if (keyHash === UNFINGERPRINTABLE_HASH) {
            value.hash = UNFINGERPRINTABLE_HASH;
            return UNFINGERPRINTABLE_HASH;
          }
          keyFp = finalizeFingerprint(num ^ 0x68e31da4);
        }
      } else {
        keyHash = key ? 0x2b7e1516 : 0x28aed2a6;
        keyFp = key ? 0x3b9aca07 : 0x1f123bb5;
      }

      const item = range[index];
      let itemHash: number;
      let itemFp: number;
      const itemType = typeof item;
      if (itemType === "object") {
        const obj = item as ObjectValue;
        const objKind = obj.kind;
        if (objKind === "Function" || objKind === "Set") {
          if (objKind === "Set") obj.flags |= VALUE_NORMALIZED;
          let objHash = obj.hash;
          if (objHash === 0) {
            if ((obj.flags & VALUE_UNSORTED) !== 0) {
              value.hash = UNFINGERPRINTABLE_HASH;
              return UNFINGERPRINTABLE_HASH;
            }
            objHash = computeHashAndFingerprint(obj);
            if (objHash === UNFINGERPRINTABLE_HASH) {
              value.hash = UNFINGERPRINTABLE_HASH;
              return UNFINGERPRINTABLE_HASH;
            }
            itemHash = objHash;
            itemFp = obj.fingerprint;
          } else {
            if (objHash === UNFINGERPRINTABLE_HASH) {
              value.hash = UNFINGERPRINTABLE_HASH;
              return UNFINGERPRINTABLE_HASH;
            }
            itemHash = objHash;
            let objFp = obj.fingerprint;
            if (objFp === 0) {
              objFp = computeValueFingerprint(obj);
              obj.fingerprint = objFp;
            }
            itemFp = objFp;
          }
        } else if (objKind === "ModelValue") {
          itemHash = obj.hash;
          itemFp = obj.fingerprint;
        } else {
          itemHash = ensureValueHashAndFingerprint(obj);
          if (itemHash === UNFINGERPRINTABLE_HASH) {
            value.hash = UNFINGERPRINTABLE_HASH;
            return UNFINGERPRINTABLE_HASH;
          }
          itemFp = getValueFingerprint(obj);
        }
      } else if (itemType === "number") {
        const num = item as number;
        if (num >= 0 && num < 256) {
          itemHash = BYTE_HASHES[num];
          itemFp = BYTE_FINGERPRINTS[num];
        } else {
          itemHash = finalizeHash(num ^ 0x5bd1e995);
          if (itemHash === UNFINGERPRINTABLE_HASH) {
            value.hash = UNFINGERPRINTABLE_HASH;
            return UNFINGERPRINTABLE_HASH;
          }
          itemFp = finalizeFingerprint(num ^ 0x68e31da4);
        }
      } else if (itemType === "string") {
        const str = item as string;
        let strH = HASH_SEED;
        let strF = 0x9747b28c;
        for (let charIndex = 0; charIndex < str.length; charIndex++) {
          const code = str.charCodeAt(charIndex);
          strH = Math.imul(strH ^ code, 0x01000193);
          strF = Math.imul(strF ^ code, 0x5bd1e995);
        }
        itemHash = finalizeHash(strH);
        if (itemHash === UNFINGERPRINTABLE_HASH) {
          value.hash = UNFINGERPRINTABLE_HASH;
          return UNFINGERPRINTABLE_HASH;
        }
        itemFp = finalizeFingerprint(strF);
      } else {
        itemHash = item ? 0x2b7e1516 : 0x28aed2a6;
        itemFp = item ? 0x3b9aca07 : 0x1f123bb5;
      }

      hash = (hash + getEntryContribution(keyHash, itemHash)) | 0;
      fingerprint = (fingerprint + getEntryFingerprintOf(keyFp, itemFp)) | 0;
    }
  }
  value.hash = hash;
  value.fingerprint = fingerprint;
  value.flags |= VALUE_SELF_COMPARED;
  return hash;
};

export const ensureValueHashAndFingerprint = (value: Value): number => {
  if (typeof value !== "object") return getValueHash(value);
  if (value.kind === "Set" || value.kind === "Function") {
    if (value.kind === "Set") value.flags |= VALUE_NORMALIZED;
    if (value.hash === 0) {
      if ((value.flags & VALUE_UNSORTED) !== 0) return UNFINGERPRINTABLE_HASH;
      return computeHashAndFingerprint(value);
    }
    if (value.hash !== UNFINGERPRINTABLE_HASH && value.fingerprint === 0) {
      value.fingerprint = computeValueFingerprint(value);
    }
    return value.hash;
  }
  return getValueHash(value);
};

export const getValueKey = (value: Value): string => {
  if (typeof value === "boolean") return value ? "T" : "F";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return JSON.stringify(value);
  return computeValueKey(value);
};

const computeValueKey = (value: ObjectValue) => {
  if (value.kind === "ModelValue") return `@${value.name}`;
  if (value.kind === "InfiniteSet") return `<${value.name}>`;
  if (value.kind === "SequenceSet") return `<Seq ${getValueKey(value.base)}>`;
  if (value.kind === "FilteredSet" && !isEnumerable(value)) {
    throw new TlaEvaluationError(
      `Attempted to compare the non-enumerable set ${formatValue(value)} with another value`,
    );
  }
  if (isSetValue(value)) {
    if (!isEnumerable(value)) return `<${value.kind} ${formatValue(value)}>`;
    return `{${toFiniteSet(value).elements.map(getValueKey).join(",")}}`;
  }
  const functionValue = toFiniteFunction(value);
  return `(${functionValue.domain.map((key, index) => `${getValueKey(key)}:${getValueKey(functionValue.range[index])}`).join(",")})`;
};

const PRINTED_ESCAPES: Record<string, string> = {
  '"': '\\"',
  "\\": "\\\\",
  "\t": "\\t",
  "\n": "\\n",
  "\f": "\\f",
  "\r": "\\r",
};

const formatString = (value: string) =>
  `"${value.replace(/["\\\t\n\f\r]/g, (character) => PRINTED_ESCAPES[character])}"`;

type LazySetValue = Exclude<ConvertibleSetValue, MixedSetValue | SequenceSetValue>;

const MAXIMUM_EXPANDED_SUBSET_BASE = 6;
const MAXIMUM_EXPANDED_PRODUCT = 1999;
const MINIMUM_UNEXPANDED_KSUBSETS = 64;

const getProductSize = (sets: Value[], charges: ChargeTable | undefined) =>
  sets.reduce<number>(
    (size, set) => (size === 0 ? 0 : size * getCardinality(set, undefined, charges)),
    1,
  );

const expandLazySet = (value: LazySetValue) => {
  if (value.kind === "SetOperation" || value.kind === "FilteredSet" || value.kind === "Union") {
    return toSetEnumLikeTlc(value);
  }
  const charges = value.cost?.charges;
  if (value.kind === "Subset") {
    if (getSubsetBaseSize(value, undefined, charges) > MAXIMUM_EXPANDED_SUBSET_BASE) {
      return undefined;
    }
    return toSetEnumLikeTlc(value);
  }
  if (value.kind === "KSubset") {
    if (getCardinality(value, undefined, charges) >= MINIMUM_UNEXPANDED_KSUBSETS) return undefined;
    return getCardinality(value, undefined, charges) === 0
      ? createSortedSet([])
      : toSetEnumLikeTlc(value);
  }
  if (value.kind === "FunctionSet") {
    const domainSize = isChargedEmpty(charges, value.domain)
      ? 0
      : getCardinality(value.domain, undefined, charges);
    const size =
      domainSize === 0 ? 1 : getCardinality(value.range, undefined, charges) ** domainSize;
    return size <= MAXIMUM_EXPANDED_PRODUCT ? toSetEnumLikeTlc(value) : undefined;
  }
  const size = getProductSize(value.kind === "RecordSet" ? value.sets : value.factors, charges);
  return size <= MAXIMUM_EXPANDED_PRODUCT ? toSetEnumLikeTlc(value) : undefined;
};

const getExpandedLazySet = (value: LazySetValue, isStrict: boolean) => {
  // Deviation from TLC: UnionValue#toString lets the failure of toSetEnum through where its swallow asks for the lazy form, so a UNION such as UNION {Nat}, or UNION {{{}}, 1..2} whose elements don't compare, fails the state, message or value TLC prints.
  if (isStrict) return expandLazySet(value);
  if (
    value.kind === "Subset" &&
    isFunctionValue(value.base) &&
    (value.base.kind === "Function" || isEnumerable(value.base.domain))
  ) {
    return expandLazySet(value);
  }
  // TLC's toString tries toSetEnum and size even on a set it can't enumerate, and the failure's message formats the set's parts. TLC sorts the listed set outside that try, so a failed sort gets through.
  const mark = markTrace();
  try {
    return expandLazySet(value);
  } catch (error) {
    if (!(error instanceof TlaEvaluationError) || error.unsortedSet === value) throw error;
    dropFingerprint(mark);
    return undefined;
  }
};

const MAXIMUM_FORMAT_DEPTH = 1000;

interface FormattedValue {
  kind: "Value";
  value: Value;
  isStrict: boolean;
  isNormalized: boolean;
}

interface FormattedSetEnd {
  kind: "SetEnd";
  sets: Value[] | undefined;
}

type FormatPart = string | FormattedValue | FormattedSetEnd;

// Parts joined once: V8 keeps each += as a cons string, gigabytes for the states of a trace spec.
interface ValueWriter {
  parts: string[];
  depth: number;
  pending: FormatPart[] | undefined;
  isSortingSets: boolean;
}

const writeText = (writer: ValueWriter, text: string) => {
  if (writer.pending === undefined) writer.parts.push(text);
  else writer.pending.push(text);
};

const writeSetEnd = (writer: ValueWriter, sets: Value[] | undefined) => {
  if (writer.pending === undefined) sets?.pop();
  else writer.pending.push({ kind: "SetEnd", sets });
};

const writeDeepValue = (
  writer: ValueWriter,
  value: Value,
  isStrict: boolean,
  isNormalized: boolean,
) => {
  const pending: FormatPart[] = [{ kind: "Value", value, isStrict, isNormalized }];
  writer.pending = pending;
  for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
    if (typeof part === "string") {
      writer.parts.push(part);
      continue;
    }
    if (part.kind === "SetEnd") {
      part.sets?.pop();
      continue;
    }
    const start = pending.length;
    writeValue(writer, part.value, part.isStrict, part.isNormalized);
    for (let low = start, high = pending.length - 1; low < high; low++, high--) {
      const written = pending[low];
      pending[low] = pending[high];
      pending[high] = written;
    }
  }
  writer.pending = undefined;
};

const writeInner = (
  writer: ValueWriter,
  value: Value,
  isStrict: boolean,
  isNormalized: boolean,
) => {
  if (writer.pending !== undefined) {
    writer.pending.push({ kind: "Value", value, isStrict, isNormalized });
    return;
  }
  if (writer.depth === MAXIMUM_FORMAT_DEPTH) {
    writeDeepValue(writer, value, isStrict, isNormalized);
    return;
  }
  writer.depth++;
  writeValue(writer, value, isStrict, isNormalized);
  writer.depth--;
};

const writeItems = (
  writer: ValueWriter,
  items: Value[],
  separator: string,
  isStrict: boolean,
  isNormalized: boolean,
) => {
  for (let index = 0; index < items.length; index++) {
    if (index > 0) writeText(writer, separator);
    writeInner(writer, items[index], isStrict, isNormalized);
  }
};

// TLC parenthesizes an operand of \cup, \cap or \ that is an EnumerableValue, {1} too, but not Nat or Seq(S).
const ENUMERABLE_SET_KINDS = new Set<ObjectValue["kind"]>([
  "Set",
  "MixedSet",
  "Interval",
  "Subset",
  "KSubset",
  "FunctionSet",
  "RecordSet",
  "ProductSet",
  "SetOperation",
  "FilteredSet",
  "Union",
]);

const isParenthesizedOperand = (value: Value) =>
  !isVersion174 && typeof value === "object" && ENUMERABLE_SET_KINDS.has(value.kind);

const writeParenthesized = (
  writer: ValueWriter,
  value: Value,
  isStrict: boolean,
  isParenthesized: boolean,
) => {
  if (isParenthesized) writeText(writer, "(");
  writeInner(writer, value, isStrict, false);
  if (isParenthesized) writeText(writer, ")");
};

const writeLazySet = (writer: ValueWriter, value: LazySetValue, isStrict: boolean) => {
  switch (value.kind) {
    case "Subset":
      writeText(writer, "SUBSET ");
      // Deviation from TLC 1.7.4: it prints SUBSET (S \cup T) as SUBSET S \cup T, which means (SUBSET S) \cup T.
      return writeParenthesized(
        writer,
        value.base,
        isStrict,
        typeof value.base === "object" &&
          (value.base.kind === "Interval" || value.base.kind === "SetOperation"),
      );
    case "KSubset":
      writeText(writer, "{s \\in SUBSET (");
      writeInner(writer, value.base, isStrict, false);
      return writeText(writer, `) : Cardinality(s) = ${value.size}}`);
    case "FunctionSet":
      writeText(writer, "[");
      writeInner(writer, value.domain, isStrict, false);
      writeText(writer, " -> ");
      writeInner(writer, value.range, isStrict, false);
      return writeText(writer, "]");
    case "RecordSet":
      writeText(writer, "[");
      for (let index = 0; index < value.names.length; index++) {
        writeText(writer, `${index > 0 ? ", " : ""}${value.names[index]}: `);
        writeInner(writer, value.sets[index], isStrict, false);
      }
      return writeText(writer, "]");
    case "ProductSet":
      writeText(writer, "(");
      writeItems(writer, value.factors, " \\X ", isStrict, false);
      return writeText(writer, ")");
    case "SetOperation":
      writeParenthesized(writer, value.left, isStrict, isParenthesizedOperand(value.left));
      writeText(writer, ` ${value.operator} `);
      return writeParenthesized(writer, value.right, isStrict, isParenthesizedOperand(value.right));
    case "FilteredSet":
      writeText(writer, value.source ? `{${value.source.names} \\in ` : "{x \\in ");
      writeInner(writer, getFilterInput(value), isStrict, false);
      return writeText(
        writer,
        value.source ? ` : <expression ${value.source.predicate}> }` : " : ...}",
      );
    case "Union":
      writeText(writer, "UNION(");
      writeInner(writer, value.base, isStrict, false);
      return writeText(writer, ")");
  }
};

const isFieldName = (name: string) =>
  /^[\p{L}\p{Nd}_]*$/u.test(name) &&
  /\p{L}/u.test(name) &&
  (name.length < 4 || !/^[WS]F_/.test(name));

const toPrintedFunction = (value: LazyFunctionValue) => {
  if (!isEnumerable(value.domain)) return undefined;
  const mark = markTrace();
  try {
    return toFiniteFunction(value);
  } catch (error) {
    // TLC catches any Throwable here, an OutOfMemoryError included, and prints the lazy form.
    if (!(error instanceof TlaEvaluationError) && !isVirtualMachineError(error)) {
      throw error;
    }
    dropFingerprint(mark);
    return undefined;
  }
};

const MAXIMUM_COPY_DEPTH = 1000;

interface CopiedValue {
  kind: "Value";
  value: Value;
  isWrittenOrderKept: boolean;
  isCopied: boolean;
}

interface CopiedSetEnd {
  kind: "SetEnd";
  value: SetValue | MixedSetValue;
  isCopied: boolean;
}

interface CopiedFunctionEnd {
  kind: "FunctionEnd";
  value: FunctionValue;
  lazy: LazyFunctionValue | undefined;
  isWrittenOrderKept: boolean;
  isCopied: boolean;
}

type CopyPart = CopiedValue | CopiedSetEnd | CopiedFunctionEnd;

interface ValueCopier {
  depth: number;
  pending: CopyPart[] | undefined;
  copies: Value[];
}

const finishSetCopy = (copier: ValueCopier, value: SetValue | MixedSetValue, isCopied: boolean) => {
  if (value.kind === "Set") setNormalized(value, true);
  else toFiniteSet(value);
  if (isCopied) copier.copies.push(value);
};

const finishFunctionCopy = (
  copier: ValueCopier,
  value: FunctionValue,
  lazy: LazyFunctionValue | undefined,
  isWrittenOrderKept: boolean,
  isCopied: boolean,
) => {
  if (!isCopied) {
    if (!isWrittenOrderKept) forgetWrittenOrder(value);
    return;
  }
  const writtenKeys = isWrittenOrderKept ? value.writtenKeys : undefined;
  const copiedRange = copier.copies.splice(copier.copies.length - value.range.length);
  // TLC copies the domain in the order it holds, which stays as written until its first normalize, and sorts the copy again.
  const isSettled =
    !isTypedModelValueCreated &&
    (value.flags & VALUE_UNSORTED) === 0 &&
    value.domain.every(isSettledValue);
  const keys = isSettled ? value.domain : getWrittenKeys(value);
  const positions = keys === value.domain ? undefined : getKeyPositions(value.domain);
  const domain = isSettled ? keys : [...keys];
  const range = positions ? keys.map((key) => copiedRange[positions.get(key) ?? -1]) : copiedRange;
  if (!isSettled) sortPairsLikeFcnRcdValue(domain, range);
  const copied = { ...value, domain, range, writtenKeys };
  copier.copies.push(lazy ? { ...lazy, enumerated: copied } : copied);
};

const endSetCopy = (copier: ValueCopier, value: SetValue | MixedSetValue, isCopied: boolean) => {
  if (copier.pending === undefined) finishSetCopy(copier, value, isCopied);
  else copier.pending.push({ kind: "SetEnd", value, isCopied });
};

const endFunctionCopy = (
  copier: ValueCopier,
  value: FunctionValue,
  lazy: LazyFunctionValue | undefined,
  isWrittenOrderKept: boolean,
  isCopied: boolean,
) => {
  if (copier.pending === undefined) {
    finishFunctionCopy(copier, value, lazy, isWrittenOrderKept, isCopied);
    return;
  }
  copier.pending.push({ kind: "FunctionEnd", value, lazy, isWrittenOrderKept, isCopied });
};

const copyDeepValue = (
  copier: ValueCopier,
  value: Value,
  isWrittenOrderKept: boolean,
  isCopied: boolean,
) => {
  const pending: CopyPart[] = [{ kind: "Value", value, isWrittenOrderKept, isCopied }];
  copier.pending = pending;
  for (let part = pending.pop(); part !== undefined; part = pending.pop()) {
    if (part.kind === "SetEnd") {
      finishSetCopy(copier, part.value, part.isCopied);
      continue;
    }
    if (part.kind === "FunctionEnd") {
      finishFunctionCopy(copier, part.value, part.lazy, part.isWrittenOrderKept, part.isCopied);
      continue;
    }
    const start = pending.length;
    copyValue(copier, part.value, part.isWrittenOrderKept, part.isCopied);
    for (let low = start, high = pending.length - 1; low < high; low++, high--) {
      const copied = pending[low];
      pending[low] = pending[high];
      pending[high] = copied;
    }
  }
  copier.pending = undefined;
};

const copyInner = (
  copier: ValueCopier,
  value: Value,
  isWrittenOrderKept: boolean,
  isCopied: boolean,
) => {
  if (copier.pending !== undefined) {
    copier.pending.push({ kind: "Value", value, isWrittenOrderKept, isCopied });
    return;
  }
  if (copier.depth === MAXIMUM_COPY_DEPTH) {
    copyDeepValue(copier, value, isWrittenOrderKept, isCopied);
    return;
  }
  copier.depth++;
  copyValue(copier, value, isWrittenOrderKept, isCopied);
  copier.depth--;
};

const copyItems = (
  copier: ValueCopier,
  items: Value[],
  isWrittenOrderKept: boolean,
  isCopied: boolean,
) => {
  for (let index = 0; index < items.length; index++) {
    copyInner(copier, items[index], isWrittenOrderKept, isCopied);
  }
};

const copyValue = (
  copier: ValueCopier,
  value: Value,
  isWrittenOrderKept: boolean,
  isCopied: boolean,
): void => {
  if (typeof value === "object") {
    switch (value.kind) {
      case "Set":
      case "MixedSet":
        copyItems(copier, value.elements, isWrittenOrderKept, false);
        return endSetCopy(copier, value, isCopied);
      case "Function":
        copyItems(copier, value.range, isWrittenOrderKept, isCopied);
        return endFunctionCopy(copier, value, undefined, isWrittenOrderKept, isCopied);
      case "LazyFunction":
        if (value.enumerated) {
          copyItems(copier, value.enumerated.range, true, isCopied);
          return endFunctionCopy(copier, value.enumerated, value, true, isCopied);
        }
        copyInner(copier, value.domain, isWrittenOrderKept, false);
        // Deviation from TLC: FcnLambdaValue#deepCopy builds its copy with new FcnLambdaValue(this), which drops cm, so PrintT's copy counts nothing.
        if (isCopied) copier.copies.push({ ...value });
        return;
      case "SetOperation":
        copyInner(copier, value.left, isWrittenOrderKept, false);
        copyInner(copier, value.right, isWrittenOrderKept, false);
        break;
      case "FunctionSet":
        copyInner(copier, value.domain, isWrittenOrderKept, false);
        copyInner(copier, value.range, isWrittenOrderKept, false);
        break;
      case "RecordSet":
        copyItems(copier, value.sets, isWrittenOrderKept, false);
        break;
      case "ProductSet":
        copyItems(copier, value.factors, isWrittenOrderKept, false);
        break;
      case "Subset":
      case "KSubset":
      case "Union":
      case "SequenceSet":
        copyInner(copier, value.base, isWrittenOrderKept, false);
        break;
      case "FilteredSet":
        copyInner(copier, getFilterInput(value), isWrittenOrderKept, false);
        break;
    }
  }
  if (isCopied) copier.copies.push(value);
};

export const formatNormalizedCopies = (values: Value[]) => {
  // TLC prints a deep copy, which copies functions but shares sets, so a set and the functions inside it stay normalized and cached.
  const copier: ValueCopier = { depth: 0, pending: undefined, copies: [] };
  for (const value of values) copyValue(copier, value, false, true);
  return copier.copies.map((value) => formatValue(value, true, true));
};

const writeLazyParameters = (writer: ValueWriter, source: LazyFunctionSource) => {
  for (let index = 0; index < source.parameters.length; index++) {
    const parameter = source.parameters[index];
    writeText(writer, `${index > 0 ? ", " : ""}${parameter.name} \\in `);
    writeInner(writer, parameter.domain, false, false);
  }
};

const writeLazyFunction = (writer: ValueWriter, source: LazyFunctionSource | undefined) => {
  if (!source) return writeText(writer, "<function>");
  writeText(writer, "[");
  writeLazyParameters(writer, source);
  return writeText(writer, ` |-> <expression ${source.body}>]`);
};

export const formatLazyFunction = (value: LazyFunctionValue) => {
  const writer: ValueWriter = { parts: [], depth: 0, pending: undefined, isSortingSets: false };
  writeLazyFunction(writer, value.source);
  return writer.parts.join("");
};

const formatLazyParameters = (source: LazyFunctionSource) => {
  const writer: ValueWriter = { parts: [], depth: 0, pending: undefined, isSortingSets: false };
  writeLazyParameters(writer, source);
  return writer.parts.join("");
};

const writeFunction = (
  writer: ValueWriter,
  value: FunctionValue | LazyFunctionValue,
  functionValue: FunctionValue,
  isStrict: boolean,
  isNormalized: boolean,
): void => {
  if (functionValue.domain.length === 0 && isVersion174 && getFunctionClass(value) !== "tuple") {
    return writeText(writer, "<< >>");
  }
  if (functionValue.domain.length === 0 && getFunctionClass(value) === "record") {
    return writeText(writer, "[]");
  }
  const isRangeNormalized = isNormalized && getFunctionClass(value) !== "lambda";
  if (isSequenceDomain(functionValue.domain)) {
    if (functionValue.range.every((item) => typeof item === "number")) {
      return writeText(writer, `<<${functionValue.range.join(", ")}>>`);
    }
    writeText(writer, "<<");
    writeItems(writer, functionValue.range, ", ", isStrict, isRangeNormalized);
    return writeText(writer, ">>");
  }
  const pairs = isNormalized
    ? functionValue.domain.map((key, index) => [key, functionValue.range[index]])
    : getPrintedPairs(functionValue);
  if (
    getFunctionClass(value) === "record" ||
    functionValue.domain.every((key) => typeof key === "string" && isFieldName(key))
  ) {
    writeText(writer, "[");
    for (let index = 0; index < pairs.length; index++) {
      writeText(writer, `${index > 0 ? ", " : ""}${String(pairs[index][0])} |-> `);
      writeInner(writer, pairs[index][1], isStrict, isRangeNormalized);
    }
    return writeText(writer, "]");
  }
  writeText(writer, "(");
  for (let index = 0; index < pairs.length; index++) {
    if (index > 0) writeText(writer, " @@ ");
    // TLC's FcnRcdValue#deepNormalize normalizes a function's values but not its keys.
    writeInner(writer, pairs[index][0], isStrict, false);
    writeText(writer, " :> ");
    writeInner(writer, pairs[index][1], isStrict, isRangeNormalized);
  }
  return writeText(writer, ")");
};

const writeExpandedOrLazyForm = <Lazy extends Value, Expanded extends Value>(
  writer: ValueWriter,
  value: Lazy,
  expanded: Expanded,
  writeExpanded: (
    writer: ValueWriter,
    value: Lazy,
    expanded: Expanded,
    isStrict: boolean,
    isNormalized: boolean,
  ) => void,
  writeLazyForm: (writer: ValueWriter, value: Lazy, isStrict: boolean) => void,
  isStrict: boolean,
  isNormalized: boolean,
) => {
  const length = writer.parts.length;
  const depth = writer.depth;
  const pending = writer.pending;
  const mark = markTrace();
  try {
    writeExpanded(writer, value, expanded, isStrict, isNormalized);
  } catch (error) {
    if (!(error instanceof TlaEvaluationError)) throw error;
    dropFingerprint(mark);
    // Deviation from TLC: toString keeps what it printed before the failure, so the lazy form of a function starts as <<[e \in S |-> ...].
    writer.parts.length = length;
    writer.depth = depth;
    writer.pending = pending;
    writeLazyForm(writer, value, isStrict);
  }
};

const writeLazyFunctionForm = (writer: ValueWriter, value: LazyFunctionValue) =>
  writeLazyFunction(writer, value.source);

const writeFunctionOrLazyForm = (
  writer: ValueWriter,
  value: LazyFunctionValue,
  isStrict: boolean,
  isNormalized: boolean,
) => {
  const functionValue = printing.isExpanded || !value.source ? toPrintedFunction(value) : undefined;
  if (functionValue === undefined) return writeLazyFunction(writer, value.source);
  writeExpandedOrLazyForm(
    writer,
    value,
    functionValue,
    writeFunction,
    writeLazyFunctionForm,
    isStrict,
    isNormalized,
  );
};

const writeExpandedSet = (
  writer: ValueWriter,
  _value: LazySetValue,
  expanded: SetValue,
  isStrict: boolean,
  isNormalized: boolean,
) => writeInner(writer, expanded, isStrict, isNormalized);

const writeValue = (
  writer: ValueWriter,
  value: Value,
  isStrict: boolean,
  isNormalized: boolean,
): void => {
  if (typeof value === "boolean") return writeText(writer, value ? "TRUE" : "FALSE");
  if (typeof value === "number") return writeText(writer, String(value));
  if (typeof value === "string") return writeText(writer, formatString(value));
  switch (value.kind) {
    case "ModelValue":
      return writeText(writer, value.name);
    case "Set": {
      const sets = setTrace.sets;
      sets?.push(value);
      if (writer.isSortingSets) markSorted(value);
      writeText(writer, "{");
      writeItems(writer, value.elements, ", ", isStrict, isNormalized);
      writeText(writer, "}");
      return writeSetEnd(writer, sets);
    }
    case "MixedSet": {
      const sets = setTrace.sets;
      sets?.push(value);
      writeInner(writer, toFiniteSet(value), isStrict, isNormalized);
      return writeSetEnd(writer, sets);
    }
    case "Interval":
      return writeText(writer, value.low <= value.high ? `${value.low}..${value.high}` : "{}");
    case "InfiniteSet":
      return writeText(writer, value.name === "Any" ? "ANY" : value.name);
    case "Subset":
    case "KSubset":
    case "FunctionSet":
    case "RecordSet":
    case "ProductSet":
    case "SetOperation":
    case "FilteredSet":
    case "Union": {
      const sets = setTrace.sets;
      sets?.push(value);
      const expanded = printing.isExpanded ? getExpandedLazySet(value, isStrict) : undefined;
      if (!expanded) writeLazySet(writer, value, isStrict);
      // TLC's SetCupValue, SetCapValue, SetDiffValue and SetPredValue swallow a failure to print an element too.
      else if (!isStrict && (value.kind === "SetOperation" || value.kind === "FilteredSet")) {
        writeExpandedOrLazyForm(
          writer,
          value,
          expanded,
          writeExpandedSet,
          writeLazySet,
          isStrict,
          isNormalized,
        );
      } else writeInner(writer, expanded, isStrict, isNormalized);
      return writeSetEnd(writer, sets);
    }

    case "SequenceSet":
      writeText(writer, "Seq(");
      writeInner(writer, value.base, isStrict, isNormalized);
      return writeText(writer, ")");
    case "Function":
    case "LazyFunction": {
      const sets = setTrace.sets;
      sets?.push(value);
      if (value.kind === "LazyFunction") {
        writeFunctionOrLazyForm(writer, value, isStrict, isNormalized);
      } else {
        writeFunction(writer, value, value, isStrict, isNormalized);
      }
      return writeSetEnd(writer, sets);
    }
    case "Operator":
      return writeText(
        writer,
        value.javaClass === "MethodValue"
          ? `<Java Method: ${value.signature}>`
          : `<Operator ${value.name}>`,
      );
  }
};

export const formatValue = (value: Value, isStrict = false, isNormalized = false): string => {
  const writer: ValueWriter = { parts: [], depth: 0, pending: undefined, isSortingSets: false };
  writeValue(writer, value, isStrict, isNormalized);
  return writer.parts.join("");
};

// TLC's ToString prints the value itself, not a copy, and SetEnumValue#toString sorts each set it prints in place.
export const formatSortingSets = (value: Value) => {
  const writer: ValueWriter = { parts: [], depth: 0, pending: undefined, isSortingSets: true };
  writeValue(writer, value, true, false);
  return writer.parts.join("");
};

const isUnchanged = (previous: Value | undefined, value: Value) => {
  if (previous === undefined) return false;
  try {
    return valuesEqual(previous, value);
  } catch (error) {
    if (error instanceof TlaEvaluationError) return previous === value;
    throw error;
  }
};

const JAVA_FORMAT_SPECIFIER = /%(\d+\$)?([-#+ 0,(<]*)(\d+)?(\.\d+)?(.?)/gs;

const formatJava = (format: string, args: string[]) => {
  let nextIndex = 0;
  let lastIndex = -1;
  let isFitting = true;
  const text = format.replace(
    JAVA_FORMAT_SPECIFIER,
    (match, explicit?: string, flags = "", width?: string, precision?: string, conversion = "") => {
      const pad = (value: string) =>
        flags.includes("-") ? value.padEnd(Number(width)) : value.padStart(Number(width ?? 0));
      const isRelative = flags.includes("<");
      const otherFlags = flags.replace("<", "");
      if (conversion === "n" && match === "%n") return "\n";
      if (conversion === "%" && precision === undefined && /^-?$/.test(otherFlags)) {
        if (otherFlags === "-" && width === undefined) isFitting = false;
        return pad("%");
      }
      const index = isRelative
        ? lastIndex
        : explicit === undefined
          ? nextIndex++
          : Number(explicit.slice(0, -1)) - 1;
      lastIndex = index;
      const argument = args[index];
      if (
        !"sSbBhH".includes(conversion) ||
        conversion === "" ||
        !/^-?$/.test(otherFlags) ||
        (otherFlags === "-" && width === undefined) ||
        argument === undefined
      ) {
        isFitting = false;
        return match;
      }
      const lower = conversion.toLowerCase();
      const value =
        lower === "s"
          ? argument
          : lower === "b"
            ? "true"
            : (getJavaHashCode(argument) >>> 0).toString(16);
      const shown = pad(
        precision === undefined ? value : value.slice(0, Number(precision.slice(1))),
      );
      return conversion === lower ? shown : shown.toUpperCase();
    },
  );
  return isFitting ? text : undefined;
};

export const formatState = (
  state: Record<string, Value>,
  previous?: Record<string, Value>,
  level?: number,
) => {
  const getViewText = previous ? undefined : viewTexts.get(state);
  if (getViewText) return getViewText(level);
  const entries = Object.entries(state);
  const alias = aliasNames.get(state);
  const isFormatted = alias !== undefined && "_format" in state;
  const format = isFormatted ? state._format : entries.length === 1 ? "%s = %s\n" : "/\\ %s = %s\n";
  if (typeof format !== "string") {
    throw new TlaAliasFormatError(
      `The _format field of the ALIAS ${alias} is ${formatValue(format)}, but it must be a string.`,
    );
  }
  // TLC lists an alias's evaluation error even where it repeats, so that a long trace doesn't hide it.
  return entries
    .filter((entry) => !(isFormatted && entry[0] === "_format"))
    .filter(
      (entry) =>
        !previous || entry[0] === ALIAS_EVAL_ERROR || !isUnchanged(previous[entry[0]], entry[1]),
    )
    .map((entry) => {
      const text = formatJava(format, [entry[0], prettyPrint(formatValue(entry[1]))]);
      if (text === undefined) {
        throw new TlaAliasFormatError(
          `The _format field of the ALIAS ${alias} is ${formatValue(format)}, but it must format two strings, the name and the value of a field.`,
        );
      }
      return text;
    })
    .join("");
};

// TLC's StatePrinter fingerprints a state right after it prints it, which enumerates its lazy sets again and sorts the records that later states and the trace spec share with it.
export const markFingerprinted = (value: Value) => {
  getFingerprintError(value);
  markNormalized(value);
};

export const formatInitialState = (state: Record<string, Value>) =>
  formatState(state, undefined, 1);

// TLCStateMut#toString evaluates the VIEW under -view, and what that throws while TLC reports an error escapes to TLC#process.
export const formatErrorState = (state: Record<string, Value>) =>
  withProcessException(() => formatInitialState(state));
