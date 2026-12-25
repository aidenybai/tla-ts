import EventEmitter from "eventemitter3";

const emitter = new EventEmitter<{ tick: [amount: number] }>();
let seen = 0;
let first = 0;

emitter.on("tick", (amount) => {
  seen = Math.min(seen + amount, 3);
});
emitter.once("tick", (amount) => {
  first = amount;
});

export const tick = (amount: 1 | 2) => {
  emitter.emit("tick", amount);
};

export const isSeenBounded = () => seen >= 0 && seen <= 3;

export const isFirstTickKept = () => first <= seen && (seen === 0) === (first === 0);

export const isListenerRemovedOnce = () => emitter.listenerCount("tick") === (first === 0 ? 2 : 1);
