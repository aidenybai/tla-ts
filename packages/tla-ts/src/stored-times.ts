import { type Definition, type Expression, someChild } from "./ast";
import { hasStoredTime } from "./clock-cover";
import { closeLimits, LATE_TIMES, LOWEST_LIMITS, readLimit } from "./endless-clock";
import { getField, getPathName, isFunction } from "./endless-counter";
import { TlaMissingStepError, TlaStoredTimeError } from "./errors";
import { type Environment, evaluate, type Scope, type State } from "./evaluate";
import type { SpecAction } from "./spec-description";
import { forEachSuccessor, type Successor } from "./successors";
import { findKeyPosition, type FunctionValue, isSameValue, type Value } from "./values";

const STEP_END = "StepEnd@ProgramCode";
const EXIT_STEP = "ExitStep@ProgramCode";

export interface TimedAction {
  name: string | undefined;
  expression: Expression;
  scope: Scope | undefined;
  step?: SpecAction;
}

export type StepChanges = ReadonlyMap<SpecAction, "none" | "some" | "every">;

interface TakenStep {
  index: number;
  action?: SpecAction;
}

export interface TimedSteps {
  hasSure: boolean;
  changes: StepChanges | undefined;
}

export const readStepChanges = (
  index: number,
  successors: readonly TakenStep[],
  timedActions: ReadonlyMap<SpecAction, boolean>,
): StepChanges => {
  const changes = new Map<SpecAction, "none" | "some" | "every">();
  for (const successor of successors) {
    if (successor.action === undefined || !timedActions.has(successor.action)) continue;
    const change = successor.index === index ? "none" : "every";
    const earlier = changes.get(successor.action) ?? change;
    changes.set(successor.action, earlier === change ? change : "some");
  }
  for (const [action, change] of changes) {
    if (change === "every" && timedActions.get(action) === true) changes.set(action, "none");
  }
  return changes;
};

export interface StepRunner {
  environment: Environment;
  getEnd: (run: Value, state: Value[]) => Value;
}

interface Zone {
  nodes: Value[];
  parts: FunctionValue;
  limits: (bigint | undefined)[][];
}

export const createStepRunner = (environment: Environment): StepRunner => {
  const stepEnd = environment.definitions.get(STEP_END);
  const exitStep = environment.definitions.get(EXIT_STEP);
  if (stepEnd?.kind !== "Operator") throw new TlaMissingStepError(STEP_END);
  const location = stepEnd.location;
  const name = stepEnd.params[0].name;
  const definition: Definition = {
    ...stepEnd,
    body: {
      kind: "Record",
      fields: [{ name: "run", value: { kind: "Identifier", name, location }, location }],
      location,
    },
  };
  const definitions = new Map(environment.definitions).set(STEP_END, definition);
  if (exitStep?.kind === "Operator") {
    const exited: Expression = { kind: "Identifier", name: exitStep.params[1].name, location };
    definitions.set(EXIT_STEP, {
      ...exitStep,
      body: {
        kind: "SetEnumeration",
        elements: [
          { kind: "Record", fields: [{ name: "exited", value: exited, location }], location },
        ],
        location,
      },
    });
  }
  return {
    environment: {
      ...environment,
      definitions,
      evaluators: new WeakMap(),
      entryEvaluators: new WeakMap(),
      operatorCodes: new WeakMap(),
      definitionEvaluators: new WeakMap(),
      nextRunners: new WeakMap(),
    },
    getEnd: (run, state) =>
      evaluate(stepEnd.body, {
        environment,
        scope: {
          name,
          binding: { kind: "Value", value: run, argument: undefined, isSelf: false },
          parent: undefined,
        },
        state,
        next: undefined,
      }),
  };
};

export const hasTimedSteps = (environment: Environment) => {
  const stepEnd = environment.definitions.get(STEP_END);
  const isClockEnd = (expression: Expression): boolean =>
    (expression.kind === "Apply" && expression.operator.startsWith("RandomStepEnd")) ||
    someChild(expression, isClockEnd);
  return stepEnd?.kind === "Operator" && isClockEnd(stepEnd.body);
};

const readZone = (time: Value | undefined): Zone | undefined => {
  const nodes = getField(time, "nodes");
  const bounds = getField(time, "bounds");
  if (!isFunction(nodes) || !isFunction(bounds)) return undefined;
  return {
    nodes: bounds.domain,
    parts: nodes,
    limits: bounds.range.map((row) => (isFunction(row) ? row.range.map(readLimit) : [])),
  };
};

const getPart = (zone: Zone, node: Value | undefined) =>
  node === undefined ? undefined : zone.parts.range[findKeyPosition(zone.parts, node)];

const tighten = (zone: Zone, row: number, column: number, limit: bigint) => {
  const current = zone.limits[row][column];
  if (current === undefined || limit < current) zone.limits[row][column] = limit;
};

const limitToReachedTimes = (zone: Zone) => {
  const fixed = zone.nodes.indexOf(0);
  for (let position = 0; position < zone.nodes.length; position++) {
    const part = getPart(zone, zone.nodes[position]);
    const late = LATE_TIMES.get(getField(part, "clock"));
    const lowest = LOWEST_LIMITS.get(getField(part, "clock"));
    if (getField(part, "kind") !== "read" || late === undefined || lowest === undefined) continue;
    tighten(zone, position, fixed, late * 2n + 1n);
    tighten(zone, fixed, position, lowest);
  }
  return closeLimits(zone.limits);
};

interface TimedRun {
  zone: Zone;
  taken: readonly Value[];
}

export const hasChoice = (expression: Expression): boolean =>
  expression.kind === "Exists" || someChild(expression, hasChoice);

const coverEveryTime = (runs: readonly TimedRun[], depth = 0): boolean => {
  if (runs.length === 0) return false;
  if (runs[0].taken.length === depth) return true;
  const count = getField(runs[0].taken[depth], "count");
  return (
    typeof count === "number" &&
    Array.from({ length: count }, (_value, index) => index + 1).every((choice) =>
      coverEveryTime(
        runs.filter((run) => getField(run.taken[depth], "choice") === choice),
        depth + 1,
      ),
    )
  );
};

const isNew = (node: Value, reached: Zone) => !reached.nodes.includes(node);

const isLastingFact = (fact: Value | undefined, run: Zone, reached: Zone) => {
  const first = getField(fact, "u");
  const second = getField(fact, "v");
  const orders = getField(fact, "run");
  if (typeof orders !== "object" || orders.kind !== "Set") return false;
  const part = getPart(run, first === 0 ? second : first);
  const isRounded = getField(part, "kind") === "round";
  if (isRounded && first !== 0 && second !== 0) return false;
  const terms = [getField(part, "p"), getField(part, "n")];
  const sides = !isRounded ? [first, second] : first === 0 ? terms.reverse() : terms;
  const isRead = (node: Value | undefined) =>
    node === 0 || getField(getPart(run, node), "kind") === "read";
  const higher = sides[0];
  const lower = sides[1];
  if (higher === undefined || lower === undefined || !sides.every(isRead)) return false;
  const isHigherNew = isNew(higher, reached);
  if (isHigherNew === isNew(lower, reached)) return !isHigherNew && !isRounded;
  return orders.elements.includes(isHigherNew ? "gt" : "lt");
};

const isReachedInTime = (run: Zone, reached: Zone) =>
  run.nodes.every((node, column) => {
    const late = LATE_TIMES.get(getField(getPart(run, node), "clock"));
    return (
      late === undefined ||
      !isNew(node, reached) ||
      run.nodes.every((other, row) => {
        const limit = run.limits[row][column];
        return limit === undefined || isNew(other, reached) || limit > -late * 2n;
      })
    );
  });

const isLastingRun = (run: TimedRun, reached: Zone) =>
  isReachedInTime(run.zone, reached) &&
  run.taken.every(
    (choice) =>
      getField(choice, "isBlind") === true ||
      isLastingFact(getField(choice, "fact"), run.zone, reached),
  );

const findTighterPair = (reached: Zone, run: Zone) => {
  const positions = reached.nodes.map((node) => run.nodes.indexOf(node));
  for (let row = positions.length - 1; row >= 0; row--) {
    for (let column = positions.length - 1; column >= 0; column--) {
      const limit = run.limits[positions[row]][positions[column]];
      const needed = reached.limits[row][column];
      if (limit !== undefined && (needed === undefined || limit < needed)) {
        return [reached.nodes[row], reached.nodes[column]];
      }
    }
  }
  return undefined;
};

export const isLastingStep = (state: State, time: Value | undefined) => {
  const reached = readZone(getField(state[0], "time"));
  const zone = readZone(time);
  const taken = getField(time, "taken");
  return (
    reached !== undefined &&
    zone !== undefined &&
    isFunction(taken) &&
    limitToReachedTimes(reached) &&
    findTighterPair(reached, zone) === undefined &&
    isLastingRun({ zone, taken: taken.range }, reached)
  );
};

const nameTimes = (heap: Value, wanted: Value[]) => {
  const names = new Map<Value, string>();
  const visited = new Set<Value>();
  const pending: { value: Value; path: Value[] }[] = [{ value: heap, path: [] }];
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const value = entry.value;
    if (!isFunction(value) || visited.has(value)) continue;
    visited.add(value);
    if (getField(value, "host") === "clock") {
      const node = getField(value, "p");
      if (node !== undefined && wanted.includes(node) && !names.has(node)) {
        names.set(node, getPathName(heap, entry.path));
      }
      continue;
    }
    for (let index = 0; index < value.domain.length; index++) {
      if (entry.path.length === 0 && value.domain[index] === "time") continue;
      pending.push({ value: value.range[index], path: [...entry.path, value.domain[index]] });
    }
  }
  return [...new Set(names.values())].sort();
};

export const findStoredTimeError = (
  state: Value[],
  actions: readonly TimedAction[],
  isFair: boolean,
  runner: StepRunner,
  changes?: StepChanges,
): TlaStoredTimeError | undefined => {
  const heap = state[0];
  const reached = hasStoredTime(state) ? readZone(getField(heap, "time")) : undefined;
  if (reached === undefined || !limitToReachedTimes(reached)) return undefined;
  let unsure: { name: string | undefined; times: Value[] } | undefined;
  for (const action of actions) {
    const change =
      changes === undefined || action.step === undefined
        ? "some"
        : (changes.get(action.step) ?? "none");
    if (change === "none") continue;
    let isSafe = false;
    let times: Value[] | undefined;
    const runs: TimedRun[] = [];
    const visit = (successor: Successor) => {
      const exited = getField(successor.state[0], "exited");
      if (isFair && exited !== undefined) return false;
      const ended = exited ?? getField(successor.state[0], "run");
      const time = getField(ended, "time");
      const zone = readZone(time);
      const taken = getField(time, "taken");
      if (ended === undefined || zone === undefined || !isFunction(taken))
        throw new TlaMissingStepError(STEP_END);
      const isChanged = !isFair || change === "every";
      if (!isChanged && isSameValue(heap, runner.getEnd(ended, state))) return false;
      const run = { zone, taken: taken.range };
      runs.push(run);
      const tighter = findTighterPair(reached, zone);
      isSafe = tighter === undefined && isLastingRun(run, reached);
      times ??= tighter ?? reached.nodes;
      return isSafe;
    };
    forEachSuccessor(action.expression, state, runner.environment, visit, action.scope);
    isSafe ||= !hasChoice(action.expression) && coverEveryTime(runs);
    if (isSafe && !isFair) return undefined;
    if (!isSafe && times !== undefined) unsure ??= { name: action.name, times };
  }
  return unsure && new TlaStoredTimeError(unsure.name, nameTimes(heap, unsure.times), isFair);
};
