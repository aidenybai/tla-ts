import type { Context, Environment } from "../evaluate";
import { TlaStepEngineFallback } from "../errors";
import { createRecord, createTuple, isModelValue, updateFunction, type Value } from "../values";
import { createShape, getField, getFieldOf, type EngineHeap, type Shape } from "./heap";
import type { NativeHeap } from "./native-heap";

// The engine's registers while it runs a call: the heap of the state, the program, and the check's
// context, which a crossing into JS.tla evaluates in. A crossing's TLA+ may call program code,
// which runs a nested engine, so each entry saves and restores them.

// What a result-kind closure returns for an abrupt completion, which the heap holds.
export const ABRUPT: unique symbol = Symbol("abrupt");
// What a state-kind closure returns: the state is the heap's.
export const STATE: unique symbol = Symbol("state");

export type Kind = "value" | "state" | "result" | "record";

// A state record's fields but s, as a record-kind closure returns them.
export type StateRecord = Map<string, Value>;

// A result that holds fields beside s and c, as a loop's iteration and an iterator's step make,
// which a result-kind closure returns boxed with its completion.
export class Extended {
  readonly completion: Value;
  readonly fields: StateRecord;

  constructor(completion: Value, fields: StateRecord) {
    this.completion = completion;
    this.fields = fields;
  }
}

// What a result-kind closure returns.
export type Result = Value | typeof ABRUPT | Extended;

export interface Constants {
  undefinedValue: Value;
  nullValue: Value;
  trueValue: Value;
  falseValue: Value;
  empty: Value;
  absent: Value;
  emptyTuple: Value;
  makeCompletion: Shape;
  makeResult: Shape;
  makeTyped: Shape;
  makeObjectRef: Shape;
  makeDescriptor: Shape;
  makeBinding: Shape;
  makeReference: Shape;
  makeEnvironmentBase: Shape;
  makeFrame: Shape;
  makeCaller: Shape;
  makeContext: Shape;
  makeNumber: Shape;
  makeLocalBase: Shape;
  makeCallee: Shape;
  makeType: Shape;
  makeObjectRecord: Shape;
  makeNone: Shape;
  makeMadeBy: Shape;
  makeArrayIterator: Shape;
  makeSlots: Shape;
}

export const createConstants = (environment: Environment, getValue: (name: string) => Value) => {
  const empty = environment.constants.get("Empty@ESRuntime");
  const absent = environment.constants.get("Absent@ESRuntime");
  if (
    empty === undefined ||
    absent === undefined ||
    !isModelValue(empty) ||
    !isModelValue(absent)
  ) {
    throw new TlaStepEngineFallback("a runtime whose Empty or Absent isn't a model value");
  }
  return {
    undefinedValue: getValue("Undefined@ESRuntime"),
    nullValue: getValue("Null@ESRuntime"),
    trueValue: getValue("True@ESRuntime"),
    falseValue: getValue("False@ESRuntime"),
    empty,
    absent,
    emptyTuple: createTuple([]),
    makeCompletion: createShape(["type", "value", "target"]),
    makeResult: createShape(["s", "c"]),
    makeTyped: createShape(["type", "value"]),
    makeObjectRef: createShape(["type", "id"]),
    makeDescriptor: createShape(["value", "writable", "get", "set", "enumerable", "configurable"]),
    makeBinding: createShape(["value", "mutable", "init", "strict", "deletable"]),
    makeReference: createShape(["type", "base", "name", "strict", "this"]),
    makeEnvironmentBase: createShape(["type", "env"]),
    makeFrame: createShape(["f", "args", "this", "isNew", "site", "next"]),
    makeCaller: createShape(["f", "args", "next"]),
    makeContext: createShape(["lex", "var", "priv", "fn", "gen"]),
    makeNumber: createShape(["k", "neg", "i", "m", "e"]),
    makeLocalBase: createShape(["type", "slot", "constant"]),
    makeCallee: createShape(["f", "this"]),
    makeType: createShape(["type"]),
    makeObjectRecord: createShape(["proto", "ext", "props", "keys", "class", "slots", "privs"]),
    makeNone: createShape(["none"]),
    makeMadeBy: createShape(["none", "madeBy"]),
    makeArrayIterator: createShape(["iterated", "next", "kind", "state"]),
    makeSlots: createShape([
      "realm",
      "kind",
      "params",
      "body",
      "env",
      "priv",
      "thisMode",
      "strict",
      "home",
      "ctorKind",
      "classCtor",
      "constructor",
      "fields",
      "privateMethods",
      "initializers",
      "initializerName",
      "sourceText",
    ]),
  } satisfies Constants;
};

export interface Counts {
  // How many times each of ProgramCode's hooks ran natively.
  entries: Map<string, number>;
  fallbacks: Map<string, number>;
  crossings: Map<string, number>;
}

export const counts: Counts = {
  entries: new Map(),
  fallbacks: new Map(),
  crossings: new Map(),
};

export const addCount = (map: Map<string, number>, key: string) => {
  map.set(key, (map.get(key) ?? 0) + 1);
};

export interface Registers {
  heap: EngineHeap;
  nativeHeap: NativeHeap;
  constants: Constants;
  context: Context;
}

// The registers of the engine that runs, which entering and leaving a call swap.
export const registers = {} as Registers;

// A completion record as the engine returns it: its value where it's a normal completion with
// no target, or ABRUPT with the heap holding it.
export const fromCompletion = (completion: Value): Value | typeof ABRUPT => {
  if (getField(completion, "type") === "normal") {
    if (!isEmpty(getFieldOf(completion, "target"))) {
      throw new TlaStepEngineFallback("a normal completion with a target");
    }
    return getFieldOf(completion, "value");
  }
  registers.heap.completion = completion;
  return ABRUPT;
};

// The completion record of a result as JS.tla holds it.
export const toCompletion = (result: Result): Value =>
  result === ABRUPT
    ? registers.heap.completion
    : result instanceof Extended
      ? result.completion
      : registers.constants.makeCompletion(["normal", result, registers.constants.empty]);

// A result as the engine returns it from JS.tla's record of it.
export const fromResult = (record: Value): Result => {
  if (typeof record !== "object" || record.kind !== "Function") {
    throw new TlaStepEngineFallback("a result that isn't a record");
  }
  if (record.domain.length === 2) return fromCompletion(getFieldOf(record, "c"));
  const fields: StateRecord = new Map();
  for (let index = 0; index < record.domain.length; index++) {
    const name = record.domain[index] as string;
    if (name !== "s" && name !== "c") fields.set(name, record.range[index]);
  }
  return new Extended(getFieldOf(record, "c"), fields);
};

// JS.tla's record of a result in a state.
export const toResultRecord = (state: Value, result: Result): Value => {
  if (!(result instanceof Extended)) {
    return registers.constants.makeResult([state, toCompletion(result)]);
  }
  return createRecord([["s", state], ["c", result.completion], ...result.fields]);
};

// IsAbrupt(r).
export const isAbrupt = (result: Result) =>
  result === ABRUPT ||
  (result instanceof Extended && getField(result.completion, "type") !== "normal");

// Val(r).
export const getResultValue = (result: Result): Value =>
  result === ABRUPT
    ? getFieldOf(registers.heap.completion, "value")
    : result instanceof Extended
      ? getFieldOf(result.completion, "value")
      : result;

// Abrupt(s, c) of a throw of a value.
export const throwValue = (value: Value) => {
  registers.heap.completion = registers.constants.makeCompletion([
    "throw",
    value,
    registers.constants.empty,
  ]);
  return ABRUPT;
};

// UpdateEmpty(c, v).
export const updateEmpty = (completion: Value, value: Value) =>
  !isEmpty(getFieldOf(completion, "value"))
    ? completion
    : updateFunction(completion, ["value"], 0, () => value);

// Whether a value is a model value, which the check makes anew for each environment that prepares
// the runtime, so that two of a name are equal but may be distinct objects.
const isModelOf = (value: Value, model: Value) =>
  value === model ||
  (typeof value === "object" &&
    value.kind === "ModelValue" &&
    typeof model === "object" &&
    model.kind === "ModelValue" &&
    value.name === model.name);

export const isEmpty = (value: Value) => isModelOf(value, registers.constants.empty);

export const isAbsent = (value: Value) => isModelOf(value, registers.constants.absent);

export const getBoolean = (isTrue: boolean) =>
  isTrue ? registers.constants.trueValue : registers.constants.falseValue;

// EnterRealm(s, id).
export const enterRealm = (id: Value) => {
  const heap = registers.heap;
  if (id === heap.getStateField("realmId")) return;
  const realms = heap.getStateField("realms");
  const realm =
    typeof realms === "object" && realms.kind === "Function" && typeof id === "number"
      ? realms.range[id - 1]
      : undefined;
  if (realm === undefined) throw new TlaStepEngineFallback("a realm beyond the state's");
  heap.setStateField("realmId", id);
  heap.setStateField("realm", getFieldOf(realm, "intrinsics"));
  heap.setStateField("globalEnv", getFieldOf(realm, "globalEnv"));
};
