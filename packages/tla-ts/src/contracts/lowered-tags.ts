/** Starts the tags that desugar writes for the frame, the model and the prover to read. */
export const LOWERED_TAG_PREFIX = "tla$";

/** The helper that replaces a method with one that checks its contract on each call. */
export const MONITOR_NAME = "$tlaMonitor";

/** The helper whose argument the checker prints as a note. */
export const NOTE_NAME = "$tlaNote";

/** The module whose functions the helpers of a lowered program call. */
export const STATE_MODULE = "tla-ts:state";
