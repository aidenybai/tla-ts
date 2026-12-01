import { TlaProverError } from "../errors";
import { spawnWorker, type WorkerHandle } from "../worker";
import type { Backend, DecideOptions, Decision } from "./verdict";

export interface DecideRequest {
  prover: Backend;
  text: string;
  timeLimitMs: number;
}

export type DecideResponse = Decision | { error: string };

interface PendingDecision {
  request: DecideRequest;
  priority: number;
  resolve: (decision: Decision) => void;
  reject: (error: unknown) => void;
}

export interface DecidePool {
  decide: (
    prover: Backend,
    text: string,
    options: DecideOptions,
    priority: number,
  ) => Promise<Decision>;
  terminate: (reason: unknown) => void;
}

export const createDecidePool = async (workerCount: number): Promise<DecidePool> => {
  const workers: WorkerHandle[] = [];
  const queue: PendingDecision[] = [];
  const running = new Map<number, PendingDecision>();
  const idle: number[] = [];
  let failure: { reason: unknown } | undefined;
  const dispatch = () => {
    while (idle.length > 0 && queue.length > 0) {
      const earliest = queue.reduce(
        (best, decision, position) => (decision.priority < queue[best].priority ? position : best),
        0,
      );
      const [decision] = queue.splice(earliest, 1);
      const index = idle.pop() ?? 0;
      running.set(index, decision);
      workers[index].postMessage(decision.request);
    }
  };
  const onResponse = (index: number, message: unknown) => {
    const response = message as DecideResponse;
    const decision = running.get(index);
    running.delete(index);
    idle.push(index);
    if ("verdict" in response) decision?.resolve(response);
    if ("error" in response) decision?.reject(new TlaProverError(response.error));
    dispatch();
  };
  const terminate = (reason: unknown) => {
    if (failure) return;
    failure = { reason };
    for (const decision of [...queue.splice(0), ...running.values()]) decision.reject(reason);
    running.clear();
    for (const worker of workers) worker.terminate();
  };
  workers.push(
    ...(await Promise.all(
      Array.from({ length: workerCount }, (_value, index) =>
        spawnWorker(
          new URL("./prove-worker.js", import.meta.url),
          (message) => onResponse(index, message),
          terminate,
        ),
      ),
    )),
  );
  idle.push(...workers.keys());
  return {
    decide: (prover, text, options, priority) =>
      new Promise((resolve, reject) => {
        if (failure) return reject(failure.reason);
        queue.push({
          request: { prover, text, timeLimitMs: options.timeLimitMs },
          priority,
          resolve,
          reject,
        });
        dispatch();
      }),
    terminate,
  };
};
