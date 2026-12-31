import { isCompiledBinary } from "./compiled-binary";

const SECOND_THREAD = globalThis.process?.env?.TLA_TS_SECOND_THREAD;
const SHARED_CORES = 4;
const MAXIMUM_HELPERS = 2;

const getCores = () => globalThis.process.getBuiltinModule("node:os").availableParallelism();

/** How many more threads a check with one worker hands parts of its search to. */
export const getHelperThreads = () => {
  if (SECOND_THREAD !== undefined) return Math.min(Number(SECOND_THREAD) | 0, MAXIMUM_HELPERS);
  return isCompiledBinary() && getCores() > 1 ? 1 : 0;
};

/** How many more threads a liveness check hands parts of its search to, on which its own thread works too. */
export const getLiveHelperThreads = (workers: number) => {
  const helpers = getHelperThreads();
  const cores = getCores();
  if (helpers === 0 || workers === 1 || cores <= SHARED_CORES) return helpers;
  return Math.max(helpers, Math.min(workers, cores - 2));
};

/** Whether a check with one worker hands part of its search to a second thread. */
export const isSecondThreadUsed = () => getHelperThreads() > 0;
