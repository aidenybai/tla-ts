#!/usr/bin/env node
import { fileSystem } from "./file-system";
import { enableCompileCache } from "node:module";
import { join } from "node:path";
import { getHeapStatistics, setFlagsFromString } from "node:v8";
import { getErrorExitCode, TlaHeapLimitError } from "./errors";
import {
  createHeldOutput,
  dropHeldOutput,
  flushHeldOutput,
  getCheckedExport,
  getHeldOutput,
  type HeldOutput,
  holdWrite,
  waitForRelease,
  writeAll,
} from "./cli/held-output";
import { CHECK_STACK_MB, listProcessKeys } from "./worker";

const JAVA_TMPDIR_PROPERTY = "-Djava.io.tmpdir=";
const javaTmpdir = process.argv
  .find((argument) => argument.startsWith(JAVA_TMPDIR_PROPERTY))
  ?.slice(JAVA_TMPDIR_PROPERTY.length);

// TLC leaves a missing -Djava.io.tmpdir uncreated, which Node's compile cache would create.
const isCompileCached =
  (javaTmpdir === undefined || fileSystem.existsSync(javaTmpdir)) &&
  enableCompileCache?.(javaTmpdir && join(javaTmpdir, "node-compile-cache"))?.directory !==
    undefined;

const runOnWorker = (heldExports: readonly number[]) => {
  const heapMb = Math.floor(getHeapStatistics().heap_size_limit / 2 ** 20);
  const held = createHeldOutput();
  let isOutOfHeap = false;
  const flushOnSignal = (signal: NodeJS.Signals) => {
    flushHeldOutput(held);
    process.kill(process.pid, signal);
  };
  process.once("SIGINT", flushOnSignal);
  process.once("SIGTERM", flushOnSignal);
  void waitForRelease(held).then(() => {
    process.removeListener("SIGINT", flushOnSignal);
    process.removeListener("SIGTERM", flushOnSignal);
  });
  const threads = process.getBuiltinModule("node:worker_threads");
  new threads.Worker(new URL(import.meta.url), {
    argv: process.argv.slice(2),
    workerData: {
      mainGlobals: Object.getOwnPropertyNames(globalThis),
      mainProcessKeys: listProcessKeys(),
      heldOutput: held,
      heldExports,
    },
    resourceLimits: { stackSizeMb: CHECK_STACK_MB, maxOldGenerationSizeMb: heapMb },
  })
    .on("error", (error: Error & { code?: string }) => {
      if (error.code !== "ERR_WORKER_OUT_OF_MEMORY") {
        flushHeldOutput(held);
        throw error;
      }
      isOutOfHeap = true;
      const checked = getCheckedExport(held);
      if (checked >= 0) {
        dropHeldOutput(held);
        process.removeListener("SIGINT", flushOnSignal);
        process.removeListener("SIGTERM", flushOnSignal);
        runOnWorker([...heldExports, checked]);
        return;
      }
      flushHeldOutput(held);
      const stop = new TlaHeapLimitError(heapMb);
      console.error(`${stop.name}: ${stop.message}`);
      process.exitCode = getErrorExitCode(stop);
    })
    .on("exit", (code) => {
      flushHeldOutput(held);
      if (!isOutOfHeap) process.exitCode = code;
    });
};

const getWrite =
  (descriptor: number, held: HeldOutput | undefined) =>
  (chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    if (held === undefined || !holdWrite(held, descriptor, bytes)) writeAll(descriptor, bytes);
    const callback = rest.find((argument) => typeof argument === "function");
    if (typeof callback === "function") callback();
    return true;
  };

void import("./cli/shared").then((shared) => {
  const isProgram = process.argv.slice(2).some(shared.isProgramArgument);
  if (isProgram && process.getBuiltinModule("node:worker_threads").isMainThread) {
    return runOnWorker([]);
  }
  // Node's worker_threads, loaded before ./cli/run, slows a TLA+ check by up to 9%, and only a program runs on a worker.
  const held = isProgram ? getHeldOutput() : undefined;
  process.stdout.write = getWrite(1, held);
  process.stderr.write = getWrite(2, held);
  // V8's Sparkplug compiles warm functions to baseline code that a CLI run's mostly cold front end never repays.
  setFlagsFromString("--no-sparkplug");
  // V8 caches only functions compiled with their script, so the CLI's modules compile whole.
  if (isCompileCached) setFlagsFromString("--no-lazy");
  return import("./cli/run").then(async (module) => {
    setFlagsFromString("--lazy");
    await module.runCli();
    // Node's exit drains V8's platform tasks, which finishes an incremental GC that a finished run never needs. A program's worker thread ends faster without process.exit().
    if (!isProgram) process.exit();
  });
});
