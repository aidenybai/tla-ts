import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import outlines from "virtual:outlines";
import { createPartsContext } from "@/lib/utils";
import { BUILT_OUTPUT_LINES } from "@/lib/compilation";
import { getHighlightColors } from "@/lib/highlight-colors";
import { getLineMarks } from "@/lib/line-marks";
import { getOutputRows, getRunLines, type OutputRow } from "@/lib/output-rows";
import type { Mark } from "@/lib/site-data";
import { useCompile } from "@/hooks/use-compile";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { useMediaQuery } from "@/hooks/use-media-query";
import { usePlaygroundFile } from "@/hooks/use-playground-file";
import { usePlaygroundView } from "@/lib/playground-view";
import { useRun } from "@/hooks/use-run";
import { clearCrashNotes, jsTlaWorkerContext, takeCrashNote } from "@/lib/js-tla-worker";
import { getErrorResult } from "@/lib/run-error";
import type { RunProgress, RunResult } from "@/lib/run-check";

const NO_MARKS: Mark[] = [];
const STOPPED_RESULT: RunResult = {
  status: "unchecked",
  title: "Stopped",
  detail: "The check was stopped before it finished, so nothing was found either way.",
  activeLine: undefined,
  notes: [],
};
const INTENT_EVENTS = ["pointermove", "pointerdown", "keydown", "focusin"];

export const usePlaygroundState = () => {
  const worker = jsTlaWorkerContext.useParts();
  const runner = useRun();
  const [progress, setProgress] = useState<RunProgress>();
  const discardRun = () => {
    runner.stop();
    runner.reset();
  };
  const file = usePlaygroundFile(discardRun);
  const compiler = useCompile(file.source, file.fileName);

  useEffect(() => worker.listenToProgress(setProgress), [worker]);
  const startCompiler = useEffectEvent(compiler.start);
  useEffect(() => {
    const controller = new AbortController();
    const start = () => {
      controller.abort();
      worker.start();
      startCompiler();
    };
    for (const type of INTENT_EVENTS) {
      addEventListener(type, start, { passive: true, signal: controller.signal });
    }
    return () => controller.abort();
  }, [worker]);
  useEffect(() => {
    addEventListener("pagehide", clearCrashNotes);
    const crash = takeCrashNote();
    if (crash !== undefined) {
      usePlaygroundView.getState().setIsResultShown(true);
      runner.show(getErrorResult(crash));
    }
    return () => removeEventListener("pagehide", clearCrashNotes);
  }, []);
  const isWide = useMediaQuery("(min-width: 48rem)");
  const workspaceRef = useRef<HTMLElement>(null);
  const runButtonRef = useRef<HTMLButtonElement>(null);
  const isHydrated = useIsHydrated();

  const compilation = compiler.compilation;
  const isMapped = !compiler.isCompiling && compiler.error === undefined;
  const sourceMarks = (isMapped && compilation?.sourceMarks) || NO_MARKS;
  const outputMarks = (isMapped && compilation?.outputMarks) || NO_MARKS;
  const isSkeleton = compiler.tla === undefined && compiler.error === undefined;
  const outlineText = outlines[file.fileName];
  const outline = useMemo(
    () =>
      outlineText === undefined
        ? file.source.split("\n").map((content, index): OutputRow => ({
            kind: "line",
            number: index + 1,
            tokens: [{ content, style: {} }],
          }))
        : outlineText.split("\n").map((row): OutputRow => {
            const [head, ...cells] = row.split("\t");
            if (head === "") return { kind: "comment", text: cells.join("") };
            if (head === "+")
              return { kind: "fold", name: "", lineCount: Number(cells[0]), isOpen: false };
            return {
              kind: "line",
              number: Number(head),
              tokens: cells.map((content) => ({ content, style: {} })),
            };
          }),
    [outlineText, file.source],
  );
  const tlaLines = useMemo(() => (compilation?.tla ?? "").split("\n"), [compilation]);
  const outputLineMarks = useMemo(
    () => getLineMarks(tlaLines, outputMarks),
    [tlaLines, outputMarks],
  );
  const foldLineMarks = useMemo(
    () => getLineMarks(tlaLines, compilation?.outputMarks ?? NO_MARKS),
    [tlaLines, compilation],
  );
  const colors = useMemo(
    () => getHighlightColors(outputMarks.map((mark) => mark.name)),
    [outputMarks],
  );

  const result = compiler.isCompiling || compiler.error ? undefined : runner.result;
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(new Set());
  const pinnedLines = useMemo(() => getRunLines(result), [result]);
  const tla = compiler.tla;
  const outputRows = useMemo(
    () =>
      tla === undefined || compilation === undefined
        ? isSkeleton
          ? outline
          : []
        : getOutputRows({
            lines: tla.lines,
            lineMarks: foldLineMarks,
            source: compilation.source,
            sourceMarks: compilation.sourceMarks,
            openFolds,
            pinnedLines,
          }),
    [tla, compilation, isSkeleton, outline, foldLineMarks, openFolds, pinnedLines],
  );
  const isRunning = runner.state === "running";
  const isRunnable =
    !isRunning && compilation !== undefined && !compiler.isCompiling && !compiler.error;
  const run = () => {
    if (!isRunnable) return;
    usePlaygroundView.getState().setIsResultShown(true);
    setProgress(undefined);
    runner.run({ typescript: { source: file.source, fileName: file.fileName } }, compiler.loadRun);
  };
  const stop = () => {
    runner.stop();
    runner.show(STOPPED_RESULT);
  };
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || (event.key !== "Enter" && event.key !== "b")) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="menu"], [role="listbox"]')
      )
        return;
      event.preventDefault();
      if (event.key === "Enter") run();
      else usePlaygroundView.setState((view) => ({ isResultShown: !view.isResultShown }));
    };
    addEventListener("keydown", handleShortcut);
    return () => removeEventListener("keydown", handleShortcut);
  });

  return {
    fileName: file.fileName,
    source: file.source,
    sourceTokens: compiler.tokens,
    sourceMarks,
    setSource: (source: string) => {
      discardRun();
      file.edit(source);
    },
    selectExample: (fileName: string) => {
      discardRun();
      file.select(fileName);
    },
    isSkeleton,
    outputRows: outputRows.slice(0, isHydrated ? undefined : BUILT_OUTPUT_LINES),
    toggleFold: (name: string) => setOpenFolds((open) => open.symmetricDifference(new Set([name]))),
    outputLineMarks,
    isOutputStale: compiler.tla !== undefined && (compiler.isCompiling || Boolean(compiler.error)),
    error: compiler.error,
    retryCompile: compiler.retry,
    colors,
    isWide,
    isRunning,
    progress,
    stop,
    result,
    origin: runner.origin,
    canRun: isRunnable,
    run,
    workspaceRef,
    runButtonRef,
  };
};

export const playgroundContext =
  createPartsContext<ReturnType<typeof usePlaygroundState>>("Playground.Root");

export const usePlayground = playgroundContext.useParts;

export const useIsResultOpen = () => {
  const playground = usePlayground();
  const isResultShown = usePlaygroundView((view) => view.isResultShown);
  return isResultShown && (playground.isRunning || playground.result !== undefined);
};
