import { isSameState } from "./fingerprints";
import { evaluateLive, type LiveAtoms } from "./liveness";
import type { LiveExpression, Solution } from "./tableau";
import type { Value } from "./values";

const IS_NOT_COMPLETE = false;
const IS_COMPLETE = true;

interface GraphNode {
  fingerprint: bigint;
  tableau: number;
  position: number;
  stateChecks: boolean[];
  successors: GraphNode[];
  actionChecks: boolean[][];
  stepPositions: number[];
  number: number;
}

interface TraceChecks {
  length: number;
  getFingerprint: (position: number) => bigint;
  getStates: (position: number) => boolean[];
  getSteps: (position: number) => boolean[];
  getStutters: (position: number) => boolean[];
  isConsistent: (tableauNode: number, position: number) => boolean;
}

interface NodeAndParent {
  node: GraphNode;
  parent: GraphNode | undefined;
}

interface BehaviorGraph {
  initial: GraphNode[];
  isPartial: boolean;
}

export interface TraceLasso {
  positions: number[];
  cyclePosition: number;
  backPosition: number | undefined;
}

const UNKNOWN = 0;
const FAILS = 1;
const HOLDS = 2;
const MAX_FIRST = 2 ** 50;
const MAX_SECOND = 2 ** 51;

const createNode = (
  fingerprint: bigint,
  tableau: number,
  position: number,
  stateChecks: boolean[],
): GraphNode => ({
  fingerprint,
  tableau,
  position,
  stateChecks,
  successors: [],
  actionChecks: [],
  stepPositions: [],
  number: 0,
});

const addTransition = (
  source: GraphNode,
  target: GraphNode,
  actionChecks: boolean[],
  position: number,
) => {
  source.successors.push(target);
  source.actionChecks.push(actionChecks);
  source.stepPositions.push(position);
};

const getStepTo = (source: GraphNode, target: GraphNode) =>
  source.stepPositions[source.successors.indexOf(target)];

const getPath = (start: GraphNode, end: GraphNode) => {
  const parents = new Map<GraphNode, GraphNode | undefined>();
  if (start !== end) {
    const visited = new Set([start]);
    const queue: NodeAndParent[] = [{ node: start, parent: undefined }];
    let isFound = false;
    for (let head = 0; !isFound; head++) {
      const current = queue[head];
      const successors = current.node.successors;
      for (let index = 0; index < successors.length; index++) {
        const target = successors[index];
        if (visited.has(target)) continue;
        if (target === end) {
          parents.set(end, current.node);
          isFound = true;
          break;
        }
        visited.add(target);
        queue.push({ node: target, parent: current.node });
      }
      parents.set(current.node, current.parent);
    }
  }
  const path: GraphNode[] = [];
  for (let node: GraphNode | undefined = end; node !== undefined; node = parents.get(node)) {
    path.push(node);
  }
  return path.reverse();
};

const pop = (nodes: GraphNode[]) => {
  const top = nodes[nodes.length - 1];
  nodes.length -= 1;
  return top;
};

const createGraph = (
  solution: Solution,
  checks: TraceChecks,
  isComplete: boolean,
): BehaviorGraph => {
  const graph: BehaviorGraph = { initial: [], isPartial: false };
  const tableau = solution.tableau;
  if (!tableau) {
    const nodes = new Map<bigint, GraphNode>();
    const initialFingerprint = checks.getFingerprint(0);
    let source = createNode(initialFingerprint, -1, 0, checks.getStates(0));
    addTransition(source, source, checks.getStutters(0), 0);
    nodes.set(initialFingerprint, source);
    graph.initial.push(source);
    for (let position = 1; position < checks.length; position++) {
      const fingerprint = checks.getFingerprint(position);
      const existing = nodes.get(fingerprint);
      if (existing === undefined) {
        const target = createNode(fingerprint, -1, position, checks.getStates(position));
        addTransition(target, target, checks.getStutters(position), position);
        addTransition(source, target, checks.getSteps(position), position);
        nodes.set(fingerprint, target);
        source = target;
        continue;
      }
      if (!source.successors.includes(existing)) {
        addTransition(source, existing, checks.getSteps(position), position);
      }
      source = existing;
    }
    return graph;
  }
  const rows = new Map<bigint, GraphNode[]>();
  const getRow = (fingerprint: bigint) => {
    const row = rows.get(fingerprint) ?? [];
    rows.set(fingerprint, row);
    return row;
  };
  const extend = (
    sources: GraphNode[],
    targets: GraphNode[],
    row: GraphNode[],
    position: number,
    stateChecks: boolean[],
    actionChecks: boolean[],
  ) => {
    for (let index = 0; index < sources.length; index++) {
      const source = sources[index];
      const successors = tableau.nodes[source.tableau].successors;
      for (let successor = 0; successor < successors.length; successor++) {
        const tableauNode = successors[successor];
        const existing = row[tableauNode];
        if (existing === undefined) {
          if (!checks.isConsistent(tableauNode, position)) continue;
          const target = createNode(
            checks.getFingerprint(position),
            tableauNode,
            position,
            stateChecks,
          );
          addTransition(source, target, actionChecks, position);
          targets.push(target);
          row[tableauNode] = target;
          continue;
        }
        if (!source.successors.includes(existing)) {
          addTransition(source, existing, actionChecks, position);
        }
        if (existing.position === position) continue;
        graph.isPartial = true;
        if (isComplete && !targets.includes(existing)) targets.push(existing);
      }
    }
  };
  const initialRow = getRow(checks.getFingerprint(0));
  const initialChecks = checks.getStates(0);
  const initialStutters = checks.getStutters(0);
  for (let tableauNode = 0; tableauNode < tableau.initialCount; tableauNode++) {
    if (!checks.isConsistent(tableauNode, 0)) continue;
    const node = createNode(checks.getFingerprint(0), tableauNode, 0, initialChecks);
    graph.initial.push(node);
    initialRow[tableauNode] = node;
  }
  for (const source of graph.initial) {
    for (const tableauNode of tableau.nodes[source.tableau].successors) {
      const target = initialRow[tableauNode];
      if (!target) {
        graph.isPartial = true;
        continue;
      }
      addTransition(source, target, initialStutters, 0);
    }
  }
  let sources = [...graph.initial];
  if (isComplete) extend(sources, sources, initialRow, 0, initialChecks, initialStutters);
  for (let position = 1; position < checks.length; position++) {
    const row = getRow(checks.getFingerprint(position));
    const stateChecks = checks.getStates(position);
    const targets: GraphNode[] = [];
    extend(sources, targets, row, position, stateChecks, checks.getSteps(position));
    extend(targets, targets, row, position, stateChecks, checks.getStutters(position));
    sources = targets;
  }
  return graph;
};

const findLasso = (solution: Solution, initial: GraphNode[]): TraceLasso | undefined => {
  const promises = solution.promises;
  const tableauNodes = solution.tableau?.nodes ?? [];
  const stack: GraphNode[] = [];
  let firstNumber = 1;
  let secondNumber = MAX_FIRST + 1;
  let thirdNumber = MAX_SECOND + 1;
  let startSecondNumber = secondNumber;
  let startThirdNumber = thirdNumber;
  let firstComponentNumber = secondNumber;
  let secondComponentNumber = thirdNumber;
  let model = solution.models[0];
  let initialNode = initial[0];
  let lasso: TraceLasso | undefined;

  const isEventuallyAlways = (node: GraphNode, transition: number) => {
    const actionChecks = node.actionChecks[transition];
    const checks = model.eventuallyAlways;
    for (let index = 0; index < checks.length; index++) {
      if (!actionChecks[checks[index]]) return false;
    }
    return true;
  };
  const getLasso = (node: GraphNode): TraceLasso => {
    const cycle: GraphNode[] = [];
    const lowNumber = thirdNumber - 1;
    const states = model.infinitelyOftenStates;
    const actions = model.infinitelyOftenActions;
    const isStateFound = states.map(() => false);
    const isActionFound = actions.map(() => false);
    const isPromiseFound = promises.map(() => false);
    let count = states.length + actions.length + promises.length;
    let current = node;
    while (count > 0) {
      current.number = thirdNumber;
      const countBefore = count;
      search: while (true) {
        for (let index = 0; index < states.length; index++) {
          if (!isStateFound[index] && current.stateChecks[states[index]]) {
            isStateFound[index] = true;
            count--;
          }
        }
        for (let index = 0; index < promises.length; index++) {
          if (
            !isPromiseFound[index] &&
            solution.isFulfilling(tableauNodes[current.tableau].particle, promises[index])
          ) {
            isPromiseFound[index] = true;
            count--;
          }
        }
        if (count <= 0) break;
        let inComponent: GraphNode | undefined;
        let unvisited: GraphNode | undefined;
        const countBeforeActions = count;
        for (let index = 0; index < current.successors.length; index++) {
          const target = current.successors[index];
          const targetNumber = target.number;
          if (lowNumber <= targetNumber && targetNumber <= thirdNumber) {
            inComponent = target;
            for (let action = 0; action < actions.length; action++) {
              if (!isActionFound[action] && current.actionChecks[index][actions[action]]) {
                isActionFound[action] = true;
                count--;
              }
            }
          }
          if (count < countBeforeActions) {
            cycle.push(current);
            current = target;
            thirdNumber++;
            break search;
          }
          if (lowNumber <= targetNumber && targetNumber < thirdNumber) unvisited = target;
        }
        if (count < countBefore && inComponent) {
          cycle.push(current);
          current = inComponent;
          thirdNumber++;
          break;
        }
        while (unvisited === undefined) {
          current = pop(cycle);
          for (let index = 0; index < current.successors.length; index++) {
            const target = current.successors[index];
            if (lowNumber <= target.number && target.number < thirdNumber) {
              cycle.push(current);
              unvisited = target;
              break;
            }
          }
        }
        cycle.push(current);
        current = unvisited;
        current.number = thirdNumber;
      }
    }
    thirdNumber++;
    current.number = thirdNumber;
    close: while (current !== node) {
      let isFound = false;
      for (let index = 0; index < current.successors.length; index++) {
        const target = current.successors[index];
        if (lowNumber <= target.number && target.number < thirdNumber) {
          cycle.push(current);
          if (target === node) break close;
          isFound = true;
          current = target;
          current.number = thirdNumber;
          break;
        }
      }
      if (!isFound) current = pop(cycle);
    }
    if (cycle.length === 0) cycle.push(current);
    // Deviation from TLC: LiveCheck1#printErrorTrace shows the behavior's states in order, not those of the lasso it found, which differ once the behavior revisits a state.
    const prefix = getPath(initialNode, node);
    const positions = [0];
    for (let index = 1; index < prefix.length; index++) {
      if (prefix[index].fingerprint !== prefix[index - 1].fingerprint) {
        positions.push(getStepTo(prefix[index - 1], prefix[index]));
      }
    }
    const cyclePosition = positions.length;
    for (let index = 1; index < cycle.length; index++) {
      if (cycle[index].fingerprint !== cycle[index - 1].fingerprint) {
        positions.push(getStepTo(cycle[index - 1], cycle[index]));
      }
    }
    const last = cycle[cycle.length - 1];
    // Deviation from TLC: LiveCheck1#printErrorTrace names the behavior's step after the lasso's last state as the step back, wherever it goes, and throws when there is none.
    return {
      positions,
      cyclePosition,
      backPosition: last.fingerprint === node.fingerprint ? undefined : getStepTo(last, node),
    };
  };
  const checkSubcomponent = (node: GraphNode) => {
    const states = model.infinitelyOftenStates;
    const actions = model.infinitelyOftenActions;
    const isStateFound = states.map(() => false);
    const isActionFound = actions.map(() => false);
    const isPromiseFound = promises.map(() => false);
    const pending = [node];
    node.number++;
    while (pending.length > 0) {
      const current = pop(pending);
      for (let index = 0; index < states.length; index++) {
        if (!isStateFound[index]) isStateFound[index] = current.stateChecks[states[index]];
      }
      for (let index = 0; index < current.successors.length; index++) {
        const target = current.successors[index];
        const targetNumber = target.number;
        if (targetNumber >= thirdNumber) {
          for (let action = 0; action < actions.length; action++) {
            if (!isActionFound[action]) {
              isActionFound[action] = current.actionChecks[index][actions[action]];
            }
          }
        }
        if (targetNumber === thirdNumber) {
          target.number++;
          pending.push(target);
        }
      }
      for (let index = 0; index < promises.length; index++) {
        if (solution.isFulfilling(tableauNodes[current.tableau].particle, promises[index])) {
          isPromiseFound[index] = true;
        }
      }
    }
    thirdNumber += 2;
    if (
      lasso === undefined &&
      !isStateFound.includes(false) &&
      !isActionFound.includes(false) &&
      !isPromiseFound.includes(false)
    ) {
      lasso = getLasso(node);
    }
  };
  const canStutter = (node: GraphNode) => {
    const stutter = node.successors.indexOf(node);
    return (
      stutter !== -1 && firstComponentNumber <= node.number && isEventuallyAlways(node, stutter)
    );
  };
  const extractSubcomponent = (node: GraphNode) => {
    let popped = pop(stack);
    if (popped === node && !canStutter(node)) {
      node.number = thirdNumber++;
      return false;
    }
    popped.number = thirdNumber;
    while (popped !== node) {
      popped = pop(stack);
      popped.number = thirdNumber;
    }
    return true;
  };
  const checkSubcomponents = (node: GraphNode): number => {
    let lowlink = secondNumber++;
    node.number = lowlink;
    stack.push(node);
    for (let index = 0; index < node.successors.length; index++) {
      const target = node.successors[index];
      let targetNumber = target.number;
      if (firstComponentNumber <= targetNumber && isEventuallyAlways(node, index)) {
        if (
          targetNumber < startSecondNumber ||
          (secondComponentNumber <= targetNumber && targetNumber < startThirdNumber)
        ) {
          targetNumber = checkSubcomponents(target);
        }
        if (targetNumber < lowlink) lowlink = targetNumber;
      }
    }
    if (lowlink === node.number && extractSubcomponent(node)) checkSubcomponent(node);
    return lowlink;
  };
  const extractComponent = (node: GraphNode) => {
    let popped = pop(stack);
    if (popped === node && !node.successors.includes(node)) {
      node.number = MAX_FIRST;
      return undefined;
    }
    const nodes: GraphNode[] = [];
    firstComponentNumber = secondNumber++;
    secondComponentNumber = thirdNumber;
    popped.number = firstComponentNumber;
    nodes.push(popped);
    while (popped !== node) {
      popped = pop(stack);
      popped.number = firstComponentNumber;
      nodes.push(popped);
    }
    return nodes;
  };
  const checkComponent = (node: GraphNode) => {
    const nodes = extractComponent(node);
    if (!nodes) return;
    for (const errorModel of solution.models) {
      model = errorModel;
      startSecondNumber = secondNumber;
      startThirdNumber = thirdNumber;
      for (let index = nodes.length - 1; index >= 0; index--) {
        if (nodes[index].number < startThirdNumber) checkSubcomponents(nodes[index]);
      }
    }
  };
  const checkComponents = (node: GraphNode): number => {
    let lowlink = firstNumber++;
    node.number = lowlink;
    stack.push(node);
    for (let index = 0; index < node.successors.length; index++) {
      const target = node.successors[index];
      const targetNumber = target.number === 0 ? checkComponents(target) : target.number;
      if (targetNumber < lowlink) lowlink = targetNumber;
    }
    if (lowlink === node.number) checkComponent(node);
    return lowlink;
  };
  for (const node of initial) {
    initialNode = node;
    if (node.number === 0) checkComponents(node);
    if (lasso) return lasso;
  }
  return undefined;
};

const createTraceAtoms = (
  trace: Value[][],
  atoms: LiveAtoms<Value[]>,
  atomIds: ReadonlyMap<LiveExpression, number>,
): LiveAtoms<number> => {
  const states = new Int8Array(trace.length * atomIds.size);
  const steps = new Int8Array(trace.length * atomIds.size);
  const stutters = new Int8Array(trace.length * atomIds.size);
  return {
    holdsState: (atom, position) => {
      const id = atomIds.get(atom);
      if (id === undefined) return atoms.holdsState(atom, trace[position]);
      const cell = position * atomIds.size + id;
      if (states[cell] === UNKNOWN) {
        states[cell] = atoms.holdsState(atom, trace[position]) ? HOLDS : FAILS;
      }
      return states[cell] === HOLDS;
    },
    holdsAction: (atom, position, next) => {
      const id = atomIds.get(atom);
      if (id === undefined) return atoms.holdsAction(atom, trace[position], trace[next]);
      const results = position === next ? stutters : steps;
      const cell = next * atomIds.size + id;
      if (results[cell] === UNKNOWN) {
        results[cell] = atoms.holdsAction(atom, trace[position], trace[next]) ? HOLDS : FAILS;
      }
      return results[cell] === HOLDS;
    },
  };
};

export const findTraceLasso = (
  trace: Value[][],
  getStateFingerprint: (state: Value[]) => bigint,
  solutions: Solution[],
  atoms: LiveAtoms<Value[]>,
  atomIds: ReadonlyMap<LiveExpression, number>,
  isShared: boolean,
  fingerprintView: ((state: Value[]) => void) | undefined,
): TraceLasso | undefined => {
  const traceAtoms = createTraceAtoms(trace, atoms, atomIds);
  const stateCache = new Map<LiveExpression, boolean>();
  const holds = (check: LiveExpression, position: number, next: number | undefined) => {
    stateCache.clear();
    return evaluateLive(check, position, next, traceAtoms, stateCache);
  };
  const statePositions = trace.map((_state, position) => position);
  const stepPositions = trace.map((_state, position) => position);
  const firstStates = new Map<bigint, number>();
  const firstSteps = new Map<number, number>();
  const fingerprints: bigint[] = [];
  // TLC's LiveCheck1#constructBEGraph fingerprints a state, which sorts its records, only after it checks the states before it.
  const getFingerprint = (position: number) => {
    if (position < fingerprints.length) return fingerprints[position];
    const fingerprint = getStateFingerprint(trace[position]);
    fingerprints.push(fingerprint);
    if (!isShared) return fingerprint;
    const first = firstStates.get(fingerprint) ?? position;
    firstStates.set(fingerprint, first);
    if (isSameState(trace[first], trace[position])) statePositions[position] = first;
    if (position === 0) return fingerprint;
    const key = statePositions[position - 1] * trace.length + statePositions[position];
    stepPositions[position] = firstSteps.get(key) ?? position;
    firstSteps.set(key, stepPositions[position]);
    return fingerprint;
  };
  const solutionChecks = solutions.map((solution): TraceChecks => {
    const states: boolean[][] = [];
    const steps: boolean[][] = [];
    const stutters: boolean[][] = [];
    const consistent: boolean[][] = [];
    const statePredicates = solution.tableau?.nodes.map((node) => node.statePredicates) ?? [];
    let fingerprinted = 0;
    return {
      length: trace.length,
      getFingerprint: (position) => {
        // TLC's LiveCheck1#constructBEGraph fingerprints the trace again for each solution, which evaluates the VIEW.
        if (position === fingerprinted) {
          fingerprinted++;
          if (position < fingerprints.length) fingerprintView?.(trace[position]);
        }
        return getFingerprint(position);
      },
      getStates: (position) => {
        const first = statePositions[position];
        return (states[first] ??= solution.stateChecks.map((check) =>
          holds(check, first, undefined),
        ));
      },
      getSteps: (position) => {
        const first = stepPositions[position];
        return (steps[first] ??= solution.actionChecks.map((check) =>
          holds(check, first - 1, first),
        ));
      },
      getStutters: (position) => {
        const first = statePositions[position];
        return (stutters[first] ??= solution.actionChecks.map((check) =>
          holds(check, first, first),
        ));
      },
      isConsistent: (tableauNode, position) => {
        const first = statePositions[position];
        const row = (consistent[first] ??= []);
        const known = isShared ? row[tableauNode] : undefined;
        if (known !== undefined) return known;
        row[tableauNode] = statePredicates[tableauNode].every((predicate) =>
          holds(predicate, first, undefined),
        );
        return row[tableauNode];
      },
    };
  });
  const partial: number[] = [];
  for (let index = 0; index < solutions.length; index++) {
    const graph = createGraph(solutions[index], solutionChecks[index], IS_NOT_COMPLETE);
    const lasso = findLasso(solutions[index], graph.initial);
    if (lasso) return lasso;
    if (graph.isPartial) partial.push(index);
  }
  // Deviation from TLC: LiveCheck1#constructBEGraph gives the initial state no stuttering step to a tableau node that isn't initial and goes on from no node a revisited state reaches, so it misses a violation past them.
  for (const index of partial) {
    const graph = createGraph(solutions[index], solutionChecks[index], IS_COMPLETE);
    const lasso = findLasso(solutions[index], graph.initial);
    if (lasso) return lasso;
  }
  return undefined;
};
