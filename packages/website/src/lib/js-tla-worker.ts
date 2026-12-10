import type { Compilation } from "./compilation";
import { getErrorResult } from "./run-error";
import type { RunRequest, RunResult } from "./run-worker";
import { createPartsContext } from "./utils";

export interface CompileRequest {
  source: string;
  fileName: string;
}

export interface CompiledResponse extends CompileRequest {
  kind: "compiled";
  compilation: Compilation;
}

interface FailedCompile extends CompileRequest {
  kind: "failed";
  error: string;
}

export type CompileResponse = CompiledResponse | FailedCompile;

export type JsTlaRequest = RunRequest | { compile: CompileRequest };

export type JsTlaResponse = RunResult | { compiled: CompileResponse } | { failed: string };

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
  return `The tab crashed as tla-ts ${found.phase === "run" ? "checked" : "compiled"} ${note.fileName}, of ${note.characters.toLocaleString()} characters, most likely out of memory`;
};

export const createJsTlaWorker = () => {
  let worker: Worker | undefined;
  const compileListeners = new Set<(response: CompileResponse) => void>();
  let runListener: ((result: RunResult) => void) | undefined;
  let lastCompile: CompileRequest | undefined;

  const fail = (message: string) => {
    for (const listener of compileListeners)
      listener({
        source: lastCompile?.source ?? "",
        fileName: lastCompile?.fileName ?? "",
        kind: "failed",
        error: message,
      });
    const listener = runListener;
    runListener = undefined;
    listener?.(getErrorResult(message));
  };

  const getWorker = () => {
    if (worker !== undefined) return worker;
    const started = new Worker(new URL("./run-worker.ts", import.meta.url), { type: "module" });
    started.onmessage = (event: MessageEvent<JsTlaResponse>) => {
      if ("failed" in event.data) {
        fail(event.data.failed);
        return;
      }
      if ("compiled" in event.data) {
        const compiled = event.data.compiled;
        for (const listener of compileListeners) listener(compiled);
        return;
      }
      const listener = runListener;
      runListener = undefined;
      listener?.(event.data);
    };
    started.onerror = (event) => fail(event.message);
    worker = started;
    return started;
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
      getWorker().postMessage({ compile: request } satisfies JsTlaRequest);
    },
    run: (request: RunRequest, onResult: (result: RunResult) => void) => {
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
