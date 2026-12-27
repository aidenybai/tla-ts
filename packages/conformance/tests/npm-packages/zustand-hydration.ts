import {
  createJSONStorage,
  persist,
  type PersistStorage,
  type StorageValue,
} from "zustand/middleware";
import { createStore } from "zustand/vanilla";

interface Cart {
  count: number;
  note: string;
}

type Saved = "none" | "old" | "new" | "broken" | "unreadable";

const START: Cart = { count: 0, note: "start" };

let saved: Saved = "none";
let count = 0;
let events = "";
let isHydrationRight = true;
let isFeatureRight = true;

export const save = (next: Saved) => {
  saved = next;
  count = 0;
  events = "";
};

const getText = (kind: Saved) => {
  switch (kind) {
    case "none":
      return null;
    case "old":
      return JSON.stringify({ state: { total: 1 }, version: 1 });
    case "new":
      return JSON.stringify({ state: { count: 2 }, version: 2 });
    case "broken":
      return "{";
    case "unreadable":
      throw new Error("unreadable");
  }
};

const EXPECTED = {
  none: { count: 0, log: "start,finish 0" },
  old: { count: 1, log: "start,finish 1" },
  new: { count: 2, log: "start,finish 2" },
  broken: { count: 0, log: "start,error" },
  unreadable: { count: 0, log: "start,error" },
};

export const hydrate = async (isLater: boolean) => {
  const kind = saved;
  const writes: string[] = [];
  const log: string[] = [];
  const store = createStore<Cart>()(
    persist(() => START, {
      name: "cart",
      version: 2,
      skipHydration: true,
      storage: createJSONStorage(() => ({
        getItem: (name) => {
          if (name !== "cart") return null;
          return isLater ? Promise.resolve().then(() => getText(kind)) : getText(kind);
        },
        setItem: (_name, text) => {
          writes.push(text);
        },
        removeItem: () => {},
      })),
      partialize: (state) => ({ count: state.count }),
      migrate: async (state, version) => {
        const total =
          version === 1 && typeof state === "object" && state !== null && "total" in state
            ? Number(state.total)
            : -1;
        return { ...START, count: total };
      },
      onRehydrateStorage: () => {
        log.push("start");
        return (state, error) => {
          log.push(error === undefined ? `finish ${state?.count}` : "error");
        };
      },
    }),
  );
  const isWaiting = !store.persist.hasHydrated() && store.getState() === START;
  await store.persist.rehydrate();
  await Promise.resolve();
  const state = store.getState();
  const expected = EXPECTED[kind];
  const isFailed = kind === "broken" || kind === "unreadable";
  const isMigrationSaved =
    kind === "old"
      ? writes.length === 1 && writes[0] === '{"state":{"count":1},"version":2}'
      : writes.length === 0;
  count = state.count;
  events = log.join();
  isHydrationRight =
    isWaiting &&
    state.note === "start" &&
    store.persist.hasHydrated() === !isFailed &&
    isMigrationSaved &&
    events === expected.log &&
    count === expected.count;
};

export const isHydrated = () => isHydrationRight;

export const isCountKnown = () => count === (events === "" ? 0 : EXPECTED[saved].count);

const createStorage = () => {
  const table = new Map<string, string>();
  const storage: PersistStorage<{ count: number }> = {
    getItem: async (name) => {
      const text = table.get(name);
      return text === undefined ? null : { state: { count: Number(text) } };
    },
    setItem: async (name, value) => {
      table.set(name, String(value.state.count));
    },
    removeItem: async (name) => {
      table.delete(name);
    },
  };
  return { table, storage };
};

const checkListeners = async () => {
  const disk = createStorage();
  disk.table.set("a", "3");
  const store = createStore<{ count: number }>()(
    persist(() => ({ count: 0 }), { name: "a", storage: disk.storage, skipHydration: true }),
  );
  const log: string[] = [];
  const stopStart = store.persist.onHydrate((state) => log.push(`start ${state.count}`));
  const stopFinish = store.persist.onFinishHydration((state) => log.push(`finish ${state.count}`));
  await store.persist.rehydrate();
  stopStart();
  await store.persist.rehydrate();
  stopFinish();
  await store.persist.rehydrate();
  return log.join() === "start 0,finish 3,finish 3";
};

const checkOptions = async () => {
  const disk = createStorage();
  const store = createStore<{ count: number }>()(
    persist(() => ({ count: 1 }), {
      name: "a",
      storage: disk.storage,
      merge: (read, current) => ({
        count:
          current.count +
          (typeof read === "object" && read !== null && "count" in read ? Number(read.count) : 0),
      }),
    }),
  );
  await store.persist.rehydrate();
  store.setState({ count: 4 });
  const isSaved = disk.table.get("a") === "4";
  store.persist.setOptions({ name: "b" });
  store.setState({ count: 5 });
  const isRenamed = disk.table.get("a") === "4" && disk.table.get("b") === "5";
  await store.persist.rehydrate();
  const isMerged = store.getState().count === 10;
  store.persist.clearStorage();
  return (
    isSaved &&
    isRenamed &&
    isMerged &&
    store.persist.getOptions().name === "b" &&
    !disk.table.has("b") &&
    disk.table.has("a")
  );
};

const checkRace = async () => {
  const answers: ((count: number) => void)[] = [];
  const store = createStore<{ count: number }>()(
    persist(() => ({ count: 0 }), {
      name: "a",
      skipHydration: true,
      storage: {
        getItem: () =>
          new Promise<StorageValue<{ count: number }>>((resolve) => {
            answers.push((read) => resolve({ state: { count: read } }));
          }),
        setItem: () => {},
        removeItem: () => {},
      },
    }),
  );
  const first = store.persist.rehydrate();
  const second = store.persist.rehydrate();
  answers[1](2);
  await second;
  answers[0](1);
  await first;
  return store.getState().count === 2;
};

export const readFeatures = async () => {
  isFeatureRight = (await checkListeners()) && (await checkOptions()) && (await checkRace());
};

export const isFeatureKept = () => isFeatureRight;
