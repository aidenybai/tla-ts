export const isBun = "Bun" in globalThis;

// HACK: macOS counts the memory that a collection gives back until something else needs it, so collecting often uses more.
const isCollectingOften = globalThis.process?.platform !== "darwin";

/** How many states a thread expands or merges between two collections. */
export const COLLECTION_STATES = isCollectingOften ? 1 << 17 : Number.POSITIVE_INFINITY;

/** How many times as many states a search has at its next collection, if it comes before those. */
export const GROWTH_BEFORE_COLLECTION = isCollectingOften ? 4 : Number.POSITIVE_INFINITY;

const isCollector = (value: unknown): value is { gc: (isSynchronous: boolean) => void } =>
  typeof value === "object" && value !== null && "gc" in value && typeof value.gc === "function";

/** Collects all garbage where Bun runs, which otherwise waits until the heap is twice as large. */
export const collectGarbage = () => {
  const bun: unknown = Reflect.get(globalThis, "Bun");
  if (isCollector(bun)) bun.gc(true);
};
