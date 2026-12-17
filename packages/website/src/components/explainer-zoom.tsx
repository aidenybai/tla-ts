import { cubicBezier } from "motion";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ToggleGroup } from "@/components/ui/toggle-group";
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

const LOOP_MS = 20_200;
const PRESENTER_MS = 19_100;
const PULL_MS = [3250, 8700];
const DROP_MS = [8800, 9700];
const DROP_EACH_MS = 450;
const GATHER_MS = [9500, 10_500];
const FLIGHT_MS = 900;
const DIVE_MS = [10_400, 12_900];
const ALONE_MS = [10_700, 11_600];
const REPLAY_MS = 13_400;
const MOVE_MS = 250;
const TITLE_MS = [16_000, 16_600];
const PITCH = 9;
const COLUMNS = 60;
const ROWS = 36;
const LAYOUTS = 96;
const GAP_CHANCE = 0.07;
const NEAR = 19;
const OPEN = 15;
const FAR = 390;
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
      startMs: isFirst ? 300 : 3150 + Math.hypot(column, row) * 75 + random() * 500,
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
  { text: "Tests cannot find all the bugs", from: 2600, to: 4800 },
  { text: "TLA-ts uses formal verification to check every case", from: 5300, to: 8700 },
  { text: "keeps the ones that break", from: 8800, to: 10_100 },
  { text: "Under the hood, TypeScript compiles to TLA+", from: 10_300, to: 13_300 },
  { text: "and every reachable state is checked", from: 13_600, to: TITLE_MS[0] - 200 },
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
  const presenterRef = useRef<HTMLVideoElement>(null);
  const narrationRef = useRef<HTMLAudioElement>(null);
  const [tab, setTab] = useState("all");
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
    const lens = lensRef.current;
    const tabs = tabsRef.current;
    const hint = hintRef.current;
    const presenter = presenterRef.current;
    const narration = narrationRef.current;
    const captions = captionsRef.current;
    const title = titleRef.current;
    const dancer = dancerRef.current;
    if (
      !canvas ||
      !bloom ||
      !focus ||
      !lens ||
      !tabs ||
      !hint ||
      !presenter ||
      !narration ||
      !captions ||
      !title ||
      !dancer
    )
      return;
    const glow = bloom.getContext("2d");
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    root.classList.add("dark");
    const scene = createMazeScene(canvas, false);
    if (!scene) return;
    const names = CHECKS.map((check) => scene.addLayout(check.map, check.tried));
    const aspect = STAGE.width / STAGE.height;
    let startedAt = performance.now();
    const startWithSound = () => {
      startedAt = performance.now();
      narration.currentTime = 0;
      void narration.play();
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
      const time = held === null ? Math.max(0, now - startedAt) % LOOP_MS : Number(held);
      const spoken = Math.min(time, PRESENTER_MS - 50) / 1000;
      if (held !== null) {
        presenter.pause();
        presenter.currentTime = spoken;
      } else if (time >= PRESENTER_MS) presenter.pause();
      else if (presenter.paused || Math.abs(presenter.currentTime - spoken) > 0.25) {
        presenter.currentTime = spoken;
        void presenter.play().catch(() => undefined);
      }
      presenter.style.opacity = String(
        ease(0, 300, time) - ease(PRESENTER_MS - 400, PRESENTER_MS, time),
      );
      const pulled = PULL_EASE(getClamped(PULL_MS[0], PULL_MS[1], time));
      const dived = DIVE_EASE(getClamped(DIVE_MS[0], DIVE_MS[1], time));
      const from = dived > 0 ? NEAR : OPEN;
      const distance = from * (FAR / from) ** (pulled - dived);
      const reach = distance * HALF_ANGLE;
      const target = vec(
        0.5 + FIRST.gathered[0] * PITCH * dived,
        0,
        0.9 + FIRST.gathered[1] * PITCH * dived + reach * 0.12 * (pulled - dived),
      );
      const isDetailed = distance < DETAIL_DISTANCE;
      const boards: PlainBoard[] = [];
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
      scene.drawPlain(
        {
          eye: vec(
            target.x + Math.sin(time / 2900) * distance * 0.09,
            LEAN.y * distance,
            target.z + LEAN.z * distance,
          ),
          target,
          reach,
          fog: [distance * 2.6, distance * 6],
          genie: undefined,
        },
        boards,
        held === null ? now : time,
      );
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
      canvas.style.opacity = String(1 - 0.97 * titled);
      bloom.style.opacity = String(1 - 0.9 * titled);
      for (const part of dancer.querySelectorAll<SVGElement>("g, path"))
        part.style.animationDelay = `${-Math.max(0, time - TITLE_MS[0])}ms`;
      canvas.dataset.loop = String(LOOP_MS);
      canvas.dataset.rate = "1";
      canvas.dataset.ready = "";
      frame = requestAnimationFrame(paint);
    });
    return () => {
      cancelAnimationFrame(frame);
      presenter.pause();
      removeEventListener("pointerdown", startWithSound);
      removeEventListener("keydown", startWithSound);
      narration.pause();
      root.classList.toggle("dark", wasDark);
    };
  }, []);

  return (
    <main className="dark fixed inset-0 flex cursor-none items-center justify-center overflow-hidden bg-black">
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
          <canvas
            ref={bloomRef}
            aria-hidden
            width={480}
            height={270}
            className="pointer-events-none absolute inset-0 size-full mix-blend-screen blur-xl brightness-125 saturate-200 opacity-75"
          />
          <canvas
            ref={focusRef}
            aria-hidden
            width={960}
            height={540}
            className="pointer-events-none absolute inset-0 size-full [mask-image:linear-gradient(to_bottom,black_0%,transparent_36%,transparent_66%,black_100%)] blur-[10px] contrast-[1.15] saturate-[1.3]"
          />
        </div>
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_50%,rgb(0_0_0/0.78)_100%)]" />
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
          className="pointer-events-none absolute inset-x-0 top-5 flex justify-center font-sans opacity-0"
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
          className="pointer-events-none absolute inset-x-0 bottom-0 h-72 bg-linear-to-t from-black via-black/70 to-transparent font-sans text-6xl font-medium tracking-tight text-foreground"
        >
          {CAPTIONS.map((caption) => (
            <p
              key={caption.text}
              className="absolute right-0 bottom-16 left-[360px] text-center opacity-0"
            >
              {caption.text
                .split(/(TLA-ts)/)
                .map((part, index) => ({ part, order: index }))
                .map((piece) =>
                  piece.order % 2 === 1 ? (
                    <span key={piece.order} className="font-serif font-normal">
                      {piece.part}
                    </span>
                  ) : (
                    piece.part
                  ),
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
            TLA-ts
          </div>
          <p className="flex items-center gap-5 font-[Arial,Helvetica,sans-serif] text-6xl tracking-tight text-muted-foreground">
            Formally verify
            <TypeScriptMark className="size-16 text-4xl" />
            <span className="text-foreground">TypeScript</span>
          </p>
        </div>
        <video
          ref={presenterRef}
          aria-hidden
          muted
          playsInline
          preload="auto"
          className="pointer-events-none absolute bottom-0 left-6 h-[640px] w-auto opacity-0 [filter:drop-shadow(4px_0_0_white)_drop-shadow(-4px_0_0_white)_drop-shadow(0_4px_0_white)_drop-shadow(0_-4px_0_white)_drop-shadow(0_18px_30px_rgb(0_0_0/0.6))]"
        >
          <source
            src={`${import.meta.env.BASE_URL}zoom-me.mov`}
            type='video/quicktime; codecs="hvc1"'
          />
          <source src={`${import.meta.env.BASE_URL}zoom-me.webm`} type="video/webm" />
        </video>
        <p
          ref={hintRef}
          className="absolute top-8 right-10 font-sans text-2xl text-muted-foreground transition-opacity duration-300 ease-out"
        >
          Click for sound
        </p>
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
