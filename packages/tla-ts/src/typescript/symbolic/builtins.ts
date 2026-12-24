import { getPresent } from "../../get-present";
import { getApplication } from "../proof-values";
import {
  getArithmetic,
  getEquality,
  getRelation,
  getRounded,
  getTruth,
  type Rounding,
} from "./arithmetic";
import type { ErrorName, Heap, Intrinsic } from "./heap";
import { createIterator, iterate, iterateBuiltin } from "./iteration";
import {
  createDataProperty,
  getIntegerTerm,
  isPrimitive,
  isSame,
  JsObject,
  Quotient,
  Symbolic,
  type Call,
  type JsValue,
  type Key,
  type ObjectClass,
} from "./values";

type Method = (receiver: JsValue, args: readonly JsValue[]) => JsValue;

interface Methods {
  readonly [name: string]: Method;
}

type Construct = (args: readonly JsValue[], prototype: JsObject) => JsValue;

const ERRORS: readonly ErrorName[] = ["TypeError", "RangeError", "ReferenceError", "SyntaxError"];

const WELL_KNOWN = [
  "iterator",
  "asyncIterator",
  "hasInstance",
  "toPrimitive",
  "toStringTag",
] as const;

const TAGGED: ReadonlySet<ObjectClass> = new Set([
  "Array",
  "Arguments",
  "Function",
  "Error",
  "RegExp",
]);

const LARGEST_SAFE = Number.MAX_SAFE_INTEGER;

const VARYING = /^random$|locale/i;

/** Makes JavaScript's global object, with what tla-ts models of the host's own. */
export const createGlobals = (heap: Heap, nodeEnv: string | undefined) => {
  const globals = heap.createObject("Object", heap.getPrototype("Object"));
  globals.host = globalThis;

  const requireObject = (value: JsValue): JsObject => {
    if (value instanceof JsObject) return value;
    throw heap.createError("TypeError", "a value is not an object");
  };

  const requireFunction = (value: JsValue): JsObject => {
    if (value instanceof JsObject && value.call !== undefined) return value;
    throw heap.createError("TypeError", "a value is not a function");
  };

  const toCount = (value: JsValue, missing: number) => {
    if (value === undefined) return missing;
    if (!isPrimitive(value)) throw heap.refuse("an index that depends on the state");
    return Math.trunc(Number(value)) || 0;
  };

  const getLength = (value: JsValue) => toCount(heap.get(value, "length"), 0);

  const list = (value: JsValue): JsValue[] =>
    value === undefined || value === null
      ? []
      : Array.from({ length: getLength(value) }, (_value, index) => heap.get(value, String(index)));

  const addMethods = (object: JsObject, methods: Methods) => {
    for (const [name, method] of Object.entries(methods)) {
      heap.defineHidden(object, name, heap.createFunction(name, method.length, method));
    }
  };

  const addAccessor = (object: JsObject, key: Key, get: Method) =>
    object.properties.set(key, {
      kind: "accessor",
      get: heap.createFunction(`get ${String(key)}`, 0, get),
      set: undefined,
      isEnumerable: false,
      isConfigurable: true,
    });

  const runHost = <Result>(name: string, run: () => Result): Result => {
    try {
      return run();
    } catch (error) {
      if (error instanceof Error) throw heap.refuse(`${name}, which throws: ${error.message}`);
      throw error;
    }
  };

  const fromHost = (value: unknown): JsValue => {
    if (Array.isArray(value)) return heap.createArray(value.map(fromHost));
    if (
      value === undefined ||
      value === null ||
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      typeof value === "bigint" ||
      typeof value === "symbol"
    ) {
      return value;
    }
    throw heap.refuse("a call of one of JavaScript's own functions that makes an object");
  };

  const addHostMethods = (object: JsObject, host: object, isStatic: boolean) => {
    for (const name of Object.getOwnPropertyNames(host)) {
      if (object.properties.has(name) || VARYING.test(name)) continue;
      const method: unknown = Reflect.get(host, name);
      if (typeof method === "number") heap.defineHidden(object, name, method);
      if (typeof method !== "function") continue;
      heap.defineHidden(
        object,
        name,
        heap.createFunction(name, method.length, (receiver, args) => {
          if (!(isStatic || isPrimitive(receiver)) || !args.every(isPrimitive)) {
            throw heap.refuse(`${name} of a value that depends on the state`);
          }
          if (!isStatic && (receiver === undefined || receiver === null)) {
            throw heap.createError("TypeError", `${name} called on null or undefined`);
          }
          const result: unknown = runHost(name, () =>
            Reflect.apply(method, isStatic ? host : receiver, args),
          );
          return fromHost(result);
        }),
      );
    }
  };

  const addConstructor = (name: Intrinsic, length: number, run: Call, host: object) => {
    const constructor = heap.createFunction(name, length, run);
    const prototype = heap.getPrototype(name);
    constructor.isConstructor = true;
    constructor.host = host;
    constructor.properties.set("prototype", {
      kind: "data",
      value: prototype,
      isWritable: false,
      isEnumerable: false,
      isConfigurable: false,
    });
    const hostPrototype: unknown = Reflect.get(host, "prototype");
    if (typeof hostPrototype === "object" && hostPrototype !== null) prototype.host = hostPrototype;
    heap.defineHidden(prototype, "constructor", constructor);
    heap.defineHidden(globals, name, constructor);
    return { constructor, prototype };
  };

  const getNewPrototype = (newTarget: JsObject, name: Intrinsic) => {
    const prototype = heap.get(newTarget, "prototype");
    return prototype instanceof JsObject ? prototype : heap.getPrototype(name);
  };

  const constructOnly =
    (name: Intrinsic, construct: Construct): Call =>
    (_receiver, args, newTarget) => {
      if (newTarget === undefined) {
        throw heap.createError("TypeError", `Constructor ${name} requires 'new'`);
      }
      return construct(args, getNewPrototype(newTarget, name));
    };

  const getEnumerable = (value: JsValue): [string, JsValue][] => {
    if (typeof value === "string") {
      return Array.from({ length: value.length }, (_value, index) => [String(index), value[index]]);
    }
    if (value instanceof Symbolic && value.type === "string") throw heap.refuse("the keys of text");
    if (value === undefined || value === null) {
      throw heap.createError("TypeError", "Cannot convert undefined or null to object");
    }
    if (!(value instanceof JsObject)) return [];
    return heap.getKeys(value).flatMap((key): [string, JsValue][] => {
      if (typeof key !== "string" || heap.getOwn(value, key)?.isEnumerable !== true) return [];
      return [[key, heap.get(value, key)]];
    });
  };

  const copyProperties = (target: JsObject, source: JsValue) => {
    if (typeof source === "string" || source instanceof Symbolic) {
      for (const [key, value] of getEnumerable(source)) heap.set(target, key, value);
    }
    if (!(source instanceof JsObject)) return;
    for (const key of heap.getKeys(source)) {
      if (heap.getOwn(source, key)?.isEnumerable === true) {
        heap.set(target, key, heap.get(source, key));
      }
    }
  };

  const defineOne = (object: JsObject, key: Key, descriptor: JsValue) =>
    heap.define(
      object,
      key,
      heap.readDescriptor(
        requireObject(descriptor),
        object.proxy === undefined ? heap.getOwn(object, key) : undefined,
      ),
    );

  const requireDefined = (isDefined: boolean, key: Key) => {
    if (!isDefined) throw heap.createError("TypeError", `Cannot redefine property: ${String(key)}`);
  };

  const defineAll = (object: JsObject, descriptors: JsValue) => {
    const source = requireObject(descriptors);
    for (const key of heap.getKeys(source)) {
      if (heap.getOwn(source, key)?.isEnumerable !== true) continue;
      requireDefined(defineOne(object, key, heap.get(source, key)), key);
    }
    return object;
  };

  const requireOwner = (value: JsValue): JsObject => {
    if (value !== undefined && value !== null && !(value instanceof JsObject)) {
      throw heap.refuse("the own properties of a primitive");
    }
    return requireObject(value);
  };

  const readDescriptor = (value: JsValue, key: JsValue) => {
    const object = requireOwner(value);
    heap.requireKnownLock(object);
    const property = heap.getOwn(object, heap.toKey(key));
    return property === undefined ? undefined : heap.createDescriptor(property);
  };

  const setPrototype = (value: JsValue, prototype: JsValue) => {
    if (value instanceof JsObject && value.prototype !== prototype) {
      if (value.proxy !== undefined) throw heap.refuse("a write of a proxy's prototype");
      if (!value.isExtensible) throw heap.createError("TypeError", "The object is not extensible");
      heap.touch(value);
      value.prototype = prototype instanceof JsObject ? prototype : null;
    }
    return value;
  };

  const isSameValue = (left: JsValue, right: JsValue): JsValue => {
    if (isPrimitive(left) && isPrimitive(right)) return Object.is(left, right);
    if (isSame(left, right)) return true;
    const isEqual = heap.equals(left, right);
    const term = getIntegerTerm(left);
    if (term === undefined || getIntegerTerm(right) === undefined || !heap.test(isEqual)) {
      return isEqual;
    }
    return (
      !heap.test(getEquality(left, 0, heap.node)) ||
      heap.isNegativeZero(left) === heap.isNegativeZero(right)
    );
  };

  const isArray = (value: JsValue): boolean =>
    value instanceof JsObject &&
    (value.proxy === undefined ? value.className === "Array" : isArray(value.proxy.target));

  const objects = addConstructor(
    "Object",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined && newTarget !== objects.constructor) {
        return heap.createObject("Object", getNewPrototype(newTarget, "Object"));
      }
      if (args[0] instanceof JsObject) return args[0];
      if (args[0] !== undefined && args[0] !== null) throw heap.refuse("a primitive's object");
      return heap.createPlain();
    },
    Object,
  );
  addMethods(objects.constructor, {
    assign: (_receiver, args) => {
      const target = requireObject(args[0]);
      for (const source of args.slice(1)) copyProperties(target, source);
      return target;
    },
    keys: (_receiver, args) => heap.createArray(getEnumerable(args[0]).map((entry) => entry[0])),
    values: (_receiver, args) => heap.createArray(getEnumerable(args[0]).map((entry) => entry[1])),
    entries: (_receiver, args) =>
      heap.createArray(getEnumerable(args[0]).map((entry) => heap.createArray(entry))),
    fromEntries: (_receiver, args) =>
      heap.createPlain(
        [...iterate(heap, args[0])].map((entry) => [
          heap.toKey(heap.get(entry, "0")),
          heap.get(entry, "1"),
        ]),
      ),
    freeze: (_receiver, args) => heap.freeze(args[0]),
    isFrozen: (_receiver, args) => !(args[0] instanceof JsObject) || heap.isFrozen(args[0]),
    isExtensible: (_receiver, args) => {
      if (!(args[0] instanceof JsObject)) return false;
      if (args[0].proxy !== undefined) throw heap.refuse("Object.isExtensible of a proxy");
      heap.requireKnownLock(args[0]);
      return args[0].isExtensible;
    },
    create: (_receiver, args) => {
      const prototype = args[0];
      const object = heap.createObject(
        "Object",
        prototype === null ? null : requireObject(prototype),
      );
      return args[1] === undefined ? object : defineAll(object, args[1]);
    },
    getPrototypeOf: (_receiver, args) =>
      args[0] instanceof JsObject ? heap.getPrototypeOf(args[0]) : heap.getObject(args[0]),
    setPrototypeOf: (_receiver, args) => setPrototype(args[0], args[1]),
    defineProperty: (_receiver, args) => {
      const key = heap.toKey(args[1]);
      requireDefined(defineOne(requireObject(args[0]), key, args[2]), key);
      return args[0];
    },
    defineProperties: (_receiver, args) => defineAll(requireObject(args[0]), args[1]),
    getOwnPropertyDescriptor: (_receiver, args) => readDescriptor(args[0], args[1]),
    getOwnPropertyDescriptors: (_receiver, args) => {
      const object = requireObject(args[0]);
      return heap.createPlain(
        heap.getKeys(object).map((key) => [key, readDescriptor(object, key)]),
      );
    },
    getOwnPropertyNames: (_receiver, args) =>
      heap.createArray(
        heap.getKeys(requireObject(args[0])).filter((key) => typeof key === "string"),
      ),
    getOwnPropertySymbols: (_receiver, args) =>
      heap.createArray(
        heap.getKeys(requireObject(args[0])).filter((key) => typeof key === "symbol"),
      ),
    hasOwn: (_receiver, args) =>
      heap.getOwn(requireOwner(args[0]), heap.toKey(args[1])) !== undefined,
    is: (_receiver, args) => isSameValue(args[0], args[1]),
  });
  addMethods(objects.prototype, {
    hasOwnProperty: (receiver: JsValue, args: readonly JsValue[]) =>
      heap.getOwn(requireOwner(receiver), heap.toKey(args[0])) !== undefined,
    propertyIsEnumerable: (receiver: JsValue, args: readonly JsValue[]) =>
      heap.getOwn(requireOwner(receiver), heap.toKey(args[0]))?.isEnumerable === true,
    isPrototypeOf: (receiver: JsValue, args: readonly JsValue[]) => {
      let object = args[0] instanceof JsObject ? heap.getPrototypeOf(args[0]) : null;
      while (object !== null && object !== receiver) object = heap.getPrototypeOf(object);
      return object !== null;
    },
    valueOf: (receiver: JsValue) => receiver,
    toString: (receiver: JsValue) => {
      if (receiver === undefined) return "[object Undefined]";
      if (receiver === null) return "[object Null]";
      const tag = heap.get(receiver, Symbol.toStringTag);
      if (typeof tag === "string") return `[object ${tag}]`;
      if (!(receiver instanceof JsObject)) {
        const type = receiver instanceof Symbolic ? receiver.type : typeof receiver;
        return `[object ${type[0].toUpperCase()}${type.slice(1)}]`;
      }
      const className = isArray(receiver) ? "Array" : receiver.className;
      return `[object ${TAGGED.has(className) ? className : "Object"}]`;
    },
  });

  const functions = addConstructor(
    "Function",
    1,
    () => {
      throw heap.refuse("a function made from text");
    },
    Function,
  );
  functions.prototype.call = () => undefined;
  addMethods(functions.prototype, {
    call: (receiver, args) => heap.call(receiver, args[0], args.slice(1)),
    apply: (receiver, args) => heap.call(receiver, args[0], list(args[1])),
    bind: (receiver, args) => {
      const target = requireFunction(receiver);
      const bound = heap.createFunction(
        `bound ${String(heap.get(target, "name"))}`,
        0,
        (_receiver, inner, newTarget) =>
          newTarget === undefined
            ? heap.call(target, args[0], [...args.slice(1), ...inner])
            : heap.construct(target, [...args.slice(1), ...inner]),
      );
      bound.isConstructor = target.isConstructor;
      return bound;
    },
    toString: (receiver: JsValue) => {
      if (requireFunction(receiver).host === undefined) throw heap.refuse("a function's text");
      return `function ${String(heap.get(receiver, "name"))}() { [native code] }`;
    },
  });
  const isInstance = (constructor: JsValue, value: JsValue) => {
    const prototype = heap.get(constructor, "prototype");
    if (!(prototype instanceof JsObject)) throw heap.refuse("instanceof of a bound function");
    let object = value instanceof JsObject ? heap.getPrototypeOf(value) : null;
    while (object !== null && object !== prototype) object = heap.getPrototypeOf(object);
    return object !== null;
  };
  heap.defineHidden(
    functions.prototype,
    Symbol.hasInstance,
    heap.createFunction("[Symbol.hasInstance]", 1, (receiver, args) =>
      isInstance(receiver, args[0]),
    ),
  );

  const isEqual = (left: JsValue, right: JsValue) => heap.test(heap.equals(left, right));

  const findPosition = (array: JsValue, isFound: (value: JsValue, index: number) => boolean) => {
    for (let index = 0; index < getLength(array); index++) {
      if (isFound(heap.get(array, String(index)), index)) return index;
    }
    return -1;
  };

  const isTruthy = (value: JsValue) => heap.test(getTruth(value));

  const append = (array: JsValue, values: readonly JsValue[]) => {
    const length = getLength(array);
    for (const [index, value] of values.entries()) heap.set(array, String(length + index), value);
    heap.set(array, "length", length + values.length);
    return length + values.length;
  };

  const visit = (
    receiver: JsValue,
    args: readonly JsValue[],
    isDone: (result: JsValue, value: JsValue, index: number) => boolean,
  ) => {
    const callback = requireFunction(args[0]);
    const length = getLength(receiver);
    for (let index = 0; index < length; index++) {
      if (!heap.has(heap.getObject(receiver), String(index))) continue;
      const value = heap.get(receiver, String(index));
      if (isDone(heap.call(callback, args[1], [value, index, receiver]), value, index)) return true;
    }
    return false;
  };

  const requirePlainArray = (receiver: JsValue) => {
    if (receiver instanceof JsObject && receiver.className === "Array") {
      if (heap.getPrototypeOf(receiver) !== arrays.prototype) {
        throw heap.refuse("a method of a subclass of Array");
      }
    }
  };

  const requireOwnTarget = (target: JsObject | undefined, constructor: JsObject) => {
    if (target !== undefined && target !== constructor) {
      throw heap.refuse(`a subclass of ${String(heap.get(constructor, "name"))}`);
    }
  };

  const listFilled = (receiver: JsValue) => {
    const object = heap.getObject(receiver);
    const values = list(receiver);
    if (values.some((_value, index) => !heap.has(object, String(index)))) {
      throw heap.refuse("an array with a hole");
    }
    return values;
  };

  const arrays = addConstructor(
    "Array",
    1,
    (_receiver, args, newTarget) => {
      requireOwnTarget(newTarget, arrays.constructor);
      if (args.length !== 1 || typeof args[0] !== "number") return heap.createArray(args);
      const array = heap.createArray([]);
      heap.set(array, "length", args[0]);
      return array;
    },
    Array,
  );
  arrays.prototype.properties.set("length", {
    ...createDataProperty(0),
    isEnumerable: false,
    isConfigurable: false,
  });
  addMethods(arrays.constructor, {
    isArray: (_receiver, args) => isArray(args[0]),
    of: (receiver, args) => {
      requireOwnTarget(receiver instanceof JsObject ? receiver : undefined, arrays.constructor);
      return heap.createArray(args);
    },
    from: (receiver, args) => {
      requireOwnTarget(receiver instanceof JsObject ? receiver : undefined, arrays.constructor);
      const source = args[0];
      const values =
        typeof source === "string" || heap.get(source, Symbol.iterator) !== undefined
          ? [...iterate(heap, source)]
          : list(source);
      return heap.createArray(
        args[1] === undefined
          ? values
          : values.map((value, index) => heap.call(args[1], args[2], [value, index])),
      );
    },
  });
  addMethods(arrays.prototype, {
    push: (receiver, args) => append(receiver, args),
    pop: (receiver) => {
      const length = getLength(receiver);
      if (length === 0) return undefined;
      const value = heap.get(receiver, String(length - 1));
      heap.remove(requireObject(receiver), String(length - 1));
      heap.set(receiver, "length", length - 1);
      return value;
    },
    shift: (receiver) => {
      const values = listFilled(receiver);
      for (const [index, value] of values.slice(1).entries()) {
        heap.set(receiver, String(index), value);
      }
      if (values.length > 0) heap.set(receiver, "length", values.length - 1);
      return values[0];
    },
    unshift: (receiver, args) => {
      const values = [...args, ...listFilled(receiver)];
      for (const [index, value] of values.entries()) heap.set(receiver, String(index), value);
      heap.set(receiver, "length", values.length);
      return values.length;
    },
    slice: (receiver, args) => {
      requirePlainArray(receiver);
      const values = listFilled(receiver);
      return heap.createArray(values.slice(toCount(args[0], 0), toCount(args[1], values.length)));
    },
    concat: (receiver, args) => {
      requirePlainArray(receiver);
      return heap.createArray(
        [receiver, ...args].flatMap((value) =>
          value instanceof JsObject && value.className === "Array" ? listFilled(value) : [value],
        ),
      );
    },
    reverse: (receiver) => {
      for (const [index, value] of listFilled(receiver).reverse().entries()) {
        heap.set(receiver, String(index), value);
      }
      return receiver;
    },
    join: (receiver, args) =>
      list(receiver)
        .map((value) => (value === undefined || value === null ? "" : heap.toText(value)))
        .join(args[0] === undefined ? "," : heap.toText(args[0])),
    toString: (receiver: JsValue) => heap.call(heap.get(receiver, "join"), receiver, []),
    includes: (receiver, args) =>
      findPosition(
        receiver,
        (value) => isEqual(value, args[0]) || (Number.isNaN(value) && Number.isNaN(args[0])),
      ) >= 0,
    indexOf: (receiver, args) => {
      const start = toCount(args[1], 0);
      const first = start < 0 ? getLength(receiver) + start : start;
      return findPosition(receiver, (value, index) => index >= first && isEqual(value, args[0]));
    },
    findIndex: (receiver, args) =>
      findPosition(receiver, (value, index) =>
        isTruthy(heap.call(args[0], args[1], [value, index, receiver])),
      ),
    find: (receiver, args) => {
      const found = findPosition(receiver, (value, index) =>
        isTruthy(heap.call(args[0], args[1], [value, index, receiver])),
      );
      return found < 0 ? undefined : heap.get(receiver, String(found));
    },
    forEach: (receiver, args) => {
      visit(receiver, args, () => false);
      return undefined;
    },
    map: (receiver, args) => {
      requirePlainArray(receiver);
      const results = heap.createArray([]);
      visit(receiver, args, (result, _value, index) => {
        heap.set(results, String(index), result);
        return false;
      });
      heap.set(results, "length", getLength(receiver));
      return results;
    },
    filter: (receiver, args) => {
      requirePlainArray(receiver);
      const kept: JsValue[] = [];
      visit(receiver, args, (result, value) => {
        if (isTruthy(result)) kept.push(value);
        return false;
      });
      return heap.createArray(kept);
    },
    some: (receiver, args) => visit(receiver, args, isTruthy),
    every: (receiver, args) => !visit(receiver, args, (result) => !isTruthy(result)),
    reduce: (receiver, args) => {
      const values = listFilled(receiver);
      if (args.length < 2 && values.length === 0) {
        throw heap.createError("TypeError", "Reduce of empty array with no initial value");
      }
      const skipped = args.length < 2 ? 1 : 0;
      return values
        .slice(skipped)
        .reduce<JsValue>(
          (total, value, index) =>
            heap.call(args[0], undefined, [total, value, index + skipped, receiver]),
          skipped === 1 ? values[0] : args[1],
        );
    },
    keys: (receiver) => createIterator(heap, iterateBuiltin(heap, receiver, "keys")),
    values: (receiver) => createIterator(heap, iterateBuiltin(heap, receiver, "values")),
    entries: (receiver) => createIterator(heap, iterateBuiltin(heap, receiver, "entries")),
  });
  heap.defineHidden(arrays.prototype, Symbol.iterator, heap.get(arrays.prototype, "values"));

  const requireEntries = (value: JsValue) => {
    const object = requireObject(value);
    if (object.entries === undefined) {
      throw heap.createError("TypeError", "Method called on an incompatible receiver");
    }
    return object;
  };

  const setEntry = (map: JsObject, key: JsValue, value: JsValue) => {
    if (key instanceof Quotient) throw heap.refuse("a quotient as a key of a Map or a Set");
    const found = heap.findEntry(map, key);
    heap.touch(map);
    getPresent(map.entries).set(found === undefined ? key : found.key, value);
    return map;
  };

  const collectionMethods: Methods = {
    has: (receiver, args) => heap.findEntry(requireEntries(receiver), args[0]) !== undefined,
    delete: (receiver, args) => {
      const map = requireEntries(receiver);
      const found = heap.findEntry(map, args[0]);
      if (found === undefined) return false;
      heap.touch(map);
      return getPresent(map.entries).delete(found.key);
    },
  };
  const listMethods: Methods = {
    clear: (receiver) => {
      const map = requireEntries(receiver);
      heap.touch(map);
      getPresent(map.entries).clear();
      return undefined;
    },
    forEach: (receiver, args) => {
      for (const [key, value] of getPresent(requireEntries(receiver).entries)) {
        heap.call(args[0], args[1], [value, key, receiver]);
      }
      return undefined;
    },
    keys: (receiver) => createIterator(heap, iterateBuiltin(heap, receiver, "keys")),
    values: (receiver) => createIterator(heap, iterateBuiltin(heap, receiver, "values")),
    entries: (receiver) => createIterator(heap, iterateBuiltin(heap, receiver, "entries")),
  };
  const mapMethods: Methods = {
    get: (receiver, args) => {
      const map = requireEntries(receiver);
      const found = heap.findEntry(map, args[0]);
      return found === undefined ? undefined : getPresent(map.entries).get(found.key);
    },
    set: (receiver, args) => setEntry(requireEntries(receiver), args[0], args[1]),
  };
  const addCollection = (name: ObjectClass & Intrinsic, host: object, isMap: boolean) => {
    const isListed = !name.startsWith("Weak");
    const adder = isMap ? "set" : "add";
    const collection = addConstructor(
      name,
      0,
      constructOnly(name, (args, prototype) => {
        const created = heap.createObject(name, prototype);
        created.entries = new Map();
        if (args[0] === undefined || args[0] === null) return created;
        const add = heap.get(created, adder);
        for (const entry of iterate(heap, args[0])) {
          heap.call(add, created, isMap ? [heap.get(entry, "0"), heap.get(entry, "1")] : [entry]);
        }
        return created;
      }),
      host,
    );
    addMethods(collection.prototype, {
      ...collectionMethods,
      ...(isListed ? listMethods : {}),
      ...(isMap
        ? mapMethods
        : {
            add: (receiver: JsValue, args: readonly JsValue[]) =>
              setEntry(requireEntries(receiver), args[0], args[0]),
          }),
    });
    if (!isListed) return;
    addAccessor(
      collection.prototype,
      "size",
      (receiver) => getPresent(requireEntries(receiver).entries).size,
    );
    heap.defineHidden(
      collection.prototype,
      Symbol.iterator,
      heap.get(collection.prototype, isMap ? "entries" : "values"),
    );
  };
  addCollection("Map", Map, true);
  addCollection("Set", Set, false);
  addCollection("WeakMap", WeakMap, true);
  addCollection("WeakSet", WeakSet, false);

  const addStack = (error: JsObject) =>
    addAccessor(error, "stack", () => {
      throw heap.refuse("a stack trace");
    });
  const createThrowable: Construct = (args, prototype) => {
    const error = heap.createObject("Error", prototype);
    addStack(error);
    if (args[0] !== undefined) heap.defineHidden(error, "message", heap.toText(args[0]));
    if (args[1] instanceof JsObject && heap.has(args[1], "cause")) {
      heap.defineHidden(error, "cause", heap.get(args[1], "cause"));
    }
    return error;
  };
  const errors = addConstructor(
    "Error",
    1,
    (_receiver, args, newTarget) =>
      createThrowable(args, getNewPrototype(newTarget ?? errors.constructor, "Error")),
    Error,
  );
  heap.defineHidden(errors.prototype, "name", "Error");
  heap.defineHidden(errors.prototype, "message", "");
  addMethods(errors.prototype, {
    toString: (receiver: JsValue) =>
      `${heap.toText(heap.get(receiver, "name"))}: ${heap.toText(heap.get(receiver, "message"))}`,
  });
  addMethods(errors.constructor, {
    captureStackTrace: (_receiver, args) => {
      const target = requireObject(args[0]);
      heap.touch(target);
      addStack(target);
      return undefined;
    },
  });
  errors.constructor.properties.set("stackTraceLimit", createDataProperty(10));
  for (const name of ERRORS) {
    const error = addConstructor(
      name,
      1,
      (_receiver, args, newTarget) =>
        createThrowable(args, getNewPrototype(newTarget ?? error.constructor, name)),
      Reflect.get(globalThis, name),
    );
    error.constructor.prototype = errors.constructor;
    heap.defineHidden(error.prototype, "name", name);
    heap.defineHidden(error.prototype, "message", "");
  }

  const createProxy = (args: readonly JsValue[]) => {
    const target = requireObject(args[0]);
    const proxy = heap.createObject("Proxy", null);
    proxy.proxy = { target, handler: requireObject(args[1]) };
    if (target.call !== undefined) throw heap.refuse("a proxy of a function");
    return proxy;
  };
  const proxies = heap.createFunction("Proxy", 2, (_receiver, args, newTarget) => {
    if (newTarget === undefined) throw heap.createError("TypeError", "Proxy requires 'new'");
    return createProxy(args);
  });
  proxies.isConstructor = true;
  addMethods(proxies, {
    revocable: (_receiver, args) => {
      const proxy = createProxy(args);
      return heap.createPlain([
        ["proxy", proxy],
        [
          "revoke",
          heap.createFunction("", 0, () => {
            if (heap.isOld(proxy)) throw heap.refuse("a revoke of a proxy that outlives its step");
            proxy.isRevoked = true;
            return undefined;
          }),
        ],
      ]);
    },
  });
  heap.defineHidden(globals, "Proxy", proxies);

  const reflect = heap.createPlain();
  reflect.host = Reflect;
  addMethods(reflect, {
    ownKeys: (_receiver, args) => heap.createArray(heap.getKeys(requireObject(args[0]))),
    has: (_receiver, args) => heap.has(requireObject(args[0]), heap.toKey(args[1])),
    get: (_receiver, args) =>
      heap.get(requireObject(args[0]), heap.toKey(args[1]), args.length > 2 ? args[2] : args[0]),
    set: (_receiver, args) => {
      const object = requireObject(args[0]);
      return heap.trySet(
        object,
        heap.toKey(args[1]),
        args[2],
        args.length > 3 ? requireObject(args[3]) : object,
      );
    },
    getPrototypeOf: (_receiver, args) => heap.getPrototypeOf(requireObject(args[0])),
    getOwnPropertyDescriptor: (_receiver, args) => readDescriptor(requireObject(args[0]), args[1]),
    defineProperty: (_receiver, args) =>
      defineOne(requireObject(args[0]), heap.toKey(args[1]), args[2]),
    deleteProperty: (_receiver, args) => heap.remove(requireObject(args[0]), heap.toKey(args[1])),
    apply: (_receiver, args) => heap.call(args[0], args[1], list(args[2])),
    construct: (_receiver, args) =>
      heap.construct(args[0], list(args[1]), args.length > 2 ? args[2] : args[0]),
  });
  heap.defineHidden(globals, "Reflect", reflect);

  const symbols = addConstructor(
    "Symbol",
    0,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined) throw heap.refuse("a primitive's object");
      return Symbol(args[0] === undefined ? undefined : heap.toText(args[0]));
    },
    Symbol,
  );
  for (const name of WELL_KNOWN) heap.defineHidden(symbols.constructor, name, Symbol[name]);
  addMethods(symbols.constructor, {
    for: (_receiver, args) => Symbol.for(heap.toText(args[0])),
  });
  addMethods(symbols.prototype, { toString: (receiver: JsValue) => String(receiver) });

  const isInteger: Method = (_receiver, args) =>
    args[0] instanceof Symbolic ? args[0].type === "number" : Number.isInteger(args[0]);
  const refuseQuotient =
    (run: Method): Method =>
    (receiver, args) => {
      if (args.some((value) => value instanceof Quotient)) {
        throw heap.refuse("a quotient that may not be an integer: round it with Math.trunc");
      }
      return run(receiver, args);
    };
  const toNumber = (value: JsValue): JsValue => {
    const primitive = heap.toPrimitive(value, "number");
    if (typeof primitive === "symbol") {
      throw heap.createError("TypeError", "Cannot convert a Symbol value to a number");
    }
    if (isPrimitive(primitive)) return Number(primitive);
    return primitive instanceof Quotient ||
      (primitive instanceof Symbolic && primitive.type === "number")
      ? primitive
      : getArithmetic("+", primitive, 0, heap.node);
  };
  const numbers = addConstructor(
    "Number",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined) throw heap.refuse("a primitive's object");
      return args.length === 0 ? 0 : toNumber(args[0]);
    },
    Number,
  );
  addMethods(numbers.constructor, {
    isInteger: refuseQuotient(isInteger),
    isFinite: refuseQuotient((_receiver, args) =>
      args[0] instanceof Symbolic ? args[0].type === "number" : Number.isFinite(args[0]),
    ),
    isNaN: refuseQuotient((_receiver, args) => Number.isNaN(args[0])),
    isSafeInteger: refuseQuotient((receiver, args) => {
      if (!(args[0] instanceof Symbolic)) return Number.isSafeInteger(args[0]);
      if (isInteger(receiver, args) !== true) return false;
      const isLarge = getRelation(">", args[0], LARGEST_SAFE, heap.node);
      return !heap.test(isLarge) && getRelation(">=", args[0], -LARGEST_SAFE, heap.node);
    }),
  });
  addMethods(numbers.prototype, { valueOf: (receiver: JsValue) => receiver });
  addHostMethods(numbers.constructor, Number, true);
  addHostMethods(numbers.prototype, Number.prototype, false);
  addMethods(globals, {
    isNaN: refuseQuotient((_receiver, args) => Number.isNaN(toNumber(args[0]))),
    isFinite: refuseQuotient((_receiver, args) => {
      const number = toNumber(args[0]);
      return number instanceof Symbolic || Number.isFinite(number);
    }),
  });

  const booleans = addConstructor(
    "Boolean",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined) throw heap.refuse("a primitive's object");
      return getTruth(args[0]);
    },
    Boolean,
  );
  addMethods(booleans.prototype, { valueOf: (receiver: JsValue) => receiver });
  const strings = addConstructor(
    "String",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined) throw heap.refuse("a primitive's object");
      if (args.length === 0) return "";
      if (args[0] instanceof Symbolic && args[0].type === "string") return args[0];
      return typeof args[0] === "symbol" ? String(args[0]) : heap.toText(args[0]);
    },
    String,
  );
  addMethods(strings.prototype, { valueOf: (receiver: JsValue) => receiver });
  addHostMethods(strings.constructor, String, true);
  addHostMethods(strings.prototype, String.prototype, false);
  const integers = addConstructor(
    "BigInt",
    1,
    (_receiver, args) => {
      const value = args[0];
      if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
        return runHost("BigInt", () => BigInt(value));
      }
      if (typeof value === "bigint") return value;
      throw heap.refuse("a BigInt that depends on the state");
    },
    BigInt,
  );
  addHostMethods(integers.prototype, BigInt.prototype, false);

  const math = heap.createPlain();
  const isFiniteTerm = (value: JsValue) => getIntegerTerm(value) !== undefined;
  const getExtremum = (name: "max" | "min") => {
    const helper = name === "max" ? "Max" : "Min";
    const identity = Math[name]();
    return (_receiver: JsValue, args: readonly JsValue[]): JsValue =>
      args.map(toNumber).reduce<JsValue>((left, right) => {
        if (typeof left === "number" && typeof right === "number") return Math[name](left, right);
        if (Number.isNaN(left) || Number.isNaN(right)) return NaN;
        if (left === -identity || right === -identity) return -identity;
        if (left === identity) return right;
        if (right === identity) return left;
        if (!isFiniteTerm(left) || !isFiniteTerm(right)) {
          throw heap.refuse(`Math.${name} of a number that may not be an integer`);
        }
        return new Symbolic(
          "number",
          getApplication(helper, [
            getPresent(getIntegerTerm(left)),
            getPresent(getIntegerTerm(right)),
          ]),
        );
      }, identity);
  };
  const getRounding =
    (rounding: Rounding): Method =>
    (_receiver, args) => {
      const value = toNumber(args[0]);
      return value instanceof Symbolic || value instanceof Quotient
        ? getRounded(rounding, value, heap.node)
        : Math[rounding](Number(value));
    };
  addMethods(math, {
    max: getExtremum("max"),
    min: getExtremum("min"),
    trunc: getRounding("trunc"),
    floor: getRounding("floor"),
    ceil: getRounding("ceil"),
    round: refuseQuotient((_receiver, args) => {
      const value = toNumber(args[0]);
      return value instanceof Symbolic ? value : Math.round(Number(value));
    }),
    abs: refuseQuotient((_receiver, args) => {
      const value = toNumber(args[0]);
      return value instanceof Symbolic
        ? new Symbolic("number", getApplication("Abs", [value.value]))
        : Math.abs(Number(value));
    }),
  });
  math.host = Math;
  addHostMethods(math, Math, true);
  heap.defineHidden(globals, "Math", math);

  const createPattern = (source: string, flags: string) => {
    const pattern = heap.createObject("RegExp", heap.getPrototype("RegExp"));
    pattern.properties.set("lastIndex", {
      ...createDataProperty(0),
      isEnumerable: false,
      isConfigurable: false,
    });
    pattern.pattern = runHost("RegExp", () => new RegExp(source, flags));
    return pattern;
  };
  const getPattern = (value: JsValue) => {
    if (value instanceof JsObject && value.pattern !== undefined) return value.pattern;
    throw heap.createError("TypeError", "a value is not a RegExp");
  };
  const patterns = addConstructor(
    "RegExp",
    2,
    (_receiver, args, newTarget) => {
      requireOwnTarget(newTarget, patterns.constructor);
      const source = args[0];
      const isPattern = source instanceof JsObject && source.pattern !== undefined;
      return createPattern(
        isPattern ? getPattern(source).source : source === undefined ? "" : heap.toText(source),
        args[1] === undefined ? (isPattern ? getPattern(source).flags : "") : heap.toText(args[1]),
      );
    },
    RegExp,
  );
  addAccessor(patterns.prototype, "source", (receiver) => getPattern(receiver).source);
  addAccessor(patterns.prototype, "flags", (receiver) => getPattern(receiver).flags);
  addMethods(patterns.prototype, {
    test: (receiver, args) => {
      const pattern = getPattern(receiver);
      if (pattern.global || pattern.sticky) throw heap.refuse("a match of a global RegExp");
      return pattern.test(heap.toText(args[0]));
    },
  });

  addHostMethods(globals, { parseInt, parseFloat }, true);
  for (const [name, value] of [
    ["undefined", undefined],
    ["NaN", NaN],
    ["Infinity", Infinity],
    ["globalThis", globals],
    ["global", globals],
  ] as const) {
    heap.defineHidden(globals, name, value);
  }
  const environment = heap.createPlain(nodeEnv === undefined ? [] : [["NODE_ENV", nodeEnv]]);
  environment.host = process.env;
  const hostProcess = heap.createPlain([["env", environment]]);
  hostProcess.host = process;
  heap.defineHidden(globals, "process", hostProcess);

  const createArguments = (args: readonly JsValue[]) => {
    const created = heap.createObject("Arguments", heap.getPrototype("Object"));
    for (const [index, value] of args.entries()) {
      created.properties.set(String(index), createDataProperty(value));
    }
    heap.defineHidden(created, "length", args.length);
    heap.defineHidden(created, Symbol.iterator, heap.get(arrays.prototype, "values"));
    return created;
  };

  return { globals, createArguments, createPattern, toNumber };
};
