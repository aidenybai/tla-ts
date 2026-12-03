import { TlaStepEngineFallback } from "../errors";
import { createTuple, isModelValue, type FunctionValue, type Value } from "../values";
import { registers } from "./engine";
import { getField, getFieldOf, getList, getNumber } from "./heap";

// JS.tla's values as plain JavaScript data, which the native path runs on: a number is a JS
// number, a string is a JS string of its code units, an object or symbol is a handle interned by
// its id, and a reference, context or callee is a small record. A TLA+ scalar that flows where a
// JS value can is boxed in Raw, so that the two convert back unambiguously; any other TLA+ value
// (a bigint, a host value, a tuple) stays itself. Values convert to and from TLA+ only at the
// edges: fault-in, materialization and crossings into JS.tla.

export const EMPTY: unique symbol = Symbol("Empty");
export const ABSENT: unique symbol = Symbol("Absent");
export const UNRESOLVABLE: unique symbol = Symbol("Unresolvable");

export class NObj {
  readonly id: number;

  constructor(id: number) {
    this.id = id;
  }
}

export class NSym {
  readonly id: number;

  constructor(id: number) {
    this.id = id;
  }
}

// A TLA+ integer, string or boolean where a JS value can be.
export class Raw {
  readonly value: Value;

  constructor(value: Value) {
    this.value = value;
  }
}

export class NEnvBase {
  readonly env: number;

  constructor(env: number) {
    this.env = env;
  }
}

export class NLocalBase {
  readonly slot: number;
  readonly constant: boolean;

  constructor(slot: number, constant: boolean) {
    this.slot = slot;
    this.constant = constant;
  }
}

export type NBase = NEnvBase | NLocalBase | typeof UNRESOLVABLE | N;

export class NRef {
  readonly base: NBase;
  readonly name: N;
  readonly strict: boolean;
  readonly this: N;

  constructor(base: NBase, name: N, strict: boolean, thisValue: N) {
    this.base = base;
    this.name = name;
    this.strict = strict;
    this.this = thisValue;
  }
}

export class NCtx {
  readonly lex: number;
  readonly var: number;
  readonly priv: Value;
  readonly fn: N;
  readonly gen: N;

  constructor(lex: number, varEnv: number, priv: Value, fn: N, gen: N) {
    this.lex = lex;
    this.var = varEnv;
    this.priv = priv;
    this.fn = fn;
    this.gen = gen;
  }
}

export class NCallee {
  readonly f: N;
  readonly this: N;

  constructor(f: N, thisValue: N) {
    this.f = f;
    this.this = thisValue;
  }
}

// A property descriptor, whose fields are JS values, JS booleans or ABSENT. Descriptors are
// immutable: a write makes a new one.
export class NDesc {
  readonly value: N;
  readonly writable: N;
  readonly get: N;
  readonly set: N;
  readonly enumerable: N;
  readonly configurable: N;
  // The TLA+ record it was read from or made as.
  tla: Value | undefined;

  constructor(value: N, writable: N, get: N, set: N, enumerable: N, configurable: N) {
    this.value = value;
    this.writable = writable;
    this.get = get;
    this.set = set;
    this.enumerable = enumerable;
    this.configurable = configurable;
    this.tla = undefined;
  }
}

// A completion, with the context an "iterate" one carries, as Iterate's result's ctx.
export class NCompletion {
  readonly type: string;
  readonly value: N;
  readonly target: Value;
  readonly ctx: N;

  constructor(type: string, value: N, target: Value, ctx: N = undefined) {
    this.type = type;
    this.value = value;
    this.target = target;
    this.ctx = ctx;
  }
}

export type N =
  | undefined
  | null
  | boolean
  | number
  | string
  | NObj
  | NSym
  | Raw
  | NRef
  | NCtx
  | NCallee
  | NEnvBase
  | NLocalBase
  | NDesc
  | typeof EMPTY
  | typeof ABSENT
  | typeof UNRESOLVABLE
  | N[]
  | Value;

export const isData = (descriptor: NDesc) =>
  descriptor.value !== ABSENT || descriptor.writable !== ABSENT;

export const dataDesc = (value: N, writable: boolean, enumerable: boolean, configurable: boolean) =>
  new NDesc(value, writable, ABSENT, ABSENT, enumerable, configurable);

const INT_LIMIT = 1073741824;
const view = new DataView(new ArrayBuffer(8));

// ESNumber's canonical record of a double: an integer within IntLimit, -0, NaN, an infinity, or
// an odd mantissa below 2^53 in limbs of 15 bits with an exponent.
export const numberToTla = (number: number): Value => {
  const constants = registers.constants;
  const emptyTuple = constants.emptyTuple;
  const makeNumber = constants.makeNumber;
  const makeTyped = constants.makeTyped;
  if (Number.isInteger(number) && Math.abs(number) < INT_LIMIT && !Object.is(number, -0)) {
    return makeTyped(["number", makeNumber(["int", number < 0, number, emptyTuple, 0])]);
  }
  if (Object.is(number, -0)) {
    return makeTyped(["number", makeNumber(["nzero", true, 0, emptyTuple, 0])]);
  }
  if (Number.isNaN(number)) {
    return makeTyped(["number", makeNumber(["nan", false, 0, emptyTuple, 0])]);
  }
  if (!Number.isFinite(number)) {
    return makeTyped(["number", makeNumber(["inf", number < 0, 0, emptyTuple, 0])]);
  }
  view.setFloat64(0, number);
  const high = view.getUint32(0);
  const exponentBits = (high >>> 20) & 0x7ff;
  const fraction = (high & 0xfffff) * 4294967296 + view.getUint32(4);
  let mantissa = exponentBits === 0 ? fraction : fraction + 4503599627370496;
  let exponent = exponentBits === 0 ? -1074 : exponentBits - 1075;
  while (mantissa % 2 === 0) {
    mantissa /= 2;
    exponent++;
  }
  const limbs: Value[] = [];
  for (; mantissa > 0; mantissa = Math.floor(mantissa / 32768)) limbs.push(mantissa % 32768);
  return makeTyped(["number", makeNumber(["fin", number < 0, 0, createTuple(limbs), exponent])]);
};

export const numberFromTla = (record: Value): number => {
  const kind = getField(record, "k");
  const isNegative = getField(record, "neg") === true;
  if (kind === "int") return getNumber(getField(record, "i"));
  if (kind === "nzero") return -0;
  if (kind === "nan") return Number.NaN;
  if (kind === "inf") return isNegative ? -Infinity : Infinity;
  const limbs = getList(getFieldOf(record, "m"));
  let mantissa = 0;
  for (let index = limbs.length - 1; index >= 0; index--) {
    mantissa = mantissa * 32768 + getNumber(limbs[index]);
  }
  const magnitude = mantissa * 2 ** getNumber(getField(record, "e"));
  return isNegative ? -magnitude : magnitude;
};

export const stringToUnits = (text: string): FunctionValue => {
  const units: Value[] = [];
  for (let index = 0; index < text.length; index++) units.push(text.charCodeAt(index));
  return createTuple(units);
};

export const unitsToString = (units: Value): string => {
  const elements = getList(units);
  let text = "";
  for (let index = 0; index < elements.length; index++) {
    text += String.fromCharCode(getNumber(elements[index]));
  }
  return text;
};

// The TLA+ value of a native one.
export const toTla = (value: N): Value => {
  const constants = registers.constants;
  const makeId = constants.makeObjectRef;
  switch (typeof value) {
    case "undefined":
      return constants.undefinedValue;
    case "boolean":
      return value ? constants.trueValue : constants.falseValue;
    case "number":
      return numberToTla(value);
    case "string":
      return constants.makeTyped(["string", stringToUnits(value)]);
    case "symbol":
      return value === EMPTY
        ? constants.empty
        : value === ABSENT
          ? constants.absent
          : constants.makeType(["unresolvable"]);
    default:
  }
  if (value === null) return constants.nullValue;
  if (value instanceof NObj) return makeId(["object", value.id]);
  if (value instanceof NSym) return makeId(["symbol", value.id]);
  if (value instanceof Raw) return value.value;
  if (value instanceof NRef) {
    return constants.makeReference([
      "reference",
      toTla(value.base),
      toTla(value.name),
      value.strict,
      toTla(value.this),
    ]);
  }
  if (value instanceof NEnvBase) return constants.makeEnvironmentBase(["env", value.env]);
  if (value instanceof NLocalBase) {
    return constants.makeLocalBase(["local", value.slot, value.constant]);
  }
  if (value instanceof NCtx) {
    return constants.makeContext([
      value.lex,
      value.var,
      value.priv,
      toTla(value.fn),
      toTla(value.gen),
    ]);
  }
  if (value instanceof NCallee) return constants.makeCallee([toTla(value.f), toTla(value.this)]);
  if (value instanceof NDesc) {
    value.tla ??= constants.makeDescriptor([
      toTla(value.value),
      toTla(value.writable),
      toTla(value.get),
      toTla(value.set),
      toTla(value.enumerable),
      toTla(value.configurable),
    ]);
    return value.tla;
  }
  if (Array.isArray(value)) return createTuple(value.map(toTla));
  return value;
};

const getModelName = (value: Value) => (isModelValue(value) ? value.name : undefined);

export const isEmptyModel = (value: Value) =>
  getModelName(value) === getModelName(registers.constants.empty);

// The native value of a TLA+ one.
export const fromTla = (value: Value): N => {
  if (typeof value !== "object") return new Raw(value);
  if (isModelValue(value)) {
    if (value.name === getModelName(registers.constants.empty)) return EMPTY;
    if (value.name === getModelName(registers.constants.absent)) return ABSENT;
    return value;
  }
  if (value.kind !== "Function") return value;
  const type = getField(value, "type");
  if (type === undefined) {
    if (value.domain.length === 5 && getField(value, "lex") !== undefined) {
      return new NCtx(
        getNumber(getField(value, "lex")),
        getNumber(getField(value, "var")),
        getFieldOf(value, "priv"),
        fromTla(getFieldOf(value, "fn")),
        fromTla(getFieldOf(value, "gen")),
      );
    }
    if (value.domain.length === 2 && getField(value, "f") !== undefined) {
      return new NCallee(fromTla(getFieldOf(value, "f")), fromTla(getFieldOf(value, "this")));
    }
    return value;
  }
  const heap = registers.nativeHeap;
  switch (type) {
    case "undefined":
      return undefined;
    case "null":
      return null;
    case "boolean":
      return value.domain.length === 2 ? getField(value, "value") === true : value;
    case "number":
      return value.domain.length === 2 ? numberFromTla(getFieldOf(value, "value")) : value;
    case "string":
      return value.domain.length === 2 ? unitsToString(getFieldOf(value, "value")) : value;
    case "object":
      return heap.getRef(getNumber(getField(value, "id")));
    case "symbol":
      return heap.getSymbol(getNumber(getField(value, "id")));
    case "reference":
      return new NRef(
        fromTla(getFieldOf(value, "base")),
        fromTla(getFieldOf(value, "name")),
        getField(value, "strict") === true,
        fromTla(getFieldOf(value, "this")),
      );
    case "env":
      return new NEnvBase(getNumber(getField(value, "env")));
    case "local":
      return new NLocalBase(
        getNumber(getField(value, "slot")),
        getField(value, "constant") === true,
      );
    case "unresolvable":
      return UNRESOLVABLE;
    default:
      return value;
  }
};

export const descriptorFromTla = (record: Value): NDesc => {
  const descriptor = new NDesc(
    fromTla(getFieldOf(record, "value")),
    fromTla(getFieldOf(record, "writable")),
    fromTla(getFieldOf(record, "get")),
    fromTla(getFieldOf(record, "set")),
    fromTla(getFieldOf(record, "enumerable")),
    fromTla(getFieldOf(record, "configurable")),
  );
  descriptor.tla = record;
  return descriptor;
};

// A TLA+ scalar from a native value that holds one.
export const toRaw = (value: N): Value => (value instanceof Raw ? value.value : toTla(value));

// A list of native values from a JS array or a TLA+ tuple.
export const toList = (value: N): N[] => {
  if (Array.isArray(value)) return value;
  if (typeof value === "object" && value !== null && "kind" in value) {
    return getList(value).map(fromTla);
  }
  throw new TlaStepEngineFallback("a list that isn't a tuple");
};

// The JS type of a native value, as JS.tla's v.type reads it, or undefined for another value.
export const getType = (value: N): string | undefined => {
  switch (typeof value) {
    case "undefined":
      return "undefined";
    case "boolean":
      return "boolean";
    case "number":
      return "number";
    case "string":
      return "string";
    default:
  }
  if (value === null) return "null";
  if (value instanceof NObj) return "object";
  if (value instanceof NSym) return "symbol";
  if (value instanceof NRef) return "reference";
  if (typeof value === "object" && "kind" in value && value.kind === "Function") {
    const type = getField(value, "type");
    return typeof type === "string" ? type : undefined;
  }
  return undefined;
};

// Whether a value is a JS value the native path compares natively: not a host value, a bigint or
// another value it keeps as TLA+.
export const isPlain = (value: N) =>
  typeof value !== "object" || value === null || value instanceof NObj || value instanceof NSym;

// PropBucket(k) of a string key: -1 for a named key, else the array index's bucket.
export const getBucket = (key: string) => {
  const length = key.length;
  if (length === 0 || length > 10) return -1;
  for (let index = 0; index < length; index++) {
    const unit = key.charCodeAt(index);
    if (unit < 48 || unit > 57) return -1;
  }
  if (length > 1 && key.charCodeAt(0) === 48) return -1;
  if (length === 10 && key > "4294967294") return -1;
  return length <= 2 ? 0 : Number(key.slice(0, -2));
};

export type NKey = string | NSym;
