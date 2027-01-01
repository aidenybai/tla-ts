const BUN_JSC_MODULE = "bun:jsc";

const getBunEngine = () =>
  "Bun" in globalThis ? globalThis.process?.getBuiltinModule?.(BUN_JSC_MODULE) : undefined;

/** Collects all garbage where Bun runs, which otherwise waits until the heap is twice as large. */
export const collectGarbage = () => {
  const engine = getBunEngine();
  if (engine !== undefined && "fullGC" in engine && typeof engine.fullGC === "function") {
    engine.fullGC();
  }
};
