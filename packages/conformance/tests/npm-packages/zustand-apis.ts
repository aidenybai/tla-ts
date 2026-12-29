import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { create, createStore, useStore } from "zustand";
import {
  combine,
  createJSONStorage,
  devtools,
  persist,
  redux,
  subscribeWithSelector,
  unstable_ssrSafe,
} from "zustand/middleware";
import { immer } from "zustand/middleware/immer";
import { shallow, useShallow } from "zustand/shallow";
import { createWithEqualityFn, useStoreWithEqualityFn } from "zustand/traditional";

interface Counter {
  count: number;
}

const disk = new Map([["cart", '{"state":{"count":1},"version":0}']]);
const storage = createJSONStorage<Counter>(() => ({
  getItem: (name) => disk.get(name) ?? null,
  setItem: (name, value) => {
    disk.set(name, value);
  },
  removeItem: (name) => {
    disk.delete(name);
  },
}));

let shown = 0;
let sendToStore = (_message: object) => {};
const show = (state: { size: number }) => {
  shown = state.size;
};
Reflect.set(globalThis, "window", {
  __REDUX_DEVTOOLS_EXTENSION__: {
    connect: () => ({
      init: show,
      send: (_action: object, state: { size: number }) => show(state),
      subscribe: (listener: (message: object) => void) => {
        sendToStore = listener;
      },
    }),
  },
});

const useCart = create<Counter>()(
  subscribeWithSelector(
    persist(
      immer(() => ({ count: 0 })),
      { name: "cart", storage },
    ),
  ),
);
const door = createStore(
  redux(
    (state: { isOpen: boolean }, action: { type: "toggle" }) =>
      action.type === "toggle" ? { isOpen: !state.isOpen } : state,
    { isOpen: false },
  ),
);
const useSize = createWithEqualityFn(
  devtools(
    combine({ size: 0 }, (set) => ({
      grow: () => set((state) => ({ size: (state.size + 1) % 2 })),
    })),
    { name: "size", anonymousActionType: "grow" },
  ),
  shallow,
);
const safe = createStore<Counter>()(unstable_ssrSafe(() => ({ count: 7 }), true));

let seen = useCart.getState().count;
let isEveryPageRight = true;
let isEverySafeRight = true;

useCart.subscribe(
  (state) => state.count,
  (count) => {
    seen = count;
  },
);

const Page = () => {
  const count = useCart((state) => state.count);
  const isOpen = useStore(door, (state) => state.isOpen);
  const size = useSize((state) => state.size);
  const again = useStoreWithEqualityFn(useSize, (state) => state.size, Object.is);
  const names = useCart(useShallow((state) => Object.keys(state)));
  return [count, isOpen, size, again, names.join()].join(" ");
};
const page = createElement(Page);

export const addItem = () => {
  useCart.setState((state) => {
    state.count = (state.count + 1) % 3;
  });
};

export const emptyCart = () => {
  useCart.setState(useCart.getInitialState(), true);
};

export const pushDoor = () => {
  door.dispatch({ type: "toggle" });
};

export const grow = () => {
  useSize.getState().grow();
};

export const jumpTo = (size: 0 | 1) => {
  sendToStore({
    type: "DISPATCH",
    payload: { type: "JUMP_TO_STATE" },
    state: JSON.stringify({ size }),
  });
  shown = size;
};

export const render = () => {
  isEveryPageRight = renderToStaticMarkup(page) === "0 false 0 0 count";
};

export const setOnServer = () => {
  try {
    safe.setState({ count: 8 });
    isEverySafeRight = false;
  } catch (error) {
    isEverySafeRight = error instanceof Error && safe.getState().count === 7;
  }
};

export const isPageInitial = () => isEveryPageRight;

export const isServerStoreKept = () => isEverySafeRight;

export const isEveryChangeSeen = () => seen === useCart.getState().count;

export const isEveryChangeSaved = () =>
  JSON.parse(disk.get("cart") ?? "null").state.count === useCart.getState().count;

export const isHydrated = () => useCart.persist.hasHydrated();

export const isSizeShown = () => shown === useSize.getState().size;

export const isCartSmall = () => useCart.getState().count < 3 && useSize.getState().size < 2;

export const isStateShallowEqual = () => shallow(door.getState(), { ...door.getState() });
