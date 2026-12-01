import { getErrorExitCode, TlaHeapLimitError } from "../errors";
import { EXIT_STATUS } from "../exit-codes";
import { CHECK_STACK_MB } from "../worker";
import type { SharedProgram } from "./typescript";

export interface SharedGroup {
  first: number;
  count: number;
  program?: Exclude<SharedProgram, { kind: "oversize" }>;
}

interface GroupReport {
  output: { isError: boolean; text: string }[];
  exitCodes: number[];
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

export const checkHeldBack = async (checkGroup: () => Promise<number[]>) => {
  const output: { isError: boolean; text: string }[] = [];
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
  const exitCodes = await checkGroup();
  process
    .getBuiltinModule("node:worker_threads")
    .parentPort?.postMessage({ output, exitCodes } satisfies GroupReport);
  return exitCodes;
};

const checkGroup = (argv: string[], group: SharedGroup) =>
  new Promise<GroupReport | undefined>((resolve, reject) => {
    let report: GroupReport | undefined;
    const threads = process.getBuiltinModule("node:worker_threads");
    new threads.Worker(new URL("./cli.js", import.meta.url), {
      argv,
      workerData: { ...threads.workerData, sharedGroup: group },
      resourceLimits: {
        stackSizeMb: CHECK_STACK_MB,
        maxOldGenerationSizeMb: threads.resourceLimits.maxOldGenerationSizeMb,
      },
    })
      .on("message", (message: GroupReport) => {
        report = message;
      })
      .on("error", (error: Error & { code?: string }) => {
        if (error.code === "ERR_WORKER_OUT_OF_MEMORY") resolve(undefined);
        else reject(error);
      })
      .on("exit", (code) => resolve(report ?? { output: [], exitCodes: [code] }));
  });

export const SHARED_PROGRAM_BUDGET = 20_000_000;

export const checkSharedGroups = async (
  argv: string[],
  pathCount: number,
  compileGroup: (first: number, count: number) => Promise<SharedProgram | undefined>,
) => {
  const exitCodes: number[] = [];
  const heapMb =
    process.getBuiltinModule("node:worker_threads").resourceLimits.maxOldGenerationSizeMb ?? 0;
  const getFitting = (size: number, characters: number) =>
    Math.max(1, Math.floor((size * SHARED_PROGRAM_BUDGET) / characters));
  const checkFrom = async (first: number, count: number): Promise<void> => {
    if (first >= pathCount) return;
    const size = Math.min(count, pathCount - first);
    const program = await compileGroup(first, size);
    if (program?.kind === "oversize") return checkFrom(first, getFitting(size, program.characters));
    const report = await checkGroup(argv, { first, count: size, program });
    if (report === undefined && size === 1) {
      const stop = new TlaHeapLimitError(heapMb);
      console.error(`${stop.name}: ${stop.message}`);
      exitCodes.push(getErrorExitCode(stop));
      return checkFrom(first + 1, count);
    }
    if (report === undefined) {
      console.log(
        `tla-ts checks ${size} files in halves [heap-split]: their group ran out of Node's heap`,
      );
      return checkFrom(first, Math.ceil(size / 2));
    }
    report.output.forEach((item) =>
      (item.isError ? process.stderr : process.stdout).write(item.text),
    );
    exitCodes.push(...report.exitCodes);
    return checkFrom(
      first + size,
      program?.kind === "compiled" ? getFitting(size, program.characters) : pathCount,
    );
  };
  await checkFrom(0, pathCount);
  return exitCodes.find((exitCode) => exitCode !== EXIT_STATUS.success) ?? EXIT_STATUS.success;
};
