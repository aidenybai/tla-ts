import { createStore } from "zustand/vanilla";

interface Preferences {
  view: { color?: string; size?: number };
}

const store = createStore<Preferences>()(() => ({ view: { color: "red", size: 1 } }));

export const setColor = (color: "red" | "blue") => {
  store.setState({ view: { color } });
};

export const isSizeKept = () => store.getState().view.size === 1;
