import { TlaStepEngineFallback } from "../errors";
import {
  combineFunctions,
  createFunction,
  createTuple,
  updateFunction,
  valuesEqual,
  type FunctionValue,
  type Value,
} from "../values";
import {
  callOperator,
  callTla,
  crossInto,
  getCompiledCode,
  getDefinition,
  runDefinition,
  type CompiledDefinition,
  resolveConstant,
  resolveHook,
  type Native,
  type Program,
} from "./compile";
import {
  ABRUPT,
  enterRealm,
  isAbsent,
  isEmpty,
  fromCompletion,
  getBoolean,
  registers,
  STATE,
  updateEmpty,
  type Constants,
  type Kind,
  type StateRecord,
} from "./engine";
import {
  createShape,
  getBucket,
  getField,
  getFieldOf,
  getList,
  getNumber,
  getPropertyKey,
  getUnitsKey,
  lookup,
  NAMED_BUCKET,
  type NativeEnvironment,
  type NativeObject,
} from "./heap";

// JS.tla's operators that the engine runs natively over its heap, by key, each a port of its TLA+
// that reaches the same state and completion. A port handles the common cases and runs the rest
// in JS.tla, from the state it was given, before it changed anything.

type Result = Value | typeof ABRUPT;

const DECLARATIVE_KINDS = new Set(["declarative", "catch", "function", "module"]);
// ESNumber's IntLimit: a Number of kind "int" is an integer strictly within it.
const INT_LIMIT = 1073741824;
const CALLABLE_CLASSES = new Set(["function", "builtin", "bound", "proxy", "wrapped"]);
const GET_CLASSES = new Set(["proxy", "arguments", "typedArray", "namespace", "string"]);
const SET_CLASSES = new Set([...GET_CLASSES, "array"]);

const getType = (value: Value) => getField(value, "type");

// Whether a value is JS.tla's True, which TLA+ compares by value.
const isTrue = (value: Value) => getType(value) === "boolean" && getField(value, "value") === true;

// [record EXCEPT !.name = value].
const setField = (record: Value, name: string, value: Value) =>
  updateFunction(record, [name], 0, () => value);

const toFunction = (value: Value): FunctionValue => {
  if (typeof value !== "object" || value.kind !== "Function") {
    throw new TlaStepEngineFallback("a lazy function");
  }
  return value;
};

const getUnits = (text: string) =>
  createTuple(Array.from({ length: text.length }, (_, index) => text.charCodeAt(index)));

export const createNatives = (program: Program, constantValues: Constants): Map<string, Native> => {
  const natives = new Map<string, Native>();
  const define = (name: string, params: Kind[], kind: Kind, run: (args: unknown[]) => unknown) =>
    natives.set(`${name}@ESRuntime`, { params, kind, run });
  // The operator's compiled TLA+, or JS.tla where it doesn't compile, on the state as the native
  // port found it.
  // Each operator's compiled definition, or null where it doesn't compile, by name, as the ports
  // call each with the same kinds.
  const operators = new Map<string, CompiledDefinition | null>();
  const cross = (name: string, params: Kind[], kind: Kind, args: unknown[]): Result => {
    let definition = operators.get(name);
    if (definition === undefined) {
      const compiled = getDefinition(program, `${name}@ESRuntime`, params);
      definition =
        compiled === null ? null : "run" in compiled ? compiled : (compiled.definition ?? null);
      if (compiled === null || "run" in compiled) operators.set(name, definition);
    }
    return (
      definition === null
        ? crossInto(program, `${name}@ESRuntime`, params, kind, args)
        : runDefinition(definition, params, args)
    ) as Result;
  };

  const constants = () => constantValues;
  const heap = () => registers.heap;
  const objectRef = (id: number) => constants().makeObjectRef(["object", id]);
  const stringValue = (units: Value) => constants().makeTyped(["string", units]);
  const lengthKey = stringValue(getUnits("length"));
  const nameKey = stringValue(getUnits("name"));
  // IntV(n) of an integer within ESNumber's IntLimit.
  const intValue = (int: number) =>
    constants().makeTyped([
      "number",
      constants().makeNumber(["int", int < 0, int, constants().emptyTuple, 0]),
    ]);
  const dataDescriptor = (
    value: Value,
    writable: boolean,
    enumerable: boolean,
    configurable: boolean,
  ) => {
    const absent = constants().absent;
    return constants().makeDescriptor([
      value,
      getBoolean(writable),
      absent,
      absent,
      getBoolean(enumerable),
      getBoolean(configurable),
    ]);
  };
  const binding = (
    value: Value,
    mutable: boolean,
    init: boolean,
    strict: boolean,
    deletable: boolean,
  ) => constants().makeBinding([value, mutable, init, strict, deletable]);
  const getObject = (value: Value) => heap().getObject(getNumber(getField(value, "id")));
  const isCallable = (value: Value) => {
    if (getType(value) !== "object") return false;
    const object = getObject(value);
    if (!CALLABLE_CLASSES.has(object.objectClass)) return false;
    return object.objectClass !== "proxy" || getField(object.slots, "callable") === true;
  };
  // The descriptor that OwnNamedData(o, k, exotic) holds for, or undefined.
  const getOwnNamedData = (object: NativeObject, key: Value, exotic: Set<string>) => {
    if (exotic.has(object.objectClass) || getType(key) !== "string") return undefined;
    const text = getPropertyKey(key);
    if (getBucket(text) !== NAMED_BUCKET) return undefined;
    const descriptor = heap().getOwnProperty(object, text, key);
    if (descriptor === undefined) return undefined;
    return !isAbsent(getFieldOf(descriptor, "value")) ||
      !isAbsent(getFieldOf(descriptor, "writable"))
      ? descriptor
      : undefined;
  };

  // JS.tla's operators of values that a call reaches most, natively where their operands are the
  // common ones, and through their TLA+ otherwise.
  const tla = (name: string, args: Value[]) => callTla(program, `${name}@ESRuntime`, args);
  const pure = (name: string, arity: number, run: (args: Value[]) => Value) =>
    define(
      name,
      Array.from({ length: arity }, () => "value" as Kind),
      "value",
      (args) => run(args as Value[]),
    );
  const isHost = (value: Value) => getField(value, "host") !== undefined;
  pure("Str", 1, (args) => stringValue(args[0]));
  pure("IsDeclarativeKind", 1, (args) => DECLARATIVE_KINDS.has(args[0] as string));
  pure("IsPropertyReference", 1, (args) => {
    const type = getType(getFieldOf(args[0], "base"));
    return type !== "env" && type !== "unresolvable" && type !== "local";
  });
  pure(
    "IsUnresolvableReference",
    1,
    (args) => getType(getFieldOf(args[0], "base")) === "unresolvable",
  );
  pure("Reference", 4, (args) => constants().makeReference(["reference", ...args]));
  pure("EnvBase", 1, (args) => constants().makeEnvironmentBase(["env", args[0]]));
  const makeLocalBase = createShape(["type", "slot", "constant"]);
  pure("LocalReference", 4, (args) =>
    constants().makeReference([
      "reference",
      makeLocalBase(["local", args[0], args[1]]),
      stringValue(args[2]),
      args[3],
      constants().empty,
    ]),
  );
  pure("Arg", 2, (args) => {
    const list = getList(args[0]);
    const index = getNumber(args[1]);
    return index >= 1 && index <= list.length ? list[index - 1] : constants().undefinedValue;
  });
  pure(
    "IsDataDescriptor",
    1,
    (args) => !isAbsent(getFieldOf(args[0], "value")) || !isAbsent(getFieldOf(args[0], "writable")),
  );
  pure("IsObject", 1, (args) => getType(args[0]) === "object");
  pure("IsSymbol", 1, (args) => getType(args[0]) === "symbol");
  pure("IsNullish", 1, (args) => {
    const type = getType(args[0]);
    return type === "undefined" || type === "null";
  });
  pure("IsPropertyKey", 1, (args) => {
    const type = getType(args[0]);
    return type === "string" || type === "symbol";
  });
  pure("Bool", 1, (args) => getBoolean(args[0] === true));
  pure("GetThisValue", 1, (args) => {
    const thisValue = getFieldOf(args[0], "this");
    return isEmpty(thisValue) ? getFieldOf(args[0], "base") : thisValue;
  });
  pure("DataDesc", 4, (args) =>
    dataDescriptor(args[0], args[1] === true, args[2] === true, args[3] === true),
  );
  pure("ToBooleanValue", 1, (args) => {
    const value = args[0];
    const type = getType(value);
    if (type === "undefined" || type === "null") return false;
    if (type === "boolean" && !isHost(value)) return getFieldOf(value, "value");
    if (type === "string" && !isHost(value)) return getList(getFieldOf(value, "value")).length > 0;
    return tla("ToBooleanValue", args);
  });
  pure("IsStrictlyEqual", 2, (args) => {
    const left = args[0];
    const right = args[1];
    if (isHost(left) || isHost(right)) return tla("IsStrictlyEqual", args);
    const type = getType(left);
    if (type !== getType(right)) return false;
    return type === "number" ? tla("IsStrictlyEqual", args) : valuesEqual(left, right);
  });
  pure("IntV", 1, (args) => {
    const int = args[0];
    return typeof int === "number" && Number.isInteger(int) && Math.abs(int) < INT_LIMIT
      ? intValue(int)
      : tla("IntV", args);
  });
  const makeObjectRecord = createShape([
    "proto",
    "ext",
    "props",
    "keys",
    "class",
    "slots",
    "privs",
  ]);
  // PutProp(o, k, d).
  pure("PutProp", 3, (args) => {
    const record = args[0];
    const key = args[1];
    const descriptor = args[2];
    const bucket = getBucket(getPropertyKey(key));
    const props = getFieldOf(record, "props");
    const bucketProps = lookup(props, bucket);
    const propsKeys = getFieldOf(record, "keys");
    const keys = bucket === NAMED_BUCKET ? createTuple([...getList(propsKeys), key]) : propsKeys;
    const pair = createFunction([[key, descriptor]]);
    if (bucketProps === undefined) {
      return setField(
        setField(
          record,
          "props",
          combineFunctions(createFunction([[bucket, pair]]), toFunction(props)),
        ),
        "keys",
        keys,
      );
    }
    if (lookup(bucketProps, key) === undefined) {
      return setField(
        updateFunction(record, ["props", bucket], 0, () =>
          combineFunctions(pair, toFunction(bucketProps)),
        ),
        "keys",
        keys,
      );
    }
    return updateFunction(record, ["props", bucket, key], 0, () => descriptor);
  });
  pure("MakeObject", 3, (args) =>
    makeObjectRecord([
      args[0],
      true,
      constants().emptyTuple,
      constants().emptyTuple,
      args[1],
      args[2],
      constants().emptyTuple,
    ]),
  );

  // The object model: own properties, prototypes, [[Get]] and [[HasProperty]] of the ordinary
  // classes, with the exotic ones through their compiled TLA+.
  const getOwn = (object: NativeObject, key: Value) =>
    heap().getOwnProperty(object, getPropertyKey(key), key) ?? constants().absent;
  const OWN_CLASSES = new Set(["proxy", "string", "arguments", "typedArray", "namespace"]);
  define("GetOwnProperty", ["state", "value", "value"], "result", (args) => {
    const object = getObject(args[1] as Value);
    return OWN_CLASSES.has(object.objectClass)
      ? cross("GetOwnProperty", ["state", "value", "value"], "result", args)
      : getOwn(object, args[2] as Value);
  });
  define("GetPrototypeOf", ["state", "value"], "result", (args) => {
    const object = getObject(args[1] as Value);
    return object.objectClass === "proxy"
      ? cross("GetPrototypeOf", ["state", "value"], "result", args)
      : object.proto;
  });
  const GET_EXOTIC = new Set(["proxy", "arguments", "typedArray", "namespace"]);
  // GetV(s, v, k, receiver) up the prototype chain of ordinary objects.
  const getV = (start: Value, key: Value, receiver: Value): Result => {
    for (let current = start; ;) {
      const object = getObject(current);
      if (GET_EXOTIC.has(object.objectClass) || object.objectClass === "string") {
        return cross("GetV", ["state", "value", "value", "value"], "result", [
          STATE,
          current,
          key,
          receiver,
        ]);
      }
      const descriptor = getOwn(object, key);
      if (isAbsent(descriptor)) {
        if (getType(object.proto) === "null") return constants().undefinedValue;
        current = object.proto;
        continue;
      }
      if (
        !isAbsent(getFieldOf(descriptor, "value")) ||
        !isAbsent(getFieldOf(descriptor, "writable"))
      ) {
        return getFieldOf(descriptor, "value");
      }
      const getter = getFieldOf(descriptor, "get");
      if (getType(getter) === "undefined") return constants().undefinedValue;
      return cross("Call", ["state", "value", "value", "value"], "result", [
        STATE,
        getter,
        receiver,
        constants().emptyTuple,
      ]);
    }
  };
  define("GetV", ["state", "value", "value", "value"], "result", (args) =>
    getV(args[1] as Value, args[2] as Value, args[3] as Value),
  );
  define("OrdinaryGet", ["state", "value", "value", "value"], "result", (args) =>
    getObject(args[1] as Value).objectClass === "string"
      ? cross("OrdinaryGet", ["state", "value", "value", "value"], "result", args)
      : getV(args[1] as Value, args[2] as Value, args[3] as Value),
  );
  define("Get", ["state", "value", "value"], "result", (args) =>
    getType(args[1] as Value) === "object"
      ? getV(args[1] as Value, args[2] as Value, args[1] as Value)
      : cross("Get", ["state", "value", "value"], "result", args),
  );
  // HasProperty(s, v, k) up the prototype chain of ordinary objects.
  const hasProperty = (start: Value, key: Value): Result => {
    for (let current = start; ;) {
      const object = getObject(current);
      if (GET_EXOTIC.has(object.objectClass) || object.objectClass === "string") {
        return cross("HasProperty", ["state", "value", "value"], "result", [STATE, current, key]);
      }
      if (!isAbsent(getOwn(object, key))) return constants().trueValue;
      if (getType(object.proto) === "null") return constants().falseValue;
      current = object.proto;
    }
  };
  define("HasProperty", ["state", "value", "value"], "result", (args) =>
    hasProperty(args[1] as Value, args[2] as Value),
  );
  define("OrdinaryHasProperty", ["state", "value", "value"], "result", (args) =>
    getObject(args[1] as Value).objectClass === "string"
      ? cross("OrdinaryHasProperty", ["state", "value", "value"], "result", args)
      : hasProperty(args[1] as Value, args[2] as Value),
  );
  // [[DefineOwnProperty]] and [[Set]] of ordinary objects, where ValidateAndApply adds a property
  // to an extensible object or writes a writable data property's value, and through their compiled
  // TLA+ otherwise.
  const accessorDescriptor = (get: Value, set: Value, enumerable: boolean, configurable: boolean) =>
    constants().makeDescriptor([
      constants().absent,
      constants().absent,
      get,
      set,
      getBoolean(enumerable),
      getBoolean(configurable),
    ]);
  const orUndefined = (value: Value) => (isAbsent(value) ? constants().undefinedValue : value);
  // OrdinaryDefineOwnProperty(s, v, k, d) natively, or undefined for another case.
  const defineOwn = (target: Value, key: Value, descriptor: Value): Result | undefined => {
    const object = getObject(target);
    const text = getPropertyKey(key);
    const current = heap().getOwnProperty(object, text, key);
    const get = getFieldOf(descriptor, "get");
    const set = getFieldOf(descriptor, "set");
    const value = getFieldOf(descriptor, "value");
    const writable = getFieldOf(descriptor, "writable");
    const enumerable = getFieldOf(descriptor, "enumerable");
    const configurable = getFieldOf(descriptor, "configurable");
    if (current === undefined) {
      // SetO writes the object whether or not ValidateAndApply added the property.
      if (object.ext !== true) {
        heap().writeObject(object);
        return constants().falseValue;
      }
      heap().putProperty(
        object,
        text,
        key,
        !isAbsent(get) || !isAbsent(set)
          ? accessorDescriptor(
              orUndefined(get),
              orUndefined(set),
              isTrue(enumerable),
              isTrue(configurable),
            )
          : dataDescriptor(
              orUndefined(value),
              isTrue(writable),
              isTrue(enumerable),
              isTrue(configurable),
            ),
      );
      return constants().trueValue;
    }
    const isValueOnly =
      !isAbsent(value) &&
      isAbsent(writable) &&
      isAbsent(get) &&
      isAbsent(set) &&
      isAbsent(enumerable) &&
      isAbsent(configurable);
    if (!isValueOnly || !isTrue(getFieldOf(current, "writable"))) return undefined;
    heap().putProperty(object, text, key, setField(current, "value", value));
    return constants().trueValue;
  };
  const DEFINE_EXOTIC = new Set([
    "proxy",
    "array",
    "string",
    "arguments",
    "typedArray",
    "namespace",
  ]);
  const defineOwnProperty = (target: Value, key: Value, descriptor: Value): Result =>
    (DEFINE_EXOTIC.has(getObject(target).objectClass)
      ? undefined
      : defineOwn(target, key, descriptor)) ??
    cross("DefineOwnProperty", ["state", "value", "value", "value"], "result", [
      STATE,
      target,
      key,
      descriptor,
    ]);
  define(
    "OrdinaryDefineOwnProperty",
    ["state", "value", "value", "value"],
    "result",
    (args) =>
      defineOwn(args[1] as Value, args[2] as Value, args[3] as Value) ??
      cross("OrdinaryDefineOwnProperty", ["state", "value", "value", "value"], "result", args),
  );
  define("DefineOwnProperty", ["state", "value", "value", "value"], "result", (args) =>
    defineOwnProperty(args[1] as Value, args[2] as Value, args[3] as Value),
  );
  define("CreateDataProperty", ["state", "value", "value", "value"], "result", (args) =>
    defineOwnProperty(
      args[1] as Value,
      args[2] as Value,
      dataDescriptor(args[3] as Value, true, true, true),
    ),
  );
  const SET_EXOTIC = new Set(["proxy", "arguments", "typedArray", "namespace", "string"]);
  // OrdinarySetWithOwnDescriptor(s, v, k, value, receiver, own), up the prototype chain.
  const setWithOwn = (
    start: Value,
    key: Value,
    value: Value,
    receiver: Value,
    startOwn: Value,
  ): Result => {
    let current = start;
    let own = startOwn;
    for (;;) {
      if (isAbsent(own)) {
        const proto = getObject(current).proto;
        if (getType(proto) === "null") {
          own = dataDescriptor(constants().undefinedValue, true, true, true);
          continue;
        }
        const object = getObject(proto);
        if (SET_EXOTIC.has(object.objectClass)) {
          return cross("SetV", ["state", "value", "value", "value", "value"], "result", [
            STATE,
            proto,
            key,
            value,
            receiver,
          ]);
        }
        current = proto;
        own = getOwn(object, key);
        continue;
      }
      if (!isAbsent(getFieldOf(own, "value")) || !isAbsent(getFieldOf(own, "writable"))) {
        if (!isTrue(getFieldOf(own, "writable"))) return constants().falseValue;
        if (getType(receiver) !== "object") return constants().falseValue;
        const target = getObject(receiver);
        if (OWN_CLASSES.has(target.objectClass)) break;
        const existing = getOwn(target, key);
        if (isAbsent(existing)) {
          return defineOwnProperty(receiver, key, dataDescriptor(value, true, true, true));
        }
        if (!isAbsent(getFieldOf(existing, "get")) || !isAbsent(getFieldOf(existing, "set"))) {
          return constants().falseValue;
        }
        if (!isTrue(getFieldOf(existing, "writable"))) return constants().falseValue;
        const absent = constants().absent;
        return defineOwnProperty(
          receiver,
          key,
          constants().makeDescriptor([value, absent, absent, absent, absent, absent]),
        );
      }
      break;
    }
    return cross(
      "OrdinarySetWithOwnDescriptor",
      ["state", "value", "value", "value", "value", "value"],
      "result",
      [STATE, current, key, value, receiver, own],
    );
  };
  const setV = (target: Value, key: Value, value: Value, receiver: Value): Result => {
    const object = getObject(target);
    if (SET_EXOTIC.has(object.objectClass)) {
      return cross("SetV", ["state", "value", "value", "value", "value"], "result", [
        STATE,
        target,
        key,
        value,
        receiver,
      ]);
    }
    return setWithOwn(target, key, value, receiver, getOwn(object, key));
  };
  define("SetV", ["state", "value", "value", "value", "value"], "result", (args) =>
    setV(args[1] as Value, args[2] as Value, args[3] as Value, args[4] as Value),
  );
  define("OrdinarySet", ["state", "value", "value", "value", "value"], "result", (args) =>
    getObject(args[1] as Value).objectClass === "string"
      ? cross("OrdinarySet", ["state", "value", "value", "value", "value"], "result", args)
      : setV(args[1] as Value, args[2] as Value, args[3] as Value, args[4] as Value),
  );
  define(
    "OrdinarySetWithOwnDescriptor",
    ["state", "value", "value", "value", "value", "value"],
    "result",
    (args) =>
      setWithOwn(
        args[1] as Value,
        args[2] as Value,
        args[3] as Value,
        args[4] as Value,
        args[5] as Value,
      ),
  );
  define("ToObject", ["state", "value"], "result", (args) =>
    getType(args[1] as Value) === "object"
      ? (args[1] as Value)
      : cross("ToObject", ["state", "value"], "result", args),
  );
  define("HasBinding", ["state", "value", "value"], "result", (args) => {
    const environment = getEnvironment(args[1] as Value);
    if (!isDeclarative(environment)) {
      return cross("HasBinding", ["state", "value", "value"], "result", args);
    }
    const name = args[2] as Value;
    return getBoolean(heap().getBinding(environment, getUnitsKey(name), name) !== undefined);
  });
  define("GetBindingValue", ["state", "value", "value", "value"], "result", (args) => {
    const environment = getEnvironment(args[1] as Value);
    if (isDeclarative(environment)) {
      const name = args[2] as Value;
      const found = heap().getBinding(environment, getUnitsKey(name), name);
      if (
        found !== undefined &&
        getFieldOf(found, "init") === true &&
        !(environment.kind === "module" && getType(getFieldOf(found, "value")) === "import")
      ) {
        return getFieldOf(found, "value");
      }
    }
    return cross("GetBindingValue", ["state", "value", "value", "value"], "result", args);
  });
  // GetIdentifierReference(s, e, name, strict) through declarative environments, and from the
  // first other one through its compiled TLA+, as the TLA+ recurses to it.
  define("GetIdentifierReference", ["state", "value", "value", "value"], "result", (args) => {
    const name = args[2] as Value;
    const key = getUnitsKey(name);
    let id = getNumber(args[1] as Value);
    while (id !== 0) {
      const environment = heap().getEnvironment(id);
      if (!isDeclarative(environment)) break;
      if (heap().getBinding(environment, key, name) !== undefined) {
        return constants().makeReference([
          "reference",
          constants().makeEnvironmentBase(["env", id]),
          stringValue(name),
          args[3] as Value,
          constants().empty,
        ]);
      }
      id = environment.outer;
    }
    return cross("GetIdentifierReference", ["state", "value", "value", "value"], "result", [
      STATE,
      id,
      name,
      args[3],
    ]);
  });

  // The heap's records: O, SetO, E, SetE, Alloc, AllocEnv, HoldEnvs and FreeEnvs.
  define("O", ["state", "value"], "value", (args) =>
    heap().getObjectRecord(getNumber(getField(args[1] as Value, "id")), constants().emptyTuple),
  );
  define("SetO", ["state", "value", "value"], "state", (args) => {
    heap().setObjectRecord(getNumber(getField(args[1] as Value, "id")), args[2] as Value);
    return STATE;
  });
  define("E", ["state", "value"], "value", (args) =>
    heap().getEnvironmentRecord(getNumber(args[1] as Value), constants().emptyTuple),
  );
  define("SetE", ["state", "value", "value"], "state", (args) => {
    heap().setEnvironmentRecord(getNumber(args[1] as Value), args[2] as Value);
    return STATE;
  });
  define("Alloc", ["state", "value"], "record", (args) =>
    makeRecord("v", objectRef(heap().allocObjectRecord(args[1] as Value))),
  );
  define("AllocEnv", ["state", "value"], "record", (args) =>
    makeRecord("e", heap().allocEnvironmentRecord(args[1] as Value)),
  );
  define("HoldEnvs", ["state"], "state", () => {
    heap().envsHeld = heap().environmentSize;
    heap().mutations++;
    return STATE;
  });
  define("FreeEnvs", ["value", "result"], "result", (args) => {
    const size = getNumber(args[0] as Value);
    if (!(heap().envsHeld > size || heap().environmentSize === size)) {
      heap().truncateEnvironments(size);
    }
    return args[1];
  });

  // Locals: a call's frame of slots.
  const localValue = (slot: Value, name: Value): Result => {
    const frame = heap().frame ?? getList(heap().getStateField("frame"));
    const index = getNumber(slot);
    if (index < 1 || index > frame.length)
      throw new TlaStepEngineFallback("a frame without the slot");
    const found = frame[index - 1];
    return isEmpty(found)
      ? cross("LocalValue", ["state", "value", "value"], "result", [STATE, slot, name])
      : found;
  };
  const localInitialize = (slot: Value, value: Value) => {
    const frame = heap().getFrame();
    const index = getNumber(slot);
    if (index >= 1 && index <= frame.length) frame[index - 1] = value;
    return constants().empty;
  };
  define("LocalValue", ["state", "value", "value"], "result", (args) =>
    localValue(args[1] as Value, args[2] as Value),
  );
  define("LocalInitialize", ["state", "value", "value"], "result", (args) =>
    localInitialize(args[1] as Value, args[2] as Value),
  );
  define("Intrinsic", ["state", "value"], "value", (args) =>
    objectRef(getNumber(lookup(heap().getStateField("realm"), args[1] as Value))),
  );

  // Environments.
  const getEnvironment = (id: Value) => heap().getEnvironment(getNumber(id));
  const isDeclarative = (environment: NativeEnvironment) => DECLARATIVE_KINDS.has(environment.kind);
  // IdentifierValue(s, e, name, strict) through declarative environments and a global one's
  // declarations, with the rest in JS.tla from where the walk started, which wrote nothing.
  define("IdentifierValue", ["state", "value", "value", "value"], "result", (args) => {
    const name = args[2] as Value;
    const key = getUnitsKey(name);
    for (let id = getNumber(args[1] as Value); id !== 0;) {
      const environment = heap().getEnvironment(id);
      if (isDeclarative(environment)) {
        const found = heap().getBinding(environment, key, name);
        if (found === undefined) {
          id = environment.outer;
          continue;
        }
        const value = getFieldOf(found, "value");
        if (environment.kind === "module" && getType(value) === "import") break;
        if (getFieldOf(found, "init") !== true) break;
        return value;
      }
      if (environment.kind !== "global") break;
      const declarations = getEnvironment(heap().getEnvironmentField(environment, "declRec"));
      const declared = heap().getBinding(declarations, key, name);
      if (declared === undefined || getFieldOf(declared, "init") !== true) break;
      return getFieldOf(declared, "value");
    }
    return cross("IdentifierValue", ["state", "value", "value", "value"], "result", args);
  });
  // ResolveBinding(s, ctx, name, strict) through declarative environments.
  define("ResolveBinding", ["state", "value", "value", "value"], "result", (args) => {
    const name = args[2] as Value;
    const key = getUnitsKey(name);
    for (let id = getNumber(getFieldOf(args[1] as Value, "lex")); id !== 0;) {
      const environment = heap().getEnvironment(id);
      if (!isDeclarative(environment)) break;
      if (heap().getBinding(environment, key, name) !== undefined) {
        return constants().makeReference([
          "reference",
          constants().makeEnvironmentBase(["env", id]),
          stringValue(name),
          args[3] as Value,
          constants().empty,
        ]);
      }
      id = environment.outer;
    }
    return cross("ResolveBinding", ["state", "value", "value", "value"], "result", args);
  });
  // A binding made in a declarative environment, or false for another.
  const createBinding = (id: Value, name: Value, record: Value) => {
    const environment = getEnvironment(id);
    if (!isDeclarative(environment)) return false;
    heap().setBinding(environment, getUnitsKey(name), name, record);
    return true;
  };
  define("CreateMutableBinding", ["state", "value", "value", "value"], "result", (args) =>
    createBinding(
      args[1] as Value,
      args[2] as Value,
      binding(constants().undefinedValue, true, false, false, args[3] as boolean),
    )
      ? constants().empty
      : cross("CreateMutableBinding", ["state", "value", "value", "value"], "result", args),
  );
  define("CreateImmutableBinding", ["state", "value", "value", "value"], "result", (args) =>
    createBinding(
      args[1] as Value,
      args[2] as Value,
      binding(constants().undefinedValue, false, false, args[3] as boolean, false),
    )
      ? constants().empty
      : cross("CreateImmutableBinding", ["state", "value", "value", "value"], "result", args),
  );
  // InitializeBinding of a declarative environment, whose EXCEPT of a name it lacks changes
  // nothing but still writes the environment.
  const initializeBinding = (id: Value, name: Value, value: Value) => {
    const environment = getEnvironment(id);
    if (!isDeclarative(environment)) return false;
    const key = getUnitsKey(name);
    const found = heap().getBinding(environment, key, name);
    if (found === undefined) heap().writeEnvironment(environment);
    else {
      heap().setBinding(
        environment,
        key,
        name,
        binding(
          value,
          getFieldOf(found, "mutable") as boolean,
          true,
          getFieldOf(found, "strict") as boolean,
          getFieldOf(found, "deletable") as boolean,
        ),
      );
    }
    return true;
  };
  define("InitializeBinding", ["state", "value", "value", "value"], "result", (args) =>
    initializeBinding(args[1] as Value, args[2] as Value, args[3] as Value)
      ? constants().empty
      : cross("InitializeBinding", ["state", "value", "value", "value"], "result", args),
  );
  // CreateBindings(s, env, names, strict, hasDuplicates) in a declarative environment.
  const createBindings = (id: Value, names: Value, hasDuplicates: boolean) => {
    const environment = getEnvironment(id);
    if (!isDeclarative(environment))
      throw new TlaStepEngineFallback("CreateBindings of another environment");
    for (const name of getList(names)) {
      const key = getUnitsKey(name);
      if (heap().getBinding(environment, key, name) !== undefined) continue;
      heap().setBinding(
        environment,
        key,
        name,
        binding(constants().undefinedValue, true, hasDuplicates, false, false),
      );
    }
    return STATE;
  };
  define("CreateBindings", ["state", "value", "value", "value", "value"], "state", (args) =>
    createBindings(args[1] as Value, args[2] as Value, args[4] === true),
  );
  const allocDeclarative = (kind: string, outer: Value) =>
    heap().allocEnvironment(kind, getNumber(outer), ["kind", "outer"], [kind, outer], true).id;
  define("NewDeclarativeEnvironment", ["state", "value"], "record", (args) =>
    makeRecord("e", allocDeclarative("declarative", args[1] as Value)),
  );
  define("NewCatchEnvironment", ["state", "value"], "record", (args) =>
    makeRecord("e", allocDeclarative("catch", args[1] as Value)),
  );
  // CreateLexicalDeclarations(s, env, entries, i): each entry's names, const or not.
  define("CreateLexicalDeclarations", ["state", "value", "value", "value"], "state", (args) => {
    const environment = getEnvironment(args[1] as Value);
    if (!isDeclarative(environment))
      throw new TlaStepEngineFallback("declarations in another environment");
    const entries = getList(args[2] as Value);
    for (let index = getNumber(args[3] as Value); index <= entries.length; index++) {
      const entry = entries[index - 1];
      const isConst = getFieldOf(entry, "isConst") === true;
      for (const name of getList(getFieldOf(entry, "names"))) {
        heap().setBinding(
          environment,
          getUnitsKey(name),
          name,
          isConst
            ? binding(constants().undefinedValue, false, false, true, false)
            : binding(constants().undefinedValue, true, false, false, false),
        );
      }
    }
    return STATE;
  });
  // PlainInstantiation(s, ctx, names, args, strict).
  define("PlainInstantiation", ["state", "value", "value", "value", "value"], "record", (args) => {
    const ctx = args[1] as Value;
    const lex = getFieldOf(ctx, "lex");
    const names = args[2] as Value;
    createBindings(lex, names, false);
    const values = getList(args[3] as Value);
    getList(names).forEach((name, index) => {
      const value = index < values.length ? values[index] : constants().undefinedValue;
      if (!initializeBinding(lex, name, value))
        throw new TlaStepEngineFallback("arguments bound in another environment");
    });
    if (args[4] === true) return makeRecord("ctx", setField(ctx, "var", lex));
    const environment = allocDeclarative("declarative", lex);
    return makeRecord("ctx", setField(setField(ctx, "lex", environment), "var", lex));
  });

  // References.
  const getValue = (reference: Value): Result => {
    if (getType(reference) !== "reference") return reference;
    const base = getFieldOf(reference, "base");
    const baseType = getType(base);
    const name = getFieldOf(reference, "name");
    if (baseType === "local")
      return localValue(getFieldOf(base, "slot"), getFieldOf(name, "value"));
    if (baseType === "object") {
      const descriptor = getOwnNamedData(getObject(base), name, GET_CLASSES);
      if (descriptor !== undefined) return getFieldOf(descriptor, "value");
    }
    if (baseType === "env") {
      const environment = getEnvironment(getFieldOf(base, "env"));
      if (isDeclarative(environment)) {
        const units = getFieldOf(name, "value");
        const found = heap().getBinding(environment, getUnitsKey(units), units);
        if (
          found !== undefined &&
          getFieldOf(found, "init") === true &&
          !(environment.kind === "module" && getType(getFieldOf(found, "value")) === "import")
        ) {
          return getFieldOf(found, "value");
        }
      }
    }
    return cross("GetValue", ["state", "value"], "result", [STATE, reference]);
  };
  define("GetValue", ["state", "value"], "result", (args) => getValue(args[1] as Value));
  define("GetValueThen", ["result"], "result", (args) =>
    args[0] === ABRUPT ? ABRUPT : getValue(args[0] as Value),
  );
  const putValue = (reference: Value, value: Value): Result => {
    if (getType(reference) === "reference") {
      const base = getFieldOf(reference, "base");
      const baseType = getType(base);
      const name = getFieldOf(reference, "name");
      if (baseType === "local") {
        const frame = heap().getFrame();
        const slot = getNumber(getFieldOf(base, "slot"));
        if (
          slot >= 1 &&
          slot <= frame.length &&
          !isEmpty(frame[slot - 1]) &&
          getFieldOf(base, "constant") === false
        ) {
          frame[slot - 1] = value;
          return constants().empty;
        }
      } else if (baseType === "object" && isEmpty(getFieldOf(reference, "this"))) {
        const object = getObject(base);
        const descriptor = getOwnNamedData(object, name, SET_CLASSES);
        if (descriptor !== undefined && isTrue(getFieldOf(descriptor, "writable"))) {
          heap().putProperty(
            object,
            getPropertyKey(name),
            name,
            setField(descriptor, "value", value),
          );
          return constants().empty;
        }
      } else if (baseType === "env") {
        const environment = getEnvironment(getFieldOf(base, "env"));
        if (isDeclarative(environment)) {
          const units = getFieldOf(name, "value");
          const key = getUnitsKey(units);
          const found = heap().getBinding(environment, key, units);
          if (
            found !== undefined &&
            getFieldOf(found, "init") === true &&
            getFieldOf(found, "mutable") === true
          ) {
            heap().setBinding(environment, key, units, setField(found, "value", value));
            return constants().empty;
          }
        }
      }
    }
    return cross("PutValue", ["state", "value", "value"], "result", [STATE, reference, value]);
  };
  define("PutValue", ["state", "value", "value"], "result", (args) =>
    putValue(args[1] as Value, args[2] as Value),
  );
  define("PutValueThen", ["value", "result"], "result", (args) => {
    const value = args[1] as Result;
    if (value === ABRUPT) return ABRUPT;
    return putValue(args[0] as Value, value) === ABRUPT ? ABRUPT : value;
  });
  const initializeReferenced = (reference: Value, value: Value): Result => {
    const base = getFieldOf(reference, "base");
    if (getType(base) === "local") return localInitialize(getFieldOf(base, "slot"), value);
    const units = getFieldOf(getFieldOf(reference, "name"), "value");
    const environment = getFieldOf(base, "env");
    return initializeBinding(environment, units, value)
      ? constants().empty
      : cross("InitializeBinding", ["state", "value", "value", "value"], "result", [
          STATE,
          environment,
          units,
          value,
        ]);
  };
  define("InitializeReferencedBinding", ["state", "value", "value"], "result", (args) =>
    initializeReferenced(args[1] as Value, args[2] as Value),
  );
  define("InitializeReferencedThen", ["value", "result"], "result", (args) =>
    args[1] === ABRUPT ? ABRUPT : initializeReferenced(args[0] as Value, args[1] as Value),
  );
  // CallThisValue(s, ref).
  const callThisValue = (reference: Value) => {
    if (getType(reference) !== "reference") return constants().undefinedValue;
    const base = getFieldOf(reference, "base");
    const baseType = getType(base);
    if (baseType === "local" || baseType === "unresolvable") return constants().undefinedValue;
    if (baseType !== "env") {
      const thisValue = getFieldOf(reference, "this");
      return isEmpty(thisValue) ? base : thisValue;
    }
    const environment = getEnvironment(getFieldOf(base, "env"));
    return environment.kind === "object" &&
      heap().getEnvironmentField(environment, "withEnv") === true
      ? heap().getEnvironmentField(environment, "obj")
      : constants().undefinedValue;
  };
  const makeCallee = createShape(["f", "this"]);
  define("CalleeThen", ["result"], "result", (args) => {
    const reference = args[0] as Result;
    if (reference === ABRUPT) return ABRUPT;
    const callee = getValue(reference);
    if (callee === ABRUPT) return ABRUPT;
    return makeCallee([callee, callThisValue(reference)]);
  });
  define("PropertyValue", ["state", "value", "value"], "result", (args) => {
    const value = args[1] as Value;
    if (getType(value) === "object") {
      const descriptor = getOwnNamedData(getObject(value), args[2] as Value, GET_CLASSES);
      if (descriptor !== undefined) return getFieldOf(descriptor, "value");
    }
    return cross("PropertyValue", ["state", "value", "value"], "result", args);
  });
  define("ReturnValueThen", ["result"], "result", (args) => {
    const value = args[0] as Result;
    if (value === ABRUPT) return ABRUPT;
    return fromCompletion(constants().makeCompletion(["return", value, constants().empty]));
  });
  define("UpdateEmptyThen", ["value", "result"], "result", (args) => {
    const value = args[1] as Result;
    if (value === ABRUPT) {
      if (getField(heap().completion, "type") === "suspend")
        throw new TlaStepEngineFallback("a suspension");
      heap().completion = updateEmpty(heap().completion, args[0] as Value);
      return ABRUPT;
    }
    return isEmpty(value) ? (args[0] as Value) : value;
  });

  // Functions.
  const makeSlots = createShape([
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
  ]);
  // CodeFunctionCreate(s, proto, code, isLexicalThis, env, priv).
  define(
    "CodeFunctionCreate",
    ["state", "value", "value", "value", "value", "value"],
    "record",
    (args) => {
      const code = args[2] as Value;
      const strict = getFieldOf(code, "strict");
      const thisMode = args[3] === true ? "lexical" : strict === true ? "strict" : "global";
      const empty = constants().empty;
      const emptyTuple = constants().emptyTuple;
      const slots = makeSlots([
        heap().getStateField("realmId"),
        getFieldOf(code, "kind"),
        emptyTuple,
        code,
        args[4] as Value,
        args[5] as Value,
        thisMode,
        strict,
        constants().undefinedValue,
        "base",
        false,
        false,
        emptyTuple,
        emptyTuple,
        empty,
        empty,
        getFieldOf(code, "sourceText"),
      ]);
      const object = heap().allocObject(
        args[1] as Value,
        "function",
        slots,
        emptyTuple,
        emptyTuple,
      );
      const length = getNumber(getField(code, "length"));
      heap().putProperty(
        object,
        "slength",
        lengthKey,
        dataDescriptor(intValue(length), false, false, true),
      );
      return makeRecord("v", objectRef(object.id));
    },
  );
  // SetFunctionName(s, f, name, prefix).
  define("SetFunctionName", ["state", "value", "value", "value"], "state", (args) => {
    const name = args[2] as Value;
    const type = getType(name);
    let units: Value[];
    if (type === "symbol") {
      const description = lookup(heap().getStateField("syms"), getFieldOf(name, "id"));
      if (description === undefined) throw new TlaStepEngineFallback("a symbol beyond the state's");
      units =
        getType(description) === "undefined"
          ? []
          : [91, ...getList(getFieldOf(description, "value")), 93];
    } else if (type === "private") units = getList(getFieldOf(name, "description"));
    else units = getList(getFieldOf(name, "value"));
    const prefix = getList(args[3] as Value);
    const full = prefix.length === 0 ? units : [...prefix, 32, ...units];
    heap().putProperty(
      getObject(args[1] as Value),
      "sname",
      nameKey,
      dataDescriptor(stringValue(createTuple(full)), false, false, true),
    );
    return STATE;
  });

  // Calls.
  define("IsCallable", ["state", "value"], "value", (args) => isCallable(args[1] as Value));
  const callAtParams: Kind[] = ["value", "value", "value", "result", "value"];
  define("CallNamedAt", callAtParams, "result", (args) => {
    if (args[3] === ABRUPT) return ABRUPT;
    if (!isCallable(args[1] as Value)) return cross("CallNamedAt", callAtParams, "result", args);
    return callObjectAt(args[1] as Value, args[2] as Value, args[3] as Value, args[0] as Value);
  });
  const callArgumentsParams: Kind[] = ["value", "value", "value", "result"];
  define("CallArgumentsAt", callArgumentsParams, "result", (args) => {
    if (args[3] === ABRUPT) return ABRUPT;
    if (!isCallable(args[1] as Value)) {
      return cross("CallArgumentsAt", callArgumentsParams, "result", args);
    }
    return callObjectAt(args[1] as Value, args[2] as Value, args[3] as Value, args[0] as Value);
  });
  define("CallObjectAt", ["state", "value", "value", "value", "value"], "result", (args) =>
    callObjectAt(args[1] as Value, args[2] as Value, args[3] as Value, args[4] as Value),
  );
  // Call(s, f, this, args) of a function: CallObject's PushCaller, the call in its realm, and
  // InCallerRealm.
  define("Call", ["state", "value", "value", "value"], "result", (args) => {
    const f = args[1] as Value;
    if (!isCallable(f) || getObject(f).objectClass !== "function") {
      return cross("Call", ["state", "value", "value", "value"], "result", args);
    }
    const callers = heap().getStateField("callers");
    heap().setStateField("callers", constants().makeCaller([f, args[3] as Value, callers]));
    return inFunctionRealm(f, callers, () => ordinaryCall(f, args[2] as Value, args[3] as Value));
  });
  // CallObjectAt(s, f, this, args, site) of a function: PushFrame, the call in its realm, and
  // InCallerRealm.
  const callObjectAt = (f: Value, thisValue: Value, argList: Value, site: Value): Result => {
    const object = getObject(f);
    if (object.objectClass === "builtin") {
      // CallBuiltin in the builtin's realm, after PushFrame.
      const callers = heap().getStateField("callers");
      heap().setStateField(
        "callers",
        constants().makeFrame([f, argList, thisValue, false, site, callers]),
      );
      return inFunctionRealm(f, callers, () => {
        const id = getFieldOf(object.slots, "id");
        return callBuiltin([
          STATE,
          f,
          id,
          thisValue,
          argList,
          constants().undefinedValue,
        ]) as Result;
      });
    }
    if (object.objectClass !== "function") {
      return cross("CallObjectAt", ["state", "value", "value", "value", "value"], "result", [
        STATE,
        f,
        thisValue,
        argList,
        site,
      ]);
    }
    const callers = heap().getStateField("callers");
    heap().setStateField(
      "callers",
      constants().makeFrame([f, argList, thisValue, false, site, callers]),
    );
    return inFunctionRealm(f, callers, () => ordinaryCall(f, thisValue, argList));
  };
  const inFunctionRealm = (f: Value, callers: Value, call: () => Result) => {
    const realmId = heap().getStateField("realmId");
    enterRealm(getFieldOf(getObject(f).slots, "realm"));
    const result = call();
    enterRealm(realmId);
    heap().setStateField("callers", callers);
    return result;
  };
  let builtinDefinition: CompiledDefinition | null | undefined;
  const callBuiltin = (args: unknown[]) => {
    if (builtinDefinition === undefined) {
      const compiled = getDefinition(program, callBuiltinKey, BUILTIN_KINDS);
      builtinDefinition =
        compiled === null ? null : "run" in compiled ? compiled : compiled.definition;
    }
    return builtinDefinition === null || builtinDefinition === undefined
      ? callOperator(program, callBuiltinKey, BUILTIN_KINDS, "result", args)
      : runDefinition(builtinDefinition, BUILTIN_KINDS, args);
  };
  const callBuiltinKey =
    program.context.environment.substitutions.get("CallBuiltin@ESRuntime") ??
    "CallBuiltin@ESRuntime";
  // CallCode(s, f, ctx, args, id): the function's compiled code.
  natives.set("ProgramCallCode@ProgramCode", {
    params: CODE_CALL_KINDS,
    kind: "result",
    run: (args) => runCode(args[1] as Value, args[2] as Value, args[3] as Value, args[4] as Value),
  });
  // OrdinaryCall(s, f, this, args): the run, its tail calls, and FreeEnvs.
  const ordinaryCall = (f: Value, thisValue: Value, argList: Value): Result => {
    const size = heap().environmentSize;
    const result = ordinaryCallRun(f, thisValue, argList);
    if (result === ABRUPT && getField(heap().completion, "type") === "tailcall") {
      throw new TlaStepEngineFallback("a tail call");
    }
    if (!(heap().envsHeld > size || heap().environmentSize === size)) {
      heap().truncateEnvironments(size);
    }
    return result;
  };
  const ordinaryCallRun = (f: Value, thisValue: Value, argList: Value): Result => {
    const slots = getObject(f).slots;
    if (getFieldOf(slots, "classCtor") === true) {
      return cross("OrdinaryCallRun", ["state", "value", "value", "value"], "result", [
        STATE,
        f,
        thisValue,
        argList,
      ]);
    }
    const body = getFieldOf(slots, "body");
    const env = getFieldOf(slots, "env");
    const priv = getFieldOf(slots, "priv");
    let ctx: Value;
    if (getField(body, "bare") === true) {
      ctx = constants().makeContext([env, env, priv, f, constants().nullValue]);
    } else {
      // PrepareForOrdinaryCall's NewFunctionEnvironment, then OrdinaryCallBindThis.
      const mode = getFieldOf(slots, "thisMode");
      if (mode !== "strict" && mode !== "lexical")
        throw new TlaStepEngineFallback("a sloppy function's this");
      const environment = heap().allocEnvironment(
        "function",
        getNumber(env),
        ["kind", "outer", "this", "thisStatus", "fn", "newTarget"],
        [
          "function",
          env,
          constants().undefinedValue,
          mode === "lexical" ? "lexical" : "uninitialized",
          f,
          constants().undefinedValue,
        ],
        true,
      );
      ctx = constants().makeContext([
        environment.id,
        environment.id,
        priv,
        f,
        constants().nullValue,
      ]);
      if (mode === "strict") {
        heap().setEnvironmentField(environment, "this", thisValue);
        heap().setEnvironmentField(environment, "thisStatus", "initialized");
      }
    }
    const result = runCode(f, ctx, argList, getFieldOf(body, "id"));
    if (result !== ABRUPT) return constants().undefinedValue;
    const completion = heap().completion;
    return getField(completion, "type") === "return" ? getFieldOf(completion, "value") : ABRUPT;
  };
  const runCode = (f: Value, ctx: Value, argList: Value, id: Value): Result => {
    const code = getCompiledCode(program, id);
    if (code === undefined) {
      return crossInto(program, "ProgramCallCode@ProgramCode", CODE_CALL_KINDS, "result", [
        STATE,
        f,
        ctx,
        argList,
        id,
      ]) as Result;
    }
    // eslint-disable-next-line unicorn/no-new-array
    const locals = new Array<unknown>(code.slotCount);
    locals[0] = STATE;
    locals[1] = f;
    locals[2] = ctx;
    locals[3] = argList;
    return code.run(locals) as Result;
  };
  // ModuleNode(id): the module node its tree of IFs names, the constant the check evaluated.
  const moduleNodeKey = "ProgramModuleNode@ProgramCode";
  natives.set(moduleNodeKey, {
    params: ["value"],
    kind: "value",
    run: (args) => {
      const node = resolveConstant(program, moduleNodeKey, args as Value[]);
      return node ?? callTla(program, moduleNodeKey, args as Value[]);
    },
  });
  // RunBody(s, ctx, body) and ModuleDeclarations(s, ctx, node): the definition their tree of IFs
  // applies, compiled.
  for (const name of ["ProgramRunBody", "ProgramModuleDeclarations"]) {
    const key = `${name}@ProgramCode`;
    natives.set(key, {
      params: HOOK_KINDS,
      kind: "result",
      run: (args) => {
        const resolved = resolveHook(program, key, args);
        if (resolved === undefined) return crossInto(program, key, HOOK_KINDS, "result", args);
        // eslint-disable-next-line unicorn/no-new-array
        const locals = new Array<unknown>(resolved.compiled.slotCount);
        for (let index = 0; index < resolved.values.length; index++) {
          locals[index] = resolved.values[index];
        }
        return resolved.compiled.run(locals);
      },
    });
  }
  return natives;
};

const HOOK_KINDS: Kind[] = ["state", "value", "value"];

const BUILTIN_KINDS: Kind[] = ["state", "value", "value", "value", "value", "value"];
const CODE_CALL_KINDS: Kind[] = ["state", "value", "value", "value", "value"];

const makeRecord = (name: string, value: Value): StateRecord => new Map([[name, value]]);
