import { cn } from "cn";
import { cubicBezier } from "motion";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { compilations } from "virtual:compilations";
import { examples, featuredBugs } from "virtual:site-data";
import {
  MediaChip,
  MediaClock,
  MediaMuteChip,
  MediaPlayChip,
  MediaSeekBar,
} from "@/components/media-controls";
import { ToggleGroup } from "@/components/ui/toggle-group";
import { getHighlightColors } from "@/lib/highlight-colors";
import { vec } from "@/lib/sandbox-figure";
import type { Token } from "@/lib/site-data";
import {
  breakBefore,
  ease,
  getCheck,
  getCheckStep,
  getMap,
  getRandom,
  STAGE,
  subscribeToResize,
  TypeScriptMark,
} from "./explainer";
import { ProjectLogo } from "./found-bugs";
import { drawExtrudedWord } from "./extruded-word";
import { Logo } from "./logo";
import { createMazeScene, type PlainBoard } from "./maze-scene";

const LOOP_MS = 22_600;
const PULL_MS = [700, 6250];
const DROP_MS = [6350, 7350];
const DROP_EACH_MS = 450;
const GATHER_MS = [7150, 8350];
const FLIGHT_MS = 900;
const DIVE_MS = [11_150, 13_700];
const ALONE_MS = [11_450, 12_400];
const REPLAY_MS = 13_900;
const MOVE_MS = 250;
const TITLE_MS = [17_650, 18_250];
const PITCH = 9;
const COLUMNS = 68;
const ROWS = 40;
const BACK_ROWS = 25;
const LAYOUTS = 96;
const GAP_CHANCE = 0.07;
const NEAR = 19;
const OPEN = 15;
const FAR = 300;
const LEAN = vec(0, 0.766, 0.643);
const HALF_ANGLE = 0.344;
const DETAIL_DISTANCE = 60;
const FAR_DISTANCE = 110;
const BUG_COLUMNS = 15;
const PACKING = 0.86;
const PULL_EASE = cubicBezier(0.5, 0, 0.2, 1);
const DIVE_EASE = cubicBezier(0.65, 0, 0.25, 1);
const FLIGHT_EASE = cubicBezier(0.3, 0, 0.1, 1);

const CHECKS = Array.from({ length: LAYOUTS }, (_value, index) => {
  const map = getMap(index, GAP_CHANCE);
  return { map: map.map((row) => row.join("")), ...getCheck(map) };
});

const getClamped = (from: number, to: number, time: number) =>
  Math.min(1, Math.max(0, (time - from) / (to - from)));

const BOARDS = (() => {
  const random = getRandom(7);
  const placed = Array.from({ length: COLUMNS * ROWS }, (_value, index) => {
    const column = (index % COLUMNS) - COLUMNS / 2;
    const row = Math.floor(index / COLUMNS) - BACK_ROWS;
    const isFirst = column === 0 && row === 0;
    const which = isFirst ? 0 : 1 + Math.floor(random() * (LAYOUTS - 1));
    const turn = random() * Math.PI * 2;
    const throwLength = 4 + random() * 16;
    return {
      which,
      column,
      row,
      hasBug: CHECKS[which].hasBug,
      startMs: isFirst ? 300 : 600 + Math.hypot(column, row) * 75 + random() * 500,
      stepMs: isFirst ? 180 : 30 + random() * 25,
      thrown: [Math.cos(turn) * throwLength, Math.sin(turn) * throwLength],
      delayMs: random(),
    };
  });
  const bugs = placed.filter((board) => board.hasBug);
  const firstAt = bugs.findIndex((board) => board.column === 0 && board.row === 0);
  const bugRows = Math.ceil(bugs.length / BUG_COLUMNS);
  const middleAt = Math.min(
    bugs.length - 1,
    Math.floor(bugRows / 2) * BUG_COLUMNS + Math.floor(BUG_COLUMNS / 2),
  );
  [bugs[firstAt], bugs[middleAt]] = [bugs[middleAt], bugs[firstAt]];
  const gathered = new Map(
    bugs.map(
      (board, index) =>
        [
          board,
          [
            ((index % BUG_COLUMNS) - Math.floor(BUG_COLUMNS / 2)) * PACKING,
            (Math.floor(index / BUG_COLUMNS) - Math.floor(bugRows / 2)) * PACKING,
          ],
        ] as const,
    ),
  );
  return placed.map((board) => ({
    ...board,
    gathered: gathered.get(board) ?? [board.column, board.row],
  }));
})();

const FIRST = BOARDS.find((board) => board.which === 0) ?? BOARDS[0];
const FIRST_TRIED = CHECKS[0].tried;
const PATH = (() => {
  const path = [FIRST_TRIED.length - 1];
  while (FIRST_TRIED[path[0]].parent !== -1) path.unshift(FIRST_TRIED[path[0]].parent);
  return path;
})();
const REPLAYED_MS = REPLAY_MS + (PATH.length - 1) * MOVE_MS;
const CAPTIONS = [
  {
    text: "TLA-ts",
    from: 2650,
    to: 6750,
    isCentered: true,
    logos: [],
  },
  {
    text: "TLA-ts has found 1,000+ bugs in open source projects",
    from: 6900,
    to: 11_250,
    isCentered: false,
    logos: featuredBugs.filter(
      (bug, index) => featuredBugs.findIndex((other) => other.project === bug.project) === index,
    ),
  },
  {
    text: "It turns TypeScript into TLA+",
    from: 11_450,
    to: 15_000,
    isCentered: false,
    logos: [],
  },
  {
    text: "and every reachable state is checked",
    from: 15_200,
    to: TITLE_MS[0] - 200,
    isCentered: false,
    logos: [],
  },
];

const getReplayStep = (time: number) => {
  const since = Math.max(0, time - REPLAY_MS);
  const move = Math.min(PATH.length - 2, Math.floor(since / MOVE_MS));
  const isDone = time >= REPLAYED_MS;
  const moved = isDone ? 1 : ease(0, MOVE_MS * 0.8, since - move * MOVE_MS);
  const from = FIRST_TRIED[PATH[move]].square;
  const to = FIRST_TRIED[PATH[move + 1]].square;
  return {
    player: { x: from.x + (to.x - from.x) * moved, y: from.y + (to.y - from.y) * moved },
    hop: Math.sin(Math.PI * moved) * 0.22,
    yaw: Math.atan2(to.x - from.x, to.y - from.y),
    reached: isDone ? FIRST_TRIED.length : 1,
    way: PATH[move + (moved >= 1 ? 1 : 0)] === 0 ? undefined : PATH[move + (moved >= 1 ? 1 : 0)],
    end: isDone ? ("bug" as const) : ("none" as const),
    isHeartTaken: isDone,
  };
};

const PANELS_MS = [11_700, 16_600];
const PANELS_IN_MS = 800;
const PANELS_OUT_MS = 700;
const SCAN_MS = 12_800;
const SCAN_EACH_MS = 230;
const TYPED_MS = 13_050;
const TYPED_EACH_MS = 270;
const NUDGE_MS = 1000;
const IDLE_MS = 2500;
const ARROW_MS = 550;
const ARROW_BEND_PX = 96;
const MAZE = examples[0];
const REGIONS = [
  { name: "move", typescript: "export const move", tla: "move(" },
  { name: "heartIsSafe", typescript: "export const heartIsSafe", tla: "heartIsSafe ==" },
];
const REGION_COLORS = getHighlightColors(REGIONS.map((region) => region.name));
const TYPESCRIPT_LINES = MAZE.typescript.lines
  .slice(MAZE.typescript.code.split("\n").findIndex((line) => line.startsWith("export const move")))
  .flatMap((line) => breakBefore(line, "return;", "    "));
const TLA_STARTS = [
  { start: "---- MODULE", rows: 1 },
  { start: "VARIABLE", rows: 1 },
  { start: "move(", rows: 1 },
  { start: "heartIsSafe ==", rows: 1 },
  { start: "Init ==", rows: 1 },
  { start: "Spec ==", rows: 2 },
];

interface CodePanelProps {
  side: "typescript" | "tla";
  lines: Token[][];
  className: string;
}

const CodePanel = (props: CodePanelProps) => (
  <div className={cn("absolute font-sans text-[#d6e9ff]", props.className)}>
    <div className="relative p-6">
      {props.lines.map((line, index) => {
        const text = line.map((token) => token.content).join("");
        const region = REGIONS.find((candidate) => text.startsWith(candidate[props.side]));
        const marked = line.findIndex((token) => region && token.content.includes(region.name));
        return (
          <span
            key={`${index} ${text}`}
            data-side={props.side}
            data-line={index}
            className="-mx-2 block min-h-10 rounded-sm px-2 font-mono text-[22px] leading-10 whitespace-pre"
          >
            {line.map((token, order) => {
              const style = { color: token.style["--token-dark"] };
              if (!region || order !== marked)
                return (
                  <span key={`${order} ${token.content}`} style={style}>
                    {token.content}
                  </span>
                );
              const at = token.content.indexOf(region.name);
              const tint = `color-mix(in srgb, ${REGION_COLORS[region.name]} 22%, transparent)`;
              return (
                <span key={`${order} ${token.content}`} style={style}>
                  {token.content.slice(0, at)}
                  <span
                    data-region={region.name}
                    style={{
                      backgroundColor: tint,
                      boxShadow: `2px 0 0 ${tint}, -2px 0 0 ${tint}`,
                    }}
                    className="rounded-xs"
                  >
                    {region.name}
                  </span>
                  {token.content.slice(at + region.name.length)}
                </span>
              );
            })}
          </span>
        );
      })}
    </div>
  </div>
);

const TABS = [
  { value: "all", label: "All" },
  { value: "passed", label: "Passed" },
  { value: "bugs", label: "Bugs" },
];
const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

export const ExplainerZoom = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bloomRef = useRef<HTMLCanvasElement>(null);
  const focusRef = useRef<HTMLCanvasElement>(null);
  const lensRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const hintRef = useRef<HTMLParagraphElement>(null);
  const leaderRef = useRef<HTMLDivElement>(null);
  const panelsRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef({ toggle: () => {}, seek: (_to: number) => {} });
  const [clock, setClock] = useState({ time: 0, isPaused: false });
  const [tlaLines, setTlaLines] = useState<Token[][]>([]);
  useEffect(() => {
    void compilations[MAZE.fileName]?.().then((compiled) => {
      const written = compiled.tla.code.split("\n");
      setTlaLines(
        TLA_STARTS.flatMap((part) => {
          const at = written.findIndex((line) => line.startsWith(part.start));
          return at === -1
            ? []
            : compiled.tla.lines
                .slice(at, at + part.rows)
                .flatMap((line) => breakBefore(line, " model'", ""));
        }),
      );
    });
  }, []);
  const narrationRef = useRef<HTMLAudioElement>(null);
  const [tab, setTab] = useState("all");
  const captionsRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const dancerRef = useRef<HTMLDivElement>(null);
  const wordsRef = useRef<HTMLCanvasElement>(null);
  const scale = useSyncExternalStore(
    subscribeToResize,
    () => Math.min(innerWidth / STAGE.width, innerHeight / STAGE.height),
    () => 1,
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const bloom = bloomRef.current;
    const focus = focusRef.current;
    const lens = lensRef.current;
    const tabs = tabsRef.current;
    const hint = hintRef.current;
    const leader = leaderRef.current;
    const panels = panelsRef.current;
    const controls = controlsRef.current;
    const narration = narrationRef.current;
    const captions = captionsRef.current;
    const title = titleRef.current;
    const dancer = dancerRef.current;
    const words = wordsRef.current;
    if (
      !canvas ||
      !bloom ||
      !focus ||
      !lens ||
      !tabs ||
      !hint ||
      !leader ||
      !panels ||
      !controls ||
      !narration ||
      !captions ||
      !title ||
      !dancer ||
      !words
    )
      return;
    const glow = bloom.getContext("2d");
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    root.classList.add("dark");
    const scene = createMazeScene(canvas, true);
    if (!scene) return;
    const names = CHECKS.map((check) => scene.addLayout(check.map, check.tried));
    const aspect = STAGE.width / STAGE.height;
    let startedAt = performance.now();
    let pausedAt: number | undefined;
    let shownAt = 0;
    let clockAt = 0;
    let isClockPaused = false;
    let hasSound = false;
    const query = new URLSearchParams(location.search);
    const hasControls = query.get("controls") !== "0" && query.get("at") === null;
    controls.hidden = !hasControls;
    const seek = (to: number) => {
      const next = ((to % LOOP_MS) + LOOP_MS) % LOOP_MS;
      if (pausedAt === undefined) startedAt = performance.now() - next;
      else pausedAt = next;
      if (hasSound) narration.currentTime = next / 1000;
    };
    const togglePlaying = () => {
      if (pausedAt === undefined) {
        pausedAt = shownAt;
        narration.pause();
        return;
      }
      startedAt = performance.now() - pausedAt;
      if (hasSound) {
        narration.currentTime = pausedAt / 1000;
        void narration.play().catch(() => undefined);
      }
      pausedAt = undefined;
    };
    const pressKey = (event: KeyboardEvent) => {
      if (!hasControls || event.metaKey || event.ctrlKey || event.altKey) return;
      const isOnControl =
        event.target instanceof Element && event.target.closest("button, [role=slider]") !== null;
      if (isOnControl) return;
      if (event.key === " ") togglePlaying();
      else if (event.key === "ArrowLeft") seek(shownAt - NUDGE_MS);
      else if (event.key === "ArrowRight") seek(shownAt + NUDGE_MS);
      else return;
      event.preventDefault();
    };
    playerRef.current = { toggle: togglePlaying, seek };
    let movedAt = -Infinity;
    const notePointer = () => {
      movedAt = performance.now();
    };
    addEventListener("pointermove", notePointer);
    addEventListener("keydown", pressKey);
    const startWithSound = (event: Event) => {
      hasSound = true;
      if (event.target instanceof Element && event.target.closest("[data-controls]")) {
        narration.currentTime = shownAt / 1000;
      } else {
        startedAt = performance.now();
        pausedAt = undefined;
        narration.currentTime = 0;
      }
      if (pausedAt === undefined) void narration.play().catch(() => undefined);
      hint.style.opacity = "0";
      removeEventListener("pointerdown", startWithSound);
      removeEventListener("keydown", startWithSound);
    };
    addEventListener("pointerdown", startWithSound);
    addEventListener("keydown", startWithSound);
    let frame = requestAnimationFrame(function paint(now) {
      const held = new URLSearchParams(location.search).get("at");
      if (held !== null) {
        narration.pause();
        hint.style.opacity = "0";
      } else if (!narration.paused && narration.currentTime > 0) {
        const ahead =
          narration.currentTime * 1000 - (Math.max(0, now - startedAt) % LOOP_MS) + LOOP_MS * 1.5;
        const drift = (ahead % LOOP_MS) - LOOP_MS / 2;
        if (Math.abs(drift) > 80) startedAt -= drift;
      }
      const time =
        held === null ? (pausedAt ?? Math.max(0, now - startedAt) % LOOP_MS) : Number(held);
      shownAt = time;
      const isActive = String(pausedAt !== undefined || now - movedAt < IDLE_MS);
      controls.dataset.active = isActive;
      if (controls.parentElement?.parentElement)
        controls.parentElement.parentElement.dataset.active = String(
          hasControls && isActive === "true",
        );
      if (
        hasControls &&
        (Math.abs(time - clockAt) >= 100 || (pausedAt !== undefined) !== isClockPaused)
      ) {
        clockAt = time;
        isClockPaused = pausedAt !== undefined;
        setClock({ time, isPaused: isClockPaused });
      }
      const pulled = PULL_EASE(getClamped(PULL_MS[0], PULL_MS[1], time));
      const dived = DIVE_EASE(getClamped(DIVE_MS[0], DIVE_MS[1], time));
      const from = dived > 0 ? NEAR : OPEN;
      const closed = ease(GATHER_MS[0], DIVE_MS[0], time);
      const distance = from * (FAR / from) ** (pulled - dived) * (1 - 0.5 * closed * (1 - dived));
      const reach = distance * HALF_ANGLE;
      const target = vec(
        0.5 + FIRST.gathered[0] * PITCH * dived,
        0,
        0.9 + FIRST.gathered[1] * PITCH * dived + reach * 0.12 * (pulled - dived),
      );
      const isDetailed = distance < DETAIL_DISTANCE;
      const boards: PlainBoard[] = [];
      let firstColumn = 0;
      let firstRow = 0;
      let firstSquare = { x: 3, y: 3 };
      let passed = 0;
      let failed = 0;
      for (const board of BOARDS) {
        const check = CHECKS[board.which];
        const checkStep = getCheckStep(check, time - board.startMs, board.stepMs, false);
        if (checkStep.end === "pass") passed += 1;
        if (checkStep.end === "bug") failed += 1;
        const isFirst = board === FIRST;
        const step = isFirst && time >= ALONE_MS[1] ? getReplayStep(time) : checkStep;
        const dropped = board.hasBug
          ? isFirst
            ? 0
            : ease(ALONE_MS[0], ALONE_MS[1], time - board.delayMs * 300)
          : ease(
              0,
              DROP_EACH_MS,
              time - DROP_MS[0] - board.delayMs * (DROP_MS[1] - DROP_MS[0] - DROP_EACH_MS),
            );
        const appeared = isFirst
          ? 1
          : ease(0, 450, time - PULL_MS[0] + 150 - Math.hypot(board.column, board.row) * 60);
        if (dropped >= 1 || appeared <= 0) continue;
        const flown = FLIGHT_EASE(
          getClamped(
            0,
            FLIGHT_MS,
            time -
              GATHER_MS[0] -
              (isFirst ? 0 : board.delayMs * (GATHER_MS[1] - GATHER_MS[0] - FLIGHT_MS)),
          ),
        );
        const arc = board.hasBug ? Math.sin(Math.PI * flown) : 0;
        const column =
          board.column + (board.gathered[0] - board.column) * flown + board.thrown[0] * arc;
        const row = board.row + (board.gathered[1] - board.row) * flown + board.thrown[1] * arc;
        if (isFirst) {
          firstColumn = column;
          firstRow = row;
          firstSquare = step.player;
        }
        const across = column * PITCH - target.x;
        const back = row * PITCH - target.z;
        if (Math.abs(across) > reach * aspect * 1.7 + PITCH) continue;
        if (back > reach * 1.8 + PITCH || back < -reach * 3.2 - PITCH) continue;
        boards.push({
          ...step,
          layout: names[board.which],
          column,
          row,
          pours: [1, 0],
          width: Math.min(appeared, 1 - dropped),
          depth: Math.min(appeared, 1 - dropped),
          way: isDetailed ? step.way : undefined,
          isNear: isDetailed,
          isFar: distance > FAR_DISTANCE,
        });
      }
      const eye = vec(
        target.x + Math.sin(time / 2900) * distance * 0.09,
        LEAN.y * distance,
        target.z + LEAN.z * distance,
      );
      scene.drawPlain(
        {
          eye,
          target,
          reach,
          fog: [distance * 2.6, distance * 6],
          genie: undefined,
          hasChecks: true,
        },
        boards,
        held === null ? now : time,
      );
      const robot = scene.projectSquare(firstColumn, firstRow, firstSquare);
      leader.style.translate = `${robot.x * STAGE.width}px ${robot.y * STAGE.height}px`;
      leader.style.opacity = String(
        ease(PANELS_MS[1] - 300, PANELS_MS[1], time) - ease(TITLE_MS[0], TITLE_MS[1], time),
      );
      const replayed = ease(REPLAYED_MS, REPLAYED_MS + 200, time);
      for (const note of leader.querySelectorAll<HTMLElement>("[data-note]"))
        note.style.opacity = String(note.dataset.note === "done" ? replayed : 1 - replayed);
      for (const spinner of leader.querySelectorAll<SVGElement>("[data-spinner]"))
        spinner.style.rotate = `${time * 0.46}deg`;
      const entered = ease(PANELS_MS[0], PANELS_MS[0] + PANELS_IN_MS, time);
      const left = ease(PANELS_MS[1] - PANELS_OUT_MS, PANELS_MS[1], time);
      panels.style.opacity = String(entered - left);
      panels.style.scale = String(0.96 + 0.04 * entered + 0.02 * left);
      for (const line of panels.querySelectorAll<HTMLElement>("[data-line]")) {
        const index = Number(line.dataset.line);
        if (line.dataset.side === "typescript") {
          const scanned = getClamped(0, SCAN_EACH_MS * 2, time - SCAN_MS - index * SCAN_EACH_MS);
          line.style.backgroundColor = `rgb(143 196 255 / ${0.28 * Math.sin(Math.PI * scanned)})`;
          line.style.opacity = String(
            getClamped(0, 300, time - PANELS_MS[0] - PANELS_IN_MS / 2 - index * 80),
          );
        } else {
          const typed = getClamped(0, 480, time - TYPED_MS - index * TYPED_EACH_MS);
          line.style.clipPath = `inset(0 ${(1 - typed) * 100}% 0 0)`;
        }
      }
      const origin = panels.getBoundingClientRect();
      const toStage = STAGE.width / origin.width;
      for (const arrow of panels.querySelectorAll<SVGGElement>("[data-arrow]")) {
        const source = panels.querySelector(
          `[data-side="typescript"] [data-region="${arrow.dataset.arrow}"]`,
        );
        const output = panels.querySelector(
          `[data-side="tla"] [data-region="${arrow.dataset.arrow}"]`,
        );
        const line = output?.closest<HTMLElement>("[data-line]");
        const paths = arrow.querySelectorAll("path");
        if (!source || !output || !line) continue;
        const sourceBox = source.getBoundingClientRect();
        const sourceEnd = source.closest("[data-line]")?.lastElementChild?.getBoundingClientRect();
        const outputBox = output.getBoundingClientRect();
        const fromX = ((sourceEnd ?? sourceBox).right - origin.left) * toStage + 8;
        const fromY = (sourceBox.top + sourceBox.height / 2 - origin.top) * toStage;
        const toX = (outputBox.left - origin.left) * toStage - 10;
        const toY = (outputBox.top + outputBox.height / 2 - origin.top) * toStage;
        const bendX = Math.max(fromX, toX - ARROW_BEND_PX);
        const drawn = getClamped(
          0,
          ARROW_MS,
          time - TYPED_MS - Number(line.dataset.line) * TYPED_EACH_MS + ARROW_MS,
        );
        paths[0].setAttribute(
          "d",
          `M ${fromX} ${fromY} H ${bendX} C ${(bendX + toX) / 2} ${fromY}, ${(bendX + toX) / 2} ${toY}, ${toX} ${toY}`,
        );
        paths[0].setAttribute("stroke-dashoffset", String(1 - drawn));
        paths[0].setAttribute("opacity", String(Math.min(1, drawn * 20)));
        paths[1].setAttribute("transform", `translate(${toX} ${toY})`);
        paths[1].setAttribute("opacity", String(getClamped(0.9, 1, drawn)));
      }
      const soft = focus.getContext("2d");
      soft?.clearRect(0, 0, focus.width, focus.height);
      soft?.drawImage(canvas, 0, 0, focus.width, focus.height);
      focus.style.opacity = String(0.35 + 0.65 * (1 - Math.min(1, (distance - OPEN) / 120)));
      const roll = -5 * (1 - pulled) * (dived > 0 ? 0 : 1) + 3 * dived;
      lens.style.rotate = `${roll}deg`;
      lens.style.scale = String(1 + Math.abs(Math.sin((roll * Math.PI) / 180)) * 1.9);
      glow?.clearRect(0, 0, bloom.width, bloom.height);
      glow?.drawImage(canvas, 0, 0, bloom.width, bloom.height);
      const titled = ease(TITLE_MS[0], TITLE_MS[1], time);
      for (const [name, value] of [
        ["all", passed + failed],
        ["passed", passed],
        ["bugs", failed],
      ] as const) {
        const count = tabs.querySelector(`[data-count="${name}"]`);
        if (count) count.textContent = NUMBER_FORMAT.format(value);
      }
      setTab(time >= DROP_MS[0] ? "bugs" : "all");
      tabs.style.opacity = String(ease(PULL_MS[0], PULL_MS[0] + 600, time) - titled);
      for (const [index, caption] of [...captions.children].entries())
        if (caption instanceof HTMLElement)
          caption.style.opacity = String(
            ease(CAPTIONS[index].from, CAPTIONS[index].from + 250, time) -
              ease(CAPTIONS[index].to - 250, CAPTIONS[index].to, time),
          );
      title.style.opacity = String(titled);
      const pen = words.getContext("2d");
      const frameBox = words.getBoundingClientRect();
      const toCanvas = words.width / frameBox.width;
      pen?.clearRect(0, 0, words.width, words.height);
      for (const holder of [captions, title]) {
        const word = holder.querySelector<HTMLElement>("[data-word]");
        if (!word) continue;
        const isTitle = holder === title;
        const alpha = isTitle
          ? titled
          : ease(CAPTIONS[0].from, CAPTIONS[0].from + 250, time) -
            ease(CAPTIONS[0].to - 250, CAPTIONS[0].to, time);
        if (!pen || alpha <= 0) continue;
        const box = word.getBoundingClientRect();
        const style = getComputedStyle(word);
        const size = Number.parseFloat(style.fontSize);
        pen.font = `${style.fontWeight} ${size}px ${style.fontFamily}`;
        const metrics = pen.measureText(word.textContent);
        const ascent = metrics.fontBoundingBoxAscent;
        const stageScale = STAGE.width / frameBox.width;
        drawExtrudedWord(pen, {
          text: word.textContent.trim(),
          font: pen.font,
          size,
          left: (box.left - frameBox.left) * stageScale,
          baseline:
            (box.top - frameBox.top) * stageScale +
            (box.height * stageScale - ascent - metrics.fontBoundingBoxDescent) / 2 +
            ascent,
          scale: toCanvas / stageScale,
          time,
          lift: isTitle
            ? ease(TITLE_MS[1] - 200, TITLE_MS[1] + 900, time)
            : ease(CAPTIONS[0].from, CAPTIONS[0].from + 1000, time) -
              ease(CAPTIONS[0].to - 900, CAPTIONS[0].to - 200, time),
          alpha,
        });
      }
      canvas.style.opacity = String(1 - 0.97 * titled);
      bloom.style.opacity = String(0.5 * (1 - 0.9 * titled));
      for (const part of dancer.querySelectorAll<SVGElement>("g, path"))
        part.style.animationDelay = `${-Math.max(0, time - TITLE_MS[0])}ms`;
      canvas.dataset.loop = String(LOOP_MS);
      canvas.dataset.rate = "1";
      canvas.dataset.ready = "";
      frame = requestAnimationFrame(paint);
    });
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("pointerdown", startWithSound);
      removeEventListener("keydown", startWithSound);
      removeEventListener("keydown", pressKey);
      removeEventListener("pointermove", notePointer);
      narration.pause();
      root.classList.toggle("dark", wasDark);
    };
  }, []);

  return (
    <main className="group/stage dark fixed inset-0 flex cursor-none items-center data-[active=true]:cursor-auto justify-center overflow-hidden bg-black">
      <div
        style={{ width: STAGE.width, height: STAGE.height, zoom: scale }}
        className="relative shrink-0 overflow-hidden bg-black"
      >
        <div ref={lensRef} className="absolute inset-0">
          <canvas
            ref={canvasRef}
            role="img"
            aria-label="One maze among thousands that TLA-ts checks. The ones that pass drop away and the ones with a bug gather."
            className="absolute inset-0 size-full contrast-[1.15] saturate-[1.3]"
          />
          <div
            ref={leaderRef}
            className="pointer-events-none absolute top-0 left-0 font-sans text-3xl text-[#d6e9ff] opacity-0"
          >
            <svg
              aria-hidden
              className="absolute bottom-0 left-0 overflow-visible text-[#8fc4ff]"
              width="1"
              height="1"
            >
              <path d="M0 0L150 -110H230" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
            <p
              data-note="doing"
              className="absolute bottom-[90px] left-[244px] flex items-center gap-3 whitespace-nowrap"
            >
              <svg data-spinner aria-hidden viewBox="0 0 16 16" className="size-6 text-[#8fc4ff]">
                <path
                  d="M8 1.5a6.5 6.5 0 1 1-6.1 4.2"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              Replaying the path…
            </p>
            <p
              data-note="done"
              className="absolute bottom-[90px] left-[244px] flex items-center gap-3 whitespace-nowrap opacity-0"
            >
              <span className="size-3 rounded-full bg-[#ff5a7e]" />
              The robot reaches the heart
            </p>
          </div>
          <canvas
            ref={bloomRef}
            aria-hidden
            width={480}
            height={270}
            className="pointer-events-none absolute inset-0 size-full mix-blend-screen blur-xl saturate-150"
          />
          <canvas
            ref={focusRef}
            aria-hidden
            width={960}
            height={540}
            className="pointer-events-none absolute inset-0 size-full [mask-image:linear-gradient(to_bottom,black_0%,transparent_36%,transparent_66%,black_100%)] blur-[10px] contrast-[1.15] saturate-[1.3]"
          />
        </div>
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse,transparent_28%,#0003_70%,#0009)]" />
        <div ref={panelsRef} className="pointer-events-none absolute inset-0 opacity-0">
          <div className="absolute inset-0 scale-110 bg-black/75" />
          <CodePanel
            side="typescript"
            lines={TYPESCRIPT_LINES}
            className="top-[270px] left-[20px]"
          />
          <CodePanel side="tla" lines={tlaLines} className="top-[270px] right-[20px]" />
          <svg
            aria-hidden
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="absolute inset-0 size-full"
          >
            {REGIONS.map((region) => (
              <g key={region.name} data-arrow={region.name} stroke={REGION_COLORS[region.name]}>
                <path pathLength={1} strokeDasharray={1} strokeWidth="2.5" />
                <path d="M -9 -5.5 L 0 0 L -9 5.5" strokeWidth="2.25" />
              </g>
            ))}
          </svg>
        </div>
        <svg
          aria-hidden
          className="pointer-events-none absolute inset-0 size-full opacity-[0.14] mix-blend-overlay"
        >
          <filter id="zoom-grain">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.9"
              numOctaves="2"
              stitchTiles="stitch"
            />
            <feColorMatrix type="saturate" values="0" />
          </filter>
          <rect width="100%" height="100%" filter="url(#zoom-grain)" />
        </svg>
        <div
          ref={tabsRef}
          style={{ zoom: 1.9 }}
          className="pointer-events-none absolute inset-x-0 top-0 flex h-28 items-start justify-center bg-linear-to-b from-black via-black/70 to-transparent pt-5 font-sans opacity-0"
        >
          <ToggleGroup.Root label="Mazes" variant="pill" value={tab} onValueChange={setTab}>
            {TABS.map((item) => (
              <ToggleGroup.Item key={item.value} value={item.value}>
                {item.label}
                <span data-count={item.value} className="ml-1 text-faint tabular-nums" />
              </ToggleGroup.Item>
            ))}
          </ToggleGroup.Root>
        </div>
        <div
          ref={captionsRef}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-linear-to-t from-black via-black/70 to-transparent font-sans text-7xl font-medium tracking-tight text-foreground"
        >
          {CAPTIONS.map((caption) => (
            <p
              key={caption.text}
              className={cn(
                "absolute inset-x-0 text-center opacity-0",
                caption.isCentered
                  ? "mx-auto w-[760px] bottom-[414px] bg-[radial-gradient(closest-side,rgb(0_0_0/0.7),rgb(0_0_0/0.45)_60%,transparent)] py-20 text-8xl font-semibold"
                  : "bottom-16 transition-[translate] duration-200 ease-out group-data-[active=true]/stage:-translate-y-16",
              )}
            >
              {caption.text
                .split(/(TLA-ts)/)
                .map((part, index) => ({ part, order: index }))
                .map((piece) =>
                  piece.order % 2 === 1 ? (
                    <span
                      key={piece.order}
                      className="inline-flex items-center gap-[0.2em] font-serif font-normal [&_svg]:size-[0.72em]"
                    >
                      {caption.isCentered && <Logo />}
                      <span
                        data-word={caption.isCentered ? "caption" : undefined}
                        className={cn(caption.isCentered && "text-transparent")}
                      >
                        {piece.part}
                      </span>
                    </span>
                  ) : (
                    piece.part
                  ),
                )}
              {caption.logos.length > 0 && (
                <span className="mt-9 flex items-center justify-center gap-11 text-foreground/50">
                  {caption.logos.map((bug) => (
                    <ProjectLogo key={bug.project} bug={bug} className="size-10" />
                  ))}
                </span>
              )}
            </p>
          ))}
        </div>
        <div
          ref={titleRef}
          className="absolute inset-0 flex flex-col items-center justify-center gap-14 text-foreground opacity-0"
        >
          <div
            ref={dancerRef}
            className="flex items-center gap-9 font-[Arial,Helvetica,sans-serif] text-[184px] leading-none tracking-tight [&_g]:[animation-play-state:paused] [&_path]:[animation-play-state:paused] [&_svg]:size-40"
          >
            <Logo isDancing />
            <span data-word="title" className="font-serif text-transparent">
              TLA-ts
            </span>
          </div>
          <p className="flex items-center gap-5 font-[Arial,Helvetica,sans-serif] text-6xl tracking-tight text-muted-foreground">
            Formally verified
            <TypeScriptMark className="size-16 text-4xl" />
            <span className="text-foreground">TypeScript</span>
          </p>
        </div>
        <p
          ref={hintRef}
          className="absolute top-8 left-10 font-sans text-2xl text-muted-foreground transition-opacity duration-300 ease-out"
        >
          Click for sound
        </p>
        <div
          ref={controlsRef}
          data-controls
          style={{ zoom: 1.6 }}
          className="absolute inset-x-0 bottom-0 flex cursor-auto flex-col gap-2.5 bg-linear-to-t from-black/85 to-transparent px-6 pt-10 pb-4 font-sans opacity-0 transition-opacity duration-200 ease-out focus-within:opacity-100 data-[active=true]:opacity-100"
        >
          <div className="flex items-center gap-1.5">
            <MediaPlayChip
              isPaused={clock.isPaused}
              isWaiting={false}
              onToggle={() => playerRef.current.toggle()}
            />
            <MediaMuteChip audioRef={narrationRef} />
            <MediaClock time={clock.time / 1000} duration={LOOP_MS / 1000} failure={undefined} />
            <div className="ms-auto">
              <MediaChip
                label="Fullscreen"
                onClick={() =>
                  void (document.fullscreenElement
                    ? document.exitFullscreen()
                    : document.documentElement.requestFullscreen())
                }
              >
                <svg
                  aria-hidden
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="size-3.5"
                >
                  <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
                </svg>
              </MediaChip>
            </div>
          </div>
          <MediaSeekBar
            time={clock.time / 1000}
            duration={LOOP_MS / 1000}
            marks={[]}
            isDisabled={false}
            onSeek={(seconds) => playerRef.current.seek(seconds * 1000)}
          />
        </div>
        <canvas
          ref={wordsRef}
          aria-hidden
          width={STAGE.width * 2}
          height={STAGE.height * 2}
          className="pointer-events-none absolute inset-0 size-full"
        />
        <audio
          ref={narrationRef}
          src={`${import.meta.env.BASE_URL}zoom-narration.mp3`}
          loop
          preload="auto"
        />
      </div>
    </main>
  );
};
