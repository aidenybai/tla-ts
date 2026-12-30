import {
  lazy,
  Suspense,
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
import { exampleRuns } from "virtual:example-runs";
import { examples } from "virtual:site-data";
import type { Precompiled } from "@/lib/compilation";
import { getHighlightColors } from "@/lib/highlight-colors";
import { clearCrashNote, type CompiledResponse, jsTlaWorkerContext } from "@/lib/js-tla-worker";
import { getLineMarks } from "@/lib/line-marks";
import { getOutputRows, getRunLines } from "@/lib/output-rows";
import type { RunResult } from "@/lib/run-check";
import { getErrorResult } from "@/lib/run-error";
import type { Search, SearchState } from "@/lib/search";
import type { Source } from "@/lib/site-data";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { RunState } from "@/hooks/use-run";
import { useSearchPath } from "@/hooks/use-search-path";
import { placeMap, placeStart, useStartScrub } from "@/hooks/use-start-scrub";
import { AgentSession } from "./agent-session";
import { Lockup } from "./lockup";
import { Maze, type MazeCall } from "./maze";
import {
  DIRECTIONS,
  getNextSquare,
  MAZE_HEART,
  MAZE_MAP,
  type MazeMap,
  type Square,
  toggleWall,
} from "./maze-scene";
import { Code, type ModelView } from "./code";
import type { TourStep } from "./tour";
import { Spinner } from "@/components/ui/spinner";
import { Verdict } from "./verdict";

const FLIGHT_MS = 520;
const BUILD_PAUSE_MS = 250;
const MAZE_START: Square = { x: 0, y: 6 };
const TOUR_VIEWS: ModelView[] = [
  "typescript",
  "typescript",
  "statechart",
  "statechart",
  "tla",
  "statechart",
  "statechart",
  "statechart",
];
const TOUR_STICKER_SRC = `${import.meta.env.BASE_URL}tour-me.webp`;
const TOUR_PREVIEW_STEPS = new Set([0, 1, 3, 4, 5, 6, 7]);
const TEST_STEP = 1;
const TEST_KEYS = 3;
const UNLOADED_TITLE = "The result didn’t load. Try again.";
const getHeartKeys = (map: MazeMap, start: Square) => {
  const keysTo = new Map<string, string[]>([[`${start.x} ${start.y}`, []]]);
  const waiting = [start];
  for (const from of waiting) {
    const keys = keysTo.get(`${from.x} ${from.y}`) ?? [];
    if (from.x === MAZE_HEART.x && from.y === MAZE_HEART.y) return keys;
    for (const direction of DIRECTIONS) {
      const next = getNextSquare(map, from, direction);
      if (keysTo.has(`${next.x} ${next.y}`)) continue;
      keysTo.set(`${next.x} ${next.y}`, [...keys, direction.key]);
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
const FIRST_RESULT_STEP = 2;
const BUG_STEP = 3;
const AGENT_STEP = 5;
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

const getTourLines = (root: HTMLElement, first: number, last: number) =>
  [...root.querySelectorAll<HTMLElement>("[data-tour-zoom] [data-line]")].filter((line) => {
    const number = Number(line.dataset.line);
    return number >= first && number <= last;
  });

interface ExampleState {
  example: (typeof examples)[number];
  map: MazeMap;
  buildWall: (square: Square) => void;
  start: Square;
  setStart: (start: Square) => void;
  /** The reader's last move, until the start changes. */
  call: MazeCall | undefined;
  setCall: (call: MazeCall) => void;
  tla: Source | undefined;
  view: ModelView;
  setView: (view: ModelView) => void;
  runState: RunState;
  hasRun: boolean;
  isBugFound: boolean;
  findBug: () => void;
  isPreviewSmall: boolean;
  result: RunResult | undefined;
  path: SearchState[];
  hoverState: (stateId: string | undefined) => void;
  /** Plays the tour, which runs the check on the way. */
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
  /** The text over the example. Its terms can switch the view. */
  intro?: ReactNode;
  children: ReactNode;
}

const ExampleRoot = (props: RootProps) => {
  const worker = jsTlaWorkerContext.useParts();
  const [map, setMap] = useState<MazeMap>(MAZE_MAP);
  const [start, setStart] = useState<Square>(MAZE_START);
  const example = useMemo(
    () => ({
      ...examples[0],
      typescript: placeStart(placeMap(examples[0].typescript, map), start),
    }),
    [map, start],
  );
  const [call, setCall] = useState<MazeCall>();
  const [view, setView] = useState<ModelView>("typescript");
  const [hasRun, setHasRun] = useState(false);
  const [isBugFound, setIsBugFound] = useState(false);
  const [isPreviewSmall, setIsPreviewSmall] = useState(false);
  const [compiled, setCompiled] = useState<Precompiled>();
  const [edited, setEdited] = useState<CompiledResponse>();
  const tla = useMemo((): Source | undefined => {
    const shown = map === MAZE_MAP ? compiled : (edited ?? compiled);
    if (!shown) return undefined;
    const code = shown.compilation.tla;
    const builtLines = compiled?.compilation.tla.split("\n") ?? [];
    return {
      code,
      lines: code
        .split("\n")
        .map(
          (content, index) =>
            shown.tlaTokens[index + 1] ??
            (builtLines[index] === content ? compiled?.tlaTokens[index + 1] : undefined) ?? [
              { content, style: {} },
            ],
        ),
    };
  }, [compiled, edited, map]);
  const [isBusy, setIsBusy] = useState(false);
  const [recorded, setRecorded] = useState<RunResult>();
  const [tourStep, setTourStep] = useState<number>();
  const [isTourPaused, setIsTourPaused] = useState(false);
  const [heldHeight, setHeldHeight] = useState<number>();
  const rootRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<HTMLAudioElement>(null);
  const [isFull, setIsFull] = useState(false);
  const fromRectRef = useRef<DOMRect>(undefined);
  const flightRef = useRef<Animation>(undefined);
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const runState = isBusy ? "running" : recorded === undefined ? "idle" : "done";
  const isResultHeld = isFull && (tourStep ?? 0) < FIRST_RESULT_STEP;
  const isRunning = isBusy && !isResultHeld;
  const result = isBusy || isResultHeld ? undefined : recorded;
  const [hoveredStateId, setHoveredStateId] = useState<string>();
  const path = useSearchPath(result?.search, hoveredStateId);
  const isCompileNeeded = view !== "typescript" || isBusy || tourStep !== undefined;
  useEffect(() => {
    if (!isCompileNeeded) return;
    void compilations[example.fileName]().then(setCompiled, () =>
      setRecorded((current) => current ?? getErrorResult(UNLOADED_TITLE)),
    );
  }, [example.fileName, isCompileNeeded, isBusy]);
  useEffect(
    () =>
      worker.listenToCompiles((response) => {
        clearCrashNote("compile");
        if (response.kind === "compiled") setEdited(response);
      }),
    [worker],
  );
  useEffect(() => {
    if (!isBusy) return;
    if (map !== MAZE_MAP) {
      const typescript = { source: example.typescript.code, fileName: example.fileName };
      const showResult = (checked: RunResult) => {
        clearCrashNote("run");
        setRecorded(checked);
        setIsBusy(false);
      };
      // HACK: stopping a check throws its worker away, so a check waits for a pause in the clicks.
      const checking = setTimeout(() => {
        worker.run({ typescript }, showResult, undefined);
        worker.compile(typescript);
      }, BUILD_PAUSE_MS);
      return () => {
        clearTimeout(checking);
        worker.stopRun();
      };
    }
    let isStale = false;
    void exampleRuns[`${start.x} ${start.y}`]()
      .catch(() => getErrorResult(UNLOADED_TITLE))
      .then((loaded) => {
        if (isStale) return;
        setRecorded(loaded);
        setIsBusy(false);
      });
    return () => {
      isStale = true;
    };
  }, [isBusy, map, start, example, worker]);
  const run = () => {
    setHasRun(true);
    setView((current) => (current === "statechart" ? current : "tla"));
    setIsPreviewSmall(false);
    setIsBusy(true);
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
      return setIsPreviewSmall(false);
    }
    const nextView = TOUR_VIEWS[step];
    if (nextView === "tla" && runState === "idle") run();
    else if (nextView === "statechart" && runState === "idle") {
      setView("statechart");
      run();
    } else setView(nextView);
    setIsPreviewSmall(!TOUR_PREVIEW_STEPS.has(step));
  };
  const press = () => {
    if (isRunning) return;
    setHasRun(true);
    setView("typescript");
    setIsPreviewSmall(false);
    setMap(MAZE_MAP);
    if (map !== MAZE_MAP) setRecorded(undefined);
    setStart({ ...start });
    setCall(undefined);
    setIsBusy(true);
    setIsTourPaused(false);
    if (isFull) showTourStep(0);
    else setFull(true);
    const voice = voiceRef.current;
    if (!voice) return;
    if (voice.error) voice.load();
    voice.currentTime = 0;
    void voice.play().catch(() => setIsTourPaused(true));
  };
  const handleFull = useEffectEvent(() => {
    const root = rootRef.current;
    const from = fromRectRef.current;
    if (!root || !from) return;
    fromRectRef.current = undefined;
    flightRef.current?.cancel();
    if (!isFull) root.querySelector<HTMLElement>("[data-run]")?.focus({ preventScroll: true });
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
    if (!isFull) return;
    const covered: HTMLElement[] = [];
    for (
      let inside = rootRef.current?.parentElement;
      inside && inside !== document.body;
      inside = inside.parentElement
    )
      for (const beside of inside.parentElement?.children ?? [])
        if (beside !== inside && beside instanceof HTMLElement && !beside.inert) {
          beside.inert = true;
          covered.push(beside);
        }
    return () => {
      for (const beside of covered) beside.inert = false;
    };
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
        map,
        buildWall: (square) => {
          const next = toggleWall(map, square, start);
          if (next === map) return;
          worker.start();
          setMap(next.join() === MAZE_MAP.join() ? MAZE_MAP : next);
          setCall(undefined);
          setRecorded(undefined);
          setHasRun(true);
          setIsBusy(true);
        },
        start,
        setStart: (next) => {
          setStart(next);
          setCall(undefined);
          setRecorded(undefined);
          if (map !== MAZE_MAP) setIsBusy(true);
        },
        call,
        setCall,
        tla,
        view,
        setView: (next) => {
          setView(next);
          if (next === "statechart" && recorded === undefined && !isRunning) run();
        },
        runState,
        hasRun,
        isBugFound,
        findBug: () => setIsBugFound(true),
        isPreviewSmall: isPreviewSmall || (!isFull && view === "statechart"),
        result,
        path,
        hoverState: setHoveredStateId,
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
      {props.intro}
      <div style={{ minHeight: isFull ? heldHeight : undefined }}>
        {isFull && (
          <div
            aria-hidden
            onClick={() => showTourStep(undefined)}
            className="fixed inset-0 z-40 bg-black/96 transition-opacity duration-300 ease-out starting:opacity-0"
          />
        )}
        <div
          ref={rootRef}
          data-example
          className={cn(
            "flex flex-col gap-3",
            isFull
              ? "dark text-foreground scheme-dark fixed inset-x-4 top-1/2 z-50 -translate-y-1/2 sm:inset-x-[max(2rem,calc(50vw-36rem))]"
              : "relative sm:-mx-3",
          )}
        >
          {props.children}
          <audio ref={voiceRef} src={`${import.meta.env.BASE_URL}tour.mp3`} preload="none" />
          <link rel="preload" as="image" href={TOUR_STICKER_SRC} fetchPriority="low" />
        </div>
      </div>
    </exampleContext.PartsContext>
  );
};

interface TermProps {
  /** The view that shows what the term names. */
  view: ModelView;
  children: ReactNode;
}

const ExampleTerm = (props: TermProps) => {
  const state = exampleContext.useParts();
  return (
    <button
      type="button"
      aria-pressed={state.view === props.view}
      onClick={() => state.setView(props.view)}
      className="relative inline cursor-pointer rounded-sm bg-syntax-number/12 px-1 py-px font-medium text-syntax-number transition-colors duration-150 ease-out hover:bg-syntax-number/20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-faint aria-pressed:bg-syntax-number aria-pressed:text-background pointer-coarse:after:absolute pointer-coarse:after:-inset-y-2 pointer-coarse:after:inset-x-0"
    >
      {props.children}
    </button>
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
      <span className="mb-3 w-[2.95em] min-w-0 shrink-0 text-right whitespace-nowrap">
        Click me!
      </span>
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

interface UnloadedChartProps {
  search: Search | undefined;
}

const UnloadedChart = (props: UnloadedChartProps) =>
  props.search === undefined ? null : (
    <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-faint">
      The statechart didn’t load. Reload the page to try again.
    </p>
  );

const ExampleChart = lazy(() =>
  import("./example-chart").then(
    (loaded) => ({ default: loaded.ExampleChart }),
    () => ({ default: UnloadedChart }),
  ),
);

interface SourceProps {
  children?: ReactNode;
}

const ExampleSource = (props: SourceProps) => {
  const state = exampleContext.useParts();
  const example = state.example;
  const tla = state.tla;
  const [openFolds, setOpenFolds] = useState<ReadonlySet<string>>(new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const failingLine = state.isBugHeld
    ? undefined
    : state.result?.notes.find((note) => note.tone === "danger")?.line;
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller && state.isFull) scroller.scrollTop = 0;
    const line = scroller?.querySelector<HTMLElement>(`[data-line="${failingLine}"]`);
    if (!scroller || !line || state.isFull || state.view !== "tla") return;
    scroller.scrollTo({ top: line.offsetTop - scroller.clientHeight / 2 });
  }, [failingLine, state.view, state.isFull]);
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
  const map = state.map;
  const played = useMemo(() => {
    const placed = placeStart(example.typescript, player);
    return isTested
      ? addTest(placed, example.test, getHeartKeys(map, start).slice(0, TEST_KEYS))
      : placed;
  }, [example, player, isTested, map, start]);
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
    ? "short:h-[calc(100dvh-19rem)] tall:h-[calc(100dvh-22rem)] sm:short:h-[min(calc(100dvh-5rem),32rem)] sm:tall:h-[min(calc(100dvh-10rem),36rem)]"
    : "h-80 sm:h-[27.5rem]";
  const [openedChart, setOpenedChart] = useState(search);
  if (state.view === "statechart" && openedChart !== search) setOpenedChart(search);
  const isChartKept =
    state.view === "statechart" || (search !== undefined && openedChart === search);
  const isCompiled = state.view === "tla" && tla !== undefined;
  const result = isCompiled && !state.isBugHeld ? state.result : undefined;
  const rows = useMemo(
    () =>
      getOutputRows({
        lines: tla?.code.split("\n") ?? [],
        lineMarks,
        source: example.typescript.code,
        sourceMarks: example.sourceMarks,
        openFolds,
        pinnedLines: getRunLines(result),
      }),
    [example, tla, lineMarks, openFolds, result],
  );
  return (
    <div inert={state.isFull} className="w-full">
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
          <output className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 max-sm:contents max-sm:text-xs">
            <Code.Views view={state.view} setView={state.setView} />
            {state.map !== MAZE_MAP && state.runState === "running" && (
              <span className="text-muted-foreground max-sm:absolute max-sm:inset-x-4 max-sm:top-full max-sm:mt-2 max-sm:text-center">
                Checking…
              </span>
            )}
            {state.result && !state.isBugHeld && (
              <span className="min-w-0 sm:min-w-[min(100%,12rem)] sm:flex-1 max-sm:absolute max-sm:inset-x-4 max-sm:top-full max-sm:mt-2 max-sm:flex max-sm:justify-center max-sm:*:rounded-md max-sm:*:bg-card/90">
                <Verdict result={state.result} />
              </span>
            )}
          </output>
          <Code.Run
            state={state.runState}
            isSuggested={state.isBugFound && !state.hasRun}
            onRun={state.press}
          />
        </Code.Header>
        {props.children}
        {isChartKept && (
          <div
            data-tour-chart
            hidden={state.view !== "statechart"}
            className={cn(
              "relative -mx-4 -mt-2 -mb-4 w-[calc(100%+2rem)]",
              heightClassName,
              state.isFull ? "max-sm:pt-22 sm:short:pr-52 sm:tall:pr-80" : "sm:pr-28",
              state.tourStep !== undefined && "[&_[data-chrome]]:hidden",
            )}
          >
            {search === undefined && (
              <div role="status" className="absolute inset-0 grid place-items-center">
                {state.result ? (
                  <span className="px-6 text-center text-sm text-faint">
                    No statechart for this result.
                  </span>
                ) : (
                  <>
                    <span className="sr-only">Checking…</span>
                    <Spinner className="size-5 text-muted-foreground transition-opacity delay-150 duration-150 ease-out starting:opacity-0" />
                  </>
                )}
              </div>
            )}
            <Suspense>
              <ExampleChart
                search={search}
                map={state.map}
                colors={colors}
                shownCount={growth.count}
                isBugFramed={state.view === "statechart" && (state.tourStep ?? 0) >= BUG_STEP}
                onHover={state.hoverState}
              />
            </Suspense>
          </div>
        )}
        {state.view !== "statechart" && (
          <div
            ref={scrollRef}
            className={cn(
              "-mx-4 -mt-2 -mb-4 w-[calc(100%+2rem)] overflow-x-hidden overflow-y-auto [scrollbar-width:none] mask-[linear-gradient(to_bottom,black_calc(100%-24px),transparent)] px-4 pt-3 pb-6 transition-opacity duration-200 ease-out",
              heightClassName,
              state.tourStep === 0 && "max-sm:opacity-0",
              state.isFull
                ? "sm:short:w-[calc(100%-12.5rem)] sm:tall:w-[calc(100%-19rem)]"
                : props.children !== undefined &&
                    (state.isPreviewSmall ? "sm:pr-30" : "sm:pr-[min(14rem,33%)]"),
            )}
          >
            <div
              data-tour-zoom
              {...scrub.handlers}
              className="origin-top-left transition-transform duration-500 ease-[cubic-bezier(0.3,1,0.4,1)] motion-reduce:transition-none"
            >
              <div className={cn(state.isFull && "sm:tall:[zoom:1.25]")}>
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
  return (
    <div
      data-tour-preview
      className={cn(
        "z-5 max-sm:mb-4 max-sm:w-full max-sm:border-b max-sm:pb-4 motion-reduce:transition-none sm:absolute sm:top-12 sm:right-0 sm:w-[min(14.5rem,34%)] sm:origin-top-right sm:scale-(--size) sm:transition-transform sm:duration-[450ms] sm:ease-[cubic-bezier(0.3,1.15,0.5,1)]",
        state.isPreviewSmall ? "sm:[--size:0.5]" : "sm:[--size:1]",
        state.isFull && "sm:short:top-16 sm:short:[zoom:0.85] sm:tall:[zoom:1.5]",
      )}
    >
      <Maze
        map={state.map}
        start={state.start}
        search={state.result?.search}
        isPaused={state.isTourPaused}
        isBugHeld={state.isBugHeld}
        isIntroHidden={state.isFull}
        isZoomed={state.tourStep === 0 || state.tourStep === BUG_STEP}
        isCovered={(state.tourStep ?? 0) >= AGENT_STEP}
        onCall={state.setCall}
        onBugFound={state.findBug}
        onBuild={state.isFull ? undefined : state.buildWall}
      />
    </div>
  );
};

interface UnloadedTourProps {
  onClose: () => void;
}

const UnloadedTour = (props: UnloadedTourProps) => {
  const close = useEffectEvent(props.onClose);
  useEffect(() => close(), []);
  return <></>;
};

const Tour = lazy(() =>
  import("./tour").then(
    (loaded) => ({ default: loaded.Tour }),
    () => ({ default: UnloadedTour }),
  ),
);

const loadBugMap = () =>
  import("./bug-map").then(
    (loaded) => ({ default: loaded.BugMap }),
    () => ({ default: () => <></> }),
  );
const BugMap = lazy(loadBugMap);

const ExampleTour = () => {
  const state = exampleContext.useParts();
  const code = state.example.typescript.code;
  const tla = state.tla?.code;
  const testCode = state.example.test.code;
  const isWide = useMediaQuery("(min-width: 40rem)");
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const steps = useMemo((): TourStep[] => {
    const codeLineCount = code.split("\n").length;
    const testLines = {
      first: codeLineCount + 2,
      last: codeLineCount + 1 + testCode.split("\n").length,
    };
    const stepLine =
      (tla ?? "").split("\n").findIndex((line) => /^move(\(.*\))? ==/.test(line)) + 1;
    const getPreview = (root: HTMLElement) => [
      ...root.querySelectorAll(
        isWide ? "[data-tour-preview]" : "[data-tour-preview] [data-tour-board]",
      ),
    ];
    return [
      {
        note: "a little maze game",
        sticker: {
          src: TOUR_STICKER_SRC,
          width: 360,
          height: 714,
          note: "this is me",
        },
        startsAt: 0,
        place: isWide ? "before" : "below",
        isZoomed: false,
        getTargets: getPreview,
      },
      {
        note: "a test can’t check for every bug",
        startsAt: 6,
        place: "below",
        isZoomed: true,
        getTargets: (root) => getTourLines(root, testLines.first, testLines.last),
      },
      {
        note: "TLA-ts maps out every single state and checks all of them",
        startsAt: 9.96,
        place: "inside",
        isZoomed: false,
        getTargets: (root) => [...root.querySelectorAll("[data-tour-chart]")],
      },
      {
        note: "a bug! the robot can reach the heart",
        startsAt: 16.98,
        place: isWide ? "before" : "below",
        isZoomed: false,
        getTargets: getPreview,
      },
      {
        note: "TLA-ts compiles my code to TLA+, a formal verification language",
        startsAt: 19.88,
        place: "below",
        isZoomed: true,
        getTargets: (root) => getTourLines(root, stepLine, stepLine),
      },
      {
        note: "My coding agent fixes the bug and checks it again.",
        panel: (
          <AgentSession.Root title="Claude Code" directory="~/maze">
            <AgentSession.Prompt>fix the bug TLA-ts found</AgentSession.Prompt>
            <AgentSession.Tool name="Bash" input="npx tla maze.ts" />
            <AgentSession.Result>Invariant heartIsSafe is violated.</AgentSession.Result>
            <AgentSession.Tool name="Update" input="maze.ts" />
            <AgentSession.Result>Updated maze.ts with 1 addition and 1 removal</AgentSession.Result>
            <AgentSession.Change
              line={3}
              removed={'".......", "..#.#..", "..#o#..",'}
              added={'".......", "..###..", "..#o#..",'}
            />
            <AgentSession.Tool name="Bash" input="npx tla maze.ts" />
            <AgentSession.Result>
              Model checking completed. No error has been found.
            </AgentSession.Result>
            <AgentSession.Reply>
              I closed the gap in the wall. The heart is safe in every state.
            </AgentSession.Reply>
          </AgentSession.Root>
        ),
        startsAt: 25.4,
        place: "center",
        isZoomed: false,
        getTargets: (root) => [root],
      },
      {
        note: "it’s already found 1000+ bugs",
        scene: (
          <Suspense>
            <BugMap isCounting />
          </Suspense>
        ),
        startsAt: 30,
        place: "center",
        isZoomed: false,
        getTargets: (root) => [root],
      },
      {
        title: <Lockup />,
        note: "Formally verified TypeScript",
        summary: (
          <>
            <p
              style={{ animationDelay: "1000ms" }}
              className="font-serif text-xl text-foreground motion-safe:animate-rise-in sm:text-3xl"
            >
              Formally verified TypeScript
            </p>
            <code
              style={{ animationDelay: "1250ms" }}
              className="text-sm text-syntax-number motion-safe:animate-rise-in sm:text-lg"
            >
              npx tla [file].ts
            </code>
          </>
        ),
        startsAt: 35.82,
        place: "center",
        action: "Get started",
        isZoomed: false,
        getTargets: (root) => [root],
      },
    ];
  }, [code, tla, testCode, isWide]);
  const watch = useMemo(
    () => [state.view, state.result, tla, state.isPreviewSmall],
    [state.view, state.result, tla, state.isPreviewSmall],
  );
  const start = state.start;
  const tourStep = state.tourStep;
  const isTouring = tourStep !== undefined;
  useEffect(() => {
    if (isTouring) void loadBugMap();
  }, [isTouring]);
  const getIsPaused = useEffectEvent(() => state.isTourPaused);
  useEffect(() => {
    if (tourStep !== TEST_STEP) return;
    const keys = getHeartKeys(MAZE_MAP, start).slice(0, TEST_KEYS);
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
    <Suspense>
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
          document.getElementById("install")?.scrollIntoView({
            behavior: isReduced ? "auto" : "smooth",
          });
        }}
      />
    </Suspense>
  );
};

export const Example = {
  Root: ExampleRoot,
  Tour: ExampleTour,
  Term: ExampleTerm,
  Hint: ExampleHint,
  Source: ExampleSource,
  Preview: ExamplePreview,
};
