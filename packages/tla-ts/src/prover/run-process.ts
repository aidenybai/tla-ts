import { spawn, type ChildProcess } from "node:child_process";
import { once, setMaxListeners } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isatty } from "node:tty";
import { getErrorCode, TlaProverError } from "../errors";
import { fileSystem } from "../file-system";

export interface Command {
  path: string;
  args: readonly string[];
  environment?: Record<string, string>;
}

interface ProcessOptions {
  timeLimitMs?: number;
  signal?: AbortSignal;
}

export interface ProcessResult {
  output: string;
  errorOutput: string;
  failure: string | undefined;
  isTimedOut: boolean;
  isTruncated: boolean;
  timeUsedMs: number;
}

const MAX_TIMER_MS = 2 ** 31 - 1;

const MAX_OUTPUT_BYTES = 2 ** 28;

export const quoteShellArgument = (argument: string) =>
  /^[+,\-./0-9:=@A-Z_a-z]+$/.test(argument) ? argument : `'${argument.replaceAll("'", "'\\''")}'`;

const readStream = (stream: ChildProcess["stdout"], onOverflow: () => void) => {
  const chunks: Buffer[] = [];
  let size = 0;
  stream?.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_OUTPUT_BYTES) onOverflow();
    else chunks.push(chunk);
  });
  return chunks;
};

const IS_WINDOWS = process.platform === "win32";

const isRunning = (child: ChildProcess) => child.exitCode === null && child.signalCode === null;

const killGroup = (child: ChildProcess) => {
  if (child.pid === undefined) return;
  if (IS_WINDOWS) {
    child.kill("SIGKILL");
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch (error) {
    // macOS answers EPERM for a group whose processes have all exited.
    const code = getErrorCode(error);
    if (code !== "ESRCH" && code !== "EPERM") throw error;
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
  let isTimedOut = false;
  let isOverflowing = false;
  const kill = () => {
    for (const child of children) {
      if (isRunning(child)) killGroup(child);
      child.stdout?.destroy();
      child.stderr?.destroy();
    }
  };
  const timeLimitMs = options.timeLimitMs ?? Infinity;
  const stopLate = () => {
    if (!children.some(isRunning)) return;
    isTimedOut = true;
    kill();
  };
  const stopOverflow = () => {
    isOverflowing = true;
    kill();
  };
  // HACK: a solver can ignore its own time limit, and some take none. Node runs a due timer before it hears that a solver has exited, so stopLate waits for setImmediate.
  const timer =
    timeLimitMs <= MAX_TIMER_MS
      ? setTimeout(() => setImmediate(stopLate), timeLimitMs)
      : undefined;
  options.signal?.addEventListener("abort", kill);
  try {
    for (const [index, command] of commands.entries()) {
      const child = spawn(command.path, command.args, {
        stdio: [index === 0 ? "ignore" : "pipe", "pipe", "pipe"],
        env: { ...process.env, ...command.environment },
        detached: !IS_WINDOWS,
        windowsHide: true,
      });
      children.push(child);
      // What a finished command leaves running would hold its output open.
      child.once("exit", () => killGroup(child));
      if (!child.stdin) continue;
      const source = children[index - 1].stdout;
      // Node throws an EPIPE that has no listener, after a command stops before it reads all its input.
      child.stdin.on("error", () => {});
      source?.pipe(child.stdin);
      child.once("exit", () => source?.destroy());
    }
    const output = readStream(children[children.length - 1].stdout, stopOverflow);
    const errorOutput = children.map((child) => readStream(child.stderr, stopOverflow));
    await Promise.all(children.map((child) => once(child, "close"))).catch((error: unknown) => {
      throw new TlaProverError(error instanceof Error ? error.message : String(error), error);
    });
    options.signal?.throwIfAborted();
    const failures = children.map(getExitFailure);
    return {
      output: Buffer.concat(output).toString(),
      errorOutput: Buffer.concat(errorOutput.flat()).toString(),
      failure: isOverflowing
        ? `wrote more than ${MAX_OUTPUT_BYTES} bytes`
        : failures.find((failure) => failure !== undefined),
      isTimedOut,
      isTruncated:
        isTimedOut ||
        isOverflowing ||
        failures.slice(0, -1).some((failure) => failure !== undefined),
      timeUsedMs: performance.now() - start,
    };
  } finally {
    kill();
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", kill);
  }
};

// nohup makes Node ignore SIGHUP, which a listener would undo. It also takes stderr off the terminal.
const getStopSignals = (): NodeJS.Signals[] =>
  isatty(2) ? ["SIGHUP", "SIGINT", "SIGTERM"] : ["SIGINT", "SIGTERM"];

export const openWorkspace = (signal: AbortSignal | undefined) => {
  const stopping = new AbortController();
  const stopped = AbortSignal.any(signal ? [signal, stopping.signal] : [stopping.signal]);
  setMaxListeners(Infinity, stopped);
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
    run: (commands: readonly Command[], timeLimitMs?: number) =>
      runPipeline(commands, { timeLimitMs, signal: stopped }),
    close,
    directory,
  };
};
