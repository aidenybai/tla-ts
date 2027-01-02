import {
  isVirtualMachineError,
  TlaEvaluationError,
  TlaSetBoundError,
  TlaStackOverflowError,
} from "./errors";
import { isExpressionImpure, isImpureDefinition } from "./dependencies";
import {
  getValueSources,
  isFingerprintedError,
  type CallStack,
  type Environment,
  type Scope,
} from "./evaluate";
import { freeArray } from "./free-array";
import { createWordGrower } from "./shared-slots";
import {
  compileMasks,
  MASK_WORDS,
  SOURCE_MASK,
  STATE_MASK,
  STEP_MASK,
  type MaskTerms,
} from "./live-masks";
import {
  evaluateOnLasso,
  getInterpretedAtoms,
  isUnchangedStep,
  toLiveExpression,
  type LiveAtoms,
  type ScopedExpression,
  type TemporalProperty,
} from "./liveness";
import {
  createJunction,
  createUnary,
  getSolutions,
  type LiveAction,
  type LiveEnabled,
  type LiveExpression,
  type LiveState,
  type Solution,
  type Tableau,
} from "./tableau";
import { findCallActions, type SpecAction } from "./spec-description";
import { isEnabledUnlikeSteps, isMembershipStep } from "./successors";
import type { GraphState, LivenessWriter } from "./state-graph";
import { isEvalException } from "./tlc/messages";
import { isSameState } from "./fingerprints";
import { findTraceLasso, type TraceLasso } from "./trace-liveness";
import {
  hasLazyPart,
  isEqualLikeTlc,
  isSameValue,
  setTrace,
  type Value,
  MAXIMUM_INTEGER,
} from "./values";

const IS_SEEN = true;
const IS_DOTTED = true;
const IS_NOT_SEEN = false;
const IS_NOT_DOTTED = false;

export interface LiveSuccessor<State = Value[]> {
  index: number;
  state: State;
  action?: SpecAction;
}

export interface LiveSource<State = Value[]> {
  index: number;
  state: State;
  level: number;
}

export interface Lasso {
  prefix: number[];
  cycle: number[];
  isCycleConstrained: boolean;
}

export interface LivenessChecker {
  branches: number;
  solutions: Solution[];
  addInitialState: (index: number, state: Value[], tracing?: Environment) => void;
  addState: (
    index: number,
    state: Value[],
    successors: LiveSuccessor[],
    tracing?: Environment,
    isExpanded?: boolean,
  ) => number[] | undefined;
  isTakingSteps: boolean;
  takeStep: (state: Value[], next: Value[], action: SpecAction) => void;
  storeSuccessors: (index: number, state: Value[], successors: LiveSuccessor[]) => void;
  storeState: (pending: number, index: number) => void;
  getStateCounts: () => number[];
  findViolation: () => Lasso | undefined;
  getViolatedProperties: (
    path: Value[][],
    cycleStart: number,
    onFailure: (error: TlaEvaluationError) => void,
  ) => string[];
}

interface Expansion {
  state: Value[] | undefined;
  isTaken: boolean;
  hasFailedStep: boolean;
  enabled: Uint8Array;
  stepCounts: Map<SpecAction, number>;
  firstSteps: Map<SpecAction, number>;
  indexes: Map<Value[], number>;
}

interface EnabledTaker {
  position: number;
  atom: LiveAction;
}

interface TraceViolation extends TraceLasso {
  properties: string[];
  failures: TlaEvaluationError[];
}

export interface LivenessChecks {
  solutions: Solution[];
  findTraceViolation: (
    trace: Value[][],
    getFingerprint: (state: Value[]) => bigint,
    fingerprintView: ((state: Value[]) => void) | undefined,
  ) => TraceViolation | undefined;
}

export interface PeriodicGraph {
  branches: number;
  getStateCounts: () => number[];
  findViolation: () => Lasso | undefined;
}

/** A state whose atoms are evaluated: bits say which hold, at the places that the evaluation gives. */
export interface EvaluatedState {
  index: number;
  /** Which atoms of the state itself hold. */
  source: number;
  /** The indexes of the successors, then the index of the state. */
  targets: Int32Array;
  /** Which atoms hold in the step to each of them. */
  steps: Int32Array;
  successors: number;
}

interface LiveGraph<State> extends PeriodicGraph {
  /** Does what `addState` does, with the atoms that hold in each state. Absent if a check needs more than bits. */
  addEvaluatedState?: (
    state: EvaluatedState,
    states: Int32Array,
    fingerprints: Int32Array,
  ) => number[] | undefined;
  addInitialState: (index: number, state: State) => void;
  addState: (
    index: number,
    state: State,
    successors: LiveSuccessor<State>[],
    isRerun?: boolean,
  ) => number[] | undefined;
  storeSuccessors: (index: number, state: State, successors: LiveSuccessor<State>[]) => void;
  storeState: (pending: number, index: number) => void;
}

interface SearchGraph<State> {
  getFingerprint: (successor: LiveSuccessor<State>) => number;
  getLevel: (index: number) => number;
  /** The state that `forEachActionSuccessors` expands, for a search that gives the graph less than the state. */
  readState?: (index: number, state: State) => State;
  isChargedSame?: (left: State, right: State) => boolean;
  fingerprintView?: (state: State) => void;
  forEachActionSuccessors: (
    source: LiveSource<State>,
    onSuccessors: (successors: LiveSuccessor<State>[]) => void,
    replay?: Environment,
  ) => void;
  getGraphState?: (index: number, state: State, level: number) => GraphState;
}

interface Tracing {
  atoms: LiveAtoms<Value[]>;
  replay: Environment | undefined;
}

interface LiveEvaluation<State> {
  holds: (position: number, state: State, next: State) => boolean;
  holdsStep?: (state: State, next: State, results: Int8Array) => void;
  isShared: boolean;
  getCounted?: () => number;
  isLevelRead: boolean;
  /** Whether every state with one index is the same state, so that the index decides what holds in it. */
  isIndexExact: boolean;
  /** For a search that evaluates the atoms before it adds a state. */
  evaluated?: {
    /** Where the bit of each atom is. */
    places: Int32Array;
    readState: (index: number) => State;
  };
  isSame: (left: State, right: State) => boolean;
  setSource: (source: LiveSource<State> | undefined) => void;
}

interface Pool<Data extends Int32Array | Uint8Array> {
  data: Data;
  length: number;
  create: (length: number) => Data;
}

type Check<State> = (
  state: State,
  row: Int8Array,
  offset: number,
  next: State | undefined,
) => boolean;

interface BehaviorChecks<State> {
  states: Check<State>[];
  actions: Check<State>[];
  nodes: (Check<State>[] | Int32Array)[];
}

interface EvaluatedBehavior<State> {
  behavior: BehaviorGraph<State>;
  states: MaskTerms;
  actions: MaskTerms;
  /** For each tableau node, which atoms of a state it reads and which of them hold. */
  nodes: Int32Array;
}

interface NodeLists {
  first: Pool<Int32Array>;
  last: Pool<Int32Array>;
}

interface BehaviorGraph<State> {
  solution: Solution;
  checks: BehaviorChecks<State>;
  actionIds: Int32Array;
  // The tableau nodes that can follow each tableau node, each once.
  following: Int32Array[];
  nodeCapacity: number;
  nodeStates: Pool<Int32Array>;
  nodeTableaux: Pool<Int32Array>;
  edgeStarts: Pool<Int32Array>;
  edgeCounts: Pool<Int32Array>;
  selfEdges: Pool<Int32Array>;
  edgeTargets: Pool<Int32Array>;
  edgeActions: Pool<Int32Array>;
  fulfillments: Uint8Array;
  // TLC keeps state checks per (fingerprint, tableau node), as states a VIEW or SYMMETRY merges can disagree on them.
  nodeResults: Pool<Int32Array>;
  stateResults: Int32Array;
  initial: number[];
  storedNodes: NodeLists;
  pendingNodes: NodeLists;
  nextSiblings: Pool<Int32Array>;
  scannedState: number;
  lastScanned: number;
  scannedNodes: Int32Array;
  isDone: Pool<Uint8Array>;
  stateCount: number;
  errorNode: number | undefined;
  writer: LivenessWriter | undefined;
}

const containsAlways = (expression: LiveExpression): boolean => {
  switch (expression.kind) {
    case "Always":
      return true;
    case "Eventually":
    case "Not":
    case "Next":
      return containsAlways(expression.body);
    case "And":
    case "Or":
      return expression.operands.some(containsAlways);
    default:
      return false;
  }
};

const isEmptyModel = (model: Solution["models"][number]) =>
  model.eventuallyAlways.length === 0 &&
  model.infinitelyOftenStates.length === 0 &&
  model.infinitelyOftenActions.length === 0;

const isCycleConstrained = (solution: Solution) =>
  solution.promises.some((promise) => containsAlways(promise.body)) ||
  solution.models.some((model) => !isEmptyModel(model));

// TLC's SetOfStates#put0 skips a state that TLCStateMut#equals fails to compare with a TLCRuntimeException.
export const isSkippedComparison = (error: unknown) =>
  error instanceof TlaEvaluationError &&
  !(error instanceof TlaStackOverflowError) &&
  !(error instanceof TlaSetBoundError) &&
  !isVirtualMachineError(error) &&
  !isEvalException(error);

const isStateEqual = (left: Value[], right: Value[]) => {
  try {
    return left.every((value, position) => isSameValue(value, right[position]));
  } catch (error) {
    if (!isSkippedComparison(error)) throw error;
    return false;
  }
};

const removeRepeats = (path: number[]) =>
  path.filter((node, position) => position === 0 || path[position - 1] !== node);

const createPool = <Data extends Int32Array | Uint8Array>(
  create: (length: number) => Data,
): Pool<Data> => ({ data: create(1024), length: 0, create });

const reservePool = <Data extends Int32Array | Uint8Array>(pool: Pool<Data>, end: number) => {
  if (end > pool.data.length) {
    const data = pool.create(Math.max(2 * pool.data.length, end));
    const isGrownInPlace =
      pool.data.buffer instanceof SharedArrayBuffer && data.buffer instanceof SharedArrayBuffer;
    if (!isGrownInPlace) {
      data.set(pool.data);
      freeArray(pool.data);
    }
    pool.data = data;
  }
  pool.length = Math.max(pool.length, end);
};

const growWords = (words: Int32Array<ArrayBuffer>) => {
  const grown = new Int32Array(2 * words.length);
  grown.set(words);
  return grown;
};

const setPoolValue = (pool: Pool<Int32Array>, offset: number, value: number) => {
  if (offset < pool.data.length) pool.length = Math.max(pool.length | 0, (offset + 1) | 0);
  else reservePool(pool, offset + 1);
  pool.data[offset] = value;
};

const getActionWords = (solution: Solution) => (solution.actionChecks.length + 31) >>> 5;

const createMask = (words: number, positions: number[]) => {
  const mask = new Int32Array(words);
  for (const position of positions) mask[position >>> 5] |= 1 << (position & 31);
  return mask;
};

const hasActions = (actions: Int32Array, offset: number, mask: Int32Array) => {
  for (let word = 0; word < mask.length; word++) {
    if ((actions[offset + word] & mask[word]) !== mask[word]) return false;
  }
  return true;
};

const NO_NODE = -1;

const createNodes = (length: number) => new Int32Array(length).fill(NO_NODE);

const UNWRITTEN = -1;

const isWritten = <State>(behavior: BehaviorGraph<State>, node: number) =>
  (behavior.edgeStarts.data[node] ?? UNWRITTEN) !== UNWRITTEN;

const getNodeSuccessors = <State>(behavior: BehaviorGraph<State>, node: number) => {
  const start = behavior.edgeStarts.data[node];
  return behavior.edgeTargets.data.subarray(start, start + behavior.edgeCounts.data[node]);
};

const getStateResult = <State>(behavior: BehaviorGraph<State>, node: number, position: number) =>
  (behavior.nodeResults.data[node * behavior.stateResults.length + (position >> 5)] &
    (1 << (position & 31))) !==
  0;

const setStateResults = <State>(behavior: BehaviorGraph<State>, node: number) => {
  const results = behavior.stateResults;
  const data = behavior.nodeResults.data;
  const size = results.length | 0;
  const start = Math.imul(node, size);
  for (let word = 0; word < size; word = (word + 1) | 0) data[(start + word) | 0] = results[word];
};

const reserveNodes = <State>(behavior: BehaviorGraph<State>, end: number) => {
  const count = behavior.nodeStates.length;
  behavior.nodeCapacity = end;
  reservePool(behavior.nodeStates, end);
  behavior.nodeStates.length = count;
  reservePool(behavior.nodeTableaux, end);
  reservePool(behavior.edgeStarts, end);
  reservePool(behavior.edgeCounts, end);
  reservePool(behavior.selfEdges, end);
  reservePool(behavior.nextSiblings, end);
  reservePool(behavior.nodeResults, end * behavior.stateResults.length);
};

const pushNode = <State>(behavior: BehaviorGraph<State>, state: number, tableauNode: number) => {
  const node = behavior.nodeStates.length | 0;
  const end = (node + 1) | 0;
  if (end > behavior.nodeCapacity) reserveNodes(behavior, Math.max(1024, 2 * node));
  behavior.nodeStates.length = end;
  behavior.nodeStates.data[node] = state;
  behavior.nodeTableaux.data[node] = tableauNode;
  behavior.selfEdges.data[node] = NO_NODE;
  return node;
};

const createNodeLists = (): NodeLists => ({
  first: createPool(createNodes),
  last: createPool(createNodes),
});

const getFirstNode = <State>(behavior: BehaviorGraph<State>, state: number) =>
  (state < 0
    ? behavior.pendingNodes.first.data[-2 - state]
    : behavior.storedNodes.first.data[state]) ?? NO_NODE;

const getStateNodes = <State>(behavior: BehaviorGraph<State>, state: number) => {
  const nodes: number[] = [];
  for (
    let node = getFirstNode(behavior, state);
    node !== NO_NODE;
    node = behavior.nextSiblings.data[node]
  ) {
    nodes.push(node);
  }
  return nodes;
};

const SUCCESSOR_CAPACITY = 16;

// TLC's ModelChecker replays a failed step into a new SetOfStates. Its CallStackTool gives values their source, so a comparison that fails on a sourced value escapes SetOfStates#put0 as a FingerprintException.
export const createReplayedSuccessorSet = (callStack: CallStack, order: number[]) => {
  const states: Value[][] = [];
  const keys: number[] = [];
  let slots = new Int32Array(SUCCESSOR_CAPACITY);
  let count = 0;
  const isSameReplayed = (state: Value[], stored: Value[]) => {
    const outerSets = setTrace.sets;
    for (const index of order) {
      const receivers = [state[index]];
      setTrace.sets = receivers;
      try {
        if (!isEqualLikeTlc(state[index], stored[index])) return false;
      } catch (error) {
        const sources = getValueSources(callStack, receivers);
        if (sources.length > 0 && isFingerprintedError(error)) {
          callStack.expressions.length = 0;
          callStack.isFrozen = true;
          callStack.fingerprint = { sources, reason: error.message };
          throw error;
        }
        if (!isSkippedComparison(error)) throw error;
        return false;
      } finally {
        setTrace.sets = outerSets;
      }
    }
    return true;
  };
  const insert = (position: number) => {
    for (let slot = keys[position] % slots.length; ; slot = (slot + 1) % slots.length) {
      const entry = slots[slot];
      if (entry === 0) {
        slots[slot] = position + 1;
        count++;
        return;
      }
      if (isSameReplayed(states[position], states[entry - 1])) return;
    }
  };
  return (state: Value[], fingerprint: bigint) => {
    if (count >= slots.length >> 1) {
      const old = slots;
      slots = new Int32Array(2 * old.length + 1);
      count = 0;
      for (const entry of old) if (entry !== 0) insert(entry - 1);
    }
    states.push(state);
    keys.push(Number(BigInt.asIntN(32, fingerprint)) & 0x7fffffff);
    insert(states.length - 1);
  };
};

const SCC_MARKER = -42;

const UNVISITED = -1;

const MAXIMUM_LINK = 0x7fffffff;

const getLiveFormula = (
  properties: TemporalProperty[],
  temporals: ScopedExpression[],
  environment: Environment,
) => {
  const fairness = temporals.map((item) =>
    toLiveExpression(item.expression, item.scope, environment),
  );
  const negations = properties.map((property) =>
    createUnary("Not", toLiveExpression(property.expression, property.scope, environment)),
  );
  const violation = negations.length === 1 ? negations[0] : createJunction("Or", negations);
  return fairness.length === 0 ? violation : createJunction("And", [...fairness, violation]);
};

export type LiveAtom = LiveState | LiveEnabled | LiveAction;

const getAtomExpressions = (atom: LiveAtom): ScopedExpression[] => {
  switch (atom.kind) {
    case "State":
      return [atom];
    case "Enabled":
      return [{ expression: atom.step, scope: atom.scope }];
    case "Action":
      return [atom.expression, atom.subscript].flatMap((inner) =>
        inner ? [{ expression: inner, scope: atom.scope }] : [],
      );
  }
};

const collectAtoms = (expression: LiveExpression, atoms: Set<LiveAtom>) => {
  switch (expression.kind) {
    case "Boolean":
      return;
    case "State":
    case "Enabled":
    case "Action":
      atoms.add(expression);
      return;
    case "And":
    case "Or":
      for (const operand of expression.operands) collectAtoms(operand, atoms);
      return;
    default:
      collectAtoms(expression.body, atoms);
  }
};

export const getLiveAtoms = (solutions: Solution[]) => {
  const atoms = new Set<LiveAtom>();
  for (const solution of solutions) {
    for (const check of [
      ...solution.stateChecks,
      ...solution.actionChecks,
      ...(solution.tableau?.nodes.flatMap((node) => node.statePredicates) ?? []),
    ])
      collectAtoms(check, atoms);
  }
  return [...atoms];
};

const collectSuccessorAtoms = (expression: LiveExpression, atoms: Set<LiveAtom>) => {
  switch (expression.kind) {
    case "Boolean":
    case "State":
    case "Enabled":
    case "Action":
      return;
    case "And":
    case "Or":
      for (const operand of expression.operands) collectSuccessorAtoms(operand, atoms);
      return;
    case "Next":
      collectAtoms(expression.body, atoms);
      return;
    default:
      collectSuccessorAtoms(expression.body, atoms);
  }
};

/** The atoms that a check evaluates in the successors of a state, and not only in the state. */
export const getSuccessorAtoms = (solutions: Solution[]) => {
  const atoms = new Set<LiveAtom>();
  for (const solution of solutions) {
    for (const check of solution.stateChecks) collectSuccessorAtoms(check, atoms);
    for (const check of solution.actionChecks) collectSuccessorAtoms(check, atoms);
    for (const node of solution.tableau?.nodes ?? []) {
      for (const predicate of node.statePredicates) collectAtoms(predicate, atoms);
    }
  }
  return atoms;
};

const MAXIMUM_JOINED_ACTIONS = 8;

const collectActions = (check: LiveExpression, atoms: Set<LiveAtom>) => {
  if (check.kind === "Action") {
    atoms.add(check);
  } else if (check.kind === "Not") {
    collectActions(check.body, atoms);
  } else if (check.kind === "And" || check.kind === "Or") {
    for (const operand of check.operands) collectActions(operand, atoms);
  }
};

/** The actions that are evaluated together: all of them if they are few, or those that every step needs. */
export const getStepAtoms = (solutions: Solution[]) => {
  const checks = solutions.flatMap((solution) => solution.actionChecks);
  const actions = new Set<LiveAtom>();
  for (const check of checks) collectActions(check, actions);
  if (actions.size <= MAXIMUM_JOINED_ACTIONS) return actions;
  return new Set<LiveAtom>(
    checks.flatMap((check) => {
      const atom = check.kind === "Not" ? check.body : check;
      return atom.kind === "Action" && !atom.enabled ? [atom] : [];
    }),
  );
};

export const getLiveExpressions = (solutions: Solution[]) =>
  getLiveAtoms(solutions).flatMap((atom) =>
    getAtomExpressions(atom).map((item) => item.expression),
  );

const getCheckedAtoms = (formula: LiveExpression) => {
  const formulaAtoms = new Set<LiveAtom>();
  collectAtoms(formula, formulaAtoms);
  return [...formulaAtoms].flatMap(getAtomExpressions);
};

const isValueScope = (scope: Scope | undefined) => {
  for (let node = scope; node; node = node.parent) {
    if (node.binding.kind !== "Value" || hasLazyPart(node.binding.value)) return false;
  }
  return true;
};

const isFormulaImpure = (
  formula: LiveExpression,
  environment: Environment,
  effect: "repeated" | "leveled",
) => {
  const checked = getCheckedAtoms(formula);
  return checked.every((item) => isValueScope(item.scope))
    ? isExpressionImpure(
        checked.map((item) => item.expression),
        environment,
        effect,
      )
    : [...environment.facts.ids.keys()].some((definition) =>
        isImpureDefinition(definition, environment, effect),
      );
};

// TLC translates each property again, which evaluates its constant parts again.
const getViolatedProperties = (
  properties: TemporalProperty[],
  path: Value[][],
  cycleStart: number,
  environment: Environment,
  onFailure: (error: TlaEvaluationError) => void,
) => [
  ...new Set(
    properties
      .filter((property) => {
        try {
          return !evaluateOnLasso(
            toLiveExpression(property.expression, property.scope, environment),
            path,
            cycleStart,
            0,
            getInterpretedAtoms(environment),
          );
        } catch (error) {
          if (!(error instanceof TlaEvaluationError)) throw error;
          onFailure(error);
          return false;
        }
      })
      .map((property) => property.name),
  ),
];

export const createLivenessChecks = (
  properties: TemporalProperty[],
  temporals: ScopedExpression[],
  environment: Environment,
): LivenessChecks | undefined => {
  if (properties.length === 0) return undefined;
  const formula = getLiveFormula(properties, temporals, environment);
  const solutions = getSolutions(formula);
  const atoms = getInterpretedAtoms(environment);
  const isShared = !environment.coverage && !isFormulaImpure(formula, environment, "repeated");
  return {
    solutions,
    findTraceViolation: (trace, getFingerprint, fingerprintView) => {
      const lasso = findTraceLasso(
        trace,
        getFingerprint,
        isSameState,
        solutions,
        atoms,
        isShared,
        fingerprintView,
      );
      if (!lasso) return undefined;
      const failures: TlaEvaluationError[] = [];
      const violated = getViolatedProperties(
        properties,
        lasso.positions.map((position) => trace[position]),
        lasso.cyclePosition - 1,
        environment,
        (error) => failures.push(error),
      );
      return { ...lasso, properties: violated, failures };
    },
  };
};

export const getStepTakers = (
  liveAtoms: LiveAtom[],
  actions: SpecAction[] | undefined,
  environment: Environment,
): [SpecAction[][], Map<SpecAction, EnabledTaker[]>, (SpecAction | undefined)[]] => {
  const takers = liveAtoms.map((): SpecAction[] => []);
  const firstTakers = liveAtoms.map((): SpecAction | undefined => undefined);
  const enabledTakers = new Map<SpecAction, EnabledTaker[]>();
  for (const atom of liveAtoms) {
    const enabled = atom.kind === "Action" ? atom.enabled : undefined;
    const step = enabled?.step;
    if (
      !actions ||
      atom.kind !== "Action" ||
      !enabled ||
      step?.kind !== "AngleAction" ||
      step.action !== atom.expression ||
      step.subscript !== atom.subscript ||
      // TLC evaluates any other subscript in ENABLED and on each step, and reports its error there.
      atom.subscriptVariables === undefined
    ) {
      continue;
    }
    const called = findCallActions(atom.expression, atom.scope, actions, environment);
    const enabledPosition = liveAtoms.indexOf(enabled);
    if (
      enabledPosition === -1 ||
      called.some((action) => isEnabledUnlikeSteps(action.expression, environment))
    ) {
      continue;
    }
    takers[enabledPosition] = called;
    if (called.length > 0 && isMembershipStep(called[0].expression, environment)) {
      firstTakers[liveAtoms.indexOf(atom)] = called[0];
    }
    for (const action of called)
      enabledTakers.set(action, [
        ...(enabledTakers.get(action) ?? []),
        { position: enabledPosition, atom },
      ]);
  }
  return [takers, enabledTakers, firstTakers];
};

export const createLivenessChecker = (
  properties: TemporalProperty[],
  temporals: ScopedExpression[],
  environment: Environment,
  search: SearchGraph<Value[]>,
  createWriter?: (isTableau: boolean) => LivenessWriter,
  actions?: SpecAction[],
): LivenessChecker | undefined => {
  if (properties.length === 0) return undefined;
  const formula = getLiveFormula(properties, temporals, environment);
  const isShared = !isFormulaImpure(formula, environment, "repeated");
  const coverage = environment.coverage;
  const solutions = getSolutions(formula);
  const tracing: Tracing = { atoms: getInterpretedAtoms(environment), replay: undefined };
  const liveAtoms = getLiveAtoms(solutions);
  const [takers, enabledTakers, firstTakers] = getStepTakers(liveAtoms, actions, environment);
  const firstActions = new Set(firstTakers.filter((action) => action !== undefined));
  const expansion: Expansion = {
    state: undefined,
    isTaken: false,
    hasFailedStep: false,
    enabled: new Uint8Array(liveAtoms.length),
    stepCounts: new Map(),
    firstSteps: new Map(),
    indexes: new Map(),
  };
  const startExpansion = (state: Value[]) => {
    if (expansion.state === state) return;
    expansion.state = state;
    expansion.hasFailedStep = false;
    expansion.enabled.fill(0);
    expansion.stepCounts.clear();
  };
  const graph = createLiveGraph(
    solutions,
    {
      holds: (position, state, next) => {
        const atom = liveAtoms[position];
        if (expansion.isTaken && state === expansion.state && takers[position].length > 0) {
          return expansion.enabled[position] === 1;
        }
        const first = firstTakers[position];
        // TLC's LNAction.eval tests the step against the action's set again, which compares only equal values when the set held just this step.
        if (
          first &&
          atom.kind === "Action" &&
          expansion.isTaken &&
          state === expansion.state &&
          expansion.stepCounts.get(first) === 1 &&
          expansion.firstSteps.get(first) === expansion.indexes.get(next)
        ) {
          return !isUnchangedStep(atom, state, next, environment);
        }
        return atom.kind === "Action"
          ? tracing.atoms.holdsAction(atom, state, next)
          : tracing.atoms.holdsState(atom, state);
      },
      isShared,
      getCounted: coverage && (() => coverage.costs.counted),
      isLevelRead: isFormulaImpure(formula, environment, "leveled"),
      isIndexExact: false,
      isSame: isStateEqual,
      setSource: (source) => environment.runtime.setLivenessSource(source),
    },
    {
      getFingerprint: search.getFingerprint,
      getLevel: search.getLevel,
      isChargedSame: search.isChargedSame,
      fingerprintView: search.fingerprintView,
      forEachActionSuccessors: (source, onSuccessors) =>
        search.forEachActionSuccessors(source, onSuccessors, tracing.replay),
      getGraphState: search.getGraphState,
    },
    environment.runtime.version !== "1.7.4",
    createWriter,
  );
  const traceWith = <Result>(replay: Environment | undefined, run: () => Result) => {
    if (replay === undefined) return run();
    tracing.atoms = getInterpretedAtoms(replay);
    tracing.replay = replay;
    try {
      return run();
    } finally {
      tracing.atoms = getInterpretedAtoms(environment);
      tracing.replay = undefined;
    }
  };
  return {
    branches: graph.branches,
    solutions,
    addInitialState: (index, state, replay) =>
      traceWith(replay, () => graph.addInitialState(index, state)),
    addState: (index, state, successors, replay, isExpanded = false) => {
      startExpansion(state);
      expansion.isTaken =
        isExpanded &&
        replay === undefined &&
        !expansion.hasFailedStep &&
        successors.every((successor) => successor.action !== undefined);
      if (expansion.isTaken && firstActions.size > 0) {
        for (const successor of successors) {
          expansion.indexes.set(successor.state, successor.index);
          if (successor.action && firstActions.has(successor.action)) {
            expansion.firstSteps.set(successor.action, successor.index);
          }
        }
      }
      const result = traceWith(replay, () =>
        graph.addState(index, state, successors, replay !== undefined),
      );
      expansion.isTaken = false;
      expansion.firstSteps.clear();
      expansion.indexes.clear();
      return result;
    },
    isTakingSteps: takers.some((taken) => taken.length > 0),
    takeStep: (state, next, action) => {
      startExpansion(state);
      if (expansion.hasFailedStep) return;
      if (firstActions.has(action)) {
        expansion.stepCounts.set(action, (expansion.stepCounts.get(action) ?? 0) + 1);
      }
      try {
        for (const taker of enabledTakers.get(action) ?? []) {
          if (!isUnchangedStep(taker.atom, state, next, environment)) {
            expansion.enabled[taker.position] = 1;
          }
        }
      } catch (error) {
        // TLC compares a fair action's subscript in Worker#doNextCheckLiveness, after the expansion, so addState fails there.
        if (!(error instanceof TlaEvaluationError)) throw error;
        expansion.hasFailedStep = true;
      }
    },
    storeSuccessors: graph.storeSuccessors,
    storeState: graph.storeState,
    getStateCounts: graph.getStateCounts,
    findViolation: graph.findViolation,
    getViolatedProperties: (path, cycleStart, onFailure) =>
      getViolatedProperties(properties, path, cycleStart, environment, onFailure),
  };
};

interface FairnessModel {
  position: number;
  eventuallyAlways: number[];
  allowed: Int32Array;
  actions: Int32Array;
  states: Int32Array;
}

interface FairnessRegion {
  nodes: Int32Array;
  models: FairnessModel[];
}

interface FairnessGraph {
  edgeStarts: Int32Array;
  edgeCounts: Int32Array;
  edgeActions: Int32Array;
  targets: Int32Array;
  visits: Int32Array;
  path: Int32Array;
  members: Int32Array;
  taken: Int32Array;
}

const FRAME_WORDS = 3;

// TLC's rerun for a call stack fails an assertion, without a call stack, on a branch that has every edge of the state.
const createRerunError = () =>
  new TlaEvaluationError("The behavior graph holds every edge of the state already.");

const SEARCH_ENDED = -1;

const searchComponents = (
  graph: FairnessGraph,
  start: number,
  region: number,
  allowed: Int32Array,
  takeComponent: (root: number, end: number) => number,
) => {
  const edgeStarts = graph.edgeStarts;
  const edgeCounts = graph.edgeCounts;
  const edgeActions = graph.edgeActions;
  const targets = graph.targets;
  const visits = graph.visits;
  const path = graph.path;
  const members = graph.members;
  const unvisited = region | 0;
  const isRestricted = allowed.some((word) => word !== 0);
  const isOneWord = allowed.length === 1;
  const required = isRestricted ? allowed[0] | 0 : 0;
  let nextLink = (unvisited + 1) | 0;
  let memberCount = 0;
  let depth = 0;
  let node = start | 0;
  let link = nextLink;
  let lowLink = link;
  let edge = edgeStarts[node] | 0;
  let lastEdge = (edge + edgeCounts[node]) | 0;
  visits[node] = nextLink;
  nextLink = (nextLink + 1) | 0;
  members[memberCount++] = node;
  while (true) {
    let child = NO_NODE;
    while (edge < lastEdge) {
      const taking = edge;
      edge = (edge + 1) | 0;
      if (isRestricted) {
        const isAllowed = isOneWord
          ? (edgeActions[taking] & required) === required
          : hasActions(edgeActions, taking * allowed.length, allowed);
        if (!isAllowed) continue;
      }
      const next = targets[taking] | 0;
      const visit = visits[next] | 0;
      if (visit < unvisited) continue;
      if (visit === unvisited) {
        child = next;
        break;
      }
      if (visit < lowLink) lowLink = visit;
    }
    if (child !== NO_NODE) {
      const frame = depth * FRAME_WORDS;
      path[frame] = node;
      path[frame + 1] = lowLink;
      path[frame + 2] = edge;
      depth++;
      node = child;
      link = nextLink;
      lowLink = link;
      edge = edgeStarts[node] | 0;
      lastEdge = (edge + edgeCounts[node]) | 0;
      visits[node] = nextLink;
      nextLink = (nextLink + 1) | 0;
      members[memberCount++] = node;
      continue;
    }
    if (lowLink === link) {
      memberCount = takeComponent(node, memberCount);
      if (memberCount === SEARCH_ENDED) return;
    }
    if (depth === 0) return;
    depth--;
    const frame = depth * FRAME_WORDS;
    node = path[frame] | 0;
    link = visits[node] | 0;
    lowLink = Math.min(path[frame + 1], lowLink) | 0;
    edge = path[frame + 2] | 0;
    lastEdge = (edgeStarts[node] + edgeCounts[node]) | 0;
  }
};

const narrowOneWordRegion = (
  graph: FairnessGraph,
  nodes: Int32Array,
  region: number,
  allowed: number,
  wanted: number,
) => {
  const edgeStarts = graph.edgeStarts;
  const edgeCounts = graph.edgeCounts;
  const edgeActions = graph.edgeActions;
  const targets = graph.targets;
  const visits = graph.visits;
  const members = graph.members;
  const current = region | 0;
  const nodeTotal = nodes.length | 0;
  let count = 0;
  let found = 0;
  for (let position = 0; position < nodeTotal; position = (position + 1) | 0) {
    const node = nodes[position] | 0;
    const firstEdge = edgeStarts[node] | 0;
    const lastEdge = (firstEdge + edgeCounts[node]) | 0;
    let isLeft = false;
    for (let edge = firstEdge; edge < lastEdge; edge = (edge + 1) | 0) {
      const actions = edgeActions[edge] | 0;
      if ((actions & allowed) !== allowed) continue;
      if (!isLeft) {
        if ((visits[targets[edge]] | 0) !== current) continue;
        isLeft = true;
      }
      found |= actions;
      if ((found & wanted) === wanted) break;
    }
    if (!isLeft) {
      visits[node] = NO_NODE;
      continue;
    }
    members[count] = node;
    count = (count + 1) | 0;
  }
  graph.taken[0] = found;
  return count;
};

const findFirstModel = <State>(behavior: BehaviorGraph<State>) => {
  const solution = behavior.solution;
  const nodeCount = behavior.nodeStates.length;
  const promiseCount = solution.promises.length;
  const actionWords = getActionWords(solution);
  const stateWords = behavior.stateResults.length;
  const edgeStarts = behavior.edgeStarts.data;
  const edgeCounts = behavior.edgeCounts.data;
  const edgeActions = behavior.edgeActions.data;
  const targets = behavior.edgeTargets.data;
  const visits = new Int32Array(nodeCount);
  const members = new Int32Array(nodeCount);
  const taken = new Int32Array(actionWords);
  const held = new Int32Array(stateWords);
  const graph: FairnessGraph = {
    edgeStarts,
    edgeCounts,
    edgeActions,
    targets,
    visits,
    path: new Int32Array(nodeCount * FRAME_WORDS),
    members,
    taken,
  };
  const pending: FairnessRegion[] = [];
  let region = 0;
  let firstModel = solution.models.length;

  const isFulfilled = (start: number, end: number, promise: number) => {
    for (let position = start; position < end; position++) {
      const tableauNode = behavior.nodeTableaux.data[members[position]];
      if (behavior.fulfillments[tableauNode * promiseCount + promise] === 1) return true;
    }
    return false;
  };

  const popComponent = (root: number, end: number) => {
    let start = end;
    do visits[members[--start]] = NO_NODE - 1 - root;
    while (members[start] !== root);
    return start;
  };

  const areAllMet = (models: FairnessModel[]) => {
    for (let position = 0; position < models.length; position++) {
      const model = models[position];
      if (!hasActions(taken, 0, model.actions) || !hasActions(held, 0, model.states)) {
        return false;
      }
    }
    return true;
  };

  const checkComponent = (
    start: number,
    end: number,
    allowed: Int32Array,
    models: FairnessModel[],
  ) => {
    const component = visits[members[start]];
    if (end - start === 1) {
      const edge = behavior.selfEdges.data[members[start]];
      if (edge === NO_NODE || !hasActions(edgeActions, edge * actionWords, allowed)) return;
    }
    for (let promise = 0; promise < promiseCount; promise++) {
      if (!isFulfilled(start, end, promise)) return;
    }
    for (let word = 0; word < actionWords; word++) taken[word] = 0;
    for (let word = 0; word < stateWords; word++) held[word] = 0;
    for (let position = start; position < end; position++) {
      if (((position - start) & 63) === 0 && areAllMet(models)) break;
      const node = members[position];
      for (let word = 0; word < stateWords; word++) {
        held[word] |= behavior.nodeResults.data[node * stateWords + word];
      }
      const lastEdge = edgeStarts[node] + edgeCounts[node];
      for (let edge = edgeStarts[node]; edge < lastEdge; edge++) {
        if (
          visits[targets[edge]] !== component ||
          !hasActions(edgeActions, edge * actionWords, allowed)
        ) {
          continue;
        }
        for (let word = 0; word < actionWords; word++) {
          taken[word] |= edgeActions[edge * actionWords + word];
        }
      }
    }
    let remaining: FairnessModel[] = [];
    for (let position = 0; position < models.length; position++) {
      const model = models[position];
      if (
        model.position < firstModel &&
        hasActions(taken, 0, model.actions) &&
        hasActions(held, 0, model.states)
      ) {
        remaining.push(model);
      }
    }
    if (remaining.length === 0) return;
    const nodes = members.slice(start, end);
    const findUnmet = (model: FairnessModel) =>
      model.eventuallyAlways.find((check) => ((allowed[check >>> 5] >>> (check & 31)) & 1) === 0);
    while (remaining.length > 0) {
      const last = remaining[remaining.length - 1];
      const unmet = findUnmet(last);
      if (unmet === undefined) {
        firstModel = last.position;
        break;
      }
      pending.push({
        nodes,
        models: remaining.filter((model) => model.eventuallyAlways.includes(unmet)),
      });
      remaining = remaining.filter((model) => !model.eventuallyAlways.includes(unmet));
    }
    if (remaining.length === 0) return;
    const unmet = findUnmet(remaining[0]);
    if (unmet === undefined) {
      firstModel = remaining[0].position;
      return;
    }
    pending.push(
      { nodes, models: remaining.filter((model) => !model.eventuallyAlways.includes(unmet)) },
      { nodes, models: remaining.filter((model) => model.eventuallyAlways.includes(unmet)) },
    );
  };

  const getCommonActions = (models: FairnessModel[]) =>
    models[0].allowed.map((bits, word) =>
      models.reduce((common, model) => common & model.allowed[word], bits),
    );

  const isLeftInRegion = (node: number, allowed: Int32Array) => {
    let isLeft = false;
    const lastEdge = edgeStarts[node] + edgeCounts[node];
    for (let edge = edgeStarts[node]; edge < lastEdge; edge++) {
      if (!hasActions(edgeActions, edge * actionWords, allowed)) continue;
      isLeft ||= visits[targets[edge]] === region;
      if (!isLeft) continue;
      for (let word = 0; word < actionWords; word++) {
        taken[word] |= edgeActions[edge * actionWords + word];
      }
    }
    return isLeft;
  };

  const holdStates = (count: number) => {
    for (let position = 0; position < count; position++) {
      const offset = members[position] * stateWords;
      for (let word = 0; word < stateWords; word++) {
        held[word] |= behavior.nodeResults.data[offset + word];
      }
    }
  };

  const narrowWideRegion = (nodes: Int32Array, allowed: Int32Array) => {
    let count = 0;
    taken.fill(0);
    for (let position = 0; position < nodes.length; position++) {
      const node = nodes[position];
      if (isLeftInRegion(node, allowed)) members[count++] = node;
      else visits[node] = NO_NODE;
    }
    return count;
  };

  const narrowRegion = (nodes: Int32Array, allowed: Int32Array, models: FairnessModel[]) => {
    const count =
      actionWords === 1
        ? narrowOneWordRegion(
            graph,
            nodes,
            region,
            allowed[0],
            models.reduce((actions, model) => actions | model.actions[0], 0),
          )
        : narrowWideRegion(nodes, allowed);
    held.fill(0);
    holdStates(count);
    return members.slice(0, count);
  };

  const searchFrom = (start: number, allowed: Int32Array, models: FairnessModel[]) =>
    searchComponents(graph, start, region, allowed, (root, end) => {
      const first = popComponent(root, end);
      checkComponent(first, end, allowed, models);
      return models[0].position >= firstModel ? SEARCH_ENDED : first;
    });

  const searchRegion = (nodes: ArrayLike<number>, allowed: Int32Array, models: FairnessModel[]) => {
    for (let position = 0; position < nodes.length; position++) {
      if (models[0].position >= firstModel) return;
      if (visits[nodes[position]] === region) searchFrom(nodes[position], allowed, models);
    }
  };

  const models = solution.models.map((model, position): FairnessModel => ({
    position,
    eventuallyAlways: model.eventuallyAlways,
    allowed: createMask(actionWords, model.eventuallyAlways),
    actions: createMask(actionWords, [...model.eventuallyAlways, ...model.infinitelyOftenActions]),
    states: createMask(stateWords, model.infinitelyOftenStates),
  }));
  for (let node = 0; node < nodeCount; node++) {
    visits[node] = isWritten(behavior, node) ? region : NO_NODE;
    members[node] = node;
  }
  let lastLink = nodeCount;
  if (getCommonActions(models).some((word) => word !== 0)) {
    pending.push({ nodes: members.slice(), models });
  } else {
    searchRegion(behavior.initial, new Int32Array(actionWords), models);
  }
  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    const candidates = item.models.filter((model) => model.position < firstModel);
    if (candidates.length === 0) continue;
    if (lastLink >= MAXIMUM_INTEGER - nodeCount) {
      visits.fill(NO_NODE);
      lastLink = NO_NODE;
    }
    region = lastLink + 1;
    lastLink = region + item.nodes.length;
    for (let position = 0; position < item.nodes.length; position++) {
      const node = item.nodes[position];
      if (isWritten(behavior, node)) visits[node] = region;
    }
    const allowed = getCommonActions(candidates);
    const left = narrowRegion(item.nodes, allowed, candidates);
    const possible = candidates.filter(
      (model) => hasActions(taken, 0, model.actions) && hasActions(held, 0, model.states),
    );
    if (possible.length > 0) searchRegion(left, allowed, possible);
  }
  return solution.models[firstModel];
};

export const createLiveGraph = <State>(
  solutions: Solution[],
  evaluation: LiveEvaluation<State>,
  search: SearchGraph<State>,
  isAcceptingFound: boolean,
  createWriter?: (isTableau: boolean) => LivenessWriter,
): LiveGraph<State> => {
  const actionIds = new Map<string, number>();
  let capacityMultiplier = 1;
  const isShared = evaluation.isShared;
  const isLevelRead = evaluation.isLevelRead;
  const holds = evaluation.holds;
  const setSource = evaluation.setSource;
  const getCounted = evaluation.getCounted;
  // TLC's TLCStateMut#fingerPrint evaluates the VIEW each time LiveCheck and SetOfStates call it.
  const fingerprintView = search.fingerprintView;
  const fingerprintSuccessor = (source: LiveSource<State>, state: State) => {
    if (fingerprintView === undefined) return;
    setSource(source);
    try {
      fingerprintView(state);
    } finally {
      setSource(undefined);
    }
  };
  const positions = new Map(getLiveAtoms(solutions).map((atom, position) => [atom, position]));
  const getPosition = (atom: LiveAtom) => positions.get(atom) ?? -1;
  const holdsStep = evaluation.holdsStep;
  const stepAtoms = getStepAtoms(solutions);
  const stepResults = new Int8Array(positions.size);
  let isStepEvaluated = false;
  const holdsStepAtom =
    holdsStep &&
    ((position: number, state: State, next: State) => {
      if (!isStepEvaluated) {
        stepResults.fill(-1);
        isStepEvaluated = true;
        try {
          holdsStep(state, next, stepResults);
        } catch {
          // HACK: the checks that follow raise the error again, in the order of TLC
          stepResults.fill(-1);
        }
      }
      const result = stepResults[position];
      return result === -1 ? holds(position, state, next) : result === 1;
    });
  const stateAtoms = new Map<LiveState | LiveEnabled, number>();
  const atomPositions: number[] = [];
  const getAtomId = (atom: LiveState | LiveEnabled) => {
    const id = stateAtoms.get(atom) ?? stateAtoms.size;
    stateAtoms.set(atom, id);
    atomPositions[id] = getPosition(atom);
    return id;
  };
  const getLiterals = (expression: LiveExpression): number[] | undefined => {
    if (expression.kind === "State" || expression.kind === "Enabled") {
      return [getAtomId(expression) * 2 + 1];
    }
    if (expression.kind === "Not") {
      const body = expression.body;
      return body.kind === "State" || body.kind === "Enabled" ? [getAtomId(body) * 2] : undefined;
    }
    if (expression.kind !== "And") return undefined;
    const operands = expression.operands.map(getLiterals);
    return operands.every((operand) => operand !== undefined) ? operands.flat() : undefined;
  };
  const createRows = (count: number) => new Int8Array(count * stateAtoms.size).fill(-1);
  const isIndexExact = evaluation.isIndexExact;
  let stateRows = new Int8Array(0);
  const getStateRows = (count: number) => {
    if (count * stateAtoms.size > stateRows.length) {
      const grown = createRows(Math.max(1024, 2 * count));
      grown.set(stateRows);
      stateRows = grown;
    }
    return stateRows;
  };
  const createEdgeRows = (count: number) => new Int8Array(count * actionIds.size).fill(-1);
  const runCheck = (
    check: Check<State>,
    state: State,
    row: Int8Array,
    offset: number,
    next?: State,
  ) => (isShared ? check(state, row, offset, next) : check(state, createRows(1), 0, next));
  // TLC evaluates a check again for each solution and tableau node, so an evaluation that charges a value is never shared.
  const holdsAtom = (position: number, state: State, row: Int8Array, cell: number) => {
    if (row[cell] !== -1) return row[cell] === 1;
    const counted = getCounted?.();
    const isHeld = holds(position, state, state);
    if (getCounted?.() === counted) row[cell] = isHeld ? 1 : 0;
    return isHeld;
  };
  const compileCheck = (expression: LiveExpression): Check<State> => {
    switch (expression.kind) {
      case "Boolean": {
        const value = expression.value;
        return () => value;
      }
      case "State":
      case "Enabled": {
        const id = getAtomId(expression);
        const position = getPosition(expression);
        return (state, row, offset) => holdsAtom(position, state, row, offset + id);
      }
      case "Action": {
        const position = getPosition(expression);
        const holdsAction = holdsStepAtom && stepAtoms.has(expression) ? holdsStepAtom : holds;
        return (state, _row, _offset, next) =>
          next !== undefined && holdsAction(position, state, next);
      }
      case "Not": {
        const body = compileCheck(expression.body);
        return (state, row, offset, next) => !body(state, row, offset, next);
      }
      case "And": {
        const operands = expression.operands.map(compileCheck);
        return (state, row, offset, next) => {
          for (let position = 0; position < operands.length; position++) {
            if (!operands[position](state, row, offset, next)) return false;
          }
          return true;
        };
      }
      case "Or": {
        const operands = expression.operands.map(compileCheck);
        return (state, row, offset, next) => {
          for (let position = 0; position < operands.length; position++) {
            if (operands[position](state, row, offset, next)) return true;
          }
          return false;
        };
      }
      case "Next": {
        const body = compileCheck(expression.body);
        return (state, _row, _offset, next) => body(next ?? state, createRows(1), 0, undefined);
      }
      case "Always":
      case "Eventually":
        return () => {
          throw new TlaEvaluationError("TLC cannot evaluate a temporal formula in a single step");
        };
    }
  };
  const getEvaluatedBehaviors = (behavior: BehaviorGraph<State>): EvaluatedBehavior<State>[] => {
    const solution = behavior.solution;
    const places = evaluation.evaluated?.places;
    if (places === undefined || solution.actionChecks.length > 32) return [];
    const getPlace = (atom: LiveAtom) => places[getPosition(atom)];
    const tableauNodes = solution.tableau?.nodes ?? [];
    const states = compileMasks(solution.stateChecks, getPlace);
    const actions = compileMasks(solution.actionChecks, getPlace);
    const terms = compileMasks(
      tableauNodes.map((node) => ({ kind: "And", operands: node.statePredicates })),
      getPlace,
    );
    if (states === undefined || actions === undefined || terms === undefined) return [];
    const nodes = Int32Array.from({ length: 2 * tableauNodes.length }, (_word, word) => word & 1);
    let last = -1;
    for (let term = 0; term < terms.checks.length; term++) {
      const node = terms.checks[term];
      const word = term * MASK_WORDS;
      const isStateRead =
        terms.masks[word + SOURCE_MASK] === 0 && terms.masks[word + STEP_MASK] === 0;
      if (node === last || !isStateRead) return [];
      nodes[2 * node] = terms.masks[word + STATE_MASK];
      nodes[2 * node + 1] = terms.masks[word + STATE_MASK + 1];
      last = node;
    }
    return [{ behavior, states, actions, nodes }];
  };
  const behaviors = solutions.map((solution): BehaviorGraph<State> => ({
    solution,
    checks: {
      states: solution.stateChecks.map(compileCheck),
      actions: solution.actionChecks.map(compileCheck),
      nodes:
        solution.tableau?.nodes.map((node) => {
          const literals = isShared
            ? getLiterals({ kind: "And", operands: node.statePredicates })
            : undefined;
          return literals ? Int32Array.from(literals) : node.statePredicates.map(compileCheck);
        }) ?? [],
    },
    actionIds: Int32Array.from(solution.actionKeys, (key) => {
      const actionId = actionIds.get(key) ?? actionIds.size;
      actionIds.set(key, actionId);
      return actionId;
    }),
    following: (solution.tableau?.nodes ?? []).map((node) =>
      Int32Array.from(new Set(node.successors)),
    ),
    nodeCapacity: 0,
    nodeStates: createPool((length) => new Int32Array(length)),
    nodeTableaux: createPool((length) => new Int32Array(length)),
    edgeStarts: createPool(createNodes),
    edgeCounts: createPool((length) => new Int32Array(length)),
    selfEdges: createPool((length) => new Int32Array(length)),
    edgeTargets: createPool(createWordGrower()),
    edgeActions: createPool(createWordGrower()),
    fulfillments: Uint8Array.from(
      (solution.tableau?.nodes ?? []).flatMap((node) =>
        solution.promises.map((promise) => (solution.isFulfilling(node.particle, promise) ? 1 : 0)),
      ),
    ),
    nodeResults: createPool((length) => new Int32Array(length)),
    stateResults: new Int32Array((solution.stateChecks.length + 31) >> 5),
    initial: [],
    storedNodes: createNodeLists(),
    pendingNodes: createNodeLists(),
    nextSiblings: createPool(createNodes),
    scannedState: NO_NODE,
    lastScanned: NO_NODE,
    scannedNodes: createNodes(solution.tableau?.nodes.length ?? 0),
    isDone: createPool((length) => new Uint8Array(length)),
    stateCount: 0,
    errorNode: undefined,
    writer: createWriter?.(solution.tableau !== undefined),
  }));
  const writeInitialState = (
    behavior: BehaviorGraph<State>,
    index: number,
    state: State,
    tableauNode: number,
  ) => {
    const getGraphState = search.getGraphState;
    if (behavior.writer && getGraphState) {
      behavior.writer.writeInitialState(getGraphState(index, state, 1), tableauNode);
    }
  };
  const getSuccessorLevel = (source: LiveSource<State>, successor: State) =>
    successor === source.state ? source.level : source.level + 1;
  // TLC prints the result of the last action check first.
  const writeSuccessor = (
    behavior: BehaviorGraph<State>,
    source: LiveSource<State>,
    tableauNode: number,
    successor: LiveSuccessor<State>,
    successorNode: number,
    actionResults: Uint8Array,
    resultOffset: number,
    isSeen: boolean,
    isDotted: boolean,
  ) => {
    const getGraphState = search.getGraphState;
    if (!behavior.writer || !getGraphState) return;
    const actionCount = behavior.checks.actions.length;
    const actionChecks = Array.from({ length: actionCount }, (_check, position) =>
      actionResults[resultOffset + actionCount - 1 - position] === 1 ? "t" : "f",
    ).join("");
    behavior.writer.writeSuccessor(
      getGraphState(source.index, source.state, source.level),
      tableauNode,
      getGraphState(successor.index, successor.state, getSuccessorLevel(source, successor.state)),
      successorNode,
      actionCount === 0 ? "" : `[${actionChecks}]`,
      isSeen,
      isDotted,
    );
  };
  const checkState = (
    behavior: BehaviorGraph<State>,
    source: LiveSource<State>,
    row: Int8Array,
    offset: number,
    results: Int32Array,
    resultOffset: number,
  ) => {
    setSource(source);
    try {
      const checks = behavior.checks.states;
      results.fill(0, resultOffset, resultOffset + behavior.stateResults.length);
      for (let position = 0; position < checks.length; position++) {
        if (runCheck(checks[position], source.state, row, offset)) {
          results[resultOffset + (position >> 5)] |= 1 << (position & 31);
        }
      }
    } finally {
      setSource(undefined);
    }
  };
  const checkAction = (
    behavior: BehaviorGraph<State>,
    source: LiveSource<State>,
    row: Int8Array,
    offset: number,
    successor: State,
    edges: Int8Array,
    edgeOffset: number,
    results: Uint8Array,
    resultOffset: number,
  ) => {
    const state = source.state;
    setSource(source);
    try {
      const actions = behavior.checks.actions;
      isStepEvaluated = false;
      for (let position = 0; position < actions.length; position++) {
        if (!isShared) {
          results[resultOffset + position] = runCheck(
            actions[position],
            state,
            row,
            offset,
            successor,
          )
            ? 1
            : 0;
          continue;
        }
        const edge = edgeOffset + behavior.actionIds[position];
        if (edges[edge] !== -1) {
          results[resultOffset + position] = edges[edge];
          continue;
        }
        const counted = getCounted?.();
        const result = actions[position](state, row, offset, successor) ? 1 : 0;
        if (getCounted?.() === counted) edges[edge] = result;
        results[resultOffset + position] = result;
      }
    } finally {
      setSource(undefined);
    }
  };
  const holdsNode = (
    behavior: BehaviorGraph<State>,
    node: number,
    state: State,
    row: Int8Array,
    offset: number,
  ) => {
    const checks = behavior.checks.nodes[node];
    if (!(checks instanceof Int32Array)) {
      for (let position = 0; position < checks.length; position++) {
        if (!runCheck(checks[position], state, row, offset)) return false;
      }
      return true;
    }
    for (let position = 0; position < checks.length; position = (position + 1) | 0) {
      const literal = checks[position] | 0;
      const cell = (offset + (literal >> 1)) | 0;
      const known = row[cell] | 0;
      const isHeld =
        known === -1 ? holdsAtom(atomPositions[literal >> 1], state, row, cell) : known === 1;
      if (isHeld !== ((literal & 1) === 1)) return false;
    }
    return true;
  };
  const isConsistent = (
    behavior: BehaviorGraph<State>,
    node: number,
    source: LiveSource<State> | undefined,
    state: State,
    row: Int8Array,
    offset: number,
  ) => {
    setSource(source);
    try {
      return holdsNode(behavior, node, state, row, offset);
    } finally {
      setSource(undefined);
    }
  };

  const isAccepting = (tableau: Tableau, node: number) => {
    if (!isAcceptingFound) return false;
    const tableauNode = tableau.nodes[node];
    return (
      tableauNode.particle.length === 0 &&
      tableauNode.successors.length === 1 &&
      tableauNode.successors[0] === node
    );
  };

  const getNodeId = (behavior: BehaviorGraph<State>, state: number, tableauNode: number) => {
    if (!behavior.solution.tableau) return state;
    const known = behavior.scannedNodes[tableauNode];
    if (known !== NO_NODE && behavior.nodeStates.data[known] === state) return known;
    if (behavior.scannedState !== state) {
      behavior.scannedState = state;
      behavior.lastScanned = NO_NODE;
    }
    const tableaux = behavior.nodeTableaux.data;
    const siblings = behavior.nextSiblings.data;
    let last = behavior.lastScanned;
    let node = last === NO_NODE ? getFirstNode(behavior, state) : siblings[last];
    while (node !== NO_NODE) {
      last = node;
      behavior.scannedNodes[tableaux[node]] = node;
      if (tableaux[node] === tableauNode) break;
      node = siblings[node];
    }
    behavior.lastScanned = last;
    return node === NO_NODE ? undefined : node;
  };
  const linkNode = (behavior: BehaviorGraph<State>, state: number, node: number) => {
    const lists = state < 0 ? behavior.pendingNodes : behavior.storedNodes;
    const position = state < 0 ? -2 - state : state;
    const last = lists.last.data[position] ?? NO_NODE;
    if (last === NO_NODE) setPoolValue(lists.first, position, node);
    else behavior.nextSiblings.data[last] = node;
    setPoolValue(lists.last, position, node);
    behavior.nextSiblings.data[node] = NO_NODE;
  };
  const hasState = (behavior: BehaviorGraph<State>, state: number) =>
    behavior.isDone.data[state] === 1 || getFirstNode(behavior, state) !== NO_NODE;
  const recordNode = (behavior: BehaviorGraph<State>, state: number, tableauNode: number) => {
    if (!hasState(behavior, state)) behavior.stateCount++;
    const node = pushNode(behavior, state, tableauNode);
    linkNode(behavior, state, node);
    return node;
  };
  // The edges of the nodes that are being expanded: a node that expands another one keeps its own below.
  let pendingTargets = new Int32Array(1024);
  let pendingSteps = new Int32Array(1024);
  let pendingEdges = 0;
  // One more than the last pending edge to each node, and what that was before each edge.
  const lastEdges = createPool((length) => new Int32Array(length));
  let earlierEdges = new Int32Array(1024);
  const areTargetsTracked =
    !isIndexExact && solutions.some((solution) => solution.tableau !== undefined);
  const pushEdge = (target: number, step: number) => {
    const edge = pendingEdges;
    if (edge === pendingTargets.length) {
      pendingTargets = growWords(pendingTargets);
      pendingSteps = growWords(pendingSteps);
      if (areTargetsTracked) earlierEdges = growWords(earlierEdges);
    }
    pendingTargets[edge] = target;
    pendingSteps[edge] = step;
    pendingEdges = (edge + 1) | 0;
    if (!areTargetsTracked) return;
    earlierEdges[edge] = lastEdges.data[target] ?? 0;
    setPoolValue(lastEdges, target, pendingEdges);
  };
  const popEdges = (first: number) => {
    if (areTargetsTracked) {
      for (let edge = pendingEdges - 1; edge >= first; edge--) {
        lastEdges.data[pendingTargets[edge]] = earlierEdges[edge];
      }
    }
    pendingEdges = first;
  };
  const isPendingTarget = (first: number, target: number) => {
    if (isIndexExact) return pendingTargets.subarray(first, pendingEdges).includes(target);
    const edge = (lastEdges.data[target] ?? 0) - 1;
    return edge >= first && edge < pendingEdges && pendingTargets[edge] === target;
  };
  const writeNode = (
    behavior: BehaviorGraph<State>,
    node: number,
    first: number,
    actionResults: Uint8Array,
  ) => {
    const start = behavior.edgeTargets.length;
    const count = (pendingEdges - first) | 0;
    const actionCount = behavior.solution.actionChecks.length;
    const words = getActionWords(behavior.solution);
    reservePool(behavior.edgeTargets, start + count);
    reservePool(behavior.edgeActions, (start + count) * words);
    const targets = behavior.edgeTargets.data;
    const edgeActions = behavior.edgeActions.data;
    let self = NO_NODE;
    for (let edge = 0; edge < count; edge = (edge + 1) | 0) {
      const target = pendingTargets[(first + edge) | 0] | 0;
      targets[(start + edge) | 0] = target;
      if (target === node && self === NO_NODE) self = (start + edge) | 0;
    }
    for (let edge = 0; edge < count; edge = (edge + 1) | 0) {
      const results = Math.imul(pendingSteps[(first + edge) | 0], actionCount);
      const word = (start + edge) * words;
      for (let action = 0; action < actionCount; action = (action + 1) | 0) {
        if (actionResults[(results + action) | 0] === 1) {
          edgeActions[word + (action >>> 5)] |= 1 << (action & 31);
        }
      }
    }
    popEdges(first);
    behavior.edgeStarts.data[node] = start;
    behavior.edgeCounts.data[node] = count;
    behavior.selfEdges.data[node] = self;
  };

  let seenStamps = new Int32Array(0);
  let seenStamp = 0;
  const startSeenStates = () => {
    if (++seenStamp === 0x7fffffff) {
      seenStamps.fill(0);
      seenStamp = 1;
    }
  };
  const isStateSeen = (index: number) => {
    if (index >= seenStamps.length) {
      let size = Math.max(1024, seenStamps.length * 2);
      while (size <= index) size *= 2;
      const grown = new Int32Array(size);
      grown.set(seenStamps);
      seenStamps = grown;
    }
    const isSeen = seenStamps[index] === seenStamp;
    seenStamps[index] = seenStamp;
    return isSeen;
  };

  // TLC iterates in the slot order of a SetOfStates, a hash set whose capacity grows with use.
  let successorSlots = new Int32Array(0);
  let storedSuccessors: LiveSuccessor<State>[] | undefined;
  let storedCount = 0;
  let distinctCount = 0;
  let ownSuccessor: LiveSuccessor<State>;
  let successorSet: LiveSuccessor<State>[] | undefined;
  const insertSuccessor = (
    successors: LiveSuccessor<State>[],
    self: LiveSuccessor<State>,
    position: number,
  ) => {
    const slots = successorSlots;
    const candidate = position === successors.length ? self : successors[position];
    for (
      let slot = (search.getFingerprint(candidate) & 0x7fffffff) % slots.length;
      ;
      slot = (slot + 1) % slots.length
    ) {
      const entry = slots[slot];
      if (entry === 0) {
        slots[slot] = position + 1;
        return position;
      }
      const stored = entry - 1 === successors.length ? self : successors[entry - 1];
      if (
        search.isChargedSame
          ? search.isChargedSame(candidate.state, stored.state)
          : stored.index === candidate.index && evaluation.isSame(stored.state, candidate.state)
      ) {
        return entry - 1;
      }
    }
  };
  const storeSuccessor = (
    successors: LiveSuccessor<State>[],
    self: LiveSuccessor<State>,
    position: number,
  ) => {
    if (distinctCount >= successorSlots.length >> 1) {
      const old = successorSlots;
      successorSlots = new Int32Array(2 * old.length + 1);
      for (let slot = 0; slot < old.length; slot++) {
        if (old[slot] === 0) continue;
        const moved = old[slot] - 1;
        fingerprintView?.(moved === successors.length ? self.state : successors[moved].state);
        insertSuccessor(successors, self, moved);
      }
    }
    const storedPosition = insertSuccessor(successors, self, position);
    if (storedPosition === position) distinctCount++;
    return storedPosition;
  };
  const storeSuccessors = (successors: LiveSuccessor<State>[], self: LiveSuccessor<State>) => {
    if (storedSuccessors !== successors) {
      const capacity = SUCCESSOR_CAPACITY * capacityMultiplier;
      successorSlots =
        successorSlots.length === capacity ? successorSlots.fill(0) : new Int32Array(capacity);
      storedSuccessors = successors;
      storedCount = 0;
      distinctCount = 0;
    }
    for (; storedCount < successors.length; storedCount++) {
      storeSuccessor(successors, self, storedCount);
    }
  };
  const getSuccessorSet = (index: number, state: State, successors: LiveSuccessor<State>[]) => {
    const self = { index, state };
    successorSet = undefined;
    fingerprintView?.(state);
    storeSuccessors(successors, self);
    const storedPosition = storeSuccessor(successors, self, successors.length);
    const count = distinctCount;
    storedSuccessors = undefined;
    ownSuccessor = storedPosition === successors.length ? self : successors[storedPosition];
    // eslint-disable-next-line unicorn/no-new-array
    const set = new Array<LiveSuccessor<State>>(count);
    let size = 0;
    for (let slot = 0; slot < successorSlots.length; slot++) {
      const entry = successorSlots[slot];
      if (entry !== 0) set[size++] = entry - 1 === successors.length ? self : successors[entry - 1];
    }
    successorSet = set;
    return set;
  };

  const keepFirstSteps = (source: number, successors: LiveSuccessor<State>[]) => {
    startSeenStates();
    isStateSeen(source);
    let count = 0;
    for (let position = 0; position < successors.length; position = (position + 1) | 0) {
      const successor = successors[position];
      if (successor.index >= 0 && isStateSeen(successor.index)) continue;
      successors[count] = successor;
      count = (count + 1) | 0;
    }
    return count;
  };
  const expandLate = (
    behavior: BehaviorGraph<State>,
    tableau: Tableau,
    source: LiveSource<State>,
    node: number,
    row: Int8Array,
    offset: number,
  ) => {
    const state = source.state;
    const index = source.index;
    checkState(
      behavior,
      source,
      row,
      offset,
      behavior.nodeResults.data,
      node * behavior.stateResults.length,
    );
    const following = behavior.following[behavior.nodeTableaux.data[node]];
    if (isIndexExact && following.length === 0) return;
    const actionCount = behavior.checks.actions.length;
    const first = pendingEdges;
    let results = new Uint8Array(actionCount);
    if (following.length > 0) {
      checkAction(behavior, source, row, offset, state, createEdgeRows(1), 0, results, 0);
    }
    for (let choice = 0; choice < following.length; choice = (choice + 1) | 0) {
      const next = following[choice];
      if (!isConsistent(behavior, next, source, state, row, offset)) continue;
      if (
        isAccepting(tableau, next) &&
        behavior.errorNode === undefined &&
        behavior.solution.models.some(isEmptyModel)
      ) {
        behavior.errorNode = node;
        popEdges(first);
        return;
      }
      const existing = getNodeId(behavior, index, next);
      if (existing !== undefined && isPendingTarget(first, existing)) continue;
      const target = existing ?? recordNode(behavior, index, next);
      pushEdge(target, 0);
      if (existing === undefined) expandLate(behavior, tableau, source, target, row, offset);
    }
    let stepCount = 1;
    search.forEachActionSuccessors(source, (nextStates) => {
      const count = isIndexExact ? keepFirstSteps(index, nextStates) : nextStates.length;
      const edges = createEdgeRows(count);
      const grown = new Uint8Array((stepCount + count) * actionCount);
      grown.set(results);
      results = grown;
      for (let position = 0; position < count; position = (position + 1) | 0) {
        const successor = nextStates[position];
        const step = (stepCount + position) | 0;
        const hasRow = isIndexExact && successor.index >= 0;
        const successorRow = hasRow ? getStateRows(successor.index + 1) : createRows(1);
        const successorOffset = hasRow ? successor.index * stateAtoms.size : 0;
        checkAction(
          behavior,
          source,
          row,
          offset,
          successor.state,
          edges,
          position * actionIds.size,
          results,
          step * actionCount,
        );
        const isDone = behavior.isDone.data[successor.index] === 1;
        for (let choice = 0; choice < following.length; choice = (choice + 1) | 0) {
          const next = following[choice];
          if (!isConsistent(behavior, next, source, successor.state, successorRow, successorOffset))
            continue;
          const existing = getNodeId(behavior, successor.index, next);
          if (existing !== undefined && !hasRow && isPendingTarget(first, existing)) continue;
          const target = existing ?? recordNode(behavior, successor.index, next);
          pushEdge(target, step);
          if (behavior.writer !== undefined) {
            writeSuccessor(
              behavior,
              source,
              behavior.nodeTableaux.data[node],
              successor,
              next,
              results,
              step * actionCount,
              IS_SEEN,
              IS_DOTTED,
            );
          }
          if (existing === undefined && isDone) {
            expandLate(
              behavior,
              tableau,
              { index: successor.index, state: successor.state, level: source.level + 1 },
              target,
              successorRow,
              successorOffset,
            );
          }
        }
      }
      stepCount += count;
    });
    if (pendingEdges > first) writeNode(behavior, node, first, results);
  };

  const addTableauState = (
    behavior: BehaviorGraph<State>,
    tableau: Tableau,
    set: LiveSuccessor<State>[],
    rows: Int8Array,
    actionResults: Uint8Array,
    source: LiveSource<State>,
    isRerun?: boolean,
  ) => {
    const index = source.index;
    const atomCount = stateAtoms.size;
    const consistency = new Uint8Array(tableau.nodes.length * set.length);
    setSource(source);
    try {
      for (let node = 0; node < tableau.nodes.length; node++) {
        for (let position = 0; position < set.length; position++) {
          const offset = (isIndexExact ? set[position].index : position) * atomCount;
          if (holdsNode(behavior, node, set[position].state, rows, offset)) {
            consistency[node * set.length + position] = 1;
          }
        }
      }
    } finally {
      setSource(undefined);
    }
    if (!hasState(behavior, index)) behavior.stateCount++;
    reservePool(behavior.isDone, index + 1);
    behavior.isDone.data[index] = 1;
    const count = set.length;
    const actionCount = behavior.checks.actions.length;
    // TLC expands the nodes recorded before the loop, not the ones the loop records.
    const nodes = getStateNodes(behavior, index);
    for (let recorded = 0; recorded < nodes.length; recorded = (recorded + 1) | 0) {
      const node = nodes[recorded];
      if (isRerun && behavior.edgeCounts.data[node] > 0) {
        for (const successor of set) fingerprintSuccessor(source, successor.state);
        throw createRerunError();
      }
      setStateResults(behavior, node);
      const first = pendingEdges;
      const tableauNode = behavior.nodeTableaux.data[node];
      const following = behavior.following[tableauNode];
      for (let position = 0; position < count; position = (position + 1) | 0) {
        const successor = set[position];
        if (fingerprintView !== undefined) fingerprintSuccessor(source, successor.state);
        const isDone = behavior.isDone.data[successor.index] === 1;
        for (let choice = 0; choice < following.length; choice = (choice + 1) | 0) {
          const next = following[choice] | 0;
          if (consistency[(Math.imul(next, count) + position) | 0] === 0) continue;
          const existing = getNodeId(behavior, successor.index, next);
          if (existing !== undefined && !isIndexExact && isPendingTarget(first, existing)) continue;
          const target = existing ?? recordNode(behavior, successor.index, next);
          pushEdge(target, position);
          if (behavior.writer !== undefined) {
            writeSuccessor(
              behavior,
              source,
              tableauNode,
              successor,
              next,
              actionResults,
              position * actionCount,
              IS_NOT_SEEN,
              IS_NOT_DOTTED,
            );
          }
          if (existing === undefined && isDone) {
            expandLate(
              behavior,
              tableau,
              {
                index: successor.index,
                state: search.readState
                  ? search.readState(successor.index, successor.state)
                  : successor.state,
                level: getSuccessorLevel(source, successor.state),
              },
              target,
              rows,
              (isIndexExact ? successor.index : position) * atomCount,
            );
          }
        }
      }
      writeNode(behavior, node, first, actionResults);
    }
    return behavior.errorNode === undefined
      ? undefined
      : getStatePath(behavior, behavior.errorNode);
  };

  const addPlainState = (
    behavior: BehaviorGraph<State>,
    set: LiveSuccessor<State>[],
    actionResults: Uint8Array,
    index: number,
  ) => {
    while (behavior.nodeStates.length <= index) pushNode(behavior, behavior.nodeStates.length, -1);
    setStateResults(behavior, index);
    const first = pendingEdges;
    startSeenStates();
    for (let position = 0; position < set.length; position = (position + 1) | 0) {
      const target = set[position].index;
      if (isStateSeen(target) && isWritten(behavior, target)) continue;
      pushEdge(target, position);
    }
    if (!isWritten(behavior, index)) behavior.stateCount++;
    writeNode(behavior, index, first, actionResults);
  };

  let targetSlots = new Int32Array(SUCCESSOR_CAPACITY);
  let targetOrder = new Int32Array(64);
  let stepActions = new Int32Array(64);
  let stepWords = new Int32Array(64);
  let edgeNodes = new Int32Array(64);
  let edgeBits = new Int32Array(64);
  const insertTarget = (
    slots: Int32Array,
    targets: Int32Array,
    fingerprints: Int32Array,
    position: number,
  ) => {
    const target = targets[position] | 0;
    const size = slots.length | 0;
    let slot = ((fingerprints[target] & 0x7fffffff) % size) | 0;
    for (;;) {
      const entry = slots[slot] | 0;
      if (entry === 0) {
        slots[slot] = position + 1;
        return true;
      }
      if (targets[entry - 1] === target) return false;
      slot = (slot + 1) | 0;
      if (slot === size) slot = 0;
    }
  };
  const orderTargets = (targets: Int32Array, count: number, fingerprints: Int32Array) => {
    const capacity = SUCCESSOR_CAPACITY * capacityMultiplier;
    let slots = targetSlots;
    if (slots.length === capacity) slots.fill(0);
    else slots = new Int32Array(capacity);
    let distinct = 0;
    for (let position = 0; position < count; position = (position + 1) | 0) {
      if (distinct >= slots.length >> 1) {
        const old = slots;
        slots = new Int32Array(2 * old.length + 1);
        for (let slot = 0; slot < old.length; slot = (slot + 1) | 0) {
          if (old[slot] !== 0) insertTarget(slots, targets, fingerprints, old[slot] - 1);
        }
      }
      if (insertTarget(slots, targets, fingerprints, position)) distinct = (distinct + 1) | 0;
    }
    targetSlots = slots;
    if (targetOrder.length < distinct) targetOrder = new Int32Array(2 * distinct);
    const order = targetOrder;
    let size = 0;
    for (let slot = 0; slot < slots.length; slot = (slot + 1) | 0) {
      const entry = slots[slot] | 0;
      if (entry === 0) continue;
      order[size] = entry - 1;
      size = (size + 1) | 0;
    }
    return distinct;
  };
  const writeEdges = (
    behavior: BehaviorGraph<State>,
    node: number,
    count: number,
    selfPosition: number,
  ) => {
    const start = behavior.edgeTargets.length;
    reservePool(behavior.edgeTargets, start + count);
    const targets = behavior.edgeTargets.data;
    const nodes = edgeNodes;
    for (let edge = 0; edge < count; edge = (edge + 1) | 0) targets[start + edge] = nodes[edge];
    if (behavior.checks.actions.length > 0) {
      reservePool(behavior.edgeActions, start + count);
      const actions = behavior.edgeActions.data;
      const bits = edgeBits;
      for (let edge = 0; edge < count; edge = (edge + 1) | 0) actions[start + edge] = bits[edge];
    }
    behavior.edgeStarts.data[node] = start;
    behavior.edgeCounts.data[node] = count;
    behavior.selfEdges.data[node] = selfPosition === -1 ? NO_NODE : start + selfPosition;
  };
  const isOpen = (masks: Int32Array, word: number, source: number, state: number) =>
    (source & masks[word + SOURCE_MASK]) === masks[word + SOURCE_MASK + 1] &&
    (state & masks[word + STATE_MASK]) === masks[word + STATE_MASK + 1];
  const evaluateChecks = (
    item: EvaluatedBehavior<State>,
    evaluated: EvaluatedState,
    states: Int32Array,
    count: number,
  ) => {
    const source = evaluated.source;
    const steps = evaluated.steps;
    const own = states[evaluated.index] | 0;
    const results = item.behavior.stateResults;
    for (let word = 0; word < results.length; word = (word + 1) | 0) results[word] = 0;
    const stateChecks = item.states.checks;
    for (let term = 0; term < stateChecks.length; term = (term + 1) | 0) {
      const check = stateChecks[term];
      if (!isOpen(item.states.masks, term * MASK_WORDS, source, own)) continue;
      results[check >> 5] |= 1 << (check & 31);
    }
    const masks = item.actions.masks;
    const actionChecks = item.actions.checks;
    const order = targetOrder;
    const bits = stepActions;
    const taken = stepWords;
    for (let place = 0; place < count; place = (place + 1) | 0) {
      bits[place] = 0;
      taken[place] = steps[order[place]];
    }
    for (let term = 0; term < actionChecks.length; term = (term + 1) | 0) {
      const word = Math.imul(term, MASK_WORDS);
      if (!isOpen(masks, word, source, own)) continue;
      const bit = 1 << actionChecks[term];
      const mask = masks[word + STEP_MASK] | 0;
      const value = masks[word + STEP_MASK + 1] | 0;
      for (let place = 0; place < count; place = (place + 1) | 0) {
        if ((taken[place] & mask) === value) bits[place] |= bit;
      }
    }
  };
  const addEvaluatedPlainState = (
    behavior: BehaviorGraph<State>,
    evaluated: EvaluatedState,
    count: number,
  ) => {
    const index = evaluated.index;
    const targets = evaluated.targets;
    while (behavior.nodeStates.length <= index) pushNode(behavior, behavior.nodeStates.length, -1);
    setStateResults(behavior, index);
    let selfPosition = -1;
    for (let place = 0; place < count; place = (place + 1) | 0) {
      const target = targets[targetOrder[place]] | 0;
      if (target === index) selfPosition = place;
      edgeNodes[place] = target;
      edgeBits[place] = stepActions[place];
    }
    if (!isWritten(behavior, index)) behavior.stateCount++;
    writeEdges(behavior, index, count, selfPosition);
  };
  const expandRecordedNode = (
    behavior: BehaviorGraph<State>,
    tableau: Tableau,
    readState: (index: number) => State,
    from: number,
    target: number,
    node: number,
  ) => {
    const level = search.getLevel(from) + (target === from ? 0 : 1);
    const source = { index: target, state: readState(target), level };
    const rows = getStateRows(target + 1);
    expandLate(behavior, tableau, source, node, rows, target * stateAtoms.size);
  };
  const addEvaluatedTableauState = (
    item: EvaluatedBehavior<State>,
    tableau: Tableau,
    readState: (index: number) => State,
    evaluated: EvaluatedState,
    states: Int32Array,
    count: number,
  ) => {
    const behavior = item.behavior;
    const index = evaluated.index;
    const targets = evaluated.targets;
    if (!hasState(behavior, index)) behavior.stateCount++;
    reservePool(behavior.isDone, index + 1);
    behavior.isDone.data[index] = 1;
    const nodeMasks = item.nodes;
    const own = getStateNodes(behavior, index);
    for (let recorded = 0; recorded < own.length; recorded++) {
      const node = own[recorded];
      setStateResults(behavior, node);
      const following = behavior.following[behavior.nodeTableaux.data[node]];
      if (edgeNodes.length < count * following.length) {
        edgeNodes = new Int32Array(2 * count * following.length);
        edgeBits = new Int32Array(2 * count * following.length);
      }
      let selfPosition = -1;
      let edges = 0;
      for (let place = 0; place < count; place = (place + 1) | 0) {
        const target = targets[targetOrder[place]] | 0;
        const held = states[target] | 0;
        for (let choice = 0; choice < following.length; choice = (choice + 1) | 0) {
          const next = following[choice] | 0;
          if ((held & nodeMasks[next << 1]) !== nodeMasks[(next << 1) | 1]) continue;
          const existing = getNodeId(behavior, target, next);
          const reached = existing ?? recordNode(behavior, target, next);
          if (reached === node) selfPosition = edges;
          edgeNodes[edges] = reached;
          edgeBits[edges] = stepActions[place];
          edges = (edges + 1) | 0;
          if (existing === undefined && behavior.isDone.data[target] === 1) {
            expandRecordedNode(behavior, tableau, readState, index, target, reached);
          }
        }
      }
      writeEdges(behavior, node, edges, selfPosition);
    }
  };
  const evaluatedBehaviors = behaviors.flatMap(getEvaluatedBehaviors);
  const readEvaluated = evaluation.evaluated?.readState;
  const addEvaluatedState = (
    evaluated: EvaluatedState,
    states: Int32Array,
    fingerprints: Int32Array,
  ) => {
    const count = orderTargets(evaluated.targets, evaluated.successors + 1, fingerprints);
    if (stepActions.length < count) {
      stepActions = new Int32Array(2 * count);
      stepWords = new Int32Array(2 * count);
    }
    if (edgeNodes.length < count) {
      edgeNodes = new Int32Array(2 * count);
      edgeBits = new Int32Array(2 * count);
    }
    for (let position = 0; position < evaluatedBehaviors.length; position++) {
      const item = evaluatedBehaviors[position];
      const behavior = item.behavior;
      evaluateChecks(item, evaluated, states, count);
      const tableau = behavior.solution.tableau;
      if (tableau === undefined || readEvaluated === undefined) {
        addEvaluatedPlainState(behavior, evaluated, count);
        continue;
      }
      addEvaluatedTableauState(item, tableau, readEvaluated, evaluated, states, count);
      if (behavior.errorNode !== undefined) return getStatePath(behavior, behavior.errorNode);
    }
    if (targetSlots.length > SUCCESSOR_CAPACITY * capacityMultiplier) capacityMultiplier++;
    return undefined;
  };

  const getPath = (behavior: BehaviorGraph<State>, target: number) => {
    if (behavior.initial.includes(target)) return [target];
    const parents = new Map<number, number>();
    const queue: number[] = [];
    for (const node of behavior.initial) {
      if (!isWritten(behavior, node)) continue;
      queue.push(node);
      parents.set(node, -1);
    }
    for (let position = 0; position < queue.length; position++) {
      const current = queue[position];
      for (const next of getNodeSuccessors(behavior, current)) {
        if (next === current && behavior.solution.tableau) continue;
        if (next === target) {
          const path = [target];
          for (let node = current; node !== -1; node = parents.get(node) ?? -1) path.push(node);
          return path;
        }
        if (!isWritten(behavior, next) || parents.has(next)) continue;
        parents.set(next, current);
        queue.push(next);
      }
    }
    throw new TlaEvaluationError(`Couldn't re-create liveness trace (path) starting at: ${target}`);
  };

  const getStatePath = (behavior: BehaviorGraph<State>, target: number) =>
    removeRepeats(
      getPath(behavior, target)
        .reverse()
        .map((node) => behavior.nodeStates.data[node]),
    );

  const findLassoInModel = (
    behavior: BehaviorGraph<State>,
    model: Solution["models"][number],
  ): Lasso | undefined => {
    const solution = behavior.solution;
    const words = getActionWords(solution);
    const edgeActions = behavior.edgeActions.data;
    const targets = behavior.edgeTargets.data;
    const allowed = createMask(words, model.eventuallyAlways);
    const getAction = (node: number, edge: number, position: number) =>
      ((edgeActions[(behavior.edgeStarts.data[node] + edge) * words + (position >>> 5)] >>>
        (position & 31)) &
        1) ===
      1;
    const isAllowed = (node: number, edge: number) =>
      hasActions(edgeActions, (behavior.edgeStarts.data[node] + edge) * words, allowed);
    const nodeCount = behavior.nodeStates.length;
    const links = new Int32Array(nodeCount).fill(UNVISITED);
    const roots = new Int32Array(nodeCount).fill(NO_NODE);
    const taken = new Int32Array(words);
    const isQueued = new Uint8Array(nodeCount);
    const queue = new Int32Array(nodeCount);
    let queueSize = 0;
    const enqueue = (node: number) => {
      if (isQueued[node] === 1) return;
      isQueued[node] = 1;
      queue[queueSize++] = node;
    };
    for (const node of behavior.initial) {
      if (isWritten(behavior, node)) enqueue(node);
    }
    let stack = new Float64Array(1024);
    let top = 0;
    const push = (value: number) => {
      if (top === stack.length) {
        const grown = new Float64Array(top * 2);
        grown.set(stack);
        stack = grown;
      }
      stack[top++] = value;
    };
    const components: number[] = [];
    const component: number[] = [];

    const isStuttering = (node: number) => {
      const edge = behavior.selfEdges.data[node];
      return edge !== NO_NODE && hasActions(edgeActions, edge * words, allowed);
    };
    const isFulfilled = (node: number, promise: number) =>
      behavior.fulfillments[
        behavior.nodeTableaux.data[node] * solution.promises.length + promise
      ] === 1;

    const checkComponent = (root: number) => {
      const innerTop = components.pop() ?? root;
      if (innerTop === root && !isStuttering(innerTop)) {
        links[innerTop] = MAXIMUM_LINK;
        return undefined;
      }
      let size = 0;
      for (let member = innerTop; ; member = components.pop() ?? root) {
        component[size++] = member;
        roots[member] = root;
        links[member] = MAXIMUM_LINK;
        if (member === root) break;
      }
      const states = model.infinitelyOftenStates;
      for (let position = 0; position < states.length; position++) {
        let member = 0;
        while (member < size && !getStateResult(behavior, component[member], states[position])) {
          member++;
        }
        if (member === size) return undefined;
      }
      for (let word = 0; word < words; word++) taken[word] = 0;
      for (let member = 0; member < size; member++) {
        const start = behavior.edgeStarts.data[component[member]];
        const end = start + behavior.edgeCounts.data[component[member]];
        for (let edge = start; edge < end; edge++) {
          if (roots[targets[edge]] !== root || !hasActions(edgeActions, edge * words, allowed)) {
            continue;
          }
          for (let word = 0; word < words; word++) taken[word] |= edgeActions[edge * words + word];
        }
      }
      const actions = model.infinitelyOftenActions;
      for (let position = 0; position < actions.length; position++) {
        if (((taken[actions[position] >>> 5] >>> (actions[position] & 31)) & 1) === 0) {
          return undefined;
        }
      }
      for (let promise = 0; promise < solution.promises.length; promise++) {
        let member = 0;
        while (member < size && !isFulfilled(component[member], promise)) member++;
        if (member === size) return undefined;
      }
      const members = new Set(component.slice(0, size));
      const membersByState = new Map<number, number[]>();
      for (const member of members) {
        const siblings = membersByState.get(behavior.nodeStates.data[member]);
        if (siblings) siblings.push(member);
        else membersByState.set(behavior.nodeStates.data[member], [member]);
      }
      return getLasso(root, members, membersByState);
    };

    const getLasso = (
      root: number,
      members: Set<number>,
      membersByState: Map<number, number[]>,
    ) => {
      const prefix = getStatePath(behavior, root);
      const cycleStack: number[] = [];
      const seen = new Set<number>([root]);
      const stateDone = model.infinitelyOftenStates.map(() => false);
      const actionDone = model.infinitelyOftenActions.map(() => false);
      const promiseDone = solution.promises.map(() => false);
      let remainingCount = stateDone.length + actionDone.length + promiseDone.length;
      let currentNode = root;
      const moveTo = (next: number) => {
        cycleStack.push(currentNode);
        currentNode = next;
      };
      while (remainingCount > 0) {
        const countAtStart = remainingCount;
        while (true) {
          for (const [slot, position] of model.infinitelyOftenStates.entries()) {
            if (!stateDone[slot] && getStateResult(behavior, currentNode, position)) {
              stateDone[slot] = true;
              remainingCount--;
            }
          }
          for (const [position, _promise] of solution.promises.entries()) {
            if (!promiseDone[position] && isFulfilled(currentNode, position)) {
              promiseDone[position] = true;
              remainingCount--;
            }
          }
          if (remainingCount <= 0) break;
          let lastNext = -1;
          let unvisitedNext = -1;
          const countBeforeActions = remainingCount;
          const isTaken = getNodeSuccessors(behavior, currentNode).some((next, edge) => {
            if (membersByState.has(behavior.nodeStates.data[next])) {
              if (!members.has(next) || !isAllowed(currentNode, edge)) return false;
              lastNext = next;
              for (const [slot, position] of model.infinitelyOftenActions.entries()) {
                if (!actionDone[slot] && getAction(currentNode, edge, position)) {
                  actionDone[slot] = true;
                  remainingCount--;
                }
              }
            }
            if (remainingCount < countBeforeActions) {
              moveTo(next);
              seen.clear();
              return true;
            }
            if (members.has(next) && !seen.has(next)) unvisitedNext = next;
            return false;
          });
          if (isTaken) break;
          if (remainingCount < countAtStart) {
            moveTo(lastNext);
            seen.clear();
            break;
          }
          while (unvisitedNext === -1) {
            const previous = cycleStack.pop();
            if (previous === undefined) {
              throw new TlaEvaluationError(
                "TLC failed to build the counterexample of a liveness property",
              );
            }
            currentNode = previous;
            unvisitedNext =
              getNodeSuccessors(behavior, previous).find(
                (next) => members.has(next) && !seen.has(next),
              ) ?? -1;
          }
          moveTo(unvisitedNext);
          seen.add(unvisitedNext);
        }
      }
      const postfix = getClosingPath(root, currentNode, membersByState);
      for (let position = cycleStack.length - 1; position >= 0; position--) {
        const state = behavior.nodeStates.data[cycleStack[position]];
        if (postfix[postfix.length - 1] !== state) postfix.push(state);
      }
      const cycleState = prefix[prefix.length - 1];
      if (postfix[postfix.length - 1] === cycleState) postfix.pop();
      return {
        prefix: prefix.slice(0, -1),
        cycle: [cycleState, ...postfix.reverse()],
        isCycleConstrained: isCycleConstrained(solution),
      };
    };

    const getClosingPath = (root: number, end: number, membersByState: Map<number, number[]>) => {
      if (end === root) return [];
      const start = behavior.nodeStates.data[end];
      const parents = new Map<number, number>();
      const seen = new Set<number>([start]);
      const innerQueue: [number, number][] = [];
      for (let state = start, parent = -1, position = 0; ; position++) {
        for (const node of membersByState.get(state) ?? []) {
          for (const [edge, next] of getNodeSuccessors(behavior, node).entries()) {
            if (next === node || !isAllowed(node, edge)) continue;
            if (next === root) {
              const path: number[] = [];
              for (let item = state, itemParent = parent; item !== start;) {
                path.push(item);
                item = itemParent;
                itemParent = parents.get(item) ?? -1;
              }
              path.push(start);
              return path;
            }
            const nextState = behavior.nodeStates.data[next];
            if (!membersByState.has(nextState) || seen.has(nextState)) continue;
            seen.add(nextState);
            innerQueue.push([nextState, state]);
          }
        }
        parents.set(state, parent);
        const item = innerQueue[position];
        if (item === undefined) {
          throw new TlaEvaluationError(
            "TLC failed to build the counterexample of a liveness property",
          );
        }
        state = item[0];
        parent = item[1];
      }
    };

    const edgeStarts = behavior.edgeStarts.data;
    const edgeCounts = behavior.edgeCounts.data;
    for (let position = 0; position < queueSize; position++) {
      if (links[queue[position]] !== UNVISITED) continue;
      top = 0;
      push(queue[position]);
      push(UNVISITED);
      push(0);
      let nextLink = 0;
      while (top >= 3) {
        const lowLink = stack[--top];
        const location = stack[--top];
        const node = stack[--top];
        if (location === SCC_MARKER) {
          if (links[node] === lowLink) {
            const lasso = checkComponent(node);
            if (lasso) return lasso;
          }
          if (top === 0) push(lowLink);
          else stack[top - 1] = Math.min(stack[top - 1], lowLink);
          continue;
        }
        if (links[node] !== UNVISITED) {
          push(Math.min(lowLink, links[node]));
          continue;
        }
        links[node] = nextLink;
        push(lowLink);
        push(node);
        push(SCC_MARKER);
        components.push(node);
        let nextLowLink = nextLink++;
        const start = edgeStarts[node];
        const end = start + edgeCounts[node];
        for (let edge = start; edge < end; edge++) {
          const next = targets[edge];
          if (!isWritten(behavior, next)) continue;
          if (!hasActions(edgeActions, edge * words, allowed)) {
            if (links[next] === UNVISITED) enqueue(next);
            continue;
          }
          if (links[next] === UNVISITED) {
            push(next);
            push(UNVISITED);
          } else {
            nextLowLink = Math.min(nextLowLink, links[next]);
          }
        }
        push(nextLowLink);
      }
    }
    return undefined;
  };

  return {
    branches: behaviors.length,
    addEvaluatedState:
      readEvaluated !== undefined && evaluatedBehaviors.length === behaviors.length
        ? addEvaluatedState
        : undefined,
    addInitialState: (index, state) => {
      const row = createRows(1);
      for (const behavior of behaviors) {
        const tableau = behavior.solution.tableau;
        if (!tableau) {
          behavior.initial.push(index);
          writeInitialState(behavior, index, state, -1);
          continue;
        }
        for (let node = 0; node < tableau.initialCount; node++) {
          if (!isConsistent(behavior, node, undefined, state, row, 0)) continue;
          behavior.initial.push(
            getNodeId(behavior, index, node) ?? recordNode(behavior, index, node),
          );
          writeInitialState(behavior, index, state, node);
        }
      }
    },
    storeSuccessors: (index, state, successors) => {
      setSource({ index, state, level: search.getLevel(index) });
      try {
        storeSuccessors(successors, { index, state });
      } finally {
        setSource(undefined);
      }
    },
    addState: (index, state, successors, isRerun) => {
      pendingEdges = 0;
      const source = { index, state, level: search.getLevel(index) };
      setSource(source);
      let set: LiveSuccessor<State>[];
      try {
        set = (isRerun ? successorSet : undefined) ?? getSuccessorSet(index, state, successors);
      } finally {
        setSource(undefined);
      }
      // TLC's Worker keeps a step that Next takes back to the state at one level more than the state.
      const ownPosition =
        isLevelRead && ownSuccessor.state !== state ? set.length : set.indexOf(ownSuccessor);
      let lastIndex = index;
      for (const successor of set) lastIndex = Math.max(lastIndex, successor.index);
      const rows = isIndexExact
        ? getStateRows(lastIndex + 1)
        : createRows(ownPosition === set.length ? set.length + 1 : set.length);
      const offset = (isIndexExact ? index : ownPosition) * stateAtoms.size;
      const edges = createEdgeRows(set.length);
      for (const behavior of behaviors) {
        const actionCount = behavior.checks.actions.length;
        const actionResults = new Uint8Array(set.length * actionCount);
        for (let position = 0; position < set.length; position++) {
          const successor = set[position];
          checkAction(
            behavior,
            source,
            rows,
            offset,
            successor.state,
            edges,
            position * actionIds.size,
            actionResults,
            position * actionCount,
          );
        }
        checkState(behavior, source, rows, offset, behavior.stateResults, 0);
        const tableau = behavior.solution.tableau;
        if (!tableau) {
          if (isRerun && set.every((successor) => isWritten(behavior, successor.index))) {
            throw createRerunError();
          }
          if (behavior.writer) {
            setSource(source);
            try {
              for (const successor of set) {
                fingerprintView?.(successor.state);
                const isSeen = isWritten(behavior, successor.index);
                writeSuccessor(
                  behavior,
                  source,
                  -1,
                  successor,
                  -1,
                  actionResults,
                  0,
                  isSeen,
                  IS_NOT_DOTTED,
                );
              }
            } finally {
              setSource(undefined);
            }
          }
          if (!behavior.writer && fingerprintView) {
            for (const successor of set) fingerprintSuccessor(source, successor.state);
          }
          addPlainState(behavior, set, actionResults, index);
          continue;
        }
        const accepted = addTableauState(
          behavior,
          tableau,
          set,
          rows,
          actionResults,
          source,
          isRerun,
        );
        if (accepted) return accepted;
      }
      // TLC's Worker#doNextCheckLiveness grows the next SetOfStates only once LiveCheck#addNextState returns, so its rerun for a call stack sees the same order.
      if (successorSlots.length > SUCCESSOR_CAPACITY * capacityMultiplier) capacityMultiplier++;
      return undefined;
    },
    storeState: (pending, index) => {
      for (const behavior of behaviors) {
        for (const node of getStateNodes(behavior, pending)) {
          behavior.nodeStates.data[node] = index;
          linkNode(behavior, index, node);
        }
      }
    },
    getStateCounts: () => behaviors.map((behavior) => behavior.stateCount),
    findViolation: () => {
      for (const behavior of behaviors) {
        const solution = behavior.solution;
        const model = solution.models.length === 1 ? solution.models[0] : findFirstModel(behavior);
        const lasso = model && findLassoInModel(behavior, model);
        if (lasso) return lasso;
      }
      return undefined;
    },
  };
};
