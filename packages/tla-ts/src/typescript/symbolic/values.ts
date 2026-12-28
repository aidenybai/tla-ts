import type ts from "@typescript/typescript6";
import { getNumber, simple, type Value } from "../proof-values";

/** The name of a private member, which each evaluation of its class makes anew. */
export class PrivateName {
  readonly id: number;
  readonly text: string;
  constructor(id: number, text: string) {
    this.id = id;
    this.text = text;
  }
}

export type Key = string | symbol;

export type MemberKey = Key | PrivateName;

export type FormulaType = "number" | "boolean" | "string";

/** What TLA+ writes a value as. A program can carry and compare an opaque value, whose type says nothing. */
export type SymbolicType = FormulaType | "opaque";

/** The integers from low to high for which a test of a term holds, before the test is negated. */
export interface Limits {
  low?: bigint;
  high?: bigint;
}

/** Some digits of an integer, which are 0 where its remainder by one integer is below another. */
export interface Block {
  integer: Value;
  from: bigint;
  to: bigint;
}

export interface Range extends Limits {
  term: string;
  /** The integer that the term writes, whose limits can also follow from what it is made of. */
  integer?: Value;
  /** The digits of other terms that are 0 exactly where the term is 0. */
  blocks?: readonly Block[];
}

/** The texts of the two integers that a test compares. */
export interface Sides {
  left: string;
  right: string;
}

/** A piece of a text: characters, or the integer whose digits they are. */
export type TextPart = string | Value;

/** A number, boolean or string that depends on the state or a parameter. A number is an integer. */
export class Symbolic {
  readonly type: SymbolicType;
  readonly value: Value;
  readonly key: string;
  readonly isNegated: boolean;
  readonly range: Range | undefined;
  readonly parts: readonly TextPart[] | undefined;
  readonly sides: Sides | undefined;
  constructor(
    type: SymbolicType,
    value: Value,
    key = value.text,
    isNegated = false,
    range?: Range,
    parts?: readonly TextPart[],
    sides?: Sides,
  ) {
    this.type = type;
    this.value = value;
    this.key = key;
    this.isNegated = isNegated;
    this.range = range;
    this.parts = parts;
    this.sides = sides;
  }
}

/** An integer over a positive integer, or over an integer that the state gives and isn't 0, which only a rounding makes an integer. */
export class Quotient {
  readonly dividend: Value;
  readonly divisor: bigint | Value;
  readonly key: string;
  readonly isRemainder: boolean;
  constructor(dividend: Value, divisor: bigint | Value, key = dividend.text, isRemainder = false) {
    this.dividend = dividend;
    this.divisor = divisor;
    this.key = key;
    this.isRemainder = isRemainder;
  }
}

export type Primitive = undefined | null | boolean | number | string | symbol | bigint;

export type JsValue = Primitive | Symbolic | Quotient | JsObject;

/** The elements of an array of any length, below those that a run adds. */
export interface ArrayBase {
  id: number;
  length: Value;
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

/** What a variable or a property holds. */
export type Stored = JsValue | Choice;

export interface DataProperty {
  kind: "data";
  value: Stored;
  isWritable: boolean;
  isEnumerable: boolean;
  isConfigurable: boolean;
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
  | "Proxy"
  | "Promise"
  | "Generator";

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

export class JsObject {
  readonly id: number;
  readonly className: ObjectClass;
  prototype: JsObject | null;
  isExtensible = true;
  properties = new Map<MemberKey, Property>();
  entries: Map<JsValue, JsValue> | undefined = undefined;
  call: Call | undefined = undefined;
  isConstructor = false;
  source: (() => string) | undefined = undefined;
  getClosure: (() => Closure) | undefined = undefined;
  code: ts.Node | undefined = undefined;
  origin: JsObject | undefined = undefined;
  listCaptured: (() => readonly JsValue[]) | undefined = undefined;
  proxy: ProxyParts | undefined = undefined;
  isRevoked = false;
  pattern: RegExp | undefined = undefined;
  typed: TypedParts | undefined = undefined;
  time: JsValue = NaN;
  mapped: Map<Key, Binding> | undefined = undefined;
  host: object | undefined = undefined;
  term: string | undefined = undefined;
  isPending = false;
  opened: string | undefined = undefined;
  isKnownClass = false;
  base: ArrayBase | undefined = undefined;
  findBinding: ((name: string) => Binding | undefined) | undefined = undefined;
  constructor(id: number, className: ObjectClass, prototype: JsObject | null) {
    this.id = id;
    this.className = className;
    this.prototype = prototype;
  }
}

/** The values that an object refers to, apart from those that its function captures. */
export const listParts = (
  object: Pick<JsObject, "properties" | "entries" | "prototype" | "proxy" | "typed">,
): Stored[] => [
  ...[...object.properties.values()].flatMap((property) =>
    property.kind === "data" ? [property.value] : [property.get, property.set],
  ),
  ...[...(object.entries ?? [])].flat(),
  object.prototype,
  object.proxy?.target,
  object.proxy?.handler,
  object.typed?.owner,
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

const UNKNOWN = "\0";

/** A value that the host picks, which a program can carry but not test. */
export const createUnknown = (id: number | string, type: SymbolicType) =>
  type === "number"
    ? new Quotient(simple(`${UNKNOWN}${id}`), 1n)
    : new Symbolic(type, simple(`${UNKNOWN}${id}`));

export const isOpaque = (value: Stored): value is Symbolic =>
  value instanceof Symbolic && value.type === "opaque";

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

const UNKNOWN_TEXT = "text ";

/** Text made of terms of the state, which a program can carry and compare with text of known parts. */
export const createUnknownText = (id: number, terms: string, parts?: readonly TextPart[]) =>
  new Symbolic(
    "string",
    simple(`${UNKNOWN}${UNKNOWN_TEXT}${id} of ${terms}`),
    undefined,
    undefined,
    undefined,
    parts,
  );

export const isUnknownText = (value: Stored): value is Symbolic =>
  value instanceof Symbolic && value.value.text.includes(`${UNKNOWN}${UNKNOWN_TEXT}`);

/** Whether two values are the same value, by the text of what depends on the state. */
export const isSame = (left: Stored, right: Stored) =>
  left instanceof Symbolic && right instanceof Symbolic
    ? left.type === right.type && left.value.text === right.value.text && left.key === right.key
    : Object.is(left, right);

export const isSameProperty = (left: Property, right: Property | undefined) =>
  right !== undefined &&
  left.isEnumerable === right.isEnumerable &&
  left.isConfigurable === right.isConfigurable &&
  (left.kind === "data"
    ? right.kind === "data" &&
      left.isWritable === right.isWritable &&
      isSame(left.value, right.value)
    : right.kind === "accessor" && left.get === right.get && left.set === right.set);

export const createDataProperty = (value: Stored): DataProperty => ({
  kind: "data",
  value,
  isWritable: true,
  isEnumerable: true,
  isConfigurable: true,
});

const isIndex = (key: Key) =>
  typeof key === "string" && String(Number(key) >>> 0) === key && key !== "4294967295";

/** The keys of an object's own properties, in the order JavaScript lists them. */
export const getOrderedKeys = (object: Pick<JsObject, "properties" | "typed">): Key[] => {
  const keys = [...object.properties.keys()].filter(
    (key): key is Key => !(key instanceof PrivateName),
  );
  return [
    ...Array.from(object.typed?.elements.keys() ?? [], String),
    ...keys.filter(isIndex).sort((left, right) => Number(left) - Number(right)),
    ...keys.filter((key) => typeof key === "string" && !isIndex(key)),
    ...keys.filter((key) => typeof key === "symbol"),
  ];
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
