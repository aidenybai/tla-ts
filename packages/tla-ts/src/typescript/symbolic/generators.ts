import { getPresent } from "../../get-present";
import type { Tools } from "./builtin-tools";
import { Thrown, type Heap } from "./heap";
import type { Promises } from "./promises";
import { JsObject, type JsValue } from "./values";

/** Where code stops: at an await, at a yield, or at a yield* whose iterator gave a result. */
export interface Stop {
  kind: "await" | "yield" | "delegate";
  value: JsValue;
}

/** How code goes on from where it stops. */
export interface Resumption {
  kind: "next" | "throw" | "return";
  value: JsValue;
}

/** Code that stops, and what it gives once it ends. */
export type Resumable<Result> = Generator<Stop, Result, Resumption>;

interface Run {
  code: Resumable<JsValue>;
  state: "started" | "stopped" | "running";
}

const GENERATOR_PROTOTYPE: object = Object.getPrototypeOf(function* () {}).prototype;
const ITERATOR_PROTOTYPE: object = Object.getPrototypeOf(GENERATOR_PROTOTYPE);

export type Generators = ReturnType<typeof addGenerators>;

/** Adds the methods of generators, whose code a step may run while the step lasts. */
export const addGenerators = (heap: Heap, tools: Tools, promises: Promises) => {
  const runs = new WeakMap<JsObject, Run>();
  const prototype = heap.getHosted(GENERATOR_PROTOTYPE, "generator's prototype");

  const createResult = (value: JsValue, isDone: boolean) =>
    heap.createPlain([
      ["value", value],
      ["done", isDone],
    ]);

  const end = (generator: JsObject) => {
    generator.isPending = false;
    runs.delete(generator);
  };

  const resume = (receiver: JsValue, resumption: Resumption): JsValue => {
    if (!(receiver instanceof JsObject) || receiver.className !== "Generator") {
      throw heap.createError("TypeError", "next method called on incompatible receiver");
    }
    if (receiver.isPending && heap.isOld(receiver)) {
      throw heap.refuse("a generator that outlives the step it began in");
    }
    const run = runs.get(receiver);
    if (run?.state === "running") {
      throw heap.createError("TypeError", "Generator is already running");
    }
    if (run?.state === "started" && resumption.kind !== "next") end(receiver);
    if (!receiver.isPending) {
      if (resumption.kind === "throw") throw new Thrown(resumption.value, heap.node);
      return createResult(resumption.kind === "return" ? resumption.value : undefined, true);
    }
    const running = getPresent(run);
    running.state = "running";
    let step: IteratorResult<Stop, JsValue>;
    try {
      step = running.code.next(resumption);
    } catch (error) {
      end(receiver);
      throw error;
    }
    if (step.done === true) {
      end(receiver);
      return createResult(step.value, true);
    }
    running.state = "stopped";
    return step.value.kind === "delegate"
      ? step.value.value
      : createResult(step.value.value, false);
  };

  heap.defineHidden(
    heap.getHosted(ITERATOR_PROTOTYPE, "iterator's prototype"),
    Symbol.iterator,
    heap.createFunction("[Symbol.iterator]", 0, (receiver) => receiver),
  );
  tools.addMethods(prototype, {
    next: (receiver, args) => resume(receiver, { kind: "next", value: args[0] }),
    return: (receiver, args) => resume(receiver, { kind: "return", value: args[0] }),
    throw: (receiver, args) => resume(receiver, { kind: "throw", value: args[0] }),
  });

  return {
    /** The generator that a call of a generator function gives. */
    create: (callee: JsObject, code: Resumable<JsValue>) => {
      const own = heap.get(callee, "prototype");
      const generator = heap.createObject("Generator", own instanceof JsObject ? own : prototype);
      generator.isPending = true;
      runs.set(generator, { code, state: "started" });
      return generator;
    },
    /** The promise that a call of an async function gives. */
    runAsync: (code: Resumable<JsValue>) => {
      const promise = promises.create();
      const advance = (resumption: Resumption) => {
        try {
          const step = code.next(resumption);
          if (step.done === true) {
            promises.resolve(promise, step.value);
            return;
          }
          promises.awaitValue(
            step.value.value,
            (value) => advance({ kind: "next", value }),
            (value) => advance({ kind: "throw", value }),
          );
        } catch (error) {
          if (!(error instanceof Thrown)) throw error;
          promises.reject(promise, error.value);
        }
      };
      advance({ kind: "next", value: undefined });
      return promise;
    },
  };
};
