import { isCompiledBinary } from "./compiled-binary";

const SECOND_THREAD = globalThis.process?.env?.TLA_TS_SECOND_THREAD;

/** Whether a check with one worker hands part of its search to a second thread. */
export const isSecondThreadUsed = () =>
  SECOND_THREAD === undefined
    ? isCompiledBinary() &&
      globalThis.process.getBuiltinModule("node:os").availableParallelism() > 1
    : SECOND_THREAD === "1";
