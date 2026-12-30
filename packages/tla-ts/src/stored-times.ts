import type { Definition, Expression } from "./ast";
import { hasStoredTime } from "./clock-cover";
import { closeLimits, LATE_TIMES, LOWEST_LIMITS, readLimit } from "./endless-clock";
import { getField, getPathName, isFunction } from "./endless-counter";
import { TlaMissingStepError, TlaStoredTimeError } from "./errors";
import type { Environment, Scope } from "./evaluate";
import { forEachSuccessor, type Successor } from "./successors";
import { findKeyPosition, type FunctionValue, isSameValue, type Value } from "./values";

const STEP_END = "StepEnd@ProgramCode";

export interface TimedAction {
  name: string | undefined;
  expression: Expression;
  scope: Scope | undefined;
}

interface Zone {
  nodes: Value[];
  parts: FunctionValue;
  limits: (bigint | undefined)[][];
}

export const createRunEnvironment = (environment: Environment): Environment => {
  const stepEnd = environment.definitions.get(STEP_END);
  if (stepEnd?.kind !== "Operator") throw new TlaMissingStepError(STEP_END);
  const location = stepEnd.location;
  const run: Expression = { kind: "Identifier", name: stepEnd.params[0].name, location };
  const definition: Definition = {
    ...stepEnd,
    body: {
      kind: "Record",
      fields: [
        { name: "state", value: stepEnd.body, location },
        {
          name: "time",
          value: { kind: "FieldAccess", record: run, field: "time", location },
          location,
        },
      ],
      location,
    },
  };
  return {
    ...environment,
    definitions: new Map(environment.definitions).set(STEP_END, definition),
    evaluators: new WeakMap(),
    entryEvaluators: new WeakMap(),
    operatorCodes: new WeakMap(),
    definitionEvaluators: new WeakMap(),
    nextRunners: new WeakMap(),
  };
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

const isSameField = (first: Value | undefined, second: Value | undefined, name: string) => {
  const left = getField(first, name);
  const right = getField(second, name);
  return left === undefined || right === undefined ? left === right : isSameValue(left, right);
};

const isSameNode = (node: Value | undefined, first: Zone, second: Zone): boolean => {
  if (node === undefined || node === 0) return true;
  const part = getPart(first, node);
  const other = getPart(second, node);
  if (part === undefined || other === undefined || !isSameValue(part, other)) return false;
  const terms = getField(part, "terms");
  return [part, ...(isFunction(terms) ? terms.range : [])].every((term) =>
    ["p", "n"].every((side) => isSameNode(getField(term, side), first, second)),
  );
};

const isSameComparison = (first: TimedRun, second: TimedRun, depth: number) => {
  const left = getField(first.taken[depth], "fact");
  const right = getField(second.taken[depth], "fact");
  return (
    right !== undefined &&
    isSameField(first.taken[depth], second.taken[depth], "count") &&
    ["u", "v", "c", "k"].every((name) => isSameField(left, right, name)) &&
    ["u", "v"].every((side) => isSameNode(getField(left, side), first.zone, second.zone))
  );
};

const coverEveryTime = (runs: readonly TimedRun[], depth = 0): boolean =>
  runs.some((run) => run.taken.length === depth) ||
  runs.some((run) => {
    const alike = runs.filter((other) => isSameComparison(run, other, depth));
    if (alike[0] !== run) return false;
    const covered = alike.filter((outcome) => {
      const same = alike.filter((other) => isSameValue(other.taken[depth], outcome.taken[depth]));
      return same[0] === outcome && coverEveryTime(same, depth + 1);
    });
    const choices = new Set(covered.map((outcome) => getField(outcome.taken[depth], "choice")));
    const orders = new Set(
      covered.flatMap((outcome) => {
        const order = getField(getField(outcome.taken[depth], "fact"), "run");
        return typeof order === "object" && order.kind === "Set" ? order.elements : [];
      }),
    );
    const isEqualLeftOut = orders.has("lt") && orders.has("gt") && !orders.has("eq");
    return choices.size === getField(run.taken[depth], "count") && !isEqualLeftOut;
  });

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
  runEnvironment: Environment,
): TlaStoredTimeError | undefined => {
  const heap = state[0];
  const reached = hasStoredTime(state) ? readZone(getField(heap, "time")) : undefined;
  if (reached === undefined || !limitToReachedTimes(reached)) return undefined;
  let unsure: { name: string | undefined; times: Value[] } | undefined;
  for (const action of actions) {
    let isSafe = false;
    let times: Value[] | undefined;
    const runs: TimedRun[] = [];
    const visit = (successor: Successor) => {
      const ended = getField(successor.state[0], "state");
      const time = getField(successor.state[0], "time");
      const zone = readZone(time);
      const taken = getField(time, "taken");
      if (ended === undefined || zone === undefined || !isFunction(taken))
        throw new TlaMissingStepError(STEP_END);
      if (isFair && isSameValue(heap, ended)) return false;
      const run = { zone, taken: taken.range };
      runs.push(run);
      const tighter = findTighterPair(reached, zone);
      isSafe = tighter === undefined && isLastingRun(run, reached);
      times ??= tighter ?? reached.nodes;
      return isSafe;
    };
    forEachSuccessor(action.expression, state, runEnvironment, visit, action.scope);
    isSafe ||= coverEveryTime(runs);
    if (isSafe && !isFair) return undefined;
    if (!isSafe && times !== undefined) unsure ??= { name: action.name, times };
  }
  return unsure && new TlaStoredTimeError(unsure.name, nameTimes(heap, unsure.times), isFair);
};
