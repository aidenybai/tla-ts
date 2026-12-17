import { cubicBezier } from "motion";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { vec } from "@/lib/sandbox-figure";
import {
  ease,
  getCheck,
  getCheckStep,
  getMap,
  getRandom,
  STAGE,
  subscribeToResize,
  TypeScriptMark,
} from "./explainer";
import { Logo } from "./logo";
import { createMazeScene, type PlainBoard } from "./maze-scene";

const LOOP_MS = 20_000;
const PULL_MS = [1400, 8200];
const SORT_MS = [8800, 12_400];
const FLIGHT_MS = 2300;
const DIVE_MS = [12_600, 16_200];
const FOUND_MS = [16_000, 16_500];
const TITLE_MS = [17_600, 18_400];
const PITCH = 9;
const COLUMNS = 60;
const ROWS = 36;
const LAYOUTS = 96;
const GAP_CHANCE = 0.07;
const NEAR = 19;
const FAR = 390;
const LEAN = vec(0, 0.766, 0.643);
const HALF_ANGLE = 0.344;
const DETAIL_DISTANCE = 60;
const FAR_DISTANCE = 110;
const BUG_COLUMNS = 6;
const BLOCK_GAP = 5;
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
    const row = Math.floor(index / COLUMNS) - ROWS / 2;
    const isFirst = column === 0 && row === 0;
    const which = isFirst ? 0 : 1 + Math.floor(random() * (LAYOUTS - 1));
    const turn = random() * Math.PI * 2;
    const throwLength = 4 + random() * 16;
    return {
      which,
      column,
      row,
      hasBug: CHECKS[which].hasBug,
      startMs: isFirst ? 300 : 1300 + Math.hypot(column, row) * 95 + random() * 700,
      stepMs: isFirst ? 150 : 45 + random() * 40,
      thrown: [Math.cos(turn) * throwLength, Math.sin(turn) * throwLength],
      delayMs: random() * (SORT_MS[1] - SORT_MS[0] - FLIGHT_MS),
    };
  });
  const bugs = placed.filter((board) => board.hasBug);
  const passes = placed.filter((board) => !board.hasBug);
  const firstAt = bugs.findIndex((board) => board.column === 0 && board.row === 0);
  const bugRows = Math.ceil(bugs.length / BUG_COLUMNS);
  const middleAt = Math.min(
    bugs.length - 1,
    Math.floor(bugRows / 2) * BUG_COLUMNS + Math.floor(BUG_COLUMNS / 2),
  );
  [bugs[firstAt], bugs[middleAt]] = [bugs[middleAt], bugs[firstAt]];
  const passColumns = COLUMNS - BLOCK_GAP - BUG_COLUMNS;
  const width = COLUMNS;
  const sorted = new Map([
    ...passes.map(
      (board, index) =>
        [
          board,
          [
            (index % passColumns) - width / 2,
            Math.floor(index / passColumns) - Math.ceil(passes.length / passColumns) / 2,
          ],
        ] as const,
    ),
    ...bugs.map(
      (board, index) =>
        [
          board,
          [
            passColumns + BLOCK_GAP + (index % BUG_COLUMNS) - width / 2,
            Math.floor(index / BUG_COLUMNS) - bugRows / 2,
          ],
        ] as const,
    ),
  ]);
  return placed.map((board) => ({
    ...board,
    sorted: (sorted.get(board) ?? [0, 0]).map((place) => place * PACKING),
  }));
})();

const FIRST = BOARDS.find((board) => board.which === 0) ?? BOARDS[0];
const NUMBER_FORMAT = new Intl.NumberFormat("en-US");

export const ExplainerZoom = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bloomRef = useRef<HTMLCanvasElement>(null);
  const countRef = useRef<HTMLParagraphElement>(null);
  const foundRef = useRef<HTMLDivElement>(null);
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
    const count = countRef.current;
    const found = foundRef.current;
    const title = titleRef.current;
    const dancer = dancerRef.current;
    if (!canvas || !bloom || !count || !found || !title || !dancer) return;
    const glow = bloom.getContext("2d");
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    root.classList.add("dark");
    const scene = createMazeScene(canvas, false);
    if (!scene) return;
    const names = CHECKS.map((check) => scene.addLayout(check.map, check.tried));
    const aspect = STAGE.width / STAGE.height;
    const startedAt = performance.now();
    let frame = requestAnimationFrame(function paint(now) {
      const held = new URLSearchParams(location.search).get("at");
      const time = held === null ? Math.max(0, now - startedAt) % LOOP_MS : Number(held);
      const pulled = PULL_EASE(getClamped(PULL_MS[0], PULL_MS[1], time));
      const dived = DIVE_EASE(getClamped(DIVE_MS[0], DIVE_MS[1], time));
      const distance = NEAR * (FAR / NEAR) ** (pulled - dived);
      const reach = distance * HALF_ANGLE;
      const target = vec(
        0.5 + FIRST.sorted[0] * PITCH * dived,
        0,
        0.9 + FIRST.sorted[1] * PITCH * dived + reach * 0.12 * (pulled - dived),
      );
      const isDetailed = distance < DETAIL_DISTANCE;
      const boards: PlainBoard[] = [];
      let checked = 0;
      let states = 0;
      for (const board of BOARDS) {
        const check = CHECKS[board.which];
        const step = getCheckStep(check, time - board.startMs, board.stepMs, false);
        if (time >= board.startMs) states += step.reached;
        if (step.end !== "none") checked += 1;
        const flown = FLIGHT_EASE(
          getClamped(0, FLIGHT_MS, time - SORT_MS[0] - (board === FIRST ? 0 : board.delayMs)),
        );
        const arc = Math.sin(Math.PI * flown);
        const column =
          board.column + (board.sorted[0] - board.column) * flown + board.thrown[0] * arc;
        const row = board.row + (board.sorted[1] - board.row) * flown + board.thrown[1] * arc;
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
          width: 1,
          depth: 1,
          way: isDetailed ? step.way : undefined,
          isNear: isDetailed,
          isFar: distance > FAR_DISTANCE,
        });
      }
      scene.drawPlain(
        {
          eye: vec(target.x, LEAN.y * distance, target.z + LEAN.z * distance),
          target,
          reach,
          fog: [distance * 2.6, distance * 6],
          genie: undefined,
        },
        boards,
        held === null ? now : time,
      );
      glow?.clearRect(0, 0, bloom.width, bloom.height);
      glow?.drawImage(canvas, 0, 0, bloom.width, bloom.height);
      const titled = ease(TITLE_MS[0], TITLE_MS[1], time);
      count.textContent = `${NUMBER_FORMAT.format(checked)} mazes checked · ${NUMBER_FORMAT.format(states)} states`;
      count.style.opacity = String(ease(PULL_MS[0], PULL_MS[0] + 600, time) - titled);
      const over = scene.projectBoard(FIRST.sorted[0], FIRST.sorted[1]);
      found.style.left = `${over.x * STAGE.width}px`;
      found.style.top = `${over.y * STAGE.height - 330}px`;
      found.style.opacity = String(ease(FOUND_MS[0], FOUND_MS[1], time) - titled);
      found.style.scale = String(0.8 + 0.2 * ease(FOUND_MS[0], FOUND_MS[1], time));
      title.style.opacity = String(titled);
      canvas.style.opacity = String(1 - 0.88 * titled);
      for (const part of dancer.querySelectorAll<SVGElement>("g, path"))
        part.style.animationDelay = `${-Math.max(0, time - TITLE_MS[0])}ms`;
      canvas.dataset.loop = String(LOOP_MS);
      canvas.dataset.rate = "1";
      canvas.dataset.ready = "";
      frame = requestAnimationFrame(paint);
    });
    return () => {
      cancelAnimationFrame(frame);
      root.classList.toggle("dark", wasDark);
    };
  }, []);

  return (
    <main className="dark fixed inset-0 flex cursor-none items-center justify-center overflow-hidden bg-black">
      <div
        style={{ width: STAGE.width, height: STAGE.height, zoom: scale }}
        className="relative shrink-0 overflow-hidden bg-black"
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="One maze among thousands that TLA-ts checks, sorted into those that pass and those with a bug."
          className="absolute inset-0 size-full"
        />
        <canvas
          ref={bloomRef}
          aria-hidden
          width={480}
          height={270}
          className="pointer-events-none absolute inset-0 size-full mix-blend-screen blur-2xl brightness-150 saturate-150"
        />
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgb(0_0_0/0.7)_100%)]" />
        <p
          ref={countRef}
          className="absolute top-10 left-12 font-mono text-2xl text-muted-foreground tabular-nums opacity-0"
        />
        <div
          ref={foundRef}
          className="absolute flex -translate-x-1/2 items-center gap-3 rounded-full bg-destructive px-7 py-3 font-sans text-4xl font-medium whitespace-nowrap text-white opacity-0 shadow-[0_0_36px_oklch(62%_0.24_25/0.8)]"
        >
          ✕ heartIsSafe violated
        </div>
        <div
          ref={titleRef}
          className="absolute inset-0 flex flex-col items-center justify-center gap-14 text-foreground opacity-0"
        >
          <div
            ref={dancerRef}
            className="flex items-center gap-9 font-pixel text-[168px] leading-none [&_g]:[animation-play-state:paused] [&_path]:[animation-play-state:paused] [&_svg]:size-40"
          >
            <Logo isDancing />
            TLA-ts
          </div>
          <p className="flex items-center gap-5 font-sans text-6xl font-medium tracking-tight text-muted-foreground">
            Formally verify
            <TypeScriptMark className="size-16 text-4xl" />
            <span className="text-foreground">TypeScript</span>
          </p>
        </div>
      </div>
    </main>
  );
};
