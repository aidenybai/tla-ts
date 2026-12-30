import { getPresent } from "../../get-present";
import { getTruth } from "./arithmetic";
import { listNothing, Thrown, type Heap } from "./heap";
import { createStoredKey, JsObject, type JsValue } from "./values";

type IterationKind = "keys" | "values" | "entries";

interface JsIterator extends IterableIterator<JsValue, unknown> {
  close?: () => IteratorResult<JsValue, unknown>;
}

const iterateArray = function* (heap: Heap, array: JsValue, kind: IterationKind) {
  for (let index = 0; ; index++) {
    const length = heap.get(array, "length");
    if (length === undefined) return;
    if (typeof length !== "number") throw heap.refuse("an array whose length depends on the state");
    if (index >= length) return;
    if (kind === "keys") yield index;
    else {
      const value = heap.get(array, String(index));
      yield kind === "values" ? value : heap.createArray([index, value]);
    }
  }
};

export const readEntries = function* (map: JsObject): Iterable<[JsValue, JsValue]> {
  for (const [key, value] of getPresent(map.entries)) {
    const known = createStoredKey(key);
    yield [known, map.className === "Set" ? known : value];
  }
};

const iterateEntries = function* (heap: Heap, map: JsObject, kind: IterationKind) {
  for (const [key, value] of readEntries(map)) {
    yield kind === "keys" ? key : kind === "values" ? value : heap.createArray([key, value]);
  }
};

/** The values that a builtin iterator of an array, a Map or a Set gives. */
export const iterateBuiltin = (heap: Heap, value: JsValue, kind: IterationKind) =>
  value instanceof JsObject && value.entries !== undefined
    ? iterateEntries(heap, value, kind)
    : iterateArray(heap, value, kind);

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
        const values = receiver instanceof JsObject ? running.get(receiver) : undefined;
        if (!(receiver instanceof JsObject) || values === undefined) {
          throw heap.createError("TypeError", "next called on an incompatible receiver");
        }
        if (heap.isOld(receiver)) throw heap.refuse("an iterator that outlives its step");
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
    const getItself = heap.createFunction(
      "[Symbol.iterator]",
      0,
      (receiver) => receiver,
      listNothing,
    );
    heap.defineHidden(common, Symbol.iterator, getItself);
    heap.defineHidden(
      common,
      "toArray",
      heap.createFunction(
        "toArray",
        0,
        (receiver) => {
          if (heap.isText(receiver))
            throw heap.createError("TypeError", "a value is not an object");
          return heap.createArray([...iterate(heap, receiver, getItself)]);
        },
        listNothing,
      ),
    );
  }
  return (values: Iterator<JsValue>) => {
    const iterator = heap.createObject("Object", prototype);
    running.set(iterator, values);
    return iterator;
  };
};

/** The values that for...of and a spread take from a value. */
export const iterate = (heap: Heap, value: JsValue, method?: JsValue): JsIterator => {
  if (heap.isText(value)) return heap.toText(value)[Symbol.iterator]();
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
  const values: JsIterator = {
    close,
    [Symbol.iterator]: () => values,
    next: () => {
      if (isDone) return { done: true, value: undefined };
      isDone = true;
      const result = callForObject(next, iterator);
      if (heap.test(getTruth(heap.get(result, "done")))) return { done: true, value: undefined };
      const element = heap.get(result, "value");
      isDone = false;
      return { done: false, value: element };
    },
    return: () => {
      if (isDone) return { done: true, value: undefined };
      isDone = true;
      return close();
    },
  };
  return values;
};

/** Runs code that takes values, and closes them after it, where an error that the code throws wins. */
export const closeAfter = <Result>(
  values: Iterator<JsValue, unknown>,
  run: () => Result,
): Result => {
  let result: Result;
  try {
    result = run();
  } catch (error) {
    if (!(error instanceof Thrown)) throw error;
    try {
      values.return?.();
    } catch (closeError) {
      if (!(closeError instanceof Thrown)) throw closeError;
    }
    throw error;
  }
  values.return?.();
  return result;
};

/** Visits the values that a built-in takes from an iterable. */
export const visitValues = (values: Iterator<JsValue, unknown>, visit: (value: JsValue) => void) =>
  closeAfter(values, () => {
    for (let next = values.next(); next.done !== true; next = values.next()) visit(next.value);
  });
