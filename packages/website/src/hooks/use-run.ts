import { useEffect, useState } from "react";
import { clearCrashNote, jsTlaWorkerContext } from "@/lib/js-tla-worker";
import type { RunRequest, RunResult } from "@/lib/run-worker";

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

  const run = (request: RunRequest) => {
    worker.stopRun();
    setIsRunning(true);
    worker.run(request, (nextResult) => {
      setResult(nextResult);
      setIsRunning(false);
    });
  };

  return { result, isRunning, run, stop, show: setResult, reset: () => setResult(undefined) };
};
