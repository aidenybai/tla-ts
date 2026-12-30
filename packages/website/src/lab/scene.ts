import { type Camera, createRenderer, getCameraAxes, KIND, TILE_COUNT } from "./render";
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
import { type MazeMap, MAZE_HEART, type Square } from "@/components/maze-scene";
import type { Run, Spot } from "./run";

const COLUMNS = [0, 1, 2, 3, 4, 5, 6];
const SQUARES = COLUMNS.flatMap((y) => COLUMNS.map((x) => ({ x, y })));

const isSame = (first: Square, second: Square) => first.x === second.x && first.y === second.y;

const isWall = (map: MazeMap, square: Square) => map[square.y]?.[square.x] === "#";

const EYE = vec(-0.85, 9.4, 7.8);
const TARGET = vec(0.3, 0, 0.7);
const REACH = 4.9;
const SWAY = { across: 0.4, up: 0.25, speed: 0.35 };
const WALL_HEIGHT = 0.72;
const WALL_PRESS = 0.16;
const BOARD_EDGE = 3.72;
const BOT = { size: 0.4, lift: 0.42 };
const HOP = 0.3;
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
const DIMMED: Tone = [0.05, 0.004, 0.007];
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

const REST: Camera = { eye: EYE, target: TARGET, reach: REACH };

const SPARKS = Array.from({ length: SPARK_COUNT }, (_spark, index) => {
  const turn = index * 2.399963;
  const speed = 0.7 + ((index * 0.618034) % 1) * 1.7;
  return {
    way: vec(Math.cos(turn) * speed, 2.2 + ((index * 0.754878) % 1) * 2.4, Math.sin(turn) * speed),
    size: 0.035 + ((index * 0.56984) % 1) * 0.05,
  };
});

export type Mode = "swarm" | "chase" | "eye" | "walk";

export interface View {
  /** Moves the board aside, to leave room for words. */
  shift?: number;
  /** Radians around the board, with a height from 0 to 1. */
  orbit?: { turn: number; height: number };
  zoom?: number;
}

export interface LabView {
  map: MazeMap;
  aimed: Square | undefined;
  run: Run;
  mode: Mode;
  startedAt: number;
  isStill: boolean;
  look?: View;
}

const TICK = { swarm: 270, chase: 95, eye: 95, walk: 420 };
export const WALK_MS = 300;
const DIVE_MS = 1000;
const HOLD_MS = 1500;
const LEAVE_MS = 420;

/** When each part of a run happens, in milliseconds from its start. */
export const getTimes = (run: Run, mode: Mode) => {
  const found = run.depth * TICK[mode] + 200;
  const isFailing = run.path.length > 0 && mode !== "walk";
  const walkFrom = found + DIVE_MS;
  const taken = isFailing
    ? mode === "swarm"
      ? found
      : walkFrom + (run.path.length - 1) * WALK_MS
    : Infinity;
  return { tick: TICK[mode], found, walkFrom, taken, home: taken + HOLD_MS, isFailing };
};

const mixVec = (from: Vec3, target: Vec3, share: number) =>
  vec(
    blend(from.x, target.x, share),
    blend(from.y, target.y, share),
    blend(from.z, target.z, share),
  );

const isAt = (spot: Spot, square: Square) => isSame(spot.square, square);

export const createLabScene = (canvas: HTMLCanvasElement) => {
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
  let drawnAt = 0;
  let camera = REST;
  let aspect = 1;
  let heading = vec(0, 0, -1);

  const getRest = (now: number, isStill: boolean, look: View = {}): Camera => {
    const wide = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const reach = (REACH * Math.max(1, 1.08 / wide)) / (look.zoom ?? 1);
    if (look.orbit) {
      const height = 0.12 + look.orbit.height * 1.35;
      const flat = Math.cos(height) * 12.5;
      return {
        eye: vec(Math.sin(look.orbit.turn) * flat, Math.sin(height) * 12.5, Math.cos(look.orbit.turn) * flat),
        target: vec(0, 0.1, 0),
        reach,
      };
    }
    const turn = isStill ? 0 : (now / 1000) * SWAY.speed;
    const shift = look.shift ?? 0;
    return {
      eye: add(
        EYE,
        vec(shift + Math.sin(turn) * SWAY.across, Math.sin(turn * 1.7) * SWAY.up, shift * 0.09),
      ),
      target: add(TARGET, vec(shift, 0, shift * 0.09)),
      reach,
    };
  };

  const getTile = (tone: number, isFailed: boolean, idle: Tone) =>
    isFailed ? (tone === 2 ? FAILED_TRAIL : FAILED) : [idle, REACHED, TRAIL][tone];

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

  const draw = (view: LabView, now: number) => {
    const run = view.run;
    const times = getTimes(run, view.mode);
    const time = view.isStill ? 1e7 : Math.max(0, now - view.startedAt);
    const seconds = view.isStill ? 0 : now / 1000;
    const pace = Math.min(0.05, Math.max(0, now - drawnAt) / 1000);
    drawnAt = now;
    const isEye = view.mode === "eye";
    const isRiding = view.mode === "chase" || isEye;
    const isWalk = view.mode === "walk";
    const isTaken = time >= times.taken;
    const age = time - times.taken;

    const steps = isWalk ? run.spots : run.path;
    const walked = isWalk
      ? clamp(time / TICK.walk, 0, steps.length - 1)
      : isRiding && times.isFailing
        ? clamp((time - times.walkFrom) / WALK_MS, 0, steps.length - 1)
        : 0;
    const from = steps[Math.floor(walked)] ?? run.spots[0];
    const next = steps[Math.ceil(walked)] ?? from;
    const stride = smooth(0, 1, walked % 1);
    const ground = mixVec(getGround(from.square), getGround(next.square), stride);
    const leader = add(ground, vec(0, BOT.lift + Math.sin(Math.PI * stride) * HOP * 0.7, 0));
    const ahead = steps[Math.min(steps.length - 1, Math.floor(walked) + 1)] ?? next;
    const way = add(getGround(ahead.square), scaled(getGround((ahead.parent ?? ahead).square), -1));
    heading = mixVec(heading, way, 1 - Math.exp(-pace * 7));

    for (const [index, square] of SQUARES.entries()) {
      const spot = run.spots.find((item) => isAt(item, square));
      const isReached = spot !== undefined && time >= spot.depth * times.tick;
      const isFailed =
        isTaken && age >= Math.hypot(square.x - MAZE_HEART.x, square.y - MAZE_HEART.y) * FLOOD_MS;
      const step = run.path.findIndex((item) => isAt(item, square));
      const isTrail =
        step !== -1 &&
        (isRiding
          ? time >= times.found && (time >= times.walkFrom ? step <= walked + 0.4 : true)
          : isTaken);
      const isFresh =
        spot !== undefined &&
        view.mode === "swarm" &&
        !isTaken &&
        isReached &&
        time < (spot.depth + 1.6) * times.tick;
      const level = isTrail || isFresh ? 2 : isReached || isFailed ? 1 : 0;
      const isAimed = view.aimed !== undefined && isSame(square, view.aimed);
      const isDimmed = isFailed && level !== 2 && age > 1100;
      const tone = isDimmed ? DIMMED : getTile(level, isFailed, isAimed ? AIMED : IDLE);
      const height = isWall(view.map, square) ? (isAimed ? 1 - WALL_PRESS : 1) : 0;
      heights[index] = view.isStill
        ? height
        : heights[index] + (height - heights[index]) * (1 - Math.exp(-pace * 16));
      const slot = index * 4;
      const mark = level + (isFailed ? 3 : 0);
      if (mark > lit[index] && !view.isStill) tiles[slot + 3] = isFailed ? 0.16 : 0.07;
      lit[index] = mark;
      const share = view.isStill ? 1 : 1 - Math.exp(-pace * (isFailed ? 24 : mark === 0 ? 5 : 14));
      for (const [channel, value] of tone.entries())
        tiles[slot + channel] += (value - tiles[slot + channel]) * share;
      tiles[slot + 3] *= view.isStill ? 0 : Math.exp(-pace * 9);
    }

    const rest = getRest(now, view.isStill, view.look);
    const dive =
      isRiding && times.isFailing && !view.isStill
        ? smooth(times.found, times.walkFrom, time) *
          (1 - smooth(times.home, times.home + DIVE_MS, time))
        : 0;
    const close: Camera = isEye
      ? {
          eye: add(ground, add(scaled(heading, -0.28), vec(0, 0.62, 0))),
          target: add(ground, add(scaled(heading, 1.5), vec(0, 0.36, 0))),
          reach: 1.15,
        }
      : {
          eye: add(ground, add(scaled(heading, -2.5), vec(0, 1.75, 0))),
          target: add(ground, add(scaled(heading, 0.9), vec(0, 0.3, 0))),
          reach: 2.05,
        };
    const punch = isTaken ? clamp(age / PUNCH_MS, 0, 1) : 1;
    camera = {
      eye: mixVec(rest.eye, close.eye, dive),
      target: mixVec(rest.target, close.target, dive),
      reach: blend(rest.reach, close.reach, dive) * (1 - 0.09 * (1 - punch) ** 3),
    };

    const heart = add(getGround(MAZE_HEART), vec(0, 0.46 + 0.04 * Math.sin(seconds * 2.4), 0));
    const heartPower = isTaken ? 0 : 0.85 + 0.15 * Math.sin(seconds * 3.1);
    aspect = renderer.begin(camera, {
      tiles,
      walls: new Float32Array(
        SQUARES.filter((square) => isWall(view.map, square)).flatMap((wall) => [
          getGround(wall).x,
          getGround(wall).z,
        ]),
      ),
      wallHeight: WALL_HEIGHT,
      robot: isEye && dive > 0.5 ? vec(0, -40, 0) :
        isRiding || isWalk ? leader : add(getGround(run.spots[0].square), vec(0, BOT.lift, 0)),
      heart,
      heartPower,
      spill: getSpill(),
    });
    const still = place(vec(0, 0, 0));
    renderer.draw(meshes.ground, still, { kind: KIND.ground });
    renderer.draw(meshes.slab, still, { kind: KIND.slab });
    renderer.draw(meshes.tiles, still, { kind: KIND.tile });
    for (const [index, square] of SQUARES.entries())
      if (heights[index] >= 0.01)
        renderer.draw(
          meshes.wall,
          place(add(getGround(square), vec(0, (heights[index] - 1) * WALL_HEIGHT, 0))),
          { kind: KIND.wall },
        );

    if (isRiding || isWalk) {
      const yaw = Math.atan2(heading.x, heading.z);
      const idle = !isWalk && (run.path.length === 0 || time < times.found) ? 0.6 : yaw;
      if (!isEye || dive < 0.5) drawBot(place(leader, idle, vec(BOT.size, BOT.size, BOT.size)), isTaken);
    } else
      for (const spot of run.spots) {
        const landed = clamp((time - (spot.depth - 1) * times.tick) / 210, 0, 1);
        if (spot.depth > 0 && landed <= 0) continue;
        const isOnPath = run.path.includes(spot);
        const gone =
          times.isFailing && !isOnPath
            ? smooth(0, LEAVE_MS, time - times.found - 120 - spot.depth * 25)
            : 0;
        if (gone >= 1) continue;
        const share = spot.depth === 0 ? 1 : smooth(0, 1, landed);
        const base = mixVec(getGround((spot.parent ?? spot).square), getGround(spot.square), share);
        const wave = times.isFailing
          ? 0
          : clamp((time - times.found - 250 - spot.depth * 60) / 380, 0, 1);
        const hop = Math.sin(Math.PI * share) * HOP * 1.3 + Math.sin(Math.PI * wave) * 0.42;
        const size = BOT.size * (spot.depth === 0 ? 1 : 0.86) * (1 - gone) * (0.55 + 0.45 * share);
        const parent = (spot.parent ?? spot).square;
        const yaw =
          spot.depth === 0 ? 0.6 : Math.atan2(spot.square.x - parent.x, spot.square.y - parent.y);
        const settled = blend(yaw, 0.1 * Math.sin(spot.depth), smooth(0, 500, time - times.found));
        const bob = 0.012 * Math.sin(seconds * 3 + spot.depth);
        drawBot(
          place(add(base, vec(0, size * 1.05 + hop + bob, 0)), settled, vec(size, size, size)),
          (isTaken && isOnPath) || (!times.isFailing && time > times.found + 250),
        );
      }

    if (!isTaken)
      renderer.draw(
        meshes.heart,
        within(place(heart, HEART_SWING * Math.sin(seconds * 1.3)), HEART_LEAN),
        { kind: KIND.heart },
      );
    renderer.drawGlow(() => {
      if (!isTaken) return drawLight(heart, 1.15, [0.3 * heartPower, 0.008, 0.02]);
      const burst = age / SPARK_MS;
      if (view.isStill || burst >= 1) return;
      drawLight(heart, 1.2 + burst * 3.2, [
        0.9 * (1 - burst) ** 2,
        0.07 * (1 - burst),
        0.12 * (1 - burst),
      ]);
      for (const spark of SPARKS)
        drawLight(
          add(heart, add(scaled(spark.way, burst), vec(0, -3.4 * burst * burst, 0))),
          spark.size * 2.4 * (1 - burst * burst),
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
