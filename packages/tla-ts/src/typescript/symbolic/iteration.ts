import { getPresent } from "../../get-present";
import { listNothing, Thrown, type Heap } from "./heap";
import {
  createStoredKey,
  isFromCaller,
  JsObject,
  listParts,
  type JsValue,
  type Key,
} from "./values";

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

const callForObject = (
  heap: Heap,
  called: JsValue,
  receiver: JsValue,
  args: readonly JsValue[],
) => {
  const result = heap.call(called, receiver, args);
  if (heap.testObject(result)) return result;
  throw heap.createError("TypeError", "an iterator gives a value that is not an object");
};

/** The values that for...of and a spread take from a value. */
export const iterate = (
  heap: Heap,
  value: JsValue,
  method?: JsValue,
  most = Infinity,
): JsIterator => {
  if (heap.isText(value)) {
    heap.getOwn(heap.getPrototype("String"), Symbol.iterator);
    return heap.toText(value)[Symbol.iterator]();
  }
  if (value !== undefined && value === heap.claimedArguments?.list) {
    return iterateBuiltin(heap, value, "values");
  }
  const iterator = callForObject(heap, method ?? heap.get(value, Symbol.iterator), value, []);
  heap.requireDescribed(iterator);
  const next = heap.get(iterator, "next");
  let isDone = false;
  let takenCount = 0;
  const close = (): IteratorResult<JsValue, unknown> => {
    const ending = heap.get(iterator, "return");
    if (ending !== undefined && ending !== null) callForObject(heap, ending, iterator, []);
    return { done: true, value: undefined };
  };
  const take = <Taken>(read: (result: JsValue) => Taken) => {
    if (isDone) return undefined;
    if (takenCount++ === most) throw heap.refuse(`an iterator that gives more than ${most} values`);
    isDone = true;
    const result = callForObject(heap, next, iterator, []);
    if (heap.test(heap.readTruth(heap.get(result, "done")))) return undefined;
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

/** Ends the body of a generator at a yield, because the code that takes its values stops. */
export class Left {}

type Give = (value: JsValue) => void;

/** Runs the body of a generator, which hands over each value that it yields. */
export type RunGenerator = (give: Give) => JsValue;

type Ending<Result> =
  | { kind: "result"; result: Result }
  | { kind: "thrown"; error: Thrown }
  | { kind: "left"; error: Left };

const findHolder = (heap: Heap, object: JsObject, key: Key) => {
  let holder: JsObject | null = object;
  while (
    holder !== null &&
    holder.proxy === undefined &&
    heap.getOwn(holder, key) === undefined &&
    !isFromCaller(holder)
  ) {
    holder = heap.getPrototypeOf(holder);
  }
  return holder;
};

const isHeld = (heap: Heap, object: JsObject, key: Key) => {
  const holder = findHolder(heap, object, key);
  return (
    holder === null ||
    (holder.proxy === undefined &&
      !isFromCaller(holder) &&
      heap.getOwn(holder, key)?.kind === "data")
  );
};

/** Whether an object still has the host's own method, which reading it gives without running code. */
export const isOwnMethod = (heap: Heap, object: JsObject, key: Key, method: JsValue) =>
  isHeld(heap, object, key) && heap.get(object, key) === method;

/** Hands over the values of an iterable, as yield* does, and gives the value that it ends with. */
export const delegate = (heap: Heap, value: JsValue, give: Give): JsValue => {
  if (heap.isText(value)) {
    for (const part of iterate(heap, value)) give(part);
    return undefined;
  }
  const iterator = callForObject(heap, heap.get(value, Symbol.iterator), value, []);
  const next = heap.get(iterator, "next");
  const readResult = (method: JsValue) => {
    const result = callForObject(heap, method, iterator, [undefined]);
    const isPlain =
      result instanceof JsObject && ["done", "value"].every((key) => isHeld(heap, result, key));
    if (!isPlain) {
      throw heap.refuseValue("a yield* whose iterator gives results that run code");
    }
    const isDone = heap.test(heap.readTruth(heap.get(result, "done")));
    return { isDone, value: heap.get(result, "value") };
  };
  for (let result = readResult(next); ; result = readResult(next)) {
    if (result.isDone) return result.value;
    try {
      give(result.value);
    } catch (error) {
      if (!(error instanceof Left)) throw error;
      const ending = heap.get(iterator, "return");
      if (ending !== undefined && ending !== null && !readResult(ending).isDone) {
        throw heap.refuseValue("a yield in a generator that is closing");
      }
      throw error;
    }
  }
};

/** Takes the values of a generator until take gives a result, where each yield waits for take. */
export const takeValues = <Result>(
  heap: Heap,
  run: RunGenerator,
  take: (value: JsValue) => Result | undefined,
): Result | undefined => {
  const left = new Left();
  let ending: Ending<Result> | undefined;
  try {
    run((value) => {
      if (ending !== undefined) throw heap.refuseValue("a yield in a generator that is closing");
      try {
        const result = take(value);
        if (result === undefined) return;
        ending = { kind: "result", result };
      } catch (error) {
        if (error instanceof Thrown) ending = { kind: "thrown", error };
        else if (error instanceof Left) ending = { kind: "left", error };
        else throw error;
      }
      throw left;
    });
  } catch (error) {
    if (error !== left && !(error instanceof Thrown && ending?.kind === "thrown")) throw error;
  }
  if (ending === undefined) return undefined;
  if (ending.kind !== "result") throw ending.error;
  return ending.result;
};

/** Runs code that takes values, and closes them if it throws, where its error wins over one from closing. */
export const closeOnThrow = <Result>(
  values: Pick<Iterator<JsValue, unknown>, "return">,
  run: () => Result,
): Result => {
  try {
    return run();
  } catch (error) {
    if (error instanceof Left) values.return?.();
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
