import {
  ANY_KEY,
  isSame,
  JsObject,
  listParts,
  PrivateName,
  TextKey,
  type JsValue,
  type Key,
  type Stored,
} from "./values";

interface Lookup {
  resolve: (stored: Stored) => JsValue;
  isOld: (object: JsObject) => boolean;
  isBuiltin: (object: JsObject) => boolean;
}

interface Written {
  /** The objects of the module that the running call wrote, as they were before. */
  objects: ReadonlyMap<JsObject, Pick<JsObject, "properties">>;
  isSkipped: (object: JsObject, key: Key) => boolean;
  /** Whether the argument is the result of a call that gave another object. */
  isApart: (object: JsObject) => boolean;
  /** Whether the argument is the result of a call, which no write since then reached. */
  isResult: boolean;
}

/** Keeps which objects of the module a caller may hold, because an export gives them. */
export const createHandedObjects = (heap: Lookup) => {
  const objects = new Set<JsObject>();
  const keys = new Set<Key>();
  const copies = new Map<JsObject, Set<Key>>();
  const apart = new Map<JsObject, Set<JsObject>>();

  const listObjects = (values: readonly Stored[]) => {
    const pending = [...values];
    const found = new Set<JsObject>();
    while (pending.length > 0) {
      const value = heap.resolve(pending.pop());
      if (!(value instanceof JsObject) || heap.isBuiltin(value) || found.has(value)) continue;
      found.add(value);
      pending.push(...listParts(value));
    }
    return found;
  };

  const addKeys = (object: JsObject) => {
    for (const key of object.properties.keys()) {
      if (!(key instanceof PrivateName)) keys.add(key instanceof TextKey ? ANY_KEY : key);
    }
  };

  const isChanged = (object: JsObject, before: Pick<JsObject, "properties">, key: Key) => {
    const known = before.properties.get(key);
    const next = object.properties.get(key);
    if (known === undefined || next === undefined) return known !== next;
    return !(
      known.kind === "data" &&
      next.kind === "data" &&
      isSame(heap.resolve(known.value), heap.resolve(next.value))
    );
  };

  return {
    count: () => objects.size + keys.size,
    note: (given: readonly Stored[], kept: readonly Stored[], taken: readonly Stored[]) => {
      const held = listObjects(kept);
      const passed = listObjects(taken);
      for (const object of listObjects(given)) {
        if (heap.isOld(object) && !object.isCopy) objects.add(object);
        else if (held.has(object) || (object.isCopy && !passed.has(object))) addKeys(object);
      }
      for (const object of passed) if (held.has(object)) addKeys(object);
    },
    has: (object: JsObject) => objects.has(object),
    noteCopy: (object: JsObject, key: Key | undefined) => {
      copies.set(
        object,
        (copies.get(object) ?? new Set()).add(
          key === undefined || key instanceof TextKey ? ANY_KEY : key,
        ),
      );
    },
    setApart: (argument: JsObject, object: JsObject) => {
      apart.set(argument, new Set([...(apart.get(argument) ?? []), object]));
    },
    reset: () => {
      copies.clear();
      apart.clear();
    },
    isHandedKey: (key: Key) => keys.has(key) || keys.has(ANY_KEY),
    findChangedCopy: (argument: JsObject, key: Key, isApart: (object: JsObject) => boolean) => {
      if (!keys.has(key) && !keys.has(ANY_KEY)) return undefined;
      for (const [object, changed] of copies) {
        if (apart.get(argument)?.has(object) === true) continue;
        if ((changed.has(key) || changed.has(ANY_KEY)) && !isApart(object)) return object;
      }
      return undefined;
    },
    findChanged: (argument: JsObject, key: Key, value: Stored, written: Written) => {
      for (const object of objects) {
        if (apart.get(argument)?.has(object) === true || written.isApart(object)) continue;
        if (written.isSkipped(object, key)) return object;
        if (written.isResult) continue;
        const before = written.objects.get(object);
        if (before === undefined || !isChanged(object, before, key)) continue;
        const next = object.properties.get(key);
        const isEqual =
          next?.kind === "data" && isSame(heap.resolve(next.value), heap.resolve(value));
        if (!isEqual) return object;
      }
      return undefined;
    },
  };
};
