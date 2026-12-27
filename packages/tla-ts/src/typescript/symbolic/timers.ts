import type { Tools } from "./builtin-tools";
import type { Heap } from "./heap";
import { JsObject, type JsValue } from "./values";

interface Timer {
  handle: JsObject;
  callback: JsObject;
  args: readonly JsValue[];
  isDelayed: boolean;
  context: Heap["context"];
}

const LONGEST_DELAY = 2_147_483_647;

const MOST_TIMERS = 1_000;

export type Timers = ReturnType<typeof addTimers>;

/** Adds setTimeout and clearTimeout, whose timers a step fires before it ends. */
export const addTimers = (heap: Heap, globals: JsObject, tools: Tools) => {
  const sample = setTimeout(() => {}, 0);
  clearTimeout(sample);
  const prototype = heap.getHosted(Object.getPrototypeOf(sample), "Timeout's prototype");
  let timers: Timer[] = [];
  let count = 0;

  tools.addMethods(globals, {
    setTimeout: (_receiver, args) => {
      const callback = tools.requireFunction(args[0]);
      const delay =
        args[1] === undefined ? 1 : heap.toConcrete(args[1], "a delay that depends on the state");
      if (typeof delay !== "number") throw heap.refuse("a timer whose delay isn't a number");
      const handle = heap.createObject("Object", prototype);
      timers.push({
        handle,
        callback,
        args: args.slice(2),
        isDelayed: delay > 1 && delay <= LONGEST_DELAY,
        context: heap.context,
      });
      return handle;
    },
    clearTimeout: (_receiver, args) => {
      const handle = args[0];
      if (handle === undefined || handle === null) return undefined;
      if (!(handle instanceof JsObject) || handle.prototype !== prototype) {
        throw heap.refuse("clearTimeout of a value that isn't a Timeout");
      }
      timers = timers.filter((timer) => timer.handle !== handle);
      return undefined;
    },
  });

  return {
    clear: () => {
      timers = [];
      count = 0;
    },
    fireNext: () => {
      if (timers.length > 1 && timers.some((timer) => timer.isDelayed)) {
        throw heap.refuse("a timer of a delay among other timers, which the clock orders");
      }
      const timer = timers.shift();
      if (timer === undefined) return false;
      if (++count > MOST_TIMERS) {
        throw heap.refuse(`a step that fires more than ${MOST_TIMERS} timers`);
      }
      heap.context = timer.context;
      heap.call(timer.callback, timer.handle, timer.args);
      return true;
    },
  };
};
