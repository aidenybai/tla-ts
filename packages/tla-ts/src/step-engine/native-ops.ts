import { TlaStepEngineFallback } from "../errors";
import {
  combineFunctions,
  createFunction,
  createRecord,
  createSet,
  createTuple,
  updateFunction,
  valuesEqual,
  type FunctionValue,
  type Value,
} from "../values";
import { callTla, getGlobalValue, getTlaDefinition, type Program } from "./compile";
import { registers, STATE } from "./engine";
import { getField, getFieldOf, getList, getNumber, lookup } from "./heap";
import {
  ABRUPT,
  abrupt,
  cross,
  loopContinues,
  runCode,
  runInstantiate,
  runLoop,
  type NativePorts,
  type Port,
  type Rep,
} from "./native-code";
import { NBinding, NFrame } from "./native-heap";
import {
  ABSENT,
  dataDesc,
  EMPTY,
  fromTla,
  isEmptyModel,
  getBucket,
  getType,
  isData,
  isPlain,
  NCallee,
  NCompletion,
  NCtx,
  NDesc,
  NEnvBase,
  NLocalBase,
  NObj,
  NRef,
  NSym,
  numberFromTla,
  numberToTla,
  Raw,
  stringToUnits,
  toList,
  toTla,
  unitsToString,
  UNRESOLVABLE,
  type N,
  type NKey,
} from "./native-values";

// JS.tla's operators that the native path runs over native values, each a port of its TLA+ that
// reaches the same heap and completion. A port handles the common cases and crosses into JS.tla
// for the rest, from the state it was given, before it changed anything.

type Result = unknown;

const DECLARATIVE = new Set(["declarative", "catch", "function", "module"]);
const CALLABLE = new Set(["function", "builtin", "bound", "proxy", "wrapped"]);
const GET_EXOTIC = new Set(["proxy", "arguments", "typedArray", "namespace", "string"]);
const OWN_EXOTIC = new Set(["proxy", "string", "arguments", "typedArray", "namespace"]);
const DEFINE_EXOTIC = new Set(["proxy", "array", "string", "arguments", "typedArray", "namespace"]);
const MUTATORS = new Map([
  [
    "Array",
    new Set(["copyWithin", "fill", "pop", "push", "reverse", "shift", "sort", "splice", "unshift"]),
  ],
  ["Map", new Set(["clear", "delete", "set"])],
  ["Set", new Set(["add", "clear", "delete"])],
  ["WeakMap", new Set(["delete", "set"])],
  ["WeakSet", new Set(["add", "delete"])],
]);

const heap = () => registers.nativeHeap;

// Whether ToObject wraps a value in an object of its class.
const isWrapped = (value: N) =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  value instanceof NSym;

const NONE: unique symbol = Symbol("none");

const isPrimitive = (value: N) =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  value === undefined ||
  value === null;

// Whether a TLA+ tuple of code units is a string's.
const isUnitsOf = (units: Value, text: string) => {
  if (
    typeof units !== "object" ||
    units.kind !== "Function" ||
    units.domain.length !== text.length
  ) {
    return false;
  }
  for (let index = 0; index < text.length; index++) {
    if (units.range[index] !== text.charCodeAt(index)) return false;
  }
  return true;
};

// The most a native padStart or padEnd pads to, short of a string JavaScript can't hold.
const PAD_MOST = 1 << 20;
const ASCII = /^[\u0000-\u007f]*$/;
const NUMBER_TESTS = new Set(["isFinite", "isInteger", "isNaN", "isSafeInteger"]);
// The functions of Math whose results are exact, so JavaScript's are JS.tla's.
const MATH_EXACT = new Set(["abs", "ceil", "floor", "round", "sign", "trunc"]);

// ToPropertyDescriptor's fields, in the order it reads them.
const DESCRIPTOR_FIELDS = ["enumerable", "configurable", "value", "writable", "get", "set"];

// The keyed collections' classes and the slot each holds its entries in.
const COLLECTIONS = new Map([
  ["Map", ["map", "mapData"]],
  ["Set", ["set", "setData"]],
  ["WeakMap", ["weakMap", "weakMapData"]],
  ["WeakSet", ["weakSet", "weakSetData"]],
]);

// The ids of ArrayIterator.prototype.next and of get Array[@@species].
const ARRAY_ITERATOR_NEXT = createTuple(["ArrayIterator", "next"]);
const ARRAY_SPECIES = createTuple(["Array", "species"]);

const isSimple = (value: N) =>
  value === undefined || typeof value === "number" || typeof value === "string";

const LOCALE_METHODS = new Set([
  "toLocaleString",
  "toLocaleDateString",
  "toLocaleTimeString",
  "localeCompare",
]);

export const createNativePorts = (program: Program): NativePorts => {
  const ports = new Map<string, Port>();
  const natives: NativePorts = { program, ports, fragments: new Map(), dispatch: new Map() };
  const define = <Args extends never[]>(
    name: string,
    params: Rep[],
    ret: Rep,
    run: (...args: Args) => unknown,
  ) => ports.set(name, { params, ret, run });
  const crossing = (name: string, reps: Rep[], ret: Rep, args: unknown[]) =>
    cross(program, `${name}@ESRuntime`, reps, ret, args);
  const pure = (name: string, args: N[]) =>
    callTla(program, `${name}@ESRuntime`, args.map(toTla)) as Value;
  const emptyTuple = () => registers.constants.emptyTuple;
  const isUninitialized = (value: N) => value === EMPTY;

  // Values.
  const isStrictlyEqual = (left: N, right: N): boolean => {
    if (!isPlain(left) || !isPlain(right)) return pure("IsStrictlyEqual", [left, right]) === true;
    return left === right || (typeof left === "number" && left === right);
  };
  // IntrinsicIndex["IsHTMLDDA"], which the first realm's intrinsics are.
  const isHtmlDdaId = (() => {
    const realms = getList(heap().getField("realms"));
    const found = lookup(getFieldOf(realms[0], "intrinsics"), "IsHTMLDDA");
    return typeof found === "number" ? found : -1;
  })();
  const toBoolean = (value: N): boolean => {
    switch (typeof value) {
      case "undefined":
        return false;
      case "boolean":
        return value;
      case "number":
        return value !== 0 && !Number.isNaN(value);
      case "string":
        return value.length > 0;
      default:
    }
    if (value === null) return false;
    if (value instanceof NObj) return value.id !== isHtmlDdaId;
    if (value instanceof NSym) return true;
    return pure("ToBooleanValue", [value]) === true;
  };
  define("IsObject", ["n"], "raw", (value: N) => value instanceof NObj);
  define("IsNullish", ["n"], "raw", (value: N) => value === undefined || value === null);
  define("IsSymbol", ["n"], "raw", (value: N) => value instanceof NSym);
  define(
    "IsPropertyKey",
    ["n"],
    "raw",
    (value: N) => typeof value === "string" || value instanceof NSym,
  );
  define("ToBooleanValue", ["n"], "raw", toBoolean);
  define("IsStrictlyEqual", ["n", "n"], "raw", isStrictlyEqual);
  define("Bool", ["raw"], "n", (value: Value) => value === true);
  define("IntV", ["raw"], "n", (value: Value) => getNumber(value));
  define(
    "Reference",
    ["n", "n", "raw", "n"],
    "n",
    (base: N, name: N, strict: Value, thisValue: N) =>
      new NRef(base, name, strict === true, thisValue),
  );
  define("EnvBase", ["raw"], "n", (env: Value) => new NEnvBase(getNumber(env)));
  const isPropertyReference = (reference: NRef) =>
    !(reference.base instanceof NEnvBase) &&
    !(reference.base instanceof NLocalBase) &&
    reference.base !== UNRESOLVABLE;
  define("IsPropertyReference", ["n"], "raw", (reference: N) =>
    isPropertyReference(reference as NRef),
  );
  define(
    "IsUnresolvableReference",
    ["n"],
    "raw",
    (reference: N) => (reference as NRef).base === UNRESOLVABLE,
  );
  const getThisValue = (reference: NRef) =>
    reference.this === EMPTY ? (reference.base as N) : reference.this;
  define("GetThisValue", ["n"], "n", (reference: N) => getThisValue(reference as NRef));

  // Objects.
  const getId = (value: N) => {
    if (!(value instanceof NObj)) throw new TlaStepEngineFallback("an object that isn't one");
    return value.id;
  };
  const isCallable = (value: N) => {
    if (!(value instanceof NObj)) return false;
    const objectClass = heap().getClass(value.id);
    if (!CALLABLE.has(objectClass)) return false;
    return objectClass !== "proxy" || getField(heap().getSlots(value.id), "callable") === true;
  };
  define("IsCallable", ["state", "n"], "raw", (_: unknown, value: N) => isCallable(value));
  const isKey = (key: N): key is NKey => typeof key === "string" || key instanceof NSym;
  // ToPropertyKey of a primitive the native path converts: a key, or a number's string.
  const toKey = (name: N): NKey | undefined =>
    isKey(name) ? name : typeof name === "number" ? String(name) : undefined;
  // GetV(s, v, k, receiver) up the prototype chain of ordinary objects.
  const getV = (start: NObj, key: N, receiver: N): Result => {
    if (!isKey(key)) {
      return crossing("GetV", ["state", "n", "n", "n"], "result", [STATE, start, key, receiver]);
    }
    for (let current = start; ;) {
      const objectClass = heap().getClass(current.id);
      if (objectClass === "namespace" && typeof key === "string") {
        const value = getExport(current.id, key);
        if (value !== NONE) return value;
      }
      if (
        (GET_EXOTIC.has(objectClass) && objectClass !== "string") ||
        (objectClass === "error" && key === "message")
      ) {
        return crossing("GetV", ["state", "n", "n", "n"], "result", [
          STATE,
          current,
          key,
          receiver,
        ]);
      }
      const descriptor =
        heap().getOwn(current.id, key) ??
        (objectClass === "string" ? getStringIndex(current.id, key) : undefined);
      if (descriptor === undefined) {
        const proto = heap().getProto(current.id);
        if (!(proto instanceof NObj)) return undefined;
        current = proto;
        continue;
      }
      if (isData(descriptor)) return descriptor.value;
      if (descriptor.get === undefined) return undefined;
      return crossing("Call", ["state", "n", "n", "n"], "result", [
        STATE,
        descriptor.get,
        receiver,
        [],
      ]);
    }
  };
  // StringGetOwnIndex(o, k): a String object's code unit at a canonical index within its data.
  const getStringIndex = (id: number, key: NKey) => {
    if (typeof key !== "string" || !/^(?:0|[1-9]\d*)$/.test(key)) return undefined;
    const units = getList(getFieldOf(heap().getSlots(id), "data"));
    const index = Number(key);
    return index < units.length
      ? dataDesc(String.fromCharCode(getNumber(units[index])), false, true, false)
      : undefined;
  };
  // ToObject(s, v) of a string, number, boolean or symbol: StringCreate's String object, or
  // AllocWrapper's object of the value's class.
  const toWrapper = (value: N): NObj | undefined => {
    if (typeof value === "string") {
      const id = heap().allocObject(
        intrinsic("StringPrototype"),
        "string",
        createRecord([["data", stringToUnits(value)]]),
      );
      heap().putOwn(id, "length", dataDesc(value.length, false, false, false));
      return heap().getRef(id);
    }
    const objectClass =
      typeof value === "number" || typeof value === "boolean"
        ? typeof value
        : value instanceof NSym
          ? "symbol"
          : undefined;
    if (objectClass === undefined) return undefined;
    const proto = `${objectClass[0].toUpperCase()}${objectClass.slice(1)}Prototype`;
    return heap().getRef(
      heap().allocObject(intrinsic(proto), objectClass, createRecord([["data", toTla(value)]])),
    );
  };
  const get = (target: N, key: N): Result =>
    target instanceof NObj
      ? getV(target, key, target)
      : crossing("Get", ["state", "n", "n"], "result", [STATE, target, key]);
  define("Get", ["state", "n", "n"], "result", (_: unknown, target: N, key: N) => get(target, key));
  // OrdinaryDefineOwnProperty(s, v, k, d): ValidateAndApply of descriptors of plain values, else
  // undefined.
  const defineOwn = (id: number, key: NKey, descriptor: NDesc): Result | undefined => {
    const current = heap().getOwn(id, key);
    if (current === undefined) {
      // SetO writes the object whether or not ValidateAndApply added the property.
      if (!heap().isExtensible(id)) {
        heap().writeObject(id);
        return false;
      }
      const isAccessor = descriptor.get !== ABSENT || descriptor.set !== ABSENT;
      heap().putOwn(
        id,
        key,
        isAccessor
          ? new NDesc(
              ABSENT,
              ABSENT,
              descriptor.get === ABSENT ? undefined : descriptor.get,
              descriptor.set === ABSENT ? undefined : descriptor.set,
              descriptor.enumerable === true,
              descriptor.configurable === true,
            )
          : dataDesc(
              descriptor.value === ABSENT ? undefined : descriptor.value,
              descriptor.writable === true,
              descriptor.enumerable === true,
              descriptor.configurable === true,
            ),
      );
      return true;
    }
    const fields: N[] = [
      descriptor.value,
      descriptor.get,
      descriptor.set,
      current.value,
      current.get,
      current.set,
    ];
    if (!fields.every((field) => isPlain(field))) return undefined;
    const isAccessor = descriptor.get !== ABSENT || descriptor.set !== ABSENT;
    const isGeneric = !isAccessor && !isData(descriptor);
    const isCurrentAccessor = !isData(current);
    // SetO writes the object whatever ValidateAndApply returns.
    heap().writeObject(id);
    if (isGeneric && descriptor.enumerable === ABSENT && descriptor.configurable === ABSENT) {
      return true;
    }
    if (
      current.configurable === false &&
      (descriptor.configurable === true ||
        (descriptor.enumerable !== ABSENT && descriptor.enumerable !== current.enumerable) ||
        (!isGeneric && isAccessor !== isCurrentAccessor) ||
        (isCurrentAccessor &&
          ((descriptor.get !== ABSENT && !Object.is(descriptor.get, current.get)) ||
            (descriptor.set !== ABSENT && !Object.is(descriptor.set, current.set)))) ||
        (!isCurrentAccessor &&
          current.writable === false &&
          (descriptor.writable === true ||
            (descriptor.value !== ABSENT && !Object.is(descriptor.value, current.value)))))
    ) {
      return false;
    }
    const base =
      !isCurrentAccessor && isAccessor
        ? new NDesc(
            ABSENT,
            ABSENT,
            undefined,
            undefined,
            current.enumerable === true,
            current.configurable === true,
          )
        : isCurrentAccessor && isData(descriptor)
          ? dataDesc(undefined, false, current.enumerable === true, current.configurable === true)
          : current;
    const pick = (field: N, fallback: N) => (field === ABSENT ? fallback : field);
    heap().putOwn(
      id,
      key,
      new NDesc(
        pick(descriptor.value, base.value),
        pick(descriptor.writable, base.writable),
        pick(descriptor.get, base.get),
        pick(descriptor.set, base.set),
        pick(descriptor.enumerable, base.enumerable),
        pick(descriptor.configurable, base.configurable),
      ),
    );
    return true;
  };
  // ArrayDefineOwnProperty(s, v, k, d) of an index key, which may grow the length.
  const defineIndex = (id: number, key: string, descriptor: NDesc): Result | undefined => {
    const length = heap().getOwn(id, "length");
    if (length === undefined || typeof length.value !== "number") return undefined;
    const index = Number(key);
    if (index >= length.value && length.writable === false) return false;
    const defined = defineOwn(id, key, descriptor);
    if (defined === undefined || defined === false) return defined;
    if (index >= length.value) {
      heap().putOwn(
        id,
        "length",
        new NDesc(
          index + 1,
          length.writable,
          length.get,
          length.set,
          length.enumerable,
          length.configurable,
        ),
      );
    }
    return true;
  };
  const defineOwnProperty = (target: N, key: N, descriptor: NDesc): Result => {
    const id = getId(target);
    if (heap().getClass(id) === "array" && typeof key === "string" && getBucket(key) >= 0) {
      return (
        defineIndex(id, key, descriptor) ??
        crossing("DefineOwnProperty", ["state", "n", "n", "n"], "result", [
          STATE,
          target,
          key,
          descriptor,
        ])
      );
    }
    const objectClass = heap().getClass(id);
    const isOrdinary =
      !DEFINE_EXOTIC.has(objectClass) || (objectClass === "array" && key !== "length");
    return (
      (!isOrdinary || !isKey(key) ? undefined : defineOwn(id, key, descriptor)) ??
      crossing("DefineOwnProperty", ["state", "n", "n", "n"], "result", [
        STATE,
        target,
        key,
        descriptor,
      ])
    );
  };
  const createDataProperty = (target: N, key: N, value: N) =>
    defineOwnProperty(target, key, dataDesc(value, true, true, true));
  const createDataPropertyOrThrow = (target: N, key: N, value: N): Result => {
    const result = createDataProperty(target, key, value);
    if (result === ABRUPT) return ABRUPT;
    if (result === false) return crossing("ThrowTypeError", ["state"], "result", [STATE]);
    return true;
  };
  define(
    "CreateDataProperty",
    ["state", "n", "n", "n"],
    "result",
    (_: unknown, target: N, key: N, value: N) => createDataProperty(target, key, value),
  );
  define(
    "CreateDataPropertyOrThrow",
    ["state", "n", "n", "n"],
    "result",
    (_: unknown, target: N, key: N, value: N) => createDataPropertyOrThrow(target, key, value),
  );
  // OwnNamedData(o, k, exotic)'s descriptor, or undefined.
  const getOwnNamedData = (id: number, key: N, exotic: Set<string>) => {
    if (typeof key !== "string" || exotic.has(heap().getClass(id))) return undefined;
    const descriptor = heap().getOwn(id, key);
    return descriptor !== undefined && isData(descriptor) ? descriptor : undefined;
  };
  const SET_CLASSES = new Set([...GET_EXOTIC, "array"]);
  define("PropertyValue", ["state", "n", "n"], "result", (_: unknown, value: N, key: N) => {
    if (value instanceof NObj) {
      const descriptor = getOwnNamedData(value.id, key, GET_EXOTIC);
      if (descriptor !== undefined) return descriptor.value;
      if (isKey(key)) return getV(value, key, value);
    }
    if (isWrapped(value) && isKey(key)) return getV(toWrapper(value) as NObj, key, value);
    return crossing("PropertyValue", ["state", "n", "n"], "result", [STATE, value, key]);
  });
  define("ToObject", ["state", "n"], "result", (_: unknown, value: N) =>
    value instanceof NObj ? value : crossing("ToObject", ["state", "n"], "result", [STATE, value]),
  );
  define("OrdinaryObjectCreate", ["state", "n"], "result", (_: unknown, proto: N) =>
    heap().getRef(heap().allocObject(proto, "ordinary", registers.constants.makeNone([true]))),
  );
  define("ArrayCreate", ["state", "raw", "n"], "result", (_: unknown, length: Value, proto: N) => {
    const id = heap().allocObject(proto, "array", registers.constants.makeNone([true]));
    heap().putOwn(id, "length", dataDesc(getNumber(length), true, false, false));
    return heap().getRef(id);
  });

  // Environments and bindings.
  const isDeclarative = (id: number) => DECLARATIVE.has(heap().getKind(id));
  // IdentifierValue(s, e, name, strict) through declarative environments and a global one's
  // declarations, with the rest in JS.tla from where the walk started, which wrote nothing.
  // The value of a module's import binding, the binding in the module it names, or NONE where
  // JS.tla throws.
  const getImported = (value: N): N | typeof NONE => {
    const target = toTla(value);
    const module = lookup(heap().getField("modules"), getFieldOf(target, "module"));
    const env = module === undefined ? 0 : getNumber(getField(module, "env"));
    if (env === 0 || heap().getKind(env) !== "module") return NONE;
    const found = heap().getBinding(env, unitsToString(getFieldOf(target, "name")));
    if (found === undefined) return NONE;
    if (getType(found.value) === "import") return getImported(found.value);
    return found.init ? found.value : NONE;
  };
  // NamespaceGet(s, v, k) of a module's local export, or NONE where JS.tla runs it.
  const getExport = (id: number, name: string): N | typeof NONE => {
    const slots = heap().getSlots(id);
    if (getField(slots, "deferred") !== false || name === "then") return NONE;
    if (!getList(getFieldOf(slots, "exports")).some((inner) => isUnitsOf(inner, name)))
      return undefined;
    const record = lookup(heap().getField("modules"), getFieldOf(slots, "module"));
    if (record === undefined || getField(record, "kind") === "synthetic") return NONE;
    const local = getList(getFieldOf(record, "localExports")).find((entry) =>
      isUnitsOf(getFieldOf(entry, "exportName"), name),
    );
    const env = getNumber(getField(record, "env"));
    if (local === undefined || env === 0 || heap().getKind(env) !== "module") return NONE;
    const found = heap().getBinding(env, unitsToString(getFieldOf(local, "localName")));
    if (found === undefined) return NONE;
    if (getType(found.value) === "import") return getImported(found.value);
    return found.init ? found.value : NONE;
  };
  // HasProperty(s, o, k) of ordinary objects up the chain, or undefined for an exotic one.
  const hasOrdinaryProperty = (start: NObj, key: NKey): boolean | undefined => {
    for (let current = start; ;) {
      const objectClass = heap().getClass(current.id);
      if (GET_EXOTIC.has(objectClass) || objectClass === "error") return undefined;
      if (heap().getOwn(current.id, key) !== undefined) return true;
      const proto = heap().getProto(current.id);
      if (!(proto instanceof NObj)) return false;
      current = proto;
    }
  };
  // IdentifierValue(s, e, name, strict) through declarative environments, imports, and a global
  // one's declarations and object, with the rest in JS.tla from where the walk started, which
  // wrote nothing.
  define(
    "IdentifierValue",
    ["state", "raw", "units", "raw"],
    "result",
    (_: unknown, start: Value, name: string, strict: Value) => {
      for (let id = start as number; id !== 0;) {
        const kind = heap().getKind(id);
        if (DECLARATIVE.has(kind)) {
          const found = heap().getBinding(id, name);
          if (found === undefined) {
            id = heap().getOuter(id);
            continue;
          }
          if (kind === "module" && getType(found.value) === "import") {
            const imported = getImported(found.value);
            if (imported === NONE) break;
            return imported;
          }
          if (!found.init) break;
          return found.value;
        }
        if (kind !== "global") break;
        const declared = heap().getBinding(
          getNumber(heap().getEnvironmentField(id, "declRec")),
          name,
        );
        if (declared !== undefined) {
          if (!declared.init) break;
          return declared.value;
        }
        const objectEnv = getNumber(heap().getEnvironmentField(id, "objRec"));
        const global = fromTla(heap().getEnvironmentField(objectEnv, "obj"));
        if (!(global instanceof NObj) || hasOrdinaryProperty(global, name) !== true) break;
        return getV(global, name, global);
      }
      return crossing("IdentifierValue", ["state", "raw", "raw", "raw"], "result", [
        STATE,
        start,
        stringToUnits(name),
        strict,
      ]);
    },
  );
  const getIdentifierReference = (start: number, name: string, strict: Value): Result => {
    let id = start;
    while (id !== 0) {
      if (!isDeclarative(id)) break;
      if (heap().getBinding(id, name) !== undefined) {
        return new NRef(new NEnvBase(id), name, strict === true, EMPTY);
      }
      id = heap().getOuter(id);
    }
    return crossing("GetIdentifierReference", ["state", "raw", "raw", "raw"], "result", [
      STATE,
      id,
      stringToUnits(name),
      strict,
    ]);
  };
  define(
    "ResolveBinding",
    ["state", "n", "units", "raw"],
    "result",
    (_: unknown, ctx: N, name: string, strict: Value) =>
      getIdentifierReference((ctx as NCtx).lex, name, strict),
  );
  const hasThisBinding = (id: number) => {
    const kind = heap().getKind(id);
    if (kind === "function") return heap().getEnvironmentField(id, "thisStatus") !== "lexical";
    return kind === "global" || kind === "module";
  };
  const getThisEnvironment = (start: number) => {
    let id = start;
    while (!hasThisBinding(id)) id = heap().getOuter(id);
    return id;
  };
  define("GetThisEnvironment", ["state", "raw"], "raw", (_: unknown, start: Value) =>
    getThisEnvironment(getNumber(start)),
  );
  define("ResolveThisBinding", ["state", "n"], "result", (_: unknown, ctx: N) => {
    const id = getThisEnvironment((ctx as NCtx).lex);
    const kind = heap().getKind(id);
    if (kind === "module") return undefined;
    if (kind === "function" && heap().getEnvironmentField(id, "thisStatus") === "uninitialized") {
      return crossing("GetThisBinding", ["state", "raw"], "result", [STATE, id]);
    }
    return fromTla(heap().getEnvironmentField(id, "this"));
  });
  // InitializeBinding of a declarative environment, whose EXCEPT of a name it lacks changes
  // nothing but still writes the environment; false for another environment.
  const initializeBinding = (id: number, name: string, value: N) => {
    if (!isDeclarative(id)) return false;
    const found = heap().getBinding(id, name);
    if (found === undefined) heap().writeEnvironment(id);
    else
      heap().setBinding(
        id,
        name,
        new NBinding(value, found.mutable, true, found.strict, found.deletable),
      );
    return true;
  };
  const createBindings = (id: number, names: Value, hasDuplicates: boolean) => {
    if (!isDeclarative(id))
      throw new TlaStepEngineFallback("CreateBindings of another environment");
    for (const units of getList(names)) {
      const name = unitsToString(units);
      if (heap().getBinding(id, name) !== undefined) continue;
      heap().setBinding(id, name, new NBinding(undefined, true, hasDuplicates, false, false));
    }
  };
  define(
    "CreateBindings",
    ["state", "raw", "raw", "raw", "raw"],
    "state",
    (_: unknown, env: Value, names: Value, __: Value, hasDuplicates: Value) => {
      createBindings(getNumber(env), names, hasDuplicates === true);
      return STATE;
    },
  );
  define(
    "CreateVarBindings",
    ["state", "raw", "raw", "raw", "raw", "raw"],
    "state",
    (_: unknown, env: Value, names: Value, paramEnv: Value, copy: Value, copied: Value) => {
      const id = getNumber(env);
      if (getList(names).length === 0) return STATE;
      if (copy === true || !isDeclarative(id)) {
        return crossing(
          "CreateVarBindings",
          ["state", "raw", "raw", "raw", "raw", "raw"],
          "state",
          [STATE, env, names, paramEnv, copy, copied],
        );
      }
      for (const units of getList(names)) {
        const name = unitsToString(units);
        heap().setBinding(id, name, new NBinding(undefined, true, false, false, false));
        initializeBinding(id, name, undefined);
      }
      return STATE;
    },
  );
  define(
    "CreateLexicalDeclarations",
    ["state", "raw", "raw", "raw"],
    "state",
    (_: unknown, env: Value, entries: Value, start: Value) => {
      const id = getNumber(env);
      if (!isDeclarative(id))
        throw new TlaStepEngineFallback("declarations in another environment");
      const list = getList(entries);
      for (let index = getNumber(start); index <= list.length; index++) {
        const entry = list[index - 1];
        const isConst = getFieldOf(entry, "isConst") === true;
        for (const units of getList(getFieldOf(entry, "names"))) {
          heap().setBinding(
            id,
            unitsToString(units),
            isConst
              ? new NBinding(undefined, false, false, true, false)
              : new NBinding(undefined, true, false, false, false),
          );
        }
      }
      return STATE;
    },
  );
  const allocDeclarative = (outer: number) =>
    heap().allocEnvironment("declarative", outer, ["kind", "outer"], ["declarative", outer], true);
  define(
    "PlainInstantiation",
    ["state", "n", "raw", "n", "raw"],
    "record",
    (_: unknown, ctx: N, names: Value, args: N, strict: Value) => {
      const context = ctx as NCtx;
      const lex = context.lex;
      createBindings(lex, names, false);
      const values = toList(args);
      getList(names).forEach((units, index) => {
        if (
          !initializeBinding(
            lex,
            unitsToString(units),
            index < values.length ? values[index] : undefined,
          )
        ) {
          throw new TlaStepEngineFallback("arguments bound in another environment");
        }
      });
      if (strict === true)
        return { ctx: new NCtx(lex, lex, context.priv, context.fn, context.gen) };
      const environment = allocDeclarative(lex);
      return { ctx: new NCtx(environment, lex, context.priv, context.fn, context.gen) };
    },
  );
  define(
    "InitializeBoundName",
    ["state", "n", "units", "n", "raw", "raw"],
    "result",
    (_: unknown, ctx: N, name: string, value: N, env: Value, strict: Value) =>
      env !== 0 && initializeBinding(getNumber(env), name, value)
        ? EMPTY
        : crossing("InitializeBoundName", ["state", "n", "raw", "n", "raw", "raw"], "result", [
            STATE,
            ctx,
            stringToUnits(name),
            value,
            env,
            strict,
          ]),
  );
  define(
    "LocalInitialize",
    ["state", "raw", "n"],
    "result",
    (_: unknown, slot: Value, value: N) => {
      localInitialize(getNumber(slot), value);
      return EMPTY;
    },
  );
  const localInitialize = (slot: number, value: N) => {
    const frame = heap().getFrame();
    if (slot >= 1 && slot <= frame.length) frame[slot - 1] = value;
    heap().frameTla = undefined;
  };

  // References.
  const getValue = (reference: N): Result => {
    if (!(reference instanceof NRef)) return reference;
    const base = reference.base;
    if (base instanceof NLocalBase) {
      const found = heap().getFrame()[base.slot - 1];
      if (!isUninitialized(found)) return found;
    } else if (base instanceof NObj) {
      const descriptor = getOwnNamedData(base.id, reference.name, GET_EXOTIC);
      if (descriptor !== undefined) return descriptor.value;
      const key = toKey(reference.name);
      if (key !== undefined) return getV(base, key, getThisValue(reference));
    } else if (isWrapped(base) && toKey(reference.name) !== undefined) {
      const key = toKey(reference.name) as NKey;
      return getV(toWrapper(base) as NObj, key, getThisValue(reference));
    } else if (base instanceof NEnvBase && typeof reference.name === "string") {
      const kind = heap().getKind(base.env);
      if (DECLARATIVE.has(kind)) {
        const found = heap().getBinding(base.env, reference.name);
        if (
          found !== undefined &&
          found.init &&
          !(kind === "module" && getType(found.value) === "import")
        ) {
          return found.value;
        }
      }
    }
    return crossing("GetValue", ["state", "n"], "result", [STATE, reference]);
  };
  define("GetValue", ["state", "n"], "result", (_: unknown, reference: N) => getValue(reference));
  define("GetValueThen", ["result"], "result", (result: Result) =>
    result === ABRUPT ? ABRUPT : getValue(result as N),
  );
  const putValue = (reference: N, value: N): Result => {
    if (reference instanceof NRef) {
      const base = reference.base;
      const name = reference.name;
      if (base instanceof NLocalBase) {
        const frame = heap().getFrame();
        if (
          base.slot >= 1 &&
          base.slot <= frame.length &&
          !isUninitialized(frame[base.slot - 1]) &&
          !base.constant
        ) {
          frame[base.slot - 1] = value;
          heap().frameTla = undefined;
          return EMPTY;
        }
      } else if (
        base instanceof NObj &&
        reference.this === EMPTY &&
        getOwnNamedData(base.id, name, SET_CLASSES)?.writable === true
      ) {
        const descriptor = getOwnNamedData(base.id, name, SET_CLASSES) as NDesc;
        heap().putOwn(
          base.id,
          name as string,
          new NDesc(
            value,
            descriptor.writable,
            descriptor.get,
            descriptor.set,
            descriptor.enumerable,
            descriptor.configurable,
          ),
        );
        return EMPTY;
      } else if (base instanceof NObj) {
        const key = toKey(name);
        if (key !== undefined) {
          const written = setV(base, key, value, getThisValue(reference));
          if (written === ABRUPT) return ABRUPT;
          return written === false && reference.strict
            ? crossing("SetFailure", ["state", "n", "n"], "result", [STATE, base, key])
            : EMPTY;
        }
      } else if (base instanceof NEnvBase && typeof name === "string" && isDeclarative(base.env)) {
        const found = heap().getBinding(base.env, name);
        if (found !== undefined && found.init && found.mutable) {
          heap().setBinding(
            base.env,
            name,
            new NBinding(value, true, true, found.strict, found.deletable),
          );
          return EMPTY;
        }
      }
    }
    return crossing("PutValue", ["state", "n", "n"], "result", [STATE, reference, value]);
  };
  define("PutValue", ["state", "n", "n"], "result", (_: unknown, reference: N, value: N) =>
    putValue(reference, value),
  );
  define("PutValueThen", ["n", "result"], "result", (reference: N, result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    return putValue(reference, result as N) === ABRUPT ? ABRUPT : result;
  });
  const initializeReferenced = (reference: NRef, value: N): Result => {
    const base = reference.base;
    if (base instanceof NLocalBase) {
      localInitialize(base.slot, value);
      return EMPTY;
    }
    const env = (base as NEnvBase).env;
    return initializeBinding(env, reference.name as string, value)
      ? EMPTY
      : crossing("InitializeBinding", ["state", "raw", "raw", "n"], "result", [
          STATE,
          env,
          stringToUnits(reference.name as string),
          value,
        ]);
  };
  define(
    "InitializeReferencedBinding",
    ["state", "n", "n"],
    "result",
    (_: unknown, reference: N, value: N) => initializeReferenced(reference as NRef, value),
  );
  define("InitializeReferencedThen", ["n", "result"], "result", (reference: N, result: Result) =>
    result === ABRUPT ? ABRUPT : initializeReferenced(reference as NRef, result as N),
  );
  // CallThisValue(s, ref).
  const callThisValue = (reference: N): N => {
    if (!(reference instanceof NRef)) return undefined;
    const base = reference.base;
    if (base instanceof NLocalBase || base === UNRESOLVABLE) return undefined;
    if (!(base instanceof NEnvBase)) return getThisValue(reference);
    return heap().getKind(base.env) === "object" &&
      heap().getEnvironmentField(base.env, "withEnv") === true
      ? fromTla(heap().getEnvironmentField(base.env, "obj"))
      : undefined;
  };
  define("CalleeThen", ["result"], "result", (result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    const callee = getValue(result as N);
    if (callee === ABRUPT) return ABRUPT;
    return new NCallee(callee as N, callThisValue(result as N));
  });
  define("ReturnValueThen", ["result"], "result", (result: Result) =>
    result === ABRUPT
      ? ABRUPT
      : abrupt(new NCompletion("return", result as N, registers.constants.empty)),
  );
  define("UpdateEmptyThen", ["n", "result"], "result", (value: N, result: Result) => {
    if (result !== ABRUPT) return result === EMPTY ? value : result;
    const completion = heap().completion;
    return completion.value === EMPTY
      ? abrupt(new NCompletion(completion.type, value, completion.target))
      : ABRUPT;
  });
  define(
    "MemberKeyThen",
    ["n", "raw", "result"],
    "result",
    (base: N, strict: Value, result: Result) =>
      result === ABRUPT ? ABRUPT : new NRef(base, result as N, strict === true, EMPTY),
  );
  define("BreakTargetThen", ["result"], "result", (result: Result) => {
    if (result !== ABRUPT) return result;
    const completion = heap().completion;
    if (completion.type !== "break" || !isEmptyModel(completion.target)) return ABRUPT;
    return completion.value === EMPTY ? undefined : completion.value;
  });
  define(
    "EqualityRightThen",
    ["n", "raw", "result"],
    "result",
    (left: N, op: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      if (op === "===") return isStrictlyEqual(left, result as N);
      if (op === "!==") return !isStrictlyEqual(left, result as N);
      return crossing("EqualityRightThen", ["n", "raw", "result"], "result", [left, op, result]);
    },
  );
  define(
    "RelationalRightThen",
    ["n", "raw", "result"],
    "result",
    (left: N, op: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      const right = result as N;
      if (op === "in" && isKey(left) && right instanceof NObj) {
        const has = hasOrdinaryProperty(right, left);
        if (has !== undefined) return has;
      }
      if (typeof left === "number" && typeof right === "number") {
        switch (op) {
          case "<":
            return left < right;
          case ">":
            return left > right;
          case "<=":
            return left <= right;
          case ">=":
            return left >= right;
          default:
        }
      }
      return crossing("RelationalRightThen", ["n", "raw", "result"], "result", [left, op, result]);
    },
  );
  define(
    "UpdateValueThen",
    ["raw", "raw", "result"],
    "result",
    (isIncrement: Value, isPostfix: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      const reference = result as N;
      if (
        !(reference instanceof NRef) ||
        !(reference.base instanceof NLocalBase || reference.base instanceof NEnvBase)
      ) {
        return crossing("UpdateValueThen", ["raw", "raw", "result"], "result", [
          isIncrement,
          isPostfix,
          result,
        ]);
      }
      const old = getValue(reference);
      if (old === ABRUPT) return ABRUPT;
      if (typeof old !== "number")
        throw new TlaStepEngineFallback("an update of a value that isn't a number");
      const updated = isIncrement === true ? old + 1 : old - 1;
      if (putValue(reference, updated) === ABRUPT) return ABRUPT;
      return isPostfix === true ? old : updated;
    },
  );
  define("CreateDataThen", ["n", "n", "result"], "result", (target: N, key: N, result: Result) =>
    result === ABRUPT ? ABRUPT : createDataPropertyOrThrow(target, key, result as N),
  );
  define(
    "ArrayElementResult",
    ["n", "n", "result"],
    "result",
    (target: N, key: N, result: Result) =>
      result === ABRUPT ? ABRUPT : createDataPropertyOrThrow(target, key, result as N),
  );
  define("ArrayLiteralThen", ["n", "result"], "result", (array: N, result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    const id = getId(array);
    const length = heap().getOwn(id, "length");
    if (length === undefined) throw new TlaStepEngineFallback("an array without a length");
    const count = result instanceof Raw ? getNumber(result.value) : getNumber(result as Value);
    heap().putOwn(
      id,
      "length",
      new NDesc(
        count,
        length.writable,
        length.get,
        length.set,
        length.enumerable,
        length.configurable,
      ),
    );
    return array;
  });

  // Functions.
  define(
    "CodeFunctionCreate",
    ["state", "n", "raw", "raw", "raw", "raw"],
    "record",
    (_: unknown, proto: N, code: Value, isLexicalThis: Value, env: Value, priv: Value) => {
      const strict = getFieldOf(code, "strict");
      const thisMode = isLexicalThis === true ? "lexical" : strict === true ? "strict" : "global";
      const empty = registers.constants.empty;
      const slots = registers.constants.makeSlots([
        heap().getField("realmId"),
        getFieldOf(code, "kind"),
        emptyTuple(),
        code,
        env,
        priv,
        thisMode,
        strict,
        registers.constants.undefinedValue,
        "base",
        false,
        false,
        emptyTuple(),
        emptyTuple(),
        empty,
        empty,
        getFieldOf(code, "sourceText"),
      ]);
      const id = heap().allocObject(proto, "function", slots);
      heap().putOwn(
        id,
        "length",
        dataDesc(getNumber(getField(code, "length")), false, false, true),
      );
      return { v: heap().getRef(id) };
    },
  );
  // FunctionNameUnits(s, name).
  const getFunctionName = (name: N) => {
    if (typeof name === "string") return name;
    if (!(name instanceof NSym)) return unitsToString(getFieldOf(toTla(name), "description"));
    const description = lookup(heap().getField("syms"), name.id);
    if (description === undefined) throw new TlaStepEngineFallback("a symbol beyond the state's");
    return getField(description, "type") === "undefined"
      ? ""
      : `[${unitsToString(getFieldOf(description, "value"))}]`;
  };
  define(
    "SetFunctionName",
    ["state", "n", "n", "raw"],
    "state",
    (_: unknown, f: N, name: N, prefix: Value) => {
      const units = getFunctionName(name);
      const prefixText = unitsToString(prefix);
      heap().putOwn(
        getId(f),
        "name",
        dataDesc(prefixText === "" ? units : `${prefixText} ${units}`, false, false, true),
      );
      return STATE;
    },
  );

  // Class and object literal definitions.
  const definePropertyOrThrow = (target: N, key: N, descriptor: NDesc): Result => {
    const defined = defineOwnProperty(target, key, descriptor);
    if (defined === ABRUPT) return ABRUPT;
    return defined === false ? crossing("ThrowTypeError", ["state"], "result", [STATE]) : true;
  };
  define("ToPropertyKeyThen", ["result"], "result", (result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    const key = toKey(result as N);
    return key ?? crossing("ToPropertyKey", ["state", "n"], "result", [STATE, result]);
  });
  define("MakeClassConstructor", ["state", "n"], "state", (_: unknown, f: N) => {
    const id = getId(f);
    heap().setSlots(
      id,
      updateFunction(heap().getSlots(id), ["classCtor"], 0, () => true),
    );
    return STATE;
  });
  // ClassParents(s, superclass): the prototype's parent and the constructor's, as a record.
  define("ClassParents", ["state", "n"], "result", (_: unknown, superclass: N) => {
    if (superclass === null) {
      return createRecord([
        ["proto", registers.constants.nullValue],
        ["ctor", toTla(intrinsic("FunctionPrototype"))],
      ]);
    }
    if (!isConstructor(superclass)) return crossing("ThrowTypeError", ["state"], "result", [STATE]);
    const proto = get(superclass, "prototype");
    if (proto === ABRUPT) return ABRUPT;
    if (!(proto instanceof NObj) && proto !== null) {
      return crossing("ThrowTypeError", ["state"], "result", [STATE]);
    }
    return createRecord([
      ["proto", toTla(proto)],
      ["ctor", toTla(superclass)],
    ]);
  });
  define("FunctionNameUnits", ["state", "n"], "raw", (_: unknown, name: N) =>
    stringToUnits(getFunctionName(name)),
  );
  // Alloc(s, o) of a whole record.
  define("Alloc", ["state", "raw"], "record", (_: unknown, record: Value) => ({
    v: heap().getRef(heap().allocRecord(record)),
  }));
  define("ToStr", ["state", "n"], "result", (_: unknown, value: N) =>
    isSimple(value) || value === null || typeof value === "boolean"
      ? String(value)
      : crossing("ToStr", ["state", "n"], "result", [STATE, value]),
  );
  define("CopyDataThen", ["n", "result"], "result", (target: N, result: Result) =>
    result === ABRUPT ? ABRUPT : copyDataProperties(target, result as N),
  );
  // CreateUnmappedArgumentsObject(s, args): its length, the arguments by index, @@iterator, and
  // callee's thrower.
  define("CreateUnmappedArgumentsObject", ["state", "n"], "record", (_: unknown, args: N) => {
    const list = toList(args);
    const id = heap().allocObject(
      intrinsic("ObjectPrototype"),
      "ordinary",
      createRecord([["argumentsData", true]]),
    );
    heap().putOwn(id, "length", dataDesc(list.length, true, false, true));
    list.forEach((value, index) =>
      heap().putOwn(id, String(index), dataDesc(value, true, true, true)),
    );
    heap().putOwn(id, iteratorSymbol, dataDesc(intrinsic("ArrayProto_values"), true, false, true));
    const thrower = intrinsic("ThrowTypeError");
    heap().putOwn(id, "callee", new NDesc(ABSENT, ABSENT, thrower, thrower, false, false));
    return { v: heap().getRef(id) };
  });
  define("MakeMethod", ["state", "n", "n"], "state", (_: unknown, f: N, home: N) => {
    const id = getId(f);
    heap().setSlots(
      id,
      updateFunction(heap().getSlots(id), ["home"], 0, () => toTla(home)),
    );
    return STATE;
  });
  // DefineElementOn(home, r, enumerable): a method's or accessor's property on its home.
  const defineElementOn = (home: N, element: N, isEnumerable: boolean): Result => {
    const record = toTla(element);
    const key = fromTla(getFieldOf(record, "key"));
    if (getType(key) === "private") return element;
    const kind = getField(record, "kind");
    const descriptor =
      kind === "method"
        ? dataDesc(fromTla(getFieldOf(record, "value")), true, isEnumerable, true)
        : kind === "getter"
          ? new NDesc(
              ABSENT,
              ABSENT,
              fromTla(getFieldOf(record, "get")),
              ABSENT,
              isEnumerable,
              true,
            )
          : new NDesc(
              ABSENT,
              ABSENT,
              ABSENT,
              fromTla(getFieldOf(record, "set")),
              isEnumerable,
              true,
            );
    return definePropertyOrThrow(home, key, descriptor) === ABRUPT ? ABRUPT : element;
  };
  define(
    "DefineElementOn",
    ["n", "result", "raw"],
    "result",
    (home: N, result: Result, isEnumerable: Value) =>
      result === ABRUPT ? ABRUPT : defineElementOn(home, result as N, isEnumerable === true),
  );
  define(
    "DefineElementsOn",
    ["state", "n", "raw"],
    "result",
    (_: unknown, home: N, elements: Value) => {
      for (const element of getList(elements)) {
        if (defineElementOn(home, fromTla(element), false) === ABRUPT) return ABRUPT;
      }
      return EMPTY;
    },
  );
  define(
    "CreateMethodProperty",
    ["state", "n", "n", "n"],
    "result",
    (_: unknown, target: N, key: N, value: N) =>
      definePropertyOrThrow(target, key, dataDesc(value, true, false, true)),
  );
  // MakeConstructor(s, f, writable, prototype).
  define(
    "MakeConstructor",
    ["state", "n", "raw", "n"],
    "state",
    (_: unknown, f: N, writable: Value, prototype: N) => {
      const id = getId(f);
      heap().setSlots(
        id,
        updateFunction(heap().getSlots(id), ["constructor"], 0, () => true),
      );
      let made = prototype;
      if (prototype === EMPTY) {
        const object = heap().allocObject(
          intrinsic("ObjectPrototype"),
          "ordinary",
          registers.constants.makeNone([true]),
        );
        heap().putOwn(object, "constructor", dataDesc(f, writable === true, false, true));
        made = heap().getRef(object);
      }
      heap().putOwn(id, "prototype", dataDesc(made, writable === true, false, false));
      return STATE;
    },
  );
  define(
    "AddPrivateMethods",
    ["state", "n", "raw"],
    "result",
    (_: unknown, target: N, methods: Value) =>
      getList(methods).length === 0
        ? EMPTY
        : crossing("AddPrivateMethods", ["state", "n", "raw"], "result", [STATE, target, methods]),
  );
  define(
    "StaticElementsEvaluation",
    ["state", "n", "raw"],
    "result",
    (_: unknown, f: N, elements: Value) =>
      getList(elements).length === 0
        ? EMPTY
        : crossing("StaticElementsEvaluation", ["state", "n", "raw"], "result", [
            STATE,
            f,
            elements,
          ]),
  );
  define(
    "NewPrivateEnvironment",
    ["state", "raw", "raw"],
    "record",
    (_: unknown, outer: Value, names: Value) => {
      if (getList(names).length > 0) {
        return crossing("NewPrivateEnvironment", ["state", "raw", "raw"], "record", [
          STATE,
          outer,
          names,
        ]);
      }
      heap().setField("privateCount", heap().getField("privateCount"));
      return {
        env: createRecord([
          ["outer", outer],
          ["names", registers.constants.emptyTuple],
        ]),
      };
    },
  );
  define("NewDeclarativeEnvironment", ["state", "raw"], "record", (_: unknown, outer: Value) => ({
    e: new Raw(allocDeclarative(getNumber(outer))),
  }));
  define(
    "CreateImmutableBinding",
    ["state", "raw", "units", "raw"],
    "result",
    (_: unknown, env: Value, name: string, strict: Value) => {
      const id = getNumber(env);
      if (!isDeclarative(id)) {
        return crossing("CreateImmutableBinding", ["state", "raw", "raw", "raw"], "result", [
          STATE,
          env,
          stringToUnits(name),
          strict,
        ]);
      }
      heap().setBinding(id, name, new NBinding(undefined, false, false, strict === true, false));
      return EMPTY;
    },
  );
  define(
    "InitializeBinding",
    ["state", "raw", "units", "n"],
    "result",
    (_: unknown, env: Value, name: string, value: N) =>
      initializeBinding(getNumber(env), name, value)
        ? EMPTY
        : crossing("InitializeBinding", ["state", "raw", "raw", "n"], "result", [
            STATE,
            env,
            stringToUnits(name),
            value,
          ]),
  );
  // O(s, v) and SetO(s, v, o) of a whole record.
  define("O", ["state", "n"], "raw", (_: unknown, value: N) =>
    heap().getObjectRecord(getId(value)),
  );
  define("SetO", ["state", "n", "raw"], "state", (_: unknown, value: N, record: Value) => {
    heap().setObjectRecord(getId(value), record);
    return STATE;
  });
  // GiveFunctionPrototype(s, type, f) of a strict function: MakeConstructor's prototype object.
  define(
    "GiveFunctionPrototype",
    ["state", "raw", "n"],
    "state",
    (_: unknown, type: Value, f: N) => {
      const id = getId(f);
      const slots = heap().getSlots(id);
      if (type !== "FunctionDeclaration" && type !== "FunctionExpression") {
        if (
          type === "GeneratorDeclaration" ||
          type === "GeneratorExpression" ||
          type === "GeneratorMethod"
        ) {
          return crossing("GiveFunctionPrototype", ["state", "raw", "n"], "state", [
            STATE,
            type,
            f,
          ]);
        }
        if (typeof type === "string" && type.startsWith("AsyncGenerator")) {
          return crossing("GiveFunctionPrototype", ["state", "raw", "n"], "state", [
            STATE,
            type,
            f,
          ]);
        }
        return STATE;
      }
      if (getField(slots, "strict") !== true) {
        return crossing("GiveFunctionPrototype", ["state", "raw", "n"], "state", [STATE, type, f]);
      }
      heap().setSlots(
        id,
        updateFunction(slots, ["constructor"], 0, () => true),
      );
      const prototype = heap().allocObject(
        heap().getRef(getNumber(lookup(heap().getField("realm"), "ObjectPrototype"))),
        "ordinary",
        registers.constants.makeNone([true]),
      );
      heap().putOwn(prototype, "constructor", dataDesc(f, true, false, true));
      heap().putOwn(id, "prototype", dataDesc(heap().getRef(prototype), true, false, false));
      return STATE;
    },
  );

  // Calls.
  define(
    "CallNamedAt",
    ["raw", "n", "n", "result", "raw"],
    "result",
    (site: Value, f: N, thisValue: N, result: Result, text: Value) => {
      if (result === ABRUPT) return ABRUPT;
      if (!isCallable(f)) {
        return crossing("CallNamedAt", ["raw", "n", "n", "result", "raw"], "result", [
          site,
          f,
          thisValue,
          result,
          text,
        ]);
      }
      return callObjectAt(f as NObj, thisValue, result as N, site);
    },
  );
  define(
    "CallArgumentsAt",
    ["raw", "n", "n", "result"],
    "result",
    (site: Value, f: N, thisValue: N, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      if (!isCallable(f)) {
        return crossing("CallArgumentsAt", ["raw", "n", "n", "result"], "result", [
          site,
          f,
          thisValue,
          result,
        ]);
      }
      return callObjectAt(f as NObj, thisValue, result as N, site);
    },
  );
  // Call(s, f, this, args) of a function or builtin, as CallObject's site of none.
  define("Call", ["state", "n", "n", "n"], "result", (_: unknown, f: N, thisValue: N, args: N) => {
    const objectClass = isCallable(f) ? heap().getClass((f as NObj).id) : "";
    return objectClass === "function" || objectClass === "builtin"
      ? callObjectAt(f as NObj, thisValue, args, emptyTuple())
      : crossing("Call", ["state", "n", "n", "n"], "result", [STATE, f, thisValue, args]);
  });

  // CreatePerIterationEnvironment(s, ctx, lets): a copy of the loop's let bindings in a new
  // environment, the rest in JS.tla from a binding that isn't initialized.
  const createPerIteration = (ctx: N, lets: Value): Result => {
    const names = getList(lets);
    if (names.length === 0) return ctx;
    const context = ctx as NCtx;
    const last = context.lex;
    if (!isDeclarative(last)) {
      return crossing("CreatePerIterationEnvironment", ["state", "n", "raw"], "result", [
        STATE,
        ctx,
        lets,
      ]);
    }
    const environment = allocDeclarative(heap().getOuter(last));
    for (let index = 0; index < names.length; index++) {
      const name = unitsToString(names[index]);
      const found = heap().getBinding(last, name);
      if (found === undefined || !found.init) {
        return crossing("CopyPerIterationBindings", ["state", "n", "raw", "raw", "raw"], "result", [
          STATE,
          ctx,
          last,
          environment,
          createTuple(names.slice(index)),
        ]);
      }
      heap().setBinding(environment, name, new NBinding(found.value, true, true, false, false));
    }
    return new NCtx(environment, context.var, context.priv, context.fn, context.gen);
  };
  define(
    "CreatePerIterationEnvironment",
    ["state", "n", "raw"],
    "result",
    (_: unknown, ctx: N, lets: Value) => createPerIteration(ctx, lets),
  );
  // InstantiateDeclarations(s, ctx, env, entries, i): each entry's function, bound by its mode.
  define(
    "InstantiateDeclarations",
    ["state", "n", "raw", "raw", "raw"],
    "state",
    (_: unknown, ctx: N, env: Value, entries: Value, start: Value) => {
      const list = getList(entries);
      for (let index = getNumber(start); index <= list.length; index++) {
        const entry = list[index - 1];
        const made = runInstantiate(natives, ctx, getNumber(getField(entry, "code")));
        const value = made === ABRUPT ? heap().completion.value : (made as N);
        const mode = getField(entry, "mode");
        if (mode === "local") {
          localInitialize(getNumber(getField(entry, "slot")), value);
          continue;
        }
        const units = getFieldOf(entry, "name");
        const name = unitsToString(units);
        const id = getNumber(env);
        if (mode !== "mutable") {
          if (!initializeBinding(id, name, value)) {
            crossing("InitializeBinding", ["state", "raw", "raw", "n"], "result", [
              STATE,
              env,
              units,
              value,
            ]);
          }
          continue;
        }
        const found = isDeclarative(id) ? heap().getBinding(id, name) : undefined;
        if (found?.init === true && found.mutable) {
          heap().setBinding(
            id,
            name,
            new NBinding(value, true, true, found.strict, found.deletable),
          );
        } else {
          crossing("SetMutableBinding", ["state", "raw", "raw", "n", "raw"], "result", [
            STATE,
            env,
            units,
            value,
            false,
          ]);
        }
      }
      return STATE;
    },
  );
  // The binary operators of numbers, and + of strings and other primitives, as JS evaluates them.
  const applyBinary = (left: N, op: Value, right: N): N | typeof NONE => {
    if (typeof left === "number" && typeof right === "number") {
      switch (op) {
        case "+":
          return left + right;
        case "-":
          return left - right;
        case "*":
          return left * right;
        case "/":
          return left / right;
        case "%":
          return left % right;
        case "<<":
          return left << right;
        case ">>":
          return left >> right;
        case ">>>":
          return left >>> right;
        case "&":
          return left & right;
        case "^":
          return left ^ right;
        case "|":
          return left | right;
        default:
          return NONE;
      }
    }
    if (
      op === "+" &&
      (typeof left === "string" || typeof right === "string") &&
      isPrimitive(left) &&
      isPrimitive(right)
    ) {
      return String(left) + String(right);
    }
    return NONE;
  };
  define(
    "BinaryRightThen",
    ["n", "raw", "result"],
    "result",
    (left: N, op: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      const value = applyBinary(left, op, result as N);
      return value === NONE
        ? crossing("BinaryRightThen", ["n", "raw", "result"], "result", [left, op, result])
        : value;
    },
  );
  define("UnaryThen", ["raw", "result"], "result", (op: Value, result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    const value = result as N;
    if (op === "!") return !toBoolean(value);
    if (op === "void") return undefined;
    if (typeof value === "number") {
      if (op === "-") return -value;
      if (op === "+") return value;
      if (op === "~") return ~value;
    }
    return crossing("UnaryThen", ["raw", "result"], "result", [op, result]);
  });
  // TypeOf(s, v) of a native value, or undefined for another.
  const typeOf = (value: N): string | undefined => {
    if (value === null) return "object";
    if (value instanceof NObj) {
      if (value.id === isHtmlDdaId) return "undefined";
      return isCallable(value) ? "function" : "object";
    }
    if (value instanceof NSym) return "symbol";
    return isPrimitive(value) ? getType(value) : undefined;
  };
  define("TypeofThen", ["result"], "result", (result: Result) => {
    if (result === ABRUPT) return ABRUPT;
    const reference = result as N;
    if (reference instanceof NRef && reference.base === UNRESOLVABLE) return "undefined";
    const value = getValue(reference);
    if (value === ABRUPT) return ABRUPT;
    return typeOf(value as N) ?? crossing("TypeofThen", ["result"], "result", [value]);
  });
  // GetIteratorNamed(s, v, text) of an object whose @@iterator the native path calls.
  const getIteratorNamed = (value: N, text: Value): Result => {
    if (!(value instanceof NObj)) {
      return crossing("GetIteratorNamed", ["state", "n", "raw"], "result", [STATE, value, text]);
    }
    const method = getV(value, iteratorSymbol, value);
    if (method === ABRUPT) return ABRUPT;
    if (!isCallable(method as N)) {
      return crossing("GetIteratorNamed", ["state", "n", "raw"], "result", [STATE, value, text]);
    }
    const iterator = callFunction(method as N, value, []);
    if (iterator === ABRUPT) return ABRUPT;
    if (!(iterator instanceof NObj))
      throw new TlaStepEngineFallback("an iterator that isn't an object");
    const next = get(iterator, "next");
    if (next === ABRUPT) return ABRUPT;
    return createRecord([
      ["kind", "js"],
      ["iterator", toTla(iterator)],
      ["next", toTla(next as N)],
      ["done", false],
    ]);
  };
  define("GetIteratorNamed", ["state", "n", "raw"], "result", (_: unknown, value: N, text: Value) =>
    getIteratorNamed(value, text),
  );
  const iteratorSymbol = fromTla(
    getGlobalValue(program, {
      kind: "Identifier",
      name: "SymIterator@ESRuntime",
      location: { line: 0, column: 0 },
    }),
  ) as NSym;
  const speciesSymbol = fromTla(
    getGlobalValue(program, {
      kind: "Identifier",
      name: "SymSpecies@ESRuntime",
      location: { line: 0, column: 0 },
    }),
  ) as NSym;

  // Loops.
  const iterate = (ctx: N, value: N) =>
    abrupt(new NCompletion("iterate", value, registers.constants.empty, ctx));
  define(
    "ForIncrementThen",
    ["n", "raw", "n", "result"],
    "result",
    (ctx: N, _: Value, value: N, result: Result) =>
      result === ABRUPT ? ABRUPT : iterate(ctx, value),
  );
  define("ResultThen", ["n", "result"], "result", (value: N, result: Result) =>
    result === ABRUPT ? ABRUPT : value,
  );
  define("IteratorComplete", ["state", "n"], "result", (_: unknown, target: N) => {
    const done = get(target, "done");
    return done === ABRUPT ? ABRUPT : new Raw(toBoolean(done as N));
  });
  define(
    "ForInOfStatementThen",
    ["n", "raw", "n", "n", "result"],
    "result",
    (ctx: N, loop: Value, it: N, value: N, result: Result) => {
      const completion =
        result === ABRUPT
          ? heap().completion
          : new NCompletion("normal", result as N, registers.constants.empty);
      if (loopContinues(completion, getFieldOf(loop, "labels"))) {
        return iterate(ctx, completion.value === EMPTY ? value : completion.value);
      }
      abrupt(
        completion.value === EMPTY
          ? new NCompletion(completion.type, value, completion.target)
          : completion,
      );
      if (getField(loop, "iterationKind") === "enumerate") return ABRUPT;
      return crossing("ForInOfClose", ["raw", "n", "result"], "result", [loop, it, ABRUPT]);
    },
  );
  define(
    "ForDeclarationThen",
    ["n", "raw", "result"],
    "result",
    (ctx: N, loop: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      const lets = getFieldOf(loop, "lets");
      if (getList(lets).length === 0) return runLoop(natives, ctx, loop, undefined);
      const context = createPerIteration(ctx, lets);
      return context === ABRUPT ? ABRUPT : runLoop(natives, context as N, loop, undefined);
    },
  );
  define(
    "ForInOfHeadThen",
    ["n", "raw", "result"],
    "result",
    (ctx: N, loop: Value, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      const text = getField(loop, "text");
      if (
        getField(loop, "iterationKind") !== "iterate" ||
        text === undefined ||
        isEmptyModel(text)
      ) {
        return crossing("ForInOfHeadThen", ["n", "raw", "result"], "result", [ctx, loop, result]);
      }
      const it = getIteratorNamed(result as N, text);
      if (it === ABRUPT) return ABRUPT;
      return runLoop(
        natives,
        ctx,
        updateFunction(loop, ["it"], 0, () => toTla(it as N)),
        undefined,
      );
    },
  );

  // CallObjectAt(s, f, this, args, site) of a function or builtin: PushFrame, the call in its
  // realm, and InCallerRealm.
  const callObjectAt = (f: NObj, thisValue: N, args: N, site: Value): Result => {
    const objectClass = heap().getClass(f.id);
    if (objectClass !== "function" && objectClass !== "builtin") {
      return crossing("CallObjectAt", ["state", "n", "n", "n", "raw"], "result", [
        STATE,
        f,
        thisValue,
        args,
        site,
      ]);
    }
    const callers = heap().getCallers();
    heap().setCallers(new NFrame(f, args, thisValue, site, callers));
    return inFunctionRealm(f, callers, () =>
      objectClass === "builtin"
        ? callBuiltin(f, getFieldOf(heap().getSlots(f.id), "id"), thisValue, args, undefined)
        : ordinaryCall(f, thisValue, args),
    );
  };
  const enterRealm = (id: Value) => {
    if (id === heap().getField("realmId")) return;
    const realms = heap().getField("realms");
    const realm =
      typeof realms === "object" && realms.kind === "Function" && typeof id === "number"
        ? realms.range[id - 1]
        : undefined;
    if (realm === undefined) throw new TlaStepEngineFallback("a realm beyond the state's");
    heap().setField("realmId", id);
    heap().setField("realm", getFieldOf(realm, "intrinsics"));
    heap().setField("globalEnv", getFieldOf(realm, "globalEnv"));
  };
  const inFunctionRealm = (f: NObj, callers: NFrame | Value, call: () => Result) => {
    const realmId = heap().getField("realmId");
    enterRealm(getFieldOf(heap().getSlots(f.id), "realm"));
    const result = call();
    enterRealm(realmId);
    heap().setCallers(callers);
    return result;
  };
  const callBuiltinKey =
    program.context.environment.substitutions.get("CallBuiltin@ESRuntime") ??
    "CallBuiltin@ESRuntime";
  const isModelCallBuiltin = callBuiltinKey.startsWith("ModelCallBuiltin@");
  // ModelCallBuiltin's write of a mutator's call on an object from before the step, then the
  // builtin in JS.tla.
  const callBuiltin = (f: NObj, id: Value, thisValue: N, args: N, newTarget: N): Result => {
    const reps: Rep[] = ["state", "n", "raw", "n", "n", "n"];
    const values = [STATE, f, id, thisValue, args, newTarget];
    if (!isModelCallBuiltin) return cross(program, callBuiltinKey, reps, "result", values);
    const pair = getList(id);
    const method = pair[1] as string;
    if (pair[0] === "RegExp" && method.startsWith("legacy")) {
      return cross(program, callBuiltinKey, reps, "result", values);
    }
    if (
      MUTATORS.get(pair[0] as string)?.has(method) === true &&
      thisValue instanceof NObj &&
      thisValue.id <= heap().objectMark
    ) {
      heap().isWritten = true;
    }
    const native = runBuiltin(pair[0] as string, method, thisValue, toList(args), newTarget);
    if (native !== NONE) return native;
    const operator = LOCALE_METHODS.has(method)
      ? undefined
      : builtinOperators.get(pair[0] as string);
    if (operator === undefined) {
      return cross(program, "ProgramCallBuiltin@ProgramCode", reps, "result", values);
    }
    return cross(program, operator, reps, "result", [STATE, f, method, thisValue, args, newTarget]);
  };
  // StringMethod, NumberBuiltin, NumberGlobalBuiltin and MathBuiltin where their receiver and
  // arguments are numbers, strings and undefined, whose conversions JavaScript makes as JS.tla
  // does, and their results are exact: JavaScript's own methods, of the same definitions. Else NONE.
  const runPrimitiveMethod = (
    builtin: string,
    method: string,
    thisValue: N,
    args: N[],
  ): Result | typeof NONE => {
    if (!args.every(isSimple)) return NONE;
    const first = args.length > 0 ? args[0] : undefined;
    const second = args.length > 1 ? args[1] : undefined;
    const isIndex = (value: N) => value === undefined || typeof value === "number";
    if (builtin === "String" && typeof thisValue === "string") {
      switch (method) {
        case "at":
        case "charAt":
        case "charCodeAt":
        case "codePointAt":
          return isIndex(first) ? thisValue[method](first as number) : NONE;
        case "includes":
        case "startsWith":
        case "endsWith":
        case "indexOf":
          return typeof first === "string" && isIndex(second)
            ? thisValue[method](first, second as number)
            : NONE;
        case "slice":
        case "substring":
          return isIndex(first) && isIndex(second)
            ? thisValue[method](first as number, second as number)
            : NONE;
        case "padStart":
        case "padEnd":
          return isIndex(first) &&
            (second === undefined || typeof second === "string") &&
            (first === undefined || first <= PAD_MOST)
            ? thisValue[method](first as number, second)
            : NONE;
        case "concat":
          return args.every((arg) => typeof arg === "string") ? thisValue.concat(...args) : NONE;
        case "toLowerCase":
        case "toUpperCase":
        case "trim":
        case "trimStart":
        case "trimEnd":
          return ASCII.test(thisValue) ? thisValue[method]() : NONE;
        default:
          return NONE;
      }
    }
    if (builtin === "Number" && method === "toString" && typeof thisValue === "number") {
      if (!isIndex(first)) return NONE;
      const radix = first === undefined ? 10 : Math.trunc(first) || 0;
      if (radix < 2 || radix > 36) return NONE;
      return radix === 10 || Number.isSafeInteger(thisValue)
        ? thisValue.toString(radix)
        : unitsToString(
            callTla(program, "NumToStringRadix@ESNumber", [
              getFieldOf(numberToTla(thisValue), "value"),
              radix,
            ]),
          );
    }
    if (builtin === "Number" && NUMBER_TESTS.has(method)) {
      return typeof first === "number" && Number[method as "isFinite"](first);
    }
    if (builtin === "NumberGlobal" && (method === "isNaN" || method === "isFinite")) {
      return typeof first === "string" ? NONE : globalThis[method](first as number);
    }
    if (builtin === "Math" && MATH_EXACT.has(method)) {
      return typeof first === "number" ? Math[method as "floor"](first) : NONE;
    }
    if (builtin === "Math" && (method === "max" || method === "min")) {
      return args.every((arg) => typeof arg === "number")
        ? Math[method](...(args as number[]))
        : NONE;
    }
    return NONE;
  };
  // Object.setPrototypeOf(o, proto) and SetPrototypeOf(s, v, proto) of an object that isn't a
  // proxy, or NONE where it throws.
  const setPrototypeOf = (target: N, proto: N): Result | typeof NONE => {
    if (!(proto instanceof NObj) && proto !== null) return NONE;
    if (isWrapped(target)) return target;
    if (!(target instanceof NObj) || heap().getClass(target.id) === "proxy") return NONE;
    if (heap().getProto(target.id) === proto) return target;
    if (!heap().isExtensible(target.id) || heap().getClass(target.id) === "immutableProto") {
      return NONE;
    }
    for (let current: N = proto; current instanceof NObj; current = heap().getProto(current.id)) {
      if (current === target) return NONE;
      if (heap().getClass(current.id) === "proxy") break;
    }
    heap().setProto(target.id, proto);
    return target;
  };
  // Object.getOwnPropertyDescriptor(o, k) of an ordinary object: FromPropertyDescriptor's object
  // of the own property's fields.
  const getOwnPropertyDescriptor = (target: N, name: N): Result | typeof NONE => {
    const key = toKey(name);
    if (!(target instanceof NObj) || key === undefined) return NONE;
    const objectClass = heap().getClass(target.id);
    if (OWN_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
    const descriptor = heap().getOwn(target.id, key);
    if (descriptor === undefined) return undefined;
    const id = heap().allocObject(
      intrinsic("ObjectPrototype"),
      "ordinary",
      registers.constants.makeNone([true]),
    );
    const fields: [string, N][] = [
      ["value", descriptor.value],
      ["writable", descriptor.writable],
      ["get", descriptor.get],
      ["set", descriptor.set],
      ["enumerable", descriptor.enumerable],
      ["configurable", descriptor.configurable],
    ];
    for (const [field, value] of fields) {
      if (value !== ABSENT) heap().putOwn(id, field, dataDesc(value, true, true, true));
    }
    return heap().getRef(id);
  };
  // ToPropertyDescriptor(s, v) of an object whose chain holds the fields as data properties, so
  // reading them runs no code, or undefined.
  const readDescriptor = (target: N): NDesc | undefined => {
    if (!(target instanceof NObj)) return undefined;
    const read = (field: string): N | undefined | typeof NONE => {
      for (
        let current: N = target;
        current instanceof NObj;
        current = heap().getProto(current.id)
      ) {
        const objectClass = heap().getClass(current.id);
        if (GET_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
        const own = heap().getOwn(current.id, field);
        if (own !== undefined) return isData(own) ? own.value : NONE;
      }
      return ABSENT;
    };
    const values = DESCRIPTOR_FIELDS.map(read);
    if (values.includes(NONE)) return undefined;
    const [enumerable, configurable, value, writable, getter, setter] = values as N[];
    const flag = (field: N) => (field === ABSENT ? ABSENT : toBoolean(field));
    const isMethod = (field: N) => field === ABSENT || field === undefined || isCallable(field);
    if (!isMethod(getter) || !isMethod(setter)) return undefined;
    if ((getter !== ABSENT || setter !== ABSENT) && (value !== ABSENT || writable !== ABSENT)) {
      return undefined;
    }
    return new NDesc(value, flag(writable), getter, setter, flag(enumerable), flag(configurable));
  };
  // Object.defineProperty(o, k, attributes) of an attributes object readDescriptor reads.
  const defineProperty = (target: N, name: N, attributes: N): Result | typeof NONE => {
    const key = toKey(name);
    const descriptor = readDescriptor(attributes);
    if (!(target instanceof NObj) || key === undefined || descriptor === undefined) return NONE;
    const defined = defineOwnProperty(target, key, descriptor);
    if (defined === ABRUPT) return ABRUPT;
    return defined === false
      ? crossing("DefineFailure", ["state", "n", "n"], "result", [STATE, target, key])
      : target;
  };
  // The constructors of keyed collections without an iterable, OrdinaryCreateFromConstructor's
  // object of their class with no entries, and BigInt of an integral number. Else NONE.
  const construct = (builtin: string, args: N[], newTarget: N): Result | typeof NONE => {
    const first = args.length > 0 ? args[0] : undefined;
    if (builtin === "BigInt") {
      return newTarget === undefined &&
        args.every((arg) => isPlain(arg)) &&
        typeof first === "number" &&
        Number.isInteger(first)
        ? callTla(program, "BigInt@ESRuntime", [
            callTla(program, "IntegralNumberToBigInt@ESRuntime", [
              getFieldOf(numberToTla(first), "value"),
            ]),
          ])
        : NONE;
    }
    const collection = COLLECTIONS.get(builtin);
    if (collection === undefined || !(newTarget instanceof NObj)) return NONE;
    if (first !== undefined && first !== null) return NONE;
    const objectClass = heap().getClass(newTarget.id);
    const prototype =
      CALLABLE.has(objectClass) && objectClass !== "proxy"
        ? heap().getOwn(newTarget.id, "prototype")
        : undefined;
    if (prototype === undefined || !isData(prototype) || !(prototype.value instanceof NObj)) {
      return NONE;
    }
    const data = builtin === "WeakSet" ? createSet([]) : emptyTuple();
    return heap().getRef(
      heap().allocObject(prototype.value, collection[0], createRecord([[collection[1], data]])),
    );
  };
  // Symbol.for(key): the registry's symbol of the key, or a new one the registry then holds.
  const symbolFor = (key: string): Result => {
    const description = toTla(key);
    const registry = heap().getField("symbolRegistry");
    const found = getList(registry).find((entry) =>
      valuesEqual(getFieldOf(entry, "key"), description),
    );
    if (found !== undefined) return fromTla(getFieldOf(found, "symbol"));
    const syms = getList(heap().getField("syms"));
    const symbol = heap().getSymbol(syms.length + 1);
    heap().setField("syms", createTuple([...syms, description]));
    heap().setField(
      "symbolRegistry",
      createTuple([
        ...getList(registry),
        createRecord([
          ["key", description],
          ["symbol", toTla(symbol)],
        ]),
      ]),
    );
    return symbol;
  };
  // Set.prototype.add(value) of a set and a plain value: SameValueZero's search of setData, and
  // the canonical key appended where it's missing.
  const addToSet = (target: N, value: N): Result | typeof NONE => {
    if (!(target instanceof NObj) || !isPlain(value) || heap().getClass(target.id) !== "set") {
      return NONE;
    }
    const slots = heap().getSlots(target.id);
    const list = getList(getFieldOf(slots, "setData"));
    let isFound = false;
    for (const element of list) {
      if (isEmptyModel(element)) continue;
      const native = fromTla(element);
      if (!isPlain(native)) return NONE;
      isFound ||= native === value || (Number.isNaN(native) && Number.isNaN(value));
    }
    if (isFound) return target;
    const key = Object.is(value, -0) ? 0 : value;
    heap().setSlots(
      target.id,
      updateFunction(slots, ["setData"], 0, () => createTuple([...list, toTla(key)])),
    );
    return target;
  };
  // The builtins a step calls most, natively where their arguments are the common ones, or NONE.
  const runBuiltin = (
    builtin: string,
    method: string,
    thisValue: N,
    args: N[],
    newTarget: N,
  ): Result | typeof NONE => {
    const first = args.length > 0 ? args[0] : undefined;
    const second = args.length > 1 ? args[1] : undefined;
    if (method === "constructor") return construct(builtin, args, newTarget);
    if (builtin === "Symbol" && method === "for" && typeof first === "string") {
      return symbolFor(first);
    }
    if (builtin === "Set" && method === "add") return addToSet(thisValue, first);
    const primitive = runPrimitiveMethod(builtin, method, thisValue, args);
    if (primitive !== NONE) return primitive;
    if (builtin === "Object") {
      if (
        method === "getPrototypeOf" &&
        first instanceof NObj &&
        heap().getClass(first.id) !== "proxy"
      ) {
        return heap().getProto(first.id);
      }
      if (
        method === "create" &&
        (first instanceof NObj || first === null) &&
        second === undefined
      ) {
        return heap().getRef(
          heap().allocObject(first, "ordinary", registers.constants.makeNone([true])),
        );
      }
      if (method === "assign" && first instanceof NObj) return assignSources(first, args.slice(1));
      if (method === "is" && isPlain(first) && isPlain(second)) return Object.is(first, second);
      if (method === "setPrototypeOf") return setPrototypeOf(first, second);
      if (method === "getOwnPropertyDescriptor") return getOwnPropertyDescriptor(first, second);
      if (method === "defineProperty") return defineProperty(first, second, args[2]);
      if (method === "hasOwn" && first instanceof NObj && isKey(second)) {
        const objectClass = heap().getClass(first.id);
        if (OWN_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
        return heap().getOwn(first.id, second) !== undefined;
      }
      return NONE;
    }
    if (builtin === "Array" && (method === "every" || method === "some" || method === "forEach")) {
      return visitArray(method, thisValue, first, second);
    }
    if (builtin === "Array" && method === "values" && thisValue instanceof NObj) {
      return heap().getRef(
        heap().allocObject(
          intrinsic("ArrayIteratorPrototype"),
          "arrayIterator",
          registers.constants.makeArrayIterator([
            toTla(thisValue),
            getFieldOf(numberToTla(0), "value"),
            "value",
            "suspended",
          ]),
        ),
      );
    }
    if (builtin === "ArrayIterator" && method === "next") return arrayIteratorNext(thisValue);
    if (builtin === "Array" && method === "map") return mapArray(thisValue, first, second);
    if (builtin === "Array" && method === "slice") return sliceArray(thisValue, first, second);
    if (builtin === "Reflect" && method === "ownKeys" && first instanceof NObj) {
      const objectClass = heap().getClass(first.id);
      if (
        GET_EXOTIC.has(objectClass) ||
        objectClass === "error" ||
        getFieldOfProps(first.id) === undefined
      ) {
        return NONE;
      }
      const keys = heap().getKeys(first.id);
      const ordered = [
        ...keys.filter((key) => typeof key === "string"),
        ...keys.filter((key) => key instanceof NSym),
      ];
      const realm = heap().getField("realm");
      const id = heap().allocObject(
        heap().getRef(getNumber(lookup(realm, "ArrayPrototype"))),
        "array",
        registers.constants.makeNone([true]),
      );
      heap().putOwn(id, "length", dataDesc(0, true, false, false));
      ordered.forEach((key, index) =>
        heap().putOwn(id, String(index), dataDesc(key, true, true, true)),
      );
      heap().putOwn(id, "length", dataDesc(ordered.length, true, false, false));
      return heap().getRef(id);
    }
    if (builtin !== "WeakMap" && builtin !== "WeakSet") return NONE;
    if (!(thisValue instanceof NObj) || !(first instanceof NObj)) return NONE;
    const isMap = builtin === "WeakMap";
    if (heap().getClass(thisValue.id) !== (isMap ? "weakMap" : "weakSet")) return NONE;
    const slots = heap().getSlots(thisValue.id);
    const field = isMap ? "weakMapData" : "weakSetData";
    const data = getFieldOf(slots, field);
    const key = toTla(first);
    if (isMap) {
      const found = lookup(data, key);
      if (method === "get") return found === undefined ? undefined : fromTla(found);
      if (method === "has") return found !== undefined;
      if (method !== "set") return NONE;
      const value = toTla(second);
      const written =
        found === undefined
          ? combineFunctions(createFunction([[key, value]]), data as FunctionValue)
          : updateFunction(data, [key], 0, () => value);
      heap().setSlots(
        thisValue.id,
        updateFunction(slots, [field], 0, () => written),
      );
      return thisValue;
    }
    if (typeof data !== "object" || data.kind !== "Set") return NONE;
    const isMember = data.elements.some((element) => valuesEqual(element, key));
    if (method === "has") return isMember;
    if (method !== "add") return NONE;
    const written = isMember ? data : createSet([...data.elements, key]);
    heap().setSlots(
      thisValue.id,
      updateFunction(slots, [field], 0, () => written),
    );
    return thisValue;
  };
  // OrdinarySetWithOwnDescriptor(s, v, k, value, receiver, own), up the prototype chain.
  const setWithOwn = (
    start: NObj,
    key: NKey,
    value: N,
    receiver: N,
    startOwn: NDesc | undefined,
  ): Result => {
    let current = start;
    let own = startOwn;
    for (;;) {
      if (own === undefined) {
        const proto = heap().getProto(current.id);
        if (!(proto instanceof NObj)) {
          own = dataDesc(undefined, true, true, true);
          continue;
        }
        if (GET_EXOTIC.has(heap().getClass(proto.id))) {
          return crossing("SetV", ["state", "n", "n", "n", "n"], "result", [
            STATE,
            proto,
            key,
            value,
            receiver,
          ]);
        }
        current = proto;
        own = heap().getOwn(proto.id, key);
        continue;
      }
      if (isData(own)) {
        if (own.writable !== true) return false;
        if (!(receiver instanceof NObj)) return false;
        if (OWN_EXOTIC.has(heap().getClass(receiver.id))) break;
        const existing = heap().getOwn(receiver.id, key);
        if (existing === undefined)
          return defineOwnProperty(receiver, key, dataDesc(value, true, true, true));
        if (existing.get !== ABSENT || existing.set !== ABSENT || existing.writable !== true)
          return false;
        return defineOwnProperty(
          receiver,
          key,
          new NDesc(value, ABSENT, ABSENT, ABSENT, ABSENT, ABSENT),
        );
      }
      break;
    }
    return crossing("OrdinarySetWithOwnDescriptor", ["state", "n", "n", "n", "n", "n"], "result", [
      STATE,
      current,
      key,
      value,
      receiver,
      own,
    ]);
  };
  // SetV(s, v, k, value, receiver) of an ordinary object.
  const setV = (target: NObj, key: NKey, value: N, receiver: N): Result =>
    GET_EXOTIC.has(heap().getClass(target.id))
      ? crossing("SetV", ["state", "n", "n", "n", "n"], "result", [
          STATE,
          target,
          key,
          value,
          receiver,
        ])
      : setWithOwn(target, key, value, receiver, heap().getOwn(target.id, key));
  // AssignSources(s, to, sources) of ordinary sources of named keys.
  const assignSources = (to: NObj, sources: N[]): Result => {
    for (let index = 0; index < sources.length; index++) {
      const from = sources[index];
      if (from === undefined || from === null) continue;
      const objectClass = from instanceof NObj ? heap().getClass(from.id) : "";
      const props = from instanceof NObj ? getFieldOfProps(from.id) : undefined;
      if (
        !(from instanceof NObj) ||
        GET_EXOTIC.has(objectClass) ||
        objectClass === "error" ||
        props === undefined
      ) {
        return crossing("AssignSources", ["state", "n", "n"], "result", [
          STATE,
          to,
          sources.slice(index),
        ]);
      }
      const keys = heap().getKeys(from.id);
      const ordered = [
        ...keys.filter((key) => typeof key === "string"),
        ...keys.filter((key) => key instanceof NSym),
      ];
      for (const key of ordered) {
        const descriptor = heap().getOwn(from.id, key);
        if (descriptor === undefined || descriptor.enumerable !== true) continue;
        const value = isData(descriptor) ? descriptor.value : getV(from, key, from);
        if (value === ABRUPT) return ABRUPT;
        const written = setV(to, key, value as N, to);
        if (written === ABRUPT) return ABRUPT;
        if (written === false)
          return crossing("SetFailure", ["state", "n", "n"], "result", [STATE, to, key]);
      }
    }
    return to;
  };
  // CopyDataProperties(s, target, source, <<>>) of a source of named keys whose class is ordinary:
  // each enumerable own key's value, in OwnPropertyKeys' order, made a property of the target.
  const copyDataProperties = (target: N, source: N): Result => {
    if (source === undefined || source === null) return target;
    const objectClass = source instanceof NObj ? heap().getClass(source.id) : "";
    if (
      !(source instanceof NObj) ||
      GET_EXOTIC.has(objectClass) ||
      objectClass === "error" ||
      getFieldOfProps(source.id) === undefined
    ) {
      return crossing("CopyDataProperties", ["state", "n", "n", "n"], "result", [
        STATE,
        target,
        source,
        [],
      ]);
    }
    const keys = heap().getKeys(source.id);
    const ordered = [
      ...keys.filter((key) => typeof key === "string"),
      ...keys.filter((key) => key instanceof NSym),
    ];
    for (const key of ordered) {
      const descriptor = heap().getOwn(source.id, key);
      if (descriptor === undefined || descriptor.enumerable !== true) continue;
      const value = isData(descriptor) ? descriptor.value : getV(source, key, source);
      if (value === ABRUPT) return ABRUPT;
      if (createDataPropertyOrThrow(target, key, value as N) === ABRUPT) return ABRUPT;
    }
    return target;
  };
  // Whether an object's props hold only named keys, as the keys tuple lists them.
  const getFieldOfProps = (id: number) => {
    const props = heap().propsTla[id];
    const buckets = heap().buckets[id];
    const isNamedOnly =
      typeof props === "object" &&
      props.kind === "Function" &&
      props.domain.every((bucket) => bucket === -1) &&
      [...(buckets?.keys() ?? [])].every((bucket) => bucket === -1);
    return isNamedOnly ? props : undefined;
  };

  // Construction: new of a class or function, its fields, and super().
  const isConstructor = (value: N) =>
    value instanceof NObj &&
    CALLABLE.has(heap().getClass(value.id)) &&
    getField(heap().getSlots(value.id), "constructor") === true;
  // ConstructObjectAt(s, f, args, newTarget, site) of a function: PushFrame, OrdinaryConstruct
  // and InCallerRealm.
  const constructObjectAt = (f: NObj, args: N, newTarget: N, site: Value): Result => {
    if (heap().getClass(f.id) === "builtin") {
      const callers = heap().getCallers();
      heap().setCallers(new NFrame(f, args, newTarget, site, callers, true));
      return inFunctionRealm(f, callers, () =>
        callBuiltin(f, getFieldOf(heap().getSlots(f.id), "id"), undefined, args, newTarget),
      );
    }
    if (heap().getClass(f.id) !== "function") {
      return crossing("ConstructObjectAt", ["state", "n", "n", "n", "raw"], "result", [
        STATE,
        f,
        args,
        newTarget,
        site,
      ]);
    }
    const callers = heap().getCallers();
    const realmId = heap().getField("realmId");
    heap().setCallers(new NFrame(f, args, newTarget, site, callers, true));
    const result = ordinaryConstruct(f, toList(args), newTarget);
    enterRealm(realmId);
    heap().setCallers(callers);
    return result;
  };
  const ordinaryConstruct = (f: NObj, args: N[], newTarget: N): Result => {
    const slots = heap().getSlots(f.id);
    const isBase = getField(slots, "ctorKind") === "base";
    let thisValue: N = EMPTY;
    if (isBase) {
      const proto = newTarget instanceof NObj ? get(newTarget, "prototype") : NONE;
      if (!(proto instanceof NObj)) {
        return crossing("OrdinaryConstruct", ["state", "n", "n", "n"], "result", [
          STATE,
          f,
          args,
          newTarget,
        ]);
      }
      const none =
        newTarget === f
          ? registers.constants.makeMadeBy([true, toTla(f)])
          : registers.constants.makeNone([true]);
      thisValue = heap().getRef(heap().allocObject(proto, "ordinary", none));
    }
    const callerRealm = heap().getField("realmId");
    const callers = heap().getCallers();
    enterRealm(getFieldOf(slots, "realm"));
    const environment = newFunctionEnvironment(f, slots, newTarget);
    const ctx = new NCtx(environment, environment, getFieldOf(slots, "priv"), f, null);
    if (isBase) {
      const mode = getFieldOf(slots, "thisMode");
      if (mode === "strict") bindThis(environment, thisValue);
      else if (mode !== "lexical") throw new TlaStepEngineFallback("a sloppy constructor's this");
      const initialized = initializeInstanceElements(thisValue as NObj, f);
      if (initialized === ABRUPT) {
        enterRealm(callerRealm);
        heap().setCallers(callers);
        return ABRUPT;
      }
    }
    const result = runCode(
      natives,
      getNumber(getFieldOf(getFieldOf(slots, "body"), "id")),
      f,
      ctx,
      args,
    );
    enterRealm(callerRealm);
    heap().setCallers(callers);
    if (result === ABRUPT) {
      const completion = heap().completion;
      if (completion.type === "tailcall") throw new TlaStepEngineFallback("a tail call");
      if (completion.type !== "return") return ABRUPT;
      if (completion.value instanceof NObj) return completion.value;
      if (isBase) return thisValue;
      if (completion.value !== undefined)
        return crossing("ThrowTypeError", ["state"], "result", [STATE]);
    } else if (isBase) return thisValue;
    return getThisBinding(environment);
  };
  // NewFunctionEnvironment(s, f, newTarget).
  const newFunctionEnvironment = (f: NObj, slots: Value, newTarget: N) => {
    const constants = registers.constants;
    const env = getNumber(getFieldOf(slots, "env"));
    return heap().allocEnvironment(
      "function",
      env,
      ["kind", "outer", "this", "thisStatus", "fn", "newTarget"],
      [
        "function",
        env,
        constants.undefinedValue,
        getFieldOf(slots, "thisMode") === "lexical" ? "lexical" : "uninitialized",
        toTla(f),
        toTla(newTarget),
      ],
      true,
    );
  };
  const bindThis = (environment: number, value: N) => {
    heap().setEnvironmentField(environment, "this", toTla(value));
    heap().setEnvironmentField(environment, "thisStatus", "initialized");
  };
  const getThisBinding = (environment: number): Result =>
    heap().getEnvironmentField(environment, "thisStatus") === "uninitialized"
      ? crossing("GetThisBinding", ["state", "raw"], "result", [STATE, environment])
      : fromTla(heap().getEnvironmentField(environment, "this"));
  // InitializeInstanceElements(s, o, constructor) without private methods, its fields each
  // natively where it's a plain field and through JS.tla otherwise.
  const initializeInstanceElements = (target: NObj, constructor: N): Result => {
    const slots = heap().getSlots(getId(constructor));
    const methods = getField(slots, "privateMethods");
    if (methods !== undefined && getList(methods).length > 0) {
      return crossing("InitializeInstanceElements", ["state", "n", "n"], "result", [
        STATE,
        target,
        constructor,
      ]);
    }
    const initializers = getField(slots, "initializers");
    if (
      callInitializers(target, initializers === undefined ? [] : getInitializers(initializers)) ===
      ABRUPT
    ) {
      return ABRUPT;
    }
    const fields = getField(slots, "fields");
    for (const field of fields === undefined ? [] : getList(fields)) {
      const key = fromTla(
        getFieldOf(field, getField(field, "kind") === "accessor" ? "storage" : "key"),
      );
      if (!isKey(key) || getList(getFieldOf(field, "initializers")).length > 0) {
        const result = crossing("InitializeFieldOrAccessor", ["state", "n", "raw"], "result", [
          STATE,
          target,
          field,
        ]);
        if (result === ABRUPT) return ABRUPT;
        continue;
      }
      const init = getFieldOf(field, "init");
      const value = isEmptyModel(init) ? undefined : callFunction(fromTla(init), target, []);
      if (value === ABRUPT) return ABRUPT;
      if (createDataPropertyOrThrow(target, key, value as N) === ABRUPT) return ABRUPT;
      if (callInitializers(target, getInitializers(getFieldOf(field, "extra"))) === ABRUPT)
        return ABRUPT;
    }
    return EMPTY;
  };
  // InitializerList(s, list).
  const getInitializers = (list: Value): N[] =>
    isEmptyModel(list)
      ? []
      : toList(fromTla(getFieldOf(heap().getSlots(getId(fromTla(list))), "initializers")));
  const callInitializers = (receiver: N, functions: N[]): Result => {
    for (const f of functions) if (callFunction(f, receiver, []) === ABRUPT) return ABRUPT;
    return EMPTY;
  };
  const callFunction = (f: N, thisValue: N, args: N[]): Result => {
    const objectClass = isCallable(f) ? heap().getClass((f as NObj).id) : "";
    return objectClass === "function" || objectClass === "builtin"
      ? callObjectAt(f as NObj, thisValue, args, emptyTuple())
      : crossing("Call", ["state", "n", "n", "n"], "result", [STATE, f, thisValue, args]);
  };
  define(
    "NewNamedAt",
    ["raw", "n", "result", "raw"],
    "result",
    (site: Value, constructor: N, result: Result, text: Value) => {
      if (result === ABRUPT) return ABRUPT;
      if (!isConstructor(constructor)) {
        return crossing("NewNamedAt", ["raw", "n", "result", "raw"], "result", [
          site,
          constructor,
          result,
          text,
        ]);
      }
      return constructObjectAt(constructor as NObj, result as N, constructor, site);
    },
  );
  define(
    "SuperCallAt",
    ["raw", "raw", "n", "n", "result"],
    "result",
    (site: Value, thisEnv: Value, func: N, newTarget: N, result: Result) => {
      if (result === ABRUPT) return ABRUPT;
      if (!isConstructor(func)) {
        return crossing("SuperCallAt", ["raw", "raw", "n", "n", "result"], "result", [
          site,
          thisEnv,
          func,
          newTarget,
          result,
        ]);
      }
      const made = constructObjectAt(func as NObj, result as N, newTarget, site);
      if (made === ABRUPT) return ABRUPT;
      const environment = getNumber(thisEnv);
      if (heap().getEnvironmentField(environment, "thisStatus") === "initialized") {
        return crossing("BindThisValue", ["state", "raw", "n"], "result", [
          STATE,
          environment,
          made,
        ]);
      }
      bindThis(environment, made as N);
      const initialized = initializeInstanceElements(
        made as NObj,
        fromTla(heap().getEnvironmentField(environment, "fn")),
      );
      return initialized === ABRUPT ? ABRUPT : made;
    },
  );

  // Array.prototype.every, some and forEach of an array whose chain is ordinary: VisitPresent's
  // visit of each present index, which has nothing to do for an absent one.
  const visitArray = (method: string, target: N, callback: N, thisArg: N): Result | typeof NONE => {
    if (
      !(target instanceof NObj) ||
      heap().getClass(target.id) !== "array" ||
      !isCallable(callback)
    ) {
      return NONE;
    }
    for (let current: N = target; current instanceof NObj; current = heap().getProto(current.id)) {
      const objectClass = heap().getClass(current.id);
      if (GET_EXOTIC.has(objectClass) || objectClass === "error") return NONE;
    }
    const length = heap().getOwn(target.id, "length");
    if (length === undefined || !isData(length) || typeof length.value !== "number") return NONE;
    for (let index = 0; index < length.value; index++) {
      const key = String(index);
      if (hasOrdinaryProperty(target, key) !== true) continue;
      const value = getV(target, key, target);
      if (value === ABRUPT) return ABRUPT;
      const result = callFunction(callback, thisArg, [value as N, index, target]);
      if (result === ABRUPT) return ABRUPT;
      if (method === "every" && !toBoolean(result as N)) return false;
      if (method === "some" && toBoolean(result as N)) return true;
    }
    return method === "every" ? true : method === "some" ? false : undefined;
  };
  const intrinsic = (name: string) =>
    heap().getRef(getNumber(lookup(heap().getField("realm"), name)));
  // ArrayIteratorResume(s, this) of an iterator over an array's values or keys: its next value
  // and whether it's done.
  const arrayIteratorResume = (
    target: N,
  ): { value: N; isDone: boolean } | typeof NONE | typeof ABRUPT => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== "arrayIterator") return NONE;
    const slots = heap().getSlots(target.id);
    const kind = getField(slots, "kind");
    if (getField(slots, "state") === "completed") return { value: undefined, isDone: true };
    const iterated = fromTla(getFieldOf(slots, "iterated"));
    if (kind !== "value" && kind !== "key") return NONE;
    if (!(iterated instanceof NObj && heap().getClass(iterated.id) === "array")) return NONE;
    const length = heap().getOwn(iterated.id, "length");
    const next = numberFromTla(getFieldOf(slots, "next"));
    if (length === undefined || !isData(length) || typeof length.value !== "number") return NONE;
    if (next >= length.value) {
      heap().setSlots(
        target.id,
        updateFunction(slots, ["state"], 0, () => "completed"),
      );
      return { value: undefined, isDone: true };
    }
    heap().setSlots(
      target.id,
      updateFunction(slots, ["next"], 0, () => getFieldOf(numberToTla(next + 1), "value")),
    );
    if (kind === "key") return { value: next, isDone: false };
    const found = getV(iterated, String(next), iterated);
    return found === ABRUPT ? ABRUPT : { value: found as N, isDone: false };
  };
  // ArrayIteratorNext(s, this): ArrayIteratorResume's result as an iterator result object.
  const arrayIteratorNext = (target: N): Result | typeof NONE => {
    const resumed = arrayIteratorResume(target);
    if (resumed === NONE || resumed === ABRUPT) return resumed;
    const result = heap().allocObject(
      intrinsic("ObjectPrototype"),
      "ordinary",
      registers.constants.makeNone([true]),
    );
    heap().putOwn(result, "value", dataDesc(resumed.value, true, true, true));
    heap().putOwn(result, "done", dataDesc(resumed.isDone, true, true, true));
    return heap().getRef(result);
  };
  // SpreadIntoArray(s, array, it, index) of an array iterator, IteratorStepValue's resumption
  // in the iterator's realm, the rest in JS.tla from where it stopped.
  define(
    "SpreadIntoArray",
    ["state", "n", "raw", "raw"],
    "result",
    (_: unknown, array: N, iterator: Value, start: Value) => {
      const next = fromTla(getFieldOf(iterator, "next"));
      const isArrayNext =
        getField(iterator, "kind") !== "list" &&
        next instanceof NObj &&
        heap().getClass(next.id) === "builtin" &&
        valuesEqual(getFieldOf(heap().getSlots(next.id), "id"), ARRAY_ITERATOR_NEXT);
      for (let index = getNumber(start); ; index++) {
        if (!isArrayNext) {
          return crossing("SpreadIntoArray", ["state", "n", "raw", "raw"], "result", [
            STATE,
            array,
            iterator,
            index,
          ]);
        }
        const realmId = heap().getField("realmId");
        enterRealm(getFieldOf(heap().getSlots((next as NObj).id), "realm"));
        const resumed = arrayIteratorResume(fromTla(getFieldOf(iterator, "iterator")));
        enterRealm(realmId);
        if (resumed === NONE) {
          return crossing("SpreadIntoArray", ["state", "n", "raw", "raw"], "result", [
            STATE,
            array,
            iterator,
            index,
          ]);
        }
        if (resumed === ABRUPT) return ABRUPT;
        if (resumed.isDone) return new Raw(index);
        if (createDataPropertyOrThrow(array, String(index), resumed.value) === ABRUPT)
          return ABRUPT;
      }
    },
  );
  // The length of an array whose prototype chain is ordinary, which VisitPresent visits by
  // HasProperty and Get alone, or undefined.
  const getOrdinaryLength = (target: N) => {
    if (!(target instanceof NObj) || heap().getClass(target.id) !== "array") return undefined;
    for (let current: N = target; current instanceof NObj; current = heap().getProto(current.id)) {
      const objectClass = heap().getClass(current.id);
      if (GET_EXOTIC.has(objectClass) || objectClass === "error") return undefined;
    }
    const length = heap().getOwn(target.id, "length");
    return length !== undefined && isData(length) && typeof length.value === "number"
      ? length.value
      : undefined;
  };
  // The data property of a key up an ordinary chain, or undefined.
  const getChainData = (target: NObj, key: NKey) => {
    for (let current: N = target; current instanceof NObj; current = heap().getProto(current.id)) {
      const objectClass = heap().getClass(current.id);
      if (GET_EXOTIC.has(objectClass) || objectClass === "error") return undefined;
      const own = heap().getOwn(current.id, key);
      if (own !== undefined) return isData(own) ? own.value : undefined;
    }
    return undefined;
  };
  // ArraySpeciesCreate(s, o, length) of an array whose constructor is this realm's %Array%, whose
  // @@species getter returns it: ArrayConstructor's array of the length. Else NONE, having read
  // only data properties.
  const arraySpeciesCreate = (target: NObj, length: number): NObj | typeof NONE => {
    const array = intrinsic("Array");
    if (getChainData(target, "constructor") !== array) return NONE;
    const slots = heap().getSlots(array.id);
    if (getField(slots, "realm") !== heap().getField("realmId")) return NONE;
    const species = heap().getOwn(array.id, speciesSymbol);
    const getter = species === undefined ? undefined : species.get;
    if (
      !(getter instanceof NObj) ||
      heap().getClass(getter.id) !== "builtin" ||
      !valuesEqual(getFieldOf(heap().getSlots(getter.id), "id"), ARRAY_SPECIES)
    ) {
      return NONE;
    }
    const prototype = heap().getOwn(array.id, "prototype");
    if (prototype === undefined || !isData(prototype) || !(prototype.value instanceof NObj)) {
      return NONE;
    }
    const id = heap().allocObject(prototype.value, "array", registers.constants.makeNone([true]));
    heap().putOwn(id, "length", dataDesc(length, true, false, false));
    return heap().getRef(id);
  };
  // Array.prototype.map(fn, this) and slice(start, end) of an array getOrdinaryLength reads.
  const mapArray = (target: N, callback: N, thisArg: N): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    if (length === undefined || !isCallable(callback)) return NONE;
    const made = arraySpeciesCreate(target as NObj, length);
    if (made === NONE) return NONE;
    for (let index = 0; index < length; index++) {
      const key = String(index);
      if (hasOrdinaryProperty(target as NObj, key) !== true) continue;
      const value = getV(target as NObj, key, target);
      if (value === ABRUPT) return ABRUPT;
      const result = callFunction(callback, thisArg, [value as N, index, target]);
      if (result === ABRUPT) return ABRUPT;
      if (createDataPropertyOrThrow(made, key, result as N) === ABRUPT) return ABRUPT;
    }
    return made;
  };
  const sliceArray = (target: N, start: N, end: N): Result | typeof NONE => {
    const length = getOrdinaryLength(target);
    const isIndex = (value: N) => value === undefined || typeof value === "number";
    if (length === undefined || !isIndex(start) || !isIndex(end)) return NONE;
    // RelativeIndex(s, v, len, default).
    const getRelative = (value: N, fallback: number) => {
      if (value === undefined) return fallback;
      const integer = Math.trunc(value as number) || 0;
      return integer < 0 ? Math.max(length + integer, 0) : Math.min(integer, length);
    };
    const first = getRelative(start, 0);
    const final = getRelative(end, length);
    const count = Math.max(final - first, 0);
    const made = arraySpeciesCreate(target as NObj, count);
    if (made === NONE) return NONE;
    for (let index = first; index < final; index++) {
      const key = String(index);
      if (hasOrdinaryProperty(target as NObj, key) !== true) continue;
      const value = getV(target as NObj, key, target);
      if (value === ABRUPT) return ABRUPT;
      if (createDataPropertyOrThrow(made, String(index - first), value as N) === ABRUPT) {
        return ABRUPT;
      }
    }
    // SetLength(s, a, count, a): ArraySetLength's write of the length the array has.
    heap().putOwn(made.id, "length", dataDesc(count, true, false, false));
    return made;
  };
  // ProgramCallBuiltin's CASE: the operator of each builtin's class.
  const builtinOperators = new Map<string, string>();
  const dispatch = getTlaDefinition(program, "ProgramCallBuiltin@ProgramCode");
  const cases =
    dispatch?.kind === "Operator" && dispatch.body.kind === "If"
      ? dispatch.body.alternative
      : undefined;
  for (const arm of cases?.kind === "Case" ? cases.arms : []) {
    const name = arm.condition.kind === "Apply" ? arm.condition.args[1] : undefined;
    if (name?.kind === "String" && arm.body.kind === "Apply")
      builtinOperators.set(name.value, arm.body.operator);
  }
  // OrdinaryCall(s, f, this, args): the run, its tail calls, and FreeEnvs.
  const ordinaryCall = (f: NObj, thisValue: N, args: N): Result => {
    const size = heap().environmentSize;
    const result = ordinaryCallRun(f, thisValue, args);
    if (result === ABRUPT && heap().completion.type === "tailcall") {
      throw new TlaStepEngineFallback("a tail call");
    }
    if (!(heap().envsHeld > size || heap().environmentSize === size))
      heap().truncateEnvironments(size);
    return result;
  };
  const ordinaryCallRun = (f: NObj, thisValue: N, args: N): Result => {
    const slots = heap().getSlots(f.id);
    if (getFieldOf(slots, "classCtor") === true) {
      return crossing("OrdinaryCallRun", ["state", "n", "n", "n"], "result", [
        STATE,
        f,
        thisValue,
        args,
      ]);
    }
    const body = getFieldOf(slots, "body");
    const env = getNumber(getFieldOf(slots, "env"));
    const priv = getFieldOf(slots, "priv");
    let ctx: NCtx;
    if (getField(body, "bare") === true) ctx = new NCtx(env, env, priv, f, null);
    else {
      const mode = getFieldOf(slots, "thisMode");
      if (mode !== "strict" && mode !== "lexical")
        throw new TlaStepEngineFallback("a sloppy function's this");
      const constants = registers.constants;
      const environment = heap().allocEnvironment(
        "function",
        env,
        ["kind", "outer", "this", "thisStatus", "fn", "newTarget"],
        [
          "function",
          env,
          constants.undefinedValue,
          mode === "lexical" ? "lexical" : "uninitialized",
          toTla(f),
          constants.undefinedValue,
        ],
        true,
      );
      ctx = new NCtx(environment, environment, priv, f, null);
      if (mode === "strict") {
        heap().setEnvironmentField(environment, "this", toTla(thisValue));
        heap().setEnvironmentField(environment, "thisStatus", "initialized");
      }
    }
    const result = runCode(natives, getNumber(getFieldOf(body, "id")), f, ctx, toList(args));
    if (result !== ABRUPT) return undefined;
    const completion = heap().completion;
    return completion.type === "return" ? completion.value : ABRUPT;
  };
  return natives;
};
