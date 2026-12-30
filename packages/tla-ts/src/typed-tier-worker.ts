import { isRuleEngineLoaded } from "./rule-plans";
import { createChunkExpander, type ReplaceSearch } from "./typed-tier-runtime";
import type { TypedWorkerData, TypedWorkerMessage } from "./typed-tier-workers";

const threads: typeof import("node:worker_threads") =
  process.getBuiltinModule("node:worker_threads");

const notes: string[] = [];
const serve = (data: TypedWorkerData, replaceSearch: ReplaceSearch | undefined) => {
  let expander: ReturnType<typeof createChunkExpander> | undefined;
  threads.parentPort?.on("message", (message: TypedWorkerMessage) => {
    if (message.kind === "program") {
      expander = createChunkExpander(message.program, replaceSearch);
      Atomics.store(data.control, data.position + 1, message.generation);
      return;
    }
    if (expander === undefined) return;
    if (message.kind === "records") return expander.loadRecords(message.pools, message.fasterRules);
    const notedAt = performance.timeOrigin + performance.now();
    const result = expander.expand(message);
    if (process.env.X_NOTES !== undefined) {
      notes.push(`${notedAt.toFixed(3)} ${(performance.timeOrigin + performance.now()).toFixed(3)} ${message.count}`);
      if (notes.length % 20 === 0) process.getBuiltinModule("node:fs").writeFileSync(`${process.env.X_NOTES}/${data.position}.txt`, notes.join("\n"));
    }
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
