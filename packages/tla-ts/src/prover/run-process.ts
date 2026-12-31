import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isatty } from "node:tty";
import { getErrorCode, TlaProverError } from "../errors";
import { fileSystem } from "../file-system";
import { isError } from "../realm-checks";

export interface Command {
  path: string;
  args: readonly string[];
  environment?: Record<string, string>;
}

export interface ProcessOptions {
  timeLimitMs?: number;
  signal?: AbortSignal;
}

export type ProcessEnding = "complete" | "timed out" | "cut off";

export interface ProcessResult {
  output: string;
  errorOutput: string;
  ending: ProcessEnding;
  failure: string | undefined;
  timeUsedMs: number;
}

const CLOCK_STEP_MS = 100;

const MAX_OUTPUT_BYTES = 2 ** 28;

const IS_WINDOWS = process.platform === "win32";

export const quoteShellArgument = (argument: string) =>
  /^[+,\-./0-9:=@A-Z_a-z]+$/.test(argument) ? argument : `'${argument.replaceAll("'", "'\\''")}'`;

export const readStream = (
  stream: ChildProcess["stdout"],
  onOverflow: () => void,
  onChunk?: (chunk: Buffer) => void,
) => {
  const chunks: Buffer[] = [];
  let size = 0;
  const read = (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_OUTPUT_BYTES) return onOverflow();
    chunks.push(chunk);
    onChunk?.(chunk);
  };
  stream?.on("data", read);
  return { chunks, stop: () => stream?.removeListener("data", read) };
};

export const isRunning = (child: ChildProcess) =>
  child.pid !== undefined && child.exitCode === null && child.signalCode === null;

const killGroup = (child: ChildProcess) => {
  if (child.pid === undefined) return;
  if (IS_WINDOWS) {
    child.kill("SIGKILL");
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    // Node throws EPERM on macOS for a group whose processes have all exited.
    const code = getErrorCode(error);
    if (code !== "ESRCH" && code !== "EPERM") throw error;
  }
};

export const stopChild = (child: ChildProcess) => {
  if (isRunning(child)) killGroup(child);
  child.stdout?.destroy();
  child.stderr?.destroy();
};

export const startCommand = (command: Command, stdin: "ignore" | "pipe") => {
  const child = spawn(command.path, command.args, {
    stdio: [stdin, "pipe", "pipe"],
    env: { ...process.env, ...command.environment },
    detached: !IS_WINDOWS,
    windowsHide: true,
  });
  // Node emits close only once every process that holds the output has ended.
  child.once("exit", () => killGroup(child));
  // Node throws an EPIPE that has no listener, after a command stops before it reads all its input.
  child.stdin?.on("error", () => {});
  return child;
};

export const getExitFailure = (child: ChildProcess) =>
  child.signalCode !== null
    ? `was killed by ${child.signalCode}`
    : child.exitCode === 0
      ? undefined
      : `exited with code ${child.exitCode}`;

export const supervise = async (
  children: readonly ChildProcess[],
  options: ProcessOptions,
  work: (stopOverflow: () => void) => Promise<unknown>,
) => {
  const start = performance.now();
  let isTimedOut = false;
  let isOverflowing = false;
  let isDone = false;
  const stop = () => {
    for (const child of children) stopChild(child);
  };
  const stopLate = () => {
    if (isDone || !children.some(isRunning)) return;
    isTimedOut = true;
    stop();
  };
  const stopOverflow = () => {
    isOverflowing = true;
    stop();
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const runClock = (remainingMs: number) => {
    const stepMs = Math.min(remainingMs, CLOCK_STEP_MS);
    // HACK: a solver can ignore its own time limit, and some take none. Node can't pass a solver its input while the thread is blocked, so a late step counts as one step. Node also runs a due timer before it hears that a solver has answered, so stopLate waits for setImmediate.
    timer = setTimeout(() => {
      if (stepMs < remainingMs) runClock(remainingMs - stepMs);
      else setImmediate(stopLate);
    }, stepMs);
  };
  if (options.timeLimitMs !== undefined && options.timeLimitMs < Infinity)
    runClock(options.timeLimitMs);
  options.signal?.addEventListener("abort", stop);
  try {
    options.signal?.throwIfAborted();
    await work(stopOverflow);
    options.signal?.throwIfAborted();
  } catch (error) {
    stop();
    throw error;
  } finally {
    isDone = true;
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", stop);
  }
  return {
    isTimedOut,
    overflow: isOverflowing ? `wrote more than ${MAX_OUTPUT_BYTES} bytes` : undefined,
    timeUsedMs: performance.now() - start,
  };
};

export const runPipeline = async (
  commands: readonly Command[],
  options: ProcessOptions,
): Promise<ProcessResult> => {
  const children: ChildProcess[] = [];
  const output: Buffer[][] = [];
  const errorOutput: Buffer[][] = [];
  const supervision = await supervise(children, options, async (stopOverflow) => {
    for (const [index, command] of commands.entries()) {
      const child = startCommand(command, index === 0 ? "ignore" : "pipe");
      children.push(child);
      errorOutput.push(readStream(child.stderr, stopOverflow).chunks);
      if (!child.stdin) continue;
      const source = children[index - 1].stdout;
      source?.pipe(child.stdin);
      child.once("exit", () => source?.destroy());
    }
    output.push(readStream(children[children.length - 1].stdout, stopOverflow).chunks);
    await Promise.all(children.map((child) => once(child, "close"))).catch((error: unknown) => {
      throw new TlaProverError(isError(error) ? error.message : String(error), error);
    });
  });
  const failures = children.map(getExitFailure);
  const isCutOff =
    supervision.overflow !== undefined ||
    children.some((child) => child.signalCode !== null) ||
    failures.slice(0, -1).some((failure) => failure !== undefined);
  return {
    output: Buffer.concat(output.flat()).toString(),
    errorOutput: Buffer.concat(errorOutput.flat()).toString(),
    ending: supervision.isTimedOut ? "timed out" : isCutOff ? "cut off" : "complete",
    failure: supervision.overflow ?? failures.find((failure) => failure !== undefined),
    timeUsedMs: supervision.timeUsedMs,
  };
};

// nohup makes Node ignore SIGHUP, which a listener would undo. It also takes stderr off the terminal.
const getStopSignals = (): NodeJS.Signals[] =>
  isatty(2) ? ["SIGHUP", "SIGINT", "SIGTERM"] : ["SIGINT", "SIGTERM"];

export const openWorkspace = (signal: AbortSignal | undefined) => {
  const stopping = new AbortController();
  const stopped = AbortSignal.any(signal ? [signal, stopping.signal] : [stopping.signal]);
  const directory = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-"));
  const stopSignals = getStopSignals();
  const close = () => {
    if (stopping.signal.aborted) return;
    stopping.abort();
    process.removeListener("exit", close);
    for (const name of stopSignals) process.removeListener(name, stop);
    process.setMaxListeners(process.getMaxListeners() - 1);
    fileSystem.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  };
  const stop = (name: NodeJS.Signals) => {
    close();
    if (process.listenerCount(name) === 0) process.kill(process.pid, name);
  };
  // Node reads 0 as no limit.
  process.setMaxListeners((process.getMaxListeners() || Infinity) + 1);
  process.once("exit", close);
  for (const name of stopSignals) process.once(name, stop);
  return {
    writeFile: (name: string, text: string) => {
      stopped.throwIfAborted();
      const path = join(directory, name);
      fileSystem.writeFileSync(path, text);
      return path;
    },
    signal: stopped,
    close,
    directory,
  };
};
