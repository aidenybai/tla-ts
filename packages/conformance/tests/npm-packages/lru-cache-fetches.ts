import { LRUCache } from "lru-cache";

type Page = "home" | "team";
type Version = "old" | "new";
type Answer = Version | "nothing" | "failure";

interface Entry {
  version: Version;
  isStale: boolean;
}

interface Pages {
  home: Entry | undefined;
  team: Entry | undefined;
}

const NOW = 10;
const TTL = 2;

let pages: Pages = { home: undefined, team: undefined };
let isResultRight = true;

const readAnswer = async (answer: Answer) => {
  await Promise.resolve();
  if (answer === "failure") throw new RangeError("offline");
  return answer === "nothing" ? undefined : answer;
};

const openCache = (answer: Answer, options: { ignoreFetchAbort?: boolean } = {}) => {
  const asked: string[] = [];
  const cache = new LRUCache<Page, Version>({
    max: 2,
    ttl: TTL,
    ttlResolution: 0,
    perf: { now: () => NOW },
    fetchMethod: (page, stale) => {
      asked.push(`${page}${stale}`);
      return readAnswer(answer);
    },
    ...options,
  });
  for (const page of ["home", "team"] as const) {
    const entry = pages[page];
    if (entry !== undefined) {
      cache.set(page, entry.version, { start: entry.isStale ? NOW - TTL - 1 : NOW });
    }
  }
  return { cache, asked };
};

const isHolding = (cache: LRUCache<Page, Version>, expected: Pages) =>
  (["home", "team"] as const).every((page) => {
    const entry = expected[page];
    return (
      cache.peek(page, { allowStale: true }) === entry?.version &&
      cache.has(page) === (entry !== undefined && !entry.isStale)
    );
  });

const settle = async (promise: Promise<Version | undefined>) => {
  try {
    return String(await promise);
  } catch (error) {
    return error instanceof Error ? error.message : "unknown";
  }
};

const replace = (page: Page, entry: Entry | undefined): Pages =>
  page === "home" ? { home: entry, team: pages.team } : { home: pages.home, team: entry };

const getText = (answer: Answer) =>
  answer === "failure" ? "offline" : answer === "nothing" ? "undefined" : answer;

export const expire = (page: Page) => {
  const entry = pages[page];
  if (entry !== undefined) pages = replace(page, { version: entry.version, isStale: true });
};

export const load = async (page: Page, answer: Answer, shouldRefresh: boolean) => {
  const opened = openCache(answer);
  const cache = opened.cache;
  const entry = pages[page];
  const isHit = entry !== undefined && !entry.isStale && !shouldRefresh;
  const results = await Promise.all([
    settle(cache.fetch(page, { forceRefresh: shouldRefresh })),
    settle(cache.fetch(page)),
  ]);
  const expected = isHit
    ? pages
    : replace(
        page,
        answer === "failure"
          ? undefined
          : answer === "nothing"
            ? entry
            : { version: answer, isStale: false },
      );
  const text = isHit ? entry.version : getText(answer);
  isResultRight =
    results.join() === `${text},${text}` &&
    opened.asked.join() === (isHit ? "" : `${page}${entry?.version}`) &&
    isHolding(cache, expected);
  pages = expected;
};

export const loadKeeping = async (page: Page, answer: Answer) => {
  const cache = openCache(answer).cache;
  const entry = pages[page];
  const result = await settle(cache.fetch(page, { allowStaleOnFetchRejection: true }));
  const isHit = entry !== undefined && !entry.isStale;
  const expected =
    isHit || answer === "nothing" || answer === "failure"
      ? pages
      : replace(page, { version: answer, isStale: false });
  isResultRight =
    result ===
      (isHit || (answer === "failure" && entry !== undefined)
        ? entry.version
        : answer === "failure"
          ? "undefined"
          : getText(answer)) && isHolding(cache, expected);
  pages = expected;
};

export const loadBehind = async (page: Page, version: Version) => {
  const cache = openCache(version).cache;
  const entry = pages[page];
  const result = await settle(cache.fetch(page, { allowStale: true }));
  for (let tick = 0; tick < 6; tick++) await Promise.resolve();
  const expected =
    entry !== undefined && !entry.isStale ? pages : replace(page, { version, isStale: false });
  isResultRight = result === (entry?.version ?? version) && isHolding(cache, expected);
  pages = expected;
};

export const abort = async (page: Page, version: Version, isIgnored: boolean) => {
  const cache = openCache(version, { ignoreFetchAbort: isIgnored }).cache;
  const controller = new AbortController();
  const promise = settle(cache.fetch(page, { signal: controller.signal, forceRefresh: true }));
  controller.abort(new Error("aborted"));
  const result = await promise;
  const expected = replace(page, isIgnored ? { version, isStale: false } : undefined);
  isResultRight = result === (isIgnored ? version : "aborted") && isHolding(cache, expected);
  pages = expected;
};

export const abortKeeping = async (page: Page, version: Version) => {
  const cache = openCache(version).cache;
  const controller = new AbortController();
  const promise = settle(
    cache.fetch(page, {
      signal: controller.signal,
      forceRefresh: true,
      allowStaleOnFetchAbort: true,
    }),
  );
  controller.abort();
  const result = await promise;
  for (let tick = 0; tick < 6; tick++) await Promise.resolve();
  const expected = pages[page] === undefined ? pages : replace(page, { version, isStale: false });
  isResultRight = result === String(pages[page]?.version) && isHolding(cache, expected);
  pages = expected;
};

export const force = async (page: Page, answer: Answer) => {
  const cache = openCache(answer).cache;
  const entry = pages[page];
  const result = await settle(cache.forceFetch(page, { forceRefresh: true }));
  const expected = replace(
    page,
    answer === "failure"
      ? undefined
      : answer === "nothing"
        ? entry
        : { version: answer, isStale: false },
  );
  isResultRight =
    result === (answer === "nothing" ? "fetch() returned undefined" : getText(answer)) &&
    isHolding(cache, expected);
  pages = expected;
};

export const overwrite = async (page: Page, answer: Version, version: Version) => {
  const cache = openCache(answer).cache;
  const promise = settle(cache.fetch(page, { forceRefresh: true }));
  cache.set(page, version);
  const result = await promise;
  const expected = replace(page, { version, isStale: false });
  isResultRight = result === "replaced" && isHolding(cache, expected);
  pages = expected;
};

export const isCacheRight = () => isResultRight;

const readContext = async () => {
  const cache = new LRUCache<Page, string, number>({
    max: 1,
    fetchMethod: (page, _stale, request) => `${page}${request.context}${request.signal.aborted}`,
  });
  const status: LRUCache.Status<Page, string, number> = {};
  const value = await cache.fetch("home", { context: 7, status });
  return (
    value === "home7false" &&
    status.fetch === "miss" &&
    status.fetchDispatched === true &&
    status.fetchUpdated === true
  );
};

let isContextGiven = true;

export const readFeatures = async () => {
  isContextGiven =
    (await readContext()) &&
    (await new LRUCache<Page, Version>({ max: 1 }).fetch("home")) === undefined;
};

export const isContextRight = () => isContextGiven;

export const isStateRestored = () => isHolding(openCache("nothing").cache, pages);
