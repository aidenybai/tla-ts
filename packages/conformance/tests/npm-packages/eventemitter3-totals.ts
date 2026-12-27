import { EventEmitter } from "eventemitter3";

let totals = { heard: 0, once: 0 };

const listen = () => {
  const emitter = new EventEmitter<{ size: [number] }>();
  const next = { ...totals };
  const hear = (value: number) => {
    next.heard += value;
  };
  emitter.on("size", hear);
  emitter.once("size", (value) => {
    next.once += value;
  });
  return { emitter, next, hear };
};

export const send = (size: 1 | 2 | 3) => {
  if (totals.heard > 5) return;
  const { emitter, next } = listen();
  emitter.emit("size", size);
  emitter.emit("size", size);
  totals = next;
};

export const isHeardTwice = () => totals.heard === 2 * totals.once && totals.once >= 0;

export const isOnceGone = () => {
  const { emitter, next } = listen();
  const before = emitter.listenerCount("size");
  emitter.emit("size", totals.once);
  return (
    before === 2 &&
    emitter.listenerCount("size") === 1 &&
    next.heard === totals.heard + totals.once &&
    next.once === 2 * totals.once
  );
};

export const isListenerRemoved = () => {
  const { emitter, next, hear } = listen();
  emitter.off("size", hear);
  emitter.emit("size", 1);
  return next.heard === totals.heard && next.once === totals.once + 1;
};

export const isEachRemoved = () => {
  const { emitter, next } = listen();
  emitter.removeAllListeners("size");
  return (
    !emitter.emit("size", 1) && next.heard === totals.heard && emitter.eventNames().length === 0
  );
};
