import { LRUCache } from "lru-cache";

type Name = "ada" | "bob" | "cat";

let scores = { ada: 0, bob: 0 };

export const score = (name: "ada" | "bob", points: 1 | 2 | 3) => {
  if (scores.ada + scores.bob >= 5) return;
  scores = { ...scores, [name]: scores[name] + points };
};

const openCache = () => {
  const dropped: number[] = [];
  const cache = new LRUCache<Name, number>({
    max: 2,
    dispose: (value) => dropped.push(value),
  });
  cache.set("ada", scores.ada).set("bob", scores.bob);
  return { cache, dropped };
};

export const isScoreKept = () => scores.ada >= 0 && scores.bob >= 0;

export const isRead = () => {
  const { cache } = openCache();
  return (
    cache.get("ada") === scores.ada &&
    cache.peek("bob") === scores.bob &&
    cache.get("cat") === undefined &&
    cache.size === 2
  );
};

export const isOldestDropped = () => {
  const { cache, dropped } = openCache();
  cache.set("cat", scores.ada + scores.bob);
  return (
    !cache.has("ada") &&
    cache.get("cat") === scores.ada + scores.bob &&
    dropped.length === 1 &&
    dropped[0] === scores.ada
  );
};

export const isReadKept = () => {
  const { cache, dropped } = openCache();
  cache.get("ada");
  cache.set("cat", 1);
  return cache.has("ada") && dropped[0] === scores.bob;
};

export const isOrdered = () => {
  const { cache } = openCache();
  cache.get("ada");
  const values = [...cache.values()];
  return (
    values[0] === scores.ada &&
    values[1] === scores.bob &&
    [...cache.rkeys()].join() === "bob,ada" &&
    cache.pop() === scores.bob
  );
};

export const isReplaced = () => {
  const { cache, dropped } = openCache();
  cache.set("ada", scores.ada + 1);
  return cache.get("ada") === scores.ada + 1 && dropped[0] === scores.ada && cache.size === 2;
};

export const isCopied = () => {
  const copy = new LRUCache<Name, number>({ max: 2 });
  copy.load(openCache().cache.dump());
  let total = 0;
  copy.forEach((value) => {
    total += value;
  });
  return total === scores.ada + scores.bob && copy.find((value) => value < 0) === undefined;
};

export const isDeleted = () => {
  const { cache, dropped } = openCache();
  const isRemoved = cache.delete("bob") && !cache.delete("bob");
  cache.clear();
  return isRemoved && cache.size === 0 && dropped[0] === scores.bob && dropped[1] === scores.ada;
};
