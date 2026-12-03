import { ArrowsOutSimple, Minus } from "@phosphor-icons/react";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "cn";
import { createPartsContext } from "@/lib/utils";
import { compilations } from "virtual:compilations";
import { examples } from "virtual:site-data";
import type { Precompiled } from "@/lib/compilation";
import { getHighlightColors } from "@/lib/highlight-colors";
import { jsTlaWorkerContext } from "@/lib/js-tla-worker";
import { getLineMarks } from "@/lib/line-marks";
import { getOutputRows, getRunLines } from "@/lib/output-rows";
import type { RunResult } from "@/lib/run-worker";
import type { SearchState } from "@/lib/search";
import type { Search } from "@/lib/search";
import type { Source } from "@/lib/site-data";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useRun } from "@/hooks/use-run";
import { useSearchPath } from "@/hooks/use-search-path";
import { placeStart, useStartScrub } from "@/hooks/use-start-scrub";
import { AgentSession } from "./agent-session";
import { Maze } from "./maze";
import { useMazeCard } from "./maze-card";
import { MAZE_HEART, MAZE_MAP, type Square } from "./maze-scene";
import { Code } from "./code";
import { Statechart } from "./statechart";
import { Tour, type TourStep } from "./tour";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { Verdict } from "./verdict";

const VIEWS = ["typescript", "tla", "statechart"] as const;

type View = (typeof VIEWS)[number];

const FLIGHT_MS = 520;
const MAZE_START: Square = { x: 0, y: 6 };
const TOUR_VIEWS: View[] = [
  "typescript",
  "typescript",
  "typescript",
  "typescript",
  "tla",
  "statechart",
  "statechart",
  "statechart",
  "statechart",
];
const TOUR_PREVIEW_STEPS = new Set([0, 1, 2, 3, 4, 6, 7, 8]);
const TEST_STEP = 1;
const TEST_KEYS = 3;
const ARROW_KEYS = [
  { key: "ArrowUp", move: [0, -1] },
  { key: "ArrowLeft", move: [-1, 0] },
  { key: "ArrowDown", move: [0, 1] },
  { key: "ArrowRight", move: [1, 0] },
];

const getHeartKeys = (start: Square) => {
  const keysTo = new Map<string, string[]>([[`${start.x} ${start.y}`, []]]);
  const waiting = [start];
  for (const from of waiting) {
    const keys = keysTo.get(`${from.x} ${from.y}`) ?? [];
    if (from.x === MAZE_HEART.x && from.y === MAZE_HEART.y) return keys;
    for (const arrow of ARROW_KEYS) {
      const next = { x: from.x + arrow.move[0], y: from.y + arrow.move[1] };
      const square = MAZE_MAP[next.y]?.[next.x];
      if (square === undefined || square === "#" || keysTo.has(`${next.x} ${next.y}`)) continue;
      keysTo.set(`${next.x} ${next.y}`, [...keys, arrow.key]);
      waiting.push(next);
    }
  }
  return [];
};
const addTest = (source: Source, test: Source, keys: string[]): Source => {
  const texts = test.code.split("\n");
  const lines = [...test.lines];
  for (const [index, key] of keys.entries()) {
    const move = key.replace("Arrow", "").toLowerCase();
    texts[index + 1] = texts[index + 1].replace("up", move);
    lines[index + 1] = lines[index + 1].map((token) => ({
      ...token,
      content: token.content.replace("up", move),
    }));
  }
  return {
    code: `${source.code}\n\n${texts.join("\n")}`,
    lines: [...source.lines, [], ...lines],
  };
};
const KEY_MS = 420;
const FIRST_RESULT_STEP = 4;
const BUG_STEP = 6;
const GROW_MS = 115;

const getMoveLines = (code: string) => {
  const lines = code.split("\n");
  const first = lines.findIndex((line) => line.startsWith("export const move")) + 1;
  const isAfter = (index: number) => index >= first;
  return {
    first,
    blocked: lines.findIndex((line, index) => isAfter(index) && line.endsWith("return;")) + 1,
    last: lines.findIndex((line, index) => isAfter(index) && line === "};") + 1,
  };
};

interface Call {
  player: Square;
  isMoved: boolean;
}

const getTourLines = (root: HTMLElement, first: number, last: number) =>
  [...root.querySelectorAll<HTMLElement>("[data-tour-zoom] [data-line]")].filter((line) => {
    const number = Number(line.dataset.line);
    return number >= first && number <= last;
  });

interface ExampleState {
  example: (typeof examples)[number];
  start: Square;
  setStart: (start: Square) => void;
  /** The reader's last move, until the start changes. */
  call: Call | undefined;
  setCall: (call: Call) => void;
  tla: Source | undefined;
  view: View;
  setView: (view: View) => void;
  isRunning: boolean;
  /** The check's own state, which the tour holds back from the result until its TLA+ step. */
  runState: "idle" | "running" | "done";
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
  isFull: boolean;
  setTourStep: (step: number | undefined) => void;
  voiceRef: RefObject<HTMLAudioElement | null>;
  isTourPaused: boolean;
  setIsTourPaused: (isPaused: boolean) => void;
  isBugHeld: boolean;
}

const exampleContext = createPartsContext<ExampleState>("Example.Root");

interface RootProps {
  children: ReactNode;
}

const ExampleRoot = (props: RootProps) => {
  const worker = jsTlaWorkerContext.useParts();
  const runner = useRun();
  const [start, setStart] = useState<Square>(MAZE_START);
  const example = useMemo(
    () => ({ ...examples[0], typescript: placeStart(examples[0].typescript, start) }),
    [start],
  );
  const [call, setCall] = useState<Call>();
  const [view, setView] = useState<View>("typescript");
  const [hasRun, setHasRun] = useState(false);
  const [isBugFound, setIsBugFound] = useState(false);
  const [isPreviewHidden, setIsPreviewHidden] = useState(false);
  const [compiled, setCompiled] = useState<Precompiled>();
  const [isRunWaiting, setIsRunWaiting] = useState(false);
  const [tourStep, setTourStep] = useState<number>();
  const [hasToured, setHasToured] = useState(false);
  const [isTourPaused, setIsTourPaused] = useState(false);
  const [heldHeight, setHeldHeight] = useState<number>();
  const rootRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<HTMLAudioElement>(null);
  const [isFull, setIsFull] = useState(false);
  const fromRectRef = useRef<DOMRect>(undefined);
  const flightRef = useRef<Animation>(undefined);
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const isBusy = runner.isRunning || isRunWaiting;
  const isResultHeld = isFull && (tourStep ?? 0) < FIRST_RESULT_STEP;
  const isRunning = isBusy && !isResultHeld;
  const result = isBusy || isResultHeld ? undefined : runner.result;
  const [hoveredStateId, setHoveredStateId] = useState<string>();
  const path = useSearchPath(result?.search, hoveredStateId);
  useEffect(() => {
    void compilations[example.fileName]?.().then(setCompiled);
  }, [example.fileName]);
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
  const setFull = (isNextFull: boolean) => {
    fromRectRef.current = rootRef.current?.getBoundingClientRect();
    if (isNextFull) setHeldHeight(rootRef.current?.offsetHeight);
    setIsFull(isNextFull);
  };
  const showTourStep = (step: number | undefined) => {
    setTourStep(step);
    if (step === undefined) {
      voiceRef.current?.pause();
      setIsTourPaused(false);
      setFull(false);
      return setIsPreviewHidden(false);
    }
    const nextView = TOUR_VIEWS[step];
    if (nextView === "tla" && runner.result === undefined && !isBusy) run();
    else if (nextView === "statechart" && runner.result === undefined && !isBusy) {
      setView("statechart");
      run();
    } else setView(nextView);
    setIsPreviewHidden(!TOUR_PREVIEW_STEPS.has(step));
  };
  const press = () => {
    if (isRunning) return;
    if (hasToured) return run();
    setHasToured(true);
    setHasRun(true);
    setView("typescript");
    setIsPreviewHidden(false);
    setStart({ ...start });
    setCall(undefined);
    setIsRunWaiting(true);
    setFull(true);
    void voiceRef.current?.play().catch(() => undefined);
  };
  const handleFull = useEffectEvent(() => {
    const root = rootRef.current;
    const from = fromRectRef.current;
    if (!root || !from) return;
    fromRectRef.current = undefined;
    flightRef.current?.cancel();
    if (isReduced) {
      if (isFull) showTourStep(0);
      return;
    }
    const target = root.getBoundingClientRect();
    const flight = root.animate(
      [
        {
          zIndex: 50,
          transformOrigin: "top left",
          transform: `translate(${from.left - target.left}px, ${from.top - target.top}px) scale(${from.width / target.width}, ${from.height / target.height})`,
        },
        {
          zIndex: 50,
          transformOrigin: "top left",
          transform: "none",
        },
      ],
      { duration: FLIGHT_MS, easing: "cubic-bezier(0.3, 1, 0.4, 1)" },
    );
    flightRef.current = flight;
    flight.onfinish = () => isFull && showTourStep(0);
  });
  useLayoutEffect(() => {
    handleFull();
  }, [isFull]);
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
        start,
        setStart: (next) => {
          setStart(next);
          setCall(undefined);
          runner.reset();
        },
        call,
        setCall,
        tla: compiled?.tla,
        view,
        setView: (next) => {
          setView(next);
          if (next === "statechart" && runner.result === undefined && !isRunning) run();
        },
        isRunning,
        runState: isBusy ? "running" : runner.result === undefined ? "idle" : "done",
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
        isFull,
        voiceRef,
        isTourPaused,
        setIsTourPaused,
        isBugHeld: tourStep !== undefined && tourStep < BUG_STEP,
        press,
      }}
    >
      <div style={{ minHeight: isFull ? heldHeight : undefined }}>
        {isFull && (
          <div
            aria-hidden
            onClick={() => showTourStep(undefined)}
            className="fixed inset-0 z-40 bg-background/90 transition-opacity duration-200 ease-out starting:opacity-0"
          />
        )}
        <div
          ref={rootRef}
          onPointerEnter={(event) => event.pointerType === "mouse" && worker.start()}
          onFocus={worker.start}
          data-example
          className={cn(
            "flex flex-col gap-3",
            isFull
              ? "fixed inset-x-4 top-1/2 z-50 -translate-y-1/2 sm:inset-x-[max(2rem,calc(50vw-36rem))]"
              : "relative sm:-mx-3",
          )}
        >
          {props.children}
          <audio ref={voiceRef} src={`${import.meta.env.BASE_URL}tour.mp3`} preload="none" />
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

interface ChartProps {
  search: Search;
  colors: Record<string, string>;
  shownCount: number;
}

const ExampleChart = (props: ChartProps) => {
  const state = exampleContext.useParts();
  const search = props.search;
  const explored = useMemo(
    () => ({
      ...search,
      listedStates: search.checkedStates,
      edges: search.edges.filter((edge) =>
        search.checkedStates.some(
          (found) => found.id === edge.toId && found.parentId === edge.fromId,
        ),
      ),
    }),
    [search],
  );
  const mazeCard = useMazeCard(search);
  return (
    <Statechart.Root
      search={explored}
      colors={props.colors}
      onHover={state.hoverState}
      card={mazeCard}
      isBugFramed={(state.tourStep ?? 0) >= BUG_STEP}
    >
      <Statechart.Canvas shownCount={props.shownCount} />
      <Statechart.Controls />
    </Statechart.Root>
  );
};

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
  const call = state.result ? undefined : state.call;
  const player = call?.player ?? state.start;
  const isTested = (state.tourStep ?? 0) >= TEST_STEP;
  const start = state.start;
  const played = useMemo(() => {
    const placed = placeStart(example.typescript, player);
    return isTested
      ? addTest(placed, example.test, getHeartKeys(start).slice(0, TEST_KEYS))
      : placed;
  }, [example, player, isTested, start]);
  const scrub = useStartScrub(example.typescript.code, player, state.setStart);
  const moveLines = useMemo(() => getMoveLines(example.typescript.code), [example]);
  useEffect(() => {
    if (!call || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const lastLine = call.isMoved ? moveLines.last : moveLines.blocked;
    for (const line of scrollRef.current?.querySelectorAll<HTMLElement>("[data-line]") ?? []) {
      const number = Number(line.dataset.line);
      if (number >= moveLines.first && number <= lastLine)
        line.animate(
          [
            { backgroundColor: "var(--muted)", boxShadow: "inset 2px 0 0 var(--foreground)" },
            { backgroundColor: "transparent", boxShadow: "inset 2px 0 0 transparent" },
          ],
          { duration: 600, easing: "ease-out" },
        );
    }
  }, [call, moveLines]);
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [growth, setGrowth] = useState({ search, count: 0 });
  if (growth.search !== search) setGrowth({ search, count: 0 });
  const isGrowing =
    state.view === "statechart" &&
    !state.isTourPaused &&
    growth.count < (search?.checkedStates.length ?? 0);
  useEffect(() => {
    if (!isGrowing) return;
    if (isReduced) return setGrowth((current) => ({ ...current, count: Infinity }));
    const growing = setInterval(
      () => setGrowth((current) => ({ ...current, count: current.count + 1 })),
      GROW_MS,
    );
    return () => clearInterval(growing);
  }, [isGrowing, isReduced]);
  const heightClassName = state.isFull
    ? "h-[calc(100dvh-22rem)] sm:h-[min(calc(100dvh-10rem),36rem)]"
    : "h-80 sm:h-[27.5rem]";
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
        source={isCompiled ? tla : played}
        rows={isCompiled ? rows : undefined}
        onToggleFold={(name) => setOpenFolds((open) => open.symmetricDifference(new Set([name])))}
        lineMarks={isCompiled ? lineMarks : sourceLineMarks}
        colors={colors}
        activeLine={result?.activeLine}
        notes={result?.notes}
        search={result?.search}
        path={isCompiled ? state.path : undefined}
        onHoverState={state.hoverState}
        scrubLines={isCompiled ? undefined : scrub.lines}
        morphKey={isCompiled ? undefined : example.fileName}
      >
        <Code.Header>
          <output className="flex min-w-0 flex-1 items-center gap-1.5 max-sm:text-xs">
            <ToggleGroup.Root
              label="View"
              variant="pill"
              value={state.view}
              isDisabled={state.isRunning}
              onValueChange={(value) =>
                state.setView(VIEWS.find((view) => view === value) ?? "typescript")
              }
              className="mr-1 -ml-1.5"
            >
              <ToggleGroup.Item value="typescript">TypeScript</ToggleGroup.Item>
              <ToggleGroup.Item value="tla">TLA+</ToggleGroup.Item>
              <ToggleGroup.Item value="statechart">Statechart</ToggleGroup.Item>
            </ToggleGroup.Root>
            {state.result && !state.isBugHeld && <Verdict result={state.result} />}
          </output>
          <Code.Run
            isRunning={state.runState === "running"}
            isDone={state.runState === "done"}
            isSuggested={state.isBugFound && !state.hasRun}
            onRun={state.press}
          />
        </Code.Header>
        {props.children}
        {state.view === "statechart" ? (
          <div
            data-tour-chart
            className={cn(
              "-mx-4 -mt-2 -mb-4 w-[calc(100%+2rem)]",
              heightClassName,
              state.isFull && "sm:pr-80",
            )}
          >
            {search ? (
              <ExampleChart search={search} colors={colors} shownCount={growth.count} />
            ) : (
              <Statechart.Loading />
            )}
          </div>
        ) : (
          <div
            ref={scrollRef}
            className={cn(
              "-mx-4 -mt-2 -mb-4 w-[calc(100%+2rem)] overflow-x-hidden overflow-y-auto [scrollbar-width:none] mask-[linear-gradient(to_bottom,black_calc(100%-24px),transparent)] px-4 pt-3 pb-6",
              heightClassName,
              state.isFull && "sm:w-[calc(100%-19rem)]",
            )}
          >
            <div
              data-tour-zoom
              {...scrub.handlers}
              className="origin-top-left transition-transform duration-500 ease-[cubic-bezier(0.3,1,0.4,1)] motion-reduce:transition-none"
            >
              <div className={cn(state.isFull && "sm:[zoom:1.25]")}>
                <Code.Content />
              </div>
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
        state.isFull && "sm:[zoom:1.5]",
      )}
    >
      <Button
        variant="ghost"
        aria-expanded={!isHidden}
        onClick={() => state.setIsPreviewHidden(!isHidden)}
        className={cn(
          "w-full justify-between gap-3 rounded-none text-xs motion-safe:not-disabled:active:not-[[aria-haspopup]]:before:scale-100! max-sm:hidden",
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
            <Maze
              start={state.start}
              search={search}
              isPaused={state.isTourPaused}
              isBugHeld={state.isBugHeld}
              isIntroHidden={state.isFull}
              onCall={(player, isMoved) => state.setCall({ player, isMoved })}
              onBugFound={state.findBug}
            />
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
  const testCode = state.example.test.code;
  const steps = useMemo((): TourStep[] => {
    const moveLines = getMoveLines(code);
    const codeLineCount = code.split("\n").length;
    const testLines = {
      first: codeLineCount + 2,
      last: codeLineCount + 1 + testCode.split("\n").length,
    };
    const ruleLine =
      code.split("\n").findIndex((line) => line.startsWith("export const heartIsSafe")) + 1;
    const stepLine =
      (tla ?? "").split("\n").findIndex((line) => /^move(\(.*\))? ==/.test(line)) + 1;
    const getPreview = (root: HTMLElement) => [
      ...root.querySelectorAll(
        matchMedia("(min-width: 40rem)").matches
          ? "[data-tour-preview]"
          : "[data-tour-preview] canvas",
      ),
    ];
    return [
      {
        note: "a little maze game",
        sticker: {
          src: `${import.meta.env.BASE_URL}tour-me.webp`,
          width: 360,
          height: 714,
          note: "this is me",
        },
        startsAt: 0,
        place: "before",
        isZoomed: false,
        getTargets: getPreview,
      },
      {
        note: "a test only checks one case",
        startsAt: 4.15,
        place: "below",
        isZoomed: true,
        getTargets: (root) => getTourLines(root, testLines.first, testLines.last),
      },
      {
        note: "this function is a move",
        startsAt: 11.3,
        place: "below",
        isZoomed: true,
        getTargets: (root) => getTourLines(root, moveLines.first, moveLines.last),
      },
      {
        note: "my rule: never reach the heart",
        startsAt: 13.25,
        place: "below",
        isZoomed: true,
        getTargets: (root) => getTourLines(root, ruleLine, ruleLine),
      },
      {
        note: "TLA-ts compiles your TypeScript into TLA+, a formal language for every state a program can be in",
        startsAt: 17.1,
        place: "below",
        isZoomed: true,
        getTargets: (root) => getTourLines(root, stepLine, stepLine),
      },
      {
        note: "TLA-ts checks every state, not just one case like a test",
        startsAt: 25.35,
        place: "inside",
        isZoomed: false,
        getTargets: (root) => [...root.querySelectorAll("[data-tour-chart]")],
      },
      {
        note: "a real bug! this path breaks my rule",
        startsAt: 31.8,
        place: "before",
        isZoomed: false,
        getTargets: getPreview,
      },
      {
        note: "My coding agent fixes the bug and checks it again.",
        panel: (
          <AgentSession.Root title="Claude Code" directory="~/maze">
            <AgentSession.Prompt>fix the bug tla-ts found</AgentSession.Prompt>
            <AgentSession.Tool name="Bash" input="tla check maze.ts" />
            <AgentSession.Result>Invariant heartIsSafe is violated.</AgentSession.Result>
            <AgentSession.Tool name="Update" input="maze.ts" />
            <AgentSession.Result>Updated maze.ts with 1 addition and 1 removal</AgentSession.Result>
            <AgentSession.Change
              line={3}
              removed={'".......", "..#.#..", "..#o#..",'}
              added={'".......", "..###..", "..#o#..",'}
            />
            <AgentSession.Tool name="Bash" input="tla check maze.ts" />
            <AgentSession.Result>
              Model checking completed. No error has been found.
            </AgentSession.Result>
            <AgentSession.Reply>
              I closed the gap in the wall. The heart is safe in every state.
            </AgentSession.Reply>
          </AgentSession.Root>
        ),
        startsAt: 35.5,
        place: "center",
        isZoomed: false,
        getTargets: (root) => [root],
      },
      {
        title: "TLA-ts",
        note: "Formally verify your TypeScript with TLA+.",
        summary: (
          <>
            Formally verify your TypeScript with{" "}
            <Link href="https://github.com/tlaplus/tlaplus">TLA+</Link>.
          </>
        ),
        startsAt: 40,
        place: "center",
        action: "Get started",
        isZoomed: false,
        getTargets: (root) => [root],
      },
    ];
  }, [code, tla, testCode]);
  const watch = useMemo(
    () => [state.view, state.result, tla, state.isPreviewHidden],
    [state.view, state.result, tla, state.isPreviewHidden],
  );
  const start = state.start;
  const tourStep = state.tourStep;
  const getIsPaused = useEffectEvent(() => state.isTourPaused);
  useEffect(() => {
    if (tourStep !== TEST_STEP) return;
    const keys = getHeartKeys(start).slice(0, TEST_KEYS);
    let pressed = 0;
    const pressing = setInterval(() => {
      if (getIsPaused()) return;
      const key = keys.at(pressed);
      pressed += 1;
      if (key) dispatchEvent(new KeyboardEvent("keydown", { key }));
    }, KEY_MS);
    return () => clearInterval(pressing);
  }, [tourStep, start]);
  if (state.tourStep === undefined) return null;
  return (
    <Tour
      steps={steps}
      step={state.tourStep}
      watch={watch}
      voiceRef={state.voiceRef}
      isPaused={state.isTourPaused}
      onPausedChange={state.setIsTourPaused}
      onStepChange={state.setTourStep}
      onClose={() => state.setTourStep(undefined)}
      onAction={() => {
        state.setTourStep(undefined);
        document.getElementById("install")?.scrollIntoView({ behavior: "smooth" });
      }}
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
