import { createClockCover, getBounds, isCoveredBy } from "./clock-cover";
import { closeLimits, type Limits, readLimits, setLimits, UNITS_PER_MS } from "./endless-clock";
import {
  addSeenState,
  type CounterSearch,
  getField,
  isFunction,
  MOST_DISTINCT_STATES,
  UNPROVED,
} from "./endless-counter";
import { isVirtualMachineError, TlaError } from "./errors";
import { createSeenFingerprints } from "./fingerprints";
import type { Value } from "./values";

const LEAST_GROWTHS = 2;
const LEAST_TRIED_STATES = 1_000;
const TRIED_SHARE = 0.01;
const LAST_TIMES = new Map<Value | undefined, bigint>([
  ["date", 8_640_000_000_000_000n * UNITS_PER_MS * 2n + 1n],
  ["perf", (2n ** 73n / 1_000_000n + 1n) * 2n + 1n],
]);

const getLastLimit = (state: Value[], row: number, column: number) => {
  const nodes = getField(getField(state[0], "time"), "nodes");
  const node = isFunction(nodes) ? nodes.range[Math.max(row, column) - 1] : undefined;
  return getField(node, "kind") === "read" && (row === 0 || column === 0)
    ? LAST_TIMES.get(getField(node, "clock"))
    : undefined;
};

const isAbove = (limit: bigint | undefined, earlier: bigint | undefined) =>
  earlier !== undefined && (limit === undefined || limit > earlier);

const raiseGrowingLimits = (state: Value[], ancestors: Iterable<Value[]>): Value[] | undefined => {
  const bounds = getBounds(state);
  if (bounds === undefined) return undefined;
  const limits = readLimits(bounds);
  const growths = limits.map((row) => row.map(() => 0));
  let later = state;
  let laterLimits: Limits = limits;
  for (const ancestor of ancestors) {
    const ancestorBounds = getBounds(ancestor);
    if (ancestorBounds === undefined || !isCoveredBy(ancestor, later)) continue;
    const ancestorLimits = readLimits(ancestorBounds);
    for (const [row, counts] of growths.entries()) {
      for (let column = 0; column < counts.length; column++) {
        if (isAbove(laterLimits[row][column], ancestorLimits[row][column])) counts[column]++;
      }
    }
    later = ancestor;
    laterLimits = ancestorLimits;
  }
  let isRaised = false;
  const raised = limits.map((row, rowIndex) =>
    row.map((limit, column) => {
      if (growths[rowIndex][column] < LEAST_GROWTHS) return limit;
      const last = getLastLimit(state, rowIndex, column);
      isRaised ||= isAbove(last, limit);
      return last;
    }),
  );
  return isRaised && closeLimits(raised) ? setLimits(state, raised) : undefined;
};

export const isProvedForLaterTimes = (search: CounterSearch, generatedStates: number): boolean => {
  const mostStates = Math.min(
    Math.max(LEAST_TRIED_STATES, generatedStates * TRIED_SHARE),
    MOST_DISTINCT_STATES,
  );
  const states: Value[][] = [];
  const levels: number[] = [];
  const parents: number[] = [];
  const generated = createSeenFingerprints();
  const cover = createClockCover(states);
  let hasRaised = false;
  const getAncestors = function* (parent: number) {
    for (let position = parent; position !== -1; position = parents[position]) {
      yield states[position];
    }
  };
  const add = (state: Value[], level: number, parent: number) => {
    if (!addSeenState(generated, state)) return;
    if (generated.size > mostStates) throw UNPROVED;
    if (cover.isCovered(state)) return;
    const raised = raiseGrowingLimits(state, getAncestors(parent));
    hasRaised ||= raised !== undefined;
    const kept = raised ?? state;
    cover.add(kept, states.length);
    states.push(kept);
    levels.push(level);
    parents.push(parent);
    if (search.isViolated(kept)) throw UNPROVED;
  };
  try {
    for (const root of search.roots) add(root.state, root.level, -1);
    for (let position = 0; position < states.length; position++) {
      search.expand(
        states,
        levels,
        position,
        () => false,
        (successor) => {
          if (successor !== undefined) add(successor.state, levels[position] + 1, position);
        },
      );
    }
    return hasRaised;
  } catch (error) {
    if (error === UNPROVED || error instanceof TlaError || isVirtualMachineError(error)) {
      return false;
    }
    throw error;
  }
};
