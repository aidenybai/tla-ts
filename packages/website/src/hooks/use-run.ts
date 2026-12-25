import { useEffect, useState } from "react";
import type { Precompiled } from "@/lib/compilation";
import { clearCrashNote, jsTlaWorkerContext } from "@/lib/js-tla-worker";
import type { RunRequest, RunResult } from "@/lib/run-check";

export type RunState = "idle" | "running" | "done";

export const useRun = () => {
  const worker = jsTlaWorkerContext.useParts();
  const [result, setResult] = useState<RunResult | undefined>(undefined);
  const [isRunning, setIsRunning] = useState(false);

  const stop = () => {
    worker.stopRun();
    setIsRunning(false);
  };

  useEffect(() => {
    if (result !== undefined) clearCrashNote("run");
  }, [result]);

  const run = (request: RunRequest, loadRun?: Precompiled["loadRun"]) => {
    worker.stopRun();
    setIsRunning(true);
    worker.run(
      request,
      (nextResult) => {
        setResult(nextResult);
        setIsRunning(false);
      },
      loadRun,
    );
  };

  const state: RunState = isRunning ? "running" : result === undefined ? "idle" : "done";
  return { result, state, run, stop, show: setResult, reset: () => setResult(undefined) };
};
