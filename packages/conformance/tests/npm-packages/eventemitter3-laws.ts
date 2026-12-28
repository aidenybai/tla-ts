import EventEmitter from "eventemitter3";
import { TLA } from "tla";

type Method = "on" | "addListener" | "once";
type Removal = "off" | "removeListener";

const NUMBERS = [-7, 0, 1_000_000];
const SYMBOL = Symbol("size");

TLA.forall(
  NUMBERS,
  TLA.values<Method>("on", "addListener", "once"),
  (value: number, method: Method) => {
    const emitter = new EventEmitter();
    const heard: number[] = [];
    const isChained = emitter[method]("size", (size: number) => heard.push(size)) === emitter;
    const isHeard = emitter.emit("size", value);
    const isHeardAgain = emitter.emit("size", value + 1);
    const isOnce = method === "once";
    return (
      isChained &&
      isHeard &&
      isHeardAgain !== isOnce &&
      heard[0] === value &&
      heard.length === (isOnce ? 1 : 2) &&
      emitter.listenerCount("size") === (isOnce ? 0 : 1)
    );
  },
);

TLA.forall(
  NUMBERS,
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7),
  TLA.values(true, false),
  (value: number, count: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7, isShared: boolean) => {
    const emitter = new EventEmitter();
    const sent = Array.from({ length: count }, (_value, index) => value + index);
    const heard: number[][] = [];
    emitter.on("size", (...sizes: number[]) => heard.push(sizes));
    if (isShared) emitter.on("size", (...sizes: number[]) => heard.push(sizes));
    emitter.emit("size", ...sent);
    return (
      heard.length === (isShared ? 2 : 1) &&
      heard.every(
        (sizes) => sizes.length === count && sizes.every((size, index) => size === value + index),
      )
    );
  },
);

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const emitter = new EventEmitter();
  const order: number[] = [];
  emitter.on("size", (size: number) => order.push(size + first));
  emitter.once("size", (size: number) => order.push(size + second));
  emitter.emit("size", 1);
  emitter.emit("size", 2);
  return (
    order.length === 3 &&
    order[0] === 1 + first &&
    order[1] === 1 + second &&
    order[2] === 2 + first
  );
});

TLA.forall(
  NUMBERS,
  TLA.values<Removal>("off", "removeListener"),
  (value: number, removal: Removal) => {
    const emitter = new EventEmitter();
    let total = 0;
    const add = (size: number) => {
      total += size;
    };
    const subtract = (size: number) => {
      total -= size;
    };
    emitter.on("size", add).on("size", subtract).on("size", add);
    emitter[removal]("size", subtract);
    emitter.emit("size", value);
    const isRemoved =
      total === 2 * value && emitter.listeners("size").every((listener) => listener === add);
    emitter[removal]("size", add);
    return (
      isRemoved &&
      !emitter.emit("size", value) &&
      total === 2 * value &&
      emitter.eventNames().length === 0
    );
  },
);

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const emitter = new EventEmitter();
  const left = { total: first };
  const right = { total: second };
  function add(this: { total: number }, size: number) {
    this.total += size;
  }
  emitter.on("size", add, left).on("size", add, right);
  emitter.emit("size", 1);
  emitter.off("size", add, left);
  emitter.emit("size", 1);
  return (
    left.total === first + 1 && right.total === second + 2 && emitter.listenerCount("size") === 1
  );
});

TLA.forall(NUMBERS, (value: number) => {
  const emitter = new EventEmitter();
  const heard: number[] = [];
  const hear = (size: number) => {
    heard.push(size);
  };
  emitter.on("size", hear).once("size", hear);
  emitter.off("size", hear, undefined, true);
  emitter.emit("size", value);
  emitter.off("size");
  return (
    heard.length === 1 &&
    heard[0] === value &&
    emitter.listenerCount("size") === 0 &&
    emitter.listeners("size").length === 0
  );
});

TLA.forall(NUMBERS, (value: number) => {
  const emitter = new EventEmitter();
  let total = 0;
  const add = (size: number) => {
    total += size;
  };
  emitter.on("size", add).on(SYMBOL, add).on("other", add);
  const names = emitter.eventNames();
  emitter.emit(SYMBOL, value);
  emitter.removeAllListeners("size");
  const isKept = !emitter.emit("size", 1) && emitter.emit("other", value);
  emitter.removeAllListeners();
  return (
    names.length === 3 &&
    names[0] === "size" &&
    names[1] === "other" &&
    names[2] === SYMBOL &&
    isKept &&
    total === 2 * value &&
    emitter.eventNames().length === 0
  );
});

TLA.forall(NUMBERS, (value: number) => {
  const emitter = new EventEmitter.EventEmitter();
  let isRefused = false;
  try {
    Reflect.apply(emitter.on, emitter, ["size", value]);
  } catch (error) {
    isRefused = error instanceof TypeError;
  }
  return isRefused && emitter.listenerCount("size") === 0 && EventEmitter.prefixed === false;
});
