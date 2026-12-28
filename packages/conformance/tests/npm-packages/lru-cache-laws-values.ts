import { LRUCache } from "lru-cache";
import { TLA } from "tla";

const NUMBERS = [-7, 0, 1_000_000];

const openCache = (first: number, second: number) =>
  new LRUCache<string, number>({ max: 2 }).set("ada", first).set("bob", second);

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const cache = openCache(first, second);
  return (
    cache.get("ada") === first &&
    cache.peek("bob") === second &&
    cache.get("cat") === undefined &&
    cache.has("ada") &&
    !cache.has("cat") &&
    cache.size === 2 &&
    cache.max === 2
  );
});

TLA.forall(NUMBERS, NUMBERS, NUMBERS, (first: number, second: number, third: number) => {
  const cache = openCache(first, second);
  cache.set("cat", third);
  return (
    !cache.has("ada") &&
    cache.peek("bob") === second &&
    cache.peek("cat") === third &&
    cache.size === 2
  );
});

TLA.forall(
  NUMBERS,
  NUMBERS,
  TLA.values<"get" | "peek" | "has">("get", "peek", "has"),
  (first: number, second: number, read: "get" | "peek" | "has") => {
    const cache = openCache(first, second);
    cache[read]("ada");
    cache.set("cat", first + second);
    return cache.has("ada") === (read === "get") && cache.has("bob") !== (read === "get");
  },
);

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const cache = openCache(first, second);
  const keys = [...cache.keys()].join();
  const isValueOrder = [...cache.values()][0] === second && [...cache.rvalues()][0] === first;
  const isEntryOrder =
    [...cache.entries()][0][1] === second && [...cache.rentries()][0][1] === first;
  return (
    keys === "bob,ada" &&
    [...cache.rkeys()].join() === "ada,bob" &&
    isValueOrder &&
    isEntryOrder &&
    [...cache][1][1] === first
  );
});

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const cache = openCache(first, second);
  const seen: number[] = [];
  const see = (value: number) => seen.push(value);
  Reflect.apply(cache.forEach, cache, [see]);
  cache.rforEach(see);
  return (
    seen.length === 4 &&
    seen[0] === second &&
    seen[1] === first &&
    seen[2] === first &&
    seen[3] === second &&
    cache.find((value) => value === first) === (first === second ? second : first)
  );
});

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const cache = openCache(first, second);
  if (!cache.delete("ada") || cache.delete("ada") || cache.has("ada")) return false;
  return cache.pop() === second && cache.pop() === undefined && [...cache].length === 0;
});

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const cache = openCache(first, second);
  const copy = new LRUCache<string, number>({ max: 2 });
  copy.load(cache.dump());
  cache.clear();
  return (
    cache.size === 0 &&
    copy.get("ada") === first &&
    copy.get("bob") === second &&
    copy.info("ada")?.value === first
  );
});

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  const log: string[] = [];
  const cache = new LRUCache<string, number>({
    max: 1,
    dispose: (value, key, reason) => log.push(`${key} ${value} ${reason}`),
    disposeAfter: (value) => log.push(`after ${value}`),
    onInsert: (value, key, reason) => log.push(`${key} ${value} ${reason}`),
  });
  cache.set("ada", first).set("bob", second);
  cache.delete("bob");
  return (
    log.join() ===
    `ada ${first} add,ada ${first} evict,bob ${second} add,after ${first},bob ${second} delete,after ${second}`
  );
});

TLA.forall(
  NUMBERS,
  NUMBERS,
  TLA.values(true, false),
  (first: number, second: number, isSetSilent: boolean) => {
    const dropped: number[] = [];
    const cache = new LRUCache<string, number>({
      max: 2,
      noDisposeOnSet: isSetSilent,
      dispose: (value) => dropped.push(value),
    });
    cache.set("ada", first).set("ada", second);
    return (
      cache.get("ada") === second &&
      cache.size === 1 &&
      dropped.length === (isSetSilent || first === second ? 0 : 1)
    );
  },
);

TLA.forall(NUMBERS, NUMBERS, (first: number, second: number) => {
  let calls = 0;
  const cache = new LRUCache<string, number, number>({
    max: 2,
    memoMethod: (_key, _stale, options) => {
      calls += 1;
      return options.context + second;
    },
  });
  const isKept =
    cache.memo("ada", { context: first }) === first + second &&
    cache.memo("ada", { context: 0 }) === first + second &&
    calls === 1;
  return (
    isKept && cache.memo("ada", { context: 1, forceRefresh: true }) === 1 + second && calls === 2
  );
});
