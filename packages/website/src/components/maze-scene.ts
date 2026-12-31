import {
  type Camera,
  createRenderer,
  getCameraAxes,
  KIND,
  MOST_WALLS,
  project,
  TILE_COUNT,
} from "@/lib/maze-render";
import {
  add,
  ball,
  blend,
  clamp,
  type Frame,
  place,
  pressed,
  scaled,
  type Shape,
  smooth,
  surface,
  vec,
  type Vec3,
  within,
} from "@/lib/sandbox-figure";
import type { SearchState } from "@/lib/search";

export type MazeMap = readonly string[];

export const MAZE_MAP: MazeMap = [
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

export const DIRECTIONS = [
  { name: "up", move: [0, -1], key: "ArrowUp", glyph: "↑" },
  { name: "left", move: [-1, 0], key: "ArrowLeft", glyph: "←" },
  { name: "down", move: [0, 1], key: "ArrowDown", glyph: "↓" },
  { name: "right", move: [1, 0], key: "ArrowRight", glyph: "→" },
] as const;

export type Direction = (typeof DIRECTIONS)[number];

const SQUARES = MAZE_MAP.flatMap((row, y) => [...row].map((_kind, x) => ({ x, y })));

const isSame = (first: Square, second: Square) => first.x === second.x && first.y === second.y;

const isWall = (map: MazeMap, square: Square) => map[square.y]?.[square.x] === "#";

const getWalls = (map: MazeMap) => SQUARES.filter((square) => isWall(map, square));

export const getNextSquare = (map: MazeMap, from: Square, direction: Direction): Square => {
  const next = { x: from.x + direction.move[0], y: from.y + direction.move[1] };
  return map[next.y]?.[next.x] === undefined || isWall(map, next) ? from : next;
};

/** Adds a wall or takes it away, except under the robot's start or the heart. */
export const toggleWall = (map: MazeMap, square: Square, start: Square): MazeMap => {
  const hasWall = isWall(map, square);
  if (map[square.y]?.[square.x] === undefined) return map;
  if (isSame(square, start) || isSame(square, MAZE_HEART)) return map;
  if (!hasWall && getWalls(map).length === MOST_WALLS) return map;
  return map.map((row, y) =>
    y === square.y
      ? `${row.slice(0, square.x)}${hasWall ? "." : "#"}${row.slice(square.x + 1)}`
      : row,
  );
};

export const getStateSquare = (state: SearchState | undefined): Square => {
  const values = new Map(state?.variables.map((variable) => [variable.name, variable.value]));
  return { x: Number(values.get("x")), y: Number(values.get("y")) };
};

export interface MazeView {
  map: MazeMap;
  /** The square under the pointer. */
  aimed?: Square;
  player: Square;
  yaw: number;
  trail: Square[];
  cameFrom: Square | undefined;
  reached: Square[];
  isHeartTaken: boolean;
  isStill: boolean;
}

const EYE = vec(-0.85, 9.4, 7.8);
const TARGET = vec(0.3, 0, 0.7);
const REACH = 4.9;
const SWAY = { across: 0.4, up: 0.25, speed: 0.35 };
const WALL_HEIGHT = 0.72;
const WALL_PRESS = 0.16;
const BOARD_EDGE = 3.72;
const BOT = { size: 0.4, lift: 0.42 };
const HOP = 0.3;
const MOVE_MS = 190;
const FLOOD_MS = 85;
const PUNCH_MS = 700;
const SPARK_COUNT = 40;
const SPARK_MS = 1100;

const HEART_SWING = 0.55;
const HEART_LEAN: Frame = {
  right: vec(1, 0, 0),
  up: vec(0, Math.cos(0.8), -Math.sin(0.8)),
  forward: vec(0, Math.sin(0.8), Math.cos(0.8)),
  origin: vec(0, 0, 0),
};

type Tone = [number, number, number];

const IDLE: Tone = [0.006, 0.0065, 0.008];
const AIMED: Tone = [0.05, 0.054, 0.066];
const REACHED: Tone = [0.012, 0.052, 0.27];
const TRAIL: Tone = [0.085, 0.29, 0.86];
const FAILED: Tone = [0.44, 0.012, 0.024];
const FAILED_TRAIL: Tone = [0.95, 0.05, 0.075];

const getBox = (centre: Vec3, half: Vec3, corner: number, steps: number): Shape => {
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
  const side = steps * 2 + 2;
  const spots = Array.from({ length: side }, (_spot, index) =>
    index <= steps
      ? { end: -1, lean: Math.tan((Math.PI / 4) * (1 - index / steps)) }
      : { end: 1, lean: Math.tan((Math.PI / 4) * ((index - steps - 1) / steps)) },
  );
  for (const [normal, across, upward] of faces) {
    const base = positions.length / 3;
    for (const first of spots)
      for (const second of spots) {
        const lean = add(
          normal,
          add(scaled(across, first.end * first.lean), scaled(upward, second.end * second.lean)),
        );
        const rounded = scaled(lean, 1 / Math.hypot(lean.x, lean.y, lean.z));
        const inner = add(normal, add(scaled(across, first.end), scaled(upward, second.end)));
        positions.push(
          centre.x + inner.x * (half.x - corner) + rounded.x * corner,
          centre.y + inner.y * (half.y - corner) + rounded.y * corner,
          centre.z + inner.z * (half.z - corner) + rounded.z * corner,
        );
        normals.push(rounded.x, rounded.y, rounded.z);
      }
    for (let row = 0; row < side - 1; row += 1)
      for (let column = 0; column < side - 1; column += 1) {
        const here = base + row * side + column;
        indices.push(here, here + side, here + side + 1, here, here + side + 1, here + 1);
      }
  }
  return { positions, normals, indices };
};

const merge = (shapes: Shape[]): Shape => ({
  positions: shapes.flatMap((shape) => shape.positions),
  normals: shapes.flatMap((shape) => shape.normals),
  indices: shapes.flatMap((shape, index) =>
    shape.indices.map((vertex) => vertex + (index * shape.positions.length) / 3),
  ),
});

const SQUARE_CARD: Shape = {
  positions: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  indices: [0, 1, 2, 0, 2, 3],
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
  const size = 0.4;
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
      -Math.cos(Math.PI * travel) * 0.17,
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

const getGround = (square: Square) => vec(square.x - 3, 0, square.y - 3);

const BOARD_CORNERS = [vec(-1, 0, -1), vec(1, 0, -1), vec(1, 0, 1), vec(-1, 0, 1)];

const REST: Camera = { eye: EYE, target: TARGET, reach: REACH };

export const BOARD_ASPECT = 20 / 19;

const getOutline = (centre: Vec3, half: number) =>
  BOARD_CORNERS.map((corner) => {
    const spot = project(REST, BOARD_ASPECT, add(centre, scaled(corner, half)));
    return `${spot.x * 100},${spot.y * 100}`;
  }).join(" ");

export const MAZE_OUTLINE = {
  board: getOutline(vec(0, 0, 0), BOARD_EDGE),
  walls: getWalls(MAZE_MAP).map((wall) =>
    getOutline(add(getGround(wall), vec(0, WALL_HEIGHT, 0)), 0.48),
  ),
};

const SPARKS = Array.from({ length: SPARK_COUNT }, (_spark, index) => {
  const turn = index * 2.399963;
  const speed = 0.7 + ((index * 0.618034) % 1) * 1.7;
  return {
    way: vec(Math.cos(turn) * speed, 2.2 + ((index * 0.754878) % 1) * 2.4, Math.sin(turn) * speed),
    size: 0.035 + ((index * 0.56984) % 1) * 0.05,
  };
});

export const createMazeScene = (canvas: HTMLCanvasElement) => {
  const renderer = createRenderer(canvas);
  if (!renderer) return undefined;
  const meshes = {
    ground: renderer.store(getBox(vec(0, -0.6, 0), vec(40, 0.1, 40), 0.01, 1)),
    slab: renderer.store(getBox(vec(0, -0.22, 0), vec(BOARD_EDGE, 0.2, BOARD_EDGE), 0.05, 3)),
    tiles: renderer.store(
      merge(
        SQUARES.map((square) =>
          getBox(add(getGround(square), vec(0, -0.05, 0)), vec(0.472, 0.05, 0.472), 0.022, 2),
        ),
      ),
    ),
    wall: renderer.store(
      getBox(vec(0, WALL_HEIGHT / 2, 0), vec(0.485, WALL_HEIGHT / 2, 0.485), 0.055, 3),
    ),
    heart: renderer.store(getHeart()),
    botHead: renderer.store(ball(48, vec(1, 0.92, 0.9), dome)),
    botEar: renderer.store(ball(20, vec(0.1, 0.25, 0.25), pressed("x"))),
    botCap: renderer.store(ball(20, vec(0.24, 0.07, 0.24), pressed("y"))),
    glow: renderer.store(SQUARE_CARD),
  };
  const heights = new Float32Array(TILE_COUNT);
  const tiles = new Float32Array(TILE_COUNT * 4);
  const lit = new Uint8Array(TILE_COUNT);
  let step = { from: vec(0, 0, 0), to: vec(0, 0, 0), startedAt: 0, isFirst: true };
  let takenAt: number | undefined = undefined;
  let drawnAt = 0;
  let camera = REST;
  let aspect = 1;

  const getCamera = (view: MazeView, now: number): Camera => {
    if (view.isStill) return REST;
    const turn = (now / 1000) * SWAY.speed;
    const punch = takenAt === undefined ? 1 : clamp((now - takenAt) / PUNCH_MS, 0, 1);
    return {
      eye: add(EYE, vec(Math.sin(turn) * SWAY.across, Math.sin(turn * 1.7) * SWAY.up, 0)),
      target: TARGET,
      reach: REACH * (1 - 0.09 * (1 - punch) ** 3),
    };
  };

  const paintTiles = (view: MazeView, now: number, seconds: number) => {
    const reached = new Set(view.reached.map((square) => square.y * 7 + square.x));
    const trail = new Set(view.trail.map((square) => square.y * 7 + square.x));
    const elapsed = takenAt === undefined ? 0 : now - takenAt;
    for (const [index, square] of SQUARES.entries()) {
      const isFailed =
        takenAt !== undefined &&
        (view.isStill ||
          elapsed >= Math.hypot(square.x - MAZE_HEART.x, square.y - MAZE_HEART.y) * FLOOD_MS);
      const level = trail.has(index) ? 2 : reached.has(index) || isFailed ? 1 : 0;
      const isAimed = view.aimed !== undefined && isSame(square, view.aimed);
      const idle = isAimed ? AIMED : IDLE;
      const tone = isFailed ? (level === 2 ? FAILED_TRAIL : FAILED) : [idle, REACHED, TRAIL][level];
      const height = isWall(view.map, square) ? (isAimed ? 1 - WALL_PRESS : 1) : 0;
      heights[index] = view.isStill
        ? height
        : heights[index] + (height - heights[index]) * (1 - Math.exp(-seconds * 16));
      const slot = index * 4;
      const mark = level + (isFailed ? 3 : 0);
      if (mark > lit[index] && !view.isStill) tiles[slot + 3] = isFailed ? 0.16 : 0.07;
      lit[index] = mark;
      const share = view.isStill
        ? 1
        : 1 - Math.exp(-seconds * (isFailed ? 24 : mark === 0 ? 5 : 14));
      for (const [channel, value] of tone.entries())
        tiles[slot + channel] += (value - tiles[slot + channel]) * share;
      tiles[slot + 3] *= view.isStill ? 0 : Math.exp(-seconds * 9);
    }
  };

  const getSpill = () => {
    const spill = [0, 0, 0];
    for (let index = 0; index < TILE_COUNT; index += 1)
      for (let channel = 0; channel < 3; channel += 1)
        spill[channel] += tiles[index * 4 + channel] / TILE_COUNT;
    return spill;
  };

  const drawBot = (bot: Frame, isCheering: boolean) => {
    renderer.draw(meshes.botHead, bot, { kind: KIND.head, cheer: isCheering ? 1 : 0 });
    renderer.draw(meshes.botCap, within(bot, place(vec(0, 0.93, -0.04))), { kind: KIND.shell });
    for (const side of [-1, 1])
      renderer.draw(meshes.botEar, within(bot, place(vec(side * 1.02, 0.02, -0.04))), {
        kind: KIND.shell,
      });
  };

  const drawLight = (centre: Vec3, size: number, tone: number[]) => {
    const axes = getCameraAxes(camera);
    renderer.draw(
      meshes.glow,
      {
        right: scaled(axes.right, size),
        up: scaled(axes.up, size),
        forward: axes.back,
        origin: centre,
      },
      { kind: KIND.glow, tone },
    );
  };

  const draw = (view: MazeView, now: number) => {
    const seconds = view.isStill ? 0 : now / 1000;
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
    const hop = Math.sin(Math.PI * progress) * HOP;
    const spot = vec(
      blend(step.from.x, step.to.x, progress),
      0,
      blend(step.from.z, step.to.z, progress),
    );
    const isTaken = view.isHeartTaken && progress >= 1;
    if (isTaken) takenAt ??= now;
    else takenAt = undefined;

    paintTiles(view, now, Math.min(0.05, Math.max(0, now - drawnAt) / 1000));
    drawnAt = now;
    camera = getCamera(view, now);
    const heart = add(getGround(MAZE_HEART), vec(0, 0.46 + 0.04 * Math.sin(seconds * 2.4), 0));
    const heartPower = isTaken ? 0 : 0.85 + 0.15 * Math.sin(seconds * 3.1);
    const robot = add(spot, vec(0, BOT.lift + hop + 0.015 * Math.sin(seconds * 3), 0));
    aspect = renderer.begin(camera, {
      tiles,
      walls: new Float32Array(
        getWalls(view.map).flatMap((wall) => [getGround(wall).x, getGround(wall).z]),
      ),
      wallHeight: WALL_HEIGHT,
      robot,
      heart,
      heartPower,
      spill: getSpill(),
    });
    const still = place(vec(0, 0, 0));
    renderer.draw(meshes.ground, still, { kind: KIND.ground });
    renderer.draw(meshes.slab, still, { kind: KIND.slab });
    renderer.draw(meshes.tiles, still, { kind: KIND.tile });
    for (const [index, square] of SQUARES.entries()) {
      if (heights[index] < 0.01) continue;
      const base = vec(0, (heights[index] - 1) * WALL_HEIGHT, 0);
      renderer.draw(meshes.wall, place(add(getGround(square), base)), { kind: KIND.wall });
    }
    drawBot(place(robot, view.yaw, vec(BOT.size, BOT.size, BOT.size)), isTaken);
    if (!isTaken)
      renderer.draw(
        meshes.heart,
        within(place(heart, HEART_SWING * Math.sin(seconds * 1.3)), HEART_LEAN),
        { kind: KIND.heart },
      );
    renderer.drawGlow(() => {
      if (!isTaken) return drawLight(heart, 1.15, [0.3 * heartPower, 0.008, 0.02]);
      if (view.isStill || takenAt === undefined) return;
      const age = (now - takenAt) / SPARK_MS;
      if (age >= 1) return;
      drawLight(heart, 1.2 + age * 3.2, [0.9 * (1 - age) ** 2, 0.07 * (1 - age), 0.12 * (1 - age)]);
      for (const spark of SPARKS)
        drawLight(
          add(heart, add(scaled(spark.way, age), vec(0, -3.4 * age * age, 0))),
          spark.size * 2.4 * (1 - age * age),
          [1, 0.3, 0.34],
        );
    });
  };

  const pick = (across: number, down: number): Square => {
    const axes = getCameraAxes(camera);
    const way = add(
      scaled(axes.back, -axes.distance),
      add(
        scaled(axes.right, (across * 2 - 1) * camera.reach * aspect),
        scaled(axes.up, (1 - down * 2) * camera.reach),
      ),
    );
    const hit = add(camera.eye, scaled(way, -camera.eye.y / way.y));
    return { x: Math.floor(hit.x + 3.5), y: Math.floor(hit.z + 3.5) };
  };

  return { draw, pick };
};
