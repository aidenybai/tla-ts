import type { Tools } from "./builtin-tools";
import type { Heap } from "./heap";
import { JsObject, type JsValue } from "./values";

const LOCALE = /locale/i;

const VARYING = "a Date that depends on the state";

/** Adds Date, for a time that the program gives. The time now is a refusal. */
const PINNED_TIME = Date.UTC(2025, 0, 1);

export const addDates = (heap: Heap, tools: Tools) => {
  const requireDate = (value: JsValue): JsObject => {
    if (value instanceof JsObject && value.className === "Date") return value;
    throw heap.createError("TypeError", "this is not a Date object.");
  };

  const readArguments = (args: readonly JsValue[]) =>
    args.map((value) => heap.toKnownNumber(value, VARYING));

  const readTime = (args: readonly JsValue[]) => {
    const value = args[0];
    if (args.length === 0) {
      const now = heap.readHost("new Date()", PINNED_TIME);
      if (typeof now === "number") return now;
      throw heap.refuseValue("a read of the time now");
    }
    if (args.length > 1) return Reflect.construct(Date, readArguments(args)).getTime();
    if (value instanceof JsObject && value.className === "Date") return value.time;
    const primitive = heap.toConcrete(heap.toPrimitive(value, "default"), VARYING);
    return new Date(
      typeof primitive === "string" ? primitive : heap.toKnownNumber(primitive, VARYING),
    ).getTime();
  };

  const constructor = tools.addConstructor(
    "Date",
    7,
    (_receiver, args, newTarget) => {
      if (newTarget === undefined) return heap.createUnknown("string");
      const created = heap.createObject("Date", tools.getNewPrototype(newTarget, "Date"));
      created.time = readTime(args);
      return created;
    },
    Date,
  );
  tools.addMethods(constructor.constructor, {
    UTC: (_receiver, args) => Reflect.apply(Date.UTC, Date, readArguments(args)),
    now: () => heap.readHost("Date.now()", PINNED_TIME),
    parse: (_receiver, args) => Date.parse(heap.toText(args[0])),
  });
  const writeJson = (receiver: JsValue): JsValue => {
    if (!(receiver instanceof JsObject))
      throw heap.refuse("toJSON of a value that isn't an object");
    tools.requireComplete(receiver.className === "Date" ? receiver.prototype : receiver);
    const time = heap.toConcrete(heap.toPrimitive(receiver, "number"), VARYING);
    if (typeof time === "number" && !Number.isFinite(time)) return null;
    return heap.call(heap.get(receiver, "toISOString"), receiver, []);
  };

  const prototype = constructor.prototype;
  for (const name of Object.getOwnPropertyNames(Date.prototype)) {
    const method: unknown = Reflect.get(Date.prototype, name);
    if (name === "constructor" || typeof method !== "function" || LOCALE.test(name)) continue;
    heap.defineHidden(
      prototype,
      name,
      heap.createFunction(name, method.length, (receiver, args) => {
        if (name === "toJSON") return writeJson(receiver);
        const object = requireDate(receiver);
        const date = new Date(object.time);
        const inputs = readArguments(args);
        const result: unknown = tools.runHost(name, () => Reflect.apply(method, date, inputs));
        if (!Object.is(date.getTime(), object.time)) {
          heap.touch(object);
          object.time = date.getTime();
        }
        return tools.fromHost(result);
      }),
    );
  }
  tools.addToPrimitive(prototype, (receiver, args) => {
    const hint = args[0];
    if (hint !== "default" && hint !== "string" && hint !== "number") {
      throw heap.createError("TypeError", "Invalid hint");
    }
    const date = tools.requireObject(receiver);
    return heap.call(heap.get(date, hint === "number" ? "valueOf" : "toString"), date, []);
  });
};
