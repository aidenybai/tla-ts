import {
  checkSequentially,
  type Clock,
  PROGRESS_INTERVAL,
  type CheckOptions,
  type CheckProgress,
  type CheckResult,
  type InitialStates,
  type SearchStatistics,
  type PartialSearch,
  type StartedWorkers,
} from "./check";
import { getAcceptedCompiledSpec } from "./compile";
import type { ModelConfig } from "./config";
import { getUnmetLaws } from "./contracts/lowered-tags";
import { TlaEvalSourceError, TlaEvaluationError } from "./errors";
import type { RuntimeInvariant } from "./environment";
import { EXIT_STATUS } from "./exit-codes";
import {
  createSharedFingerprints,
  getSharedFingerprintBuffers,
  growSharedFingerprints,
  insertSharedFingerprint,
  writeStateFingerprint,
} from "./fingerprints";
import { compileTraced, createLearner } from "./learning";
import { type CliSettings, getModelConfig } from "./search";
import { getFailureMessage } from "./tlc/messages";
import { getFingerprintDistance } from "./tlc/summary";
import type {
  AbortMessage,
  CoordinatorMessage,
  LevelMessage,
  LevelReport,
  LevelStart,
  searchLevels,
  SharedSearch,
} from "./parallel-levels";
import type { createStateEncoder, EncodedStates } from "./transfer";
import { getExportLines, SKIPPED_EXPORT } from "./typescript/spec/export-lines";
import { getSequenceElements, type Value } from "./values";
import { spawnWorker, type WorkerHandle } from "./worker";

export const WORKER_INT_STRIDE = 32;
export const WORKER_COUNT_STRIDE = 16;

interface EncodedStart extends Omit<LevelStart, "frontier" | "nextFrontier"> {
  frontier: EncodedStates;
  nextFrontier: EncodedStates;
}

export interface StartMessage
  extends
    EncodedStart,
    Pick<
      CheckOptions,
      | "source"
      | "isTool"
      | "traceSpec"
      | "isWarningEnabled"
      | "version"
      | "fingerprintPolynomial"
      | "maxSetSize"
      | "isLazyValueExpanded"
      | "seed"
    > {
  type: "start";
  config: ModelConfig;
  runtimeInvariants: RuntimeInvariant[];
  modules: [string, string | undefined][];
  classes: [string, Uint8Array | undefined][];
  shared: SharedSearch;
  hasNatives: boolean;
}

interface LevelStatistics extends SearchStatistics {
  initialStates: InitialStates;
  outDegrees: number[];
}

interface Attempt {
  onPrint: (text: string) => void;
  onProgress: (progress: CheckProgress) => void;
}

/** Model checks a spec as TLC does. It runs one check at a time, so a callback must not start another check. */
export const check = (options: CheckOptions & CliSettings): Promise<CheckResult> =>
  // TLC times its periodic work in whole milliseconds of wall time, from System.currentTimeMillis().
  checkWithClock(options, Date);

const listChecks = (config: ModelConfig) => [
  ...config.invariants,
  ...config.properties,
  ...config.postconditions,
  ...config.possible,
  config.periodic,
];

const listChecksBeyond = (config: ModelConfig, other: ModelConfig) => {
  const checks = listChecks(other);
  return listChecks(config).filter((name) => !checks.includes(name));
};

export const checkWithClock = async (
  options: CheckOptions & CliSettings,
  clock: Clock,
): Promise<CheckResult> => {
  const startedAt = clock.now();
  const givenPrint = options.onPrint ?? console.log;
  const skippedLines: string[] = [];
  const metLaws = new Set<string>();
  const print = (text: string) => {
    if (text.startsWith(`"${SKIPPED_EXPORT}`)) skippedLines.push(text.slice(1, -1));
    givenPrint(text);
  };
  let printedCount = 0;
  const printedTexts = new Map<string, number>();
  let repeatedTexts = new Map<string, number>();
  const learnedGoals = new Set<string>();
  const getKey = (progress: CheckProgress) =>
    [
      progress.kind,
      "name" in progress ? progress.name : "",
      "count" in progress ? progress.count : "",
      "text" in progress ? progress.text : "",
    ].join(" ");
  const reported = new Map<string, number>();
  let reportedStatistics: SearchStatistics | undefined;
  const createAttempt = (hostKeys: readonly Value[]): Attempt => {
    let printCount = 0;
    const counts = new Map<string, number>();
    return {
      onPrint: (text) => {
        printCount++;
        if (printCount <= printedCount || hostKeys.length > 0) return;
        printedCount = printCount;
        const repeats = repeatedTexts.get(text) ?? 0;
        if (repeats > 0) {
          repeatedTexts.set(text, repeats - 1);
          return;
        }
        if (options.learnKeys) printedTexts.set(text, (printedTexts.get(text) ?? 0) + 1);
        print(text);
      },
      onProgress: (progress) => {
        if (progress.kind === "initial-states-computed") {
          const environmentKey = hostKeys.findLast((key) => {
            const kind = getSequenceElements(key)?.[0];
            return kind === "env" || kind === "envNames";
          });
          if (environmentKey !== undefined) throw new TlaEvalSourceError("env", environmentKey);
        }
        if (hostKeys.length > 0) return;
        if (progress.kind === "progress") {
          const statistics = progress.statistics;
          if (
            reportedStatistics &&
            (statistics.generatedStates < reportedStatistics.generatedStates ||
              statistics.distinctStates < reportedStatistics.distinctStates)
          ) {
            return;
          }
          reportedStatistics = statistics;
        } else {
          const key = getKey(progress);
          const count = (counts.get(key) ?? 0) + 1;
          counts.set(key, count);
          if (count <= (reported.get(key) ?? 0)) return;
          reported.set(key, count);
        }
        options.onProgress?.(progress);
      },
    };
  };
  const transfer = (options.workers ?? 1) < 2 ? undefined : await import("./transfer");
  const checkAttempt = (attemptOptions: CheckOptions & CliSettings, hostKeys: readonly Value[]) => {
    const config = getModelConfig(attemptOptions);
    const trace = attemptOptions.trace;
    if (trace !== undefined) {
      return import("./trace-validation").then((validation) =>
        validation.validateTrace({ ...attemptOptions, config, ...createAttempt(hostKeys) }, trace),
      );
    }
    const fallBack = (createdString?: string) => {
      if (createdString !== undefined) {
        attemptOptions.onProgress?.({ kind: "sequential-fallback", string: createdString });
      }
      return checkSequentially(
        { ...attemptOptions, config, ...createAttempt(hostKeys) },
        startedAt,
        clock,
        { isTypedTierSkipped: true },
      );
    };
    const isSequential =
      transfer === undefined ||
      typeof SharedArrayBuffer !== "function" ||
      attemptOptions.dump !== undefined ||
      attemptOptions.stateGraph !== undefined ||
      attemptOptions.coverage !== undefined ||
      attemptOptions.maxStoredValues !== undefined ||
      attemptOptions.isContinued === true ||
      attemptOptions.getWorkerProgram !== undefined ||
      config.view !== undefined ||
      config.periodic !== undefined ||
      config.postconditions.length > 0 ||
      config.possible.length > 0 ||
      (attemptOptions.moduleOperators?.length ?? 0) > 0;
    const attempt = createAttempt(hostKeys);
    if (isSequential) {
      if (transfer !== undefined && attemptOptions.getWorkerProgram === undefined) {
        attempt.onProgress({ kind: "one-worker" });
      }
      return checkSequentially({ ...attemptOptions, config, ...attempt }, startedAt, clock);
    }
    const modules = new Map<string, string | undefined>();
    const classes = new Map<string, Uint8Array | undefined>();
    return checkSequentially(
      {
        ...attemptOptions,
        config,
        ...attempt,
        loadModule: (name) => {
          const source = attemptOptions.loadModule?.(name);
          modules.set(name, source);
          return source;
        },
        loadClass: (name) => {
          const bytes = attemptOptions.loadClass?.(name);
          classes.set(name, bytes);
          return bytes;
        },
      },
      startedAt,
      clock,
      {
        checkInParallel: (search, description) => {
          if (
            search.spec.init === undefined ||
            search.spec.next === undefined ||
            search.properties.liveness.length > 0 ||
            description.isNextOverlapping ||
            search.isImpure()
          ) {
            attempt.onProgress({ kind: "one-worker" });
            return undefined;
          }
          return (partial) =>
            startWorkers(
              config,
              attemptOptions,
              {
                runtimeInvariants: partial.runtimeInvariants,
                modules: [...modules],
                classes: [...classes],
              },
              partial,
              transfer.createStateEncoder,
              clock,
              attempt.onProgress,
              fallBack,
            );
        },
      },
    );
  };
  const checkLearning = async (
    learnedOptions: CheckOptions & CliSettings,
  ): Promise<CheckResult> => {
    printedCount = 0;
    repeatedTexts = new Map(printedTexts);
    const learner = await createLearner(learnedOptions, learnedGoals);
    const attemptOptions = learner.options;
    const learning = learner.learning;
    if (learning === undefined) return checkAttempt(attemptOptions, []);
    const hostKeys: Value[] = [];
    const answerHost = attemptOptions.answerHost;
    const natives = attemptOptions.natives;
    const checkRecompiled = async (keys: readonly (Value | undefined)[]) =>
      checkLearning(await learning.recompile(keys));
    try {
      const result = await checkAttempt(
        answerHost === undefined || natives === undefined
          ? attemptOptions
          : {
              ...attemptOptions,
              hostKeys,
              natives: {
                ...natives,
                getOverrides: (name, callReplaced, definitionNames, maxHeapObjects) =>
                  natives.getOverrides(name, callReplaced, definitionNames, maxHeapObjects, {
                    answerHost,
                    keys: hostKeys,
                  }),
              },
            },
        hostKeys,
      );
      if (hostKeys.length === 0) {
        const stopMessage = result.failure?.message ?? result.violation?.message;
        if (stopMessage === undefined) return result;
        const key = learning.learnStop(stopMessage);
        if (key !== undefined) return checkRecompiled([await key]);
        const named =
          natives === undefined ? undefined : learning.nameNeededRelease(result, stopMessage);
        if (named !== undefined) return named;
        const recompiled = learning.recompileForStop(stopMessage);
        return recompiled === undefined ? result : checkLearning(recompiled);
      }
    } catch (error) {
      if (error instanceof TlaEvalSourceError) {
        const key = learning.learnStop(error.message);
        return checkRecompiled([...hostKeys, key === undefined ? error.key : await key]);
      }
      if (hostKeys.length === 0) throw error;
    }
    return checkRecompiled(hostKeys);
  };
  const natives =
    options.natives === undefined && options.preparedModules !== undefined
      ? (await import("./js-tla-native")).natives
      : options.natives;
  const successorWorkers =
    options.successorWorkers === undefined && options.getWorkerProgram !== undefined
      ? (await import("./successor-workers")).successorWorkerLauncher
      : options.successorWorkers;
  const result = await checkLearning({
    ...(options.trace === undefined ? options : compileTraced(options)),
    natives,
    successorWorkers,
    onLawMet: (name) => {
      metLaws.add(name);
      options.onLawMet?.(name);
    },
  });
  const accepted =
    options.trace === undefined &&
    result.status === "success" &&
    options.preparedModules !== undefined
      ? getAcceptedCompiledSpec(options.preparedModules)
      : undefined;
  if (accepted?.checked === undefined || accepted.source !== options.source) return result;
  const program = accepted.checked;
  const config = getModelConfig(options);
  const compiledConfig = getModelConfig({ config: accepted.config, version: options.version });
  const isCheckAdded =
    (options.runtimeInvariants ?? []).length > 0 ||
    listChecksBeyond(config, compiledConfig).length > 0;
  const counts = program.exportCounts;
  const uncalled =
    counts === undefined || isCheckAdded
      ? undefined
      : getExportLines({ ...counts, called: counts.called - skippedLines.length }, program.name)
          .uncalled;
  const removedChecks = listChecksBeyond(compiledConfig, config);
  const lines =
    uncalled !== undefined
      ? [...program.notes, ...skippedLines, uncalled]
      : getUnmetLaws(program.assuming, metLaws)
          .filter((law) => !removedChecks.includes(law.name))
          .map((law) => law.text);
  if (lines.length === 0) return result;
  return {
    ...result,
    status: "error",
    failure: {
      ...getFailureMessage(new TlaEvaluationError(lines.join("\n")), { isNextState: false }),
      trace: [],
      initialState: undefined,
      exitCode: EXIT_STATUS.specEvaluationFailure,
      callStack: undefined,
    },
  };
};

const getShare = (partial: PartialSearch, offset: number, shareCount: number): LevelStart => {
  const frontier: Value[][] = [];
  const nextFrontier: Value[][] = [];
  for (let index = partial.start + offset; index < partial.end; index += shareCount) {
    frontier.push(partial.states[index]);
  }
  for (let index = partial.end + offset; index < partial.states.length; index += shareCount) {
    nextFrontier.push(partial.states[index]);
  }
  return { frontier, nextFrontier, handled: 0, added: 0, isInserted: false };
};

const startWorkers = (
  config: ModelConfig,
  options: CheckOptions & Pick<CliSettings, "natives">,
  sources: Pick<StartMessage, "runtimeInvariants" | "modules" | "classes">,
  partial: PartialSearch,
  createEncoder: typeof createStateEncoder,
  clock: Clock,
  report: Attempt["onProgress"],
  fallBack: (createdString?: string) => CheckResult | Promise<CheckResult>,
): StartedWorkers | undefined => {
  const workerCount = options.workers ?? 1;
  const ownIndex = workerCount - 1;
  const search = partial.search;
  const environment = partial.environment;
  const encodeStates = (states: Value[][]) => {
    const encoder = createEncoder();
    return states.every((state) => encoder.encode(state)) ? encoder.finish() : undefined;
  };
  const encodeStart = (start: LevelStart) => {
    const frontier = encodeStates(start.frontier);
    const nextFrontier = encodeStates(start.nextFrontier);
    return frontier && nextFrontier && { ...start, frontier, nextFrontier };
  };
  const ownStart = getShare(partial, 0, workerCount);
  const encodedStarts: EncodedStart[] = [];
  for (let index = 0; index < ownIndex; index++) {
    const encoded = encodeStart(getShare(partial, index + 1, workerCount));
    if (encoded === undefined) return undefined;
    encodedStarts.push(encoded);
  }
  let sharedFingerprints = createSharedFingerprints(partial.states.length);
  const tlcFingerprints: BigInt64Array[] = [];
  const statistics: LevelStatistics = {
    generatedStates: partial.generatedStates,
    distinctStates: partial.states.length,
    queuedStates: partial.states.length - partial.start,
    depth: partial.depth,
    initialStates: partial.initialStates,
    outDegrees: [...partial.outDegrees],
  };
  let nextStates = partial.states.length - partial.end;
  const createSuccess = (): CheckResult => ({
    status: "success",
    violation: undefined,
    failure: undefined,
    ...statistics,
    fingerprintDistance: getFingerprintDistance(
      statistics.distinctStates,
      statistics.generatedStates,
      (visit) => {
        const fingerprints = new BigInt64Array(statistics.distinctStates);
        tlcFingerprints.reduce((offset, level) => {
          fingerprints.set(level, offset);
          return offset + level.length;
        }, 0);
        visit(fingerprints);
      },
    ),
  });
  const requests = new Int32Array(new SharedArrayBuffer(workerCount * WORKER_INT_STRIDE * 4));
  const remaining = new Int32Array(new SharedArrayBuffer(workerCount * WORKER_INT_STRIDE * 4));
  const counts = new BigInt64Array(new SharedArrayBuffer(workerCount * WORKER_COUNT_STRIDE * 8));
  const ports = Array.from({ length: workerCount }, () =>
    Array.from<MessagePort | undefined>({ length: workerCount }),
  );
  const getShared = (index: number): SharedSearch => ({
    index,
    ports: ports[index],
    fingerprints: getSharedFingerprintBuffers(sharedFingerprints),
    requests,
    remaining,
    counts,
  });
  const workers: WorkerHandle[] = [];
  const levels: LevelMessage[] = [];
  let ownLevels: ReturnType<typeof searchLevels> | undefined;
  let progressTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingCount = 0;
  let resolvePending: (abort?: AbortMessage) => void = () => {};
  let rejectPending: ((error: unknown) => void) | undefined;
  const waitForReports = () =>
    new Promise<AbortMessage | undefined>((resolve, reject) => {
      pendingCount = workerCount - levels.length;
      resolvePending = resolve;
      rejectPending = reject;
    });
  const addLevel = (level: LevelMessage) => {
    statistics.generatedStates += level.generated;
    statistics.distinctStates += level.added;
    for (let degree = 0; degree < level.outDegrees.length; degree++) {
      statistics.outDegrees[degree] += level.outDegrees[degree];
    }
    tlcFingerprints.push(level.fingerprints);
    nextStates += level.added;
  };
  const clearCounts = (index: number) => {
    const offset = index * WORKER_COUNT_STRIDE;
    for (let count = 0; count < 4; count++) Atomics.store(counts, offset + count, 0n);
  };
  const onMessage = (message: LevelReport): void => {
    if (message.type === "abort") return resolvePending(message);
    if (message.type === "hand-back") {
      addLevel(message.level);
      return replaceOwnThread(message.rest);
    }
    if (message.type === "level") levels.push(message);
    if (--pendingCount === 0) resolvePending();
  };
  const spawn = () =>
    workers.push(
      spawnWorker(new URL("./parallel-worker.js", import.meta.url), onMessage, () =>
        onMessage({ type: "abort" }),
      ),
    );
  const sendStart = (index: number, start: EncodedStart) => {
    const message: StartMessage = {
      type: "start",
      source: options.source,
      config,
      ...sources,
      ...start,
      shared: getShared(index),
      seed: options.seed,
      isTool: options.isTool,
      traceSpec: options.traceSpec,
      isWarningEnabled: options.isWarningEnabled,
      version: options.version,
      fingerprintPolynomial: options.fingerprintPolynomial,
      maxSetSize: options.maxSetSize,
      isLazyValueExpanded: options.isLazyValueExpanded,
      hasNatives: options.natives !== undefined,
    };
    Atomics.store(remaining, index * WORKER_INT_STRIDE, start.frontier.count);
    workers[index].postMessage(message, [
      ...ports[index].filter((port) => port !== undefined),
      start.frontier.words.buffer,
      start.nextFrontier.words.buffer,
    ]);
  };
  // Node gives this thread a smaller stack than a worker's CHECK_STACK_MB.
  const replaceOwnThread = (start: LevelStart) => {
    ownLevels = undefined;
    const encoded = encodeStart(start);
    if (encoded === undefined) return onMessage({ type: "abort" });
    clearCounts(ownIndex);
    spawn();
    sendStart(ownIndex, encoded);
  };
  const stop = () => {
    clearTimeout(progressTimer);
    ownLevels?.stop();
    ownLevels = undefined;
    for (const worker of workers) worker.terminate();
    for (const port of ports.flat()) port?.close();
  };
  let progressAt = Infinity;
  const scheduleProgress = (delay: number) => {
    progressAt = clock.now() + delay;
    // HACK: TLC's first progress report can fall before any worker finishes its level.
    progressTimer = setTimeout(reportProgress, delay);
  };
  const reportProgress = () => {
    clearTimeout(progressTimer);
    progressAt = Infinity;
    let generated = 0;
    let added = 0;
    let expanded = 0;
    for (let index = 0; index < counts.length; index += WORKER_COUNT_STRIDE) {
      let sequence = -1n;
      let workerGenerated = 0n;
      let workerAdded = 0n;
      let workerExpanded = 0n;
      while (sequence % 2n !== 0n || Atomics.load(counts, index) !== sequence) {
        sequence = Atomics.load(counts, index);
        workerGenerated = Atomics.load(counts, index + 1);
        workerAdded = Atomics.load(counts, index + 2);
        workerExpanded = Atomics.load(counts, index + 3);
      }
      generated += Number(workerGenerated);
      added += Number(workerAdded);
      expanded += Number(workerExpanded);
    }
    try {
      report({
        kind: "progress",
        statistics: {
          generatedStates: statistics.generatedStates + generated,
          distinctStates: statistics.distinctStates + added,
          // TLC reports progress while each worker expands a state that has left the queue.
          queuedStates: Math.max(statistics.queuedStates + added - expanded - workerCount, 0),
          depth: added + nextStates > 0 ? statistics.depth + 1 : statistics.depth,
          coverage: undefined,
        },
      });
    } catch (error) {
      if (rejectPending === undefined) throw error;
      rejectPending(error);
      return;
    }
    scheduleProgress(PROGRESS_INTERVAL);
  };
  const send = (message: CoordinatorMessage) => {
    const reports = waitForReports();
    for (const worker of workers) worker.postMessage(message);
    ownLevels?.receive(message);
    return reports;
  };
  const finish = async (reports: Promise<AbortMessage | undefined>) => {
    let abort: AbortMessage | undefined;
    try {
      abort = await reports;
      while (!abort) {
        while (!abort && levels.length < workerCount) {
          sharedFingerprints = growSharedFingerprints(sharedFingerprints);
          abort = await send({
            type: "resize",
            fingerprints: getSharedFingerprintBuffers(sharedFingerprints),
          });
        }
        if (abort) break;
        for (const level of levels) addLevel(level);
        levels.length = 0;
        statistics.queuedStates = nextStates;
        nextStates = 0;
        if (statistics.queuedStates === 0) break;
        statistics.depth++;
        for (let index = 0; index < workerCount; index++) {
          Atomics.store(requests, index * WORKER_INT_STRIDE, 0);
          clearCounts(index);
        }
        abort = await send({ type: "level" });
      }
    } finally {
      stop();
    }
    return abort ? fallBack(abort.string) : createSuccess();
  };
  try {
    for (let index = 0; index < ownIndex; index++) spawn();
    for (let index = 0; index < workerCount; index++) {
      for (let peer = index + 1; peer < workerCount; peer++) {
        const channel = new MessageChannel();
        ports[index][peer] = channel.port1;
        ports[peer][index] = channel.port2;
      }
    }
    const fingerprint = new Int32Array(2);
    for (const state of partial.fingerprintStates) {
      writeStateFingerprint(state, fingerprint);
      insertSharedFingerprint(sharedFingerprints, fingerprint[0], fingerprint[1]);
    }
    tlcFingerprints.push(search.getStoredFingerprints(partial.states, partial.fingerprintStates));
    for (const [index, start] of encodedStarts.entries()) sendStart(index, start);
    Atomics.store(remaining, ownIndex * WORKER_INT_STRIDE, ownStart.frontier.length - 1);
    if (options.onProgress) scheduleProgress(partial.progressDelay);
  } catch (error) {
    stop();
    throw error;
  }
  return {
    join: async (step) => {
      const reports = waitForReports();
      ownLevels = (await import("./parallel-levels")).searchLevels({
        search,
        environment,
        isDeadlockChecked: config.checkDeadlock,
        shared: getShared(ownIndex),
        start: ownStart,
        step,
        report: onMessage,
      });
      return finish(reports);
    },
    handOver: () => {
      const reports = waitForReports();
      replaceOwnThread(ownStart);
      return finish(reports);
    },
    stop,
    reportDueProgress: () => {
      if (clock.now() >= progressAt) reportProgress();
    },
  };
};
