import { COLLECTION_STATES, collectGarbage } from "./collect-garbage";
const INTERVAL = process.env.XC === undefined ? COLLECTION_STATES : 2 ** Number(process.env.XC);
import { searchParts } from "./fingerprint-gap";
import { isRuleEngineLoaded } from "./rule-plans";
import { createChunkExpander, type ReplaceSearch } from "./typed-tier-runtime";
import {
  type ChunkBuffers,
  createResultMessage,
  readChunk,
  type TypedRangesMessage,
  type TypedResultMessage,
  type TypedRulesMessage,
  type TypedWorkerData,
  type TypedWorkerMessage,
} from "./typed-tier-workers";

const threads: typeof import("node:worker_threads") =
  process.getBuiltinModule("node:worker_threads");

const serve = (data: TypedWorkerData, replaceSearch: ReplaceSearch | undefined) => {
  let expander: ReturnType<typeof createChunkExpander> | undefined;
  const buffers: ChunkBuffers[] = [];
  let expanded = 0;
  const answer = (result: TypedResultMessage | TypedRangesMessage | TypedRulesMessage) => {
    // Transferring a buffer detaches it, which deoptimizes every function V8 compiled to read typed arrays.
    data.port.postMessage(result);
    Atomics.add(data.control, 0, 1);
    Atomics.notify(data.control, 0);
  };
  threads.parentPort?.on("message", (message: TypedWorkerMessage) => {
    if (message.kind === "program") {
      buffers.length = 0;
      expander = createChunkExpander(message.program, replaceSearch);
      collectGarbage();
      Atomics.store(data.control, data.position + 1, message.generation);
      return;
    }
    if (expander === undefined) return;
    if (message.kind === "records") return expander.loadRecords(message.pools, message.fasterRules);
    if (message.kind === "fingerprints") {
      return answer({ kind: "ranges", ranges: searchParts(message.shared) });
    }
    answer(createResultMessage(buffers, expander.expand(readChunk(buffers, message))));
    expanded += message.count;
    if (expanded >= INTERVAL) {
      expanded = 0;
      collectGarbage();
    }
    const fasterRules = expander.takeFasterRules();
    if (fasterRules.length > 0) answer({ kind: "rules", fasterRules });
  });
};

if (isRuleEngineLoaded()) {
  void import("./rule-search").then((engine) => serve(threads.workerData, engine.replaceSearch));
} else {
  serve(threads.workerData, undefined);
}
