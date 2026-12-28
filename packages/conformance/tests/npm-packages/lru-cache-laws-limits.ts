import { LRUCache } from "lru-cache";
import { TLA } from "tla";

const TIMES = [1, 99, 100, 101, 1_000_000];
const SIZES = [1, 4, 5, 6, 10, 11];

const openCache = (
  ttl: number,
  options: {
    allowStale?: boolean;
    updateAgeOnGet?: boolean;
    updateAgeOnHas?: boolean;
    noDeleteOnStaleGet?: boolean;
    noUpdateTTL?: boolean;
  } = {},
) => {
  const clock = { time: 1 };
  const cache = new LRUCache<string, number>({
    max: 3,
    ttl,
    ttlResolution: 0,
    perf: { now: () => clock.time },
    ...options,
  });
  return { cache, clock };
};

const isTime = (time: number) => time > 0 && time < 1_000_000_000;

TLA.forall(TIMES, TIMES, (ttl: number, wait: number) => {
  if (!isTime(ttl) || !isTime(wait)) return true;
  const opened = openCache(ttl);
  opened.cache.set("ada", 7);
  opened.clock.time += wait;
  const isFresh = wait <= ttl;
  return (
    opened.cache.has("ada") === isFresh &&
    opened.cache.getRemainingTTL("ada") === ttl - wait &&
    opened.cache.peek("ada") === (isFresh ? 7 : undefined) &&
    opened.cache.get("ada") === (isFresh ? 7 : undefined) &&
    opened.cache.size === (isFresh ? 1 : 0)
  );
});

TLA.forall(
  TIMES,
  TIMES,
  TLA.values(true, false),
  (ttl: number, wait: number, noDeleteOnStaleGet: boolean) => {
    if (!isTime(ttl) || !isTime(wait)) return true;
    const opened = openCache(ttl, { allowStale: true, noDeleteOnStaleGet });
    opened.cache.set("ada", 7);
    opened.clock.time += wait;
    return (
      opened.cache.get("ada") === 7 &&
      opened.cache.size === (wait > ttl && !noDeleteOnStaleGet ? 0 : 1)
    );
  },
);

TLA.forall(
  TIMES,
  TIMES,
  TLA.values(true, false),
  (ttl: number, wait: number, isUpdated: boolean) => {
    if (!isTime(ttl) || !isTime(wait) || wait > ttl) return true;
    const opened = openCache(ttl, {
      updateAgeOnGet: isUpdated,
      updateAgeOnHas: isUpdated,
    });
    opened.cache.set("ada", 7).set("bob", 8);
    opened.clock.time += wait;
    opened.cache.get("ada");
    opened.cache.has("bob");
    const left = isUpdated ? ttl : ttl - wait;
    return (
      opened.cache.getRemainingTTL("ada") === left && opened.cache.getRemainingTTL("bob") === left
    );
  },
);

TLA.forall(TIMES, TIMES, TIMES, (ttl: number, other: number, wait: number) => {
  if (!isTime(ttl) || !isTime(other) || !isTime(wait)) return true;
  const opened = openCache(ttl);
  opened.cache.set("ada", 7).set("bob", 8, { ttl: other });
  opened.clock.time += wait;
  const isPurged = opened.cache.purgeStale();
  return (
    isPurged === (wait > ttl || wait > other) &&
    opened.cache.size === (wait > ttl ? 0 : 1) + (wait > other ? 0 : 1)
  );
});

TLA.forall(SIZES, SIZES, (first: number, second: number) => {
  if (first < 1 || second < 1 || first > 10 || second > 10) return true;
  const cache = new LRUCache<string, number>({ maxSize: 10, sizeCalculation: (value) => value });
  cache.set("ada", first).set("bob", second);
  const isBoth = first + second <= 10;
  return (
    cache.has("ada") === isBoth &&
    cache.has("bob") &&
    cache.calculatedSize === (isBoth ? first + second : second) &&
    cache.maxSize === 10
  );
});

TLA.forall(SIZES, SIZES, (size: number, limit: number) => {
  if (size < 1 || limit < 1 || limit > 10) return true;
  const cache = new LRUCache<string, number>({ maxSize: 10, maxEntrySize: limit });
  cache.set("ada", 7, { size });
  return cache.has("ada") === size <= limit && cache.calculatedSize === (size <= limit ? size : 0);
});

TLA.forall(
  TIMES,
  TIMES,
  TLA.values(true, false),
  (ttl: number, wait: number, noUpdateTTL: boolean) => {
    if (!isTime(ttl) || !isTime(wait) || wait > ttl) return true;
    const opened = openCache(ttl, { noUpdateTTL });
    opened.cache.set("ada", 7);
    opened.clock.time += wait;
    opened.cache.set("ada", 8);
    return (
      opened.cache.peek("ada") === 8 &&
      opened.cache.getRemainingTTL("ada") === (noUpdateTTL ? ttl - wait : ttl)
    );
  },
);
