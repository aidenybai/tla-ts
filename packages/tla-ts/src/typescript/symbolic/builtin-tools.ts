import { createTextCalls } from "./text-calls";
import { TlaTypeScriptError } from "../../errors";
import { isError } from "../../realm-checks";
import { Thrown, type ErrorName, type Heap, type Intrinsic } from "./heap";
import { iterate } from "./iteration";
import { UNKNOWN_TEXT } from "./text-parts";
import {
  type KnownKey,
  TextKey,
  createDataProperty,
  isIncomplete,
  isPrimitive,
  isUnknown,
  JsObject,
  PrivateName,
  Quotient,
  Symbolic,
  type Call,
  type JsValue,
  type SymbolicType,
} from "./values";

export type Method = (receiver: JsValue, args: readonly JsValue[]) => JsValue;

export interface Methods {
  readonly [name: string]: Method;
}

export const isNumber = (value: JsValue) =>
  typeof value === "number" ||
  value instanceof Quotient ||
  (value instanceof Symbolic && value.type === "number");

export type Construct = (args: readonly JsValue[], prototype: JsObject) => JsValue;

const HOST_ERRORS: readonly ErrorName[] = ["TypeError", "RangeError", "SyntaxError", "URIError"];

// V8 throws this RangeError for the interpreter's own calls, which the program doesn't make.
const STACK_OVERFLOW = "Maximum call stack size exceeded";

const MOST_NESTED = 100;

const VARYING = /^random$|locale/i;

const TEXT_METHODS = new Map<string, SymbolicType>([
  ["charAt", "string"],
  ["concat", "string"],
  ["endsWith", "boolean"],
  ["includes", "boolean"],
  ["indexOf", "number"],
  ["lastIndexOf", "number"],
  ["slice", "string"],
  ["startsWith", "boolean"],
  ["substring", "string"],
  ["toLowerCase", "string"],
  ["toUpperCase", "string"],
  ["trim", "string"],
  ["trimEnd", "string"],
  ["trimStart", "string"],
]);

/** What the models of JavaScript's own objects share. */
export type Tools = ReturnType<typeof createTools>;

export const createTools = (heap: Heap, globals: JsObject) => {
  const texts = createTextCalls(heap);
  heap.readUnit = texts.getUnit;

  const requireObject = (given: JsValue): JsObject => {
    const value = heap.toUnderlying(given);
    if (value === given && heap.isObject(value)) return value;
    throw heap.createError("TypeError", "a value is not an object");
  };

  const isComplete = (object: JsObject | null) => {
    for (
      let inner: JsObject | null = object;
      inner !== null;
      inner = inner.proxy?.target ?? inner.prototype
    ) {
      if (isIncomplete(inner)) return false;
    }
    return true;
  };

  const requireComplete = (object: JsObject | null) => {
    if (!isComplete(object)) {
      throw heap.refuse("an object that may have more properties than its type lists");
    }
  };

  const requireData = (object: JsObject) => {
    requireComplete(object);
    const isRunningCode =
      object.proxy !== undefined ||
      [...object.properties.values()].some((property) => property.kind === "accessor");
    if (isRunningCode) throw heap.refuse("a list that runs code as it is read");
  };

  const requireFunction = (value: JsValue): JsObject => {
    if (heap.isObject(value) && heap.testFunction(value)) return value;
    throw heap.createError("TypeError", "a value is not a function");
  };

  const toCount = (value: JsValue, missing: number) =>
    value === undefined
      ? missing
      : Math.trunc(heap.toKnownNumber(value, "an index that depends on the state")) || 0;

  const getLength = (value: JsValue) => toCount(heap.get(value, "length"), 0);

  const list = (value: JsValue): JsValue[] =>
    value === undefined || value === null
      ? []
      : Array.from({ length: getLength(value) }, (_value, index) => heap.get(value, String(index)));

  const addMethods = (object: JsObject, methods: Methods) => {
    for (const [name, method] of Object.entries(methods)) {
      heap.defineHidden(
        object,
        name,
        heap.createFunction(name, method.length, method, () => [object]),
      );
    }
  };

  const addAccessor = (object: JsObject, key: KnownKey, get: Method) =>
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
      if (error instanceof Thrown || error instanceof TlaTypeScriptError) throw error;
      if (!isError(error) || error.message === STACK_OVERFLOW) throw error;
      const known = HOST_ERRORS.find((inner) => inner === error.name);
      if (known === undefined) throw heap.refuse(`${name}, which throws: ${error.message}`);
      const thrown = heap.createError(known, error.message);
      const created = requireObject(thrown.value);
      let last = created;
      let prototype: object = Object.getPrototypeOf(error);
      while (!Object.hasOwn(prototype, "name")) {
        const hosted = heap.getHosted(prototype, `the prototype of Node's ${known}`);
        last.prototype = hosted;
        last = hosted;
        prototype = Object.getPrototypeOf(prototype);
      }
      last.prototype = heap.getPrototype(known);
      const properties = created.properties;
      for (const key of Reflect.ownKeys(error)) {
        const property =
          properties.get(key) ?? createDataProperty(fromHost(Reflect.get(error, key)));
        properties.delete(key);
        properties.set(key, property);
      }
      throw thrown;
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
    const prototype: unknown = Object.getPrototypeOf(value);
    if (typeof value !== "object" || (prototype !== Object.prototype && prototype !== null)) {
      throw heap.refuseValue("a call of one of JavaScript's own functions that makes an object");
    }
    const object = heap.createObject(
      "Object",
      prototype === null ? null : heap.getPrototype("Object"),
    );
    for (const [key, part] of Object.entries(value)) {
      object.properties.set(key, createDataProperty(fromHost(part)));
    }
    return object;
  };

  const copyArray = (array: JsObject, depth: number) =>
    Object.defineProperty(
      list(array).map((inner) => toHost(inner, depth + 1)),
      Symbol.iterator,
      { value: () => Iterator.from(iterate(heap, array)).map((inner) => toHost(inner, depth + 1)) },
    );

  const addParts = (copy: object, object: JsObject, depth: number) => {
    for (const key of heap.getKeys(object)) {
      if (key instanceof TextKey) throw heap.refuseValue(UNKNOWN_TEXT);
      const get = () => {
        const part = toHost(heap.get(object, key), depth + 1);
        addParts(copy, object, depth);
        return part;
      };
      Object.defineProperty(copy, key, { get, enumerable: true, configurable: true });
    }
    return copy;
  };

  const copyObject = (object: JsObject, depth: number) => {
    if (object.className !== "Object" || object.proxy !== undefined) {
      throw heap.refuseValue("a call of one of JavaScript's own functions with an object");
    }
    return addParts({}, object, depth);
  };

  const toHost = (value: JsValue, depth = 0): unknown => {
    const concrete = heap.toConcrete(value);
    if (!(concrete instanceof JsObject)) return concrete;
    if (concrete.host !== undefined) return concrete.host;
    if (concrete.typed !== undefined) return concrete.typed.elements;
    if (concrete.className === "Date") return new Date(concrete.time);
    if (depth >= MOST_NESTED) {
      throw heap.refuseValue("a call of one of JavaScript's own functions with an object");
    }
    const made =
      concrete.className === "Array" ? copyArray(concrete, depth) : copyObject(concrete, depth);
    let holder: JsObject | null = concrete;
    while (holder !== null && !heap.isBuiltin(holder)) {
      for (const key of holder.properties.keys()) {
        if (key instanceof TextKey) throw heap.refuseValue(UNKNOWN_TEXT);
        if (key instanceof PrivateName || key === "constructor" || Object.hasOwn(made, key)) {
          continue;
        }
        const get = () => toHost(heap.get(concrete, key), depth + 1);
        Object.defineProperty(made, key, { get, configurable: true });
      }
      holder = heap.getPrototypeOf(holder);
    }
    return made;
  };

  const isPattern = (value: JsObject) => {
    const matcher = heap.get(value, Symbol.match);
    return matcher === undefined ? value.pattern !== undefined : heap.test(heap.readTruth(matcher));
  };

  const getHeld = (value: JsValue) => {
    if (!(value instanceof JsObject)) return value;
    if (value.primitive !== undefined) return value.primitive;
    if (isIncomplete(value)) throw heap.refuse("the primitive that an object may hold");
    throw heap.createError(
      "TypeError",
      "a method of a primitive called on an object that holds none",
    );
  };

  const addHostMethods = (
    object: JsObject,
    host: object,
    isStatic: boolean,
    resultType?: SymbolicType,
  ) => {
    for (const name of Object.getOwnPropertyNames(host)) {
      if (object.properties.has(name) || VARYING.test(name) || name === "raw") continue;
      const method: unknown = Reflect.get(host, name);
      if (typeof method === "number" && isStatic) heap.defineHidden(object, name, method);
      if (typeof method !== "function") continue;
      const isTextMethod = host === String.prototype && name !== "toString" && name !== "valueOf";
      heap.defineHidden(
        object,
        name,
        heap.createFunction(name, method.length, (receiver, args) => {
          const textType =
            !isStatic && receiver instanceof Symbolic && receiver.type === "string"
              ? TEXT_METHODS.get(name)
              : undefined;
          const call =
            host === String.prototype && heap.isText(receiver) ? texts.calls.get(name) : undefined;
          if (
            call !== undefined &&
            [receiver, ...args].some((value) => value instanceof Symbolic) &&
            [receiver, ...args].every(
              (value) => isPrimitive(value) || (value instanceof Symbolic && !isUnknown(value)),
            )
          ) {
            for (const value of [receiver, ...args]) {
              if (value instanceof Symbolic) heap.followText(value);
            }
            const samples = args.map((value) =>
              isPrimitive(value) ? value : value instanceof Symbolic && heap.isText(value) ? "" : 0,
            );
            runHost(name, () => Reflect.apply(method, "", samples));
            return call(receiver, args);
          }
          if (
            textType !== undefined &&
            args.every((value) => isPrimitive(value) || heap.isText(value))
          ) {
            for (const value of [receiver, ...args]) {
              if (value instanceof Symbolic) heap.followText(value);
            }
            const samples = args.map((value) => (isPrimitive(value) ? value : ""));
            runHost(name, () => Reflect.apply(method, "", samples));
            return heap.createUnknown(textType);
          }
          const given = args[0];
          if (
            (method === parseInt || method === parseFloat) &&
            given instanceof Symbolic &&
            heap.isText(given) &&
            !isUnknown(given) &&
            isPrimitive(args[1])
          ) {
            return texts.parseNumber(name, given, args[1]);
          }
          const isFormatting =
            host === Number.prototype && name === "toFixed" && args.every(isPrimitive);
          if (
            isFormatting &&
            receiver instanceof Symbolic &&
            receiver.type === "number" &&
            !isUnknown(receiver)
          ) {
            runHost(name, () => Reflect.apply(method, 0, args));
            return texts.formatNumber(receiver, args);
          }
          const what = `${name} of a value that depends on the state`;
          const source = isStatic
            ? host
            : isTextMethod && receiver instanceof JsObject
              ? heap.toText(receiver)
              : heap.toConcrete(getHeld(receiver), what);
          if (resultType !== undefined && args.some(isUnknown))
            return heap.createUnknown(resultType);
          const inputs = args.map((value) =>
            value instanceof JsObject
              ? {
                  get [Symbol.match]() {
                    return isPattern(value);
                  },
                  [Symbol.toPrimitive]: (hint: "default" | "number" | "string") =>
                    heap.toConcrete(heap.toPrimitive(value, hint), what),
                }
              : heap.toConcrete(value, what),
          );
          if (!isStatic && (receiver === undefined || receiver === null)) {
            throw heap.createError("TypeError", `${name} called on null or undefined`);
          }
          const result: unknown = runHost(name, () => Reflect.apply(method, source, inputs));
          return fromHost(result);
        }),
      );
    }
  };

  const addValueOf = (prototype: JsObject, isOwn: (value: JsValue) => boolean) =>
    addMethods(prototype, {
      valueOf: (receiver: JsValue) => {
        const held = getHeld(receiver);
        if (isOwn(held)) return held;
        throw heap.createError("TypeError", "valueOf called on an incompatible receiver");
      },
    });

  const addToPrimitive = (prototype: JsObject, run: Call) => {
    prototype.properties.set(Symbol.toPrimitive, {
      ...createDataProperty(heap.createFunction("[Symbol.toPrimitive]", 1, run)),
      isWritable: false,
      isEnumerable: false,
    });
  };

  const addConstructor = (name: Intrinsic, length: number, run: Call, host: object) => {
    const constructor = heap.createFunction(name, length, run);
    const prototype = heap.getPrototype(name);
    constructor.isConstructor = true;
    heap.bindHost(constructor, host);
    if (Object.hasOwn(host, Symbol.species)) {
      addAccessor(constructor, Symbol.species, (receiver) => receiver);
    }
    constructor.properties.set("prototype", {
      kind: "data",
      value: prototype,
      isWritable: false,
      isEnumerable: false,
      isConfigurable: false,
    });
    const hostPrototype: unknown = Reflect.get(host, "prototype");
    if (
      typeof hostPrototype === "function" ||
      (typeof hostPrototype === "object" && hostPrototype !== null)
    ) {
      heap.bindHost(prototype, hostPrototype);
    }
    heap.defineHidden(prototype, "constructor", constructor);
    heap.defineHidden(globals, name, constructor);
    return { constructor, prototype };
  };

  const getNewPrototype = (newTarget: JsObject, name: Intrinsic) => {
    const prototype = heap.get(newTarget, "prototype");
    return heap.isObject(prototype) ? prototype : heap.getPrototype(name);
  };

  const constructOnly =
    (name: Intrinsic, construct: Construct): Call =>
    (_receiver, args, newTarget) => {
      if (newTarget === undefined) {
        throw heap.createError("TypeError", `Constructor ${name} requires 'new'`);
      }
      return construct(args, getNewPrototype(newTarget, name));
    };

  return {
    requireObject,
    isComplete,
    requireComplete,
    requireData,
    requireFunction,
    toCount,
    getLength,
    list,
    addMethods,
    addAccessor,
    runHost,
    fromHost,
    toHost,
    isPattern,
    getHeld,
    texts,
    addHostMethods,
    addValueOf,
    addToPrimitive,
    addConstructor,
    getNewPrototype,
    constructOnly,
  };
};
