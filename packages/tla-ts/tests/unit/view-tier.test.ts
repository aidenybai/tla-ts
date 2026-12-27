import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { check, formatValue } from "../../src";
import { type CheckResult, PERIODIC_START } from "../../src/check";
import { checkWithClock } from "../../src/parallel";
import { runTypedSearch } from "../../src/typed-tier";

vi.mock("../../src/typed-tier", { spy: true });

const FIXTURES = join(import.meta.dirname, "../fixtures");
const SOURCE = readFileSync(join(FIXTURES, "view-tier/HiddenLaps.tla"), "utf8");

// TLC's default set bound, given explicitly, keeps the search on the interpreter.
const INTERPRETED_SET_SIZE = 1_000_000;

const getConfig = (checks: string, wall = 9) =>
  `SPECIFICATION Spec\nCONSTANTS Runners = {1, 2, 3, 4, 5} Size = 5 Wall = ${wall}\nVIEW View\n${checks}`;

const getSearches = () => vi.mocked(runTypedSearch).mock.results.map((result) => result.value);

const describeResult = (result: CheckResult) => ({
  status: result.status,
  name: result.violation?.name,
  loopStart: result.violation?.loopStart,
  trace: result.violation?.trace.map((step) => [
    step.label,
    Object.values(step.state).map((value) => formatValue(value)),
  ]),
  counts: [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
  initialStates: result.initialStates,
  outDegrees: result.outDegrees,
});

beforeEach(() => {
  vi.mocked(runTypedSearch).mockClear();
});

const ENDINGS: [string, string, string, number[]][] = [
  [
    "a property that holds",
    getConfig("CHECK_DEADLOCK FALSE\nPROPERTIES Laps StartsLaps"),
    "success",
    [31251, 6250, 0, 21],
  ],
  [
    "a violated property",
    getConfig("CHECK_DEADLOCK FALSE\nPROPERTY Settles"),
    "liveness-violation",
    [31251, 6250, 0, 21],
  ],
  [
    "a violated property, and a state that only its liveness graph has",
    getConfig("CHECK_DEADLOCK FALSE\nPROPERTIES Settles EndsLaps"),
    "liveness-violation",
    [31251, 6250, 0, 21],
  ],
  ["a deadlock", getConfig("PROPERTY StartsLaps", 3), "deadlock", [29476, 6094, 198, 17]],
  [
    "a violated invariant",
    getConfig("CHECK_DEADLOCK FALSE\nPROPERTY Laps\nINVARIANT NeverMeets"),
    "invariant-violation",
    [27781, 5896, 339, 16],
  ],
  [
    "a violated action property",
    getConfig("CHECK_DEADLOCK FALSE\nPROPERTIES Laps AnyLags"),
    "liveness-violation",
    [11061, 3037, 824, 11],
  ],
  [
    "a violated action property at a step to a state found before",
    getConfig("CHECK_DEADLOCK FALSE\nPROPERTIES Laps StaysAhead"),
    "liveness-violation",
    [30182, 6165, 128, 18],
  ],
];

// TLC reports how many states the liveness graphs of all branches have together.
const checkFinally = async (config: string, maxSetSize?: number) => {
  const graphStates: number[] = [];
  const result = await check({
    source: SOURCE,
    config,
    livenessCheck: "final",
    maxSetSize,
    onProgress: (progress) => {
      if (progress.kind === "liveness-started") graphStates.push(progress.states);
    },
  });
  return { ...describeResult(result), graphStates };
};

describe("a search under a VIEW that the interpreter hands over to the typed tier", () => {
  it.each(ENDINGS)(
    "reports %s as the interpreter does, with TLC's counts",
    async (_title, config, status, counts) => {
      const result = await checkFinally(config);
      expect([result.status, result.counts]).toEqual([status, counts]);
      expect(getSearches()).toEqual([expect.objectContaining({ generatedStates: counts[0] })]);
      expect(result).toEqual(await checkFinally(config, INTERPRETED_SET_SIZE));
    },
  );

  it.each(ENDINGS)(
    "goes on from the interpreter's own states when the tier declines, and reports %s",
    async (_title, config, status, counts) => {
      vi.mocked(runTypedSearch).mockReturnValueOnce(undefined);
      const result = await checkFinally(config);
      expect([result.status, result.counts]).toEqual([status, counts]);
      expect(getSearches()).toEqual([undefined]);
    },
  );

  it.each(ENDINGS)("reports %s without searching the same states again", async (_title, config) => {
    let readings = 0;
    const now = () => {
      if (vi.mocked(runTypedSearch).mock.settledResults.length > 0) readings++;
      return 0;
    };
    await checkWithClock({ source: SOURCE, config, onProgress: () => {} }, { now });
    // The interpreter reads the clock at every state that it expands.
    expect(readings).toBeLessThan(100);
  });

  it("counts a state that only the liveness graph has, as TLC does", async () => {
    const config = getConfig("CHECK_DEADLOCK FALSE\nPROPERTIES Settles EndsLaps");
    expect((await checkFinally(config)).graphStates).toEqual([2 * 6250 + 1]);
  });

  it("reports a violation that its periodic check finds, as the interpreter does", async () => {
    const checkPeriodically = (now: () => number, maxSetSize?: number) => {
      const config = getConfig("CHECK_DEADLOCK FALSE\nPROPERTY Settles");
      const options = {
        source: SOURCE,
        config: config.replace("VIEW View", "VIEW vars"),
        maxSetSize,
        onProgress: () => {},
      };
      return checkWithClock(options, { now });
    };
    let readings = 0;
    // The tier reads the clock every 64 states, and the interpreter at every state.
    const result = await checkPeriodically(() =>
      getSearches().length > 0 && ++readings * 64 >= 8000 ? PERIODIC_START : 0,
    );
    expect(getSearches()).toEqual([expect.objectContaining({ generatedStates: 40002 })]);
    expect([result.generatedStates, result.distinctStates, result.queuedStates]).toEqual([
      40002, 9167, 1167,
    ]);
    readings = 0;
    const interpreted = await checkPeriodically(
      () => (++readings >= 8000 ? PERIODIC_START : 0),
      INTERPRETED_SET_SIZE,
    );
    expect(result.violation).toEqual(interpreted.violation);
    expect(result.violation?.trace).toHaveLength(30);
  });

  it("keeps a search that goes on after a violation on the interpreter", async () => {
    const result = await check({
      source: SOURCE,
      config: getConfig("CHECK_DEADLOCK FALSE\nPROPERTY Laps\nINVARIANT NeverMeets"),
      isContinued: true,
    });
    expect([result.generatedStates, result.distinctStates]).toEqual([31251, 6250]);
    expect(getSearches()).toEqual([]);
  });

  it("keeps a small search on the interpreter, which costs less than compiling the tier", async () => {
    const result = await check({
      source: readFileSync(join(FIXTURES, "typed-tier/HiddenVariable.tla"), "utf8"),
      config: readFileSync(join(FIXTURES, "typed-tier/HiddenVariable.cfg"), "utf8"),
    });
    expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([7, 3, 2]);
    expect(getSearches()).toEqual([]);
  });
});
