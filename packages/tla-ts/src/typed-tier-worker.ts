import { isRuleEngineLoaded } from "./rule-plans";
import { createChunkExpander, type ReplaceSearch } from "./typed-tier-runtime";
import type { TypedWorkerData, TypedWorkerMessage } from "./typed-tier-workers";

const threads: typeof import("node:worker_threads") =
  process.getBuiltinModule("node:worker_threads");

const W = { ms: 0, cpu: 0, n: 0, last: 0 };
const serve = (data: TypedWorkerData, replaceSearch: ReplaceSearch | undefined) => {
  let expander: ReturnType<typeof createChunkExpander> | undefined;
  threads.parentPort?.on("message", (message: TypedWorkerMessage) => {
    if (message.kind === "program") {
      expander = createChunkExpander(message.program, replaceSearch);
      Atomics.store(data.control, data.position + 1, message.generation);
      return;
    }
    if (expander === undefined) return;
    if (message.kind === "records") return expander.loadRecords(message.pools);
    const t0 = performance.now(); const c0 = process.threadCpuUsage?.(); const result = expander.expand(message); W.ms += performance.now() - t0; W.n += message.count; if (c0) { const c1 = process.threadCpuUsage(c0); W.cpu += (c1.user + c1.system) / 1000; } if (W.n - W.last > 20000) { W.last = W.n; console.error('HELPER', JSON.stringify(W)); }
    // Transferring a buffer detaches it, which deoptimizes every function V8 compiled to read typed arrays.
    data.port.postMessage(result);
    Atomics.add(data.control, 0, 1);
    Atomics.notify(data.control, 0);
  });
};

if (isRuleEngineLoaded()) {
  void import("./rule-search").then((engine) => serve(threads.workerData, engine.replaceSearch));
} else {
  serve(threads.workerData, undefined);
}
