import { basename } from "node:path";
import { getErrorExitCode, TlaHeapLimitError } from "../errors";
import { EXIT_STATUS } from "../exit-codes";
import { CHECK_STACK_MB } from "../worker";
import { createHeldOutput, dropHeldOutput, flushHeldOutput, getCheckedExport } from "./held-output";
import type { SharedProgram } from "./typescript";

interface SharedGroup {
  first: number;
  count: number;
  program?: Exclude<SharedProgram, { kind: "oversize" }>;
}

interface FileReport {
  output: { isError: boolean; text: string }[];
  exitCode: number;
}

const isGroup = (value: unknown): value is SharedGroup =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "first") === "number" &&
  typeof Reflect.get(value, "count") === "number";

export const getSharedGroup = (): SharedGroup | undefined => {
  const group: unknown = Reflect.get(
    Object(process.getBuiltinModule("node:worker_threads").workerData),
    "sharedGroup",
  );
  return isGroup(group) ? group : undefined;
};

export const holdBackOutput = () => {
  let output: FileReport["output"] = [];
  const getWrite =
    (isError: boolean) =>
    (chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
      output.push({
        isError,
        text: typeof chunk === "string" ? chunk : Buffer.from(chunk).toString(),
      });
      const callback = rest.find((argument) => typeof argument === "function");
      if (typeof callback === "function") callback();
      return true;
    };
  process.stdout.write = getWrite(false);
  process.stderr.write = getWrite(true);
  return (exitCode: number) => {
    process
      .getBuiltinModule("node:worker_threads")
      .parentPort?.postMessage({ output, exitCode } satisfies FileReport);
    output = [];
  };
};

const checkGroup = (
  argv: string[],
  group: SharedGroup,
  exitCodes: number[],
  heldExports: readonly number[] = [],
): Promise<number> =>
  new Promise((resolve, reject) => {
    let checked = 0;
    let isOutOfHeap = false;
    const held = group.count === 1 ? createHeldOutput() : undefined;
    const threads = process.getBuiltinModule("node:worker_threads");
    new threads.Worker(new URL("./cli.js", import.meta.url), {
      argv,
      workerData: { ...threads.workerData, sharedGroup: group, heldOutput: held, heldExports },
      resourceLimits: {
        stackSizeMb: CHECK_STACK_MB,
        maxOldGenerationSizeMb: threads.resourceLimits.maxOldGenerationSizeMb,
      },
    })
      .on("message", (report: FileReport) => {
        for (const item of report.output)
          (item.isError ? process.stderr : process.stdout).write(item.text);
        exitCodes.push(report.exitCode);
        checked += 1;
      })
      .on("error", (error: Error & { code?: string }) => {
        if (error.code !== "ERR_WORKER_OUT_OF_MEMORY") {
          if (held !== undefined) flushHeldOutput(held);
          return reject(error);
        }
        isOutOfHeap = true;
        const exported = held === undefined ? -1 : getCheckedExport(held);
        if (held !== undefined && exported >= 0) {
          dropHeldOutput(held);
          return resolve(checkGroup(argv, group, exitCodes, [...heldExports, exported]));
        }
        if (held !== undefined) flushHeldOutput(held);
        resolve(checked);
      })
      .on("exit", (code) => {
        if (held !== undefined) flushHeldOutput(held);
        if (isOutOfHeap) return;
        if (checked < group.count) exitCodes.push(code);
        resolve(group.count);
      });
  });

export const SHARED_PROGRAM_BUDGET = 20_000_000;

export const checkSharedGroups = async (
  argv: string[],
  paths: readonly string[],
  compileGroup: (first: number, count: number) => Promise<SharedProgram | undefined>,
) => {
  const exitCodes: number[] = [];
  const heapMb =
    process.getBuiltinModule("node:worker_threads").resourceLimits.maxOldGenerationSizeMb ?? 0;
  const getFitting = (size: number, characters: number) =>
    Math.max(1, Math.floor((size * SHARED_PROGRAM_BUDGET) / characters));
  const checkFrom = async (first: number, count: number): Promise<void> => {
    if (first >= paths.length) return;
    const size = Math.min(count, paths.length - first);
    const program = await compileGroup(first, size);
    if (program?.kind === "oversize") return checkFrom(first, getFitting(size, program.characters));
    const checked = await checkGroup(argv, { first, count: size, program }, exitCodes);
    if (checked === 0 && size === 1) {
      const stop = new TlaHeapLimitError(heapMb);
      console.error(`${stop.name}: ${stop.message}`);
      exitCodes.push(getErrorExitCode(stop));
      return checkFrom(first + 1, paths.length);
    }
    if (checked < size) {
      console.log(
        `tla-ts checks ${basename(paths[first + checked])} alone [heap-split]: its group ran out of Node's heap`,
      );
      return checkFrom(first + checked, 1);
    }
    return checkFrom(
      first + size,
      program?.kind === "compiled" ? getFitting(size, program.characters) : paths.length,
    );
  };
  await checkFrom(0, paths.length);
  return exitCodes.find((exitCode) => exitCode !== EXIT_STATUS.success) ?? EXIT_STATUS.success;
};
