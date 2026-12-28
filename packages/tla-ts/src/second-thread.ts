import { isCompiledBinary } from "./compiled-binary";

const SECOND_THREAD = globalThis.process?.env?.TLA_TS_SECOND_THREAD;
const CORES_PER_HELPER = 4;
const MAXIMUM_HELPERS = 2;

/** How many more threads a check with one worker hands parts of its search to. */
export const getHelperThreads = () => {
  if (SECOND_THREAD !== undefined) return Math.min(Number(SECOND_THREAD) | 0, MAXIMUM_HELPERS);
  if (!isCompiledBinary()) return 0;
  const cores = globalThis.process.getBuiltinModule("node:os").availableParallelism();
  if (cores < 2) return 0;
  return Math.max(1, Math.min(MAXIMUM_HELPERS, Math.floor(cores / CORES_PER_HELPER)));
};

/** Whether a check with one worker hands part of its search to a second thread. */
export const isSecondThreadUsed = () => getHelperThreads() > 0;
