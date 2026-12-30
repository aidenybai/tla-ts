import { useEffect, useState } from "react";
import type { Precompiled } from "@/lib/compilation";
import { clearCrashNote, jsTlaWorkerContext, type ResultOrigin } from "@/lib/js-tla-worker";
import type { RunRequest, RunResult } from "@/lib/run-check";

export type RunState = "idle" | "running" | "done";

interface ShownResult {
  result: RunResult;
  origin: ResultOrigin;
}

export const useRun = () => {
  const worker = jsTlaWorkerContext.useParts();
  const [shown, setShown] = useState<ShownResult>();
  const [isRunning, setIsRunning] = useState(false);

  useEffect(() => {
    if (shown !== undefined) clearCrashNote("run");
  }, [shown]);

  const run = (request: RunRequest, loadRun?: Precompiled["loadRun"]) => {
    if (shown?.origin === "recorded" && worker.isChecking()) return;
    worker.run(
      request,
      (result, origin) => {
        setShown({ result, origin });
        setIsRunning(false);
      },
      loadRun,
      () => setIsRunning(false),
    );
    setIsRunning(true);
  };

  const state: RunState = isRunning ? "running" : shown === undefined ? "idle" : "done";
  return {
    result: shown?.result,
    origin: shown?.origin,
    state,
    run,
    stop: worker.stopRun,
    show: (result: RunResult) => setShown({ result, origin: "checked" }),
    reset: () => setShown(undefined),
  };
};
