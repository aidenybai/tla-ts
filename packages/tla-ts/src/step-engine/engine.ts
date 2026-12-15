import type { Environment } from "../evaluate";
import { TlaStepEngineFallback } from "../errors";
import { createTuple, isModelValue, type ModelValue, type Value } from "../values";
import { createEnvironmentLayout, createShape, type EnvironmentLayout, type Shape } from "./heap";
import type { NativeHeap } from "./native-heap";
import type { NSym } from "./native-values";

export const STATE: unique symbol = Symbol("state");

export type Kind = "value" | "state" | "result" | "record" | "iterated";

export interface Constants {
  undefinedValue: Value;
  nullValue: Value;
  noPrivateEnvironment: Value;
  trueValue: Value;
  falseValue: Value;
  empty: ModelValue;
  absent: ModelValue;
  emptyTuple: Value;
  makeCompletion: Shape;
  makeResult: Shape;
  makeTyped: Shape;
  makeBigInt: Shape;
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
  makeData: Shape;
  makeObjectRecord: Shape;
  makeRandomKeyedObjectRecord: Shape;
  makeNone: Shape;
  makeMadeBy: Shape;
  makeArrayIterator: Shape;
  makeSlots: Shape;
  declarativeEnvironment: EnvironmentLayout;
  functionEnvironment: EnvironmentLayout;
  symbols: NSym[];
  keys: Map<string, Value>;
}

export const ENGINE_VALUE_NAMES = [
  "Undefined@ESRuntime",
  "Null@ESRuntime",
  "NoPrivateEnvironment@ESRuntime",
  "True@ESRuntime",
  "False@ESRuntime",
] as const;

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
  const [undefinedValue, nullValue, noPrivateEnvironment, trueValue, falseValue] =
    ENGINE_VALUE_NAMES.map(getValue);
  return {
    undefinedValue,
    nullValue,
    noPrivateEnvironment,
    trueValue,
    falseValue,
    empty,
    absent,
    emptyTuple: createTuple([]),
    makeCompletion: createShape(["type", "value", "target"]),
    makeResult: createShape(["s", "c"]),
    makeTyped: createShape(["type", "value"]),
    makeBigInt: createShape(["neg", "mag"]),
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
    makeData: createShape(["data"]),
    makeObjectRecord: createShape(["proto", "ext", "props", "keys", "class", "slots", "privs"]),
    makeRandomKeyedObjectRecord: createShape([
      "proto",
      "ext",
      "props",
      "keys",
      "class",
      "slots",
      "privs",
      "randomKeys",
    ]),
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
    declarativeEnvironment: createEnvironmentLayout(["kind", "outer"]),
    functionEnvironment: createEnvironmentLayout([
      "kind",
      "outer",
      "this",
      "thisStatus",
      "fn",
      "newTarget",
    ]),
    symbols: [],
    keys: new Map(),
  } satisfies Constants;
};

export interface Counts {
  entries: Map<string, number>;
  fallbacks: Map<string, number>;
  crossings: Map<string, number>;
  pureCrossingSites: Map<string, number>;
}

export const counts: Counts = {
  entries: new Map(),
  fallbacks: new Map(),
  crossings: new Map(),
  pureCrossingSites: new Map(),
};

export const addCount = (map: Map<string, number>, key: string) => {
  map.set(key, (map.get(key) ?? 0) + 1);
};

class Registers {
  declare nativeHeap: NativeHeap;
  declare constants: Constants;
}

export const registers = new Registers();
