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

type SolverLaunch = InstalledSolver | { kind: "shell"; command: string };

interface SolveRequest {
  backend: Backend;
  launch: SolverLaunch;
  file: string;
  text: string;
  timeLimitMs: number;
  rlimit: number | undefined;
  signal: AbortSignal;
}

interface SolvingOptions {
  workers?: number;
  signal?: AbortSignal;
}

export const getCommands = (launch: SolverLaunch, path: string): Command[] =>
  launch.kind === "shell"
    ? [{ path: "sh", args: ["-c", `file=${quoteShellArgument(path)}; ${launch.command}`] }]
    : SOLVERS[launch.solver].commands.map((command, index) => ({
        path: launch.paths[index],
        args: command.getArguments(path, launch.paths[index]),
        environment: command.getEnvironment?.(launch.paths[index]),
      }));

const getSession = (request: SolveRequest): Command | undefined => {
  if (request.launch.kind === "shell") return undefined;
  const args = SOLVERS[request.launch.solver].sessionArguments;
  return args && { path: request.launch.paths[0], args };
};

const getFirstLine = (text: string) => /\S.{0,499}/.exec(text)?.[0];

// Isabelle prints its errors after "***", below a banner and the theories it loads.
const ISABELLE_ERROR = /^\*{3} (.*?)(?: \(line .*)?:?$/m;

export const describeFailure = (result: ProcessResult) => {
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
    const session = getSession(request);
    return session === undefined
      ? runPipeline(
          getCommands(request.launch, workspace.writeFile(request.file, request.text)),
          processOptions,
        )
      : askPool(session, request.rlimit, request.text.replace(/\(exit\)\n$/, ""), processOptions);
  };
  const solve = async (request: SolveRequest): Promise<Decision> => {
    const result = await run(request);
    const verdict =
      result.ending === "complete" ? getVerdict(request.backend, result.output) : "unknown";
    return {
      verdict,
      output: result.output,
      errorOutput: result.errorOutput,
      ending: result.ending,
      failure:
        result.ending === "timed out"
          ? `timed out after ${request.timeLimitMs / 1000} s`
          : verdict === "unknown" && result.failure !== undefined
            ? describeFailure(result)
            : undefined,
      timeUsedMs: result.timeUsedMs,
    };
  };
  return {
    solvers: findSolvers(process.env),
    workers: options.workers ?? availableParallelism(),
    solve,
    close: workspace.close,
  };
};
