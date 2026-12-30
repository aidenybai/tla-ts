import { createJSONStorage, persist } from "zustand/middleware";
import { createStore } from "zustand/vanilla";
import { disk } from "#disk";

let chosen = "";
const settings = createStore<{ theme: string }>()(
  persist(() => ({ theme: "system" }), {
    name: "settings",
    storage: createJSONStorage(() => disk),
    skipHydration: true,
    merge: (stored, current) => Object.assign({}, current, chosen === "" ? stored : undefined),
  }),
);

let isHydrating = false;

export const hydrate = async () => {
  if (isHydrating) return;
  isHydrating = true;
  await settings.persist.rehydrate();
};

export const choose = (theme: "light" | "dark") => {
  chosen = theme;
  settings.setState({ theme });
};

export const isChoiceKept = () => chosen === "" || settings.getState().theme === chosen;
