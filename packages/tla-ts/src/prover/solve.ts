import { availableParallelism } from "node:os";
import { join } from "node:path";
import { fileSystem } from "../file-system";
import { getVerdict, SOLVERS, type Backend, type Decision, type InstalledSolver } from "./backends";
import { findSolvers } from "./find-solvers";
import {
  openWorkspace,
  quoteShellArgument,
  type Command,
  type ProcessResult,
} from "./run-process";

export type SolverLaunch = InstalledSolver | { kind: "shell"; command: string };

interface SolveRequest {
  backend: Backend;
  launch: SolverLaunch;
  file: string;
  text: string;
  timeLimitMs: number;
}

interface SolvingOptions {
  keptDirectory?: string;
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
  const keep = (file: string, text: string) => {
    if (options.keptDirectory !== undefined)
      fileSystem.writeFileSync(join(options.keptDirectory, file), text);
  };
  const solve = async (request: SolveRequest): Promise<Decision> => {
    const path = workspace.writeFile(request.file, request.text);
    keep(request.file, request.text);
    const result = await workspace.run(getCommands(request.launch, path), request.timeLimitMs);
    keep(`${request.file}.out`, result.output);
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
