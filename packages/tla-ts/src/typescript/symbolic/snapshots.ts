import type { Heap } from "./heap";
import {
  getOrderedKeys,
  isPrimitive,
  JsObject,
  PrivateName,
  type JsValue,
  type Member,
  type MemberKey,
  type Property,
  type Stored,
} from "./values";

const MOST_NESTED = 100;

/** Copies values of the state whole, each with a text that no other value has. */
export const createSnapshots = (heap: Heap) => {
  const symbols = new Map<symbol, string>();

  const getSymbolText = (symbol: symbol) => {
    const known = symbols.get(symbol) ?? `@${symbols.size}`;
    symbols.set(symbol, known);
    return known;
  };

  const getKeyText = (key: MemberKey) =>
    key instanceof PrivateName
      ? `${key.text}@${key.id}`
      : typeof key === "symbol"
        ? getSymbolText(key)
        : /^[\w$]+$/.test(key)
          ? key
          : getText(key);

  const getText = (value: Exclude<JsValue, JsObject>) => {
    if (typeof value === "string") return `'${value.replace(/[\\']/g, "\\$&")}'`;
    if (typeof value === "symbol") return getSymbolText(value);
    if (typeof value === "bigint") return `${value}n`;
    return Object.is(value, -0) ? "-0" : String(value);
  };

  const isNamed = (object: JsObject) => heap.isOld(object) || object.host !== undefined;

  const copyProperty = (property: Property, depth: number): { text: string; copy: Property } => {
    const flags = [
      property.isEnumerable ? "" : "e",
      property.isConfigurable ? "" : "c",
      property.kind === "accessor" || property.isWritable ? "" : "w",
    ].join("");
    if (property.kind === "accessor") {
      const parts = [property.get, property.set].map((part) => copy(part, depth).text);
      return { text: `${flags}(${parts.join()})`, copy: property };
    }
    const value = copy(property.value, depth);
    return {
      text: flags === "" ? value.text : `${flags}:${value.text}`,
      copy: { ...property, value: value.value },
    };
  };

  const getClassText = (object: JsObject) => {
    const prototype = object.prototype;
    const className = object.className;
    if (prototype === null) return `${className}/null`;
    if (!isNamed(prototype)) throw heap.refuse("an object of a class that a step makes");
    const isPlain =
      (className === "Object" || className === "Array") &&
      prototype === heap.getPrototype(className);
    return isPlain ? "" : `${className}/${prototype.id}`;
  };

  const requireCopyable = (object: JsObject) => {
    if (object.proxy !== undefined) throw heap.refuse("a proxy in the state");
    if (object.call !== undefined) throw heap.refuse("a function that a step makes in the state");
    if (object.mapped !== undefined) throw heap.refuse("a function's arguments in the state");
    if (object.typed !== undefined && object.typed.owner !== object) {
      throw heap.refuse("a view of another typed array in the state");
    }
  };

  const copyContents = (object: JsObject, target: JsObject, depth: number) => {
    if (depth > MOST_NESTED) throw heap.refuse("a value of the state that nests so deep");
    const keys: MemberKey[] = [
      ...getOrderedKeys({ properties: object.properties, typed: undefined }),
      ...[...object.properties.keys()].filter((key) => key instanceof PrivateName),
    ];
    const isList = object.className === "Array";
    target.properties = new Map();
    const parts = keys.flatMap((key) => {
      const property = object.properties.get(key);
      if (property === undefined) return [];
      const copied = copyProperty(property, depth + 1);
      target.properties.set(key, copied.copy);
      return [`${getKeyText(key)}:${copied.text}`];
    });
    if (object.entries !== undefined) {
      const entries = new Map<JsValue, JsValue>();
      for (const [key, value] of object.entries) {
        const copiedKey = copy(key, depth + 1);
        const copiedValue = object.className.endsWith("Set") ? copiedKey : copy(value, depth + 1);
        entries.set(copiedKey.value, copiedValue.value);
        parts.push(`${copiedKey.text}=>${copiedValue.text}`);
      }
      target.entries = entries;
    }
    if (object.typed !== undefined) {
      const elements = object.typed.elements.slice();
      if (target.typed === undefined) target.typed = { elements, owner: target };
      else target.typed.elements.set(elements);
      parts.push(`${elements.constructor.name} ${elements.join()}`);
    }
    if (object.className === "Date") {
      target.time = object.time;
      parts.push(String(object.time));
    }
    if (object.pattern !== undefined) {
      target.pattern = object.pattern;
      parts.push(String(object.pattern));
    }
    target.isExtensible = object.isExtensible;
    target.prototype = object.prototype;
    const body = parts.join();
    return `${getClassText(object)}${object.isExtensible ? "" : "!"}${isList ? `[${body}]` : `{${body}}`}`;
  };

  const open: JsObject[] = [];

  const copy = (stored: Stored, depth: number): Member => {
    const resolved = heap.resolve(stored);
    const value =
      resolved instanceof JsObject || isPrimitive(resolved) ? resolved : heap.toConcrete(resolved);
    if (!(value instanceof JsObject)) return { text: getText(value), value };
    if (isNamed(value)) return { text: `#${value.id}`, value };
    requireCopyable(value);
    if (open.includes(value)) throw heap.refuse("a value of the state that holds itself");
    open.push(value);
    try {
      const target = heap.createObject(value.className, value.prototype);
      const text = copyContents(value, target, depth);
      return { text, value: target };
    } finally {
      open.pop();
    }
  };

  const listContents = (value: JsObject, found: JsObject[]) => {
    for (const property of value.properties.values()) {
      if (property.kind === "data") listObjects(property.value, found);
    }
    for (const [key, entry] of value.entries ?? []) {
      listObjects(key, found);
      if (entry !== key) listObjects(entry, found);
    }
  };

  const listObjects = (stored: Stored, found: JsObject[]) => {
    const value = heap.resolve(stored);
    if (!(value instanceof JsObject) || isNamed(value)) return;
    found.push(value);
    listContents(value, found);
  };

  return {
    copyValue: (stored: Stored) => copy(stored, 0),
    copyContents: (object: JsObject, target: JsObject) => copyContents(object, target, 0),
    listObjects,
    listContents,
  };
};
