#!/usr/bin/env node
import { fileSystem } from "./file-system";
import { enableCompileCache } from "node:module";
import { join } from "node:path";
import { getHeapStatistics, setFlagsFromString } from "node:v8";
import { version } from "../package.json";
import { getErrorExitCode, TlaHeapLimitError } from "./errors";
import { isError } from "./realm-checks";
import {
  createHeldOutput,
  createPipedOutput,
  dropHeldOutput,
  flushHeldOutput,
  getHeldExitCode,
  getHeldFile,
  getHeldOutput,
  hasNextFile,
  type HeldOutput,
  holdWrite,
  releaseOutOfHeap,
  reportFileChecked,
  reportOutOfHeap,
  type SharedHeldOutput,
  writeAll,
} from "./cli/held-output";
import { getChildGroup } from "./cli/shared-groups";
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

const ISSUES_URL = "https://github.com/aidenybai/tla-ts/issues/new";

const reportCrash = (error: unknown) => {
  const text = isError(error) ? (error.stack ?? String(error)) : String(error);
  const body = `tla-ts ${version} crashed on Node.js ${process.version}.\n\nCommand: \`tla-ts ${process.argv.slice(2).join(" ")}\`\n\n\`\`\`\n${text.split("\n").slice(0, 20).join("\n")}\n\`\`\``;
  const query = new URLSearchParams({ title: `Crash: ${text.split("\n", 1)[0]}`, body });
  console.error(text);
  console.error(
    `\ntla-ts crashed. This is a bug in tla-ts. Please report it with the command you ran and the output above:\n${ISSUES_URL}?${query}`,
  );
  process.exit(1);
};

const startWorker = (argv: string[], workerData: object) => {
  const threads = process.getBuiltinModule("node:worker_threads");
  return new threads.Worker(new URL(import.meta.url), {
    argv,
    env: threads.SHARE_ENV,
    workerData: {
      isOwnThread: true,
      mainGlobals: Object.getOwnPropertyNames(globalThis),
      mainProcessKeys: listProcessKeys(),
      ...workerData,
    },
    resourceLimits: {
      stackSizeMb: CHECK_STACK_MB,
      maxOldGenerationSizeMb: Math.floor(getHeapStatistics().heap_size_limit / 2 ** 20),
    },
  });
};

const runOnWorker = (held: SharedHeldOutput, heldExports: readonly number[]) => {
  const heapMb = Math.floor(getHeapStatistics().heap_size_limit / 2 ** 20);
  const firstFile = getHeldFile(held);
  let isOutOfHeap = false;
  const flushOnSignal = (signal: NodeJS.Signals) => {
    flushHeldOutput(held);
    process.kill(process.pid, signal);
  };
  process.once("SIGINT", flushOnSignal);
  process.once("SIGTERM", flushOnSignal);
  startWorker(process.argv.slice(2), { heldOutput: held, heldExports })
    .on("error", (error: Error & { code?: string }) => {
      if (error.code !== "ERR_WORKER_OUT_OF_MEMORY") {
        flushHeldOutput(held);
        reportCrash(error);
      }
      isOutOfHeap = true;
      process.removeListener("SIGINT", flushOnSignal);
      process.removeListener("SIGTERM", flushOnSignal);
      const file = getHeldFile(held);
      const retried =
        file !== firstFile && dropHeldOutput(held) ? [] : releaseOutOfHeap(held, heldExports);
      if (retried) {
        const exitCode = getHeldExitCode(held);
        return runOnWorker(createHeldOutput({ file, exitCode, isHeaded: true }), retried);
      }
      const stop = new TlaHeapLimitError(heapMb);
      console.error(`${stop.name}: ${stop.message}`);
      reportFileChecked(held, getErrorExitCode(stop));
      if (hasNextFile(held)) {
        const exitCode = getHeldExitCode(held);
        return runOnWorker(createHeldOutput({ file: file + 1, exitCode, isHeaded: false }), []);
      }
      process.exitCode = getHeldExitCode(held);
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

void import("./cli/shared").then(async (shared) => {
  const args = process.argv.slice(2);
  const isProgram =
    shared.isProgramRun(args) ||
    (args.some(shared.isService) && (await import("./cli/java-launch")).isServiceChecked(args));
  const isMain = !isProgram || process.getBuiltinModule("node:worker_threads").isMainThread;
  if (isMain) process.on("uncaughtException", reportCrash);
  if (isProgram && isMain) {
    // V8's HeapController grows the old generation after a full GC by a factor from GC speed over mutator speed, which startup timing can drop to 1.4 and force a second full GC.
    setFlagsFromString("--initial-old-space-size=160");
    const group = getChildGroup();
    if (group === undefined) return runOnWorker(createHeldOutput(), []);
    return void startWorker(process.argv.slice(3), {
      heldOutput: createPipedOutput(),
      heldExports: group.heldExports,
      sharedGroup: { first: group.first, count: group.count },
    })
      .on("error", (error: Error & { code?: string }) => {
        if (error.code !== "ERR_WORKER_OUT_OF_MEMORY") reportCrash(error);
        reportOutOfHeap();
      })
      .on("exit", (code) => {
        process.exitCode = code;
      });
  }
  // Node's worker_threads, loaded before ./cli/run, slows a TLA+ check by up to 9%, and only a program runs on a worker.
  const held = isProgram ? getHeldOutput() : undefined;
  process.stdout.write = getWrite(1, held);
  process.stderr.write = getWrite(2, held);
  // V8's Sparkplug compiles warm functions to baseline code that a short TLA+ check's cold front end never repays.
  if (!isProgram && process.argv[2] !== "prove") setFlagsFromString("--no-sparkplug");
  const isProof = isProgram && args[0] === "tlapm";
  // V8 compiles a whole script under --no-lazy, and a proof calls few of TypeScript's functions.
  if (isProof) await import("@typescript/typescript6");
  // V8 caches only functions compiled with their script, so the CLI's modules and a program's natives compile whole.
  if (isCompileCached) setFlagsFromString("--no-lazy");
  return Promise.all([
    import("./cli/run"),
    isProof
      ? Promise.all([
          import("./cli/tlapm"),
          import("./typescript/program-proof"),
          import("./typescript/symbolic/proof"),
        ])
      : isProgram && import("./js-tla-native"),
  ]).then(async (modules) => {
    setFlagsFromString("--lazy");
    await modules[0].runCli(held);
    // Node's exit drains V8's platform tasks, which finishes an incremental GC that a finished run never needs. A program's worker thread ends faster without process.exit().
    if (!isProgram) process.exit();
  });
});
