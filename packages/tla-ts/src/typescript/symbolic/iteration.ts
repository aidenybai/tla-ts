import { getPresent } from "../../get-present";
import { listNothing, type Heap } from "./heap";
import { JsObject, type JsValue } from "./values";

type IterationKind = "keys" | "values" | "entries";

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

const iterateEntries = function* (heap: Heap, map: JsObject, kind: IterationKind) {
  for (const [key, value] of getPresent(map.entries)) {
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
    heap.defineHidden(
      common,
      Symbol.iterator,
      heap.createFunction("[Symbol.iterator]", 0, (receiver) => receiver, listNothing),
    );
  }
  return (values: Iterator<JsValue>) => {
    const iterator = heap.createObject("Object", prototype);
    running.set(iterator, values);
    return iterator;
  };
};

/** The values that for...of and a spread take from a value. */
export const iterate = function* (
  heap: Heap,
  value: JsValue,
  method?: JsValue,
): Generator<JsValue, void> {
  if (heap.isText(value)) {
    yield* heap.toText(value);
    return;
  }
  const iterator = heap.call(method ?? heap.get(value, Symbol.iterator), value, []);
  const next = heap.get(iterator, "next");
  let isYielding = false;
  try {
    for (;;) {
      const result = heap.call(next, iterator, []);
      if (heap.get(result, "done") === true) return;
      const element = heap.get(result, "value");
      isYielding = true;
      yield element;
      isYielding = false;
    }
  } finally {
    const close = isYielding ? heap.get(iterator, "return") : undefined;
    if (close !== undefined) heap.call(close, iterator, []);
  }
};
