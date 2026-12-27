import { getPresent } from "../../get-present";
import { listNothing, type Heap } from "./heap";
import { JsObject, type JsValue } from "./values";

type IterationKind = "keys" | "values" | "entries";

const iterateArray = function* (heap: Heap, array: JsValue, kind: IterationKind) {
  for (let index = 0; ; index++) {
    const length = heap.get(array, "length");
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

/** An iterator object over values. */
export const createIterator = (heap: Heap, values: Iterator<JsValue>) => {
  const iterator = heap.createPlain();
  heap.defineHidden(
    iterator,
    "next",
    heap.createFunction(
      "next",
      0,
      () => {
        if (heap.isOld(iterator)) throw heap.refuse("an iterator that outlives its step");
        const result = values.next();
        return heap.createPlain([
          ["value", result.done === true ? undefined : result.value],
          ["done", result.done === true],
        ]);
      },
      listNothing,
    ),
  );
  heap.defineHidden(
    iterator,
    Symbol.iterator,
    heap.createFunction("[Symbol.iterator]", 0, (receiver) => receiver, listNothing),
  );
  return iterator;
};

export const listCharacters = function* (heap: Heap, text: JsValue): Generator<JsValue, void> {
  const parts = typeof text === "string" ? undefined : heap.readTextParts(text);
  if (parts?.some((part) => typeof part === "string" && /[\ud800-\udfff]/.test(part)) !== false) {
    yield* heap.toText(text);
    return;
  }
  for (let index = 0; ; index++) {
    const character = heap.get(text, String(index));
    if (character === undefined) return;
    yield character;
  }
};

/** The values that for...of and a spread take from a value. */
export const iterate = function* (heap: Heap, value: JsValue): Generator<JsValue, void> {
  if (heap.isText(value)) {
    yield* listCharacters(heap, value);
    return;
  }
  const iterator = heap.call(heap.get(value, Symbol.iterator), value, []);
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
