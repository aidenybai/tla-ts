import { clamp } from "./sandbox-figure";

const GRAVITY = 27;
const JUMP_SPEED = 9.3;
const SHORT_JUMP_SPEED = 4.5;
const BOUNCE_SPEED = 14.5;
const AIR_SECONDS = (2 * JUMP_SPEED) / GRAVITY;
const BOUNCE_SECONDS = (2 * BOUNCE_SPEED) / GRAVITY;
const STEER_SPEED = 7.4;
const BOOST_SECONDS = 1.3;
const BOOST_GAIN = 1.45;
const FOOT_REACH = 0.24;
const WALL_REACH = 0.3;
const JUMP_BUFFER_SECONDS = 0.13;
const LEDGE_SECONDS = 0.1;
const LEDGE_DEPTH = 0.35;
const LOST_DEPTH = 10;
const AHEAD_ROWS = 110;
const COMBO_SECONDS = 5;
const MAX_COMBO = 9;
const BRIDGE_ROWS = 22;
export const LEVEL_ROWS = 200;
const JUNCTION_ROWS = 8;
const TAPER_ROWS = 12;
const BOUNCE_ROOM = 60;
const GOLD_EVERY = 7;

export type RunEvent =
  | "jump"
  | "land"
  | "bounce"
  | "boost"
  | "catch"
  | "pip"
  | "shield"
  | "save"
  | "level"
  | "fall";
type SectionKind =
  | "holes"
  | "leaps"
  | "spiral"
  | "islands"
  | "stripes"
  | "halls"
  | "bridge"
  | "bounce";

export interface Shape {
  sides: number;
  lanes: number;
}

const SHAPES: Shape[] = [
  { sides: 4, lanes: 5 },
  { sides: 8, lanes: 2 },
  { sides: 6, lanes: 3 },
  { sides: 5, lanes: 4 },
];

const SECTIONS: SectionKind[][] = [
  ["holes", "leaps", "islands", "spiral"],
  ["spiral", "bounce", "islands", "holes"],
  ["islands", "halls", "bounce", "spiral", "leaps"],
  ["bridge", "spiral", "bounce", "stripes", "leaps", "halls"],
];

interface Row {
  /** One bit for each cell around the tunnel that has a tile. */
  tiles: number;
  pads: number;
  boosts: number;
}

export type ItemKind = "bug" | "gold" | "pip" | "shield";

export interface Item {
  kind: ItemKind;
  row: number;
  angle: number;
  across: number;
  height: number;
  order: number;
  isTaken: boolean;
}

export interface Track {
  rows: Row[];
  items: Item[];
  /** The left cell of the path that every row keeps, so each track can be finished. */
  path: number;
  bugCount: number;
  nextBugRow: number;
  lastKind: SectionKind;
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
  /** The angle of the wall that is the floor now. */
  angle: number;
  across: number;
  drift: number;
  height: number;
  climb: number;
  footing: number;
  jumpAsked: number;
  wasJumping: boolean;
  /** Whether letting go of jump cuts this leap short. */
  isHop: boolean;
  boostLeft: number;
  hasShield: boolean;
  /** The last row of the bridge that a shield laid. */
  bridgeEnd: number;
  score: number;
  combo: number;
  comboLeft: number;
  taken: Item[];
  events: RunEvent[];
}

const wrap = (value: number, size: number) => ((value % size) + size) % size;

export const getLevel = (row: number) => Math.max(0, Math.floor(row / LEVEL_ROWS));
export const getShape = (row: number) => SHAPES[getLevel(row) % SHAPES.length];
export const getStep = (shape: Shape) => (2 * Math.PI) / shape.sides;
/** How far each wall is from the middle of the tunnel. */
export const getRadius = (shape: Shape) => shape.lanes / 2 / Math.tan(Math.PI / shape.sides);

export const getSpeed = (distance: number) => 10.5 + 7.5 * (1 - Math.exp(-distance / 900));

const getCell = (shape: Shape, angle: number, across: number) =>
  wrap(Math.round(angle / getStep(shape)), shape.sides) * shape.lanes +
  clamp(Math.floor(across + shape.lanes / 2), 0, shape.lanes - 1);

const getPlace = (shape: Shape, cell: number) => ({
  angle: Math.floor(cell / shape.lanes) * getStep(shape),
  across: (cell % shape.lanes) + 0.5 - shape.lanes / 2,
});

const getFullRow = (shape: Shape) => 2 ** (shape.sides * shape.lanes) - 1;

const hasTile = (track: Track, row: number, cell: number) =>
  row < 0 || Boolean((track.rows[row].tiles >> cell) & 1);

const isSolid = (kind: SectionKind, cell: number, index: number, shape: Shape, turn: number) => {
  const cells = shape.sides * shape.lanes;
  const side = Math.floor(cell / shape.lanes);
  if (kind === "spiral") return wrap(cell - Math.round(turn * index * 0.25), cells / 2) < cells / 6;
  if (kind === "islands") return (index + (Math.floor(cell / 2) % 2) * 4) % 8 < 5;
  if (kind === "stripes") return cell % 4 < 2 || index % 10 < 2;
  if (kind === "halls") return (side + Math.floor(index / 16)) % 2 === 0;
  return kind !== "bridge";
};

const addRow = (track: Track, tiles: number, pads = 0, boosts = 0) =>
  track.rows.push({ tiles, pads, boosts });

const addItem = (track: Track, kind: ItemKind, row: number, cell: number, height: number) => {
  const isBug = kind === "bug" || kind === "gold";
  track.items.push({
    kind,
    row,
    ...getPlace(getShape(row), cell),
    height,
    order: isBug ? track.bugCount : track.items.length,
    isTaken: false,
  });
  if (isBug) track.bugCount++;
};

const addBug = (track: Track, row: number, cell: number, height: number) =>
  addItem(
    track,
    track.bugCount % GOLD_EVERY === GOLD_EVERY - 1 ? "gold" : "bug",
    row,
    cell,
    height,
  );

const addBounce = (track: Track, random: () => number) => {
  const start = track.rows.length;
  const shape = getShape(start);
  const cells = shape.sides * shape.lanes;
  const full = getFullRow(shape);
  const gap = Math.floor(getSpeed(start) * BOUNCE_SECONDS * 0.68);
  for (let index = 0; index < 5; index++) addRow(track, full);
  addRow(track, full, full);
  addRow(track, full, full);
  for (let index = 0; index < gap; index++) addRow(track, 0);
  for (let index = 0; index < 7; index++) addRow(track, full);
  const lane = Math.floor(random() * cells);
  for (const [order, share] of [0.3, 0.5, 0.7].entries())
    addBug(
      track,
      start + 6 + Math.round(gap * share * 1.2),
      wrap(lane + order * 2, cells),
      [2.4, 3, 2.4][order],
    );
};

const addSection = (track: Track, random: () => number) => {
  const start = track.rows.length;
  const level = getLevel(start);
  const shape = getShape(start);
  const cells = shape.sides * shape.lanes;
  const full = getFullRow(shape);
  const left = (level + 1) * LEVEL_ROWS - start;
  if (left <= TAPER_ROWS * 2) {
    for (let index = 0; index < left; index++) addRow(track, full);
    const next = getShape(start + left);
    const turned = ((track.path + 0.5) / cells) * 2 * Math.PI - getStep(shape) / 2;
    const nextCells = next.sides * next.lanes;
    track.path = wrap(
      Math.round(((turned + getStep(next) / 2) / (2 * Math.PI)) * nextCells - 0.5),
      nextCells,
    );
    for (let index = 0; index < JUNCTION_ROWS; index++) addRow(track, getFullRow(next));
    if (level % 2 === 0)
      addItem(track, "shield", start + left + JUNCTION_ROWS - 3, track.path, 0.7);
    return;
  }
  const kinds = SECTIONS[Math.min(level, SECTIONS.length - 1)].filter(
    (option) => option !== track.lastKind && (option !== "bounce" || left > BOUNCE_ROOM),
  );
  const kind = kinds[Math.floor(random() * kinds.length)];
  track.lastKind = kind;
  if (kind === "bounce") {
    addBounce(track, random);
    return;
  }
  const hardness = clamp((start - 40) / 1100, 0, 1);
  const length = Math.min(24 + Math.floor(random() * 14), left - TAPER_ROWS);
  const leap = Math.floor(getSpeed(start) * AIR_SECONDS * (0.36 + 0.16 * random()));
  const turn = random() < 0.5 ? -1 : 1;
  const first = track.path;
  const width = hardness < 0.4 || kind === "bridge" ? 3 : 2;
  const isStraight = kind === "islands" || kind === "stripes" || kind === "halls";
  const boostAt = level > 0 && isStraight && random() < 0.6 ? 4 : -1;
  const pipsAt = 4 + Math.floor(random() * 6);
  for (let index = 0; index < length; index++) {
    const row = track.rows.length;
    if (kind === "leaps" && index % (10 + leap) >= 10) {
      addRow(track, 0);
      continue;
    }
    let tiles = 0;
    for (let cell = 0; cell < cells; cell++) {
      const share = kind === "holes" ? 0.7 - 0.3 * hardness : 0.985 - 0.1 * hardness;
      const isKept = kind === "holes" && random() < 0.6;
      const isThere = isKept
        ? hasTile(track, row - 1, cell)
        : random() < share && isSolid(kind, wrap(cell - first, cells), index, shape, turn);
      if (isThere) tiles |= 1 << cell;
    }
    const previous = track.path;
    if (kind === "spiral") track.path = wrap(first + Math.round(turn * index * 0.25), cells);
    if ((kind === "bridge" || kind === "holes") && index % 6 === 5)
      track.path = wrap(track.path + turn, cells);
    let boosts = 0;
    for (let offset = 0; offset < width; offset++) {
      const cell = wrap(track.path + offset, cells);
      tiles |= (1 << cell) | (1 << wrap(previous + offset, cells));
      if (boostAt >= 0 && (index === boostAt || index === boostAt + 1)) boosts |= 1 << cell;
    }
    addRow(track, tiles, 0, boosts);
    if (index >= pipsAt && index < pipsAt + 12 && index % 2 === 0)
      addItem(track, "pip", row, wrap(track.path + 1, cells), 0.5);
    if (row >= track.nextBugRow) {
      const cell = wrap(track.path + Math.floor(random() * 5) - 1, cells);
      track.rows[row].tiles |= 1 << cell;
      addBug(track, row, cell, 0);
      track.nextBugRow = row + 7 + Math.floor(random() * 6);
    }
  }
};

const extendTrack = (run: Run) => {
  while (run.track.rows.length < run.distance + AHEAD_ROWS) addSection(run.track, run.random);
};

export const createRun = (random: () => number): Run => {
  const shape = SHAPES[0];
  const track: Track = {
    rows: Array.from({ length: 30 }, () => ({ tiles: getFullRow(shape), pads: 0, boosts: 0 })),
    items: [],
    path: 1,
    bugCount: 0,
    nextBugRow: 34,
    lastKind: "holes",
  };
  addBug(track, 24, 2, 0);
  const run: Run = {
    track,
    random,
    status: "running",
    time: 0,
    distance: 0,
    angle: 0,
    across: 0,
    drift: 0,
    height: 0,
    climb: 0,
    footing: LEDGE_SECONDS,
    jumpAsked: 0,
    wasJumping: false,
    isHop: false,
    boostLeft: 0,
    hasShield: false,
    bridgeEnd: -BRIDGE_ROWS * 4,
    score: 0,
    combo: 1,
    comboLeft: 0,
    taken: [],
    events: [],
  };
  extendTrack(run);
  return run;
};

const getFootCells = (run: Run) => {
  const shape = getShape(run.distance);
  return [-FOOT_REACH, FOOT_REACH].flatMap((along) =>
    [-FOOT_REACH, FOOT_REACH].map((beside) => ({
      row: Math.floor(run.distance + along),
      cell: getCell(shape, run.angle, run.across + beside),
    })),
  );
};

const climbWall = (run: Run) => {
  const shape = getShape(run.distance);
  const turn = Math.sign(run.drift);
  const step = turn * getStep(shape);
  const radius = getRadius(shape);
  const beneath = run.height - radius;
  const height = radius - run.across * Math.sin(step) + beneath * Math.cos(step);
  const margin = shape.sides === 4 ? WALL_REACH : 0.02;
  if (turn === 0 || height >= margin) return;
  run.across = run.across * Math.cos(step) + beneath * Math.sin(step);
  run.height = Math.max(height, margin);
  run.angle += step;
  run.climb = Math.min(0, run.climb);
};

const changeShape = (run: Run, before: number) => {
  if (getLevel(before) === getLevel(run.distance)) return;
  const old = getShape(before);
  const next = getShape(run.distance);
  const angle = Math.round(run.angle / getStep(next)) * getStep(next);
  const turned = angle - run.angle;
  const beneath = run.height - getRadius(old);
  const across = run.across * Math.cos(turned) + beneath * Math.sin(turned);
  run.height = Math.max(
    0,
    getRadius(next) - run.across * Math.sin(turned) + beneath * Math.cos(turned),
  );
  run.across = clamp(across, -next.lanes / 2, next.lanes / 2);
  run.angle = angle;
  run.events.push("level");
};

const takeItems = (run: Run) => {
  const radius = getRadius(getShape(run.distance));
  for (const item of run.track.items) {
    const ahead = item.row + 0.5 - run.distance;
    if (item.isTaken || Math.abs(ahead) > 1) continue;
    const turned = item.angle - run.angle;
    const beneath = item.height + 0.4 - radius;
    const across = item.across * Math.cos(turned) - beneath * Math.sin(turned);
    const height = radius + item.across * Math.sin(turned) + beneath * Math.cos(turned);
    const gap = Math.hypot(across - run.across, (height - run.height - 0.5) * 0.8);
    if (gap > (run.boostLeft > 0 ? 2 : 1.05)) continue;
    item.isTaken = true;
    if (item.kind === "pip") {
      run.score += 2;
      run.events.push("pip");
      continue;
    }
    if (item.kind === "shield") {
      run.hasShield = true;
      run.events.push("shield");
      continue;
    }
    run.combo = run.comboLeft > 0 ? Math.min(MAX_COMBO, run.combo + 1) : 1;
    run.comboLeft = COMBO_SECONDS;
    run.score += (item.kind === "gold" ? 100 : 20) * run.combo;
    run.taken.push(item);
    run.events.push("catch");
  }
};

const layBridge = (run: Run) => {
  const start = Math.floor(run.distance) - 1;
  run.hasShield = false;
  run.bridgeEnd = start + BRIDGE_ROWS;
  for (let row = Math.max(0, start); row < run.bridgeEnd; row++)
    run.track.rows[row] = { tiles: getFullRow(getShape(row)), pads: 0, boosts: 0 };
  run.height = 0;
  run.climb = JUMP_SPEED;
  run.isHop = false;
  run.footing = 0;
  run.events.push("save");
};

const touchFloor = (run: Run) => {
  const feet = getFootCells(run);
  if (run.height > 0 || !feet.some((foot) => hasTile(run.track, foot.row, foot.cell))) return;
  if (run.climb < -3) run.events.push("land");
  run.height = 0;
  run.climb = 0;
  run.isHop = false;
  run.footing = LEDGE_SECONDS;
  if (feet.some((foot) => foot.row >= 0 && (run.track.rows[foot.row].pads >> foot.cell) & 1)) {
    run.climb = BOUNCE_SPEED;
    run.footing = 0;
    run.events.push("bounce");
    return;
  }
  if (feet.some((foot) => foot.row >= 0 && (run.track.rows[foot.row].boosts >> foot.cell) & 1)) {
    if (run.boostLeft < BOOST_SECONDS - 0.4) run.events.push("boost");
    run.boostLeft = BOOST_SECONDS;
  }
};

export const stepRun = (run: Run, input: RunInput, seconds: number) => {
  if (run.status === "over") return;
  extendTrack(run);
  run.time += seconds;
  if (run.status === "falling") {
    run.climb -= GRAVITY * 0.7 * seconds;
    run.height += run.climb * seconds;
    run.distance += getSpeed(run.distance) * 0.55 * seconds;
    if (run.height < -LOST_DEPTH) run.status = "over";
    return;
  }

  const before = run.distance;
  run.boostLeft = Math.max(0, run.boostLeft - seconds);
  run.comboLeft = Math.max(0, run.comboLeft - seconds);
  const gain = 1 + (BOOST_GAIN - 1) * clamp(run.boostLeft / 0.4, 0, 1);
  run.distance += getSpeed(run.distance) * gain * seconds;
  run.score += (run.distance - before) * 1;
  changeShape(run, before);
  run.drift += (input.steer * STEER_SPEED - run.drift) * (1 - Math.exp(-seconds * 17));
  run.across += run.drift * seconds;
  climbWall(run);

  run.jumpAsked =
    input.isJumping && !run.wasJumping ? JUMP_BUFFER_SECONDS : run.jumpAsked - seconds;
  run.wasJumping = input.isJumping;
  run.footing -= seconds;
  if (run.jumpAsked > 0 && run.footing > 0) {
    run.climb = JUMP_SPEED;
    run.footing = 0;
    run.jumpAsked = 0;
    run.isHop = true;
    run.events.push("jump");
  }
  if (run.isHop && !input.isJumping) run.climb = Math.min(run.climb, SHORT_JUMP_SPEED);
  run.climb -= GRAVITY * seconds;
  run.height += run.climb * seconds;
  touchFloor(run);
  takeItems(run);
  if (run.height >= -LEDGE_DEPTH) return;
  if (run.hasShield) {
    layBridge(run);
    return;
  }
  run.status = "falling";
  run.events.push("fall");
};
