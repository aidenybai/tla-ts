import { searchParts } from "./fingerprint-gap";
import { isRuleEngineLoaded } from "./rule-plans";
import {
  createChunkExpander,
  type ReplaceSearch,
  type TypedChunkResult,
} from "./typed-tier-runtime";
import type {
  TypedRangesMessage,
  TypedRulesMessage,
  TypedWorkerData,
  TypedWorkerMessage,
} from "./typed-tier-workers";

const threads: typeof import("node:worker_threads") =
  process.getBuiltinModule("node:worker_threads");

const serve = (data: TypedWorkerData, replaceSearch: ReplaceSearch | undefined) => {
  let expander: ReturnType<typeof createChunkExpander> | undefined;
  const answer = (result: TypedChunkResult | TypedRangesMessage | TypedRulesMessage) => {
    // Transferring a buffer detaches it, which deoptimizes every function V8 compiled to read typed arrays.
    data.port.postMessage(result);
    Atomics.add(data.control, 0, 1);
    Atomics.notify(data.control, 0);
  };
  threads.parentPort?.on("message", (message: TypedWorkerMessage) => {
    if (message.kind === "program") {
      expander = createChunkExpander(message.program, replaceSearch);
      Atomics.store(data.control, data.position + 1, message.generation);
      return;
    }
    if (expander === undefined) return;
    if (message.kind === "records") return expander.loadRecords(message.pools, message.fasterRules);
    if (message.kind === "fingerprints") {
      return answer({ kind: "ranges", ranges: searchParts(message.shared) });
    }
    answer(expander.expand(message));
    const fasterRules = expander.takeFasterRules();
    if (fasterRules.length > 0) answer({ kind: "rules", fasterRules });
  });
};

if (isRuleEngineLoaded()) {
  void import("./rule-search").then((engine) => serve(threads.workerData, engine.replaceSearch));
} else {
  serve(threads.workerData, undefined);
}
