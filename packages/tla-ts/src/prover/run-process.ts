import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { getErrorCode } from "../errors";

export interface Command {
  path: string;
  args: readonly string[];
  environment?: Record<string, string>;
}

interface ProcessOptions {
  isGroupKilled?: boolean;
  timeLimitMs?: number;
  signal?: AbortSignal;
}

export interface ProcessResult {
  output: string;
  errorOutput: string;
  failure: string | undefined;
  isTimedOut: boolean;
  timeUsedMs: number;
}

const MAX_TIMER_MS = 2 ** 31 - 1;

export const quoteShellArgument = (argument: string) =>
  /^[+,\-./0-9:=@A-Z_a-z]+$/.test(argument) ? argument : `'${argument.replaceAll("'", "'\\''")}'`;

const readStream = (stream: ChildProcess["stdout"]) => {
  const chunks: string[] = [];
  if (!stream) return chunks;
  stream.setEncoding("utf8").on("data", (chunk: string) => chunks.push(chunk));
  return chunks;
};

const killGroup = (child: ChildProcess) => {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    if (getErrorCode(error) !== "ESRCH") throw error;
  }
};

const getExitFailure = (child: ChildProcess) =>
  child.signalCode !== null
    ? `was killed by ${child.signalCode}`
    : child.exitCode === 0
      ? undefined
      : `exited with code ${child.exitCode}`;

export const runPipeline = async (
  commands: readonly Command[],
  options: ProcessOptions,
): Promise<ProcessResult> => {
  options.signal?.throwIfAborted();
  const start = performance.now();
  const children: ChildProcess[] = [];
  for (const [index, command] of commands.entries()) {
    const child = spawn(command.path, command.args, {
      stdio: [index === 0 ? "ignore" : "pipe", "pipe", "pipe"],
      env: { ...process.env, ...command.environment },
      detached: options.isGroupKilled,
      windowsHide: true,
    });
    children.push(child);
    if (!child.stdin) continue;
    const source = children[index - 1].stdout;
    // Node throws an EPIPE that has no listener, after a command stops before it reads all its input.
    child.stdin.on("error", () => {});
    source?.pipe(child.stdin);
    child.once("exit", () => source?.destroy());
  }
  const output = readStream(children[children.length - 1].stdout);
  const errorOutput = children.map((child) => readStream(child.stderr));
  const kill = () => {
    for (const child of children) {
      if (options.isGroupKilled) killGroup(child);
      else child.kill("SIGKILL");
    }
  };
  let isTimedOut = false;
  const timeLimitMs = options.timeLimitMs ?? Infinity;
  // HACK: a solver can ignore its own time limit, and some take none.
  const timer =
    timeLimitMs <= MAX_TIMER_MS
      ? setTimeout(() => {
          isTimedOut = true;
          kill();
        }, timeLimitMs)
      : undefined;
  options.signal?.addEventListener("abort", kill);
  try {
    await Promise.all(children.map((child) => once(child, "close")));
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", kill);
    kill();
  }
  options.signal?.throwIfAborted();
  return {
    output: output.join(""),
    errorOutput: errorOutput.flat().join(""),
    failure: children.map(getExitFailure).find((failure) => failure !== undefined),
    isTimedOut,
    timeUsedMs: performance.now() - start,
  };
};
