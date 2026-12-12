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
import { createRenderer, getCameraAxes, isDark, KIND, SCENE_COLORS } from "@/lib/sandbox-render";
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
export const MAZE_START: Square = { x: 0, y: 6 };
export const MAZE_HEART = { x: 3, y: 3 };

export interface Square {
  x: number;
  y: number;
}

export const DIRECTIONS = [
  { name: "up", move: [0, -1], key: "ArrowUp", glyph: "↑" },
  { name: "left", move: [-1, 0], key: "ArrowLeft", glyph: "←" },
  { name: "down", move: [0, 1], key: "ArrowDown", glyph: "↓" },
  { name: "right", move: [1, 0], key: "ArrowRight", glyph: "→" },
] as const;

export type Direction = (typeof DIRECTIONS)[number];

const isWall = (square: Square) => MAZE_MAP[square.y]?.[square.x] === "#";

export const getNextSquare = (from: Square, direction: Direction): Square => {
  const next = { x: from.x + direction.move[0], y: from.y + direction.move[1] };
  return MAZE_MAP[next.y]?.[next.x] === undefined || isWall(next) ? from : next;
};

export const getHeartMoves = (start: Square) => {
  const paths = new Map<string, Direction[]>([[`${start.x} ${start.y}`, []]]);
  const waiting = [start];
  for (const from of waiting) {
    const moves = paths.get(`${from.x} ${from.y}`) ?? [];
    if (from.x === MAZE_HEART.x && from.y === MAZE_HEART.y) return moves;
    for (const direction of DIRECTIONS) {
      const next = getNextSquare(from, direction);
      if (paths.has(`${next.x} ${next.y}`)) continue;
      paths.set(`${next.x} ${next.y}`, [...moves, direction]);
      waiting.push(next);
    }
  }
  return [];
};

export const getStateSquare = (state: SearchState | undefined): Square => {
  const values = new Map(state?.variables.map((variable) => [variable.name, variable.value]));
  return { x: Number(values.get("x")), y: Number(values.get("y")) };
};

export interface MazeView {
  player: Square;
  yaw: number;
  trail: Square[];
  /** The steps tried before the trail, oldest first, which fade like after-images. */
  echoes: Square[][];
  cameFrom: Square | undefined;
  reached: (Square & { isFailing: boolean })[];
  route: Square[] | undefined;
  isHeartTaken: boolean;
  isStill: boolean;
}

const EYE = vec(0.5, 12, 6.4);
const TARGET = vec(0.5, 0, 0.62);
const REACH = 3.4;
const WALL_HEIGHT = 0.7;
const BOT = { size: 0.4, lift: 0.5 };
const BOT_VISOR = [0.05, 0.62, 0.36, 0.22];
const MOVE_MS = 190;
const ECHO_ALPHA = 0.4;
const ECHO_FADE = 0.12;
const DIMMED_ALPHA = 0.25;
const RED = [0.92, 0.12, 0.2];

const LIGHT = {
  track: rgb("#FBFBFB"),
  block: rgb("#EEEFF3"),
  floor: SCENE_COLORS.light.void,
  heart: rgb("#FF5A7E"),
  heartShadow: rgb("#C2224F"),
  wireFill: rgb("#FBFBFB"),
  way: SCENE_COLORS.light.line,
};
const DARK = {
  track: rgb("#252937"),
  block: rgb("#393D49"),
  floor: SCENE_COLORS.dark.void,
  heart: rgb("#FF5A7E"),
  heartShadow: rgb("#FF2D62"),
  wireFill: SCENE_COLORS.dark.void,
  way: SCENE_COLORS.dark.line,
};
const SCREEN = {
  track: rgb("#070D16"),
  block: rgb("#0C1522"),
  floor: SCENE_COLORS.screen.void,
  heart: rgb("#FF6A8B"),
  heartShadow: rgb("#FF2D62"),
  wireFill: SCENE_COLORS.screen.void,
  way: SCENE_COLORS.screen.line,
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

const getGround = (square: Square) => vec(square.x - 2.5, 0, square.y - 2.5);

export const createMazeScene = (canvas: HTMLCanvasElement, isScreen: boolean) => {
  const renderer = createRenderer(canvas, isScreen);
  if (!renderer) return undefined;
  const meshes = {
    cube: renderer.store(getCube()),
    disc: renderer.store(ball(32, vec(1, 0.001, 1))),
    heart: renderer.store(getHeart()),
    botHead: renderer.storeWire(ball(24, vec(1, 0.9, 0.9), dome), 24),
    botEar: renderer.storeWire(ball(10, vec(0.11, 0.27, 0.27), pressed("x")), 10),
    botCap: renderer.storeWire(ball(12, vec(0.19, 0.07, 0.19), pressed("y")), 12),
  };
  const squares = MAZE_MAP.flatMap((row, y) => [...row].map((kind, x) => ({ x, y, kind })));
  const walls = squares.filter((square) => square.kind === "#");
  const heart = MAZE_HEART;
  let step = { from: vec(0, 0, 0), to: vec(0, 0, 0), startedAt: 0, isFirst: true };
  let aspect = 1;

  const drawBot = (bot: Frame, fill: number[], isCheering: boolean) => {
    renderer.drawWire(meshes.botHead, bot, {
      tone: fill,
      kind: KIND.visor,
      cheer: isCheering ? 1 : 0,
      visor: BOT_VISOR,
    });
    renderer.drawWire(meshes.botCap, within(bot, place(vec(0, 0.92, -0.04))), { tone: fill });
    for (const side of [-1, 1])
      renderer.drawWire(meshes.botEar, within(bot, place(vec(side * 1.03, -0.06, -0.04))), {
        tone: fill,
      });
  };

  const draw = (view: MazeView, now: number) => {
    const colours = isScreen ? SCREEN : isDark() ? DARK : LIGHT;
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
    drawBot(bot, colours.wireFill, view.isHeartTaken && hasArrived);

    renderer.drawBlended(() => {
      for (const square of view.reached)
        renderer.draw(
          meshes.cube,
          place(add(getGround(square), vec(0, 0.012, 0)), 0, vec(0.5, 0.004, 0.5)),
          {
            tone: square.isFailing ? RED : colours.way,
            alpha: square.isFailing ? 0.22 : 0.09,
            isFlat: true,
          },
        );
      const drawWay = (way: Square[], tone: number[], alpha: number) => {
        const last = way.at(-1);
        const isLed = last?.x === view.player.x && last.y === view.player.y;
        for (const [index, square] of way.slice(1).entries()) {
          const from = getGround(way[index]);
          const innerTarget = isLed && index === way.length - 2 ? innerPlace : getGround(square);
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
      for (const [index, echo] of view.echoes.entries())
        drawWay(
          echo,
          colours.way,
          Math.max(ECHO_ALPHA, 1 - (view.echoes.length - index) * ECHO_FADE) *
            (view.isHeartTaken ? blend(1, DIMMED_ALPHA, progress) : 1),
        );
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

  return { draw, pick };
};
