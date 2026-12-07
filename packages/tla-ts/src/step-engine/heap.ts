import {
  applyFunction,
  compareValues,
  createSortedRecord,
  findKeyPosition,
  getFieldSlots,
  getRecordShape,
  getShape,
  getSequenceElements,
  isElementOf,
  type FunctionValue,
  type Value,
} from "../values";
import { TlaStepEngineFallback } from "../errors";

export const NAMED_BUCKET = -1;

export const createShape = (written: string[]) => {
  const order = written
    .map((_entry, index) => index)
    .sort((left, right) => compareValues(written[left], written[right]));
  const names = order.map((index) => written[index]);
  const shape = getRecordShape(names);
  const writtenKeys = names.some((name, index) => name !== written[index]) ? written : undefined;
  const make = (values: Value[]) => {
    const record = createSortedRecord(
      names,
      order.map((index) => values[index]),
      shape,
    );
    if (writtenKeys !== undefined) record.writtenKeys = writtenKeys;
    return record;
  };
  return Object.assign(make, { names, shape, writtenKeys });
};

export type Shape = ReturnType<typeof createShape>;

export const getBuiltNames = (names: string[], hasBindings: boolean) => {
  if (!hasBindings) return names;
  const built = names.slice();
  built.splice(names.indexOf("outer") + 1, 0, "b");
  return built;
};

export interface EnvironmentLayout {
  readonly names: string[];
  readonly builtShape: Shape;
}

export const createEnvironmentLayout = (names: string[]): EnvironmentLayout => ({
  names,
  builtShape: createShape(getBuiltNames(names, true)),
});

const isFunctionValue = (value: Value | undefined): value is FunctionValue =>
  typeof value === "object" && value.kind === "Function";

export interface Field {
  readonly name: string;
  readonly slots: number[];
}

export const createField = (name: string): Field => ({ name, slots: getFieldSlots(name) });

export const FIELDS = {
  b: createField("b"),
  bare: createField("bare"),
  base: createField("base"),
  body: createField("body"),
  c: createField("c"),
  callable: createField("callable"),
  callers: createField("callers"),
  class: createField("class"),
  classCtor: createField("classCtor"),
  code: createField("code"),
  configurable: createField("configurable"),
  constant: createField("constant"),
  constructor: createField("constructor"),
  ctorKind: createField("ctorKind"),
  ctx: createField("ctx"),
  data: createField("data"),
  deadline: createField("deadline"),
  deferred: createField("deferred"),
  deletable: createField("deletable"),
  description: createField("description"),
  done: createField("done"),
  e: createField("e"),
  enumerable: createField("enumerable"),
  env: createField("env"),
  environments: createField("environments"),
  envs: createField("envs"),
  envsHeld: createField("envsHeld"),
  exitCode: createField("exitCode"),
  exportName: createField("exportName"),
  exports: createField("exports"),
  ext: createField("ext"),
  extra: createField("extra"),
  f: createField("f"),
  fields: createField("fields"),
  file: createField("file"),
  fn: createField("fn"),
  frame: createField("frame"),
  gen: createField("gen"),
  get: createField("get"),
  globalEnv: createField("globalEnv"),
  has: createField("has"),
  host: createField("host"),
  i: createField("i"),
  id: createField("id"),
  init: createField("init"),
  initializers: createField("initializers"),
  intrinsics: createField("intrinsics"),
  isConst: createField("isConst"),
  isHandled: createField("isHandled"),
  it: createField("it"),
  iterated: createField("iterated"),
  iterationKind: createField("iterationKind"),
  iterator: createField("iterator"),
  jobs: createField("jobs"),
  k: createField("k"),
  key: createField("key"),
  keys: createField("keys"),
  kind: createField("kind"),
  labels: createField("labels"),
  length: createField("length"),
  lets: createField("lets"),
  lex: createField("lex"),
  localExports: createField("localExports"),
  localName: createField("localName"),
  m: createField("m"),
  mode: createField("mode"),
  module: createField("module"),
  modules: createField("modules"),
  mutable: createField("mutable"),
  name: createField("name"),
  names: createField("names"),
  neg: createField("neg"),
  next: createField("next"),
  objects: createField("objects"),
  objs: createField("objs"),
  outer: createField("outer"),
  pages: createField("pages"),
  parts: createField("parts"),
  priv: createField("priv"),
  privateCount: createField("privateCount"),
  privateMethods: createField("privateMethods"),
  privs: createField("privs"),
  props: createField("props"),
  proto: createField("proto"),
  randomKeys: createField("randomKeys"),
  realm: createField("realm"),
  realmId: createField("realmId"),
  realms: createField("realms"),
  s: createField("s"),
  set: createField("set"),
  setData: createField("setData"),
  size: createField("size"),
  slot: createField("slot"),
  slots: createField("slots"),
  sourceText: createField("sourceText"),
  stackGet: createField("stackGet"),
  stackSet: createField("stackSet"),
  state: createField("state"),
  storage: createField("storage"),
  strict: createField("strict"),
  symbol: createField("symbol"),
  symbolRegistry: createField("symbolRegistry"),
  syms: createField("syms"),
  target: createField("target"),
  task: createField("task"),
  tasks: createField("tasks"),
  text: createField("text"),
  this: createField("this"),
  thisMode: createField("thisMode"),
  type: createField("type"),
  units: createField("units"),
  value: createField("value"),
  var: createField("var"),
  waiters: createField("waiters"),
  weakMapData: createField("weakMapData"),
  weakSetData: createField("weakSetData"),
  writable: createField("writable"),
  writeMark: createField("writeMark"),
  written: createField("written"),
};

export const getField = (record: Value | undefined, field: Field): Value | undefined => {
  if (!isFunctionValue(record)) return undefined;
  if (getShape(record) > 0) {
    const slot = field.slots[record.shape];
    return slot >= 0 ? record.range[slot] : undefined;
  }
  if (record.functionClass === "tuple") return undefined;
  const domain = record.domain;
  for (let index = 0; index < domain.length; index++) {
    if (domain[index] === field.name) return record.range[index];
  }
  return undefined;
};

export const getFieldOf = (record: Value | undefined, field: Field): Value => {
  const value = getField(record, field);
  if (value === undefined) throw new TlaStepEngineFallback(`a record without ${field.name}`);
  return value;
};

export const getList = (value: Value): Value[] => {
  const elements = isFunctionValue(value) ? getSequenceElements(value) : undefined;
  if (elements === undefined) throw new TlaStepEngineFallback("a list that isn't a tuple");
  return elements;
};

export const getNumber = (value: unknown): number => {
  if (typeof value !== "number") throw new TlaStepEngineFallback("a number that isn't an integer");
  return value;
};

export const getString = (value: unknown): string => {
  if (typeof value !== "string") throw new TlaStepEngineFallback("a string that isn't one");
  return value;
};

export const getFunction = (value: Value | undefined): FunctionValue => {
  if (!isFunctionValue(value)) throw new TlaStepEngineFallback("a lazy function");
  return value;
};

export const lookup = (value: Value, key: Value): Value | undefined => {
  if (typeof value === "object" && value.kind === "LazyFunction" && !value.isApplicationObserved) {
    return isElementOf(key, value.domain) ? applyFunction(value, key) : undefined;
  }
  if (!isFunctionValue(value)) throw new TlaStepEngineFallback("a lazy function");
  if (value.domain.length === 0) return undefined;
  const position = findKeyPosition(value, key);
  return position === -1 ? undefined : value.range[position];
};

const compareUnits = (units: Value, text: string) => {
  if (
    !isFunctionValue(units) ||
    units.functionClass !== "tuple" ||
    units.writtenKeys !== undefined
  ) {
    return undefined;
  }
  const elements = units.range;
  if (elements.length !== text.length) return elements.length - text.length;
  for (let index = 0; index < elements.length; index++) {
    const unit = elements[index];
    if (typeof unit !== "number") return undefined;
    const difference = unit - text.charCodeAt(index);
    if (difference !== 0) return difference;
  }
  return 0;
};

export const findUnitsPosition = (map: Value, text: string, typedShape: number) => {
  if (!isFunctionValue(map)) return Number.NaN;
  const domain = map.domain;
  let low = 0;
  let high = domain.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    let key = domain[middle];
    if (typedShape > 0) {
      if (
        !isFunctionValue(key) ||
        key.writtenKeys !== undefined ||
        getShape(key) !== typedShape ||
        key.range[0] !== "string"
      ) {
        return Number.NaN;
      }
      key = key.range[1];
    }
    const comparison = compareUnits(key, text);
    if (comparison === undefined) return Number.NaN;
    if (comparison === 0) return middle;
    if (comparison < 0) low = middle + 1;
    else high = middle - 1;
  }
  return -1;
};

export const getUnitsKey = (units: Value): string => {
  const elements = getList(units);
  let text = "";
  for (let index = 0; index < elements.length; index++) {
    text += String.fromCharCode(getNumber(elements[index]));
  }
  return text;
};

export const getPropertyKey = (key: Value): string => {
  const type = getField(key, FIELDS.type);
  if (type === "string") return `s${getUnitsKey(getFieldOf(key, FIELDS.value))}`;
  if (type === "symbol") return `y${getNumber(getField(key, FIELDS.id))}`;
  throw new TlaStepEngineFallback("a property key of another type");
};

const INDEX_LIMIT = [52, 50, 57, 52, 57, 54, 55, 50, 57, 53];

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
