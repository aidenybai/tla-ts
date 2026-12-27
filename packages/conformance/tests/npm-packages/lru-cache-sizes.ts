import { LRUCache } from "lru-cache";

type Page = "home" | "team" | "blog";
type Size = 1 | 2 | 3;
type Entry = [Page, Size];

const MOST_SIZE = 3;
const MOST_ENTRY_SIZE = 2;

let entries: Entry[] = [];
let isResultRight = true;
let isReported = true;

const getTotal = (list: readonly Entry[]) => list.reduce((total, entry) => total + entry[1], 0);

const openCache = (options: { noDisposeOnSet?: boolean } = {}) => {
  const disposed: string[] = [];
  const disposedAfter: string[] = [];
  const inserted: string[] = [];
  const cache = new LRUCache<Page, Size>({
    maxSize: MOST_SIZE,
    maxEntrySize: MOST_ENTRY_SIZE,
    sizeCalculation: (size) => size,
    dispose: (size, page, reason) => disposed.push(`${page}${size}${reason}`),
    disposeAfter: (size, page, reason) => disposedAfter.push(`${page}${size}${reason}`),
    onInsert: (size, page, reason) => inserted.push(`${page}${size}${reason}`),
    ...options,
  });
  for (const entry of entries) cache.set(entry[0], entry[1]);
  inserted.length = 0;
  return { cache, disposed, disposedAfter, inserted };
};

const finish = (
  opened: ReturnType<typeof openCache>,
  expected: Entry[],
  disposed: readonly string[],
  inserted: readonly string[],
) => {
  isResultRight =
    JSON.stringify([...opened.cache.rentries()]) === JSON.stringify(expected) &&
    opened.cache.calculatedSize === getTotal(expected);
  isReported =
    opened.disposed.join() === disposed.join() &&
    opened.disposedAfter.join() === disposed.join() &&
    opened.inserted.join() === inserted.join();
  entries = expected;
};

const listOthers = (page: Page) => entries.filter((entry) => entry[0] !== page);

const getSize = (page: Page) => entries.find((entry) => entry[0] === page)?.[1];

const listFitting = (others: readonly Entry[], size: Size) => {
  let first = 0;
  while (getTotal(others.slice(first)) + size > MOST_SIZE) first += 1;
  return first;
};

const nameAll = (list: readonly Entry[], reason: string) =>
  list.map((entry) => `${entry[0]}${entry[1]}${reason}`);

export const save = (page: Page, size: Size, shouldKeepQuiet: boolean) => {
  const opened = openCache({ noDisposeOnSet: shouldKeepQuiet });
  const others = listOthers(page);
  const known = getSize(page);
  opened.cache.set(page, size);
  if (size > MOST_ENTRY_SIZE) {
    finish(opened, others, known === undefined ? [] : [`${page}${known}set`], []);
    return;
  }
  const first = listFitting(others, size);
  const isReplaced = known !== undefined && known !== size;
  finish(
    opened,
    [...others.slice(first), [page, size]],
    [
      ...(isReplaced && !shouldKeepQuiet ? [`${page}${known}set`] : []),
      ...nameAll(others.slice(0, first), "evict"),
    ],
    [`${page}${size}${known === undefined ? "add" : isReplaced ? "replace" : "update"}`],
  );
};

export const remove = (page: Page) => {
  const opened = openCache();
  const known = getSize(page);
  opened.cache.delete(page);
  finish(opened, listOthers(page), known === undefined ? [] : [`${page}${known}delete`], []);
};

export const takeOldest = () => {
  const opened = openCache();
  opened.cache.pop();
  finish(opened, entries.slice(1), nameAll(entries.slice(0, 1), "evict"), []);
};

export const empty = () => {
  const opened = openCache();
  opened.cache.clear();
  finish(opened, [], nameAll(entries, "delete"), []);
};

export const isCacheRight = () => isResultRight;

export const isEachChangeReported = () => isReported;

export const isBounded = () =>
  getTotal(entries) <= MOST_SIZE && entries.every((entry) => entry[1] <= MOST_ENTRY_SIZE);

export const isSizeRead = () => {
  const cache = openCache().cache;
  return entries.every(
    (entry) => cache.info(entry[0])?.size === entry[1] && cache.peek(entry[0]) === entry[1],
  );
};

const isRefused = (create: () => unknown) => {
  try {
    create();
    return false;
  } catch (error) {
    return error instanceof TypeError;
  }
};

export const isEachOptionChecked = () => {
  const cache = new LRUCache<Page, Size>({ max: 1, maxSize: 4 });
  return (
    isRefused(() => new LRUCache<Page, Size>({ max: -1 })) &&
    isRefused(() => new LRUCache<Page, Size>({ max: 1.5 })) &&
    isRefused(() => new LRUCache<Page, Size>({ max: 0, maxSize: 0, ttl: 0 })) &&
    isRefused(() => new LRUCache<Page, Size>({ maxSize: -1 })) &&
    isRefused(() => new LRUCache<Page, Size>({ maxSize: 2, maxEntrySize: 3 })) &&
    isRefused(() => new LRUCache<Page, Size>({ max: 1, ttl: 0.5 })) &&
    isRefused(() => new LRUCache<Page, Size>({ max: 1, staleFetchTimeout: -1 })) &&
    isRefused(() => new LRUCache<Page, Size>({ max: 1, sizeCalculation: () => 1 })) &&
    isRefused(() => cache.set("home", 1)) &&
    isRefused(() => cache.set("home", 1, { sizeCalculation: () => 0 })) &&
    isRefused(() => new LRUCache<Page, Size>({ max: 1 }).set("home", 1, { size: 1 })) &&
    cache.set("home", 1, { size: 3 }).calculatedSize === 3 &&
    cache.max === 1 &&
    cache.maxSize === 4 &&
    cache.maxEntrySize === 4 &&
    cache.fetchMethod === undefined &&
    cache.memoMethod === undefined &&
    cache.dispose === undefined &&
    cache.disposeAfter === undefined &&
    cache.onInsert === undefined
  );
};
