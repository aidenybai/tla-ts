import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { TlaProverError } from "../errors";
import { fileSystem } from "../file-system";
import { getVerdict, SOLVERS, type Backend, type Decision, type InstalledSolver } from "./backends";
import { findSolvers } from "./find-solvers";
import { quoteShellArgument, runPipeline, type Command, type ProcessResult } from "./run-process";

export type SolverLaunch = InstalledSolver | { kind: "shell"; command: string };

interface SolveRequest {
  backend: Backend;
  launch: SolverLaunch;
  file: string;
  text: string;
  timeLimitMs: number;
}

interface SolvingOptions {
  directory?: string;
  isKeepingFiles?: boolean;
  workers?: number;
  signal?: AbortSignal;
}

const getCommands = (launch: SolverLaunch, path: string): Command[] =>
  launch.kind === "shell"
    ? [{ path: "sh", args: ["-c", `file=${quoteShellArgument(path)}; ${launch.command}`] }]
    : SOLVERS[launch.solver].commands.map((command, index) => ({
        path: launch.paths[index],
        args: command.getArguments(path, launch.paths[index]),
        environment: command.getEnvironment?.(launch.paths[index]),
      }));

const getFirstLine = (text: string) => /\S.*/.exec(text)?.[0];

// Isabelle prints its errors after "***", below a banner and the theories it loads.
const ISABELLE_ERROR = /^\*{3} (.*?)(?: \(line .*)?:?$/m;

const describeFailure = (result: ProcessResult) => {
  const detail =
    getFirstLine(result.errorOutput) ??
    ISABELLE_ERROR.exec(result.output)?.[1] ??
    getFirstLine(result.output);
  return `${result.failure}${detail === undefined ? "" : `: ${detail}`}`;
};

export const startSolving = (options: SolvingOptions) => {
  const stopping = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, stopping.signal])
    : stopping.signal;
  const stop = () => stopping.abort();
  process.once("exit", stop);
  const directory = resolve(options.directory ?? fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-")));
  const solve = async (request: SolveRequest): Promise<Decision> => {
    const path = join(directory, request.file);
    fileSystem.writeFileSync(path, request.text);
    const result = await runPipeline(getCommands(request.launch, path), {
      isGroupKilled: request.launch.kind === "shell",
      timeLimitMs: request.timeLimitMs,
      signal,
    })
      .catch((error: unknown) => {
        if (signal.aborted || !(error instanceof Error)) throw error;
        throw new TlaProverError(error.message, error);
      })
      .finally(() => {
        if (!options.isKeepingFiles) fileSystem.rmSync(path);
      });
    if (options.isKeepingFiles) fileSystem.writeFileSync(`${path}.out`, result.output);
    const verdict = result.isTimedOut ? "unknown" : getVerdict(request.backend, result.output);
    return {
      verdict,
      output: result.output,
      errorOutput: result.errorOutput,
      failure: result.isTimedOut
        ? `timed out after ${request.timeLimitMs / 1000} s`
        : verdict === "unknown" && result.failure !== undefined
          ? describeFailure(result)
          : undefined,
      timeUsedMs: result.isTimedOut
        ? Math.max(result.timeUsedMs, request.timeLimitMs)
        : result.timeUsedMs,
    };
  };
  const dispose = () => {
    process.removeListener("exit", stop);
    if (options.directory === undefined)
      fileSystem.rmSync(directory, { recursive: true, force: true });
  };
  return {
    solvers: findSolvers(process.env),
    workers: options.workers ?? availableParallelism(),
    solve,
    stop,
    dispose,
  };
};
