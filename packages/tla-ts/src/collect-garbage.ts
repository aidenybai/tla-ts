export const isBun = "Bun" in globalThis;

/** How many states a thread expands or merges between two collections. */
export const COLLECTION_STATES = Number(process.env.XC ?? 65536);

const isCollector = (value: unknown): value is { gc: (isSynchronous: boolean) => void } =>
  typeof value === "object" && value !== null && "gc" in value && typeof value.gc === "function";

/** Collects all garbage where Bun runs, which otherwise waits until the heap is twice as large. */
export const collectGarbage = () => {
  const bun: unknown = Reflect.get(globalThis, "Bun");
  if (isCollector(bun)) bun.gc(true);
};
