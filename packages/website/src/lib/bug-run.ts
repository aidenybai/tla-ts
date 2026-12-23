import { clamp } from "./sandbox-figure";

export const LANES = 5;
export const REACH = LANES / 2;
const SIDES = 4;
const CELLS = LANES * SIDES;
const FULL_ROW = 2 ** CELLS - 1;

const GRAVITY = 26;
const JUMP_SPEED = 9;
const SHORT_JUMP_SPEED = 4.5;
const AIR_SECONDS = (2 * JUMP_SPEED) / GRAVITY;
const STEER_SPEED = 6.8;
const RUNNER_REACH = 0.3;
const FOOT_REACH = 0.22;
const JUMP_BUFFER_SECONDS = 0.12;
const LEDGE_SECONDS = 0.09;
const LEDGE_DEPTH = 0.35;
const LOST_DEPTH = 9;
const START_ROWS = 26;
const FIRST_BUG_ROW = 18;
const AHEAD_ROWS = 90;

export type RunEvent = "jump" | "land" | "turn" | "catch" | "fall";
type SectionKind = "holes" | "leaps" | "bridge" | "halls";

export interface TrackBug {
  row: number;
  cell: number;
  order: number;
  isCaught: boolean;
}

export interface Track {
  rows: number[];
  bugs: TrackBug[];
  /** The left cell of the path that every row keeps, so each track can be finished. */
  path: number;
  nextBugRow: number;
}

export interface RunInput {
  /** From -1, full left, to 1, full right. */
  steer: number;
  isJumping: boolean;
}

export interface Run {
  track: Track;
  random: () => number;
  status: "running" | "falling" | "over";
  time: number;
  distance: number;
  /** Which wall is the floor, counted in quarter turns to the right. */
  side: number;
  across: number;
  drift: number;
  height: number;
  climb: number;
  footing: number;
  jumpAsked: number;
  wasJumping: boolean;
  caught: number[];
  events: RunEvent[];
}

const wrap = (value: number, size: number) => ((value % size) + size) % size;

export const getSpeed = (distance: number) => 9 + 7 * (1 - Math.exp(-distance / 600));

const getCell = (side: number, across: number) =>
  wrap(side, SIDES) * LANES + clamp(Math.floor(across + REACH), 0, LANES - 1);

export const hasTile = (track: Track, row: number, cell: number) =>
  row < 0 || Boolean((track.rows[row] >> cell) & 1);

const pickSection = (random: () => number, row: number): SectionKind => {
  const kinds: SectionKind[] = ["holes", "leaps", "halls", "bridge"];
  return kinds[Math.floor(random() * (row < 90 ? 2 : kinds.length))];
};

const addSection = (track: Track, random: () => number) => {
  const start = track.rows.length;
  const hardness = clamp((start - START_ROWS) / 900, 0, 1);
  const kind = pickSection(random, start);
  const length = 18 + Math.floor(random() * 14);
  const openSide = Math.floor(random() * SIDES);
  const leap = Math.floor(getSpeed(start) * AIR_SECONDS * (0.35 + 0.2 * random()));
  const step = Math.floor(random() * 3) - 1;
  for (let index = 0; index < length; index++) {
    const row = track.rows.length;
    const cycle = index % (9 + leap);
    if (kind === "leaps" && cycle >= 9) {
      track.rows.push(0);
      continue;
    }
    const share = {
      holes: 0.86 - 0.42 * hardness,
      leaps: 0.95 - 0.2 * hardness,
      halls: 0.96,
      bridge: 0.12,
    }[kind];
    let tiles = 0;
    for (let cell = 0; cell < CELLS; cell++) {
      const isKept = random() < 0.62;
      const isShut = kind === "halls" && (Math.floor(cell / LANES) + openSide) % 2 === 1;
      const isSolid = isKept
        ? hasTile(track, row - 1, cell) && !isShut
        : random() < (isShut ? 0.04 : share);
      if (isSolid) tiles |= 1 << cell;
    }
    const width = hardness < 0.35 ? 3 : 2;
    for (let offset = 0; offset < width; offset++) tiles |= 1 << wrap(track.path + offset, CELLS);
    if (kind !== "leaps" && index % 4 === 3) {
      track.path = wrap(track.path + step, CELLS);
      tiles |= 1 << track.path;
      tiles |= 1 << wrap(track.path + width - 1, CELLS);
    }
    if (row >= track.nextBugRow) {
      const cell = wrap(track.path + Math.floor(random() * 7) - 2, CELLS);
      tiles |= 1 << cell;
      track.bugs.push({ row, cell, order: track.bugs.length, isCaught: false });
      track.nextBugRow = row + 8 + Math.floor(random() * 7);
    }
    track.rows.push(tiles);
  }
};

export const createRun = (random: () => number): Run => ({
  track: {
    rows: Array.from({ length: START_ROWS }, () => FULL_ROW),
    bugs: [{ row: FIRST_BUG_ROW, cell: 2, order: 0, isCaught: false }],
    path: 1,
    nextBugRow: START_ROWS,
  },
  random,
  status: "running",
  time: 0,
  distance: 0,
  side: 0,
  across: 0,
  drift: 0,
  height: 0,
  climb: 0,
  footing: LEDGE_SECONDS,
  jumpAsked: 0,
  wasJumping: false,
  caught: [],
  events: [],
});

const isSupported = (run: Run) =>
  [-FOOT_REACH, FOOT_REACH].some((along) =>
    [-FOOT_REACH, FOOT_REACH].some((beside) =>
      hasTile(run.track, Math.floor(run.distance + along), getCell(run.side, run.across + beside)),
    ),
  );

const climbWall = (run: Run) => {
  const limit = REACH - RUNNER_REACH;
  if (Math.abs(run.across) <= limit) return;
  const turn = Math.sign(run.across);
  run.side += turn;
  run.across = -turn * (REACH - Math.max(run.height, RUNNER_REACH));
  run.height = RUNNER_REACH;
  run.climb = 0;
  run.events.push("turn");
};

const catchBugs = (run: Run) => {
  for (const bug of run.track.bugs) {
    if (bug.isCaught || Math.abs(bug.row + 0.5 - run.distance) > 0.75) continue;
    const isNear =
      Math.floor(bug.cell / LANES) === wrap(run.side, SIDES) &&
      Math.abs((bug.cell % LANES) + 0.5 - REACH - run.across) < 0.85 &&
      run.height < 1.2;
    if (!isNear) continue;
    bug.isCaught = true;
    run.caught.push(bug.order);
    run.events.push("catch");
  }
};

export const stepRun = (run: Run, input: RunInput, seconds: number) => {
  if (run.status === "over") return;
  while (run.track.rows.length < run.distance + AHEAD_ROWS) addSection(run.track, run.random);
  run.time += seconds;
  if (run.status === "falling") {
    run.climb -= GRAVITY * seconds;
    run.height += run.climb * seconds;
    run.distance += getSpeed(run.distance) * 0.6 * seconds;
    if (run.height < -LOST_DEPTH) run.status = "over";
    return;
  }

  run.drift += (input.steer * STEER_SPEED - run.drift) * (1 - Math.exp(-seconds * 18));
  run.across += run.drift * seconds;
  run.distance += getSpeed(run.distance) * seconds;
  climbWall(run);

  run.jumpAsked =
    input.isJumping && !run.wasJumping ? JUMP_BUFFER_SECONDS : run.jumpAsked - seconds;
  run.wasJumping = input.isJumping;
  run.footing -= seconds;
  if (run.jumpAsked > 0 && run.footing > 0) {
    run.climb = JUMP_SPEED;
    run.footing = 0;
    run.jumpAsked = 0;
    run.events.push("jump");
  }
  if (!input.isJumping) run.climb = Math.min(run.climb, SHORT_JUMP_SPEED);
  run.climb -= GRAVITY * seconds;
  run.height += run.climb * seconds;
  if (run.height <= 0 && isSupported(run)) {
    if (run.climb < -2) run.events.push("land");
    run.height = 0;
    run.climb = 0;
    run.footing = LEDGE_SECONDS;
  }
  catchBugs(run);
  if (run.height < -LEDGE_DEPTH) {
    run.status = "falling";
    run.events.push("fall");
  }
};
