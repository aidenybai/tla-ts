import EventEmitter, { EventEmitter as NamedEmitter } from "eventemitter3";

const emitter = new EventEmitter<{ tick: [amount: number]; stop: [] }>();
const player = { name: "player" };
let calls: string[] = [];
let isListening = false;
let isWaiting = false;
let isStopWatched = false;
let isEveryCallExpected = true;

const hearEvery = (amount: number) => {
  calls.push(`every ${amount}`);
};

function hearFirst(this: { name: string }, amount: number) {
  calls.push(`${this.name} ${amount}`);
}

const hearStop = () => {
  calls.push("stop");
};

export const listen = (method: "on" | "addListener") => {
  if (emitter.listeners("tick").includes(hearEvery)) return;
  emitter[method]("tick", hearEvery);
  isListening = true;
};

export const wait = () => {
  if (emitter.listeners("tick").includes(hearFirst)) return;
  emitter.once("tick", hearFirst, player);
  isWaiting = true;
};

export const watchStop = () => {
  if (emitter.listenerCount("stop") > 0) return;
  emitter.on("stop", hearStop);
  isStopWatched = true;
};

export const leave = (method: "off" | "removeListener") => {
  emitter[method]("tick", hearEvery);
  isListening = false;
};

export const leaveOnce = () => {
  emitter.off("tick", hearFirst, player, true);
  isWaiting = false;
};

export const leaveOther = () => {
  emitter.off("tick", hearFirst, { name: "other" });
  emitter.off("tick", hearEvery, undefined, true);
};

export const clear = (event: "tick" | "stop" | undefined) => {
  emitter.removeAllListeners(event);
  if (event !== "stop") {
    isListening = false;
    isWaiting = false;
  }
  if (event !== "tick") isStopWatched = false;
};

export const tick = (amount: 1 | 2) => {
  const isHeard = emitter.emit("tick", amount);
  isEveryCallExpected =
    isHeard === (isListening || isWaiting) &&
    calls.length === Number(isListening) + Number(isWaiting) &&
    calls.includes(`every ${amount}`) === isListening &&
    calls.includes(`player ${amount}`) === isWaiting;
  calls = [];
  isWaiting = false;
};

export const stop = () => {
  const isHeard = emitter.emit("stop");
  isEveryCallExpected = isHeard === isStopWatched && calls.join() === (isHeard ? "stop" : "");
  calls = [];
};

export const isEveryListenerCalled = () => isEveryCallExpected;

export const isEveryListenerCounted = () =>
  emitter.listenerCount("tick") === Number(isListening) + Number(isWaiting) &&
  emitter.listenerCount("stop") === Number(isStopWatched);

export const isEveryListenerListed = () => {
  const listeners = emitter.listeners("tick");
  return (
    listeners.length === emitter.listenerCount("tick") &&
    listeners.includes(hearEvery) === isListening &&
    listeners.includes(hearFirst) === isWaiting
  );
};

export const isEveryEventNamed = () => {
  const names = emitter.eventNames();
  return (
    names.length === Number(isListening || isWaiting) + Number(isStopWatched) &&
    names.includes("tick") === (isListening || isWaiting) &&
    names.includes("stop") === isStopWatched
  );
};

export const isEveryNameExported = () =>
  NamedEmitter === EventEmitter && EventEmitter.prefixed === false;
