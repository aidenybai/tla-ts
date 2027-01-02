import type ts from "@typescript/typescript6";
import { getNumber, simple, type Value } from "../proof-values";
import type { Question } from "./unknown-samples";

/** The name of a private member, which each evaluation of its class makes anew. */
export class PrivateName {
  readonly id: number;
  readonly text: string;
  readonly owner: ts.ClassLikeDeclaration | undefined;
  shared: Property | undefined = undefined;
  constructor(id: number, text: string, owner?: ts.ClassLikeDeclaration) {
    this.id = id;
    this.text = text;
    this.owner = owner;
  }
}

/** A key that is a text which a proof doesn't know, such as `step.name`. */
export class TextKey {
  readonly text: Symbolic;
  constructor(text: Symbolic) {
    this.text = text;
  }
  toString() {
    return this.text.value.text;
  }
}

export type KnownKey = string | symbol;

export type KnownMember = KnownKey | PrivateName;

export type Key = string | symbol | TextKey;

/** Stands for the keys of all members. */
export const ANY_KEY = Symbol("any key");

/** Stands for all keys that are symbols. */
export const ANY_SYMBOL = Symbol("any symbol");

/** The keys of the members that code may change in functions and classes of the program, and in their prototypes. */
export interface FunctionKeys {
  functions: Set<Key>;
  /** The members of a function or class that the code names, by the node that makes it. */
  members: Map<ts.Node, Set<Key>>;
}

/** The keys of the members that code may change in objects that no module state holds. */
export interface ChangedKeys extends FunctionKeys {
  builtins: Set<Key>;
  /** The members among them of an object that the code names, such as Math, which isn't a prototype. */
  named: Set<Key>;
  /** The keys that code may write in one of JavaScript's own objects, or under ANY_KEY add to any of them. */
  extended: Map<object | typeof ANY_KEY, Set<Key>>;
  /** What only an export changes of which the proof prints that it changes nothing. */
  assumed: FunctionKeys;
}

export interface ChangeSearchOptions {
  /** Whether any code of the program may run. */
  isWhole: boolean;
  /** Whether the proof prints that the code changes nothing, so that only the changes it shows count. */
  isAssumed: boolean;
}

export const createChanges = (keys: Iterable<Key> = []): ChangedKeys => ({
  builtins: new Set(keys),
  named: new Set(),
  extended: new Map(),
  functions: new Set(keys),
  members: new Map(),
  assumed: { functions: new Set(), members: new Map() },
});

export const addMember = (changes: FunctionKeys, node: ts.Node, key: Key) => {
  const keys = changes.members.get(node);
  if (keys === undefined) changes.members.set(node, new Set([key]));
  else keys.add(key);
};

const addFunctionKeys = (known: FunctionKeys, added: FunctionKeys) => {
  for (const key of added.functions) known.functions.add(key);
  for (const [node, keys] of added.members) {
    for (const key of keys) addMember(known, node, key);
  }
};

export const addExtended = (
  changes: ChangedKeys,
  host: object | typeof ANY_KEY,
  keys: Iterable<Key>,
) => {
  const known = changes.extended.get(host) ?? new Set();
  for (const key of keys) known.add(key);
  changes.extended.set(host, known);
};

export const addChanges = (known: ChangedKeys, added: ChangedKeys) => {
  for (const key of added.builtins) known.builtins.add(key);
  for (const key of added.named) known.named.add(key);
  for (const [host, keys] of added.extended) addExtended(known, host, keys);
  addFunctionKeys(known, added);
  addFunctionKeys(known.assumed, added.assumed);
};

export type MemberKey = Key | PrivateName;

interface KeyTests {
  isSame: (left: string | TextKey, right: string | TextKey) => boolean;
  isIndex: (key: TextKey) => boolean;
  isBefore: (left: TextKey, right: string | TextKey) => boolean;
}

/** The members of an object with keys that a proof doesn't know. Each access asks which of its keys are the same. */
export class TextKeyed extends Map<MemberKey, Property> {
  readonly tests: KeyTests;
  constructor(members: Iterable<[MemberKey, Property]>, tests: KeyTests) {
    super();
    this.tests = tests;
    for (const [key, property] of members) super.set(key, property);
  }
  override get(key: MemberKey) {
    return super.get(this.find(key));
  }
  override has(key: MemberKey) {
    return super.has(this.find(key));
  }
  override set(key: MemberKey, property: Property) {
    return super.set(this.find(key), property);
  }
  override delete(key: MemberKey) {
    return super.delete(this.find(key));
  }
  find(key: MemberKey): MemberKey {
    if (super.has(key) || typeof key === "symbol" || key instanceof PrivateName) return key;
    for (const own of this.keys()) {
      const isMaybeSame =
        own instanceof TextKey || (key instanceof TextKey && typeof own === "string");
      if (isMaybeSame && this.tests.isSame(own, key)) return own;
    }
    return key;
  }
}

export interface Members extends Iterable<[MemberKey, Property]> {
  readonly size: number;
  get: (key: MemberKey) => Property | undefined;
  has: (key: MemberKey) => boolean;
  delete: (key: MemberKey) => boolean;
  set: (key: KnownMember, property: Property) => unknown;
  keys: () => MapIterator<MemberKey>;
  values: () => MapIterator<Property>;
}

export const copyMembers = (members: Members): Members =>
  members instanceof TextKeyed
    ? new TextKeyed(members, members.tests)
    : new Map<MemberKey, Property>(members);

export interface ClassField {
  key: MemberKey;
  node: ts.PropertyDeclaration;
}

export interface PrivateMethod {
  name: PrivateName;
  property: Property;
}

export type FormulaType = "number" | "boolean" | "string";

/** What TLA+ writes a value as. A program can carry and compare an opaque value, whose type says nothing. */
export type SymbolicType = FormulaType | "opaque";

/** A number, boolean or string that depends on the state or a parameter. A number is an integer. */
export class Symbolic {
  readonly type: SymbolicType;
  readonly value: Value;
  readonly key: string;
  readonly isNegated: boolean;
  readonly questions: readonly Question[];
  constructor(
    type: SymbolicType,
    value: Value,
    key = value.text,
    isNegated = false,
    questions: readonly Question[] = [],
  ) {
    this.type = type;
    this.value = value;
    this.key = key;
    this.isNegated = isNegated;
    this.questions = questions;
  }
}

/** An integer over a positive integer, or over an integer that the state gives and isn't 0, which only a rounding makes an integer. */
export class Quotient {
  readonly dividend: Value;
  readonly divisor: bigint | Value;
  constructor(dividend: Value, divisor: bigint | Value) {
    this.dividend = dividend;
    this.divisor = divisor;
  }
}

export type Primitive = undefined | null | boolean | number | string | symbol | bigint;

export type JsValue = Primitive | Symbolic | Quotient | JsObject;

/** The elements of an array of any length, below those that a run adds. */
export interface ArrayBase {
  id: number;
  length: Value;
  /** How many elements the array has at least. */
  least: number;
  /** How many of the unknown elements a run took off the end. */
  removed: number;
  added: readonly Stored[];
  /** The unknown elements that a run has read, by the text of their index. */
  elements: ReadonlyMap<string, Stored>;
  readElement: (index: JsValue) => Stored;
}

/** One value of a place whose values the proof lists, with a text that no other value of it has. */
export interface Member {
  text: string;
  value: JsValue;
}

/** What a place whose values the proof lists holds: one of them, which the first read picks. */
export class Choice {
  readonly pick: () => Member;
  member: Member | undefined;
  isEarlier = false;
  constructor(pick: () => Member) {
    this.pick = pick;
    this.member = undefined;
  }
}

/** Ends a path on which a value would have a type that it can't have. */
export class Impossible {}

/** What a variable or a property holds. */
export type Stored = JsValue | Choice;

export interface DataProperty {
  kind: "data";
  value: Stored;
  isWritable: boolean;
  isEnumerable: boolean;
  isConfigurable: boolean;
  optionalPath?: string;
  isUndeclared?: boolean;
}

export interface AccessorProperty {
  kind: "accessor";
  get: JsObject | undefined;
  set: JsObject | undefined;
  isEnumerable: boolean;
  isConfigurable: boolean;
}

export type Property = DataProperty | AccessorProperty;

export type Call = (
  receiver: JsValue,
  args: readonly JsValue[],
  newTarget: JsObject | undefined,
) => JsValue;

export interface ProxyParts {
  target: JsObject;
  handler: JsObject;
}

export type ObjectClass =
  | "Object"
  | "Array"
  | "Function"
  | "Arguments"
  | "Error"
  | "Map"
  | "Set"
  | "WeakMap"
  | "WeakSet"
  | "RegExp"
  | "Date"
  | "TypedArray"
  | "ArrayBuffer"
  | "SharedArrayBuffer"
  | "DataView"
  | "Wrapper"
  | "Proxy";

export type TypedArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array;

/** The numbers of a typed array, and the object that its buffer was made for. */
export interface TypedParts {
  elements: TypedArray;
  owner: JsObject;
}

/** A variable of a scope, which its functions share. */
export interface Binding {
  id: number;
  name: string;
  value: Stored;
  isInitialized: boolean;
  /** Whether a write changes it, throws, or as the name of a function expression throws in strict code only. */
  kind: "variable" | "constant" | "name";
}

/** A function that a program makes, by the parts of its scope that its code reads. */
export interface Closure {
  node: ts.Node;
  bindings: readonly Binding[];
  receiver: JsValue;
  create: (bindings: readonly Binding[]) => CreatedClosure;
}

export interface CreatedClosure {
  value: JsObject;
  setReceiver: (receiver: JsValue) => void;
}

export interface UnknownKeys {
  source: string;
  missing: ReadonlySet<Key>;
  isPrototypeUnknown: boolean;
  /** The declared type of the state's object that a copy comes from. */
  givenType?: ts.Type;
}

export class JsObject {
  readonly id: number;
  className: ObjectClass;
  prototype: JsObject | null;
  isExtensible = true;
  properties: Members = new Map<MemberKey, Property>();
  entries: Map<JsValue, JsValue> | undefined = undefined;
  call: Call | undefined = undefined;
  isConstructor = false;
  source: (() => JsValue) | undefined = undefined;
  getClosure: (() => Closure) | undefined = undefined;
  code: ts.Node | undefined = undefined;
  origin: JsObject | undefined = undefined;
  listCaptured: (() => readonly JsValue[]) | undefined = undefined;
  proxy: ProxyParts | undefined = undefined;
  isRevoked = false;
  pattern: RegExp | undefined = undefined;
  typed: TypedParts | undefined = undefined;
  bytes: JsObject | undefined = undefined;
  time = NaN;
  primitive: JsValue = undefined;
  mapped: Map<Key, Binding> | undefined = undefined;
  host: object | undefined = undefined;
  term: string | undefined = undefined;
  givenType: ts.Type | undefined = undefined;
  opened: string | undefined = undefined;
  openedTuple: string | undefined = undefined;
  isExit = false;
  isPlain = false;
  isInstance = false;
  isList = false;
  isRecord = false;
  primitiveTypes: readonly string[] = [];
  unknownKeys: UnknownKeys | undefined = undefined;
  base: ArrayBase | undefined = undefined;
  findBinding: ((name: string) => Binding | undefined) | undefined = undefined;
  isCopy = false;
  boundTarget: JsObject | undefined = undefined;
  constructor(id: number, className: ObjectClass, prototype: JsObject | null) {
    this.id = id;
    this.className = className;
    this.prototype = prototype;
  }
}

export const isFromCaller = (value: JsValue): value is JsObject =>
  value instanceof JsObject && (value.opened !== undefined || value.openedTuple !== undefined);

/** Whether a caller may pass a list, a function or an object of any class for an object that it gives. */
export const isOfOpenKind = (value: JsValue): boolean =>
  value instanceof JsObject &&
  (value.opened !== undefined || value.givenType !== undefined) &&
  value.className === "Object" &&
  value.call === undefined &&
  !value.isInstance;

/** Whether an object may be a Proxy of the caller or have any prototype. */
export const isMaybeProxy = (value: JsValue): boolean =>
  value instanceof JsObject &&
  (value.givenType !== undefined || isFromCaller(value)) &&
  !value.isInstance;

/** Whether an object may be one of JavaScript's own, such as a RegExp or a Number object. */
export const isMaybeBuiltin = (value: JsValue): value is JsObject =>
  isFromCaller(value) && !value.isPlain;

/** Whether an object may have more properties than the prover knows. */
export const isIncomplete = (value: JsObject) =>
  value.isCopy || value.term !== undefined || isFromCaller(value);

/** A name for what a field holds, which no other field of the object has. */
export const getFieldPath = (place: string, key: MemberKey) =>
  typeof key === "string" && /[.[#]/.test(key)
    ? `${place}.${JSON.stringify(key)}`
    : `${place}.${key instanceof PrivateName ? key.text : String(key)}`;

/** The values that an object refers to, apart from those that its function captures. */
export const listParts = (
  object: Pick<JsObject, "properties" | "entries" | "prototype"> &
    Partial<Pick<JsObject, "proxy" | "typed" | "bytes">>,
): Stored[] => [
  ...[...object.properties.values()].flatMap((property) =>
    property.kind === "data" ? [property.value] : [property.get, property.set],
  ),
  ...[...(object.entries ?? [])].flat(),
  object.prototype,
  object.proxy?.target,
  object.proxy?.handler,
  object.typed?.owner,
  object.bytes,
];

export const isPrimitive = (value: Stored): value is Primitive =>
  !(
    value instanceof JsObject ||
    value instanceof Symbolic ||
    value instanceof Quotient ||
    value instanceof Choice
  );

/** The TLA+ term of an integer. */
export const getIntegerTerm = (value: JsValue): Value | undefined =>
  value instanceof Symbolic && value.type === "number"
    ? value.value
    : typeof value === "number" && Number.isInteger(value)
      ? getNumber(BigInt(value))
      : undefined;

export const UNKNOWN = "\0";

/** A value that the host picks, which a program can carry but not test. */
export const createUnknown = (id: number | string, type: SymbolicType) =>
  type === "number"
    ? new Quotient(simple(`${UNKNOWN}${id}`), 1n)
    : new Symbolic(type, simple(`${UNKNOWN}${id}`));

export const createSkippedValue = (name: string, id: number) =>
  new Symbolic("opaque", simple(`?${name}${UNKNOWN}${id}`));

export const getOpaqueName = (value: Symbolic) => value.value.text.slice(1).split(UNKNOWN)[0];

export const isOpaque = (value: Stored): value is Symbolic =>
  value instanceof Symbolic && value.type === "opaque";

export const getIdentity = (value: Symbolic) =>
  value.type === "opaque" ? value.key : value.value.text;

/** Whether two values of unknown type are equal by ===, unless they are NaN. */
export const hasSameKey = (left: JsValue, right: JsValue) =>
  isOpaque(left) && isOpaque(right) && left.key === right.key;

const getStoredText = (key: string) => `?the key ${key.slice(1)}`;

export const isStoredKey = (value: Symbolic) => value.value.text === getStoredText(value.key);

export const createStoredKey = (value: JsValue): JsValue =>
  isOpaque(value) ? new Symbolic("opaque", simple(getStoredText(value.key)), value.key) : value;

/** Whether a value may be an object. */
export const isMaybeObject = (value: Stored) =>
  value instanceof JsObject || value instanceof Choice || isOpaque(value);

/** What typeof gives a value. */
export const getTypeName = (value: JsValue) =>
  value instanceof Symbolic
    ? value.type
    : value instanceof Quotient
      ? "number"
      : value instanceof JsObject
        ? value.call === undefined
          ? "object"
          : "function"
        : typeof value;

export const isUnknown = (value: Stored) =>
  (value instanceof Symbolic && value.value.text.includes(UNKNOWN)) ||
  (value instanceof Quotient && value.dividend.text.includes(UNKNOWN));

/** Whether two values are the same value, by the text of what depends on the state. */
export const isSame = (left: Stored, right: Stored) =>
  left instanceof Symbolic && right instanceof Symbolic
    ? left.type === right.type && left.value.text === right.value.text
    : Object.is(left, right);

export const isSameProperty = (left: Property, right: Property | undefined) =>
  right !== undefined &&
  left.isEnumerable === right.isEnumerable &&
  left.isConfigurable === right.isConfigurable &&
  (left.kind === "data"
    ? right.kind === "data" &&
      left.isWritable === right.isWritable &&
      left.optionalPath === right.optionalPath &&
      isSame(left.value, right.value)
    : right.kind === "accessor" && left.get === right.get && left.set === right.set);

export const createDataProperty = (value: Stored): DataProperty => ({
  kind: "data",
  value,
  isWritable: true,
  isEnumerable: true,
  isConfigurable: true,
});

export const isArrayIndex = (key: string) =>
  String(Number(key) >>> 0) === key && key !== "4294967295";

const addUnknownIndexes = (
  indexes: readonly string[],
  texts: readonly TextKey[],
  tests: KeyTests,
) => {
  const sorted: (string | TextKey)[] = [...indexes];
  for (const text of texts) {
    const position = sorted.findIndex((other) => tests.isBefore(text, other));
    sorted.splice(position === -1 ? sorted.length : position, 0, text);
  }
  return sorted;
};

/** The keys of an object's own properties, in the order JavaScript lists them. */
export const getOrderedKeys = (object: Pick<JsObject, "properties" | "typed">): Key[] => {
  const members = object.properties;
  const indexes: string[] = [];
  const names: (string | TextKey)[] = [];
  const symbols: symbol[] = [];
  for (const key of members.keys()) {
    if (key instanceof PrivateName) continue;
    if (typeof key === "symbol") symbols.push(key);
    else if (typeof key === "string" && isArrayIndex(key)) indexes.push(key);
    else names.push(key);
  }
  indexes.sort((left, right) => Number(left) - Number(right));
  const elements: Key[] = Array.from(object.typed?.elements.keys() ?? [], String);
  if (!(members instanceof TextKeyed) || indexes.length + names.length < 2) {
    return elements.concat(indexes, names, symbols);
  }
  const texts = names.filter(
    (key): key is TextKey => key instanceof TextKey && members.tests.isIndex(key),
  );
  return elements.concat(
    addUnknownIndexes(indexes, texts, members.tests),
    names.filter((key) => !(key instanceof TextKey && texts.includes(key))),
    symbols,
  );
};

export const getElements = (array: JsObject): Stored[] => {
  const length = array.properties.get("length");
  return Array.from(
    { length: length?.kind === "data" ? Number(length.value) : 0 },
    (_value, index) => {
      const element = array.properties.get(String(index));
      return element?.kind === "data" ? element.value : undefined;
    },
  );
};
