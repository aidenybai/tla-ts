import { availableParallelism } from "node:os";
import { getVerdict, SOLVERS, type Backend, type Decision, type InstalledSolver } from "./backends";
import { findSolvers } from "./find-solvers";
import {
  openWorkspace,
  quoteShellArgument,
  runPipeline,
  type Command,
  type ProcessResult,
} from "./run-process";
import { openSolverPool } from "./solver-pool";

export type SolverLaunch = InstalledSolver | { kind: "shell"; command: string };

interface SolveRequest {
  backend: Backend;
  launch: SolverLaunch;
  file: string;
  text: string;
  timeLimitMs: number;
  isIsolated: boolean;
  signal: AbortSignal;
}

interface SolvingOptions {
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

const getFirstLine = (text: string) => /\S.{0,499}/.exec(text)?.[0];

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
  const workspace = openWorkspace(options.signal);
  const askPool = openSolverPool(workspace.signal);
  const run = (request: SolveRequest) => {
    const processOptions = {
      timeLimitMs: request.timeLimitMs,
      signal: AbortSignal.any([workspace.signal, request.signal]),
    };
    const args =
      request.launch.kind === "shell" || request.isIsolated
        ? undefined
        : SOLVERS[request.launch.solver].sessionArguments;
    return request.launch.kind === "shell" || args === undefined
      ? runPipeline(
          getCommands(request.launch, workspace.writeFile(request.file, request.text)),
          processOptions,
        )
      : askPool(
          { path: request.launch.paths[0], args },
          request.text.replace(/\(exit\)\n$/, ""),
          processOptions,
        );
  };
  const solve = async (request: SolveRequest): Promise<Decision> => {
    const result = await run(request);
    const verdict = result.isTruncated ? "unknown" : getVerdict(request.backend, result.output);
    return {
      verdict,
      output: result.output,
      errorOutput: result.errorOutput,
      failure: result.isTimedOut
        ? `timed out after ${request.timeLimitMs / 1000} s`
        : verdict === "unknown" && result.failure !== undefined
          ? describeFailure(result)
          : undefined,
      isRepeatable: result.isTimedOut || !result.isTruncated,
      timeUsedMs: result.isTimedOut
        ? Math.max(result.timeUsedMs, request.timeLimitMs)
        : result.timeUsedMs,
    };
  };
  return {
    solvers: findSolvers(process.env),
    workers: options.workers ?? availableParallelism(),
    solve,
    close: workspace.close,
  };
};
