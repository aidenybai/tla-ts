import {
  createChunkExpander,
  type TypedChunk,
  type TypedChunkResult,
} from "./typed-tier-runtime";
import type { TypedWorkerData, TypedWorkerMessage } from "./typed-tier-workers";

const threads: typeof import("node:worker_threads") =
  process.getBuiltinModule("node:worker_threads");

const serve = (data: TypedWorkerData) => {
  let expand: ((chunk: TypedChunk) => TypedChunkResult) | undefined;
  threads.parentPort?.on("message", (message: TypedWorkerMessage) => {
    if (message.kind === "program") {
      expand = createChunkExpander(message.program, data.position);
      Atomics.store(data.control, data.position + 1, message.generation);
      return;
    }
    if (expand === undefined) return;
    const result = expand(message);
    // Transferring a buffer detaches it, which deoptimizes every function V8 compiled to read typed arrays.
    data.port.postMessage(result);
    Atomics.add(data.control, 0, 1);
    Atomics.notify(data.control, 0);
  });
};

serve(threads.workerData);
