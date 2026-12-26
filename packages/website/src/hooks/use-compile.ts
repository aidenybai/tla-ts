import { useDeferredValue, useEffect, useMemo, useState } from "react";
import initial from "virtual:initial-compilation";
import { compilations } from "virtual:compilations";
import {
  type CompiledResponse,
  type CompileRequest,
  type CompileResponse,
  clearCrashNote,
  jsTlaWorkerContext,
} from "@/lib/js-tla-worker";
import { getSourceLanguage } from "@/lib/compilation";
import type { getHighlightedLines } from "@/lib/highlighter";
import type { Token } from "@/lib/site-data";

interface CompileState {
  response: CompileResponse | undefined;
  compiled: CompiledResponse | undefined;
}

const NO_STYLE = {};

export const useCompile = (source: string, fileName: string) => {
  const worker = jsTlaWorkerContext.useParts();
  const [state, setState] = useState<CompileState>({ response: undefined, compiled: undefined });
  const [precompiled, setPrecompiled] = useState(() => new Map([[initial.fileName, initial]]));
  const [isStarted, setIsStarted] = useState(false);
  const [highlight, setHighlight] = useState<typeof getHighlightedLines>();
  const built = precompiled.get(fileName);
  const isEdited =
    compilations[fileName] === undefined || (built !== undefined && built.source !== source);

  useEffect(() => {
    if (!isStarted) return;
    const receive = (response: CompileResponse) =>
      setState((previous) => ({
        response,
        compiled: response.kind === "compiled" ? response : previous.compiled,
      }));
    void import("@/lib/highlighter").then((loaded) =>
      setHighlight(() => loaded.getHighlightedLines),
    );
    return worker.listenToCompiles(receive);
  }, [isStarted, worker]);

  useEffect(() => {
    if (state.response !== undefined) clearCrashNote("compile");
  }, [state.response]);

  const isBuilt = built?.source === source;
  const loadRun = isBuilt ? built.loadRun : undefined;
  useEffect(() => {
    if (isStarted) void loadRun?.().catch(() => {});
  }, [isStarted, loadRun]);

  useEffect(() => {
    if (isStarted && !isBuilt) worker.compile({ source, fileName } satisfies CompileRequest);
  }, [source, fileName, isStarted, isBuilt, worker]);

  useEffect(() => {
    if (isEdited) setIsStarted(true);
  }, [isEdited]);

  useEffect(() => {
    void compilations[fileName]?.().then((loaded) =>
      setPrecompiled((previous) => new Map(previous).set(loaded.fileName, loaded)),
    );
  }, [fileName]);

  const compiled = !isBuilt && state.compiled?.fileName === fileName ? state.compiled : undefined;
  const highlightedSource = useDeferredValue(source);
  const highlighted = useMemo(
    () => highlight?.(highlightedSource, getSourceLanguage(fileName)),
    [highlight, highlightedSource, fileName],
  );
  const tokens = useMemo(() => {
    if (isBuilt && built !== undefined) return built.typescript;
    if (highlighted !== undefined && highlightedSource === source) return highlighted;
    const highlightedLines = new Map<string, Token[]>();
    for (const line of highlighted ?? []) {
      highlightedLines.set(line.map((token) => token.content).join(""), line);
    }
    return source
      .split("\n")
      .map((content) => highlightedLines.get(content) ?? [{ content, style: NO_STYLE }]);
  }, [isBuilt, built, highlighted, highlightedSource, source]);
  const response = !isBuilt && state.response?.source === source ? state.response : undefined;
  return {
    tokens,
    compilation: compiled?.compilation ?? built?.compilation,
    tlaTokens: compiled?.tlaTokens ?? built?.tlaTokens,
    loadRun,
    error: response === undefined || response.kind === "compiled" ? undefined : response.error,
    retry:
      response?.kind === "unloaded"
        ? () => {
            setState((previous) => ({ response: undefined, compiled: previous.compiled }));
            worker.compile({ source, fileName } satisfies CompileRequest);
          }
        : undefined,
    isCompiling: !isBuilt && state.response?.source !== source,
    start: () => setIsStarted(true),
  };
};
