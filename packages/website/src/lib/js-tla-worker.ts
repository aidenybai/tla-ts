import type { Compilation } from "./compilation";
import { getErrorResult, UNFINISHED_TITLE } from "./run-error";
import type { RunProgress, RunRequest, RunResult } from "./run-worker";
import type { Source } from "./site-data";
import { createPartsContext } from "./utils";

export interface CompileRequest {
  source: string;
  fileName: string;
}

export interface CompiledResponse extends CompileRequest {
  kind: "compiled";
  compilation: Compilation;
  tla: Source;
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
  | { progress: RunProgress }
  | { failed: string }
  | { unloaded: string };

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
  const compileListeners = new Set<(response: CompileResponse) => void>();
  const progressListeners = new Set<(progress: RunProgress) => void>();
  let runListener: ((result: RunResult) => void) | undefined;
  let lastCompile: CompileRequest | undefined;
  let sentCompile: CompileRequest | undefined;

  const fail = (kind: FailedCompile["kind"], message: string) => {
    if (lastCompile !== undefined) {
      for (const listener of compileListeners) listener({ ...lastCompile, kind, error: message });
    }
    const listener = runListener;
    runListener = undefined;
    listener?.(
      kind === "unloaded" ? getErrorResult(message) : getErrorResult(UNFINISHED_TITLE, message),
    );
  };

  const getWorker = () => {
    if (worker !== undefined) return worker;
    sentCompile = undefined;
    const started = new Worker(new URL("./run-worker.ts", import.meta.url), { type: "module" });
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
      const listener = runListener;
      runListener = undefined;
      listener?.(event.data);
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
    run: (request: RunRequest, onResult: (result: RunResult) => void) => {
      sendReplacement();
      runListener = onResult;
      leaveCrashNote("run", {
        fileName: request.typescript.fileName,
        characters: request.typescript.source.length,
      });
      getWorker().postMessage(request satisfies JsTlaRequest);
    },
    stopRun: () => {
      if (runListener === undefined) return;
      runListener = undefined;
      clearCrashNote("run");
      worker?.terminate();
      worker = undefined;
    },
  };
};

export const jsTlaWorkerContext =
  createPartsContext<ReturnType<typeof createJsTlaWorker>>("JsTlaWorkerContext");
