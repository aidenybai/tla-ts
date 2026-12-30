import space from "@/app/blog/state-space.json";

export type SearchMode = "tests" | "check";

export const places = space.places;
export const edges = space.edges;
export const tests = space.tests;
export const stateCount = places.length;
export const brokenStates = new Set(space.broken);

const DEPTH_SECONDS = 0.7;
const STEP_SECONDS = 0.45;

const CALL_NAMES = new Map([
  ["set(0)", "set the same source"],
  ["set(1)", "change the source"],
  ["set(2)", "clear the source"],
  ["refetch", "refetch"],
]);

const getCallName = (call: string) => {
  const settled = /^settle\((\d),(TRUE|FALSE)\)$/.exec(call);
  if (!settled) return CALL_NAMES.get(call) ?? call;
  return `fetch ${Number(settled[1]) + 1} ${settled[2] === "TRUE" ? "fails" : "loads"}`;
};

export const getPath = (state: number) => {
  const path: number[] = [];
  for (let index = state; index !== -1; index = space.parents[index]) path.unshift(index);
  return path;
};

export const getPathNames = (state: number) =>
  getPath(state)
    .slice(1)
    .map((index) => getCallName(space.calls[index]));

const getCheckTimes = () => {
  const widths: number[] = [];
  const ranks = space.depths.map((depth) => {
    widths[depth] = (widths[depth] ?? 0) + 1;
    return widths[depth];
  });
  return space.depths.map((depth, index) =>
    depth === 0 ? 0 : (depth - 1 + ranks[index] / widths[depth]) * DEPTH_SECONDS,
  );
};

const getTestTimes = () => {
  const times = places.map(() => Infinity);
  let seconds = 0;
  for (const path of tests) {
    for (const state of path) {
      times[state] = Math.min(times[state], seconds);
      seconds += STEP_SECONDS;
    }
  }
  return times;
};

/** When the search reaches each state, in seconds. */
export const reachTimes: Record<SearchMode, number[]> = {
  tests: getTestTimes(),
  check: getCheckTimes(),
};

const testSteps = new Set(
  tests.flatMap((path) => path.slice(1).map((state, index) => `${path[index]} ${state}`)),
);

export const testEdges = edges.map((edge) => testSteps.has(`${edge.from} ${edge.to}`));
