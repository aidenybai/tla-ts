import type { Definition, Expression } from "./ast";
import type { ClockCover } from "./clock-cover";
import { isVirtualMachineError, TlaAssertionError, TlaError } from "./errors";
import type { Environment } from "./evaluate";
import {
  addSeenFingerprint,
  createSeenFingerprints,
  getStateHash,
  hasSeenFingerprint,
  type SeenFingerprints,
  writeStateFingerprint,
} from "./fingerprints";
import { numberFromRecord } from "./step-engine/native-values";
import type { Successor } from "./successors";
import {
  createRecord,
  createTuple,
  findKeyPosition,
  type FunctionValue,
  getFingerprintError,
  isSameValue,
  TextUnits,
  updateFunction,
  type Value,
} from "./values";

export const COUNTED_SUCCESSORS = 10_000;
export const COUNTED_STATES = 500_000;
export const COUNTED_CLOCK_STATES = 100_000;
export const COUNTED_ORDER_STATES = 100;
const MOST_COUNTED = Number.MAX_SAFE_INTEGER - COUNTED_STATES;
const MOST_UNKNOWN_STATES = 8;
export const MOST_TRIED_COUNTERS = MOST_UNKNOWN_STATES;
const MOST_DISTINCT_STATES = 10_000;
const HEAP_PAGE_SIZE = 256;

export interface Counter {
  variable: number;
  path: Value[];
  step: number;
}

export interface CounterTries {
  left: number;
  failed: Counter[];
}

interface PathNode {
  key: Value;
  parent: PathNode | undefined;
}

const UNPROVED = new Error("The counter isn't proved");

export const isFunction = (value: Value | undefined): value is FunctionValue =>
  typeof value === "object" && value.kind === "Function";

export const getField = (value: Value | undefined, name: string) => {
  if (!isFunction(value) || typeof value.domain[0] !== "string") return undefined;
  const position = findKeyPosition(value, name);
  return position === -1 ? undefined : value.range[position];
};

const getInteger = (value: Value) => {
  if (getField(value, "type") !== "number") return undefined;
  const number = getField(value, "value");
  if (number === undefined) return undefined;
  const integer = numberFromRecord(number);
  return Number.isInteger(integer) && !Object.is(integer, -0) ? integer : undefined;
};

const getOffset = (value: Value) => {
  if (getField(value, "host") !== "count") return undefined;
  const offset = getField(value, "by");
  return typeof offset === "number" ? offset : undefined;
};

const createCount = (offset: number) =>
  createRecord([
    ["type", "number"],
    ["host", "count"],
    ["by", offset],
  ]);

const toPath = (node: PathNode | undefined) => {
  const path: Value[] = [];
  for (let current = node; current !== undefined; current = current.parent) path.push(current.key);
  return path.reverse();
};

const isBailTest = (condition: Expression): boolean =>
  condition.kind === "Or"
    ? isBailTest(condition.operands[0])
    : condition.kind === "Apply" &&
      condition.operator === "=" &&
      condition.args[1].kind === "String" &&
      condition.args[1].value === "bail";

const getFullForm = (definition: Definition | undefined) => {
  if (definition?.kind !== "Operator" || definition.params.length !== 1) return undefined;
  const body = definition.body.kind === "Let" ? definition.body.body : undefined;
  if (body?.kind !== "If" || !isBailTest(body.condition)) return undefined;
  const full = body.consequent;
  return full.kind === "Apply" &&
    full.args.length === 1 &&
    full.args[0].kind === "Identifier" &&
    full.args[0].name === definition.params[0].name
    ? full.operator
    : undefined;
};

const COMPACT_FORM = /^Native(?:Step|Check|StepCheck)\d+@ProgramCode$/;

export const createFullFormEnvironment = (environment: Environment): Environment | undefined => {
  const substitutions = new Map(environment.substitutions);
  for (const name of environment.definitions.keys()) {
    if (!COMPACT_FORM.test(name)) continue;
    const full = getFullForm(environment.definitions.get(name));
    if (full === undefined) return undefined;
    substitutions.set(name, full);
  }
  if (substitutions.size === environment.substitutions.size) return undefined;
  return {
    ...environment,
    substitutions,
    evaluators: new WeakMap(),
    entryEvaluators: new WeakMap(),
    operatorCodes: new WeakMap(),
    definitionEvaluators: new WeakMap(),
    nextRunners: new WeakMap(),
  };
};

export const findCounter = (before: Value[], after: Value[]): Counter | undefined => {
  const changed = before.flatMap((value, index) => (isSameValue(value, after[index]) ? [] : index));
  if (changed.length !== 1) return undefined;
  const variable = changed[0];
  let left = before[variable];
  let right = after[variable];
  const path: Value[] = [];
  for (;;) {
    const start = getInteger(left);
    const end = getInteger(right);
    if (start !== undefined && end !== undefined) {
      const isEndless = Math.max(Math.abs(start), Math.abs(end)) < MOST_COUNTED;
      return isEndless ? { variable, path, step: end - start } : undefined;
    }
    if (!isFunction(left) || !isFunction(right)) return undefined;
    const domain = left.domain;
    if (domain.length !== right.domain.length) return undefined;
    let position = -1;
    for (let index = 0; index < domain.length; index++) {
      if (!isSameValue(domain[index], right.domain[index])) return undefined;
      if (isSameValue(left.range[index], right.range[index])) continue;
      if (position !== -1) return undefined;
      position = index;
    }
    if (position === -1) return undefined;
    path.push(domain[position]);
    left = left.range[position];
    right = right.range[position];
  }
};

export const isSameNumber = (left: Counter, right: Counter) =>
  left.variable === right.variable && isSameValue(createTuple(left.path), createTuple(right.path));

const forEachPart = (value: Value, visit: (part: Value, key: Value | undefined) => void) => {
  if (typeof value !== "object" || value.kind === "ModelValue" || value instanceof TextUnits)
    return;
  if (value.kind === "LazyFunction" && value.enumerated !== undefined) {
    forEachPart(value.enumerated, (part) => visit(part, undefined));
    return;
  }
  if (value.kind === "Set") {
    for (const element of value.elements) visit(element, undefined);
    return;
  }
  if (value.kind !== "Function") throw UNPROVED;
  const range = value.range;
  for (let index = 0; index < range.length; index++) {
    const key = value.domain[index];
    if (typeof key === "object") visit(key, undefined);
    visit(range[index], key);
  }
};

const findCounts = (root: Value, countless: Set<Value>) => {
  const holders = new Map<Value, boolean>();
  const pending: Value[] = [root];
  while (pending.length > 0) {
    const value = pending[pending.length - 1];
    if (typeof value !== "object" || countless.has(value) || holders.get(value) === true) {
      pending.pop();
      continue;
    }
    if (getOffset(value) !== undefined) {
      holders.set(value, true);
      continue;
    }
    const isEntered = holders.has(value);
    let isHolder = false;
    forEachPart(value, (part) => {
      if (typeof part !== "object") return;
      if (isEntered) isHolder ||= holders.get(part) === true;
      else if (!holders.has(part) && !countless.has(part)) pending.push(part);
    });
    if (isEntered) pending.pop();
    if (isEntered && !isHolder) countless.add(value);
    holders.set(value, isHolder);
  }
  const paths: Value[][] = [];
  const held: { value: Value; node: PathNode | undefined }[] = [{ value: root, node: undefined }];
  for (let entry = held.pop(); entry !== undefined; entry = held.pop()) {
    const node = entry.node;
    if (holders.get(entry.value) !== true) continue;
    if (getOffset(entry.value) !== undefined) {
      paths.push(toPath(node));
      continue;
    }
    forEachPart(entry.value, (part, key) => {
      if (holders.get(part) !== true) return;
      if (key === undefined) throw UNPROVED;
      held.push({ value: part, node: { key, parent: node } });
    });
  }
  return paths;
};

const getAt = (value: Value, path: readonly Value[]) => {
  let found: Value | undefined = value;
  for (const key of path) {
    if (!isFunction(found)) return undefined;
    const position: number = findKeyPosition(found, key);
    found = found.range[position];
  }
  return found;
};

const replaceAt = (state: Value[], variable: number, path: Value[], replacement: Value) =>
  state.map((value, index) =>
    index === variable ? updateFunction(value, path, 0, () => replacement) : value,
  );

const getUnknownState = (state: Value[], counter: Counter, countless: Set<Value>): Value[] => {
  const copies = state.flatMap((value, variable) =>
    findCounts(value, countless).map((path) => ({ variable, path })),
  );
  const counted = getAt(state[counter.variable], counter.path);
  if (counted === undefined) throw UNPROVED;
  const counterOffset = getOffset(counted);
  if (counterOffset === undefined) {
    if (copies.length > 0 || getInteger(counted) === undefined) throw UNPROVED;
    return replaceAt(state, counter.variable, counter.path, createCount(0));
  }
  if (counterOffset === 0) return state;
  return copies.reduce((moved, copy) => {
    const copyOffset = getOffset(getAt(state[copy.variable], copy.path) ?? 0) ?? 0;
    const distanceFromCounter = copyOffset - counterOffset;
    return replaceAt(moved, copy.variable, copy.path, createCount(distanceFromCounter));
  }, state);
};

const isProgramFault = (error: unknown) =>
  error instanceof TlaAssertionError &&
  !error.message.includes(
    'The first argument of Assert evaluated to FALSE; the second argument was:\n"tla-ts ',
  );

export interface CounterFault {
  root: number;
  steps: number[];
}

export type CounterProof =
  | { kind: "proved"; fault: CounterFault | undefined }
  | { kind: "unproved" };

interface CounterRoot {
  state: Value[];
  level: number;
}

export interface CounterSearch {
  roots: CounterRoot[];
  expand: (
    states: Value[][],
    levels: number[],
    position: number,
    isSeen: (hash: number, first: number, second: number) => boolean,
    onSuccessor: (successor: Successor | undefined) => void,
  ) => number;
  isViolated: (state: Value[]) => boolean;
  isDeadlockChecked: boolean;
  createCover: ((states: Value[][]) => ClockCover) | undefined;
}

const addSeenState = (seen: SeenFingerprints, state: Value[]) => {
  if (state.some((value) => getFingerprintError(value) !== undefined)) throw UNPROVED;
  const fingerprint = new Int32Array(2);
  writeStateFingerprint(state, fingerprint);
  const size = seen.size;
  addSeenFingerprint(seen, getStateHash(state), fingerprint[0], fingerprint[1]);
  return seen.size > size;
};

export const proveCounter = (counter: Counter, search: CounterSearch): CounterProof => {
  const states: Value[][] = [];
  const levels: number[] = [];
  const origins: { parent: number; step: number }[] = [];
  const known = createSeenFingerprints();
  const generated = createSeenFingerprints();
  const countless = new Set<Value>();
  const cover = search.createCover?.(states);
  let coveredRootCount = 0;
  const add = (state: Value[], level: number, parent: number, step: number) => {
    const unknown = getUnknownState(state, counter, countless);
    if (!addSeenState(known, unknown)) return false;
    if (known.size > MOST_DISTINCT_STATES) throw UNPROVED;
    if (cover?.isCovered(unknown) === true) return false;
    const coveredCount = cover?.add(unknown, states.length) ?? 0;
    if (parent === -1) coveredRootCount += coveredCount;
    states.push(unknown);
    if (states.length - coveredRootCount > MOST_UNKNOWN_STATES) throw UNPROVED;
    levels.push(level);
    origins.push({ parent, step });
    return search.isViolated(unknown);
  };
  const isGenerated = (hash: number, first: number, second: number) =>
    hasSeenFingerprint(generated.slots, hash, first, second);
  const isFaulty = (position: number) => {
    let step = 0;
    let isFaulted = false;
    try {
      const count = search.expand(states, levels, position, isGenerated, (successor) => {
        const isViolated =
          successor !== undefined &&
          addSeenState(generated, successor.state) &&
          add(successor.state, levels[position] + 1, position, step);
        isFaulted ||= isViolated;
        step++;
      });
      return isFaulted || (count === 0 && search.isDeadlockChecked);
    } catch (error) {
      if (isProgramFault(error)) return true;
      throw error;
    }
  };
  const createFault = (position: number): CounterFault => {
    const steps: number[] = [];
    let origin = origins[position];
    for (; origin.parent !== -1; origin = origins[origin.parent]) steps.push(origin.step);
    return { root: origin.step, steps: steps.reverse() };
  };
  try {
    let fault: CounterFault | undefined;
    for (let root = 0; root < search.roots.length; root++) {
      if (add(search.roots[root].state, search.roots[root].level, -1, root)) throw UNPROVED;
    }
    for (let position = 0; position < states.length; position++) {
      if (isFaulty(position)) fault ??= createFault(position);
    }
    return { kind: "proved", fault };
  } catch (error) {
    if (error === UNPROVED || error instanceof TlaError || isVirtualMachineError(error)) {
      return { kind: "unproved" };
    }
    throw error;
  }
};

const getKeyText = (key: Value) => {
  const units = getField(key, "value") ?? key;
  if (!isFunction(units) || units.functionClass !== "tuple") return undefined;
  return units.range.every((unit) => typeof unit === "number")
    ? String.fromCharCode(...units.range.map(Number))
    : undefined;
};

const findHolder = (environments: Value, id: number) => {
  const visited = new Set<Value>();
  const pending: { value: Value; name: string | undefined }[] = [
    { value: environments, name: undefined },
  ];
  for (let entry = pending.pop(); entry !== undefined; entry = pending.pop()) {
    const value = entry.value;
    if (typeof value !== "object" || visited.has(value)) continue;
    visited.add(value);
    if (getField(value, "type") === "object" && getField(value, "id") === id) return entry.name;
    const name = entry.name;
    forEachPart(value, (part, key) => {
      if (key !== undefined) pending.push({ value: part, name: getKeyText(key) ?? name });
    });
  }
  return undefined;
};

const getPrivateName = (heap: Value, path: readonly Value[]) => {
  const start = path.indexOf("privs");
  if (start === -1) return undefined;
  const description = getAt(heap, [...path.slice(0, start + 2), "key", "description"]);
  return description === undefined ? undefined : getKeyText(description);
};

export const getPathName = (before: Value, path: readonly Value[]): string => {
  const texts = path.flatMap((key) => getKeyText(key) ?? []);
  const name = getPrivateName(before, path) ?? texts[texts.length - 1] ?? "a number";
  const page = path[2];
  const slot = path[3];
  const environments = getField(before, "envs");
  if (path[0] !== "objs" || environments === undefined) return name;
  if (typeof page !== "number" || typeof slot !== "number") return name;
  const holder = findHolder(environments, (page - 1) * HEAP_PAGE_SIZE + slot);
  return holder === undefined ? name : `${holder}.${name}`;
};

export const getCounterName = (before: Value, after: Value) =>
  getPathName(before, findCounter([before], [after])?.path ?? []);
