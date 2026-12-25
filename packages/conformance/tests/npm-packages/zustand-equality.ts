import { subscribeWithSelector } from "zustand/middleware";
import { createStore } from "zustand/vanilla";

const player = createStore(subscribeWithSelector(() => ({ volume: 0 })));
let shown = 0;
player.subscribe(
  (state) => state.volume,
  (volume) => {
    shown = volume;
  },
  { equalityFn: (left, right) => Math.abs(left - right) < 2 },
);

export const turn = (amount: -1 | 1) => {
  player.setState((state) => ({ volume: Math.min(Math.max(state.volume + amount, 0), 3) }));
};

export const isShown = () => shown === player.getState().volume;
