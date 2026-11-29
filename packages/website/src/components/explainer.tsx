import { Play } from "@phosphor-icons/react";
import { cubicBezier } from "motion";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { examples } from "virtual:site-data";
import { vec } from "@/lib/sandbox-figure";
import { Code } from "./code";
import { createMazeScene, MAZE_MAP, type PlainBoard, type Tried } from "./maze-scene";

const EXAMPLE = examples[0];

const STAGE = { width: 1920, height: 1080 };
const LOOP_MS = 16_000;
// The play button over the first board is pressed at this moment, and the board's check starts.
const PRESS_MS = 2600;
// The code leaves, and the board crosses to the left of the stage.
const CROSS_MS = [3000, 4600];
// The first board stretches and boards shoot out of it to their places, as the camera draws back.
const WARP_MS = [5200, 8100];
const TITLE_MS = [12_800, 13_700];
// How long a board takes to reach its place, and how much later each board farther off leaves.
const FLIGHT_MS = 850;
const WAVE_MS = 120;
// A board in flight is this many times as long as it is wide when it leaves, and is followed by
// this many smaller boards, each this part of the flight behind the one before.
const STREAK = 4;
const ECHOES = 3;
const ECHO_LAG = 0.09;
const WARP_EASE = cubicBezier(0.42, 0, 0.16, 1);
const FLIGHT_EASE = cubicBezier(0.22, 1, 0.36, 1);
const STEP_MS = 170;
// The part of a step the robot spends moving to its square.
const GLIDE = 0.75;
// The steps a board rests on what its check found before it starts over.
const REST_STEPS = 12;
const SIZE = 7;
const START = { x: 0, y: 6 };
const MOVES = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];
const LAYOUTS = 32;
// The camera looks down over the plain from in front of it. It starts `near` and ends `far`, and
// the first board stands this part of the stage's width from the middle at each moment.
const CAMERA = {
  near: 18.5,
  far: 74,
  lean: vec(0, 0.766, 0.643),
  halfAngle: 0.344,
  besideCode: 0.27,
  alone: -0.2,
  amongMany: -0.37,
};
// The places the boards leave for: to the right of the first board, in rows before and behind it.
const PLACES = Array.from({ length: 9 }, (_column, column) =>
  Array.from({ length: 7 }, (_row, row) => ({ column: column + 1, row: row - 3 })),
).flat();

const ease = (from: number, to: number, time: number) => {
  const part = Math.min(1, Math.max(0, (time - from) / (to - from)));
  return part * part * (3 - 2 * part);
};

const subscribeToResize = (onChange: () => void) => {
  addEventListener("resize", onChange);
  return () => removeEventListener("resize", onChange);
};

const getRandom = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    const mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    const again = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((again ^ (again >>> 14)) >>> 0) / 4_294_967_296;
  };
};

// A board of its own: the first is the example's, and each other has a heart somewhere else,
// walls round it that may leave a gap, and a few blocks in the way.
const getMap = (index: number) => {
  if (index === 0) return MAZE_MAP.map((row) => [...row]);
  const random = getRandom(index);
  const heart = { x: 2 + Math.floor(random() * 4), y: 1 + Math.floor(random() * 4) };
  const map = Array.from({ length: SIZE }, () => Array.from({ length: SIZE }, () => "."));
  for (const down of [-1, 0, 1])
    for (const across of [-1, 0, 1])
      if ((across === 0) !== (down === 0) || random() < 0.6)
        map[heart.y + down][heart.x + across] = "#";
  if (random() < 0.55) {
    const gap = MOVES[Math.floor(random() * MOVES.length)];
    map[heart.y + gap[1]][heart.x + gap[0]] = ".";
  }
  for (let block = 0; block < 4; block++) {
    const x = Math.floor(random() * SIZE);
    const y = Math.floor(random() * SIZE);
    if (Math.max(Math.abs(x - heart.x), Math.abs(y - heart.y)) > 1) map[y][x] = "#";
  }
  map[heart.y][heart.x] = "o";
  map[START.y][START.x] = ".";
  return map;
};

// The check of a board, as TLA-ts makes it: every square a move reaches, nearest first, until a
// move reaches the heart or there is no square left.
const getCheck = (map: string[][]) => {
  const tried: Tried[] = [{ square: START, parent: -1 }];
  const seen = new Set([`${START.x} ${START.y}`]);
  for (let index = 0; index < tried.length; index++)
    for (const move of MOVES) {
      const square = { x: tried[index].square.x + move[0], y: tried[index].square.y + move[1] };
      const kind = map[square.y]?.[square.x];
      if (kind === undefined || kind === "#" || seen.has(`${square.x} ${square.y}`)) continue;
      seen.add(`${square.x} ${square.y}`);
      tried.push({ square, parent: index });
      if (kind === "o") return { tried, hasBug: true };
    }
  return { tried, hasBug: false };
};

const LAYOUT_LIST = Array.from({ length: LAYOUTS }, (_value, index) => {
  const map = getMap(index);
  const squares = map.flatMap((row, y) => row.map((kind, x) => ({ x, y, kind })));
  return {
    map: map.map((row) => row.join("")),
    heart: squares.find((square) => square.kind === "o") ?? START,
    ...getCheck(map),
  };
});

// A board's check at a moment after it started: where the robot is and what it has reached.
const getStep = (which: number, since: number) => {
  const layout = LAYOUT_LIST[which];
  const tried = layout.tried;
  const last = tried.length - 1;
  const step = since < 0 ? 0 : Math.floor(since / STEP_MS) % (tried.length + REST_STEPS);
  const isResting = step > last;
  const index = Math.min(step, last);
  const glide = since < 0 ? 1 : Math.min(1, (since % STEP_MS) / STEP_MS / GLIDE);
  const moved = isResting ? 1 : glide * glide * (3 - 2 * glide);
  const to = tried[index].square;
  const from = tried[index].parent === -1 ? to : tried[tried[index].parent].square;
  return {
    player: { x: from.x + (to.x - from.x) * moved, y: from.y + (to.y - from.y) * moved },
    hop: Math.sin(Math.PI * moved) * 0.22,
    yaw: Math.atan2(to.x - from.x, to.y - from.y),
    reached: index + 1,
    way: index > 0 ? index : undefined,
    end: isResting ? (layout.hasBug ? ("bug" as const) : ("pass" as const)) : ("none" as const),
    isHeartTaken: layout.hasBug && index === last && moved >= 1,
  };
};

// Sixteen seconds of TLA-ts checking mazes, on a 1920 by 1080 stage that fits the window, to
// record. The example's code stands beside its board, the play button over the board is pressed,
// the board crosses the stage alone, and then boards leave it for a plain of others, each with
// its own heart and walls, before the title.
export const Explainer = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const codeRef = useRef<HTMLDivElement>(null);
  const playRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<SVGSVGElement>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLParagraphElement>(null);
  const scale = useSyncExternalStore(
    subscribeToResize,
    () => Math.min(innerWidth / STAGE.width, innerHeight / STAGE.height),
    () => 1,
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const code = codeRef.current;
    const play = playRef.current;
    const pointer = pointerRef.current;
    const title = titleRef.current;
    const caption = captionRef.current;
    if (!canvas || !code || !play || !pointer || !title || !caption) return;
    // The clip is on the dark theme, whatever theme the page was left in.
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    root.classList.add("dark");
    const scene = createMazeScene(canvas, LAYOUT_LIST[0].map);
    if (!scene) return;
    const names = LAYOUT_LIST.map((layout) => scene.addLayout(layout.map, layout.tried));
    // ?at=4000 holds the loop at one moment, for a still.
    const held = new URLSearchParams(location.search).get("at");
    const startedAt = performance.now();
    let frame = requestAnimationFrame(function paint(now) {
      // A frame's time can be a moment before the clock read that started the loop.
      const time = held === null ? Math.max(0, now - startedAt) % LOOP_MS : Number(held);
      const crossed = ease(CROSS_MS[0], CROSS_MS[1], time);
      const warped = WARP_EASE(
        Math.min(1, Math.max(0, (time - WARP_MS[0]) / (WARP_MS[1] - WARP_MS[0]))),
      );
      // The first board stretches as the boards burst out of it, and springs back.
      const burst = Math.sin(Math.PI * Math.min(1, Math.max(0, (time - WARP_MS[0]) / 480)));
      const distance = CAMERA.near * (CAMERA.far / CAMERA.near) ** warped;
      const reach = distance * CAMERA.halfAngle;
      const beside =
        CAMERA.besideCode +
        (CAMERA.alone - CAMERA.besideCode) * crossed +
        (CAMERA.amongMany - CAMERA.alone) * warped;
      const target = vec(0.5 - beside * 2 * reach * (STAGE.width / STAGE.height), 0, 0.9);
      const boards: PlainBoard[] = [
        {
          layout: names[0],
          column: 0,
          row: 0,
          lift: 0,
          size: 1,
          stretch: 1 + 0.6 * burst,
          isNear: true,
          ...getStep(0, time - PRESS_MS),
        },
      ];
      for (const [index, place] of PLACES.entries()) {
        const since = time - WARP_MS[0] - Math.hypot(place.column, place.row) * WAVE_MS;
        if (since < 0) continue;
        const which = 1 + ((index * 7) % (LAYOUTS - 1));
        const step = getStep(which, since - FLIGHT_MS);
        for (let echo = since < FLIGHT_MS ? ECHOES : 0; echo >= 0; echo--) {
          const flown = Math.min(1, since / FLIGHT_MS) - echo * ECHO_LAG;
          if (flown <= 0) continue;
          const landed = FLIGHT_EASE(flown);
          boards.push({
            ...step,
            layout: names[which],
            column: place.column * landed,
            row: place.row * landed,
            lift: (1 - landed) * 0.3,
            size: (0.1 + 0.9 * flown ** 3) * 0.8 ** echo,
            stretch: 1 + (STREAK - 1) * (1 - flown) ** 2,
            way: distance < 40 ? step.way : undefined,
            isNear: distance < 40,
          });
        }
      }
      scene.drawPlain(
        {
          eye: vec(target.x, CAMERA.lean.y * distance, target.z + CAMERA.lean.z * distance),
          target,
          reach,
          fog: [distance * 1.6, distance * 4],
        },
        boards,
        now,
      );
      const titled = ease(TITLE_MS[0], TITLE_MS[1], time);
      canvas.style.opacity = String(1 - titled);
      title.style.opacity = String(titled);
      const captioned = ease(WARP_MS[1] - 900, WARP_MS[1] - 200, time);
      caption.style.opacity = String(captioned - titled);
      caption.style.translate = `0 ${24 * (1 - captioned)}px`;
      code.style.opacity = String(1 - ease(CROSS_MS[0], CROSS_MS[0] + 600, time));
      code.style.translate = `${-160 * crossed}px 0`;
      const pressed = ease(PRESS_MS - 140, PRESS_MS, time) - ease(PRESS_MS, PRESS_MS + 160, time);
      play.style.opacity = String(1 - ease(PRESS_MS + 120, PRESS_MS + 420, time));
      play.style.scale = String(
        1 - 0.12 * pressed + 0.25 * ease(PRESS_MS + 120, PRESS_MS + 420, time),
      );
      const arrived = ease(900, PRESS_MS - 250, time);
      pointer.style.opacity = String(
        ease(700, 1000, time) - ease(PRESS_MS + 300, PRESS_MS + 600, time),
      );
      pointer.style.translate = `${300 * (1 - arrived)}px ${260 * (1 - arrived)}px`;
      pointer.style.scale = String(1 - 0.14 * pressed);
      canvas.dataset.ready = "";
      frame = requestAnimationFrame(paint);
    });
    return () => {
      cancelAnimationFrame(frame);
      root.classList.toggle("dark", wasDark);
    };
  }, []);

  return (
    <main className="dark fixed inset-0 flex cursor-none items-center justify-center overflow-hidden bg-card">
      <div
        style={{ width: STAGE.width, height: STAGE.height, zoom: scale }}
        className="relative shrink-0 overflow-hidden"
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="A maze whose robot makes the moves TLA-ts tries, and then a plain of mazes."
          className="absolute inset-0 size-full"
        />
        <div ref={codeRef} className="absolute inset-y-0 left-16 flex items-center">
          <div className="w-[520px] zoom-[1.8]">
            <Code.Root source={EXAMPLE.typescript}>
              <Code.Content />
            </Code.Root>
          </div>
        </div>
        <div
          ref={playRef}
          className="absolute top-1/2 left-[77%] flex size-40 -translate-1/2 items-center justify-center rounded-full border-2 border-[oklch(40%_0.1_152)] bg-linear-to-b from-[oklch(58%_0.13_152)] to-[oklch(49%_0.12_152)] text-white shadow-[inset_0_2px_0_rgb(255_255_255/0.3),0_12px_40px_rgb(0_0_0/0.45)]"
        >
          <Play weight="fill" className="ml-2 size-20" />
        </div>
        <svg
          ref={pointerRef}
          aria-hidden
          viewBox="0 0 24 24"
          className="absolute top-[calc(50%+1rem)] left-[calc(77%+1rem)] size-16 origin-top-left fill-white stroke-black drop-shadow-lg"
        >
          <path d="M4 2 L4 19 L8.5 15 L11.5 21.5 L14 20.3 L11 14 L17 14 Z" strokeWidth={1.2} />
        </svg>
        <p
          ref={captionRef}
          className="absolute inset-x-0 bottom-0 bg-linear-to-t from-card via-card/85 to-transparent pt-32 pb-14 text-center font-sans text-5xl font-medium tracking-tight text-foreground"
        >
          Check all edge cases
        </p>
        <div
          ref={titleRef}
          className="absolute inset-0 flex flex-col items-center justify-center gap-10 text-foreground"
        >
          <p className="font-sans text-9xl font-medium tracking-tight">
            Formally verify TypeScript
          </p>
          <p className="font-pixel text-6xl text-muted-foreground">TLA-ts</p>
        </div>
      </div>
    </main>
  );
};
