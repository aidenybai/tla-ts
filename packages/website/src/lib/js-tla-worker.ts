import type { Compilation, Precompiled } from "./compilation";
import { getErrorResult, UNFINISHED_TITLE } from "./run-error";
import type { RunProgress, RunRequest, RunResult } from "./run-check";
import type { Token } from "./site-data";
import { createPartsContext } from "./utils";

export interface CompileRequest {
  source: string;
  fileName: string;
}

export interface CompiledResponse extends CompileRequest {
  kind: "compiled";
  compilation: Compilation;
  tlaTokens: Record<number, Token[]>;
}

interface FailedCompile extends CompileRequest {
  kind: "failed" | "unloaded";
  error: string;
}

export type CompileResponse = CompiledResponse | FailedCompile;

export type JsTlaRequest = RunRequest | { compile: CompileRequest };

export type JsTlaResponse =
  | RunResult
  | { compiled: CompileResponse }
  | { isLoaded: true }
  | { progress: RunProgress }
  | { failed: string }
  | { unloaded: string };

export type ResultOrigin = "checked" | "recorded" | "confirmed";

type ResultListener = (result: RunResult, origin: ResultOrigin) => void;

interface CurrentCheck {
  onResult: ResultListener;
  recorded: RunResult | undefined;
}

const UNLOADED_MESSAGE = "The checker didn’t load. Check your connection, then try again.";

type CrashPhase = "compile" | "run";

interface CrashNote {
  fileName: string;
  characters: number;
}

const getCrashKey = (phase: CrashPhase) => `tla-ts:${phase}`;

const leaveCrashNote = (phase: CrashPhase, note: CrashNote) =>
  sessionStorage.setItem(getCrashKey(phase), JSON.stringify(note));

const CRASH_PHASES: CrashPhase[] = ["run", "compile"];

export const clearCrashNote = (phase: CrashPhase) => sessionStorage.removeItem(getCrashKey(phase));

export const clearCrashNotes = () => {
  for (const item of CRASH_PHASES) clearCrashNote(item);
};

export const takeCrashNote = () => {
  const found = CRASH_PHASES.map((phase) => ({
    phase,
    text: sessionStorage.getItem(getCrashKey(phase)),
  })).find((entry) => entry.text !== null);
  clearCrashNotes();
  if (found === undefined || found.text === null) return undefined;
  const note: CrashNote = JSON.parse(found.text);
  return `The tab crashed while ${found.phase === "run" ? "checking" : "compiling"} ${note.fileName}, of ${note.characters.toLocaleString("en-US")} characters, most likely out of memory`;
};

export const createJsTlaWorker = () => {
  let worker: Worker | undefined;
  let loading: Promise<void> | undefined;
  const compileListeners = new Set<(response: CompileResponse) => void>();
  const progressListeners = new Set<(progress: RunProgress) => void>();
  let currentCheck: CurrentCheck | undefined;
  let handleStop: (() => void) | undefined;
  let recordedLoad: AbortController | undefined;
  let lastCompile: CompileRequest | undefined;
  let sentCompile: CompileRequest | undefined;

  const fail = (kind: FailedCompile["kind"], message: string) => {
    if (lastCompile !== undefined) {
      for (const listener of compileListeners) listener({ ...lastCompile, kind, error: message });
    }
    const stopped = currentCheck;
    currentCheck = undefined;
    if (stopped === undefined || stopped.recorded !== undefined) return;
    stopped.onResult(
      kind === "unloaded" ? getErrorResult(message) : getErrorResult(UNFINISHED_TITLE, message),
      "checked",
    );
  };

  const getWorker = () => {
    if (worker !== undefined) return worker;
    sentCompile = undefined;
    const started = new Worker(new URL("./run-worker.ts", import.meta.url), { type: "module" });
    const loaded = Promise.withResolvers<void>();
    loading = loaded.promise;
    const unload = (message: string) => {
      started.terminate();
      if (worker === started) worker = undefined;
      fail("unloaded", message);
    };
    started.onmessage = (event: MessageEvent<JsTlaResponse>) => {
      if ("unloaded" in event.data) {
        unload(event.data.unloaded);
        return;
      }
      if ("failed" in event.data) {
        fail("failed", event.data.failed);
        sendReplacement();
        return;
      }
      if ("isLoaded" in event.data) {
        loaded.resolve();
        return;
      }
      if ("compiled" in event.data) {
        const compiled = event.data.compiled;
        for (const listener of compileListeners) listener(compiled);
        sendReplacement();
        return;
      }
      if ("progress" in event.data) {
        for (const listener of progressListeners) listener(event.data.progress);
        return;
      }
      const finished = currentCheck;
      currentCheck = undefined;
      if (finished === undefined) return;
      if (finished.recorded !== undefined && event.data.title === UNFINISHED_TITLE) return;
      const isConfirmed = JSON.stringify(finished.recorded) === JSON.stringify(event.data);
      finished.onResult(
        (isConfirmed && finished.recorded) || event.data,
        isConfirmed ? "confirmed" : "checked",
      );
    };
    started.onerror = (event) =>
      unload(event.message ? `The checker failed: ${event.message}` : UNLOADED_MESSAGE);
    worker = started;
    return started;
  };

  const sendCompile = () => {
    const current = getWorker();
    if (lastCompile === undefined || sentCompile !== undefined) return;
    sentCompile = lastCompile;
    current.postMessage({ compile: lastCompile } satisfies JsTlaRequest);
  };

  const sendReplacement = () => {
    const isReplaced = sentCompile !== undefined && sentCompile !== lastCompile;
    sentCompile = undefined;
    if (isReplaced) sendCompile();
  };

  const stopRun = () => {
    recordedLoad?.abort();
    handleStop?.();
    handleStop = undefined;
    if (currentCheck === undefined) return;
    currentCheck = undefined;
    clearCrashNote("run");
    worker?.terminate();
    worker = undefined;
  };

  return {
    start: () => {
      getWorker();
    },
    listenToCompiles: (listener: (response: CompileResponse) => void) => {
      compileListeners.add(listener);
      return () => {
        compileListeners.delete(listener);
      };
    },
    compile: (request: CompileRequest) => {
      lastCompile = request;
      leaveCrashNote("compile", {
        fileName: request.fileName,
        characters: request.source.length,
      });
      sendCompile();
    },
    listenToProgress: (listener: (progress: RunProgress) => void) => {
      progressListeners.add(listener);
      return () => {
        progressListeners.delete(listener);
      };
    },
    run: (
      request: RunRequest,
      onResult: ResultListener,
      loadRun: Precompiled["loadRun"],
      onStop: () => void,
    ) => {
      stopRun();
      handleStop = onStop;
      const stop = () => {
        if (handleStop !== onStop) return;
        handleStop = undefined;
        stopRun();
      };
      const check = (recorded?: RunResult) => {
        sendReplacement();
        currentCheck = { onResult, recorded };
        leaveCrashNote("run", {
          fileName: request.typescript.fileName,
          characters: request.typescript.source.length,
        });
        getWorker().postMessage(request satisfies JsTlaRequest);
      };
      if (loadRun === undefined) {
        check();
        return stop;
      }
      const load = new AbortController();
      recordedLoad = load;
      loadRun().then(
        async (recorded) => {
          if (load.signal.aborted) return;
          onResult(recorded, "recorded");
          getWorker();
          await loading;
          if (!load.signal.aborted) check(recorded);
        },
        () => {
          if (!load.signal.aborted) check();
        },
      );
      return stop;
    },
    isChecking: () => currentCheck !== undefined,
    stopRun,
  };
};

export const jsTlaWorkerContext =
  createPartsContext<ReturnType<typeof createJsTlaWorker>>("JsTlaWorkerContext");
