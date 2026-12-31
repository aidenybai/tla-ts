import type { CheckOptions, CheckResult, WaitingLimit } from "./check";
import { createStackOverflowError, isStackOverflow, TlaError } from "./errors";
import type { createLearner } from "./learning";
import { type CliSettings, getModelConfig } from "./search";
import { getAssertText } from "./typescript/spec/stop";
import { createRecord, type Value } from "./values";

type SearchOptions = CheckOptions & CliSettings;

type Learner = Awaited<ReturnType<typeof createLearner>>;

const MOST_WAITING_STATES = 1000;

const WAITING_KEY: Value = createRecord([["goal", "waiting"]]);

const getStop = (result: CheckResult) => {
  const message = result.failure?.message ?? result.violation?.message;
  if (message === undefined) return undefined;
  const text = getAssertText(message);
  const isFault =
    text === undefined ? result.failure === undefined : !text.startsWith("tla-ts can't ");
  return isFault ? undefined : (text ?? message);
};

/** Checks what other calls do while a timer or an immediate waits, after a first search that ran each at the end of its call. */
export const searchWaiting = async (
  first: CheckResult,
  learner: Learner,
  printedTexts: ReadonlyMap<string, number>,
  search: (options: SearchOptions) => Promise<CheckResult>,
): Promise<CheckResult> => {
  if (learner.learning === undefined) return first;
  const leftOutCalls = new Set<string>();
  let mostCalls = 0;
  const lines: string[] = [];
  const recompiled = await learner.learning.recompile([WAITING_KEY]);
  const config = getModelConfig(recompiled);
  const unchecked = [...config.properties, ...config.postconditions];
  const searchSafely = async () => {
    try {
      const result = await search({
        ...recompiled,
        config: {
          ...config,
          properties: [],
          postconditions: [],
          possible: [],
          periodic: undefined,
        },
        workers: 1,
        getWorkerProgram: undefined,
        coverage: undefined,
        dump: undefined,
        isContinued: false,
        isFingerprintDistanceSkipped: true,
        mostStates: MOST_WAITING_STATES,
        exportChecks: undefined,
        onProgress: undefined,
        onPrint: (text) => lines.push(text),
        onTaskLeft: undefined,
        onThrow: undefined,
        onLawMet: undefined,
        onCallLimit: (binding, limit) => {
          leftOutCalls.add(binding);
          mostCalls = limit;
        },
      });
      return { result, stop: getStop(result) };
    } catch (error) {
      if (error instanceof TlaError) return { result: undefined, stop: error.message };
      if (!isStackOverflow(error)) throw error;
      return { result: undefined, stop: createStackOverflowError().message };
    }
  };
  const searched = await searchSafely();
  const result = searched.result;
  const limits: WaitingLimit[] = [
    ...(leftOutCalls.size > 0
      ? [{ kind: "calls", most: mostCalls, names: [...leftOutCalls] } satisfies WaitingLimit]
      : []),
    ...(result !== undefined &&
    result.queuedStates > 0 &&
    result.distinctStates >= MOST_WAITING_STATES
      ? [{ kind: "states", most: MOST_WAITING_STATES } satisfies WaitingLimit]
      : []),
    ...(unchecked.length > 0 ? [{ kind: "claims", names: unchecked } satisfies WaitingLimit] : []),
    ...(searched.stop === undefined
      ? []
      : [{ kind: "stop", message: searched.stop } satisfies WaitingLimit]),
  ];
  const waiting = { distinctStates: result?.distinctStates ?? 0, limits };
  if (result === undefined || result.status === "success" || searched.stop !== undefined) {
    return { ...first, waiting };
  }
  const print = recompiled.onPrint ?? console.log;
  for (const line of lines) if (!printedTexts.has(line)) print(line);
  return {
    ...first,
    status: result.status,
    violation: result.violation,
    failure: result.failure,
    traceSpec: result.traceSpec,
    waiting,
  };
};
