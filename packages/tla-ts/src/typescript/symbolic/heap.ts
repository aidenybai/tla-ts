import type ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../../errors";
import { getPresent } from "../../get-present";
import type { TextLength, Value } from "../proof-values";
import { isTlaString } from "../spec/units";
import {
  createUnknownTest,
  getArithmetic,
  getEquality,
  getQuotientEquality,
  getRelation,
  getText,
  MOST_DIGITS,
} from "./arithmetic";
import { createTextDigits, type TextDigits } from "./text-digits";
import {
  comparePartedTexts,
  countDigits,
  createInteger,
  getTextParts,
  joinTextParts,
} from "./texts";
import { getBinary, getNumber, MINUS, PLUS, simple } from "../proof-values";
import {
  createDataProperty,
  getElements,
  createUnknown,
  createUnknownText,
  getOrderedKeys,
  isPrimitive,
  isSame,
  getTypeName,
  isOpaque,
  isUnknown,
  isUnknownText,
  JsObject,
  PrivateName,
  Quotient,
  Symbolic,
  type ArrayBase,
  type Binding,
  Choice,
  type Call,
  type JsValue,
  type Key,
  type MemberKey,
  type ObjectClass,
  type Property,
  type Range,
  type Stored,
  type SymbolicType,
  type TextPart,
  type TypedArray,
  type Limits,
} from "./values";

export interface ObjectState {
  prototype: JsObject | null;
  isExtensible: boolean;
  properties: Map<MemberKey, Property>;
  base: ArrayBase | undefined;
  entries: Map<JsValue, JsValue> | undefined;
  elements: TypedArray | undefined;
  time: JsValue;
}

/** What a run changed of the objects and variables that the program's modules made. */
export interface Changes {
  bindings: ReadonlyMap<Binding, Stored>;
  objects: ReadonlyMap<JsObject, ObjectState>;
}

/** A value that a program throws. */
/** Ends the part of a contract that comes before the outcome of its call. */
export class Pending {}

export class Thrown {
  readonly value: JsValue;
  readonly node: ts.Node;
  constructor(value: JsValue, node: ts.Node) {
    this.value = value;
    this.node = node;
  }
}

const MOST_KNOWN = 16;

const MOST_CALLS = 400;

const STATE_TEXT = "text that depends on the state";

const UNROUNDED = "a comparison with a quotient: round it with Math.trunc or Math.floor";

const PROTOTYPES = [
  "Object",
  "Function",
  "Array",
  "Error",
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "URIError",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "RegExp",
  "Date",
  "Promise",
  "URL",
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "BigInt",
] as const;

export type Intrinsic = (typeof PROTOTYPES)[number];

export type ErrorName =
  | "Error"
  | "TypeError"
  | "RangeError"
  | "ReferenceError"
  | "SyntaxError"
  | "URIError";

/** The objects and variables of a program, and JavaScript's operations on them. */
export type Heap = ReturnType<typeof createHeap>;

const copyState = (object: JsObject): ObjectState => ({
  prototype: object.prototype,
  isExtensible: object.isExtensible,
  properties: new Map(object.properties),
  base: object.base,
  entries: object.entries === undefined ? undefined : new Map(object.entries),
  elements: object.typed?.elements.slice(),
  time: object.time,
});

const writeState = (object: JsObject, state: ObjectState) => {
  object.prototype = state.prototype;
  object.isExtensible = state.isExtensible;
  object.properties = state.properties;
  object.base = state.base;
  object.entries = state.entries;
  object.time = state.time;
  if (state.elements !== undefined) object.typed?.elements.set(state.elements);
};

interface Epoch {
  bindings: Map<Binding, Stored>;
  objects: Map<JsObject, ObjectState>;
}

interface Hooks {
  replaceCall: ReplaceCall | undefined;
  pending: Symbolic | undefined;
  runStateMethod: StateMethod | undefined;
}

interface Visit {
  start: number;
  hidden: Epoch;
}

export interface Difference {
  bindings: readonly { binding: Binding; before: Stored; after: Stored }[];
  objects: readonly { object: JsObject; before: ObjectState; after: ObjectState }[];
}

export type ReplaceCall = (
  callee: JsObject,
  receiver: JsValue,
  args: readonly JsValue[],
) => { value: JsValue } | undefined;

export type StateMethod = (name: string, args: readonly JsValue[]) => JsValue;

const createEpoch = (): Epoch => ({ bindings: new Map(), objects: new Map() });

const OPAQUE_ARGUMENTS: ReadonlySet<string> = new Set([
  "push",
  "unshift",
  "of",
  "fill",
  "set",
  "add",
  "get",
  "has",
  "delete",
  "call",
  "apply",
  "bind",
  "includes",
  "indexOf",
  "getBuiltinModule",
]);

const HOST_STACK = Symbol("stack");

/** What a function captures whose call reads only its arguments, or refuses. */
export const listNothing = () => [];

const HOST_CONSTANTS: readonly Key[] = ["name", "length", Symbol.toStringTag];

const isNumericKey = (key: string) => key === "-0" || String(Number(key)) === key;

/** Makes an empty heap. The caller sets node to what it evaluates, for an error to name. */
export const createHeap = (
  start: ts.Node,
  decideKnown: (test: Symbolic) => boolean,
  getUnknown: (fact: string, name: string) => Symbolic,
  listPlaces: (text: string) => void,
  listRecord: (term: string) => void,
  setBounds: (term: string, range: Range) => void,
  getLimits: (integer: Value) => Limits,
  isKnown: (test: JsValue) => boolean,
  addPinned?: (name: string, value: number | string) => void,
) => {
  let count = 0;
  let builtinCount = 0;
  let boundary = 0;
  const loaded: (JsObject | Binding)[] = [];
  let unknownCount = 0;
  let unknownBoundary = 0;
  let bindings = new Map<Binding, Stored>();
  let objects = new Map<JsObject, ObjectState>();
  const frozen = new Set<JsObject>();

  const requireReadable = (value: Stored) => {
    if (!isUnknownText(value)) return;
    listPlaces(getText(value));
    throw refuse(STATE_TEXT);
  };

  let epochs: Epoch[] = [];
  let visits: Visit[] = [];
  let labels = new Map<JsObject, string>();
  let baseDefinitions = new Map<number, ArrayBase>();

  const getLabel = (value: JsValue): string => {
    if (!(value instanceof JsObject)) {
      return value instanceof Symbolic ? value.value.text : `${typeof value} ${String(value)}`;
    }
    if (value.opened !== undefined) return value.opened;
    if (isOld(value)) return `object ${value.id}`;
    const label = labels.get(value) ?? `new object ${labels.size}`;
    labels.set(value, label);
    return label;
  };

  const recordObject = (object: JsObject) => {
    const epoch = epochs.at(-1);
    if (epoch !== undefined && !epoch.objects.has(object)) {
      epoch.objects.set(object, copyState(object));
    }
  };

  const recordBinding = (binding: Binding) => {
    const epoch = epochs.at(-1);
    if (epoch !== undefined && !epoch.bindings.has(binding)) {
      epoch.bindings.set(binding, binding.value);
    }
  };

  const mark = () => epochs.push(createEpoch()) - 1;

  const findAt = <State>(position: number, find: (epoch: Epoch) => State | undefined) => {
    let index = position;
    for (const visit of [...visits, undefined]) {
      const end = visit?.start ?? epochs.length;
      if (index > end) continue;
      for (; index < end; index++) {
        const found = find(epochs[index]);
        if (found !== undefined) return found;
      }
      const hidden = visit === undefined ? undefined : find(visit.hidden);
      if (hidden !== undefined) return hidden;
    }
    return undefined;
  };

  const getStateAt = (position: number, object: JsObject): ObjectState =>
    findAt(position, (epoch) => epoch.objects.get(object)) ?? copyState(object);

  const getBindingAt = (position: number, binding: Binding): Stored => {
    const found = findAt(position, (epoch) =>
      epoch.bindings.has(binding) ? { value: epoch.bindings.get(binding) } : undefined,
    );
    return found === undefined ? binding.value : found.value;
  };

  const listWritten = (position: number) => {
    const all = [...epochs.slice(position), ...visits.map((visit) => visit.hidden)];
    return {
      objects: new Set(all.flatMap((epoch) => [...epoch.objects.keys()])),
      bindings: new Set(all.flatMap((epoch) => [...epoch.bindings.keys()])),
    };
  };

  const runAt = <Result>(position: number, run: () => Result): Result => {
    const changed = listWritten(position);
    const hidden = createEpoch();
    const earlier = [...changed.objects].map(
      (object) => [object, getStateAt(position, object)] as const,
    );
    const values = [...changed.bindings].map(
      (binding) => [binding, getBindingAt(position, binding)] as const,
    );
    const firstEpoch = epochs.length;
    const firstNew = count;
    for (const [object, state] of earlier) {
      hidden.objects.set(object, copyState(object));
      writeState(object, { ...state, properties: new Map(state.properties) });
    }
    for (const [binding, value] of values) {
      hidden.bindings.set(binding, binding.value);
      binding.value = value;
    }
    visits.push({ start: firstEpoch, hidden });
    epochs.push(createEpoch());
    try {
      return run();
    } finally {
      for (const epoch of epochs.slice(firstEpoch).reverse()) {
        for (const [object, state] of epoch.objects) {
          if (object.id < firstNew || object.opened !== undefined) writeState(object, state);
        }
        for (const [binding, value] of epoch.bindings) {
          if (binding.id < firstNew) binding.value = value;
        }
      }
      epochs.length = firstEpoch;
      visits.pop();
      for (const [object, state] of hidden.objects) writeState(object, state);
      for (const [binding, value] of hidden.bindings) binding.value = value;
    }
  };

  const getDifference = (from: number, until: number): Difference => {
    const changed = listWritten(from);
    return {
      objects: [...changed.objects].map((object) => ({
        object,
        before: getStateAt(from, object),
        after: getStateAt(until, object),
      })),
      bindings: [...changed.bindings].map((binding) => ({
        binding,
        before: getBindingAt(from, binding),
        after: getBindingAt(until, binding),
      })),
    };
  };

  const requireKnown = (value: Stored) => {
    requireReadable(value);
    if (isUnknown(value)) throw refuse("a use of a time or a random value that the host picks");
  };

  const decide = (test: Symbolic) => {
    requireReadable(test);
    return isUnknown(test)
      ? decideKnown(getUnknown(test.key, "isChosen")) !== test.isNegated
      : decideKnown(test);
  };

  const written = new Set<JsObject>();
  const copied = new Set<JsObject>();
  const carried: string[] = [];

  let depth = 0;

  const hosted = new Map<object, JsObject>();

  const createObject = (className: ObjectClass, prototype: JsObject | null) => {
    const object = new JsObject(count++, className, prototype);
    if (boundary === 0) loaded.push(object);
    return object;
  };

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

  const recordState = (object: JsObject) => {
    recordObject(object);
    if (!isOld(object)) return;
    written.add(object);
    if (!objects.has(object)) objects.set(object, copyState(object));
  };

  const touch = (object: JsObject, key?: MemberKey) => {
    if (object.term !== undefined) {
      listRecord(object.term);
      throw new TlaTypeScriptError(
        "tla-ts can't prove a write into an object that the state or a parameter holds, which another reference may share: replace the object",
        heap.node,
      );
    }
    if (object.host !== undefined && boundary > 0 && key !== "stackTraceLimit")
      throw refuse("a write into one of JavaScript's own objects");
    recordState(object);
  };

  const holdsPrimitive = (property: Property | undefined) =>
    property?.kind === "data" && isPrimitive(property.value);

  const setProperty = (object: JsObject, key: MemberKey, property: Property) => {
    if (
      object.host !== undefined &&
      holdsPrimitive(object.properties.get(key)) &&
      holdsPrimitive(property)
    ) {
      recordState(object);
    } else touch(object, key);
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

  const createPlain = (entries: Iterable<[Key, Stored]> = []) => {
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

  const createFunction = (
    name: string,
    length: number,
    call: Call,
    listCaptured?: () => readonly JsValue[],
  ) => {
    const created = createObject("Function", functionPrototype);
    created.call = call;
    created.listCaptured = listCaptured;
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

  const stackName = new PrivateName(count++, "stack");

  const getStackHolder = (receiver: JsValue) => {
    let holder = receiver instanceof JsObject ? receiver : null;
    while (holder !== null && !holder.properties.has(stackName)) holder = holder.prototype;
    return holder;
  };

  const stackAccessor: Property = {
    kind: "accessor",
    get: createFunction("stack", 0, (receiver) => {
      const property = getStackHolder(receiver)?.properties.get(stackName);
      const value = property?.kind === "data" ? resolve(property.value) : undefined;
      if (value === HOST_STACK) throw refuse("a stack trace");
      return value;
    }),
    set: createFunction("stack", 1, (receiver, args) => {
      const holder = getStackHolder(receiver);
      if (holder !== null) setProperty(holder, stackName, createDataProperty(args[0]));
      return undefined;
    }),
    isEnumerable: false,
    isConfigurable: true,
  };

  const addStack = (object: JsObject) => {
    setProperty(object, "stack", stackAccessor);
    setProperty(object, stackName, createDataProperty(HOST_STACK));
  };

  const createHostError = (name: ErrorName, message: string) => {
    const error = createObject("Error", getPrototype(name));
    addStack(error);
    defineHidden(error, "message", message);
    return new Thrown(error, heap.node);
  };

  const createError = (name: ErrorName, message: string) => {
    const error = createObject("Error", getPrototype(name));
    addStack(error);
    error.properties.set("message", {
      kind: "accessor",
      get: createFunction(
        "message",
        0,
        () => {
          throw refuse(`a read of the message that JavaScript gives an error: ${message}`);
        },
        listNothing,
      ),
      set: createFunction(
        "message",
        1,
        (receiver, args) => {
          if (receiver instanceof JsObject) {
            setProperty(receiver, "message", {
              ...createDataProperty(args[0]),
              isEnumerable: receiver !== error,
            });
          }
          return undefined;
        },
        listNothing,
      ),
      isEnumerable: false,
      isConfigurable: true,
    });
    return new Thrown(error, heap.node);
  };

  const createOpaque = (name: string) => new Symbolic("opaque", simple(`?${name}`));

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
    requireDescribed(callee);
    if (!(callee instanceof JsObject) || callee.call === undefined) {
      throw createError("TypeError", "a value is not a function");
    }
    if (callee.id < builtinCount && [receiver, ...args].some(isOpaque)) {
      const name = callee.properties.get("name");
      const text = name?.kind === "data" ? String(name.value) : "";
      if (!OPAQUE_ARGUMENTS.has(text) || isOpaque(receiver)) {
        throw refuse(`${text || "a call"} of a value whose type says nothing about it`);
      }
    }
    const replaced = heap.replaceCall?.(callee, receiver, args);
    if (replaced !== undefined) return replaced.value;
    return enter(callee.call, receiver, args, undefined);
  };

  const requireDescribed = (value: JsValue) => {
    if (isOpaque(value)) {
      if (value === heap.pending) throw new Pending();
      throw refuse(`a use of ${value.value.text.slice(1)}, whose type says nothing about it`);
    }
  };

  const construct = (callee: JsValue, args: readonly JsValue[], newTarget = callee): JsValue => {
    requireDescribed(callee);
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

  const resolve = (stored: Stored): JsValue => {
    if (!(stored instanceof Choice)) return stored;
    stored.member ??= stored.pick();
    return stored.member.value;
  };

  const toConcrete = (value: JsValue, what = "a value that depends on the state") => {
    if (value instanceof JsObject || isPrimitive(value)) return value;
    requireDescribed(value);
    if (value instanceof Symbolic && value.type === "boolean") return decide(value);
    if (value instanceof Symbolic && value.value.textLength) {
      return settleLength(value, value.value.textLength);
    }
    const parts = readTextParts(value);
    if (parts?.every((part) => typeof part === "string" || part.width === 1)) {
      return parts
        .map((part) => (typeof part === "string" ? part : readDigit(createInteger(part))))
        .join("");
    }
    requireKnown(value);
    listPlaces(getText(value));
    throw refuse(what);
  };

  const settleLength = (value: Symbolic, length: TextLength) => {
    let settled = length.letters + 1;
    while (test(getRelation(">", value, settled, heap.node))) settled++;
    return settled;
  };

  const readDigit = (digit: JsValue): number => {
    for (let known = 0; known < 9; known++) if (test(equals(digit, known))) return known;
    return 9;
  };

  const isTrue = (value: JsValue) => {
    const concrete = toConcrete(value);
    return concrete instanceof JsObject || Boolean(concrete);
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

  const bindHost = (object: JsObject, host: object) => {
    object.host = host;
    hosted.set(host, object);
  };

  const matchHost = () => {
    const known = new Map<unknown, JsObject>();
    const match = (value: Stored, host: unknown) => {
      if (!(value instanceof JsObject) || typeof host !== "function") return undefined;
      const found = known.get(host);
      if (found !== undefined) return found;
      known.set(host, value);
      for (const key of ["length", "name"] as const) {
        const property = value.properties.get(key);
        if (property?.kind === "data") value.properties.set(key, { ...property, value: host[key] });
      }
      return value;
    };
    for (const [host, object] of hosted) {
      for (const [key, property] of object.properties) {
        if (key instanceof PrivateName) continue;
        const own = Object.getOwnPropertyDescriptor(host, key);
        if (property.kind === "data") {
          property.value = match(property.value, own?.value) ?? property.value;
        } else {
          property.get = match(property.get, own?.get) ?? property.get;
          property.set = match(property.set, own?.set) ?? property.set;
        }
      }
    }
  };

  const getHosted = (host: object, name: string): JsObject => {
    const known = hosted.get(host);
    if (known !== undefined) return known;
    const created = createObject("Object", null);
    bindHost(created, host);
    if (typeof host === "function") {
      created.isConstructor = true;
      created.call = () => {
        throw refuse(`a call of the host's ${name}`);
      };
      created.listCaptured = listNothing;
    }
    const prototype: unknown = Object.getPrototypeOf(host);
    if (typeof prototype === "function" || (typeof prototype === "object" && prototype !== null)) {
      created.prototype = getHosted(prototype, `${name}'s prototype`);
    }
    return created;
  };

  const readHost = (host: object, key: Key): Property | undefined => {
    const descriptor = Object.getOwnPropertyDescriptor(host, key);
    if (descriptor === undefined) return undefined;
    if (descriptor.get !== undefined && host !== globalThis) {
      return {
        kind: "accessor",
        get: getHosted(descriptor.get, String(key)),
        set: descriptor.set === undefined ? undefined : getHosted(descriptor.set, String(key)),
        isEnumerable: descriptor.enumerable === true,
        isConfigurable: descriptor.configurable === true,
      };
    }
    const value: unknown = host === globalThis ? Reflect.get(host, key) : descriptor.value;
    const isObject = typeof value === "function" || (typeof value === "object" && value !== null);
    const isConstant =
      typeof value === "symbol" ||
      ((typeof value === "string" || typeof value === "number") &&
        (typeof host === "function" || typeof key === "symbol") &&
        HOST_CONSTANTS.includes(key));
    if (!isObject && !isConstant) throw refuse(`a read of the host's ${String(key)}`);
    return {
      kind: "data",
      value: isObject ? getHosted(value, String(key)) : value,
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
    if (object.typed !== undefined && typeof key === "string" && isNumericKey(key)) {
      const element = Number.isInteger(Number(key))
        ? object.typed.elements[Number(key)]
        : undefined;
      return element === undefined ? undefined : createDataProperty(element);
    }
    if (object.base !== undefined && typeof key === "string") {
      if (key === "length") {
        return {
          ...createDataProperty(getBaseLength(object.base)),
          isEnumerable: false,
          isConfigurable: false,
        };
      }
      if (isNumericKey(key)) return readBase(object.base, Number(key));
    }
    const mapped = object.mapped?.get(key);
    const own = object.properties.get(key);
    if (mapped !== undefined && own?.kind === "data") return { ...own, value: mapped.value };
    return own ?? (object.host && readHost(object.host, key));
  };

  const addOffset = (value: Value, offset: number) =>
    new Symbolic(
      "number",
      offset === 0
        ? value
        : getBinary(offset > 0 ? PLUS : MINUS, value, getNumber(BigInt(Math.abs(offset)))),
    );

  const normalizeBase = (base: ArrayBase): ArrayBase => {
    const equal = baseDefinitions.get(base.id);
    if (equal === undefined) return base;
    const kept = normalizeBase(equal);
    const taken = Math.min(base.removed, kept.added.length);
    return {
      ...kept,
      removed: kept.removed + base.removed - taken,
      added: [...kept.added.slice(0, kept.added.length - taken), ...base.added],
    };
  };

  const getBaseLength = (base: ArrayBase) =>
    addOffset(base.length, base.added.length - base.removed);

  const getDistance = (base: ArrayBase, index: Symbolic) => {
    const text = index.value.text.replace(/[()]/g, "");
    const rest = text.startsWith(base.length.text)
      ? text.slice(base.length.text.length)
      : undefined;
    return rest === undefined || !/^(?: [+-] \d+)*$/.test(rest)
      ? undefined
      : [...rest.matchAll(/ ([+-]) (\d+)/g)].reduce(
          (sum, match) => sum + Number(`${match[1]}${match[2]}`),
          0,
        );
  };

  const readBase = (given: ArrayBase, index: JsValue): Property | undefined => {
    const base = normalizeBase(given);
    const isAtLeast = (left: JsValue, right: JsValue) =>
      test(getRelation(">=", left, right, heap.node));
    const kept = addOffset(base.length, -base.removed);
    const distance = index instanceof Symbolic ? getDistance(base, index) : undefined;
    if (distance !== undefined && distance >= -base.removed) {
      const position = distance + base.removed;
      return position < base.added.length ? createDataProperty(base.added[position]) : undefined;
    }
    if (!(index instanceof Symbolic) && !Number.isInteger(index)) return undefined;
    if (typeof index === "number" ? index < 0 : !isAtLeast(index, 0)) return undefined;
    if (!isAtLeast(index, kept)) return createDataProperty(base.readElement(index));
    for (const [position, value] of base.added.entries()) {
      if (test(equals(index, addOffset(base.length, position - base.removed)))) {
        return createDataProperty(value);
      }
    }
    return undefined;
  };

  const readElement = (object: JsObject, index: JsValue): JsValue => {
    const found =
      object.base === undefined ? undefined : readBase(object.base, toPrimitive(index, "number"));
    return found?.kind === "data" ? resolve(found.value) : undefined;
  };

  const pushElement = (array: JsObject, value: Stored) => {
    touch(array);
    const base = getPresent(array.base);
    array.base = { ...base, added: [...base.added, value] };
  };

  const popElement = (array: JsObject): JsValue => {
    const base = normalizeBase(getPresent(array.base));
    const last = base.added.at(-1);
    if (base.added.length > 0) {
      touch(array);
      array.base = { ...base, added: base.added.slice(0, -1) };
      return last === undefined ? undefined : resolve(last);
    }
    const kept = addOffset(base.length, -base.removed);
    if (!test(getRelation(">", kept, 0, heap.node))) return undefined;
    touch(array);
    array.base = { ...base, removed: base.removed + 1 };
    return resolve(base.readElement(addOffset(base.length, -base.removed - 1)));
  };

  const setElement = (object: JsObject, index: number, value: JsValue) => {
    const typed = getPresent(object.typed);
    const concrete = toConcrete(
      value,
      "a write of a value that depends on the state into a typed array",
    );
    touch(typed.owner);
    if (typeof concrete === "bigint" || typeof concrete === "symbol") {
      throw createError("TypeError", "Cannot convert the value to a number");
    }
    if (Number.isInteger(index) && index >= 0 && index < typed.elements.length) {
      typed.elements[index] = Number(concrete);
    }
  };

  const getObject = (value: JsValue): JsObject => {
    if (value instanceof JsObject) return value;
    requireDescribed(value);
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
      const parts = /^(?:length|\d+)$/.test(key) ? readTextParts(value) : undefined;
      if (parts !== undefined && key === "length") return getTextLength(parts);
      if (parts !== undefined && /^\d+$/.test(key)) {
        const character = call(get(value, "charAt"), value, [Number(key)]);
        return character === "" ? undefined : character;
      }
      if (!/^(?:length|\d+)$/.test(key)) return get(getPrototype("String"), key, value);
      return get(toConcrete(value, `${key} of a string that depends on the state`), key);
    }
    let object: JsObject | null = getObject(value);
    const opened = object.opened === undefined ? undefined : object;
    while (object !== null) {
      const trap = getTrap(object, "get");
      if (trap !== undefined) return runTrap(object, trap, [key, receiver]);
      const own = getOwn(object, key);
      if (own !== undefined) {
        if (own.kind === "data") return resolve(own.value);
        return own.get === undefined ? undefined : call(own.get, receiver, []);
      }
      object = getPrototypeOf(object);
    }
    if (opened !== undefined && opened.className === "Object" && !opened.isKnownClass) {
      const added = createOpaque(`${opened.opened}.${String(key)}`);
      opened.properties.set(key, createDataProperty(added));
      return added;
    }
    return undefined;
  };

  const requireListed = (object: JsObject) => {
    if (object.opened !== undefined || object.base !== undefined) {
      throw refuse(
        `the keys of ${object.opened ?? "an array of any length"}, which its type doesn't list`,
      );
    }
  };

  const has = (object: JsObject, key: Key): boolean => {
    const trap = getTrap(object, "has");
    if (trap !== undefined) return isTrue(runTrap(object, trap, [key]));
    if (getOwn(object, key) !== undefined) return true;
    if (object.opened !== undefined) requireListed(object);
    const prototype = getPrototypeOf(object);
    return prototype !== null && has(prototype, key);
  };

  const getHostKeys = (object: JsObject, host: object): Key[] => {
    const constructor: unknown = Object.getOwnPropertyDescriptor(host, "constructor")?.value;
    const isPrototype = typeof constructor === "function" && constructor.prototype === host;
    const keys = Reflect.ownKeys(host);
    const known = new Set(keys);
    if (!isPrototype || getOrderedKeys(object).some((key) => !known.has(key))) {
      throw refuse("the keys of one of JavaScript's own objects");
    }
    return keys;
  };

  const getKeys = (object: JsObject): Key[] => {
    const trap = getTrap(object, "ownKeys");
    if (trap !== undefined) {
      const keys = runTrap(object, trap, []);
      return keys instanceof JsObject
        ? getElements(keys)
            .map(resolve)
            .filter((key) => typeof key === "string" || typeof key === "symbol")
        : [];
    }
    if (object.proxy !== undefined) return getKeys(object.proxy.target);
    if (object.host !== undefined) return getHostKeys(object, object.host);
    requireListed(object);
    return getOrderedKeys(object);
  };

  const shorten = (array: JsObject, length: number) => {
    let kept = length;
    for (const [key, property] of array.properties) {
      if (typeof key === "string" && /^\d+$/.test(key) && !property.isConfigurable) {
        kept = Math.max(kept, Number(key) + 1);
      }
    }
    for (const key of array.properties.keys()) {
      if (typeof key === "string" && /^\d+$/.test(key) && Number(key) >= kept) {
        array.properties.delete(key);
      }
    }
    return kept;
  };

  const define = (object: JsObject, key: Key, property: Property): boolean => {
    if (object.proxy !== undefined) {
      const trap = getTrap(object, "defineProperty");
      return trap === undefined
        ? define(object.proxy.target, key, property)
        : isTrue(runTrap(object, trap, [key, createDescriptor(property)]));
    }
    if (object.typed !== undefined && typeof key === "string" && isNumericKey(key)) {
      if (property.kind === "accessor" || getOwn(object, key) === undefined) return false;
      setElement(object, Number(key), resolve(property.value));
      return true;
    }
    if (
      object.base !== undefined &&
      (key === "length" || (typeof key === "string" && isNumericKey(key)))
    ) {
      throw refuse("a write into an array of any length, other than a push or a pop");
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
        const next = toConcrete(resolve(property.value), "a length that depends on the state");
        if (!isPrimitive(next) || Number(next) >>> 0 !== Number(next)) {
          throw createError("RangeError", "Invalid array length");
        }
        touch(object);
        const kept = shorten(object, Number(next));
        object.properties.set(key, { ...property, value: kept });
        return kept === Number(next);
      } else if (
        /^\d+$/.test(key) &&
        length?.kind === "data" &&
        Number(key) >= Number(length.value)
      ) {
        if (!length.isWritable) return false;
        setProperty(object, "length", { ...length, value: Number(key) + 1 });
      }
    }
    const mapped = object.mapped?.get(key);
    if (mapped !== undefined) {
      if (property.kind === "data") setBinding(mapped, property.value);
      if (property.kind === "accessor" || !property.isWritable) object.mapped?.delete(key);
    }
    setProperty(object, key, property);
    return true;
  };

  const trySet = (object: JsObject, key: Key, value: JsValue, receiver: JsObject): boolean => {
    const trap = getTrap(object, "set");
    if (trap !== undefined) return isTrue(runTrap(object, trap, [key, value, receiver]));
    if (object.proxy !== undefined) return trySet(object.proxy.target, key, value, receiver);
    if (object.typed !== undefined && typeof key === "string" && isNumericKey(key)) {
      if (object !== receiver)
        throw refuse("a write through an object that inherits a typed array");
      setElement(object, Number(key), toPrimitive(value, "number"));
      return true;
    }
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
    if (object.typed !== undefined && typeof key === "string" && isNumericKey(key)) return false;
    touch(object);
    object.mapped?.delete(key);
    return object.properties.delete(key);
  };

  const isSharable = (object: JsObject) => object.term !== undefined || isOld(object);

  const isLocked = (object: JsObject) =>
    !object.isExtensible &&
    [...object.properties].every(
      (entry) =>
        entry[0] instanceof PrivateName ||
        (!entry[1].isConfigurable && (entry[1].kind === "accessor" || !entry[1].isWritable)),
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
    if (value.typed !== undefined && value.typed.elements.length > 0) {
      throw createError("TypeError", "Cannot freeze array buffer views with elements");
    }
    value.isExtensible = false;
    for (const [key, property] of value.properties) {
      if (key instanceof PrivateName) continue;
      value.properties.set(key, {
        ...property,
        isConfigurable: false,
        ...(property.kind === "data" ? { isWritable: false } : {}),
      });
    }
    return value;
  };

  const seal = (value: JsValue) => {
    if (!(value instanceof JsObject) || isLocked(value)) return value;
    if (value.proxy !== undefined || isSharable(value)) {
      throw refuse("Object.seal of a proxy or of an object of the state");
    }
    value.isExtensible = false;
    for (const [key, property] of value.properties) {
      if (key instanceof PrivateName) continue;
      value.properties.set(key, { ...property, isConfigurable: false });
    }
    return value;
  };

  const isNegativeZero = (value: JsValue) =>
    value instanceof Symbolic || value instanceof Quotient
      ? decide(getUnknown(`${value.key} is -0`, "isNegativeZero"))
      : Object.is(value, -0);

  const canBeState = (object: JsObject) => object.term !== undefined || copied.has(object);

  const compareReadTexts = (left: JsValue, right: JsValue) => {
    const [first, second] = [left, right].map(readTextParts);
    return first === undefined || second === undefined
      ? undefined
      : textDigits.compare(first, second);
  };

  const areOpenedFunctions = (left: JsValue, right: JsValue) =>
    left instanceof JsObject &&
    right instanceof JsObject &&
    left.call !== undefined &&
    right.call !== undefined &&
    (left.opened !== undefined || right.opened !== undefined);

  const isNullish = (value: JsValue) =>
    value === undefined ||
    value === null ||
    (isOpaque(value) && (test(equals(value, undefined)) || test(equals(value, null))));

  const equals = (left: JsValue, right: JsValue): JsValue => {
    if (isPrimitive(left) && isPrimitive(right)) return left === right;
    if (heap.pending !== undefined && (left === heap.pending || right === heap.pending)) {
      throw new Pending();
    }
    if (isOpaque(left) || isOpaque(right) || areOpenedFunctions(left, right)) {
      const names = [getLabel(left), getLabel(right)].sort();
      return names[0] === names[1] || getUnknown(names.join(" === "), "isSame");
    }
    if (getTypeName(left) !== getTypeName(right)) return false;
    const comparison = comparePartedTexts(left, right) ?? compareReadTexts(left, right);
    if (comparison !== undefined) {
      return (
        comparison.isAlike &&
        comparison.equal.every((pair) =>
          test(equals(createInteger(pair.left), createInteger(pair.right))),
        )
      );
    }
    if (isUnknown(left) || isUnknown(right)) return createUnknownTest("===", left, right);
    if ([left, right].some((value) => typeof value === "number" && !Number.isFinite(value))) {
      return false;
    }
    if (typeof left === "number" && right instanceof Symbolic) return equals(right, left);
    if (left instanceof Symbolic && left.value.textLength && Number.isInteger(right)) {
      return (
        test(getRelation(">=", left, right, heap.node)) && getRelation("<=", left, right, heap.node)
      );
    }
    if (left instanceof Quotient && typeof right === "number") {
      return getQuotientEquality(left, right) ?? equals(toConcrete(left, UNROUNDED), right);
    }
    if (typeof left === "number" && right instanceof Quotient) return equals(right, left);
    if (left instanceof Quotient || right instanceof Quotient) {
      return equals(toConcrete(left, UNROUNDED), toConcrete(right, UNROUNDED));
    }
    if (!(left instanceof JsObject || right instanceof JsObject)) {
      const texts = [left, right].filter((value) => typeof value === "string");
      return texts.every(isTlaString)
        ? getEquality(left, right, heap.node)
        : equals(toConcrete(left), toConcrete(right));
    }
    if (
      left !== right &&
      left instanceof JsObject &&
      right instanceof JsObject &&
      ((left.term !== undefined && canBeState(right)) ||
        (right.term !== undefined && canBeState(left)))
    ) {
      for (const object of [left, right]) if (object.term !== undefined) listRecord(object.term);
      throw refuse("a comparison by identity of an object that the state holds");
    }
    if (left instanceof JsObject && right instanceof JsObject) {
      return (left.origin ?? left) === (right.origin ?? right);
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
    const primitive = toConcrete(toPrimitive(value, "string"), STATE_TEXT);
    if (typeof primitive === "symbol") {
      throw createError("TypeError", "Cannot convert a Symbol value to a string");
    }
    return String(primitive);
  };

  const joinTexts = (left: JsValue, right: JsValue): JsValue => {
    const parts = [left, right].map((value) => toPrimitive(value, "string"));
    const unread = parts.filter(
      (part) => part instanceof Quotient || (part instanceof Symbolic && part.type !== "boolean"),
    );
    if (unread.length === 0 || parts.some((part) => typeof part === "symbol")) {
      return parts.map(toText).join("");
    }
    if (unread.every((part) => isUnknown(part) && !isUnknownText(part))) {
      return createUnknown(unknownCount++, "string");
    }
    const terms = unread.map(getText).join(" ");
    carried.push(terms);
    const [first, second] = parts.map(getTextParts);
    return createUnknownText(
      unknownCount++,
      terms,
      first && second && textDigits.joinDigits(joinTextParts(first, second)),
    );
  };

  const textDigits: TextDigits = createTextDigits({
    getNode: () => heap.node,
    test,
    isKnown,
    equals,
    getLimits,
    setBounds,
    compareParts: (left, right) =>
      comparePartedTexts(
        createUnknownText(unknownCount++, "", left),
        createUnknownText(unknownCount++, "", right),
        { isUnsigned: true },
      ),
  });

  const readTextParts = (value: JsValue): readonly TextPart[] | undefined =>
    value instanceof Symbolic && value.parts !== undefined
      ? textDigits.joinDigits(textDigits.readSigns(value.parts))
      : typeof value === "string"
        ? getTextParts(value)
        : undefined;

  const getTextLength = (parts: readonly TextPart[]) => {
    const integers = parts.filter(
      (part): part is Value => typeof part !== "string" && part.width === undefined,
    );
    const letters = parts.reduce(
      (sum, part) => sum + (typeof part === "string" ? part.length : (part.width ?? 0)),
      0,
    );
    if (integers.length === 0) return letters;
    const digits = integers
      .map((part): JsValue => createInteger(countDigits(part, getLimits(part))))
      .reduce((sum, added) =>
        typeof sum === "number" && typeof added === "number"
          ? sum + added
          : getArithmetic("+", sum, added, heap.node),
      );
    if (typeof digits === "number") return digits + letters;
    if (digits instanceof Symbolic) {
      const least = BigInt(integers.length);
      textDigits.limitTerm(digits.value, least, least * BigInt(MOST_DIGITS));
    }
    const length = getArithmetic("+", digits, letters, heap.node);
    if (length instanceof Symbolic && integers.length === 1) {
      length.value.textLength = { integer: integers[0], letters };
    }
    return length;
  };

  const isText = (value: JsValue) =>
    typeof value === "string" || (value instanceof Symbolic && value.type === "string");

  const toKey = (value: JsValue): Key => {
    if (typeof value === "string" || typeof value === "symbol") return value;
    return toText(value);
  };

  const readFew = (value: JsValue, index: JsValue): { value: JsValue } | undefined => {
    if (!(index instanceof Symbolic) || index.type !== "number") return undefined;
    if (!(value instanceof JsObject) || value.proxy !== undefined) return undefined;
    const limits = getLimits(index.value);
    if (limits.low === undefined || limits.high === undefined) return undefined;
    const first = Number(limits.low);
    const size = Number(limits.high) - first + 1;
    if (size > MOST_KNOWN) return undefined;
    const held = Array.from({ length: size }, (_value, offset) => {
      const property = getOwn(value, String(first + offset));
      return property?.kind === "data" ? property.value : undefined;
    });
    if (
      held[0] !== undefined &&
      isPrimitive(held[0]) &&
      held.every((inner) => Object.is(inner, held[0]))
    ) {
      return { value: held[0] };
    }
    let low = 0;
    let high = size - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (test(getRelation(">=", index, first + middle, heap.node))) low = middle;
      else high = middle - 1;
    }
    return { value: get(value, String(first + low)) };
  };

  const setBinding = (binding: Binding, value: Stored) => {
    if (isOld(binding) && !bindings.has(binding)) bindings.set(binding, binding.value);
    if (binding.isInitialized) recordBinding(binding);
    binding.value = value;
  };

  const getPrivate = (value: JsValue, name: PrivateName): Property => {
    const property = value instanceof JsObject ? value.properties.get(name) : undefined;
    if (property !== undefined) return property;
    throw createError(
      "TypeError",
      `Cannot read private member ${name.text} from an object whose class did not declare it`,
    );
  };

  const readPrivate = (value: JsValue, name: PrivateName): JsValue => {
    const property = getPrivate(value, name);
    if (property.kind === "data") return resolve(property.value);
    if (property.get === undefined) {
      throw createError("TypeError", `'${name.text}' was defined without a getter`);
    }
    return call(property.get, value, []);
  };

  const writePrivate = (value: JsValue, name: PrivateName, next: JsValue) => {
    const property = getPrivate(value, name);
    if (property.kind === "data" && property.isWritable && value instanceof JsObject) {
      setProperty(value, name, { ...property, value: next });
      return;
    }
    if (property.kind === "data" || property.set === undefined) {
      throw createError("TypeError", `Private member '${name.text}' is not writable`);
    }
    call(property.set, value, [next]);
  };

  const addPrivate = (object: JsObject, name: PrivateName, property: Property) => {
    const known = object.properties.get(name);
    if (known !== undefined && known.kind === "data") {
      throw createError("TypeError", `Cannot initialize ${name.text} twice on the same object`);
    }
    setProperty(object, name, property);
  };

  const emptyContext: ReadonlyMap<JsObject, JsValue> = new Map();
  const hooks: Hooks = { replaceCall: undefined, pending: undefined, runStateMethod: undefined };

  const heap = {
    node: start,
    context: emptyContext,
    ...hooks,
    isWritten: (object: JsObject) => listWritten(0).objects.has(object),
    mark,
    runAt,
    getStateAt,
    getDifference,
    getLabel,
    getCount: () => count,
    createOpaque,
    requireDescribed,
    isNullish,
    getUnknown,
    readElement,
    pushElement,
    popElement,
    getBaseLength,
    normalizeBase,
    defineBase: (base: ArrayBase, equal: ArrayBase) => baseDefinitions.set(base.id, equal),
    createObject,
    createPrivateName: (text: string) => new PrivateName(count++, text),
    createUnknown: (type: SymbolicType) => createUnknown(unknownCount++, type),
    requireReadable,
    readHost: (name: string, pinned: number | string): JsValue => {
      if (boundary > 0 || addPinned === undefined) {
        return createUnknown(unknownCount++, typeof pinned === "string" ? "string" : "number");
      }
      addPinned(name, pinned);
      return pinned;
    },
    requireKnown,
    resolve,
    toConcrete,
    createPlain,
    createArray,
    createFunction,
    createError,
    createHostError,
    requireKnownLock,
    createDescriptor,
    createId: () => count++,
    createBinding: (name: string, kind: Binding["kind"]): Binding => {
      const binding: Binding = {
        id: count++,
        name,
        value: undefined,
        isInitialized: false,
        kind,
      };
      if (boundary === 0) loaded.push(binding);
      return binding;
    },
    loaded,
    addStack,
    isBuiltin: (object: JsObject) => object.id < builtinCount,
    settleBuiltins: () => {
      builtinCount = count;
    },
    bindHost,
    getHosted,
    matchHost,
    readPrivate,
    writePrivate,
    addPrivate,
    getPrototype,
    getPrototypeOf,
    refuse,
    touch,
    setProperty,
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
    copied,
    carried,
    isLocked,
    isFrozen,
    freeze,
    seal,
    isNegativeZero,
    equals,
    test,
    isOld,
    listRecord,
    findEntry,
    toPrimitive,
    toText,
    joinTexts,
    getLimits,
    isKnown,
    readFew,
    readTextParts,
    cutDigits: textDigits.cutDigits,
    joinLetters: textDigits.joinLetters,
    setBounds,
    isText,
    toKey,
    setBinding,
    settle: () => {
      boundary = count;
      unknownBoundary = unknownCount;
      bindings = new Map();
      objects = new Map();
    },
    getChanges: (): Changes => ({ bindings, objects }),
    restore: () => {
      carried.length = 0;
      unknownCount = unknownBoundary;
      for (const [binding, value] of bindings) binding.value = value;
      for (const [object, state] of objects) {
        writeState(object, state);
      }
      epochs = [];
      visits = [];
      labels = new Map();
      baseDefinitions = new Map();
      bindings = new Map();
      objects = new Map();
    },
  };
  return heap;
};
