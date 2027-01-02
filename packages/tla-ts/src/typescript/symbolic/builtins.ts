import { getPresent } from "../../get-present";
import { getLiveHostNavigator } from "../host-env";
import { STATE_MODULE } from "../../contracts/lowered-tags";
import { getApplication } from "../proof-values";
import {
  askUnknown,
  createUnknownTest,
  getArithmetic,
  getRelation,
  getRounded,
  negate,
  type Rounding,
} from "./arithmetic";
import {
  getKeyValue,
  listNothing,
  Thrown,
  type ErrorName,
  type Heap,
  type Intrinsic,
} from "./heap";
import { createTools, isNumber, type Construct, type Method, type Methods } from "./builtin-tools";
import {
  addIterator,
  closeAfter,
  iterate,
  iterateBuiltin,
  listElements,
  readEntries,
  visitValues,
} from "./iteration";
import { addIteratorHelpers } from "./iterator-helpers";
import {
  createDataProperty,
  getIntegerTerm,
  getTypeName,
  hasSameKey,
  isFromCaller,
  isMaybeProxy,
  isOfOpenKind,
  isOpaque,
  isStoredKey,
  isPrimitive,
  isSame,
  isUnknown,
  JsObject,
  Quotient,
  Symbolic,
  type Binding,
  type JsValue,
  type Key,
  type ObjectClass,
} from "./values";
import { ask, isListLength, isRevokedProxy } from "./unknown-samples";
import { addDates } from "./dates";
import { addUrls } from "./urls";
import { addHostObjects } from "./host-objects";
import { addJson } from "./json";
import { setLazily } from "./opened-values";
import { addPatterns } from "./patterns";
import { addTypedArrays } from "./typed-arrays";

const ERRORS: readonly ErrorName[] = [
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
];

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
  "Date",
]);

const LARGEST_SAFE = Number.MAX_SAFE_INTEGER;

const MOST_SPREAD = 100_000;

/** Makes JavaScript's global object, with what tla-ts models of the host's own. */
export const createGlobals = (
  heap: Heap,
  nodeEnv: string | undefined,
  compile: (texts: readonly string[]) => JsValue,
) => {
  const globals = heap.createObject("Object", heap.getPrototype("Object"));
  heap.bindHost(globals, globalThis);
  const tools = createTools(heap, globals);

  const getEnumerable = (value: JsValue): [JsValue, JsValue][] => {
    if (heap.isText(value)) {
      const text = heap.toText(value);
      return Array.from({ length: text.length }, (_value, index) => [String(index), text[index]]);
    }
    if (value === undefined || value === null) {
      throw heap.createError("TypeError", "Cannot convert undefined or null to object");
    }
    if (!(value instanceof JsObject)) return [];
    return heap.getKeys(value).flatMap((key): [JsValue, JsValue][] => {
      if (typeof key === "symbol" || heap.getOwn(value, key)?.isEnumerable !== true) return [];
      return [[getKeyValue(key), heap.get(value, key)]];
    });
  };

  const listHeld = (value: JsValue) => {
    if (!(value instanceof JsObject) || !heap.isHeld(value)) return undefined;
    heap.readUnknownKeys(value);
    return getPresent(heap.createUnknownList)(`the keys of ${heap.getLabel(value)}`, []);
  };

  const isPlainTarget = (target: JsObject) =>
    target.className === "Object" &&
    target.call === undefined &&
    target.proxy === undefined &&
    target.opened === undefined &&
    target.isExtensible &&
    target.prototype === heap.getPrototype("Object") &&
    [...target.properties.values()].every(
      (one) => one.kind === "data" && one.isWritable && one.isEnumerable && one.isConfigurable,
    );

  const copyProperties = (target: JsObject, source: JsValue) => {
    if (heap.isText(source)) {
      if (heap.test(heap.equals(source, ""))) return;
      const first = source instanceof Symbolic ? heap.getOwn(target, "0") : undefined;
      if (first?.kind === "data" && !first.isWritable) {
        throw heap.createError("TypeError", "Cannot assign to read only property '0'");
      }
      for (const [key, value] of getEnumerable(source)) heap.set(target, heap.toKey(key), value);
    }
    if (!(source instanceof JsObject)) return;
    if (source.unknownKeys !== undefined || heap.isHeld(source)) {
      if (!isPlainTarget(target)) {
        throw heap.refuse(
          `a copy of the keys of ${source.unknownKeys?.source ?? heap.getLabel(source)}, which may set a prototype or run a setter`,
        );
      }
      heap.copyUnknownKeys(target, source);
      target.unknownKeys = { ...getPresent(target.unknownKeys), isPrototypeUnknown: true };
    }
    for (const key of heap.getCopiedKeys(source)) {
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
        tools.requireObject(descriptor),
        object.proxy === undefined ? heap.findOwn(object, key) : undefined,
      ),
    );

  const requireDefined = (isDefined: boolean, key: Key) => {
    if (!isDefined) throw heap.createError("TypeError", `Cannot redefine property: ${String(key)}`);
  };

  const defineAll = (object: JsObject, descriptors: JsValue) => {
    if (descriptors instanceof Symbolic && heap.isText(descriptors)) {
      if (heap.test(heap.equals(descriptors, ""))) return object;
      throw heap.createError("TypeError", "Property description must be an object");
    }
    const source = requireOwner(descriptors);
    for (const key of heap.getKeys(source)) {
      if (heap.getOwn(source, key)?.isEnumerable !== true) continue;
      requireDefined(defineOne(object, key, heap.get(source, key)), key);
    }
    return object;
  };

  const requireKnownObject = (value: JsValue): JsObject => {
    heap.requireDescribed(value);
    return tools.requireObject(value);
  };

  const requireOwner = (value: JsValue): JsObject => {
    if (value === undefined || value === null || isOpaque(value)) return tools.requireObject(value);
    return toObject(value, "the own properties of a string that depends on the state");
  };

  const readDescriptor = (value: JsValue, key: JsValue) => {
    const object = requireOwner(value);
    heap.requireKnownLock(object);
    const property = heap.findOwn(object, heap.toKey(key));
    return property === undefined ? undefined : heap.createDescriptor(property);
  };

  const setPrototype = (value: JsValue, prototype: JsValue) => {
    if (isMaybeProxy(value)) heap.runHiddenCode("what a write of a prototype throws");
    if (value instanceof JsObject && value.prototype !== prototype) {
      if (value.proxy !== undefined) throw heap.refuse("a write of a proxy's prototype");
      if (!value.isExtensible) throw heap.createError("TypeError", "The object is not extensible");
      const parent = prototype instanceof JsObject ? prototype : null;
      for (let link = parent; link !== null && link.proxy === undefined; link = link.prototype) {
        if (link === value) throw heap.createError("TypeError", "Cyclic __proto__ value");
      }
      heap.touch(value);
      if (value.opened !== undefined) heap.noteRestricted();
      value.prototype = parent;
    }
    return value;
  };

  const askIdentity = (value: JsValue, compared: JsValue) =>
    isOpaque(value) && isPrimitive(compared)
      ? [ask(value.key, (held) => Object.is(isStoredKey(value) && held === 0 ? 0 : held, compared))]
      : [];

  const mayBeZeroOrNaN = (value: JsValue) =>
    isOpaque(value) || (getTypeName(value) === "number" && (!isPrimitive(value) || !value));

  const isSameValue = (left: JsValue, right: JsValue): JsValue => {
    if (isPrimitive(left) && isPrimitive(right)) return Object.is(left, right);
    if (isSame(left, right)) return true;
    if (hasSameKey(left, right)) {
      return negate(askUnknown("is -0", left, (value) => Object.is(value, -0)));
    }
    if ((isOpaque(left) || isOpaque(right)) && mayBeZeroOrNaN(left) && mayBeZeroOrNaN(right)) {
      const names = [left, right]
        .map((value) =>
          Object.is(value, -0)
            ? "number -0"
            : isOpaque(value)
              ? value.value.text
              : heap.getLabel(value),
        )
        .sort();
      return heap.getUnknown(names.join(" is the same value as "), "isSame", [
        ...askIdentity(left, right),
        ...askIdentity(right, left),
      ]);
    }
    const isEqual = heap.equals(left, right);
    const term = getIntegerTerm(left);
    if (term === undefined || getIntegerTerm(right) === undefined || !heap.test(isEqual)) {
      return isEqual;
    }
    return (
      !heap.test(heap.equals(left, 0)) || heap.isNegativeZero(left) === heap.isNegativeZero(right)
    );
  };

  const askArray = (value: JsValue): JsValue => {
    let current = value;
    for (;;) {
      heap.requireDescribed(current);
      if (!(current instanceof JsObject)) return false;
      if (isOfOpenKind(current)) return heap.askList(current);
      if (current.proxy === undefined) return current.className === "Array";
      current = current.proxy.target;
    }
  };

  const isArray = (value: JsValue) => heap.test(askArray(value));

  const toObject = (value: JsValue, what: string) => {
    const prototype = heap.getObject(value);
    if (value instanceof JsObject) return value;
    const wrapper = heap.createObject("Wrapper", prototype);
    wrapper.primitive = heap.isText(value) ? heap.toConcrete(value, what) : value;
    const text = wrapper.primitive;
    if (typeof text !== "string") return wrapper;
    for (let index = 0; index < text.length; index++) {
      wrapper.properties.set(String(index), {
        ...createDataProperty(text[index]),
        isWritable: false,
        isConfigurable: false,
      });
    }
    wrapper.properties.set("length", {
      ...createDataProperty(text.length),
      isWritable: false,
      isEnumerable: false,
      isConfigurable: false,
    });
    return wrapper;
  };

  const createUnlisted = (className: ObjectClass, source: string) => {
    const object = heap.createObject(className, heap.getPrototype("Object"));
    object.unknownKeys = { source, missing: new Set(), isPrototypeUnknown: true };
    return object;
  };

  const wrapPrimitive = (value: JsValue) => {
    if (!isOpaque(value) && !(value instanceof Symbolic && heap.isText(value))) {
      return toObject(value, "the object of a string that depends on the state");
    }
    const wrapper = createUnlisted("Wrapper", "the object of a primitive");
    wrapper.primitive = value;
    return wrapper;
  };

  const askHidden = (value: JsValue, name: string) => {
    heap.requireOfAnyKind(value);
    heap.runHiddenCode(`what ${name} throws`);
    return heap.createUnknown("boolean");
  };

  const objects = tools.addConstructor(
    "Object",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined && newTarget !== objects.constructor) {
        return heap.createObject("Object", tools.getNewPrototype(newTarget, "Object"));
      }
      const value = heap.toUnderlying(args[0]);
      if (heap.testObject(value)) return value;
      return heap.isNullish(value) ? heap.createPlain() : wrapPrimitive(value);
    },
    Object,
  );
  tools.addMethods(objects.constructor, {
    assign: (_receiver, args) => {
      const target = requireOwner(args[0]);
      for (const source of args.slice(1)) copyProperties(target, source);
      return target;
    },
    keys: (_receiver, args) =>
      listHeld(args[0]) ??
      (heap.hasUnknownHostKeys(args[0]) && heap.createUnknownList !== undefined
        ? heap.createUnknownList("the keys of one of JavaScript's own objects", [])
        : heap.createArray(getEnumerable(args[0]).map((entry) => entry[0]))),
    values: (_receiver, args) =>
      listHeld(args[0]) ?? heap.createArray(getEnumerable(args[0]).map((entry) => entry[1])),
    entries: (_receiver, args) =>
      listHeld(args[0]) ??
      heap.createArray(getEnumerable(args[0]).map((entry) => heap.createArray(entry))),
    fromEntries: (_receiver, args) => {
      const entries: [Key, JsValue][] = [];
      const values = iterate(heap, args[0]);
      const next = () => {
        try {
          return values.next();
        } catch (error) {
          // V8 also closes an iterator that fails here, and the specification doesn't
          const isClosed =
            error instanceof Thrown &&
            heap.test(heap.getUnknown("Object.fromEntries closes a failed iterator", "isClosed"));
          if (!isClosed) throw error;
          return closeAfter({ next, return: values.close }, () => {
            throw error;
          });
        }
      };
      visitValues({ next, return: values.return }, (entry) => {
        const pair = requireKnownObject(entry);
        const key = heap.get(pair, "0");
        const value = heap.get(pair, "1");
        entries.push([heap.toKey(key), value]);
      });
      return heap.createPlain(entries);
    },
    freeze: (_receiver, args) => heap.freeze(args[0]),
    seal: (_receiver, args) => heap.seal(args[0]),
    isFrozen: (_receiver, args) => {
      const value = heap.toUnderlying(args[0]);
      if (value instanceof JsObject && heap.results.isResult(value) && heap.isLocked(value)) {
        return true;
      }
      if (heap.isPossibleProxy(value)) heap.runHiddenCode("what Object.isFrozen throws");
      if (!isOpaque(value)) return !(value instanceof JsObject) || heap.isFrozen(value);
      return (
        heap.isFrozenArgument(value) ||
        !heap.testObject(value) ||
        askHidden(value, "Object.isFrozen")
      );
    },
    isExtensible: (_receiver, args) => {
      const value = heap.toUnderlying(args[0]);
      if (!(value instanceof JsObject)) return false;
      if (isMaybeProxy(value)) return askHidden(value, "Object.isExtensible");
      if (value.proxy !== undefined) throw heap.refuse("Object.isExtensible of a proxy");
      heap.requireKnownLock(value);
      return value.isExtensible;
    },
    create: (_receiver, args) => {
      const prototype = args[0];
      heap.requireOfAnyKind(prototype);
      const object =
        isOpaque(prototype) && heap.testObject(prototype)
          ? createUnlisted("Object", "an object with an unknown prototype")
          : heap.createObject("Object", prototype === null ? null : tools.requireObject(prototype));
      return args[1] === undefined ? object : defineAll(object, args[1]);
    },
    getPrototypeOf: (_receiver, args) => {
      if (isOpaque(args[0]) || isMaybeProxy(args[0])) return heap.readHiddenPrototype(args[0]);
      return args[0] instanceof JsObject ? heap.getPrototypeOf(args[0]) : heap.getObject(args[0]);
    },
    setPrototypeOf: (_receiver, args) => {
      if (args[0] === undefined || args[0] === null) {
        throw heap.createError("TypeError", "Object.setPrototypeOf called on null or undefined");
      }
      return setPrototype(args[0], args[1] === null ? null : tools.requireObject(args[1]));
    },
    defineProperty: (_receiver, args) => {
      const key = heap.toKey(args[1]);
      requireDefined(defineOne(tools.requireObject(args[0]), key, args[2]), key);
      return args[0];
    },
    defineProperties: (_receiver, args) => defineAll(tools.requireObject(args[0]), args[1]),
    getOwnPropertyDescriptor: (_receiver, args) => readDescriptor(args[0], args[1]),
    getOwnPropertyDescriptors: (_receiver, args) => {
      const object = requireOwner(args[0]);
      return heap.createPlain(
        heap.getKeys(object).map((key) => [key, readDescriptor(object, getKeyValue(key))]),
      );
    },
    getOwnPropertyNames: (_receiver, args) =>
      listHeld(args[0]) ??
      heap.createArray(
        heap
          .getKeys(requireOwner(args[0]))
          .filter((key) => typeof key !== "symbol")
          .map(getKeyValue),
      ),
    getOwnPropertySymbols: (_receiver, args) =>
      heap.createArray(
        heap.getKeys(requireOwner(args[0])).filter((key) => typeof key === "symbol"),
      ),
    hasOwn: (_receiver, args) => {
      const key = heap.toKey(args[1]);
      if (isOpaque(args[0]) && !heap.isNullish(args[0])) {
        return askHidden(args[0], "Object.hasOwn");
      }
      return args[0] instanceof Symbolic && args[0].type === "string"
        ? heap.createUnknown("boolean")
        : heap.findOwn(requireOwner(args[0]), key) !== undefined;
    },
    is: (_receiver, args) => isSameValue(args[0], args[1]),
  });
  const defineAccessor = (
    receiver: JsValue,
    args: readonly JsValue[],
    half: "get" | "set",
  ): undefined => {
    const object = toObject(receiver, "an accessor of a string that depends on the state");
    const descriptor = heap.createObject("Object", null);
    heap.set(descriptor, half, tools.requireFunction(args[1]));
    heap.set(descriptor, "enumerable", true);
    heap.set(descriptor, "configurable", true);
    const key = heap.toKey(args[0]);
    requireDefined(defineOne(object, key, descriptor), key);
  };

  const findAccessor = (receiver: JsValue, name: JsValue, half: "get" | "set") => {
    const start = toObject(receiver, "an accessor of a string that depends on the state");
    const key = heap.toKey(name);
    for (
      let object: JsObject | null = start;
      object !== null;
      object = heap.getPrototypeOf(object)
    ) {
      const property = heap.getOwn(object, key);
      if (property !== undefined) {
        return property.kind === "accessor" ? property[half] : undefined;
      }
    }
    return undefined;
  };

  const useMethod = (receiver: JsValue, name: string) => {
    if (receiver instanceof JsObject && receiver.opened !== undefined) {
      heap.useInherited(`${receiver.opened}.${name}`);
    }
  };

  tools.addMethods(objects.prototype, {
    __defineGetter__: (receiver: JsValue, args: readonly JsValue[]) =>
      defineAccessor(receiver, args, "get"),
    __defineSetter__: (receiver: JsValue, args: readonly JsValue[]) =>
      defineAccessor(receiver, args, "set"),
    __lookupGetter__: (receiver: JsValue, args: readonly JsValue[]) =>
      findAccessor(receiver, args[0], "get"),
    __lookupSetter__: (receiver: JsValue, args: readonly JsValue[]) =>
      findAccessor(receiver, args[0], "set"),
    toLocaleString: (receiver: JsValue) => {
      if (receiver instanceof JsObject && receiver.opened !== undefined) {
        throw heap.refuse(`the text of ${receiver.opened}, which may have its own toString`);
      }
      return heap.call(heap.get(receiver, "toString"), receiver, []);
    },
    hasOwnProperty: (receiver: JsValue, args: readonly JsValue[]) => {
      useMethod(receiver, "hasOwnProperty");
      if (isOpaque(receiver)) {
        heap.toKey(args[0]);
        return askHidden(receiver, "Object.prototype.hasOwnProperty");
      }
      return heap.findOwn(requireOwner(receiver), heap.toKey(args[0])) !== undefined;
    },
    propertyIsEnumerable: (receiver: JsValue, args: readonly JsValue[]) => {
      useMethod(receiver, "propertyIsEnumerable");
      if (isOpaque(receiver)) {
        heap.toKey(args[0]);
        return askHidden(receiver, "Object.prototype.propertyIsEnumerable");
      }
      return heap.findOwn(requireOwner(receiver), heap.toKey(args[0]))?.isEnumerable === true;
    },
    isPrototypeOf: (receiver: JsValue, args: readonly JsValue[]) => {
      useMethod(receiver, "isPrototypeOf");
      if (!(args[0] instanceof JsObject)) return false;
      heap.getObject(receiver);
      if (isMaybeProxy(args[0])) return askHidden(args[0], "Object.prototype.isPrototypeOf");
      let object = heap.getPrototypeOf(args[0]);
      while (object !== null && object !== receiver) object = heap.getPrototypeOf(object);
      return object !== null;
    },
    valueOf: (receiver: JsValue) => {
      useMethod(receiver, "valueOf");
      return toObject(receiver, "the object of a string that depends on the state");
    },
    toString: (receiver: JsValue) => {
      useMethod(receiver, "toString");
      if (receiver === undefined) return "[object Undefined]";
      if (receiver === null) return "[object Null]";
      if (isOpaque(receiver)) {
        heap.runHiddenCode("what Object.prototype.toString throws");
        return heap.createUnknown("string");
      }
      const tag = heap.get(receiver, Symbol.toStringTag);
      if (typeof tag === "string") return `[object ${tag}]`;
      if (isOpaque(tag)) return heap.createUnknown("string");
      const primitive = receiver instanceof JsObject ? receiver.primitive : receiver;
      if (!(receiver instanceof JsObject) || primitive !== undefined) {
        const type =
          primitive instanceof Symbolic
            ? primitive.type
            : primitive instanceof Quotient
              ? "number"
              : typeof primitive;
        return type === "symbol" || type === "bigint"
          ? "[object Object]"
          : `[object ${type[0].toUpperCase()}${type.slice(1)}]`;
      }
      const className = isArray(receiver) ? "Array" : receiver.className;
      return `[object ${TAGGED.has(className) ? className : "Object"}]`;
    },
  });

  const objectToString = heap.get(objects.prototype, "toString");
  objects.prototype.properties.set("__proto__", {
    kind: "accessor",
    get: heap.createFunction("get __proto__", 0, (receiver) => {
      if (isMaybeProxy(receiver)) return heap.readHiddenPrototype(receiver);
      const object = heap.getObject(receiver);
      return receiver instanceof JsObject ? heap.getPrototypeOf(object) : object;
    }),
    set: heap.createFunction("set __proto__", 1, (receiver, args) => {
      heap.getObject(receiver);
      if (args[0] === null || args[0] instanceof JsObject) setPrototype(receiver, args[0]);
      return undefined;
    }),
    isEnumerable: false,
    isConfigurable: true,
  });

  const functions = tools.addConstructor(
    "Function",
    1,
    (_receiver, args, newTarget) => {
      const texts = args.map(heap.toText);
      tools.runHost("Function", () => Function(...texts));
      const compiled = compile(texts);
      if (newTarget !== undefined && compiled instanceof JsObject) {
        compiled.prototype = tools.getNewPrototype(newTarget, "Function");
      }
      return compiled;
    },
    Function,
  );
  functions.prototype.call = () => undefined;
  tools.addMethods(functions.prototype, {
    call: (receiver, args) => heap.call(receiver, args[0], args.slice(1)),
    apply: (receiver, args) =>
      heap.call(
        receiver,
        args[0],
        args[1] === undefined || args[1] === null ? [] : tools.list(requireKnownObject(args[1])),
      ),
    bind: (receiver, args) => {
      const target = tools.requireFunction(receiver);
      const name = heap.get(target, "name");
      const length = heap.get(target, "length");
      const taken = Math.max(0, args.length - 1);
      const isNameUnknown = name instanceof Symbolic && (isOpaque(name) || heap.isText(name));
      const isLengthUnknown =
        !isPrimitive(length) && (isOpaque(length) || getTypeName(length) === "number");
      const bound = heap.createFunction(
        `bound ${typeof name === "string" ? name : ""}`,
        typeof length === "number" ? Math.max(0, tools.getLength(target) - taken) : 0,
        (_receiver, inner, newTarget) =>
          newTarget === undefined
            ? heap.call(target, args[0], [...args.slice(1), ...inner])
            : heap.construct(target, [...args.slice(1), ...inner]),
        () => [target, ...args],
      );
      if (isNameUnknown) {
        setLazily(bound, "name", () => heap.joinTexts("bound ", heap.getText(name)));
      }
      if (isLengthUnknown) {
        setLazily(bound, "length", () =>
          heap.test(getRelation(">", length, taken, heap.node))
            ? getArithmetic("-", length, taken, heap.node)
            : 0,
        );
      }
      bound.isConstructor = target.isConstructor;
      bound.boundTarget = target;
      bound.source = () => "function () { [native code] }";
      return bound;
    },
    toString: (receiver: JsValue) => {
      const callee = tools.requireFunction(receiver);
      if (callee.source !== undefined) return callee.source();
      const label = callee.proxy === undefined ? String(heap.get(receiver, "name")) : "";
      return `function ${label}() { [native code] }`;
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
    heap.createFunction(
      "[Symbol.hasInstance]",
      1,
      (receiver, args) =>
        receiver instanceof JsObject &&
        receiver.call !== undefined &&
        (isOpaque(args[0]) || isMaybeProxy(args[0])
          ? heap.testPrototypes(args[0], receiver)
          : isInstance(receiver, args[0])),
    ),
  );

  const isElement = (array: JsValue, index: number, value: JsValue, searched: JsValue) =>
    heap.test(heap.equalsStrictly(value, searched)) &&
    (value !== undefined || heap.has(heap.getObject(array), String(index)));

  const toNumber = (value: JsValue): JsValue => {
    const primitive = heap.settleNumber(heap.toPrimitive(value, "number"));
    heap.requireDescribed(primitive);
    if (primitive instanceof Symbolic && heap.isText(primitive) && !isUnknown(primitive)) {
      return tools.texts.toNumber(primitive);
    }
    if (isPrimitive(primitive) || heap.isText(primitive)) {
      return heap.toKnownNumber(primitive, "a string's conversion to a number");
    }
    return primitive instanceof Quotient ||
      (primitive instanceof Symbolic && primitive.type === "number")
      ? primitive
      : getArithmetic("+", primitive, 0, heap.node);
  };

  const getRounding =
    (rounding: Rounding): Method =>
    (_receiver, args) => {
      const number = toNumber(args[0]);
      if (isUnknown(number)) return heap.createUnknown("number");
      const value =
        number instanceof Quotient && typeof number.divisor !== "bigint"
          ? heap.toConcrete(number, "a division by a number that the state or a parameter gives")
          : number;
      return value instanceof Symbolic || value instanceof Quotient
        ? getRounded(rounding, value, heap.node)
        : Math[rounding](Number(value));
    };

  const truncate = getRounding("trunc");

  const getFirst = (length: number, from: JsValue) => {
    const converted = isOpaque(from) ? heap.convertUnknown() : heap.toPrimitive(from, "number");
    const start =
      converted instanceof Symbolic && converted.type === "string"
        ? heap.createUnknown("number")
        : truncate(undefined, [converted]);
    if (typeof start === "number") return start < 0 ? Math.max(length + start, 0) : start || 0;
    const isNegative = heap.test(getRelation("<", start, 0, heap.node));
    let first = 0;
    while (
      first < length &&
      !heap.test(getRelation("<=", start, isNegative ? first - length : first, heap.node))
    ) {
      first++;
    }
    return first;
  };

  const findPosition = (
    array: JsValue,
    from: JsValue,
    isFound: (value: JsValue, index: number) => boolean,
  ) => {
    const length = tools.getLength(array);
    for (let index = length === 0 ? 0 : getFirst(length, from); index < length; index++) {
      if (isFound(heap.get(array, String(index)), index)) return index;
    }
    return -1;
  };

  const isTruthy = (value: JsValue) => heap.test(heap.readTruth(value));

  const append = (array: JsValue, values: readonly JsValue[]) => {
    const length = tools.getLength(array);
    for (const [index, value] of values.entries()) heap.set(array, String(length + index), value);
    heap.set(array, "length", length + values.length);
    return length + values.length;
  };

  const visit = (
    receiver: JsValue,
    args: readonly JsValue[],
    isDone: (result: JsValue, value: JsValue, index: number) => boolean,
  ) => {
    const length = tools.getLength(receiver);
    const callback = tools.requireFunction(args[0]);
    for (let index = 0; index < length; index++) {
      if (!heap.has(heap.getObject(receiver), String(index))) continue;
      const value = heap.get(receiver, String(index));
      if (isDone(heap.call(callback, args[1], [value, index, receiver]), value, index)) return true;
    }
    return false;
  };

  const findElement = (
    receiver: JsValue,
    args: readonly JsValue[],
    options: { isBackward: boolean },
  ) => {
    const length = tools.getLength(receiver);
    const callback = tools.requireFunction(args[0]);
    for (let step = 0; step < length; step++) {
      const index = options.isBackward ? length - 1 - step : step;
      const value = heap.get(receiver, String(index));
      if (isTruthy(heap.call(callback, args[1], [value, index, receiver]))) return { index, value };
    }
    return { index: -1, value: undefined };
  };

  const reduceElements = (
    receiver: JsValue,
    args: readonly JsValue[],
    options: { isBackward: boolean },
  ) => {
    const length = tools.getLength(receiver);
    const callback = tools.requireFunction(args[0]);
    let isStarted = args.length > 1;
    let total = args[1];
    for (let step = 0; step < length; step++) {
      const index = options.isBackward ? length - 1 - step : step;
      if (!heap.has(heap.getObject(receiver), String(index))) continue;
      const value = heap.get(receiver, String(index));
      total = isStarted ? heap.call(callback, undefined, [total, value, index, receiver]) : value;
      isStarted = true;
    }
    if (isStarted) return total;
    throw heap.createError("TypeError", "Reduce of empty array with no initial value");
  };

  const getSpecies = (receiver: JsValue) => {
    if (!isArray(receiver)) return undefined;
    const maker = heap.get(receiver, "constructor");
    const species =
      maker instanceof JsObject ? (heap.get(maker, Symbol.species) ?? undefined) : maker;
    return species === arrays.constructor ? undefined : species;
  };

  const createSpecies = (receiver: JsValue, length: number) => {
    const species = getSpecies(receiver);
    if (species === undefined) return undefined;
    const made = heap.construct(species, [length]);
    if (made instanceof JsObject && isArray(made) && tools.getLength(made) === 0) return made;
    throw heap.refuse("an array with a constructor of its own");
  };

  const createLike = (made: JsObject | undefined, values: readonly JsValue[]) => {
    if (made === undefined) return heap.createArray(values);
    append(made, values);
    return made;
  };

  const requireOwnTarget = (target: JsObject | undefined, constructor: JsObject) => {
    if (target !== undefined && target !== constructor) {
      throw heap.refuse(`a subclass of ${String(heap.get(constructor, "name"))}`);
    }
  };

  const listFilled = (receiver: JsValue) => {
    const object = heap.getObject(receiver);
    const length = tools.getLength(receiver);
    const values: JsValue[] = [];
    for (let index = 0; index < length; index++) {
      if (!heap.has(object, String(index))) throw heap.refuse("an array with a hole");
      values.push(heap.get(receiver, String(index)));
    }
    return values;
  };

  const hasUnknownLength = (value: JsObject) => value.base !== undefined || isOfOpenKind(value);

  const createPartialList = (what: string, first: readonly JsValue[]) => {
    if (heap.test(heap.createUnknown("boolean"))) {
      throw new Thrown(heap.createOpaque(`what a ${what} throws`), heap.node);
    }
    return getPresent(heap.createUnknownList)(`a ${what} with a list of unknown length`, first);
  };

  const findSpreadable = (value: JsObject) => {
    let holder: JsObject | null = value;
    while (
      holder !== null &&
      holder.proxy === undefined &&
      heap.getOwn(holder, Symbol.isConcatSpreadable) === undefined
    ) {
      holder = heap.getPrototypeOf(holder);
    }
    return holder;
  };

  const isSpread = (value: JsObject) => {
    const spreadable =
      findSpreadable(value) === null ? undefined : heap.get(value, Symbol.isConcatSpreadable);
    return heap.test(heap.equals(spreadable, undefined)) ? isArray(value) : isTruthy(spreadable);
  };

  const isMaybeSpread = (value: JsValue): value is JsObject =>
    isFromCaller(value) && findSpreadable(value) === null;

  const runHiddenSpread = (value: JsObject) => {
    heap.runHiddenCode("what a concat throws");
    if (!heap.test(heap.createUnknown("boolean"))) return [value];
    return hasUnknownLength(value) || !isArray(value) ? undefined : listFilled(value);
  };

  const getRange = (length: number, start: JsValue, end: JsValue): [number, number] => {
    const clamp = (index: number) =>
      index < 0 ? Math.max(length + index, 0) : Math.min(index, length);
    return [clamp(tools.toCount(start, 0)), clamp(tools.toCount(end, length))];
  };

  const removeElement = (array: JsValue, index: number) => {
    if (!heap.remove(tools.requireObject(array), String(index))) {
      throw heap.createError("TypeError", `Cannot delete property '${index}'`);
    }
  };

  const replaceRange = (
    array: JsValue,
    values: readonly JsValue[],
    start: number,
    count: number,
    added: readonly JsValue[],
  ) => {
    const length = values.length - count + added.length;
    const moved = values.slice(start + count);
    if (added.length < count) {
      for (const [index, value] of moved.entries()) {
        heap.set(array, String(start + added.length + index), value);
      }
      for (let index = values.length - 1; index >= length; index--) removeElement(array, index);
    } else if (added.length > count) {
      for (let index = moved.length - 1; index >= 0; index--) {
        heap.set(array, String(start + added.length + index), moved[index]);
      }
    }
    for (const [index, value] of added.entries()) heap.set(array, String(start + index), value);
    heap.set(array, "length", length);
    return length;
  };

  const isFlattened = (array: JsValue, depth: number, found: JsValue[]): boolean => {
    for (const value of listFilled(array)) {
      if (depth < 1 || !isArray(value)) found.push(value);
      else if (!(value instanceof JsObject) || hasUnknownLength(value)) {
        heap.runHiddenCode("what a flat throws");
        return false;
      } else if (!isFlattened(value, depth - 1, found)) return false;
    }
    return true;
  };

  const sortValues = (values: readonly JsValue[], order: JsValue) => {
    const compare = order === undefined ? undefined : tools.requireFunction(order);
    const defined = values
      .filter((value) => value !== undefined)
      .sort((left, right) => {
        if (compare === undefined) {
          const first = heap.getText(left);
          const second = heap.getText(right);
          return heap.isTextBelow(first, second) ? -1 : heap.isTextBelow(second, first) ? 1 : 0;
        }
        const result = toNumber(heap.call(compare, undefined, [left, right]));
        if (isPrimitive(result)) return Number(result);
        return heap.test(getRelation("<", result, 0, heap.node))
          ? -1
          : heap.test(getRelation(">", result, 0, heap.node))
            ? 1
            : 0;
      });
    return [...defined, ...values.filter((value) => value === undefined)];
  };

  const arrays = tools.addConstructor(
    "Array",
    1,
    (_receiver, args, newTarget) => {
      const prototype =
        newTarget === undefined ? arrays.prototype : tools.getNewPrototype(newTarget, "Array");
      if (args.length === 1) heap.requireDescribed(args[0]);
      const only = args.length === 1 ? heap.toUnderlying(args[0]) : undefined;
      const hasLength =
        typeof only === "number" ||
        only instanceof Quotient ||
        (only instanceof Symbolic && only.type === "number");
      const isMaybeLength = !hasLength && isOpaque(only) && heap.readTypeName(only) === "number";
      if (isMaybeLength && !heap.test(askUnknown("is a length", only, isListLength))) {
        throw heap.createError("RangeError", "Invalid array length");
      }
      const array = isMaybeLength
        ? getPresent(heap.createUnknownList)("a list with a length of the caller", [])
        : heap.createArray(hasLength ? [] : args);
      array.prototype = prototype;
      if (hasLength) heap.set(array, "length", only);
      return array;
    },
    Array,
  );
  arrays.prototype.properties.set("length", {
    ...createDataProperty(0),
    isEnumerable: false,
    isConfigurable: false,
  });
  tools.addMethods(arrays.constructor, {
    isArray: (_receiver, args) => {
      if (!isOpaque(args[0])) return askArray(args[0]);
      const revoked = `${heap.getLabel(args[0])} is a revoked proxy`;
      if (
        heap.test(heap.getUnknown(revoked, "isRevokedProxy", [ask(args[0].key, isRevokedProxy)]))
      ) {
        throw heap.createError(
          "TypeError",
          "Cannot perform 'IsArray' on a proxy that has been revoked",
        );
      }
      return askUnknown("is an array", args[0], Array.isArray);
    },
    of: (receiver, args) => {
      requireOwnTarget(receiver instanceof JsObject ? receiver : undefined, arrays.constructor);
      return heap.createArray(args);
    },
    from: (receiver, args) => {
      requireOwnTarget(receiver instanceof JsObject ? receiver : undefined, arrays.constructor);
      if (args[1] !== undefined) tools.requireFunction(args[1]);
      const source = args[0];
      const values: JsValue[] = [];
      const add = (value: JsValue) =>
        values.push(
          args[1] === undefined ? value : heap.call(args[1], args[2], [value, values.length]),
        );
      const method = heap.isText(source) ? undefined : heap.get(source, Symbol.iterator);
      if (heap.isText(source) || (method !== undefined && method !== null)) {
        visitValues(iterate(heap, source, method), add);
      } else {
        const length = tools.getLength(source);
        for (let index = 0; index < length; index++) add(heap.get(source, String(index)));
      }
      return heap.createArray(values);
    },
  });
  tools.addAccessor(arrays.constructor, Symbol.species, (receiver) => receiver);
  const createArrayIterator = addIterator(heap, [].values());
  addIteratorHelpers(heap, tools);
  const arrayMethods: Methods = {
    push: (receiver, args) => {
      if (!(receiver instanceof JsObject) || receiver.base === undefined) {
        return append(receiver, args);
      }
      for (const value of args) heap.pushElement(receiver, value);
      return heap.getBaseLength(receiver.base);
    },
    pop: (receiver) => {
      if (receiver instanceof JsObject && receiver.base !== undefined) {
        return heap.popElement(receiver);
      }
      const length = tools.getLength(receiver);
      const value = length === 0 ? undefined : heap.get(receiver, String(length - 1));
      if (length > 0) removeElement(receiver, length - 1);
      heap.set(receiver, "length", Math.max(length - 1, 0));
      return value;
    },
    shift: (receiver) => {
      const values = listFilled(receiver);
      replaceRange(receiver, values, 0, Math.min(values.length, 1), []);
      return values[0];
    },
    unshift: (receiver, args) => replaceRange(receiver, listFilled(receiver), 0, 0, args),
    slice: (receiver, args) => {
      if (
        receiver instanceof JsObject &&
        receiver.base !== undefined &&
        getSpecies(receiver) === undefined
      ) {
        const start = tools.toCount(args[0], 0);
        const end = args[1] === undefined ? 0 : tools.toCount(args[1], 0);
        if (start !== 0 || (args[1] !== undefined && end >= 0)) {
          throw heap.refuse("a slice of an array of any length, other than one from its start");
        }
        if (receiver.opened !== undefined) heap.assumePlain();
        const copy = heap.createArray([]);
        copy.base = receiver.base;
        for (let count = end; count < 0; count++) heap.popElement(copy);
        return copy;
      }
      const range = getRange(tools.getLength(receiver), args[0], args[1]);
      const made = createSpecies(receiver, Math.max(range[1] - range[0], 0));
      return createLike(made, listFilled(receiver).slice(range[0], range[1]));
    },
    concat: (receiver, args) => {
      const made = createSpecies(receiver, 0);
      const joined = new Map<number, JsValue>();
      let first: readonly JsValue[] | undefined;
      let end = 0;
      const loseLength = () => {
        first ??= joined.size === end ? [...joined.values()] : [];
      };
      for (const value of [receiver, ...args]) {
        if (isOpaque(value)) {
          heap.requireOfAnyKind(value);
          heap.runHiddenCode("what a concat throws");
          loseLength();
          continue;
        }
        if (isMaybeSpread(value)) {
          const spread = runHiddenSpread(value);
          if (spread === undefined) loseLength();
          for (const element of spread ?? []) joined.set(end++, element);
          continue;
        }
        if (!(value instanceof JsObject) || !isSpread(value)) {
          joined.set(end, value);
          end++;
          continue;
        }
        const given = heap.get(value, "length");
        if (given instanceof Symbolic && given.type === "number") {
          if (isFromCaller(value)) heap.runHiddenCode("what a concat throws");
          else tools.requireData(value);
          loseLength();
          continue;
        }
        const length = Math.min(Math.max(tools.toCount(given, 0), 0), LARGEST_SAFE);
        if (end + length > LARGEST_SAFE) {
          throw heap.createError("TypeError", "Invalid array length");
        }
        if (length > MOST_SPREAD) {
          throw heap.refuse(`a concat with a list of more than ${MOST_SPREAD} elements`);
        }
        for (let index = 0; index < length; index++) {
          if (heap.has(value, String(index)))
            joined.set(end + index, heap.get(value, String(index)));
        }
        end += length;
      }
      if (first !== undefined) {
        return createPartialList("concat", first);
      }
      const result = createLike(made, []);
      for (const [index, value] of joined) {
        heap.define(result, String(index), createDataProperty(value));
      }
      heap.set(result, "length", end);
      return result;
    },
    reverse: (receiver) => {
      const values = listFilled(receiver);
      for (let lower = 0, upper = values.length - 1; lower < upper; lower++, upper--) {
        heap.set(receiver, String(lower), values[upper]);
        heap.set(receiver, String(upper), values[lower]);
      }
      return receiver;
    },
    join: (receiver, args) => {
      const separator = args[0] === undefined ? "," : heap.toText(args[0]);
      return tools
        .list(receiver)
        .map((value) => (value === undefined || value === null ? "" : heap.getText(value)))
        .reduce(
          (text, part, index) =>
            heap.joinTexts(index === 0 ? "" : heap.joinTexts(text, separator), part),
          "",
        );
    },
    toString: (receiver: JsValue) => {
      const join = heap.get(receiver, "join");
      heap.requireDescribed(join);
      const isCallable = join instanceof JsObject && join.call !== undefined;
      return heap.call(isCallable ? join : objectToString, receiver, []);
    },
    includes: (receiver, args) =>
      findPosition(receiver, args[1], (value) => heap.isSameKey(value, args[0])) >= 0,
    indexOf: (receiver, args) =>
      findPosition(receiver, args[1], (value, index) => isElement(receiver, index, value, args[0])),
    findIndex: (receiver, args) => findElement(receiver, args, { isBackward: false }).index,
    find: (receiver, args) => findElement(receiver, args, { isBackward: false }).value,
    forEach: (receiver, args) => {
      visit(receiver, args, () => false);
      return undefined;
    },
    map: (receiver, args) => {
      const length = tools.getLength(receiver);
      const made = createSpecies(receiver, length);
      const results = createLike(made, []);
      visit(receiver, args, (result, _value, index) => {
        heap.define(results, String(index), createDataProperty(result));
        return false;
      });
      heap.set(results, "length", length);
      return results;
    },
    filter: (receiver, args) => {
      const made = createSpecies(receiver, 0);
      const kept: JsValue[] = [];
      visit(receiver, args, (result, value) => {
        if (isTruthy(result)) kept.push(value);
        return false;
      });
      return createLike(made, kept);
    },
    some: (receiver, args) => visit(receiver, args, isTruthy),
    every: (receiver, args) => !visit(receiver, args, (result) => !isTruthy(result)),
    reduce: (receiver, args) => reduceElements(receiver, args, { isBackward: false }),
    reduceRight: (receiver, args) => reduceElements(receiver, args, { isBackward: true }),
    at: (receiver, args) => {
      const index = tools.toCount(args[0], 0);
      if (index < 0 && receiver instanceof JsObject && receiver.base !== undefined) {
        const position = getArithmetic("-", heap.getBaseLength(receiver.base), -index, heap.node);
        return heap.readElement(receiver, position);
      }
      return heap.get(receiver, String(index < 0 ? tools.getLength(receiver) + index : index));
    },
    fill: (receiver, args) => {
      const [start, end] = getRange(tools.getLength(receiver), args[1], args[2]);
      for (let index = start; index < end; index++) heap.set(receiver, String(index), args[0]);
      return receiver;
    },
    copyWithin: (receiver, args) => {
      const length = tools.getLength(receiver);
      const target = getRange(length, args[0], undefined)[0];
      const [start, end] = getRange(length, args[1], args[2]);
      const count = Math.min(end - start, length - target);
      const isOverlapping = start < target && target < start + count;
      for (let step = 0; step < count; step++) {
        const offset = isOverlapping ? count - 1 - step : step;
        const source = String(start + offset);
        if (heap.has(heap.getObject(receiver), source)) {
          heap.set(receiver, String(target + offset), heap.get(receiver, source));
        } else removeElement(receiver, target + offset);
      }
      return receiver;
    },
    lastIndexOf: (receiver, args) => {
      if (args.length > 1) throw heap.refuse("a lastIndexOf that starts at an index");
      return tools
        .list(receiver)
        .findLastIndex((value, index) => isElement(receiver, index, value, args[0]));
    },
    findLast: (receiver, args) => findElement(receiver, args, { isBackward: true }).value,
    findLastIndex: (receiver, args) => findElement(receiver, args, { isBackward: true }).index,
    flat: (receiver, args) => {
      const made = createSpecies(receiver, 0);
      const depth = args[0] === undefined ? 1 : tools.toCount(args[0], 0);
      const found: JsValue[] = [];
      return isFlattened(receiver, depth, found)
        ? createLike(made, found)
        : createPartialList("flat", found);
    },
    flatMap: (receiver, args) => {
      const made = createSpecies(receiver, 0);
      const results: JsValue[] = [];
      visit(receiver, args, (result) => {
        results.push(...(isArray(result) ? listFilled(result) : [result]));
        return false;
      });
      return createLike(made, results);
    },
    splice: (receiver, args) => {
      const length = tools.getLength(receiver);
      const start = getRange(length, args[0], undefined)[0];
      const count =
        args.length === 0
          ? 0
          : args.length === 1
            ? length - start
            : Math.min(Math.max(tools.toCount(args[1], 0), 0), length - start);
      const made = createSpecies(receiver, count);
      const values = listFilled(receiver);
      replaceRange(receiver, values, start, count, args.slice(2));
      return createLike(made, values.slice(start, start + count));
    },
    sort: (receiver, args) => {
      const values = listFilled(receiver);
      const sorted = sortValues(values, args[0]);
      if (sorted.length < 2) return receiver;
      for (const [index, value] of sorted.entries()) {
        heap.set(receiver, String(index), value);
      }
      return receiver;
    },
    toSorted: (receiver, args) => heap.createArray(sortValues(tools.list(receiver), args[0])),
    toReversed: (receiver) => heap.createArray(tools.list(receiver).reverse()),
    keys: (receiver) => createArrayIterator(iterateBuiltin(heap, receiver, "keys"), listNothing),
    values: (receiver) =>
      createArrayIterator(iterateBuiltin(heap, receiver, "values"), () => listElements(receiver)),
    entries: (receiver) =>
      createArrayIterator(iterateBuiltin(heap, receiver, "entries"), () => listElements(receiver)),
  };
  tools.addMethods(
    arrays.prototype,
    Object.fromEntries(
      Object.entries(arrayMethods).map((entry): [string, Method] => [
        entry[0],
        (receiver, args) =>
          entry[1](
            receiver instanceof JsObject
              ? receiver
              : toObject(receiver, `Array's ${entry[0]} on a string that depends on the state`),
            args,
          ),
      ]),
    ),
  );
  heap.defineHidden(arrays.prototype, Symbol.iterator, heap.get(arrays.prototype, "values"));

  const requireEntries = (value: JsValue) => {
    const object = tools.requireObject(value);
    if (object.entries === undefined) {
      throw heap.createError("TypeError", "Method called on an incompatible receiver");
    }
    return object;
  };

  const canBeWeakKey = (key: JsValue) =>
    typeof key === "symbol"
      ? Symbol.keyFor(key) === undefined
      : heap.testObject(key) ||
        (isOpaque(key) &&
          heap.readTypeName(key) === "symbol" &&
          heap.test(
            heap.getUnknown(`${heap.getLabel(key)} is an unregistered symbol`, "isWeakKey"),
          ));

  const setEntry = (map: JsObject, key: JsValue, value: JsValue) => {
    if (map.className !== "Map" && map.className !== "Set" && !canBeWeakKey(key)) {
      throw heap.createError("TypeError", `Invalid value used in ${map.className}`);
    }
    const known =
      key instanceof Quotient ? heap.toConcrete(key, "a quotient as a key of a Map or a Set") : key;
    const found = heap.findEntry(map, known);
    heap.touch(map);
    getPresent(map.entries).set(found === undefined ? known : found.key, value);
    return map;
  };

  const createMapIterator = addIterator(heap, new Map().values());
  const createSetIterator = addIterator(heap, new Set().values());
  const createEntryIterator = (receiver: JsValue, values: Iterator<JsValue>) =>
    requireEntries(receiver).className === "Map"
      ? createMapIterator(values, () => listElements(receiver))
      : createSetIterator(values, () => listElements(receiver));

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
      const map = requireEntries(receiver);
      const callback = tools.requireFunction(args[0]);
      for (const [key, value] of readEntries(heap, map)) {
        heap.call(callback, args[1], [value, key, receiver]);
      }
      return undefined;
    },
    keys: (receiver) => createEntryIterator(receiver, iterateBuiltin(heap, receiver, "keys")),
    values: (receiver) => createEntryIterator(receiver, iterateBuiltin(heap, receiver, "values")),
    entries: (receiver) => createEntryIterator(receiver, iterateBuiltin(heap, receiver, "entries")),
  };
  const mapMethods: Methods = {
    get: (receiver, args) => {
      const map = requireEntries(receiver);
      const found = heap.findEntry(map, args[0]);
      return found === undefined ? undefined : getPresent(map.entries).get(found.key);
    },
    set: (receiver, args) => setEntry(requireEntries(receiver), args[0], args[1]),
  };
  const groupBy: Method = (_receiver, args) => {
    const callback = tools.requireFunction(args[1]);
    const groups = heap.createObject("Map", heap.getPrototype("Map"));
    const positions = new Map<JsValue, JsValue>();
    groups.entries = positions;
    const members: JsValue[][] = [];
    let index = 0;
    visitValues(iterate(heap, args[0]), (value) => {
      const key = heap.call(callback, undefined, [value, index]);
      index += 1;
      const found = heap.findEntry(groups, key);
      if (found === undefined) setEntry(groups, key, members.push([value]) - 1);
      else members[Number(positions.get(found.key))].push(value);
    });
    for (const [key, position] of positions) {
      positions.set(key, heap.createArray(members[Number(position)]));
    }
    return groups;
  };
  const addCollection = (
    name: ObjectClass & Intrinsic,
    host: object,
    options: { isMap: boolean },
  ) => {
    const isListed = !name.startsWith("Weak");
    const adder = options.isMap ? "set" : "add";
    const collection = tools.addConstructor(
      name,
      0,
      tools.constructOnly(name, (args, prototype) => {
        const created = heap.createObject(name, prototype);
        created.entries = new Map();
        if (args[0] === undefined || args[0] === null) return created;
        const add = heap.get(created, adder);
        visitValues(iterate(heap, args[0]), (entry) => {
          const pair = options.isMap ? requireKnownObject(entry) : undefined;
          heap.call(
            add,
            created,
            pair === undefined ? [entry] : [heap.get(pair, "0"), heap.get(pair, "1")],
          );
        });
        return created;
      }),
      host,
    );
    tools.addMethods(collection.prototype, {
      ...collectionMethods,
      ...(isListed ? listMethods : {}),
      ...(options.isMap
        ? mapMethods
        : {
            add: (receiver: JsValue, args: readonly JsValue[]) =>
              setEntry(requireEntries(receiver), args[0], args[0]),
          }),
    });
    if (!isListed) return;
    tools.addAccessor(
      collection.prototype,
      "size",
      (receiver) => getPresent(requireEntries(receiver).entries).size,
    );
    heap.defineHidden(
      collection.prototype,
      Symbol.iterator,
      heap.get(collection.prototype, options.isMap ? "entries" : "values"),
    );
    if (options.isMap) tools.addMethods(collection.constructor, { groupBy });
  };
  addCollection("Map", Map, { isMap: true });
  addCollection("Set", Set, { isMap: false });
  addCollection("WeakMap", WeakMap, { isMap: true });
  addCollection("WeakSet", WeakSet, { isMap: false });

  const createThrowable: Construct = (args, prototype) => {
    const error = heap.createObject("Error", prototype);
    heap.addStack(error);
    if (args[0] !== undefined) heap.defineHidden(error, "message", heap.getText(args[0]));
    if (heap.isObject(args[1]) && heap.has(args[1], "cause")) {
      heap.defineHidden(error, "cause", heap.get(args[1], "cause"));
    }
    return error;
  };
  const errors = tools.addConstructor(
    "Error",
    1,
    (_receiver, args, newTarget) =>
      createThrowable(args, tools.getNewPrototype(newTarget ?? errors.constructor, "Error")),
    Error,
  );
  heap.defineHidden(errors.prototype, "name", "Error");
  heap.defineHidden(errors.prototype, "message", "");
  const createErrorText = () => {
    if (heap.createUnknownText === undefined)
      throw heap.refuseValue("text that depends on the state");
    return heap.createUnknownText(
      `the text of an error from a caller ${heap.createObject("Object", null).id}`,
    );
  };
  tools.addMethods(errors.prototype, {
    toString: (receiver: JsValue) => {
      const error = tools.requireObject(receiver);
      if (heap.isHidden(error, "name") || heap.isHidden(error, "message")) {
        heap.runHiddenCode("what the text of an error throws");
        return createErrorText();
      }
      const name = heap.get(error, "name");
      const message = heap.get(error, "message");
      if ((name === undefined || message === undefined) && !tools.isComplete(error)) {
        return createErrorText();
      }
      return [name === undefined ? "Error" : name, message === undefined ? "" : message]
        .map(heap.getText)
        .filter((text) => !heap.test(heap.equals(text, "")))
        .reduce<JsValue>(
          (known, text, index) =>
            heap.joinTexts(index === 0 ? "" : heap.joinTexts(known, ": "), text),
          "",
        );
    },
  });
  tools.addMethods(errors.constructor, {
    captureStackTrace: (_receiver, args) => {
      const target = tools.requireObject(args[0]);
      heap.addStack(target);
      return undefined;
    },
  });
  errors.constructor.properties.set("stackTraceLimit", createDataProperty(10));
  for (const name of ERRORS) {
    const error = tools.addConstructor(
      name,
      1,
      (_receiver, args, newTarget) =>
        createThrowable(args, tools.getNewPrototype(newTarget ?? error.constructor, name)),
      Reflect.get(globalThis, name),
    );
    error.constructor.prototype = errors.constructor;
    heap.defineHidden(error.prototype, "name", name);
    heap.defineHidden(error.prototype, "message", "");
  }

  const createProxy = (args: readonly JsValue[]) => {
    const target = tools.requireObject(args[0]);
    const proxy = heap.createObject(target.call === undefined ? "Proxy" : "Function", null);
    proxy.proxy = { target, handler: tools.requireObject(args[1]) };
    if (target.call === undefined) return proxy;
    if (!tools.isComplete(target)) throw heap.refuse("a proxy of a function from a caller");
    proxy.isConstructor = target.isConstructor;
    proxy.call = (receiver, inputs, newTarget) => {
      const isCall = newTarget === undefined;
      const trap = heap.getTrap(proxy, isCall ? "apply" : "construct");
      if (trap === undefined) {
        return isCall
          ? heap.call(target, receiver, inputs)
          : heap.construct(target, inputs, newTarget);
      }
      const list = heap.createArray([...inputs]);
      const made = heap.call(trap, proxy.proxy?.handler, [
        target,
        isCall ? receiver : list,
        isCall ? list : newTarget,
      ]);
      return isCall ? made : tools.requireObject(made);
    };
    proxy.listCaptured = listNothing;
    return proxy;
  };
  const proxies = heap.createFunction("Proxy", 2, (_receiver, args, newTarget) => {
    if (newTarget === undefined) throw heap.createError("TypeError", "Proxy requires 'new'");
    return createProxy(args);
  });
  proxies.isConstructor = true;
  tools.addMethods(proxies, {
    revocable: (_receiver, args) => {
      const proxy = createProxy(args);
      return heap.createPlain([
        ["proxy", proxy],
        [
          "revoke",
          heap.createFunction(
            "",
            0,
            () => {
              if (heap.isOld(proxy))
                throw heap.refuse("a revoke of a proxy that outlives its step");
              proxy.isRevoked = true;
              return undefined;
            },
            () => [proxy],
          ),
        ],
      ]);
    },
  });
  heap.defineHidden(globals, "Proxy", proxies);

  const reflect = heap.createPlain();
  heap.bindHost(reflect, Reflect);
  tools.addMethods(reflect, {
    ownKeys: (_receiver, args) =>
      heap.createArray(heap.getKeys(tools.requireObject(args[0])).map(getKeyValue)),
    has: (_receiver, args) => heap.has(tools.requireObject(args[0]), heap.toKey(args[1])),
    get: (_receiver, args) => {
      const object = tools.requireObject(args[0]);
      const receiver = args.length > 2 ? args[2] : object;
      return heap.getWithReceiver(object, heap.toKey(args[1]), receiver);
    },
    set: (_receiver, args) => {
      const object = tools.requireObject(args[0]);
      return heap.trySet(
        object,
        heap.toKey(args[1]),
        args[2],
        args.length > 3 ? tools.requireObject(args[3]) : object,
      );
    },
    getPrototypeOf: (_receiver, args) => {
      const object = tools.requireObject(args[0]);
      return isMaybeProxy(object) ? heap.readHiddenPrototype(object) : heap.getPrototypeOf(object);
    },
    getOwnPropertyDescriptor: (_receiver, args) =>
      readDescriptor(tools.requireObject(args[0]), args[1]),
    defineProperty: (_receiver, args) =>
      defineOne(tools.requireObject(args[0]), heap.toKey(args[1]), args[2]),
    deleteProperty: (_receiver, args) =>
      heap.remove(tools.requireObject(args[0]), heap.toKey(args[1])),
    apply: (_receiver, args) =>
      heap.call(args[0], args[1], tools.list(requireKnownObject(args[2]))),
    construct: (_receiver, args) =>
      heap.construct(
        args[0],
        tools.list(tools.requireObject(args[1])),
        args.length > 2 ? args[2] : args[0],
      ),
  });
  heap.defineHidden(globals, "Reflect", reflect);

  const symbols = tools.addConstructor(
    "Symbol",
    0,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined) throw heap.refuse("a primitive's object");
      const text = args[0] === undefined ? undefined : heap.getText(args[0]);
      const symbol = Symbol(typeof text === "string" ? text : undefined);
      if (text instanceof Symbolic) {
        heap.followText(text);
        heap.descriptions.set(symbol, text);
      }
      heap.addSymbol(symbol);
      return symbol;
    },
    Symbol,
  );
  for (const name of WELL_KNOWN) heap.defineHidden(symbols.constructor, name, Symbol[name]);
  tools.addMethods(symbols.constructor, {
    for: (_receiver, args) => Symbol.for(heap.toText(args[0])),
  });
  const getSymbol = (receiver: JsValue) => {
    const held = tools.getHeld(receiver);
    if (typeof held === "symbol") return held;
    throw heap.createError(
      "TypeError",
      "a method of Symbol called on a value that is not a symbol",
    );
  };
  tools.addMethods(symbols.prototype, {
    toString: (receiver: JsValue) => heap.describeSymbol(getSymbol(receiver)),
    valueOf: getSymbol,
  });
  tools.addToPrimitive(symbols.prototype, getSymbol);
  tools.addAccessor(symbols.prototype, "description", (receiver) => {
    const symbol = getSymbol(receiver);
    return heap.descriptions.get(symbol) ?? symbol.description;
  });

  const isInteger: Method = (_receiver, args) =>
    args[0] instanceof Quotient || isOpaque(args[0])
      ? askUnknown("is an integer", args[0], Number.isInteger)
      : args[0] instanceof Symbolic
        ? args[0].type === "number"
        : Number.isInteger(args[0]);
  const toRounded = (value: JsValue) =>
    value instanceof Quotient && !isUnknown(value)
      ? heap.toConcrete(value, "a quotient that may not be an integer: round it with Math.trunc")
      : value;
  const refuseQuotient =
    (run: Method): Method =>
    (receiver, args) =>
      run(
        receiver,
        args.map((value) => toRounded(heap.toUnderlying(value))),
      );
  const numbers = tools.addConstructor(
    "Number",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined) throw heap.refuse("a primitive's object");
      if (args.length === 0) return 0;
      const primitive = heap.toPrimitive(args[0], "number");
      return typeof primitive === "bigint" ? Number(primitive) : toNumber(primitive);
    },
    Number,
  );
  tools.addMethods(numbers.constructor, {
    isInteger: refuseQuotient(isInteger),
    isFinite: refuseQuotient((_receiver, args) =>
      args[0] instanceof Quotient || isOpaque(args[0])
        ? askUnknown("is finite", args[0], Number.isFinite)
        : args[0] instanceof Symbolic
          ? args[0].type === "number"
          : Number.isFinite(args[0]),
    ),
    isNaN: refuseQuotient((_receiver, args) =>
      args[0] instanceof Quotient || isOpaque(args[0])
        ? askUnknown("is NaN", args[0], Number.isNaN)
        : Number.isNaN(args[0]),
    ),
    isSafeInteger: refuseQuotient((receiver, args) => {
      if (args[0] instanceof Quotient || isOpaque(args[0])) {
        return askUnknown("is a safe integer", args[0], Number.isSafeInteger);
      }
      if (!(args[0] instanceof Symbolic)) return Number.isSafeInteger(args[0]);
      if (isInteger(receiver, args) !== true) return false;
      const isLarge = getRelation(">", args[0], LARGEST_SAFE, heap.node);
      return !heap.test(isLarge) && getRelation(">=", args[0], -LARGEST_SAFE, heap.node);
    }),
  });
  numbers.prototype.primitive = 0;
  tools.addValueOf(numbers.prototype, isNumber);
  tools.addHostMethods(numbers.constructor, Number, true);
  tools.addHostMethods(numbers.prototype, Number.prototype, false);
  tools.addMethods(globals, {
    isNaN: refuseQuotient((_receiver, args) => {
      const number = toNumber(args[0]);
      return isUnknown(number)
        ? createUnknownTest("is NaN", number, undefined)
        : Number.isNaN(number);
    }),
    isFinite: refuseQuotient((_receiver, args) => {
      const number = toNumber(args[0]);
      if (isUnknown(number)) return createUnknownTest("is finite", number, undefined);
      return number instanceof Symbolic || Number.isFinite(number);
    }),
  });

  const booleans = tools.addConstructor(
    "Boolean",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined) throw heap.refuse("a primitive's object");
      return heap.readTruth(args[0]);
    },
    Boolean,
  );
  booleans.prototype.primitive = false;
  tools.addValueOf(
    booleans.prototype,
    (value) =>
      typeof value === "boolean" || (value instanceof Symbolic && value.type === "boolean"),
  );
  tools.addHostMethods(booleans.prototype, Boolean.prototype, false);
  const strings = tools.addConstructor(
    "String",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget === strings.constructor) {
        const text = args.length === 0 ? "" : heap.toText(args[0]);
        return toObject(text, "the object of a string that depends on the state");
      }
      if (newTarget !== undefined) throw heap.refuse("a primitive's object");
      if (args.length === 0) return "";
      return typeof args[0] === "symbol" ? heap.describeSymbol(args[0]) : heap.getText(args[0]);
    },
    String,
  );
  strings.prototype.primitive = "";
  tools.addValueOf(strings.prototype, heap.isText);
  tools.addMethods(strings.constructor, {
    raw: (_receiver, args) => {
      const raw = heap.get(args[0], "raw");
      if (raw === undefined || raw === null) {
        throw heap.createError("TypeError", "Cannot convert undefined or null to object");
      }
      const parts = tools.list(raw).map(heap.getText);
      return parts.reduce<JsValue>((known, part, index) => {
        const joined = heap.joinTexts(known, part);
        return index + 1 < parts.length && index + 1 < args.length
          ? heap.joinTexts(joined, heap.getText(args[index + 1]))
          : joined;
      }, "");
    },
  });
  tools.addHostMethods(strings.constructor, String, true);
  tools.addHostMethods(strings.prototype, String.prototype, false);
  const createTextIterator = addIterator(heap, ""[Symbol.iterator]());
  heap.defineHidden(
    strings.prototype,
    Symbol.iterator,
    heap.createFunction("[Symbol.iterator]", 0, (receiver) => {
      heap.getObject(receiver);
      return createTextIterator(heap.toText(receiver)[Symbol.iterator](), listNothing);
    }),
  );
  const integers = tools.addConstructor(
    "BigInt",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget !== undefined) {
        throw heap.createError("TypeError", "BigInt is not a constructor");
      }
      const value = heap.toConcrete(
        heap.toPrimitive(args[0], "number"),
        "a BigInt that depends on the state",
      );
      if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
        return tools.runHost("BigInt", () => BigInt(value));
      }
      if (typeof value === "bigint") return value;
      throw heap.createError("TypeError", "Cannot convert the value to a BigInt");
    },
    BigInt,
  );
  tools.addHostMethods(integers.constructor, BigInt, true);
  tools.addHostMethods(integers.prototype, BigInt.prototype, false);

  const math = heap.createPlain();
  const isFiniteTerm = (value: JsValue) => getIntegerTerm(value) !== undefined;
  const getExtremum = (name: "max" | "min") => {
    const helper = name === "max" ? "Max" : "Min";
    const identity = Math[name]();
    return (_receiver: JsValue, args: readonly JsValue[]): JsValue =>
      args.map(toNumber).reduce<JsValue>((left, right) => {
        if (typeof left === "number" && typeof right === "number") return Math[name](left, right);
        if (isUnknown(left) || isUnknown(right)) return heap.createUnknown("number");
        if (Number.isNaN(left) || Number.isNaN(right)) return NaN;
        if (left === -identity || right === -identity) return -identity;
        if (left === identity) return right;
        if (right === identity) return left;
        if (!isFiniteTerm(left) || !isFiniteTerm(right)) {
          const what = `Math.${name} of a number that may not be an integer`;
          return Math[name](
            Number(heap.toConcrete(left, what)),
            Number(heap.toConcrete(right, what)),
          );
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
  tools.addMethods(math, {
    max: getExtremum("max"),
    min: getExtremum("min"),
    trunc: truncate,
    floor: getRounding("floor"),
    ceil: getRounding("ceil"),
    round: refuseQuotient((_receiver, args) => {
      const value = toNumber(args[0]);
      if (isUnknown(value)) return heap.createUnknown("number");
      return value instanceof Symbolic ? value : Math.round(Number(value));
    }),
    abs: refuseQuotient((_receiver, args) => {
      const value = toNumber(args[0]);
      if (isUnknown(value)) return heap.createUnknown("number");
      return value instanceof Symbolic
        ? new Symbolic("number", getApplication("Abs", [value.value]))
        : Math.abs(Number(value));
    }),
  });
  tools.addMethods(math, { random: () => heap.readHost("Math.random()", 0.5) });
  heap.bindHost(math, Math);
  tools.addHostMethods(math, Math, true, "number");
  heap.defineHidden(globals, "Math", math);

  const createPattern = addPatterns(heap, tools);
  const getHostModule = addHostObjects(heap, tools, addTypedArrays(heap, globals, tools));
  addJson(heap, globals, tools, toNumber);
  addDates(heap, tools);
  addUrls(heap, tools);

  tools.addHostMethods(
    globals,
    {
      parseInt,
      parseFloat,
      encodeURIComponent,
      decodeURIComponent,
      encodeURI,
      decodeURI,
      escape,
      unescape,
    },
    true,
  );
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
  heap.bindHost(environment, process.env);
  const hostProcess = heap.createPlain([
    ["env", environment],
    ["platform", process.platform],
  ]);
  tools.addMethods(hostProcess, {
    getBuiltinModule: (_receiver, args) => {
      if (args[0] === STATE_MODULE && heap.runStateMethod !== undefined) {
        return heap.runStateMethod(heap.toText(args[1]), args.slice(2));
      }
      heap.requireDescribed(args[0]);
      if (!heap.isText(args[0])) {
        throw heap.createError("TypeError", 'The "id" argument must be of type string');
      }
      return getHostModule(heap.toText(args[0]));
    },
  });
  heap.bindHost(hostProcess, process);
  heap.defineHidden(globals, "process", hostProcess);
  const hostNavigator = heap.createPlain(Object.entries(getLiveHostNavigator()));
  heap.bindHost(hostNavigator, navigator);
  heap.defineHidden(globals, "navigator", hostNavigator);
  heap.matchHost();

  const createArguments = (
    args: readonly JsValue[],
    callee: JsObject | undefined,
    shared: readonly Binding[] | undefined,
  ) => {
    const created = heap.createObject("Arguments", heap.getPrototype("Object"));
    for (const [index, value] of args.entries()) {
      created.properties.set(String(index), createDataProperty(value));
    }
    heap.defineHidden(created, "length", args.length);
    heap.defineHidden(created, Symbol.iterator, heap.get(arrays.prototype, "values"));
    if (shared === undefined) {
      const refuseCallee = heap.createFunction(
        "callee",
        0,
        () => {
          throw heap.createError("TypeError", "strict code can't read callee");
        },
        listNothing,
      );
      created.properties.set("callee", {
        kind: "accessor",
        get: refuseCallee,
        set: refuseCallee,
        isEnumerable: false,
        isConfigurable: false,
      });
      return created;
    }
    heap.defineHidden(created, "callee", callee);
    created.mapped = new Map(
      shared.slice(0, args.length).map((binding, index) => [String(index), binding]),
    );
    return created;
  };

  return {
    globals,
    getHostModule,
    createArguments,
    createPattern,
    toNumber,
    fromHost: tools.fromHost,
  };
};

export type Realm = ReturnType<typeof createGlobals>;
