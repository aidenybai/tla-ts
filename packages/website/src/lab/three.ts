import { MAZE_MAP } from "@/components/maze-scene";
import {
  add, BLUE, clamp, code, CODE, deep, find, FIXED_MAP, flat, HEART, heartPath, isBad, isSame, isWall, mapCode, RED, robot, SQUARES, times, type Variant, verdict,
} from "./core";
import { getRun, type Run, type Spot, START } from "./run";
import { WALK_MS } from "./scene";

const FULL = "position:absolute;inset:0;width:100%;height:100%";
const getMove = (from: Spot | undefined, next: Spot | undefined) =>
  !from || !next ? "" : next.square.x > from.square.x ? "right" : next.square.x < from.square.x ? "left" : next.square.y > from.square.y ? "down" : "up";

/** One robot's walk, as a test would take it: it never thinks to try the gap. */
const getTestRun = (keys: string): Run => {
  const spots: Spot[] = [{ square: START, parent: undefined, depth: 0 }];
  for (const key of keys) {
    const last = spots[spots.length - 1];
    const square = { x: last.square.x + (key === "r" ? 1 : key === "l" ? -1 : 0), y: last.square.y + (key === "d" ? 1 : key === "u" ? -1 : 0) };
    spots.push({ square, parent: last, depth: last.depth + 1 });
  }
  return { spots, path: [], depth: spots.length - 1 };
};

export const THREE: Variant[] = [
  {
    name: "Side by side",
    line: "Your demo, turned around: the maze gets half the box instead of a corner.",
    make: (host, lab) => {
      const card = add(host, `<div class="card split"><div class="bar"><span class="tab on">TypeScript</span><span class="tab">TLA+</span><span class="tab">Statechart</span></div><div class="left"></div><div class="right"></div></div>`);
      const say = verdict(find(card, ".bar"), lab);
      const update = code(find(card, ".left"), lab);
      const stage = deep(find(card, ".right"), lab, FULL);
      return {
        frame: (now, time) => {
          const when = times(lab.run, "swarm");
          stage.draw(now, "swarm");
          update(time, when.tick);
          say(time >= when.found);
        },
        leave: stage.leave,
      };
    },
  },
  {
    name: "The map is the maze",
    line: "The MAP in the code is the real board. You build walls right inside the source.",
    make: (host, lab) => {
      const root = add(host, `<div class="inline"><pre class="code big"></pre></div>`);
      const pre = find(root, "pre");
      pre.insertAdjacentHTML("beforeend", `<div>${CODE.head}</div><div><i class="k">const</i> MAP = [</div><div class="hole"></div><div>];</div><div>${CODE.moves}\n\n${CODE.rest}</div>`);
      const stage = deep(find(pre, ".hole"), lab, FULL);
      const say = verdict(host, lab, "position:absolute;right:20px;bottom:18px;background:#fff;padding:4px 10px;border-radius:8px");
      return {
        frame: (now, time) => {
          stage.draw(now, "swarm", { look: { zoom: 1.02 } });
          say(time >= times(lab.run, "swarm").found);
        },
        leave: stage.leave,
      };
    },
  },
  {
    name: "Swarm",
    line: "One robot splits into every robot it could be. That's what checking every state means.",
    isDark: true,
    make: (host, lab) => {
      const stage = deep(host, lab, FULL);
      const update = mapCode(add(host, `<pre class="code over" style="left:36px;top:32px"></pre>`), lab);
      const count = add(host, `<div class="count"><b>0</b><span></span></div>`);
      return {
        frame: (now, time) => {
          const when = times(lab.run, "swarm");
          stage.draw(now, "swarm", { look: { shift: host.clientWidth > 700 ? -2.3 : 0 } });
          update(time, when.tick);
          const isDone = time >= when.found;
          find(count, "b").textContent = String(lab.run.spots.filter((spot) => spot.depth * when.tick <= time).length);
          count.dataset.tone = isDone && isBad(lab.run) ? "bad" : "";
          find(count, "span").textContent = !isDone ? "states" : isBad(lab.run) ? `states in, one robot is at the heart. ${lab.run.depth} moves.` : "states. The heart is safe in all of them.";
        },
        leave: stage.leave,
      };
    },
  },
  {
    name: "Chase",
    line: "When there's a bug, the camera drops behind the robot and rides it to the heart.",
    isDark: true,
    make: (host, lab) => {
      const stage = deep(host, lab, FULL);
      const count = add(host, `<div class="count"><b>0</b><span></span></div>`);
      return {
        frame: (now, time) => {
          const when = times(lab.run, "chase");
          stage.draw(now, "chase");
          const isRiding = when.isFailing && time > when.walkFrom && time < when.home;
          const step = clamp(Math.floor((time - when.walkFrom) / WALK_MS) + 1, 0, lab.run.depth);
          find(count, "b").textContent = isRiding ? String(step) : String(lab.run.spots.filter((spot) => spot.depth * when.tick <= time).length);
          find(count, "span").textContent = isRiding ? `move("${getMove(lab.run.path[step - 1], lab.run.path[step])}")` : time < when.found ? "states" : isBad(lab.run) ? "states. Following the one that broke the rule." : "states. The heart is safe in all of them.";
        },
        leave: stage.leave,
      };
    },
  },
  {
    name: "Through its eyes",
    line: "You are the robot. The trace TLA-ts found plays back in first person.",
    isDark: true,
    make: (host, lab) => {
      const stage = deep(host, lab, FULL);
      const visor = add(host, `<div class="visor"></div>`);
      const log = add(host, `<pre class="hud"></pre>`);
      const mini = flat(host, "position:absolute;right:40px;bottom:40px;width:120px;height:120px");
      return {
        frame: (now, time) => {
          const when = times(lab.run, "eye");
          stage.draw(now, "eye");
          const isIn = when.isFailing && time > when.walkFrom - 350 && time < when.home + 300;
          visor.style.opacity = isIn ? "1" : "0";
          const step = clamp(Math.floor((time - when.walkFrom) / WALK_MS) + 1, 0, lab.run.depth);
          log.style.opacity = isIn ? "1" : "0";
          log.textContent = lab.run.path.slice(1, step + 1).map((spot, index) => `${String(index + 1).padStart(2)}  move("${getMove(spot.parent, spot)}")`).join("\n") + (time > when.taken ? "\n\n    heartIsSafe() is false" : "");
          log.dataset.tone = time > when.taken ? "bad" : "";
          const { pen, width } = mini.begin();
          const cell = width / 7;
          for (const square of SQUARES) {
            const trail = lab.run.path.findIndex((spot) => isSame(spot.square, square));
            pen.fillStyle = isWall(lab.map, square) ? "#fff9" : isIn && trail !== -1 && trail <= step ? RED : "#fff2";
            pen.fillRect(square.x * cell + 1, square.y * cell + 1, cell - 2, cell - 2);
          }
          pen.fillStyle = RED;
          heartPath(pen, (HEART.x + 0.5) * cell, (HEART.y + 0.5) * cell, cell * 0.8);
          pen.fill();
        },
        leave: stage.leave,
      };
    },
  },
  {
    name: "A test, and every state",
    line: "Left: the test you'd write, passing. Right: the same code, checked. The whole pitch in one look.",
    isDark: true,
    make: (host, lab) => {
      const grid = add(host, `<div class="pair"><div><div class="slot"></div><h3></h3><p></p></div><div><div class="slot"></div><h3></h3><p></p></div></div>`);
      const [one, two] = [...grid.children].filter((item) => item instanceof HTMLElement);
      const test = getTestRun("rrrurrruu");
      const first = deep(find(one, ".slot"), lab, FULL, { canPaint: false });
      const second = deep(find(two, ".slot"), lab, FULL);
      return {
        frame: (now, time) => {
          first.draw(now, "walk", { run: test });
          second.draw(now, "swarm");
          const when = times(lab.run, "swarm");
          const step = clamp(Math.floor(time / 420), 0, test.depth);
          find(one, "h3").textContent = step >= test.depth ? "✓ 1 test passed" : `move("${getMove(test.spots[step], test.spots[step + 1])}")`;
          find(one, "p").textContent = `A test tries ${step + 1} states`;
          one.dataset.tone = step >= test.depth ? "good" : "";
          const isDone = time >= when.found;
          find(two, "h3").textContent = !isDone ? "npx tla maze.ts" : isBad(lab.run) ? "✗ The robot reaches the heart" : "✓ The heart is safe";
          find(two, "p").textContent = `TLA-ts tries ${lab.run.spots.filter((spot) => spot.depth * when.tick <= time).length}`;
          two.dataset.tone = !isDone ? "" : isBad(lab.run) ? "bad" : "good";
        },
        leave: () => {
          first.leave();
          second.leave();
        },
      };
    },
  },
  {
    name: "Before and after",
    line: "One character of the fix, and what it does to every state.",
    make: (host, lab) => {
      const grid = add(host, `<div class="pair light"><div><div class="slot"></div><pre class="code diff del">- "..#<u>.</u>#..",</pre><p></p></div><div><div class="slot"></div><pre class="code diff ins">+ "..#<u>#</u>#..",</pre><p></p></div></div>`);
      const [one, two] = [...grid.children].filter((item) => item instanceof HTMLElement);
      const before = getRun(MAZE_MAP);
      const after = getRun(FIXED_MAP);
      const first = deep(find(one, ".slot"), lab, FULL, { canPaint: false });
      const second = deep(find(two, ".slot"), lab, FULL, { canPaint: false });
      return {
        frame: (now, time) => {
          first.draw(now, "swarm", { map: MAZE_MAP, run: before });
          second.draw(now, "swarm", { map: FIXED_MAP, run: after });
          const isDone = time >= times(after, "swarm").found;
          find(one, "p").textContent = isDone ? `Reaches the heart in ${before.depth} moves` : "Checking…";
          find(two, "p").textContent = isDone ? `Safe in all ${after.spots.length} states` : "Checking…";
          one.dataset.tone = isDone ? "bad" : "";
          two.dataset.tone = isDone ? "good" : "";
        },
        leave: () => {
          first.leave();
          second.leave();
        },
      };
    },
  },
  {
    name: "Turntable",
    line: "Drag to spin the board. Drag the bar to run the check back and forth.",
    isDark: true,
    make: (host, lab) => {
      const stage = deep(host, lab, `${FULL};cursor:grab;touch-action:none`, { canPaint: false });
      const bar = add(host, `<label class="scrub"><input type="range" min="0" max="1000" value="0" aria-label="Time"><span></span></label>`);
      const input = bar.querySelector("input");
      let turn = -0.5;
      let height = 0.5;
      let spin = 0.0025;
      let held: number | undefined;
      stage.canvas.addEventListener("pointerdown", (event) => stage.canvas.setPointerCapture(event.pointerId));
      stage.canvas.addEventListener("pointermove", (event) => {
        if (event.buttons === 0) return;
        spin = -event.movementX * 0.008;
        turn += spin;
        height = clamp(height + event.movementY * 0.004);
      });
      input?.addEventListener("input", () => (held = Number(input.value) / 1000));
      return {
        frame: (now, time) => {
          spin += (0.0025 - spin) * 0.03;
          turn += spin;
          const when = times(lab.run, "swarm");
          const end = when.found + 1400;
          const at = held === undefined ? time : held * end;
          stage.draw(now, "swarm", { startedAt: now - at, look: { orbit: { turn, height }, zoom: 1.05 } });
          if (input && held === undefined) input.value = String(clamp(time / end) * 1000);
          find(bar, "span").textContent = `${lab.run.spots.filter((spot) => spot.depth * when.tick <= at).length} states`;
        },
        leave: stage.leave,
      };
    },
  },
  {
    name: "One bit",
    line: "The same 3D board, dithered down to ink on paper.",
    paper: "#efeadd",
    make: (host, lab) => {
      const stage = deep(host, lab, "position:absolute;inset:0;width:100%;height:100%;opacity:0");
      const small = document.createElement("canvas");
      const pen = small.getContext("2d", { willReadFrequently: true });
      const print = flat(host, "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;image-rendering:pixelated");
      const say = verdict(host, lab, `position:absolute;left:20px;top:20px;font:600 17px ${MONO_FONT};background:#efeadd;padding:6px 12px;border-radius:8px`);
      const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
      return {
        frame: (now, time) => {
          stage.draw(now, "swarm", { look: { zoom: 1 } });
          say(time >= times(lab.run, "swarm").found);
          const { pen: ink, width, height } = print.begin();
          const w = Math.round(width / 3);
          const h = Math.round(height / 3);
          if (!pen || w === 0) return;
          if (small.width !== w || small.height !== h) {
            small.width = w;
            small.height = h;
          }
          pen.clearRect(0, 0, w, h);
          pen.drawImage(stage.canvas, 0, 0, w, h);
          const image = pen.getImageData(0, 0, w, h);
          const data = image.data;
          for (let index = 0; index < w * h; index += 1) {
            const slot = index * 4;
            const x = index % w;
            const y = Math.floor(index / w);
            const [red, green, blue, alpha] = [data[slot], data[slot + 1], data[slot + 2], data[slot + 3]];
            const light = (Math.max(red, green, blue) * 0.6 + (red + green + blue) * 0.133) / 255;
            const isRed = red > 90 && red > blue * 1.7 && red > green * 1.9;
            const limit = (BAYER[(y % 4) * 4 + (x % 4)] + 0.5) / 16;
            const isBoard = alpha > 235;
            const isInk = isBoard && Math.pow(light, 0.72) < limit;
            const isGlow = isRed && (isBoard || (alpha / 255) * 0.42 > limit);
            const [r, g, b] = isInk ? [26, 24, 20] : isGlow ? [226, 32, 40] : [239, 234, 221];
            data[slot] = r;
            data[slot + 1] = g;
            data[slot + 2] = b;
            data[slot + 3] = 255;
          }
          pen.putImageData(image, 0, 0);
          ink.imageSmoothingEnabled = false;
          ink.drawImage(small, 0, 0, w * 3, h * 3);
        },
        leave: stage.leave,
      };
    },
  },
  {
    name: "You against TLA-ts",
    line: "Find the bug yourself with the arrow keys. It finishes before your third move.",
    make: (host, lab) => {
      const grid = add(host, `<div class="pair light"><div><div class="slot"></div><h3></h3><p></p></div><div><div class="slot"></div><h3></h3><p></p></div></div>`);
      const [one, two] = [...grid.children].filter((item) => item instanceof HTMLElement);
      const boards = [flat(find(one, ".slot")), flat(find(two, ".slot"))];
      let mine: Spot[] = [{ square: START, parent: undefined, depth: 0 }];
      let map = lab.map;
      let began: number | undefined;
      let movedAt = 0;
      const keys: Record<string, [number, number]> = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
      const press = (event: KeyboardEvent) => {
        const way = keys[event.key];
        if (!way) return;
        event.preventDefault();
        const last = mine[mine.length - 1];
        if (isSame(last.square, HEART)) return;
        const square = { x: last.square.x + way[0], y: last.square.y + way[1] };
        began ??= performance.now();
        if (lab.map[square.y]?.[square.x] === undefined || isWall(lab.map, square)) return;
        movedAt = performance.now();
        mine.push({ square, parent: last, depth: last.depth + 1 });
      };
      addEventListener("keydown", press);
      return {
        frame: (now) => {
          if (map !== lab.map) {
            map = lab.map;
            mine = [mine[0]];
            began = undefined;
          }
          const time = began === undefined ? -1 : now - began;
          const seen = new Set(mine.map((spot) => spot.square.y * 7 + spot.square.x));
          const isWon = isSame(mine[mine.length - 1].square, HEART);
          for (const [index, board] of boards.entries()) {
            const { pen, width, height } = board.begin();
            const cell = Math.min(width, height) / 7.6;
            const left = (width - cell * 7) / 2;
            const top = (height - cell * 7) / 2;
            const isDone = index === 1 && time > lab.run.depth * 45;
            for (const square of SQUARES) {
              const spot = lab.run.spots.find((item) => isSame(item.square, square));
              const isIn = index === 0 ? seen.has(square.y * 7 + square.x) : spot !== undefined && time >= spot.depth * 45;
              const isPath = isDone && spot !== undefined && lab.run.path.includes(spot);
              pen.fillStyle = isWall(lab.map, square) ? "#22252b" : isPath ? RED : isIn ? "#cfe0fb" : "#f1f2f4";
              box2(pen, left + square.x * cell + 2, top + square.y * cell + 2, cell - 4, 7);
            }
            pen.fillStyle = RED;
            if (index === 1 || !isWon) {
              heartPath(pen, left + 3.5 * cell, top + 3.5 * cell, cell * 0.62);
              if (isDone && isBad(lab.run)) pen.fillStyle = "#fff";
              pen.fill();
            }
            if (index === 0) {
              const last = mine[mine.length - 1];
              const from = last.parent ?? last;
              const share = clamp((now - movedAt) / 120);
              robot(pen, left + (from.square.x + (last.square.x - from.square.x) * share + 0.5) * cell, top + (from.square.y + (last.square.y - from.square.y) * share + 0.5) * cell, cell * 0.62, { body: "#fff", line: "#22252b", isHappy: isWon });
            }
          }
          find(one, "h3").textContent = isWon ? `You got it in ${mine.length - 1} moves` : `You: ${seen.size} of ${lab.run.spots.length} states`;
          find(one, "p").textContent = isWon ? "But was that the only way in?" : "Press the arrow keys";
          const count = lab.run.spots.filter((spot) => time >= spot.depth * 45).length;
          const isDone = time > lab.run.depth * 45;
          find(two, "h3").textContent = `TLA-ts: ${count} of ${lab.run.spots.length} states`;
          find(two, "p").textContent = time < 0 ? "Waiting for you to start" : !isDone ? "Checking…" : isBad(lab.run) ? `Done. Shortest way in: ${lab.run.depth} moves` : "Done. There is no way in";
          two.dataset.tone = isDone ? (isBad(lab.run) ? "bad" : "good") : "";
        },
        leave: () => removeEventListener("keydown", press),
      };
    },
  },
];

const MONO_FONT = "ui-monospace, Menlo, monospace";
const box2 = (pen: CanvasRenderingContext2D, x: number, y: number, size: number, corner: number) => {
  pen.beginPath();
  pen.roundRect(x, y, size, size, corner);
  pen.fill();
};
export const BLUE_INK = BLUE;
