import { cn } from "cn";
import { cubicBezier } from "motion";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { npmBugs } from "virtual:bugs";
import { compilations } from "virtual:compilations";
import { examples, featuredBugs } from "virtual:site-data";
import {
  MediaChip,
  MediaClock,
  MediaMuteChip,
  MediaPlayChip,
  MediaSeekBar,
} from "@/components/media-controls";
import { getHighlightColors } from "@/lib/highlight-colors";
import { LOGO_PATH } from "@/lib/logo";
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
const TEASER_MS = 5000;
const TEASER_PULLED_MS = 3200;
const TEASER_LOST_MS = [3100, 3700];
const TEASER_DARK_MS = [3750, 4050];
const TAPE = { width: 960, height: 540, slice: 6 };
const SNOW = { width: 192, height: 108 };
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
  const scattered = Array.from({ length: COLUMNS * ROWS }, (_value, index) => {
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
  const spare = scattered.filter((board) => board.hasBug && board.which !== 0);
  const surplus = new Set(spare.slice(0, (spare.length + 1) % BUG_COLUMNS));
  const safe = CHECKS.findIndex((check) => !check.hasBug);
  const placed = scattered.map((board) =>
    surplus.has(board) ? { ...board, which: safe, hasBug: false } : board,
  );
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
    from: -250,
    to: 6750,
    isCentered: true,
    logos: [],
  },
  {
    text: "1,000+ bugs found in open source",
    from: 6900,
    to: 11_250,
    isCentered: false,
    logos: [
      ...featuredBugs.filter(
        (bug, index) => featuredBugs.findIndex((other) => other.project === bug.project) === index,
      ),
      ...npmBugs.filter((bug) => bug.project === "Zod").slice(0, 1),
    ],
  },
  {
    text: "Turns your app code into TLA+",
    from: 11_450,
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
            className="-mx-2 block min-h-10 rounded-sm px-2 font-mono text-[26px] leading-[46px] whitespace-pre"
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

const HALO = { width: 960, height: 540, reach: 60, feather: 22 };

const createTitleStencil = (captions: HTMLElement) => {
  const mark = captions.querySelector("svg");
  const word = mark?.parentElement?.lastChild;
  const stencil = document.createElement("canvas");
  const brush = stencil.getContext("2d");
  if (!mark || !word || !brush) return undefined;
  stencil.width = HALO.width;
  stencil.height = HALO.height;
  const stage = captions.getBoundingClientRect();
  const zoom = stage.width / STAGE.width;
  const range = document.createRange();
  range.selectNodeContents(word);
  const letters = range.getBoundingClientRect();
  const logo = mark.getBoundingClientRect();
  const style = getComputedStyle(mark.parentElement);
  brush.scale(HALO.width / STAGE.width, HALO.width / STAGE.width);
  brush.translate(-stage.left / zoom, STAGE.height - stage.bottom / zoom);
  brush.fillStyle = "#fff";
  brush.strokeStyle = "#fff";
  brush.shadowColor = "#fff";
  brush.shadowBlur = HALO.feather;
  brush.lineJoin = "round";
  brush.lineWidth = HALO.reach;
  brush.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const text = word.textContent ?? "";
  const metrics = brush.measureText(text);
  const baseline =
    letters.top / zoom +
    (letters.height / zoom - metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2 +
    metrics.fontBoundingBoxAscent;
  brush.strokeText(text, letters.left / zoom, baseline);
  brush.fillText(text, letters.left / zoom, baseline);
  const cell = logo.width / zoom / 9;
  brush.translate(logo.left / zoom, logo.top / zoom);
  brush.scale(cell, cell);
  brush.lineWidth = HALO.reach / cell;
  const outline = new Path2D(LOGO_PATH);
  brush.stroke(outline);
  brush.fill(outline);
  return stencil;
};

interface ZoomProps {
  /** Plays a five-second cut: the pull back over the mazes, then the name. */
  isTeaser: boolean;
}

export const ExplainerZoom = (props: ZoomProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bloomRef = useRef<HTMLCanvasElement>(null);
  const focusRef = useRef<HTMLCanvasElement>(null);
  const haloRef = useRef<HTMLCanvasElement>(null);
  const shadeRef = useRef<HTMLDivElement>(null);
  const tapeRef = useRef<HTMLCanvasElement>(null);
  const osdRef = useRef<HTMLDivElement>(null);
  const lensRef = useRef<HTMLDivElement>(null);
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
  const captionsRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const dancerRef = useRef<HTMLDivElement>(null);
  const scale = useSyncExternalStore(
    subscribeToResize,
    () => Math.min(innerWidth / STAGE.width, innerHeight / STAGE.height),
    () => 1,
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const bloom = bloomRef.current;
    const focus = focusRef.current;
    const halo = haloRef.current;
    const shade = shadeRef.current;
    const tape = tapeRef.current;
    const osd = osdRef.current;
    const lens = lensRef.current;
    const hint = hintRef.current;
    const leader = leaderRef.current;
    const panels = panelsRef.current;
    const controls = controlsRef.current;
    const narration = narrationRef.current;
    const captions = captionsRef.current;
    const title = titleRef.current;
    const dancer = dancerRef.current;
    if (
      !canvas ||
      !bloom ||
      !focus ||
      !halo ||
      !shade ||
      !tape ||
      !osd ||
      !lens ||
      !hint ||
      !leader ||
      !panels ||
      !controls ||
      !narration ||
      !captions ||
      !title ||
      !dancer
    )
      return;
    const glow = bloom.getContext("2d");
    const mist = halo.getContext("2d");
    const reel = tape.getContext("2d");
    const plate = document.createElement("canvas");
    plate.width = TAPE.width;
    plate.height = TAPE.height;
    const dye = plate.getContext("2d");
    const snow = document.createElement("canvas");
    snow.width = SNOW.width;
    snow.height = SNOW.height;
    const flakes = snow.getContext("2d");
    const fuzz = new ImageData(SNOW.width, SNOW.height);
    const counter = osd.querySelector("[data-counter]");
    let stencil: HTMLCanvasElement | undefined;
    void document.fonts.ready.then(() => {
      stencil = createTitleStencil(captions);
    });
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
    const isTeaser = props.isTeaser;
    const loop = isTeaser ? TEASER_MS : LOOP_MS;
    const hasControls = !isTeaser && query.get("controls") !== "0" && query.get("at") === null;
    controls.hidden = !hasControls;
    const seek = (to: number) => {
      const next = ((to % loop) + loop) % loop;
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
    if (!isTeaser) {
      addEventListener("pointerdown", startWithSound);
      addEventListener("keydown", startWithSound);
    }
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
      const played =
        held === null ? (pausedAt ?? Math.max(0, now - startedAt) % loop) : Number(held);
      shownAt = played;
      const time = isTeaser
        ? Math.min(PULL_MS[1], (played * PULL_MS[1]) / TEASER_PULLED_MS)
        : played;
      const isActive = String(pausedAt !== undefined || now - movedAt < IDLE_MS);
      controls.dataset.active = isActive;
      if (controls.parentElement?.parentElement)
        controls.parentElement.parentElement.dataset.active = String(
          hasControls && isActive === "true",
        );
      if (
        hasControls &&
        (Math.abs(played - clockAt) >= 100 || (pausedAt !== undefined) !== isClockPaused)
      ) {
        clockAt = played;
        isClockPaused = pausedAt !== undefined;
        setClock({ time: played, isPaused: isClockPaused });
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
      const spread = 1 + Math.abs(Math.sin((roll * Math.PI) / 180)) * 1.9;
      lens.style.scale = String(spread);
      const named = 1 - ease(CAPTIONS[0].to - 250, CAPTIONS[0].to, time);
      halo.style.opacity = String(0.6 * named);
      shade.style.opacity = String(1 - named);
      if (mist && stencil && named > 0) {
        mist.globalCompositeOperation = "source-over";
        mist.fillRect(0, 0, halo.width, halo.height);
        mist.drawImage(canvas, 0, 0, halo.width, halo.height);
        mist.globalCompositeOperation = "destination-in";
        mist.translate(halo.width / 2, halo.height / 2);
        mist.rotate((-roll * Math.PI) / 180);
        mist.scale(1 / spread, 1 / spread);
        mist.drawImage(stencil, -halo.width / 2, -halo.height / 2);
        mist.resetTransform();
      }
      glow?.clearRect(0, 0, bloom.width, bloom.height);
      glow?.drawImage(canvas, 0, 0, bloom.width, bloom.height);
      const titled = isTeaser
        ? ease(TEASER_DARK_MS[0], TEASER_DARK_MS[1] + 200, played)
        : ease(TITLE_MS[0], TITLE_MS[1], time);
      if (isTeaser && reel && dye && flakes) {
        const lost = ease(TEASER_LOST_MS[0], TEASER_LOST_MS[1], played);
        const flicker = getRandom(Math.floor(played / 42) + 1);
        const band = ((played * 0.22) % (TAPE.height + 160)) - 80;
        reel.globalAlpha = 1;
        reel.globalCompositeOperation = "source-over";
        reel.fillStyle = "#000";
        reel.fillRect(0, 0, TAPE.width, TAPE.height);
        for (let pass = 0; pass < 2; pass++) {
          dye.globalCompositeOperation = "source-over";
          dye.fillStyle = "#000";
          dye.fillRect(0, 0, TAPE.width, TAPE.height);
          dye.drawImage(canvas, 0, 0, TAPE.width, TAPE.height);
          dye.globalCompositeOperation = "multiply";
          dye.fillStyle = pass === 0 ? "#f00" : "#0ff";
          dye.fillRect(0, 0, TAPE.width, TAPE.height);
          reel.globalCompositeOperation = "lighter";
          for (let top = 0; top < TAPE.height; top += TAPE.slice)
            reel.drawImage(
              plate,
              0,
              top,
              TAPE.width,
              TAPE.slice,
              (pass === 0 ? 3 : -3) * (1 + 4 * lost) +
                (Math.abs(top - band) < 44 ? 12 * Math.sin(top * 0.3 + played * 0.02) : 0) +
                (top > TAPE.height - 20 ? 40 * flicker() - 12 : 0) +
                lost * 90 * (flicker() - 0.5),
              top,
              TAPE.width,
              TAPE.slice,
            );
        }
        reel.globalCompositeOperation = "source-over";
        reel.fillStyle = "#fff";
        for (let streak = 0; streak < 4; streak++) {
          reel.globalAlpha = flicker() < 0.4 ? 0.35 : 0;
          reel.fillRect(flicker() * TAPE.width, flicker() * TAPE.height, 30 + flicker() * 220, 2);
        }
        if (lost > 0) {
          for (let index = 0; index < fuzz.data.length; index += 4) {
            const gray = flicker() * 255;
            fuzz.data[index] = gray;
            fuzz.data[index + 1] = gray;
            fuzz.data[index + 2] = gray;
            fuzz.data[index + 3] = 255;
          }
          flakes.putImageData(fuzz, 0, 0);
          reel.globalAlpha = lost;
          reel.imageSmoothingEnabled = false;
          reel.drawImage(snow, 0, 0, TAPE.width, TAPE.height);
        }
        reel.globalAlpha = ease(TEASER_DARK_MS[0], TEASER_DARK_MS[1], played);
        reel.fillStyle = "#000";
        reel.fillRect(0, 0, TAPE.width, TAPE.height);
        osd.style.opacity = String(1 - ease(TEASER_DARK_MS[0], TEASER_DARK_MS[1], played));
        if (counter) counter.textContent = `0:00:0${Math.floor(played / 1000)}`;
      }
      for (const [index, caption] of [...captions.children].entries())
        if (caption instanceof HTMLElement)
          caption.style.opacity = String(
            ease(CAPTIONS[index].from, CAPTIONS[index].from + 250, time) -
              ease(CAPTIONS[index].to - 250, CAPTIONS[index].to, time),
          );
      title.style.opacity = String(titled);
      canvas.style.opacity = String(1 - 0.97 * titled);
      bloom.style.opacity = String(0.5 * (1 - 0.9 * titled));
      for (const part of dancer.querySelectorAll<SVGElement>("g, path"))
        part.style.animationDelay = `${-Math.max(0, isTeaser ? played - TEASER_DARK_MS[0] : time - TITLE_MS[0])}ms`;
      canvas.dataset.loop = String(loop);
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
  }, [props.isTeaser]);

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
            ref={tapeRef}
            hidden={!props.isTeaser}
            aria-hidden
            width={TAPE.width}
            height={TAPE.height}
            className="pointer-events-none absolute inset-0 size-full blur-[0.7px] contrast-[1.1] saturate-[1.25]"
          />
          <canvas
            ref={bloomRef}
            aria-hidden
            width={480}
            height={270}
            className="pointer-events-none absolute inset-0 size-full mix-blend-screen blur-xl saturate-150"
          />
          <canvas
            ref={haloRef}
            hidden={props.isTeaser}
            aria-hidden
            width={HALO.width}
            height={HALO.height}
            className="pointer-events-none absolute inset-0 size-full blur-sm contrast-[1.15] saturate-[1.3]"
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
          hidden={!props.isTeaser}
          className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(to_bottom,rgb(0_0_0/0.28)_0_2px,transparent_2px_5px)]"
        />
        <div
          ref={osdRef}
          hidden={!props.isTeaser}
          className="pointer-events-none absolute inset-0 font-mono text-5xl tracking-widest text-white [text-shadow:3px_0_#f00a,-3px_0_#0ffa]"
        >
          <p className="absolute top-16 left-24">PLAY ▶</p>
          <p data-counter className="absolute bottom-16 left-24 tabular-nums" />
        </div>
        <div
          ref={shadeRef}
          hidden={props.isTeaser}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-linear-to-t from-black via-black/70 to-transparent opacity-0"
        />
        <div
          ref={captionsRef}
          hidden={props.isTeaser}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-72 font-sans text-7xl font-medium tracking-tight text-foreground"
        >
          {CAPTIONS.map((caption) => (
            <p
              key={caption.text}
              className={cn(
                "absolute inset-x-0 text-center opacity-0",
                caption.isCentered
                  ? "bottom-[450px] text-[180px] leading-none font-semibold"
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
                      className={cn(
                        "relative inline-flex items-center gap-[0.2em] font-serif font-normal [&_svg]:size-[0.72em]",
                        caption.isCentered &&
                          "[filter:drop-shadow(0_0_4px_rgb(0_0_0/0.6))_drop-shadow(0_4px_16px_rgb(0_0_0/0.5))]",
                      )}
                    >
                      {caption.isCentered && <Logo />}
                      {piece.part}
                    </span>
                  ) : (
                    piece.part
                  ),
                )}
              {caption.logos.length > 0 &&
                ["left", "right"].map((side) => (
                  <span
                    key={side}
                    className={cn(
                      "absolute bottom-[500px] flex translate-y-1/2 flex-col items-start gap-10 text-[32px] leading-none font-normal tracking-normal text-foreground/60",
                      side === "left" ? "left-32" : "right-32",
                    )}
                  >
                    {caption.logos
                      .filter((_bug, index) => (index % 2 === 0) === (side === "left"))
                      .map((bug) => (
                        <span key={bug.project} className="flex items-center gap-4">
                          <ProjectLogo bug={bug} className="size-9" />
                          {bug.project}
                        </span>
                      ))}
                  </span>
                ))}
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
            <span hidden={props.isTeaser} className="font-serif">
              TLA-ts
            </span>
          </div>
          <p
            className={cn(
              "flex items-center gap-5 font-[Arial,Helvetica,sans-serif] text-6xl tracking-tight text-muted-foreground",
              props.isTeaser && "hidden",
            )}
          >
            Formally verified
            <TypeScriptMark className="size-16 text-4xl" />
            <span className="text-foreground">TypeScript</span>
          </p>
        </div>
        <p
          ref={hintRef}
          className={cn(
            "absolute top-8 left-10 font-sans text-2xl text-muted-foreground transition-opacity duration-300 ease-out",
            props.isTeaser && "hidden",
          )}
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
