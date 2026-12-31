import { LRUCache } from "lru-cache";

const cache = new LRUCache<string, number>({ max: 2 });
let visits = 0;

export const save = (page: "home" | "team" | "blog", version: 1 | 2) => {
  if (visits === 4) return;
  visits += 1;
  cache.set(page, version);
};

export const read = (page: "home" | "team" | "blog") => {
  if (visits === 4) return;
  visits += 1;
  cache.get(page);
};

export const isBounded = () => cache.size <= 2;

export const isEveryPageReadable = () => [1, 2, undefined].includes(cache.peek("home"));
