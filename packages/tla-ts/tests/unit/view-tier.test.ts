import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { formatValue } from "../../src";
import { type CheckOptions, PERIODIC_START } from "../../src/check";
import { checkWithClock } from "../../src/parallel";

const SOURCE = readFileSync(
  join(import.meta.dirname, "../fixtures/view-tier/HiddenLaps.tla"),
  "utf8",
);

// TLC's default set bound, given explicitly, keeps the search on the interpreter.
const INTERPRETED_SET_SIZE = 1_000_000;
const PERIODIC_READING = 576;

const getConfig = (checks: string, wall = 9, size = 5) =>
  `SPECIFICATION Spec\nCONSTANTS Runners = {1, 2, 3, 4, 5} Size = ${size} Wall = ${wall}\nVIEW View\n${checks}`;

const checkLaps = async (
  config: string,
  options: Partial<CheckOptions> = {},
  getTime: (readings: number) => number = () => 0,
) => {
  let readings = 0;
  const graphStates: number[] = [];
  const result = await checkWithClock(
    {
      source: SOURCE,
      config,
      onProgress: (progress) => {
        if (progress.kind === "liveness-started") graphStates.push(progress.states);
      },
      ...options,
    },
    { now: () => getTime(++readings) },
  );
  const report = {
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
    graphStates,
  };
  const isInterpreted = readings >= result.distinctStates - result.queuedStates;
  return { report, isInterpreted, readings };
};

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

describe("a search under a VIEW that the interpreter hands over to the typed tier", () => {
  it.each(ENDINGS)(
    "reports %s as the interpreter does, with TLC's counts",
    async (_title, config, status, counts) => {
      const checked = await checkLaps(config, { livenessCheck: "final" });
      expect([checked.report.status, checked.report.counts, checked.isInterpreted]).toEqual([
        status,
        counts,
        false,
      ]);
      const interpreted = await checkLaps(config, {
        livenessCheck: "final",
        maxSetSize: INTERPRETED_SET_SIZE,
      });
      expect(interpreted.isInterpreted).toBe(true);
      expect(checked.report).toEqual(interpreted.report);
    },
  );

  it.each(ENDINGS)(
    "reports %s under a VIEW that computes a value as the interpreter does",
    async (_title, config, status, counts) => {
      const computed = config.replace("VIEW View", "VIEW ComputedView");
      const checked = await checkLaps(computed, { livenessCheck: "final" });
      expect([checked.report.status, checked.report.counts, checked.isInterpreted]).toEqual([
        status,
        counts,
        false,
      ]);
      const interpreted = await checkLaps(computed, {
        livenessCheck: "final",
        maxSetSize: INTERPRETED_SET_SIZE,
      });
      expect(interpreted.isInterpreted).toBe(true);
      expect(checked.report).toEqual(interpreted.report);
    },
  );

  it.each(ENDINGS)(
    "goes on from the interpreter's own states under a VIEW that the tier can't compile, and reports %s",
    async (_title, config, status, counts) => {
      const checked = await checkLaps(config.replace("VIEW View", "VIEW UntypedView"), {
        livenessCheck: "final",
      });
      expect([checked.report.status, checked.report.counts, checked.isInterpreted]).toEqual([
        status,
        counts,
        true,
      ]);
    },
  );

  it("counts a state that only the liveness graph has, as TLC does", async () => {
    const config = getConfig("CHECK_DEADLOCK FALSE\nPROPERTIES Settles EndsLaps");
    const checked = await checkLaps(config, { livenessCheck: "final" });
    expect(checked.report.graphStates).toEqual([2 * 6250 + 1]);
  });

  it("reports a violation that its periodic check finds, as the interpreter does", async () => {
    const config = getConfig("CHECK_DEADLOCK FALSE\nPROPERTY Settles").replace(
      "VIEW View",
      "VIEW vars",
    );
    const checked = await checkLaps(config, {}, (readings) =>
      readings >= PERIODIC_READING ? PERIODIC_START : 0,
    );
    expect([checked.report.counts, checked.isInterpreted]).toEqual([
      [40002, 9167, 1167, 16],
      false,
    ]);
    const interpreted = await checkLaps(config, { maxSetSize: INTERPRETED_SET_SIZE }, (readings) =>
      readings >= 8000 ? PERIODIC_START : 0,
    );
    expect(interpreted.report.counts[3]).toBe(16);
    expect(checked.report.trace).toHaveLength(30);
    expect(checked.report.trace).toEqual(interpreted.report.trace);
  });

  it("keeps a search that goes on after a violation on the interpreter", async () => {
    const config = getConfig("CHECK_DEADLOCK FALSE\nPROPERTY Laps\nINVARIANT NeverMeets");
    const checked = await checkLaps(config, { isContinued: true });
    expect([checked.report.counts, checked.isInterpreted]).toEqual([[31251, 6250, 0, 21], true]);
    const interpreted = await checkLaps(config, {
      isContinued: true,
      maxSetSize: INTERPRETED_SET_SIZE,
    });
    expect(checked.readings).toBe(interpreted.readings);
  });

  it("keeps a small search on the interpreter, which costs less than compiling the tier", async () => {
    const checked = await checkLaps(getConfig("CHECK_DEADLOCK FALSE\nPROPERTY Laps", 9, 2));
    expect([checked.report.counts, checked.isInterpreted]).toEqual([[321, 64, 0, 6], true]);
  });
});
