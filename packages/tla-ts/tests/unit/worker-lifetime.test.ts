import { once } from "node:events";
import { join } from "node:path";
import { scheduler } from "node:timers/promises";
import type { Worker } from "node:worker_threads";
import { expect, it, onTestFinished } from "vite-plus/test";

const DIST = join(import.meta.dirname, "../../dist/index.js");
const tlaTs: typeof import("../../src") = await import(DIST);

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
      source: "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nNext == x' = x\n====",
      config,
      maxSetSize: 1_000_000,
      workers: 2,
    }),
  ).rejects.toMatchObject({ name: "DataCloneError" });
  await waitForExit(2);
});

it("stops the checker workers and rejects with the progress callback error", async () => {
  const waitForExit = watchWorkers();
  const failure = new Error("progress");
  await expect(
    tlaTs.check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = x + 1\n====",
      config: "INIT Init\nNEXT Next",
      maxSetSize: 1_000_000,
      workers: 2,
      onProgress: (progress) => {
        if (progress.kind === "progress") throw failure;
      },
    }),
  ).rejects.toBe(failure);
  await waitForExit(2);
});

it.each([
  ["starts four workers", "of a spec that can't print", "TRUE", 4, []],
  ["starts no worker", "where a print never runs", 'x < 16 \\/ PrintT("late")', 0, []],
  [
    "starts no worker",
    "where a print first runs in the last state",
    'x + y < 4110 \\/ PrintT("late")',
    0,
    ['"late"'],
  ],
])("%s for a check %s", async (_title, _case, watched, count, expected) => {
  const waitForExit = watchWorkers();
  const printed: string[] = [];
  const kinds: string[] = [];
  const result = await tlaTs.check({
    source: `---- MODULE Grid ----
EXTENDS Naturals, TLC
VARIABLES x, y
Init == x = 0 /\\ y \\in 0..4095
Next == x < 15 /\\ x' = x + 1 /\\ y' \\in {y, (y + 1) % 4096}
Watch == ${watched}
====`,
    config: "INIT Init\nNEXT Next\nINVARIANT Watch\nCHECK_DEADLOCK FALSE",
    workers: 4,
    onPrint: (text) => printed.push(text),
    onProgress: (progress) => kinds.push(progress.kind),
  });
  expect([result.generatedStates, result.distinctStates, result.depth]).toEqual([
    126976, 65536, 16,
  ]);
  expect([printed, kinds.includes("one-worker")]).toEqual([expected, count === 0]);
  await waitForExit(count);
});
