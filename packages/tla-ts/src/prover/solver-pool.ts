import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { TlaProverError } from "../errors";
import {
  getExitFailure,
  isRunning,
  readStream,
  startCommand,
  stopChild,
  supervise,
  type Command,
  type ProcessOptions,
  type ProcessResult,
} from "./run-process";

const askSession = async (
  child: ChildProcess,
  script: string,
  options: ProcessOptions,
): Promise<ProcessResult> => {
  const marker = `tla-ts-${randomUUID()}`;
  const answering = Promise.withResolvers<unknown>();
  const fail = (error: Error) => answering.reject(new TlaProverError(error.message, error));
  let tail = "";
  const checkAnswer = (chunk: Buffer) => {
    tail += chunk.toString("latin1");
    if (tail.includes(marker)) answering.resolve(undefined);
    tail = tail.slice(-marker.length);
  };
  child.once("close", answering.resolve);
  child.once("error", fail);
  const streams: ReturnType<typeof readStream>[] = [];
  const supervision = await supervise([child], options, (stopOverflow) => {
    streams.push(
      readStream(child.stdout, stopOverflow, checkAnswer),
      readStream(child.stderr, stopOverflow),
    );
    child.stdin?.write(`${script}\n(echo "${marker}")\n(reset)\n`);
    return answering.promise;
  });
  child.removeListener("close", answering.resolve);
  child.removeListener("error", fail);
  for (const stream of streams) stream.stop();
  const [output, errorOutput] = streams.map((stream) => Buffer.concat(stream.chunks).toString());
  const end = output.indexOf(marker);
  const answer = end === -1 ? output : output.slice(0, end).replace(/"$/, "");
  const failure =
    supervision.overflow ??
    (end === -1 ? getExitFailure(child) : undefined) ??
    (/^\(error /m.test(answer) ? "reported an error" : undefined);
  return {
    output: answer,
    errorOutput,
    ending: supervision.isTimedOut
      ? "timed out"
      : end === -1 && child.exitCode !== 0
        ? "cut off"
        : "complete",
    failure,
    timeUsedMs: supervision.timeUsedMs,
  };
};

export const openSolverPool = (signal: AbortSignal) => {
  const idle = new Map<string, ChildProcess[]>();
  signal.addEventListener("abort", () => {
    for (const child of [...idle.values()].flat()) stopChild(child);
  });
  return async (
    command: Command,
    rlimit: number | undefined,
    script: string,
    options: ProcessOptions,
  ) => {
    // Z3 keeps an rlimit across (reset), so a session serves one budget.
    const key = `${rlimit} ${command.path}`;
    const waiting = idle.get(key)?.filter(isRunning) ?? [];
    idle.set(key, waiting);
    const waitingChild = waiting.pop();
    const ask = async (child: ChildProcess) => {
      const result = await askSession(child, script, options);
      if (result.ending !== "complete") stopChild(child);
      else if (isRunning(child)) idle.get(key)?.push(child);
      return result;
    };
    const result = waitingChild && (await ask(waitingChild));
    return result === undefined || result.ending === "cut off"
      ? ask(startCommand(command, "pipe"))
      : result;
  };
};
