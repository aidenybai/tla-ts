import { TlaHeapBudgetError, TlaStepEngineDifferenceError, TlaStepEngineFallback } from "../errors";
import type { CanonicalPage } from "../values";
import {
  combineFunctions,
  createFunction,
  createRecord,
  createTuple,
  EDGE_STARTS,
  findKeyPosition,
  finishLazyRange,
  getFieldSlots,
  getPageRecord,
  getShape,
  isCanonicalPage,
  isWrittenSlot,
  LazyRangeFunction,
  REJECTION_BITS,
  setRecordFields,
  stringToUnits,
  TextUnits,
  toFiniteFunction,
  truncatePage,
  updateFunction,
  VALUE_LAZY_RANGE,
  VALUE_TEXT_UNITS,
  valuesEqual,
  writePageRecords,
  type FunctionValue,
  type SharedParts,
  type Value,
} from "../values";
import { registers, type Constants } from "./engine";
import {
  createField,
  createShape,
  FIELDS,
  findUnitsPosition,
  getBuiltNames,
  getField,
  getFieldOf,
  getFunction,
  getList,
  getNumber,
  getString,
  hasEnumerableDomain,
  isFunctionValue,
  lookup,
  type EnvironmentLayout,
  type Field,
  type Shape,
} from "./heap";
import {
  descriptorFromTla,
  fromTla,
  getBucket,
  hasNoLimbs,
  isEmptyModel,
  keyFromTla,
  keyToTla,
  NCompletion,
  NObj,
  NSym,
  Raw,
  toTla,
  unitsToString,
  type NativeValue,
  type NDesc,
  type NKey,
} from "./native-values";
import { NCollection } from "./collections";
import { HeapTrace } from "./heap-trace";
import { MovedObject } from "../moved-object";
import { STEP_ENGINE_MODE } from "./mode";
import { NBuffer } from "./typed-arrays";

export const PAGE_BITS = 8;
export const PAGE_SIZE = 1 << PAGE_BITS;
const NAMED = -1;
const EMPTY_PROP_CACHE = new Map<NKey, NDesc | null>();
const EMPTY_COMPLETE_PROPS: NamedBucket = new Map();
const EMPTY_COMPLETE_BINDINGS = new Map<string, NBinding>();
const envBindingMapPool: Map<string, NBinding>[] = [];
export const acquireEnvBindingMap = (): Map<string, NBinding> =>
  envBindingMapPool.length > 0 ? envBindingMapPool.pop()! : new Map<string, NBinding>();
export const UNINIT_THIS = Symbol("uninit-this");

const unitsKeyToString = (key: Value): string | undefined => {
  if (key instanceof TextUnits) return key.text;
  if (!isFunctionValue(key)) return undefined;
  const range = key.range;
  const len = range.length;
  if (len === 0) return "";
  let out = "";
  for (let i = 0; i < len; i++) {
    const unit = range[i];
    if (typeof unit !== "number") return undefined;
    out += String.fromCharCode(unit);
  }
  return out;
};

export class NBinding {
  readonly value: NativeValue;
  readonly mutable: boolean;
  readonly init: boolean;
  readonly strict: boolean;
  readonly deletable: boolean;
  readonly importMod: number = -1;
  readonly importName: string | undefined = undefined;
  tla: Value | undefined = undefined;

  constructor(
    value: NativeValue,
    isMutable: boolean,
    isInitialized: boolean,
    isStrict: boolean,
    isDeletable: boolean,
  ) {
    this.value = value;
    this.mutable = isMutable;
    this.init = isInitialized;
    this.strict = isStrict;
    this.deletable = isDeletable;
    if (
      typeof value === "object" &&
      value !== null &&
      !(value instanceof NObj) &&
      !(value instanceof NSym)
    ) {
      const raw = value instanceof Raw ? value.value : "kind" in value ? value : undefined;
      if (raw !== undefined && getField(raw, FIELDS.type) === "import") {
        const modVal = getField(raw, FIELDS.module);
        const nameVal = getField(raw, FIELDS.name);
        const nameStr = nameVal !== undefined ? unitsKeyToString(nameVal) : undefined;
        if (typeof modVal === "number" && nameStr !== undefined) {
          this.importMod = modVal;
          this.importName = nameStr;
        }
      }
    }
  }
}

export class NFrame {
  func: NObj;
  args: NativeValue;
  this: NativeValue;
  site: Value;
  next: NFrame | Value;
  isNew: boolean;
  tla: Value | undefined = undefined;
  depth = 0;

  constructor(
    func: NObj,
    args: NativeValue,
    thisValue: NativeValue,
    site: Value,
    next: NFrame | Value,
    isNew = false,
  ) {
    this.func = func;
    this.args = args;
    this.this = thisValue;
    this.site = site;
    this.next = next;
    this.isNew = isNew;
  }

  reset(
    func: NObj,
    args: NativeValue,
    thisValue: NativeValue,
    site: Value,
    next: NFrame | Value,
    isNew = false,
  ): this {
    this.func = func;
    this.args = args;
    this.this = thisValue;
    this.site = site;
    this.next = next;
    this.isNew = isNew;
    this.tla = undefined;
    return this;
  }

  clear(): void {
    this.func = undefined as unknown as NObj;
    this.args = undefined;
    this.this = undefined;
    this.site = 0;
    this.next = 0;
    this.tla = undefined;
  }
}

export const getFrameTla = (frame: NFrame | Value): Value => {
  if (typeof frame !== "object" || frame === null || !(frame instanceof NFrame)) return frame;
  frame.tla ??= registers.constants.makeFrame([
    toTla(frame.func),
    toTla(frame.args),
    toTla(frame.this),
    frame.isNew,
    frame.site,
    getFrameTla(frame.next),
  ]);
  return frame.tla;
};

const bindingFromTla = (record: Value) => {
  const constants = registers.constants;
  let binding: NBinding;
  if (
    typeof record === "object" &&
    record.kind === "Function" &&
    record.shape === constants.makeBinding.shape
  ) {
    const range = record.range;
    binding = new NBinding(
      fromTla(range[constants.bindingSlotValue]),
      range[constants.bindingSlotMutable] === true,
      range[constants.bindingSlotInit] === true,
      range[constants.bindingSlotStrict] === true,
      range[constants.bindingSlotDeletable] === true,
    );
  } else {
    binding = new NBinding(
      fromTla(getFieldOf(record, FIELDS.value)),
      getField(record, FIELDS.mutable) === true,
      getField(record, FIELDS.init) === true,
      getField(record, FIELDS.strict) === true,
      getField(record, FIELDS.deletable) === true,
    );
  }
  binding.tla = record;
  return binding;
};

const bindingToTla = (binding: NBinding) => {
  binding.tla ??= registers.constants.makeBinding([
    toTla(binding.value),
    binding.mutable,
    binding.init,
    binding.strict,
    binding.deletable,
  ]);
  return binding.tla;
};

class NRandomKey {
  readonly value: Value;

  constructor(value: Value) {
    this.value = value;
  }
}

type HeapKey = NKey | NRandomKey;

const FIELD_MARKER = createField("marker");
const FIELD_STACK = createField("stack");

const compareIndexKeys = (left: string, right: string) => Number(left) - Number(right);

const isNativeKey = (key: HeapKey): key is NKey =>
  typeof key === "string" || !(key instanceof NRandomKey);

const getKeyTla = (key: HeapKey) =>
  typeof key === "string" ? keyToTla(key) : key instanceof NRandomKey ? key.value : key.tla;

const isStackPart = (part: Value) => {
  const marker = getField(part, FIELD_MARKER);
  return marker !== undefined && getField(marker, FIELD_STACK) !== undefined;
};

export const isRandomStringKey = (value: NativeValue): value is Value => {
  if (
    typeof value !== "object" ||
    value === null ||
    !("kind" in value) ||
    value.kind !== "Function" ||
    getField(value, FIELDS.type) !== "string" ||
    getField(value, FIELDS.host) !== "random"
  ) {
    return false;
  }
  const partsField = getField(value, FIELDS.parts);
  if (partsField === undefined) return false;
  const parts = getList(partsField);
  if (parts.some(isStackPart)) return false;
  for (let index = 0; index < parts.length; index++) {
    const units = getField(parts[index], FIELDS.units);
    if (units === undefined) continue;
    const list = getList(units);
    for (let position = 0; position < list.length; position++) {
      const code = getNumber(list[position]);
      if (code < 48 || code > 57) return true;
    }
  }
  return false;
};

const isUnitsDifferingLists = (
  left: Value[] | string,
  right: Value[] | string,
  isWholeLeft: boolean,
  isWholeRight: boolean,
  isFromEnd: boolean,
) => {
  const leftLength = left.length;
  const rightLength = right.length;
  const shared = Math.min(leftLength, rightLength);
  for (let index = 0; index < shared; index++) {
    const leftUnit =
      typeof left === "string"
        ? left.charCodeAt(isFromEnd ? leftLength - 1 - index : index)
        : getNumber(left[isFromEnd ? leftLength - 1 - index : index]);
    const rightUnit =
      typeof right === "string"
        ? right.charCodeAt(isFromEnd ? rightLength - 1 - index : index)
        : getNumber(right[isFromEnd ? rightLength - 1 - index : index]);
    if (leftUnit !== rightUnit) return true;
  }
  return (isWholeLeft && leftLength < rightLength) || (isWholeRight && rightLength < leftLength);
};

const isRandomDistinct = (left: Value, right: Value | string): boolean => {
  const leftParts = getList(getFieldOf(left, FIELDS.parts));
  const leftLead = getPartUnits(leftParts[0]);
  const leftTrail = getPartUnits(leftParts[leftParts.length - 1]);
  if (typeof right === "string") {
    return (
      isUnitsDifferingLists(leftLead, right, false, true, false) ||
      isUnitsDifferingLists(leftTrail, right, false, true, true)
    );
  }
  const rightParts = getList(getFieldOf(right, FIELDS.parts));
  const rightLead = getPartUnits(rightParts[0]);
  const rightTrail = getPartUnits(rightParts[rightParts.length - 1]);
  return (
    isUnitsDifferingLists(leftLead, rightLead, false, false, false) ||
    isUnitsDifferingLists(leftTrail, rightTrail, false, false, true)
  );
};

const isSameKeys = (keys: HeapKey[], source: Value[]) =>
  keys.length === source.length &&
  keys.every((key, index) => {
    const other = fromTla(source[index]);
    return key instanceof NRandomKey
      ? typeof other === "object" &&
          other !== null &&
          "kind" in other &&
          valuesEqual(key.value, other)
      : key === other;
  });

const isUnitsDiffering = (units: Value[], key: string, isFromEnd: boolean) => {
  const shared = Math.min(units.length, key.length);
  for (let index = 0; index < shared; index++) {
    const unit = getNumber(units[isFromEnd ? units.length - 1 - index : index]);
    if (unit !== key.charCodeAt(isFromEnd ? key.length - 1 - index : index)) return true;
  }
  return key.length < units.length;
};

const getPartUnits = (part: Value) => {
  const units = getField(part, FIELDS.units);
  return units === undefined ? [] : getList(units);
};

const isDistinctFromRandom = (random: Value, key: string) => {
  const parts = getList(getFieldOf(random, FIELDS.parts));
  return (
    isUnitsDiffering(getPartUnits(parts[0]), key, false) ||
    isUnitsDiffering(getPartUnits(parts[parts.length - 1]), key, true)
  );
};

const getPageLength = (page: Value) =>
  isCanonicalPage(page) ? page.records.length : getList(page).length;

const getNextPage = (index: number, tail: number, ids: number[], cursor: number) =>
  index + 1 >= tail
    ? index + 1
    : cursor < ids.length
      ? Math.min(tail, (ids[cursor] - 1) >> PAGE_BITS)
      : tail;

export const getRecordAt = (page: Value, slot: number) =>
  isCanonicalPage(page) ? getPageRecord(page, slot) : getList(page)[slot];

const areSameLocations = (left: Int32Array | undefined, right: Int32Array | undefined): boolean => {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return false;
  }
  return true;
};

const areSameSlotEdges = (left: Int32Array, right: Int32Array, slot: number): boolean => {
  if (left[0] !== right[0] || left[1] !== right[1]) return false;
  const lStart = left[EDGE_STARTS + slot];
  const lEnd = left[EDGE_STARTS + slot + 1];
  const rStart = right[EDGE_STARTS + slot];
  const len = lEnd - lStart;
  if (len !== right[EDGE_STARTS + slot + 1] - rStart) return false;
  for (let i = 0; i < len; i++) {
    if (left[lStart + i] !== right[rStart + i]) return false;
  }
  return true;
};

const isRejection = (slots: Value | undefined) =>
  getFieldOf(slots, FIELDS.state) === "rejected" && getFieldOf(slots, FIELDS.isHandled) !== true;

const isRejectedPromise = (record: Value) =>
  getObjectClass(record) === "promise" && isRejection(getObjectSlots(record));

type NamedBucket = Map<HeapKey, NDesc>;
type Buckets = Map<number, NamedBucket>;

const ENV_BUCKET_COUNT = 16;
const ENV_BUCKET_MASK = 15;
const ENV_BUCKET_THRESHOLD = 64;

type BindingBuckets = (Map<string, NBinding> | undefined)[];
type BindingStore = Map<string, NBinding> | BindingBuckets;

const hashBindingBucket = (name: string) => {
  const length = name.length;
  if (length === 0) return 0;
  return (
    (name.charCodeAt(0) * 31 +
      name.charCodeAt(length - 1) * 17 +
      name.charCodeAt(length >> 1) * 7 +
      length) &
    ENV_BUCKET_MASK
  );
};

const getBindingFromStore = (
  store: BindingStore | undefined,
  name: string,
): NBinding | undefined => {
  if (store === undefined) return undefined;
  if (Array.isArray(store)) return store[hashBindingBucket(name)]?.get(name);
  return store.get(name);
};

const isBindingStoreEmpty = (store: BindingStore): boolean => {
  if (!Array.isArray(store)) return store.size === 0;
  for (let slot = 0; slot < ENV_BUCKET_COUNT; slot++) {
    const bucket = store[slot];
    if (bucket !== undefined && bucket.size > 0) return false;
  }
  return true;
};

const forEachBinding = (store: BindingStore, visit: (binding: NBinding, name: string) => void) => {
  if (!Array.isArray(store)) {
    for (const [name, binding] of store) visit(binding, name);
    return;
  }
  for (let slot = 0; slot < ENV_BUCKET_COUNT; slot++) {
    const bucket = store[slot];
    if (bucket !== undefined) {
      for (const [name, binding] of bucket) visit(binding, name);
    }
  }
};

const promoteBindings = (map: Map<string, NBinding>): BindingBuckets => {
  // eslint-disable-next-line unicorn/no-new-array
  const buckets: BindingBuckets = new Array(ENV_BUCKET_COUNT);
  for (const [name, binding] of map) {
    const slot = hashBindingBucket(name);
    let bucket = buckets[slot];
    if (bucket === undefined) {
      bucket = new Map();
      buckets[slot] = bucket;
    }
    bucket.set(name, binding);
  }
  return buckets;
};

type ObjectSlots = Value | NBuffer | NCollection;

const isTlaValue = (slots: ObjectSlots) => typeof slots !== "object" || "kind" in slots;

const getSlotsTla = (slots: Value): Value =>
  typeof slots === "number" ? registers.constants.makeData([toTla(slots)]) : slots;

const withRow = <Row extends ObjectRow | EnvironmentRow, Result>(
  row: Row,
  use: (row: Row) => Result,
): Result => {
  const heap = registers.nativeHeap;
  const constants = registers.constants;
  registers.nativeHeap = row.heap;
  registers.constants = row.constants;
  try {
    return use(row);
  } finally {
    registers.nativeHeap = heap;
    registers.constants = constants;
  }
};

const addReached = (value: Value, reached: Set<Value>) => {
  const stack = [value];
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    if (typeof next !== "object" || reached.has(next)) continue;
    if (next.kind === "Set") {
      reached.add(next);
      for (let index = 0; index < next.elements.length; index++) stack.push(next.elements[index]);
    }
    if (next.kind === "Function") {
      reached.add(next);
      for (let index = 0; index < next.domain.length; index++) {
        stack.push(next.domain[index], next.range[index]);
      }
    }
  }
};

const checkSharedParts = <Row extends ObjectRow | EnvironmentRow>(
  row: Row,
  build: (row: Row) => Value,
) => {
  const parts = row.getSharedParts();
  if (parts === undefined) return;
  const first = new Set<Value>();
  addReached(withRow(row, build), first);
  const second = new Set<Value>();
  addReached(withRow(row, build), second);
  const listed = new Set<Value>();
  for (const part of parts.keys.concat(parts.items)) addReached(part, listed);
  const shared = [...first].filter((value) => second.has(value));
  if (shared.length !== listed.size || shared.some((value) => !listed.has(value))) {
    throw new TlaStepEngineDifferenceError(
      `The step engine marks ${listed.size} values that a heap row shares, where its record shares ${shared.length}`,
    );
  }
};

const updateBucketValue = (source: Value | undefined, written: NamedBucket): Value => {
  if (source === undefined) {
    if (written.size === 0) return registers.constants.emptyTuple;
    const entries: [Value, Value][] = [];
    for (const [key, descriptor] of written) entries.push([getKeyTla(key), toTla(descriptor)]);
    return createFunction(entries);
  }
  if (!isFunctionValue(source)) throw new TlaStepEngineFallback("a lazy bucket");
  const sourceDomainLen = source.domain.length;
  const sourceRange = source.range;
  const writtenSize = written.size;
  if (writtenSize === 0) {
    return sourceDomainLen === 0 ? source : registers.constants.emptyTuple;
  }
  let kept = 0;
  let nextRange: Value[] | undefined;
  const added: [Value, Value][] = [];
  if (source.writtenKeys === undefined) {
    const keyIndex = sourceDomainLen >= 6 ? getDomainKeyIndex(source.domain) : null;
    if (keyIndex !== null) {
      for (const [key, descriptor] of written) {
        let pos: number;
        if (typeof key === "string") {
          pos = keyIndex.get(key) ?? -1;
        } else if (key instanceof NSym) {
          pos = keyIndex.get(key.id) ?? -1;
        } else {
          pos = findKeyPosition(source, key.value);
        }
        const v = toTla(descriptor);
        if (pos === -1) {
          added.push([getKeyTla(key), v]);
        } else {
          kept++;
          if (sourceRange[pos] !== v) {
            nextRange ??= sourceRange.slice();
            nextRange[pos] = v;
          }
        }
      }
    } else {
      for (const [key, descriptor] of written) {
        const k = getKeyTla(key);
        const pos = sourceDomainLen === 0 ? -1 : findKeyPosition(source, k);
        const v = toTla(descriptor);
        if (pos === -1) {
          added.push([k, v]);
        } else {
          kept++;
          if (sourceRange[pos] !== v) {
            nextRange ??= sourceRange.slice();
            nextRange[pos] = v;
          }
        }
      }
    }
    if (kept < sourceDomainLen) {
      const entries: [Value, Value][] = [];
      for (const [key, descriptor] of written) entries.push([getKeyTla(key), toTla(descriptor)]);
      return createFunction(entries);
    }
    let bucketValue: Value = nextRange === undefined ? source : setRecordFields(source, nextRange);
    if (added.length > 0) {
      bucketValue = combineFunctions(createFunction(added), getFunction(bucketValue));
    }
    return bucketValue;
  }
  const entries: [Value, Value][] = [];
  for (const [key, descriptor] of written) entries.push([getKeyTla(key), toTla(descriptor)]);
  let bucketValue: Value = source;
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const found = lookup(source, entry[0]);
    if (found === undefined) added.push(entry);
    else kept++;
  }
  if (kept < sourceDomainLen) {
    return createFunction(entries);
  }
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const found = lookup(source, entry[0]);
    if (found !== undefined && found !== entry[1]) {
      bucketValue = updateFunction(bucketValue, [entry[0]], 0, () => entry[1]);
    }
  }
  if (added.length > 0) {
    bucketValue = combineFunctions(createFunction(added), getFunction(bucketValue));
  }
  return bucketValue;
};

const domainKeyIndexCache = new WeakMap<readonly Value[], Map<string | number, number> | null>();

const getDomainKeyIndex = (domain: readonly Value[]): Map<string | number, number> | null => {
  const cached = domainKeyIndexCache.get(domain);
  if (cached !== undefined) return cached;
  const constants = registers.constants;
  const typedShape = constants.makeTyped.shape;
  const typedSlotType = constants.typedSlotType;
  const typedSlotValue = constants.typedSlotValue;
  const refShape = constants.makeObjectRef.shape;
  const refSlotType = constants.refSlotType;
  const refSlotId = constants.refSlotId;
  const map = new Map<string | number, number>();
  for (let i = 0; i < domain.length; i++) {
    const item = domain[i];
    if (typeof item !== "object" || item.kind !== "Function") {
      domainKeyIndexCache.set(domain, null);
      return null;
    }
    const shape = item.shape;
    if (shape === typedShape) {
      const range = item.range;
      if (range[typedSlotType] !== "string") {
        domainKeyIndexCache.set(domain, null);
        return null;
      }
      const inner = range[typedSlotValue];
      map.set(inner instanceof TextUnits ? inner.text : unitsToString(inner), i);
    } else if (shape === refShape) {
      const range = item.range;
      if (range[refSlotType] !== "symbol") {
        domainKeyIndexCache.set(domain, null);
        return null;
      }
      const id = range[refSlotId];
      map.set(typeof id === "number" ? id : getNumber(id), i);
    } else {
      domainKeyIndexCache.set(domain, null);
      return null;
    }
  }
  domainKeyIndexCache.set(domain, map);
  return map;
};

const envDomainIndexCache = new WeakMap<readonly Value[], Map<string, number> | null>();

const getEnvDomainIndex = (domain: readonly Value[]): Map<string, number> | null => {
  const cached = envDomainIndexCache.get(domain);
  if (cached !== undefined) return cached;
  const map = new Map<string, number>();
  for (let i = 0; i < domain.length; i++) {
    const keyStr = unitsKeyToString(domain[i]);
    if (keyStr === undefined) {
      envDomainIndexCache.set(domain, null);
      return null;
    }
    map.set(keyStr, i);
  }
  envDomainIndexCache.set(domain, map);
  return map;
};

const updatePropsWithBuckets = (row: ObjectRow): Value => {
  let props = row.propsTla;
  const apply = (bucket: number, written: NamedBucket) => {
    const source = lookup(props, bucket);
    const bucketValue = updateBucketValue(source, written);
    if (bucketValue === source) return;
    if (source === undefined) {
      props = combineFunctions(createFunction([[bucket, bucketValue]]), getFunction(props));
      return;
    }
    if (isFunctionValue(props) && props.writtenKeys === undefined) {
      const pos = findKeyPosition(props, bucket);
      if (pos !== -1) {
        const nextRange = props.range.slice();
        nextRange[pos] = bucketValue;
        props = setRecordFields(props, nextRange);
        return;
      }
    }
    props = updateFunction(props, [bucket], 0, () => bucketValue);
  };
  if (row.namedBucket !== undefined) apply(NAMED, row.namedBucket);
  const buckets = row.buckets;
  if (buckets !== undefined) {
    for (const [bucket, written] of buckets) apply(bucket, written);
  }
  return props;
};

let cachedObjUpdateShape = -1;
let cachedObjUpdateProto = -1;
let cachedObjUpdateExt = -1;
let cachedObjUpdateSlots = -1;
let cachedObjUpdatePrivs = -1;
let cachedObjUpdateClass = -1;
let cachedObjUpdateKeys = -1;
let cachedObjUpdateProps = -1;

const mapKeysToTla = (keys: HeapKey[]): Value[] => {
  const len = keys.length;
  // eslint-disable-next-line unicorn/no-new-array
  const out = new Array<Value>(len);
  for (let i = 0; i < len; i++) out[i] = getKeyTla(keys[i]);
  return out;
};

const updateObject = (row: ObjectRow, base: FunctionValue): Value => {
  const shape = base.writtenKeys === undefined ? (base.shape > 0 ? base.shape : getShape(base)) : 0;
  if (shape > 0) {
    let protoSlot: number;
    let extSlot: number;
    let slotsSlot: number;
    let privsSlot: number;
    let classSlot: number;
    let keysSlot: number;
    let propsSlot: number;
    if (shape === cachedObjUpdateShape) {
      protoSlot = cachedObjUpdateProto;
      extSlot = cachedObjUpdateExt;
      slotsSlot = cachedObjUpdateSlots;
      privsSlot = cachedObjUpdatePrivs;
      classSlot = cachedObjUpdateClass;
      keysSlot = cachedObjUpdateKeys;
      propsSlot = cachedObjUpdateProps;
    } else {
      protoSlot = FIELDS.proto.slots[shape];
      extSlot = FIELDS.ext.slots[shape];
      slotsSlot = FIELDS.slots.slots[shape];
      privsSlot = FIELDS.privs.slots[shape];
      classSlot = FIELDS.class.slots[shape];
      keysSlot = FIELDS.keys.slots[shape];
      propsSlot = FIELDS.props.slots[shape];
      if (
        protoSlot !== -1 &&
        extSlot !== -1 &&
        slotsSlot !== -1 &&
        privsSlot !== -1 &&
        classSlot !== -1 &&
        keysSlot !== -1 &&
        propsSlot !== -1
      ) {
        cachedObjUpdateShape = shape;
        cachedObjUpdateProto = protoSlot;
        cachedObjUpdateExt = extSlot;
        cachedObjUpdateSlots = slotsSlot;
        cachedObjUpdatePrivs = privsSlot;
        cachedObjUpdateClass = classSlot;
        cachedObjUpdateKeys = keysSlot;
        cachedObjUpdateProps = propsSlot;
      }
    }
    if (
      protoSlot !== -1 &&
      extSlot !== -1 &&
      slotsSlot !== -1 &&
      privsSlot !== -1 &&
      classSlot !== -1 &&
      keysSlot !== -1 &&
      propsSlot !== -1
    ) {
      const baseRange = base.range;
      let range: Value[] | undefined;
      const proto = row.proto;
      const baseProtoVal = baseRange[protoSlot];
      if (
        !(proto instanceof NObj && proto.tla === baseProtoVal) &&
        !(proto === null && baseProtoVal === registers.constants.nullValue) &&
        proto !== fromTla(baseProtoVal)
      ) {
        range = baseRange.slice();
        range[protoSlot] = toTla(proto);
      }
      if (row.ext !== baseRange[extSlot]) {
        range ??= baseRange.slice();
        range[extSlot] = row.ext;
      }
      if (row.slots !== baseRange[slotsSlot]) {
        const slotsVal = getSlotsTla(row.slots);
        if (slotsVal !== baseRange[slotsSlot]) {
          range ??= baseRange.slice();
          range[slotsSlot] = slotsVal;
        }
      }
      if (row.privs !== baseRange[privsSlot]) {
        range ??= baseRange.slice();
        range[privsSlot] = row.privs;
      }
      if (row.objectClass !== baseRange[classSlot]) {
        range ??= baseRange.slice();
        range[classSlot] = row.objectClass;
      }
      const keys = row.keys;
      if (keys !== undefined && !isSameKeys(keys, getList(row.keysTla))) {
        range ??= baseRange.slice();
        range[keysSlot] = createTuple(mapKeysToTla(keys));
      }
      if (row.namedBucket !== undefined || row.buckets !== undefined) {
        const nextProps = updatePropsWithBuckets(row);
        if (nextProps !== baseRange[propsSlot]) {
          range ??= baseRange.slice();
          range[propsSlot] = nextProps;
        }
      }
      return range === undefined ? base : setRecordFields(base, range);
    }
  }
  let record: Value = base;
  const set = (path: Value[], value: Value) => {
    record = updateFunction(record, path, 0, () => value);
  };
  const proto = row.proto;
  const baseProto = fromTla(getFieldOf(base, FIELDS.proto));
  if (proto !== baseProto) set(["proto"], toTla(proto));
  if (row.ext !== getField(base, FIELDS.ext)) set(["ext"], row.ext);
  if (row.slots !== getField(base, FIELDS.slots)) set(["slots"], getSlotsTla(row.slots));
  if (row.privs !== getField(base, FIELDS.privs)) set(["privs"], row.privs);
  if (row.objectClass !== getField(base, FIELDS.class)) set(["class"], row.objectClass);
  const keys = row.keys;
  if (keys !== undefined && !isSameKeys(keys, getList(row.keysTla))) {
    set(["keys"], createTuple(mapKeysToTla(keys)));
  }
  if (row.namedBucket !== undefined || row.buckets !== undefined) {
    const nextProps = updatePropsWithBuckets(row);
    if (nextProps !== row.propsTla) set(["props"], nextProps);
  }
  return record;
};

const buildObject = (row: ObjectRow): Value => {
  const emptyTuple = registers.constants.emptyTuple;
  let props = row.propsTla;
  const namedBucket = row.namedBucket;
  const buckets = row.buckets;
  if (namedBucket !== undefined || buckets !== undefined) {
    const pairs: [Value, Value][] = [];
    const source = row.propsTla;
    if (isFunctionValue(source)) {
      for (let index = 0; index < source.domain.length; index++) {
        const bucket = source.domain[index];
        if (
          typeof bucket !== "number" ||
          (bucket === NAMED ? namedBucket === undefined : buckets?.has(bucket) !== true)
        ) {
          pairs.push([source.domain[index], source.range[index]]);
        }
      }
    }
    if (namedBucket !== undefined) {
      const entries: [Value, Value][] = [];
      for (const [key, descriptor] of namedBucket)
        entries.push([getKeyTla(key), toTla(descriptor)]);
      pairs.push([NAMED, entries.length === 0 ? emptyTuple : createFunction(entries)]);
    }
    if (buckets !== undefined) {
      for (const [bucket, written] of buckets) {
        const entries: [Value, Value][] = [];
        for (const [key, descriptor] of written) entries.push([getKeyTla(key), toTla(descriptor)]);
        pairs.push([bucket, entries.length === 0 ? emptyTuple : createFunction(entries)]);
      }
    }
    props = pairs.length === 0 ? emptyTuple : createFunction(pairs);
  }
  const keys = row.keys;
  const fields: Value[] = [
    toTla(row.proto),
    row.ext,
    props,
    keys === undefined ? row.keysTla : createTuple(mapKeysToTla(keys)),
    row.objectClass,
    getSlotsTla(row.slots),
    row.privs,
  ];
  if (!row.isRandomKeyed) return registers.constants.makeObjectRecord(fields);
  fields.push(true);
  return registers.constants.makeRandomKeyedObjectRecord(fields);
};

const deriveObject = (row: ObjectRow) =>
  row.base === undefined ? buildObject(row) : updateObject(row, row.base);

const getObjectParts = (row: ObjectRow): SharedParts => {
  const keys: Value[] = [];
  const items: Value[] = [];
  const emptyTuple = registers.constants.emptyTuple;
  const namedBucket = row.namedBucket;
  const buckets = row.buckets;
  if (namedBucket === undefined && buckets === undefined) items.push(row.propsTla);
  else {
    const source = row.propsTla;
    let pairCount = (namedBucket === undefined ? 0 : 1) + (buckets?.size ?? 0);
    if (isFunctionValue(source)) {
      for (let index = 0; index < source.domain.length; index++) {
        const bucket = source.domain[index];
        if (
          typeof bucket !== "number" ||
          (bucket === NAMED ? namedBucket === undefined : buckets?.has(bucket) !== true)
        ) {
          keys.push(bucket);
          items.push(source.range[index]);
          pairCount++;
        }
      }
    }
    if (namedBucket !== undefined) {
      for (const [key, descriptor] of namedBucket) {
        keys.push(getKeyTla(key));
        items.push(toTla(descriptor));
      }
      if (namedBucket.size === 0) items.push(emptyTuple);
    }
    if (buckets !== undefined) {
      for (const written of buckets.values()) {
        for (const [key, descriptor] of written) {
          keys.push(getKeyTla(key));
          items.push(toTla(descriptor));
        }
        if (written.size === 0) items.push(emptyTuple);
      }
    }
    if (pairCount === 0) items.push(emptyTuple);
  }
  const rowKeys = row.keys;
  if (rowKeys === undefined) items.push(row.keysTla);
  else for (const key of rowKeys) items.push(getKeyTla(key));
  items.push(toTla(row.proto));
  if (typeof row.slots !== "number") items.push(row.slots);
  else if (hasNoLimbs(row.slots)) items.push(emptyTuple);
  items.push(row.privs);
  return { keys, items };
};

class ObjectRow extends LazyRangeFunction implements FunctionValue {
  readonly kind = "Function";
  domain: Value[];
  hash = 0;
  fingerprint = 0;
  writtenKeys: Value[] | undefined;
  functionClass: FunctionValue["functionClass"];
  shape: number;
  flags = VALUE_LAZY_RANGE;
  readonly heap: NativeHeap;
  readonly constants: Constants;
  base: FunctionValue | undefined;
  readonly proto: NativeValue;
  readonly ext: boolean;
  readonly isRandomKeyed: boolean;
  readonly objectClass: string;
  readonly slots: Value;
  readonly privs: Value;
  propsTla: Value;
  keysTla: Value;
  namedBucket: NamedBucket | undefined;
  buckets: Buckets | undefined;
  keys: HeapKey[] | undefined;
  reads: Map<NKey, NDesc | null> | undefined;
  made: FunctionValue | undefined = undefined;

  constructor(heap: NativeHeap, id: number) {
    super();
    const constants = registers.constants;
    const base = heap.objectBase[id];
    const isRandomKeyed = heap.isRandomKeyed[id];
    const made = isRandomKeyed ? constants.makeRandomKeyedObjectRecord : constants.makeObjectRecord;
    this.domain = base === undefined ? made.names : base.domain;
    this.writtenKeys = base === undefined ? made.writtenKeys : base.writtenKeys;
    this.functionClass = base === undefined ? "record" : base.functionClass;
    this.shape = base === undefined ? made.shape : getShape(base);
    this.heap = heap;
    this.constants = constants;
    this.base = base;
    this.proto = heap.proto[id];
    this.ext = heap.ext[id];
    this.isRandomKeyed = isRandomKeyed;
    this.objectClass = getString(heap.objectClass[id]);
    this.slots = heap.getStoredSlots(id);
    this.privs = heap.privs[id];
    this.propsTla = heap.propsTla[id];
    this.keysTla = heap.keysTla[id];
    this.namedBucket = heap.namedBuckets[id];
    this.buckets = heap.buckets[id];
    this.keys = heap.keys[id];
    this.reads = heap.reads[id];
  }

  get range(): Value[] {
    if (this.made === undefined) {
      this.made = getFunction(withRow(this, deriveObject));
      finishLazyRange(this, this.made);
      rebaseObject(this, this.made);
    }
    return this.made.range;
  }

  getSharedParts() {
    return this.base === undefined ? withRow(this, getObjectParts) : undefined;
  }

  isDifferentFromBase(base: FunctionValue): boolean | undefined {
    if (this.made !== undefined) return undefined;
    if (base instanceof ObjectRow) {
      if (base.made === undefined) {
        if (this.ext !== base.ext || this.objectClass !== base.objectClass) return true;
        return undefined;
      }
    } else if (base instanceof LazyRangeFunction) {
      return undefined;
    }
    const shape = base.shape;
    if (shape <= 0) return undefined;
    if (this.shape > 0 && shape !== this.shape) return true;
    const baseRange = base.range;
    const extSlot = FIELDS.ext.slots[shape];
    if (extSlot !== -1 && this.ext !== baseRange[extSlot]) return true;
    const classSlot = FIELDS.class.slots[shape];
    if (classSlot !== -1 && this.objectClass !== baseRange[classSlot]) return true;
    const slotsSlot = FIELDS.slots.slots[shape];
    const slotsMatch =
      slotsSlot !== -1 && typeof this.slots !== "number" && this.slots === baseRange[slotsSlot];
    if (
      !slotsMatch &&
      slotsSlot !== -1 &&
      typeof this.slots === "object" &&
      this.slots.kind === "Function"
    ) {
      const baseSlots = baseRange[slotsSlot];
      if (typeof baseSlots === "object" && baseSlots.kind === "Function") {
        if (this.slots.shape > 0 && baseSlots.shape > 0 && this.slots.shape !== baseSlots.shape) {
          return true;
        }
        if (
          this.slots.hash !== 0 &&
          baseSlots.hash !== 0 &&
          this.slots.hash !== -1 &&
          baseSlots.hash !== -1 &&
          this.slots.hash !== baseSlots.hash
        ) {
          return true;
        }
      }
    }
    const privsSlot = FIELDS.privs.slots[shape];
    const privsMatch = privsSlot !== -1 && this.privs === baseRange[privsSlot];
    if (
      !privsMatch &&
      privsSlot !== -1 &&
      typeof this.privs === "object" &&
      this.privs.kind === "Function"
    ) {
      const basePrivs = baseRange[privsSlot];
      if (
        typeof basePrivs === "object" &&
        basePrivs.kind === "Function" &&
        this.privs.domain.length !== basePrivs.domain.length
      ) {
        return true;
      }
    }
    const protoSlot = FIELDS.proto.slots[shape];
    let protoMatch = false;
    if (protoSlot !== -1) {
      const baseProto = baseRange[protoSlot];
      const proto = this.proto;
      const constants = this.constants;
      if (proto === null) {
        if (baseProto === constants.nullValue) {
          protoMatch = true;
        } else if (
          typeof baseProto !== "object" ||
          baseProto.kind !== "Function" ||
          getField(baseProto, FIELDS.type) !== "null"
        ) {
          return true;
        } else {
          protoMatch = true;
        }
      } else if (proto instanceof NObj) {
        if (
          typeof baseProto === "object" &&
          baseProto.kind === "Function" &&
          baseProto.shape === constants.makeObjectRef.shape
        ) {
          const r = baseProto.range;
          if (r[constants.refSlotType] !== "object" || r[constants.refSlotId] !== proto.id) {
            return true;
          }
          protoMatch = true;
        }
      }
    }
    if (this.base !== base) return undefined;
    if (
      this.namedBucket === undefined &&
      this.buckets === undefined &&
      this.keys === undefined &&
      extSlot !== -1 &&
      classSlot !== -1 &&
      slotsMatch &&
      privsMatch &&
      protoMatch
    ) {
      const propsSlot = FIELDS.props.slots[shape];
      const keysSlot = FIELDS.keys.slots[shape];
      if (
        propsSlot !== -1 &&
        keysSlot !== -1 &&
        this.propsTla === baseRange[propsSlot] &&
        this.keysTla === baseRange[keysSlot]
      ) {
        return false;
      }
    }
    const keys = this.keys;
    if (keys !== undefined) {
      const baseKeys = getList(this.keysTla);
      if (keys.length !== baseKeys.length) return true;
    }
    const namedBucket = this.namedBucket;
    if (namedBucket !== undefined && isFunctionValue(this.propsTla)) {
      const bPos = findKeyPosition(this.propsTla, NAMED);
      const source = bPos === -1 ? undefined : this.propsTla.range[bPos];
      if (source === undefined) {
        if (namedBucket.size > 0) return true;
      } else if (isFunctionValue(source) && namedBucket.size !== source.domain.length) {
        return true;
      }
    }
    return undefined;
  }
}

const rebaseObject = (row: ObjectRow, made: FunctionValue) => {
  const namedBucket = row.namedBucket;
  const buckets = row.buckets;
  const reads = row.reads;
  if (reads !== undefined) {
    const rebased = new Map<NKey, NDesc | null>();
    for (const [key, read] of reads) {
      const bucket = typeof key === "string" ? getBucket(key) : NAMED;
      const written = bucket === NAMED ? namedBucket : buckets?.get(bucket);
      const descriptor = written === undefined ? read : written.get(key);
      if (descriptor !== undefined) rebased.set(key, descriptor);
    }
    row.reads = rebased;
  }
  row.base = made;
  row.propsTla = getFieldOf(made, FIELDS.props);
  row.keysTla = getFieldOf(made, FIELDS.keys);
  row.namedBucket = undefined;
  row.buckets = undefined;
  row.keys = undefined;
};

export const getObjectClass = (record: Value | undefined) =>
  record instanceof ObjectRow
    ? record.objectClass
    : getField(record instanceof MovedObject ? record.source : record, FIELDS.class);

export const getObjectSlots = (record: Value | undefined) =>
  record instanceof ObjectRow ? record.slots : getField(record, FIELDS.slots);

export const unwrapHeapRow = (value: Value): Value => {
  if (value instanceof ObjectRow || value instanceof EnvironmentRow) {
    void value.range;
    return value.made!;
  }
  return value;
};

const RELEASED = createRecord([["class", "released"]]);

const HOST_CLASSES = new Set<Value | undefined>(["platform", "exotic", "cell"]);

const traceObject = (record: Value, trace: HeapTrace) => {
  if (record instanceof MovedObject && record.made === undefined) {
    record.visitIds((id) => trace.addObject(id));
    return;
  }
  const isHost = HOST_CLASSES.has(getObjectClass(record));
  if (!(record instanceof ObjectRow) || record.made !== undefined) {
    if (isHost) trace.addWithoutIds(record);
    else trace.addValue(record);
    return;
  }
  trace.addNative(record.proto);
  if (isHost) trace.addWithoutIds(record.slots);
  else trace.addValue(record.slots);
  trace.addValue(record.privs);
  trace.addValue(record.propsTla);
  trace.addValue(record.keysTla);
  if (record.namedBucket !== undefined) {
    for (const [key, descriptor] of record.namedBucket) {
      if (typeof key !== "string") trace.addValue(getKeyTla(key));
      trace.addNative(descriptor);
    }
  }
  if (record.buckets !== undefined) {
    for (const bucket of record.buckets.values()) {
      for (const descriptor of bucket.values()) trace.addNative(descriptor);
    }
  }
};

const traceEnvironment = (record: Value, trace: HeapTrace) => {
  if (!(record instanceof EnvironmentRow) || record.made !== undefined) {
    trace.addValue(record);
    return;
  }
  trace.addEnvironment(record.outer);
  for (const value of record.values) if (value !== undefined) trace.addValue(value);
  if (record.hasBindings) trace.addValue(record.bindingsTla);
  if (record.bindings !== undefined) {
    forEachBinding(record.bindings, (binding) => trace.addNative(binding.value));
  }
};

const releasePages = (
  pages: Value[],
  live: Uint8Array,
  limit: number,
  forget: (id: number) => void,
) =>
  pages.map((page, index) => {
    const first = (index << PAGE_BITS) + 1;
    if (first + PAGE_SIZE - 1 <= limit) return page;
    const records = getList(page);
    const kept = records.map((record, slot) => {
      const id = first + slot;
      if (id <= limit || live[id] === 1) return record;
      if (record !== RELEASED) forget(id);
      return RELEASED;
    });
    return kept.every((record, slot) => record === records[slot]) ? page : createTuple(kept);
  });

const hasBindingsField = (base: FunctionValue) => getField(base, FIELDS.b) !== undefined;

const updateEnvironment = (row: EnvironmentRow, base: FunctionValue): Value => {
  const shape = base.writtenKeys === undefined ? getShape(base) : 0;
  let bindingsValue: Value | undefined;
  const written = row.bindings;
  const source = row.bindingsTla;
  if (written !== undefined && isFunctionValue(source)) {
    const sourceDomainLen = source.domain.length;
    const sourceRange = source.range;
    const added: [Value, Value][] = [];
    if (source.writtenKeys === undefined) {
      const envIndex = sourceDomainLen >= 6 ? getEnvDomainIndex(source.domain) : null;
      let nextRange: Value[] | undefined;
      forEachBinding(written, (binding, name) => {
        const value = bindingToTla(binding);
        if (envIndex !== null) {
          const pos = envIndex.get(name);
          if (pos === undefined) {
            added.push([stringToUnits(name), value]);
          } else if (sourceRange[pos] !== value) {
            nextRange ??= sourceRange.slice();
            nextRange[pos] = value;
          }
        } else {
          const key = stringToUnits(name);
          const pos = sourceDomainLen === 0 ? -1 : findKeyPosition(source, key);
          if (pos === -1) {
            added.push([key, value]);
          } else if (sourceRange[pos] !== value) {
            nextRange ??= sourceRange.slice();
            nextRange[pos] = value;
          }
        }
      });
      let bindings: Value = nextRange === undefined ? source : setRecordFields(source, nextRange);
      if (added.length > 0)
        bindings = combineFunctions(createFunction(added), getFunction(bindings));
      if (bindings !== source) bindingsValue = bindings;
    } else {
      let bindings: Value = source;
      forEachBinding(written, (binding, name) => {
        const key = stringToUnits(name);
        const value = bindingToTla(binding);
        const found = lookup(source, key);
        if (found === value) return;
        if (found === undefined) added.push([key, value]);
        else bindings = updateFunction(bindings, [key], 0, () => value);
      });
      if (added.length > 0)
        bindings = combineFunctions(createFunction(added), getFunction(bindings));
      if (bindings !== source) bindingsValue = bindings;
    }
  }
  if (shape > 0) {
    const baseRange = base.range;
    let range: Value[] | undefined;
    const kindSlot = FIELDS.kind.slots[shape];
    if (kindSlot !== -1 && baseRange[kindSlot] !== row.environmentKind) {
      range = baseRange.slice();
      range[kindSlot] = row.environmentKind;
    }
    const outerSlot = FIELDS.outer.slots[shape];
    if (outerSlot !== -1 && (range ?? baseRange)[outerSlot] !== row.outer) {
      range ??= baseRange.slice();
      range[outerSlot] = row.outer;
    }
    const names = row.names;
    const values = row.values;
    for (let index = 0; index < names.length; index++) {
      const name = names[index];
      if (name === "kind" || name === "outer") continue;
      const slot = getFieldSlots(name)[shape];
      if (slot !== -1 && (range ?? baseRange)[slot] !== values[index]) {
        range ??= baseRange.slice();
        range[slot] = values[index];
      }
    }
    if (bindingsValue !== undefined) {
      const bindingsSlot = FIELDS.b.slots[shape];
      if (bindingsSlot !== -1 && (range ?? baseRange)[bindingsSlot] !== bindingsValue) {
        range ??= baseRange.slice();
        range[bindingsSlot] = bindingsValue;
      }
    }
    return range === undefined ? base : setRecordFields(base, range);
  }
  let record: Value = base;
  const set = (path: Value[], value: Value) => {
    record = updateFunction(record, path, 0, () => value);
  };
  if (row.environmentKind !== getField(base, FIELDS.kind)) set(["kind"], row.environmentKind);
  if (row.outer !== getField(base, FIELDS.outer)) set(["outer"], row.outer);
  const names = row.names;
  const values = row.values;
  for (let index = 0; index < names.length; index++) {
    if (names[index] === "kind" || names[index] === "outer") continue;
    if (values[index] !== getField(base, createField(names[index]))) {
      set([names[index]], values[index]);
    }
  }
  if (bindingsValue !== undefined) set(["b"], bindingsValue);
  return record;
};

const buildEnvironment = (row: EnvironmentRow, builtShape: Shape): Value => {
  const names = row.names;
  const sourceValues = row.values;
  const count = names.length;
  if (row.hasBindings) {
    let bindings = row.bindingsTla === 0 ? registers.constants.emptyTuple : row.bindingsTla;
    const native = row.bindings;
    if (native !== undefined) {
      if (isBindingStoreEmpty(native)) {
        bindings = registers.constants.emptyTuple;
      } else {
        const entries: [Value, Value][] = [];
        forEachBinding(native, (binding, name) => {
          entries.push([stringToUnits(name), bindingToTla(binding)]);
        });
        bindings = createFunction(entries);
      }
    }
    if (count === 2 && names[0] === "kind" && names[1] === "outer") {
      return builtShape([row.environmentKind, row.outer, bindings]);
    }
    const values: Value[] = [];
    for (let index = 0; index < count; index++) {
      const name = names[index];
      if (name === "kind") {
        values.push(row.environmentKind);
      } else if (name === "outer") {
        values.push(row.outer);
        values.push(bindings);
      } else {
        values.push(sourceValues[index]);
      }
    }
    return builtShape(values);
  }
  const values: Value[] = [];
  for (let index = 0; index < count; index++) {
    const name = names[index];
    values.push(
      name === "kind" ? row.environmentKind : name === "outer" ? row.outer : sourceValues[index],
    );
  }
  return builtShape(values);
};

const deriveEnvironment = (row: EnvironmentRow) =>
  row.builtShape === undefined
    ? updateEnvironment(row, getFunction(row.base))
    : buildEnvironment(row, row.builtShape);

const getEnvironmentParts = (row: EnvironmentRow): SharedParts => {
  const items: Value[] = [];
  for (let index = 0; index < row.names.length; index++) {
    if (row.names[index] !== "kind" && row.names[index] !== "outer") items.push(row.values[index]);
  }
  const native = row.bindings;
  if (row.hasBindings && native === undefined) {
    items.push(row.bindingsTla === 0 ? registers.constants.emptyTuple : row.bindingsTla);
  }
  if (row.hasBindings && native !== undefined) {
    forEachBinding(native, (binding) => items.push(bindingToTla(binding)));
    if (isBindingStoreEmpty(native)) items.push(registers.constants.emptyTuple);
  }
  return { keys: [], items };
};

const getWritableLength = (length: NDesc | undefined) =>
  length?.writable === true && typeof length.value === "number" ? length.value : undefined;

export const getPushedLength = (record: Value) => {
  const isRow = record instanceof ObjectRow;
  if ((isRow ? record.objectClass : getField(record, FIELDS.class)) !== "array") return undefined;
  if (isRow && record.namedBucket !== undefined) {
    return record.ext && record.namedBucket.size === 1
      ? getWritableLength(record.namedBucket.get("length"))
      : undefined;
  }
  const named = lookup(getFieldOf(record, FIELDS.props), NAMED);
  return getField(record, FIELDS.ext) === true && isFunctionValue(named) && named.range.length === 1
    ? getWritableLength(descriptorFromTla(named.range[0]))
    : undefined;
};

class EnvironmentRow extends LazyRangeFunction implements FunctionValue {
  readonly kind = "Function";
  domain: Value[];
  hash = 0;
  fingerprint = 0;
  writtenKeys: Value[] | undefined;
  functionClass: FunctionValue["functionClass"];
  shape: number;
  flags = VALUE_LAZY_RANGE;
  readonly heap: NativeHeap;
  readonly constants: Constants;
  base: FunctionValue | undefined;
  builtShape: Shape | undefined;
  readonly environmentKind: string;
  readonly outer: number;
  readonly names: string[];
  readonly values: Value[];
  bindingsTla: Value;
  bindings: BindingStore | undefined;
  bindingReads: Map<string, NBinding | null> | undefined;
  readonly hasBindings: boolean;
  made: FunctionValue | undefined = undefined;

  constructor(heap: NativeHeap, id: number) {
    super();
    const values = heap.getEnvironmentValues(id);
    const base = heap.environmentBase[id];
    const hasBindings = heap.hasBindings[id];
    const isUpdated = base !== undefined && hasBindingsField(base) === hasBindings;
    const builtShape = isUpdated
      ? undefined
      : (heap.environmentShape[id] ??
        createShape(getBuiltNames(heap.environmentNames[id], hasBindings)));
    this.domain = builtShape === undefined ? getFunction(base).domain : builtShape.names;
    this.writtenKeys =
      builtShape === undefined ? getFunction(base).writtenKeys : builtShape.writtenKeys;
    this.functionClass = builtShape === undefined ? getFunction(base).functionClass : "record";
    this.shape = builtShape === undefined ? getShape(getFunction(base)) : builtShape.shape;
    this.heap = heap;
    this.constants = registers.constants;
    this.base = base;
    this.builtShape = builtShape;
    this.environmentKind = getString(heap.kind[id]);
    this.outer = heap.outer[id];
    this.names = heap.environmentNames[id];
    this.values = values;
    this.bindingsTla = heap.bindingsTla[id];
    this.bindings = heap.bindings[id];
    this.bindingReads = heap.bindingReads[id];
    this.hasBindings = hasBindings;
  }

  get range(): Value[] {
    if (this.made === undefined) {
      this.made = getFunction(withRow(this, deriveEnvironment));
      finishLazyRange(this, this.made);
      rebaseEnvironment(this, this.made);
    }
    return this.made.range;
  }

  getSharedParts() {
    return this.builtShape === undefined ? undefined : withRow(this, getEnvironmentParts);
  }

  isDifferentFromBase(base: FunctionValue): boolean | undefined {
    if (this.made !== undefined) return undefined;
    if (base instanceof EnvironmentRow) {
      if (base.made === undefined) {
        if (this.environmentKind !== base.environmentKind || this.outer !== base.outer) return true;
        return undefined;
      }
    } else if (base instanceof LazyRangeFunction) {
      return undefined;
    }
    const shape = base.shape;
    if (shape <= 0) return undefined;
    if (this.shape > 0 && shape !== this.shape) return true;
    const baseRange = base.range;
    const kindSlot = FIELDS.kind.slots[shape];
    if (kindSlot !== -1 && this.environmentKind !== baseRange[kindSlot]) return true;
    const outerSlot = FIELDS.outer.slots[shape];
    if (outerSlot !== -1 && this.outer !== baseRange[outerSlot]) return true;
    return undefined;
  }
}

const rebaseEnvironment = (row: EnvironmentRow, made: FunctionValue) => {
  const bindings = row.bindings;
  const reads = row.bindingReads;
  if (reads !== undefined) {
    const rebased = new Map<string, NBinding | null>();
    for (const [name, read] of reads) {
      rebased.set(name, getBindingFromStore(bindings, name) ?? read);
    }
    row.bindingReads = rebased;
  }
  row.base = made;
  row.builtShape = undefined;
  if (row.hasBindings) row.bindingsTla = getFieldOf(made, FIELDS.b);
  row.bindings = undefined;
};

// V8 turns an array that is mostly holes into a dictionary when it grows.
const reserveIds = (values: unknown[], size: number) => {
  for (let id = values.length; id <= size; id++) values.push(undefined);
};

const isExoticObjectClass = (objectClass: string): number =>
  objectClass !== "ordinary" &&
  objectClass !== "function" &&
  objectClass !== "array" &&
  objectClass !== "builtin" &&
  (objectClass === "proxy" ||
    objectClass === "arguments" ||
    objectClass === "typedArray" ||
    objectClass === "namespace" ||
    objectClass === "string" ||
    objectClass === "error" ||
    objectClass === "exotic")
    ? 1
    : 0;

const isLexicalEnvKind = (kind: string): number =>
  kind === "declarative" || kind === "function" || kind === "module" || kind === "catch" ? 1 : 0;

export class NativeHeap {
  state: FunctionValue;
  objectPages: Value[] = [];
  environmentPages: Value[] = [];
  baseObjectSize = 0;
  baseEnvironmentSize = 0;
  objectSize = 0;
  environmentSize = 0;
  private objectReserved = -1;
  private environmentReserved = -1;
  envsHeld = 0;
  isWritten = false;
  objectMark = 0;
  environmentMark = 0;
  realmId: Value = 0;
  fields = new Map<string, Value>();
  completion = new NCompletion("normal", undefined, 0);
  readonly iterateCompletion = new NCompletion("iterate", undefined, 0, undefined);
  suspendedFrames: Value[] = [];
  frame: NativeValue[] | undefined = undefined;
  frameTla: Value | undefined = undefined;
  callers: NFrame | Value = 0;
  isCallersRead = false;
  refs: NObj[] = [];
  madeRefs: NObj[] = [];

  objectSource: (FunctionValue | undefined)[] = [];
  objectPage: (CanonicalPage | undefined)[] = [];
  objectBase: (FunctionValue | undefined)[] = [];
  objectClass: (string | undefined)[] = [];
  proto: NativeValue[] = [];
  ext: boolean[] = [];
  isRandomKeyed: boolean[] = [];
  private randomKeyPool: NRandomKey[] = [];
  slots: ObjectSlots[] = [];
  funcCallInfo: (unknown | undefined)[] = [];
  privs: Value[] = [];
  propsTla: Value[] = [];
  keysTla: Value[] = [];
  namedBuckets: (NamedBucket | undefined)[] = [];
  completeNamedProps: (NamedBucket | undefined)[] = [];
  completeBucket0Props: (NamedBucket | undefined)[] = [];
  readonly descriptorCache = new WeakMap<FunctionValue, NDesc>();
  sharedNamedBuckets: (NamedBucket | undefined)[] = [];
  buckets: (Buckets | undefined)[] = [];
  sharedBuckets: (Buckets | undefined)[] = [];
  reads: (Map<NKey, NDesc | null> | undefined)[] = [];
  namedPropCache: (Map<NKey, NDesc | null> | undefined)[] = [];
  keys: (HeapKey[] | undefined)[] = [];
  objectChecked: (Int32Array | undefined)[] = [];
  dirtyObjects: number[] = [];
  isObjectDirty: boolean[] = [];

  environmentSource: (FunctionValue | undefined)[] = [];
  environmentPage: (CanonicalPage | undefined)[] = [];
  environmentBase: (FunctionValue | undefined)[] = [];
  kind: (string | undefined)[] = [];
  outer: number[] = [];
  environmentNames: string[][] = [];
  environmentShape: (Shape | undefined)[] = [];
  environmentValues: Value[][] = [];
  bindingsTla: Value[] = [];
  bindings: (BindingStore | undefined)[] = [];
  sharedBindings: (BindingStore | undefined)[] = [];
  bindingReads: (Map<string, NBinding | null> | undefined)[] = [];
  completeBindings: (Map<string, NBinding> | undefined)[] = [];
  hasBindings: boolean[] = [];
  environmentChecked: (Int32Array | undefined)[] = [];
  dirtyEnvironments: number[] = [];
  isEnvironmentDirty: boolean[] = [];
  isEnvironmentShared: boolean[] = [];
  objectPageSeen: (Value | undefined)[] = [];
  environmentPageSeen: (Value | undefined)[] = [];
  objectValidEpoch: Int32Array = new Int32Array(256);
  objectIsExotic: Uint8Array = new Uint8Array(256);
  envValidEpoch: Int32Array = new Int32Array(256);
  envIsLexical: Uint8Array = new Uint8Array(256);
  envThisTag: Uint8Array = new Uint8Array(256);
  envLazyMode: Uint8Array = new Uint8Array(256);
  envThisValue: NativeValue[] = [];
  envLazyThis: NativeValue[] = [];
  envLazyFunc: (NObj | undefined)[] = [];
  objectEpoch = 1;
  envEpoch = 1;
  private hasPrevState = false;
  private intrinsicRealm: Value | undefined;
  private intrinsicIds: Map<string, number> | undefined;
  private arrayProtoId = -1;
  private objectProtoId = -1;
  private readonly immutablePropsCache = new WeakMap<FunctionValue, Map<NKey, NDesc | null>>();
  private readonly immutableCompletePropsCache = new WeakMap<FunctionValue, NamedBucket>();
  private readonly immutableKeysCache = new WeakMap<FunctionValue, HeapKey[]>();
  private readonly immutableBindingsCache = new WeakMap<
    FunctionValue,
    Map<string, NBinding | null>
  >();
  private readonly immutableCompleteBindingsCache = new WeakMap<
    FunctionValue,
    Map<string, NBinding>
  >();
  private modulesFieldSeen: Value | undefined;
  private moduleEnvCache: Int32Array = new Int32Array(0);
  namespaceCache: (
    | {
        readonly slots: Value;
        readonly envId: number;
        readonly localExports: Map<string, string>;
      }
    | undefined
  )[] = [];

  getModuleEnvId(m: number): number {
    if (m >= 0 && m < this.moduleEnvCache.length) {
      const cached = this.moduleEnvCache[m];
      if (cached !== -1) return cached;
    }
    return this.getModuleEnvIdSlow(m);
  }

  private getModuleEnvIdSlow(m: number): number {
    const mods = this.modulesFieldSeen ?? this.getField(FIELDS.modules);
    if (mods !== this.modulesFieldSeen) {
      this.modulesFieldSeen = mods;
      if (this.moduleEnvCache.length > 0) this.moduleEnvCache.fill(-1);
      if (this.namespaceCache.length > 0) this.namespaceCache.length = 0;
    }
    const mod = lookup(mods, m);
    const env = mod === undefined ? 0 : getNumber(getField(mod, FIELDS.env));
    if (m >= 0) {
      if (m >= this.moduleEnvCache.length) {
        let nextLen = Math.max(128, this.moduleEnvCache.length * 2);
        while (nextLen <= m) nextLen *= 2;
        const next = new Int32Array(nextLen).fill(-1);
        next.set(this.moduleEnvCache);
        this.moduleEnvCache = next;
      }
      this.moduleEnvCache[m] = env;
    }
    return env;
  }

  constructor(state: FunctionValue) {
    this.state = state;
    this.readState(state);
  }

  private readState(state: FunctionValue) {
    const prevObjPages = this.hasPrevState ? this.objectPages : undefined;
    const prevObjSize = this.objectSize;
    const prevEnvPages = this.hasPrevState ? this.environmentPages : undefined;
    const prevEnvSize = this.environmentSize;
    this.state = state;
    const objs = getFieldOf(state, FIELDS.objs);
    const envs = getFieldOf(state, FIELDS.envs);
    this.objectPages = getList(getFieldOf(objs, FIELDS.pages));
    this.environmentPages = getList(getFieldOf(envs, FIELDS.pages));
    this.baseObjectSize = this.objectSize = getNumber(getField(objs, FIELDS.size));
    this.baseEnvironmentSize = this.environmentSize = getNumber(getField(envs, FIELDS.size));
    this.envsHeld = getNumber(getField(state, FIELDS.envsHeld));
    this.isWritten = getFieldOf(state, FIELDS.written) === true;
    const mark = getFieldOf(state, FIELDS.writeMark);
    this.objectMark = getNumber(getField(mark, FIELDS.objects));
    this.environmentMark = getNumber(getField(mark, FIELDS.environments));
    this.realmId = getFieldOf(state, FIELDS.realmId);
    const mods = getFieldOf(state, FIELDS.modules);
    if (mods !== this.modulesFieldSeen) {
      this.modulesFieldSeen = mods;
      if (this.moduleEnvCache.length > 0) this.moduleEnvCache.fill(-1);
      if (this.namespaceCache.length > 0) this.namespaceCache.length = 0;
    }
    if (this.fields.size > 0) this.fields.clear();
    if (prevObjPages === undefined) {
      this.hasPrevState = true;
      if (this.objectEpoch === 0x7fffffff) {
        this.objectValidEpoch.fill(0);
        this.objectEpoch = 1;
      } else {
        this.objectEpoch++;
      }
      if (this.envEpoch === 0x7fffffff) {
        this.envValidEpoch.fill(0);
        this.envEpoch = 1;
      } else {
        this.envEpoch++;
      }
    } else {
      const objValid = this.objectValidEpoch;
      const objValidLen = objValid.length;
      const newObjPages = this.objectPages;
      const maxObjPages =
        newObjPages.length > prevObjPages.length ? newObjPages.length : prevObjPages.length;
      for (let p = 0; p < maxObjPages; p++) {
        if (newObjPages[p] !== prevObjPages[p]) {
          const start = (p << PAGE_BITS) + 1;
          if (start < objValidLen) {
            const end = start + PAGE_SIZE < objValidLen ? start + PAGE_SIZE : objValidLen;
            objValid.fill(0, start, end);
          }
        }
      }
      if (this.objectSize < prevObjSize && this.objectSize + 1 < objValidLen) {
        const end = prevObjSize + 1 < objValidLen ? prevObjSize + 1 : objValidLen;
        objValid.fill(0, this.objectSize + 1, end);
      }
      for (let i = 0; i < this.dirtyObjects.length; i++) {
        const id = this.dirtyObjects[i];
        if (id < objValidLen) objValid[id] = 0;
      }
      const envValid = this.envValidEpoch;
      const envValidLen = envValid.length;
      const newEnvPages = this.environmentPages;
      const maxEnvPages =
        newEnvPages.length > prevEnvPages!.length ? newEnvPages.length : prevEnvPages!.length;
      for (let p = 0; p < maxEnvPages; p++) {
        if (newEnvPages[p] !== prevEnvPages![p]) {
          const start = (p << PAGE_BITS) + 1;
          if (start < envValidLen) {
            const end = start + PAGE_SIZE < envValidLen ? start + PAGE_SIZE : envValidLen;
            envValid.fill(0, start, end);
          }
        }
      }
      if (this.environmentSize < prevEnvSize && this.environmentSize + 1 < envValidLen) {
        const end = prevEnvSize + 1 < envValidLen ? prevEnvSize + 1 : envValidLen;
        envValid.fill(0, this.environmentSize + 1, end);
      }
      for (let i = 0; i < this.dirtyEnvironments.length; i++) {
        const id = this.dirtyEnvironments[i];
        if (id < envValidLen) envValid[id] = 0;
      }
    }
    if (this.objectSize > this.objectReserved) this.reserveObjects();
    if (this.environmentSize > this.environmentReserved) this.reserveEnvironments();
  }

  private ensureObjectEpochCapacity(id: number) {
    if (id < this.objectValidEpoch.length && id < this.objectIsExotic.length) return;
    let nextLen = Math.max(256, this.objectValidEpoch.length, this.objectIsExotic.length);
    while (nextLen <= id) nextLen *= 2;
    const grown = new Int32Array(nextLen);
    grown.set(this.objectValidEpoch);
    this.objectValidEpoch = grown;
    const grownExotic = new Uint8Array(nextLen);
    grownExotic.set(this.objectIsExotic);
    this.objectIsExotic = grownExotic;
  }

  private ensureEnvEpochCapacity(id: number) {
    if (
      id < this.envValidEpoch.length &&
      id < this.envIsLexical.length &&
      id < this.envThisTag.length &&
      id < this.envLazyMode.length
    ) {
      return;
    }
    let nextLen = Math.max(
      256,
      this.envValidEpoch.length,
      this.envIsLexical.length,
      this.envThisTag.length,
      this.envLazyMode.length,
    );
    while (nextLen <= id) nextLen *= 2;
    const grown = new Int32Array(nextLen);
    grown.set(this.envValidEpoch);
    this.envValidEpoch = grown;
    const grownLex = new Uint8Array(nextLen);
    grownLex.set(this.envIsLexical);
    this.envIsLexical = grownLex;
    const grownThis = new Uint8Array(nextLen);
    grownThis.set(this.envThisTag);
    this.envThisTag = grownThis;
    const grownLazy = new Uint8Array(nextLen);
    grownLazy.set(this.envLazyMode);
    this.envLazyMode = grownLazy;
  }

  private getObjectColumns(): unknown[][] {
    return [
      this.refs,
      this.objectSource,
      this.objectPage,
      this.objectBase,
      this.objectClass,
      this.proto,
      this.ext,
      this.isRandomKeyed,
      this.slots,
      this.funcCallInfo,
      this.privs,
      this.propsTla,
      this.keysTla,
      this.namedBuckets,
      this.completeNamedProps,
      this.completeBucket0Props,
      this.sharedNamedBuckets,
      this.buckets,
      this.sharedBuckets,
      this.reads,
      this.namedPropCache,
      this.keys,
      this.isObjectDirty,
    ];
  }

  private getEnvironmentColumns(): unknown[][] {
    return [
      this.environmentSource,
      this.environmentPage,
      this.environmentBase,
      this.kind,
      this.outer,
      this.environmentNames,
      this.environmentShape,
      this.environmentValues,
      this.bindingsTla,
      this.bindings,
      this.sharedBindings,
      this.bindingReads,
      this.completeBindings,
      this.hasBindings,
      this.isEnvironmentDirty,
      this.isEnvironmentShared,
      this.envThisValue,
      this.envLazyThis,
      this.envLazyFunc,
    ];
  }

  private reserveObjects() {
    const size = this.objectSize;
    this.objectReserved = size;
    for (const column of this.getObjectColumns()) reserveIds(column, size);
    this.ensureObjectEpochCapacity(size);
  }

  private reserveEnvironments() {
    const size = this.environmentSize;
    this.environmentReserved = size;
    for (const column of this.getEnvironmentColumns()) reserveIds(column, size);
    this.ensureEnvEpochCapacity(size);
  }

  private checkObject(id: number) {
    if (this.objectValidEpoch[id] === this.objectEpoch) return;
    this.checkObjectSlow(id);
  }

  checkObjectSlow(id: number) {
    const page = (id - 1) >> PAGE_BITS;
    if (this.objectPageSeen[page] !== this.objectPages[page]) this.seeObjectPage(page);
    const checked = this.objectChecked[page];
    const slot = (id - 1) & (PAGE_SIZE - 1);
    if (checked !== undefined && ((checked[slot >> 5] >>> (slot & 31)) & 1) === 0) {
      checked[slot >> 5] |= 1 << (slot & 31);
      this.validateObject(id, this.objectPages[page], slot);
    }
    if (this.objectClass[id] === undefined) this.fault(id);
    if (id >= this.objectValidEpoch.length) this.ensureObjectEpochCapacity(id);
    this.objectValidEpoch[id] = this.objectEpoch;
  }

  private seeObjectPage(page: number) {
    this.objectPageSeen[page] = this.objectPages[page];
    const checked = this.objectChecked[page];
    if (checked === undefined) this.objectChecked[page] = new Int32Array(PAGE_SIZE / 32);
    else checked.fill(0);
  }

  private validateObject(id: number, current: Value | undefined, slot: number) {
    if (this.objectClass[id] === undefined || this.isObjectDirty[id] === true) return;
    if (id > this.objectSize || current === undefined || slot >= getPageLength(current)) {
      this.objectClass[id] = undefined;
      this.objectPage[id] = undefined;
      return;
    }
    if (isCanonicalPage(current)) {
      const rec = current.records[slot];
      if (rec !== undefined) {
        if (rec === this.objectSource[id]) return;
        this.objectClass[id] = undefined;
        this.objectPage[id] = undefined;
        return;
      }
      const loc = current.locations[slot];
      if (loc === undefined) {
        if (current.sources[slot] === this.objectSource[id]) return;
        this.objectClass[id] = undefined;
        this.objectPage[id] = undefined;
        return;
      }
      if (!isWrittenSlot(current, slot)) {
        const prevPage = this.objectPage[id];
        if (
          prevPage !== undefined &&
          !isWrittenSlot(prevPage, slot) &&
          current.sources[slot] === prevPage.sources[slot] &&
          areSameSlotEdges(current.edges, prevPage.edges, slot) &&
          areSameLocations(loc, prevPage.locations[slot])
        ) {
          this.objectPage[id] = current;
          return;
        }
      }
      if (current.sources[slot] !== this.objectSource[id]) {
        this.objectClass[id] = undefined;
        this.objectPage[id] = undefined;
        return;
      }
    }
    if (getRecordAt(current, slot) !== this.objectSource[id]) {
      this.objectClass[id] = undefined;
      this.objectPage[id] = undefined;
    }
  }

  private checkEnvironment(id: number) {
    if (this.envValidEpoch[id] === this.envEpoch) return;
    this.checkEnvironmentSlow(id);
  }

  private checkEnvironmentSlow(id: number) {
    const page = (id - 1) >> PAGE_BITS;
    if (this.environmentPageSeen[page] !== this.environmentPages[page]) {
      this.seeEnvironmentPage(page);
    }
    const checked = this.environmentChecked[page];
    const slot = (id - 1) & (PAGE_SIZE - 1);
    if (checked !== undefined && ((checked[slot >> 5] >>> (slot & 31)) & 1) === 0) {
      checked[slot >> 5] |= 1 << (slot & 31);
      this.validateEnvironment(id, this.environmentPages[page], slot);
    }
    if (this.kind[id] === undefined) this.faultEnvironment(id);
    if (id >= this.envValidEpoch.length) this.ensureEnvEpochCapacity(id);
    this.envValidEpoch[id] = this.envEpoch;
  }

  private seeEnvironmentPage(page: number) {
    this.environmentPageSeen[page] = this.environmentPages[page];
    const checked = this.environmentChecked[page];
    if (checked === undefined) this.environmentChecked[page] = new Int32Array(PAGE_SIZE / 32);
    else checked.fill(0);
  }

  private validateEnvironment(id: number, current: Value | undefined, slot: number) {
    if (this.kind[id] === undefined || this.isEnvironmentDirty[id] === true) return;
    if (id > this.environmentSize || current === undefined || slot >= getPageLength(current)) {
      this.kind[id] = undefined;
      this.environmentPage[id] = undefined;
      return;
    }
    if (isCanonicalPage(current)) {
      const rec = current.records[slot];
      if (rec !== undefined) {
        if (rec === this.environmentSource[id]) return;
        this.kind[id] = undefined;
        this.environmentPage[id] = undefined;
        return;
      }
      const loc = current.locations[slot];
      if (loc === undefined) {
        if (current.sources[slot] === this.environmentSource[id]) return;
        this.kind[id] = undefined;
        this.environmentPage[id] = undefined;
        return;
      }
      if (!isWrittenSlot(current, slot)) {
        const prevPage = this.environmentPage[id];
        if (
          prevPage !== undefined &&
          !isWrittenSlot(prevPage, slot) &&
          current.sources[slot] === prevPage.sources[slot] &&
          areSameSlotEdges(current.edges, prevPage.edges, slot) &&
          areSameLocations(loc, prevPage.locations[slot])
        ) {
          this.environmentPage[id] = current;
          return;
        }
      }
      if (current.sources[slot] !== this.environmentSource[id]) {
        this.kind[id] = undefined;
        this.environmentPage[id] = undefined;
        return;
      }
    }
    if (getRecordAt(current, slot) !== this.environmentSource[id]) {
      this.kind[id] = undefined;
      this.environmentPage[id] = undefined;
    }
  }

  getRef(id: number) {
    this.refs[id] ??= new NObj(id);
    return this.refs[id];
  }

  makeRefTla(ref: NObj) {
    const made = registers.constants.makeObjectRef(["object", ref.id]);
    ref.tla = made;
    this.madeRefs.push(ref);
    return made;
  }

  getSymbol(id: number) {
    const symbols = registers.constants.symbols;
    symbols[id] ??= new NSym(id, registers.constants.makeObjectRef(["symbol", id]));
    return symbols[id];
  }

  getField(field: Field): Value {
    if (field.slots === FIELDS.realmId.slots) return this.realmId;
    return this.fields.get(field.name) ?? getFieldOf(this.state, field);
  }

  setField(name: string, value: Value) {
    this.fields.set(name, value);
    if (name === "modules" && value !== this.modulesFieldSeen) {
      this.modulesFieldSeen = value;
      if (this.moduleEnvCache.length > 0) this.moduleEnvCache.fill(-1);
      if (this.namespaceCache.length > 0) this.namespaceCache.length = 0;
    }
  }

  getFrame(): NativeValue[] {
    if (this.frame === undefined) {
      const tla = getFieldOf(this.state, FIELDS.frame);
      this.frame = getList(tla).map(fromTla);
      this.frameTla = tla;
    }
    return this.frame;
  }

  getCallers(): NFrame | Value {
    if (!this.isCallersRead) {
      this.callers = getFieldOf(this.state, FIELDS.callers);
      this.isCallersRead = true;
    }
    return this.callers;
  }

  getCallersTla() {
    return getFrameTla(this.getCallers());
  }

  setCallers(callers: NFrame | Value) {
    this.callers = callers;
    this.isCallersRead = true;
  }

  private fault(id: number) {
    if (id < 1 || id > this.objectSize)
      throw new TlaStepEngineFallback("an object beyond the heap");
    const page = this.objectPages[(id - 1) >> PAGE_BITS];
    const slot = (id - 1) & (PAGE_SIZE - 1);
    const record = getRecordAt(page, slot);
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    this.decodeObject(id, record);
    if (
      isCanonicalPage(page) &&
      !isWrittenSlot(page, slot) &&
      !(record instanceof ObjectRow && record.heap === this)
    ) {
      this.objectPage[id] = page;
    }
  }

  private commonObjShape = -1;
  private commonObjClassSlot = -1;
  private commonObjProtoSlot = -1;
  private commonObjExtSlot = -1;
  private commonObjSlotsSlot = -1;
  private commonObjPrivsSlot = -1;
  private commonObjPropsSlot = -1;
  private commonObjKeysSlot = -1;

  decodeObject(id: number, record: FunctionValue) {
    if (record instanceof ObjectRow && record.heap === this) {
      this.adoptObject(id, record);
      return;
    }
    this.objectSource[id] = record;
    this.objectPage[id] = undefined;
    this.objectBase[id] = record;
    const shape = record.shape;
    let cls: string;
    if (shape > 0 && shape === this.commonObjShape) {
      const range = record.range;
      cls = range[this.commonObjClassSlot] as string;
      this.objectClass[id] = cls;
      if (id >= this.objectIsExotic.length) this.ensureObjectEpochCapacity(id);
      this.objectIsExotic[id] = isExoticObjectClass(cls);
      this.proto[id] = fromTla(range[this.commonObjProtoSlot]);
      this.ext[id] = range[this.commonObjExtSlot] === true;
      this.isRandomKeyed[id] = false;
      this.slots[id] = range[this.commonObjSlotsSlot];
      this.funcCallInfo[id] = undefined;
      this.privs[id] = range[this.commonObjPrivsSlot];
      const propsTla = range[this.commonObjPropsSlot];
      this.propsTla[id] = propsTla;
      this.keysTla[id] = range[this.commonObjKeysSlot];
      let completeProps: Map<HeapKey, NDesc> | undefined;
      let completeBucket0: Map<HeapKey, NDesc> | undefined;
      let propCache: Map<NKey, NDesc | null> | undefined;
      if (typeof propsTla === "object" && propsTla.kind === "Function") {
        const pd = propsTla.domain;
        const pLen = pd.length;
        if (pLen === 0) {
          completeProps = EMPTY_COMPLETE_PROPS;
          completeBucket0 = EMPTY_COMPLETE_PROPS;
        } else if (pd[0] === NAMED) {
          const namedProps = propsTla.range[0];
          if (typeof namedProps === "object" && namedProps.kind === "Function") {
            completeProps = this.immutableCompletePropsCache.get(namedProps);
            if (completeProps === undefined) {
              propCache = this.immutablePropsCache.get(namedProps);
            }
          }
          if (pLen > 1 && pd[1] === 0) {
            const b0Props = propsTla.range[1];
            if (typeof b0Props === "object" && b0Props.kind === "Function") {
              completeBucket0 = this.immutableCompletePropsCache.get(b0Props);
            }
          } else {
            completeBucket0 = EMPTY_COMPLETE_PROPS;
          }
        } else {
          completeProps = EMPTY_COMPLETE_PROPS;
          if (pd[0] === 0) {
            const b0Props = propsTla.range[0];
            if (typeof b0Props === "object" && b0Props.kind === "Function") {
              completeBucket0 = this.immutableCompletePropsCache.get(b0Props);
            }
          } else {
            completeBucket0 = EMPTY_COMPLETE_PROPS;
          }
        }
      }
      this.namedBuckets[id] = undefined;
      this.completeNamedProps[id] = completeProps;
      this.completeBucket0Props[id] = completeBucket0;
      this.sharedNamedBuckets[id] = undefined;
      this.buckets[id] = undefined;
      this.sharedBuckets[id] = undefined;
      this.reads[id] = undefined;
      this.namedPropCache[id] = propCache;
      this.keys[id] = undefined;
      return;
    }
    if (shape > 0 && this.commonObjShape === -1 && FIELDS.randomKeys.slots[shape] === -1) {
      const cs = FIELDS.class.slots[shape];
      const ps = FIELDS.proto.slots[shape];
      const es = FIELDS.ext.slots[shape];
      const ss = FIELDS.slots.slots[shape];
      const prs = FIELDS.privs.slots[shape];
      const pps = FIELDS.props.slots[shape];
      const ks = FIELDS.keys.slots[shape];
      if (
        cs !== -1 &&
        ps !== -1 &&
        es !== -1 &&
        ss !== -1 &&
        prs !== -1 &&
        pps !== -1 &&
        ks !== -1
      ) {
        this.commonObjShape = shape;
        this.commonObjClassSlot = cs;
        this.commonObjProtoSlot = ps;
        this.commonObjExtSlot = es;
        this.commonObjSlotsSlot = ss;
        this.commonObjPrivsSlot = prs;
        this.commonObjPropsSlot = pps;
        this.commonObjKeysSlot = ks;
      }
    }
    cls = getString(getFieldOf(record, FIELDS.class));
    this.objectClass[id] = cls;
    if (id >= this.objectIsExotic.length) this.ensureObjectEpochCapacity(id);
    this.objectIsExotic[id] = isExoticObjectClass(cls);
    this.proto[id] = fromTla(getFieldOf(record, FIELDS.proto));
    this.ext[id] = getFieldOf(record, FIELDS.ext) === true;
    this.isRandomKeyed[id] = getField(record, FIELDS.randomKeys) !== undefined;
    this.slots[id] = getFieldOf(record, FIELDS.slots);
    this.funcCallInfo[id] = undefined;
    this.privs[id] = getFieldOf(record, FIELDS.privs);
    this.propsTla[id] = getFieldOf(record, FIELDS.props);
    this.keysTla[id] = getFieldOf(record, FIELDS.keys);

    this.namedBuckets[id] = undefined;
    this.completeNamedProps[id] = undefined;
    this.completeBucket0Props[id] = undefined;
    this.sharedNamedBuckets[id] = undefined;
    this.buckets[id] = undefined;
    this.sharedBuckets[id] = undefined;
    this.reads[id] = undefined;
    this.namedPropCache[id] = undefined;
    this.keys[id] = undefined;
  }

  private adoptObject(id: number, row: ObjectRow) {
    this.objectSource[id] = row;
    this.objectPage[id] = undefined;
    this.objectBase[id] = row.base;
    this.objectClass[id] = row.objectClass;
    if (id >= this.objectIsExotic.length) this.ensureObjectEpochCapacity(id);
    this.objectIsExotic[id] = isExoticObjectClass(row.objectClass);
    this.proto[id] = row.proto;
    this.ext[id] = row.ext;
    this.isRandomKeyed[id] = row.isRandomKeyed;
    this.slots[id] = row.slots;
    this.funcCallInfo[id] = undefined;
    this.privs[id] = row.privs;
    this.propsTla[id] = row.propsTla;
    this.keysTla[id] = row.keysTla;
    this.namedBuckets[id] = row.namedBucket;
    this.completeNamedProps[id] = undefined;
    this.completeBucket0Props[id] = undefined;
    this.sharedNamedBuckets[id] = row.namedBucket;
    this.buckets[id] = row.buckets;
    this.reads[id] = row.reads;
    this.namedPropCache[id] = undefined;
    this.keys[id] = row.keys;
    this.sharedBuckets[id] = row.buckets;
  }

  hasUnhandledRejection() {
    for (let index = 0; index < this.dirtyObjects.length; index++) {
      const id = this.dirtyObjects[index];
      if (this.objectClass[id] === "promise" && isRejection(this.getStoredSlots(id))) return true;
    }
    for (let first = 0; first < this.baseObjectSize; first += PAGE_SIZE) {
      const source = this.objectPages[first >> PAGE_BITS];
      const end = Math.min(PAGE_SIZE, this.baseObjectSize - first);
      const isCanonical = isCanonicalPage(source);
      const isRejectionFree =
        isCanonical && !source.hasRejection && source.writtenSlots === undefined;
      if (isRejectionFree && STEP_ENGINE_MODE !== "differential") continue;
      for (let word = 0; word << 5 < end; word++) {
        const bits =
          isCanonical && !isRejectionFree
            ? source.edges[REJECTION_BITS + word] | (source.writtenSlots?.[word] ?? 0)
            : -1;
        if (bits === 0) continue;
        for (let slot = word << 5; slot < end && slot < (word + 1) << 5; slot++) {
          if (
            ((bits >>> (slot & 31)) & 1) === 1 &&
            this.isObjectDirty[first + slot + 1] !== true &&
            isRejectedPromise(getRecordAt(source, slot))
          ) {
            if (isRejectionFree) {
              throw new TlaStepEngineDifferenceError(
                "The step engine skips a rejection on a page whose rejection bits are clear",
              );
            }
            return true;
          }
        }
      }
    }
    return false;
  }

  private syncIntrinsics() {
    const realm = this.getField(FIELDS.realm);
    if (realm !== this.intrinsicRealm) {
      this.intrinsicRealm = realm;
      if (hasEnumerableDomain(realm)) {
        const intrinsics = toFiniteFunction(realm);
        const map = new Map<string, number>();
        for (let index = 0; index < intrinsics.domain.length; index++) {
          const key = intrinsics.domain[index];
          const value = intrinsics.range[index];
          if (typeof key === "string" && typeof value === "number") map.set(key, value);
        }
        this.intrinsicIds = map;
        this.arrayProtoId = map.get("ArrayPrototype") ?? -1;
        this.objectProtoId = map.get("ObjectPrototype") ?? -1;
      } else {
        this.intrinsicIds = undefined;
        this.arrayProtoId = -1;
        this.objectProtoId = -1;
      }
    }
  }

  getArrayPrototypeId(): number {
    if (this.getField(FIELDS.realm) !== this.intrinsicRealm) this.syncIntrinsics();
    return this.arrayProtoId;
  }

  getObjectPrototypeId(): number {
    if (this.getField(FIELDS.realm) !== this.intrinsicRealm) this.syncIntrinsics();
    return this.objectProtoId;
  }

  getIntrinsic(name: string): NObj {
    if (this.getField(FIELDS.realm) !== this.intrinsicRealm) this.syncIntrinsics();
    const id = this.intrinsicIds?.get(name);
    if (id === undefined) throw new TlaStepEngineFallback(`an unknown intrinsic ${name}`);
    return this.getRef(id);
  }

  getObjectRecord(id: number): Value {
    this.checkObject(id);
    return this.objectSource[id] ?? this.makeObject(id);
  }

  setObjectRecord(id: number, record: Value) {
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    this.checkObject(id);
    this.decodeObject(id, record);
    this.writeObject(id);
  }

  getClass(id: number): string {
    this.checkObject(id);
    return this.objectClass[id]!;
  }

  getProto(id: number): NativeValue {
    this.checkObject(id);
    return this.proto[id];
  }

  getSlots(id: number): Value {
    return getSlotsTla(this.getStoredSlots(id));
  }

  getStoredSlots(id: number): Value {
    this.checkObject(id);
    const slots = this.slots[id];
    if (isTlaValue(slots)) return slots;
    const snapshot = slots.toTla();
    this.slots[id] = snapshot;
    return snapshot;
  }

  getBufferSlots(id: number) {
    this.checkObject(id);
    const slots = this.slots[id];
    return isTlaValue(slots) || slots instanceof NBuffer ? slots : this.getStoredSlots(id);
  }

  getCollection(id: number, field: Field) {
    this.checkObject(id);
    const slots = this.slots[id];
    if (slots instanceof NCollection) return slots;
    if (!isTlaValue(slots)) return undefined;
    const collection = NCollection.read(slots, field);
    if (collection !== undefined) this.slots[id] = collection;
    return collection;
  }

  isExtensible(id: number) {
    this.checkObject(id);
    return this.ext[id];
  }

  resolvedObj: NObj | undefined = undefined;
  resolvedObjClass = "";

  getOwn(id: number, key: NKey): NDesc | undefined {
    if (this.objectValidEpoch[id] !== this.objectEpoch) this.checkObjectSlow(id);
    return this.getOwnUnchecked(id, key);
  }

  getOwnUnchecked(id: number, key: NKey): NDesc | undefined {
    let bucket: number;
    let written: NamedBucket | undefined;
    if (typeof key === "string") {
      const first = key.charCodeAt(0);
      if (first < 48 || first > 57) {
        written = this.namedBuckets[id] ?? this.completeNamedProps[id];
        if (written !== undefined) {
          const descriptor = written.get(key);
          if (descriptor === undefined && this.isRandomKeyed[id]) {
            this.checkRandomKeys(id, key, NAMED);
          }
          return descriptor;
        }
        const namedCache = this.namedPropCache[id];
        if (namedCache !== undefined) {
          if (namedCache === EMPTY_PROP_CACHE) {
            if (this.isRandomKeyed[id]) this.checkRandomKeys(id, key, NAMED);
            return undefined;
          }
          const cached = namedCache.get(key);
          if (cached !== undefined) {
            if (cached === null && this.isRandomKeyed[id]) {
              this.checkRandomKeys(id, key, NAMED);
            }
            return cached ?? undefined;
          }
        }
        bucket = NAMED;
      } else {
        const keyLen = key.length;
        if (
          keyLen === 1 ||
          (keyLen === 2 && first > 48 && key.charCodeAt(1) >= 48 && key.charCodeAt(1) <= 57)
        ) {
          bucket = 0;
          written = this.buckets[id]?.get(0) ?? this.completeBucket0Props[id];
          if (written !== undefined) {
            return written.size === 0 ? undefined : written.get(key);
          }
        } else {
          bucket = getBucket(key);
          written =
            bucket === NAMED
              ? (this.namedBuckets[id] ?? this.completeNamedProps[id])
              : bucket === 0
                ? (this.buckets[id]?.get(0) ?? this.completeBucket0Props[id])
                : this.buckets[id]?.get(bucket);
          if (written !== undefined) {
            const descriptor = written.get(key);
            if (descriptor === undefined && this.isRandomKeyed[id]) {
              this.checkRandomKeys(id, key, bucket);
            }
            return descriptor;
          }
        }
      }
    } else {
      written = this.namedBuckets[id] ?? this.completeNamedProps[id];
      if (written !== undefined) {
        const descriptor = written.get(key);
        if (descriptor === undefined && this.isRandomKeyed[id]) {
          this.checkRandomKeys(id, key, NAMED);
        }
        return descriptor;
      }
      const namedCache = this.namedPropCache[id];
      if (namedCache !== undefined) {
        if (namedCache === EMPTY_PROP_CACHE) {
          if (this.isRandomKeyed[id]) this.checkRandomKeys(id, key, NAMED);
          return undefined;
        }
        const cached = namedCache.get(key);
        if (cached !== undefined) {
          if (cached === null && this.isRandomKeyed[id]) {
            this.checkRandomKeys(id, key, NAMED);
          }
          return cached ?? undefined;
        }
      }
      bucket = NAMED;
    }
    let reads: Map<NKey, NDesc | null> | undefined;
    if (bucket !== NAMED) {
      reads = this.reads[id];
      const read = reads?.get(key);
      if (read !== undefined) return read ?? undefined;
    }
    const propsTla = this.propsTla[id];
    let props: Value | undefined;
    if (bucket === NAMED && typeof propsTla === "object" && propsTla.kind === "Function") {
      const domain = propsTla.domain;
      props = domain.length > 0 && domain[0] === NAMED ? propsTla.range[0] : undefined;
    } else {
      props = lookup(propsTla, bucket);
    }
    if (props === undefined) {
      if (bucket === NAMED) {
        this.completeNamedProps[id] = EMPTY_COMPLETE_PROPS;
        this.namedPropCache[id] = EMPTY_PROP_CACHE;
        if (this.isRandomKeyed[id]) this.checkRandomKeys(id, key, NAMED);
      } else if (bucket === 0) {
        this.completeBucket0Props[id] = EMPTY_COMPLETE_PROPS;
      }
      return undefined;
    }
    const propsFn = typeof props === "object" && props.kind === "Function" ? props : undefined;
    let propCache: Map<NKey, NDesc | null> | undefined;
    if (propsFn !== undefined) {
      if ((bucket === NAMED || bucket === 0) && !this.isRandomKeyed[id]) {
        const existingComplete = this.immutableCompletePropsCache.get(propsFn);
        if (existingComplete !== undefined) {
          if (bucket === NAMED) this.completeNamedProps[id] = existingComplete;
          else this.completeBucket0Props[id] = existingComplete;
          return existingComplete.get(key);
        }
      }
      propCache = this.immutablePropsCache.get(propsFn);
      if (
        (bucket === NAMED || bucket === 0) &&
        !this.isRandomKeyed[id] &&
        (propsFn.domain.length <= 6 ||
          (bucket === 0 && propsFn.domain.length <= 64) ||
          (propsFn.domain.length <= 64 && propCache !== undefined && propCache.size >= 4) ||
          (propsFn.domain.length <= 256 && propCache !== undefined && propCache.size >= 8))
      ) {
        const complete = new Map<HeapKey, NDesc>();
        const d = propsFn.domain;
        const r = propsFn.range;
        for (let i = 0; i < d.length; i++) {
          complete.set(this.getOwnedHeapKey(d[i]), descriptorFromTla(r[i]));
        }
        this.immutableCompletePropsCache.set(propsFn, complete);
        if (bucket === NAMED) this.completeNamedProps[id] = complete;
        else this.completeBucket0Props[id] = complete;
        return complete.get(key);
      }
      if (propCache !== undefined) {
        if (bucket === NAMED) this.namedPropCache[id] = propCache;
        const cached = propCache.get(key);
        if (cached !== undefined) {
          if (cached === null && this.isRandomKeyed[id]) this.checkRandomKeys(id, key, bucket);
          if (bucket !== NAMED) {
            if (reads === undefined) {
              reads = new Map();
              this.reads[id] = reads;
            }
            reads.set(key, cached);
          }
          return cached ?? undefined;
        }
      }
    }
    if (bucket !== NAMED && reads === undefined) {
      reads = new Map();
      this.reads[id] = reads;
    }
    let found: Value | undefined;
    const domainIdx =
      propsFn !== undefined && propsFn.domain.length >= 16
        ? getDomainKeyIndex(propsFn.domain)
        : null;
    if (domainIdx !== null && propsFn !== undefined) {
      const lookupKey = typeof key === "string" ? key : key.id;
      const pos = domainIdx.get(lookupKey);
      found = pos === undefined ? undefined : propsFn.range[pos];
    } else {
      const constants = registers.constants;
      const position =
        typeof key === "string"
          ? findUnitsPosition(
              props,
              key,
              constants.makeTyped.shape,
              constants.typedSlotType,
              constants.typedSlotValue,
            )
          : Number.NaN;
      found = Number.isNaN(position)
        ? lookup(props, keyToTla(key))
        : position === -1
          ? undefined
          : propsFn !== undefined
            ? propsFn.range[position]
            : getFunction(props).range[position];
    }
    const descriptor = found === undefined ? undefined : descriptorFromTla(found);
    if (descriptor === undefined && this.isRandomKeyed[id]) this.checkRandomKeys(id, key, bucket);
    const stored = descriptor ?? null;
    if (reads !== undefined) reads.set(key, stored);
    if (propsFn !== undefined) {
      if (propCache === undefined) {
        propCache = new Map();
        this.immutablePropsCache.set(propsFn, propCache);
      }
      if (bucket === NAMED) this.namedPropCache[id] = propCache;
      propCache.set(key, stored);
    }
    return descriptor;
  }

  private getOwnNamedMiss(id: number, key: NKey): NDesc | undefined {
    const propsTla = this.propsTla[id];
    let props: Value | undefined;
    if (typeof propsTla === "object" && propsTla.kind === "Function") {
      const domain = propsTla.domain;
      props = domain.length > 0 && domain[0] === NAMED ? propsTla.range[0] : undefined;
    } else {
      props = lookup(propsTla, NAMED);
    }
    if (props === undefined) {
      this.completeNamedProps[id] = EMPTY_COMPLETE_PROPS;
      this.namedPropCache[id] = EMPTY_PROP_CACHE;
      if (this.isRandomKeyed[id]) this.checkRandomKeys(id, key, NAMED);
      return undefined;
    }
    const propsFn = typeof props === "object" && props.kind === "Function" ? props : undefined;
    let propCache: Map<NKey, NDesc | null> | undefined;
    if (propsFn !== undefined) {
      if (!this.isRandomKeyed[id]) {
        const existingComplete = this.immutableCompletePropsCache.get(propsFn);
        if (existingComplete !== undefined) {
          this.completeNamedProps[id] = existingComplete;
          return existingComplete.get(key);
        }
      }
      propCache = this.immutablePropsCache.get(propsFn);
      if (
        !this.isRandomKeyed[id] &&
        (propsFn.domain.length <= 6 ||
          (propsFn.domain.length <= 64 && propCache !== undefined && propCache.size >= 4) ||
          (propsFn.domain.length <= 256 && propCache !== undefined && propCache.size >= 8))
      ) {
        const complete = new Map<HeapKey, NDesc>();
        const d = propsFn.domain;
        const r = propsFn.range;
        for (let i = 0; i < d.length; i++) {
          complete.set(this.getOwnedHeapKey(d[i]), descriptorFromTla(r[i]));
        }
        this.immutableCompletePropsCache.set(propsFn, complete);
        this.completeNamedProps[id] = complete;
        return complete.get(key);
      }
      if (propCache !== undefined) {
        this.namedPropCache[id] = propCache;
        const cached = propCache.get(key);
        if (cached !== undefined) {
          if (cached === null && this.isRandomKeyed[id]) this.checkRandomKeys(id, key, NAMED);
          return cached ?? undefined;
        }
      }
    }
    let found: Value | undefined;
    const domainIdx =
      propsFn !== undefined && propsFn.domain.length >= 16
        ? getDomainKeyIndex(propsFn.domain)
        : null;
    if (domainIdx !== null && propsFn !== undefined) {
      const lookupKey = typeof key === "string" ? key : key.id;
      const pos = domainIdx.get(lookupKey);
      found = pos === undefined ? undefined : propsFn.range[pos];
    } else {
      const constants = registers.constants;
      const position =
        typeof key === "string"
          ? findUnitsPosition(
              props,
              key,
              constants.makeTyped.shape,
              constants.typedSlotType,
              constants.typedSlotValue,
            )
          : Number.NaN;
      found = Number.isNaN(position)
        ? lookup(props, keyToTla(key))
        : position === -1
          ? undefined
          : propsFn !== undefined
            ? propsFn.range[position]
            : getFunction(props).range[position];
    }
    const descriptor = found === undefined ? undefined : descriptorFromTla(found);
    if (descriptor === undefined && this.isRandomKeyed[id]) this.checkRandomKeys(id, key, NAMED);
    if (propsFn !== undefined) {
      if (propCache === undefined) {
        propCache = new Map();
        this.immutablePropsCache.set(propsFn, propCache);
      }
      this.namedPropCache[id] = propCache;
      propCache.set(key, descriptor ?? null);
    }
    return descriptor;
  }

  findOrdinaryProperty(start: NObj, key: NKey): NDesc | undefined {
    const c0 = typeof key === "string" ? key.charCodeAt(0) : -1;
    const isNamed = !(c0 >= 48 && c0 <= 57);
    let current: NObj = start;
    if (isNamed) {
      const id0 = start.id;
      if (this.objectValidEpoch[id0] === this.objectEpoch && this.objectIsExotic[id0] === 0) {
        const w0 = this.namedBuckets[id0] ?? this.completeNamedProps[id0];
        if (w0 !== undefined) {
          if (w0.size !== 0) {
            const d0 = w0.get(key);
            if (d0 !== undefined) return d0;
          }
          if (!this.isRandomKeyed[id0]) {
            const p0 = this.proto[id0];
            if (!(p0 instanceof NObj)) {
              if (this.resolvedObj !== undefined) this.resolvedObj = undefined;
              return undefined;
            }
            current = p0;
          }
        } else {
          const nc0 = this.namedPropCache[id0];
          if (nc0 !== undefined) {
            if (nc0 === EMPTY_PROP_CACHE) {
              if (!this.isRandomKeyed[id0]) {
                const p0 = this.proto[id0];
                if (!(p0 instanceof NObj)) {
                  if (this.resolvedObj !== undefined) this.resolvedObj = undefined;
                  return undefined;
                }
                current = p0;
              }
            } else {
              const cached0 = nc0.get(key);
              if (cached0 !== undefined) {
                if (cached0 !== null) return cached0;
                if (!this.isRandomKeyed[id0]) {
                  const p0 = this.proto[id0];
                  if (!(p0 instanceof NObj)) {
                    if (this.resolvedObj !== undefined) this.resolvedObj = undefined;
                    return undefined;
                  }
                  current = p0;
                }
              }
            }
          }
        }
      }
    }
    const isBucket0 =
      !isNamed &&
      typeof key === "string" &&
      (key.length === 1 ||
        (key.length === 2 && c0 > 48 && key.charCodeAt(1) >= 48 && key.charCodeAt(1) <= 57));
    const classes = this.objectClass;
    const protos = this.proto;
    const namedBuckets = this.namedBuckets;
    const completeNamedProps = this.completeNamedProps;
    const bucketsArr = this.buckets;
    const completeBucket0Props = this.completeBucket0Props;
    const namedPropCache = this.namedPropCache;
    const isRandomKeyed = this.isRandomKeyed;
    const epoch = this.objectEpoch;
    let validEpoch = this.objectValidEpoch;
    let exotic = this.objectIsExotic;
    for (;;) {
      const id = current.id;
      if (validEpoch[id] !== epoch) {
        this.checkObjectSlow(id);
        validEpoch = this.objectValidEpoch;
        exotic = this.objectIsExotic;
      }
      if (exotic[id] !== 0) {
        this.resolvedObj = current;
        this.resolvedObjClass = classes[id]!;
        return undefined;
      }
      if (isNamed) {
        const written = namedBuckets[id] ?? completeNamedProps[id];
        if (written !== undefined) {
          if (written.size !== 0) {
            const descriptor = written.get(key);
            if (descriptor !== undefined) return descriptor;
          }
          if (isRandomKeyed[id]) this.checkRandomKeys(id, key, NAMED);
        } else {
          const namedCache = namedPropCache[id];
          if (namedCache !== undefined) {
            if (namedCache === EMPTY_PROP_CACHE) {
              if (isRandomKeyed[id]) this.checkRandomKeys(id, key, NAMED);
            } else {
              const cached = namedCache.get(key);
              if (cached !== undefined) {
                if (cached !== null) return cached;
                if (isRandomKeyed[id]) this.checkRandomKeys(id, key, NAMED);
              } else {
                const descriptor = this.getOwnNamedMiss(id, key);
                if (descriptor !== undefined) return descriptor;
              }
            }
          } else {
            const descriptor = this.getOwnNamedMiss(id, key);
            if (descriptor !== undefined) return descriptor;
          }
        }
      } else if (isBucket0) {
        const written = bucketsArr[id]?.get(0) ?? completeBucket0Props[id];
        if (written !== undefined) {
          if (written.size !== 0) {
            const descriptor = written.get(key);
            if (descriptor !== undefined) return descriptor;
          }
        } else {
          const descriptor = this.getOwnUnchecked(id, key);
          if (descriptor !== undefined) return descriptor;
        }
      } else {
        const descriptor = this.getOwnUnchecked(id, key);
        if (descriptor !== undefined) return descriptor;
      }
      const proto = protos[id];
      if (!(proto instanceof NObj)) {
        if (this.resolvedObj !== undefined) this.resolvedObj = undefined;
        return undefined;
      }
      current = proto;
    }
  }

  private checkRandomKeys(id: number, key: NKey, bucket: number) {
    if (typeof key !== "string" || bucket !== NAMED) return;
    const keys = this.readKeys(id);
    for (let index = 0; index < keys.length; index++) {
      const own = keys[index];
      if (own instanceof NRandomKey && !isDistinctFromRandom(own.value, key)) {
        throw new TlaStepEngineFallback("a key that may equal one made from Math.random");
      }
    }
  }

  private getCanonicalRandomKey(value: Value): NRandomKey {
    const pool = this.randomKeyPool;
    for (let index = 0; index < pool.length; index++) {
      if (valuesEqual(pool[index].value, value)) return pool[index];
    }
    const created = new NRandomKey(value);
    pool.push(created);
    return created;
  }

  private getOwnedHeapKey(value: Value): HeapKey {
    if (typeof value === "object" && value.kind === "Function") {
      if ((value.flags & VALUE_TEXT_UNITS) !== 0) return (value as TextUnits).text;
      const constants = registers.constants;
      const shape = value.shape;
      if (shape === constants.makeTyped.shape) {
        const range = value.range;
        if (range[constants.typedSlotType] === "string") {
          const inner = range[constants.typedSlotValue];
          if (
            typeof inner === "object" &&
            inner.kind === "Function" &&
            (inner.flags & VALUE_TEXT_UNITS) !== 0
          ) {
            return (inner as TextUnits).text;
          }
          const text = unitsToString(inner);
          const keys = constants.keys;
          if (!keys.has(text)) keys.set(text, value);
          return text;
        }
      } else if (shape === constants.makeObjectRef.shape) {
        const range = value.range;
        if (range[constants.refSlotType] === "symbol") {
          const id = range[constants.refSlotId];
          return this.getSymbol(typeof id === "number" ? id : getNumber(id));
        }
      } else if (getField(value, FIELDS.host) !== undefined) {
        return this.getCanonicalRandomKey(value);
      }
    }
    return keyFromTla(value);
  }

  getOwnRandom(id: number, key: Value): NDesc | undefined | null {
    this.checkObject(id);
    const written = this.namedBuckets[id];
    if (written !== undefined) {
      const canonical = this.getCanonicalRandomKey(key);
      const descriptor = written.get(canonical);
      if (descriptor !== undefined) return descriptor;
      for (const own of written.keys()) {
        if (typeof own === "string") {
          if (!isRandomDistinct(key, own)) return null;
        } else if (own instanceof NRandomKey) {
          if (!isRandomDistinct(key, own.value)) return null;
        }
      }
      return undefined;
    }
    const props = lookup(this.propsTla[id], NAMED);
    if (props === undefined) {
      this.namedPropCache[id] = EMPTY_PROP_CACHE;
      return undefined;
    }
    const found = lookup(props, key);
    if (found !== undefined) return descriptorFromTla(found);
    const keys = this.readKeys(id);
    for (let index = 0; index < keys.length; index++) {
      const own = keys[index];
      if (typeof own === "string") {
        if (!isRandomDistinct(key, own)) return null;
      } else if (own instanceof NRandomKey) {
        if (!isRandomDistinct(key, own.value)) return null;
      }
    }
    return undefined;
  }

  putOwnRandom(id: number, key: Value, descriptor: NDesc): boolean {
    this.checkObject(id);
    const canonical = this.getCanonicalRandomKey(key);
    const written = this.getWrittenNamedBucket(id);
    if (!written.has(canonical)) {
      for (const own of written.keys()) {
        if (typeof own === "string") {
          if (!isRandomDistinct(key, own)) return false;
        } else if (own instanceof NRandomKey) {
          if (!isRandomDistinct(key, own.value)) return false;
        }
      }
      this.readKeys(id).push(canonical);
    }
    written.set(canonical, descriptor);
    if (!this.isRandomKeyed[id]) {
      this.isRandomKeyed[id] = true;
      this.objectBase[id] = undefined;
    }
    this.writeObject(id);
    return true;
  }

  private getWrittenNamedBucket(id: number): NamedBucket {
    const found = this.namedBuckets[id];
    if (found !== undefined) {
      if (found !== this.sharedNamedBuckets[id]) return found;
      const copy = new Map(found);
      this.namedBuckets[id] = copy;
      this.keys[id] = this.keys[id]?.slice();
      return copy;
    }
    const complete = this.completeNamedProps[id];
    if (complete !== undefined) {
      const copy = complete.size === 0 ? new Map<HeapKey, NDesc>() : new Map(complete);
      this.namedBuckets[id] = copy;
      this.keys[id] = this.keys[id]?.slice();
      return copy;
    }
    const source = this.propsTla[id];
    if (!isFunctionValue(source)) throw new TlaStepEngineFallback("a lazy function");
    const props =
      source.domain.length > 0 && source.domain[0] === NAMED
        ? source.range[0]
        : lookup(source, NAMED);
    let written: Map<HeapKey, NDesc>;
    if (props !== undefined) {
      if (!isFunctionValue(props)) throw new TlaStepEngineFallback("a lazy bucket");
      const cached = !this.isRandomKeyed[id]
        ? this.immutableCompletePropsCache.get(props)
        : undefined;
      if (cached !== undefined) {
        written = new Map(cached);
      } else {
        written = new Map<HeapKey, NDesc>();
        const domain = props.domain;
        const range = props.range;
        for (let index = 0; index < domain.length; index++) {
          written.set(this.getOwnedHeapKey(domain[index]), descriptorFromTla(range[index]));
        }
        if (!this.isRandomKeyed[id] && domain.length <= 256) {
          this.immutableCompletePropsCache.set(props, new Map(written));
        }
      }
    } else {
      written = new Map<HeapKey, NDesc>();
    }
    this.namedBuckets[id] = written;
    this.keys[id] = this.keys[id]?.slice();
    return written;
  }

  private getWrittenBucket(id: number, bucket: number) {
    if (bucket === NAMED) return this.getWrittenNamedBucket(id);
    const shared = this.sharedBuckets[id];
    let buckets = this.buckets[id];
    if (buckets === undefined || buckets === shared) {
      buckets = new Map(buckets);
      this.buckets[id] = buckets;
      this.keys[id] = this.keys[id]?.slice();
    }
    const found = buckets.get(bucket);
    if (found !== undefined) {
      if (found !== shared?.get(bucket)) return found;
      const copy = new Map(found);
      buckets.set(bucket, copy);
      return copy;
    }
    if (bucket === 0) {
      const complete0 = this.completeBucket0Props[id];
      if (complete0 !== undefined) {
        const copy = complete0.size === 0 ? new Map<HeapKey, NDesc>() : new Map(complete0);
        buckets.set(0, copy);
        return copy;
      }
    }
    const written = new Map<HeapKey, NDesc>();
    const source = this.propsTla[id];
    if (!isFunctionValue(source)) throw new TlaStepEngineFallback("a lazy function");
    const props = lookup(source, bucket);
    if (props !== undefined) {
      if (!isFunctionValue(props)) throw new TlaStepEngineFallback("a lazy bucket");
      for (let index = 0; index < props.domain.length; index++) {
        written.set(
          this.getOwnedHeapKey(props.domain[index]),
          descriptorFromTla(props.range[index]),
        );
      }
    }
    buckets.set(bucket, written);
    return written;
  }

  getMostBuckets(id: number) {
    this.checkObject(id);
    const source = this.propsTla[id];
    if (!isFunctionValue(source)) throw new TlaStepEngineFallback("a lazy function");
    return source.domain.length + (this.buckets[id]?.size ?? 0) + 1;
  }

  getIndexKeys(id: number): string[] {
    this.checkObject(id);
    const source = this.propsTla[id];
    if (!isFunctionValue(source)) throw new TlaStepEngineFallback("a lazy function");
    const buckets = this.buckets[id];
    const keys: string[] = [];
    for (let index = 0; index < source.domain.length; index++) {
      const bucket = source.domain[index];
      if (bucket === NAMED || (typeof bucket === "number" && buckets?.has(bucket) === true)) {
        continue;
      }
      const props = source.range[index];
      if (!isFunctionValue(props)) throw new TlaStepEngineFallback("a lazy bucket");
      for (let position = 0; position < props.domain.length; position++) {
        const key = keyFromTla(props.domain[position]);
        if (typeof key === "string") keys.push(key);
      }
    }
    for (const [bucket, written] of buckets ?? []) {
      if (bucket === NAMED) continue;
      for (const key of written.keys()) if (typeof key === "string") keys.push(key);
    }
    return keys;
  }

  getOwnKeys(id: number, kind: "all" | "strings" | "symbols" = "all"): NKey[] {
    const named = this.readKeys(id);
    if (this.isRandomKeyed[id] || !named.every(isNativeKey)) {
      throw new TlaStepEngineFallback("the keys of an object with a key made from Math.random");
    }
    const keys: NKey[] = kind === "symbols" ? [] : this.getIndexKeys(id).sort(compareIndexKeys);
    if (kind !== "symbols") {
      for (let index = 0; index < named.length; index++) {
        const key = named[index];
        if (typeof key === "string") keys.push(key);
      }
    }
    if (kind !== "strings") {
      for (let index = 0; index < named.length; index++) {
        const key = named[index];
        if (key instanceof NSym) keys.push(key);
      }
    }
    return keys;
  }

  private readKeysUnchecked(id: number): HeapKey[] {
    let keys = this.keys[id];
    if (keys === undefined) {
      const keysTla = this.keysTla[id];
      if (keysTla === registers.constants.emptyTuple) {
        keys = [];
      } else if (isFunctionValue(keysTla) && !this.isRandomKeyed[id]) {
        const cached = this.immutableKeysCache.get(keysTla);
        if (cached !== undefined) {
          keys = cached.slice();
        } else {
          const list = keysTla.range;
          const decoded: HeapKey[] = [];
          decoded.length = list.length;
          for (let index = 0; index < list.length; index++) {
            decoded[index] = this.getOwnedHeapKey(list[index]);
          }
          this.immutableKeysCache.set(keysTla, decoded);
          keys = decoded.slice();
        }
      } else {
        const list = getList(keysTla);
        keys = [];
        keys.length = list.length;
        for (let index = 0; index < list.length; index++) {
          keys[index] = this.getOwnedHeapKey(list[index]);
        }
      }
      this.keys[id] = keys;
    }
    return keys;
  }

  private readKeys(id: number): HeapKey[] {
    this.checkObject(id);
    return this.readKeysUnchecked(id);
  }

  putOwn(id: number, key: NKey, descriptor: NDesc) {
    if (this.objectValidEpoch[id] !== this.objectEpoch) this.checkObjectSlow(id);
    let bucket: number;
    let written: NamedBucket;
    if (typeof key === "string") {
      const first = key.charCodeAt(0);
      if (!(first >= 48 && first <= 57)) {
        bucket = NAMED;
        written = this.getWrittenNamedBucket(id);
      } else {
        bucket = getBucket(key);
        written =
          bucket === NAMED ? this.getWrittenNamedBucket(id) : this.getWrittenBucket(id, bucket);
      }
    } else {
      bucket = NAMED;
      written = this.getWrittenNamedBucket(id);
    }
    const prevSize = written.size;
    written.set(key, descriptor);
    if (bucket === NAMED && written.size !== prevSize) this.readKeysUnchecked(id).push(key);
    this.objectSource[id] = undefined;
    this.objectPage[id] = undefined;
    if (this.isObjectDirty[id] !== true) {
      this.isObjectDirty[id] = true;
      this.dirtyObjects.push(id);
    }
    if (id <= this.objectMark) this.isWritten = true;
  }

  dropOwn(id: number, key: NKey) {
    if (this.objectValidEpoch[id] !== this.objectEpoch) this.checkObjectSlow(id);
    let bucket: number;
    let written: NamedBucket;
    if (typeof key === "string") {
      const first = key.charCodeAt(0);
      if (!(first >= 48 && first <= 57)) {
        bucket = NAMED;
        written = this.getWrittenNamedBucket(id);
      } else {
        bucket = getBucket(key);
        written =
          bucket === NAMED ? this.getWrittenNamedBucket(id) : this.getWrittenBucket(id, bucket);
      }
    } else {
      bucket = NAMED;
      written = this.getWrittenNamedBucket(id);
    }
    if (written.delete(key) && bucket === NAMED) {
      const keys = this.readKeys(id);
      keys.splice(keys.indexOf(key), 1);
    }
    this.writeObject(id);
  }

  setProto(id: number, proto: NativeValue) {
    this.writeObject(id);
    this.proto[id] = proto;
  }

  setSlots(id: number, slots: Value | NBuffer) {
    this.writeObject(id);
    this.slots[id] = slots;
    this.funcCallInfo[id] = undefined;
  }

  writeObject(id: number) {
    this.checkObject(id);
    this.objectSource[id] = undefined;
    this.objectPage[id] = undefined;
    if (this.isObjectDirty[id] !== true) {
      this.isObjectDirty[id] = true;
      this.dirtyObjects.push(id);
    }
    if (id <= this.objectMark) this.isWritten = true;
  }

  allocObject(proto: NativeValue, objectClass: string, slots: Value) {
    const id = ++this.objectSize;
    const emptyTuple = registers.constants.emptyTuple;
    this.objectSource[id] = undefined;
    this.objectPage[id] = undefined;
    this.objectBase[id] = undefined;
    this.objectClass[id] = objectClass;
    this.proto[id] = proto;
    this.ext[id] = true;
    this.isRandomKeyed[id] = false;
    this.slots[id] = slots;
    this.funcCallInfo[id] = undefined;
    this.privs[id] = emptyTuple;
    this.propsTla[id] = emptyTuple;
    this.keysTla[id] = emptyTuple;
    this.namedBuckets[id] = undefined;
    this.completeNamedProps[id] = EMPTY_COMPLETE_PROPS;
    this.completeBucket0Props[id] = EMPTY_COMPLETE_PROPS;
    this.sharedNamedBuckets[id] = undefined;
    this.buckets[id] = undefined;
    this.sharedBuckets[id] = undefined;
    this.reads[id] = undefined;
    this.namedPropCache[id] = undefined;
    this.keys[id] = undefined;
    this.isObjectDirty[id] = true;
    if (id >= this.objectValidEpoch.length) this.ensureObjectEpochCapacity(id);
    this.objectValidEpoch[id] = this.objectEpoch;
    this.objectIsExotic[id] = isExoticObjectClass(objectClass);
    this.dirtyObjects.push(id);
    this.envsHeld = this.environmentSize;
    return id;
  }

  allocRecord(record: Value) {
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    const id = this.allocObject(
      fromTla(getFieldOf(record, FIELDS.proto)),
      getString(getFieldOf(record, FIELDS.class)),
      getFieldOf(record, FIELDS.slots),
    );
    this.ext[id] = getFieldOf(record, FIELDS.ext) === true;
    this.isRandomKeyed[id] = getField(record, FIELDS.randomKeys) !== undefined;
    this.privs[id] = getFieldOf(record, FIELDS.privs);
    this.propsTla[id] = getFieldOf(record, FIELDS.props);
    this.keysTla[id] = getFieldOf(record, FIELDS.keys);
    this.completeNamedProps[id] = undefined;
    this.completeBucket0Props[id] = undefined;
    return id;
  }

  private faultEnvironment(id: number) {
    if (id < 1 || id > this.environmentSize) {
      throw new TlaStepEngineFallback("an environment beyond the heap");
    }
    const page = this.environmentPages[(id - 1) >> PAGE_BITS];
    const slot = (id - 1) & (PAGE_SIZE - 1);
    const record = getRecordAt(page, slot);
    if (!isFunctionValue(record)) {
      throw new TlaStepEngineFallback("an environment that isn't a record");
    }
    if (record instanceof EnvironmentRow && record.heap === this) {
      this.adoptEnvironment(id, record);
      return;
    }
    const recordDomain = record.domain;
    const recordRange = record.range;
    const recordLen = recordDomain.length;
    const isRecordShaped = record.shape > 0;
    const names: string[] = [];
    const values: Value[] = [];
    let bindings: Value = 0;
    let envKind = "";
    let outerVal = 0;
    for (let index = 0; index < recordLen; index++) {
      const name = isRecordShaped
        ? (recordDomain[index] as string)
        : getString(recordDomain[index]);
      const val = recordRange[index];
      if (name === "b") {
        bindings = val;
      } else {
        names.push(name);
        values.push(val);
        if (name === "kind") envKind = typeof val === "string" ? val : getString(val);
        else if (name === "outer") outerVal = typeof val === "number" ? val : getNumber(val);
      }
    }
    this.environmentSource[id] = record;
    this.environmentPage[id] =
      isCanonicalPage(page) && !isWrittenSlot(page, slot) ? page : undefined;
    this.environmentBase[id] = record;
    this.kind[id] = envKind;
    if (id >= this.envIsLexical.length || id >= this.envThisTag.length) {
      this.ensureEnvEpochCapacity(id);
    }
    this.envIsLexical[id] = isLexicalEnvKind(envKind);
    this.envThisTag[id] =
      envKind === "declarative" || envKind === "catch" || envKind === "object"
        ? 0
        : envKind === "module"
          ? 1
          : 2;
    if (envKind === "module") this.envThisValue[id] = undefined;
    this.outer[id] = outerVal;
    this.environmentNames[id] = names;
    this.environmentShape[id] = undefined;
    this.environmentValues[id] = values;
    this.envLazyMode[id] = 0;
    this.bindingsTla[id] = bindings;
    this.hasBindings[id] = bindings !== 0;
    this.bindings[id] = undefined;
    this.sharedBindings[id] = undefined;
    let completeEnv: Map<string, NBinding> | undefined;
    let readsEnv: Map<string, NBinding | null> | undefined;
    if (bindings !== 0 && isFunctionValue(bindings)) {
      if (bindings.domain.length === 0) {
        completeEnv = EMPTY_COMPLETE_BINDINGS;
      } else {
        completeEnv = this.immutableCompleteBindingsCache.get(bindings);
        if (completeEnv === undefined) {
          readsEnv = this.immutableBindingsCache.get(bindings);
        }
      }
    }
    this.bindingReads[id] = readsEnv;
    this.completeBindings[id] = completeEnv;
    this.isEnvironmentShared[id] = false;
  }

  private adoptEnvironment(id: number, row: EnvironmentRow) {
    this.environmentSource[id] = row;
    this.environmentPage[id] = undefined;
    this.environmentBase[id] = row.base;
    this.kind[id] = row.environmentKind;
    if (id >= this.envIsLexical.length || id >= this.envThisTag.length) {
      this.ensureEnvEpochCapacity(id);
    }
    this.envIsLexical[id] = isLexicalEnvKind(row.environmentKind);
    this.envThisTag[id] =
      row.environmentKind === "declarative" ||
      row.environmentKind === "catch" ||
      row.environmentKind === "object"
        ? 0
        : row.environmentKind === "module"
          ? 1
          : 2;
    if (row.environmentKind === "module") this.envThisValue[id] = undefined;
    this.outer[id] = row.outer;
    this.environmentNames[id] = row.names;
    this.environmentShape[id] = row.builtShape;
    this.environmentValues[id] = row.values;
    this.envLazyMode[id] = 0;
    this.bindingsTla[id] = row.bindingsTla;
    this.hasBindings[id] = row.hasBindings;
    this.bindings[id] = row.bindings;
    this.sharedBindings[id] = row.bindings;
    this.bindingReads[id] = row.bindingReads;
    this.completeBindings[id] = undefined;
    this.isEnvironmentShared[id] = true;
  }

  getEnvironmentValues(id: number): Value[] {
    const mode = this.envLazyMode[id];
    if (mode === 0) return this.environmentValues[id];
    this.envLazyMode[id] = 0;
    this.environmentSource[id] = undefined;
    this.environmentPage[id] = undefined;
    this.environmentBase[id] = undefined;
    this.sharedBindings[id] = undefined;
    this.bindingReads[id] = undefined;
    this.completeBindings[id] = undefined;
    this.hasBindings[id] = true;
    this.isEnvironmentShared[id] = false;
    const constants = registers.constants;
    let vals: Value[];
    if (mode === 3) {
      const layout = constants.declarativeEnvironment;
      this.environmentNames[id] = layout.names;
      this.environmentShape[id] = layout.builtShape;
      vals = ["declarative", this.outer[id]];
    } else {
      const layout = constants.functionEnvironment;
      this.environmentNames[id] = layout.names;
      this.environmentShape[id] = layout.builtShape;
      const isStrict = mode === 1;
      const thisNative = this.envLazyThis[id];
      const thisTla = !isStrict
        ? constants.undefinedValue
        : thisNative === undefined
          ? constants.undefinedValue
          : thisNative instanceof NObj
            ? (thisNative.tla ?? this.makeRefTla(thisNative))
            : toTla(thisNative);
      const func = this.envLazyFunc[id]!;
      const funcTla = func.tla ?? this.makeRefTla(func);
      vals = [
        "function",
        this.outer[id],
        thisTla,
        isStrict ? "initialized" : "lexical",
        funcTla,
        constants.undefinedValue,
      ];
      this.envLazyThis[id] = undefined;
      this.envLazyFunc[id] = undefined;
    }
    this.environmentValues[id] = vals;
    return vals;
  }

  private ownEnvironmentValues(id: number) {
    const vals = this.getEnvironmentValues(id);
    if (!this.isEnvironmentShared[id]) return;
    this.environmentValues[id] = vals.slice();
    this.isEnvironmentShared[id] = false;
  }

  getKind(id: number): string {
    this.checkEnvironment(id);
    return this.kind[id]!;
  }

  getOuter(id: number): number {
    this.checkEnvironment(id);
    return this.outer[id];
  }

  resolvedEnvId = 0;
  resolvedEnvKind = "";

  private readTlaBinding(id: number, name: string): NBinding | undefined {
    const complete = this.completeBindings[id];
    if (complete !== undefined) {
      return complete === EMPTY_COMPLETE_BINDINGS ? undefined : complete.get(name);
    }
    const source = this.bindingsTla[id];
    if (isFunctionValue(source)) {
      const domain = source.domain;
      const len = domain.length;
      if (len === 0) {
        this.completeBindings[id] = EMPTY_COMPLETE_BINDINGS;
        return undefined;
      }
      const existingComplete = this.immutableCompleteBindingsCache.get(source);
      if (existingComplete !== undefined) {
        this.completeBindings[id] = existingComplete;
        return existingComplete.get(name);
      }
      let reads = this.bindingReads[id];
      if (reads === undefined) {
        reads = this.immutableBindingsCache.get(source);
        if (reads === undefined) {
          reads = new Map();
          this.immutableBindingsCache.set(source, reads);
        }
        this.bindingReads[id] = reads;
      }
      if (len <= 6 || (len <= 32 && reads.size >= 4)) {
        const range = source.range;
        const decoded = new Map<string, NBinding>();
        let ok = true;
        for (let i = 0; i < len; i++) {
          const keyStr = unitsKeyToString(domain[i]);
          if (keyStr === undefined) {
            ok = false;
            break;
          }
          decoded.set(keyStr, bindingFromTla(range[i]));
        }
        if (ok) {
          this.immutableCompleteBindingsCache.set(source, decoded);
          this.completeBindings[id] = decoded;
          return decoded.get(name);
        }
      }
      const read = reads.get(name);
      if (read !== undefined) return read ?? undefined;
      const envIdx = len >= 16 ? getEnvDomainIndex(domain) : null;
      let found: Value | undefined;
      if (envIdx !== null) {
        const pos = envIdx.get(name);
        found = pos === undefined ? undefined : source.range[pos];
      } else {
        const position = findUnitsPosition(source, name, 0);
        found = Number.isNaN(position)
          ? lookup(source, stringToUnits(name))
          : position === -1
            ? undefined
            : source.range[position];
      }
      const binding = found === undefined ? undefined : bindingFromTla(found);
      reads.set(name, binding ?? null);
      return binding;
    }
    let reads = this.bindingReads[id];
    if (reads === undefined) {
      reads = new Map();
      this.bindingReads[id] = reads;
    }
    const read = reads.get(name);
    if (read !== undefined) return read ?? undefined;
    const position = findUnitsPosition(source, name, 0);
    const found = Number.isNaN(position)
      ? lookup(source, stringToUnits(name))
      : position === -1
        ? undefined
        : getFunction(source).range[position];
    const binding = found === undefined ? undefined : bindingFromTla(found);
    reads.set(name, binding ?? null);
    return binding;
  }

  findBinding(start: number, name: string): NBinding | undefined {
    let id = start;
    if (
      start !== 0 &&
      this.envValidEpoch[start] === this.envEpoch &&
      this.envIsLexical[start] !== 0
    ) {
      const store0 = this.bindings[start];
      if (store0 !== undefined && !Array.isArray(store0)) {
        const hit = store0.get(name);
        if (hit !== undefined) {
          this.resolvedEnvId = start;
          this.resolvedEnvKind = this.kind[start]!;
          return hit;
        }
        if (this.bindingsTla[start] === 0) {
          id = this.outer[start];
        }
      } else if (store0 === undefined && this.bindingsTla[start] === 0) {
        id = this.outer[start];
      }
    }
    const kinds = this.kind;
    const outers = this.outer;
    const bindingsArr = this.bindings;
    const bindingsTlaArr = this.bindingsTla;
    const completeBindingsArr = this.completeBindings;
    const bindingReadsArr = this.bindingReads;
    const envEpoch = this.envEpoch;
    let envValidEpoch = this.envValidEpoch;
    let envIsLexical = this.envIsLexical;
    while (id !== 0) {
      if (envValidEpoch[id] !== envEpoch) {
        this.checkEnvironmentSlow(id);
        envValidEpoch = this.envValidEpoch;
        envIsLexical = this.envIsLexical;
      }
      if (envIsLexical[id] !== 0) {
        const store = bindingsArr[id];
        if (store !== undefined) {
          const written = Array.isArray(store)
            ? store[hashBindingBucket(name)]?.get(name)
            : store.get(name);
          if (written !== undefined) {
            this.resolvedEnvId = id;
            this.resolvedEnvKind = kinds[id]!;
            return written;
          }
        }
        if (bindingsTlaArr[id] !== 0) {
          const complete = completeBindingsArr[id];
          if (complete !== undefined) {
            if (complete !== EMPTY_COMPLETE_BINDINGS) {
              const found = complete.get(name);
              if (found !== undefined) {
                this.resolvedEnvId = id;
                this.resolvedEnvKind = kinds[id]!;
                return found;
              }
            }
            id = outers[id];
            continue;
          }
          const reads = bindingReadsArr[id];
          if (reads !== undefined) {
            const cached = reads.get(name);
            if (cached !== undefined) {
              if (cached !== null) {
                this.resolvedEnvId = id;
                this.resolvedEnvKind = kinds[id]!;
                return cached;
              }
              id = outers[id];
              continue;
            }
          }
          const read = this.readTlaBinding(id, name);
          if (read !== undefined) {
            this.resolvedEnvId = id;
            this.resolvedEnvKind = kinds[id]!;
            return read;
          }
        }
        id = outers[id];
        continue;
      }
      this.resolvedEnvId = id;
      this.resolvedEnvKind = kinds[id]!;
      return undefined;
    }
    this.resolvedEnvId = 0;
    this.resolvedEnvKind = "";
    return undefined;
  }

  resolveThisBinding(start: number): NativeValue | typeof UNINIT_THIS {
    const epoch = this.envEpoch;
    let valid = this.envValidEpoch;
    let tags = this.envThisTag;
    const outers = this.outer;
    let id = start;
    for (;;) {
      if (valid[id] !== epoch) {
        this.checkEnvironmentSlow(id);
        valid = this.envValidEpoch;
        tags = this.envThisTag;
      }
      const tag = tags[id];
      if (tag === 1) return this.envThisValue[id];
      if (tag === 0) {
        id = outers[id];
        continue;
      }
      const kind = this.kind[id];
      if (kind === "function") {
        const status = this.getEnvironmentField(id, "thisStatus");
        if (status === "lexical") {
          tags[id] = 0;
          id = outers[id];
          continue;
        }
        if (status === "uninitialized") {
          this.resolvedEnvId = id;
          return UNINIT_THIS;
        }
        const val = fromTla(this.getEnvironmentField(id, "this"));
        this.envThisValue[id] = val;
        tags[id] = 1;
        return val;
      }
      if (kind === "module") {
        this.envThisValue[id] = undefined;
        tags[id] = 1;
        return undefined;
      }
      if (kind === "global") {
        const val = fromTla(this.getEnvironmentField(id, "this"));
        this.envThisValue[id] = val;
        tags[id] = 1;
        return val;
      }
      tags[id] = 0;
      id = outers[id];
    }
  }

  getEnvironmentField(id: number, name: string): Value {
    if (this.envValidEpoch[id] !== this.envEpoch) this.checkEnvironmentSlow(id);
    if (this.envLazyMode[id] !== 0) this.getEnvironmentValues(id);
    const names = this.environmentNames[id];
    const len = names.length;
    for (let i = 0; i < len; i++) {
      if (names[i] === name) return this.getEnvironmentValues(id)[i];
    }
    throw new TlaStepEngineFallback(`an environment without ${name}`);
  }

  setEnvironmentField(id: number, name: string, value: Value) {
    this.ownEnvironmentValues(id);
    const names = this.environmentNames[id];
    const len = names.length;
    for (let i = 0; i < len; i++) {
      if (names[i] === name) {
        this.environmentValues[id][i] = value;
        if ((name === "this" || name === "thisStatus") && id < this.envThisTag.length) {
          this.envThisTag[id] = 2;
        }
        this.writeEnvironment(id);
        return;
      }
    }
    throw new TlaStepEngineFallback(`an environment without ${name}`);
  }

  getBinding(id: number, name: string): NBinding | undefined {
    if (this.envValidEpoch[id] !== this.envEpoch) this.checkEnvironmentSlow(id);
    const store = this.bindings[id];
    if (store !== undefined) {
      const written = Array.isArray(store)
        ? store[hashBindingBucket(name)]?.get(name)
        : store.get(name);
      if (written !== undefined) return written;
    }
    if (this.bindingsTla[id] === 0) return undefined;
    const complete = this.completeBindings[id];
    if (complete !== undefined) {
      return complete === EMPTY_COMPLETE_BINDINGS ? undefined : complete.get(name);
    }
    const reads = this.bindingReads[id];
    if (reads !== undefined) {
      const cached = reads.get(name);
      if (cached !== undefined) return cached ?? undefined;
    }
    return this.readTlaBinding(id, name);
  }

  setBinding(id: number, name: string, binding: NBinding) {
    this.checkEnvironment(id);
    let written = this.bindings[id];
    const isLazy = this.envLazyMode[id] !== 0;
    const shared = isLazy ? undefined : this.sharedBindings[id];
    if (written === undefined) {
      const source = this.bindingsTla[id];
      if (source !== 0 && !isFunctionValue(source)) {
        throw new TlaStepEngineFallback("lazy bindings");
      }
      const map = acquireEnvBindingMap();
      map.set(name, binding);
      this.bindings[id] = map;
      if (!isLazy) {
        if (!this.hasBindings[id]) this.environmentShape[id] = undefined;
        this.hasBindings[id] = true;
        this.writeEnvironment(id);
      }
      return;
    }
    if (!Array.isArray(written)) {
      if (written === shared) {
        if (written.size >= ENV_BUCKET_THRESHOLD) {
          written = promoteBindings(written);
          this.bindings[id] = written;
        } else {
          written = new Map(written);
          this.bindings[id] = written;
        }
      } else if (written.size >= ENV_BUCKET_THRESHOLD && !written.has(name)) {
        written = promoteBindings(written);
        this.bindings[id] = written;
      }
      if (!Array.isArray(written)) {
        written.set(name, binding);
        if (!isLazy) this.writeEnvironment(id);
        return;
      }
    }
    if (written === shared) {
      written = written.slice();
      this.bindings[id] = written;
    }
    const slot = hashBindingBucket(name);
    let bucket = written[slot];
    if (bucket === undefined) {
      bucket = new Map();
      written[slot] = bucket;
    } else if (Array.isArray(shared) && bucket === shared[slot]) {
      bucket = new Map(bucket);
      written[slot] = bucket;
    }
    bucket.set(name, binding);
    if (!isLazy) this.writeEnvironment(id);
  }

  writeEnvironment(id: number) {
    if (this.envLazyMode[id] !== 0) return;
    this.checkEnvironment(id);
    this.environmentSource[id] = undefined;
    this.environmentPage[id] = undefined;
    if (this.isEnvironmentDirty[id] !== true) {
      this.isEnvironmentDirty[id] = true;
      this.dirtyEnvironments.push(id);
    }
    if (id <= this.environmentMark) this.isWritten = true;
  }

  allocFunctionEnvironment(
    outer: number,
    _layout: EnvironmentLayout,
    hasThis: boolean,
    thisNative: NativeValue,
    func: NObj,
  ) {
    const id = ++this.environmentSize;
    this.kind[id] = "function";
    this.outer[id] = outer;
    this.bindingsTla[id] = 0;
    this.bindings[id] = undefined;
    this.isEnvironmentDirty[id] = true;
    if (id >= this.envValidEpoch.length) {
      this.ensureEnvEpochCapacity(id);
    }
    this.envValidEpoch[id] = this.envEpoch;
    this.envIsLexical[id] = 1;
    this.envThisTag[id] = hasThis ? 1 : 0;
    if (hasThis) this.envThisValue[id] = thisNative;
    this.envLazyMode[id] = hasThis ? 1 : 2;
    this.envLazyThis[id] = thisNative;
    this.envLazyFunc[id] = func;
    this.dirtyEnvironments.push(id);
    return id;
  }

  allocDeclarativeEnvironment(outer: number, _layout: EnvironmentLayout) {
    const id = ++this.environmentSize;
    this.kind[id] = "declarative";
    this.outer[id] = outer;
    this.bindingsTla[id] = 0;
    this.bindings[id] = undefined;
    this.isEnvironmentDirty[id] = true;
    if (id >= this.envValidEpoch.length) {
      this.ensureEnvEpochCapacity(id);
    }
    this.envValidEpoch[id] = this.envEpoch;
    this.envIsLexical[id] = 1;
    this.envThisTag[id] = 0;
    this.envLazyMode[id] = 3;
    this.dirtyEnvironments.push(id);
    return id;
  }

  allocEnvironment(kind: string, outer: number, layout: EnvironmentLayout, values: Value[]) {
    const id = ++this.environmentSize;
    this.environmentSource[id] = undefined;
    this.environmentPage[id] = undefined;
    this.environmentBase[id] = undefined;
    this.kind[id] = kind;
    this.outer[id] = outer;
    this.environmentNames[id] = layout.names;
    this.environmentShape[id] = layout.builtShape;
    this.environmentValues[id] = values;
    this.bindingsTla[id] = 0;
    this.hasBindings[id] = true;
    this.bindings[id] = undefined;
    this.sharedBindings[id] = undefined;
    this.bindingReads[id] = undefined;
    this.completeBindings[id] = undefined;
    this.isEnvironmentShared[id] = false;
    this.isEnvironmentDirty[id] = true;
    if (id >= this.envValidEpoch.length) {
      this.ensureEnvEpochCapacity(id);
    }
    this.envValidEpoch[id] = this.envEpoch;
    this.envIsLexical[id] = isLexicalEnvKind(kind);
    this.envThisTag[id] =
      kind === "declarative" || kind === "catch" || kind === "object"
        ? 0
        : kind === "module"
          ? 1
          : 2;
    this.envLazyMode[id] = 0;
    if (kind === "module") this.envThisValue[id] = undefined;
    this.dirtyEnvironments.push(id);
    return id;
  }

  truncateEnvironments(size: number) {
    const curSize = this.environmentSize;
    if (curSize === size + 1) {
      this.kind[curSize] = undefined;
      this.isEnvironmentDirty[curSize] = false;
      if (curSize < this.envValidEpoch.length) {
        this.envValidEpoch[curSize] = 0;
        if (this.envLazyMode[curSize] !== 0) {
          this.envLazyMode[curSize] = 0;
          this.envLazyThis[curSize] = undefined;
          this.envLazyFunc[curSize] = undefined;
          const b = this.bindings[curSize];
          if (b !== undefined) {
            this.bindings[curSize] = undefined;
            if (!Array.isArray(b) && envBindingMapPool.length < 128) {
              b.clear();
              envBindingMapPool.push(b);
            }
          }
        }
      }
      const dirty = this.dirtyEnvironments;
      const dLen = dirty.length;
      if (dLen > 0 && dirty[dLen - 1] === curSize) dirty.pop();
      else {
        while (dirty.length > 0 && dirty[dirty.length - 1] > size) dirty.pop();
      }
      this.environmentSize = size;
      return;
    }
    for (let id = size + 1; id <= curSize; id++) {
      this.kind[id] = undefined;
      this.isEnvironmentDirty[id] = false;
      if (id < this.envValidEpoch.length) {
        this.envValidEpoch[id] = 0;
        if (this.envLazyMode[id] !== 0) {
          this.envLazyMode[id] = 0;
          this.envLazyThis[id] = undefined;
          this.envLazyFunc[id] = undefined;
          const b = this.bindings[id];
          if (b !== undefined) {
            this.bindings[id] = undefined;
            if (!Array.isArray(b) && envBindingMapPool.length < 128) {
              b.clear();
              envBindingMapPool.push(b);
            }
          }
        }
      }
    }
    const dirty = this.dirtyEnvironments;
    while (dirty.length > 0 && dirty[dirty.length - 1] > size) dirty.pop();
    this.environmentSize = size;
  }

  makeObject(id: number): Value {
    const record = getFunction(withRow(new ObjectRow(this, id), deriveObject));
    this.decodeObject(id, record);
    return record;
  }

  private publishObject(id: number): Value {
    const row = new ObjectRow(this, id);
    if (STEP_ENGINE_MODE === "differential") checkSharedParts(row, deriveObject);
    this.objectSource[id] = row;
    this.objectPage[id] = undefined;
    this.sharedNamedBuckets[id] = row.namedBucket;
    this.sharedBuckets[id] = row.buckets;
    return row;
  }

  private publishEnvironment(id: number): Value {
    const row = new EnvironmentRow(this, id);
    if (STEP_ENGINE_MODE === "differential") checkSharedParts(row, deriveEnvironment);
    this.environmentSource[id] = row;
    this.environmentPage[id] = undefined;
    this.sharedBindings[id] = row.bindings;
    this.isEnvironmentShared[id] = true;
    return row;
  }

  materializeWrites(): FunctionValue {
    return this.getStateWith(
      this.materializeHeap(
        getFieldOf(this.state, FIELDS.objs),
        this.objectPages,
        this.baseObjectSize,
        Math.min(this.baseObjectSize, this.objectSize),
        this.dirtyObjects,
        true,
      ),
      this.materializeHeap(
        getFieldOf(this.state, FIELDS.envs),
        this.environmentPages,
        this.baseEnvironmentSize,
        Math.min(this.baseEnvironmentSize, this.environmentSize),
        this.dirtyEnvironments,
        false,
      ),
    );
  }

  materialize(): FunctionValue {
    const objectHeap = this.materializeHeap(
      getFieldOf(this.state, FIELDS.objs),
      this.objectPages,
      this.baseObjectSize,
      this.objectSize,
      this.dirtyObjects,
      true,
    );
    const environmentHeap = this.materializeHeap(
      getFieldOf(this.state, FIELDS.envs),
      this.environmentPages,
      this.baseEnvironmentSize,
      this.environmentSize,
      this.dirtyEnvironments,
      false,
    );
    this.state = this.getStateWith(objectHeap, environmentHeap);
    this.objectPages = getList(getFieldOf(objectHeap, FIELDS.pages));
    this.environmentPages = getList(getFieldOf(environmentHeap, FIELDS.pages));
    this.baseObjectSize = this.objectSize;
    this.baseEnvironmentSize = this.environmentSize;
    const dirtyObjects = this.dirtyObjects;
    if (dirtyObjects.length > 0) {
      for (let index = 0; index < dirtyObjects.length; index++) {
        const id = dirtyObjects[index];
        this.isObjectDirty[id] = false;
        this.objectPageSeen[(id - 1) >> PAGE_BITS] = undefined;
      }
    }
    const dirtyEnvironments = this.dirtyEnvironments;
    if (dirtyEnvironments.length > 0) {
      for (let index = 0; index < dirtyEnvironments.length; index++) {
        const id = dirtyEnvironments[index];
        this.isEnvironmentDirty[id] = false;
        this.environmentPageSeen[(id - 1) >> PAGE_BITS] = undefined;
      }
    }
    dirtyObjects.length = 0;
    dirtyEnvironments.length = 0;
    const madeRefs = this.madeRefs;
    for (let index = 0; index < madeRefs.length; index++) madeRefs[index].tla = undefined;
    madeRefs.length = 0;
    if (this.fields.size > 0) this.fields.clear();
    return this.state;
  }

  release(objectLimit: number, environmentLimit: number): FunctionValue {
    const state = this.materialize();
    if (this.objectPages.some(isCanonicalPage) || this.environmentPages.some(isCanonicalPage)) {
      return state;
    }
    const trace = new HeapTrace(
      this.objectSize,
      this.environmentSize,
      objectLimit,
      environmentLimit,
    );
    const getObject = (id: number) =>
      getRecordAt(this.objectPages[(id - 1) >> PAGE_BITS], (id - 1) & (PAGE_SIZE - 1));
    const getEnvironment = (id: number) =>
      getRecordAt(this.environmentPages[(id - 1) >> PAGE_BITS], (id - 1) & (PAGE_SIZE - 1));
    for (let index = 0; index < state.domain.length; index++) {
      const field = state.domain[index];
      if (field === "realms") trace.addRealms(state.range[index]);
      else if (field !== "objs" && field !== "envs") trace.addValue(state.range[index]);
    }
    for (let id = 1; id <= this.objectSize; id++) {
      if (id <= objectLimit) traceObject(getObject(id), trace);
      else if (isRejectedPromise(getObject(id))) trace.addObject(id);
    }
    for (let id = 1; id <= Math.min(this.environmentSize, environmentLimit); id++) {
      traceEnvironment(getEnvironment(id), trace);
    }
    for (;;) {
      const object = trace.takeObject();
      const environment = trace.takeEnvironment();
      if (object !== undefined) traceObject(getObject(object), trace);
      if (environment !== undefined) traceEnvironment(getEnvironment(environment), trace);
      if (object === undefined && environment === undefined && !trace.reviveRealms()) break;
    }
    trace.keepCells();
    const objectColumns = this.getObjectColumns();
    const environmentColumns = this.getEnvironmentColumns();
    const objectPages = createTuple(
      releasePages(this.objectPages, trace.objects, objectLimit, (id) => {
        for (const column of objectColumns) column[id] = undefined;
        this.objectValidEpoch[id] = 0;
      }),
    );
    const environmentPages = createTuple(
      releasePages(this.environmentPages, trace.environments, environmentLimit, (id) => {
        for (const column of environmentColumns) column[id] = undefined;
        this.envValidEpoch[id] = 0;
      }),
    );
    this.objectPages = getList(objectPages);
    this.environmentPages = getList(environmentPages);
    this.state = this.getStateWith(
      updateFunction(getFieldOf(state, FIELDS.objs), ["pages"], 0, () => objectPages),
      updateFunction(getFieldOf(state, FIELDS.envs), ["pages"], 0, () => environmentPages),
    );
    return this.state;
  }

  getFieldState(): FunctionValue {
    return this.getStateWith(
      getFieldOf(this.state, FIELDS.objs),
      getFieldOf(this.state, FIELDS.envs),
    );
  }

  private getStateWith(objectHeap: Value, environmentHeap: Value): FunctionValue {
    const base = this.state;
    const shape = base.writtenKeys === undefined ? getShape(base) : 0;
    if (shape > 0) {
      const baseRange = base.range;
      let range: Value[] | undefined;
      const objsSlot = FIELDS.objs.slots[shape];
      if (objsSlot !== -1 && baseRange[objsSlot] !== objectHeap) {
        range = baseRange.slice();
        range[objsSlot] = objectHeap;
      }
      const envsSlot = FIELDS.envs.slots[shape];
      if (envsSlot !== -1 && (range ?? baseRange)[envsSlot] !== environmentHeap) {
        range ??= baseRange.slice();
        range[envsSlot] = environmentHeap;
      }
      const envsHeldSlot = FIELDS.envsHeld.slots[shape];
      if (envsHeldSlot !== -1 && (range ?? baseRange)[envsHeldSlot] !== this.envsHeld) {
        range ??= baseRange.slice();
        range[envsHeldSlot] = this.envsHeld;
      }
      const writtenSlot = FIELDS.written.slots[shape];
      if (writtenSlot !== -1 && (range ?? baseRange)[writtenSlot] !== this.isWritten) {
        range ??= baseRange.slice();
        range[writtenSlot] = this.isWritten;
      }
      const realmSlot = FIELDS.realmId.slots[shape];
      if (realmSlot !== -1 && (range ?? baseRange)[realmSlot] !== this.realmId) {
        range ??= baseRange.slice();
        range[realmSlot] = this.realmId;
      }
      if (this.frame !== undefined) {
        this.frameTla ??= createTuple(this.frame.map(toTla));
        const frameSlot = FIELDS.frame.slots[shape];
        if (frameSlot !== -1 && (range ?? baseRange)[frameSlot] !== this.frameTla) {
          range ??= baseRange.slice();
          range[frameSlot] = this.frameTla;
        }
      }
      if (this.isCallersRead) {
        const callersTla = getFrameTla(this.callers);
        const callersSlot = FIELDS.callers.slots[shape];
        if (callersSlot !== -1 && (range ?? baseRange)[callersSlot] !== callersTla) {
          range ??= baseRange.slice();
          range[callersSlot] = callersTla;
        }
      }
      if (this.fields.size > 0) {
        for (const [name, value] of this.fields) {
          const slot = getFieldSlots(name)[shape];
          if (slot !== -1 && (range ?? baseRange)[slot] !== value) {
            range ??= baseRange.slice();
            range[slot] = value;
          }
        }
      }
      return range === undefined ? base : setRecordFields(base, range);
    }
    let state: Value = base;
    const set = (field: Field, value: Value) => {
      if (getFieldOf(state, field) !== value) {
        state = updateFunction(state, [field.name], 0, () => value);
      }
    };
    set(FIELDS.objs, objectHeap);
    set(FIELDS.envs, environmentHeap);
    set(FIELDS.envsHeld, this.envsHeld);
    set(FIELDS.written, this.isWritten);
    set(FIELDS.realmId, this.realmId);
    if (this.frame !== undefined) {
      this.frameTla ??= createTuple(this.frame.map(toTla));
      set(FIELDS.frame, this.frameTla);
    }
    if (this.isCallersRead) set(FIELDS.callers, getFrameTla(this.callers));
    for (const [name, value] of this.fields) set(createField(name), value);
    return getFunction(state);
  }

  rebase(state: Value) {
    if (!isFunctionValue(state)) throw new TlaStepEngineFallback("a state that isn't a record");
    if (!isEmptyModel(getFieldOf(state, FIELDS.exitCode))) {
      throw new TlaStepEngineFallback("a program that exits");
    }
    this.readState(state);
    if (getFieldOf(state, FIELDS.frame) !== this.frameTla) this.frame = undefined;
    const callers = getFieldOf(state, FIELDS.callers);
    if (!this.isCallersRead || callers !== getFrameTla(this.callers)) {
      this.callers = callers;
      this.isCallersRead = true;
    }
  }

  restart(state: FunctionValue) {
    const objValid = this.objectValidEpoch;
    const objValidLen = objValid.length;
    for (let index = 0; index < this.dirtyObjects.length; index++) {
      const id = this.dirtyObjects[index];
      this.objectClass[id] = undefined;
      this.isObjectDirty[id] = false;
      if (id < objValidLen) objValid[id] = 0;
    }
    const envValid = this.envValidEpoch;
    const envValidLen = envValid.length;
    for (let index = 0; index < this.dirtyEnvironments.length; index++) {
      const id = this.dirtyEnvironments[index];
      this.kind[id] = undefined;
      this.isEnvironmentDirty[id] = false;
      if (id < envValidLen) envValid[id] = 0;
    }
    this.dirtyObjects.length = 0;
    this.dirtyEnvironments.length = 0;
    this.completion = new NCompletion("normal", undefined, 0);
    this.frame = undefined;
    this.frameTla = undefined;
    this.isCallersRead = false;
    this.readState(state);
    return this;
  }

  discard() {
    this.hasPrevState = false;
    this.objectClass = [];
    this.kind = [];
    this.isObjectDirty = [];
    this.objectValidEpoch = new Int32Array(0);
    this.objectIsExotic = new Uint8Array(0);
    this.envValidEpoch = new Int32Array(0);
    this.envIsLexical = new Uint8Array(0);
    this.envThisTag = new Uint8Array(0);
    this.isEnvironmentDirty = [];
    this.objectReserved = -1;
    this.environmentReserved = -1;
    this.dirtyObjects.length = 0;
    this.dirtyEnvironments.length = 0;
    this.frame = undefined;
    this.frameTla = undefined;
    this.isCallersRead = false;
    this.realmId = getFieldOf(this.state, FIELDS.realmId);
    this.fields.clear();
  }

  private materializeHeap(
    heap: Value,
    pages: Value[],
    baseSize: number,
    size: number,
    dirty: number[],
    isObjects: boolean,
  ): Value {
    if (dirty.length === 0 && size === baseSize) return heap;
    const ids: number[] = [];
    for (let index = 0; index < dirty.length; index++) {
      const id = dirty[index];
      if (id <= size) ids.push(id);
    }
    if (size === baseSize && ids.length === 0) return heap;
    if (ids.length > 1) ids.sort((left, right) => left - right);
    const pageCount = (size + PAGE_SIZE - 1) >> PAGE_BITS;
    const out: Value[] = pages.slice(0, pageCount);
    const tail = Math.min(size, baseSize) >> PAGE_BITS;
    let cursor = 0;
    let isChanged = false;
    for (
      let index = getNextPage(-1, tail, ids, cursor);
      index < pageCount;
      index = getNextPage(index, tail, ids, cursor)
    ) {
      const first = index << PAGE_BITS;
      const length = Math.min(PAGE_SIZE, size - first);
      let page: Value | undefined = index < pages.length ? pages[index] : undefined;
      let pageLength = page === undefined ? 0 : getPageLength(page);
      if (page !== undefined && length < pageLength) {
        page = isCanonicalPage(page)
          ? truncatePage(page, length)
          : createTuple(getList(page).slice(0, length));
        pageLength = length;
      }
      const slots: number[] = [];
      const records: Value[] = [];
      while (cursor < ids.length && ids[cursor] - 1 < first + PAGE_SIZE) {
        const slot = ids[cursor] - 1 - first;
        if (slot < pageLength) {
          slots.push(slot);
          records.push(
            isObjects ? this.publishObject(ids[cursor]) : this.publishEnvironment(ids[cursor]),
          );
        }
        cursor++;
      }
      if (page !== undefined && isCanonicalPage(page)) {
        for (let slot = pageLength; slot < length; slot++) {
          slots.push(slot);
          records.push(
            isObjects
              ? this.publishObject(first + slot + 1)
              : this.publishEnvironment(first + slot + 1),
          );
        }
        if (slots.length > 0) page = writePageRecords(page, slots, records);
      } else {
        if (page !== undefined && slots.length > 0) {
          const range = getList(page).slice();
          for (let write = 0; write < slots.length; write++) range[slots[write]] = records[write];
          page = createTuple(range);
        }
        if (pageLength < length) {
          const appended: Value[] = [];
          for (let slot = pageLength; slot < length; slot++) {
            appended.push(
              isObjects
                ? this.publishObject(first + slot + 1)
                : this.publishEnvironment(first + slot + 1),
            );
          }
          page = createTuple(page === undefined ? appended : getList(page).concat(appended));
        }
      }
      if (page === undefined) throw new TlaStepEngineFallback("a page that wasn't made");
      if (page !== pages[index]) isChanged = true;
      out[index] = page;
    }
    const withSize = updateFunction(heap, ["size"], 0, () => size);
    return out.length === pages.length && !isChanged
      ? withSize
      : updateFunction(withSize, ["pages"], 0, () => createTuple(out));
  }
}

export class BudgetedNativeHeap extends NativeHeap {
  maxSize: number;

  constructor(state: FunctionValue, maxSize: number) {
    super(state);
    this.maxSize = maxSize;
  }

  override allocObject(proto: NativeValue, objectClass: string, slots: Value) {
    if (this.objectSize + this.environmentSize >= this.maxSize) {
      throw new TlaHeapBudgetError(this.maxSize);
    }
    return super.allocObject(proto, objectClass, slots);
  }

  override allocFunctionEnvironment(
    outer: number,
    layout: EnvironmentLayout,
    hasThis: boolean,
    thisNative: NativeValue,
    func: NObj,
  ) {
    if (this.objectSize + this.environmentSize >= this.maxSize) {
      throw new TlaHeapBudgetError(this.maxSize);
    }
    return super.allocFunctionEnvironment(outer, layout, hasThis, thisNative, func);
  }

  override allocDeclarativeEnvironment(outer: number, layout: EnvironmentLayout) {
    if (this.objectSize + this.environmentSize >= this.maxSize) {
      throw new TlaHeapBudgetError(this.maxSize);
    }
    return super.allocDeclarativeEnvironment(outer, layout);
  }

  override allocEnvironment(
    kind: string,
    outer: number,
    layout: EnvironmentLayout,
    values: Value[],
  ) {
    if (this.objectSize + this.environmentSize >= this.maxSize) {
      throw new TlaHeapBudgetError(this.maxSize);
    }
    return super.allocEnvironment(kind, outer, layout, values);
  }
}
