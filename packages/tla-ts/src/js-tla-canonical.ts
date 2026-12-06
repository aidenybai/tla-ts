import { defineOperator, getValue } from "./builtins";
import { TlaEvaluationError, TlaModuleError } from "./errors";
import { EXIT_STATUS } from "./exit-codes";
import { prettyPrint } from "./pretty-print";
import { writeStateFingerprint } from "./fingerprints";
import {
  applyFunction,
  CanonicalPage,
  createChangedFunction,
  createFunction,
  createRecord,
  createSet,
  createSortedFunction,
  createTuple,
  EDGE_STARTS,
  ENTRY_CLASS_BITS,
  formatValue,
  getEntryContribution,
  getEntryFingerprintOf,
  getKeyPosition,
  getNumberHash,
  getPageHash,
  getPageRecord,
  getSequenceElements,
  getValueFingerprint,
  getValueHash,
  isCanonical,
  isCanonicalPage,
  isElementOf,
  isSameValue,
  isUnfingerprintableHash,
  isWrittenSlot,
  markCanonical,
  PAGE_BITS,
  PAGE_SIZE,
  PROMISE_BITS,
  setFunctionClass,
  toFiniteFunction,
  toFiniteSet,
  type FunctionValue,
  type Value,
  valuesEqual,
  WEAK_CLASS_BITS,
  WEAK_MAP_BITS,
} from "./values";

const NAMED_BUCKET = -1;
const EDGE_NODES = EDGE_STARTS + PAGE_SIZE + 1;

interface Realm {
  objects: number;
  environments: number;
}

const createUnkeptError = (what: string) =>
  new TlaModuleError(
    `The first argument of Assert evaluated to FALSE; the second argument was:\n${prettyPrint(formatValue(`tla-ts can't keep ${what} in a model's state yet`))}`,
    EXIT_STATUS.assertViolation,
  );

const hasSlotBit = (edges: Int32Array, bits: number, slot: number) =>
  ((edges[bits + (slot >> 5)] >>> (slot & 31)) & 1) === 1;

const setSlotBit = (edges: Int32Array, bits: number, slot: number) => {
  edges[bits + (slot >> 5)] |= 1 << (slot & 31);
};

const findFieldIndex = (domain: Value[], field: string) => {
  for (let index = 0; index < domain.length; index++) {
    if (domain[index] === field) return index;
  }
  return -1;
};

const get = (record: Value, field: string) => {
  if (typeof record === "object" && record.kind === "Function") {
    const index = findFieldIndex(record.domain, field);
    if (index !== -1) return record.range[index];
  }
  return applyFunction(record, field);
};

const getNumber = (record: Value, field: string) => {
  const value = get(record, field);
  if (typeof value !== "number") throw new TlaEvaluationError(`${field} isn't a number`);
  return value;
};

const getString = (record: Value, field: string) => {
  const value = get(record, field);
  if (typeof value !== "string") throw new TlaEvaluationError(`${field} isn't a string`);
  return value;
};

const getList = (value: Value) => {
  const elements = getSequenceElements(value);
  if (elements === undefined) throw new TlaEvaluationError("A sequence was expected");
  return elements;
};

const hasField = (record: Value, field: string) =>
  toFiniteFunction(record).domain.some((key) => key === field);

const isModelValue = (value: Value, name: string) =>
  typeof value === "object" && value.kind === "ModelValue" && value.name === name;

const isAbsentOrEmpty = (value: Value) =>
  isModelValue(value, "Absent") || isModelValue(value, "Empty");

const isRecordValue = (value: Value): value is FunctionValue =>
  typeof value === "object" && value.kind === "Function" && value.functionClass === "record";

const isPlainOf = (
  value: Value,
  functionClass: FunctionValue["functionClass"],
): value is FunctionValue =>
  typeof value === "object" &&
  value.kind === "Function" &&
  value.writtenKeys === undefined &&
  value.functionClass === functionClass;

const isEveryKept = (changed: Value[], values: Value[]) =>
  changed.length === values.length && changed.every((inner, index) => inner === values[index]);

const mapRange = (value: Value, change: (inner: Value, key: Value) => Value): FunctionValue => {
  const functionValue = toFiniteFunction(value);
  let range: Value[] | undefined;
  for (let index = 0; index < functionValue.range.length; index++) {
    const changed = change(functionValue.range[index], functionValue.domain[index]);
    if (changed === functionValue.range[index]) continue;
    range ??= functionValue.range.slice();
    range[index] = changed;
  }
  return range === undefined && functionValue.writtenKeys === undefined
    ? functionValue
    : createChangedFunction(functionValue, range ?? functionValue.range.slice());
};

const toTuple = (list: Value, elements: Value[]) =>
  isPlainOf(list, "tuple") && isEveryKept(elements, list.range) ? list : createTuple(elements);

const mapTuple = (list: Value, change: (inner: Value) => Value) => {
  const elements = getList(list);
  let changed: Value[] | undefined;
  for (let index = 0; index < elements.length; index++) {
    const inner = change(elements[index]);
    if (inner === elements[index]) continue;
    changed ??= elements.slice();
    changed[index] = inner;
  }
  return changed === undefined && isPlainOf(list, "tuple")
    ? list
    : createTuple(changed ?? elements.slice());
};

const toRecord = (record: Value, fields: [string, Value][]) =>
  isPlainOf(record, "record") &&
  record.domain.length === fields.length &&
  fields.every((field) => {
    const index = findFieldIndex(record.domain, field[0]);
    return index !== -1 && record.range[index] === field[1];
  })
    ? record
    : createRecord(fields);

const except = (record: Value, changes: Record<string, (inner: Value, record: Value) => Value>) => {
  const functionValue = toFiniteFunction(record);
  let range: Value[] | undefined;
  for (const key in changes) {
    const index = findFieldIndex(functionValue.domain, key);
    if (index === -1) continue;
    const changed = changes[key](functionValue.range[index], record);
    if (changed === functionValue.range[index]) continue;
    range ??= functionValue.range.slice();
    range[index] = changed;
  }
  return range === undefined && functionValue.writtenKeys === undefined
    ? functionValue
    : createChangedFunction(functionValue, range ?? functionValue.range.slice());
};

const createHeapReader = (heap: Value) => {
  const pages = getList(get(heap, "pages"));
  const pageRecords: Value[][] = [];
  return (index: number) => {
    const position = Math.floor((index - 1) / PAGE_SIZE);
    const page = pages[position];
    if (isCanonicalPage(page)) return getPageRecord(page, (index - 1) % PAGE_SIZE);
    pageRecords[position] ??= getList(page);
    return pageRecords[position][(index - 1) % PAGE_SIZE];
  };
};

const createHeap = (before: Value, size: number, pages: Value[]) =>
  toRecord(before, [
    ["size", size],
    ["pages", toTuple(get(before, "pages"), pages)],
  ]);

const renameRef = (value: Value, number: number) => {
  if (!isPlainOf(value, "record") || value.domain.length !== 2) {
    return createRecord([
      ["type", "object"],
      ["id", number],
    ]);
  }
  const position = findFieldIndex(value.domain, "id");
  if (value.range[position] === number) return value;
  const range = value.range.slice();
  range[position] = number;
  return createChangedFunction(value, range);
};

const ID_HASH = getValueHash("id");
const ID_FINGERPRINT = getValueFingerprint("id");

const getRefBase = (value: Value) => {
  const renamed = toFiniteFunction(
    isPlainOf(value, "record") && value.domain.length === 2 ? value : renameRef(value, 0),
  );
  const id = renamed.range[findFieldIndex(renamed.domain, "id")];
  return {
    hash: (getValueHash(renamed) - getEntryContribution(ID_HASH, getValueHash(id))) | 0,
    fingerprint:
      (getValueFingerprint(renamed) -
        getEntryFingerprintOf(ID_FINGERPRINT, getValueFingerprint(id))) |
      0,
  };
};

const getCommonSteps = (located: readonly number[], previousAt: number, offset: number) => {
  if (previousAt === -1) return 0;
  const limit = Math.min(located[previousAt + 1], located[offset + 1]) - 1;
  let common = 0;
  while (common < limit && located[previousAt + 2 + common] === located[offset + 2 + common])
    common++;
  return common;
};

const PLAN_LEVEL = 6;
const PLAN_LEAF = 8;

export const createSlotPlan = (source: Value, hash: number, located: readonly number[]) => {
  let size = 2;
  for (
    let offset = 0, previousAt = -1;
    offset < located.length;
    offset += 2 + located[offset + 1]
  ) {
    size +=
      3 +
      PLAN_LEAF +
      PLAN_LEVEL * (located[offset + 1] - 1 - getCommonSteps(located, previousAt, offset));
    previousAt = offset;
  }
  const plan = new Int32Array(size);
  plan[0] = hash;
  plan[1] = getValueFingerprint(source);
  let planAt = 2;
  const pushEntry = (key: Value, value: Value) => {
    const keyHash = getValueHash(key);
    const valueHash = getValueHash(value);
    const keyFingerprint = getValueFingerprint(key);
    const valueFingerprint = getValueFingerprint(value);
    return [
      keyHash,
      valueHash,
      getEntryContribution(keyHash, valueHash),
      keyFingerprint,
      valueFingerprint,
      getEntryFingerprintOf(keyFingerprint, valueFingerprint),
    ];
  };
  for (
    let offset = 0, previousAt = -1;
    offset < located.length;
    offset += 2 + located[offset + 1]
  ) {
    const depth = located[offset + 1] - 1;
    const common = getCommonSteps(located, previousAt, offset);
    plan[planAt++] = located[offset];
    plan[planAt++] = previousAt === -1 ? 0 : located[previousAt + 1] - 1 - common;
    plan[planAt++] = depth - common;
    let holder = toFiniteFunction(source);
    for (let level = 0; level < depth; level++) {
      const position = located[offset + 2 + level] >> 1;
      const inner = holder.range[position];
      if (level >= common) {
        plan.set(pushEntry(holder.domain[position], inner), planAt);
        planAt += PLAN_LEVEL;
      }
      holder = toFiniteFunction(inner);
    }
    const position = located[offset + 2 + depth] >> 1;
    const leaf = holder.range[position];
    const entry = pushEntry(holder.domain[position], leaf);
    const base = typeof leaf === "object" ? getRefBase(leaf) : undefined;
    plan.set(
      [
        entry[0],
        entry[1],
        entry[2],
        base?.hash ?? 0,
        entry[3],
        entry[4],
        entry[5],
        base?.fingerprint ?? 0,
      ],
      planAt,
    );
    planAt += PLAN_LEAF;
    previousAt = offset;
  }
  return plan;
};

export interface PlanLevels {
  keys: Int32Array;
  bases: Int32Array;
  entries: Int32Array;
  values: Int32Array;
}

export const createPlanLevels = (): PlanLevels => ({
  keys: new Int32Array(0),
  bases: new Int32Array(0),
  entries: new Int32Array(0),
  values: new Int32Array(0),
});

const closePlanLevel = (
  levels: PlanLevels,
  level: number,
  combine: (key: number, value: number) => number,
) => {
  const values = levels.values;
  if (values[level] === levels.bases[level]) return;
  values[level - 1] =
    (values[level - 1] - levels.entries[level] + combine(levels.keys[level], values[level])) | 0;
};

const HASH_PART = 0;
const FINGERPRINT_PART = 1;

export const getMadeKey = (
  levels: PlanLevels,
  renamedEdges: Int32Array,
  first: number,
  plan: Int32Array,
  part: typeof HASH_PART | typeof FINGERPRINT_PART,
) => {
  if (plan.length > levels.values.length) {
    levels.keys = new Int32Array(plan.length);
    levels.bases = new Int32Array(plan.length);
    levels.entries = new Int32Array(plan.length);
    levels.values = new Int32Array(plan.length);
  }
  const keys = levels.keys;
  const bases = levels.bases;
  const entries = levels.entries;
  const values = levels.values;
  const combine = part === HASH_PART ? getEntryContribution : getEntryFingerprintOf;
  const idKey = part === HASH_PART ? ID_HASH : ID_FINGERPRINT;
  values[0] = plan[part];
  let open = 0;
  for (let offset = 2; offset < plan.length;) {
    const target = renamedEdges[first + plan[offset]];
    for (let left = plan[offset + 1]; left > 0; left--, open--)
      closePlanLevel(levels, open, combine);
    const entered = plan[offset + 2];
    offset += 3;
    for (let index = 0; index < entered; index++, offset += PLAN_LEVEL) {
      open++;
      keys[open] = plan[offset + 3 * part];
      bases[open] = plan[offset + 3 * part + 1];
      entries[open] = plan[offset + 3 * part + 2];
      values[open] = bases[open];
    }
    const leaf = offset + 4 * part;
    offset += PLAN_LEAF;
    const number = target > 0 ? target : -target;
    const numberKey = part === HASH_PART ? getNumberHash(number) : getValueFingerprint(number);
    const next = target > 0 ? (plan[leaf + 3] + combine(idKey, numberKey)) | 0 : numberKey;
    if (next === plan[leaf + 1]) continue;
    values[open] = (values[open] - plan[leaf + 2] + combine(plan[leaf], next)) | 0;
  }
  for (; open > 0; open--) closePlanLevel(levels, open, combine);
  return values[0];
};

export const makeRecord = (page: CanonicalPage, slot: number): Value => {
  const source = page.sources[slot];
  const located = page.locations[slot];
  if (located === undefined) return source;
  const start = page.edges[EDGE_STARTS + slot];
  const root = toFiniteFunction(source);
  const openSources = [root];
  const openRanges = [root.range.slice()];
  const openSteps: number[] = [];
  const openKinds = [0];
  const closeLevel = (level: number) => {
    const inner = openSources[level];
    const range = openRanges[level];
    if (isEveryKept(range, inner.range)) return;
    openRanges[level - 1][openSteps[level - 1] >> 1] =
      openKinds[level] === 1 ? createTuple(range) : createChangedFunction(inner, range);
  };
  let open = 0;
  for (let offset = 0; offset < located.length; offset += 2 + located[offset + 1]) {
    const target = page.edges[start + located[offset]];
    const depth = located[offset + 1] - 1;
    let common = 0;
    while (common < open && common < depth && openSteps[common] === located[offset + 2 + common]) {
      common++;
    }
    for (; open > common; open--) closeLevel(open);
    for (; open < depth; open++) {
      const step = located[offset + 2 + open];
      const inner = toFiniteFunction(openRanges[open][step >> 1]);
      openSteps[open] = step;
      openSources[open + 1] = inner;
      openRanges[open + 1] = inner.range.slice();
      openKinds[open + 1] = located[offset + 3 + open] & 1;
    }
    const range = openRanges[open];
    const position = located[offset + 2 + depth] >> 1;
    range[position] = target > 0 ? renameRef(range[position], target) : -target;
  }
  for (; open > 0; open--) closeLevel(open);
  return isEveryKept(openRanges[0], root.range)
    ? source
    : markCanonical(createChangedFunction(root, openRanges[0]));
};

const getFingerprintOf = (value: Value, hash: number) =>
  isUnfingerprintableHash(hash) ? 0 : getValueFingerprint(value);

interface Slots {
  records: (Value | undefined)[];
  sources: Value[];
  plans: (Int32Array | undefined)[];
  hashes: Int32Array;
  fingerprints: Int32Array;
  isInPlace: Uint8Array;
  count: number;
}

const createSlots = (size: number): Slots => ({
  // eslint-disable-next-line unicorn/no-new-array
  records: new Array<Value | undefined>(size),
  // eslint-disable-next-line unicorn/no-new-array
  sources: new Array<Value>(size),
  // eslint-disable-next-line unicorn/no-new-array
  plans: new Array<Int32Array | undefined>(size),
  hashes: new Int32Array(size),
  fingerprints: new Int32Array(size),
  isInPlace: new Uint8Array(size),
  count: 0,
});

const pushSlot = (
  slots: Slots,
  record: Value | undefined,
  source: Value,
  plan: Int32Array | undefined,
  hash: number,
  fingerprint: number,
  isInPlace: boolean,
) => {
  const offset = slots.count++;
  slots.hashes[offset] = hash;
  slots.fingerprints[offset] = fingerprint;
  slots.isInPlace[offset] = isInPlace ? 1 : 0;
  slots.records[offset] = record;
  slots.sources[offset] = source;
  slots.plans[offset] = plan;
};

const WEAK_CLASSES = new Set(["weakMap", "weakSet", "weakRef"]);

const ENTRY_CLASSES = new Set(["map", "set"]);

interface Path {
  steps: number[];
  located: number[];
  count: number;
}

const compareSteps = (located: number[], left: number, right: number) => {
  for (let index = 0; index < Math.min(located[left + 1], located[right + 1]); index++) {
    const difference = located[left + 2 + index] - located[right + 2 + index];
    if (difference !== 0) return difference;
  }
  return located[left + 1] - located[right + 1];
};

const sortLocated = (located: number[]) => {
  let isSorted = true;
  let previous = -1;
  for (let offset = 0; isSorted && offset < located.length; offset += 2 + located[offset + 1]) {
    isSorted = previous === -1 || compareSteps(located, previous, offset) <= 0;
    previous = offset;
  }
  if (isSorted) return located.slice();
  const starts: number[] = [];
  for (let offset = 0; offset < located.length; offset += 2 + located[offset + 1])
    starts.push(offset);
  // eslint-disable-next-line unicorn/no-new-array
  const sorted = new Array<number>(located.length);
  let sortedAt = 0;
  for (const start of starts.sort((left, right) => compareSteps(located, left, right))) {
    for (let index = start; index < start + 2 + located[start + 1]; index++) {
      sorted[sortedAt++] = located[index];
    }
  }
  return sorted;
};

const pushRef = (node: number, refs: number[], path: Path) => {
  refs.push(node);
  path.located.push(path.count++, path.steps.length);
  for (let index = 0; index < path.steps.length; index++) path.located.push(path.steps[index]);
};

const objectRef = (value: Value, realm: Realm, refs: number[], path: Path) => {
  if (getString(value, "type") === "object") {
    const id = getNumber(value, "id");
    if (id > realm.objects) pushRef(id, refs, path);
  }
};

const maybeRef = (value: Value, realm: Realm, refs: number[], path: Path) => {
  if (!isAbsentOrEmpty(value)) objectRef(value, realm, refs, path);
};

const environmentRef = (environment: Value, realm: Realm, refs: number[], path: Path) => {
  if (typeof environment !== "number")
    throw new TlaEvaluationError("An environment isn't a number");
  if (environment > realm.environments) pushRef(-environment, refs, path);
};

type Refs = (value: Value, realm: Realm, refs: number[], path: Path) => void;

const fieldRefs = (
  record: Value,
  field: string,
  realm: Realm,
  refs: number[],
  path: Path,
  getRefs: Refs,
) => {
  const value = get(record, field);
  path.steps.push(findFieldIndex(toFiniteFunction(record).domain, field) * 2);
  getRefs(value, realm, refs, path);
  path.steps.pop();
};

const tupleRefs = (list: Value, realm: Realm, refs: number[], path: Path, getRefs: Refs) => {
  const elements = getList(list);
  for (let index = 0; index < elements.length; index++) {
    path.steps.push(index * 2 + 1);
    getRefs(elements[index], realm, refs, path);
    path.steps.pop();
  }
};

const valueRefs = (list: Value, realm: Realm, refs: number[], path: Path) =>
  tupleRefs(list, realm, refs, path, maybeRef);

const elementRefs = (element: Value, realm: Realm, refs: number[], path: Path) => {
  fieldRefs(element, "value", realm, refs, path, maybeRef);
  fieldRefs(element, "get", realm, refs, path, maybeRef);
  fieldRefs(element, "set", realm, refs, path, maybeRef);
  if (!hasField(element, "init")) return;
  if (
    getList(get(element, "decorators")).length > 0 ||
    !isModelValue(get(element, "extra"), "Empty")
  ) {
    throw createUnkeptError("a decorated class element");
  }
  fieldRefs(element, "init", realm, refs, path, maybeRef);
  fieldRefs(element, "initializers", realm, refs, path, valueRefs);
};

const elementListRefs = (list: Value, realm: Realm, refs: number[], path: Path) =>
  tupleRefs(list, realm, refs, path, elementRefs);

const PLAIN_CLASSES = new Set([
  "ordinary",
  "array",
  "error",
  "boolean",
  "number",
  "string",
  "date",
  "bigint",
  "symbol",
  "namespace",
  "regexp",
  "arrayBuffer",
]);

const VIEW_CLASSES = new Set(["typedArray", "dataView"]);

const INTL_CLASSES = new Set([
  "intlCollator",
  "intlDateTimeFormat",
  "intlDisplayNames",
  "intlDurationFormat",
  "intlListFormat",
  "intlLocale",
  "intlNumberFormat",
  "intlPluralRules",
  "intlRelativeTimeFormat",
  "intlSegmenter",
  "intlSegments",
  "intlSegmentIterator",
]);

const INTL_SLOTS = ["boundFormat", "boundCompare", "segmenter"];

const OBJECT_DATA_BUILTINS = new Set([
  "Promise resolveFunction",
  "Promise rejectFunction",
  "Promise capabilityExecutor",
  "Module createTask",
  "Module hostGlobal",
  "Module hrtimeGet",
  "Module asyncResourceGet",
  "Module textEncoderGet",
  "Module performanceNow",
  "Module replaceableGet",
  "Module replaceableSet",
  "Module abortControllerGet",
  "Module messageChannelConstruct",
  "Module messagePortGet",
  "Intl DateTimeFormat.boundFormat",
  "Intl NumberFormat.boundFormat",
  "Intl Collator.boundCompare",
  "Module getBuiltinModule",
]);

const BUILTIN_SLOTS = ["constructor", "data", "id", "initialName", "realm"];

const getDomain = (record: Value) =>
  toFiniteFunction(record)
    .domain.map((key) => String(key))
    .sort();

const isObjectDataBuiltin = (slots: Value) =>
  OBJECT_DATA_BUILTINS.has(getList(get(slots, "id")).map(String).join(" "));

const isAsyncResourceBuiltin = (slots: Value) =>
  getList(get(slots, "id")).map(String).join(" ") === "Module asyncResource";

const DEFAULT_CONSTRUCTOR_SLOTS = [
  ...BUILTIN_SLOTS,
  "ctorKind",
  "fields",
  "initializers",
  "privateMethods",
  "sourceText",
].sort();

const isDefaultConstructor = (slots: Value) => {
  const id = getList(get(slots, "id"));
  return id.length === 2 && id[0] === "Class" && id[1] === "default";
};

const NAMED_BUILTINS = new Set([
  "Module hostStop",
  "Module hostMethodGet",
  "Module hostQuietConstructor",
  "Module require",
  "Module streamGet",
  "RegExp constructor",
  "Module domGet",
  "Module domSet",
  "Module domHas",
]);

const isNamedBuiltin = (slots: Value) =>
  NAMED_BUILTINS.has(getList(get(slots, "id")).map(String).join(" "));

const isPlainBuiltin = (slots: Value) =>
  getDomain(slots).join() === BUILTIN_SLOTS.join() &&
  (isObjectDataBuiltin(slots) ||
    isAsyncResourceBuiltin(slots) ||
    isNamedBuiltin(slots) ||
    isModelValue(get(slots, "data"), "Empty"));

const classElementRefs = (slots: Value, realm: Realm, refs: number[], path: Path) => {
  fieldRefs(slots, "fields", realm, refs, path, elementListRefs);
  fieldRefs(slots, "privateMethods", realm, refs, path, elementListRefs);
  if (!isModelValue(get(slots, "initializers"), "Empty")) {
    fieldRefs(slots, "initializers", realm, refs, path, valueRefs);
  }
};

const mapEntryRefs = (entry: Value, realm: Realm, refs: number[], path: Path) => {
  if (isModelValue(entry, "Empty")) return;
  fieldRefs(entry, "key", realm, refs, path, maybeRef);
  fieldRefs(entry, "value", realm, refs, path, maybeRef);
};

const mapDataRefs = (list: Value, realm: Realm, refs: number[], path: Path) =>
  tupleRefs(list, realm, refs, path, mapEntryRefs);

const asyncResourceRefs = (data: Value, realm: Realm, refs: number[], path: Path) => {
  fieldRefs(data, "run", realm, refs, path, objectRef);
  fieldRefs(data, "destroy", realm, refs, path, objectRef);
};

const slotRefs = (object: Value, realm: Realm, refs: number[], path: Path) => {
  const objectClass = getString(object, "class");
  const slots = get(object, "slots");
  path.steps.push(findFieldIndex(toFiniteFunction(object).domain, "slots") * 2);
  if (PLAIN_CLASSES.has(objectClass)) {
    if (hasField(slots, "initializers")) {
      fieldRefs(slots, "initializers", realm, refs, path, valueRefs);
    }
  } else if (objectClass === "function") {
    fieldRefs(slots, "env", realm, refs, path, environmentRef);
    fieldRefs(slots, "home", realm, refs, path, maybeRef);
    classElementRefs(slots, realm, refs, path);
  } else if (objectClass === "bound") {
    fieldRefs(slots, "target", realm, refs, path, objectRef);
    fieldRefs(slots, "this", realm, refs, path, maybeRef);
    fieldRefs(slots, "args", realm, refs, path, valueRefs);
  } else if (objectClass === "map") {
    fieldRefs(slots, "mapData", realm, refs, path, mapDataRefs);
  } else if (objectClass === "set") {
    fieldRefs(slots, "setData", realm, refs, path, valueRefs);
  } else if (VIEW_CLASSES.has(objectClass)) {
    fieldRefs(slots, "buffer", realm, refs, path, maybeRef);
  } else if (INTL_CLASSES.has(objectClass)) {
    for (const field of INTL_SLOTS) {
      if (hasField(slots, field)) fieldRefs(slots, field, realm, refs, path, maybeRef);
    }
  } else if (objectClass === "proxy") {
    fieldRefs(slots, "target", realm, refs, path, maybeRef);
    fieldRefs(slots, "handler", realm, refs, path, maybeRef);
  } else if (objectClass === "promise") {
    if (getString(slots, "state") === "pending") throw createUnkeptError("a pending promise");
    fieldRefs(slots, "result", realm, refs, path, maybeRef);
  } else if (objectClass === "cell" && getDomain(slots).join() === "promise") {
    fieldRefs(slots, "promise", realm, refs, path, maybeRef);
  } else if (objectClass === "cell" && getDomain(slots).join() === "reject,resolve") {
    fieldRefs(slots, "resolve", realm, refs, path, maybeRef);
    fieldRefs(slots, "reject", realm, refs, path, maybeRef);
  } else if (objectClass === "cell" && getDomain(slots).join() === "value") {
    fieldRefs(slots, "value", realm, refs, path, maybeRef);
  } else if (objectClass === "weakMap" || objectClass === "weakSet" || objectClass === "weakRef") {
  } else if (objectClass === "finalizationRegistry" && getList(get(slots, "cells")).length === 0) {
    fieldRefs(slots, "cleanupCallback", realm, refs, path, objectRef);
  } else if (objectClass === "builtin" && isPlainBuiltin(slots)) {
    if (isObjectDataBuiltin(slots)) fieldRefs(slots, "data", realm, refs, path, objectRef);
    if (isAsyncResourceBuiltin(slots)) {
      fieldRefs(slots, "data", realm, refs, path, asyncResourceRefs);
    }
  } else if (
    objectClass === "builtin" &&
    isDefaultConstructor(slots) &&
    getDomain(slots).join() === DEFAULT_CONSTRUCTOR_SLOTS.join()
  ) {
    classElementRefs(slots, realm, refs, path);
  } else {
    throw createUnkeptError(`an object of class ${objectClass}`);
  }
  path.steps.pop();
};

const getIndex = (key: Value) =>
  getList(get(key, "value")).reduce<number>((total, unit) => total * 10 + Number(unit) - 48, 0);

const KEY_TYPES = ["string", "symbol"];

const descriptorRefs = (descriptor: Value, realm: Realm, refs: number[], path: Path) => {
  fieldRefs(descriptor, "value", realm, refs, path, maybeRef);
  fieldRefs(descriptor, "get", realm, refs, path, maybeRef);
  fieldRefs(descriptor, "set", realm, refs, path, maybeRef);
};

const positionRefs = (
  holder: FunctionValue,
  position: number,
  realm: Realm,
  refs: number[],
  path: Path,
  getRefs: Refs,
) => {
  path.steps.push(position * 2);
  getRefs(holder.range[position], realm, refs, path);
  path.steps.pop();
};

const bucketRefs = (value: Value, realm: Realm, refs: number[], path: Path) => {
  const bucket = toFiniteFunction(value);
  let previous = -Infinity;
  let isInOrder = true;
  for (let position = 0; position < bucket.domain.length && isInOrder; position++) {
    const keyIndex = getIndex(bucket.domain[position]);
    isInOrder = keyIndex >= previous;
    previous = keyIndex;
  }
  if (isInOrder) {
    for (let position = 0; position < bucket.range.length; position++) {
      positionRefs(bucket, position, realm, refs, path, descriptorRefs);
    }
    return;
  }
  for (const pair of bucket.domain
    .map((key, position) => ({ index: getIndex(key), position }))
    .sort((left, right) => left.index - right.index))
    positionRefs(bucket, pair.position, realm, refs, path, descriptorRefs);
};

const objectRefs = (object: Value, realm: Realm, refs: number[], path: Path) => {
  fieldRefs(object, "proto", realm, refs, path, maybeRef);
  const props = toFiniteFunction(get(object, "props"));
  path.steps.push(findFieldIndex(toFiniteFunction(object).domain, "props") * 2);
  let namedPosition = -1;
  let isAscending = true;
  let previousBucket = -Infinity;
  for (let position = 0; position < props.domain.length; position++) {
    const bucket = props.domain[position];
    if (bucket === NAMED_BUCKET) namedPosition = position;
    else {
      if (Number(bucket) < previousBucket) isAscending = false;
      previousBucket = Number(bucket);
    }
  }
  if (isAscending) {
    for (let position = 0; position < props.domain.length; position++) {
      if (props.domain[position] !== NAMED_BUCKET) {
        positionRefs(props, position, realm, refs, path, bucketRefs);
      }
    }
  } else {
    for (const entry of props.domain
      .map((bucket, position) => ({ bucket, position }))
      .filter((innerEntry) => innerEntry.bucket !== NAMED_BUCKET)
      .sort((left, right) => Number(left.bucket) - Number(right.bucket)))
      positionRefs(props, entry.position, realm, refs, path, bucketRefs);
  }
  const keys = getList(get(object, "keys"));
  for (const type of KEY_TYPES) {
    for (let index = 0; index < keys.length; index++) {
      if (getString(keys[index], "type") !== type) continue;
      if (namedPosition === -1) throw new TlaEvaluationError("A key has no bucket");
      const named = toFiniteFunction(props.range[namedPosition]);
      path.steps.push(namedPosition * 2);
      positionRefs(named, getKeyPosition(named, keys[index]), realm, refs, path, descriptorRefs);
      path.steps.pop();
    }
  }
  path.steps.pop();
  fieldRefs(object, "privs", realm, refs, path, elementListRefs);
  slotRefs(object, realm, refs, path);
};

const compareUnits = (left: Value[], right: Value[]) => {
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    if (left[index] !== right[index]) return Number(left[index]) - Number(right[index]);
  }
  return left.length - right.length;
};

const bindingValueRefs = (binding: Value, realm: Realm, refs: number[], path: Path) =>
  fieldRefs(binding, "value", realm, refs, path, maybeRef);

const bindingRefs = (bindings: Value, realm: Realm, refs: number[], path: Path) => {
  const functionValue = toFiniteFunction(bindings);
  for (const entry of functionValue.domain
    .map((name, position) => ({ units: getList(name), position }))
    .sort((left, right) => compareUnits(left.units, right.units)))
    positionRefs(functionValue, entry.position, realm, refs, path, bindingValueRefs);
};

const environmentRefs = (environment: Value, realm: Realm, refs: number[], path: Path) => {
  fieldRefs(environment, "outer", realm, refs, path, environmentRef);
  const kind = getString(environment, "kind");
  if (kind === "declarative" || kind === "catch") {
    fieldRefs(environment, "b", realm, refs, path, bindingRefs);
  } else if (kind === "function") {
    fieldRefs(environment, "b", realm, refs, path, bindingRefs);
    fieldRefs(environment, "this", realm, refs, path, maybeRef);
    fieldRefs(environment, "fn", realm, refs, path, objectRef);
    fieldRefs(environment, "newTarget", realm, refs, path, maybeRef);
  } else if (kind === "object") fieldRefs(environment, "obj", realm, refs, path, objectRef);
  else if (kind === "global") fieldRefs(environment, "this", realm, refs, path, maybeRef);
  else if (kind === "module") fieldRefs(environment, "b", realm, refs, path, bindingRefs);
  else throw createUnkeptError(`an environment of kind ${kind}`);
};

const moduleRefs = (module: Value, realm: Realm, refs: number[], path: Path) => {
  const environment = get(module, "env");
  if (environment !== 0) environmentRef(environment, realm, refs, path);
  for (const field of ["namespace", "deferredNamespace", "meta", "value", "moduleSource", "error"])
    maybeRef(get(module, field), realm, refs, path);
  const capability = get(module, "capability");
  if (isModelValue(capability, "Empty")) return;
  objectRef(get(capability, "promise"), realm, refs, path);
  maybeRef(get(capability, "resolve"), realm, refs, path);
  maybeRef(get(capability, "reject"), realm, refs, path);
};

const IN_PLACE = 1;
const EDGES_UNMOVED = 2;
const BY_RECORD = 4;

interface HeapWalk {
  numbers: Int32Array;
  nodes: Int32Array;
  flags: Uint8Array;
  starts: Int32Array;
  ends: Int32Array;
  renamed: Int32Array;
  renamedCount: number;
}

const createHeapWalk = (size: number): HeapWalk => ({
  numbers: new Int32Array(size),
  nodes: new Int32Array(size),
  flags: new Uint8Array(size),
  starts: new Int32Array(size),
  ends: new Int32Array(size),
  renamed: new Int32Array(4 * size),
  renamedCount: 0,
});

const OBJECT_WALK = createHeapWalk(0);
const ENVIRONMENT_WALK = createHeapWalk(0);

const resetHeapWalk = (walk: HeapWalk, size: number) => {
  if (walk.numbers.length <= size) Object.assign(walk, createHeapWalk(2 * size + 1));
  else {
    walk.numbers.fill(0, 0, size + 1);
    walk.nodes.fill(0, 0, size + 1);
    walk.flags.fill(0, 0, size + 1);
    walk.starts.fill(0, 0, size + 1);
    walk.ends.fill(0, 0, size + 1);
  }
  walk.renamedCount = 0;
  return walk;
};

const NULL = createRecord([["type", "null"]]);

interface WalkLog {
  state: Value | undefined;
  realm: Realm;
  objectCount: number;
  environmentCount: number;
  weakMaps: Int32Array;
  weakNodes: Int32Array;
}

/** A canonical state's empty output, which keeps the log of the walk that made it for its steps. */
export class CanonicalOut implements FunctionValue {
  readonly kind = "Function";
  domain: Value[] = [];
  range: Value[] = [];
  hash: number;
  fingerprint: number;
  writtenKeys: Value[] | undefined = undefined;
  functionClass: FunctionValue["functionClass"];
  shape: number;
  flags: number;
  log: WalkLog;

  constructor(empty: FunctionValue, log: WalkLog) {
    this.hash = empty.hash;
    this.fingerprint = empty.fingerprint;
    this.functionClass = empty.functionClass;
    this.shape = empty.shape;
    this.flags = empty.flags;
    this.log = log;
  }
}

const isSameRecord = (record: Value | undefined, page: CanonicalPage, slot: number) =>
  record !== undefined &&
  (record === page.records[slot] || valuesEqual(record, getPageRecord(page, slot)));

/** A canonical output read from another worker, with the log of the walk that made its state. */
export const createCanonicalOut = (
  numbers: Int32Array,
  weakMaps: Int32Array,
  weakNodes: Int32Array,
) =>
  new CanonicalOut(toFiniteFunction(createTuple([])), {
    state: undefined,
    realm: { objects: numbers[0], environments: numbers[1] },
    objectCount: numbers[2],
    environmentCount: numbers[3],
    weakMaps,
    weakNodes,
  });

export const getCanonicalOutNumbers = (out: CanonicalOut) =>
  Int32Array.of(
    out.log.realm.objects,
    out.log.realm.environments,
    out.log.objectCount,
    out.log.environmentCount,
  );

/** Gives each canonical output read from another worker the state whose steps its log is for. */
export const attachWalkLogs = (state: Value[]) => {
  for (const value of state) {
    if (!isRecordValue(value)) continue;
    const index = findFieldIndex(value.domain, "out");
    const out = index === -1 ? undefined : value.range[index];
    if (out instanceof CanonicalOut && out.log.state === undefined) out.log.state = value;
  }
};

const STEP_FIELDS = new Set(["objs", "envs", "envsHeld", "written", "writeMark", "out"]);

const getSlotEdges = (page: CanonicalPage, slot: number) =>
  page.edges.subarray(page.edges[EDGE_STARTS + slot], page.edges[EDGE_STARTS + slot + 1]);

const areSameEdges = (refs: number[], edges: Int32Array) =>
  refs.length === edges.length && refs.every((ref, index) => ref === edges[index]);

const getWeakKeyNumberOf = (key: Value, realm: Realm, getObjectNumber: (id: number) => number) => {
  if (getString(key, "type") !== "object")
    throw createUnkeptError("a weak collection keyed by a symbol");
  const id = getNumber(key, "id");
  const number = getObjectNumber(id);
  return id <= realm.objects ? id : number === 0 ? undefined : number;
};

const createRenamer = (
  realm: Realm,
  getNew: (node: number) => number,
  getWeakKeyNumber: (key: Value) => number | undefined,
  markPositionsMoved: () => void,
) => {
  const renameValue = (value: Value): Value => {
    if (getString(value, "type") !== "object") return value;
    const id = getNumber(value, "id");
    return id <= realm.objects ? value : renameRef(value, getNew(id));
  };
  const renameMaybe = (value: Value) => (isAbsentOrEmpty(value) ? value : renameValue(value));
  const renameEnvironment = (environment: Value) =>
    typeof environment === "number" && environment > realm.environments
      ? getNew(-environment)
      : environment;
  const renameValues = (list: Value) => mapTuple(list, renameMaybe);
  const descriptorChanges = { value: renameMaybe, get: renameMaybe, set: renameMaybe };
  const renameDescriptor = (descriptor: Value) => except(descriptor, descriptorChanges);
  const initChanges = { init: renameMaybe, initializers: renameValues };
  const renameElement = (element: Value) => {
    const renamed = except(element, descriptorChanges);
    return hasField(element, "init") ? except(renamed, initChanges) : renamed;
  };
  const renameElements = (list: Value) => mapTuple(list, renameElement);
  const renameInitializers = (inner: Value) =>
    isModelValue(inner, "Empty") ? inner : renameValues(inner);
  const plainChanges = {
    initializers: renameValues,
    trace: (trace: Value) => toRecord(trace, [["dropped", true]]),
  };
  const viewChanges = { buffer: renameMaybe };
  const intlChanges = Object.fromEntries(INTL_SLOTS.map((field) => [field, renameMaybe]));
  const functionChanges = {
    env: renameEnvironment,
    home: renameMaybe,
    fields: renameElements,
    privateMethods: renameElements,
    initializers: renameInitializers,
  };
  const renameSlots = (object: Value) => {
    const objectClass = getString(object, "class");
    const slots = get(object, "slots");
    if (PLAIN_CLASSES.has(objectClass)) return except(slots, plainChanges);
    if (VIEW_CLASSES.has(objectClass)) return except(slots, viewChanges);
    if (INTL_CLASSES.has(objectClass)) return except(slots, intlChanges);
    switch (objectClass) {
      case "function":
        return except(slots, functionChanges);
      case "bound":
        return except(slots, { target: renameValue, this: renameMaybe, args: renameValues });
      case "map":
        return except(slots, {
          mapData: (inner) =>
            toTuple(
              inner,
              getList(inner)
                .filter((entry) => !isModelValue(entry, "Empty"))
                .map((entry) =>
                  toRecord(entry, [
                    ["key", renameMaybe(get(entry, "key"))],
                    ["value", renameMaybe(get(entry, "value"))],
                  ]),
                ),
            ),
        });
      case "set":
        return except(slots, {
          setData: (inner) =>
            toTuple(
              inner,
              getList(inner)
                .filter((entry) => !isModelValue(entry, "Empty"))
                .map(renameMaybe),
            ),
        });
      case "weakMap":
        return except(slots, {
          weakMapData: (inner) => {
            const data = toFiniteFunction(inner);
            const domain: Value[] = [];
            const range: Value[] = [];
            let isOrderKept = true;
            for (let position = 0; position < data.domain.length; position++) {
              const key = data.domain[position];
              const keyNumber = getWeakKeyNumber(key);
              if (keyNumber === undefined) continue;
              if (keyNumber !== getNumber(key, "id")) isOrderKept = false;
              domain.push(renameValue(key));
              range.push(renameMaybe(data.range[position]));
            }
            return isOrderKept
              ? createSortedFunction(domain, range)
              : createFunction(
                  domain.map((key, position): [Value, Value] => [key, range[position]]),
                );
          },
        });
      case "weakRef":
        return except(slots, {
          weakRefTarget: (target) => {
            if (getWeakKeyNumber(target) === undefined)
              throw createUnkeptError("a WeakRef whose target nothing else reaches");
            return renameValue(target);
          },
        });
      case "finalizationRegistry":
        return except(slots, { cleanupCallback: renameValue });
      case "weakSet":
        return except(slots, {
          weakSetData: (inner) =>
            createSet(
              toFiniteSet(inner)
                .elements.filter((key) => getWeakKeyNumber(key) !== undefined)
                .map(renameValue),
            ),
        });
      case "promise":
        return except(slots, { result: renameMaybe });
      case "cell":
        return mapRange(slots, renameMaybe);
      case "builtin":
        return isDefaultConstructor(slots) && hasField(slots, "fields")
          ? except(slots, {
              fields: renameElements,
              privateMethods: renameElements,
              initializers: renameInitializers,
            })
          : isObjectDataBuiltin(slots)
            ? except(slots, { data: renameValue })
            : isAsyncResourceBuiltin(slots)
              ? except(slots, {
                  data: (data) => except(data, { run: renameValue, destroy: renameValue }),
                })
              : slots;
      default:
        return except(slots, { target: renameMaybe, handler: renameMaybe });
    }
  };
  const renameProps = (props: Value) => {
    const buckets = toFiniteFunction(props);
    let range: Value[] | undefined;
    let isEmptied = false;
    for (let position = 0; position < buckets.range.length; position++) {
      const bucket = buckets.range[position];
      if (toFiniteFunction(bucket).domain.length === 0) {
        isEmptied = true;
        continue;
      }
      const renamed = mapRange(bucket, renameDescriptor);
      if (renamed === bucket) continue;
      range ??= buckets.range.slice();
      range[position] = renamed;
    }
    if (!isEmptied) {
      return range === undefined && buckets.writtenKeys === undefined
        ? buckets
        : createChangedFunction(buckets, range ?? buckets.range.slice());
    }
    markPositionsMoved();
    const renamedBuckets = range ?? buckets.range;
    const keys: Value[] = [];
    const kept: Value[] = [];
    for (let position = 0; position < renamedBuckets.length; position++) {
      if (toFiniteFunction(renamedBuckets[position]).domain.length === 0) continue;
      keys.push(buckets.domain[position]);
      kept.push(renamedBuckets[position]);
    }
    return setFunctionClass(createSortedFunction(keys, kept), buckets.functionClass);
  };
  const objectChanges = {
    proto: renameMaybe,
    props: renameProps,
    privs: renameElements,
    slots: (_slots: Value, object: Value) => renameSlots(object),
  };
  const renameObject = (object: Value) => except(object, objectChanges);
  const bindingChanges = { value: renameMaybe };
  const renameBinding = (binding: Value) => except(binding, bindingChanges);
  const renameBindings = (bindings: Value) => mapRange(bindings, renameBinding);
  const declarativeChanges = { outer: renameEnvironment, b: renameBindings };
  const functionEnvironmentChanges = {
    outer: renameEnvironment,
    b: renameBindings,
    this: renameMaybe,
    fn: renameValue,
    newTarget: renameMaybe,
  };
  const objectEnvironmentChanges = { outer: renameEnvironment, obj: renameValue };
  const globalChanges = { outer: renameEnvironment, this: renameMaybe };
  const renameEnvironmentRecord = (environment: Value) => {
    const kind = getString(environment, "kind");
    return except(
      environment,
      kind === "declarative" || kind === "catch" || kind === "module"
        ? declarativeChanges
        : kind === "function"
          ? functionEnvironmentChanges
          : kind === "object"
            ? objectEnvironmentChanges
            : globalChanges,
    );
  };
  return { renameValue, renameMaybe, renameEnvironment, renameObject, renameEnvironmentRecord };
};

const canonicalStateOf = (state: Value, initial: Value, isIncremental: boolean): Value => {
  const isEmptyList = (field: string) => getList(get(state, field)).length === 0;
  if (
    !isEmptyList("jobs") ||
    !isEmptyList("tasks") ||
    !valuesEqual(get(state, "callers"), NULL) ||
    getList(get(state, "realms")).length > 1 ||
    !isEmptyList("waiters") ||
    !isEmptyList("disposables")
  ) {
    throw createUnkeptError("pending work");
  }
  const required = toFiniteFunction(get(state, "required"));
  if (required.range.some((entry) => get(entry, "loaded") !== true)) {
    throw createUnkeptError("a module that require is loading");
  }
  const objs = get(state, "objs");
  const envs = get(state, "envs");
  const initialObjs = get(initial, "objs");
  const realm = {
    objects: getNumber(initialObjs, "size"),
    environments: getNumber(get(initial, "envs"), "size"),
  };
  const pages = getList(get(objs, "pages"));
  const initialPages = getList(get(initialObjs, "pages"));
  const getObject = createHeapReader(objs);
  const getInitialObject = createHeapReader(initialObjs);
  const getEnvironment = createHeapReader(envs);
  const environmentPages = getList(get(envs, "pages"));
  const getCanonicalPages = (heapPages: Value[]) =>
    heapPages.map((page) =>
      isIncremental &&
      isCanonicalPage(page) &&
      page.edges[0] === realm.objects &&
      page.edges[1] === realm.environments
        ? page
        : undefined,
    );
  const objectCanonicalPages = getCanonicalPages(pages);
  const environmentCanonicalPages = getCanonicalPages(environmentPages);
  const getSlot = (node: number) => ((node > 0 ? node : -node) - 1) & (PAGE_SIZE - 1);
  const getPage = (node: number) => {
    const page = (node > 0 ? objectCanonicalPages : environmentCanonicalPages)[
      ((node > 0 ? node : -node) - 1) >> PAGE_BITS
    ];
    return page === undefined || isWrittenSlot(page, getSlot(node)) ? undefined : page;
  };
  const findReusedLog = () => {
    if (!isIncremental) return undefined;
    const out = get(state, "out");
    const fromLog = out instanceof CanonicalOut ? out.log : undefined;
    const from = fromLog?.state;
    if (fromLog === undefined || from === undefined)
      return noteFallback("the start has no walk log");
    const fromObjs = get(from, "objs");
    if (
      fromLog.realm.objects !== realm.objects ||
      fromLog.realm.environments !== realm.environments ||
      toFiniteFunction(from).domain.length !== toFiniteFunction(state).domain.length
    ) {
      return noteFallback("the realm or the fields differ");
    }
    const changedField = toFiniteFunction(state).domain.find(
      (field) =>
        !STEP_FIELDS.has(String(field)) &&
        !valuesEqual(get(state, String(field)), get(from, String(field))),
    );
    if (changedField !== undefined) return noteFallback(`the step changed ${String(changedField)}`);
    const written: number[] = [];
    const findWritten = (
      heapPages: Value[],
      fromPages: Value[],
      bound: number,
      sign: number,
      getRecord: (index: number) => Value,
      getRefs: (record: Value, refs: number[]) => void,
    ) => {
      for (let position = 0; position < fromPages.length; position++) {
        const page = heapPages[position];
        const fromPage = fromPages[position];
        if (page === fromPage) continue;
        if (!isCanonicalPage(fromPage)) {
          noteFallback("the start's page isn't canonical");
          return false;
        }
        const isDerived = isCanonicalPage(page) && page.edges === fromPage.edges;
        const records = isDerived ? undefined : getList(page);
        if (records !== undefined && records.length < fromPage.records.length) {
          noteFallback("the step freed what the start held");
          return false;
        }
        for (let slot = 0; slot < fromPage.records.length; slot++) {
          if (
            isDerived ? !isWrittenSlot(page, slot) : isSameRecord(records?.[slot], fromPage, slot)
          ) {
            continue;
          }
          const id = position * PAGE_SIZE + slot + 1;
          if (sign > 0 ? id <= realm.objects : id <= 0) {
            noteFallback("the step wrote a realm object");
            return false;
          }
          if (id > bound) continue;
          const refs: number[] = [];
          getRefs(getRecord(id), refs);
          if (!areSameEdges(refs, getSlotEdges(fromPage, slot))) {
            noteFallback(
              `the step changed the edges of a ${sign > 0 ? String(get(getRecord(id), "class")) : "environment"}`,
            );
            return false;
          }
          written.push(sign * id);
        }
      }
      return true;
    };
    const path: Path = { steps: [], located: [], count: 0 };
    const fromObjectPages = getList(get(fromObjs, "pages"));
    const fromEnvironmentPages = getList(get(get(from, "envs"), "pages"));
    const isObjectsKept = findWritten(
      pages,
      fromObjectPages,
      realm.objects + fromLog.objectCount,
      1,
      getObject,
      (record, refs) => objectRefs(record, realm, refs, path),
    );
    const isEnvironmentsKept =
      isObjectsKept &&
      findWritten(
        environmentPages,
        fromEnvironmentPages,
        realm.environments + fromLog.environmentCount,
        -1,
        getEnvironment,
        (record, refs) => environmentRefs(record, realm, refs, path),
      );
    return isEnvironmentsKept
      ? {
          log: fromLog,
          written,
          fromObjectPages,
          fromEnvironmentPages,
          getFromObject: createHeapReader(fromObjs),
          fromObjectSize: getNumber(fromObjs, "size"),
        }
      : undefined;
  };
  const reused = findReusedLog();
  let isWeakRegionMoved = false;
  const objectBound = reused === undefined ? 0 : realm.objects + reused.log.objectCount;
  const environmentBound =
    reused === undefined ? 0 : realm.environments + reused.log.environmentCount;
  const changed: number[] = [];
  for (let position = 0; reused === undefined && position < initialPages.length; position++) {
    const page = initialPages[position];
    if (pages[position] === page) continue;
    const high = Math.min((position + 1) * PAGE_SIZE, realm.objects);
    for (let id = position * PAGE_SIZE + 1; id <= high; id++) {
      if (!valuesEqual(getObject(id), getInitialObject(id))) changed.push(id);
    }
  }
  const objectWalk = resetHeapWalk(OBJECT_WALK, getNumber(objs, "size"));
  const environmentWalk = resetHeapWalk(ENVIRONMENT_WALK, getNumber(envs, "size"));
  const order: number[] = [];
  const weakMaps: number[] = [];
  const objectNumbers = objectWalk.numbers;
  const environmentNumbers = environmentWalk.numbers;
  let objectCount = 0;
  let environmentCount = 0;
  const reach = (node: number) => {
    if (node > 0) {
      if (node <= objectBound) return node;
      if (objectNumbers[node] !== 0) return objectNumbers[node];
      const number = realm.objects + ++objectCount;
      objectNumbers[node] = number;
      if (reused !== undefined && node <= reused.fromObjectSize && number !== node) {
        isWeakRegionMoved = true;
      }
      objectWalk.nodes[number] = node;
      order.push(node);
      return number;
    }
    if (-node <= environmentBound) return -node;
    if (environmentNumbers[-node] !== 0) return environmentNumbers[-node];
    const number = realm.environments + ++environmentCount;
    environmentNumbers[-node] = number;
    environmentWalk.nodes[number] = node;
    order.push(node);
    return number;
  };
  const getObjectNumber = (node: number) =>
    node > realm.objects && node <= objectBound ? node : objectNumbers[node];
  const getEnvironmentNumber = (environment: number) =>
    environment > realm.environments && environment <= environmentBound
      ? environment
      : environmentNumbers[environment];
  const reachEdges = (
    walk: HeapWalk,
    number: number,
    array: ArrayLike<number>,
    first: number,
    end: number,
  ) => {
    if (walk.renamedCount + end - first > walk.renamed.length) {
      const grown = new Int32Array(2 * (walk.renamedCount + end - first));
      grown.set(walk.renamed);
      walk.renamed = grown;
    }
    const renamed = walk.renamed;
    let offset = walk.renamedCount;
    let isEveryUnmoved = true;
    for (let index = first; index < end; index++) {
      const target = array[index];
      const targetNumber = reach(target);
      if (target > 0) {
        if (targetNumber !== target) isEveryUnmoved = false;
        renamed[offset++] = targetNumber;
      } else {
        if (targetNumber !== -target) isEveryUnmoved = false;
        renamed[offset++] = -targetNumber;
      }
    }
    walk.starts[number] = walk.renamedCount;
    walk.ends[number] = offset;
    walk.renamedCount = offset;
    return isEveryUnmoved ? EDGES_UNMOVED : 0;
  };
  const walkedLocations = new Map<number, number[] | undefined>();
  const refs: number[] = [];
  const path: Path = { steps: [], located: [], count: 0 };
  const weakNodes: number[] = [];
  let isMainWalk = true;
  const walkNode = (node: number, number: number) => {
    const walk = node > 0 ? objectWalk : environmentWalk;
    const page = getPage(node);
    let isWeakMap = false;
    let isWeak = false;
    let flags = 0;
    if (page === undefined) {
      refs.length = 0;
      if (node < 0) environmentRefs(getEnvironment(-node), realm, refs, path);
      else {
        const object = getObject(node);
        objectRefs(object, realm, refs, path);
        isWeakMap = getString(object, "class") === "weakMap";
        isWeak = WEAK_CLASSES.has(getString(object, "class"));
      }
      walkedLocations.set(node, sortLocated(path.located));
      path.located.length = 0;
      path.count = 0;
      flags = BY_RECORD | reachEdges(walk, number, refs, 0, refs.length);
    } else {
      const slot = getSlot(node);
      const edgeStart = EDGE_STARTS + slot;
      flags = reachEdges(
        walk,
        number,
        page.edges,
        page.edges[edgeStart],
        page.edges[edgeStart + 1],
      );
      isWeakMap = hasSlotBit(page.edges, WEAK_MAP_BITS, slot);
      isWeak = node > 0 && hasSlotBit(page.edges, WEAK_CLASS_BITS, slot);
    }
    if (isWeak && isMainWalk) weakNodes.push(number);
    const isInPlace = (flags & EDGES_UNMOVED) !== 0 && (node > 0 ? node : -node) === number;
    walk.flags[number] = flags | (isInPlace ? IN_PLACE : 0);
    return isWeakMap;
  };
  const roots: number[] = [];
  const rootPath: Path = { steps: [], located: [], count: 0 };
  let moduleRefsFirst = 0;
  let moduleRefsEnd = 0;
  if (reused === undefined) {
    for (let environment = 1; environment <= realm.environments; environment++) {
      environmentWalk.nodes[environment] = -environment;
      walkNode(-environment, environment);
    }
    for (const id of changed) {
      objectWalk.nodes[id] = id;
      walkNode(id, id);
    }
    const templates = toFiniteFunction(get(state, "templates"));
    for (const entry of templates.domain
      .map((key, position) => ({ key: Number(key), value: templates.range[position] }))
      .sort((left, right) => left.key - right.key))
      objectRef(entry.value, realm, roots, rootPath);
    moduleRefsFirst = roots.length;
    for (const module of getList(get(state, "modules"))) moduleRefs(module, realm, roots, rootPath);
    moduleRefsEnd = roots.length;
    for (const pair of required.domain
      .map((file, position) => ({ file: Number(file), entry: required.range[position] }))
      .sort((left, right) => left.file - right.file))
      objectRef(get(pair.entry, "module"), realm, roots, rootPath);
    maybeRef(get(state, "hostHandler"), realm, roots, rootPath);
    maybeRef(get(state, "hostImport"), realm, roots, rootPath);
    for (const item of roots) reach(item);
  } else {
    objectCount = reused.log.objectCount;
    environmentCount = reused.log.environmentCount;
    for (const node of reused.written) {
      if (node > 0) objectWalk.nodes[node] = node;
      else environmentWalk.nodes[-node] = node;
      walkNode(node, node > 0 ? node : -node);
    }
    weakMaps.push(...reused.log.weakMaps);
    weakNodes.push(...reused.log.weakNodes);
  }
  let head = 0;
  const walkReached = () => {
    for (; head < order.length; head++) {
      const node = order[head];
      const number = node > 0 ? objectNumbers[node] : environmentNumbers[-node];
      if (walkNode(node, number)) weakMaps.push(node);
    }
  };
  walkReached();
  isMainWalk = false;
  const log: WalkLog =
    reused === undefined
      ? {
          state: undefined,
          realm,
          objectCount,
          environmentCount,
          weakMaps: Int32Array.from(weakMaps, (node) =>
            node <= realm.objects ? node : objectNumbers[node],
          ),
          weakNodes: Int32Array.from(weakNodes),
        }
      : { ...reused.log, state: undefined };
  const getWeakKeyNumber = (key: Value) => getWeakKeyNumberOf(key, realm, getObjectNumber);
  for (;;) {
    const more: number[] = [];
    for (let index = 0; index < weakMaps.length; index++) {
      const node = weakMaps[index];
      const data = toFiniteFunction(get(get(getObject(node), "slots"), "weakMapData"));
      const keyNumbers: number[] = [];
      const positions: number[] = [];
      for (let position = 0; position < data.domain.length; position++) {
        const number = getWeakKeyNumber(data.domain[position]);
        keyNumbers.push(number ?? 0);
        if (number !== undefined) positions.push(position);
      }
      for (const position of positions.sort(
        (left, right) => keyNumbers[left] - keyNumbers[right],
      )) {
        maybeRef(data.range[position], realm, more, rootPath);
      }
    }
    for (const item of more) reach(item);
    if (head === order.length) break;
    walkReached();
  }
  const getNew = (node: number) => {
    const number = node > 0 ? getObjectNumber(node) : getEnvironmentNumber(-node);
    if (number === 0) throw new TlaEvaluationError("A reference to a dropped node");
    return number;
  };
  const renamer = createRenamer(realm, getNew, getWeakKeyNumber, () => {
    isEveryPositionKept = false;
  });
  let pageScratch = new Int32Array(EDGE_NODES + 4 * PAGE_SIZE);
  let pageAt = EDGE_NODES;
  const getLocated = (node: number, isByRecord: boolean, page: CanonicalPage | undefined) =>
    isByRecord ? walkedLocations.get(node) : page?.locations[getSlot(node)];
  const planLevels = createPlanLevels();
  let isEveryPositionKept = true;
  const getRecord = (node: number) => (node > 0 ? getObject(node) : getEnvironment(-node));
  const keepSlot = (
    node: number,
    page: CanonicalPage | undefined,
    slots: Slots,
    isInPlace: boolean,
  ) => {
    if (page === undefined) {
      const record = getRecord(node);
      const hash = getValueHash(record);
      pushSlot(slots, record, record, undefined, hash, getFingerprintOf(record, hash), isInPlace);
      return;
    }
    const slot = getSlot(node);
    pushSlot(
      slots,
      page.records[slot],
      page.sources[slot],
      page.plans[slot],
      page.hashes[slot],
      page.fingerprints[slot],
      isInPlace,
    );
  };
  const makeLater = (
    source: Value,
    located: number[] | undefined,
    plan: Int32Array | undefined,
    slots: Slots,
  ) => {
    const hash = plan === undefined ? getValueHash(source) : plan[0];
    if (located === undefined || isUnfingerprintableHash(hash)) {
      pushSlot(slots, undefined, source, plan, hash, getFingerprintOf(source, hash), false);
      return;
    }
    const sourcePlan = plan ?? createSlotPlan(source, hash, located);
    const start = pageScratch[EDGE_STARTS + slots.count];
    pushSlot(
      slots,
      undefined,
      source,
      sourcePlan,
      getMadeKey(planLevels, pageScratch, start, sourcePlan, HASH_PART),
      getMadeKey(planLevels, pageScratch, start, sourcePlan, FINGERPRINT_PART),
      false,
    );
  };
  const isWeakUnmoved = (record: Value) => {
    const slots = get(record, "slots");
    const isKeyUnmoved = (key: Value) => getWeakKeyNumber(key) === getNumber(key, "id");
    const objectClass = getString(record, "class");
    if (objectClass === "weakRef") return isKeyUnmoved(get(slots, "weakRefTarget"));
    if (objectClass === "weakSet") {
      return toFiniteSet(get(slots, "weakSetData")).elements.every(isKeyUnmoved);
    }
    const data = toFiniteFunction(get(slots, "weakMapData"));
    return data.domain.every(
      (key, position) =>
        isKeyUnmoved(key) && renamer.renameMaybe(data.range[position]) === data.range[position],
    );
  };
  const getKeptWeakMap = (node: number) => {
    if (reused === undefined || isWeakRegionMoved || node > reused.fromObjectSize) return undefined;
    const record = getObject(node);
    const fromRecord = reused.getFromObject(node);
    if (get(record, "class") !== "weakMap" || !isSameBut(fromRecord, record, "weakMapData")) {
      return undefined;
    }
    const data = toFiniteFunction(get(get(record, "slots"), "weakMapData"));
    const fromData = toFiniteFunction(get(get(fromRecord, "slots"), "weakMapData"));
    let fromIndex = 0;
    for (let position = 0; position < data.domain.length; position++) {
      const key = data.domain[position];
      if (fromIndex < fromData.domain.length && fromData.domain[fromIndex] === key) {
        if (fromData.range[fromIndex] !== data.range[position]) return undefined;
        fromIndex++;
      } else if (getWeakKeyNumber(key) !== undefined) return undefined;
    }
    return fromIndex === fromData.domain.length ? fromRecord : undefined;
  };
  const rename = (
    node: number,
    number: number,
    flags: number,
    page: CanonicalPage | undefined,
    renameRecord: (inner: Value) => FunctionValue,
    slots: Slots,
  ) => {
    const isInPlace = (node > 0 ? node : -node) === number;
    const slot = getSlot(node);
    const isEveryEdgeUnmoved = (flags & EDGES_UNMOVED) !== 0;
    const keptWeakMap = page === undefined && node > 0 ? getKeptWeakMap(node) : undefined;
    if (keptWeakMap !== undefined) {
      const weakMapHash = getValueHash(keptWeakMap);
      pushSlot(
        slots,
        keptWeakMap,
        keptWeakMap,
        undefined,
        weakMapHash,
        getFingerprintOf(keptWeakMap, weakMapHash),
        isInPlace,
      );
      return;
    }
    if (page !== undefined && page.records[slot] === undefined) {
      if (isEveryEdgeUnmoved) return keepSlot(node, page, slots, isInPlace);
      return makeLater(page.sources[slot], page.locations[slot], page.plans[slot], slots);
    }
    const record = page === undefined ? getRecord(node) : getPageRecord(page, slot);
    const isCanonicalRecord = isIncremental && (page !== undefined || isCanonical(record));
    const objectClass =
      isCanonicalRecord && node > 0 && page === undefined ? getString(record, "class") : "";
    const isWeak =
      page === undefined
        ? WEAK_CLASSES.has(objectClass)
        : hasSlotBit(page.edges, WEAK_CLASS_BITS, slot);
    const isKept = isCanonicalRecord && !isWeak;
    if (isCanonicalRecord && isEveryEdgeUnmoved && (!isWeak || isWeakUnmoved(record))) {
      return keepSlot(node, page, slots, isInPlace);
    }
    const isEntry =
      page === undefined
        ? ENTRY_CLASSES.has(objectClass)
        : hasSlotBit(page.edges, ENTRY_CLASS_BITS, slot);
    const located =
      isKept && !isEntry ? getLocated(node, (flags & BY_RECORD) !== 0, page) : undefined;
    if (located !== undefined) {
      return page === undefined
        ? makeLater(record, located, undefined, slots)
        : makeLater(page.sources[slot], located, page.plans[slot], slots);
    }
    isEveryPositionKept = true;
    const renamed = markCanonical(renameRecord(record));
    if (!isEveryPositionKept) walkedLocations.set(node, undefined);
    const hash = getValueHash(renamed);
    pushSlot(slots, renamed, renamed, undefined, hash, getFingerprintOf(renamed, hash), false);
  };
  const isPageInPlace = (walk: HeapWalk, first: number, count: number, previous: CanonicalPage) => {
    const isRealmPage =
      previous.edges[0] === realm.objects && previous.edges[1] === realm.environments;
    for (let slot = 0; slot < count; slot++) {
      const number = first + slot + 1;
      if (walk.nodes[number] === 0) {
        const kept = previous.records[slot];
        if (
          reused !== undefined &&
          walk === objectWalk &&
          kept !== undefined &&
          hasSlotBit(previous.edges, WEAK_CLASS_BITS, slot) &&
          !isWeakUnmoved(kept)
        ) {
          return false;
        }
        continue;
      }
      if (!isRealmPage || (walk.flags[number] & IN_PLACE) === 0) return false;
      const record = previous.records[slot];
      if (
        record !== undefined &&
        hasSlotBit(previous.edges, WEAK_CLASS_BITS, slot) &&
        !isWeakUnmoved(record)
      ) {
        return false;
      }
    }
    return true;
  };
  const renameHeap = (
    walk: HeapWalk,
    size: number,
    renameRecord: (inner: Value) => FunctionValue,
    pagesBefore: Value[],
    bound: number,
    touched: Uint8Array,
  ) =>
    Array.from({ length: Math.ceil(size / PAGE_SIZE) }, (_value, page) => {
      const first = page * PAGE_SIZE;
      const count = Math.min(PAGE_SIZE, size - first);
      const previous = pagesBefore[page];
      if (
        reused !== undefined &&
        first + count <= bound &&
        touched[page] !== 1 &&
        isCanonicalPage(previous) &&
        previous.writtenSlots === undefined &&
        previous.domain.length === count
      ) {
        return previous;
      }
      const isPrevious =
        isIncremental &&
        isCanonicalPage(previous) &&
        previous.writtenSlots === undefined &&
        previous.domain.length === count;
      if (isPrevious && isPageInPlace(walk, first, count, previous)) return previous;
      const slots = createSlots(count);
      pageAt = EDGE_NODES;
      pageScratch.fill(0, 0, EDGE_STARTS);
      pageScratch[0] = realm.objects;
      pageScratch[1] = realm.environments;
      // eslint-disable-next-line unicorn/no-new-array
      const locations = new Array<number[] | undefined>(count);
      for (let slot = 0; slot < count; slot++) {
        const number = first + slot + 1;
        const isWalked = walk.nodes[number] !== 0;
        const node = isWalked ? walk.nodes[number] : walk === objectWalk ? number : -number;
        const nodePage = getPage(node);
        const flags = walk.flags[number];
        const edgeEnd = walk.ends[number];
        if (pageAt + edgeEnd - walk.starts[number] > pageScratch.length) {
          const grown = new Int32Array(2 * (pageAt + edgeEnd - walk.starts[number]));
          grown.set(pageScratch);
          pageScratch = grown;
        }
        pageScratch[EDGE_STARTS + slot] = pageAt;
        const fromPage =
          reused === undefined || isWalked
            ? undefined
            : (walk === objectWalk ? reused.fromObjectPages : reused.fromEnvironmentPages)[page];
        if (fromPage !== undefined && isCanonicalPage(fromPage)) {
          const nodeSlot = getSlot(node);
          const keptFirst = fromPage.edges[EDGE_STARTS + nodeSlot];
          const keptEnd = fromPage.edges[EDGE_STARTS + nodeSlot + 1];
          if (pageAt + keptEnd - keptFirst > pageScratch.length) {
            const grown = new Int32Array(2 * (pageAt + keptEnd - keptFirst));
            grown.set(pageScratch);
            pageScratch = grown;
          }
          for (let index = keptFirst; index < keptEnd; index++) {
            pageScratch[pageAt++] = fromPage.edges[index];
          }
          rename(node, number, EDGES_UNMOVED, fromPage, renameRecord, slots);
        } else {
          for (let index = walk.starts[number]; index < edgeEnd; index++) {
            pageScratch[pageAt++] = walk.renamed[index];
          }
          if (!isWalked) keepSlot(node, nodePage, slots, true);
          else rename(node, number, flags, nodePage, renameRecord, slots);
        }
        locations[slot] = getLocated(
          node,
          (flags & BY_RECORD) !== 0,
          fromPage !== undefined && isCanonicalPage(fromPage) ? fromPage : nodePage,
        );
        if (walk !== objectWalk) continue;
        if (nodePage === undefined) {
          const objectClass = getString(slots.sources[slot], "class");
          if (objectClass === "promise") setSlotBit(pageScratch, PROMISE_BITS, slot);
          if (WEAK_CLASSES.has(objectClass)) setSlotBit(pageScratch, WEAK_CLASS_BITS, slot);
          if (ENTRY_CLASSES.has(objectClass)) setSlotBit(pageScratch, ENTRY_CLASS_BITS, slot);
          continue;
        }
        const nodeSlot = getSlot(node);
        for (let bits = PROMISE_BITS; bits < EDGE_STARTS; bits += PAGE_SIZE / 32) {
          if (hasSlotBit(nodePage.edges, bits, nodeSlot)) setSlotBit(pageScratch, bits, slot);
        }
      }
      const offset = pageAt;
      let isKept = isPrevious;
      for (let slot = 0; isKept && slot < count; slot++) isKept = slots.isInPlace[slot] === 1;
      if (isKept) return previous;
      for (let slot = count; slot <= PAGE_SIZE; slot++) pageScratch[EDGE_STARTS + slot] = offset;
      if (walk === objectWalk) {
        for (let index = 0; index < weakMaps.length; index++) {
          const slot = getObjectNumber(weakMaps[index]) - 1 - first;
          if (slot >= 0 && slot < count) setSlotBit(pageScratch, WEAK_MAP_BITS, slot);
        }
      }
      const made = new CanonicalPage(
        pageScratch.slice(0, offset),
        locations,
        slots.plans,
        slots.sources,
        slots.records,
        slots.hashes,
        slots.fingerprints,
        0,
        makeRecord,
        undefined,
      );
      made.hash = getPageHash(made);
      return made;
    });
  const objectSize = realm.objects + objectCount;
  const environmentSize = realm.environments + environmentCount;
  const touchedObjectPages = new Uint8Array(Math.ceil(objectSize / PAGE_SIZE));
  const touchedEnvironmentPages = new Uint8Array(Math.ceil(environmentSize / PAGE_SIZE));
  if (reused !== undefined) {
    for (const node of reused.written) {
      if (node > 0) touchedObjectPages[(node - 1) >> PAGE_BITS] = 1;
      else touchedEnvironmentPages[(-node - 1) >> PAGE_BITS] = 1;
    }
    for (const number of log.weakNodes) {
      if (!isWeakUnmoved(getObject(number))) touchedObjectPages[(number - 1) >> PAGE_BITS] = 1;
    }
  }
  const madeObjectPages = renameHeap(
    objectWalk,
    objectSize,
    renamer.renameObject,
    pages,
    objectBound,
    touchedObjectPages,
  );
  const madeEnvironmentPages = renameHeap(
    environmentWalk,
    environmentSize,
    renamer.renameEnvironmentRecord,
    environmentPages,
    environmentBound,
    touchedEnvironmentPages,
  );
  let isEveryModuleRefKept = true;
  for (let index = moduleRefsFirst; isEveryModuleRefKept && index < moduleRefsEnd; index++) {
    const target = roots[index];
    isEveryModuleRefKept = getNew(target) === (target > 0 ? target : -target);
  }
  const canonical = except(state, {
    objs: () => createHeap(objs, objectSize, madeObjectPages),
    envs: () => createHeap(envs, environmentSize, madeEnvironmentPages),
    envsHeld: () => environmentSize,
    templates: (inner) => mapRange(inner, renamer.renameValue),
    required: (inner) => mapRange(inner, (entry) => except(entry, { module: renamer.renameValue })),
    hostHandler: renamer.renameMaybe,
    hostImport: renamer.renameMaybe,
    modules: (inner) =>
      isEveryModuleRefKept
        ? inner
        : toTuple(
            inner,
            getList(inner).map((module) =>
              except(module, {
                env: (environment) =>
                  environment === 0 ? environment : renamer.renameEnvironment(environment),
                namespace: renamer.renameMaybe,
                deferredNamespace: renamer.renameMaybe,
                meta: renamer.renameMaybe,
                value: renamer.renameMaybe,
                moduleSource: renamer.renameMaybe,
                error: renamer.renameMaybe,
                capability: (capability) =>
                  isModelValue(capability, "Empty")
                    ? capability
                    : toRecord(capability, [
                        ["promise", renamer.renameValue(get(capability, "promise"))],
                        ["resolve", renamer.renameMaybe(get(capability, "resolve"))],
                        ["reject", renamer.renameMaybe(get(capability, "reject"))],
                      ]),
              }),
            ),
          ),
    hoisted: (inner) => {
      const set = toFiniteSet(inner);
      const elements = set.elements
        .filter((pair) => {
          const environment = Number(getList(pair)[0]);
          return environment <= realm.environments || getEnvironmentNumber(environment) !== 0;
        })
        .map((pair) => {
          const innerElements = getList(pair);
          return toTuple(pair, [renamer.renameEnvironment(innerElements[0]), innerElements[1]]);
        });
      return set.writtenElements === undefined && isEveryKept(elements, set.elements)
        ? set
        : createSet(elements);
    },
    out: () => new CanonicalOut(toFiniteFunction(createTuple([])), log),
  });
  log.state = canonical;
  if (isIncremental) canonicalCounts[reused === undefined ? "full" : "reused"]++;
  return canonical;
};

const isSameBut = (left: Value, right: Value, slotField: string) => {
  if (!isRecordValue(left) || !isRecordValue(right)) return false;
  if (left.domain.length !== right.domain.length) return false;
  for (let index = 0; index < left.domain.length; index++) {
    if (left.domain[index] !== right.domain[index]) return false;
    if (left.domain[index] !== "slots") {
      if (!valuesEqual(left.range[index], right.range[index])) return false;
      continue;
    }
    const leftSlots = left.range[index];
    const rightSlots = right.range[index];
    if (!isRecordValue(leftSlots) || !isRecordValue(rightSlots)) return false;
    if (leftSlots.domain.length !== rightSlots.domain.length) return false;
    for (let slotIndex = 0; slotIndex < leftSlots.domain.length; slotIndex++) {
      if (leftSlots.domain[slotIndex] !== rightSlots.domain[slotIndex]) return false;
      if (leftSlots.domain[slotIndex] === slotField) continue;
      if (!valuesEqual(leftSlots.range[slotIndex], rightSlots.range[slotIndex])) return false;
    }
  }
  return true;
};

const isSameStateBut = (before: FunctionValue, after: FunctionValue, fields: Set<string>) => {
  if (before.domain.length !== after.domain.length) return false;
  for (let index = 0; index < before.domain.length; index++) {
    const field = before.domain[index];
    if (after.domain[index] !== field) return false;
    if (fields.has(String(field))) continue;
    if (!valuesEqual(before.range[index], after.range[index])) return false;
  }
  return true;
};

const isHeapKept = (
  before: Value,
  after: Value,
  heap: string,
  heapMark: number,
  isRecordKept: (record: Value, kept: Value) => boolean,
) => {
  const beforeHeap = get(before, heap);
  const afterHeap = get(after, heap);
  if (getNumber(afterHeap, "size") < heapMark) return false;
  const beforePages = getList(get(beforeHeap, "pages"));
  const afterPages = getList(get(afterHeap, "pages"));
  for (let position = 0; position * PAGE_SIZE < heapMark; position++) {
    const beforePage = beforePages[position];
    const afterPage = afterPages[position];
    if (beforePage === afterPage) continue;
    const count = Math.min(PAGE_SIZE, heapMark - position * PAGE_SIZE);
    const isDerived =
      isCanonicalPage(beforePage) &&
      isCanonicalPage(afterPage) &&
      afterPage.sources === beforePage.sources &&
      beforePage.writtenSlots === undefined;
    if (!isDerived && valuesEqual(beforePage, afterPage)) continue;
    const beforeRecords = isCanonicalPage(beforePage) ? undefined : getList(beforePage);
    const afterRecords = isCanonicalPage(afterPage) ? undefined : getList(afterPage);
    for (let slot = 0; slot < count; slot++) {
      if (isDerived && !isWrittenSlot(afterPage, slot)) continue;
      const beforeRecord = isCanonicalPage(beforePage)
        ? getPageRecord(beforePage, slot)
        : beforeRecords?.[slot];
      const afterRecord = isCanonicalPage(afterPage)
        ? getPageRecord(afterPage, slot)
        : afterRecords?.[slot];
      if (beforeRecord === undefined || afterRecord === undefined) return false;
      if (!isRecordKept(beforeRecord, afterRecord)) return false;
    }
  }
  return true;
};

const CHECK_FIELDS = new Set(["objs", "envs", "envsHeld", "written", "out"]);

/** The model's CheckKept of a step from s to t, or undefined where the TLA+ definition decides. */
export const isCheckKept = (before: Value, after: Value): boolean | undefined => {
  if (!isRecordValue(before) || !isRecordValue(after)) return undefined;
  if (!isSameStateBut(before, after, CHECK_FIELDS)) return false;
  const mark = get(before, "writeMark");
  const objectMark = getNumber(mark, "objects");
  const isNewKey = (key: Value) =>
    isRecordValue(key) && get(key, "type") === "object" && getNumber(key, "id") > objectMark;
  const isWeakKept = (record: Value, kept: Value) => {
    if (valuesEqual(record, kept)) return true;
    const objectClass = get(record, "class");
    if (objectClass === "weakMap") {
      if (!isSameBut(record, kept, "weakMapData")) return false;
      const data = toFiniteFunction(get(get(record, "slots"), "weakMapData"));
      const keptData = toFiniteFunction(get(get(kept, "slots"), "weakMapData"));
      let position = 0;
      for (let keptIndex = 0; keptIndex < keptData.domain.length; keptIndex++) {
        const key = keptData.domain[keptIndex];
        if (position < data.domain.length && valuesEqual(data.domain[position], key)) {
          if (!valuesEqual(data.range[position], keptData.range[keptIndex])) return false;
          position++;
        } else if (!isNewKey(key)) return false;
      }
      return position === data.domain.length;
    }
    if (objectClass === "weakSet") {
      if (!isSameBut(record, kept, "weakSetData")) return false;
      const data = get(get(record, "slots"), "weakSetData");
      const keptData = get(get(kept, "slots"), "weakSetData");
      return (
        toFiniteSet(data).elements.every((key) => isElementOf(key, keptData)) &&
        toFiniteSet(keptData).elements.every((key) => isElementOf(key, data) || isNewKey(key))
      );
    }
    return false;
  };
  return (
    isHeapKept(before, after, "envs", getNumber(mark, "environments"), valuesEqual) &&
    isHeapKept(before, after, "objs", objectMark, isWeakKept)
  );
};

const INPUT_FIELDS = new Set(["objs", "envs", "envsHeld", "out"]);

const KEPT_CLASSES = new Set([...PLAIN_CLASSES, "function", "bound", "map", "set", "proxy"]);

const KEPT_ENVIRONMENTS = new Set([
  "declarative",
  "catch",
  "function",
  "object",
  "global",
  "module",
]);

const isKeptElement = (element: Value) =>
  !hasField(element, "init") ||
  (getList(get(element, "decorators")).length === 0 &&
    isModelValue(get(element, "extra"), "Empty"));

const areKeptElements = (elements: Value) => getList(elements).every(isKeptElement);

const isKeptObject = (object: Value) => {
  const objectClass = getString(object, "class");
  const slots = get(object, "slots");
  return (
    KEPT_CLASSES.has(objectClass) &&
    !hasField(slots, "trace") &&
    areKeptElements(get(object, "privs")) &&
    (objectClass !== "function" ||
      (areKeptElements(get(slots, "fields")) && areKeptElements(get(slots, "privateMethods"))))
  );
};

export const getInputKey = (start: Value, input: Value): Value | undefined => {
  if (!isRecordValue(start) || !isRecordValue(input)) return undefined;
  const state = get(input, "s");
  if (!isRecordValue(state)) return undefined;
  if (
    !isSameStateBut(start, state, INPUT_FIELDS) ||
    !isHeapKept(start, state, "envs", getNumber(get(start, "envs"), "size"), valuesEqual) ||
    !isHeapKept(start, state, "objs", getNumber(get(start, "objs"), "size"), valuesEqual)
  ) {
    return input;
  }
  const mark = get(start, "writeMark");
  const realm = {
    objects: getNumber(mark, "objects"),
    environments: getNumber(mark, "environments"),
  };
  const getObject = createHeapReader(get(state, "objs"));
  const getEnvironment = createHeapReader(get(state, "envs"));
  const objectNumbers = new Int32Array(getNumber(get(state, "objs"), "size") + 1);
  const environmentNumbers = new Int32Array(getNumber(get(state, "envs"), "size") + 1);
  const order: number[] = [];
  const refs: number[] = [];
  const path: Path = { steps: [], located: [], count: 0 };
  let objectCount = 0;
  let environmentCount = 0;
  const value = get(input, "v");
  maybeRef(value, realm, refs, path);
  for (let head = 0; ; head++) {
    for (let index = 0; index < refs.length; index++) {
      const node = refs[index];
      const numbers = node > 0 ? objectNumbers : environmentNumbers;
      const position = node > 0 ? node : -node;
      if (numbers[position] !== 0) continue;
      numbers[position] =
        node > 0 ? realm.objects + ++objectCount : realm.environments + ++environmentCount;
      order.push(node);
    }
    if (head === order.length) break;
    const node = order[head];
    refs.length = 0;
    path.located.length = 0;
    path.count = 0;
    if (node > 0) {
      const object = getObject(node);
      if (!isKeptObject(object)) return input;
      objectRefs(object, realm, refs, path);
    } else {
      const environment = getEnvironment(-node);
      if (!KEPT_ENVIRONMENTS.has(getString(environment, "kind"))) return input;
      environmentRefs(environment, realm, refs, path);
    }
  }
  const renamer = createRenamer(
    realm,
    (node) => (node > 0 ? objectNumbers[node] : environmentNumbers[-node]),
    (key) => getWeakKeyNumberOf(key, realm, (id) => objectNumbers[id]),
    () => undefined,
  );
  return createRecord([
    [
      "made",
      createTuple(
        order.map((node) =>
          node > 0
            ? renamer.renameObject(getObject(node))
            : renamer.renameEnvironmentRecord(getEnvironment(-node)),
        ),
      ),
    ],
    ["out", get(state, "out")],
    ["v", renamer.renameMaybe(value)],
  ]);
};

export const noteFallback = (reason: string) => {
  canonicalCounts.fallbacks.set(reason, (canonicalCounts.fallbacks.get(reason) ?? 0) + 1);
  return undefined;
};

/** How many canonical forms of steps reused the walk of their start, and why the others didn't. */
export const canonicalCounts = {
  reused: 0,
  full: 0,
  fallbacks: new Map<string, number>(),
  isDifferential: globalThis.process?.env?.TLA_TS_STEP_ENGINE === "differential",
};

const areSameIntegers = (left: Int32Array, right: Int32Array) =>
  left.length === right.length && left.every((integer, index) => integer === right[index]);

const areSameForms = (left: Value, right: Value) =>
  valuesEqual(left, right) &&
  getValueHash(left) === getValueHash(right) &&
  getFingerprint(left) === getFingerprint(right) &&
  ["objs", "envs"].every((heap) => {
    const rightPages = getList(get(get(right, heap), "pages"));
    return getList(get(get(left, heap), "pages")).every((page, index) => {
      const rightPage = rightPages[index];
      return (
        !isCanonicalPage(page) ||
        !isCanonicalPage(rightPage) ||
        areSameIntegers(page.edges, rightPage.edges)
      );
    });
  });

const getFingerprint = (value: Value) => {
  const fingerprint = new Int32Array(2);
  writeStateFingerprint([value], fingerprint);
  return fingerprint.join();
};

interface FirstKey {
  value: Value;
  key: Value;
}

export const getFirstInputs = (start: Value, table: Value, cut: number) => {
  const firsts = new Map<number, FirstKey[]>();
  let run = 0;
  let isDeclined = false;
  const result = mapRange(table, (input, argument) => {
    if (isDeclined || run >= cut) return argument;
    const value = getInputKey(start, input);
    if (value === undefined) {
      isDeclined = true;
      return argument;
    }
    const hash = getValueHash(value);
    const known = firsts.get(hash) ?? [];
    const first = known.find((entry) => isSameValue(entry.value, value));
    if (first !== undefined) {
      run = 0;
      return first.key;
    }
    known.push({ value, key: argument });
    firsts.set(hash, known);
    run++;
    return argument;
  });
  return isDeclined ? undefined : result;
};

export const JS_TLA_CANONICAL_OPERATORS = [
  defineOperator("CanonicalStateOf", 2, (args) => {
    const state = getValue(args, 0, "CanonicalStateOf");
    const initial = getValue(args, 1, "CanonicalStateOf");
    const canonical = canonicalStateOf(state, initial, true);
    if (!canonicalCounts.isDifferential) return canonical;
    const total = canonicalCounts.reused + canonicalCounts.full;
    if (total % 100 === 0) {
      globalThis.process?.stderr?.write(
        `tla-ts step differential: ${canonicalCounts.reused} canonical forms reused the walk, ${canonicalCounts.full} walked in full${[...canonicalCounts.fallbacks].map((entry) => `; ${entry[1]} as ${entry[0]}`).join("")}\n`,
      );
    }
    if (!areSameForms(canonical, canonicalStateOf(state, initial, false))) {
      throw new TlaEvaluationError(
        "CanonicalStateOf's incremental form differs from its full form",
      );
    }
    return canonical;
  }),
];
