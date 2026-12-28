import { getPresent } from "../../get-present";
import type { Method, Tools } from "./builtin-tools";
import { Thrown, type Heap } from "./heap";
import { iterate } from "./iteration";
import type { Timers } from "./timers";
import { createDataProperty, JsObject, type JsValue } from "./values";

type Settle = (value: JsValue) => void;

type Context = Heap["context"];

interface Reaction {
  onFulfilled: Settle;
  onRejected: Settle;
  context: Context;
}

interface Job {
  run: () => void;
  context: Context;
}

interface Capability {
  promise: JsObject;
  resolve: JsObject;
  reject: JsObject;
}

type Combinator = "all" | "allSettled" | "any" | "race";

export type Promises = ReturnType<typeof addPromises>;

/** Adds Promise and queueMicrotask, whose jobs a step runs before it ends. */
export const addPromises = (heap: Heap, globals: JsObject, tools: Tools, timers: Timers) => {
  const fulfilled = heap.createPrivateName("fulfilled");
  const rejected = heap.createPrivateName("rejected");
  const pending = new WeakMap<JsObject, Reaction[]>();
  const unhandled = new Set<JsObject>();
  let jobs: Job[] = [];

  const enqueue = (run: () => void, context = heap.context) => {
    jobs.push({ run, context });
  };

  const isPromise = (value: JsValue): value is JsObject =>
    value instanceof JsObject && value.className === "Promise";

  const create = () => {
    const promise = heap.createObject("Promise", promises.prototype);
    promise.isPending = true;
    pending.set(promise, []);
    return promise;
  };

  const requireNew = (promise: JsObject) => {
    if (heap.isOld(promise)) throw heap.refuse("a promise that settles after the step it began in");
  };

  const settle = (promise: JsObject, isFulfilled: boolean, value: JsValue) => {
    requireNew(promise);
    const reactions = getPresent(pending.get(promise));
    pending.delete(promise);
    promise.isPending = false;
    promise.properties.set(isFulfilled ? fulfilled : rejected, createDataProperty(value));
    if (!isFulfilled && reactions.length === 0) unhandled.add(promise);
    for (const reaction of reactions) {
      const run = isFulfilled ? reaction.onFulfilled : reaction.onRejected;
      enqueue(() => run(value), reaction.context);
    }
  };

  const reject = (promise: JsObject, reason: JsValue) => settle(promise, false, reason);

  const catchThrown = (run: () => void, onThrown: Settle) => {
    try {
      run();
    } catch (error) {
      if (!(error instanceof Thrown)) throw error;
      onThrown(error.value);
    }
  };

  const resolve = (promise: JsObject, value: JsValue) => {
    if (value === promise) {
      reject(promise, heap.createError("TypeError", "Chaining cycle detected for promise").value);
      return;
    }
    if (!(value instanceof JsObject)) {
      settle(promise, true, value);
      return;
    }
    catchThrown(
      () => {
        const then = heap.get(value, "then");
        if (!(then instanceof JsObject) || then.call === undefined) {
          settle(promise, true, value);
          return;
        }
        enqueue(() => {
          const capability = createCapability(promise);
          catchThrown(
            () => {
              heap.call(then, value, [capability.resolve, capability.reject]);
            },
            (reason) => {
              heap.call(capability.reject, undefined, [reason]);
            },
          );
        });
      },
      (reason) => reject(promise, reason),
    );
  };

  const createCapability = (promise = create()): Capability => {
    let isResolved = false;
    const createSettler = (run: Settle) =>
      heap.createFunction(
        "",
        1,
        (_receiver, args) => {
          if (isResolved) return undefined;
          requireNew(promise);
          isResolved = true;
          run(args[0]);
          return undefined;
        },
        () => [promise],
      );
    return {
      promise,
      resolve: createSettler((value) => resolve(promise, value)),
      reject: createSettler((reason) => reject(promise, reason)),
    };
  };

  const react = (promise: JsObject, onFulfilled: Settle, onRejected: Settle) => {
    const reactions = pending.get(promise);
    if (reactions !== undefined) {
      requireNew(promise);
      reactions.push({ onFulfilled, onRejected, context: heap.context });
      return;
    }
    const isFulfilled = promise.properties.has(fulfilled);
    const property = promise.properties.get(isFulfilled ? fulfilled : rejected);
    const value = property?.kind === "data" ? heap.resolve(property.value) : undefined;
    unhandled.delete(promise);
    enqueue(() => (isFulfilled ? onFulfilled : onRejected)(value));
  };

  const requireOwnClass = (constructor: JsValue) => {
    if (constructor !== promises.constructor) throw heap.refuse("a subclass of Promise");
  };

  const toPromise = (value: JsValue) => {
    if (isPromise(value)) {
      requireOwnClass(heap.get(value, "constructor"));
      return value;
    }
    const promise = create();
    resolve(promise, value);
    return promise;
  };

  const isCallable = (value: JsValue) => value instanceof JsObject && value.call !== undefined;

  const then = (receiver: JsValue, onFulfilled: JsValue, onRejected: JsValue) => {
    if (!isPromise(receiver)) {
      throw heap.createError("TypeError", "Promise.prototype.then called on no promise");
    }
    requireOwnClass(heap.get(receiver, "constructor"));
    const promise = create();
    const createReaction =
      (handler: JsValue, pass: Settle): Settle =>
      (value) => {
        if (!isCallable(handler)) {
          pass(value);
          return;
        }
        let result: JsValue;
        try {
          result = heap.call(handler, undefined, [value]);
        } catch (error) {
          if (!(error instanceof Thrown)) throw error;
          reject(promise, error.value);
          return;
        }
        resolve(promise, result);
      };
    react(
      receiver,
      createReaction(onFulfilled, (value) => resolve(promise, value)),
      createReaction(onRejected, (reason) => reject(promise, reason)),
    );
    return promise;
  };

  const promises = tools.addConstructor(
    "Promise",
    1,
    (_receiver, args, newTarget) => {
      if (newTarget === undefined) {
        throw heap.createError("TypeError", "Promise constructor cannot be invoked without 'new'");
      }
      requireOwnClass(newTarget);
      const executor = tools.requireFunction(args[0]);
      const capability = createCapability();
      catchThrown(
        () => {
          heap.call(executor, undefined, [capability.resolve, capability.reject]);
        },
        (reason) => {
          heap.call(capability.reject, undefined, [reason]);
        },
      );
      return capability.promise;
    },
    Promise,
  );

  const createFinally = (onFinally: JsValue, finish: (value: JsValue) => JsValue) =>
    heap.createFunction(
      "",
      1,
      (_receiver, args) =>
        then(
          toPromise(heap.call(onFinally, undefined, [])),
          heap.createFunction("", 0, () => finish(args[0])),
          undefined,
        ),
      () => [onFinally],
    );

  heap.defineHidden(
    promises.prototype,
    "then",
    heap.createFunction("then", 2, (receiver, args) => then(receiver, args[0], args[1])),
  );
  tools.addMethods(promises.prototype, {
    catch: (receiver, args) =>
      heap.call(heap.get(receiver, "then"), receiver, [undefined, args[0]]),
    finally: (receiver, args) => {
      const onFinally = args[0];
      return heap.call(
        heap.get(receiver, "then"),
        receiver,
        isCallable(onFinally)
          ? [
              createFinally(onFinally, (value) => value),
              createFinally(onFinally, (reason) => {
                throw new Thrown(reason, heap.node);
              }),
            ]
          : [onFinally, onFinally],
      );
    },
  });

  const combine =
    (kind: Combinator): Method =>
    (receiver, args) => {
      requireOwnClass(receiver);
      const capability = createCapability();
      const values: JsValue[] = [];
      let remaining = 1;
      const finish = () => {
        remaining--;
        if (remaining > 0 || kind === "race") return;
        if (kind === "any") throw heap.refuse("a Promise.any whose promises all reject");
        heap.call(capability.resolve, undefined, [heap.createArray(values)]);
      };
      const createElement = (index: number, wrap: (value: JsValue) => JsValue) => {
        let isCalled = false;
        return heap.createFunction(
          "",
          1,
          (_receiver, elements) => {
            if (isCalled) return undefined;
            isCalled = true;
            values[index] = wrap(elements[0]);
            finish();
            return undefined;
          },
          () => [capability.promise, ...values],
        );
      };
      const createHandlers = (index: number): JsValue[] =>
        kind === "race"
          ? [capability.resolve, capability.reject]
          : kind === "any"
            ? [capability.resolve, createElement(index, (reason) => reason)]
            : kind === "all"
              ? [createElement(index, (value) => value), capability.reject]
              : [
                  createElement(index, (value) =>
                    heap.createPlain([
                      ["status", "fulfilled"],
                      ["value", value],
                    ]),
                  ),
                  createElement(index, (reason) =>
                    heap.createPlain([
                      ["status", "rejected"],
                      ["reason", reason],
                    ]),
                  ),
                ];
      catchThrown(
        () => {
          const toNext = tools.requireFunction(heap.get(receiver, "resolve"));
          for (const element of iterate(heap, args[0])) {
            const index = values.push(undefined) - 1;
            const next = heap.call(toNext, receiver, [element]);
            remaining++;
            heap.call(heap.get(next, "then"), next, createHandlers(index));
          }
          finish();
        },
        (reason) => {
          heap.call(capability.reject, undefined, [reason]);
        },
      );
      return capability.promise;
    };

  tools.addMethods(promises.constructor, {
    resolve: (receiver, args) => {
      requireOwnClass(receiver);
      return toPromise(args[0]);
    },
    reject: (receiver, args) => {
      requireOwnClass(receiver);
      const promise = create();
      reject(promise, args[0]);
      return promise;
    },
    withResolvers: (receiver) => {
      requireOwnClass(receiver);
      const capability = createCapability();
      return heap.createPlain([
        ["promise", capability.promise],
        ["resolve", capability.resolve],
        ["reject", capability.reject],
      ]);
    },
    all: combine("all"),
    allSettled: combine("allSettled"),
    any: combine("any"),
    race: combine("race"),
  });

  tools.addMethods(globals, {
    queueMicrotask: (_receiver, args) => {
      const callback = tools.requireFunction(args[0]);
      enqueue(() => {
        heap.call(callback, undefined, []);
      });
      return undefined;
    },
  });

  const drainJobs = () => {
    for (let index = 0; index < jobs.length; index++) {
      heap.context = jobs[index].context;
      jobs[index].run();
    }
    jobs = [];
    heap.context = new Map();
    for (const promise of unhandled) {
      const property = promise.properties.get(rejected);
      throw new Thrown(
        property?.kind === "data" ? heap.resolve(property.value) : undefined,
        heap.node,
      );
    }
  };

  return {
    create,
    resolve,
    reject,
    awaitValue: (value: JsValue, onFulfilled: Settle, onRejected: Settle) =>
      react(toPromise(value), onFulfilled, onRejected),
    runJobs: <Result>(run: () => Result): Result => {
      jobs = [];
      unhandled.clear();
      heap.context = new Map();
      timers.clear();
      const result = run();
      do drainJobs();
      while (timers.fireNext());
      return result;
    },
  };
};
