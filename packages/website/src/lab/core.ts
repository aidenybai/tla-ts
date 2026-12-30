import { MAZE_MAP, type MazeMap, type Square, toggleWall } from "@/components/maze-scene";
import { getRun, type Run, type Spot, START } from "./run";
import { createLabScene, getTimes, type LabView, type Mode } from "./scene";

export const RED = "#e4002b";
export const BLUE = "#0a5bd8";
export const MONO = '"SF Mono", ui-monospace, Menlo, monospace';
export const FIXED_MAP: MazeMap = MAZE_MAP.map((row, y) => (y === 2 ? "..###.." : row));

export interface Lab {
  map: MazeMap;
  run: Run;
  startedAt: number;
  aimed: Square | undefined;
  setMap: (map: MazeMap) => void;
  paint: (square: Square, isWall: boolean) => void;
  replay: () => void;
}

export interface Figure {
  frame: (now: number, time: number) => void;
  leave?: () => void;
}

export interface Variant {
  name: string;
  line: string;
  isDark?: boolean;
  paper?: string;
  make: (host: HTMLElement, lab: Lab) => Figure;
}

export const add = (host: HTMLElement, html: string): HTMLElement => {
  const holder = document.createElement("template");
  holder.innerHTML = html.trim();
  const made = holder.content.firstElementChild;
  if (!(made instanceof HTMLElement)) throw new Error("No element");
  host.append(made);
  return made;
};

export const find = (host: HTMLElement, name: string): HTMLElement => {
  const found = host.querySelector(name);
  if (!(found instanceof HTMLElement)) throw new Error(`No ${name}`);
  return found;
};

export const isWall = (map: MazeMap, square: Square) => map[square.y]?.[square.x] === "#";
export const SQUARES: Square[] = Array.from({ length: 49 }, (_item, index) => ({
  x: index % 7,
  y: Math.floor(index / 7),
}));
export const isSame = (first: Square | undefined, second: Square | undefined) =>
  first !== undefined && second !== undefined && first.x === second.x && first.y === second.y;
export const HEART: Square = { x: 3, y: 3 };
export const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
export const ease = (value: number) => {
  const share = clamp(value);
  return share * share * (3 - 2 * share);
};
export const mix = (from: number, target: number, share: number) => from + (target - from) * share;

export const getSpot = (run: Run, square: Square) =>
  run.spots.find((spot) => isSame(spot.square, square));
export const isOnPath = (run: Run, spot: Spot) => run.path.includes(spot);
export const isBad = (run: Run) => run.path.length > 0;

/** Lets a drawing be clicked and dragged to build walls. */
export const paintable = (
  element: HTMLElement,
  lab: Lab,
  pick: (x: number, y: number) => Square | undefined,
) => {
  let brush: boolean | undefined;
  const at = (event: PointerEvent) => {
    const box = element.getBoundingClientRect();
    const square = pick(event.clientX - box.left, event.clientY - box.top);
    return square && lab.map[square.y]?.[square.x] !== undefined ? square : undefined;
  };
  element.addEventListener("pointerdown", (event) => {
    const square = at(event);
    if (!square) return;
    brush = !isWall(lab.map, square);
    lab.paint(square, brush);
  });
  element.addEventListener("pointermove", (event) => {
    lab.aimed = at(event);
    element.style.cursor = lab.aimed ? "pointer" : "";
    if (lab.aimed && brush !== undefined && event.buttons > 0) lab.paint(lab.aimed, brush);
  });
  const stop = () => {
    brush = undefined;
    lab.aimed = undefined;
  };
  element.addEventListener("pointerleave", stop);
  element.addEventListener("pointerup", () => (brush = undefined));
};

export interface Flat {
  canvas: HTMLCanvasElement;
  begin: () => { pen: CanvasRenderingContext2D; width: number; height: number };
}

export const flat = (host: HTMLElement, style = "position:absolute;inset:0;width:100%;height:100%"): Flat => {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = `display:block;${style}`;
  host.append(canvas);
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("No 2D canvas");
  return {
    canvas,
    begin: () => {
      const ratio = Math.min(2, devicePixelRatio);
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
      }
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
      pen.clearRect(0, 0, width, height);
      pen.lineJoin = "round";
      pen.lineCap = "round";
      return { pen, width, height };
    },
  };
};

export const deep = (
  host: HTMLElement,
  lab: Lab,
  style: string,
  options: { canPaint?: boolean } = {},
) => {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = `display:block;touch-action:pan-y;${style}`;
  host.append(canvas);
  const scene = createLabScene(canvas);
  const pick = (x: number, y: number) =>
    scene?.pick(x / canvas.clientWidth, y / canvas.clientHeight);
  if (options.canPaint !== false) paintable(canvas, lab, pick);
  return {
    canvas,
    draw: (now: number, mode: Mode, more: Partial<LabView> = {}) =>
      scene?.draw(
        {
          map: lab.map,
          aimed: options.canPaint === false ? undefined : lab.aimed,
          run: lab.run,
          mode,
          startedAt: lab.startedAt,
          isStill: false,
          ...more,
        },
        now,
      ),
    leave: () => canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext(),
  };
};

const tone = (code: string) =>
  code
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/("(?:up|down|left|right|#|o)")/g, '<i class="s">$1</i>')
    .replace(/\b(export|const|let|type|if|return)\b/g, '<i class="k">$1</i>')
    .replace(/(?<![\w#"])(-?\d+)(?![\w"])/g, '<i class="n">$1</i>');

const HEAD = `type Direction = "up" | "down" | "left" | "right";\n`;
const MOVES = `const MOVES = { up: [0, -1], down: [0, 1],\n  left: [-1, 0], right: [1, 0] };`;
const REST = `let x = 0;
let y = 6;

export const move = (direction: Direction) => {
  const [moveX, moveY] = MOVES[direction];
  const square = MAP[y + moveY]?.[x + moveX];
  if (square === undefined || square === "#") return;
  x += moveX;
  y += moveY;
};

export const heartIsSafe = () => MAP[y][x] !== "o";`;

export const CODE = { head: tone(HEAD), moves: tone(MOVES), rest: tone(REST) };

/** The map as it reads in the source, where each character can be clicked. */
export const mapCode = (host: HTMLElement, lab: Lab) => {
  const root = add(
    host,
    `<div class="map"><div>${tone("const MAP")} = [</div>${Array.from({ length: 7 }, (_row, y) => `<div>  "${Array.from({ length: 7 }, (_cell, x) => `<b data-x="${x}" data-y="${y}">.</b>`).join("")}",</div>`).join("")}<div>];</div></div>`,
  );
  const cells = [...root.querySelectorAll("b")];
  const at = (event: Event) => {
    const cell = event.target instanceof HTMLElement ? event.target.closest("b") : null;
    return cell ? { x: Number(cell.dataset.x), y: Number(cell.dataset.y) } : undefined;
  };
  root.addEventListener("click", (event) => {
    const square = at(event);
    if (square) lab.paint(square, !isWall(lab.map, square));
  });
  root.addEventListener("pointermove", (event) => (lab.aimed = at(event)));
  root.addEventListener("pointerleave", () => (lab.aimed = undefined));
  return (time: number, tick: number) => {
    for (const [index, cell] of cells.entries()) {
      const square = SQUARES[index];
      const kind = lab.map[square.y][square.x];
      if (cell.textContent !== kind) cell.textContent = kind;
      const spot = getSpot(lab.run, square);
      const isIn = spot !== undefined && time >= spot.depth * tick;
      const isDone = time >= lab.run.depth * tick;
      cell.className = [
        kind === "#" ? "wall" : kind === "o" ? "heart" : "open",
        isIn ? (isDone && isOnPath(lab.run, spot) ? "bad" : "in") : "",
        isSame(lab.aimed, square) ? "aim" : "",
      ].join(" ");
    }
  };
};

export const code = (host: HTMLElement, lab: Lab, style = "") => {
  const root = add(host, `<pre class="code" style="${style}"></pre>`);
  root.insertAdjacentHTML("beforeend", `<div>${CODE.head}</div>`);
  const update = mapCode(root, lab);
  root.insertAdjacentHTML("beforeend", `<div>${CODE.moves}\n\n${CODE.rest}</div>`);
  return update;
};

export const getVerdict = (run: Run, isDone: boolean) =>
  !isDone
    ? "Checking every state…"
    : isBad(run)
      ? `Bug: the robot reaches the heart in ${run.depth} moves`
      : `Safe: none of ${run.spots.length} states reach the heart`;

export const verdict = (host: HTMLElement, lab: Lab, style = "") => {
  const root = add(host, `<div class="verdict" style="${style}"></div>`);
  return (isDone: boolean) => {
    const text = getVerdict(lab.run, isDone);
    if (root.textContent !== text) root.textContent = text;
    root.dataset.tone = !isDone ? "" : isBad(lab.run) ? "bad" : "good";
  };
};

export const makeLab = (): Lab => {
  const lab: Lab = {
    map: MAZE_MAP,
    run: getRun(MAZE_MAP),
    startedAt: 0,
    aimed: undefined,
    setMap: (map) => {
      lab.map = map;
      lab.run = getRun(map);
      lab.replay();
    },
    paint: (square, shouldWall) => {
      if (isWall(lab.map, square) === shouldWall) return;
      const next = toggleWall(lab.map, square, START);
      if (next !== lab.map) lab.setMap(next);
    },
    replay: () => (lab.startedAt = performance.now() + 450),
  };
  return lab;
};

export const times = getTimes;

export const heartPath = (pen: CanvasRenderingContext2D, x: number, y: number, size: number) => {
  pen.beginPath();
  pen.moveTo(x, y + size * 0.42);
  pen.bezierCurveTo(x - size * 0.75, y - size * 0.1, x - size * 0.42, y - size * 0.62, x, y - size * 0.22);
  pen.bezierCurveTo(x + size * 0.42, y - size * 0.62, x + size * 0.75, y - size * 0.1, x, y + size * 0.42);
  pen.closePath();
};

export const box = (pen: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  pen.beginPath();
  pen.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
};

/** A flat robot face, for the drawings. */
export const robot = (
  pen: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  look: { body?: string; face?: string; eye?: string; isHappy?: boolean; line?: string } = {},
) => {
  const w = size;
  const h = size * 0.86;
  pen.fillStyle = look.body ?? "#fff";
  box(pen, x - w * 0.58, y - h * 0.18, w * 1.16, h * 0.36, w * 0.1);
  pen.fill();
  box(pen, x - w / 2, y - h / 2, w, h, w * 0.3);
  pen.fill();
  if (look.line) {
    pen.strokeStyle = look.line;
    pen.lineWidth = Math.max(1, size * 0.05);
    pen.stroke();
  }
  pen.fillStyle = look.face ?? "#0b0d10";
  box(pen, x - w * 0.36, y - h * 0.26, w * 0.72, h * 0.48, w * 0.16);
  pen.fill();
  pen.fillStyle = look.eye ?? "#cfe6ff";
  for (const side of [-1, 1]) {
    box(pen, x + side * w * 0.15 - w * 0.05, y - h * (look.isHappy ? 0.1 : 0.16), w * 0.1, h * (look.isHappy ? 0.14 : 0.28), w * 0.05);
    pen.fill();
  }
};
