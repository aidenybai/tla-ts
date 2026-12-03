import {
  appendPageRecord,
  compareValues,
  createFunction,
  createSortedRecord,
  createTuple,
  findKeyPosition,
  getFieldSlots,
  getPageRecord,
  getRecordShape,
  getShape,
  getSequenceElements,
  isCanonicalPage,
  truncatePage,
  updateFunction,
  writePageRecords,
  type CanonicalPage,
  type FunctionValue,
  type Value,
} from "../values";
import { TlaStepEngineFallback } from "../errors";

// The heap of a JS.tla state that a step runs on natively: the objects and environments it reads,
// faulted in from the TLA+ state as it first touches them, the records it writes and allocates,
// and the state's other fields it changes. Ids are JS.tla's, allocated by the same counters, so
// materializing the TLA+ state needs no renaming.

const PAGE_BITS = 8;
const PAGE_SIZE = 1 << PAGE_BITS;
export const NAMED_BUCKET = -1;

// A record of fields in the order JS.tla's TLA+ writes them, sorted as the check sorts names.
export const createShape = (written: string[]) => {
  const order = written
    .map((_, index) => index)
    .sort((left, right) => compareValues(written[left], written[right]));
  const names = order.map((index) => written[index]);
  const shape = getRecordShape(names);
  const isReordered = names.some((name, index) => name !== written[index]);
  return (values: Value[]) => {
    const record = createSortedRecord(
      names,
      order.map((index) => values[index]),
      shape,
    );
    if (isReordered) record.writtenKeys = written;
    return record;
  };
};

export type Shape = ReturnType<typeof createShape>;

const isFunctionValue = (value: Value | undefined): value is FunctionValue =>
  typeof value === "object" && value.kind === "Function";

// A record's field, or undefined where it has none.
export const getField = (record: Value, name: string): Value | undefined => {
  if (!isFunctionValue(record)) return undefined;
  if (getShape(record) > 0) {
    const slot = getFieldSlots(name)[record.shape];
    return slot >= 0 ? record.range[slot] : undefined;
  }
  const domain = record.domain;
  for (let index = 0; index < domain.length; index++) {
    if (domain[index] === name) return record.range[index];
  }
  return undefined;
};

export const getFieldOf = (record: Value, name: string): Value => {
  const value = getField(record, name);
  if (value === undefined) throw new TlaStepEngineFallback(`a record without ${name}`);
  return value;
};

export const getList = (value: Value): Value[] => {
  const elements = isFunctionValue(value) ? getSequenceElements(value) : undefined;
  if (elements === undefined) throw new TlaStepEngineFallback("a list that isn't a tuple");
  return elements;
};

export const getNumber = (value: Value | undefined): number => {
  if (typeof value !== "number") throw new TlaStepEngineFallback("a number that isn't an integer");
  return value;
};

// A function's value at a key, or undefined where its domain lacks the key.
export const lookup = (value: Value, key: Value): Value | undefined => {
  if (!isFunctionValue(value)) throw new TlaStepEngineFallback("a lazy function");
  if (value.domain.length === 0) return undefined;
  const position = findKeyPosition(value, key);
  return position === -1 ? undefined : value.range[position];
};

// The JavaScript text of a sequence of code units, as a key of the engine's maps.
export const getUnitsKey = (units: Value): string => {
  const elements = getList(units);
  let text = "";
  for (let index = 0; index < elements.length; index++) {
    text += String.fromCharCode(getNumber(elements[index]));
  }
  return text;
};

// A property key's text: a string's units after "s", or a symbol's id after "y".
export const getPropertyKey = (key: Value): string => {
  const type = getField(key, "type");
  if (type === "string") return `s${getUnitsKey(getFieldOf(key, "value"))}`;
  if (type === "symbol") return `y${getNumber(getField(key, "id"))}`;
  throw new TlaStepEngineFallback("a property key of another type");
};

const INDEX_LIMIT = [52, 50, 57, 52, 57, 54, 55, 50, 57, 53];

// PropBucket(k) of a key whose text getPropertyKey gave.
export const getBucket = (key: string) => {
  if (key.charCodeAt(0) !== 115 || key.length === 1 || key.length > 11) return NAMED_BUCKET;
  const length = key.length - 1;
  for (let index = 1; index < key.length; index++) {
    const unit = key.charCodeAt(index);
    if (unit < 48 || unit > 57) return NAMED_BUCKET;
  }
  if (length > 1 && key.charCodeAt(1) === 48) return NAMED_BUCKET;
  if (length === INDEX_LIMIT.length) {
    for (let index = 0; index < length; index++) {
      const unit = key.charCodeAt(index + 1);
      if (unit !== INDEX_LIMIT[index]) {
        if (unit > INDEX_LIMIT[index]) return NAMED_BUCKET;
        break;
      }
      if (index === length - 1) return NAMED_BUCKET;
    }
  }
  return length <= 2 ? 0 : Number(key.slice(1, -2));
};

export interface Property {
  key: Value;
  descriptor: Value;
}

export interface NativeObject {
  id: number;
  // The object's record in the state the heap last read, while the step hasn't written it.
  source: FunctionValue | undefined;
  proto: Value;
  ext: Value;
  objectClass: string;
  slots: Value;
  privs: Value;
  // The source's props, whose buckets the step hasn't decoded.
  props: Value;
  // The buckets the step wrote, by bucket, each a map from a key's text to the property.
  buckets: Map<number, Map<string, Property>> | undefined;
  // The descriptors of keys whose buckets the step hasn't written, as read from props, or null.
  reads: Map<string, Value | null> | undefined;
  // The named keys in the order they were added, once the step adds or drops one.
  keys: Value[] | undefined;
  sourceKeys: Value;
  isDirty: boolean;
}

export interface Binding {
  name: Value;
  record: Value;
}

export interface NativeEnvironment {
  id: number;
  source: FunctionValue | undefined;
  kind: string;
  outer: number;
  // The record's fields but b, in the order of the record that holds them.
  names: string[];
  values: Value[];
  sourceBindings: Value;
  bindings: Map<string, Binding> | undefined;
  // The bindings read from the source's, by name, or null, while the step hasn't written them.
  reads: Map<string, Value | null> | undefined;
  isDirty: boolean;
}

const OBJECT_FIELDS = ["proto", "ext", "props", "keys", "class", "slots", "privs"];

const readRecord = (pages: Value[], id: number): FunctionValue => {
  const page = pages[(id - 1) >> PAGE_BITS];
  const slot = (id - 1) & (PAGE_SIZE - 1);
  const record = isCanonicalPage(page) ? getPageRecord(page, slot) : getList(page)[slot];
  if (!isFunctionValue(record))
    throw new TlaStepEngineFallback("a heap record that isn't a record");
  return record;
};

// Append(page, record) of each record in turn.
const appendRecords = (page: CanonicalPage, records: Value[]) =>
  records.reduce<Value>(
    (appended, record) =>
      isCanonicalPage(appended)
        ? appendPageRecord(appended, record)
        : createTuple(getList(appended).concat([record])),
    page,
  );

const getPageLength = (page: Value) =>
  isCanonicalPage(page) ? page.records.length : getList(page).length;

// An object's record decoded, the step having written none of it.
const decodeObject = (id: number, source: FunctionValue): NativeObject => {
  const object: NativeObject = {
    id,
    source,
    proto: getFieldOf(source, "proto"),
    ext: getFieldOf(source, "ext"),
    objectClass: getFieldOf(source, "class") as string,
    slots: getFieldOf(source, "slots"),
    privs: getFieldOf(source, "privs"),
    props: getFieldOf(source, "props"),
    buckets: undefined,
    reads: undefined,
    keys: undefined,
    sourceKeys: getFieldOf(source, "keys"),
    isDirty: false,
  };
  return object;
};

// An environment's record decoded.
const decodeEnvironment = (id: number, source: FunctionValue): NativeEnvironment => {
  const names: string[] = [];
  const values: Value[] = [];
  let sourceBindings: Value = 0;
  for (let index = 0; index < source.domain.length; index++) {
    const name = source.domain[index];
    if (name === "b") sourceBindings = source.range[index];
    else {
      names.push(name as string);
      values.push(source.range[index]);
    }
  }
  const environment: NativeEnvironment = {
    id,
    source,
    kind: getFieldOf(source, "kind") as string,
    outer: getNumber(getField(source, "outer")),
    names,
    values,
    sourceBindings,
    bindings: undefined,
    reads: undefined,
    isDirty: false,
  };
  return environment;
};

export class EngineHeap {
  state: FunctionValue;
  objectPages: Value[] = [];
  environmentPages: Value[] = [];
  baseObjectSize = 0;
  baseEnvironmentSize = 0;
  objectSize = 0;
  environmentSize = 0;
  objects: (NativeObject | undefined)[] = [];
  environments: (NativeEnvironment | undefined)[] = [];
  dirtyObjects: number[] = [];
  dirtyEnvironments: number[] = [];
  envsHeld = 0;
  isWritten = false;
  objectMark = 0;
  environmentMark = 0;
  // The state's fields but its heaps that the step changed.
  fields = new Map<string, Value>();
  frame: Value[] | undefined;
  // The completion of the last abrupt result, whose value the engine returns as ABRUPT.
  completion: Value = 0;
  // How many times a step changed the heap, or may have, which a deferred error compares.
  mutations = 0;
  readonly makeObjectRecord: Shape;

  constructor(state: FunctionValue) {
    this.state = state;
    this.makeObjectRecord = createShape(OBJECT_FIELDS);
    this.rebase(state);
  }

  // Starts reading from a state that JS.tla made, as a fallback leaves it.
  rebase(state: Value) {
    this.mutations++;
    if (!isFunctionValue(state)) throw new TlaStepEngineFallback("a state that isn't a record");
    this.state = state;
    const objs = getFieldOf(state, "objs");
    const envs = getFieldOf(state, "envs");
    this.objectPages = getList(getFieldOf(objs, "pages"));
    this.environmentPages = getList(getFieldOf(envs, "pages"));
    this.baseObjectSize = this.objectSize = getNumber(getField(objs, "size"));
    this.baseEnvironmentSize = this.environmentSize = getNumber(getField(envs, "size"));
    this.objects = [];
    this.environments = [];
    this.dirtyObjects = [];
    this.dirtyEnvironments = [];
    this.envsHeld = getNumber(getField(state, "envsHeld"));
    this.isWritten = getFieldOf(state, "written") === true;
    const mark = getFieldOf(state, "writeMark");
    this.objectMark = getNumber(getField(mark, "objects"));
    this.environmentMark = getNumber(getField(mark, "environments"));
    this.fields.clear();
    this.frame = undefined;
  }

  getStateField(name: string): Value {
    switch (name) {
      case "envsHeld":
        return this.envsHeld;
      case "written":
        return this.isWritten;
      case "frame":
        return this.frame === undefined ? getFieldOf(this.state, "frame") : createTuple(this.frame);
      case "objs":
      case "envs":
        throw new TlaStepEngineFallback(`a state's ${name} as a value`);
      default:
        return this.fields.get(name) ?? getFieldOf(this.state, name);
    }
  }

  setStateField(name: string, value: Value) {
    this.mutations++;
    switch (name) {
      case "envsHeld":
        this.envsHeld = getNumber(value);
        return;
      case "written":
        if (typeof value !== "boolean")
          throw new TlaStepEngineFallback("a written that isn't a boolean");
        this.isWritten = value;
        return;
      case "frame":
        this.frame = getList(value).slice();
        return;
      case "objs":
      case "envs":
        throw new TlaStepEngineFallback(`a state's ${name} written as a value`);
      default:
        this.fields.set(name, value);
    }
  }

  getFrame(): Value[] {
    this.mutations++;
    this.frame ??= getList(getFieldOf(this.state, "frame")).slice();
    return this.frame;
  }

  getObject(id: number): NativeObject {
    const found = this.objects[id];
    if (found !== undefined) return found;
    if (id < 1 || id > this.objectSize)
      throw new TlaStepEngineFallback("an object beyond the heap");
    const object = decodeObject(id, readRecord(this.objectPages, id));
    this.objects[id] = object;
    return object;
  }

  // O(s, v)'s record of an object as the step left it.
  getObjectRecord(id: number, emptyTuple: Value): Value {
    const object = this.getObject(id);
    return object.source ?? this.makeObject(object, emptyTuple);
  }

  // SetO(s, v, o): the object's record replaced, and written.
  setObjectRecord(id: number, record: Value) {
    this.mutations++;
    if (id < 1 || id > this.objectSize)
      throw new TlaStepEngineFallback("an object beyond the heap");
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    const object = decodeObject(id, record);
    const previous = this.objects[id];
    this.objects[id] = object;
    object.isDirty = true;
    if (previous?.isDirty !== true) this.dirtyObjects.push(id);
    if (id <= this.objectMark) this.isWritten = true;
  }

  // Alloc(s, o): the record at the heap's next id, with every environment held from now on.
  allocObjectRecord(record: Value) {
    this.mutations++;
    if (!isFunctionValue(record)) throw new TlaStepEngineFallback("an object that isn't a record");
    const id = ++this.objectSize;
    const object = decodeObject(id, record);
    object.isDirty = true;
    this.objects[id] = object;
    this.dirtyObjects.push(id);
    this.envsHeld = this.environmentSize;
    return id;
  }

  getEnvironmentRecord(id: number, emptyTuple: Value): Value {
    const environment = this.getEnvironment(id);
    return environment.source ?? this.makeEnvironment(environment, emptyTuple);
  }

  // SetE(s, e, env).
  setEnvironmentRecord(id: number, record: Value) {
    this.mutations++;
    if (id < 1 || id > this.environmentSize) {
      throw new TlaStepEngineFallback("an environment beyond the heap");
    }
    if (!isFunctionValue(record))
      throw new TlaStepEngineFallback("an environment that isn't a record");
    const environment = decodeEnvironment(id, record);
    const previous = this.environments[id];
    this.environments[id] = environment;
    environment.isDirty = true;
    if (previous?.isDirty !== true) this.dirtyEnvironments.push(id);
    if (id <= this.environmentMark) this.isWritten = true;
  }

  // AllocEnv(s, env).
  allocEnvironmentRecord(record: Value) {
    this.mutations++;
    if (!isFunctionValue(record))
      throw new TlaStepEngineFallback("an environment that isn't a record");
    const id = ++this.environmentSize;
    const environment = decodeEnvironment(id, record);
    environment.isDirty = true;
    this.environments[id] = environment;
    this.dirtyEnvironments.push(id);
    return id;
  }

  // SetO's write of an object: its slot of the page, and written where the step started with it.
  writeObject(object: NativeObject) {
    this.mutations++;
    object.source = undefined;
    if (!object.isDirty) {
      object.isDirty = true;
      this.dirtyObjects.push(object.id);
    }
    if (object.id <= this.objectMark) this.isWritten = true;
  }

  // Alloc: the object's id is the heap's next, and every environment is held from now on.
  allocObject(proto: Value, objectClass: string, slots: Value, privs: Value, empty: Value) {
    this.mutations++;
    const id = ++this.objectSize;
    const object: NativeObject = {
      id,
      source: undefined,
      proto,
      ext: true,
      objectClass,
      slots,
      privs,
      props: empty,
      buckets: undefined,
      reads: undefined,
      keys: undefined,
      sourceKeys: empty,
      isDirty: true,
    };
    this.objects[id] = object;
    this.dirtyObjects.push(id);
    this.envsHeld = this.environmentSize;
    return object;
  }

  getOwnProperty(object: NativeObject, key: string, keyValue: Value): Value | undefined {
    const bucket = getBucket(key);
    const written = object.buckets?.get(bucket);
    if (written !== undefined) return written.get(key)?.descriptor;
    object.reads ??= new Map();
    const read = object.reads.get(key);
    if (read !== undefined) return read ?? undefined;
    const props = lookup(object.props, bucket);
    const found = props === undefined ? undefined : lookup(props, keyValue);
    object.reads.set(key, found ?? null);
    return found;
  }

  private getWrittenBucket(object: NativeObject, bucket: number) {
    object.buckets ??= new Map();
    const found = object.buckets.get(bucket);
    if (found !== undefined) return found;
    const written = new Map<string, Property>();
    const props = lookup(object.props, bucket);
    if (props !== undefined) {
      if (!isFunctionValue(props)) throw new TlaStepEngineFallback("a lazy bucket");
      for (let index = 0; index < props.domain.length; index++) {
        const keyValue = props.domain[index];
        written.set(getPropertyKey(keyValue), { key: keyValue, descriptor: props.range[index] });
      }
    }
    object.buckets.set(bucket, written);
    return written;
  }

  // PutProp(o, k, d), with SetO's write.
  putProperty(object: NativeObject, key: string, keyValue: Value, descriptor: Value) {
    const bucket = getBucket(key);
    const written = this.getWrittenBucket(object, bucket);
    const property = written.get(key);
    if (property !== undefined) {
      written.set(key, { key: property.key, descriptor });
    } else {
      written.set(key, { key: keyValue, descriptor });
      if (bucket === NAMED_BUCKET) this.getKeys(object).push(keyValue);
    }
    this.writeObject(object);
  }

  // DropProp(o, k), with SetO's write.
  dropProperty(object: NativeObject, key: string) {
    const bucket = getBucket(key);
    const written = this.getWrittenBucket(object, bucket);
    const property = written.get(key);
    if (property !== undefined) {
      written.delete(key);
      if (bucket === NAMED_BUCKET) {
        const keys = this.getKeys(object);
        keys.splice(
          keys.findIndex((inner) => compareValues(inner, property.key) === 0),
          1,
        );
      }
    }
    this.writeObject(object);
  }

  getKeys(object: NativeObject) {
    object.keys ??= getList(object.sourceKeys).slice();
    return object.keys;
  }

  getEnvironment(id: number): NativeEnvironment {
    const found = this.environments[id];
    if (found !== undefined) return found;
    if (id < 1 || id > this.environmentSize) {
      throw new TlaStepEngineFallback("an environment beyond the heap");
    }
    const environment = decodeEnvironment(id, readRecord(this.environmentPages, id));
    this.environments[id] = environment;
    return environment;
  }

  getEnvironmentField(environment: NativeEnvironment, name: string): Value {
    const index = environment.names.indexOf(name);
    if (index === -1) throw new TlaStepEngineFallback(`an environment without ${name}`);
    return environment.values[index];
  }

  setEnvironmentField(environment: NativeEnvironment, name: string, value: Value) {
    const index = environment.names.indexOf(name);
    if (index === -1) throw new TlaStepEngineFallback(`an environment without ${name}`);
    environment.values[index] = value;
    this.writeEnvironment(environment);
  }

  // A declarative environment's binding of a name, or undefined where it has none.
  getBinding(environment: NativeEnvironment, name: string, nameValue: Value): Value | undefined {
    if (environment.bindings !== undefined) return environment.bindings.get(name)?.record;
    if (environment.sourceBindings === 0) return undefined;
    environment.reads ??= new Map();
    const read = environment.reads.get(name);
    if (read !== undefined) return read ?? undefined;
    const found = lookup(environment.sourceBindings, nameValue);
    environment.reads.set(name, found ?? null);
    return found;
  }

  private getBindings(environment: NativeEnvironment) {
    if (environment.bindings !== undefined) return environment.bindings;
    const bindings = new Map<string, Binding>();
    const source = environment.sourceBindings;
    if (source !== 0) {
      if (!isFunctionValue(source)) throw new TlaStepEngineFallback("lazy bindings");
      for (let index = 0; index < source.domain.length; index++) {
        const name = source.domain[index];
        bindings.set(getUnitsKey(name), { name, record: source.range[index] });
      }
    }
    environment.bindings = bindings;
    return bindings;
  }

  // [env EXCEPT !.b[name] = record], or (name :> record) @@ env.b, with SetE's write.
  setBinding(environment: NativeEnvironment, name: string, nameValue: Value, record: Value) {
    const bindings = this.getBindings(environment);
    const binding = bindings.get(name);
    bindings.set(name, { name: binding?.name ?? nameValue, record });
    this.writeEnvironment(environment);
  }

  deleteBinding(environment: NativeEnvironment, name: string) {
    this.getBindings(environment).delete(name);
    this.writeEnvironment(environment);
  }

  writeEnvironment(environment: NativeEnvironment) {
    this.mutations++;
    environment.source = undefined;
    if (!environment.isDirty) {
      environment.isDirty = true;
      this.dirtyEnvironments.push(environment.id);
    }
    if (environment.id <= this.environmentMark) this.isWritten = true;
  }

  // AllocEnv: an environment of a kind and its fields, in the order its TLA+ writes them.
  allocEnvironment(
    kind: string,
    outer: number,
    names: string[],
    values: Value[],
    hasBindings: boolean,
  ) {
    this.mutations++;
    const id = ++this.environmentSize;
    const environment: NativeEnvironment = {
      id,
      source: undefined,
      kind,
      outer,
      names,
      values,
      sourceBindings: 0,
      bindings: hasBindings ? new Map() : undefined,
      reads: undefined,
      isDirty: true,
    };
    this.environments[id] = environment;
    this.dirtyEnvironments.push(id);
    return environment;
  }

  // FreeEnvs's HeapTruncate of the environments to their first size.
  truncateEnvironments(size: number) {
    this.mutations++;
    for (let id = size + 1; id <= this.environmentSize; id++) this.environments[id] = undefined;
    this.environmentSize = size;
  }

  // The TLA+ state that the step reached: the start's own records, pages and fields but those the
  // step changed.
  materialize(emptyTuple: Value): FunctionValue {
    let state: Value = this.state;
    const objs = getFieldOf(state, "objs");
    const envs = getFieldOf(state, "envs");
    const objectHeap = this.materializeHeap(
      objs,
      this.objectPages,
      this.baseObjectSize,
      this.objectSize,
      this.dirtyObjects,
      (id) => this.makeObject(this.objects[id] as NativeObject, emptyTuple),
    );
    const environmentHeap = this.materializeHeap(
      envs,
      this.environmentPages,
      this.baseEnvironmentSize,
      this.environmentSize,
      this.dirtyEnvironments,
      (id) => this.makeEnvironment(this.environments[id] as NativeEnvironment, emptyTuple),
    );
    const set = (name: string, value: Value) => {
      if (getFieldOf(state, name) !== value) state = updateFunction(state, [name], 0, () => value);
    };
    set("objs", objectHeap);
    set("envs", environmentHeap);
    set("envsHeld", this.envsHeld);
    set("written", this.isWritten);
    if (this.frame !== undefined) set("frame", createTuple(this.frame));
    for (const [name, value] of this.fields) set(name, value);
    // The heap reads on from the state it made, whose records the native ones are as they stand.
    this.state = state as FunctionValue;
    this.objectPages = getList(getFieldOf(objectHeap, "pages"));
    this.environmentPages = getList(getFieldOf(environmentHeap, "pages"));
    this.baseObjectSize = this.objectSize;
    this.baseEnvironmentSize = this.environmentSize;
    for (const id of this.dirtyObjects) {
      const object = this.objects[id];
      if (object !== undefined) object.isDirty = false;
    }
    for (const id of this.dirtyEnvironments) {
      const environment = this.environments[id];
      if (environment !== undefined) environment.isDirty = false;
    }
    this.dirtyObjects = [];
    this.dirtyEnvironments = [];
    this.fields.clear();
    return this.state;
  }

  private makeObject(object: NativeObject, emptyTuple: Value): Value {
    object.source ??= this.makeObjectRecordOf(object, emptyTuple);
    return object.source;
  }

  private makeObjectRecordOf(object: NativeObject, emptyTuple: Value): FunctionValue {
    let props = object.props;
    if (object.buckets !== undefined) {
      const pairs: [Value, Value][] = [];
      const propsFunction = object.props;
      if (isFunctionValue(propsFunction)) {
        for (let index = 0; index < propsFunction.domain.length; index++) {
          const bucket = propsFunction.domain[index] as number;
          if (!object.buckets.has(bucket)) pairs.push([bucket, propsFunction.range[index]]);
        }
      }
      for (const [bucket, written] of object.buckets) {
        const entries: [Value, Value][] = [];
        for (const property of written.values()) entries.push([property.key, property.descriptor]);
        pairs.push([bucket, entries.length === 0 ? emptyTuple : createFunction(entries)]);
      }
      props = pairs.length === 0 ? emptyTuple : createFunction(pairs);
    }
    return this.makeObjectRecord([
      object.proto,
      object.ext,
      props,
      object.keys === undefined ? object.sourceKeys : createTuple(object.keys),
      object.objectClass,
      object.slots,
      object.privs,
    ]);
  }

  private makeEnvironment(environment: NativeEnvironment, emptyTuple: Value): Value {
    environment.source ??= this.makeEnvironmentRecordOf(environment, emptyTuple);
    return environment.source;
  }

  private makeEnvironmentRecordOf(
    environment: NativeEnvironment,
    emptyTuple: Value,
  ): FunctionValue {
    const names = environment.names.slice();
    const values = environment.values.slice();
    const kindIndex = names.indexOf("kind");
    const outerIndex = names.indexOf("outer");
    values[kindIndex] = environment.kind;
    values[outerIndex] = environment.outer;
    if (environment.bindings !== undefined || environment.sourceBindings !== 0) {
      let bindings = environment.sourceBindings;
      if (environment.bindings !== undefined) {
        const entries: [Value, Value][] = [];
        for (const binding of environment.bindings.values()) {
          entries.push([binding.name, binding.record]);
        }
        bindings = entries.length === 0 ? emptyTuple : createFunction(entries);
      }
      names.splice(outerIndex + 1, 0, "b");
      values.splice(outerIndex + 1, 0, bindings);
    }
    return createShape(names)(values);
  }

  // A heap's record [size, pages] with the records of the dirty ids made again, the records past
  // size dropped, and every other page the start's own.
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
        for (let slot = pageLength; slot < length; slot++)
          appended.push(makeRecord(first + slot + 1));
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
