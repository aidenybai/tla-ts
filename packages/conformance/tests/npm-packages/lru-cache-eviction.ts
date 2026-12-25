import { LRUCache } from "lru-cache";

const cache = new LRUCache<string, number>({ max: 2 });
cache.set("home", 1);
cache.set("team", 1);

export const save = (page: "home" | "team" | "blog") => {
  cache.set(page, 2);
};

export const isHomeKept = () => cache.has("home");
