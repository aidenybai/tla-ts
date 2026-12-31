import { isCompiledBinary } from "./compiled-binary";

const SECOND_THREAD = globalThis.process?.env?.TLA_TS_SECOND_THREAD;
const CORES_PER_HELPER = 4;
const MAXIMUM_HELPERS = 2;

const getCores = () => globalThis.process.getBuiltinModule("node:os").availableParallelism();

/** How many more threads a check with one worker hands parts of its search to. */
export const getHelperThreads = () => {
  if (SECOND_THREAD !== undefined) return Math.min(Number(SECOND_THREAD) | 0, MAXIMUM_HELPERS);
  if (!isCompiledBinary()) return 0;
  const cores = getCores();
  if (cores < 2) return 0;
  return Math.max(1, Math.min(MAXIMUM_HELPERS, Math.floor(cores / CORES_PER_HELPER)));
};

/** How many more threads a liveness check hands parts of its search to, on which its own thread works too. */
export const getLiveHelperThreads = (workers: number) => {
  const helpers = getHelperThreads();
  if (helpers === 0 || (workers === 1 && SECOND_THREAD !== undefined)) return helpers;
  const cores = getCores();
  const free = cores > 3 ? cores - 2 : cores - 1;
  return Math.max(helpers, Math.min(Math.max(workers, MAXIMUM_HELPERS), free));
};

/** The share of the time that merging states takes from which a liveness check on few cores, whose threads slow each other down, uses one helper. */
export const getMergingShare = () => (getCores() > CORES_PER_HELPER ? 1 : 1 / 3);

/** Whether a check with one worker hands part of its search to a second thread. */
export const isSecondThreadUsed = () => getHelperThreads() > 0;
