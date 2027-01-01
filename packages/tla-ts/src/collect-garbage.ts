export const isBun = "Bun" in globalThis;

const isCollector = (value: unknown): value is { gc: (isSynchronous: boolean) => void } =>
  typeof value === "object" && value !== null && "gc" in value && typeof value.gc === "function";

/** Collects all garbage where Bun runs, which otherwise waits until the heap is twice as large. */
export const collectGarbage = () => {
  const bun: unknown = Reflect.get(globalThis, "Bun");
  if (isCollector(bun)) bun.gc(true);
};
