import { LRUCache } from "lru-cache";

type Name = "ada" | "bob" | "cat";

let scores = { ada: 0, bob: 0, all: 0 };

const openCache = () => {
  const dropped: number[] = [];
  const cache = new LRUCache<Name, number>({
    max: 2,
    dispose: (value) => dropped.push(value),
  });
  cache.set("ada", scores.ada).set("bob", scores.bob);
  return { cache, dropped };
};

export const score = (name: "ada" | "bob", points: 1 | 2 | 3) => {
  if (scores.all >= 5) return;
  const cache = openCache().cache;
  cache.set(name, (cache.get(name) ?? 0) + points);
  scores = {
    ada: cache.get("ada") ?? 0,
    bob: cache.get("bob") ?? 0,
    all: scores.all + points,
  };
};

export const isScoreKept = () =>
  scores.ada >= 0 && scores.bob >= 0 && scores.ada + scores.bob === scores.all;

export const isRead = () => {
  const opened = openCache();
  return (
    opened.cache.get("ada") === scores.ada &&
    opened.cache.peek("bob") === scores.bob &&
    opened.cache.get("cat") === undefined &&
    opened.cache.size === 2
  );
};

export const isOldestDropped = () => {
  const opened = openCache();
  opened.cache.set("cat", scores.ada + scores.bob);
  return (
    !opened.cache.has("ada") &&
    opened.cache.get("cat") === scores.ada + scores.bob &&
    opened.dropped.length === 1 &&
    opened.dropped[0] === scores.ada
  );
};

export const isReadKept = () => {
  const opened = openCache();
  opened.cache.get("ada");
  opened.cache.set("cat", 1);
  return opened.cache.has("ada") && opened.dropped[0] === scores.bob;
};

export const isOrdered = () => {
  const opened = openCache();
  opened.cache.get("ada");
  const values = [...opened.cache.values()];
  return (
    values[0] === scores.ada &&
    values[1] === scores.bob &&
    [...opened.cache.rkeys()].join() === "bob,ada" &&
    opened.cache.pop() === scores.bob
  );
};

export const isReplaced = () => {
  const opened = openCache();
  opened.cache.set("ada", scores.ada + 1);
  return (
    opened.cache.get("ada") === scores.ada + 1 &&
    opened.dropped[0] === scores.ada &&
    opened.cache.size === 2
  );
};

export const isCopied = () => {
  const copy = new LRUCache<Name, number>({ max: 2 });
  copy.load(openCache().cache.dump());
  let total = 0;
  for (const value of copy.values()) total += value;
  return total === scores.ada + scores.bob && copy.find((value) => value < 0) === undefined;
};

export const isDeleted = () => {
  const opened = openCache();
  const isRemoved = opened.cache.delete("bob") && !opened.cache.delete("bob");
  opened.cache.clear();
  return (
    isRemoved &&
    opened.cache.size === 0 &&
    opened.dropped[0] === scores.bob &&
    opened.dropped[1] === scores.ada
  );
};
