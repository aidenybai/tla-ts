import { once } from "node:events";
import { join } from "node:path";
import { scheduler } from "node:timers/promises";
import { setEnvironmentData, type Worker } from "node:worker_threads";
import { expect, it, onTestFinished } from "vite-plus/test";
import { getObligations } from "../../src/obligations";
import { proveObligations } from "../../src/prover/prove";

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

it("stops the first prover worker if the next worker cannot start", async () => {
  const waitForExit = watchWorkers();
  const failure = new Error("second worker");
  let copies = 0;
  setEnvironmentData(import.meta.url, {
    get value() {
      if (++copies === 2) throw failure;
      return copies;
    },
  });
  try {
    await expect(
      tlaTs.prove({ source: "---- MODULE M ----\nTHEOREM TRUE OBVIOUS\n====", workers: 2 }),
    ).rejects.toBe(failure);
  } finally {
    setEnvironmentData(import.meta.url, undefined);
  }
  await waitForExit(1);
});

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

it("needs no prover workers for a module without proof obligations", async () => {
  const waitForExit = watchWorkers();
  const result = await tlaTs.prove({
    source: "---- MODULE M ----\n====",
    workers: 2,
    signal: AbortSignal.abort(),
  });
  expect(result.obligations).toEqual([]);
  await waitForExit(0);
});

it("needs no prover workers for an already cancelled proof", async () => {
  const waitForExit = watchWorkers();
  const signal = AbortSignal.abort(new Error("cancelled"));
  await expect(
    tlaTs.prove({ source: "---- MODULE M ----\nTHEOREM TRUE OBVIOUS\n====", workers: 2, signal }),
  ).rejects.toBe(signal.reason);
  await waitForExit(0);
});

it("needs no prover workers to report obligations with --noproving", async () => {
  const waitForExit = watchWorkers();
  const source = "---- MODULE M ----\nTHEOREM TRUE OBVIOUS\n====";
  const module = getObligations([{ file: "M.tla", source }], () => undefined)[0];
  const reports = await proveObligations(module.obligations, { workers: 2, isProving: false });
  expect(reports).toHaveLength(1);
  expect(reports[0].attempts).toEqual([]);
  await waitForExit(0);
});
