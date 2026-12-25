import {
  combine,
  createJSONStorage,
  persist,
  redux,
  subscribeWithSelector,
} from "zustand/middleware";
import { createStore } from "zustand/vanilla";
import { shallow } from "zustand/vanilla/shallow";

const disk = new Map<string, string>();
const storage = createJSONStorage<{ volume: number }>(() => ({
  getItem: (name) => disk.get(name) ?? null,
  setItem: (name, value) => {
    disk.set(name, value);
  },
  removeItem: (name) => {
    disk.delete(name);
  },
}));

const player = createStore(
  subscribeWithSelector(
    persist(
      combine({ volume: 0 }, (set) => ({
        turn: (amount: number) =>
          set((state) => ({ volume: Math.min(Math.max(state.volume + amount, 0), 3) })),
      })),
      { name: "player", storage },
    ),
  ),
);
let shown = 0;
player.subscribe(
  (state) => state.volume,
  (volume) => {
    shown = volume;
  },
);

const door = createStore(
  redux(
    (state: { isOpen: boolean }, action: { type: "toggle" | "stay" }) =>
      action.type === "toggle" ? { isOpen: !state.isOpen } : state,
    { isOpen: false },
  ),
);

export const turn = (amount: -1 | 1) => {
  player.getState().turn(amount);
};

export const pushDoor = (type: "toggle" | "stay") => {
  door.dispatch({ type });
};

export const isShown = () => shown === player.getState().volume;

export const isSaved = () => {
  const saved = disk.get("player");
  return saved === undefined || JSON.parse(saved).state.volume === player.getState().volume;
};

export const isDoorKept = () => shallow(door.getState(), { ...door.getState() });
