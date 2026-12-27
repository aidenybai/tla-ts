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
  const listening = listen();
  listening.emitter.emit("size", size);
  listening.emitter.emit("size", size);
  totals = listening.next;
};

export const isHeardTwice = () => totals.heard === 2 * totals.once && totals.once >= 0;

export const isOnceGone = () => {
  const listening = listen();
  const before = listening.emitter.listenerCount("size");
  listening.emitter.emit("size", totals.once);
  return (
    before === 2 &&
    listening.emitter.listenerCount("size") === 1 &&
    listening.next.heard === totals.heard + totals.once &&
    listening.next.once === 2 * totals.once
  );
};

export const isListenerRemoved = () => {
  const listening = listen();
  listening.emitter.off("size", listening.hear);
  listening.emitter.emit("size", 1);
  return listening.next.heard === totals.heard && listening.next.once === totals.once + 1;
};

export const isEachRemoved = () => {
  const listening = listen();
  listening.emitter.removeAllListeners("size");
  return (
    !listening.emitter.emit("size", 1) &&
    listening.next.heard === totals.heard &&
    listening.emitter.eventNames().length === 0
  );
};
