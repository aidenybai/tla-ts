import { spawnSync } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { scheduler } from "node:timers/promises";
import type { Worker } from "node:worker_threads";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");
const DIST_CLI = join(import.meta.dirname, "../../dist/cli.js");
const FIXTURES = join(import.meta.dirname, "../fixtures");
const REPORT_WORKERS =
  "data:text/javascript,let count = 0; process.on('worker', () => count++); process.on('exit', () => console.error(`${count} workers`));";
const tlaTs: typeof import("../../src") = await import(DIST);

const block = (milliseconds: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);

const watchWorkers = () => {
  const workers: Worker[] = [];
  const collect = (worker: Worker) => {
    workers.push(worker);
  };
  process.on("worker", collect);
  onTestFinished(async () => {
    process.off("worker", collect);
    await Promise.all(workers.map((worker) => worker.terminate()));
  });
  return async (count: number) => {
    await scheduler.yield();
    expect(workers).toHaveLength(count);
    for (const worker of workers) {
      if (worker.threadId !== -1) await once(worker, "exit");
    }
  };
};

it("stops the checker workers if the start message cannot be sent", async () => {
  const waitForExit = watchWorkers();
  const config = { ...tlaTs.parseConfig("INIT Init\nNEXT Next"), uncloneable: () => {} };
  await expect(
    tlaTs.check({
      source: "---- MODULE M ----\nVARIABLE x\nInit == x \\in {0, 1}\nNext == x' = x\n====",
      config,
      maxSetSize: 1_000_000,
      workers: 2,
    }),
  ).rejects.toMatchObject({ name: "DataCloneError" });
  await waitForExit(1);
});

it("stops the checker workers and rejects with the progress callback error", async () => {
  const waitForExit = watchWorkers();
  const failure = new Error("progress");
  await expect(
    tlaTs.check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in 0..1\nNext == x' = x + 2\n====",
      config: "INIT Init\nNEXT Next",
      maxSetSize: 1_000_000,
      workers: 2,
      onProgress: (progress) => {
        if (progress.kind === "progress") throw failure;
      },
    }),
  ).rejects.toBe(failure);
  await waitForExit(1);
});

describe("the workers of a search", () => {
  const checkWithWorkers = async (
    source: string,
    workers: number,
    settings?: Partial<Parameters<typeof tlaTs.check>[0]>,
  ) => {
    let startedWorkers = 0;
    const count = () => startedWorkers++;
    process.on("worker", count);
    try {
      const result = await tlaTs.check({
        source,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
        maxSetSize: 1_000_000,
        workers,
        ...settings,
      });
      await scheduler.yield();
      return {
        startedWorkers,
        counts: [result.generatedStates, result.distinctStates, result.queuedStates, result.depth],
        outDegrees: result.outDegrees,
      };
    } finally {
      process.off("worker", count);
    }
  };

  // Each count is what TLC reports.
  it.each([
    ["one state that waits at a time", "x = 0", "x < 50 /\\ x' = x + 1", 0, [51, 51, 0, 51]],
    ["two states that wait at a time", "x \\in 0..1", "x < 50 /\\ x' = x + 2", 3, [52, 52, 0, 26]],
    [
      "a chain that widens and returns to its start",
      "x = 0",
      "\\/ x < 40 /\\ x' = x + 1\n        \\/ x \\in 40..200 /\\ x' \\in {0, 2 * x, 2 * x + 1}",
      3,
      [62, 55, 0, 44],
    ],
    [
      "more states than their first fingerprint table holds",
      "x \\in 1..70000",
      "x = 1 /\\ x' = 1",
      3,
      [70001, 70000, 0, 1],
    ],
    ["one state with many successors", "x = 0", "x = 0 /\\ x' \\in 1..80", 3, [81, 81, 0, 2]],
  ])("are started for %s", async (_title, init, next, startedWorkers, counts) => {
    const source = `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == ${init}\nNext == ${next}\n====`;
    const sequential = await checkWithWorkers(source, 1);
    expect([sequential.startedWorkers, sequential.counts]).toEqual([0, counts]);
    expect(await checkWithWorkers(source, 4)).toEqual({ ...sequential, startedWorkers });
  });

  it("aren't started for the only state of a level, however many successors it has", async () => {
    const source =
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x = 0 /\\ x' \\in 1..200\nInv == x # 150\n====";
    const settings = { config: "INIT Init\nNEXT Next\nINVARIANT Inv" };
    const sequential = await checkWithWorkers(source, 1, settings);
    expect([sequential.startedWorkers, sequential.counts]).toEqual([0, [151, 151, 149, 2]]);
    expect(await checkWithWorkers(source, 4, settings)).toEqual({
      ...sequential,
      startedWorkers: 0,
    });
  });

  it("aren't started by the CLI for a small search with the -workers option", () => {
    const run = spawnSync(
      process.execPath,
      [
        "--import",
        REPORT_WORKERS,
        DIST_CLI,
        "Coverage.tla",
        "-workers",
        "4",
        "-maxSetSize",
        "1000000",
        "-noGenerateSpecTE",
      ],
      { cwd: join(FIXTURES, "cli-output"), encoding: "utf8" },
    );
    expect(run.stdout).toContain("8 states generated, 4 distinct states found, 0 states left");
    expect(run.stderr).toBe("0 workers\n");
  });

  it("aren't started for a search that ends sooner than its spec took to load", async () => {
    const checked = await checkWithWorkers(
      "---- MODULE M ----\nEXTENDS Naturals, Load\nVARIABLE x\nInit == x \\in 1..10\nNext == x < 90 /\\ x' = x + 10\n====",
      4,
      {
        shouldDeferWorkers: true,
        loadModule: (name) => {
          if (name !== "Load") return undefined;
          block(500);
          return "---- MODULE Load ----\n====";
        },
      },
    );
    expect([checked.startedWorkers, checked.counts]).toEqual([0, [99, 99, 0, 10]]);
  });

  it("aren't started for a chain of expensive states, which V8 optimizes from its first state", async () => {
    let longSearches = 0;
    const settings = { onLongSearch: () => longSearches++ };
    const source =
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 5 /\\ x' = x + 1\n====";
    const sequential = await checkWithWorkers(source, 1, settings);
    expect([longSearches, sequential.counts]).toEqual([0, [6, 6, 0, 6]]);
    expect(await checkWithWorkers(source, 4, settings)).toEqual(sequential);
    expect(longSearches).toBe(1);
  });

  const checkPastLoadTimeAtWarning = (source: string, config?: string) =>
    checkWithWorkers(source, 2, {
      ...(config !== undefined && { config }),
      shouldDeferWorkers: true,
      onProgress: (progress) => {
        if (progress.kind === "warning") block(700);
      },
    });

  it.each([
    [
      "the search is in the middle of",
      "x = 0 /\\ y = 0",
      "\\/ y = 0 /\\ x' = x /\\ y' \\in 1..200\n        \\/ y > 0 /\\ x < 2 /\\ (x = 0 /\\ y = 1 => Warn) /\\ (\\A i \\in 1..5000 : i + x > 0) /\\ x' = x + 1 /\\ y' = 1 + (y % 100)",
      [501, 401, 0, 4],
    ],
    [
      "has its only steps in the first state",
      "x \\in 0..200 /\\ y = 0",
      "y' = y /\\ x' \\in IF x = 0 /\\ Warn /\\ (\\A i \\in 1..5000 : i + x > 0) THEN 201..218\n        ELSE IF x \\in 201..218 THEN {x + 18} ELSE {}",
      [237, 237, 0, 3],
    ],
  ])("take over a level that %s", async (_title, init, next, counts) => {
    const source = `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nWarn == [[a |-> x] EXCEPT !.b = 1] = [a |-> x]\nInit == ${init}\nNext == ${next}\n====`;
    const sequential = await checkWithWorkers(source, 1);
    expect([sequential.startedWorkers, sequential.counts]).toEqual([0, counts]);
    expect(await checkPastLoadTimeAtWarning(source)).toEqual({
      ...sequential,
      startedWorkers: 1,
    });
  });

  it.each(
    [
      ["\\A", "\\A i \\in 1..size : i + x > 0"],
      ["\\E", "(\\E i \\in 1..size : i + x < 0) = FALSE"],
      ["CHOOSE", "(CHOOSE i \\in 1..size : i + x = size + x) = size"],
      ["a set filter", "{i \\in 1..size : i + x < 0} = {}"],
      ["a filter of SUBSET", "{s \\in SUBSET (1..size % 193) : x + 40 \\in s} = {}"],
      ["a set map", "{(i + x) % 2 : i \\in 1..size} # {}"],
      ["a function", "[i \\in 1..size |-> i + x] # <<>>"],
    ].flatMap((loop) => [
      [loop[0], "in the interpreter", loop[1], "Loop(200)"],
      [loop[0], "in generated code", loop[1], "Loop(1) /\\ Loop(1) /\\ Loop(200)"],
    ]),
  )(
    "are started in the middle of a long step that evaluates %s %s",
    async (_title, _place, loop, calls) => {
      const source = `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nLoop(size) == ${loop}\nInit == x \\in 1..2\nNext == x < 3 /\\ [[a |-> x] EXCEPT !.b = 1] = [a |-> x] /\\ (${calls}) = TRUE /\\ x' = 3\n====`;
      const sequential = await checkWithWorkers(source, 1);
      expect([sequential.startedWorkers, sequential.counts]).toEqual([0, [4, 3, 0, 2]]);
      expect(await checkPastLoadTimeAtWarning(source)).toEqual({
        ...sequential,
        startedWorkers: 1,
      });
    },
  );

  it.each([
    ["\\A", "1..2", "(\\A i \\in 1..200 : i > 0) /\\ x' = 3"],
    ["\\A over an assignment", "1..2", "\\A i \\in 1..200 : x' = 3"],
    ["\\E", "1..2", "\\E i \\in 1..200 : i = 200 /\\ x' = 3"],
    [
      "\\E with a guard on one bound",
      "1..2",
      "\\E i, j \\in 1..100 : j = 100 /\\ i = 100 /\\ x' = 3",
    ],
    ["x' \\in an interval", "1..2", "x' \\in 1..200 /\\ x' = 3"],
    ["x' \\in a set", "1..2", "x' \\in Odd /\\ x' = 3"],
    ["x' \\in SUBSET", "{{1}, {2}}", "x' \\in SUBSET (1..8) /\\ x' = {3}"],
    ["a recursive operator", "1..2", "Sum(200) = 20100 /\\ x' = 3"],
    ["a recursive action", "1..2", "Reach(200) /\\ x' = 3"],
    ["a tail call in the interpreter", "1..2", "Reach(200) = TRUE /\\ x' = 3"],
    [
      "a tail call in generated code",
      "1..2",
      "(Reach(1) /\\ Reach(1) /\\ Reach(200)) = TRUE /\\ x' = 3",
    ],
  ])("are started in the middle of a long step that takes %s", async (_title, init, step) => {
    const source = `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nRECURSIVE Sum(_), Reach(_)\nSum(n) == IF n = 0 THEN 0 ELSE n + Sum(n - 1)\nReach(n) == IF n = 0 THEN TRUE ELSE Reach(n - 1)\nOdd == {2 * i - 1 : i \\in 1..200}\nASSUME 3 \\in Odd\nInit == x \\in ${init}\nWarn == [[a |-> x] EXCEPT !.b = 1] = [a |-> x]\nNext == x \\in ${init} /\\ (\\A i \\in 1..200 : i > 0) = Warn /\\ ${step}\n====`;
    const sequential = await checkWithWorkers(source, 1);
    expect([sequential.startedWorkers, sequential.counts]).toEqual([0, [4, 3, 0, 2]]);
    expect(await checkPastLoadTimeAtWarning(source)).toEqual({ ...sequential, startedWorkers: 1 });
  });

  it("are stopped once the first thread finds a violation in the same step", async () => {
    const waitForExit = watchWorkers();
    const source =
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in 1..2\nNext == x < 3 /\\ [[a |-> x] EXCEPT !.b = 1] = [a |-> x] /\\ (\\A i \\in 1..200 : i + x > 0) /\\ x' = 3\nInv == x < 3\n====";
    const checked = await checkPastLoadTimeAtWarning(source, "INIT Init\nNEXT Next\nINVARIANT Inv");
    expect([checked.startedWorkers, checked.counts]).toEqual([1, [3, 3, 1, 2]]);
    await waitForExit(1);
  });

  it("aren't started for a long step while no other state of its level waits", async () => {
    const source =
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ [[a |-> x] EXCEPT !.b = 1] = [a |-> x] /\\ (\\A i \\in 1..200 : i + x > 0) /\\ x' = x + 1\n====";
    const checked = await checkPastLoadTimeAtWarning(source);
    expect([checked.startedWorkers, checked.counts]).toEqual([0, [4, 4, 0, 4]]);
  });

  it.each([
    ["a step", "NEXT Deep"],
    ["an invariant", "NEXT Next\nINVARIANT IsDeep"],
    ["a constraint", "NEXT Next\nCONSTRAINT IsDeep"],
    ["an action property", "NEXT Next\nPROPERTY IsDeepStep"],
  ])("take over %s that needs a larger stack than the first thread's", async (_title, checks) => {
    const source =
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nRECURSIVE Sum(_)\nSum(n) == IF n = 0 THEN 0 ELSE 1 + Sum(n - 1)\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1\nDeep == Next /\\ Sum(9000 + x) = 9000 + x\nIsDeep == x = 0 \\/ Sum(9000 + x) = 9000 + x\nIsDeepStep == [][Sum(9000 + x) = 9000 + x]_x\n====";
    const settings = { config: `INIT Init\n${checks}\nCHECK_DEADLOCK FALSE` };
    const checked = await checkWithWorkers(source, 2, { ...settings, shouldDeferWorkers: true });
    expect([checked.startedWorkers, checked.counts]).toEqual([2, [4, 4, 0, 4]]);
  });

  it.each([
    ["a step", "NEXT Deep"],
    ["an invariant", "NEXT Next\nINVARIANT IsDeep"],
    ["a constraint", "NEXT Next\nCONSTRAINT IsDeep"],
    ["an action property", "NEXT Next\nPROPERTY IsDeepStep"],
  ])(
    "take over the first thread's share of a level once %s needs a larger stack",
    async (_title, checks) => {
      const source =
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nRECURSIVE Sum(_)\nSum(n) == IF n = 0 THEN 0 ELSE 1 + Sum(n - 1)\nInit == x \\in 0..1\nNext == x < 9 /\\ x' \\in {x, x + 2}\nDeep == Next /\\ (x < 6 \\/ Sum(9000 + x) = 9000 + x)\nIsDeep == x < 6 \\/ Sum(9000 + x) = 9000 + x\nIsDeepStep == [][x < 6 \\/ Sum(9000 + x) = 9000 + x]_x\n====";
      const settings = { config: `INIT Init\n${checks}\nCHECK_DEADLOCK FALSE` };
      expect(await checkWithWorkers(source, 2, settings)).toEqual({
        startedWorkers: 2,
        counts: [20, 11, 0, 6],
        outDegrees: [2, 9, ...Array.from({ length: 30 }, () => 0)],
      });
    },
  );

  it("aren't started once the search orders a string it created", async () => {
    const ordered: string[] = [];
    const checked = await checkWithWorkers(
      '---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC\nVARIABLES x, names\nInit == x \\in 0..3 /\\ names = {}\nNext == /\\ x < 8 /\\ x\' = x + 4\n        /\\ (x = 0 \\/ \\A i \\in 1..500000 : i + x > 0) = TRUE\n        /\\ names\' = IF x = 0 THEN {"b" \\o ToString(x), "a" \\o ToString(x)} ELSE {}\n====',
      2,
      {
        shouldDeferWorkers: true,
        onProgress: (progress) => {
          if (progress.kind === "sequential-fallback") ordered.push(progress.string);
        },
      },
    );
    expect([checked.startedWorkers, checked.counts, ordered]).toEqual([0, [12, 12, 0, 3], ["a0"]]);
  });
});
