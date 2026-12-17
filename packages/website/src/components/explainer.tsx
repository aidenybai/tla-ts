import { IconTriangleFill } from "@pierre/icons";
import { cn } from "cn";
import { cubicBezier } from "motion";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { compilations } from "virtual:compilations";
import { examples } from "virtual:site-data";
import { getHighlightColors } from "@/lib/highlight-colors";
import type { Source, Token } from "@/lib/site-data";
import { vec } from "@/lib/sandbox-figure";
import { Code } from "./code";
import { Logo } from "./logo";
import { createMazeScene, MAZE_MAP, type PlainBoard, type Tried } from "./maze-scene";

const EXAMPLE = examples[0];
// Breaks a line of code before `text`, and indents the rest under it.
const breakBefore = (line: Token[], text: string, indent: string): Token[][] => {
  const at = line
    .map((token) => token.content)
    .join("")
    .indexOf(text);
  const rows: Token[][] = [[], [{ content: indent, style: {} }]];
  let passed = 0;
  for (const token of line) {
    const cut = Math.min(Math.max(at - passed, 0), token.content.length);
    if (cut > 0) rows[0].push({ ...token, content: token.content.slice(0, cut) });
    if (cut < token.content.length) rows[1].push({ ...token, content: token.content.slice(cut) });
    passed += token.content.length;
  }
  return at === -1 ? [line] : rows;
};

// The part of the example a small clip has room to show at a size that reads: its move and its
// check, with the two lines too long for the clip broken where a formatter would break them.
export const SNIPPET = {
  ...EXAMPLE.typescript,
  lines: EXAMPLE.typescript.lines
    .slice(
      EXAMPLE.typescript.code.split("\n").findIndex((line) => line.startsWith("export const move")),
    )
    .flatMap((line) =>
      breakBefore(line, "return;", "    ").flatMap((row) => breakBefore(row, "MAP[y][x]", "  ")),
    ),
};
// How many times its size on the site the code is drawn.
const CODE_ZOOM = 2.63;
export const STAGE = { width: 1920, height: 1080 };
const LOOP_MS = 28_000;
// The play button over the first board is pressed at this moment, and the board's check starts.
const PRESS_MS = 2600;
// The code leaves, and the board crosses to the left of the stage.
const CROSS_MS = [3000, 4600];
// The first board stretches and boards shoot out of it to their places, as the camera draws back.
const WARP_MS = [5200, 8400];
// The code comes back beside the plain, and an arrow runs from its check to each board near it.
const RETURN_MS = [7400, 8300];
const ARROWS_MS = 8600;
// The arrow hops to the next board this often, and each arrow fades once the next has left.
const HOP_MS = 60;
// Once the boards are checked, the clip cuts to how TLA-ts checks them, and cuts again to the
// states it checks.
const COMPILED_MS = [12_400, 12_420];
// The TLA+ file's head shows this long after the plain dims, and its end this long after.
const HEAD_MS = 300;
const TAIL_MS = 4100;
// The TLA+ gives way to every state its check reaches, each a board of its own in a tree, which
// pours out of the first over this long after it shows. Then each is checked, from the first on,
// and the one that breaks the check is named.
const SEARCHED_MS = [17_200, 17_220];
const SPREAD_MS = [100, 3000];
const CHECKED_MS = [2800, 3900];
const TITLE_MS = [22_500, 23_400];
// The plain of other boards pours out of the first board's side as a genie: the ground slides out
// of the mouth for the first part of the warp, and its sides straighten over the last part.
const POUR = [0, 1];
const UNBEND = [0.3, 1];
// The mouth is the first board's far side. The sides bend over this much of the plain past it.
const GENIE = { from: [0.5, 0.5], mouth: 3.5, bend: 44, length: 112, narrow: 0.08 };
const WARP_EASE = cubicBezier(0.42, 0, 0.16, 1);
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
  near: 19,
  far: 70,
  lean: vec(0, 0.766, 0.643),
  halfAngle: 0.344,
  besideCode: 0.275,
  alone: -0.2,
  amongMany: -0.1,
};
// The places the boards leave for: to the right of the first board, in rows before and behind it.
// They widen a row at a time from the first board, so the plain fans out of it.
const PLACES = Array.from({ length: 12 }, (_column, column) =>
  Array.from({ length: 9 }, (_row, row) => ({ column: column + 1, row: row - 4 })),
)
  .flat()
  .filter((place) => Math.abs(place.row) <= place.column);

// The boards an arrow runs to: the first, and then the ones nearest it.
const POINTED = [
  { column: 0, row: 0 },
  ...PLACES.filter((place) => place.column <= 6 && Math.abs(place.row) <= 4).sort(
    (first, second) => first.column - second.column || first.row - second.row,
  ),
];

export const ease = (from: number, to: number, time: number) => {
  const part = Math.min(1, Math.max(0, (time - from) / (to - from)));
  return part * part * (3 - 2 * part);
};

export const subscribeToResize = (onChange: () => void) => {
  addEventListener("resize", onChange);
  return () => removeEventListener("resize", onChange);
};

export const getRandom = (seed: number) => {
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
export const getMap = (index: number, gapChance: number) => {
  if (index === 0) return MAZE_MAP.map((row) => [...row]);
  const random = getRandom(index);
  const heart = { x: 2 + Math.floor(random() * 4), y: 1 + Math.floor(random() * 4) };
  const map = Array.from({ length: SIZE }, () => Array.from({ length: SIZE }, () => "."));
  for (const down of [-1, 0, 1])
    for (const across of [-1, 0, 1])
      if ((across === 0) !== (down === 0) || random() < 0.6)
        map[heart.y + down][heart.x + across] = "#";
  if (random() < gapChance) {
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
export const getCheck = (map: string[][]) => {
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
  const map = getMap(index, 0.55);
  const squares = map.flatMap((row, y) => row.map((kind, x) => ({ x, y, kind })));
  return {
    map: map.map((row) => row.join("")),
    heart: squares.find((square) => square.kind === "o") ?? START,
    ...getCheck(map),
  };
});

// The lines of the example's TLA+ the clip has room for, by how each starts, with a gap between
// the module's head, its two definitions and its start.
const TLA_PARTS = [
  ["---- MODULE", "EXTENDS", "VARIABLE"],
  ["move("],
  ["heartIsSafe =="],
  ["Init =="],
];

// The two declarations the clip links from the TypeScript to the TLA+, each in its own colour: the
// rows of each, by how its first row starts and how many rows it runs to, and how long after the
// plain dims its link starts. A link boxes the TypeScript, draws its arrow across, and then
// shows the TLA+.
const LINK_COLORS = getHighlightColors(["move", "heartIsSafe"]);
const LINKS = [
  { name: "move", from: "export const move", fromRows: 8, to: "move(", toRows: 2, at: 900 },
  {
    name: "heartIsSafe",
    from: "export const heartIsSafe",
    fromRows: 2,
    to: "heartIsSafe ==",
    toRows: 2,
    at: 2900,
  },
];

interface RowsBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  rows: HTMLElement[];
}

// The box round the rows of a declaration in a pane of code, on the stage.
const getRowsBox = (
  pane: Element,
  start: string,
  count: number,
  stage: DOMRect,
): RowsBox | undefined => {
  const rows = [...pane.querySelectorAll<HTMLElement>("[data-line]")];
  const first = rows.findIndex((row) => row.textContent.startsWith(start));
  const last = rows[first + count - 1];
  if (first === -1 || !last) return undefined;
  const top = rows[first].getBoundingClientRect();
  const bottom = last.getBoundingClientRect();
  const toStage = STAGE.width / stage.width;
  return {
    left: (top.left - stage.left) * toStage,
    right: (top.right - stage.left) * toStage,
    top: (top.top - stage.top) * toStage,
    bottom: (bottom.bottom - stage.top) * toStage,
    rows: rows.slice(first, first + count),
  };
};

const placeBox = (box: Element | undefined, rows: RowsBox, opacity: number) => {
  if (!(box instanceof HTMLElement)) return;
  box.style.left = `${rows.left + 14}px`;
  box.style.top = `${rows.top - 6}px`;
  box.style.width = `${rows.right - rows.left - 28}px`;
  box.style.height = `${rows.bottom - rows.top + 12}px`;
  box.style.opacity = String(opacity);
};

// How many times as fast as its timeline the clip plays, its narration with it.
const RATE = 1.1;
// The example's TLA+ loads apart from the page, as the home page's does. The clips show the
// lines of it that its parts name, with the two definitions broken after their `==`.
export const useTla = () => {
  const [tla, setTla] = useState<Source>();
  useEffect(() => {
    void compilations[EXAMPLE.fileName]?.().then((compiled) => {
      const written = compiled.tla.code.split("\n");
      const lines = TLA_PARTS.flatMap((part, index) => [
        ...(index === 0 ? [] : [[]]),
        ...part.flatMap((start) => {
          const at = written.findIndex((line) => line.startsWith(start));
          return at === -1
            ? []
            : breakBefore(compiled.tla.lines[at], " model'", " ").flatMap((row) =>
                breakBefore(row, " ApplyTo(NativeCheck", " "),
              );
        }),
      ]);
      setTla({ code: compiled.tla.code, lines });
    });
  }, []);
  return tla;
};

interface PanelProps {
  mark: ReactNode;
  name: string;
  children: ReactNode;
}

// A file of code: its name over its lines.
export const Panel = (props: PanelProps) => (
  <div className="flex h-[560px] w-[870px] flex-col">
    <div className="flex h-20 shrink-0 items-center gap-4 px-8 font-mono text-3xl text-muted-foreground">
      {props.mark}
      {props.name}
    </div>
    <div className="relative min-h-0 flex-1 px-8 py-7">{props.children}</div>
  </div>
);

interface TypeScriptMarkProps {
  className: string;
}

// The blue square with TS in its corner that marks a TypeScript file.
export const TypeScriptMark = (props: TypeScriptMarkProps) => (
  <span
    aria-hidden
    className={cn(
      "flex shrink-0 items-end justify-end rounded-[12%] bg-[#3178c6] pr-[0.14em] pb-[0.06em] font-sans leading-none font-bold tracking-tight text-white",
      props.className,
    )}
  >
    TS
  </span>
);

// The first board's check as a tree: each state under the state whose move reached it, over the
// middle of the states its own moves reach. The states with no next state take a column each.
// The first board's check as a tree across the plain: each state a board, a column past the state
// whose move reached it. The branch of a state that leads to the most states runs on in its row,
// and its other branches stand over and under it in turn, each as near as the states already
// placed leave room for, so that the tree is balanced about its first state.
const TREE = (() => {
  const tried = LAYOUT_LIST[0].tried;
  const getChildren = (index: number) =>
    tried.flatMap((state, child) => (state.parent === index ? [child] : []));
  const getSize = (index: number): number =>
    1 + getChildren(index).reduce((size, child) => size + getSize(child), 0);
  const columns = tried.map(() => 0);
  const offsets = tried.map(() => 0);
  // Places the states a state leads to, and returns how far over and under its row they reach
  // at each column on from it.
  const place = (index: number, column: number): { over: number[]; under: number[] } => {
    columns[index] = column;
    const children = getChildren(index).sort((first, second) => getSize(second) - getSize(first));
    const over = [0];
    const under = [0];
    for (const [rank, child] of children.entries()) {
      const reach = place(child, column + 1);
      const isUnder =
        rank > 0 && under.length + Math.max(...under) <= over.length + Math.max(...over);
      const near = isUnder ? under : over;
      const inner = isUnder ? reach.over : reach.under;
      const outer = isUnder ? reach.under : reach.over;
      const gap =
        rank === 0
          ? 0
          : Math.max(...inner.map((extent, step) => (near[step + 1] ?? -1) + extent + 1));
      offsets[child] = isUnder ? gap : -gap;
      for (const [step, extent] of outer.entries())
        near[step + 1] = Math.max(near[step + 1] ?? 0, gap + extent);
      if (rank === 0)
        for (const [step, extent] of inner.entries())
          (isUnder ? over : under)[step + 1] = Math.max(
            (isUnder ? over : under)[step + 1] ?? 0,
            extent,
          );
    }
    return { over, under };
  };
  const reach = place(0, 0);
  const rows = tried.map(() => 0);
  for (const [index, state] of tried.entries())
    if (state.parent !== -1) rows[index] = rows[state.parent] + offsets[index];
  // The middle of the tree stands in the middle of the plain.
  const middle = (Math.max(...reach.under) - Math.max(...reach.over)) / 2;
  // The states on the way to the last one, which reached the heart.
  const way = new Set<number>();
  for (let index = tried.length - 1; index !== -1; index = tried[index].parent) way.add(index);
  return {
    nodes: tried.map((state, index) => ({
      column: columns[index],
      row: rows[index] - middle,
      parent: state.parent,
      isOnWay: way.has(index),
    })),
    columns: Math.max(...columns),
    rootRow: -middle,
  };
})();
// The tree pours out of the first state's side as the plain pours out of the first board's.
const TREE_GENIE = {
  from: [0.5, TREE.rootRow * 9 + 0.5],
  mouth: 3.5,
  bend: 40,
  length: TREE.columns * 9 + 4,
  narrow: 0.08,
};

// Where a point of the tree's ground stands once the genie has moved it, and how far out of the
// mouth it is, as the vertex shader has it.
const pourPoint = (x: number, z: number, poured: number, bent: number) => {
  const beyond = x - TREE_GENIE.from[0] - TREE_GENIE.mouth;
  if (beyond <= 0) return { x, z, along: 1 };
  const along = beyond - poured * TREE_GENIE.length;
  const past = Math.max(along, 0);
  const open = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, past / TREE_GENIE.bend));
  const width = 1 + (TREE_GENIE.narrow + (1 - TREE_GENIE.narrow) * open - 1) * bent;
  return {
    x: TREE_GENIE.from[0] + TREE_GENIE.mouth + past,
    z: TREE_GENIE.from[1] + (z - TREE_GENIE.from[1]) * width,
    along,
  };
};

// The arrow keys, laid out as a keyboard has them, each with the move it makes.
const KEYS = [
  { name: "up", glyph: "↑", move: [0, -1], className: "col-start-2" },
  { name: "left", glyph: "←", move: [-1, 0], className: "col-start-1" },
  { name: "down", glyph: "↓", move: [0, 1], className: "" },
  { name: "right", glyph: "→", move: [1, 0], className: "" },
];

// A key's cap is drawn as this many slices, one over the next and each a little smaller, which
// gives it sides that slope in to its top.
const KEY_SLICES = Array.from({ length: 13 }, (_slice, index) => index);

// The key of the move a board's robot is in the middle of at a moment after its check started.
const getPressedKey = (which: number, since: number) => {
  const tried = LAYOUT_LIST[which].tried;
  const step = Math.floor(since / STEP_MS);
  if (since < 0 || step >= tried.length || (since % STEP_MS) / STEP_MS > GLIDE) return undefined;
  const to = tried[step];
  if (to.parent === -1) return undefined;
  const from = tried[to.parent].square;
  return KEYS.find(
    (key) => key.move[0] === to.square.x - from.x && key.move[1] === to.square.y - from.y,
  )?.name;
};

// A board's check at a moment after it started: where the robot is and what it has reached.
interface Check {
  tried: Tried[];
  hasBug: boolean;
}

export const getCheckStep = (layout: Check, since: number, stepMs: number, isRepeated: boolean) => {
  const tried = layout.tried;
  const last = tried.length - 1;
  const steps = since < 0 ? 0 : Math.floor(since / stepMs);
  const step = isRepeated ? steps % (tried.length + REST_STEPS) : steps;
  const isResting = step > last;
  const index = Math.min(step, last);
  const glide = since < 0 ? 1 : Math.min(1, (since % stepMs) / stepMs / GLIDE);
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

const getStep = (which: number, since: number, isRepeated: boolean) =>
  getCheckStep(LAYOUT_LIST[which], since, STEP_MS, isRepeated);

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
  const captionRef = useRef<HTMLDivElement>(null);
  const checkerRef = useRef<HTMLDivElement>(null);
  const arrowsRef = useRef<SVGSVGElement>(null);
  const marksRef = useRef<HTMLDivElement>(null);
  const keysRef = useRef<HTMLDivElement>(null);
  const bloomRef = useRef<HTMLCanvasElement>(null);
  const narrationRef = useRef<HTMLAudioElement>(null);
  const hintRef = useRef<HTMLParagraphElement>(null);
  const dancerRef = useRef<HTMLDivElement>(null);
  const languageRef = useRef<HTMLDivElement>(null);
  const linksRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const violationRef = useRef<HTMLDivElement>(null);
  const branchesRef = useRef<SVGSVGElement>(null);
  const tla = useTla();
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
    const arrows = arrowsRef.current;
    const marks = marksRef.current;
    const keys = keysRef.current;
    const bloom = bloomRef.current;
    if (!canvas || !code || !play || !pointer || !title || !caption || !arrows || !marks || !keys)
      return;
    const narration = narrationRef.current;
    const hint = hintRef.current;
    const dancer = dancerRef.current;
    const language = languageRef.current;
    const links = linksRef.current;
    const tree = treeRef.current;
    const violation = violationRef.current;
    const branches = branchesRef.current;
    if (
      !bloom ||
      !narration ||
      !hint ||
      !dancer ||
      !language ||
      !links ||
      !tree ||
      !violation ||
      !branches
    )
      return;
    const glow = bloom.getContext("2d");
    // The clip is on the dark theme, whatever theme the page was left in.
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    root.classList.add("dark");
    const scene = createMazeScene(canvas, false);
    if (!scene) return;
    const names = LAYOUT_LIST.map((layout) => scene.addLayout(layout.map, layout.tried));
    // ?at=4000 holds the loop at one moment, for a still.
    let startedAt = performance.now();
    // A browser plays sound only once the page has been clicked or a key pressed, so the first of
    // either starts the clip over with its narration.
    const startWithSound = () => {
      startedAt = performance.now();
      narration.currentTime = 0;
      narration.playbackRate = RATE;
      void narration.play();
      hint.style.opacity = "0";
      removeEventListener("pointerdown", startWithSound);
      removeEventListener("keydown", startWithSound);
    };
    addEventListener("pointerdown", startWithSound);
    addEventListener("keydown", startWithSound);
    let frame = requestAnimationFrame(function paint(now) {
      // Read each frame, so that a recorder can step the clip through its moments.
      const held = new URLSearchParams(location.search).get("at");
      // A frame's time can be a moment before the clock read that started the loop.
      const time = held === null ? (Math.max(0, now - startedAt) * RATE) % LOOP_MS : Number(held);
      // The narration follows the clip round its loop, and stays silent on a held moment.
      if (held !== null) narration.pause();
      else if (!narration.paused && Math.abs(narration.currentTime - time / 1000) > 0.3)
        narration.currentTime = time / 1000;
      if (held !== null) hint.style.opacity = "0";
      // The logo dances from the moment the title shows, in step with the clip.
      for (const part of dancer.querySelectorAll<SVGElement>("g, path"))
        part.style.animationDelay = `${-Math.max(0, time - TITLE_MS[0])}ms`;
      const crossed = ease(CROSS_MS[0], CROSS_MS[1], time);
      const warped = WARP_EASE(
        Math.min(1, Math.max(0, (time - WARP_MS[0]) / (WARP_MS[1] - WARP_MS[0]))),
      );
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
          pours: [1, 0],
          width: 1,
          depth: 1,
          isNear: true,
          isFar: false,
          ...getStep(
            0,
            time >= ARROWS_MS + 0.6 * HOP_MS ? Number.MAX_SAFE_INTEGER : time - PRESS_MS,
            false,
          ),
        },
      ];
      const warping = Math.min(1, Math.max(0, (time - WARP_MS[0]) / (WARP_MS[1] - WARP_MS[0])));
      // The plain pours out fast and settles slowly, with no stop before its sides straighten.
      const poured = (1 - Math.min(1, warping / POUR[1])) ** 3;
      if (time >= WARP_MS[0])
        for (const [index, place] of PLACES.entries()) {
          const which = 1 + ((index * 7) % (LAYOUTS - 1));
          // A board's check starts as it comes out of the mouth.
          const out = (place.column * 9 - GENIE.mouth) / GENIE.length;
          // The arrow's arrival ends a board's check where it stands.
          const hop = POINTED.indexOf(place);
          const isReached = hop > 0 && time >= ARROWS_MS + (hop + 0.6) * HOP_MS;
          const step = getStep(
            which,
            isReached
              ? Number.MAX_SAFE_INTEGER
              : time - WARP_MS[0] - (WARP_MS[1] - WARP_MS[0]) * POUR[1] * (1 - out),
            false,
          );
          boards.push({
            ...step,
            layout: names[which],
            column: place.column,
            row: place.row,
            pours: [1, 0],
            width: 1,
            depth: 1,
            way: distance < 40 ? step.way : undefined,
            isNear: distance < 40,
            isFar: false,
          });
        }
      const searched = ease(SEARCHED_MS[0], SEARCHED_MS[1], time);
      const stated = time - SEARCHED_MS[0];
      const spread = ease(SPREAD_MS[0], SPREAD_MS[1], stated);
      const tried = LAYOUT_LIST[0].tried;
      const treePoured = (1 - spread) ** 3;
      const treeBent = 1 - ease(0.3, 1, spread) ** 2;
      if (stated < 0) {
        scene.drawPlain(
          {
            eye: vec(target.x, CAMERA.lean.y * distance, target.z + CAMERA.lean.z * distance),
            target,
            reach,
            fog: [distance * 1.6, distance * 4],
            genie: {
              ...GENIE,
              poured,
              bent: 1 - ease(UNBEND[0], UNBEND[1], warping) ** 2,
            },
          },
          boards,
          held === null ? now : time,
        );
      } else {
        // Every state of the check is a board, with the robot where that state has it and the
        // way it took there. The camera draws back from the first as the tree pours out, keeping
        // it at the left of the stage.
        const far = 22 * (88 / 22) ** WARP_EASE(spread);
        const span = far * CAMERA.halfAngle;
        const middle = vec(
          0.5 + 0.43 * WARP_EASE(spread) * 2 * span * (STAGE.width / STAGE.height),
          0,
          TREE.rootRow * 9 + 0.9 + (-3 - TREE.rootRow * 9) * WARP_EASE(spread),
        );
        const checked = ease(CHECKED_MS[0], CHECKED_MS[1], stated) * (TREE.columns + 1);
        scene.drawPlain(
          {
            eye: vec(middle.x, CAMERA.lean.y * far, middle.z + CAMERA.lean.z * far),
            target: middle,
            reach: span,
            fog: [far * 1.6, far * 4],
            genie: { ...TREE_GENIE, poured: treePoured, bent: treeBent },
          },
          tried.map((state, index): PlainBoard => {
            const from = state.parent === -1 ? state.square : tried[state.parent].square;
            const node = TREE.nodes[index];
            return {
              layout: names[0],
              column: node.column,
              row: node.row,
              pours: [1, 0],
              width: 1,
              depth: 1,
              player: state.square,
              hop: 0,
              yaw: Math.atan2(state.square.x - from.x, state.square.y - from.y),
              reached: index + 1,
              way: index > 0 ? index : undefined,
              end: checked <= node.column ? "none" : index === tried.length - 1 ? "bug" : "pass",
              isHeartTaken: index === tried.length - 1,
              isNear: true,
              isFar: false,
            };
          }),
          held === null ? now : time,
        );
      }
      glow?.clearRect(0, 0, bloom.width, bloom.height);
      glow?.drawImage(canvas, 0, 0, bloom.width, bloom.height);
      const titled = ease(TITLE_MS[0], TITLE_MS[1], time);
      // The plain stays behind the title, dimmed and out of focus.
      const compiled = ease(COMPILED_MS[0], COMPILED_MS[1], time);
      // The plain dims under the slides, and the states that follow them show in full.
      const lit = searched - titled;
      canvas.style.opacity = String(
        (1 - 0.88 * compiled) * (1 - ease(SEARCHED_MS[0] - 20, SEARCHED_MS[0], time)) +
          lit +
          0.12 * titled,
      );
      canvas.style.filter = `blur(${11 * compiled * (1 - searched) + 10 * titled}px)`;
      bloom.style.opacity = String(0.75 * (1 - compiled + lit));
      language.style.opacity = String(compiled - searched);
      tree.style.opacity = String(searched - titled);
      const found = ease(CHECKED_MS[1], CHECKED_MS[1] + 400, stated);
      // A branch runs from each state to the state its move reached, once that state is out of the
      // mouth, and the branches on the way to the heart turn red with it.
      for (const [index, node] of TREE.nodes.entries()) {
        const branch = branches.children[index];
        if (!(branch instanceof SVGPathElement) || node.parent === -1 || stated < 0) continue;
        const parent = TREE.nodes[node.parent];
        const start = pourPoint(parent.column * 9 + 4, parent.row * 9 + 0.5, treePoured, treeBent);
        const end = pourPoint(node.column * 9 - 3, node.row * 9 + 0.5, treePoured, treeBent);
        const from = scene.projectBoard((start.x - 0.5) / 9, (start.z - 0.5) / 9);
        const to = scene.projectBoard((end.x - 0.5) / 9, (end.z - 0.5) / 9);
        const bend = ((to.x - from.x) * STAGE.width) / 2;
        branch.setAttribute(
          "d",
          `M${from.x * STAGE.width} ${from.y * STAGE.height} C${from.x * STAGE.width + bend} ${from.y * STAGE.height} ${to.x * STAGE.width - bend} ${to.y * STAGE.height} ${to.x * STAGE.width} ${to.y * STAGE.height}`,
        );
        branch.style.opacity = String(Math.min(1, Math.max(0, end.along / 4)));
        branch.style.color =
          node.isOnWay && found > 0 ? "oklch(66% 0.24 25)" : "oklch(52% 0.01 260)";
      }
      violation.style.opacity = String(found);
      violation.style.scale = String(0.8 + 0.2 * found);
      const since = time - COMPILED_MS[0];
      const linkedRows = new Set<HTMLElement>();
      // Each declaration is boxed in its colour on both sides, and joined by an arrow, once the
      // TLA+ of it is written.
      const frameBox = canvas.getBoundingClientRect();
      const panes = language.querySelectorAll("[data-pane]");
      for (const [index, link] of LINKS.entries()) {
        const from = panes[0] && getRowsBox(panes[0], link.from, link.fromRows, frameBox);
        const to = panes[1] && getRowsBox(panes[1], link.to, link.toRows, frameBox);
        const arrow = links.children[index * 3 + 2];
        if (!from || !to || !(arrow instanceof SVGElement)) continue;
        const present = compiled - searched;
        const boxed = ease(link.at, link.at + 350, since);
        const drawn = ease(link.at + 300, link.at + 850, since);
        const written = ease(link.at + 750, link.at + 1150, since);
        placeBox(links.children[index * 3], from, boxed * present);
        placeBox(links.children[index * 3 + 1], to, written * present);
        for (const row of to.rows) {
          linkedRows.add(row);
          row.style.opacity = String(written);
        }
        const start = { x: from.right - 8, y: (from.top + from.bottom) / 2 };
        const end = { x: to.left + 4, y: (to.top + to.bottom) / 2 };
        const bend = (end.x - start.x) / 2;
        arrow
          .querySelector(":scope > path")
          ?.setAttribute(
            "d",
            `M${start.x} ${start.y} C${start.x + bend} ${start.y} ${end.x - bend} ${end.y} ${end.x} ${end.y}`,
          );
        arrow.style.strokeDashoffset = String(1 - drawn);
        // The arrow's head waits for its line to reach it.
        arrow.style.setProperty("--head", drawn > 0.95 ? "1" : "0");
        arrow.style.opacity = String(Math.min(1, drawn * 5) * present);
      }
      // The rest of the TLA+ file frames the two definitions: its head first, and its end last.
      const others = [...language.querySelectorAll<HTMLElement>("[data-tla] [data-line]")].filter(
        (row) => !linkedRows.has(row),
      );
      for (const [index, row] of others.entries())
        row.style.opacity = String(
          0.55 * ease(0, 400, since - (index < others.length / 2 ? HEAD_MS : TAIL_MS)),
        );
      const centre = scene.projectBoard(0, 0);
      play.style.left = `${centre.x * STAGE.width}px`;
      play.style.top = `${centre.y * STAGE.height}px`;
      pointer.style.left = `${centre.x * STAGE.width + 16}px`;
      pointer.style.top = `${centre.y * STAGE.height + 16}px`;
      title.style.opacity = String(titled);
      const back = ease(RETURN_MS[0], RETURN_MS[1], time) - compiled;
      const stage = canvas.getBoundingClientRect();
      const checker = checkerRef.current?.getBoundingClientRect();
      for (const [index, place] of POINTED.entries()) {
        const arrow = arrows.children[index + 1];
        const mark = marks.children[index];
        if (!(arrow instanceof SVGPathElement) || !(mark instanceof HTMLElement) || !checker)
          continue;
        const to = scene.projectBoard(place.column, place.row);
        arrow.style.opacity = "0";
        const board = boards[index === 0 ? 0 : PLACES.indexOf(place) + 1];
        const isDone = board !== undefined && board.end !== "none";
        mark.style.left = `${to.x * STAGE.width + 62}px`;
        mark.style.top = `${to.y * STAGE.height - 54}px`;
        mark.style.opacity = String(isDone ? ease(RETURN_MS[0], RETURN_MS[1], time) - compiled : 0);
        mark.style.scale = isDone ? "1" : "0.4";
        mark.dataset.end = board?.end ?? "none";
        mark.textContent = board?.end === "bug" ? "✕" : "✓";
      }
      const sweep = arrows.children[1];
      if (sweep instanceof SVGPathElement && checker) {
        const hop = Math.min(POINTED.length - 1, Math.max(0, (time - ARROWS_MS) / HOP_MS));
        const from = POINTED[Math.floor(hop)];
        const next = POINTED[Math.min(POINTED.length - 1, Math.floor(hop) + 1)];
        const near = scene.projectBoard(from.column, from.row);
        const far = scene.projectBoard(next.column, next.row);
        const start = {
          x: ((checker.right - stage.left) / stage.width) * STAGE.width + 28,
          y: ((checker.top + checker.height / 2 - stage.top) / stage.height) * STAGE.height,
        };
        const end = {
          x: (near.x + (far.x - near.x) * (hop % 1)) * STAGE.width - 84,
          y: (near.y + (far.y - near.y) * (hop % 1)) * STAGE.height,
        };
        const run = end.x - start.x;
        sweep.setAttribute(
          "d",
          `M${start.x} ${start.y} C${start.x + run * 0.75} ${start.y} ${end.x - run * 0.35} ${end.y} ${end.x} ${end.y}`,
        );
        sweep.style.strokeDashoffset = "0";
        sweep.style.opacity = String(
          ease(0, 200, time - ARROWS_MS) *
            (1 - ease(0, 300, time - ARROWS_MS - POINTED.length * HOP_MS)) *
            back,
        );
      }
      const captioned = ease(RETURN_MS[0], RETURN_MS[1], time);
      caption.style.opacity = String(captioned - compiled);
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
      // The keys stand under the first board until the others pour out of it.
      // The keys stand under the first board until the others pour out of it.
      const under = scene.projectBoard(0, 0.52);
      keys.style.left = `${under.x * STAGE.width}px`;
      keys.style.top = `${Math.min(under.y * STAGE.height - 14, STAGE.height - 244)}px`;
      keys.style.opacity = String(ease(300, 800, time) - ease(WARP_MS[0] - 500, WARP_MS[0], time));
      const pressedKey = getPressedKey(0, time - PRESS_MS);
      for (const key of keys.querySelectorAll<HTMLElement>("[data-key]"))
        key.dataset.pressed = String(key.dataset.key === pressedKey);
      // The build's renderer reads how long the clip's timeline is, and how fast it plays.
      canvas.dataset.loop = String(LOOP_MS);
      canvas.dataset.rate = String(RATE);
      canvas.dataset.ready = "";
      frame = requestAnimationFrame(paint);
    });
    return () => {
      cancelAnimationFrame(frame);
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
        <canvas
          ref={canvasRef}
          role="img"
          aria-label="A maze whose robot makes the moves TLA-ts tries, and then a plain of mazes."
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
        <div
          ref={codeRef}
          className="absolute inset-y-0 left-20 flex flex-col items-start justify-center pb-10"
        >
          <div className="flex h-20 items-center gap-5">
            <TypeScriptMark className="size-14 text-3xl" />
            <span className="font-mono text-4xl text-muted-foreground">maze.ts</span>
          </div>
          <div
            style={{ zoom: CODE_ZOOM, width: 1110 / CODE_ZOOM }}
            className="relative *:rounded-none *:bg-transparent *:p-0 *:shadow-none"
          >
            <Code.Root source={SNIPPET}>
              <Code.Content />
            </Code.Root>
          </div>
        </div>
        <div
          ref={playRef}
          className="absolute flex size-40 -translate-1/2 items-center justify-center rounded-full border-2 border-[oklch(40%_0.1_152)] bg-linear-to-b from-[oklch(58%_0.13_152)] to-[oklch(49%_0.12_152)] text-white shadow-[inset_0_2px_0_rgb(255_255_255/0.3),0_0_70px_oklch(60%_0.16_152/0.55)]"
        >
          <IconTriangleFill className="ml-2 size-16 rotate-90" />
        </div>
        <svg
          ref={pointerRef}
          aria-hidden
          viewBox="0 0 24 24"
          className="absolute size-16 origin-top-left fill-black stroke-white drop-shadow-[0_3px_5px_rgb(0_0_0/0.6)]"
        >
          <path
            d="M3 2 L3 18.2 L6.9 14.6 L9.5 20.6 L12 19.5 L9.4 13.6 L14.7 13.6 Z"
            strokeWidth={1.3}
            strokeLinejoin="round"
          />
        </svg>
        <svg
          ref={arrowsRef}
          aria-hidden
          viewBox={`0 0 ${STAGE.width} ${STAGE.height}`}
          className="absolute inset-0 size-full fill-none stroke-[oklch(74%_0.15_250)] drop-shadow-[0_0_14px_oklch(70%_0.18_250/0.9)]"
        >
          <defs>
            <marker
              id="explainer-arrow"
              viewBox="0 0 10 10"
              refX={8}
              refY={5}
              markerWidth={5}
              markerHeight={5}
              orient="auto"
            >
              <path
                d="M1 1 L9 5 L1 9"
                className="fill-none stroke-[oklch(70%_0.16_250)]"
                strokeWidth={2}
              />
            </marker>
          </defs>
          {POINTED.map((place) => (
            <path
              key={`${place.column} ${place.row}`}
              pathLength={1}
              strokeWidth={6}
              strokeLinecap="round"
              strokeDasharray={1}
              markerEnd="url(#explainer-arrow)"
              className="opacity-0"
            />
          ))}
        </svg>
        <div ref={keysRef} className="absolute -translate-x-1/2 perspective-[1100px]">
          <div className="grid rotate-x-[16deg] grid-cols-3 gap-2 rounded-[22px] bg-[#0c0c0e] p-3 shadow-[inset_0_0_0_2px_rgb(255_255_255/0.06)] transform-3d">
            {KEYS.map((key) => (
              <span
                key={key.name}
                data-key={key.name}
                className={cn(
                  "group relative size-[92px] transform-3d [--travel:1] data-[pressed=true]:[--travel:0.35]",
                  key.className,
                )}
              >
                {KEY_SLICES.map((slice) => (
                  <span
                    key={slice}
                    style={{
                      inset: slice * 0.55,
                      transform: `translateZ(calc(${slice * 2.4}px * var(--travel)))`,
                      backgroundColor: `oklch(${20 + slice * 1.2}% 0.006 270)`,
                    }}
                    className="absolute rounded-[15px] transition-transform duration-75 ease-out"
                  />
                ))}
                <span
                  style={{
                    inset: KEY_SLICES.length * 0.55,
                    transform: `translateZ(calc(${KEY_SLICES.length * 2.4}px * var(--travel)))`,
                  }}
                  className="absolute flex items-center justify-center rounded-[13px] bg-[radial-gradient(ellipse_at_50%_35%,oklch(44%_0.008_270),oklch(31%_0.008_270))] font-sans text-[38px] text-white/75 shadow-[inset_0_1.5px_0_rgb(255_255_255/0.28),inset_0_-2px_3px_rgb(0_0_0/0.45)] transition-[transform,color,box-shadow] duration-75 ease-out group-data-[pressed=true]:text-white group-data-[pressed=true]:shadow-[inset_0_1.5px_0_rgb(255_255_255/0.28),inset_0_0_0_2px_oklch(70%_0.16_250),0_0_30px_oklch(70%_0.18_250/0.9)]"
                >
                  {key.glyph}
                </span>
              </span>
            ))}
          </div>
        </div>
        <div ref={marksRef}>
          {POINTED.map((place) => (
            <span
              key={`${place.column} ${place.row}`}
              className="absolute flex size-12 -translate-1/2 items-center justify-center rounded-full bg-success text-3xl font-bold text-white opacity-0 shadow-[0_0_28px_oklch(70%_0.2_150/0.8)] transition-[scale] duration-200 ease-out data-[end=bug]:bg-destructive data-[end=bug]:shadow-[0_0_28px_oklch(62%_0.24_25/0.85)]"
            />
          ))}
        </div>
        <div
          ref={captionRef}
          className="absolute inset-y-0 left-20 flex flex-col items-start justify-center gap-12 text-foreground"
        >
          <p className="font-sans text-8xl leading-[1.05] font-medium tracking-tight">
            Check all
            <br />
            edge cases
          </p>
          <div
            ref={checkerRef}
            className="flex items-center gap-7 font-pixel text-8xl [&_svg]:size-24"
          >
            <Logo />
            TLA-ts
          </div>
        </div>
        <div
          ref={languageRef}
          className="absolute inset-0 flex items-start justify-center gap-28 pt-24 text-foreground"
        >
          <Panel mark={<TypeScriptMark className="size-10 text-xl" />} name="maze.ts">
            <div
              data-pane
              style={{ zoom: 1.93, width: 806 / 1.93 }}
              className="*:rounded-none *:bg-transparent *:p-0 *:shadow-none"
            >
              <Code.Root source={SNIPPET}>
                <Code.Content />
              </Code.Root>
            </div>
          </Panel>
          <Panel
            mark={
              <img
                src={`${import.meta.env.BASE_URL}tla-plus-logo.jpg`}
                alt="TLA+"
                width={415}
                height={175}
                className="h-11 w-auto rounded-md"
              />
            }
            name="maze.tla"
          >
            <div
              data-tla
              data-pane
              style={{ zoom: 1.93, width: 806 / 1.93 }}
              className="*:rounded-none *:bg-transparent *:p-0 *:shadow-none"
            >
              {tla && (
                <Code.Root source={tla}>
                  <Code.Content />
                </Code.Root>
              )}
            </div>
          </Panel>
          <div className="absolute inset-x-0 bottom-20 flex items-center justify-center gap-14">
            <TypeScriptMark className="size-44 text-[104px]" />
            <svg
              aria-hidden
              viewBox="0 0 64 24"
              className="w-44 fill-none stroke-white/80"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M2 12 H60 M50 3 L61 12 L50 21" />
            </svg>
            <img
              src={`${import.meta.env.BASE_URL}tla-plus-logo.jpg`}
              alt="TLA+"
              width={415}
              height={175}
              className="h-44 w-auto rounded-2xl"
            />
          </div>
        </div>
        <div ref={linksRef} className="pointer-events-none absolute inset-0">
          {LINKS.flatMap((link) => [
            <div
              key={`${link.name} from`}
              style={{
                borderColor: LINK_COLORS[link.name],
                backgroundColor: `color-mix(in oklab, ${LINK_COLORS[link.name]} 12%, transparent)`,
              }}
              className="absolute rounded-xl border-2 opacity-0"
            />,
            <div
              key={`${link.name} to`}
              style={{
                borderColor: LINK_COLORS[link.name],
                backgroundColor: `color-mix(in oklab, ${LINK_COLORS[link.name]} 12%, transparent)`,
              }}
              className="absolute rounded-xl border-2 opacity-0"
            />,
            <svg
              key={`${link.name} arrow`}
              aria-hidden
              viewBox={`0 0 ${STAGE.width} ${STAGE.height}`}
              style={{ color: LINK_COLORS[link.name] }}
              className="absolute inset-0 size-full fill-none stroke-current opacity-0 drop-shadow-[0_0_12px_currentColor]"
            >
              <defs>
                <marker
                  id={`explainer-link-${link.name}`}
                  viewBox="0 0 10 10"
                  refX={8}
                  refY={5}
                  markerWidth={4}
                  markerHeight={4}
                  orient="auto"
                >
                  <path d="M1 1 L9 5 L1 9" strokeWidth={2} opacity="var(--head)" />
                </marker>
              </defs>
              <path
                pathLength={1}
                strokeDasharray={1}
                strokeWidth={5}
                strokeLinecap="round"
                markerEnd={`url(#explainer-link-${link.name})`}
              />
            </svg>,
          ])}
        </div>
        <div ref={treeRef} className="absolute inset-0 text-foreground">
          <p className="absolute inset-x-0 top-0 bg-linear-to-b from-black via-black/70 to-transparent pt-12 pb-24 text-center font-sans text-7xl font-medium tracking-tight">
            <span className="font-mono">TLA+</span> checks every state
          </p>
          <svg
            ref={branchesRef}
            aria-hidden
            viewBox={`0 0 ${STAGE.width} ${STAGE.height}`}
            className="absolute inset-0 size-full fill-none"
          >
            {TREE.nodes.map((_node, index) => (
              <path
                key={index}
                strokeWidth={4}
                strokeLinecap="round"
                className="stroke-current opacity-0 transition-[color] duration-300 ease-out"
              />
            ))}
          </svg>
          <div
            ref={violationRef}
            className="absolute top-40 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full bg-destructive px-7 py-3 font-sans text-4xl font-medium whitespace-nowrap text-white shadow-[0_0_36px_oklch(62%_0.24_25/0.8)]"
          >
            ✕ heartIsSafe violated
          </div>
        </div>
        <div
          ref={titleRef}
          className="absolute inset-0 flex flex-col items-center justify-center gap-14 text-foreground"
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
        <p
          ref={hintRef}
          className="absolute inset-x-0 bottom-8 text-center font-sans text-2xl text-muted-foreground transition-opacity duration-300 ease-out"
        >
          Click for sound
        </p>
        <audio
          ref={narrationRef}
          src={`${import.meta.env.BASE_URL}explainer-narration.mp3`}
          preload="auto"
        />
      </div>
    </main>
  );
};
