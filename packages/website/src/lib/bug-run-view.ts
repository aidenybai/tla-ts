import { places } from "./bug-map";
import { hasTile, LANES, REACH, type Run } from "./bug-run";
import type { Quaternion, RunRenderer, Tone } from "./bug-run-renderer";
import { LOGO_ROWS } from "./logo";
import { add, blend, clamp, scaled, smooth, vec, type Vec3 } from "./sandbox-figure";

export const DIVE_SECONDS = 1.9;
const QUARTER = Math.PI / 2;
const CELLS = LANES * 4;
const BEHIND_ROWS = 7;
const SEEN_ROWS = 78;
const TILE_SIZE = vec(0.95, 0.16, 0.95);
const MAP_LENGTH = 260;
const MAP_BEHIND = 40;
const MAP_WIDTH = 46;
const MAP_CLEARANCE = 9;
const SPARKS = 30;
const SPARK_SECONDS = 0.9;
const STREAKS = 70;

const RED: Tone = [1, 0.15, 0.12, 1];
const DARK_RED: Tone = [0.42, 0.03, 0.03, 1];
const WHITE: Tone = [0.8, 0.81, 0.84, 0.7];
const INK: Tone = [0.05, 0.05, 0.06, 1];
const GRAY: Tone = [0.4, 0.41, 0.45, 0.7];
const MAP_GRAY: Tone = [0.95, 0.97, 1.05, 0.3];
const LEVEL: Quaternion = [0, 0, 0, 1];

interface Part {
  spot: Vec3;
  size: Vec3;
  tone: Tone;
  /** How far the part leans forward, in radians. */
  pitch: number;
  roll: number;
}

interface Spark {
  spot: Vec3;
  speed: Vec3;
  born: number;
}

const getPart = (spot: Vec3, size: Vec3, tone: Tone, pitch = 0, roll = 0): Part => ({
  spot,
  size,
  tone,
  pitch,
  roll,
});

const multiply = (first: Quaternion, second: Quaternion): Quaternion => [
  first[3] * second[0] + first[0] * second[3] + first[1] * second[2] - first[2] * second[1],
  first[3] * second[1] - first[0] * second[2] + first[1] * second[3] + first[2] * second[0],
  first[3] * second[2] + first[0] * second[1] - first[1] * second[0] + first[2] * second[3],
  first[3] * second[3] - first[0] * second[0] - first[1] * second[1] - first[2] * second[2],
];
const rollBy = (angle: number): Quaternion => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
const pitchBy = (angle: number): Quaternion => [Math.sin(angle / 2), 0, 0, Math.cos(angle / 2)];
const yawBy = (angle: number): Quaternion => [0, Math.sin(angle / 2), 0, Math.cos(angle / 2)];

const rotate = (turn: Quaternion, vector: Vec3): Vec3 => {
  const turned = multiply(multiply(turn, [vector.x, vector.y, vector.z, 0]), [
    -turn[0],
    -turn[1],
    -turn[2],
    turn[3],
  ]);
  return vec(turned[0], turned[1], turned[2]);
};

const getSpot = (angle: number, across: number, height: number, distance: number) =>
  vec(
    across * Math.cos(angle) - (height - REACH) * Math.sin(angle),
    across * Math.sin(angle) + (height - REACH) * Math.cos(angle),
    -distance,
  );

const LOGO_PARTS = LOGO_ROWS.flatMap((row, down) =>
  Array.from(row).flatMap((mark, across) =>
    mark === "X"
      ? [
          getPart(
            vec((across - 4) * 0.036, 0.82 - (down - 4) * 0.036, 0.225),
            vec(0.036, 0.036, 0.02),
            INK,
          ),
        ]
      : [],
  ),
);

const getRunnerParts = (run: Run): Part[] => {
  const stride = run.time * 15;
  const isAirborne = run.height > 0.05 || run.status === "falling";
  const swing = isAirborne ? 0.9 : Math.sin(stride);
  const bob = isAirborne ? 0 : Math.abs(Math.cos(stride)) * 0.05;
  const head = [
    getPart(vec(0, 0.82, 0), vec(0.54, 0.44, 0.44), WHITE),
    getPart(vec(0, 0.84, -0.22), vec(0.42, 0.22, 0.04), INK),
    ...LOGO_PARTS,
    getPart(vec(0, 0.46, 0), vec(0.34, 0.3, 0.24), GRAY),
  ].map((part) => ({ ...part, spot: add(part.spot, vec(0, bob, 0)) }));
  return [
    ...head,
    ...[-1, 1].flatMap((hand) => [
      getPart(
        vec(hand * 0.1, 0.17, hand * swing * 0.13),
        vec(0.12, 0.34, 0.13),
        WHITE,
        hand * swing * 0.8,
      ),
      getPart(
        vec(hand * 0.25, 0.46 + bob, -hand * swing * 0.12),
        vec(0.1, 0.3, 0.11),
        WHITE,
        -hand * swing * 1.1,
        isAirborne ? hand * 1.1 : hand * 0.2,
      ),
    ]),
  ];
};

const getBugParts = (time: number): Part[] => {
  const lift = 0.34 + 0.05 * Math.sin(time * 4);
  return [
    getPart(vec(0, lift, 0.06), vec(0.52, 0.3, 0.62), RED),
    getPart(vec(0, lift + 0.16, 0.06), vec(0.05, 0.02, 0.6), DARK_RED),
    getPart(vec(-0.14, lift + 0.16, 0.12), vec(0.12, 0.02, 0.12), DARK_RED),
    getPart(vec(0.14, lift + 0.16, 0.12), vec(0.12, 0.02, 0.12), DARK_RED),
    getPart(vec(0, lift - 0.02, -0.33), vec(0.32, 0.22, 0.2), DARK_RED),
    ...[-1, 1].flatMap((hand) => [
      getPart(vec(hand * 0.1, lift + 0.16, -0.46), vec(0.04, 0.24, 0.04), RED, -0.7, -hand * 0.4),
      ...[-0.2, 0.05, 0.3].map((along, index) =>
        getPart(
          vec(hand * 0.34, lift - 0.14, along),
          vec(0.06, 0.32, 0.06),
          DARK_RED,
          Math.sin(time * 16 + index * 2.1 + hand) * 0.45,
          hand * 0.75,
        ),
      ),
    ]),
  ];
};

const getShade = (row: number, cell: number) => {
  const mixed = Math.sin(row * 12.9898 + cell * 78.233) * 43758.5453;
  return mixed - Math.floor(mixed);
};

const cubes = places
  .map((spot, index) => ({ spot, index }))
  .toSorted((first, second) => first.spot[0] - second.spot[0])
  .map((cube, order) => {
    const reach = Math.max(0.05, Math.hypot(cube.spot[1], cube.spot[2]));
    const away = (MAP_CLEARANCE + reach * MAP_WIDTH) / reach;
    return {
      index: cube.index,
      across: cube.spot[1] * away,
      height: cube.spot[2] * away,
      along: (order / places.length) * MAP_LENGTH,
      size: 0.7 + getShade(cube.index, 3) * 1.5,
    };
  });

export const createRunView = (renderer: RunRenderer, isReduced: boolean) => {
  let roll = 0;
  let tilt = 0;
  let across = 0;
  let height = 0;
  let punch = 0;
  let sparks: Spark[] = [];

  const drawParts = (parts: Part[], spot: Vec3, turn: Quaternion, scale: number) => {
    for (const part of parts)
      renderer.addBlock({
        center: add(spot, rotate(turn, scaled(part.spot, scale))),
        size: scaled(part.size, scale),
        turn: multiply(turn, multiply(rollBy(part.roll), pitchBy(part.pitch))),
        tone: part.tone,
      });
  };

  const drawTrack = (run: Run) => {
    const first = Math.floor(run.distance) - BEHIND_ROWS;
    for (let row = first; row < first + SEEN_ROWS + BEHIND_ROWS; row++) {
      for (let cell = 0; cell < CELLS; cell++) {
        if (!hasTile(run.track, row, cell)) continue;
        const angle = Math.floor(cell / LANES) * QUARTER;
        const shade = 0.5 + 0.4 * getShade(row, cell);
        renderer.addBlock({
          center: getSpot(angle, (cell % LANES) + 0.5 - REACH, -TILE_SIZE.y / 2, row + 0.5),
          size: TILE_SIZE,
          turn: rollBy(angle),
          tone: [shade * 0.93, shade * 0.95, shade, 0],
        });
      }
    }
  };

  const drawMap = (run: Run, found: Set<number>) => {
    for (const cube of cubes) {
      const ahead = (((cube.along - run.distance) % MAP_LENGTH) + MAP_LENGTH) % MAP_LENGTH;
      const far = 1 - smooth(MAP_LENGTH * 0.7, MAP_LENGTH, ahead);
      renderer.addBlock({
        center: vec(cube.across, cube.height, MAP_BEHIND - run.distance - ahead),
        size: scaled(vec(cube.size, cube.size, cube.size), far),
        turn: LEVEL,
        tone: found.has(cube.index) ? RED : MAP_GRAY,
      });
    }
  };

  return {
    burst: (run: Run) => {
      punch = 1;
      const angle = run.side * QUARTER;
      sparks = Array.from({ length: SPARKS }, () => ({
        spot: getSpot(angle, run.across, run.height + 0.5, run.distance + 0.6),
        speed: vec((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, -9 - Math.random() * 12),
        born: run.time,
      }));
    },
    draw: (run: Run, found: Set<number>, seconds: number, dim: number) => {
      const angle = run.side * QUARTER;
      const settle = (speed: number) => 1 - Math.exp(-seconds * speed);
      roll += (angle - roll) * settle(9);
      tilt += (angle - tilt) * settle(20);
      punch *= Math.exp(-seconds * 5);
      const body = getSpot(angle, run.across, run.height, run.distance);
      const inTunnel = getSpot(-roll, body.x, body.y + REACH, 0);
      across += (inTunnel.x - across) * settle(12);
      height += (Math.max(-1, inTunnel.y + REACH) - height) * settle(8);

      drawTrack(run);
      drawMap(run, found);

      for (let index = 0; index < STREAKS; index++) {
        const turned = getShade(index, 1) * Math.PI * 2;
        const reach = 5 + getShade(index, 2) * 14;
        const passed = (getShade(index, 5) * 120 + run.distance * 1.6) % 120;
        renderer.addBlock({
          center: vec(
            Math.cos(turned) * reach,
            Math.sin(turned) * reach,
            -(run.distance + 100 - passed),
          ),
          size: vec(0.03, 0.03, 2.4),
          turn: LEVEL,
          tone: [0.3, 0.31, 0.36, 1],
        });
      }

      const tumble = run.status === "falling" ? run.height * 0.9 : 0;
      const lean = run.drift * -0.045;
      const turn = multiply(rollBy(tilt + lean), pitchBy(tumble - 0.12));
      if (run.status !== "over") drawParts(getRunnerParts(run), body, turn, 1);
      if (run.status === "running") renderer.addLight({ spot: body, power: 0.12 + punch * 1.6 });

      for (const bug of run.track.bugs) {
        const ahead = bug.row - run.distance;
        if (bug.isCaught || ahead < -BEHIND_ROWS || ahead > SEEN_ROWS) continue;
        const wall = Math.floor(bug.cell / LANES) * QUARTER;
        const lane = (bug.cell % LANES) + 0.5 - REACH;
        renderer.addLight({ spot: getSpot(wall, lane, 0.7, bug.row + 0.5), power: 1.1 });
        const facing = Math.sin(run.time * 1.7 + bug.order) * 0.7 + (bug.order % 2) * Math.PI;
        drawParts(
          getBugParts(run.time + bug.order),
          getSpot(wall, lane, 0, bug.row + 0.5),
          multiply(rollBy(wall), yawBy(facing)),
          1.25,
        );
      }

      sparks = sparks.filter((spark) => run.time - spark.born < SPARK_SECONDS);
      for (const [index, spark] of sparks.entries()) {
        const age = run.time - spark.born;
        const size = 0.16 * (1 - age / SPARK_SECONDS) * (0.5 + getShade(index, 9));
        renderer.addBlock({
          center: add(spark.spot, scaled(spark.speed, age)),
          size: vec(size, size, size),
          turn: rollBy(age * 6 + index),
          tone: RED,
        });
      }

      const dive = isReduced ? 1 : clamp(run.time / DIVE_SECONDS, 0, 1);
      const arrived = 1 - (1 - dive) ** 3;
      const closeEye = getSpot(roll, across * 0.72, 1.95 + height * 0.45, run.distance - 4.3);
      const closeTarget = getSpot(roll, across * 0.82, 1.15 + height * 0.35, run.distance + 5);
      const farEye = vec(26, 30, 46 - run.distance);
      const mix = (start: Vec3, end: Vec3) =>
        vec(
          blend(start.x, end.x, arrived),
          blend(start.y, end.y, arrived),
          blend(start.z, end.z, arrived),
        );
      const speed = clamp((run.distance - 40) / 900, 0, 1);
      const tall = clamp(1.25 - innerWidth / innerHeight, 0, 0.8);
      renderer.draw({
        eye: mix(farEye, closeEye),
        target: mix(vec(0, 0, -run.distance - 26), closeTarget),
        above: vec(-Math.sin(roll), Math.cos(roll), 0),
        view: 1.13 + speed * 0.2 + tall * 0.32 + (isReduced ? 0 : punch * 0.05),
        haze: 0.028,
        speed: isReduced ? 0 : 0.5 + speed * 0.7 + (1 - arrived) * 2,
        punch: isReduced ? 0 : punch,
        dim,
        time: run.time,
      });
    },
  };
};

export type RunView = ReturnType<typeof createRunView>;
