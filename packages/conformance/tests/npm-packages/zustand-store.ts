import { createStore } from "zustand/vanilla";

interface Counter {
  count: number;
  isOpen: boolean;
}

const store = createStore<Counter>()(() => ({ count: 0, isOpen: false }));
let count = 0;
let isOpen = false;
let seen = store.getState();
let unsubscribe: (() => void) | undefined;
let isNotified = false;
let shouldNotify = false;

export const subscribe = () => {
  if (unsubscribe) return;
  seen = store.getState();
  unsubscribe = store.subscribe((state) => {
    seen = state;
    isNotified = true;
  });
};

export const stopListening = () => {
  unsubscribe?.();
  unsubscribe = undefined;
};

export const increment = () => {
  isNotified = false;
  shouldNotify = unsubscribe !== undefined;
  count = (count + 1) % 3;
  store.setState((state) => ({ count: (state.count + 1) % 3 }));
};

export const toggle = () => {
  isNotified = false;
  shouldNotify = unsubscribe !== undefined;
  isOpen = !isOpen;
  store.setState((state) => ({ isOpen: !state.isOpen }));
};

export const keepState = () => {
  isNotified = false;
  shouldNotify = false;
  store.setState((state) => state);
};

export const isSubscriberCurrent = () => unsubscribe === undefined || seen === store.getState();

export const isNotifiedOnlyOfChanges = () => isNotified === shouldNotify;

export const isEveryFieldKept = () => {
  const state = store.getState();
  return state.count === count && state.isOpen === isOpen;
};
