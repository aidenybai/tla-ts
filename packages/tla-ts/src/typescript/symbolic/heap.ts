import type ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import { getEquality } from "./arithmetic";
import {
  createDataProperty,
  getElements,
  getOrderedKeys,
  isPrimitive,
  isSame,
  JsObject,
  Quotient,
  Symbolic,
  type Call,
  type JsValue,
  type Key,
  type ObjectClass,
  type Property,
} from "./values";

/** A variable of a scope, which its functions share. */
export interface Binding {
  id: number;
  name: string;
  value: JsValue;
  isInitialized: boolean;
  isConstant: boolean;
}

export interface ObjectState {
  prototype: JsObject | null;
  isExtensible: boolean;
  properties: Map<Key, Property>;
  entries: Map<JsValue, JsValue> | undefined;
}

/** What a run changed of the objects and variables that the program's modules made. */
export interface Changes {
  bindings: ReadonlyMap<Binding, JsValue>;
  objects: ReadonlyMap<JsObject, ObjectState>;
}

/** A value that a program throws. */
export class Thrown {
  readonly value: JsValue;
  readonly node: ts.Node;
  constructor(value: JsValue, node: ts.Node) {
    this.value = value;
    this.node = node;
  }
}

const MOST_CALLS = 400;

const PROTOTYPES = [
  "Object",
  "Function",
  "Array",
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "RegExp",
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "BigInt",
] as const;

export type Intrinsic = (typeof PROTOTYPES)[number];

export type ErrorName = "TypeError" | "RangeError" | "ReferenceError" | "SyntaxError";

/** The objects and variables of a program, and JavaScript's operations on them. */
export type Heap = ReturnType<typeof createHeap>;

const copyState = (object: JsObject): ObjectState => ({
  prototype: object.prototype,
  isExtensible: object.isExtensible,
  properties: new Map(object.properties),
  entries: object.entries === undefined ? undefined : new Map(object.entries),
});

/** Makes an empty heap. The caller sets node to what it evaluates, for an error to name. */
export const createHeap = (
  start: ts.Node,
  decide: (test: Symbolic) => boolean,
  getUnknown: (fact: string, name: string) => Symbolic,
) => {
  let count = 0;
  let boundary = 0;
  let bindings = new Map<Binding, JsValue>();
  let objects = new Map<JsObject, ObjectState>();
  const frozen = new Set<JsObject>();

  const written = new Set<JsObject>();

  let depth = 0;

  const hosted = new Map<object, JsObject>();

  const createObject = (className: ObjectClass, prototype: JsObject | null) =>
    new JsObject(count++, className, prototype);

  const objectPrototype = createObject("Object", null);
  const functionPrototype = createObject("Function", objectPrototype);
  const prototypes = new Map<Intrinsic, JsObject>([
    ["Object", objectPrototype],
    ["Function", functionPrototype],
  ]);
  for (const name of PROTOTYPES) {
    if (prototypes.has(name)) continue;
    const parent = /.Error$/.test(name) ? getPresent(prototypes.get("Error")) : objectPrototype;
    prototypes.set(name, createObject(name === "Array" ? "Array" : "Object", parent));
  }

  const getPrototype = (name: Intrinsic) => getPresent(prototypes.get(name));

  const isOld = (object: { id: number }) => object.id < boundary;

  const touch = (object: JsObject) => {
    if (object.term !== undefined) {
      throw new TlaTypeScriptError(
        "tla-ts can't prove a write into an object that the state or a parameter holds, which another reference may share: replace the object",
        heap.node,
      );
    }
    if (object.host !== undefined && boundary > 0)
      throw refuse("a write into one of JavaScript's own objects");
    if (!isOld(object)) return;
    written.add(object);
    if (!objects.has(object)) objects.set(object, copyState(object));
  };

  const setProperty = (object: JsObject, key: Key, property: Property) => {
    touch(object);
    object.properties.set(key, property);
  };

  const defineHidden = (object: JsObject, key: Key, value: JsValue) =>
    object.properties.set(key, {
      kind: "data",
      value,
      isWritable: true,
      isEnumerable: false,
      isConfigurable: true,
    });

  const createPlain = (entries: Iterable<[Key, JsValue]> = []) => {
    const object = createObject("Object", objectPrototype);
    for (const [key, value] of entries) object.properties.set(key, createDataProperty(value));
    return object;
  };

  const createArray = (elements: readonly JsValue[]) => {
    const array = createObject("Array", getPrototype("Array"));
    for (const [index, element] of elements.entries()) {
      array.properties.set(String(index), createDataProperty(element));
    }
    array.properties.set("length", {
      kind: "data",
      value: elements.length,
      isWritable: true,
      isEnumerable: false,
      isConfigurable: false,
    });
    return array;
  };

  const createFunction = (name: string, length: number, call: Call) => {
    const created = createObject("Function", functionPrototype);
    created.call = call;
    for (const [key, value] of [
      ["length", length],
      ["name", name],
    ] as const) {
      created.properties.set(key, {
        kind: "data",
        value,
        isWritable: false,
        isEnumerable: false,
        isConfigurable: true,
      });
    }
    return created;
  };

  const createError = (name: ErrorName, message: string) => {
    const error = createObject("Error", getPrototype(name));
    for (const key of ["stack", "message"]) {
      error.properties.set(key, {
        kind: "accessor",
        get: createFunction(key, 0, () => {
          throw refuse(`a read of the ${key} that JavaScript gives an error: ${message}`);
        }),
        set: undefined,
        isEnumerable: false,
        isConfigurable: true,
      });
    }
    return new Thrown(error, heap.node);
  };

  const refuse = (what: string) => new TlaTypeScriptError(`tla-ts can't prove ${what}`, heap.node);

  const enter: (run: Call, ...parts: Parameters<Call>) => JsValue = (run, ...parts) => {
    if (depth === MOST_CALLS) throw refuse(`calls that nest more than ${MOST_CALLS} deep`);
    depth++;
    try {
      return run(...parts);
    } finally {
      depth--;
    }
  };

  const call = (callee: JsValue, receiver: JsValue, args: readonly JsValue[]): JsValue => {
    if (!(callee instanceof JsObject) || callee.call === undefined) {
      throw createError("TypeError", "a value is not a function");
    }
    return enter(callee.call, receiver, args, undefined);
  };

  const construct = (callee: JsValue, args: readonly JsValue[], newTarget = callee): JsValue => {
    if (
      !(callee instanceof JsObject && newTarget instanceof JsObject) ||
      callee.call === undefined ||
      !callee.isConstructor
    ) {
      throw createError("TypeError", "a value is not a constructor");
    }
    return enter(callee.call, undefined, args, newTarget);
  };

  const getTrap = (object: JsObject, name: string) => {
    if (object.proxy === undefined) return undefined;
    if (object.isRevoked) {
      throw createError("TypeError", `Cannot perform '${name}' on a proxy that has been revoked`);
    }
    const trap = get(object.proxy.handler, name);
    return trap === undefined || trap === null ? undefined : trap;
  };

  const runTrap = (object: JsObject, trap: JsValue, args: readonly JsValue[]) => {
    const proxy = getPresent(object.proxy);
    return call(trap, proxy.handler, [proxy.target, ...args]);
  };

  const isTrue = (value: JsValue) => {
    if (value instanceof Symbolic || value instanceof Quotient) {
      throw refuse("a proxy trap whose result depends on the state");
    }
    return value instanceof JsObject || Boolean(value);
  };

  const getPrototypeOf = (object: JsObject): JsObject | null => {
    const trap = getTrap(object, "getPrototypeOf");
    if (trap !== undefined) {
      const prototype = runTrap(object, trap, []);
      return prototype instanceof JsObject ? prototype : null;
    }
    return object.proxy === undefined ? object.prototype : getPrototypeOf(object.proxy.target);
  };

  const readDescriptor = (descriptor: JsObject, known: Property | undefined): Property => {
    const read = (key: string) =>
      has(descriptor, key) ? { value: get(descriptor, key) } : undefined;
    const isEnumerable = isTrue(read("enumerable")?.value ?? known?.isEnumerable ?? false);
    const isConfigurable = isTrue(read("configurable")?.value ?? known?.isConfigurable ?? false);
    const getter = read("get");
    const setter = read("set");
    const value = read("value");
    const writable = read("writable");
    const getAccessor = (accessor: { value: JsValue } | undefined, old: JsObject | undefined) =>
      accessor === undefined
        ? old
        : accessor.value instanceof JsObject
          ? accessor.value
          : undefined;
    if (getter !== undefined || setter !== undefined) {
      if (value !== undefined || writable !== undefined) {
        throw createError("TypeError", "Invalid property descriptor");
      }
      const old = known?.kind === "accessor" ? known : undefined;
      return {
        kind: "accessor",
        get: getAccessor(getter, old?.get),
        set: getAccessor(setter, old?.set),
        isEnumerable,
        isConfigurable,
      };
    }
    if (known?.kind === "accessor" && value === undefined && writable === undefined) {
      return { ...known, isEnumerable, isConfigurable };
    }
    const old = known?.kind === "data" ? known : undefined;
    return {
      kind: "data",
      value: value === undefined ? old?.value : value.value,
      isWritable: writable === undefined ? (old?.isWritable ?? false) : isTrue(writable.value),
      isEnumerable,
      isConfigurable,
    };
  };

  const requireKnownLock = (object: JsObject) => {
    if (isLocked(object) || (object.term === undefined && !frozen.has(object))) return;
    throw refuse("a descriptor of an object that another reference may have frozen");
  };

  const createDescriptor = (property: Property) =>
    createPlain(
      Object.entries({
        ...(property.kind === "data"
          ? { value: property.value, writable: property.isWritable }
          : { get: property.get, set: property.set }),
        enumerable: property.isEnumerable,
        configurable: property.isConfigurable,
      }),
    );

  const readHost = (host: object, key: Key): Property | undefined => {
    const descriptor = Object.getOwnPropertyDescriptor(host, key);
    if (descriptor === undefined) return undefined;
    const value: unknown = descriptor.value;
    if ((typeof value !== "object" && typeof value !== "function") || value === null) {
      throw refuse(`a read of the host's ${String(key)}`);
    }
    const known = hosted.get(value);
    const created = known ?? createObject("Object", objectPrototype);
    if (known === undefined) {
      hosted.set(value, created);
      created.host = value;
      if (typeof value === "function") {
        created.prototype = functionPrototype;
        created.isConstructor = true;
        created.call = () => {
          throw refuse(`a call of the host's ${String(key)}`);
        };
      }
    }
    return {
      kind: "data",
      value: created,
      isWritable: descriptor.writable === true,
      isEnumerable: descriptor.enumerable === true,
      isConfigurable: descriptor.configurable === true,
    };
  };

  const getOwn = (object: JsObject, key: Key): Property | undefined => {
    const trap = getTrap(object, "getOwnPropertyDescriptor");
    if (trap !== undefined) {
      const descriptor = runTrap(object, trap, [key]);
      return descriptor instanceof JsObject ? readDescriptor(descriptor, undefined) : undefined;
    }
    if (object.proxy !== undefined) return getOwn(object.proxy.target, key);
    return object.properties.get(key) ?? (object.host && readHost(object.host, key));
  };

  const getObject = (value: JsValue): JsObject => {
    if (value instanceof JsObject) return value;
    if (value instanceof Symbolic || typeof value === "number" || value instanceof Quotient) {
      const type = value instanceof Symbolic ? value.type : "number";
      return getPrototype(type === "string" ? "String" : type === "boolean" ? "Boolean" : "Number");
    }
    if (value === undefined || value === null) {
      throw createError("TypeError", `Cannot read properties of ${value}`);
    }
    if (typeof value === "string") return getPrototype("String");
    if (typeof value === "boolean") return getPrototype("Boolean");
    return getPrototype(typeof value === "symbol" ? "Symbol" : "BigInt");
  };

  const get = (value: JsValue, key: Key, receiver = value): JsValue => {
    if (typeof value === "string" && typeof key === "string") {
      if (key === "length") return value.length;
      if (/^\d+$/.test(key) && Number(key) < value.length) return value[Number(key)];
    }
    if (value instanceof Symbolic && value.type === "string" && typeof key === "string") {
      throw refuse(`${key} of a string that depends on the state`);
    }
    let object: JsObject | null = getObject(value);
    while (object !== null) {
      const trap = getTrap(object, "get");
      if (trap !== undefined) return runTrap(object, trap, [key, receiver]);
      const own = getOwn(object, key);
      if (own !== undefined) {
        if (own.kind === "data") return own.value;
        return own.get === undefined ? undefined : call(own.get, receiver, []);
      }
      object = getPrototypeOf(object);
    }
    return undefined;
  };

  const has = (object: JsObject, key: Key): boolean => {
    const trap = getTrap(object, "has");
    if (trap !== undefined) return isTrue(runTrap(object, trap, [key]));
    if (getOwn(object, key) !== undefined) return true;
    const prototype = getPrototypeOf(object);
    return prototype !== null && has(prototype, key);
  };

  const getKeys = (object: JsObject): Key[] => {
    const trap = getTrap(object, "ownKeys");
    if (trap !== undefined) {
      const keys = runTrap(object, trap, []);
      return keys instanceof JsObject
        ? getElements(keys).filter((key) => typeof key === "string" || typeof key === "symbol")
        : [];
    }
    if (object.proxy !== undefined) return getKeys(object.proxy.target);
    if (object.host !== undefined) throw refuse("the keys of one of JavaScript's own objects");
    return getOrderedKeys(object);
  };

  const setLength = (array: JsObject, length: number) => {
    for (const key of array.properties.keys()) {
      if (typeof key === "string" && /^\d+$/.test(key) && Number(key) >= length) {
        array.properties.delete(key);
      }
    }
  };

  const define = (object: JsObject, key: Key, property: Property): boolean => {
    if (object.proxy !== undefined) {
      const trap = getTrap(object, "defineProperty");
      return trap === undefined
        ? define(object.proxy.target, key, property)
        : isTrue(runTrap(object, trap, [key, createDescriptor(property)]));
    }
    const known = getOwn(object, key);
    if (known === undefined && !object.isExtensible) return false;
    if (known !== undefined && !known.isConfigurable) {
      if (known.kind === "accessor" || property.kind === "accessor") return false;
      if (property.isConfigurable || property.isEnumerable !== known.isEnumerable) return false;
      if (!known.isWritable && (property.isWritable || !isSame(property.value, known.value)))
        return false;
    }
    if (object.className === "Array" && typeof key === "string") {
      const length = object.properties.get("length");
      if (key === "length" && property.kind === "data") {
        touch(object);
        setLength(object, Number(property.value));
      } else if (
        /^\d+$/.test(key) &&
        length?.kind === "data" &&
        Number(key) >= Number(length.value)
      ) {
        if (!length.isWritable) return false;
        setProperty(object, "length", { ...length, value: Number(key) + 1 });
      }
    }
    setProperty(object, key, property);
    return true;
  };

  const trySet = (object: JsObject, key: Key, value: JsValue, receiver: JsObject): boolean => {
    const trap = getTrap(object, "set");
    if (trap !== undefined) return isTrue(runTrap(object, trap, [key, value, receiver]));
    if (object.proxy !== undefined) return trySet(object.proxy.target, key, value, receiver);
    const own = getOwn(object, key);
    if (own === undefined) {
      const prototype = getPrototypeOf(object);
      if (prototype !== null) return trySet(prototype, key, value, receiver);
      const known = object === receiver ? undefined : getOwn(receiver, key);
      return define(
        receiver,
        key,
        known?.kind === "data" ? { ...known, value } : createDataProperty(value),
      );
    }
    if (own.kind === "accessor") {
      if (own.set === undefined) return false;
      call(own.set, receiver, [value]);
      return true;
    }
    if (!own.isWritable) return false;
    if (object === receiver) return define(object, key, { ...own, value });
    const known = getOwn(receiver, key);
    return known === undefined
      ? define(receiver, key, createDataProperty(value))
      : known.kind === "data" && known.isWritable && define(receiver, key, { ...known, value });
  };

  const set = (object: JsValue, key: Key, value: JsValue) => {
    if (!(object instanceof JsObject)) {
      throw createError("TypeError", `Cannot set ${String(key)} of a value that isn't an object`);
    }
    if (!trySet(object, key, value, object)) {
      throw createError("TypeError", `Cannot assign to read only property '${String(key)}'`);
    }
  };

  const remove = (object: JsObject, key: Key): boolean => {
    const trap = getTrap(object, "deleteProperty");
    if (trap !== undefined) return isTrue(runTrap(object, trap, [key]));
    if (object.proxy !== undefined) return remove(object.proxy.target, key);
    const own = getOwn(object, key);
    if (own === undefined) return true;
    if (!own.isConfigurable) return false;
    if (object.host !== undefined) throw refuse(`a delete of the host's ${String(key)}`);
    touch(object);
    return object.properties.delete(key);
  };

  const isSharable = (object: JsObject) => object.term !== undefined || isOld(object);

  const isLocked = (object: JsObject) =>
    !object.isExtensible &&
    [...object.properties.values()].every(
      (property) =>
        !property.isConfigurable && (property.kind === "accessor" || !property.isWritable),
    );

  const isFrozen = (object: JsObject): boolean => {
    if (object.proxy !== undefined) {
      if (getTrap(object, "isExtensible") === undefined && object.proxy.target.isExtensible) {
        return false;
      }
      throw refuse("Object.isFrozen of a proxy");
    }
    return (
      isLocked(object) ||
      (isSharable(object) &&
        decide(getUnknown(`${object.term ?? `object ${object.id}`} is frozen`, "isFrozen")))
    );
  };

  const freeze = (value: JsValue) => {
    if (!(value instanceof JsObject) || isLocked(value)) return value;
    if (value.proxy !== undefined) throw refuse("Object.freeze of a proxy");
    if (isSharable(value)) {
      if (value.term === undefined) frozen.add(value);
      return value;
    }
    value.isExtensible = false;
    for (const [key, property] of value.properties) {
      value.properties.set(key, {
        ...property,
        isConfigurable: false,
        ...(property.kind === "data" ? { isWritable: false } : {}),
      });
    }
    return value;
  };

  const isNegativeZero = (value: JsValue) =>
    value instanceof Symbolic
      ? decide(getUnknown(`${value.value.text} is -0`, "isNegativeZero"))
      : Object.is(value, -0);

  const equals = (left: JsValue, right: JsValue): JsValue => {
    if (isPrimitive(left) && isPrimitive(right)) return left === right;
    if (!(left instanceof JsObject || right instanceof JsObject)) {
      return getEquality(left, right, heap.node);
    }
    if (
      left !== right &&
      left instanceof JsObject &&
      right instanceof JsObject &&
      ((left.term !== undefined && isSharable(right)) ||
        (right.term !== undefined && isSharable(left)))
    ) {
      throw refuse("a comparison by identity of an object that the state holds");
    }
    return left === right;
  };

  const test = (value: JsValue) => (value instanceof Symbolic ? decide(value) : value === true);

  const findEntry = (map: JsObject, key: JsValue) => {
    const entries = getPresent(map.entries);
    if (isPrimitive(key) && [...entries.keys()].every(isPrimitive)) {
      return entries.has(key) ? { key } : undefined;
    }
    for (const inner of entries.keys()) if (test(equals(inner, key))) return { key: inner };
    return isPrimitive(key) && entries.has(key) ? { key } : undefined;
  };

  const toPrimitive = (value: JsValue, hint: "number" | "string" | "default"): JsValue => {
    if (!(value instanceof JsObject)) return value;
    const exotic = get(value, Symbol.toPrimitive);
    if (exotic !== undefined && exotic !== null) return call(exotic, value, [hint]);
    for (const name of hint === "string" ? ["toString", "valueOf"] : ["valueOf", "toString"]) {
      const method = get(value, name);
      if (!(method instanceof JsObject) || method.call === undefined) continue;
      const result = call(method, value, []);
      if (!(result instanceof JsObject)) return result;
    }
    throw createError("TypeError", "Cannot convert object to primitive value");
  };

  const toText = (value: JsValue): string => {
    const primitive = toPrimitive(value, "string");
    if (!isPrimitive(primitive)) throw refuse("text that depends on the state");
    if (typeof primitive === "symbol") {
      throw createError("TypeError", "Cannot convert a Symbol value to a string");
    }
    return String(primitive);
  };

  const toKey = (value: JsValue): Key => {
    if (typeof value === "string" || typeof value === "symbol") return value;
    return toText(value);
  };

  const setBinding = (binding: Binding, value: JsValue) => {
    if (isOld(binding) && !bindings.has(binding)) bindings.set(binding, binding.value);
    binding.value = value;
  };

  const heap = {
    node: start,
    createObject,
    createPlain,
    createArray,
    createFunction,
    createError,
    requireKnownLock,
    createDescriptor,
    createBinding: (name: string, isConstant: boolean): Binding => ({
      id: count++,
      name,
      value: undefined,
      isInitialized: false,
      isConstant,
    }),
    getPrototype,
    getPrototypeOf,
    refuse,
    touch,
    call,
    construct,
    readDescriptor,
    getOwn,
    getKeys,
    getObject,
    get,
    has,
    set,
    trySet,
    define,
    defineHidden,
    remove,
    frozen,
    written,
    isLocked,
    isFrozen,
    freeze,
    isNegativeZero,
    equals,
    test,
    isOld,
    findEntry,
    toPrimitive,
    toText,
    toKey,
    setBinding,
    settle: () => {
      boundary = count;
      bindings = new Map();
      objects = new Map();
    },
    getChanges: (): Changes => ({ bindings, objects }),
    restore: () => {
      for (const [binding, value] of bindings) binding.value = value;
      for (const [object, state] of objects) {
        object.prototype = state.prototype;
        object.isExtensible = state.isExtensible;
        object.properties = state.properties;
        object.entries = state.entries;
      }
      bindings = new Map();
      objects = new Map();
    },
  };
  return heap;
};
