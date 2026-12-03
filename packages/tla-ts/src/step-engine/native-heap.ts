import { TlaStepEngineFallback } from "../errors";
import {
  appendPageRecord,
  combineFunctions,
  createFunction,
  createTuple,
  getPageRecord,
  isCanonicalPage,
  truncatePage,
  updateFunction,
  writePageRecords,
  type CanonicalPage,
  type FunctionValue,
  type Value,
} from "../values";
import { registers } from "./engine";
import { createShape, getField, getFieldOf, getList, getNumber, lookup } from "./heap";
import {
  descriptorFromTla,
  fromTla,
  getBucket,
  NCompletion,
  NObj,
  NSym,
  stringToUnits,
  toTla,
  unitsToString,
  type N,
  type NDesc,
  type NKey,
} from "./native-values";

// The heap of a state as native values: objects and environments as rows of columns by JS.tla's
// ids, faulted in from the TLA+ state as the code first touches them and materialized back as the
// same records, pages and fields. A record the code only reads is read through by key; one it
// writes is decoded by bucket. Ids come from the same counters as JS.tla's, so materializing needs
// no renaming.

const PAGE_BITS = 8;
const PAGE_SIZE = 1 << PAGE_BITS;
const NAMED = -1;

// Whether a row's named keys are a record's, in order.
const isSameKeys = (keys: NKey[], source: Value[]) =>
  keys.length === source.length &&
  keys.every((key, index) => {
    const other = fromTla(source[index]);
    return key === other;
  });

// A binding, immutable as descriptors are.
export class NBinding {
  readonly value: N;
  readonly mutable: boolean;
  readonly init: boolean;
  readonly strict: boolean;
  readonly deletable: boolean;
  tla: Value | undefined = undefined;

  constructor(value: N, mutable: boolean, init: boolean, strict: boolean, deletable: boolean) {
    this.value = value;
    this.mutable = mutable;
    this.init = init;
    this.strict = strict;
    this.deletable = deletable;
  }
}

// A caller frame that PushFrame pushes, made a TLA+ record only where the state is materialized.
export class NFrame {
  readonly f: N;
  readonly args: N;
  readonly this: N;
  readonly site: Value;
  readonly next: NFrame | Value;
  readonly isNew: boolean;
  tla: Value | undefined = undefined;

  constructor(f: N, args: N, thisValue: N, site: Value, next: NFrame | Value, isNew = false) {
    this.f = f;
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
    toTla(frame.f),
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

const getPageLength = (page: Value) =>
  isCanonicalPage(page) ? page.records.length : getList(page).length;

const getRecordAt = (page: Value, slot: number) =>
  isCanonicalPage(page) ? getPageRecord(page, slot) : getList(page)[slot];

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
  // The completion of the last abrupt result.
  completion = new NCompletion("normal", undefined, 0);
  frame: N[] | undefined = undefined;
  // The TLA+ tuple the frame is, while the code hasn't changed it.
  frameTla: Value | undefined = undefined;
  callers: NFrame | Value = 0;
  isCallersRead = false;
  refs: NObj[] = [];
  symbols: NSym[] = [];

  // Objects, by id. A row is faulted in while its class is defined.
  objectSource: (FunctionValue | undefined)[] = [];
  // The record a row was decoded from, which its changes apply to as EXCEPTs.
  objectBase: (FunctionValue | undefined)[] = [];
  objectClass: (string | undefined)[] = [];
  proto: N[] = [];
  ext: boolean[] = [];
  slots: Value[] = [];
  privs: Value[] = [];
  propsTla: Value[] = [];
  keysTla: Value[] = [];
  // The buckets the code wrote, decoded, by bucket.
  buckets: (Map<number, Map<NKey, NDesc>> | undefined)[] = [];
  // The descriptors read through from props, or null for a key it lacks.
  reads: (Map<NKey, NDesc | null> | undefined)[] = [];
  keys: (NKey[] | undefined)[] = [];
  // The ids of the rows faulted in or made, by page.
  objectRows: number[][] = [];
  isObjectListed: boolean[] = [];
  dirtyObjects: number[] = [];
  isObjectDirty: boolean[] = [];

  // Environments, by id.
  environmentSource: (FunctionValue | undefined)[] = [];
  environmentBase: (FunctionValue | undefined)[] = [];
  kind: (string | undefined)[] = [];
  outer: number[] = [];
  // The record's fields but b, in its order, as TLA+ values.
  environmentNames: string[][] = [];
  environmentValues: Value[][] = [];
  bindingsTla: Value[] = [];
  bindings: (Map<string, NBinding> | undefined)[] = [];
  bindingReads: (Map<string, NBinding | null> | undefined)[] = [];
  hasBindings: boolean[] = [];
  environmentRows: number[][] = [];
  isEnvironmentListed: boolean[] = [];
  dirtyEnvironments: number[] = [];
  isEnvironmentDirty: boolean[] = [];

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

  private listObject(id: number) {
    if (this.isObjectListed[id] === true) return;
    this.isObjectListed[id] = true;
    (this.objectRows[(id - 1) >> PAGE_BITS] ??= []).push(id);
  }

  private listEnvironment(id: number) {
    if (this.isEnvironmentListed[id] === true) return;
    this.isEnvironmentListed[id] = true;
    (this.environmentRows[(id - 1) >> PAGE_BITS] ??= []).push(id);
  }

  getRef(id: number) {
    this.refs[id] ??= new NObj(id);
    return this.refs[id];
  }

  getSymbol(id: number) {
    this.symbols[id] ??= new NSym(id);
    return this.symbols[id];
  }

  getField(name: string): Value {
    return this.fields.get(name) ?? getFieldOf(this.state, name);
  }

  setField(name: string, value: Value) {
    this.fields.set(name, value);
  }

  getFrame(): N[] {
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

  setCallers(callers: NFrame | Value) {
    this.callers = callers;
    this.isCallersRead = true;
  }

  // Objects.

  private fault(id: number) {
    if (id < 1 || id > this.objectSize)
      throw new TlaStepEngineFallback("an object beyond the heap");
    const pages = this.objectPages;
    const record = getRecordAt(pages[(id - 1) >> PAGE_BITS], (id - 1) & (PAGE_SIZE - 1));
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    this.decodeObject(id, record);
  }

  decodeObject(id: number, record: FunctionValue) {
    this.listObject(id);
    this.objectSource[id] = record;
    this.objectBase[id] = record;
    this.objectClass[id] = getFieldOf(record, "class") as string;
    this.proto[id] = fromTla(getFieldOf(record, "proto"));
    this.ext[id] = getFieldOf(record, "ext") === true;
    this.slots[id] = getFieldOf(record, "slots");
    this.privs[id] = getFieldOf(record, "privs");
    this.propsTla[id] = getFieldOf(record, "props");
    this.keysTla[id] = getFieldOf(record, "keys");
    this.buckets[id] = undefined;
    this.reads[id] = undefined;
    this.keys[id] = undefined;
  }

  // O(s, v): the object's record as the code left it.
  getObjectRecord(id: number): Value {
    if (this.objectClass[id] === undefined) this.fault(id);
    return this.objectSource[id] ?? this.makeObject(id);
  }

  // SetO(s, v, o): the object's row decoded from a record, and written.
  setObjectRecord(id: number, record: Value) {
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    if (this.objectClass[id] === undefined) this.fault(id);
    this.decodeObject(id, record);
    this.writeObject(id);
  }

  getClass(id: number): string {
    if (this.objectClass[id] === undefined) this.fault(id);
    return this.objectClass[id] as string;
  }

  getProto(id: number): N {
    if (this.objectClass[id] === undefined) this.fault(id);
    return this.proto[id];
  }

  getSlots(id: number): Value {
    if (this.objectClass[id] === undefined) this.fault(id);
    return this.slots[id];
  }

  isExtensible(id: number) {
    if (this.objectClass[id] === undefined) this.fault(id);
    return this.ext[id];
  }

  // The object's own property of a key, or undefined.
  getOwn(id: number, key: NKey): NDesc | undefined {
    if (this.objectClass[id] === undefined) this.fault(id);
    const bucket = typeof key === "string" ? getBucket(key) : NAMED;
    const written = this.buckets[id]?.get(bucket);
    if (written !== undefined) return written.get(key);
    let reads = this.reads[id];
    if (reads === undefined) {
      reads = new Map();
      this.reads[id] = reads;
    }
    const read = reads.get(key);
    if (read !== undefined) return read ?? undefined;
    const props = lookup(this.propsTla[id], bucket);
    const found = props === undefined ? undefined : lookup(props, toTla(key));
    const descriptor = found === undefined ? undefined : descriptorFromTla(found);
    reads.set(key, descriptor ?? null);
    return descriptor;
  }

  private getWrittenBucket(id: number, bucket: number) {
    let buckets = this.buckets[id];
    if (buckets === undefined) {
      buckets = new Map();
      this.buckets[id] = buckets;
    }
    const found = buckets.get(bucket);
    if (found !== undefined) return found;
    const written = new Map<NKey, NDesc>();
    const props = lookup(this.propsTla[id], bucket);
    if (props !== undefined) {
      if (!isFunctionValue(props)) throw new TlaStepEngineFallback("a lazy bucket");
      for (let index = 0; index < props.domain.length; index++) {
        written.set(fromTla(props.domain[index]) as NKey, descriptorFromTla(props.range[index]));
      }
    }
    buckets.set(bucket, written);
    return written;
  }

  getKeys(id: number): NKey[] {
    if (this.objectClass[id] === undefined) this.fault(id);
    let keys = this.keys[id];
    if (keys === undefined) {
      keys = getList(this.keysTla[id]).map((key) => fromTla(key) as NKey);
      this.keys[id] = keys;
    }
    return keys;
  }

  // PutProp(o, k, d) and SetO's write.
  putOwn(id: number, key: NKey, descriptor: NDesc) {
    if (this.objectClass[id] === undefined) this.fault(id);
    const bucket = typeof key === "string" ? getBucket(key) : NAMED;
    const written = this.getWrittenBucket(id, bucket);
    if (!written.has(key) && bucket === NAMED) this.getKeys(id).push(key);
    written.set(key, descriptor);
    this.writeObject(id);
  }

  // DropProp(o, k) and SetO's write.
  dropOwn(id: number, key: NKey) {
    if (this.objectClass[id] === undefined) this.fault(id);
    const bucket = typeof key === "string" ? getBucket(key) : NAMED;
    const written = this.getWrittenBucket(id, bucket);
    if (written.delete(key) && bucket === NAMED) {
      const keys = this.getKeys(id);
      keys.splice(keys.indexOf(key), 1);
    }
    this.writeObject(id);
  }

  setProto(id: number, proto: N) {
    this.proto[id] = proto;
    this.writeObject(id);
  }

  setSlots(id: number, slots: Value) {
    this.slots[id] = slots;
    this.writeObject(id);
  }

  writeObject(id: number) {
    if (this.objectClass[id] === undefined) this.fault(id);
    this.objectSource[id] = undefined;
    if (this.isObjectDirty[id] !== true) {
      this.isObjectDirty[id] = true;
      this.dirtyObjects.push(id);
    }
    if (id <= this.objectMark) this.isWritten = true;
  }

  // Alloc(s, MakeObject(proto, class, slots)): the next id, and every environment held.
  allocObject(proto: N, objectClass: string, slots: Value) {
    const id = ++this.objectSize;
    const emptyTuple = registers.constants.emptyTuple;
    this.listObject(id);
    this.objectSource[id] = undefined;
    this.objectBase[id] = undefined;
    this.objectClass[id] = objectClass;
    this.proto[id] = proto;
    this.ext[id] = true;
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

  // Alloc(s, o) of a whole record: the next id, its row the record's.
  allocRecord(record: Value) {
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    const id = this.allocObject(
      fromTla(getFieldOf(record, "proto")),
      getFieldOf(record, "class") as string,
      getFieldOf(record, "slots"),
    );
    this.ext[id] = getFieldOf(record, "ext") === true;
    this.privs[id] = getFieldOf(record, "privs");
    this.propsTla[id] = getFieldOf(record, "props");
    this.keysTla[id] = getFieldOf(record, "keys");
    return id;
  }

  // Environments.

  private faultEnvironment(id: number) {
    if (id < 1 || id > this.environmentSize) {
      throw new TlaStepEngineFallback("an environment beyond the heap");
    }
    const page = this.environmentPages[(id - 1) >> PAGE_BITS];
    const record = getRecordAt(page, (id - 1) & (PAGE_SIZE - 1));
    if (!isFunctionValue(record)) {
      throw new TlaStepEngineFallback("an environment that isn't a record");
    }
    this.listEnvironment(id);
    const names: string[] = [];
    const values: Value[] = [];
    let bindings: Value = 0;
    for (let index = 0; index < record.domain.length; index++) {
      const name = record.domain[index] as string;
      if (name === "b") bindings = record.range[index];
      else {
        names.push(name);
        values.push(record.range[index]);
      }
    }
    this.environmentSource[id] = record;
    this.environmentBase[id] = record;
    this.kind[id] = getFieldOf(record, "kind") as string;
    this.outer[id] = getNumber(getField(record, "outer"));
    this.environmentNames[id] = names;
    this.environmentValues[id] = values;
    this.bindingsTla[id] = bindings;
    this.hasBindings[id] = bindings !== 0;
    this.bindings[id] = undefined;
    this.bindingReads[id] = undefined;
  }

  getKind(id: number): string {
    if (this.kind[id] === undefined) this.faultEnvironment(id);
    return this.kind[id] as string;
  }

  getOuter(id: number): number {
    if (this.kind[id] === undefined) this.faultEnvironment(id);
    return this.outer[id];
  }

  getEnvironmentField(id: number, name: string): Value {
    if (this.kind[id] === undefined) this.faultEnvironment(id);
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
    if (this.kind[id] === undefined) this.faultEnvironment(id);
    const bindings = this.bindings[id];
    if (bindings !== undefined) return bindings.get(name);
    if (!this.hasBindings[id]) return undefined;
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

  private getBindings(id: number) {
    let bindings = this.bindings[id];
    if (bindings !== undefined) return bindings;
    bindings = new Map();
    const source = this.bindingsTla[id];
    if (this.hasBindings[id]) {
      if (!isFunctionValue(source)) throw new TlaStepEngineFallback("lazy bindings");
      for (let index = 0; index < source.domain.length; index++) {
        bindings.set(unitsToString(source.domain[index]), bindingFromTla(source.range[index]));
      }
    }
    this.bindings[id] = bindings;
    this.hasBindings[id] = true;
    return bindings;
  }

  // [env EXCEPT !.b[name] = binding] or (name :> binding) @@ env.b, and SetE's write.
  setBinding(id: number, name: string, binding: NBinding) {
    if (this.kind[id] === undefined) this.faultEnvironment(id);
    this.getBindings(id).set(name, binding);
    this.writeEnvironment(id);
  }

  writeEnvironment(id: number) {
    if (this.kind[id] === undefined) this.faultEnvironment(id);
    this.environmentSource[id] = undefined;
    if (this.isEnvironmentDirty[id] !== true) {
      this.isEnvironmentDirty[id] = true;
      this.dirtyEnvironments.push(id);
    }
    if (id <= this.environmentMark) this.isWritten = true;
  }

  // AllocEnv: an environment of a kind and its fields, in the order its TLA+ writes them.
  allocEnvironment(kind: string, outer: number, names: string[], values: Value[], hasB: boolean) {
    const id = ++this.environmentSize;
    this.listEnvironment(id);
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

  // HeapTruncate of the environments to their first size.
  truncateEnvironments(size: number) {
    for (let id = size + 1; id <= this.environmentSize; id++) {
      this.kind[id] = undefined;
      this.isEnvironmentDirty[id] = false;
    }
    this.environmentSize = size;
  }

  // Materializing.

  makeObject(id: number): Value {
    const base = this.objectBase[id];
    const record = base === undefined ? this.buildObject(id) : this.updateObject(id, base);
    this.objectSource[id] = record as FunctionValue;
    return record;
  }

  // The record a row decoded from base reaches, as EXCEPTs of base, so what the row left as it
  // was keeps its identity, and its hashes compose.
  private updateObject(id: number, base: FunctionValue): Value {
    let record: Value = base;
    const set = (path: Value[], value: Value) => {
      record = updateFunction(record, path, 0, () => value);
    };
    const proto = this.proto[id];
    const baseProto = fromTla(getFieldOf(base, "proto"));
    if (proto !== baseProto) set(["proto"], toTla(proto));
    if (this.ext[id] !== getField(base, "ext")) set(["ext"], this.ext[id]);
    if (this.slots[id] !== getField(base, "slots")) set(["slots"], this.slots[id]);
    if (this.privs[id] !== getField(base, "privs")) set(["privs"], this.privs[id]);
    if (this.objectClass[id] !== getField(base, "class"))
      set(["class"], this.objectClass[id] as string);
    const keys = this.keys[id];
    if (keys !== undefined && !isSameKeys(keys, getList(this.keysTla[id]))) {
      set(["keys"], createTuple(keys.map(toTla)));
    }
    for (const [bucket, written] of this.buckets[id] ?? []) {
      const source = lookup(this.propsTla[id], bucket);
      const entries: [Value, Value][] = [];
      for (const [key, descriptor] of written) entries.push([toTla(key), toTla(descriptor)]);
      if (source === undefined) {
        const added =
          entries.length === 0 ? registers.constants.emptyTuple : createFunction(entries);
        record = updateFunction(record, ["props"], 0, (props) =>
          combineFunctions(createFunction([[bucket, added]]), props as FunctionValue),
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
          bucketValue = combineFunctions(createFunction(added), bucketValue as FunctionValue);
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
          if (!buckets.has(source.domain[index] as number)) {
            pairs.push([source.domain[index], source.range[index]]);
          }
        }
      }
      for (const [bucket, written] of buckets) {
        const entries: [Value, Value][] = [];
        for (const [key, descriptor] of written) entries.push([toTla(key), toTla(descriptor)]);
        pairs.push([bucket, entries.length === 0 ? emptyTuple : createFunction(entries)]);
      }
      props = pairs.length === 0 ? emptyTuple : createFunction(pairs);
    }
    const keys = this.keys[id];
    return registers.constants.makeObjectRecord([
      toTla(this.proto[id]),
      this.ext[id],
      props,
      keys === undefined ? this.keysTla[id] : createTuple(keys.map(toTla)),
      this.objectClass[id] as string,
      this.slots[id],
      this.privs[id],
    ]);
  }

  private makeEnvironment(id: number): Value {
    const base = this.environmentBase[id];
    const hasB = base !== undefined && getField(base, "b") !== undefined;
    const record =
      base === undefined || hasB !== this.hasBindings[id]
        ? this.buildEnvironment(id)
        : this.updateEnvironment(id, base);
    this.environmentSource[id] = record as FunctionValue;
    return record;
  }

  private updateEnvironment(id: number, base: FunctionValue): Value {
    let record: Value = base;
    const set = (path: Value[], value: Value) => {
      record = updateFunction(record, path, 0, () => value);
    };
    if (this.kind[id] !== getField(base, "kind")) set(["kind"], this.kind[id] as string);
    if (this.outer[id] !== getField(base, "outer")) set(["outer"], this.outer[id]);
    const names = this.environmentNames[id];
    const values = this.environmentValues[id];
    for (let index = 0; index < names.length; index++) {
      if (names[index] === "kind" || names[index] === "outer") continue;
      if (values[index] !== getField(base, names[index])) set([names[index]], values[index]);
    }
    const native = this.bindings[id];
    const source = this.bindingsTla[id];
    if (native !== undefined && isFunctionValue(source)) {
      let bindings: Value = source;
      const entries: [Value, Value][] = [];
      for (const [name, binding] of native)
        entries.push([stringToUnits(name), bindingToTla(binding)]);
      const kept = entries.filter((entry) => lookup(source, entry[0]) !== undefined).length;
      if (kept < source.domain.length) {
        bindings = entries.length === 0 ? registers.constants.emptyTuple : createFunction(entries);
      } else {
        const added: [Value, Value][] = [];
        for (const [name, binding] of entries) {
          const found = lookup(source, name);
          if (found === binding) continue;
          if (found === undefined) added.push([name, binding]);
          else bindings = updateFunction(bindings, [name], 0, () => binding);
        }
        if (added.length > 0)
          bindings = combineFunctions(createFunction(added), bindings as FunctionValue);
      }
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
    values[kindIndex] = this.kind[id] as string;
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

  // The TLA+ state the code reached, after which the heap reads on from it.
  materialize(): FunctionValue {
    let state: Value = this.state;
    const objectHeap = this.materializeHeap(
      getFieldOf(state, "objs"),
      this.objectPages,
      this.baseObjectSize,
      this.objectSize,
      this.dirtyObjects,
      (id) => this.makeObject(id),
    );
    const environmentHeap = this.materializeHeap(
      getFieldOf(state, "envs"),
      this.environmentPages,
      this.baseEnvironmentSize,
      this.environmentSize,
      this.dirtyEnvironments,
      (id) => this.makeEnvironment(id),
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
    this.state = state as FunctionValue;
    this.objectPages = getList(getFieldOf(objectHeap, "pages"));
    this.environmentPages = getList(getFieldOf(environmentHeap, "pages"));
    this.baseObjectSize = this.objectSize;
    this.baseEnvironmentSize = this.environmentSize;
    for (const id of this.dirtyObjects) this.isObjectDirty[id] = false;
    for (const id of this.dirtyEnvironments) this.isEnvironmentDirty[id] = false;
    this.dirtyObjects = [];
    this.dirtyEnvironments = [];
    this.fields.clear();
    return this.state;
  }

  // Reads on from the state a crossing into JS.tla returned, keeping each row whose record the
  // crossing left as it was.
  rebase(state: Value) {
    if (!isFunctionValue(state)) throw new TlaStepEngineFallback("a state that isn't a record");
    const oldObjectPages = this.objectPages;
    const oldEnvironmentPages = this.environmentPages;
    this.readState(state);
    const objectPages = this.objectPages;
    for (let page = 0; page < this.objectRows.length; page++) {
      if (objectPages[page] === oldObjectPages[page]) continue;
      for (const id of this.objectRows[page] ?? []) {
        const slot = (id - 1) & (PAGE_SIZE - 1);
        if (
          this.objectClass[id] !== undefined &&
          (id > this.objectSize ||
            slot >= getPageLength(objectPages[page]) ||
            getRecordAt(objectPages[page], slot) !== this.objectSource[id])
        ) {
          this.objectClass[id] = undefined;
        }
      }
    }
    const environmentPages = this.environmentPages;
    for (let page = 0; page < this.environmentRows.length; page++) {
      if (environmentPages[page] === oldEnvironmentPages[page]) continue;
      for (const id of this.environmentRows[page] ?? []) {
        const slot = (id - 1) & (PAGE_SIZE - 1);
        if (
          this.kind[id] !== undefined &&
          (id > this.environmentSize ||
            slot >= getPageLength(environmentPages[page]) ||
            getRecordAt(environmentPages[page], slot) !== this.environmentSource[id])
        ) {
          this.kind[id] = undefined;
        }
      }
    }
    if (getFieldOf(state, "frame") !== this.frameTla) this.frame = undefined;
    const callers = getFieldOf(state, "callers");
    if (!this.isCallersRead || callers !== getFrameTla(this.callers)) {
      this.callers = callers;
      this.isCallersRead = true;
    }
  }

  // Drops every row and change, as a nested run that fell back leaves the heap, so the outer run
  // reads its state anew after the crossing.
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

  // A heap's record [size, pages] with the dirty records made again, those past size dropped, and
  // every other page the start's own.
  private materializeHeap(
    heap: Value,
    pages: Value[],
    baseSize: number,
    size: number,
    dirty: number[],
    makeRecord: (id: number) => Value,
  ): Value {
    const ids = dirty.filter((id) => id <= size);
    if (size === baseSize && ids.length === 0) return heap;
    ids.sort((left, right) => left - right);
    const pageCount = (size + PAGE_SIZE - 1) >> PAGE_BITS;
    const out: Value[] = pages.slice(0, pageCount);
    let at = 0;
    for (let index = 0; index < pageCount; index++) {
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
      while (at < ids.length && ids[at] - 1 < first + PAGE_SIZE) {
        const slot = ids[at] - 1 - first;
        if (slot < pageLength) {
          slots.push(slot);
          records.push(makeRecord(ids[at]));
        }
        at++;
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
      out[index] = page as Value;
    }
    const isSamePages =
      out.length === pages.length && out.every((page, index) => page === pages[index]);
    const withSize = updateFunction(heap, ["size"], 0, () => size);
    return isSamePages ? withSize : updateFunction(withSize, ["pages"], 0, () => createTuple(out));
  }
}
