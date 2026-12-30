import type { CheckOptions, CheckResult, CheckStatus, TraceStep } from "./check";
import { getFailureExitCode } from "./check-failure";
import { getField } from "./endless-counter";
import {
  isStackOverflow,
  TlaEvaluationError,
  TlaPlaceTestError,
  TlaStackOverflowError,
  TlaTraceError,
  toProgramError,
} from "./errors";
import { evaluate } from "./evaluate";
import { fingerprintModelState, getModelStateHash, isSameState } from "./fingerprints";
import { checkObserved, isPlainObject, matchesValue } from "./observed-values";
import {
  addProgramValues,
  createTypedAlias,
  findIncomparable,
  matchesProgramValue,
} from "./program-values";
import { getRootKey } from "./root-key";
import { type CliSettings, findAssumptionViolation, getContext, prepareSearch } from "./search";
import {
  getActionLabel,
  getActionSignature,
  getStepName,
  type SpecAction,
} from "./spec-description";
import { forEachInitialState, forEachSuccessor } from "./successors";
import { getFailureMessage } from "./tlc/messages";
import { getCheckerConfigStrings } from "./tlc/tlc-operators";
import { PLACE_OPERATORS } from "./typescript/spec/library";
import { formatValue, type Value } from "./values";

/** The variables of a state where every key is a variable of the spec, and otherwise a state with the action that reached it. */
export type ObservedStep =
  | Record<string, unknown>
  | { state?: Record<string, unknown>; action?: string };

export interface TraceMismatch {
  /** The index in the trace of the first step that the spec doesn't allow. */
  step: number;
  /** "action" where the step names an action and that action doesn't reach it. */
  reason: "initial-state" | "transition" | "action";
  /** The variables that the step observed. */
  state: Record<string, unknown>;
  action: string | undefined;
  message: string;
  /** A behavior of the spec that matches every step before this one. */
  trace: TraceStep[];
}

interface ReadStep {
  state: Record<string, unknown>;
  action: string | undefined;
}

interface TraceNode {
  state: Value[];
  record: Record<string, Value>;
  /** Undefined for an initial state, and for a step that changes nothing. */
  action: SpecAction | undefined;
  /** The name of the action that the successor took within a larger one. */
  name: string | undefined;
  predecessor: TraceNode | undefined;
  level: number;
}

interface PlaceTest {
  step: number;
  text: string;
}

interface ClosestState {
  text: string;
  misses: number;
}

const isWrapperKey = (key: string) => key === "state" || key === "action";

const readStep = (
  step: unknown,
  index: number,
  variables: ReadonlySet<string>,
  isImportHidden: boolean,
): ReadStep => {
  if (!isPlainObject(step)) {
    throw new TlaTraceError(
      `Step ${index} of the trace isn't an object of variables, or { state, action }`,
    );
  }
  const createVariableError = (name: string) =>
    new TlaTraceError(
      `Step ${index} of the trace holds ${JSON.stringify(name)}, which isn't a variable of the spec. Its variables are ${[...variables].join(", ")}.${isImportHidden ? " tla-ts can't compare the variables of imported files here, because the compiled source, its modules or its config changed after compile(). Make those changes in the program's files instead, then compile again." : ""} A step is an object of variables, or { state, action }.`,
    );
  const unknown = Object.keys(step).filter((key) => !variables.has(key));
  const isWrapped = unknown.length > 0 && Object.keys(step).every(isWrapperKey);
  if (unknown.length > 0 && !isWrapped) {
    throw createVariableError(unknown.find((key) => !isWrapperKey(key)) ?? unknown[0]);
  }
  const state = isWrapped ? (step.state ?? {}) : step;
  const action = isWrapped ? step.action : undefined;
  if (!isPlainObject(state)) {
    throw new TlaTraceError(
      `The state of step ${index} of the trace isn't an object of variables, and the spec has no variable named state`,
    );
  }
  if (action !== undefined && typeof action !== "string") {
    throw new TlaTraceError(
      `The action of step ${index} of the trace isn't a string, and the spec has no variable named action`,
    );
  }
  for (const [name, value] of Object.entries(state)) {
    if (!variables.has(name)) throw createVariableError(name);
    checkObserved(value, `The variable ${name} in step ${index} of the trace`);
  }
  return { state, action };
};

const getTakenName = (node: TraceNode) => {
  if (node.action === undefined) return undefined;
  return node.name === undefined || node.name === node.action.name
    ? getStepName(node.action) && getActionSignature(node.action)
    : node.name;
};

const isNamed = (node: TraceNode, name: string) =>
  node.action?.name === name || node.name === name || getTakenName(node) === name;

const formatShown = (shown: Value, typed: Value | undefined) => {
  const text = formatValue(shown);
  const incomparable = findIncomparable(typed);
  if (incomparable !== undefined) return `${text} (tla-ts can't compare ${incomparable})`;
  const type = getField(typed, "type");
  return typeof shown === "string" && type !== undefined && type !== "string"
    ? `${text} (${type})`
    : text;
};

const describeSource = (node: TraceNode) => {
  if (node.predecessor === undefined) return "an initial state has";
  if (node.action === undefined) return "a step that changes nothing keeps";
  return `${getTakenName(node) ?? "a step"} ${node.state === node.predecessor.state ? "keeps" : "reaches"}`;
};

const getPath = (last: TraceNode | undefined) => {
  const path: TraceNode[] = [];
  for (let node = last; node !== undefined; node = node.predecessor) path.push(node);
  return path.reverse();
};

/** Follows every behavior of the spec that agrees with the trace, one state or one unchanged state for each step. */
export const validateTrace = (
  options: CheckOptions & CliSettings,
  trace: readonly ObservedStep[],
): CheckResult => {
  if (!Array.isArray(trace)) throw new TlaTraceError("The trace isn't an array of steps");
  if (trace.length === 0) {
    throw new TlaTraceError("The trace holds no steps, so it says nothing about the spec");
  }
  const isProgram = options.preparedModules !== undefined;
  const prepared = prepareSearch(
    isProgram && typeof options.source === "string"
      ? addProgramValues(options, options.source)
      : options,
    getCheckerConfigStrings(options.seed ?? 0n),
  );
  const environment = prepared.environment;
  const runtime = environment.runtime;
  const search = prepared.search;
  const spec = search.spec;
  const init = spec.init;
  if (init === undefined) {
    throw new TlaTraceError("The spec has no initial states, so it has no behavior to compare");
  }
  const programAlias = isProgram ? prepared.config.alias : undefined;
  const typedAlias = programAlias && createTypedAlias(programAlias, environment);
  const placeTestBody = isProgram
    ? environment.definitions.get(`${PLACE_OPERATORS.found}@ProgramCode`)?.body
    : undefined;
  const order = search.getTlcOrder();
  const actions = prepared.getDescription().actions;
  const hasName = (action: SpecAction, name: string) =>
    action.name === name || getActionSignature(action) === name;
  let steps: ReadStep[] = [];
  let source: TraceNode | undefined;
  let visited: TraceNode | undefined;
  let candidate: Value[] | undefined;
  let frontier: TraceNode[] = [];
  let nodesByHash = new Map<number, TraceNode[]>();
  let closest: ClosestState | undefined;
  let violated: string | undefined;
  let placeTest: PlaceTest | undefined;

  const getSteps = (last: TraceNode | undefined) =>
    getPath(last).map((node): TraceStep => ({
      action: node.name,
      label:
        node.action === undefined
          ? node.predecessor && "Stuttering"
          : getActionLabel(node.action, { version: options.version }),
      state: node.record,
    }));
  const createResult = (
    status: CheckStatus,
    report: Partial<Pick<CheckResult, "violation" | "failure" | "mismatch">> = {},
  ): CheckResult => ({
    status,
    violation: undefined,
    failure: undefined,
    ...report,
    generatedStates: runtime.generatedStates,
    distinctStates: runtime.distinctStates,
    queuedStates: 0,
    depth: runtime.diameter,
    initialStates: undefined,
    outDegrees: undefined,
    fingerprintDistance: undefined,
  });

  runtime.isStarted = true;
  runtime.getLevel = (state) => (source?.level ?? 0) + (state === candidate ? 1 : 0);
  runtime.getCurrentState = () => source?.state;
  runtime.getBehavior = (state) => {
    const path = getPath(source).map((node) => node.state);
    return state === source?.state ? path : [...path, state];
  };

  const readSteps = (record: Record<string, Value>) => {
    const variables = new Set(Object.keys(record));
    const read = trace.map((step, index) =>
      readStep(step, index, variables, options.isImportHidden === true),
    );
    if (read[0].action !== undefined) {
      throw new TlaTraceError(
        `Step 0 of the trace names the action ${JSON.stringify(read[0].action)}, but no action reaches an initial state`,
      );
    }
    for (const [index, step] of read.entries()) {
      const name = step.action;
      if (
        name === undefined ||
        actions.some((action) => hasName(action, name)) ||
        (programAlias === undefined && environment.definitions.has(getRootKey(name, environment)))
      ) {
        continue;
      }
      const names = new Set(actions.flatMap((action) => getStepName(action) ?? []));
      throw new TlaTraceError(
        `Step ${index} of the trace names the action ${JSON.stringify(name)}, which the spec doesn't have. Its actions are ${[...names].join(", ")}.`,
      );
    }
    return read;
  };
  const visitState = (
    state: Value[],
    index: number,
    action: SpecAction | undefined,
    name: string | undefined,
  ) => {
    candidate = state;
    const record =
      programAlias === undefined
        ? search.toRecord(state)
        : search.evaluateAlias(programAlias, state, undefined);
    if (steps.length === 0) steps = readSteps(record);
    const step = steps[index];
    const node = {
      state,
      record,
      action,
      name,
      predecessor: source,
      level: (source?.level ?? 0) + 1,
    };
    if (step.action !== undefined && !isNamed(node, step.action)) return false;
    const context = getContext(environment, state, undefined);
    const typed = typedAlias && evaluate(typedAlias, context);
    const test = placeTestBody && evaluate(placeTestBody, context);
    const isEventObserved = Object.hasOwn(step.state, "event");
    if (
      typeof test === "string" &&
      test !== "" &&
      (!isEventObserved || matchesValue(step.state.event, record.event))
    ) {
      placeTest = { step: index, text: test };
      return false;
    }
    const misses = Object.keys(step.state).filter((variable) => {
      const value = typed === undefined ? record[variable] : getField(typed, variable);
      const matches = typed === undefined ? matchesValue : matchesProgramValue;
      return value === undefined || !matches(step.state[variable], value);
    });
    if (closest === undefined || misses.length < closest.misses) {
      const values = misses.map(
        (miss) =>
          `${miss} = ${Object.hasOwn(record, miss) ? formatShown(record[miss], getField(typed, miss)) : "nothing"}`,
      );
      closest = { misses: misses.length, text: `${describeSource(node)} ${values.join(", ")}` };
    }
    if (misses.length > 0) return false;
    const hash = getModelStateHash(state, order);
    if (hash === -1) fingerprintModelState(state, order);
    const nodes = nodesByHash.get(hash) ?? [];
    if (nodes.some((other) => isSameState(other.state, state))) return false;
    nodesByHash.set(hash, [...nodes, node]);
    frontier.push(node);
    runtime.distinctStates++;
    visited = node;
    violated = search.findViolatedInvariant(state)?.name;
    visited = violated === undefined ? undefined : node;
    return violated !== undefined;
  };
  const visitSuccessors = (index: number) => {
    const taken = steps[index].action;
    const possible =
      taken === undefined || programAlias === undefined
        ? actions
        : actions.filter((action) => hasName(action, taken));
    for (const action of possible) {
      if (source === undefined || violated !== undefined) return;
      const successors = forEachSuccessor(
        action.expression,
        source.state,
        environment,
        (successor) => {
          runtime.generatedStates++;
          return visitState(successor.state, index, action, successor.action);
        },
        action.scope,
      );
      const isCallIdle = successors === 0 || action.expression.kind === "Exists";
      if (
        isCallIdle &&
        programAlias !== undefined &&
        options.isService !== true &&
        taken !== undefined &&
        violated === undefined
      ) {
        visitState(source.state, index, action, action.name);
      }
    }
    if (source !== undefined && violated === undefined && taken === undefined) {
      visitState(source.state, index, undefined, undefined);
    }
  };
  const createMismatch = (index: number, last: TraceNode | undefined) => {
    const step = steps[index];
    const reason: TraceMismatch["reason"] =
      index === 0 ? "initial-state" : step.action === undefined ? "transition" : "action";
    const headline = {
      "initial-state": "Step 0 of the trace isn't an initial state of the spec",
      transition: `No step of the spec leads from step ${index - 1} of the trace to step ${index}`,
      action: `The action ${step.action} doesn't lead from step ${index - 1} of the trace to step ${index}`,
    }[reason];
    const closestText =
      closest === undefined
        ? `${step.action} can't happen after step ${index - 1}`
        : `The closest that the spec comes: ${closest.text}`;
    return createResult("trace-mismatch", {
      mismatch: {
        step: index,
        reason,
        state: step.state,
        action: step.action,
        message: `${headline}. ${closestText}.`,
        trace: getSteps(last),
      },
    });
  };
  const followTrace = () => {
    const assumption = findAssumptionViolation(prepared.specification.assumptions, environment);
    if (assumption) {
      return createResult("assumption-violation", {
        violation: { ...assumption, loopStart: undefined },
      });
    }
    for (let index = 0; index < trace.length; index++) {
      const sources = frontier;
      frontier = [];
      nodesByHash = new Map();
      closest = undefined;
      if (index === 0) {
        forEachInitialState(
          init,
          environment,
          (state) => {
            runtime.generatedStates++;
            return visitState(state, 0, undefined, undefined);
          },
          spec.scope,
          spec.initPredicates,
        );
        if (steps.length === 0) {
          throw new TlaTraceError(
            "The spec has no initial states, so it has no behavior to compare",
          );
        }
      }
      for (const node of sources) {
        source = node;
        visitSuccessors(index);
        if (violated !== undefined) break;
      }
      if (violated !== undefined) {
        return createResult("invariant-violation", {
          violation: { name: violated, trace: getSteps(visited), loopStart: undefined },
        });
      }
      if (frontier.length === 0) {
        if (placeTest !== undefined) throw new TlaPlaceTestError(placeTest.step, placeTest.text);
        return createMismatch(index, sources[0]);
      }
      runtime.diameter = index + 1;
    }
    return createResult("success");
  };

  try {
    return followTrace();
  } catch (error) {
    const programError = toProgramError(error, environment.runtimeModules);
    const failure = isStackOverflow(programError) ? new TlaStackOverflowError() : programError;
    if (!(failure instanceof TlaEvaluationError)) throw failure;
    const phase = source === undefined ? "initial" : "next";
    return createResult("error", {
      failure: {
        ...getFailureMessage(failure, phase === "next"),
        trace: getSteps(visited ?? source),
        initialState: undefined,
        exitCode: getFailureExitCode(failure, { phase }, runtime.version === "1.7.4"),
        callStack: undefined,
      },
    });
  }
};
