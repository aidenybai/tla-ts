import { MAZE_MAP, type MazeMap, type Square } from "@/components/maze-scene";
import {
  add, BLUE, box, clamp, ease, find, flat, getSpot, getVerdict, HEART, heartPath, isBad, isOnPath, isSame, isWall, type Lab, mix, MONO, paintable, RED, robot, SQUARES, type Variant,
} from "./core";
import type { Run, Spot } from "./run";

type Pen = CanvasRenderingContext2D;
interface Point {
  x: number;
  y: number;
}
const PALE = "#dbe7fb";
const INK = "#1b1d22";
const say = (pen: Pen, text: string, x: number, y: number, look: { size?: number; tone?: string; align?: CanvasTextAlign; weight?: number } = {}) => {
  pen.font = `${look.weight ?? 500} ${look.size ?? 13}px ${MONO}`;
  pen.fillStyle = look.tone ?? BLUE;
  pen.textAlign = look.align ?? "left";
  pen.textBaseline = "middle";
  pen.fillText(text, x, y);
};
const line = (pen: Pen, points: Point[], tone: string, width = 1, dash: number[] = []) => {
  pen.beginPath();
  for (const [index, point] of points.entries()) index === 0 ? pen.moveTo(point.x, point.y) : pen.lineTo(point.x, point.y);
  pen.strokeStyle = tone;
  pen.lineWidth = width;
  pen.setLineDash(dash);
  pen.stroke();
  pen.setLineDash([]);
};
const shape = (pen: Pen, points: Point[], fill?: string, stroke?: string, width = 1) => {
  pen.beginPath();
  for (const [index, point] of points.entries()) index === 0 ? pen.moveTo(point.x, point.y) : pen.lineTo(point.x, point.y);
  pen.closePath();
  if (fill) {
    pen.fillStyle = fill;
    pen.fill();
  }
  if (stroke) {
    pen.strokeStyle = stroke;
    pen.lineWidth = width;
    pen.stroke();
  }
};
const heart = (pen: Pen, x: number, y: number, size: number, tone = RED) => {
  heartPath(pen, x, y, size);
  pen.fillStyle = tone;
  pen.fill();
};
/** Cuts a path off after a share of its length. */
const partial = (points: Point[], share: number) => {
  const reach = clamp(share) * (points.length - 1);
  const whole = Math.floor(reach);
  const cut = points.slice(0, whole + 1);
  if (whole < points.length - 1) cut.push({ x: mix(points[whole].x, points[whole + 1].x, reach - whole), y: mix(points[whole].y, points[whole + 1].y, reach - whole) });
  return cut;
};
const miniMaze = (pen: Pen, map: MazeMap, x: number, y: number, size: number, at: Square, look: { isBad?: boolean; alpha?: number; bare?: boolean } = {}) => {
  const cell = size / 7;
  pen.globalAlpha = look.alpha ?? 1;
  pen.fillStyle = look.isBad ? RED : "#f1f3f6";
  box(pen, x - 3, y - 3, size + 6, size + 6, 5);
  pen.fill();
  for (const square of SQUARES) {
    if (!isWall(map, square)) continue;
    pen.fillStyle = look.isBad ? "#7d0018" : "#3a3f48";
    pen.fillRect(x + square.x * cell, y + square.y * cell, cell + 0.4, cell + 0.4);
  }
  if (!isSame(at, HEART)) heart(pen, x + 3.5 * cell, y + 3.5 * cell, cell * 0.9, look.isBad ? "#fff" : RED);
  robot(pen, x + (at.x + 0.5) * cell, y + (at.y + 0.5) * cell, cell * 1.25, { body: look.isBad ? "#fff" : BLUE, eye: "#fff", face: look.isBad ? INK : "#06357f", isHappy: look.isBad });
  pen.globalAlpha = 1;
};
/** A flat board that can be painted on, beside the drawings that have none. */
const editor = (lab: Lab, flatBoard: { canvas: HTMLCanvasElement }, place: () => { x: number; y: number; cell: number }) =>
  paintable(flatBoard.canvas, lab, (x, y) => {
    const spot = place();
    const square = { x: Math.floor((x - spot.x) / spot.cell), y: Math.floor((y - spot.y) / spot.cell) };
    return square.x < 0 || square.y < 0 || square.x > 6 || square.y > 6 ? undefined : square;
  });

const BACK_FIRST = SQUARES.toSorted((first, second) => first.y - first.x - (second.y - second.x));
const iso = (width: number, height: number, cell: number, top = 0.62) => {
  const at = (x: number, y: number, lift = 0): Point => ({ x: width / 2 + (x + y - 7) * cell * 0.866, y: height * top + (y - x) * cell * 0.5 - lift });
  const tile = (square: Square, lift: number, inset = 0) => [at(square.x + inset, square.y + inset, lift), at(square.x + 1 - inset, square.y + inset, lift), at(square.x + 1 - inset, square.y + 1 - inset, lift), at(square.x + inset, square.y + 1 - inset, lift)];
  const block = (pen: Pen, square: Square, lift: number, thick: number, inset: number, fill: string, stroke: string, side = fill) => {
    const high = tile(square, lift, inset);
    const low = tile(square, lift - thick, inset);
    shape(pen, [high[0], high[3], low[3], low[0]], side, stroke);
    shape(pen, [high[3], high[2], low[2], low[3]], side, stroke);
    shape(pen, high, fill, stroke);
  };
  const pick = (x: number, y: number): Square => {
    const across = (x - width / 2) / (cell * 0.866) + 7;
    const down = (y - height * top) / (cell * 0.5);
    return { x: Math.floor((across - down) / 2), y: Math.floor((across + down) / 2) };
  };
  return { at, tile, block, pick };
};

const callout = (pen: Pen, from: Point, to: Point, text: string, tone = BLUE) => {
  line(pen, [from, to], tone);
  pen.beginPath();
  pen.arc(from.x, from.y, 2.6, 0, 7);
  pen.fillStyle = tone;
  pen.fill();
  say(pen, text, to.x + (to.x < from.x ? -8 : 8), to.y, { tone, align: to.x < from.x ? "right" : "left" });
};

const getPalette = (index: number) => ["#0a5bd8", "#f2a200", "#0a9d6c", "#8a4fd3", "#00a3c4", "#e8662c", "#7a8a00", "#c23a8f"][index % 8];
/** Splits the tree of moves into lines, longest first, as a transit map would. */
const getLines = (run: Run) => {
  const left = new Set(run.spots.slice(1));
  const lines: Spot[][] = [];
  const take = (last: Spot) => {
    const stops: Spot[] = [last];
    let spot: Spot | undefined = last;
    while (spot && left.has(spot)) {
      left.delete(spot);
      spot = spot.parent;
      if (spot) stops.unshift(spot);
    }
    lines.push(stops);
  };
  const end = run.path[run.path.length - 1];
  if (end) take(end);
  while (left.size > 0) take([...left].reduce((best, spot) => (spot.depth > best.depth ? spot : best)));
  return lines;
};

export const DRAWN: Variant[] = [
  {
    name: "Blueprint",
    line: "Every state is a tile, lifted by the number of moves it takes to get there.",
    make: (host, lab) => {
      const board = flat(host);
      let view = iso(1, 1, 30);
      paintable(board.canvas, lab, (x, y) => view.pick(x, y));
      return {
        frame: (_now, time) => {
          const { pen, width, height } = board.begin();
          const cell = Math.min(width / 15, height / 12.5);
          view = iso(width, height, cell, 0.66);
          const lift = Math.min(cell * 0.66, (height * 0.42) / Math.max(1, lab.run.depth));
          const move = clamp(time / 260, 0, lab.run.depth + 1);
          const isDone = time / 260 >= lab.run.depth + 0.4;
          for (const square of SQUARES) shape(pen, view.tile(square, 0), isSame(square, lab.aimed) ? PALE : "#f7faff", "#bcd0f0");
          const middle = (square: Square, up: number) => view.at(square.x + 0.5, square.y + 0.5, up);
          for (const square of BACK_FIRST) {
            if (isWall(lab.map, square)) {
              view.block(pen, square, cell * 0.7, cell * 0.7, 0, "#fff", BLUE, "#eef4ff");
              continue;
            }
            const spot = getSpot(lab.run, square);
            if (!spot || spot.depth > move) continue;
            const share = ease(move - spot.depth + 0.15);
            const up = spot.depth * lift * share + 5;
            const isHot = isDone && isOnPath(lab.run, spot);
            pen.globalAlpha = isDone && isBad(lab.run) && !isHot ? 0.4 : 1;
            line(pen, [middle(square, 0), middle(square, up - 5)], "#8fb1e8", 1, [2, 4]);
            view.block(pen, square, up, 5, 0.09, isHot ? RED : move - spot.depth < 1 ? BLUE : PALE, isHot ? "#fff" : BLUE, isHot ? "#a8001f" : "#c3d7f8");
            pen.globalAlpha = 1;
          }
          const path = lab.run.path.map((spot) => middle(spot.square, spot.depth * lift + 5));
          if (isDone && path.length > 0) line(pen, partial(path, (time / 260 - lab.run.depth) / 5), RED, 2.5);
          const top = isDone && isBad(lab.run) ? middle(HEART, lab.run.depth * lift + 16) : middle(HEART, 6);
          heart(pen, top.x, top.y, cell * 0.55);
          if (width > 640) {
            callout(pen, middle({ x: 0, y: 6 }, 5), { x: width * 0.24, y: height * 0.93 }, "start");
            const wall = BACK_FIRST.findLast((square) => isWall(lab.map, square) && square.x >= 3);
            if (wall) callout(pen, view.at(wall.x + 0.9, wall.y + 0.8, cell * 0.7), { x: width * 0.76, y: height * 0.93 }, "a wall");
            if (isDone) callout(pen, top, { x: width * 0.76, y: height * 0.1 }, isBad(lab.run) ? `the heart, ${lab.run.depth} moves in` : "no path gets here", isBad(lab.run) ? RED : BLUE);
            else say(pen, `move ${Math.floor(move)}`, width * 0.76, height * 0.1);
          }
        },
      };
    },
  },
  {
    name: "Exploded view",
    line: "One sheet for each move, pulled apart. Drag up and down to open it.",
    make: (host, lab) => {
      const board = flat(host);
      let open = 1;
      board.canvas.style.touchAction = "none";
      board.canvas.addEventListener("pointermove", (event) => {
        if (event.buttons > 0) open = clamp(open - event.movementY * 0.005, 0.05, 1.25);
      });
      return {
        frame: (_now, time) => {
          const { pen, width, height } = board.begin();
          const sheets = lab.run.depth + 1;
          const cell = Math.min(width / 15, height / 16);
          const view = iso(width, height, cell, 0.75);
          const gap = ((height * 0.55) / sheets) * open;
          const step = time / 300;
          const middle = (square: Square, up: number) => view.at(square.x + 0.5, square.y + 0.5, up);
          const shown = Math.min(sheets - 1, Math.floor(step));
          for (const corner of [[0, 0], [0, 7], [7, 7]]) line(pen, [view.at(corner[0], corner[1], 0), view.at(corner[0], corner[1], gap * shown)], "#9dbbec", 1, [6, 5]);
          for (let sheet = 0; sheet <= shown; sheet += 1) {
            const up = sheet * gap - (1 - ease(step - sheet + 0.3)) * 26;
            const isLast = sheet === shown;
            shape(pen, [view.at(0, 0, up), view.at(7, 0, up), view.at(7, 7, up), view.at(0, 7, up)], isLast ? "#ffffffd9" : "#ffffff9c", "#a9c3ee");
            for (const square of BACK_FIRST) {
              if (isWall(lab.map, square)) shape(pen, view.tile(square, up, 0.06), "#d5dae3");
              const spot = getSpot(lab.run, square);
              if (!spot || spot.depth > sheet) continue;
              const isHot = isBad(lab.run) && step > sheets && lab.run.path[sheet] === spot;
              if (isHot || spot.depth === sheet) shape(pen, view.tile(square, up, 0.06), isHot ? RED : BLUE);
              else shape(pen, view.tile(square, up, 0.06), "#0a5bd81f");
            }
            if (width > 640) say(pen, sheet === 0 ? "start" : `${sheet} ${sheet === 1 ? "move" : "moves"}`, view.at(7, 7, up).x + 18, view.at(7, 7, up).y, { size: 11, tone: isLast ? BLUE : "#8fa6cc" });
          }
          if (isBad(lab.run) && step > sheets) {
            const path = lab.run.path.map((spot) => middle(spot.square, spot.depth * gap));
            line(pen, partial(path, (step - sheets) / 5), RED, 2.5);
            const end = path[path.length - 1];
            heart(pen, end.x, end.y - 14, 22);
          }
        },
      };
    },
  },
  {
    name: "Contact sheet",
    line: "Every state, printed. One of these pictures is the bug.",
    make: (host, lab) => {
      const board = flat(host);
      return {
        frame: (_now, time) => {
          const { pen, width, height } = board.begin();
          const count = lab.run.spots.length;
          const top = 56;
          let columns = 1;
          let size = 0;
          for (let tried = 3; tried < 20; tried += 1) {
            const fits = Math.min((width - 40) / tried, (height - top - 16) / Math.ceil(count / tried));
            if (fits > size) {
              size = fits;
              columns = tried;
            }
          }
          const left = (width - columns * size) / 2;
          const isDone = time > count * 65;
          for (const [index, spot] of lab.run.spots.entries()) {
            const born = time - index * 65;
            if (born < 0) break;
            const isHot = isBad(lab.run) && index === count - 1;
            const pop = ease(born / 180);
            const inner = size * 0.8 * (isHot && isDone ? 1.08 : mix(0.7, 1, pop));
            const x = left + (index % columns) * size + (size - inner) / 2;
            const y = top + Math.floor(index / columns) * size + (size - inner) / 2;
            miniMaze(pen, lab.map, x, y, inner, spot.square, { isBad: isHot, alpha: pop * (isDone && isBad(lab.run) && !isHot ? 0.45 : 1) });
          }
          say(pen, `${clamp(Math.floor(time / 65) + 1, 0, count)} states`, left + size * 0.1, 30, { size: 20, tone: INK, weight: 600 });
          if (isDone && width > 640) say(pen, isBad(lab.run) ? "heartIsSafe() is false in 1" : "heartIsSafe() is true in all of them", left + columns * size - size * 0.1, 30, { size: 14, tone: isBad(lab.run) ? RED : "#16803c", align: "right" });
        },
      };
    },
  },
  {
    name: "Film strip",
    line: "The counterexample is footage. Move across it to scrub, frame by frame.",
    isDark: true,
    make: (host, lab) => {
      const board = flat(host);
      let hover: number | undefined;
      board.canvas.addEventListener("pointermove", (event) => (hover = event.offsetX / board.canvas.clientWidth));
      board.canvas.addEventListener("pointerleave", () => (hover = undefined));
      let at = 0;
      return {
        frame: (now, time) => {
          const { pen, width, height } = board.begin();
          const frames = isBad(lab.run) ? lab.run.path : lab.run.spots.slice(0, 1);
          const aim = hover === undefined ? clamp(time / 480, 0, frames.length - 1) : hover * (frames.length - 1);
          at += (aim - at) * 0.14;
          const size = Math.min(height * 0.56, width * 0.62);
          const gap = size * 1.1;
          const y = (height - size) / 2;
          pen.save();
          pen.translate(width / 2, height / 2);
          pen.rotate(-0.045);
          pen.translate(-width / 2, -height / 2);
          pen.fillStyle = "#1a120c";
          pen.fillRect(-60, y - size * 0.17, width + 120, size * 1.34);
          pen.fillStyle = "#050505";
          const hole = size * 0.07;
          const slide = (((at * gap) % (hole * 2.2)) + hole * 2.2) % (hole * 2.2);
          for (let x = -60 - slide; x < width + 80; x += hole * 2.2)
            for (const side of [y - size * 0.125, y + size * 1.06]) {
              box(pen, x, side, hole, hole * 0.95, 4);
              pen.fill();
            }
          for (const [index, spot] of frames.entries()) {
            const x = width / 2 - size / 2 + (index - at) * gap;
            if (x > width + 60 || x < -size - 60) continue;
            const near = 1 - clamp(Math.abs(index - at));
            const isEnd = isBad(lab.run) && index === frames.length - 1;
            pen.save();
            box(pen, x, y, size, size, 8);
            pen.clip();
            pen.fillStyle = isEnd ? "#5c0312" : "#0d2340";
            pen.fillRect(x, y, size, size);
            const cell = size / 5;
            const from = spot.parent ?? spot;
            const camera = { x: clamp(mix(from.square.x, spot.square.x, 0.6), 2, 4), y: clamp(mix(from.square.y, spot.square.y, 0.6), 2, 4) };
            for (const square of SQUARES) {
              const px = x + (square.x - camera.x + 2) * cell;
              const py = y + (square.y - camera.y + 2) * cell;
              pen.fillStyle = isWall(lab.map, square) ? "#0008" : isEnd ? "#e4002b55" : "#5fa0ff2b";
              box(pen, px + 3, py + 3, cell - 6, cell - 6, 6);
              pen.fill();
              if (isSame(square, HEART) && !isEnd) heart(pen, px + cell / 2, py + cell / 2, cell * 0.6);
            }
            robot(pen, x + (spot.square.x - camera.x + 2.5) * cell, y + (spot.square.y - camera.y + 2.5) * cell - Math.abs(Math.sin(now / 260)) * 4 * near, cell * 0.74, { isHappy: isEnd });
            pen.fillStyle = `rgba(5,5,5,${0.55 * (1 - near)})`;
            pen.fillRect(x, y, size, size);
            pen.restore();
            say(pen, `${index}A`, x + 10, y + size * 1.025 + 3, { size: 10, tone: "#e2a24a" });
          }
          pen.restore();
          const index = Math.round(at);
          say(pen, isBad(lab.run) ? (index === 0 ? "let x = 0, y = 6" : index >= frames.length - 1 ? "heartIsSafe() is false" : `move ${index}: x = ${frames[index].square.x}, y = ${frames[index].square.y}`) : "No footage. The heart is safe.", width / 2, height - 34, { size: 17, tone: isBad(lab.run) && index >= frames.length - 1 ? "#ff5a73" : "#fff", align: "center" });
        },
      };
    },
  },
  {
    name: "Rings",
    line: "The start is the middle. Each ring is one more move. The bug is a red thread to the edge.",
    make: (host, lab) => {
      const board = flat(host);
      return {
        frame: (now, time) => {
          const { pen, width, height } = board.begin();
          const center = { x: width / 2, y: height / 2 };
          const reach = (Math.min(width, height) / 2 - 34) / Math.max(1, lab.run.depth);
          const step = time / 260;
          const spin = now / 24000;
          const angles = new Map<Spot, number>();
          const leaves = (spot: Spot): number => Math.max(1, lab.run.spots.filter((item) => item.parent === spot).reduce((sum, item) => sum + leaves(item), 0));
          const lay = (spot: Spot, from: number, target: number) => {
            angles.set(spot, (from + target) / 2);
            let at = from;
            const all = leaves(spot);
            for (const item of lab.run.spots.filter((other) => other.parent === spot)) {
              const share = ((target - from) * leaves(item)) / all;
              lay(item, at, at + share);
              at += share;
            }
          };
          lay(lab.run.spots[0], 0, Math.PI * 2);
          const at = (spot: Spot, out = 1): Point => {
            const angle = (angles.get(spot) ?? 0) + spin;
            const parent = spot.parent ?? spot;
            const parentAngle = (angles.get(parent) ?? 0) + spin;
            const r = mix(parent.depth, spot.depth, out) * reach;
            const turn = mix(parentAngle, angle, out);
            return { x: center.x + Math.cos(turn) * r, y: center.y + Math.sin(turn) * r };
          };
          for (let ring = 1; ring <= lab.run.depth; ring += 1) {
            pen.beginPath();
            pen.arc(center.x, center.y, ring * reach, 0, 7);
            pen.strokeStyle = ring <= step ? "#cddcf6" : "#edf1f7";
            pen.lineWidth = 1;
            pen.stroke();
          }
          const isDone = step > lab.run.depth + 1;
          for (const isTop of [false, true])
            for (const spot of lab.run.spots) {
              const out = ease(step - spot.depth + 1);
              const isHot = isDone && isOnPath(lab.run, spot);
              if (out <= 0 || isHot !== isTop) continue;
              const points = Array.from({ length: 9 }, (_item, index) => at(spot, (index / 8) * out));
              if (spot.parent) line(pen, points, isHot ? RED : "#7fa8ea", isHot ? 3 : 1.4);
              const end = at(spot, out);
              const size = Math.min(26, reach * 0.62);
              if (isHot && isSame(spot.square, HEART)) heart(pen, end.x, end.y, size * 1.5 * (1 + 0.08 * Math.sin(now / 160)));
              else robot(pen, end.x, end.y, size * out, { body: isHot ? RED : spot.depth === 0 ? INK : BLUE, face: "#ffffffe8", eye: isHot ? RED : INK });
            }
          say(pen, `${lab.run.spots.filter((spot) => spot.depth <= step).length} states`, 30, 34, { size: 20, tone: INK, weight: 600 });
          say(pen, getVerdict(lab.run, isDone), 30, 60, { tone: isDone ? (isBad(lab.run) ? RED : "#16803c") : "#7b8494" });
        },
      };
    },
  },
  {
    name: "Terminal",
    line: "No graphics at all. The check runs inside the characters of the map.",
    isDark: true,
    make: (host, lab) => {
      const board = flat(host);
      let origin = { x: 0, y: 0, cell: 1 };
      editor(lab, board, () => origin);
      return {
        frame: (now, time) => {
          const { pen, width, height } = board.begin();
          const size = Math.min(height / 28, width / 46);
          const row = (index: number) => 34 + index * size * 1.5;
          const command = "$ npx tla maze.ts";
          const typed = clamp((time + 450) / 40, 0, command.length);
          say(pen, command.slice(0, typed), 36, row(0), { size, tone: "#fff" });
          const cell = Math.min((height - row(2)) / 7.4, width * 0.085);
          origin = { x: 36, y: row(1.4), cell };
          const step = Math.max(-1, (time - 500) / 200);
          const isDone = step > lab.run.depth + 1;
          for (const square of SQUARES) {
            const spot = getSpot(lab.run, square);
            const x = origin.x + (square.x + 0.5) * cell;
            const y = origin.y + (square.y + 0.5) * cell;
            const isIn = spot !== undefined && spot.depth <= step;
            const isHot = isDone && spot !== undefined && isOnPath(lab.run, spot);
            const fresh = spot ? clamp(1 - (step - spot.depth) / 2) : 0;
            if (isSame(square, lab.aimed)) {
              pen.fillStyle = "#ffffff22";
              pen.fillRect(x - cell / 2, y - cell / 2, cell, cell);
            }
            const text = isWall(lab.map, square) ? "#" : isSame(square, HEART) && !isHot ? "♥" : isIn && spot ? String(spot.depth) : "·";
            const tone = isWall(lab.map, square) ? "#e8e8e8" : isHot ? "#ff3355" : isSame(square, HEART) ? "#ff3355" : isIn ? `rgb(${mix(60, 255, fresh)},${mix(130, 255, fresh)},255)` : "#3d434d";
            say(pen, text, x, y, { size: cell * (isWall(lab.map, square) ? 0.86 : 0.56), tone, align: "center", weight: 600 });
          }
          const left = origin.x + cell * 7 + size * 2.4;
          if (width < 640) return;
          const out: [string, string][] = [[`${lab.run.spots.filter((spot) => spot.depth <= step).length} distinct states`, "#8b93a1"]];
          if (isDone && isBad(lab.run)) {
            out.push(["", ""], ["Invariant heartIsSafe is violated.", "#ff3355"], ["", ""]);
            const shown = Math.floor((step - lab.run.depth - 1) * 1.6);
            for (const spot of lab.run.path.slice(0, shown + 1)) out.push([`State ${String(spot.depth + 1).padStart(2)}: x = ${spot.square.x}, y = ${spot.square.y}`, isSame(spot.square, HEART) ? "#ff3355" : "#c9d1dd"]);
          } else if (isDone) out.push(["", ""], ["No error has been found.", "#4ade80"]);
          for (const [index, item] of out.entries()) say(pen, item[0], left, row(1.9 + index), { size: size * 0.92, tone: item[1] });
          if (Math.floor(now / 530) % 2 === 0) {
            pen.fillStyle = "#fff";
            pen.fillRect(left, row(1.9 + out.length) - size * 0.55, size * 0.6, size * 1.1);
          }
        },
      };
    },
  },
  {
    name: "Transit map",
    line: "States are stations. The red line runs from the start straight to the heart.",
    paper: "#fbfaf6",
    make: (host, lab) => {
      const board = flat(host);
      let origin = { x: 0, y: 0, cell: 1 };
      editor(lab, board, () => origin);
      let run = lab.run;
      let lines = getLines(run);
      return {
        frame: (now, time) => {
          if (run !== lab.run) {
            run = lab.run;
            lines = getLines(run);
          }
          const { pen, width, height } = board.begin();
          const cell = Math.min((height - 40) / 7, (width - 60) / 7);
          const wide = Math.min(cell * 1.35, (width - 80) / 7);
          origin = { x: (width - cell * 7) / 2, y: (height - cell * 7) / 2, cell };
          if (width > 760) origin.x = 60;
          void wide;
          const at = (square: Square): Point => ({ x: origin.x + (square.x + 0.5) * cell, y: origin.y + (square.y + 0.5) * cell });
          const step = time / 230;
          pen.fillStyle = "#cfe5f4";
          for (const square of SQUARES)
            if (isWall(lab.map, square)) {
              const spot = at(square);
              box(pen, spot.x - cell * 0.5, spot.y - cell * 0.5, cell, cell, isSame(square, lab.aimed) ? 22 : 12);
              pen.fill();
            }
          for (const [index, stops] of [...lines.entries()].toReversed()) {
            const isRed = index === 0 && isBad(run);
            const color = isRed ? RED : getPalette(index);
            const grown = clamp((step - stops[0].depth) / (stops.length - 1));
            if (grown <= 0) continue;
            line(pen, partial(stops.map((stop) => at(stop.square)), grown), color, cell * (isRed ? 0.22 : 0.16));
          }
          for (const spot of run.spots) {
            if (spot.depth > step) continue;
            const point = at(spot.square);
            const isEnd = spot.depth === 0 || (isBad(run) && isSame(spot.square, HEART));
            pen.beginPath();
            pen.arc(point.x, point.y, cell * (isEnd ? 0.2 : 0.095), 0, 7);
            pen.fillStyle = "#fff";
            pen.fill();
            pen.strokeStyle = INK;
            pen.lineWidth = isEnd ? 4 : 2.2;
            pen.stroke();
          }
          const middle = at(HEART);
          heart(pen, middle.x, middle.y, cell * 0.24 * (isBad(run) && step > run.depth ? 1 + 0.12 * Math.sin(now / 150) : 1.6));
          const train = lines[0];
          if (step > run.depth + 1 && train) {
            const ride = ((now / 260) % (train.length + 3)) / (train.length - 1);
            const spot = partial(train.map((stop) => at(stop.square)), ride).at(-1);
            if (spot) robot(pen, spot.x, spot.y, cell * 0.4, { line: INK });
          }
          if (width <= 760) return;
          const x = origin.x + cell * 7 + 50;
          say(pen, "maze.ts", x, origin.y + 26, { size: 26, tone: INK, weight: 700 });
          say(pen, `${run.spots.length} stations, ${lines.length} lines`, x, origin.y + 58, { tone: "#6b7280" });
          for (const [index, stops] of lines.slice(0, 9).entries()) {
            const y = origin.y + 104 + index * 32;
            const isRed = index === 0 && isBad(run);
            pen.fillStyle = isRed ? RED : getPalette(index);
            box(pen, x, y - 10, 34, 20, 10);
            pen.fill();
            say(pen, isRed ? `Start to the heart, ${stops.length - 1} stops` : `${stops.length - 1} ${stops.length === 2 ? "stop" : "stops"}`, x + 46, y, { tone: isRed ? RED : INK, weight: isRed ? 700 : 500 });
          }
        },
      };
    },
  },
  {
    name: "Water",
    line: "Pour every possible move in at once. If there's a gap, it finds the heart.",
    paper: "#f4f1ea",
    make: (host, lab) => {
      const board = flat(host);
      let origin = { x: 0, y: 0, cell: 1 };
      editor(lab, board, () => origin);
      const FINE = 24;
      const SIDE = FINE * 7;
      const small = document.createElement("canvas");
      small.width = SIDE;
      small.height = SIDE;
      const paint = small.getContext("2d");
      const image = paint?.createImageData(SIDE, SIDE);
      let map: MazeMap | undefined;
      const far = new Float32Array(SIDE * SIDE);
      const measure = (fromX: number, fromY: number, into: Float32Array) => {
        into.fill(Infinity);
        const buckets: number[][] = [[fromY * SIDE + fromX]];
        into[fromY * SIDE + fromX] = 0;
        for (let level = 0; level < buckets.length; level += 1)
          for (const here of buckets[level] ?? []) {
            if (Math.floor(into[here] * 3) !== level) continue;
            const x = here % SIDE;
            const y = Math.floor(here / SIDE);
            for (let dy = -1; dy <= 1; dy += 1)
              for (let dx = -1; dx <= 1; dx += 1) {
                const nx = x + dx;
                const ny = y + dy;
                if ((dx === 0 && dy === 0) || nx < 0 || ny < 0 || nx >= SIDE || ny >= SIDE) continue;
                if (map?.[Math.floor(ny / FINE)][Math.floor(nx / FINE)] === "#") continue;
                if (dx !== 0 && dy !== 0 && (map?.[Math.floor(y / FINE)][Math.floor(nx / FINE)] === "#" || map?.[Math.floor(ny / FINE)][Math.floor(x / FINE)] === "#")) continue;
                const next = ny * SIDE + nx;
                const cost = into[here] + (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1);
                if (cost >= into[next]) continue;
                into[next] = cost;
                (buckets[Math.floor(cost * 3)] ??= []).push(next);
              }
          }
      };
      const dye = new Float32Array(SIDE * SIDE);
      return {
        frame: (now, time) => {
          const { pen, width, height } = board.begin();
          if (map !== lab.map) {
            map = lab.map;
            measure(FINE / 2, 6.5 * FINE, far);
            measure(3.5 * FINE, 3.5 * FINE, dye);
          }
          const cell = Math.min(height - 40, width - 40) / 7;
          origin = { x: width > 760 ? 40 : (width - cell * 7) / 2, y: (height - cell * 7) / 2, cell };
          const front = (time / 1000) * 51;
          const goal = far[Math.floor(3.5 * FINE) * SIDE + Math.floor(3.5 * FINE)];
          const isIn = front > goal;
          const stain = isIn ? ((front - goal) / 51) * 90 : -1;
          pen.fillStyle = "#e9e3d6";
          box(pen, origin.x - 10, origin.y - 10, cell * 7 + 20, cell * 7 + 20, 22);
          pen.fill();
          if (image && paint) {
            for (let index = 0; index < SIDE * SIDE; index += 1) {
              const x = index % SIDE;
              const y = Math.floor(index / SIDE);
              const wave = Math.sin(x * 0.33 + now / 420) + Math.sin(y * 0.27 - now / 510) + Math.sin((x + y) * 0.19 + now / 600);
              const deepness = front - far[index] + wave * 1.4;
              const wet = clamp(deepness * 0.7);
              const foam = clamp(1 - Math.abs(deepness - 2) / 3) * 0.8;
              const glint = ease((wave - 1.2) / 1.6) * 0.32;
              const red = stain > 0 ? clamp((stain - dye[index] + wave * 2) / 8) : 0;
              const slot = index * 4;
              const light = Math.max(foam, glint);
              image.data[slot] = mix(mix(22, 214, red), 255, light);
              image.data[slot + 1] = mix(mix(116, 12, red), 255, light);
              image.data[slot + 2] = mix(mix(226, 44, red), 255, light);
              image.data[slot + 3] = wet * 255;
            }
            paint.putImageData(image, 0, 0);
            pen.imageSmoothingEnabled = true;
            pen.imageSmoothingQuality = "high";
            pen.save();
            box(pen, origin.x, origin.y, cell * 7, cell * 7, 14);
            pen.clip();
            pen.drawImage(small, origin.x, origin.y, cell * 7, cell * 7);
            pen.restore();
          }
          const walls = SQUARES.filter((square) => isWall(lab.map, square));
          for (const [tone, drop] of [["#0003", 9], ["#b9a88a", 5], ["#f7f1e4", 0]] as const) {
            pen.fillStyle = tone;
            for (const square of walls) {
              const isAimed = isSame(square, lab.aimed);
              const across = isWall(lab.map, { x: square.x + 1, y: square.y });
              const down = isWall(lab.map, { x: square.x, y: square.y + 1 });
              const x = origin.x + square.x * cell;
              const y = origin.y + square.y * cell + drop - (isAimed ? 2 : 4);
              box(pen, x + 1, y + 1, cell - 2, cell - 2, cell * 0.2);
              pen.fill();
              if (across) pen.fillRect(x + cell * 0.6, y + 1, cell * 0.8, cell - 2);
              if (down) pen.fillRect(x + 1, y + cell * 0.6, cell - 2, cell * 0.8);
            }
          }
          const beat = isIn ? 1 : 1 + 0.06 * Math.sin(now / 200);
          heart(pen, origin.x + 3.5 * cell, origin.y + 3.5 * cell, cell * 0.66 * beat, isIn ? "#fff" : RED);
          robot(pen, origin.x + cell / 2, origin.y + 6.5 * cell + Math.sin(now / 400) * 3, cell * 0.56, { line: INK, isHappy: isIn });
          if (width <= 760) return;
          const x = origin.x + cell * 7 + 44;
          const isFull = isBad(lab.run) ? isIn : front > 345;
          say(pen, isFull ? (isBad(lab.run) ? "It leaks." : "Watertight.") : "Checking…", x, height / 2 - 18, { size: 30, tone: isFull ? (isBad(lab.run) ? RED : "#16803c") : INK, weight: 700 });
          say(pen, isFull ? (isBad(lab.run) ? `${lab.run.depth} moves to the heart` : `${lab.run.spots.length} states, all dry inside`) : "npx tla maze.ts", x, height / 2 + 18, { tone: "#6b6456" });
        },
      };
    },
  },
  {
    name: "Puzzle",
    line: "Keep the heart safe. You can't build next to it, and every wall costs you.",
    make: (host, lab) => {
      const before = lab.map;
      lab.setMap(MAZE_MAP.map((row) => row.replaceAll("#", ".")));
      const board = flat(host);
      const panel = add(host, `<div class="puzzle"><h3></h3><p></p><button type="button">Clear</button></div>`);
      find(panel, "button").addEventListener("click", () => lab.setMap(MAZE_MAP.map((row) => row.replaceAll("#", "."))));
      const isBanned = (square: Square) => Math.abs(square.x - 3) + Math.abs(square.y - 3) === 1;
      let origin = { x: 0, y: 0, cell: 1 };
      paintable(board.canvas, lab, (x, y) => {
        const square = { x: Math.floor((x - origin.x) / origin.cell), y: Math.floor((y - origin.y) / origin.cell) };
        return isBanned(square) || square.x < 0 || square.y < 0 || square.x > 6 || square.y > 6 ? undefined : square;
      });
      return {
        frame: (now, time) => {
          const { pen, width, height } = board.begin();
          const cell = Math.min(height - 40, width - 40) / 7;
          origin = { x: width > 760 ? 40 : (width - cell * 7) / 2, y: (height - cell * 7) / 2, cell };
          const at = (square: Square): Point => ({ x: origin.x + (square.x + 0.5) * cell, y: origin.y + (square.y + 0.5) * cell });
          const step = time / 90;
          const isDone = step > lab.run.depth;
          for (const square of SQUARES) {
            const spot = getSpot(lab.run, square);
            const point = at(square);
            const isHot = isDone && spot !== undefined && isOnPath(lab.run, spot);
            pen.fillStyle = isWall(lab.map, square) ? INK : isHot ? "#ffd5dc" : spot && spot.depth <= step ? PALE : isSame(square, lab.aimed) ? "#dfe3ea" : "#f1f2f5";
            box(pen, point.x - cell / 2 + 3, point.y - cell / 2 + 3, cell - 6, cell - 6, 10);
            pen.fill();
            if (isBanned(square)) {
              pen.save();
              pen.clip();
              for (let stripe = -cell; stripe < cell; stripe += 11) line(pen, [{ x: point.x + stripe - cell / 2, y: point.y + cell / 2 }, { x: point.x + stripe + cell / 2, y: point.y - cell / 2 }], "#0000001c", 2);
              pen.restore();
            }
          }
          const isIn = isBad(lab.run) && isDone;
          const walk = isBad(lab.run) ? clamp((step - lab.run.depth) / 2.2 / lab.run.depth) : 0;
          const middle = at(HEART);
          if (isIn) line(pen, partial(lab.run.path.map((spot) => at(spot.square)), walk), RED, 5);
          if (walk < 1) heart(pen, middle.x, middle.y, cell * 0.66 * (1 + 0.06 * Math.sin(now / 200)));
          const robotAt = isIn ? partial(lab.run.path.map((spot) => at(spot.square)), walk).at(-1) : at({ x: 0, y: 6 });
          if (robotAt) robot(pen, robotAt.x, robotAt.y, cell * 0.62, { line: INK, isHappy: walk >= 1 });
          const count = SQUARES.filter((square) => isWall(lab.map, square)).length;
          const isSolved = !isBad(lab.run) && isDone;
          find(panel, "h3").textContent = isSolved ? (count <= 8 ? `Solved with ${count}. That's the fewest.` : `Safe, with ${count} walls`) : `${count} ${count === 1 ? "wall" : "walls"}`;
          find(panel, "p").textContent = isSolved ? (count <= 8 ? `TLA-ts checked all ${lab.run.spots.length} states. The robot can't get in.` : "It can be done with 8.") : isDone ? `The robot still gets in, in ${lab.run.depth} moves.` : "Checking…";
          panel.dataset.tone = isSolved ? "good" : "";
        },
        leave: () => lab.setMap(before),
      };
    },
  },
  {
    name: "Music box",
    line: "Every state is a note. A safe maze resolves. A bug ends on the wrong chord.",
    isDark: true,
    make: (host, lab) => {
      const board = flat(host);
      const button = add(host, `<button type="button" class="sound">Play with sound</button>`);
      let audio: AudioContext | undefined;
      const SCALE = [0, 2, 4, 7, 9, 12, 14];
      const play = (tone: number, length: number, loud: number, wave: OscillatorType = "triangle") => {
        if (!audio) return;
        const voice = audio.createOscillator();
        const level = audio.createGain();
        voice.type = wave;
        voice.frequency.value = tone;
        level.gain.setValueAtTime(loud, audio.currentTime);
        level.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + length);
        voice.connect(level).connect(audio.destination);
        voice.start();
        voice.stop(audio.currentTime + length);
      };
      const getTone = (square: Square) => 196 * 2 ** ((SCALE[6 - square.y] + (square.x % 3 === 0 ? 0 : square.x % 3 === 1 ? 12 : 7)) / 12);
      button.addEventListener("click", () => {
        if (audio) {
          void audio.close();
          audio = undefined;
          button.textContent = "Play with sound";
          return;
        }
        audio = new AudioContext();
        button.textContent = "Sound off";
        lab.replay();
      });
      let played = -1;
      let startedAt = 0;
      return {
        frame: (_now, time) => {
          if (startedAt !== lab.startedAt) {
            startedAt = lab.startedAt;
            played = -1;
          }
          const { pen, width, height } = board.begin();
          const BEAT = 340;
          const step = time / BEAT;
          const columns = lab.run.depth + 2;
          const left = 40;
          const wide = (width - left * 2) / columns;
          const tall = (height - 150) / 49;
          const rows = SQUARES.toSorted((first, second) => first.y - second.y || first.x - second.x);
          const yOf = (square: Square) => 56 + rows.findIndex((item) => isSame(item, square)) * tall;
          for (let row = 0; row < 7; row += 1) {
            pen.fillStyle = row % 2 === 0 ? "#ffffff08" : "#ffffff03";
            pen.fillRect(left, 56 + row * 7 * tall, width - left * 2, 7 * tall);
          }
          for (let column = 0; column <= columns; column += 1) line(pen, [{ x: left + column * wide, y: 56 }, { x: left + column * wide, y: 56 + 49 * tall }], column % 4 === 0 ? "#ffffff26" : "#ffffff10");
          const beat = Math.floor(step);
          if (beat > played && beat <= lab.run.depth + 1) {
            played = beat;
            const notes = lab.run.spots.filter((spot) => spot.depth === beat);
            for (const [index, spot] of notes.entries()) {
              const isEnd = isSame(spot.square, HEART);
              setTimeout(() => (isEnd ? [110, 116.5, 155.6, 164.8].forEach((tone) => play(tone, 2.2, 0.11, "sawtooth")) : play(getTone(spot.square), 0.9, 0.09)), index * 38);
            }
            if (beat === lab.run.depth + 1 && !isBad(lab.run)) for (const tone of [196, 246.9, 293.7, 392]) play(tone, 2.6, 0.09);
          }
          const isDone = step > lab.run.depth + 1;
          for (const spot of lab.run.spots) {
            const x = left + spot.depth * wide;
            const y = yOf(spot.square);
            const hit = step >= spot.depth ? Math.exp(-(step - spot.depth) * 1.8) : 0;
            const isHot = isOnPath(lab.run, spot) && isDone;
            const isEnd = isSame(spot.square, HEART);
            pen.shadowColor = isEnd || isHot ? RED : "#5aa2ff";
            pen.shadowBlur = hit * 26 + (isHot ? 10 : 0);
            pen.fillStyle = step < spot.depth ? "#2b3446" : isEnd || isHot ? RED : `rgb(${mix(64, 230, hit)},${mix(130, 240, hit)},255)`;
            box(pen, x + 2, y - hit * 2, wide * 0.92 - 4, Math.max(6, tall * 1.5) + hit * 4, 4);
            pen.fill();
            pen.shadowBlur = 0;
          }
          const head = left + clamp(step, 0, columns) * wide;
          if (!isDone) line(pen, [{ x: head, y: 44 }, { x: head, y: 62 + 49 * tall }], "#fff", 2);
          const last = lab.run.spots.filter((spot) => spot.depth <= step).at(-1);
          if (last && !isDone) robot(pen, head, 34, 26, {});
          say(pen, getVerdict(lab.run, isDone), left, height - 44, { size: 15, tone: isDone ? (isBad(lab.run) ? "#ff5a73" : "#6ee7a0") : "#8b93a1" });
        },
        leave: () => void audio?.close(),
      };
    },
  },
];
