import { TlaStepEngineFallback } from "../errors";
import {
  appendPageRecord,
  combineFunctions,
  createFunction,
  createTuple,
  getPageRecord,
  isCanonicalPage,
  PROMISE_BITS,
  truncatePage,
  updateFunction,
  writePageRecords,
  type CanonicalPage,
  type FunctionValue,
  type Value,
} from "../values";
import { registers } from "./engine";
import {
  createShape,
  getField,
  getFieldOf,
  getFunction,
  getList,
  getNumber,
  getString,
  lookup,
} from "./heap";
import {
  descriptorFromTla,
  fromTla,
  getBucket,
  isEmptyModel,
  keyFromTla,
  keyToTla,
  NCompletion,
  NObj,
  NSym,
  stringToUnits,
  toTla,
  type NativeValue,
  type NDesc,
  type NKey,
} from "./native-values";

const PAGE_BITS = 8;
const PAGE_SIZE = 1 << PAGE_BITS;
const NAMED = -1;

export class NBinding {
  readonly value: NativeValue;
  readonly mutable: boolean;
  readonly init: boolean;
  readonly strict: boolean;
  readonly deletable: boolean;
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
  }
}

export class NFrame {
  readonly func: NativeValue;
  readonly args: NativeValue;
  readonly this: NativeValue;
  readonly site: Value;
  readonly next: NFrame | Value;
  readonly isNew: boolean;
  tla: Value | undefined = undefined;

  constructor(
    func: NativeValue,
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
}

const getFrameTla = (frame: NFrame | Value): Value => {
  if (!(frame instanceof NFrame)) return frame;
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
  const binding = new NBinding(
    fromTla(getFieldOf(record, "value")),
    getField(record, "mutable") === true,
    getField(record, "init") === true,
    getField(record, "strict") === true,
    getField(record, "deletable") === true,
  );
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

const isFunctionValue = (value: Value | undefined): value is FunctionValue =>
  typeof value === "object" && value.kind === "Function";

class NRandomKey {
  readonly value: Value;

  constructor(value: Value) {
    this.value = value;
  }
}

type HeapKey = NKey | NRandomKey;

const isNativeKey = (key: HeapKey): key is NKey => !(key instanceof NRandomKey);

const getHeapKey = (value: Value): HeapKey =>
  isFunctionValue(value) && getField(value, "host") !== undefined
    ? new NRandomKey(value)
    : keyFromTla(value);

const getKeyTla = (key: HeapKey) => (key instanceof NRandomKey ? key.value : keyToTla(key));

const isSameKeys = (keys: HeapKey[], source: Value[]) =>
  keys.length === source.length &&
  keys.every((key, index) => {
    const other = fromTla(source[index]);
    return key instanceof NRandomKey ? key.value === other : key === other;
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
  const units = getField(part, "units");
  return units === undefined ? [] : getList(units);
};

const isDistinctFromRandom = (random: Value, key: string) => {
  const parts = getList(getFieldOf(random, "parts"));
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

const getRecordAt = (page: Value, slot: number) =>
  isCanonicalPage(page) ? getPageRecord(page, slot) : getList(page)[slot];

const isRejection = (slots: Value) =>
  getFieldOf(slots, "state") === "rejected" && getFieldOf(slots, "isHandled") !== true;

const isRejectedPromise = (record: Value) =>
  getFieldOf(record, "class") === "promise" && isRejection(getFieldOf(record, "slots"));

const appendRecords = (page: CanonicalPage, records: Value[]) =>
  records.reduce<Value>(
    (appended, record) =>
      isCanonicalPage(appended)
        ? appendPageRecord(appended, record)
        : createTuple(getList(appended).concat([record])),
    page,
  );

export class NativeHeap {
  state: FunctionValue;
  objectPages: Value[] = [];
  environmentPages: Value[] = [];
  baseObjectSize = 0;
  baseEnvironmentSize = 0;
  objectSize = 0;
  environmentSize = 0;
  envsHeld = 0;
  isWritten = false;
  objectMark = 0;
  environmentMark = 0;
  fields = new Map<string, Value>();
  completion = new NCompletion("normal", undefined, 0);
  frame: NativeValue[] | undefined = undefined;
  frameTla: Value | undefined = undefined;
  callers: NFrame | Value = 0;
  isCallersRead = false;
  refs: NObj[] = [];
  madeRefs: NObj[] = [];

  objectSource: (FunctionValue | undefined)[] = [];
  objectBase: (FunctionValue | undefined)[] = [];
  objectClass: (string | undefined)[] = [];
  proto: NativeValue[] = [];
  ext: boolean[] = [];
  isRandomKeyed: boolean[] = [];
  slots: Value[] = [];
  privs: Value[] = [];
  propsTla: Value[] = [];
  keysTla: Value[] = [];
  buckets: (Map<number, Map<HeapKey, NDesc>> | undefined)[] = [];
  reads: (Map<NKey, NDesc | null> | undefined)[] = [];
  keys: (HeapKey[] | undefined)[] = [];
  objectChecked: (Int32Array | undefined)[] = [];
  dirtyObjects: number[] = [];
  isObjectDirty: boolean[] = [];

  environmentSource: (FunctionValue | undefined)[] = [];
  environmentBase: (FunctionValue | undefined)[] = [];
  kind: (string | undefined)[] = [];
  outer: number[] = [];
  environmentNames: string[][] = [];
  environmentValues: Value[][] = [];
  bindingsTla: Value[] = [];
  bindings: (Map<string, NBinding> | undefined)[] = [];
  bindingReads: (Map<string, NBinding | null> | undefined)[] = [];
  hasBindings: boolean[] = [];
  environmentChecked: (Int32Array | undefined)[] = [];
  dirtyEnvironments: number[] = [];
  isEnvironmentDirty: boolean[] = [];
  objectPageSeen: (Value | undefined)[] = [];
  environmentPageSeen: (Value | undefined)[] = [];

  constructor(state: FunctionValue) {
    this.state = state;
    this.readState(state);
  }

  private readState(state: FunctionValue) {
    this.state = state;
    const objs = getFieldOf(state, "objs");
    const envs = getFieldOf(state, "envs");
    this.objectPages = getList(getFieldOf(objs, "pages"));
    this.environmentPages = getList(getFieldOf(envs, "pages"));
    this.baseObjectSize = this.objectSize = getNumber(getField(objs, "size"));
    this.baseEnvironmentSize = this.environmentSize = getNumber(getField(envs, "size"));
    this.envsHeld = getNumber(getField(state, "envsHeld"));
    this.isWritten = getFieldOf(state, "written") === true;
    const mark = getFieldOf(state, "writeMark");
    this.objectMark = getNumber(getField(mark, "objects"));
    this.environmentMark = getNumber(getField(mark, "environments"));
    this.fields.clear();
  }

  private checkObject(id: number) {
    const page = (id - 1) >> PAGE_BITS;
    if (this.objectPageSeen[page] !== this.objectPages[page]) this.seeObjectPage(page);
    const checked = this.objectChecked[page];
    const slot = (id - 1) & (PAGE_SIZE - 1);
    if (checked !== undefined && ((checked[slot >> 5] >>> (slot & 31)) & 1) === 0) {
      checked[slot >> 5] |= 1 << (slot & 31);
      this.validateObject(id, this.objectPages[page], slot);
    }
    if (this.objectClass[id] === undefined) this.fault(id);
  }

  private seeObjectPage(page: number) {
    this.objectPageSeen[page] = this.objectPages[page];
    const checked = this.objectChecked[page];
    if (checked === undefined) this.objectChecked[page] = new Int32Array(PAGE_SIZE / 32);
    else checked.fill(0);
  }

  private validateObject(id: number, current: Value | undefined, slot: number) {
    if (
      this.objectClass[id] !== undefined &&
      this.isObjectDirty[id] !== true &&
      (id > this.objectSize ||
        current === undefined ||
        slot >= getPageLength(current) ||
        getRecordAt(current, slot) !== this.objectSource[id])
    ) {
      this.objectClass[id] = undefined;
    }
  }

  private checkEnvironment(id: number) {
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
  }

  private seeEnvironmentPage(page: number) {
    this.environmentPageSeen[page] = this.environmentPages[page];
    const checked = this.environmentChecked[page];
    if (checked === undefined) this.environmentChecked[page] = new Int32Array(PAGE_SIZE / 32);
    else checked.fill(0);
  }

  private validateEnvironment(id: number, current: Value | undefined, slot: number) {
    if (
      this.kind[id] !== undefined &&
      this.isEnvironmentDirty[id] !== true &&
      (id > this.environmentSize ||
        current === undefined ||
        slot >= getPageLength(current) ||
        getRecordAt(current, slot) !== this.environmentSource[id])
    ) {
      this.kind[id] = undefined;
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

  getField(name: string): Value {
    return this.fields.get(name) ?? getFieldOf(this.state, name);
  }

  setField(name: string, value: Value) {
    this.fields.set(name, value);
  }

  getFrame(): NativeValue[] {
    if (this.frame === undefined) {
      const tla = getFieldOf(this.state, "frame");
      this.frame = getList(tla).map(fromTla);
      this.frameTla = tla;
    }
    return this.frame;
  }

  getCallers(): NFrame | Value {
    if (!this.isCallersRead) {
      this.callers = getFieldOf(this.state, "callers");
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
    const pages = this.objectPages;
    const record = getRecordAt(pages[(id - 1) >> PAGE_BITS], (id - 1) & (PAGE_SIZE - 1));
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    this.decodeObject(id, record);
  }

  decodeObject(id: number, record: FunctionValue) {
    if (id > this.objectClass.length) this.padObjects(id);
    this.objectSource[id] = record;
    this.objectBase[id] = record;
    this.objectClass[id] = getString(getFieldOf(record, "class"));
    this.proto[id] = fromTla(getFieldOf(record, "proto"));
    this.ext[id] = getFieldOf(record, "ext") === true;
    this.isRandomKeyed[id] = getField(record, "randomKeys") !== undefined;
    this.slots[id] = getFieldOf(record, "slots");
    this.privs[id] = getFieldOf(record, "privs");
    this.propsTla[id] = getFieldOf(record, "props");
    this.keysTla[id] = getFieldOf(record, "keys");
    this.buckets[id] = undefined;
    this.reads[id] = undefined;
    this.keys[id] = undefined;
  }

  hasUnhandledRejection() {
    for (let index = 0; index < this.dirtyObjects.length; index++) {
      const id = this.dirtyObjects[index];
      if (this.objectClass[id] === "promise" && isRejection(this.slots[id])) return true;
    }
    for (let id = 1; id <= this.objectSize; id++) {
      if (this.isObjectDirty[id] === true) continue;
      const source = this.objectPages[(id - 1) >> PAGE_BITS];
      const slot = (id - 1) & (PAGE_SIZE - 1);
      if (isCanonicalPage(source)) {
        const bits =
          (source.edges[PROMISE_BITS + (slot >> 5)] | (source.writtenSlots?.[slot >> 5] ?? 0)) >>>
          (slot & 31);
        if (bits === 0) {
          id = ((id - 1) | 31) + 1;
          continue;
        }
        if ((bits & 1) === 0) continue;
      }
      if (isRejectedPromise(getRecordAt(source, slot))) return true;
    }
    return false;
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
    return getString(this.objectClass[id]);
  }

  getProto(id: number): NativeValue {
    this.checkObject(id);
    return this.proto[id];
  }

  getSlots(id: number): Value {
    this.checkObject(id);
    return this.getSlotsTla(id);
  }

  getStoredSlots(id: number): Value {
    this.checkObject(id);
    return this.slots[id];
  }

  private getSlotsTla(id: number): Value {
    const slots = this.slots[id];
    return typeof slots === "number" ? registers.constants.makeData([toTla(slots)]) : slots;
  }

  isExtensible(id: number) {
    this.checkObject(id);
    return this.ext[id];
  }

  getOwn(id: number, key: NKey): NDesc | undefined {
    this.checkObject(id);
    const bucket = typeof key === "string" ? getBucket(key) : NAMED;
    const written = this.buckets[id]?.get(bucket);
    if (written !== undefined) {
      const descriptor = written.get(key);
      if (descriptor === undefined && this.isRandomKeyed[id]) this.checkRandomKeys(id, key, bucket);
      return descriptor;
    }
    let reads = this.reads[id];
    const read = reads?.get(key);
    if (read !== undefined) return read ?? undefined;
    const props = lookup(this.propsTla[id], bucket);
    if (props === undefined) return undefined;
    if (reads === undefined) {
      reads = new Map();
      this.reads[id] = reads;
    }
    const found = lookup(props, keyToTla(key));
    const descriptor = found === undefined ? undefined : descriptorFromTla(found);
    if (descriptor === undefined && this.isRandomKeyed[id]) this.checkRandomKeys(id, key, bucket);
    reads.set(key, descriptor ?? null);
    return descriptor;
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

  private getWrittenBucket(id: number, bucket: number) {
    let buckets = this.buckets[id];
    if (buckets === undefined) {
      buckets = new Map();
      this.buckets[id] = buckets;
    }
    const found = buckets.get(bucket);
    if (found !== undefined) return found;
    const written = new Map<HeapKey, NDesc>();
    const source = this.propsTla[id];
    if (!isFunctionValue(source)) throw new TlaStepEngineFallback("a lazy function");
    const props = lookup(source, bucket);
    if (props !== undefined) {
      if (!isFunctionValue(props)) throw new TlaStepEngineFallback("a lazy bucket");
      for (let index = 0; index < props.domain.length; index++) {
        written.set(getHeapKey(props.domain[index]), descriptorFromTla(props.range[index]));
      }
    }
    buckets.set(bucket, written);
    return written;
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

  getKeys(id: number): NKey[] {
    const keys = this.readKeys(id);
    if (!this.isRandomKeyed[id] && keys.every(isNativeKey)) return keys;
    throw new TlaStepEngineFallback("the keys of an object with a key made from Math.random");
  }

  private readKeys(id: number): HeapKey[] {
    this.checkObject(id);
    let keys = this.keys[id];
    if (keys === undefined) {
      keys = getList(this.keysTla[id]).map(getHeapKey);
      this.keys[id] = keys;
    }
    return keys;
  }

  putOwn(id: number, key: NKey, descriptor: NDesc) {
    this.checkObject(id);
    const bucket = typeof key === "string" ? getBucket(key) : NAMED;
    const written = this.getWrittenBucket(id, bucket);
    if (!written.has(key) && bucket === NAMED) this.readKeys(id).push(key);
    written.set(key, descriptor);
    this.writeObject(id);
  }

  dropOwn(id: number, key: NKey) {
    this.checkObject(id);
    const bucket = typeof key === "string" ? getBucket(key) : NAMED;
    const written = this.getWrittenBucket(id, bucket);
    if (written.delete(key) && bucket === NAMED) {
      const keys = this.readKeys(id);
      keys.splice(keys.indexOf(key), 1);
    }
    this.writeObject(id);
  }

  setProto(id: number, proto: NativeValue) {
    this.proto[id] = proto;
    this.writeObject(id);
  }

  setSlots(id: number, slots: Value) {
    this.slots[id] = slots;
    this.writeObject(id);
  }

  writeObject(id: number) {
    this.checkObject(id);
    this.objectSource[id] = undefined;
    if (this.isObjectDirty[id] !== true) {
      this.isObjectDirty[id] = true;
      this.dirtyObjects.push(id);
    }
    if (id <= this.objectMark) this.isWritten = true;
  }

  allocObject(proto: NativeValue, objectClass: string, slots: Value) {
    const id = ++this.objectSize;
    const emptyTuple = registers.constants.emptyTuple;
    if (id > this.objectClass.length) this.padObjects(id);
    this.objectSource[id] = undefined;
    this.objectBase[id] = undefined;
    this.objectClass[id] = objectClass;
    this.proto[id] = proto;
    this.ext[id] = true;
    this.isRandomKeyed[id] = false;
    this.slots[id] = slots;
    this.privs[id] = emptyTuple;
    this.propsTla[id] = emptyTuple;
    this.keysTla[id] = emptyTuple;
    this.buckets[id] = undefined;
    this.reads[id] = undefined;
    this.keys[id] = undefined;
    this.isObjectDirty[id] = true;
    this.dirtyObjects.push(id);
    this.envsHeld = this.environmentSize;
    return id;
  }

  allocRecord(record: Value) {
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    const id = this.allocObject(
      fromTla(getFieldOf(record, "proto")),
      getString(getFieldOf(record, "class")),
      getFieldOf(record, "slots"),
    );
    this.ext[id] = getFieldOf(record, "ext") === true;
    this.isRandomKeyed[id] = getField(record, "randomKeys") !== undefined;
    this.privs[id] = getFieldOf(record, "privs");
    this.propsTla[id] = getFieldOf(record, "props");
    this.keysTla[id] = getFieldOf(record, "keys");
    return id;
  }

  private faultEnvironment(id: number) {
    if (id < 1 || id > this.environmentSize) {
      throw new TlaStepEngineFallback("an environment beyond the heap");
    }
    const page = this.environmentPages[(id - 1) >> PAGE_BITS];
    const record = getRecordAt(page, (id - 1) & (PAGE_SIZE - 1));
    if (!isFunctionValue(record)) {
      throw new TlaStepEngineFallback("an environment that isn't a record");
    }
    const names: string[] = [];
    const values: Value[] = [];
    let bindings: Value = 0;
    for (let index = 0; index < record.domain.length; index++) {
      const name = getString(record.domain[index]);
      if (name === "b") bindings = record.range[index];
      else {
        names.push(name);
        values.push(record.range[index]);
      }
    }
    this.environmentSource[id] = record;
    this.environmentBase[id] = record;
    this.kind[id] = getString(getFieldOf(record, "kind"));
    this.outer[id] = getNumber(getField(record, "outer"));
    this.environmentNames[id] = names;
    this.environmentValues[id] = values;
    this.bindingsTla[id] = bindings;
    this.hasBindings[id] = bindings !== 0;
    this.bindings[id] = undefined;
    this.bindingReads[id] = undefined;
  }

  getKind(id: number): string {
    this.checkEnvironment(id);
    return getString(this.kind[id]);
  }

  getOuter(id: number): number {
    this.checkEnvironment(id);
    return this.outer[id];
  }

  getEnvironmentField(id: number, name: string): Value {
    this.checkEnvironment(id);
    const index = this.environmentNames[id].indexOf(name);
    if (index === -1) throw new TlaStepEngineFallback(`an environment without ${name}`);
    return this.environmentValues[id][index];
  }

  setEnvironmentField(id: number, name: string, value: Value) {
    const index = this.environmentNames[id].indexOf(name);
    if (index === -1) throw new TlaStepEngineFallback(`an environment without ${name}`);
    this.environmentValues[id][index] = value;
    this.writeEnvironment(id);
  }

  getBinding(id: number, name: string): NBinding | undefined {
    this.checkEnvironment(id);
    const written = this.bindings[id]?.get(name);
    if (written !== undefined || this.bindingsTla[id] === 0) return written;
    let reads = this.bindingReads[id];
    if (reads === undefined) {
      reads = new Map();
      this.bindingReads[id] = reads;
    }
    const read = reads.get(name);
    if (read !== undefined) return read ?? undefined;
    const found = lookup(this.bindingsTla[id], stringToUnits(name));
    const binding = found === undefined ? undefined : bindingFromTla(found);
    reads.set(name, binding ?? null);
    return binding;
  }

  setBinding(id: number, name: string, binding: NBinding) {
    this.checkEnvironment(id);
    let written = this.bindings[id];
    if (written === undefined) {
      const source = this.bindingsTla[id];
      if (source !== 0 && !isFunctionValue(source)) {
        throw new TlaStepEngineFallback("lazy bindings");
      }
      written = new Map();
      this.bindings[id] = written;
      this.hasBindings[id] = true;
    }
    written.set(name, binding);
    this.writeEnvironment(id);
  }

  writeEnvironment(id: number) {
    this.checkEnvironment(id);
    this.environmentSource[id] = undefined;
    if (this.isEnvironmentDirty[id] !== true) {
      this.isEnvironmentDirty[id] = true;
      this.dirtyEnvironments.push(id);
    }
    if (id <= this.environmentMark) this.isWritten = true;
  }

  allocEnvironment(kind: string, outer: number, names: string[], values: Value[], hasB: boolean) {
    const id = ++this.environmentSize;
    this.environmentSource[id] = undefined;
    this.environmentBase[id] = undefined;
    this.kind[id] = kind;
    this.outer[id] = outer;
    this.environmentNames[id] = names;
    this.environmentValues[id] = values;
    this.bindingsTla[id] = 0;
    this.hasBindings[id] = hasB;
    this.bindings[id] = hasB ? new Map() : undefined;
    this.bindingReads[id] = undefined;
    this.isEnvironmentDirty[id] = true;
    this.dirtyEnvironments.push(id);
    return id;
  }

  truncateEnvironments(size: number) {
    for (let id = size + 1; id <= this.environmentSize; id++) {
      this.kind[id] = undefined;
      this.isEnvironmentDirty[id] = false;
    }
    this.environmentSize = size;
  }

  makeObject(id: number): Value {
    const record = this.makeRecord(id);
    this.decodeObject(id, getFunction(record));
    return record;
  }

  private makeRecord(id: number): Value {
    const base = this.objectBase[id];
    return base === undefined ? this.buildObject(id) : this.updateObject(id, base);
  }

  private getObjectColumns(): unknown[][] {
    return [
      this.objectSource,
      this.objectBase,
      this.objectClass,
      this.proto,
      this.ext,
      this.isRandomKeyed,
      this.slots,
      this.privs,
      this.propsTla,
      this.keysTla,
      this.buckets,
      this.reads,
      this.keys,
    ];
  }

  private padObjects(id: number) {
    const columns = this.getObjectColumns();
    for (let index = 0; index < columns.length; index++) {
      const column = columns[index];
      while (column.length < id) column.push(undefined);
    }
  }

  private releaseObjects(size: number) {
    const columns = this.getObjectColumns();
    for (let index = 0; index < columns.length; index++) {
      if (columns[index].length > size + 1) columns[index].length = size + 1;
    }
  }

  private updateObject(id: number, base: FunctionValue): Value {
    let record: Value = base;
    const set = (path: Value[], value: Value) => {
      record = updateFunction(record, path, 0, () => value);
    };
    const proto = this.proto[id];
    const baseProto = fromTla(getFieldOf(base, "proto"));
    if (proto !== baseProto) set(["proto"], toTla(proto));
    if (this.ext[id] !== getField(base, "ext")) set(["ext"], this.ext[id]);
    if (this.slots[id] !== getField(base, "slots")) set(["slots"], this.getSlotsTla(id));
    if (this.privs[id] !== getField(base, "privs")) set(["privs"], this.privs[id]);
    if (this.objectClass[id] !== getField(base, "class"))
      set(["class"], getString(this.objectClass[id]));
    const keys = this.keys[id];
    if (keys !== undefined && !isSameKeys(keys, getList(this.keysTla[id]))) {
      set(["keys"], createTuple(keys.map(getKeyTla)));
    }
    for (const [bucket, written] of this.buckets[id] ?? []) {
      const source = lookup(this.propsTla[id], bucket);
      const entries: [Value, Value][] = [];
      for (const [key, descriptor] of written) entries.push([getKeyTla(key), toTla(descriptor)]);
      if (source === undefined) {
        const added =
          entries.length === 0 ? registers.constants.emptyTuple : createFunction(entries);
        record = updateFunction(record, ["props"], 0, (props) =>
          combineFunctions(createFunction([[bucket, added]]), getFunction(props)),
        );
        continue;
      }
      if (!isFunctionValue(source)) throw new TlaStepEngineFallback("a lazy bucket");
      let bucketValue: Value = source;
      const kept = entries.filter((entry) => lookup(source, entry[0]) !== undefined).length;
      if (kept < source.domain.length) {
        bucketValue =
          entries.length === 0 ? registers.constants.emptyTuple : createFunction(entries);
      } else {
        const added: [Value, Value][] = [];
        for (const [keyValue, descriptor] of entries) {
          const found = lookup(source, keyValue);
          if (found === descriptor) continue;
          if (found === undefined) added.push([keyValue, descriptor]);
          else bucketValue = updateFunction(bucketValue, [keyValue], 0, () => descriptor);
        }
        if (added.length > 0)
          bucketValue = combineFunctions(createFunction(added), getFunction(bucketValue));
      }
      if (bucketValue !== source) set(["props", bucket], bucketValue);
    }
    return record;
  }

  private buildObject(id: number): Value {
    const emptyTuple = registers.constants.emptyTuple;
    let props = this.propsTla[id];
    const buckets = this.buckets[id];
    if (buckets !== undefined) {
      const pairs: [Value, Value][] = [];
      const source = this.propsTla[id];
      if (isFunctionValue(source)) {
        for (let index = 0; index < source.domain.length; index++) {
          const bucket = source.domain[index];
          if (typeof bucket !== "number" || !buckets.has(bucket)) {
            pairs.push([source.domain[index], source.range[index]]);
          }
        }
      }
      for (const [bucket, written] of buckets) {
        const entries: [Value, Value][] = [];
        for (const [key, descriptor] of written) entries.push([getKeyTla(key), toTla(descriptor)]);
        pairs.push([bucket, entries.length === 0 ? emptyTuple : createFunction(entries)]);
      }
      props = pairs.length === 0 ? emptyTuple : createFunction(pairs);
    }
    const keys = this.keys[id];
    const fields: Value[] = [
      toTla(this.proto[id]),
      this.ext[id],
      props,
      keys === undefined ? this.keysTla[id] : createTuple(keys.map(getKeyTla)),
      getString(this.objectClass[id]),
      this.getSlotsTla(id),
      this.privs[id],
    ];
    if (!this.isRandomKeyed[id]) return registers.constants.makeObjectRecord(fields);
    fields.push(true);
    return registers.constants.makeRandomKeyedObjectRecord(fields);
  }

  private makeEnvironment(id: number): Value {
    const base = this.environmentBase[id];
    const hasB = base !== undefined && getField(base, "b") !== undefined;
    const record =
      base === undefined || hasB !== this.hasBindings[id]
        ? this.buildEnvironment(id)
        : this.updateEnvironment(id, base);
    this.environmentSource[id] = getFunction(record);
    return record;
  }

  private updateEnvironment(id: number, base: FunctionValue): Value {
    let record: Value = base;
    const set = (path: Value[], value: Value) => {
      record = updateFunction(record, path, 0, () => value);
    };
    if (this.kind[id] !== getField(base, "kind")) set(["kind"], getString(this.kind[id]));
    if (this.outer[id] !== getField(base, "outer")) set(["outer"], this.outer[id]);
    const names = this.environmentNames[id];
    const values = this.environmentValues[id];
    for (let index = 0; index < names.length; index++) {
      if (names[index] === "kind" || names[index] === "outer") continue;
      if (values[index] !== getField(base, names[index])) set([names[index]], values[index]);
    }
    const written = this.bindings[id];
    const source = this.bindingsTla[id];
    if (written !== undefined && isFunctionValue(source)) {
      let bindings: Value = source;
      const added: [Value, Value][] = [];
      for (const [name, binding] of written) {
        const key = stringToUnits(name);
        const value = bindingToTla(binding);
        const found = lookup(source, key);
        if (found === value) continue;
        if (found === undefined) added.push([key, value]);
        else bindings = updateFunction(bindings, [key], 0, () => value);
      }
      if (added.length > 0)
        bindings = combineFunctions(createFunction(added), getFunction(bindings));
      if (bindings !== source) set(["b"], bindings);
    }
    return record;
  }

  private buildEnvironment(id: number): Value {
    const emptyTuple = registers.constants.emptyTuple;
    const names = this.environmentNames[id].slice();
    const values = this.environmentValues[id].slice();
    const kindIndex = names.indexOf("kind");
    const outerIndex = names.indexOf("outer");
    values[kindIndex] = getString(this.kind[id]);
    values[outerIndex] = this.outer[id];
    if (this.hasBindings[id]) {
      let bindings = this.bindingsTla[id];
      const native = this.bindings[id];
      if (native !== undefined) {
        const entries: [Value, Value][] = [];
        for (const [name, binding] of native) {
          entries.push([stringToUnits(name), bindingToTla(binding)]);
        }
        bindings = entries.length === 0 ? emptyTuple : createFunction(entries);
      }
      names.splice(outerIndex + 1, 0, "b");
      values.splice(outerIndex + 1, 0, bindings);
    }
    return createShape(names)(values);
  }

  materialize(): FunctionValue {
    let state: Value = this.state;
    const baseObjectSize = this.baseObjectSize;
    const objectHeap = this.materializeHeap(
      getFieldOf(state, "objs"),
      this.objectPages,
      baseObjectSize,
      this.objectSize,
      this.dirtyObjects,
      (id) => (id > baseObjectSize ? this.makeRecord(id) : this.makeObject(id)),
      (size) => this.releaseObjects(Math.max(size, baseObjectSize)),
    );
    const environmentHeap = this.materializeHeap(
      getFieldOf(state, "envs"),
      this.environmentPages,
      this.baseEnvironmentSize,
      this.environmentSize,
      this.dirtyEnvironments,
      (id) => this.makeEnvironment(id),
      () => undefined,
    );
    const set = (name: string, value: Value) => {
      if (getFieldOf(state, name) !== value) state = updateFunction(state, [name], 0, () => value);
    };
    set("objs", objectHeap);
    set("envs", environmentHeap);
    set("envsHeld", this.envsHeld);
    set("written", this.isWritten);
    if (this.frame !== undefined) {
      this.frameTla ??= createTuple(this.frame.map(toTla));
      set("frame", this.frameTla);
    }
    if (this.isCallersRead) set("callers", getFrameTla(this.callers));
    for (const [name, value] of this.fields) set(name, value);
    this.state = getFunction(state);
    this.objectPages = getList(getFieldOf(objectHeap, "pages"));
    this.environmentPages = getList(getFieldOf(environmentHeap, "pages"));
    this.baseObjectSize = this.objectSize;
    this.baseEnvironmentSize = this.environmentSize;
    for (const id of this.dirtyObjects) {
      this.isObjectDirty[id] = false;
      this.objectPageSeen[(id - 1) >> PAGE_BITS] = undefined;
    }
    for (const id of this.dirtyEnvironments) {
      this.isEnvironmentDirty[id] = false;
      this.environmentPageSeen[(id - 1) >> PAGE_BITS] = undefined;
    }
    this.dirtyObjects = [];
    this.dirtyEnvironments = [];
    for (const ref of this.madeRefs) ref.tla = undefined;
    this.madeRefs = [];
    this.fields.clear();
    return this.state;
  }

  rebase(state: Value) {
    if (!isFunctionValue(state)) throw new TlaStepEngineFallback("a state that isn't a record");
    if (!isEmptyModel(getFieldOf(state, "exitCode"))) {
      throw new TlaStepEngineFallback("a program that exits");
    }
    this.readState(state);
    if (getFieldOf(state, "frame") !== this.frameTla) this.frame = undefined;
    const callers = getFieldOf(state, "callers");
    if (!this.isCallersRead || callers !== getFrameTla(this.callers)) {
      this.callers = callers;
      this.isCallersRead = true;
    }
  }

  restart(state: FunctionValue) {
    for (let index = 0; index < this.dirtyObjects.length; index++) {
      const id = this.dirtyObjects[index];
      this.objectClass[id] = undefined;
      this.isObjectDirty[id] = false;
    }
    for (let index = 0; index < this.dirtyEnvironments.length; index++) {
      const id = this.dirtyEnvironments[index];
      this.kind[id] = undefined;
      this.isEnvironmentDirty[id] = false;
    }
    this.dirtyObjects = [];
    this.dirtyEnvironments = [];
    this.completion = new NCompletion("normal", undefined, 0);
    this.frame = undefined;
    this.frameTla = undefined;
    this.isCallersRead = false;
    this.readState(state);
    return this;
  }

  discard() {
    this.objectClass = [];
    this.kind = [];
    this.isObjectDirty = [];
    this.isEnvironmentDirty = [];
    this.dirtyObjects = [];
    this.dirtyEnvironments = [];
    this.frame = undefined;
    this.frameTla = undefined;
    this.isCallersRead = false;
    this.fields.clear();
  }

  private materializeHeap(
    heap: Value,
    pages: Value[],
    baseSize: number,
    size: number,
    dirty: number[],
    makeRecord: (id: number) => Value,
    release: (size: number) => void,
  ): Value {
    const ids = dirty.filter((id) => id <= size);
    if (size === baseSize && ids.length === 0) return heap;
    ids.sort((left, right) => left - right);
    const pageCount = (size + PAGE_SIZE - 1) >> PAGE_BITS;
    const out: Value[] = pages.slice(0, pageCount);
    const tail = Math.min(size, baseSize) >> PAGE_BITS;
    const visited: number[] = [];
    let cursor = 0;
    for (
      let index = getNextPage(-1, tail, ids, cursor);
      index < pageCount;
      index = getNextPage(index, tail, ids, cursor)
    ) {
      visited.push(index, cursor);
      while (cursor < ids.length && ids[cursor] - 1 < (index + 1) << PAGE_BITS) cursor++;
    }
    let end = ids.length;
    let isChanged = false;
    for (let entry = visited.length - 2; entry >= 0; entry -= 2) {
      const index = visited[entry];
      const start = visited[entry + 1];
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
      for (let position = start; position < end; position++) {
        const slot = ids[position] - 1 - first;
        if (slot < pageLength) {
          slots.push(slot);
          records.push(makeRecord(ids[position]));
        }
      }
      if (page !== undefined && slots.length > 0) {
        if (isCanonicalPage(page)) page = writePageRecords(page, slots, records);
        else {
          const range = getList(page).slice();
          for (let write = 0; write < slots.length; write++) range[slots[write]] = records[write];
          page = createTuple(range);
        }
      }
      if (pageLength < length) {
        const appended: Value[] = [];
        for (let slot = pageLength; slot < length; slot++) {
          appended.push(makeRecord(first + slot + 1));
        }
        if (page === undefined) page = createTuple(appended);
        else if (isCanonicalPage(page)) page = appendRecords(page, appended);
        else page = createTuple(getList(page).concat(appended));
      }
      if (page === undefined) throw new TlaStepEngineFallback("a page that wasn't made");
      if (page !== pages[index]) isChanged = true;
      out[index] = page;
      end = start;
      release(first);
    }
    const withSize = updateFunction(heap, ["size"], 0, () => size);
    return out.length === pages.length && !isChanged
      ? withSize
      : updateFunction(withSize, ["pages"], 0, () => createTuple(out));
  }
}
