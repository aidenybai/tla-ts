import type { Tools } from "./builtin-tools";
import { listNothing, type Heap } from "./heap";
import { addIterator, closeOnThrow, iterate, type JsIterator } from "./iteration";
import { JsObject, type JsValue } from "./values";

const MOST_VALUES = 10_000;

type Visit = (value: JsValue, index: number) => JsValue;

const mapValues = function* (values: JsIterator, visit: Visit) {
  let index = 0;
  for (let next = values.next(); next.done !== true; next = values.next()) {
    const value = next.value;
    yield closeOnThrow(values, () => visit(value, index++));
  }
};

const takeValues = function* (values: JsIterator, count: number) {
  for (let taken = 0; taken < count; taken++) {
    const next = values.next();
    if (next.done === true) return;
    yield next.value;
  }
  values.return?.();
};

const dropValues = function* (values: JsIterator, count: number) {
  for (let dropped = 0; dropped < count; dropped++) {
    if (values.skip?.() !== true) return;
  }
  yield* mapValues(values, (value) => value);
};

const isLockedAsItCloses = () => {
  let isLocked = false;
  const helper = Iterator.from({
    next: () => ({ done: false, value: 0 }),
    return: () => {
      try {
        helper.next();
      } catch {
        // HACK: V8 throws here only if it locks the helper before it closes
        isLocked = true;
      }
      return { done: true, value: undefined };
    },
  }).map((value) => value);
  helper.next();
  helper.return?.();
  return isLocked;
};

/** Adds the methods that every iterator inherits, such as `map` and `take`. */
export const addIteratorHelpers = (heap: Heap, tools: Tools) => {
  const createIterator = addIterator(
    heap,
    [].values().map((value) => value),
  );
  const closers = new WeakMap<JsObject, () => void>();
  const getItself = heap.createFunction("itself", 0, (receiver) => receiver, listNothing);

  const createHelper = (held: readonly JsValue[], values: Iterator<JsValue>, close: () => void) => {
    let isStarted = false;
    let isLocked = false;
    const runLocked = <Result>(run: () => Result): Result => {
      if (isLocked) throw heap.createError("TypeError", "Generator is already running");
      isLocked = true;
      try {
        return run();
      } finally {
        isLocked = false;
      }
    };
    const helper = createIterator(
      {
        next: () => {
          isStarted = true;
          return runLocked(() => values.next());
        },
      },
      () => held,
    );
    closers.set(helper, () => (isStarted && isLockedAsItCloses() ? runLocked(close) : close()));
    return helper;
  };

  const requireIterator = (receiver: JsValue) => {
    if (!heap.testObject(receiver)) {
      throw heap.createError("TypeError", "an Iterator method called on a value that is no object");
    }
  };

  const read = <Checked>(receiver: JsValue, check: () => Checked) => {
    requireIterator(receiver);
    const close = () => {
      const ending = heap.get(receiver, "return");
      if (ending !== undefined && ending !== null) heap.call(ending, receiver, []);
      return { done: true, value: undefined };
    };
    const checked = closeOnThrow({ return: close }, check);
    return { values: iterate(heap, receiver, getItself, MOST_VALUES), checked };
  };

  const readVisit = (receiver: JsValue, callback: JsValue) => {
    const source = read(receiver, () => tools.requireFunction(callback));
    const visit: Visit = (value, index) => heap.call(source.checked, undefined, [value, index]);
    return { values: source.values, visit };
  };

  const readCount = (receiver: JsValue, count: JsValue) =>
    read(receiver, () => {
      const number = heap.toKnownNumber(count, "a count that depends on the state");
      if (Number.isNaN(number) || Math.trunc(number) < 0) {
        throw heap.createError("RangeError", `${number} must be positive`);
      }
      return Math.trunc(number);
    });

  const isTrue = (value: JsValue) => heap.test(heap.readTruth(value));

  const findValue = (receiver: JsValue, callback: JsValue, options: { isWanted: boolean }) => {
    const source = readVisit(receiver, callback);
    let index = 0;
    for (let next = source.values.next(); next.done !== true; next = source.values.next()) {
      const value = next.value;
      if (
        closeOnThrow(source.values, () => isTrue(source.visit(value, index++))) === options.isWanted
      ) {
        source.values.return?.();
        return { value };
      }
    }
    return undefined;
  };

  const flatten = (held: readonly JsValue[], values: JsIterator, visit: Visit) => {
    let inner: JsIterator | undefined;
    const run = function* () {
      for (const mapped of mapValues(values, visit)) {
        const current = closeOnThrow(values, () => {
          requireIterator(mapped);
          const method = heap.get(mapped, Symbol.iterator);
          return iterate(
            heap,
            mapped,
            method === undefined || method === null ? getItself : method,
            MOST_VALUES,
          );
        });
        inner = current;
        for (;;) {
          const next = closeOnThrow(values, () => current.next());
          if (next.done === true) break;
          yield next.value;
        }
      }
    };
    const close = () => {
      closeOnThrow(values, () => inner?.return?.());
      values.return?.();
    };
    return createHelper(held, run(), close);
  };

  const createCloser = (values: JsIterator) => () => values.return?.();

  const helperPrototype: object = Object.getPrototypeOf([].values().map(() => 0));
  tools.addMethods(heap.getHosted(helperPrototype, "an iterator helper's prototype"), {
    return: (receiver: JsValue) => {
      const close = receiver instanceof JsObject ? closers.get(receiver) : undefined;
      if (!(receiver instanceof JsObject) || close === undefined) {
        throw heap.createError("TypeError", "return called on an incompatible receiver");
      }
      if (heap.isOld(receiver)) throw heap.refuseValue("an iterator that outlives its step");
      close();
      return heap.createPlain([
        ["value", undefined],
        ["done", true],
      ]);
    },
  });
  const prototype = heap.getHosted(Object.getPrototypeOf(helperPrototype), "Iterator's prototype");
  heap.defineHidden(
    prototype,
    Symbol.dispose,
    heap.createFunction(
      "[Symbol.dispose]",
      0,
      (receiver) => {
        const ending = heap.get(receiver, "return");
        if (ending !== undefined && ending !== null) heap.call(ending, receiver, []);
        return undefined;
      },
      listNothing,
    ),
  );
  tools.addMethods(prototype, {
    map: (receiver, args) => {
      const source = readVisit(receiver, args[0]);
      return createHelper(
        [receiver, args[0]],
        mapValues(source.values, source.visit),
        createCloser(source.values),
      );
    },
    filter: (receiver, args) => {
      const source = readVisit(receiver, args[0]);
      const run = function* () {
        let index = 0;
        for (let next = source.values.next(); next.done !== true; next = source.values.next()) {
          const value = next.value;
          if (closeOnThrow(source.values, () => isTrue(source.visit(value, index++)))) yield value;
        }
      };
      return createHelper([receiver, args[0]], run(), createCloser(source.values));
    },
    take: (receiver, args) => {
      const source = readCount(receiver, args[0]);
      return createHelper(
        [receiver],
        takeValues(source.values, source.checked),
        createCloser(source.values),
      );
    },
    drop: (receiver, args) => {
      const source = readCount(receiver, args[0]);
      return createHelper(
        [receiver],
        dropValues(source.values, source.checked),
        createCloser(source.values),
      );
    },
    flatMap: (receiver, args) => {
      const source = readVisit(receiver, args[0]);
      return flatten([receiver, args[0]], source.values, source.visit);
    },
    forEach: (receiver, args) => {
      const source = readVisit(receiver, args[0]);
      mapValues(source.values, source.visit).toArray();
      return undefined;
    },
    reduce: (receiver, args) => {
      const source = read(receiver, () => tools.requireFunction(args[0]));
      const first = args.length > 1 ? undefined : source.values.next();
      if (first?.done === true) {
        throw heap.createError("TypeError", "Reduce of a done iterator with no initial value");
      }
      let result = first === undefined ? args[1] : first.value;
      let index = first === undefined ? 0 : 1;
      for (let next = source.values.next(); next.done !== true; next = source.values.next()) {
        const value = next.value;
        result = closeOnThrow(source.values, () =>
          heap.call(source.checked, undefined, [result, value, index++]),
        );
      }
      return result;
    },
    some: (receiver, args) => findValue(receiver, args[0], { isWanted: true }) !== undefined,
    every: (receiver, args) => findValue(receiver, args[0], { isWanted: false }) === undefined,
    find: (receiver, args) => findValue(receiver, args[0], { isWanted: true })?.value,
    toArray: (receiver: JsValue) => {
      requireIterator(receiver);
      return heap.createArray([...iterate(heap, receiver, getItself, MOST_VALUES)]);
    },
  });
};
