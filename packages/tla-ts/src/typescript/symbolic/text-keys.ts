import type { Heap } from "./heap";
import { UNKNOWN_TEXT } from "./text-parts";
import {
  createDataProperty,
  isUnknown,
  JsObject,
  Symbolic,
  type JsValue,
  type MemberKey,
  type Property,
} from "./values";

interface Part {
  key: JsValue;
  value: JsValue;
}

class TextKeyed extends Map<MemberKey, Property> {
  readonly listed: Map<MemberKey, Property>;
  readonly parts: readonly Part[];
  readonly refuse: () => Error;
  constructor(listed: Map<MemberKey, Property>, parts: readonly Part[], refuse: () => Error) {
    super();
    this.listed = listed;
    this.parts = parts;
    this.refuse = refuse;
  }
  override get size(): number {
    throw this.refuse();
  }
  override get(): Property | undefined {
    throw this.refuse();
  }
  override has(): boolean {
    throw this.refuse();
  }
  override set(): this {
    throw this.refuse();
  }
  override delete(): boolean {
    throw this.refuse();
  }
  override forEach(): void {
    throw this.refuse();
  }
  override keys(): MapIterator<MemberKey> {
    throw this.refuse();
  }
  override values(): MapIterator<Property> {
    return [
      ...this.listed.values(),
      ...this.parts.map((part) => createDataProperty(part.value)),
    ].values();
  }
  override entries(): MapIterator<[MemberKey, Property]> {
    throw this.refuse();
  }
  override [Symbol.iterator](): MapIterator<[MemberKey, Property]> {
    throw this.refuse();
  }
}

export const copyMembers = (members: Map<MemberKey, Property>) =>
  members instanceof TextKeyed
    ? new TextKeyed(new Map(members.listed), members.parts, members.refuse)
    : new Map(members);

/** The only part of an object, if a proof doesn't know its key. */
export const getOnlyPart = (object: JsObject): [JsValue, JsValue] | undefined => {
  const own = object.properties;
  if (!(own instanceof TextKeyed) || own.listed.size > 0 || own.parts.length > 1) return undefined;
  return [own.parts[0].key, own.parts[0].value];
};

/** Reads and writes the parts of an object under texts that a proof doesn't know, such as `counts[step.name]`. */
export const createTextKeys = (heap: Heap) => {
  const isKeyed = (object: JsValue, key: unknown): object is JsObject =>
    object instanceof JsObject &&
    (key instanceof Symbolic
      ? key.type === "string" && !isUnknown(key)
      : typeof key === "string" && object.properties instanceof TextKeyed);

  const isEqual = (left: JsValue, right: JsValue) => heap.test(heap.equals(left, right));

  const open = (object: JsObject, key: JsValue) => {
    const own = object.properties;
    const listed = own instanceof TextKeyed ? own.listed : own;
    const isPlain =
      object.className === "Object" &&
      [object.proxy, object.typed, object.base, object.host, object.mapped].every(
        (part) => part === undefined,
      ) &&
      [object.term, object.opened, object.call, object.unknownKeys].every(
        (part) => part === undefined,
      ) &&
      [null, heap.getPrototype("Object")].includes(object.prototype) &&
      [...listed.values()].every((property) => property.kind === "data");
    if (!isPlain) throw heap.refuse(UNKNOWN_TEXT);
    if (key instanceof Symbolic) heap.followText(key);
    const parts = own instanceof TextKeyed ? own.parts : [];
    return { listed, parts, part: parts.find((inner) => isEqual(inner.key, key)) };
  };

  const findName = (keys: Iterable<MemberKey>, key: JsValue) =>
    [...keys].find((name) => typeof name === "string" && isEqual(name, key));

  const find = (object: JsObject, key: JsValue): { value: JsValue } | undefined => {
    const opened = open(object, key);
    if (opened.part !== undefined) return opened.part;
    const listedName = findName(opened.listed.keys(), key);
    const own = listedName === undefined ? undefined : opened.listed.get(listedName);
    if (own?.kind === "data") return { value: heap.resolve(own.value) };
    const prototype = object.prototype;
    if (prototype === null) return undefined;
    const name = findName(heap.getKeys(prototype), key);
    if (typeof name !== "string") return undefined;
    if (name === "__proto__") return { value: prototype };
    if (heap.getOwn(prototype, name)?.kind === "accessor") throw heap.refuse(UNKNOWN_TEXT);
    return { value: heap.get(prototype, name) };
  };

  const define = (object: JsObject, key: JsValue, value: JsValue) => {
    const opened = open(object, key);
    if (!object.isExtensible) throw heap.refuse(UNKNOWN_TEXT);
    heap.touch(object);
    const name = opened.part === undefined ? findName(opened.listed.keys(), key) : undefined;
    const own = name === undefined ? undefined : opened.listed.get(name);
    if (name !== undefined && own?.kind === "data") {
      if (!own.isWritable) throw heap.refuse(UNKNOWN_TEXT);
      opened.listed.set(name, { ...own, value });
      return;
    }
    const others = opened.parts.filter((inner) => inner !== opened.part);
    object.properties = new TextKeyed(opened.listed, [...others, { key, value }], () =>
      heap.refuse(UNKNOWN_TEXT),
    );
  };

  const write = (object: JsObject, key: JsValue, value: JsValue) => {
    const prototype = object.prototype;
    const opened = open(object, key);
    const isOwn = opened.part !== undefined || findName(opened.listed.keys(), key) !== undefined;
    if (!isOwn && prototype !== null && isEqual("__proto__", key)) {
      heap.trySet(prototype, "__proto__", value, object);
      return;
    }
    define(object, key, value);
  };

  return { isKeyed, find, define, write };
};
