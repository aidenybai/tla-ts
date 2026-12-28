import { LRUCache } from "lru-cache";

type Page = "home" | "team" | "blog";
type Version = 1 | 2;
type Entry = [Page, Version];

const MOST_ENTRIES = 2;

let entries: Entry[] = [];
let isResultRight = true;

const openCache = () => {
  const cache = new LRUCache<Page, Version>({ max: MOST_ENTRIES });
  for (const entry of entries) cache.set(entry[0], entry[1]);
  return cache;
};

const isHolding = (cache: LRUCache<Page, Version>, expected: readonly Entry[]) =>
  JSON.stringify([...cache.rentries()]) === JSON.stringify(expected) &&
  cache.size === expected.length;

const finish = (cache: LRUCache<Page, Version>, expected: Entry[], isRight: boolean) => {
  isResultRight = isRight && isHolding(cache, expected);
  entries = expected;
};

const listOthers = (page: Page) => entries.filter((entry) => entry[0] !== page);

const getVersion = (page: Page) => entries.find((entry) => entry[0] === page)?.[1];

export const save = (page: Page, version: Version) => {
  const cache = openCache();
  const isSame = cache.set(page, version) === cache;
  finish(
    cache,
    [...listOthers(page), [page, version] satisfies Entry].slice(-MOST_ENTRIES),
    isSame,
  );
};

export const read = (page: Page) => {
  const cache = openCache();
  const version = getVersion(page);
  const isRight = cache.get(page) === version;
  finish(cache, version === undefined ? entries : [...listOthers(page), [page, version]], isRight);
};

export const remove = (page: Page) => {
  const cache = openCache();
  const isRight = cache.delete(page) === (getVersion(page) !== undefined);
  finish(cache, listOthers(page), isRight);
};

export const removeByUndefined = (page: Page) => {
  const cache = openCache();
  cache.set(page, undefined);
  finish(cache, listOthers(page), true);
};

export const takeOldest = () => {
  const cache = openCache();
  const isRight = cache.pop() === entries[0]?.[1];
  finish(cache, entries.slice(1), isRight);
};

export const empty = () => {
  const cache = openCache();
  cache.clear();
  finish(cache, [], cache.pop() === undefined);
};

export const look = (page: Page) => {
  const cache = openCache();
  const version = getVersion(page);
  const isRight =
    cache.peek(page) === version &&
    cache.has(page) === (version !== undefined) &&
    cache.info(page)?.value === version &&
    cache.getRemainingTTL(page) === (version === undefined ? 0 : Number.POSITIVE_INFINITY);
  finish(cache, entries, isRight);
};

export const seek = (version: Version) => {
  const cache = openCache();
  const found = entries.findLast((entry) => entry[1] === version);
  const isRight = cache.find((value) => value === version) === found?.[1];
  finish(cache, found === undefined ? entries : [...listOthers(found[0]), found], isRight);
};

export const copy = () => {
  const cache = new LRUCache<Page, Version>({ max: MOST_ENTRIES });
  cache.set("home", 1);
  cache.load(openCache().dump());
  finish(cache, entries, true);
};

export const compute = (page: Page, version: Version) => {
  let calls = 0;
  const cache = new LRUCache<Page, Version>({
    max: MOST_ENTRIES,
    memoMethod: (_page, stale) => {
      calls += stale === undefined ? 1 : 5;
      return version;
    },
  });
  for (const entry of entries) cache.set(entry[0], entry[1]);
  const known = getVersion(page);
  const isRight =
    cache.memo(page) === (known ?? version) && calls === (known === undefined ? 1 : 0);
  finish(
    cache,
    [...listOthers(page), [page, known ?? version] satisfies Entry].slice(-MOST_ENTRIES),
    isRight,
  );
};

export const isCacheRight = () => isResultRight;

export const isBounded = () => entries.length <= MOST_ENTRIES;

export const isEachPageOnce = () =>
  new Set(entries.map((entry) => entry[0])).size === entries.length;

export const isIteratedInOrder = () => {
  const cache = openCache();
  const pages = entries.map((entry) => entry[0]);
  const versions = entries.map((entry) => entry[1]);
  const visited: Page[] = [];
  const visitedBack: Page[] = [];
  const visit = (_version: Version, page: Page) => visited.push(page);
  Reflect.apply(cache.forEach, cache, [visit]);
  cache.rforEach((_version, page) => visitedBack.push(page));
  return (
    [...cache.rkeys()].join() === pages.join() &&
    [...cache.keys()].join() === pages.toReversed().join() &&
    [...cache.rvalues()].join() === versions.join() &&
    [...cache.values()].join() === versions.toReversed().join() &&
    [...cache].join() === entries.toReversed().join() &&
    visited.join() === pages.toReversed().join() &&
    visitedBack.join() === pages.join() &&
    !cache.purgeStale()
  );
};

export const isEachVisitedOnce = () => {
  const cache = openCache();
  const visited: Page[] = [];
  for (const page of cache.rkeys()) {
    visited.push(page);
    cache.get(page);
  }
  return visited.join() === entries.map((entry) => entry[0]).join();
};
