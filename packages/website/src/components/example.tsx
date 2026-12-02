import { ArrowsOutSimple, Minus } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn } from "cn";
import { createPartsContext } from "@/lib/utils";
import { compilations } from "virtual:compilations";
import { examples } from "virtual:site-data";
import type { Precompiled } from "@/lib/compilation";
import { getHighlightColors } from "@/lib/highlight-colors";
import { startJsTlaWorker } from "@/lib/js-tla-worker";
import { getLineMarks } from "@/lib/line-marks";
import { getOutputRows, getRunLines } from "@/lib/output-rows";
import type { RunResult } from "@/lib/run-worker";
import type { SearchState } from "@/lib/search";
import type { Source } from "@/lib/site-data";
import { useRun } from "@/hooks/use-run";
import { useSearchPath } from "@/hooks/use-search-path";
import { Maze } from "./maze";
import { useMazeCard } from "./maze-card";
import { MazeReplay } from "./maze-replay";
import { Code } from "./code";
import { Statechart } from "./statechart";
import { Tour, type TourStep } from "./tour";
import { Button } from "@/components/ui/button";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { Verdict } from "./verdict";

const VIEWS = ["typescript", "tla", "statechart"] as const;

type View = (typeof VIEWS)[number];

const TOUR_VIEWS: View[] = ["typescript", "typescript", "tla", "statechart", "statechart"];

const getTourLines = (root: HTMLElement, first: number, last: number) =>
  [...root.querySelectorAll<HTMLElement>("[data-tour-zoom] [data-line]")].filter((line) => {
    const number = Number(line.dataset.line);
    return number >= first && number <= last;
  });

interface ExampleState {
  example: (typeof examples)[number];
  tla: Source | undefined;
  view: View;
  setView: (view: View) => void;
  isRunning: boolean;
  hasRun: boolean;
  isBugFound: boolean;
  findBug: () => void;
  isPreviewHidden: boolean;
  setIsPreviewHidden: (isHidden: boolean) => void;
  result: RunResult | undefined;
  path: SearchState[];
  hoverState: (stateId: string | undefined) => void;
  run: () => void;
  /** Runs the check. The first press plays the tour instead, which runs it on the way. */
  press: () => void;
  tourStep: number | undefined;
  setTourStep: (step: number | undefined) => void;
}

const exampleContext = createPartsContext<ExampleState>("Example.Root");

interface RootProps {
  children: ReactNode;
}

const ExampleRoot = (props: RootProps) => {
  const runner = useRun();
  const example = examples[0];
  const [view, setView] = useState<View>("typescript");
  const [hasRun, setHasRun] = useState(false);
  const [isBugFound, setIsBugFound] = useState(false);
  const [isPreviewHidden, setIsPreviewHidden] = useState(false);
  const [compiled, setCompiled] = useState<Precompiled>();
  const [isRunWaiting, setIsRunWaiting] = useState(false);
  const [tourStep, setTourStep] = useState<number>();
  const [hasToured, setHasToured] = useState(false);
  const [heldHeight, setHeldHeight] = useState<number>();
  const rootRef = useRef<HTMLDivElement>(null);
  const isRunning = runner.isRunning || isRunWaiting;
  const result = isRunning ? undefined : runner.result;
  const [hoveredStateId, setHoveredStateId] = useState<string>();
  const path = useSearchPath(result?.search, hoveredStateId);
  useEffect(() => {
    void compilations[example.fileName]?.().then(setCompiled);
  }, [example]);
  useEffect(() => {
    if (!isRunWaiting || compiled === undefined) return;
    setIsRunWaiting(false);
    runner.run({
      source: compiled.compilation.tla,
      config: compiled.compilation.config,
      modules: compiled.compilation.modules,
      isSearchShown: true,
      typescript: { source: example.typescript.code, fileName: example.fileName },
    });
  }, [isRunWaiting, compiled, example, runner]);
  const run = () => {
    setHasRun(true);
    setView((current) => (current === "statechart" ? current : "tla"));
    setIsPreviewHidden(false);
    setIsRunWaiting(true);
  };
  const showTourStep = (step: number | undefined) => {
    setTourStep(step);
    if (step === undefined) return setIsPreviewHidden(false);
    const nextView = TOUR_VIEWS[step];
    if (nextView === "tla" && runner.result === undefined && !isRunning) run();
    else if (nextView === "statechart" && runner.result === undefined && !isRunning) {
      setView("statechart");
      run();
    } else setView(nextView);
    setIsPreviewHidden(step < TOUR_VIEWS.length - 1);
  };
  const press = () => {
    if (isRunning) return;
    if (hasToured) return run();
    setHasToured(true);
    setHasRun(true);
    setHeldHeight(rootRef.current?.offsetHeight);
    showTourStep(0);
  };
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== "Enter") return;
      event.preventDefault();
      press();
    };
    addEventListener("keydown", handleShortcut);
    return () => removeEventListener("keydown", handleShortcut);
  });
  return (
    <exampleContext.PartsContext
      value={{
        example,
        tla: compiled?.tla,
        view,
        setView: (next) => {
          setView(next);
          if (next === "statechart" && runner.result === undefined && !isRunning) run();
        },
        isRunning,
        hasRun,
        isBugFound,
        findBug: () => setIsBugFound(true),
        isPreviewHidden,
        setIsPreviewHidden,
        result,
        path,
        hoverState: setHoveredStateId,
        run,
        tourStep,
        setTourStep: showTourStep,
        press,
      }}
    >
      <div style={{ minHeight: tourStep === undefined ? undefined : heldHeight }}>
        {tourStep !== undefined && (
          <div
            aria-hidden
            onClick={() => showTourStep(undefined)}
            className="fixed inset-0 z-40 bg-background/90 transition-opacity duration-200 ease-out starting:opacity-0"
          />
        )}
        <div
          ref={rootRef}
          onPointerEnter={(event) => event.pointerType === "mouse" && startJsTlaWorker()}
          onFocus={startJsTlaWorker}
          data-example
          className={cn(
            "flex flex-col gap-3",
            tourStep === undefined
              ? "relative sm:-mx-3"
              : "fixed inset-x-4 top-6 z-50 sm:inset-x-[max(2rem,calc(50vw-34rem))]",
          )}
        >
          {props.children}
        </div>
      </div>
    </exampleContext.PartsContext>
  );
};

const ExampleHint = () => {
  const state = exampleContext.useParts();
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute right-4 bottom-full flex rotate-3 max-sm:hidden items-end gap-1 font-hand text-2xl text-muted-foreground transition-opacity duration-200 ease-out",
        state.hasRun && "opacity-0",
      )}
    >
      <span className="mb-3">Click me!</span>
      <svg
        viewBox="0 0 40 40"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="size-10 -scale-y-100"
      >
        <path d="M3 32 C 16 36, 28 28, 30 6" />
        <path d="M23 13 L30 5 L36 14" />
      </svg>
    </span>
  );
};

const VIEW_ITEM_CLASS_NAME = "h-7 rounded-md px-2 text-xs";

interface SourceProps {
  children?: ReactNode;
}

const ExampleSource = (props: SourceProps) => {
  const state = exampleContext.useParts();
  const example = state.example;
  const tla = state.tla;
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const failingLine = state.result?.notes.find((note) => note.tone === "danger")?.line;
  useEffect(() => {
    const scroller = scrollRef.current;
    const line = scroller?.querySelector<HTMLElement>(`[data-line="${failingLine}"]`);
    if (!scroller || !line || state.view !== "tla") return;
    scroller.scrollTo({ top: line.offsetTop - scroller.clientHeight / 2 });
  }, [failingLine, state.view]);
  const lineMarks = useMemo(() => {
    const code = tla?.code ?? "";
    return getLineMarks(
      code.split("\n"),
      example.sourceMarks.flatMap((mark) => {
        const start = [mark.name, "Init"]
          .map((name) => code.search(new RegExp(`^${name}(?:\\(.*\\))? ==`, "m")))
          .find((found) => found !== -1);
        if (start === undefined) return [];
        const end = code.indexOf("\n", start);
        return { name: mark.name, start, end: end === -1 ? code.length : end };
      }),
    );
  }, [example, tla]);
  const sourceLineMarks = useMemo(
    () => getLineMarks(example.typescript.code.split("\n"), example.sourceMarks),
    [example],
  );
  const colors = useMemo(
    () => getHighlightColors(example.sourceMarks.map((mark) => mark.name)),
    [example],
  );
  const search = state.result?.search;
  const explored = useMemo(
    () =>
      search && {
        ...search,
        listedStates: search.checkedStates,
        edges: search.edges.filter((edge) =>
          search.checkedStates.some(
            (found) => found.id === edge.toId && found.parentId === edge.fromId,
          ),
        ),
      },
    [search],
  );
  const mazeCard = useMazeCard(search);
  const heightClassName =
    state.tourStep === undefined ? "h-80 sm:h-[27.5rem]" : "h-[calc(100dvh-10rem)]";
  const isCompiled = state.view === "tla" && tla !== undefined;
  const result = isCompiled ? state.result : undefined;
  const rows = useMemo(
    () =>
      getOutputRows({
        lines: tla?.lines ?? [],
        lineMarks,
        source: example.typescript.code,
        sourceMarks: example.sourceMarks,
        openFolds,
        pinnedLines: getRunLines(result),
      }),
    [example, tla, lineMarks, openFolds, result],
  );
  return (
    <div className="w-full">
      <Code.Root
        source={isCompiled ? tla : example.typescript}
        rows={isCompiled ? rows : undefined}
        onToggleFold={(name) => setOpenFolds((open) => open.symmetricDifference(new Set([name])))}
        lineMarks={isCompiled ? lineMarks : sourceLineMarks}
        colors={colors}
        activeLine={result?.activeLine}
        notes={result?.notes}
        search={result?.search}
        path={isCompiled ? state.path : undefined}
        onHoverState={state.hoverState}
      >
        <Code.Header>
          <output className="flex min-w-0 flex-1 items-center gap-1.5 max-sm:text-xs">
            <ToggleGroup.Root
              label="View"
              value={state.view}
              isDisabled={state.isRunning}
              onValueChange={(value) =>
                state.setView(VIEWS.find((view) => view === value) ?? "typescript")
              }
              className="mr-1 -ml-1.5 rounded-lg"
            >
              <ToggleGroup.Item value="typescript" className={VIEW_ITEM_CLASS_NAME}>
                TypeScript
              </ToggleGroup.Item>
              <ToggleGroup.Item value="tla" className={VIEW_ITEM_CLASS_NAME}>
                TLA+
              </ToggleGroup.Item>
              <ToggleGroup.Item value="statechart" className={VIEW_ITEM_CLASS_NAME}>
                Statechart
              </ToggleGroup.Item>
            </ToggleGroup.Root>
            {state.result && <Verdict result={state.result} />}
          </output>
          <Code.Run
            isRunning={state.isRunning}
            isDone={state.result !== undefined}
            isSuggested={state.isBugFound && !state.hasRun}
            onRun={state.press}
          />
        </Code.Header>
        {props.children}
        {state.view === "statechart" ? (
          <div className={cn("-mx-4 -mt-2 -mb-4 w-[calc(100%+2rem)]", heightClassName)}>
            {explored ? (
              <Statechart.Root
                search={explored}
                colors={colors}
                onHover={state.hoverState}
                card={mazeCard}
              >
                <Statechart.Canvas />
                <Statechart.Controls />
              </Statechart.Root>
            ) : (
              <Statechart.Skeleton />
            )}
          </div>
        ) : (
          <div
            ref={scrollRef}
            className={cn(
              "-mx-4 -mt-2 -mb-4 w-[calc(100%+2rem)] overflow-x-hidden overflow-y-auto [scrollbar-width:none] mask-[linear-gradient(to_bottom,black_calc(100%-24px),transparent)] px-4 pt-3 pb-6",
              heightClassName,
            )}
          >
            <div
              data-tour-zoom
              className="origin-top-left transition-transform duration-500 ease-[cubic-bezier(0.3,1,0.4,1)] motion-reduce:transition-none"
            >
              <Code.Content />
            </div>
          </div>
        )}
      </Code.Root>
    </div>
  );
};

const ExamplePreview = () => {
  const state = exampleContext.useParts();
  const isHidden = state.isPreviewHidden;
  const search = state.result?.search;
  return (
    <div
      data-tour-preview
      className={cn(
        "z-10 overflow-hidden rounded-xl bg-card shadow-raised transition-[width] duration-[450ms] ease-[cubic-bezier(0.3,1.15,0.5,1)] max-sm:mb-4 max-sm:w-full max-sm:rounded-none max-sm:border-b max-sm:bg-transparent max-sm:pb-4 max-sm:shadow-none motion-reduce:transition-none sm:absolute sm:top-[3.75rem] sm:right-3",
        isHidden ? "sm:w-26" : "sm:w-52",
      )}
    >
      <Button
        aria-expanded={!isHidden}
        onClick={() => state.setIsPreviewHidden(!isHidden)}
        className={cn(
          "h-8 w-full justify-between gap-3 rounded-none border-transparent bg-transparent px-2.5 text-xs not-disabled:active:scale-none max-sm:hidden",
          isHidden && "sm:static sm:after:absolute sm:after:inset-0 sm:after:z-10 sm:after:block",
        )}
      >
        Preview
        {isHidden ? <ArrowsOutSimple /> : <Minus />}
      </Button>
      <div
        className={cn(
          "grid transition-[grid-template-rows,visibility] duration-[450ms] ease-[cubic-bezier(0.3,1.15,0.5,1),linear] motion-reduce:transition-none",
          isHidden ? "sm:invisible sm:grid-rows-[5.95rem_0fr]" : "grid-rows-[5.95rem_1fr]",
        )}
      >
        <div className="row-span-2 min-h-0 overflow-hidden">
          <div
            className={cn(
              "origin-top-left transition-transform duration-[450ms] ease-[cubic-bezier(0.3,1.15,0.5,1)] motion-reduce:transition-none sm:w-52 sm:p-2 sm:pt-0",
              isHidden && "sm:scale-50",
            )}
          >
            {search ? <MazeReplay search={search} /> : <Maze onBugFound={state.findBug} />}
          </div>
        </div>
      </div>
    </div>
  );
};

const ExampleTour = () => {
  const state = exampleContext.useParts();
  const code = state.example.typescript.code;
  const tla = state.tla?.code;
  const steps = useMemo((): TourStep[] => {
    const lines = code.split("\n");
    const moveLine = lines.findIndex((line) => line.startsWith("export const move")) + 1;
    const moveEnd = lines.findIndex((line, index) => index >= moveLine && line === "};") + 1;
    const ruleLine = lines.findIndex((line) => line.startsWith("export const heartIsSafe")) + 1;
    const stepLine =
      (tla ?? "").split("\n").findIndex((line) => /^move(\(.*\))? ==/.test(line)) + 1;
    return [
      {
        note: "every exported function is a move the checker can make",
        voice: `${import.meta.env.BASE_URL}tour-1.mp3`,
        place: "beside",
        isZoomed: true,
        getTargets: (root) => getTourLines(root, moveLine, moveEnd),
      },
      {
        note: "and this is the rule. it has to stay true, always",
        voice: `${import.meta.env.BASE_URL}tour-2.mp3`,
        place: "beside",
        isZoomed: true,
        getTargets: (root) => getTourLines(root, ruleLine, ruleLine),
      },
      {
        note: "Run turns your code into TLA+, a language built for checking",
        voice: `${import.meta.env.BASE_URL}tour-3.mp3`,
        place: "beside",
        isZoomed: true,
        getTargets: (root) => getTourLines(root, stepLine, stepLine),
      },
      {
        note: "then it tries every move from every state it can reach",
        voice: `${import.meta.env.BASE_URL}tour-4.mp3`,
        place: "inside",
        isZoomed: false,
        getTargets: (root) => [...root.querySelectorAll('[role="application"]')],
      },
      {
        note: "and replays the one that breaks your rule",
        voice: `${import.meta.env.BASE_URL}tour-5.mp3`,
        place: "before",
        isZoomed: false,
        getTargets: (root) => [...root.querySelectorAll("[data-tour-preview]")],
      },
    ];
  }, [code, tla]);
  const watch = useMemo(
    () => [state.view, state.result, tla, state.isPreviewHidden],
    [state.view, state.result, tla, state.isPreviewHidden],
  );
  if (state.tourStep === undefined) return null;
  return (
    <Tour
      steps={steps}
      step={state.tourStep}
      watch={watch}
      onStepChange={state.setTourStep}
      onClose={() => state.setTourStep(undefined)}
    />
  );
};

export const Example = {
  Root: ExampleRoot,
  Tour: ExampleTour,
  Hint: ExampleHint,
  Source: ExampleSource,
  Preview: ExamplePreview,
};
