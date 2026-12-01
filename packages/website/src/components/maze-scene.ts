import {
  add,
  ball,
  blend,
  clamp,
  place,
  pressed,
  rgb,
  scaled,
  smooth,
  surface,
  vec,
  within,
  type Frame,
  type Shape,
  type Vec3,
} from "@/lib/sandbox-figure";
import { createRenderer, getCameraAxes, type Genie, isDark, KIND } from "@/lib/sandbox-render";
import type { SearchState } from "@/lib/search";

export const MAZE_MAP = [
  ".......",
  ".......",
  "..#.#..",
  "..#o#..",
  "..###..",
  ".......",
  ".......",
];
export const MAZE_HEART = { x: 3, y: 3 };

export interface Square {
  x: number;
  y: number;
}

export const getStateSquare = (state: SearchState | undefined): Square => {
  const values = new Map(state?.variables.map((variable) => [variable.name, variable.value]));
  return { x: Number(values.get("x")), y: Number(values.get("y")) };
};

export interface MazeView {
  player: Square;
  yaw: number;
  trail: Square[];
  cameFrom: Square | undefined;
  reached: (Square & { isFailing: boolean })[];
  route: Square[] | undefined;
  isHeartTaken: boolean;
  isStill: boolean;
}

const EYE = vec(0.5, 12, 6.4);
const TARGET = vec(0.5, 0, 0.62);
const REACH = 3.4;
export interface PlainCamera {
  eye: Vec3;
  target: Vec3;
  reach: number;
  fog: number[];
  genie: Genie | undefined;
}

export interface Tried {
  square: Square;
  parent: number;
}

export interface PlainBoard {
  layout: number;
  column: number;
  row: number;
  pours: number[];
  width: number;
  depth: number;
  player: Square;
  hop: number;
  yaw: number;
  reached: number;
  way: number | undefined;
  end: "none" | "pass" | "bug";
  isHeartTaken: boolean;
  isNear: boolean;
}

const PLAIN_PITCH = 9;
const GREEN = [0.24, 0.84, 0.55];
const WALL_HEIGHT = 0.7;
const BOT = { size: 0.4, lift: 0.5 };
const BOT_VISOR = [0.05, 0.62, 0.36, 0.22];
const MOVE_MS = 190;
const RED = [0.92, 0.12, 0.2];

const LIGHT = {
  track: rgb("#FDFDFC"),
  block: rgb("#F6F5F3"),
  floor: rgb("#FFFFFF"),
  heart: rgb("#FF5A7E"),
  heartShadow: rgb("#C2224F"),
  wireFill: rgb("#FDFDFC"),
  trail: rgb("#0383F5"),
  way: rgb("#0383F5"),
};
const DARK = {
  track: rgb("#222221"),
  block: rgb("#2A2A28"),
  floor: rgb("#191918"),
  heart: rgb("#FF5A7E"),
  heartShadow: rgb("#FF2D62"),
  wireFill: rgb("#191918"),
  trail: rgb("#4DA1FF"),
  way: rgb("#4DA1FF"),
};

const getCube = (): Shape => {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const faces = [
    [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)],
    [vec(-1, 0, 0), vec(0, 0, 1), vec(0, 1, 0)],
    [vec(0, 1, 0), vec(0, 0, 1), vec(1, 0, 0)],
    [vec(0, -1, 0), vec(1, 0, 0), vec(0, 0, 1)],
    [vec(0, 0, 1), vec(1, 0, 0), vec(0, 1, 0)],
    [vec(0, 0, -1), vec(0, 1, 0), vec(1, 0, 0)],
  ];
  for (const [normal, across, upward] of faces) {
    const base = positions.length / 3;
    for (const [first, second] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      positions.push(
        normal.x + first * across.x + second * upward.x,
        normal.y + first * across.y + second * upward.y,
        normal.z + first * across.z + second * upward.z,
      );
      normals.push(normal.x, normal.y, normal.z);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions, normals, indices };
};

const LOBE = 0.5;
const TIP = -1.25;

const isInsideHeart = (x: number, y: number) => {
  if (Math.hypot(x - LOBE, y) <= LOBE || Math.hypot(x + LOBE, y) <= LOBE) return true;
  if (y > 0 || y < TIP) return false;
  const reach = Math.hypot(LOBE, -TIP);
  const tangent = Math.sqrt(reach * reach - LOBE * LOBE);
  const angle = Math.atan2(-TIP, LOBE) - Math.asin(LOBE / reach);
  const sideX = tangent * Math.cos(angle);
  const sideY = TIP + tangent * Math.sin(angle);
  const width =
    y < sideY
      ? (sideX * (y - TIP)) / (sideY - TIP)
      : sideX + ((LOBE - sideX) * (y - sideY)) / -sideY;
  return Math.abs(x) <= width;
};

const getHeartEdge = (turn: number) => {
  const middle = -0.4;
  const angle = turn * Math.PI * 2;
  let low = 0;
  let high = 2;
  for (let pass = 0; pass < 24; pass += 1) {
    const radius = (low + high) / 2;
    if (isInsideHeart(Math.sin(angle) * radius, middle + Math.cos(angle) * radius)) low = radius;
    else high = radius;
  }
  return vec(Math.sin(angle) * low, middle + Math.cos(angle) * low, 0);
};

const getHeart = (): Shape => {
  const size = 0.36;
  const centre = (0.5 + TIP) / 2;
  const samples = 384;
  const edges = Array.from({ length: samples }, (_edge, index) => getHeartEdge(index / samples));
  return surface(96, 16, (turn, travel) => {
    const innerPlace = (((turn % 1) + 1) % 1) * samples;
    const index = Math.floor(innerPlace);
    const from = edges[index % samples];
    const target = edges[(index + 1) % samples];
    const swell = Math.sin(Math.PI * travel) ** 0.5;
    return vec(
      blend(from.x, target.x, innerPlace - index) * size * swell,
      (blend(from.y, target.y, innerPlace - index) - centre) * size * swell,
      -Math.cos(Math.PI * travel) * 0.15,
    );
  });
};

const dome = (sphere: Vec3) => {
  const across = blend(0.5, 0.86, smooth(-0.5, 0.75, sphere.y));
  const upward = sphere.y < 0 ? 0.5 : 0.72;
  return vec(
    Math.sign(sphere.x) * Math.abs(sphere.x) ** across,
    Math.sign(sphere.y) * Math.abs(sphere.y) ** upward,
    Math.sign(sphere.z) * Math.abs(sphere.z) ** across,
  );
};

const getPatches = (patches: number[][]): Shape => ({
  positions: patches.flatMap((entry) => [
    entry[0],
    0,
    entry[1],
    entry[0],
    0,
    entry[3],
    entry[2],
    0,
    entry[3],
    entry[2],
    0,
    entry[1],
  ]),
  normals: patches.flatMap(() => [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
  indices: patches.flatMap((_patch, index) =>
    [0, 1, 2, 0, 2, 3].map((corner) => index * 4 + corner),
  ),
});

const getGround = (square: Square) => vec(square.x - 2.5, 0, square.y - 2.5);

export const createMazeScene = (canvas: HTMLCanvasElement, map: string[]) => {
  const renderer = createRenderer(canvas);
  if (!renderer) return undefined;
  const meshes = {
    cube: renderer.store(getCube()),
    disc: renderer.store(ball(32, vec(1, 0.001, 1))),
    heart: renderer.store(getHeart()),
    botHead: renderer.storeWire(ball(24, vec(1, 0.9, 0.9), dome), 24),
    botEar: renderer.storeWire(ball(10, vec(0.11, 0.27, 0.27), pressed("x")), 10),
    botCap: renderer.storeWire(ball(12, vec(0.19, 0.07, 0.19), pressed("y")), 12),
  };
  const squares = map.flatMap((row, y) => [...row].map((kind, x) => ({ x, y, kind })));
  const walls = squares.filter((square) => square.kind === "#");
  const heart = squares.find((square) => square.kind === "o") ?? { x: 0, y: 0 };
  const isWall = (square: Square) => map[square.y]?.[square.x] === "#";
  let step = { from: vec(0, 0, 0), to: vec(0, 0, 0), startedAt: 0, isFirst: true };
  let aspect = 1;

  const drawBot = (bot: Frame, fill: number[], isCheering: boolean, isWhole: boolean) => {
    renderer.drawWire(meshes.botHead, bot, {
      tone: fill,
      kind: KIND.visor,
      cheer: isCheering ? 1 : 0,
      visor: BOT_VISOR,
    });
    if (!isWhole) return;
    renderer.drawWire(meshes.botCap, within(bot, place(vec(0, 0.92, -0.04))), { tone: fill });
    for (const side of [-1, 1])
      renderer.drawWire(meshes.botEar, within(bot, place(vec(side * 1.03, -0.06, -0.04))), {
        tone: fill,
      });
  };

  const draw = (view: MazeView, now: number) => {
    const colours = isDark() ? DARK : LIGHT;
    const seconds = view.isStill ? 0 : now / 1000;
    aspect = renderer.begin(EYE, TARGET, REACH);
    const drawBox = (centre: Vec3, half: Vec3, tone: number[], kind: number) =>
      renderer.draw(meshes.cube, place(centre, 0, half), { tone, kind });
    drawBox(vec(0.5, -5, 0.5), vec(120, 0.01, 120), colours.floor, KIND.floor);
    drawBox(vec(0.5, -0.25, 0.5), vec(3.5, 0.25, 3.5), colours.track, KIND.track);
    for (const wall of walls)
      drawBox(
        add(getGround(wall), vec(0, WALL_HEIGHT / 2, 0)),
        vec(0.5, WALL_HEIGHT / 2, 0.5),
        colours.block,
        KIND.box,
      );

    const target = getGround(view.player);
    if (step.isFirst || view.isStill)
      step = { from: target, to: target, startedAt: 0, isFirst: false };
    if (target.x !== step.to.x || target.z !== step.to.z)
      step = {
        from: view.cameFrom ? getGround(view.cameFrom) : step.to,
        to: target,
        startedAt: now,
        isFirst: false,
      };
    const progress = smooth(0, 1, clamp((now - step.startedAt) / MOVE_MS, 0, 1));
    const hop = Math.sin(Math.PI * progress) * 0.22;
    const innerPlace = vec(
      blend(step.from.x, step.to.x, progress),
      0,
      blend(step.from.z, step.to.z, progress),
    );
    const hasArrived = progress >= 1;

    if (!(view.isHeartTaken && hasArrived))
      renderer.draw(
        meshes.heart,
        place(
          add(getGround(heart), vec(0, 0.62 + 0.07 * Math.sin(seconds * 2.4), 0)),
          seconds * 1.6,
        ),
        { tone: colours.heart, kind: KIND.heart },
      );

    const bot = place(
      add(innerPlace, vec(0, BOT.lift + hop + 0.03 * Math.sin(seconds * 3), 0)),
      view.yaw,
      vec(BOT.size, BOT.size, BOT.size),
    );
    drawBot(bot, colours.wireFill, view.isHeartTaken && hasArrived, true);

    renderer.drawBlended(() => {
      for (const square of view.reached)
        renderer.draw(
          meshes.cube,
          place(add(getGround(square), vec(0, 0.012, 0)), 0, vec(0.5, 0.004, 0.5)),
          {
            tone: square.isFailing ? RED : colours.trail,
            alpha: square.isFailing ? 0.22 : 0.09,
            isFlat: true,
          },
        );
      const drawWay = (way: Square[], tone: number[], alpha: number) => {
        for (const [index, square] of way.slice(1).entries()) {
          const from = getGround(way[index]);
          const innerTarget = getGround(square);
          renderer.draw(
            meshes.cube,
            place(
              vec((from.x + innerTarget.x) / 2, 0.016, (from.z + innerTarget.z) / 2),
              0,
              vec(
                Math.abs(innerTarget.x - from.x) / 2 + 0.03,
                0.004,
                Math.abs(innerTarget.z - from.z) / 2 + 0.03,
              ),
            ),
            { tone, alpha, isFlat: true },
          );
        }
      };
      drawWay(view.trail, colours.way, 1);
      if (view.route) drawWay(view.route, view.isHeartTaken ? RED : colours.way, 1);
      const isOverWall = isWall({
        x: Math.round(innerPlace.x + 2.5),
        y: Math.round(innerPlace.z + 2.5),
      });
      renderer.draw(
        meshes.disc,
        place(
          add(innerPlace, vec(0, isOverWall ? WALL_HEIGHT + 0.01 : 0.016, 0)),
          0,
          vec(0.36, 1, 0.36),
        ),
        { tone: [0, 0, 0], kind: KIND.shadow, alpha: 1 - 0.4 * clamp(hop, 0, 1) },
      );
      if (!(view.isHeartTaken && hasArrived))
        renderer.draw(
          meshes.disc,
          place(add(getGround(heart), vec(0, 0.016, 0)), 0, vec(0.32, 1, 0.32)),
          { tone: colours.heartShadow, kind: KIND.shadow, alpha: 0.9 },
        );
    });
  };

  const layouts: {
    walls: Square[];
    heart: Square;
    washes: ReturnType<typeof renderer.store>[];
    ways: ReturnType<typeof renderer.store>[];
  }[] = [];

  const addLayout = (layoutMap: string[], tried: Tried[]) => {
    const layoutSquares = layoutMap.flatMap((row, y) =>
      [...row].map((kind, x) => ({ x, y, kind })),
    );
    layouts.push({
      walls: layoutSquares.filter((square) => square.kind === "#"),
      heart: layoutSquares.find((square) => square.kind === "o") ?? { x: 0, y: 0 },
      washes: tried.map((_state, last) =>
        renderer.store(
          getPatches(
            tried
              .slice(0, last + 1)
              .map((state) => [
                state.square.x - 3,
                state.square.y - 3,
                state.square.x - 2,
                state.square.y - 2,
              ]),
          ),
        ),
      ),
      ways: tried.map((_state, last) => {
        const patches: number[][] = [];
        for (let index = last; tried[index].parent !== -1; index = tried[index].parent) {
          const target = getGround(tried[index].square);
          const from = getGround(tried[tried[index].parent].square);
          patches.push([
            Math.min(from.x, target.x) - 0.03,
            Math.min(from.z, target.z) - 0.03,
            Math.max(from.x, target.x) + 0.03,
            Math.max(from.z, target.z) + 0.03,
          ]);
        }
        return renderer.store(getPatches(patches));
      }),
    });
    return layouts.length - 1;
  };

  const drawPlain = (camera: PlainCamera, boards: PlainBoard[], now: number) => {
    const colours = isDark() ? DARK : LIGHT;
    const seconds = now / 1000;
    renderer.begin(camera.eye, camera.target, camera.reach, true, camera.fog);
    if (camera.genie) renderer.pour(camera.genie);
    for (const board of boards) {
      renderer.turn(board.pours);
      const layout = layouts[board.layout];
      const base = place(
        vec(board.column * PLAIN_PITCH, 0, board.row * PLAIN_PITCH),
        0,
        vec(board.width, board.depth, board.depth),
      );
      renderer.draw(
        meshes.cube,
        within(base, place(vec(0.5, -0.25, 0.5), 0, vec(3.5, 0.25, 3.5))),
        {
          tone: colours.track,
          kind: KIND.track,
        },
      );
      for (const wall of layout.walls)
        renderer.draw(
          meshes.cube,
          within(
            base,
            place(
              add(getGround(wall), vec(0, WALL_HEIGHT / 2, 0)),
              0,
              vec(0.5, WALL_HEIGHT / 2, 0.5),
            ),
          ),
          { tone: colours.block, kind: KIND.box },
        );
      if (!board.isHeartTaken)
        renderer.draw(
          meshes.heart,
          within(
            base,
            place(
              add(getGround(layout.heart), vec(0, 0.62 + 0.07 * Math.sin(seconds * 2.4), 0)),
              seconds * 1.6,
            ),
          ),
          { tone: colours.heart, kind: KIND.heart },
        );
      const innerPlace = getGround(board.player);
      const bot = within(
        base,
        place(
          add(innerPlace, vec(0, BOT.lift + board.hop, 0)),
          board.yaw,
          vec(BOT.size, BOT.size, BOT.size),
        ),
      );
      if (board.isNear) drawBot(bot, colours.wireFill, board.isHeartTaken, true);
      else renderer.draw(meshes.botHead.fill, bot, { tone: colours.way, isFlat: true });
      renderer.drawBlended(() => {
        renderer.draw(layout.washes[board.reached - 1], within(base, place(vec(0, 0.012, 0))), {
          tone: board.end === "pass" ? GREEN : board.end === "bug" ? RED : colours.trail,
          alpha: board.end === "none" ? 0.12 : 0.24,
          isFlat: true,
        });
        if (board.way !== undefined)
          renderer.draw(layout.ways[board.way], within(base, place(vec(0, 0.016, 0))), {
            tone: board.isHeartTaken ? RED : colours.way,
            isFlat: true,
          });
        if (!board.isNear) return;
        const isOverWall = layout.walls.some(
          (wall) => wall.x === Math.round(board.player.x) && wall.y === Math.round(board.player.y),
        );
        renderer.draw(
          meshes.disc,
          within(
            base,
            place(
              add(innerPlace, vec(0, isOverWall ? WALL_HEIGHT + 0.01 : 0.016, 0)),
              0,
              vec(0.36, 1, 0.36),
            ),
          ),
          { tone: [0, 0, 0], kind: KIND.shadow, alpha: 1 - 0.4 * clamp(board.hop, 0, 1) },
        );
        if (!board.isHeartTaken)
          renderer.draw(
            meshes.disc,
            within(
              base,
              place(add(getGround(layout.heart), vec(0, 0.016, 0)), 0, vec(0.32, 1, 0.32)),
            ),
            { tone: colours.heartShadow, kind: KIND.shadow, alpha: 0.9 },
          );
      });
    }
  };

  const pick = (across: number, down: number): Square => {
    const axes = getCameraAxes(EYE, TARGET);
    const from = add(
      EYE,
      add(
        scaled(axes.right, (across * 2 - 1) * REACH * aspect),
        scaled(axes.up, (1 - down * 2) * REACH),
      ),
    );
    const hit = add(from, scaled(axes.back, from.y / axes.back.y));
    return { x: Math.floor(hit.x + 3), y: Math.floor(hit.z + 3) };
  };

  const projectBoard = (column: number, row: number) =>
    renderer.project(vec(column * PLAIN_PITCH + 0.5, 0.6, row * PLAIN_PITCH + 0.5));

  return { draw, pick, addLayout, drawPlain, projectBoard };
};
