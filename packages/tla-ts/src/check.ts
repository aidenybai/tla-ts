import type { Expression, Module } from "./ast";
import { flushPendingFragmentCaches } from "./typescript/spec/module-unit";
import { createClockCover, hasNewTime, hideClockBounds } from "./clock-cover";
import type { ModelConfig } from "./config";
import {
  countCoverageVariables,
  getCoverageEnvironment,
  getCoverageReport,
  runUncounted,
  type Coverage,
  type CoverageReport,
} from "./coverage";
import {
  createStackOverflowError,
  isStackOverflow,
  isVirtualMachineError,
  STACK_OVERFLOW_MESSAGE,
  TlaBoundValueError,
  TlaCounterProofError,
  TlaError,
  TlaEvaluationError,
  TlaHeadedError,
  TlaIllegalStateError,
  TlaIncompleteSuccessorError,
  TlaModuleError,
  TlaOutOfMemoryError,
  TlaSetBoundError,
  TlaStackOverflowError,
  TlaStoreLimitError,
  TlaWithheldValueError,
  UNEXPECTED_EVAL_EXCEPTION,
  UNEXPECTED_EXCEPTION,
  formatRange,
  toProgramError,
} from "./errors";
import {
  createViewTracingEnvironment,
  type Environment,
  evaluate,
  expectBooleanBody,
  findGlobalName,
  getDefinition,
  getStartupValue,
  type TracingEnvironment,
  type FingerprintFailure,
  type State,
  isComplete,
} from "./evaluate";
import { ExportTables } from "./export-tables";
import { getRootKey } from "./root-key";
import { describeRange } from "./describe-expression";
import { isExpressionImpure, type LocalFacts } from "./dependencies";
import { canonicalizeWithWalkLog } from "./js-tla-canonical";
import {
  type Counter,
  COUNTED_CLOCK_STATES,
  COUNTED_ORDER_STATES,
  COUNTED_STATES,
  COUNTED_SUCCESSORS,
  type CounterFault,
  type CounterProof,
  createFullFormEnvironment,
  type CounterSearch,
  type CounterTries,
  findCounter,
  getCounterName,
  isSameNumber,
  MOST_TRIED_COUNTERS,
  proveCounter,
} from "./endless-counter";
import { isEndlessAnytime } from "./endless-clock";
import type { RuntimeInvariant } from "./environment";
import { EXIT_STATUS, setExitCode, withLivenessExitCode } from "./exit-codes";
import {
  fingerprintReplayed,
  formatReplayed,
  getFailureExitCode,
  getReplayFailure,
  getTraceFailure,
  getUncaughtFailure,
  traceFingerprintFailure,
  type FailureOptions,
} from "./check-failure";
import {
  createTraceBuilder,
  NEXT_RECOVERY_FAILURE,
  type Behavior,
  type SearchPosition,
  type TracedStep,
} from "./check-trace";
import {
  createStateTable,
  findFingerprintIndex,
  findLazyFingerprintIndex,
  findStateIndex,
  fingerprintModelState,
  getModelStateHash,
  getStateHash,
  isSameState,
  markSeenState,
  type StateTable,
  writeStateFingerprint,
} from "./fingerprints";
import { getInstanceFrame } from "./instances";
import type { JavaOverride } from "./java-overrides";
import {
  createLivenessChecker,
  createReplayedSuccessorSet,
  isSkippedComparison,
  type Lasso,
  type LivenessChecker,
  type LiveSuccessor,
  type PeriodicGraph,
} from "./liveness-checker";
import {
  addActionCoverage,
  createCheckEnvironment,
  createMissingOperatorError,
  createIdentifier,
  createOutputCapture,
  createSearch,
  createTraceSpecWriter,
  getContext,
  getIncompleteSuccessorMessage,
  getModelConfig,
  getTraceState,
  findAssumptionViolation,
  reportInitialStatesProgress,
  reportStartup,
  STOP_WALK,
  walkCoveredSuccessors,
  withNextStateExitCode,
  type CliSettings,
  type CoveredAction,
  type Search,
} from "./search";
import {
  getActionLabel,
  getActionSignature,
  getSpecDescription,
  getStepName,
  getSpecificationValue,
  toActionValue,
  type SpecAction,
  type SpecDescription,
} from "./spec-description";
import {
  createGraphWriter,
  createLivenessDump,
  createStateWriter,
  type GraphState,
  type LivenessDump,
  type StateDump,
  type StateGraph,
  type StateWriter,
} from "./state-graph";
import {
  createIncompleteSuccessorError,
  findGeneratedMatch,
  findIncompleteSuccessor,
  findMatchingSuccessor,
  forEachInitialState,
  forEachSuccessor,
  getInitialStates,
  type Successor,
} from "./successors";
import {
  getFailureMessage,
  getWrappedException,
  isEvalException,
  MESSAGE_CODE,
  TOO_MANY_INIT_MESSAGE,
  withUnexpectedException,
  type FailureMessage,
} from "./tlc/messages";
import { createTautologyError } from "./liveness";
import {
  getReplayedSuccessors,
  isLiteralAction,
  replayInitialStates,
  walkSuccessors,
} from "./tlc/replay";
import { getFingerprintDistance, OUT_DEGREE_BUCKETS } from "./tlc/summary";
import { formatTraceSpecState } from "./tlc/trace-spec";
import {
  createActionRecord,
  createCounterExample,
  type CounterExampleLoop,
} from "./tlc/tlcext-operators";
import type { TlcVersion } from "./tlc/version";
import type { PreparedModule } from "./tlc/order";
import { expandAhead } from "./state-expansion";
import type { ExpandHere, SuccessorLaunch, SuccessorWorkers } from "./successor-workers";
import type { ObservedStep, TraceMismatch } from "./trace-validation";
import type { FinishedStep } from "./parallel-levels";
import type { PlainRecord } from "./plain-module";
import { INTERRUPTED_ITERATIONS } from "./runtime";
import type { WorkerProgram } from "./typescript/spec/worker-program";
import type { TypedResult } from "./typed-tier";

type TypedTierModule = typeof import("./typed-tier");
import {
  createCanonicalizer,
  DEFAULT_SET_BOUND,
  formatInitialState,
  formatValue,
  forgetConversions,
  getLazySets,
  getRankedCount,
  getUnorderedString,
  isEqualLikeTlc,
  isSameValue,
  KeptValues,
  type LazySet,
  thawStringOrder,
  truncateStringOrder,
  type Value,
} from "./values";
import { getCheckerConfigStrings } from "./tlc/tlc-operators";

const SHOULD_USE_STARTUP_CACHE = true;
const SHOULD_DEFER_SAVE = true;
const IS_SUCCESSOR_WRITTEN = true;
const IS_NOT_EXPANDED = false;
const IS_EXPANDED = true;

export interface CheckOptions {
  source: string | Module;
  config: string | ModelConfig;
  loadModule?: (name: string) => string | undefined;
  /** Modules a compiler already read, such as the JavaScript module of a spec compiled from TypeScript. */
  preparedModules?: readonly PreparedModule[];
  loadClass?: (name: string) => Uint8Array | undefined;
  onPrint?: (text: string) => void;
  onPause?: () => void;
  readFile?: (path: string) => Uint8Array | undefined;
  writeFile?: (path: string, content: string | Uint8Array) => void;
  /** Adds text to the end of a file, which CommunityModules' CSVWrite and CSVWriteRecord do for each row. */
  appendFile?: (path: string, content: string) => void;
  makeDirectory?: (path: string) => void;
  seed?: bigint;
  workers?: number;
  /** TLC's -lncheck: "final" checks liveness only on the complete graph, "off" never looks for a cycle. */
  livenessCheck?: "default" | "final" | "off";
  /** TLC's -fp: the index of the polynomial in TLC's FP64.Polys that fingerprints states. */
  fingerprintPolynomial?: number;
  /** False for TLC's -terse, which prints a lazy value, such as SUBSET S, without enumerating it. */
  isLazyValueExpanded?: boolean;
  /** TLC's -view: prints each state as the value of the configuration's VIEW. */
  isViewPrinted?: boolean;
  /** TLC's -difftrace: compares each state of a trace with the one before it, as TLC does to print only what changed. */
  isDiffTrace?: boolean;
  /** TLC's -maxSetSize: the most elements TLC enumerates into a set, or states into a list of them. */
  maxSetSize?: number;
  /** The states that real code recorded, which the check follows instead of searching. A step constrains only the variables it holds. */
  trace?: readonly ObservedStep[];
  /** TLC's -dump: writes the reachable states, or with `dot` the state graph, through writeFile, which gets a long one as bytes. */
  dump?: StateDump;
  /** Receives the state graph, which the check of a service's calls reads after the search. */
  stateGraph?: StateGraph;
  /** TLC's -tool, which changes the messages of TLC's errors. */
  isTool?: boolean;
  /** TLC's -continue: reports each violation through onProgress and goes on. */
  isContinued?: boolean;
  /** Skips fingerprintDistance, which takes fingerprinting every state again after the search. */
  isFingerprintDistanceSkipped?: boolean;
  moduleOperators?: ModuleOperator[];
  /** TLC's trace exploration spec, and the binary trace TLC records for it unless -noTEBin. */
  traceSpec?: TraceSpecOptions;
  /** Whether the caller printed SANY's report, its warnings included, before the check. */
  isSanyReported?: boolean;
  /** Names the steps of a trace as the search took them, for a spec whose next steps depend on how far the search is. */
  isTakenStepTraced?: boolean;
  /** False for TLC's -nowarning, which changes how TLC computes some successors. */
  isWarningEnabled?: boolean;
  /** TLC's -coverage, in minutes. */
  coverage?: number;
  /** The most values a check stores before it stops with TlaStoreLimitError. */
  maxStoredValues?: number;
  /** The most objects and environments a program's heap holds before its check stops with TlaHeapBudgetError. */
  maxHeapObjects?: number;
  version?: TlcVersion;
  onProgress?: (progress: CheckProgress) => void;
  /** Recompiles a program's spec with the eval and Function strings and the host's Intl answers that its check learned. */
  learnKeys?: (keys: readonly (Value | undefined)[]) => LearnedSpec | Promise<LearnedSpec>;
  /** The host's answer, as TLA+, to a key of HostLearn that the spec's tables leave out. */
  answerHost?: (key: Value) => string | undefined;
  /** The view that hides only the order in which node:zlib's work finished, where the compiler added one. */
  orderView?: string;
}

export interface LearnedSpec {
  source: string | Module;
  config: string | ModelConfig;
  loadModule?: (name: string) => string | undefined;
  preparedModules?: readonly PreparedModule[];
  getWorkerProgram?: () => WorkerProgram;
  learnKeys?: (keys: readonly (Value | undefined)[]) => LearnedSpec | Promise<LearnedSpec>;
  answerHost?: (key: Value) => string | undefined;
  orderView?: string;
}

export interface TraceSpecOptions {
  module: string;
  traceFile?: string;
}

export interface ModuleOperator {
  kind: "postcondition" | "constraint" | "view";
  module: string;
  operator: string;
  constants?: Record<string, string>;
}

export interface InitialStatesProgress {
  kind: "initial-states-progress";
  count: number;
}

export interface InitialStateViolation {
  kind: "initial-state-violation";
  status: "invariant-violation" | "liveness-violation";
  name: string;
  state: Record<string, Value>;
  text: string;
}

interface EvaluationWarning {
  kind: "warning";
  code: number;
  text: string;
}

interface UncaughtException extends FailureMessage {
  kind: "exception";
}

interface ViolationProgress {
  kind: "violation";
  status: CheckStatus;
  violation: Violation;
}

/** A number that goes on for ever, which a proof found that nothing reads. */
export interface EndlessCounter {
  kind: "endless-counter";
  name: string;
  isCountingUp: boolean;
}

interface FailureProgress {
  kind: "failure";
  failure: EvaluationFailure;
}

export type OutputLine =
  | string
  | InitialStatesProgress
  | InitialStateViolation
  | EvaluationWarning
  | UncaughtException
  | ViolationProgress;

export type CheckProgress =
  | { kind: "parsed" }
  | { kind: "constant-level-invariant"; name: string }
  | { kind: "state-level-property"; name: string }
  | { kind: "liveness-initializing"; isSymmetric: boolean; isConstrained: boolean }
  | { kind: "liveness-prepared"; branches: number }
  | { kind: "initial-states-started" }
  | InitialStatesProgress
  | { kind: "initial-states-computed"; initialStates: InitialStates }
  | { kind: "progress"; statistics: SearchStatistics }
  | {
      kind: "liveness-started";
      branches: number;
      /** Whether TLC checks the complete state graph. */
      isComplete: boolean;
      /** How many states the graphs of all branches have together. */
      states: number;
      statistics: SearchStatistics;
    }
  | { kind: "liveness-finished" }
  | { kind: "liveness-skipped"; statistics: SearchStatistics }
  | { kind: "sequential-fallback"; string: string }
  | { kind: "one-worker" }
  | { kind: "states-kept"; name: string }
  | EndlessCounter
  | EvaluationWarning
  | ViolationProgress
  | FailureProgress
  | ({ kind: "java-override" } & JavaOverride);

export interface SearchStatistics extends Pick<
  CheckResult,
  "generatedStates" | "distinctStates" | "queuedStates" | "depth" | "coverage"
> {}

export type CheckStatus =
  | "success"
  | "assumption-violation"
  | "invariant-violation"
  | "property-violation"
  | "liveness-violation"
  | "postcondition-violation"
  | "periodic-violation"
  | "trace-mismatch"
  | "deadlock"
  | "error";

export interface TraceStep {
  action: string | undefined;
  /** TLC's name, parameters and location for the action that took this step. */
  label: string | undefined;
  state: Record<string, Value>;
  /** The state as TLC prints it, under coverage or where formatting it ran a PrintT. */
  text?: string;
  /** What the spec prints before this step as TLC rebuilds the trace, and before it for the first. */
  output?: OutputLine[];
  /** What the ALIAS and VIEW print as TLC evaluates them right before it prints this step. */
  aliasOutput?: OutputLine[];
}

export interface Violation {
  name: string;
  /** A TypeScript export reported a failing call before the check stopped at an assumption. */
  hasReportedThrow?: true;
  /** Every temporal property that a liveness counterexample violates, in the configuration's order. */
  properties?: string[];
  trace: TraceStep[];
  /** What the spec prints after the trace, as TLC finds the lasso's step back or rebuilds the trace. */
  traceOutput?: OutputLine[];
  /** What the postconditions print, which TLC checks after the lasso's step back. */
  postconditionOutput?: OutputLine[];
  loopStart: number | undefined;
  loopLabel?: string;
  message?: string;
  counts?: string;
  unwitnessed?: Postcondition;
  /** A POSTCONDITION that is false or fails, which TLC checks as it prints the counterexample. */
  postcondition?: Postcondition;
  /** What the spec prints after the postconditions, as TLC's worker adds the state to the behavior graph. */
  trailingOutput?: OutputLine[];
  /** What TLC warns about after a counterexample, with its code. */
  warning?: { code: number; text: string };
  /** How TLC fails to rebuild the violating step after it prints the behavior to its predecessor. */
  traceFailure?: TraceFailure;
}

export interface Postcondition {
  name: string;
  code: number;
  message: string;
  counts?: string;
}

export interface TraceFailure extends FailureMessage {
  /** What the spec prints as TLC rebuilds the step it then fails to print. */
  output: OutputLine[];
}

/** An evaluation that failed during the search, with the behavior up to the state TLC was working on. */
export interface EvaluationFailure {
  code: number;
  message: string;
  toolMessage: string;
  trace: TraceStep[];
  traceOutput?: OutputLine[];
  initialState: Record<string, Value> | undefined;
  exitCode: number;
  /** The expressions TLC was evaluating, outermost first, when its replay finds them. */
  callStack: Expression[] | undefined;
  /** The expressions a failed liveness check was evaluating, which TLC prints before the error. */
  liveCallStack?: Expression[];
  /** The FingerprintException the replay raises, which TLC reports after the trace in place of a call stack there. */
  fingerprint?: FingerprintFailure;
  /** How TLC reports failing again as it prints the trace, since it can't fingerprint the state. */
  traceFailure?: TraceFailure;
  /** A POSTCONDITION that is false or fails after the trace, which TLC checks as it prints one. */
  postcondition?: Postcondition;
  /** What the spec prints after the trace and the postconditions, as TLC adds the state to the behavior graph and replays the error for its call stack. */
  trailingOutput?: OutputLine[];
  /** Where TLC prints the statistics, which otherwise follow the error: "omitted" for an illegal initial state, "first" for a StackOverflowError or an OutOfMemoryError in a final POSTCONDITION. */
  statistics?: "omitted" | "first";
}

export interface InitialStates {
  generated: number;
  distinct: number;
}

export interface CheckResult {
  status: CheckStatus;
  violation: Violation | undefined;
  failure: EvaluationFailure | undefined;
  generatedStates: number;
  distinctStates: number;
  /** Above 0 after a success that a proof about an endless counter ended, which counts only the states before it. */
  queuedStates: number;
  depth: number;
  /** Where the spec stops allowing the `trace` option, with the status "trace-mismatch". */
  mismatch?: TraceMismatch;
  /** Once TLC computed all the initial states without a violation or an error. */
  initialStates: InitialStates | undefined;
  /** How many expanded states found each number of new states, when TLC prints the outdegree. */
  outDegrees: number[] | undefined;
  /** The smallest distance between two fingerprints, when TLC estimates a collision from them. */
  fingerprintDistance: bigint | undefined;
  /** A temporal property TLC finds violated as it adds the state it stopped at to the behavior graph, reported after. */
  additionalViolation?: Violation;
  /** Where TLC's worker fails to add the state to the behavior graph after it reports a violation. */
  liveCallStack?: Expression[];
  /** The outdegrees when TLC's workers stop on a violation that TLC 1.7.4 reports as a success. */
  violationOutDegrees?: number[];
  traceSpec?: string;
  coverage?: CoverageReport;
}

interface ReportedViolation extends Omit<Violation, "loopStart"> {
  loopStart?: number;
}

type FailedLiveState =
  | { kind: "checked"; callStack: Expression[] | undefined; additional?: Violation }
  | { kind: "overflowed" };

interface FailedReplay {
  result: FailureOptions | undefined;
  lines: OutputLine[];
  additional?: Violation;
  isOverflowed: boolean;
}

type LiveStateReport =
  | { kind: "added"; additional: Violation | undefined }
  | { kind: "failed"; callStack: Expression[] | undefined }
  | { kind: "continued"; failure: CheckResult };

interface CounterExampleOptions {
  isConsole: boolean;
}

const withTrailingOutput = <Traced extends Behavior>(behavior: Traced, lines: OutputLine[]) =>
  lines.length === 0 ? behavior : { ...behavior, trailingOutput: lines };

const toUnexpectedError = (error: TlaEvaluationError) =>
  new TlaEvaluationError(
    `${isEvalException(error) ? UNEXPECTED_EVAL_EXCEPTION : UNEXPECTED_EXCEPTION}${error.message}`,
  );

const isEqualState = (left: State, right: State, order: number[]) => {
  try {
    for (const index of order) {
      const value = left[index];
      const other = right[index];
      if (
        value === undefined
          ? other !== undefined
          : other === undefined || !isEqualLikeTlc(value, other)
      ) {
        return false;
      }
    }
    return true;
  } catch (error) {
    if (!isSkippedComparison(error)) throw error;
    return false;
  }
};

const findIncompleteStep = <Action>(
  actions: Action[],
  findSuccessor: (action: Action) => State | undefined,
) => {
  for (const action of actions) {
    const successor = findSuccessor(action);
    if (successor) return { action, successor };
  }
  return undefined;
};

const STOP_REPLAY = new Error("The replay stopped");

export interface Clock {
  now: () => number;
}

export interface PartialSearch {
  search: Search;
  environment: Environment;
  runtimeInvariants: RuntimeInvariant[];
  states: Value[][];
  fingerprintStates: Value[][];
  start: number;
  end: number;
  depth: number;
  generatedStates: number;
  initialStates: InitialStates;
  outDegrees: number[];
  progressDelay: number;
}

/** The workers of a search whose first thread can go on with its step. */
export interface StartedWorkers {
  /** Searches the rest on this thread too, once it has finished `step`, the first step of its share. */
  join: (step: FinishedStep | undefined) => Promise<CheckResult>;
  /** Searches the rest on the workers, which also get this thread's share. */
  handOver: () => Promise<CheckResult>;
  stop: () => void;
  reportDueProgress: () => void;
}

type StartWorkers = (partial: PartialSearch) => StartedWorkers | undefined;

interface SequentialCheck {
  checkInParallel?: (search: Search, description: SpecDescription) => StartWorkers | undefined;
  isTypedTierSkipped?: boolean;
}

export const checkSequentially = (
  options: CheckOptions,
  startedAt: number,
  clock: Clock,
  sequential: SequentialCheck = {},
): CheckResult | Promise<CheckResult> => {
  const run = (typedTier: TypedTierModule | undefined) => {
    const dumpWriter =
      options.dump && createStateWriter(options.dump, options.writeFile, options.version);
    const stateWriter = options.stateGraph
      ? createGraphWriter(options.stateGraph, dumpWriter)
      : dumpWriter;
    const livenessDump = options.dump?.dot
      ? createLivenessDump(options.dump, options.writeFile, options.version)
      : undefined;
    const launched: LaunchedWorkers = {};
    try {
      return searchStates(
        options,
        launched,
        stateWriter,
        livenessDump,
        sequential,
        startedAt,
        clock,
        typedTier,
      );
    } catch (error) {
      const runtimeModules = new Set(options.preparedModules?.map((prepared) => prepared.name));
      throw isStackOverflow(error)
        ? createStackOverflowError()
        : toProgramError(error, runtimeModules);
    } finally {
      // Deviation from TLC: it returns without closing the writers after a failed assumption or initial state, which loses what they buffered.
      livenessDump?.close();
      stateWriter?.close();
      launched.workers?.stop();
      flushPendingFragmentCaches();
    }
  };
  if (
    options.preparedModules === undefined &&
    (options.maxSetSize === undefined || options.maxSetSize > DEFAULT_SET_BOUND) &&
    !sequential.isTypedTierSkipped
  ) {
    return import("./typed-tier").then(run);
  }
  return run(undefined);
};

export const PERIODIC_START = 3000;
const LONG_SEARCH_STATES = 50_000;
const COUNTER_TRIES = 100;
const LEAST_WAITING_IN_PROOF = 2;
const LOWERED_HEAP: Expression = {
  kind: "Apply",
  operator: "ModelState@ProgramCode",
  args: [createIdentifier("model")],
  location: { line: 0, column: 0 },
};
export const PROGRESS_INTERVAL = 60_000;
const LIVENESS_GROWTH = 0.1;
const MINIMUM_INTERPRETED_STATES = 1000;
const MINIMUM_REMAINING_STATES = 2000;
const LIVENESS_RATIO = 0.2;

interface PeriodicWork {
  at: number;
  checkedCounts: number[];
  runtimeRatio: number;
  coverageCount: number;
}

interface LaunchedWorkers {
  workers?: SuccessorLaunch;
}

interface TypedStep {
  successor: Successor;
  action: SpecAction | undefined;
}

const hasGivenView = (options: CheckOptions, config: ModelConfig, search: Search) =>
  search.isViewed && (options.orderView === undefined || config.view !== options.orderView);

const getStateKeeper = (options: CheckOptions, config: ModelConfig, search: Search) => {
  if (options.coverage !== undefined) return "-coverage";
  if (options.isContinued === true) return "-continue";
  if (config.checkDeadlock) return "-checkDeadlock";
  if (config.properties.length > 0) return `the property ${config.properties[0]}`;
  if (config.actionConstraints.length > 0) return `the constraint ${config.actionConstraints[0]}`;
  if (search.isSymmetric || hasGivenView(options, config, search))
    return "TLA.view or TLA.symmetric";
  if (options.dump !== undefined) return "-dump";
  return options.stateGraph === undefined ? undefined : "the invariant Linearizable";
};

const searchStates = (
  options: CheckOptions & CliSettings,
  launched: LaunchedWorkers,
  stateWriter: StateWriter | undefined,
  livenessDump: LivenessDump | undefined,
  sequential: SequentialCheck,
  startedAt: number,
  clock: Clock,
  typedTier: TypedTierModule | undefined,
): CheckResult | Promise<CheckResult> => {
  const loadedFrom = options.shouldDeferWorkers ? clock.now() : undefined;
  const config = getModelConfig(options);
  const output = createOutputCapture(options.onPrint ?? console.log);
  const captureOutput = output.captureOutput;
  const printOutput = (lines: OutputLine[]) => {
    for (const line of lines) {
      if (typeof line === "string") output.print(line);
      else if (line.kind === "warning") runtime.warn(line.code, line.text);
    }
  };
  const loadedModules = new Map<string, string | undefined>();
  const loadedClasses = new Map<string, Uint8Array | undefined>();
  const getWorkerProgram = options.getWorkerProgram;
  const laidOut = options.preparedModules?.find(
    (prepared) => prepared.layout !== undefined,
  )?.module;
  let recordPlain: (() => PlainRecord) | undefined;
  let localFacts: LocalFacts | undefined;
  const created = createCheckEnvironment(
    config,
    getWorkerProgram === undefined
      ? { ...options, isStringOrderFrozen: sequential.checkInParallel !== undefined }
      : {
          ...options,
          loadModule: (name) => {
            const text = options.loadModule?.(name);
            loadedModules.set(name, text);
            return text;
          },
          loadClass: (name) => {
            const bytes = options.loadClass?.(name);
            loadedClasses.set(name, bytes);
            return bytes;
          },
          onPlainModule: options.isSanyAccepted
            ? undefined
            : (module, record) => {
                if (module === laidOut) recordPlain = record;
              },
          onLocalFacts: options.isSanyAccepted
            ? undefined
            : (local) => {
                localFacts = local;
              },
        },
    output.print,
  );
  const source = options.source;
  const launcher = options.successorWorkers;
  const launchWorkers =
    getWorkerProgram !== undefined &&
    launcher !== undefined &&
    typeof source === "string" &&
    options.maxStoredValues === undefined &&
    options.coverage === undefined &&
    options.dump === undefined &&
    options.stateGraph === undefined &&
    !options.isContinued
      ? () =>
          launcher.launch(
            {
              source,
              program: { ...getWorkerProgram(), localFacts },
              config,
              settings: {
                seed: options.seed,
                fingerprintPolynomial: options.fingerprintPolynomial,
                isLazyValueExpanded: options.isLazyValueExpanded,
                isViewPrinted: options.isViewPrinted,
                maxSetSize: options.maxSetSize,
                maxHeapObjects: options.maxHeapObjects,
                isTool: options.isTool,
                traceSpec: options.traceSpec,
                isSanyReported: options.isSanyReported,
                isSanyAccepted: options.isSanyAccepted,
                isWarningEnabled: options.isWarningEnabled,
                version: options.version,
                moduleOperators: options.moduleOperators,
                runtimeInvariants: options.runtimeInvariants,
                hasUserFile: options.hasUserFile,
                errorCodes: options.errorCodes,
              },
              modules: [...loadedModules],
              classes: [...loadedClasses],
            },
            options.workers ?? 1,
            recordPlain,
          )
      : undefined;
  const specification = created.specification;
  specification.environment.runtime.pause = options.onPause ?? (() => {});
  let iterationsLeft = INTERRUPTED_ITERATIONS;
  let interruptStep = () => {
    iterationsLeft = INTERRUPTED_ITERATIONS;
  };
  if (sequential.checkInParallel !== undefined) {
    specification.environment.runtime.countIterations = (count) => {
      iterationsLeft -= count;
      if (iterationsLeft <= 0) interruptStep();
    };
  }
  const startupCache = reportStartup(
    specification,
    config,
    options.onProgress,
    typedTier !== undefined && options.coverage === undefined
      ? (filter) => typedTier.enumerateTypedFilter(specification.environment, filter)
      : undefined,
    SHOULD_USE_STARTUP_CACHE,
    SHOULD_DEFER_SAVE,
  );
  output.captureMessages(specification.environment.runtime, options.errorCodes);
  const environment = getCoverageEnvironment(specification.environment, options.coverage);
  const coverage = environment.coverage;
  const runtime = environment.runtime;
  const is174 = runtime.version === "1.7.4";
  let description: SpecDescription | undefined;
  const getDescription = () =>
    (description ??= getSpecDescription(
      config,
      environment,
      specification.instanceActions,
      getCheckerConfigStrings(runtime.seed),
    ));
  runtime.getSpecification = () => getSpecificationValue(getDescription(), config, environment);
  let computedInitialStates: InitialStates | undefined;
  const getTraceSpec = createTraceSpecWriter(
    options.traceSpec,
    specification.rootName,
    config,
    environment,
  );
  const getCoverage = () =>
    coverage?.relations.some((relation) => relation.kind === "next")
      ? getCoverageReport(coverage, environment, search.getTlcOrder())
      : undefined;
  // Deviation from TLC: under -continue, its recorder appends every trace it prints to one trace spec, which is no behavior of the spec, so tla-ts writes the last trace's.
  let continuedTrace: TraceStep[] = [];
  const createResult = (
    status: CheckStatus,
    violation?: ReportedViolation,
    failure?: EvaluationFailure,
  ): CheckResult => {
    const trace = violation?.trace ?? failure?.trace ?? [];
    const traceSpec = getTraceSpec?.(
      (trace.length > 0 ? trace : continuedTrace).map((step) =>
        formatTraceSpecState(getStepState(step)),
      ),
      status === "property-violation" ? undefined : violation?.loopStart,
    );
    return {
      status,
      violation: violation && { ...violation, loopStart: violation.loopStart },
      failure,
      generatedStates: runtime.generatedStates,
      distinctStates: runtime.distinctStates,
      queuedStates: runtime.queueSize,
      depth: runtime.generatedStates === 0 ? 0 : Math.max(runtime.diameter, 1),
      initialStates: computedInitialStates,
      outDegrees: undefined,
      fingerprintDistance: undefined,
      coverage: getCoverage(),
      ...(traceSpec !== undefined && { traceSpec }),
    };
  };
  const outDegrees = Array.from({ length: OUT_DEGREE_BUCKETS }, () => 0);
  let newStateCount = 0;
  const getOutDegreeBucket = () => Math.min(newStateCount, OUT_DEGREE_BUCKETS - 1);
  const getPartialOutDegrees = () =>
    outDegrees.map((count, degree) => (degree === getOutDegreeBucket() ? count + 1 : count));
  const getFailureOutDegrees = () => (is174 ? [...outDegrees] : getPartialOutDegrees());
  // Deviation from TLC: LiveWorker#printTrace rebuilds the lasso without ids, so Trace in Liveness#findViolatedProperties starts from the thread's current state and fails after stuttering or past depth 2.
  const getViolatedProperties = (checker: LivenessChecker, path: Value[][], cycleStart: number) => {
    const searchLevel = runtime.getLevel;
    const searchBehavior = runtime.getBehavior;
    runtime.getLevel = (state) => path.findIndex((step) => step === state) + 1;
    runtime.getBehavior = (state) => path.slice(0, path.indexOf(state) + 1);
    try {
      return captureOutput(() =>
        checker.getViolatedProperties(path, cycleStart, (error) => {
          const failure = getUncaughtFailure(error);
          output.getCapturedLines()?.push({
            kind: "exception",
            code: failure.code,
            message: failure.message,
            toolMessage: failure.toolMessage,
          });
        }),
      );
    } finally {
      runtime.getLevel = searchLevel;
      runtime.getBehavior = searchBehavior;
    }
  };
  const withOutDegrees = (result: CheckResult, degrees = [...outDegrees]): CheckResult => ({
    ...result,
    violationOutDegrees: degrees,
  });
  const createSuccess = (): CheckResult => ({
    ...createResult("success"),
    outDegrees: [...outDegrees],
    fingerprintDistance: options.isFingerprintDistanceSkipped
      ? undefined
      : getFingerprintDistance(runtime.distinctStates, runtime.generatedStates, (visit) =>
          visit(
            search.getStoredFingerprints(
              exploredStates.length === 0 ? states : states.concat(exploredStates),
              exploredStates.length === 0
                ? fingerprintStates
                : fingerprintStates.concat(exploredFingerprintStates),
            ),
          ),
        ),
  });

  const search = createSearch(
    config,
    environment,
    created,
    options.onProgress,
    specification.moduleOperators,
    specification.linkTraceOperator,
  );
  const loadTime =
    loadedFrom === undefined || sequential.checkInParallel === undefined
      ? undefined
      : clock.now() - loadedFrom;
  const findViolatedAssumption = () =>
    findAssumptionViolation(
      specification.assumptions,
      environment,
      (expression) =>
        typedTier !== undefined && typedTier.holdsTypedAssumption(environment, expression),
    );
  const hasPostconditions =
    config.postconditions.length > 0 ||
    config.possible.length > 0 ||
    (options.moduleOperators ?? []).some((operator) => operator.kind === "postcondition") ||
    options.traceSpec?.traceFile !== undefined;
  const isTypedSearchable = config.possible.length === 0;
  const tracedSteps = new WeakMap<TraceStep, TracedStep>();
  const getStepState = (step: TraceStep) => tracedSteps.get(step)?.state ?? step.state;
  // TLC's Worker#doPostCondition and LiveCheck bind CounterExample to the alias of each state, while its initial states and lassos keep the states.
  const getStepAlias = (step: TraceStep) => tracedSteps.get(step)?.alias ?? step.state;
  const getStepAction = (step: TraceStep) => {
    const action = tracedSteps.get(step)?.action;
    return action ? toActionValue(action) : createActionRecord(step.action);
  };
  const checkTracePostconditions = (
    trace: TraceStep[],
    loop: CounterExampleLoop | undefined,
    getState: (step: TraceStep) => Record<string, Value>,
    isConsole = true,
  ) => {
    if (hasPostconditions) {
      runtime.counterExample = createCounterExample(
        runtime,
        trace.map(getState),
        trace.slice(1).map(getStepAction),
        loop,
        isConsole,
      );
    }
    const unwitnessed = search.findUnwitnessedPossible();
    const checked = unwitnessed
      ? { result: undefined, lines: [] }
      : captureOutput(() => search.findPostconditionViolation(true));
    return { unwitnessed, postcondition: checked.result, lines: checked.lines };
  };
  const reportViolation = (
    status: CheckStatus,
    violation: ReportedViolation,
    getState = getStepAlias,
    getLoopAction?: () => Value,
  ) => {
    const start = violation.loopStart;
    const checked = checkTracePostconditions(
      violation.trace,
      start === undefined || !getLoopAction ? undefined : { start, action: getLoopAction() },
      getState,
    );
    return createResult(status, {
      ...violation,
      ...(checked.lines.length > 0 && { postconditionOutput: checked.lines }),
      ...(checked.unwitnessed && { unwitnessed: checked.unwitnessed }),
      ...(checked.postcondition && { postcondition: checked.postcondition }),
    });
  };
  const violatingStates = options.isContinued ? new WeakSet<Value[]>() : undefined;
  // Deviation from TLC: -continue ends with the status of the first violation, not a success.
  let continuedStatus: CheckStatus | undefined;
  const reportContinuedViolation = (
    status: CheckStatus,
    violation: Omit<Violation, "loopStart">,
  ) => {
    continuedStatus ??= status;
    continuedTrace = violation.trace;
    options.onProgress?.({
      kind: "violation",
      status,
      violation: { ...violation, loopStart: undefined },
    });
  };
  const spec = search.spec;
  const getFingerprintState = search.getFingerprintState;
  const fingerprintOrder = search.getFingerprintOrder();
  // Tool's constructor splits the next-state relation into actions before TLC checks anything.
  const nextActions = getDescription().actions;
  const covered = coverage && addActionCoverage(coverage, environment, getDescription());
  const coverageInits = covered?.inits ?? [];
  const coverageActions = covered?.actions ?? [];
  // TLC's Tool#getState finds the search's incomplete successor with TLCStateMut#equals, which normalizes the sets it compares.
  const isSameIncomplete = (incomplete: State, next: State) =>
    isEqualState(incomplete, next, search.getTlcOrder());
  const findCoveredIncompleteSuccessor = (
    action: CoveredAction,
    state: Value[],
    incomplete: State,
  ) => {
    const generated: State[] = [];
    walkSuccessors(
      action,
      action.node,
      state,
      environment,
      (next) => generated.push(next),
      (partial) => {
        generated.push([...partial]);
        return true;
      },
    );
    if (coverage) coverage.primary[action.node] += generated.length;
    return generated.find((next) => isSameIncomplete(incomplete, next));
  };
  const findCoveredSuccessor = (
    activeCoverage: Coverage,
    action: CoveredAction,
    state: Value[],
    isMatch: (successor: Successor) => boolean,
  ) => {
    const generated: (Successor | TlaIncompleteSuccessorError)[] = [];
    walkSuccessors(
      action,
      action.node,
      state,
      environment,
      (successor) => generated.push({ state: successor, action: action.name }),
      (partial) => {
        generated.push(createIncompleteSuccessorError([...partial], action.name, environment));
        return true;
      },
    );
    // TLC's Tool#getNextStates counts an action's successors only once it has generated them all.
    activeCoverage.primary[action.node] += generated.length;
    return findGeneratedMatch(generated, isMatch);
  };
  // TLC generates the successors of each action again, which its coverage counts.
  const findSuccessorAction = (state: Value[], isMatch: (successor: Successor) => boolean) =>
    coverage
      ? coverageActions.find(
          (item) => findCoveredSuccessor(coverage, item, state, isMatch) !== undefined,
        )
      : nextActions.find(
          (item) =>
            findMatchingSuccessor(item.expression, state, environment, isMatch, item.scope) !==
            undefined,
        );
  // TLC's Tool#getState rebuilds a trace's states with each action's cost model, which their values keep.
  const findRebuiltSuccessor = (state: Value[], isMatch: (successor: Successor) => boolean) => {
    if (coverage) {
      return runUncounted(coverage, () => {
        for (const action of coverageActions) {
          const successor = findCoveredSuccessor(coverage, action, state, isMatch);
          if (successor) return successor;
        }
        return undefined;
      });
    }
    for (const action of nextActions) {
      const successor = findMatchingSuccessor(
        action.expression,
        state,
        environment,
        isMatch,
        action.scope,
      );
      if (successor) return { ...successor, action: successor.action ?? action.name };
    }
    return undefined;
  };
  runtime.getSuccessorAction = (state, next) =>
    findSuccessorAction(state, (successor) =>
      successor.state.every((value, index) => isSameValue(value, next[index])),
    );
  const replayCoveredInitialStates = (onState: (state: Value[]) => void) =>
    replayInitialStates(coverageInits, environment, onState, (partial) => {
      throw setExitCode(new TlaIllegalStateError([...partial]), EXIT_STATUS.error);
    });
  const createReplayedStates = (tracing: TracingEnvironment) => {
    const replayed = unstoredFingerprint ? [unstoredFingerprint] : [];
    const callStack = tracing.callStack;
    const viewTracing = createViewTracingEnvironment(tracing);
    const getViewTracedState = (state: Value[]) => search.getViewState(state, viewTracing);
    const viewOrder = search.isViewed ? [0] : search.getTlcOrder();
    const getReplayedViewState = (state: Value[]) => {
      try {
        return getViewTracedState(state);
      } catch (error) {
        const fingerprint = viewTracing.callStack.fingerprint;
        if (fingerprint) {
          callStack.expressions.length = 0;
          callStack.isFrozen = true;
          callStack.fingerprint = fingerprint;
        }
        if (!viewTracing.callStack.isFrozen && error instanceof TlaEvaluationError) {
          throw traceFingerprintFailure(error, getViewTracedState, state, callStack, coverage);
        }
        throw error;
      }
    };
    return (state: Value[]) => {
      const viewState = getReplayedViewState(state);
      fingerprintReplayed(viewState, viewOrder, callStack);
      const fingerprintState = search.toFingerprintState(viewState);
      const hash = getStateHash(fingerprintState);
      const isSeen =
        findStateIndex(seenStates, hash, fingerprintState) !== -1 ||
        isExplored(hash, fingerprintState) ||
        replayed.some((seen) => isSameState(seen, fingerprintState));
      if (isSeen) return { isUnseen: false, fingerprintState };
      replayed.push(fingerprintState);
      runtime.distinctStates++;
      return { isUnseen: true, fingerprintState };
    };
  };
  const replayInit = () => {
    let replayedCount = 0;
    const deferred: unknown[] = [];
    let frozenDepth = 0;
    return getReplayFailure(environment, (tracing) => {
      const addReplayed = createReplayedStates(tracing);
      // TLC's ModelChecker sets numberOfInitialStates to 0 before it replays the initial predicate.
      runtime.generatedStates = 0;
      runtime.initialStates = 0;
      replayInitialStates(coverage ? coverageInits : getDescription().inits, tracing, (state) => {
        reportInitialStatesProgress(replayedCount, (progress) =>
          output.getCapturedLines()?.push(progress),
        );
        replayedCount++;
        runtime.generatedStates = replayedCount;
        runtime.initialStates = replayedCount;
        current.candidate = state;
        current.candidateLevel = 1;
        if (deferred.length > 0) return;
        try {
          const addFingerprint = () => {
            if (!addReplayed(state).isUnseen) return true;
            stateWriter?.writeInitialState(search.getGraphState(state, 1));
            runtime.queueSize++;
            liveness?.addInitialState(runtime.distinctStates - 1, state, tracing);
            return true;
          };
          search.checkReplayedInitialState(state, tracing, addFingerprint, (violation) => {
            const traced = traces.toTrace([{ action: undefined, state }], [], {
              aliasEnvironment: tracing,
            }).trace[0];
            const lines = output.getCapturedLines();
            lines?.push(...(traced.aliasOutput ?? []));
            lines?.push({
              kind: "initial-state-violation",
              ...violation,
              state: traced.state,
              text: formatReplayed(traced.state, tracing.callStack),
            });
            if (options.isContinued && violation.status === "invariant-violation") return true;
            throw STOP_REPLAY;
          });
        } catch (error) {
          const isFingerprintFailure =
            error instanceof TlaEvaluationError && tracing.callStack.fingerprint !== undefined;
          if (
            !isFingerprintFailure &&
            !isStackOverflow(error) &&
            !(error instanceof TlaSetBoundError)
          ) {
            throw error;
          }
          deferred.push(error);
          frozenDepth = tracing.callStack.isFrozen ? tracing.callStack.expressions.length : 0;
        }
      });
      if (deferred.length === 0) return;
      // Deviation from TLC: DoInitFunctor keeps enumerating initial states past a FingerprintException, and CallStack#pop stops popping once frozen, so TLC prints the frames of every later test of a set filter.
      tracing.callStack.expressions.length = frozenDepth;
      throw deferred[0];
    });
  };
  // Deviation from TLC: ModelChecker's main-thread replay throws a NullPointerException in TLCExt#getTrace, so TLC blames a constraint that reads Trace.
  // Deviation from TLC: that replay collects each action's successors in a StateVec that -maxSetSize bounds, so TLC prints the frames where the list overflows under the message of the error it replays.
  // TLC replays an error on its main thread, whose generator for random values goes on from the initial states.
  const replayNext = (index: number) =>
    runtime.runWithStartupRandom(() =>
      getReplayFailure(environment, (tracing) => {
        const state = states[index];
        const sourceState = stateWriter && getStoredGraphState(index, state, depths[index]);
        const addReplayed = createReplayedStates(tracing);
        const addLiveSuccessor =
          search.properties.liveness.length > 0
            ? createReplayedSuccessorSet(tracing.callStack, search.getTlcOrder())
            : undefined;
        const actions = coverage ? coverageActions : nextActions;
        if (actions.some(isLiteralAction)) return;
        const callStack = tracing.callStack.expressions;
        for (let actionIndex = 0; actionIndex < actions.length; actionIndex++) {
          const action = actions[actionIndex];
          const checkSuccessors = (successors: Value[][]) => {
            for (let position = 0; position < successors.length; position++) {
              const next = successors[position];
              const addFingerprint = () => {
                const replayed = addReplayed(next);
                if (coverage && replayed.isUnseen)
                  coverage.costs.secondary[coverageActions[actionIndex].node]++;
                if (sourceState) {
                  stateWriter?.writeSuccessor(
                    sourceState,
                    search.getGraphState(next, depths[index] + 1),
                    !replayed.isUnseen,
                    isNamingEdges ? getGraphAction(action) : undefined,
                  );
                }
                addLiveSuccessor?.(next, search.toTlcFingerprint(replayed.fingerprintState));
                return replayed.isUnseen;
              };
              const distinctStates = runtime.distinctStates;
              const isGoingOn = search.checkReplayedSuccessor(
                state,
                next,
                tracing,
                addFingerprint,
                (violation) => {
                  if (!options.isContinued) return false;
                  output.getCapturedLines()?.push({
                    kind: "violation",
                    status: violation.status,
                    violation: {
                      name: violation.name,
                      ...getViolationTrace(
                        index,
                        { state: next, action: action.name },
                        IS_SUCCESSOR_WRITTEN,
                      ),
                      loopStart: undefined,
                    },
                  });
                  return true;
                },
              );
              if (!isGoingOn) throw STOP_REPLAY;
              runtime.queueSize += runtime.distinctStates - distinctStates;
            }
          };
          const replayed = getReplayedSuccessors(action, state, tracing, (successors) => {
            const frames = callStack.splice(0);
            checkSuccessors(successors);
            callStack.push(...frames);
            successors.length = 0;
          });
          checkSuccessors(replayed.successors);
          if (replayed.isIncomplete) throw STOP_REPLAY;
        }
      }),
    );
  const tlcFingerprints: number[] = [];
  const setTlcFingerprint = (index: number, fingerprintState: Value[]) => {
    tlcFingerprints[index] = Number(BigInt.asIntN(32, search.toTlcFingerprint(fingerprintState)));
  };
  if (search.properties.liveness.length > 0) {
    options.onProgress?.({
      kind: "liveness-initializing",
      isSymmetric: config.symmetry !== undefined,
      isConstrained: search.isConstrained,
    });
  }
  const isStepTaken =
    !coverage && !search.isSymmetric && !search.isViewed && !search.isNextReplayed;
  const liveness = withLivenessExitCode(() =>
    withUnexpectedException(() =>
      createLivenessChecker(
        search.properties.liveness,
        spec.temporals,
        environment,
        {
          getFingerprint: (successor) => tlcFingerprints[successor.index],
          getLevel: (index) => depths[index],
          isChargedSame:
            coverage && ((left, right) => isEqualState(left, right, search.getTlcOrder())),
          fingerprintView: search.isViewRepeated ? search.fingerprintView : undefined,
          forEachActionSuccessors: (sourceState, onSuccessors, replay) => {
            const state = sourceState.state;
            const generated: State[] = [];
            const generatedActions: (string | undefined)[] = [];
            const addGenerated = (successor: State, action: string | undefined) => {
              generated.push(successor);
              generatedActions.push(action);
            };
            const visitSuccessor = (successor: Successor) => {
              addGenerated(successor.state, successor.action);
              return false;
            };
            // Deviation from TLC: TableauLiveChecker#addNextState checks the constraints, _Track among them, on the successors it generates again, so _POSSIBLE counts a witness again.
            const isInModel = (successor: State) =>
              replay
                ? search.isInReplayedModel(state, successor, replay)
                : search.satisfiesConstraints(successor, state) &&
                  search.satisfiesActionConstraints(state, successor);
            const actionCount = coverage ? coverageActions.length : nextActions.length;
            for (let position = 0; position < actionCount; position++) {
              generated.length = 0;
              generatedActions.length = 0;
              const livenessSource = current.livenessSource;
              current.livenessSource = sourceState;
              try {
                if (coverage) {
                  // TLC's coverage counts the successors of each action the graph generates again.
                  walkCoveredSuccessors(
                    coverage,
                    coverageActions[position],
                    state,
                    replay ?? environment,
                    (successor) => addGenerated(successor, undefined),
                    addGenerated,
                  );
                } else if (replay) {
                  const action = nextActions[position];
                  walkSuccessors(
                    action,
                    -1,
                    state,
                    replay,
                    (successor) => addGenerated(successor, undefined),
                    (partial) => {
                      addGenerated(partial, action.name);
                      return true;
                    },
                  );
                } else {
                  const action = nextActions[position];
                  forEachSuccessor(
                    action.expression,
                    state,
                    environment,
                    visitSuccessor,
                    action.scope,
                    undefined,
                    undefined,
                    addGenerated,
                  );
                }
                for (let item = 0; item < generated.length; item++) {
                  const successor = generated[item];
                  if (!isComplete(successor)) {
                    if (isInModel(successor)) {
                      throw createIncompleteSuccessorError(
                        successor,
                        generatedActions[item],
                        environment,
                      );
                    }
                    continue;
                  }
                  if (!search.isFingerprintedFirst) canonicalizeState(successor);
                  if (!isInModel(successor)) continue;
                  const fingerprintState = getFingerprintState(successor);
                  if (search.isFingerprintedFirst) canonicalizeState(successor);
                  const hash = getStateHash(fingerprintState);
                  const index = findStateIndex(seenStates, hash, fingerprintState);
                  const liveSuccessor: LiveSuccessor = {
                    index: index === -1 ? getPendingIndex(hash, fingerprintState) : index,
                    state: successor,
                  };
                  current.livenessSource = livenessSource;
                  onSuccessors([liveSuccessor]);
                  current.livenessSource = sourceState;
                }
              } finally {
                current.livenessSource = livenessSource;
              }
            }
          },
          getGraphState: (index, state, level) => getStoredGraphState(index, state, level),
        },
        livenessDump?.createWriter,
        isStepTaken ? nextActions : undefined,
      ),
    ),
  );
  if (liveness?.branches === 0) throw createTautologyError();
  runtime.isStarted = true;
  const isCanonicalizedFirst = search.isSymmetric || liveness !== undefined;
  const isLookupByFingerprint =
    search.isLookupPure &&
    liveness === undefined &&
    stateWriter === undefined &&
    coverage === undefined &&
    !isCanonicalizedFirst;
  const useLazyFingerprintLookup = liveness === undefined && options.natives !== undefined;

  const states: Value[][] = [];
  const storedTlcFingerprints: (bigint | undefined)[] = [];
  const isStoredFingerprintReused = !search.isSymmetric && !search.isViewRepeated;
  const fingerprintStates: Value[][] = [];
  const parents: number[] = [];
  const actions: (string | undefined)[] = [];
  const stepActions: (SpecAction | undefined)[] = [];
  const depths: number[] = [];
  let hasExcludedState = false;
  const seenStates = createStateTable(fingerprintStates);
  const stateKeeper = getStateKeeper(options, config, search);
  let unnotedKeeper = options.natives === undefined ? undefined : stateKeeper;
  // Deviation from TLC: TLC keeps a state whose times a stored state allows too, so the states of a throttle never end.
  let clockCover =
    options.natives !== undefined && stateKeeper === undefined
      ? createClockCover(states)
      : undefined;
  const exploredStates: Value[][] = [];
  const exploredFingerprintStates: Value[][] = [];
  let exploredTable: StateTable | undefined;
  const isExplored = (hash: number, fingerprintState: Value[]) =>
    exploredTable !== undefined && findStateIndex(exploredTable, hash, fingerprintState) !== -1;
  const pendingFingerprintStates: Value[][] = [];
  let pendingStates: StateTable | undefined;
  const getPendingIndex = (hash: number, fingerprintState: Value[]) => {
    pendingStates ??= createStateTable(pendingFingerprintStates);
    const found = findStateIndex(pendingStates, hash, fingerprintState);
    const position = found === -1 ? pendingFingerprintStates.length : found;
    if (found === -1) {
      markSeenState(pendingStates, hash, position);
      pendingFingerprintStates.push(fingerprintState);
      setTlcFingerprint(-2 - position, fingerprintState);
    }
    return -2 - position;
  };
  // TLC's states keep their own values, and coverage charges the cost model each value carries.
  const kept = new KeptValues();
  const shouldDeferCanonicalize =
    !coverage && options.maxStoredValues === undefined && !search.isViewed && !isCanonicalizedFirst;
  const createStateCanonicalizer = () => {
    const canonicalize = createCanonicalizer(search.isViewed, kept);
    return environment.runtimeModules.size === 0
      ? canonicalize
      : (state: Value[]) => canonicalizeWithWalkLog(state, canonicalize);
  };
  let deferredCanonicalizer: ((state: Value[]) => Value[]) | undefined;
  const canonicalizeState = coverage
    ? (state: Value[]) => state
    : shouldDeferCanonicalize
      ? (state: Value[]) => {
          if (states.length < 512) return state;
          if (deferredCanonicalizer === undefined) {
            deferredCanonicalizer = createStateCanonicalizer();
            for (const earlier of states) deferredCanonicalizer(earlier);
          }
          return deferredCanonicalizer(state);
        }
      : createStateCanonicalizer();
  const checkStored = (count: number, distinctStates: number) => {
    if (options.maxStoredValues !== undefined && count > options.maxStoredValues) {
      throw new TlaStoreLimitError(options.maxStoredValues, distinctStates);
    }
  };

  const toRecord = search.toRecord;
  // TLC's TLCGet("level") is 0 in the initial predicate and 1 in an initial state, also as TLC rebuilds one for a trace while it explores another state.
  let rebuiltInitLevel = -1;
  const rebuildInit = <Result>(rebuild: () => Result) => {
    rebuiltInitLevel = 0;
    try {
      return rebuild();
    } finally {
      rebuiltInitLevel = -1;
    }
  };
  const getReplayedInitialStates = () => {
    const initialStates: Value[][] = [];
    replayCoveredInitialStates((state) => {
      initialStates.push(state);
    });
    return initialStates;
  };
  const findRebuiltInitialState = (isMatch: (state: Value[]) => boolean) => {
    const init = spec.init;
    if (init === undefined) return undefined;
    return runUncounted(coverage, () =>
      rebuildInit(() => {
        const initialStates = coverage
          ? getReplayedInitialStates()
          : getInitialStates(init, environment, spec.scope);
        rebuiltInitLevel = 1;
        return initialStates.find(isMatch);
      }),
    );
  };
  const forEachSpecInitialState = (onState: (state: Value[]) => void) => {
    const onRebuiltState = (state: Value[]) => {
      rebuiltInitLevel = 1;
      onState(state);
      rebuiltInitLevel = 0;
    };
    rebuildInit(() => {
      if (coverage) {
        replayCoveredInitialStates(onRebuiltState);
        return;
      }
      if (spec.init === undefined) return;
      forEachInitialState(
        spec.init,
        environment,
        (state) => {
          onRebuiltState(state);
          return false;
        },
        spec.scope,
      );
    });
  };
  const checkFailedTrace = (behavior: Behavior, counterExample?: CounterExampleOptions) => {
    if (!counterExample) return { behavior, postcondition: undefined };
    const checked = checkTracePostconditions(
      behavior.trace,
      undefined,
      getStepAlias,
      counterExample.isConsole,
    );
    return {
      behavior: { ...behavior, traceOutput: [...(behavior.traceOutput ?? []), ...checked.lines] },
      postcondition: checked.unwitnessed ?? checked.postcondition,
    };
  };
  const createFailureResult = (
    caught: unknown,
    behavior: Behavior,
    failureOptions: FailureOptions = {},
    postcondition?: Postcondition,
  ) => {
    const failed = toProgramError(caught, environment.runtimeModules);
    // TLC enters an argument's LazyValue where the argument was written, which only the replay mirrors.
    const error = isStackOverflow(failed)
      ? new TlaStackOverflowError()
      : failed instanceof TlaOutOfMemoryError
        ? setExitCode(new TlaEvaluationError(failed.message, failed), EXIT_STATUS.error)
        : failed instanceof TlaBoundValueError &&
            failureOptions.phase !== "liveness" &&
            failureOptions.replayError
          ? failureOptions.replayError
          : failed;
    if (!(error instanceof TlaEvaluationError)) throw error;
    return {
      ...createResult("error", undefined, {
        ...getFailureMessage(error, {
          isNextState: failureOptions.phase !== undefined && failureOptions.phase !== "initial",
        }),
        ...behavior,
        ...(postcondition && { postcondition }),
        initialState:
          failureOptions.initialState && !(error instanceof TlaModuleError)
            ? toRecord(failureOptions.initialState)
            : undefined,
        exitCode: getFailureExitCode(error, failureOptions, is174),
        callStack: failureOptions.callStack,
        ...(failureOptions.liveCallStack && { liveCallStack: failureOptions.liveCallStack }),
        ...(failureOptions.fingerprint && { fingerprint: failureOptions.fingerprint }),
        ...(failureOptions.traceFailure && { traceFailure: failureOptions.traceFailure }),
      }),
      outDegrees: failureOptions.outDegrees,
    };
  };
  // Deviation from TLC: Worker#doPostCondition throws an ArrayIndexOutOfBoundsException at an incomplete successor, where tla-ts checks the postconditions with the successor in CounterExample.
  const reportIncompleteSuccessor = (
    index: number,
    error: TlaIncompleteSuccessorError,
    liveSuccessors: LiveSuccessor[],
  ) => {
    runtime.generatedStates++;
    const stateTrace = traces.getStateTrace(index, {
      incomplete: error.state,
      isPrintedOnly: true,
    });
    const found = captureOutput(() => {
      try {
        return {
          step: coverage
            ? findIncompleteStep(coverageActions, (item) =>
                findCoveredIncompleteSuccessor(item, states[index], error.state),
              )
            : findIncompleteStep(nextActions, (item) => {
                const next = findIncompleteSuccessor(
                  item.expression,
                  states[index],
                  environment,
                  item.scope,
                );
                return next && isSameIncomplete(error.state, next) ? next : undefined;
              }),
          failed: undefined,
        };
      } catch (innerError) {
        if (!(innerError instanceof TlaEvaluationError)) throw innerError;
        return { step: undefined, failed: innerError };
      }
    });
    const action = found.result.step?.action;
    const successor = found.result.step?.successor;
    const actionName = action?.name ?? error.action;
    const message = getIncompleteSuccessorMessage(
      error.variables,
      actionName,
      nextActions.length,
      options.version,
    );
    const live = captureOutput(() => addFailedLiveState(index, liveSuccessors));
    const added = live.result;
    const trace = stateTrace.trace;
    const traceFailure =
      stateTrace.traceFailure ??
      (found.result.failed && getTraceFailure(found.result.failed, found.lines));
    const checked = checkFailedTrace(
      withTrailingOutput(
        {
          trace: traceFailure
            ? trace
            : [
                ...trace,
                traces.getIncompleteStep(
                  successor ?? error.state,
                  error.state,
                  getPath(index),
                  {
                    action: actionName,
                    label: action && getActionLabel(action, { version: options.version }),
                    output: found.lines,
                  },
                  action,
                ),
              ],
        },
        live.lines,
      ),
      { isConsole: true },
    );
    const failure = createFailureResult(
      error,
      checked.behavior,
      { callStack: added.kind === "checked" ? added.callStack : undefined, traceFailure },
      checked.postcondition,
    );
    const incomplete = withOutDegrees({
      ...failure,
      failure: failure.failure && {
        ...failure.failure,
        code: MESSAGE_CODE.incompleteSuccessor,
        message,
        toolMessage: message,
        exitCode: EXIT_STATUS.specEvaluationFailure,
      },
      ...(added.kind === "checked" &&
        added.additional && { additionalViolation: added.additional }),
    });
    return added.kind === "overflowed" ? reportFailureThenOverflow(incomplete, index) : incomplete;
  };
  let unstoredFingerprint: Value[] | undefined;
  const countDistinctState = () => {
    runtime.distinctStates = states.length + exploredStates.length + 1;
  };
  let successorWorkers: SuccessorWorkers | undefined;
  let storedFingerprints: Int32Array | undefined;
  const scratchFingerprint = new Int32Array(2);
  const ensureStoredFingerprint = (position: number): Int32Array => {
    if (storedFingerprints === undefined) {
      storedFingerprints = new Int32Array(Math.max(1024, 2 * states.length + 2));
    } else if (2 * position + 2 > storedFingerprints.length) {
      const grown = new Int32Array(Math.max(1024, 4 * position + 4));
      grown.set(storedFingerprints);
      storedFingerprints = grown;
    }
    if (storedFingerprints[2 * position] === 0) {
      writeStateFingerprint(fingerprintStates[position], storedFingerprints.subarray(2 * position));
    }
    return storedFingerprints;
  };
  const writeStoredFingerprint = (position: number, fingerprint?: Int32Array) => {
    if (storedFingerprints === undefined) return;
    if (2 * position + 2 > storedFingerprints.length) {
      const grown = new Int32Array(Math.max(1024, 4 * position + 4));
      grown.set(storedFingerprints);
      storedFingerprints = grown;
    }
    const fingerprintState = fingerprintStates[position];
    if (storedFingerprints[2 * position] === 0) {
      if (fingerprint !== undefined && fingerprintState === states[position]) {
        storedFingerprints.set(fingerprint, 2 * position);
      } else {
        writeStateFingerprint(fingerprintState, storedFingerprints.subarray(2 * position));
      }
    }
    successorWorkers?.addSeen(
      getStateHash(fingerprintState),
      storedFingerprints[2 * position],
      storedFingerprints[2 * position + 1],
    );
  };
  const addState = (
    state: Value[],
    fingerprintState: Value[],
    parent: number,
    action: string | undefined,
    fingerprint?: Int32Array,
    specAction?: SpecAction,
  ) => {
    const depth = parent === -1 ? 1 : depths[parent] + 1;
    kept.count += state.length + 1;
    clockCover?.add(state, states.length);
    if (unnotedKeeper !== undefined && parent !== -1 && hasNewTime(state, states[parent])) {
      options.onProgress?.({ kind: "states-kept", name: unnotedKeeper });
      unnotedKeeper = undefined;
    }
    states.push(state);
    fingerprintStates.push(
      fingerprintState === state ? state : canonicalizeState(fingerprintState),
    );
    parents.push(parent);
    actions.push(action);
    stepActions.push(specAction);
    depths.push(depth);
    if (successorWorkers !== undefined) writeStoredFingerprint(states.length - 1, fingerprint);
  };

  const current: SearchPosition = {
    index: -1,
    isExpanding: false,
    candidate: undefined,
    candidateLevel: 0,
    livenessSource: undefined,
    rebuilt: undefined,
  };
  const isTraceRebuilt = coverage !== undefined || search.isTraceRebuildShown;
  const traces = createTraceBuilder({
    config,
    options,
    environment,
    search,
    current,
    states,
    fingerprintStates,
    parents,
    actions,
    stepActions,
    nextActions,
    tracedSteps,
    isTraceRebuilt,
    // With a VIEW, TLC first evaluates a filter in a state's variables when it prints the state.
    isTraceEffectFree: search.isTraceEffectFree && !(search.isViewed && search.isTraceRebuildShown),
    hasExcludedState: () => hasExcludedState,
    hasPostconditions,
    captureOutput,
    printOutput,
    forEachInitialState: forEachSpecInitialState,
    findRebuiltInitialState,
    findRebuiltSuccessor,
    findSuccessorAction,
  });
  const getPath = (index: number) => {
    const path: Value[][] = [];
    for (let position = index; position !== -1; position = parents[position]) {
      path.push(states[position]);
    }
    return path.reverse();
  };
  // TLC adds a successor's fingerprint to its set before it checks the invariants of the successor.
  runtime.isSeen = (state) => {
    const fingerprintState = getFingerprintState(state);
    const hash = getStateHash(fingerprintState);
    return (
      findStateIndex(seenStates, hash, fingerprintState) !== -1 ||
      isExplored(hash, fingerprintState) ||
      (unstoredFingerprint !== undefined && isSameState(unstoredFingerprint, fingerprintState))
    );
  };
  runtime.markExplored = (state) => {
    const fingerprintState = getFingerprintState(state);
    exploredTable ??= createStateTable(exploredFingerprintStates);
    markSeenState(exploredTable, getStateHash(fingerprintState), exploredStates.length);
    exploredStates.push(state);
    exploredFingerprintStates.push(fingerprintState);
    runtime.distinctStates++;
  };
  const getTracedParent = (state: Value[], index: number) => {
    if (index !== -1) return parents[index];
    if (current.index === -1) return -1;
    const isWritten =
      state === current.candidate &&
      unstoredFingerprint !== undefined &&
      findStateIndex(seenStates, getStateHash(unstoredFingerprint), unstoredFingerprint) === -1;
    return isWritten ? current.index : parents[current.index];
  };
  const findWrittenIndex = (state: Value[]) => {
    const sourceState = current.livenessSource;
    if (sourceState && state === states[sourceState.index]) return sourceState.index;
    if (current.index !== -1 && state === states[current.index]) return current.index;
    for (let position = states.length - newStateCount; position < states.length; position++) {
      if (states[position] === state) return position;
    }
    return -1;
  };
  // Deviation from TLC: ConcurrentTLCTrace#getTrace seeds RandomElement from the current state's fingerprint, so a VIEW that reads Trace makes TLC recurse until its stack overflows.
  runtime.getBehavior = (state) => {
    if (rebuiltInitLevel !== -1) return [state];
    const index =
      state === current.candidate
        ? -1
        : current.isExpanding && state === current.rebuilt?.state
          ? current.index
          : findWrittenIndex(state);
    if (isTraceRebuilt) traces.rebuildPath(getTracedParent(state, index));
    return index === -1 ? [...getPath(current.index), state] : getPath(index);
  };
  runtime.getCurrentState = () =>
    current.rebuilt?.state ?? (current.index === -1 ? undefined : states[current.index]);
  runtime.setLivenessSource = (livenessSource) => {
    current.livenessSource = livenessSource;
  };
  runtime.getLevel = (state) => {
    const sourceState = current.livenessSource;
    if (is174) {
      const explored = sourceState ? sourceState.index : current.isExpanding ? current.index : -1;
      return explored === -1 ? 0 : depths[explored];
    }
    if (rebuiltInitLevel !== -1) return rebuiltInitLevel;
    const rebuilt = current.rebuilt;
    if (rebuilt) return state === rebuilt.state ? rebuilt.level : rebuilt.level + 1;
    if (sourceState) return state === sourceState.state ? sourceState.level : sourceState.level + 1;
    if (state === current.candidate) return current.candidateLevel;
    if (current.index === -1) return 0;
    if (state === states[current.index]) return depths[current.index];
    return current.isExpanding ? depths[current.index] + 1 : 0;
  };

  const getGraphAction = (action: SpecAction) => ({
    name: action.name,
    signature: getActionSignature(action),
    label: getActionLabel(action, { version: options.version }),
  });
  // TLC's DoInitFunctor builds the message of a violation before it prints it, so a state it can't print fails the initial state.
  const traceInitialViolation = (state: Value[]) => {
    const behavior = traces.toTrace([{ action: undefined, state }], []);
    const step = behavior.trace[0];
    const printed = captureOutput(() => {
      try {
        return { text: formatInitialState(step.state), error: undefined };
      } catch (error) {
        if (!(error instanceof TlaEvaluationError)) throw error;
        return { text: undefined, error };
      }
    });
    const aliasOutput = [...(step.aliasOutput ?? []), ...printed.lines];
    if (printed.result.error) {
      printOutput(aliasOutput);
      throw printed.result.error;
    }
    if (coverage || printed.lines.length > 0) step.text = printed.result.text;
    if (aliasOutput.length > 0) step.aliasOutput = aliasOutput;
    return behavior;
  };
  const getStoredGraphState = (
    stateIndex: number,
    state: Value[],
    level: number,
    fingerprintState?: Value[],
  ) => {
    if (!isStoredFingerprintReused || stateIndex < 0) return search.getGraphState(state, level);
    let fingerprint = storedTlcFingerprints[stateIndex];
    if (fingerprint === undefined) {
      fingerprint =
        fingerprintState !== undefined
          ? search.toTlcFingerprint(fingerprintState)
          : runtime.getFingerprint(state);
      storedTlcFingerprints[stateIndex] = fingerprint;
    }
    return search.getGraphState(state, level, fingerprint);
  };

  const visitInitialState = (state: Value[]) => {
    runtime.generatedStates++;
    runtime.initialStates++;
    current.candidate = state;
    current.candidateLevel = 1;
    const isInModel = search.satisfiesConstraints(state);
    // TLC fingerprints only a state in the model, which sorts its records in place.
    if (isInModel && isCanonicalizedFirst && !search.isFingerprintedFirst) canonicalizeState(state);
    const fingerprintState = isInModel ? getFingerprintState(state) : state;
    if (isInModel && search.isFingerprintedFirst) canonicalizeState(state);
    const hash = isInModel ? getModelStateHash(fingerprintState, fingerprintOrder) : 0;
    if (isInModel) {
      // Deviation from TLC: ModelChecker's DoInitFunctor sets every worker's _Possible counts, so with -workers N _Possible#counts counts an initial state's witness N times.
      search.trackStatePossible(state);
      if (hash === -1) fingerprintModelState(fingerprintState, fingerprintOrder);
    }
    const isSeen =
      isInModel &&
      (useLazyFingerprintLookup && exploredTable === undefined
        ? findLazyFingerprintIndex(
            seenStates,
            hash,
            fingerprintState,
            ensureStoredFingerprint,
            scratchFingerprint,
          )
        : findStateIndex(seenStates, hash, fingerprintState)) !== -1;
    if (isSeen) return undefined;
    unstoredFingerprint = isInModel ? fingerprintState : undefined;
    if (isInModel) {
      countDistinctState();
      stateWriter?.writeInitialState(
        getStoredGraphState(states.length, state, 1, fingerprintState),
      );
      runtime.diameter = Math.max(runtime.diameter, 1);
      runtime.queueSize++;
      if (liveness) setTlcFingerprint(states.length, fingerprintState);
      liveness?.addInitialState(states.length, state);
    }
    if (violatingStates) {
      search.forEachViolatedInvariant(state, (invariant) => {
        violatingStates.add(state);
        reportContinuedViolation("invariant-violation", {
          name: invariant.name,
          ...traceInitialViolation(state),
        });
      });
    }
    const violated = violatingStates ? undefined : search.findViolatedInvariant(state);
    if (violated) {
      return reportViolation(
        "invariant-violation",
        { name: violated.name, ...traceInitialViolation(state) },
        getStepState,
      );
    }
    const failedPredicate = search.findFailedInitialPredicate(state);
    if (failedPredicate) {
      return reportViolation(
        "liveness-violation",
        { name: failedPredicate.name, ...traceInitialViolation(state) },
        getStepState,
      );
    }
    if (!isInModel) {
      hasExcludedState = true;
      return undefined;
    }
    if (!isCanonicalizedFirst) canonicalizeState(state);
    markSeenState(seenStates, hash, states.length);
    addState(state, fingerprintState, -1, undefined);
    return undefined;
  };
  const lookUpSuccessor = (state: Value[], successor: Successor) => {
    const isStateInModel = search.satisfiesConstraints(successor.state, state);
    if (isStateInModel) search.trackStatePossible(successor.state);
    const isInModel = isStateInModel && search.satisfiesActionConstraints(state, successor.state);
    if (isInModel && isCanonicalizedFirst && !search.isFingerprintedFirst) {
      canonicalizeState(successor.state);
    }
    const fingerprintState = isInModel ? getFingerprintState(successor.state) : successor.state;
    if (isInModel && search.isFingerprintedFirst) canonicalizeState(successor.state);
    const hash = isInModel ? getModelStateHash(fingerprintState, fingerprintOrder) : 0;
    if (isInModel) {
      search.trackActionPossible(state, successor.state);
      if (hash === -1) fingerprintModelState(fingerprintState, fingerprintOrder);
    }
    const existing = isInModel
      ? useLazyFingerprintLookup && exploredTable === undefined
        ? findLazyFingerprintIndex(
            seenStates,
            hash,
            fingerprintState,
            ensureStoredFingerprint,
            scratchFingerprint,
          )
        : findStateIndex(seenStates, hash, fingerprintState)
      : -1;
    return {
      fingerprintState,
      hash,
      isInModel,
      existing,
      isSeen:
        existing !== -1 ||
        (isInModel &&
          (isExplored(hash, fingerprintState) || clockCover?.isCovered(successor.state) === true)),
    };
  };
  // Deviation from TLC: under -continue, TLC reports failing to rebuild the violating step as a failure of the invariant.
  const getViolationTrace = (
    index: number,
    successor: Successor,
    isSuccessorWritten: boolean,
    specAction?: SpecAction,
  ) =>
    options.isContinued
      ? traces.getTrace(index, successor, { isPrintedOnly: true, isCurrentKept: true })
      : traces.getTrace(index, successor, {
          isRebuildFailureKept: true,
          isSuccessorWritten,
          specAction,
        });
  const visitSuccessor = (
    index: number,
    successor: Successor,
    liveSuccessors: LiveSuccessor[],
    sourceState: GraphState | undefined,
    action: SpecAction | undefined,
  ) => {
    const state = states[index];
    runtime.generatedStates++;
    current.candidate = successor.state;
    current.candidateLevel = depths[index] + 1;
    if (action && liveness?.isTakingSteps) liveness.takeStep(state, successor.state, action);
    const found = lookUpSuccessor(state, successor);
    if (!found.isInModel) hasExcludedState = true;
    const isNew = found.isInModel && !found.isSeen;
    if (isNew) countDistinctState();
    if (sourceState && found.isInModel) {
      stateWriter?.writeSuccessor(
        sourceState,
        found.existing !== -1
          ? getStoredGraphState(found.existing, successor.state, depths[index] + 1)
          : !found.isSeen
            ? getStoredGraphState(
                states.length,
                successor.state,
                depths[index] + 1,
                found.fingerprintState,
              )
            : search.getGraphState(successor.state, depths[index] + 1),
        found.isSeen,
        action && getGraphAction(action),
      );
    }
    if (sourceState && !found.isInModel && options.dump?.constrained) {
      const excluded = search.getGraphState(successor.state, depths[index] + 1);
      for (const constraint of search.getExcludingConstraints(state, successor.state))
        stateWriter?.writeConstrained(
          sourceState,
          excluded,
          action && getGraphAction(action),
          constraint,
        );
    }
    if (found.existing !== -1 && liveness) {
      const stored = states[found.existing];
      // TLC's Worker hands the liveness checker the step it generated back to the expanded state, so Trace and TLCGet("level") read it as one step further.
      const isStored =
        found.existing !== index &&
        stored.every((value, position) => value === successor.state[position]);
      liveSuccessors.push({
        index: found.existing,
        state: isStored ? stored : successor.state,
        action,
      });
    }
    if (found.isSeen && found.existing === -1 && liveness) {
      liveSuccessors.push({
        index: getPendingIndex(found.hash, found.fingerprintState),
        state: successor.state,
        action,
      });
    }
    if (isNew && liveness) {
      setTlcFingerprint(states.length, found.fingerprintState);
      liveSuccessors.push({ index: states.length, state: successor.state, action });
    }
    // TLC's Worker#isSeenState compares each successor with those before it as Next yields it, which can convert a lazy set they share.
    if ((coverage || search.isViewRepeated) && found.isInModel) {
      liveness?.storeSuccessors(index, state, liveSuccessors);
    }
    unstoredFingerprint = isNew ? found.fingerprintState : undefined;
    if (isNew) {
      runtime.diameter = Math.max(runtime.diameter, depths[index] + 1);
      newStateCount++;
      if (coverage) coverage.costs.secondary[coveredNode]++;
    }
    if (!found.isSeen) {
      try {
        const violated = search.findViolatedInvariant(
          successor.state,
          violatingStates?.has(state) ? "unchecked" : state,
        );
        if (violated) {
          violatingStates?.add(successor.state);
          const violation = {
            name: violated.name,
            ...getViolationTrace(index, successor, isNew, action),
          };
          if (!violatingStates)
            return withOutDegrees(reportViolation("invariant-violation", violation));
          reportContinuedViolation("invariant-violation", violation);
        }
      } catch (error) {
        if (!(error instanceof TlaEvaluationError)) throw error;
        const behavior = traces.getTrace(index, successor, {
          isPrintedOnly: true,
          isRebuildFailureKept: true,
        });
        const replay = replayFailedSuccessor(index, liveSuccessors);
        const failure = createReplayedFailure(
          error,
          behavior,
          replay,
          replay.result ?? { outDegrees: getFailureOutDegrees() },
        );
        return replay.isOverflowed ? reportFailureThenOverflow(failure, index) : failure;
      }
    }
    const violatedProperty = search.findViolatedActionProperty(state, successor.state);
    const propertyViolation = violatedProperty && {
      name: violatedProperty.name,
      ...getViolationTrace(index, successor, isNew, action),
    };
    if (propertyViolation && !options.isContinued) {
      return withOutDegrees(reportViolation("liveness-violation", propertyViolation));
    }
    if (propertyViolation) reportContinuedViolation("liveness-violation", propertyViolation);
    if (!isNew) return undefined;
    // TLC counts only successors, so the registers hold none of an initial state's values.
    if (coverage) {
      countCoverageVariables(coverage, successor.state, parents[index] === -1 ? undefined : state);
    }
    if (!isCanonicalizedFirst) canonicalizeState(successor.state);
    markSeenState(seenStates, found.hash, states.length);
    if (pendingStates) {
      const pending = findStateIndex(pendingStates, found.hash, found.fingerprintState);
      if (pending !== -1) liveness?.storeState(-2 - pending, states.length);
    }
    addState(
      successor.state,
      found.fingerprintState,
      index,
      successor.action,
      successor.fingerprint,
      action,
    );
    current.candidate = undefined;
    runtime.queueSize++;
    return undefined;
  };

  let outcome: CheckResult | undefined;
  let coveredNode = -1;
  if (liveness) {
    options.onProgress?.({ kind: "liveness-prepared", branches: liveness.branches });
  }
  const checkFinalPostconditions = (successOutDegrees: number[]) => {
    const missingPostcondition = specification.moduleOperators.find(
      (operator) => operator.kind === "postcondition" && operator.key === undefined,
    );
    if (missingPostcondition) {
      return createFailureResult(createMissingOperatorError(missingPostcondition), { trace: [] });
    }
    try {
      const postcondition = search.findPostconditionViolation();
      return (
        postcondition &&
        createResult("postcondition-violation", {
          name: postcondition.name,
          message: postcondition.message,
          counts: postcondition.counts,
          trace: [],
          postcondition,
        })
      );
    } catch (error) {
      if (!isVirtualMachineError(error)) throw error;
      // TLC's ModelChecker#modelCheck catches no Error around Tool#checkPostCondition, so its finally prints a success's statistics before TLC#process reports the error.
      const failed = createFailureResult(
        error,
        { trace: [] },
        { phase: "next", outDegrees: successOutDegrees },
      );
      return {
        ...failed,
        failure: failed.failure && { ...failed.failure, statistics: "first" },
      } satisfies CheckResult;
    }
  };
  const assumptionViolation = findViolatedAssumption();
  if (assumptionViolation) {
    const tables = options.exportChecks?.tables;
    if (tables instanceof ExportTables && tables.hasReportedThrow(environment)) {
      assumptionViolation.hasReportedThrow = true;
    }
    return createResult("assumption-violation", assumptionViolation);
  }
  options.onProgress?.({ kind: "initial-states-started" });
  const global =
    spec.next?.kind === "Identifier" && spec.scope === undefined
      ? findGlobalName(spec.next.name, environment)
      : undefined;
  const isStepless =
    (global?.kind === "Value" && global.value === false) ||
    (global?.kind === "Definition" && getStartupValue(global.definition, environment) === false);
  const isPeriodic = liveness !== undefined && (options.livenessCheck ?? "default") === "default";
  const createPeriodicWork = (): PeriodicWork => ({
    at: clock.now() + PERIODIC_START,
    checkedCounts: liveness?.getStateCounts().map(() => 1) ?? [],
    runtimeRatio: 0,
    coverageCount: Math.trunc(options.coverage ?? 0),
  });
  const getGraphStates = (checker: PeriodicGraph) =>
    checker.getStateCounts().reduce((sum, count) => sum + count, 0);
  const updateRuntimeRatio = (periodic: PeriodicWork, delta: number) => {
    const totalRuntime = clock.now() - startedAt - PROGRESS_INTERVAL - delta;
    const livenessRuntime = Math.max(totalRuntime * periodic.runtimeRatio, 0);
    periodic.runtimeRatio = (delta + livenessRuntime) / (totalRuntime + PROGRESS_INTERVAL + delta);
  };
  const findPeriodicViolation = (periodic: PeriodicWork, checker: PeriodicGraph) => {
    const counts = checker.getStateCounts();
    const isGrown = counts.some(
      (count, branch) =>
        (count - periodic.checkedCounts[branch]) / periodic.checkedCounts[branch] > LIVENESS_GROWTH,
    );
    if (periodic.runtimeRatio > LIVENESS_RATIO || (!isGrown && config.periodic === undefined)) {
      updateRuntimeRatio(periodic, 0);
      return undefined;
    }
    // Here TLC checks below 0.2 and updates above it, so a ratio of exactly 0.2 stays.
    if (periodic.runtimeRatio === LIVENESS_RATIO) return undefined;
    const checkedAt = clock.now();
    if (isGrown) {
      periodic.checkedCounts = counts;
      options.onProgress?.({
        kind: "liveness-started",
        branches: checker.branches,
        isComplete: false,
        states: getGraphStates(checker),
        statistics: createResult("success"),
      });
      const lasso = checker.findViolation();
      if (lasso) return lasso;
      options.onProgress?.({ kind: "liveness-finished" });
    }
    updateRuntimeRatio(periodic, clock.now() - checkedAt);
    return undefined;
  };
  let isSearchLong = false;
  const checkSearchLength = (generatedStates: number) => {
    if (isSearchLong || generatedStates < LONG_SEARCH_STATES) return;
    isSearchLong = true;
    options.onLongSearch?.();
  };
  let isTypedInitialReported = false;
  let typedPeriodic: PeriodicWork | undefined;
  let typedGraph: PeriodicGraph | undefined;
  const isTierDeferred = search.isViewed && liveness !== undefined;
  let isTypedLassoPeriodic = false;
  const isTierSearchable =
    !(config.checkDeadlock && isStepless) &&
    typedTier !== undefined &&
    options.dump === undefined &&
    options.stateGraph === undefined &&
    isTypedSearchable &&
    !getDescription().isNextOverlapping;
  const runTypedSearch = () => {
    const typedChecks = isTierSearchable ? search.getTypedChecks(liveness?.solutions) : undefined;
    if (typedChecks === undefined) return undefined;
    return typedTier?.runTypedSearch(environment, {
      ...typedChecks,
      actions: isStepTaken ? nextActions : undefined,
      isDeadlockChecked: config.checkDeadlock,
      isFingerprintDistanceTaken: !options.isFingerprintDistanceSkipped,
      livenessCheck: options.livenessCheck ?? "default",
      isHandedOver: isTierDeferred,
      workers: options.workers ?? 1,
      reportInitialStates: (initialStates, graph) => {
        typedGraph = graph;
        computedInitialStates = initialStates;
        if (isTypedInitialReported) return;
        isTypedInitialReported = true;
        for (let count = 2; count < initialStates.generated; count *= 2) {
          reportInitialStatesProgress(count, options.onProgress);
        }
        options.onProgress?.({ kind: "initial-states-computed", initialStates });
        typedPeriodic = createPeriodicWork();
      },
      reportProgress: (generatedStates, distinctStates, queuedStates, depth) => {
        checkStored(distinctStates * (environment.variables.length + 1), distinctStates);
        checkSearchLength(generatedStates);
        if (typedPeriodic === undefined || clock.now() < typedPeriodic.at) return undefined;
        const lasso =
          isPeriodic && typedGraph ? findPeriodicViolation(typedPeriodic, typedGraph) : undefined;
        if (lasso) {
          isTypedLassoPeriodic = true;
          return lasso;
        }
        options.onProgress?.({
          kind: "progress",
          statistics: {
            generatedStates,
            distinctStates,
            queuedStates,
            depth,
            coverage: undefined,
          },
        });
        typedPeriodic.at = clock.now() + PROGRESS_INTERVAL;
        return undefined;
      },
    });
  };
  const getAcceptedSearch = (searched: TypedResult | TlaError | undefined) =>
    searched instanceof TlaError ||
    (options.isContinued && searched && (searched.violation || searched.deadlock || searched.lasso))
      ? undefined
      : searched;
  const typedSearch = isTierDeferred ? undefined : runTypedSearch();
  const typed = getAcceptedSearch(typedSearch);
  let startParallel =
    typed === undefined ? sequential.checkInParallel?.(search, getDescription()) : undefined;
  if (startParallel) options.onLongSearch?.();
  const onInitialProgress = isTypedInitialReported ? undefined : options.onProgress;
  const finishTypedSearch = (searched: TypedResult): CheckResult => {
    const statistics = {
      ...createResult("success"),
      generatedStates: searched.generatedStates,
      distinctStates: searched.distinctStates,
      queuedStates: 0,
      depth: searched.generatedStates === 0 ? 0 : Math.max(searched.depth, 1),
      initialStates: searched.initialStates,
    };
    if (liveness && options.livenessCheck === "off") {
      options.onProgress?.({ kind: "liveness-skipped", statistics });
    } else if (liveness) {
      options.onProgress?.({
        kind: "liveness-started",
        branches: liveness.branches,
        isComplete: true,
        states: searched.graphStates,
        statistics,
      });
      options.onProgress?.({ kind: "liveness-finished" });
    }
    runtime.generatedStates = searched.generatedStates;
    runtime.distinctStates = searched.distinctStates;
    runtime.initialStates = searched.initialStates.generated;
    runtime.queueSize = 0;
    runtime.diameter = Math.max(searched.depth, 1);
    const finalPostcondition = checkFinalPostconditions(searched.outDegrees);
    if (finalPostcondition) return finalPostcondition;
    return {
      ...statistics,
      outDegrees: searched.outDegrees,
      fingerprintDistance: options.isFingerprintDistanceSkipped
        ? undefined
        : getFingerprintDistance(
            searched.distinctStates,
            searched.generatedStates,
            searched.forEachFingerprintRun,
          ),
    };
  };
  if (typed && !typed.deadlock && !typed.violation && !typed.lasso) return finishTypedSearch(typed);
  if (spec.init !== undefined) {
    let overflowState: Value[] | undefined;
    let isOutOfMemory = false;
    const tooManyInit = {
      code: MESSAGE_CODE.outOfMemoryTooManyInit,
      message: TOO_MANY_INIT_MESSAGE,
      toolMessage: TOO_MANY_INIT_MESSAGE,
      trace: [],
      initialState: undefined,
      exitCode: EXIT_STATUS.error,
      callStack: undefined,
    };
    const reportInitialFailure = (error: unknown, state?: Value[]) => {
      const skipReplay = () =>
        createFailureResult(
          error,
          { trace: [] },
          { initialState: state, phase: "initial", isReplaySkipped: true },
        );
      // Deviation from TLC: a TypeScript check doesn't rerun Init to print TLC's nested positions, which point into generated modules, and exits as that rerun would.
      if (environment.runtimeModules.size > 0) return skipReplay();
      // TLC's ModelChecker#doInit prints the initial state before it replays Init, which charges a lazy set's coverage again, and a state it can't print ends the run there.
      if (state && !(error instanceof TlaModuleError)) {
        try {
          captureOutput(() => {
            for (const value of state) formatValue(value);
          });
        } catch (formatError) {
          if (!(formatError instanceof TlaEvaluationError)) throw formatError;
          return skipReplay();
        }
      }
      const replay = captureOutput(replayInit);
      return createFailureResult(error, withTrailingOutput({ trace: [] }, replay.lines), {
        initialState: state,
        ...replay.result,
        phase: "initial",
      });
    };
    const collectedInitialStates =
      startupCache?.canSaveInitialStates && !coverage ? ([] as Value[][]) : undefined;
    try {
      const onInitialState = (state: Value[]) => {
        if (collectedInitialStates !== undefined && collectedInitialStates.length <= 256) {
          collectedInitialStates.push(state);
        }
        reportInitialStatesProgress(runtime.initialStates, onInitialProgress);
        if (overflowState) {
          runtime.generatedStates++;
          runtime.initialStates++;
          return false;
        }
        try {
          outcome = visitInitialState(state);
        } catch (error) {
          const failure = toProgramError(error, environment.runtimeModules);
          // TLC's DoInitFunctor prints an OutOfMemoryError and goes on to the next initial state.
          if (failure instanceof TlaOutOfMemoryError) {
            options.onProgress?.({ kind: "failure", failure: tooManyInit });
            isOutOfMemory = true;
          } else if (isStackOverflow(error)) {
            overflowState = state;
          } else {
            outcome = reportInitialFailure(error, state);
          }
        }
        return outcome !== undefined;
      };
      if (typedSearch instanceof TlaError) throw typedSearch;
      const cachedInitialStates = startupCache?.cachedInitialStates;
      if (coverage) {
        try {
          replayCoveredInitialStates((state) => {
            if (onInitialState(state)) throw STOP_WALK;
          });
        } catch (error) {
          if (error !== STOP_WALK) throw error;
        }
      } else if (cachedInitialStates !== undefined) {
        for (let index = 0; index < cachedInitialStates.length; index++) {
          if (onInitialState(cachedInitialStates[index])) break;
        }
      } else {
        forEachInitialState(
          spec.init,
          environment,
          onInitialState,
          spec.scope,
          spec.initPredicates,
        );
      }
      if (overflowState) {
        outcome = reportInitialFailure(createStackOverflowError(), overflowState);
      }
      if (startupCache?.canSaveInitialStates) {
        const canSaveInit =
          collectedInitialStates !== undefined &&
          collectedInitialStates.length > 0 &&
          collectedInitialStates.length <= 256 &&
          !overflowState &&
          !isOutOfMemory &&
          outcome === undefined;
        startupCache.save(canSaveInit ? collectedInitialStates : undefined);
      }
    } catch (error) {
      if (error instanceof TlaIllegalStateError) {
        reportInitialStatesProgress(runtime.initialStates, onInitialProgress);
        runtime.generatedStates++;
        runtime.initialStates++;
        const state = getTraceState(error.state);
        // Deviation from TLC: CounterExample holds a Java null for an unassigned variable and leaks a NullPointerException, where tla-ts binds the model value null.
        const checked = checkTracePostconditions(
          [{ action: undefined, label: undefined, state: toRecord(state) }],
          undefined,
          getStepState,
        );
        const postcondition = checked.unwitnessed ?? checked.postcondition;
        const illegal = createFailureResult(
          error,
          { trace: [], traceOutput: checked.lines },
          { initialState: error.state },
        );
        return {
          ...illegal,
          failure: illegal.failure && {
            ...illegal.failure,
            statistics: "omitted",
            ...(postcondition && { postcondition }),
          },
        };
      }
      return reportInitialFailure(error);
    }
    if (isOutOfMemory && !outcome) {
      return createResult("error", undefined, { ...tooManyInit, statistics: "omitted" });
    }
  }
  if (outcome) return outcome;
  const stayForUnorderedString = () => {
    const unorderedString = getUnorderedString();
    if (startParallel === undefined || unorderedString === undefined) return;
    startParallel = undefined;
    options.onProgress?.({ kind: "sequential-fallback", string: unorderedString });
  };
  stayForUnorderedString();
  const initialStates: InitialStates = {
    generated: runtime.initialStates,
    distinct: runtime.distinctStates,
  };
  computedInitialStates = initialStates;
  onInitialProgress?.({
    kind: "initial-states-computed",
    initialStates,
  });

  const next = spec.next;
  if (next === undefined) {
    if (states.length > 0) {
      throw new TlaEvaluationError(
        "No next state actions defined to generate successor states from.",
      );
    }
    return createSuccess();
  }
  const isNamingEdges = Boolean(
    options.stateGraph ||
    (options.dump?.dot && (options.dump.actionLabels || options.dump.colorize)),
  );
  const hasSplitActions = () =>
    isNamingEdges || liveness?.isTakingSteps === true || getDescription().isNextOverlapping;
  const isNextSplit = search.isNextReplayed || hasSplitActions();
  const isOrderPrinted =
    options.orderView !== undefined && search.isNextReplayed && !hasSplitActions();
  let isWorkerStartDue =
    launchWorkers !== undefined &&
    !isNextSplit &&
    !is174 &&
    !isExpressionImpure([next], environment, "replayed");
  if (options.getWorkerProgram !== undefined && !isWorkerStartDue) {
    options.onProgress?.({ kind: "one-worker" });
  }
  const createExpandHere =
    (lazySets: readonly LazySet[]): ExpandHere =>
    (state, level, seen, isRepeatSkipped, shouldLeave) => {
      const outer = {
        getLevel: runtime.getLevel,
        getCurrentState: runtime.getCurrentState,
        hasWarned: runtime.hasWarned,
        printed: runtime.printed,
        leftTask: runtime.leftTask,
        thrownBinding: runtime.thrownBinding,
        shouldLeaveExpansion: runtime.shouldLeaveExpansion,
      };
      const askedCount = options.hostKeys?.length ?? 0;
      const restoreConversions = forgetConversions(lazySets);
      environment.isExpandingAhead = true;
      runtime.shouldLeaveExpansion = shouldLeave;
      try {
        return runAside(() => {
          const expansion = runtime.runWithoutNotes(() =>
            expandAhead(
              { next, scope: spec.scope, environment },
              [...state],
              level,
              seen,
              isRepeatSkipped,
            ),
          );
          const isSilent =
            output.getCapturedLines()?.length === 0 &&
            (options.hostKeys?.length ?? 0) === askedCount;
          return { ...expansion, isKept: expansion.isKept && isSilent };
        }).result;
      } catch (error) {
        if (error instanceof TlaWithheldValueError) return undefined;
        throw error;
      } finally {
        Object.assign(runtime, outer);
        restoreConversions();
        environment.isExpandingAhead = false;
        thawStringOrder();
      }
    };
  const startWorkers = (
    index: number,
    startStates: readonly Value[][],
    startLevels: readonly number[],
    leastWaiting: number,
  ) => {
    launched.workers = launchWorkers?.();
    const values = launcher?.encodeValues(options.preparedModules ?? [], environment, next);
    const lazySets = values && getLazySets(values.unsent);
    return (
      values &&
      launched.workers?.start(
        {
          isRepeatSkipped: isLookupByFingerprint && !search.isConstrained,
          values: values.values,
          modules: [...loadedModules],
          classes: [...loadedClasses],
        },
        values.seeds,
        startStates,
        startLevels,
        index,
        leastWaiting,
        runtime.reportedEvents,
        lazySets && createExpandHere(lazySets),
      )
    );
  };
  const addGenerated = (count: number) => {
    runtime.generatedStates += count;
  };
  const forEachActionSuccessor = (
    state: Value[],
    onUnsatisfied:
      | ((successor: Value[], conjunct: Expression, action?: SpecAction) => void)
      | undefined,
    onSuccessor: (successor: Successor, action: SpecAction | undefined) => boolean,
  ) => {
    if (coverage) {
      let successorCount = 0;
      try {
        for (const action of coverageActions) {
          coveredNode = action.node;
          walkCoveredSuccessors(coverage, action, state, environment, (successor) => {
            successorCount++;
            if (onSuccessor({ state: successor, action: action.name }, action)) throw STOP_WALK;
          });
        }
      } catch (error) {
        if (error !== STOP_WALK) throw error;
      }
      return successorCount;
    }
    if (!isNextSplit) {
      return forEachSuccessor(
        next,
        state,
        environment,
        (successor) => onSuccessor(successor, undefined),
        spec.scope,
        undefined,
        onUnsatisfied,
        undefined,
        undefined,
        addGenerated,
      );
    }
    let isStopped = false;
    return nextActions.reduce((count, action) => {
      if (isStopped) return count;
      return (
        count +
        forEachSuccessor(
          action.expression,
          state,
          environment,
          (successor) => {
            successor.action ??= action.name;
            isStopped = onSuccessor(successor, action);
            return isStopped;
          },
          action.scope,
          undefined,
          onUnsatisfied && ((successor, conjunct) => onUnsatisfied(successor, conjunct, action)),
          undefined,
          getStepName(action),
          addGenerated,
        )
      );
    }, 0);
  };
  // Deviation from TLC: Worker#doNextCheckLiveness doesn't catch a FingerprintException from its rerun, so TLC prints the behavior without the failure.
  const getLiveCallStack = (
    error: TlaEvaluationError,
    index: number,
    liveSuccessors: LiveSuccessor[],
  ) => {
    // TLC fails to fingerprint an incomplete successor with an exception Worker#doNextCheckLiveness doesn't rerun for a call stack.
    if (!liveness || is174 || error instanceof TlaIncompleteSuccessorError) return undefined;
    const replay = getReplayFailure(environment, (tracing) =>
      liveness.addState(index, states[index], liveSuccessors, tracing),
    );
    return replay?.callStack.length && !replay.fingerprint ? replay.callStack : undefined;
  };
  const addFailedLiveState = (index: number, liveSuccessors: LiveSuccessor[]): FailedLiveState => {
    const sourceState =
      liveness && stateWriter && getStoredGraphState(index, states[index], depths[index]);
    try {
      const added = addLiveState(index, liveSuccessors, sourceState, IS_NOT_EXPANDED);
      return { kind: "checked", callStack: undefined, additional: added?.violation };
    } catch (error) {
      // TLC's setErrState refuses a StackOverflowError after the first error, except under -continue.
      if (isStackOverflow(error)) {
        return options.isContinued
          ? { kind: "overflowed" }
          : { kind: "checked", callStack: undefined };
      }
      if (!(error instanceof TlaEvaluationError)) throw error;
      return { kind: "checked", callStack: getLiveCallStack(error, index, liveSuccessors) };
    }
  };
  const replayFailedNext = (index: number, liveSuccessors: LiveSuccessor[]): FailedReplay => {
    const live = captureOutput(() => addFailedLiveState(index, liveSuccessors));
    const added = live.result;
    if (added.kind === "overflowed") return { result: {}, lines: live.lines, isOverflowed: true };
    if (added.callStack) {
      const result: FailureOptions = { phase: "behavior-graph", callStack: added.callStack };
      return { result, lines: live.lines, isOverflowed: false };
    }
    const replay = captureOutput(() => replayNext(index));
    const result: FailureOptions =
      replay.result ?? (is174 ? {} : { outDegrees: getFailureOutDegrees() });
    if (added.additional) {
      return {
        result,
        lines: live.lines,
        additional: withTrailingOutput(added.additional, replay.lines),
        isOverflowed: false,
      };
    }
    return { result, lines: [...live.lines, ...replay.lines], isOverflowed: false };
  };
  const createReplayedFailure = (
    error: unknown,
    behavior: Behavior,
    replay: FailedReplay,
    failureOptions: FailureOptions,
    postcondition?: Postcondition,
  ): CheckResult => ({
    ...createFailureResult(
      error,
      withTrailingOutput(behavior, replay.lines),
      failureOptions,
      postcondition,
    ),
    ...(replay.additional && { additionalViolation: replay.additional }),
  });
  const replayFailedSuccessor = (index: number, liveSuccessors: LiveSuccessor[]): FailedReplay =>
    is174
      ? { ...captureOutput(() => replayNext(index)), isOverflowed: false }
      : replayFailedNext(index, liveSuccessors);
  const replayOverflowedNext = (
    index: number,
    liveSuccessors: LiveSuccessor[] | undefined,
  ): FailedReplay => {
    if (is174) return { ...captureOutput(() => replayNext(index)), isOverflowed: false };
    if (!liveSuccessors) return { result: {}, lines: [], isOverflowed: false };
    const live = captureOutput(() => addFailedLiveState(index, liveSuccessors));
    const added = live.result;
    if (added.kind === "overflowed") return { result: {}, lines: live.lines, isOverflowed: true };
    return {
      result: { callStack: added.callStack },
      lines: live.lines,
      additional: added.additional,
      isOverflowed: false,
    };
  };
  const reportFailureThenOverflow = (first: CheckResult, index: number) => {
    if (first.failure) options.onProgress?.({ kind: "failure", failure: first.failure });
    return reportVirtualMachineError(createStackOverflowError(), index);
  };
  const getNextFailureTrace = (index: number, counterExample?: CounterExampleOptions) =>
    checkFailedTrace(
      traces.getStateTrace(index, { isPrintedOnly: !counterExample }),
      counterExample,
    );
  // Deviation from TLC: 1.7.4's Worker reports a StackOverflowError or an OutOfMemoryError as an unexpected exception with a Java stack trace and no behavior, where tla-ts prints TLC's message for it and the behavior.
  const reportVirtualMachineError = (
    error: unknown,
    index: number,
    liveSuccessors?: LiveSuccessor[],
    counterExample?: CounterExampleOptions,
  ) => {
    const checked = getNextFailureTrace(index, counterExample);
    const replay = replayOverflowedNext(index, liveSuccessors);
    return createReplayedFailure(
      isStackOverflow(error) ? createStackOverflowError() : error,
      checked.behavior,
      replay,
      { phase: "next", ...(replay.result ?? { outDegrees: getFailureOutDegrees() }) },
      checked.postcondition,
    );
  };
  // TLC runs the split actions, which bind a literal argument to its value instead of a LazyValue.
  const getSplitFailure = (error: unknown, index: number) => {
    if (
      coverage ||
      isNextSplit ||
      !getDescription().hasLiteralArgument ||
      !(error instanceof TlaEvaluationError)
    ) {
      return error;
    }
    return captureOutput(() => {
      try {
        for (const action of nextActions)
          forEachSuccessor(
            action.expression,
            states[index],
            environment,
            () => false,
            action.scope,
          );
        return error;
      } catch (innerError) {
        if (!(innerError instanceof TlaEvaluationError)) throw innerError;
        return innerError;
      }
    }).result;
  };
  // Deviation from TLC: under -continue it reports a failure twice, or as a deadlock.
  const reportNextStateFailure = (
    error: unknown,
    index: number,
    liveSuccessors: LiveSuccessor[],
    generated: number,
  ) => {
    // TLC's Worker goes on to find a state without successors deadlocked after it fails, which checks the postconditions.
    const counterExample =
      config.checkDeadlock && runtime.generatedStates === generated
        ? { isConsole: false }
        : undefined;
    if (isVirtualMachineError(error))
      return reportVirtualMachineError(error, index, liveSuccessors, counterExample);
    const checked = getNextFailureTrace(index, counterExample);
    const replay = replayFailedNext(index, liveSuccessors);
    const failure = createReplayedFailure(
      withNextStateExitCode(error),
      checked.behavior,
      replay,
      { phase: "next", ...replay.result },
      checked.postcondition,
    );
    return replay.isOverflowed ? reportFailureThenOverflow(failure, index) : failure;
  };
  const traceLasso = (
    checker: LivenessChecker,
    steps: Successor[],
    path: number[],
    cycleStart: number,
    loopStart?: number,
  ) => {
    let properties: string[] = [];
    const behavior = traces.toTrace(steps, path, {
      loopStart,
      known: 0,
      onAliased: () => {
        const attributed = getViolatedProperties(
          checker,
          steps.map((step) => step.state),
          cycleStart,
        );
        properties = attributed.result;
        return attributed.lines;
      },
    });
    return { behavior, properties };
  };
  const addLiveState = (
    index: number,
    liveSuccessors: LiveSuccessor[],
    sourceState: GraphState | undefined,
    isExpanded: boolean,
  ) => {
    if (liveness && sourceState) stateWriter?.writeStuttering(sourceState);
    const accepted = liveness?.addState(
      index,
      states[index],
      liveSuccessors,
      undefined,
      isExpanded,
    );
    if (!liveness || !accepted) return undefined;
    // Deviation from TLC: LiveCheck#printErrorTrace sets printedLivenessErrorStack before it rebuilds the behavior, so Worker#doNextCheckLiveness drops a failure to rebuild it and TLC reports no error.
    const steps = traces.getPathSteps(accepted);
    const traced = traceLasso(liveness, steps, accepted, steps.length - 1);
    // Deviation from TLC: under -continue, TLC's LiveCheck throws an InvariantViolatedException after it reports the property, which its Worker reports as unexpected.
    return reportViolation("property-violation", {
      name: traced.properties[0],
      properties: traced.properties,
      ...traced.behavior,
    });
  };
  const reportLiveFailure = (error: unknown, index: number, liveSuccessors: LiveSuccessor[]) => {
    if (isVirtualMachineError(error)) return reportVirtualMachineError(error, index);
    if (!(error instanceof TlaEvaluationError)) throw error;
    if (is174) {
      return createFailureResult(
        setExitCode(toUnexpectedError(error), EXIT_STATUS.error),
        { trace: [] },
        { outDegrees: getFailureOutDegrees() },
      );
    }
    // Deviation from TLC: ModelChecker#doNextFailed prints no message for the FingerprintException that TupleValue#equals throws when Worker#doNextCheckLiveness compares a subscript, where tla-ts reports the comparison's error.
    const liveCallStack = getLiveCallStack(error, index, liveSuccessors);
    const behavior = traces.getStateTrace(index, { isPrintedOnly: true });
    current.isExpanding = true;
    const replayed = captureOutput(() => replayNext(index));
    current.isExpanding = false;
    const replayFailure = replayed.result;
    const fingerprint = replayFailure?.fingerprint;
    return createFailureResult(error, withTrailingOutput(behavior, replayed.lines), {
      ...(!replayFailure && { outDegrees: getFailureOutDegrees() }),
      ...(replayFailure &&
        !fingerprint && {
          callStack: replayFailure.callStack,
          replayError: replayFailure.replayError,
        }),
      liveCallStack,
      phase: "liveness",
      fingerprint,
    });
  };
  const addReportedLiveState = (
    index: number,
    liveSuccessors: LiveSuccessor[],
    sourceState: GraphState | undefined,
    isExpanded: boolean,
  ) =>
    captureOutput((): LiveStateReport => {
      try {
        return {
          kind: "added",
          additional: addLiveState(index, liveSuccessors, sourceState, isExpanded)?.violation,
        };
      } catch (error) {
        // Deviation from TLC: under -continue, ModelChecker#modelCheckImpl replays the state for the call stack of the failure, which reports its deadlock again, where tla-ts reports it once.
        if (options.isContinued) {
          return { kind: "continued", failure: reportLiveFailure(error, index, liveSuccessors) };
        }
        // TLC's ModelChecker#doNextFailed prints nothing for a StackOverflowError or an OutOfMemoryError once an error state is set.
        if (isVirtualMachineError(error)) return { kind: "failed", callStack: undefined };
        if (!(error instanceof TlaEvaluationError)) throw error;
        return { kind: "failed", callStack: getLiveCallStack(error, index, liveSuccessors) };
      }
    });
  const isSeenFingerprint = (hash: number, first: number, second: number) =>
    exploredTable === undefined &&
    storedFingerprints !== undefined &&
    findFingerprintIndex(seenStates, hash, storedFingerprints, first, second) !== -1;
  const expandState = (
    index: number,
    liveSuccessors: LiveSuccessor[],
    visitTaken: ReturnType<SuccessorWorkers["take"]>,
  ) => {
    // Deviation from TLC: DiskStateQueue reads the states it spills to disk back without their values' cost models, so TLC charges nothing to those values.
    const state = states[index];
    const sourceState = stateWriter && search.getGraphState(state, depths[index]);
    const writeUnsatisfied =
      sourceState && options.dump?.constrained
        ? (successor: Value[], conjunct: Expression, action?: SpecAction) =>
            stateWriter?.writeConstrained(
              sourceState,
              search.getGraphState(successor, depths[index] + 1),
              action && getGraphAction(action),
              describeRange(conjunct),
            )
        : undefined;
    const onSuccessor = (successor: Successor, action: SpecAction | undefined) => {
      try {
        outcome = visitSuccessor(index, successor, liveSuccessors, sourceState, action);
      } catch (error) {
        if (isVirtualMachineError(error)) {
          outcome = reportVirtualMachineError(error, index, liveSuccessors);
          return true;
        }
        if (!(error instanceof TlaEvaluationError)) throw error;
        if (is174 && !(error instanceof TlaHeadedError)) {
          const replay = captureOutput(() => replayNext(index));
          outcome = createFailureResult(
            new TlaEvaluationError(`${getWrappedException(error)}${error.message}`, error),
            withTrailingOutput({ trace: [] }, replay.lines),
            { phase: "next", ...replay.result },
          );
          return true;
        }
        const behavior = traces.getTrace(index, successor, {
          isPrintedOnly: true,
          isRebuildFailureKept: true,
        });
        const replay = replayFailedSuccessor(index, liveSuccessors);
        const failure = createReplayedFailure(error, behavior, replay, {
          phase: "next",
          ...replay.result,
        });
        outcome = replay.isOverflowed ? reportFailureThenOverflow(failure, index) : failure;
      }
      return outcome !== undefined;
    };
    const successorCount = visitTaken
      ? visitTaken(
          (successor) => onSuccessor(successor, undefined),
          () => {
            runtime.generatedStates++;
            current.candidateLevel = depths[index] + 1;
          },
        )
      : forEachActionSuccessor(state, writeUnsatisfied, onSuccessor);
    current.isExpanding = false;
    const result = outcome;
    if (result?.violation && !is174) {
      const live = addReportedLiveState(index, liveSuccessors, sourceState, IS_NOT_EXPANDED);
      const report = live.result;
      return {
        ...result,
        violation: withTrailingOutput(result.violation, live.lines),
        // TLC adds the state to the behavior graph before it reports the coverage.
        coverage: getCoverage(),
        ...(report.kind === "added" &&
          report.additional && { additionalViolation: report.additional }),
        ...(report.kind === "failed" && report.callStack && { liveCallStack: report.callStack }),
      };
    }
    if (result) return result;
    if (successorCount === 0 && config.checkDeadlock) {
      const deadlock = reportViolation("deadlock", {
        name: "deadlock",
        ...traces.getStateTrace(index),
      });
      const live = addReportedLiveState(index, liveSuccessors, sourceState, IS_EXPANDED);
      const violation = deadlock.violation && withTrailingOutput(deadlock.violation, live.lines);
      const report = live.result;
      if (report.kind === "continued") {
        if (violation) reportContinuedViolation("deadlock", violation);
        return report.failure;
      }
      const counted = withOutDegrees(
        { ...deadlock, violation, coverage: getCoverage() },
        report.kind === "failed" ? getFailureOutDegrees() : getPartialOutDegrees(),
      );
      if (report.kind === "added" && report.additional) {
        return { ...counted, additionalViolation: report.additional };
      }
      return report.kind === "failed" && report.callStack
        ? { ...counted, liveCallStack: report.callStack }
        : counted;
    }
    try {
      return addLiveState(index, liveSuccessors, sourceState, IS_EXPANDED);
    } catch (error) {
      return reportLiveFailure(error, index, liveSuccessors);
    }
  };
  const getStutteringWarning = () => {
    const name = config.specification;
    const book =
      "(compare Chapter 8, page 87ff of Specifying Systems at https://lamport.azurewebsites.net/tla/book.html).";
    if (name === undefined) {
      return {
        code: MESSAGE_CODE.noSpecificationButProperty,
        text: `The stuttering counterexample above may be caused by the absence of a behavior specification (SPECIFICATION). Only INIT and NEXT have been provided, so TLC permits infinite stuttering. To rule out such counterexamples, use SPECIFICATION Spec, with Spec asserting a suitable fairness constraint ${book}`,
      };
    }
    const definition = getDefinition(getRootKey(name, environment), environment);
    // Liveness#printStutteringCounterExampleWarning locates the root's OpDefNode, which SANY builds on the INSTANCE that substitutes into the definition.
    const range = definition && (getInstanceFrame(definition.body) ?? definition).location.range;
    if (spec.temporals.length > 0 || !range) return undefined;
    return {
      code: MESSAGE_CODE.noFairnessButProperty,
      text: `The stuttering counterexample above may be caused by the absence of a fairness constraint in the behavior specification ${name} defined at ${formatRange(range)}. To rule out such counterexamples, conjoin a suitable fairness constraint to ${name} ${book}`,
    };
  };
  const toLivenessFailure = (error: TlaEvaluationError) =>
    setExitCode(toUnexpectedError(error), EXIT_STATUS.abort);
  const getLassoSteps = (path: number[]) => {
    try {
      return traces.getPathSteps(path);
    } catch (error) {
      if (!(error instanceof TlaEvaluationError)) throw error;
      throw toLivenessFailure(error);
    }
  };
  // Deviation from TLC: LiveWorker#printTrace rebuilds a lasso's states with no worker id, so Trace in the next-state relation fails past the initial state with an ArrayIndexOutOfBoundsException.
  const reportLasso = (checker: LivenessChecker, lasso: Lasso) => {
    const path = [...lasso.prefix, ...lasso.cycle];
    const loopStart = lasso.prefix.length;
    const steps = getLassoSteps(path);
    const traced = traceLasso(checker, steps, path, loopStart, loopStart);
    const properties = traced.properties;
    const trace = traced.behavior.trace;
    const cycleStart = path[loopStart];
    const cycleEnd = path[path.length - 1];
    const lastState = steps[steps.length - 1].state;
    const isStuttering = cycleStart === cycleEnd;
    const reportUnrecoveredLoop = (traceOutput: OutputLine[], error: TlaEvaluationError) => {
      options.onProgress?.({
        kind: "violation",
        status: "property-violation",
        violation: {
          name: properties[0],
          properties,
          trace,
          traceOutput,
          loopStart: undefined,
        },
      });
      throw toLivenessFailure(error);
    };
    const findLoop = () => {
      try {
        return captureOutput(
          () =>
            traces.findStepAction(
              cycleEnd,
              lastState,
              steps.length,
              fingerprintStates[cycleStart],
              {
                isHeld: false,
              },
            ).action,
        );
      } catch (error) {
        if (!(error instanceof TlaEvaluationError)) throw error;
        return reportUnrecoveredLoop([], error);
      }
    };
    const loop = isStuttering ? { result: undefined, lines: [] } : findLoop();
    const back =
      isStuttering || loop.result
        ? undefined
        : traces.findSuccessorWithFingerprint(lastState, cycleEnd, steps.length, cycleStart);
    if (!isStuttering && !loop.result && !back) {
      reportUnrecoveredLoop(loop.lines, new TlaEvaluationError(NEXT_RECOVERY_FAILURE));
    }
    return reportViolation(
      "liveness-violation",
      {
        name: properties[0],
        properties,
        trace,
        traceOutput: loop.lines,
        loopStart,
        loopLabel: loop.result && getActionLabel(loop.result, { version: options.version }),
        warning: isStuttering && lasso.isCycleConstrained ? getStutteringWarning() : undefined,
      },
      getStepState,
      () =>
        isStuttering
          ? getStepAction(trace[trace.length - 1])
          : loop.result
            ? toActionValue(loop.result)
            : createActionRecord(back?.action),
    );
  };
  const hasPeriodicWork =
    isPeriodic || config.periodic !== undefined || options.onProgress !== undefined;
  const periodic = createPeriodicWork();
  const findPeriodicResult = (name: string) => {
    try {
      if (!search.findFalsePeriodic()) return undefined;
    } catch (error) {
      const failure = toProgramError(error, environment.runtimeModules);
      if (!(failure instanceof TlaEvaluationError)) throw failure;
      return createFailureResult(setExitCode(toUnexpectedError(failure), EXIT_STATUS.error), {
        trace: [],
      });
    }
    return createResult("periodic-violation", { name, trace: [] });
  };
  const adoptTypedSearch = (searched: TypedResult) => {
    runtime.generatedStates = searched.generatedStates;
    runtime.distinctStates = searched.distinctStates;
    runtime.queueSize = searched.queuedStates;
    runtime.diameter = searched.depth;
    outDegrees.splice(0, outDegrees.length, ...searched.outDegrees);
    newStateCount = 0;
    hasExcludedState = search.isConstrained;
  };
  const addTypedStep = (parentIndex: number, step: TypedStep) => {
    const existing = lookUpSuccessor(states[parentIndex], step.successor).existing;
    if (existing !== -1) return existing;
    visitSuccessor(parentIndex, step.successor, [], undefined, step.action);
    return states.length - 1;
  };
  const reportTypedPath = (searched: TypedResult) => {
    const path = searched.deadlock ?? searched.violation;
    const initialIndex = path ? states.findIndex((state) => path.isPathState(0, state)) : -1;
    if (!path || initialIndex === -1) return undefined;
    const steps: TypedStep[] = [];
    const getLastState = () => steps.at(-1)?.successor.state ?? states[initialIndex];
    for (let position = 1; position === steps.length + 1 && position < path.length; position++) {
      canonicalizeState(getLastState());
      forEachActionSuccessor(getLastState(), undefined, (successor, action) => {
        if (!path.isPathState(position, successor.state)) return false;
        steps.push({ successor, action });
        return true;
      });
    }
    const isRebuilt = steps.length === path.length - 1;
    const violating = searched.violation && isRebuilt ? steps.pop() : undefined;
    if (violating && isCanonicalizedFirst) canonicalizeState(violating.successor.state);
    const isViolatingSeen = searched.violation?.isStateSeen;
    const violatedInvariant =
      violating &&
      !isViolatingSeen &&
      search.findViolatedInvariant(violating.successor.state, getLastState());
    const violatedProperty =
      violating &&
      !violatedInvariant &&
      search.findViolatedActionProperty(getLastState(), violating.successor.state);
    const violated = violatedInvariant || violatedProperty;
    const isDeadlocked =
      searched.deadlock !== undefined &&
      isRebuilt &&
      forEachActionSuccessor(getLastState(), undefined, () => true) === 0;
    if (!isDeadlocked && !violated) return undefined;
    const parentIndex = steps.reduce(addTypedStep, initialIndex);
    adoptTypedSearch(searched);
    Object.assign(current, { index: parentIndex, candidate: undefined, isExpanding: true });
    if (violating && violated) {
      const found = lookUpSuccessor(states[parentIndex], violating.successor);
      unstoredFingerprint = found.isInModel ? found.fingerprintState : undefined;
      current.candidate = violating.successor.state;
      current.candidateLevel = depths[parentIndex] + 1;
      return withOutDegrees(
        reportViolation(violatedInvariant ? "invariant-violation" : "liveness-violation", {
          name: violated.name,
          ...getViolationTrace(
            parentIndex,
            violating.successor,
            found.isInModel && !isViolatingSeen,
            violating.action,
          ),
        }),
      );
    }
    return expandState(parentIndex, [], undefined);
  };
  const adoptTypedLasso = (
    searched: TypedResult,
  ): (Lasso & Pick<TypedResult, "graphStates">) | undefined => {
    if (searched.lasso === undefined) return undefined;
    const steps = new Map<number, TypedStep>();
    for (const entry of searched.lasso.states) {
      const initial = entry.parent === -1 ? states.find(entry.isState) : undefined;
      if (initial) {
        steps.set(entry.index, {
          successor: { state: initial, action: undefined },
          action: undefined,
        });
      }
      const parent = steps.get(entry.parent)?.successor.state;
      if (!parent) continue;
      canonicalizeState(parent);
      forEachActionSuccessor(parent, undefined, (successor, action) => {
        if (!entry.isState(successor.state)) return false;
        steps.set(entry.index, { successor, action });
        return true;
      });
    }
    if (steps.size !== searched.lasso.states.length) return undefined;
    const indexes = new Map<number, number>();
    for (const entry of searched.lasso.states) {
      const step = steps.get(entry.index);
      const parent = indexes.get(entry.parent);
      indexes.set(
        entry.index,
        step === undefined || parent === undefined
          ? states.findIndex(entry.isState)
          : addTypedStep(parent, step),
      );
    }
    adoptTypedSearch(searched);
    const getIndexes = (path: number[]) => path.map((index) => indexes.get(index) ?? -1);
    return {
      prefix: getIndexes(searched.lasso.prefix),
      cycle: getIndexes(searched.lasso.cycle),
      isCycleConstrained: searched.lasso.isCycleConstrained,
      graphStates: searched.graphStates,
    };
  };
  const typedPath = typed && reportTypedPath(typed);
  if (typedPath) return typedPath;
  let typedLasso = typed && adoptTypedLasso(typed);
  // TLC's workers race, so tla-ts expands every state on the first worker, and the other workers keep the registers that TLC's main thread sets in every worker.
  const idleWorker = {
    registers: new Map(runtime.registers),
    namedRegisters: new Map(runtime.namedRegisters),
    possibleCounts: new Map(runtime.possibleCounts),
  };
  runtime.idleWorker = idleWorker;
  // TLC's periodic work, liveness checks and postconditions run on threads that aren't workers, where TLCGetSet#TLCSet sets every worker's register.
  const setEveryWorkerRegister = (key: number | string, value: Value) => {
    for (const worker of [runtime, idleWorker]) {
      if (typeof key === "number") worker.registers.set(key, value);
      else worker.namedRegisters.set(key, value);
    }
  };
  const provableTries =
    environment.runtimeModules.size > 0 &&
    (!isNextSplit || isOrderPrinted) &&
    !coverage &&
    !stateWriter &&
    !liveness &&
    !search.isConstrained &&
    !search.isSymmetric &&
    !hasGivenView(options, config, search) &&
    !hasPostconditions &&
    !options.isContinued &&
    config.properties.length === 0 &&
    (options.runtimeInvariants ?? []).length === 0 &&
    config.periodic === undefined
      ? COUNTER_TRIES
      : 0;
  const counterTries: CounterTries = { left: provableTries, failed: [] };
  const clockCounterTries: CounterTries = {
    left: clockCover === undefined ? 0 : provableTries,
    failed: [],
  };
  const orderCounterTries: CounterTries = {
    left: isOrderPrinted ? provableTries : 0,
    failed: [],
  };
  const runAside = <Result>(run: () => Result) => {
    const rankedCount = getRankedCount();
    const askedCount = options.hostKeys?.length ?? 0;
    return captureOutput(() => {
      try {
        return run();
      } finally {
        truncateStringOrder(rankedCount);
        options.hostKeys?.splice(askedCount);
      }
    });
  };
  const canGoOn = (counter: Counter, state: Value[]) =>
    runAside(() =>
      isEndlessAnytime(counter, state, (start, visit) => {
        forEachSuccessor(next, start, environment, visit, spec.scope);
      }),
    ).result;
  const findUntriedCounter = (parent: Value[], state: Value[], failed: readonly Counter[]) => {
    const hasFailed = (counter: Counter) =>
      failed.some((failedCounter) => isSameNumber(failedCounter, counter));
    const counter = findCounter(parent, state);
    if (counter !== undefined) {
      return hasFailed(counter) ? undefined : { counter, before: parent, after: state };
    }
    if (clockCover === undefined) return undefined;
    const before = hideClockBounds(parent);
    const after = hideClockBounds(state);
    const timed = findCounter(before, after);
    return timed !== undefined && !hasFailed(timed) && canGoOn(timed, state)
      ? { counter: timed, before, after }
      : undefined;
  };
  const getHeap = (state: Value[]) =>
    environment.runtimeModules.has("ESNative")
      ? evaluate(LOWERED_HEAP, getContext(environment, state, undefined))
      : state[0];
  const runProof = (
    counter: Counter,
    first: number,
    proving: Environment,
    expand: CounterSearch["expand"],
  ): CounterProof => {
    const invariants = config.invariants.map((name) =>
      createIdentifier(getRootKey(name, environment)),
    );
    const proved = runAside(() =>
      proveCounter(counter, {
        roots: states.slice(first).map((state, offset) => ({
          state,
          level: depths[first + offset],
        })),
        expand,
        isViolated: (state) =>
          invariants.some(
            (invariant) =>
              !expectBooleanBody(
                evaluate(invariant, getContext(proving, state, undefined)),
                invariant,
              ),
          ),
        isDeadlockChecked: config.checkDeadlock,
        createCover: clockCover && createClockCover,
      }),
    );
    return proved.lines.length > 0 ? { kind: "unproved" } : proved.result;
  };
  const runTrial = (counter: Counter, first: number, proving: Environment, triedStates: number) => {
    const tried = new Map<Expression, Map<string, Set<Value>>>();
    const calls = nextActions.filter((action) => {
      let isUntried = !tried.has(action.expression);
      const triedValues = tried.get(action.expression) ?? new Map<string, Set<Value>>();
      tried.set(action.expression, triedValues);
      for (const [name, value] of action.context) {
        const values = triedValues.get(name) ?? new Set();
        isUntried ||= !values.has(value);
        triedValues.set(name, values.add(value));
      }
      return isUntried;
    });
    return runtime.runWithoutNotes(() =>
      runProof(
        counter,
        first,
        proving,
        (unknownStates, _levels, position, _isSeen, onSuccessor) => {
          if (position >= triedStates) return 0;
          let count = 0;
          for (const call of calls) {
            count += forEachSuccessor(
              call.expression,
              unknownStates[position],
              proving,
              (successor) => {
                onSuccessor(successor);
                return false;
              },
              call.scope,
            );
          }
          return count;
        },
      ),
    );
  };
  const proveIn = (proving: Environment, counter: Counter, first: number): CounterProof => {
    if (runTrial(counter, first, proving, 1).kind === "unproved") return { kind: "unproved" };
    const isParallel = isWorkerStartDue || successorWorkers !== undefined;
    successorWorkers?.stop();
    successorWorkers = undefined;
    let proofWorkers: SuccessorWorkers | undefined;
    try {
      const proof = runProof(
        counter,
        first,
        proving,
        (unknownStates, levels, position, isSeen, onSuccessor) => {
          if (isParallel && proving === environment) {
            proofWorkers ??= startWorkers(position, unknownStates, levels, LEAST_WAITING_IN_PROOF);
          }
          const visitTaken = proofWorkers?.take(position, isSeen);
          const visit = (successor: Successor) => {
            onSuccessor(successor);
            return false;
          };
          return visitTaken
            ? visitTaken(visit, () => onSuccessor(undefined))
            : forEachSuccessor(next, unknownStates[position], proving, visit, spec.scope);
        },
      );
      return proof.kind === "proved" &&
        proof.fault !== undefined &&
        runTrial(counter, first, proving, Infinity).kind === "unproved"
        ? { kind: "unproved" }
        : proof;
    } finally {
      proofWorkers?.stop();
      isWorkerStartDue = isParallel;
    }
  };
  const proveEndlessCounter = (counter: Counter, first: number): CounterProof => {
    const proof = proveIn(environment, counter, first);
    if (proof.kind === "proved") return proof;
    const fullForm = createFullFormEnvironment(environment);
    return fullForm === undefined ? proof : proveIn(fullForm, counter, first);
  };
  const proveWithoutFault = (counter: Counter, first: number): CounterProof => {
    const proof = runtime.runWithoutNotes(() => proveEndlessCounter(counter, first));
    return proof.kind === "proved" && proof.fault === undefined
      ? proveEndlessCounter(counter, first)
      : { kind: "unproved" };
  };
  const expandQueued = (index: number) => {
    checkStored(kept.count, states.length);
    current.index = index;
    current.candidate = undefined;
    runtime.queueSize = states.length - index - 1;
    current.isExpanding = true;
    const liveSuccessors: LiveSuccessor[] = [];
    const generated = runtime.generatedStates;
    const visitTaken = successorWorkers?.take(
      index,
      isLookupByFingerprint ? isSeenFingerprint : undefined,
    );
    try {
      return expandState(index, liveSuccessors, visitTaken);
    } catch (error) {
      if (!(error instanceof TlaEvaluationError) && !isVirtualMachineError(error)) throw error;
      const failure = getSplitFailure(error, index);
      return failure instanceof TlaIncompleteSuccessorError
        ? reportIncompleteSuccessor(index, failure, liveSuccessors)
        : reportNextStateFailure(failure, index, liveSuccessors, generated);
    }
  };
  const replayCounterFault = (first: number, fault: CounterFault) => {
    clockCover = undefined;
    let index = first + fault.root;
    for (const step of fault.steps) {
      const state = states[index];
      let position = 0;
      let taken: Successor | undefined;
      forEachSuccessor(
        next,
        state,
        environment,
        (successor) => {
          if (position === step) taken = successor;
          return position++ === step;
        },
        spec.scope,
      );
      if (taken === undefined) throw new TlaCounterProofError();
      const existing = lookUpSuccessor(state, taken).existing;
      const stopped =
        existing === -1 ? visitSuccessor(index, taken, [], undefined, undefined) : undefined;
      if (stopped) return stopped;
      index = existing === -1 ? states.length - 1 : existing;
    }
    const faulted = expandQueued(index);
    if (faulted === undefined) throw new TlaCounterProofError();
    return faulted;
  };
  const workersDueAt = loadedFrom === undefined ? undefined : 2 * clock.now() - loadedFrom;
  let isTierDue = isTierDeferred && isTierSearchable && !options.isContinued;
  const isTierWorthwhile = (index: number) =>
    index > 0 &&
    runtime.generatedStates >= MINIMUM_INTERPRETED_STATES &&
    ((states.length - index) * runtime.generatedStates) / index >= MINIMUM_REMAINING_STATES;
  const searchRestOnTier = (): CheckResult | undefined => {
    Object.assign(current, { index: -1, candidate: undefined, isExpanding: false });
    isTypedInitialReported = true;
    typedPeriodic = periodic;
    const searched = getAcceptedSearch(runTypedSearch());
    if (searched === undefined) return undefined;
    if (!searched.deadlock && !searched.violation && !searched.lasso) {
      runtime.setEveryWorkerRegister = setEveryWorkerRegister;
      return finishTypedSearch(searched);
    }
    const reported = reportTypedPath(searched);
    if (reported) return reported;
    typedLasso = adoptTypedLasso(searched);
    return typedLasso && liveness && isTypedLassoPeriodic
      ? reportLasso(liveness, typedLasso)
      : undefined;
  };
  const parallelDueAt =
    startParallel === undefined || loadTime === undefined ? undefined : clock.now() + loadTime;
  let levelEnd = 0;
  let stateCount = 0;
  let generatedStates = 0;
  let startedWorkers: StartedWorkers | undefined;
  const startWorkersAt = (index: number) => {
    const start = startParallel;
    if (start === undefined || getUnorderedString() !== undefined) return;
    startParallel = undefined;
    startedWorkers = start({
      search,
      environment,
      runtimeInvariants: specification.runtimeInvariants,
      states: states.slice(0, stateCount),
      fingerprintStates: fingerprintStates.slice(0, stateCount),
      start: index,
      end: levelEnd,
      depth: depths[index],
      generatedStates,
      initialStates,
      outDegrees,
      progressDelay: Math.max(periodic.at - clock.now(), 0),
    });
  };
  const startWorkersWhenDue = (index: number) => {
    if (parallelDueAt === undefined || clock.now() >= parallelDueAt) startWorkersAt(index);
  };
  interruptStep = () => {
    iterationsLeft = INTERRUPTED_ITERATIONS;
    if (startedWorkers) startedWorkers.reportDueProgress();
    else if (levelEnd - current.index >= 2) startWorkersWhenDue(current.index);
  };
  const joinWorkers = (workers: StartedWorkers, step?: FinishedStep) => {
    for (const list of [states, fingerprintStates, parents, actions, stepActions, depths]) {
      list.length = 0;
    }
    deferredCanonicalizer = undefined;
    return workers.join(step);
  };
  const shareLevel = (index: number) => {
    if (index === levelEnd) {
      stayForUnorderedString();
      levelEnd = states.length;
    }
    stateCount = states.length;
    generatedStates = runtime.generatedStates;
    if (levelEnd - index < 2) return;
    startWorkersWhenDue(index);
  };
  const finishStep = (index: number) => {
    if (outcome?.failure?.message === STACK_OVERFLOW_MESSAGE) {
      startWorkersAt(index);
      return startedWorkers?.handOver() ?? outcome;
    }
    if (outcome) {
      startedWorkers?.stop();
      startParallel = undefined;
      return outcome;
    }
    if (startedWorkers === undefined) return undefined;
    return joinWorkers(startedWorkers, {
      states: states.slice(stateCount),
      fingerprintStates: fingerprintStates.slice(stateCount),
      generated: runtime.generatedStates - generatedStates,
    });
  };
  const searchQueue = () => {
    for (
      let index = typedLasso ? states.length : 0;
      index < states.length && !runtime.isStopped;
      index++
    ) {
      if (isTierDue && isTierWorthwhile(index)) {
        isTierDue = false;
        const finished = searchRestOnTier();
        if (finished || typedLasso) return finished;
      }
      if (startParallel) shareLevel(index);
      if (startedWorkers) return joinWorkers(startedWorkers);
      if (
        isWorkerStartDue &&
        states.length - index > 1 &&
        (workersDueAt === undefined || clock.now() >= workersDueAt)
      ) {
        isWorkerStartDue = false;
        successorWorkers = startWorkers(index, states, depths, options.workers ?? 1);
        if (successorWorkers !== undefined && isLookupByFingerprint) {
          if (
            storedFingerprints === undefined ||
            2 * states.length + 2 > storedFingerprints.length
          ) {
            const grown = new Int32Array(Math.max(1024, 2 * states.length + 2));
            if (storedFingerprints !== undefined) grown.set(storedFingerprints);
            storedFingerprints = grown;
          }
          for (let position = 0; position < states.length; position++) {
            writeStoredFingerprint(position);
          }
        }
      }
      const generated = runtime.generatedStates;
      outcome = expandQueued(index);
      const result = finishStep(index);
      if (result) return result;
      outDegrees[getOutDegreeBucket()]++;
      const isCounted =
        runtime.generatedStates - generated >= COUNTED_SUCCESSORS ||
        runtime.generatedStates >= COUNTED_STATES;
      const isClockCounted =
        clockCounterTries.left > 0 &&
        runtime.generatedStates >= COUNTED_CLOCK_STATES &&
        clockCover?.hasStates() === true;
      const earlyTries = isClockCounted ? clockCounterTries : orderCounterTries;
      const tries = isCounted ? counterTries : earlyTries;
      const isTryDue =
        isCounted || isClockCounted || runtime.generatedStates >= COUNTED_ORDER_STATES;
      if (newStateCount > 0 && isTryDue && tries.left > 0) {
        tries.left--;
        for (let position = states.length - newStateCount; position < states.length; position++) {
          const found = findUntriedCounter(states[index], states[position], tries.failed);
          if (found === undefined) continue;
          const counter = found.counter;
          const proof = isOrderPrinted
            ? proveWithoutFault(counter, index + 1)
            : proveEndlessCounter(counter, index + 1);
          if (proof.kind === "proved" && proof.fault !== undefined) {
            return replayCounterFault(index + 1, proof.fault);
          }
          if (proof.kind === "proved") {
            options.onProgress?.({
              kind: "endless-counter",
              name: getCounterName(getHeap(found.before), getHeap(found.after)),
              isCountingUp: counter.step > 0,
            });
            return createResult("success");
          }
          tries.failed.push(counter);
          if (tries.failed.length === MOST_TRIED_COUNTERS) {
            tries.left = 0;
            break;
          }
        }
      }
      newStateCount = 0;
      checkSearchLength(runtime.generatedStates);
      if (hasPeriodicWork && clock.now() >= periodic.at) {
        runtime.setEveryWorkerRegister = setEveryWorkerRegister;
        const lasso =
          isPeriodic && liveness ? findPeriodicViolation(periodic, liveness) : undefined;
        if (liveness && lasso) return reportLasso(liveness, lasso);
        const periodicResult =
          config.periodic === undefined ? undefined : findPeriodicResult(config.periodic);
        if (periodicResult) return periodicResult;
        const isCoverageDue = options.coverage !== undefined && periodic.coverageCount === 0;
        periodic.coverageCount = isCoverageDue
          ? Math.trunc(options.coverage ?? 0)
          : periodic.coverageCount - 1;
        const progress = createResult("success");
        options.onProgress?.({
          kind: "progress",
          statistics: {
            ...progress,
            // TLC reports progress while its worker expands the next state, which has left the queue.
            queuedStates: Math.max(progress.queuedStates - 1, 0),
            coverage: isCoverageDue ? progress.coverage : undefined,
          },
        });
        periodic.at = clock.now() + PROGRESS_INTERVAL;
        runtime.setEveryWorkerRegister = undefined;
      }
    }
    return undefined;
  };
  const searched = (() => {
    try {
      return searchQueue();
    } catch (error) {
      startedWorkers?.stop();
      throw error;
    } finally {
      successorWorkers?.stop();
      kept.release();
    }
  })();
  if (searched) return searched;
  stayForUnorderedString();

  current.index = -1;
  current.candidate = undefined;
  runtime.setEveryWorkerRegister = setEveryWorkerRegister;
  const finalLiveness = options.livenessCheck === "off" ? undefined : liveness;
  if (finalLiveness) {
    options.onProgress?.({
      kind: "liveness-started",
      branches: finalLiveness.branches,
      isComplete: true,
      states: typedLasso ? typedLasso.graphStates : getGraphStates(finalLiveness),
      statistics: createResult("success"),
    });
  } else if (liveness) {
    options.onProgress?.({ kind: "liveness-skipped", statistics: createResult("success") });
  }
  const lasso = typedLasso ?? finalLiveness?.findViolation();
  if (finalLiveness && lasso) return reportLasso(finalLiveness, lasso);

  if (finalLiveness) options.onProgress?.({ kind: "liveness-finished" });
  return (
    checkFinalPostconditions(outDegrees) ??
    (continuedStatus ? withOutDegrees(createResult(continuedStatus)) : createSuccess())
  );
};
