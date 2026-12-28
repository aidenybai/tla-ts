import type { Tools } from "./builtin-tools";
import type { createDateTimes } from "./date-times";
import type { Heap } from "./heap";
import { isPrimitive, isUnknown, JsObject, Quotient, Symbolic, type JsValue } from "./values";

const LOCALE = /locale/i;

const VARYING = "a Date that depends on the state";

/** Adds Date, for a time that the program gives. The time now is a refusal. */
const PINNED_TIME = Date.UTC(2025, 0, 1);

export const addDates = (
  heap: Heap,
  tools: Tools,
  times: ReturnType<typeof createDateTimes>,
  toNumber: (value: JsValue) => JsValue,
) => {
  const requireDate = (value: JsValue): JsObject => {
    if (value instanceof JsObject && value.className === "Date") return value;
    throw heap.createError("TypeError", "this is not a Date object.");
  };

  const isComputed = (values: readonly JsValue[]) =>
    !values.every(isPrimitive) && !values.some(isUnknown);

  const setTime = (object: JsObject, time: JsValue) => {
    if (Object.is(time, object.time)) return;
    heap.touch(object);
    object.time = time;
  };

  const settle = (value: JsValue) => Number(heap.toConcrete(value, VARYING));

  const joinTime = (args: readonly JsValue[], isLocal: boolean) => {
    const inputs = args.slice(0, Date.length).map(toNumber);
    if (isComputed(inputs) && (!isLocal || times.isLocalUtc())) {
      const time = times.createTime(inputs);
      if (time !== undefined) return time;
    }
    const settled = inputs.map(settle);
    return isLocal
      ? Reflect.construct(Date, settled).getTime()
      : Reflect.apply(Date.UTC, Date, settled);
  };

  const readTime = (args: readonly JsValue[]): JsValue => {
    const value = args[0];
    if (args.length === 0) {
      const now = heap.readHost("new Date()", PINNED_TIME);
      if (typeof now === "number") return now;
      throw heap.refuse("a read of the time now");
    }
    if (args.length > 1) return joinTime(args, true);
    if (value instanceof JsObject && value.className === "Date") return value.time;
    const primitive = heap.toPrimitive(value, "default");
    if (
      isComputed([primitive]) &&
      (primitive instanceof Quotient ||
        (primitive instanceof Symbolic && primitive.type === "number"))
    ) {
      return times.clip(times.toInteger(primitive));
    }
    const concrete = heap.toConcrete(primitive, VARYING);
    return new Date(typeof concrete === "string" ? concrete : Number(concrete)).getTime();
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
    UTC: (_receiver, args) => joinTime(args, false),
    now: () => heap.readHost("Date.now()", PINNED_TIME),
    parse: (_receiver, args) => Date.parse(heap.toText(args[0])),
  });
  const prototype = constructor.prototype;
  for (const name of Object.getOwnPropertyNames(Date.prototype)) {
    const method: unknown = Reflect.get(Date.prototype, name);
    if (name === "constructor" || typeof method !== "function" || LOCALE.test(name)) continue;
    heap.defineHidden(
      prototype,
      name,
      heap.createFunction(name, method.length, (receiver, args) => {
        if (name === "toJSON" && !(receiver instanceof JsObject && receiver.className === "Date")) {
          throw heap.refuse("toJSON of a value that isn't a Date");
        }
        const object = requireDate(receiver);
        const inputs = args.slice(0, method.length).map(toNumber);
        const called = isComputed([object.time, ...inputs])
          ? times.callMethod(name, object.time, inputs)
          : undefined;
        if (called !== undefined) {
          setTime(object, called.time);
          return called.result;
        }
        const date = new Date(settle(object.time));
        const settled = inputs.map(settle);
        const result: unknown = tools.runHost(name, () => Reflect.apply(method, date, settled));
        setTime(object, date.getTime());
        return tools.fromHost(result);
      }),
    );
  }
  heap.defineHidden(
    prototype,
    Symbol.toPrimitive,
    heap.createFunction("[Symbol.toPrimitive]", 1, (receiver, args) =>
      heap.call(heap.get(receiver, args[0] === "number" ? "valueOf" : "toString"), receiver, []),
    ),
  );
};
