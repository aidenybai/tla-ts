import clamp from "lodash-es/clamp.js";
import { createStore } from "zustand/vanilla";

const player = createStore<{ volume: number; isMuted: boolean }>()(() => ({
  volume: 5,
  isMuted: false,
}));

export const turn = (amount: -3 | -1 | 1 | 3) => {
  player.setState((state) => ({ volume: clamp(state.volume + amount, 0, 10) }));
};

export const toggleMute = () => {
  player.setState((state) => ({ isMuted: !state.isMuted }));
};

export const isVolumeKept = () => player.getState().volume >= 0 && player.getState().volume <= 10;
