import { LRUCache } from "lru-cache";

type Page = "home" | "team";
type Age = 0 | 1 | 2 | 3;
type Entry = [Page, Age];

const NOW = 10;
const TTL = 2;

let entries: Entry[] = [];
let isResultRight = true;

const openCache = () => {
  const cache = new LRUCache<Page, string>({
    max: 2,
    ttl: TTL,
    ttlResolution: 0,
    perf: { now: () => NOW },
  });
  for (const entry of entries) cache.set(entry[0], `${entry[0]}!`, { start: NOW - entry[1] });
  return cache;
};

const getAge = (page: Page) => entries.find((entry) => entry[0] === page)?.[1];

const listOthers = (page: Page) => entries.filter((entry) => entry[0] !== page);

const isStale = (age: number | undefined) => age !== undefined && age > TTL;

const isHolding = (cache: LRUCache<Page, string>, expected: readonly Entry[]) =>
  [...cache.rkeys()].join() ===
    expected
      .filter((entry) => !isStale(entry[1]))
      .map((entry) => entry[0])
      .join() &&
  cache.size === expected.length &&
  expected.every((entry) => cache.getRemainingTTL(entry[0]) === TTL - entry[1]);

const finish = (cache: LRUCache<Page, string>, expected: Entry[], isRight: boolean) => {
  isResultRight = isRight && isHolding(cache, expected);
  entries = expected;
};

const growOlder = (age: Age): Age => (age === 0 ? 1 : age === 1 ? 2 : 3);

export const wait = () => {
  entries = entries.map((entry) => [entry[0], growOlder(entry[1])]);
};

export const save = (page: Page, shouldKeepAge: boolean) => {
  const cache = openCache();
  const age = getAge(page);
  cache.set(page, `${page}!`, { noUpdateTTL: shouldKeepAge });
  finish(cache, [...listOthers(page), [page, shouldKeepAge && age !== undefined ? age : 0]], true);
};

export const read = (
  page: Page,
  shouldAllowStale: boolean,
  shouldUpdateAge: boolean,
  shouldKeepStale: boolean,
) => {
  const cache = openCache();
  const age = getAge(page);
  const value = cache.get(page, {
    allowStale: shouldAllowStale,
    updateAgeOnGet: shouldUpdateAge,
    noDeleteOnStaleGet: shouldKeepStale,
  });
  if (age === undefined) {
    finish(cache, entries, value === undefined);
    return;
  }
  if (isStale(age)) {
    finish(
      cache,
      shouldKeepStale ? entries : listOthers(page),
      value === (shouldAllowStale ? `${page}!` : undefined),
    );
    return;
  }
  finish(cache, [...listOthers(page), [page, shouldUpdateAge ? 0 : age]], value === `${page}!`);
};

export const test = (page: Page, shouldUpdateAge: boolean) => {
  const cache = openCache();
  const age = getAge(page);
  const isFresh = age !== undefined && !isStale(age);
  const isRight = cache.has(page, { updateAgeOnHas: shouldUpdateAge }) === isFresh;
  finish(
    cache,
    entries.map((entry) => (entry[0] === page && isFresh && shouldUpdateAge ? [page, 0] : entry)),
    isRight,
  );
};

export const purge = () => {
  const cache = openCache();
  const fresh = entries.filter((entry) => !isStale(entry[1]));
  finish(cache, fresh, cache.purgeStale() === fresh.length < entries.length);
};

export const isCacheRight = () => isResultRight;

export const isStaleHidden = () => {
  const cache = openCache();
  return entries.every(
    (entry) =>
      cache.peek(entry[0]) === (isStale(entry[1]) ? undefined : `${entry[0]}!`) &&
      cache.peek(entry[0], { allowStale: true }) === `${entry[0]}!`,
  );
};

export const isStatusRight = () => {
  const cache = openCache();
  return entries.every((entry) => {
    const status: LRUCache.Status<Page, string> = {};
    cache.has(entry[0], { status });
    return (
      status.has === (isStale(entry[1]) ? "stale" : "hit") &&
      status.ttl === TTL &&
      status.start === NOW - entry[1] &&
      status.remainingTTL === TTL - entry[1]
    );
  });
};

export const isUntimedKept = () => {
  const cache = openCache();
  cache.set("home", "always", { ttl: 0, start: 1 });
  return cache.getRemainingTTL("home") === Number.POSITIVE_INFINITY && cache.has("home");
};
