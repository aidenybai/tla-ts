import { getNumber, type Value } from "../proof-values";

export type Key = string | symbol;

export type SymbolicType = "number" | "boolean" | "string";

/** A number, boolean or string that depends on the state or a parameter. A number is an integer. */
export class Symbolic {
  readonly type: SymbolicType;
  readonly value: Value;
  readonly key: string;
  readonly isNegated: boolean;
  constructor(type: SymbolicType, value: Value, key = value.text, isNegated = false) {
    this.type = type;
    this.value = value;
    this.key = key;
    this.isNegated = isNegated;
  }
}

/** An integer over a positive integer, or over an integer that the state gives and isn't 0, which only a rounding makes an integer. */
export class Quotient {
  readonly dividend: Value;
  readonly divisor: bigint | undefined;
  constructor(dividend: Value, divisor: bigint | undefined) {
    this.dividend = dividend;
    this.divisor = divisor;
  }
}

export type Primitive = undefined | null | boolean | number | string | symbol | bigint;

export type JsValue = Primitive | Symbolic | Quotient | JsObject;

export interface DataProperty {
  kind: "data";
  value: JsValue;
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
  | "Proxy";

export class JsObject {
  readonly id: number;
  readonly className: ObjectClass;
  prototype: JsObject | null;
  isExtensible = true;
  properties = new Map<Key, Property>();
  entries: Map<JsValue, JsValue> | undefined = undefined;
  call: Call | undefined = undefined;
  isConstructor = false;
  proxy: ProxyParts | undefined = undefined;
  isRevoked = false;
  pattern: RegExp | undefined = undefined;
  host: object | undefined = undefined;
  term: string | undefined = undefined;
  constructor(id: number, className: ObjectClass, prototype: JsObject | null) {
    this.id = id;
    this.className = className;
    this.prototype = prototype;
  }
}

export const isPrimitive = (value: JsValue): value is Primitive =>
  !(value instanceof JsObject || value instanceof Symbolic || value instanceof Quotient);

/** The TLA+ term of an integer. */
export const getIntegerTerm = (value: JsValue): Value | undefined =>
  value instanceof Symbolic && value.type === "number"
    ? value.value
    : typeof value === "number" && Number.isInteger(value)
      ? getNumber(BigInt(value))
      : undefined;

/** Whether two values are the same value, by the text of what depends on the state. */
export const isSame = (left: JsValue, right: JsValue) =>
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
      isSame(left.value, right.value)
    : right.kind === "accessor" && left.get === right.get && left.set === right.set);

export const createDataProperty = (value: JsValue): DataProperty => ({
  kind: "data",
  value,
  isWritable: true,
  isEnumerable: true,
  isConfigurable: true,
});

const isIndex = (key: Key) =>
  typeof key === "string" && String(Number(key) >>> 0) === key && key !== "4294967295";

/** The keys of an object's own properties, in the order JavaScript lists them. */
export const getOrderedKeys = (object: JsObject): Key[] => {
  const keys = [...object.properties.keys()];
  return [
    ...keys.filter(isIndex).sort((left, right) => Number(left) - Number(right)),
    ...keys.filter((key) => typeof key === "string" && !isIndex(key)),
    ...keys.filter((key) => typeof key === "symbol"),
  ];
};

export const getElements = (array: JsObject): JsValue[] => {
  const length = array.properties.get("length");
  return Array.from(
    { length: length?.kind === "data" ? Number(length.value) : 0 },
    (_value, index) => {
      const element = array.properties.get(String(index));
      return element?.kind === "data" ? element.value : undefined;
    },
  );
};
