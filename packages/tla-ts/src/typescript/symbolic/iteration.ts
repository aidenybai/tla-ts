import { getPresent } from "../../get-present";
import { getTruth } from "./arithmetic";
import { listNothing, Thrown, type Heap } from "./heap";
import { createStoredKey, JsObject, listParts, type JsValue } from "./values";

type IterationKind = "keys" | "values" | "entries";

export interface JsIterator extends IterableIterator<JsValue, unknown> {
  close?: () => IteratorResult<JsValue, unknown>;
  skip?: () => boolean;
}

const iterateArray = (heap: Heap, array: JsValue, kind: IterationKind) => {
  let index = 0;
  let isDone = false;
  const values: IterableIterator<JsValue> = {
    [Symbol.iterator]: () => values,
    next: () => {
      const length = isDone ? undefined : heap.get(array, "length");
      if (length !== undefined && typeof length !== "number") {
        throw heap.refuse("an array whose length depends on the state");
      }
      if (length === undefined || index >= length) {
        isDone = true;
        return { done: true, value: undefined };
      }
      const position = index++;
      if (kind === "keys") return { done: false, value: position };
      const value = heap.get(array, String(position));
      return {
        done: false,
        value: kind === "values" ? value : heap.createArray([position, value]),
      };
    },
  };
  return values;
};

export const readEntries = function* (heap: Heap, map: JsObject): Iterable<[JsValue, JsValue]> {
  for (const [key, value] of getPresent(map.entries)) {
    heap.requireRead(map);
    const known = createStoredKey(key);
    yield [known, map.className === "Set" ? known : value];
  }
  heap.requireRead(map);
};

const iterateEntries = function* (heap: Heap, map: JsObject, kind: IterationKind) {
  for (const [key, value] of readEntries(heap, map)) {
    yield kind === "keys" ? key : kind === "values" ? value : heap.createArray([key, value]);
  }
};

/** The values that a builtin iterator of an array, a Map or a Set gives. */
export const iterateBuiltin = (heap: Heap, value: JsValue, kind: IterationKind) =>
  value instanceof JsObject && value.entries !== undefined
    ? iterateEntries(heap, value, kind)
    : iterateArray(heap, value, kind);

/** The objects that a builtin iterator of an array, a Map or a Set may give. */
export const listElements = (value: JsValue) =>
  value instanceof JsObject
    ? [...listParts(value), ...(value.base?.added ?? [])].filter((part) => part instanceof JsObject)
    : [];

/** Adds the methods of a kind of the host's iterators, and gives what makes such an iterator over values. */
export const addIterator = (heap: Heap, hostIterator: Iterator<unknown>) => {
  const running = new WeakMap<JsObject, Iterator<JsValue>>();
  const hostPrototype: object = Object.getPrototypeOf(hostIterator);
  const prototype = heap.getHosted(hostPrototype, "an iterator's prototype");
  heap.defineHidden(
    prototype,
    "next",
    heap.createFunction(
      "next",
      0,
      (receiver) => {
        const known = receiver instanceof JsObject ? receiver : undefined;
        const values = known && running.get(known);
        if (known !== undefined && (known.isCopy || (values !== undefined && heap.isOld(known)))) {
          throw heap.refuseValue("an iterator that outlives its step");
        }
        if (values === undefined) {
          throw heap.createError("TypeError", "next called on an incompatible receiver");
        }
        const result = values.next();
        return heap.createPlain([
          ["value", result.done === true ? undefined : result.value],
          ["done", result.done === true],
        ]);
      },
      listNothing,
    ),
  );
  const common = heap.getHosted(Object.getPrototypeOf(hostPrototype), "Iterator's prototype");
  if (!common.properties.has(Symbol.iterator)) {
    heap.defineHidden(
      common,
      Symbol.iterator,
      heap.createFunction("[Symbol.iterator]", 0, (receiver) => receiver, listNothing),
    );
  }
  return (values: Iterator<JsValue>, listCaptured: () => readonly JsValue[]) => {
    const iterator = heap.createObject("Object", prototype);
    iterator.listCaptured = listCaptured;
    running.set(iterator, values);
    return iterator;
  };
};

/** The values that for...of and a spread take from a value. */
export const iterate = (heap: Heap, value: JsValue, method?: JsValue): JsIterator => {
  if (heap.isText(value)) {
    heap.getOwn(heap.getPrototype("String"), Symbol.iterator);
    return heap.toText(value)[Symbol.iterator]();
  }
  const callForObject = (called: JsValue, receiver: JsValue) => {
    const result = heap.call(called, receiver, []);
    if (heap.testObject(result)) return result;
    throw heap.createError("TypeError", "an iterator gives a value that is not an object");
  };
  const iterator = callForObject(method ?? heap.get(value, Symbol.iterator), value);
  const next = heap.get(iterator, "next");
  let isDone = false;
  const close = (): IteratorResult<JsValue, unknown> => {
    const ending = heap.get(iterator, "return");
    if (ending !== undefined && ending !== null) callForObject(ending, iterator);
    return { done: true, value: undefined };
  };
  const take = <Taken>(read: (result: JsValue) => Taken) => {
    if (isDone) return undefined;
    isDone = true;
    const result = callForObject(next, iterator);
    if (heap.test(getTruth(heap.get(result, "done")))) return undefined;
    const taken = { value: read(result) };
    isDone = false;
    return taken;
  };
  const values: JsIterator = {
    close,
    [Symbol.iterator]: () => values,
    skip: () => take(() => undefined) !== undefined,
    next: () => {
      const taken = take((result) => heap.get(result, "value"));
      return taken === undefined
        ? { done: true, value: undefined }
        : { done: false, value: taken.value };
    },
    return: () => {
      if (isDone) return { done: true, value: undefined };
      isDone = true;
      return close();
    },
  };
  return values;
};

/** Runs code that takes values, and closes them if it throws, where its error wins over one from closing. */
export const closeOnThrow = <Result>(
  values: Pick<Iterator<JsValue, unknown>, "return">,
  run: () => Result,
): Result => {
  try {
    return run();
  } catch (error) {
    if (!(error instanceof Thrown)) throw error;
    try {
      values.return?.();
    } catch (closeError) {
      if (!(closeError instanceof Thrown)) throw closeError;
    }
    throw error;
  }
};

/** Runs code that takes values, and closes them after it, where an error that the code throws wins. */
export const closeAfter = <Result>(
  values: Iterator<JsValue, unknown>,
  run: () => Result,
): Result => {
  const result = closeOnThrow(values, run);
  values.return?.();
  return result;
};

/** Visits the values that a built-in takes from an iterable. */
export const visitValues = (values: Iterator<JsValue, unknown>, visit: (value: JsValue) => void) =>
  closeAfter(values, () => {
    for (let next = values.next(); next.done !== true; next = values.next()) visit(next.value);
  });
