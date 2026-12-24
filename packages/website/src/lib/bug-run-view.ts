import { edges, places } from "./bug-map";
import { getRadius, getShape, getStep, type Item, type Run } from "./bug-run";
import { getItemParts, getRunnerParts, type Part } from "./bug-run-models";
import { getSkyPalette, getTilePalette, mixColors, type Palette } from "./bug-run-palettes";
import type { Color, Quaternion, RunRenderer } from "./bug-run-renderer";
import { add, blend, clamp, cross, scaled, smooth, vec, type Vec3 } from "./sandbox-figure";

const INTRO_SECONDS = 2.1;
const INTRO_HOLD = 0.35;
const BEHIND_ROWS = 6;
const INTRO_BEHIND_ROWS = 34;
const SEEN_ROWS = 84;
const BUILT_ROWS = 50;
const TILE_HEIGHT = 0.3;
const TILE_GAP = 0.05;
const MAP_LENGTH = 300;
const MAP_BEHIND = 40;
const MAP_WIDTH = 60;
const MAP_CLEARANCE = 17;
const MAX_LINK = 45;
const SPARK_SECONDS = 0.75;
const SCARF_PIECES = 9;
const SCARF_SPACING = 0.19;
const RED: Color = [1, 0.2, 0.17];
const GOLD: Color = [1, 0.74, 0.12];
const WHITE: Color = [1, 1, 1];
const LEVEL: Quaternion = [0, 0, 0, 1];

interface Spark {
  spot: Vec3;
  speed: Vec3;
  color: Color;
  born: number;
  size: number;
}

interface BurstOptions {
  color: Color;
  count: number;
  power: number;
}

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

const pointAlong = (way: Vec3): Quaternion => {
  const axis = cross(vec(0, 0, 1), way);
  const size = Math.hypot(axis.x, axis.y, axis.z, 1 + way.z);
  return [axis.x / size, axis.y / size, axis.z / size, (1 + way.z) / size];
};

const getSpot = (angle: number, across: number, beneath: number, distance: number) =>
  vec(
    across * Math.cos(angle) - beneath * Math.sin(angle),
    across * Math.sin(angle) + beneath * Math.cos(angle),
    -distance,
  );

const getShade = (row: number, cell: number) => {
  const mixed = Math.sin(row * 12.9898 + cell * 78.233) * 43758.5453;
  return mixed - Math.floor(mixed);
};

const lighten = (color: Color, share: number): Color => [
  blend(color[0], 1, share),
  blend(color[1], 1, share),
  blend(color[2], 1, share),
];

const stars = places.map((place) => {
  const reach = Math.max(0.05, Math.hypot(place[1], place[2]));
  const away = (MAP_CLEARANCE + reach * MAP_WIDTH) / reach;
  return vec(place[1] * away, place[2] * away, 0);
});
for (const [order, star] of places
  .map((place, index) => ({ index, across: place[0] }))
  .toSorted((first, second) => first.across - second.across)
  .entries())
  stars[star.index] = add(stars[star.index], vec(0, 0, -(order / places.length) * MAP_LENGTH));

const links = edges.flatMap((edge) => {
  const way = add(stars[edge.to], scaled(stars[edge.from], -1));
  const length = Math.hypot(way.x, way.y, way.z);
  return length > MAX_LINK
    ? []
    : [
        {
          middle: scaled(add(stars[edge.to], stars[edge.from]), 0.5),
          turn: pointAlong(scaled(way, 1 / length)),
          length,
        },
      ];
});

export const createRunView = (renderer: RunRenderer, isReduced: boolean) => {
  let clock = isReduced ? INTRO_SECONDS : 0;
  let roll = 0;
  let tilt = 0;
  let across = 0;
  let height = 0;
  let punch = 0;
  let shake = 0;
  let rush = 0;
  let squash = 0;
  let sparks: Spark[] = [];
  let trail: Vec3[] = [];

  const drawParts = (parts: Part[], spot: Vec3, turn: Quaternion, scale: number) => {
    for (const part of parts)
      renderer.addBlock({
        center: add(spot, rotate(turn, scaled(part.spot, scale))),
        size: scaled(part.size, scale),
        turn: multiply(turn, multiply(rollBy(part.roll), pitchBy(part.pitch))),
        color: part.color,
        glow: part.glow,
        round: part.round * scale,
      });
  };

  const drawTrack = (run: Run, behind: number) => {
    const first = Math.floor(run.distance) - behind;
    const beat = 0.5 + 0.5 * Math.sin(clock * 9);
    for (let row = first; row < run.distance + SEEN_ROWS; row++) {
      const shape = getShape(row);
      const step = getStep(shape);
      const radius = getRadius(shape);
      const palette = getTilePalette(row);
      const tiles = row < 0 ? run.track.rows[0] : run.track.rows[row];
      const ahead = row - run.distance;
      const isBridge = row > run.bridgeEnd - 22 && row < run.bridgeEnd;
      for (let cell = 0; cell < shape.sides * shape.lanes; cell++) {
        if (!((tiles.tiles >> cell) & 1)) continue;
        const shade = getShade(row, cell);
        const built = isReduced
          ? 1
          : smooth(
              0,
              1,
              clamp((SEEN_ROWS - 4 - ahead - shade * 12) / (SEEN_ROWS - BUILT_ROWS), 0, 1),
            );
        if (built === 0) continue;
        const angle = Math.floor(cell / shape.lanes) * step;
        const isPad = Boolean((tiles.pads >> cell) & 1);
        const isBoost = Boolean((tiles.boosts >> cell) & 1);
        const isLit = isPad || isBoost || isBridge;
        const base = mixColors(palette.tile, palette.otherTile, 0.5 - 0.5 * Math.cos(angle));
        const lift = isPad ? 0.1 + 0.07 * beat : 0;
        const size = (1 - TILE_GAP) * (0.35 + 0.65 * built);
        renderer.addBlock({
          center: getSpot(
            angle,
            (cell % shape.lanes) + 0.5 - shape.lanes / 2,
            lift - radius - TILE_HEIGHT / 2 - (1 - built) * (7 + shade * 9),
            row + 0.5,
          ),
          size: vec(size, TILE_HEIGHT, size),
          turn: multiply(
            rollBy(angle + (1 - built) * (shade - 0.5) * 3),
            pitchBy((1 - built) * 1.5),
          ),
          color: isLit ? palette.accent : lighten(base, shade * 0.1 + ((row + cell) % 2) * 0.05),
          glow: isLit ? 0.55 + 0.35 * beat : 0,
          round: 0,
        });
        if (!isBoost) continue;
        for (const hand of [-1, 1])
          renderer.addBlock({
            center: getSpot(
              angle,
              (cell % shape.lanes) + 0.5 - shape.lanes / 2 + hand * 0.16,
              0.02 - radius,
              row + 0.5 + ((clock * 2) % 0.4) - 0.2,
            ),
            size: vec(0.13, 0.05, 0.5),
            turn: multiply(rollBy(angle), yawBy(hand * 0.8)),
            color: WHITE,
            glow: 1,
            round: 0,
          });
      }
    }
  };

  const drawSky = (run: Run, found: Set<number>, palette: Palette) => {
    const getAhead = (depth: number) =>
      (((-depth - run.distance * 0.75) % MAP_LENGTH) + MAP_LENGTH) % MAP_LENGTH;
    const starColor = lighten(palette.horizon, 0.35);
    const lineColor: Color = [
      blend(palette.top[0], palette.horizon[0], 0.55),
      blend(palette.top[1], palette.horizon[1], 0.55),
      blend(palette.top[2], palette.horizon[2], 0.55),
    ];
    const getFade = (ahead: number) => 1 - smooth(MAP_LENGTH * 0.5, MAP_LENGTH * 0.95, ahead);
    for (const [index, star] of stars.entries()) {
      const ahead = getAhead(star.z);
      const isFound = found.has(index);
      const size = (isFound ? 1.5 : 0.35 + getShade(index, 3) * 0.55) * getFade(ahead);
      renderer.addBlock({
        center: vec(star.x, star.y, MAP_BEHIND - run.distance - ahead),
        size: vec(size, size, size),
        turn: rollBy(0.78),
        color: isFound ? RED : starColor,
        glow: 1,
        round: isFound ? 1 : 0,
      });
    }
    for (const link of links) {
      const ahead = getAhead(link.middle.z);
      const fade = getFade(ahead);
      renderer.addBlock({
        center: vec(link.middle.x, link.middle.y, MAP_BEHIND - run.distance - ahead),
        size: vec(0.07 * fade, 0.07 * fade, link.length),
        turn: link.turn,
        color: lineColor,
        glow: 1,
        round: 0,
      });
    }
  };

  const drawItem = (run: Run, item: Item, accent: Color) => {
    const radius = getRadius(getShape(item.row));
    const isFlying = item.height > 1;
    const isBug = item.kind === "bug" || item.kind === "gold";
    const hop = isBug ? 0 : Math.sin(clock * 4 + item.row) * 0.07;
    const spot = getSpot(item.angle, item.across, item.height + hop - radius, item.row + 0.5);
    const facing = isBug
      ? Math.PI + Math.sin(clock * 1.6 + item.order * 2) * 0.55
      : clock * (item.kind === "pip" ? 3 : 1.8);
    const grown = smooth(0, 1, clamp((BUILT_ROWS + 12 - item.row + run.distance) / 10, 0, 1));
    drawParts(
      getItemParts(item.kind, clock + item.order, isFlying, accent),
      spot,
      multiply(rollBy(item.angle), yawBy(facing)),
      grown * (item.kind === "gold" ? 1.35 : 1.12),
    );
    if (isBug) renderer.addLight({ spot: add(spot, getSpot(item.angle, 0, 0.6, 0)), power: 0.5 });
  };

  const drawScarf = (run: Run, body: Vec3, accent: Color) => {
    trail = [body, ...trail.filter((spot) => spot.z - body.z < 3 && spot.z > body.z)];
    const upward = getSpot(tilt, 0, 1, 0);
    const sideways = getSpot(tilt, 1, 0, 0);
    for (let piece = 0; piece < SCARF_PIECES; piece++) {
      const behind = 0.24 + piece * SCARF_SPACING;
      const past = trail.find((spot) => spot.z - body.z >= behind) ?? body;
      const share = piece / SCARF_PIECES;
      const wave = Math.sin(clock * 13 - piece * 0.85) * 0.13 * share;
      renderer.addBlock({
        center: add(
          add(
            vec(blend(body.x, past.x, 0.8), blend(body.y, past.y, 0.8), body.z + behind),
            scaled(upward, 0.7 + wave + share * 0.16),
          ),
          scaled(sideways, Math.sin(clock * 9 - piece * 0.7) * 0.1 * share),
        ),
        size: vec(0.25 - share * 0.1, 0.07, SCARF_SPACING * 1.35),
        turn: multiply(rollBy(tilt), pitchBy(Math.cos(clock * 13 - piece * 0.85) * 0.5 * share)),
        color: accent,
        glow: 0.25,
        round: 0.03,
      });
    }
    renderer.addBlock({
      center: add(body, scaled(upward, 0.68)),
      size: vec(0.42, 0.13, 0.36),
      turn: rollBy(tilt),
      color: accent,
      glow: 0.25,
      round: 0.06,
    });
    if (!run.hasShield) return;
    for (let bead = 0; bead < 10; bead++) {
      const turned = clock * 3 + (bead / 10) * Math.PI * 2;
      renderer.addBlock({
        center: add(
          body,
          rotate(
            rollBy(tilt),
            vec(
              Math.cos(turned) * 0.68,
              0.6 + Math.sin(turned * 2) * 0.12,
              Math.sin(turned) * 0.68,
            ),
          ),
        ),
        size: vec(0.11, 0.11, 0.11),
        turn: LEVEL,
        color: accent,
        glow: 1,
        round: 1,
      });
    }
  };

  const burst = (run: Run, options: BurstOptions) => {
    const radius = getRadius(getShape(run.distance));
    for (let index = 0; index < options.count; index++)
      sparks.push({
        spot: getSpot(run.angle, run.across, run.height + 0.4 - radius, run.distance + 0.5),
        speed: vec(
          (Math.random() - 0.5) * options.power,
          (Math.random() - 0.5) * options.power,
          -11 - Math.random() * options.power,
        ),
        color: options.color,
        born: clock,
        size: 0.1 + Math.random() * 0.16,
      });
  };

  return {
    restart: () => {
      clock = INTRO_SECONDS;
      roll = 0;
      tilt = 0;
      across = 0;
      sparks = [];
      trail = [];
    },
    react: (run: Run) => {
      const accent = getTilePalette(run.distance).accent;
      for (const event of run.events) {
        if (event === "catch") {
          const isGold = run.taken.at(-1)?.kind === "gold";
          punch = isGold ? 1.3 : 0.8;
          shake = isGold ? 0.7 : 0.35;
          burst(run, { color: isGold ? GOLD : RED, count: isGold ? 46 : 26, power: 11 });
        }
        if (event === "pip") burst(run, { color: accent, count: 4, power: 5 });
        if (event === "land") {
          squash = 1;
          burst(run, { color: WHITE, count: 5, power: 5 });
        }
        if (event === "bounce" || event === "save" || event === "shield") {
          punch = 0.6;
          shake = 0.4;
          burst(run, { color: accent, count: 30, power: 13 });
        }
        if (event === "fall") shake = 0.8;
      }
    },
    draw: (run: Run, found: Set<number>, seconds: number, dim: number) => {
      const settle = (speed: number) => 1 - Math.exp(-seconds * speed);
      clock += seconds;
      roll += (run.angle - roll) * settle(8);
      tilt += (run.angle - tilt) * settle(20);
      punch *= Math.exp(-seconds * 5);
      shake *= Math.exp(-seconds * 6);
      squash *= Math.exp(-seconds * 11);
      rush += (Number(run.boostLeft > 0.2) - rush) * settle(5);
      const palette = getSkyPalette(run.distance);
      const radius = getRadius(getShape(run.distance));
      const body = getSpot(run.angle, run.across, run.height - radius, run.distance);
      const seen = getSpot(-roll, body.x, body.y, 0);
      across += (seen.x - across) * settle(11);
      height += (Math.max(-1, seen.y + radius) - height) * settle(8);
      const intro = smooth(INTRO_HOLD, INTRO_SECONDS, clock);

      drawTrack(run, intro < 1 ? INTRO_BEHIND_ROWS : BEHIND_ROWS);
      drawSky(run, found, palette);
      for (const item of run.track.items) {
        const ahead = item.row - run.distance;
        if (!item.isTaken && ahead > -BEHIND_ROWS && ahead < BUILT_ROWS + 12)
          drawItem(run, item, getTilePalette(item.row).accent);
      }

      const tumble =
        run.status === "falling" ? run.height * 0.8 : clamp(run.climb * 0.012, -0.12, 0.12);
      const turn = multiply(
        multiply(rollBy(tilt - run.drift * 0.035), yawBy(-run.drift * 0.07)),
        pitchBy(tumble - 0.1 - rush * 0.15),
      );
      if (run.status !== "over") {
        const parts = getRunnerParts({
          stride: run.distance * 1.35,
          isAirborne: run.height > 0.05 || run.status === "falling",
          climb: run.climb,
          steer: run.drift / 7,
          time: clock,
          accent: palette.accent,
        }).map((part) => ({
          ...part,
          spot: vec(
            part.spot.x * (1 + squash * 0.2),
            part.spot.y * (1 - squash * 0.22),
            part.spot.z,
          ),
          size: vec(
            part.size.x * (1 + squash * 0.2),
            part.size.y * (1 - squash * 0.22),
            part.size.z,
          ),
        }));
        drawParts(parts, body, turn, 1.05);
        drawScarf(run, body, RED);
      }

      sparks = sparks.filter((spark) => clock - spark.born < SPARK_SECONDS);
      for (const [index, spark] of sparks.entries()) {
        const age = clock - spark.born;
        const size = spark.size * (1 - age / SPARK_SECONDS);
        renderer.addBlock({
          center: add(spark.spot, scaled(spark.speed, age)),
          size: vec(size, size, size),
          turn: multiply(rollBy(age * 7 + index), pitchBy(age * 5)),
          color: spark.color,
          glow: 0.9,
          round: 0.02,
        });
      }

      const fast = clamp(run.distance / 1200, 0, 1);
      const tall = clamp(1.25 - innerWidth / innerHeight, 0, 0.8);
      const wobble = isReduced ? 0 : shake * 0.12;
      const eye = add(
        getSpot(
          roll,
          across * 0.74,
          2.75 + height * 0.45 - radius,
          run.distance - 4.9 - rush * 0.5,
        ),
        vec(Math.sin(clock * 71) * wobble, Math.sin(clock * 83 + 1) * wobble, 0),
      );
      const target = getSpot(roll, across * 0.86, 0.95 + height * 0.42 - radius, run.distance + 5);
      const swing = (1 - intro) * 2.75;
      const front = add(body, vec(Math.sin(swing) * 2.7, 1.15, Math.cos(swing) * 2.7));
      const face = add(body, vec(0, 0.85, 0));
      const mix = (start: Vec3, end: Vec3) =>
        vec(
          blend(start.x, end.x, intro),
          blend(start.y, end.y, intro),
          blend(start.z, end.z, intro),
        );
      renderer.draw({
        eye: mix(front, eye),
        target: mix(face, target),
        above: vec(-Math.sin(roll), Math.cos(roll), 0),
        view: 1.08 + fast * 0.14 + tall * 0.36 + (isReduced ? 0 : rush * 0.24 + punch * 0.04),
        bend: [
          0.0036 * Math.sin(run.distance / 62) * intro,
          0.0026 * Math.sin(run.distance / 43 + 0.6) * intro,
        ],
        horizon: palette.horizon,
        top: palette.top,
        accent: palette.accent,
        shade: { spot: body, power: run.status === "running" ? 1 : 0 },
        speed: isReduced ? 0 : 0.25 + fast * 0.4 + rush * 1.3,
        punch: isReduced ? 0 : punch,
        dim,
        time: clock,
      });
    },
  };
};

export type RunView = ReturnType<typeof createRunView>;
