#!/usr/bin/env node
import { fileSystem } from "./file-system";
import { enableCompileCache } from "node:module";
import { join } from "node:path";
import { getHeapStatistics, setFlagsFromString } from "node:v8";
import { getErrorExitCode, TlaHeapLimitError } from "./errors";
import { CHECK_STACK_MB } from "./worker";

const JAVA_TMPDIR_PROPERTY = "-Djava.io.tmpdir=";
const javaTmpdir = process.argv
  .find((arg) => arg.startsWith(JAVA_TMPDIR_PROPERTY))
  ?.slice(JAVA_TMPDIR_PROPERTY.length);

// TLC leaves a missing -Djava.io.tmpdir uncreated, which Node's compile cache would create.
const isCompileCached =
  (javaTmpdir === undefined || fileSystem.existsSync(javaTmpdir)) &&
  enableCompileCache?.(javaTmpdir && join(javaTmpdir, "node-compile-cache"))?.directory !==
    undefined;

// A program checks on a thread of its own, whose stack holds evaluations deeper than Node's main
// thread's does, and whose heap is the one Node gives this process, and exits with the code that the
// thread leaves, or stops where the thread runs out of its heap.
const runOnWorker = () => {
  const heapMb = Math.floor(getHeapStatistics().heap_size_limit / 2 ** 20);
  let isOutOfHeap = false;
  const threads = process.getBuiltinModule("node:worker_threads");
  new threads.Worker(new URL(import.meta.url), {
    argv: process.argv.slice(2),
    workerData: { mainGlobals: Object.getOwnPropertyNames(globalThis) },
    resourceLimits: { stackSizeMb: CHECK_STACK_MB, maxOldGenerationSizeMb: heapMb },
  })
    .on("error", (error: Error & { code?: string }) => {
      if (error.code !== "ERR_WORKER_OUT_OF_MEMORY") throw error;
      isOutOfHeap = true;
      const stop = new TlaHeapLimitError(heapMb);
      console.error(`${stop.name}: ${stop.message}`);
      process.exitCode = getErrorExitCode(stop);
    })
    .on("exit", (code) => {
      if (!isOutOfHeap) process.exitCode = code;
    });
};

// Output reaches the process only as the thread's event loop turns, from a worker or into a pipe
// that's full, which a check holds for as long as its search runs, so the CLI writes each to the
// process's own descriptor as it prints, as TLC does, and waits out a pipe that's full.
const getWrite =
  (descriptor: number) =>
  (chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    let written = 0;
    while (written < bytes.length) {
      try {
        written += fileSystem.writeSync(descriptor, bytes, written);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EAGAIN") throw error;
      }
    }
    const callback = rest.find((argument) => typeof argument === "function");
    if (typeof callback === "function") callback();
    return true;
  };

void import("./cli/shared").then((shared) => {
  if (
    process.argv.slice(2).some(shared.isProgramArgument) &&
    process.getBuiltinModule("node:worker_threads").isMainThread
  ) {
    return runOnWorker();
  }
  process.stdout.write = getWrite(1);
  process.stderr.write = getWrite(2);
  // V8 caches only functions compiled with their script, so the CLI's modules compile whole.
  if (isCompileCached) setFlagsFromString("--no-lazy");
  return import("./cli/run").then((module) => {
    setFlagsFromString("--lazy");
    return module.runCli();
  });
});
