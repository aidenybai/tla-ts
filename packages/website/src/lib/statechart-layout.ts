export interface LayoutState {
  id: string;
  label: string;
  color: string | undefined;
  hasIcon: boolean;
  isStart: boolean;
}

export interface CardSize {
  width: number;
  height: number;
}

export interface ChartArrow {
  fromId: string;
  toId: string;
  label: string;
  isOnBugPath: boolean;
}

export interface PlacedCell {
  id: string;
  text: string;
  x: number;
  top: number;
  width: number;
  height: number;
}

type RailUse = "none" | "branch" | "whole";

export interface PlacedLink {
  fromIndex: number;
  toIndex: number;
  isUp: boolean;
  isSide: boolean;
  railUse: RailUse;
  fromDx: number;
  toDx: number;
  lanes: number[];
  label: string;
  isOnBugPath: boolean;
  line: string;
  shownLine: string;
  head: string;
  labelX: number;
  labelY: number;
  labelWidth: number;
}

interface Cell {
  id: string;
  width: number;
  height: number;
  x: number;
  top: number;
  sideCount: number;
  above: Cell[];
  below: Cell[];
}

interface Card extends Cell {
  index: number;
  text: string;
}

export interface Point {
  x: number;
  y: number;
}

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Curve {
  upper: Card;
  lower: Card;
  lanes: Cell[];
  isUp: boolean;
  isSide: boolean;
  railUse: RailUse;
  label: string;
  isOnBugPath: boolean;
}

const CARD_HEIGHT_PX = 36;
const MIN_CARD_PX = 96;
const WIDTHS = [
  228, 198, 342, 624, 588, 776, 621, 231, 310, 310, 427, 596, 198, 404, 198, 329, 587, 339, 536,
  573, 591, 551, 549, 490, 556, 549, 198, 200, 596, 596, 596, 499, 966, 626, 618, 703, 670, 579,
  533, 717, 683, 210, 515, 594, 516, 829, 685, 732, 596, 732, 611, 588, 580, 676, 625, 931, 627,
  595, 589, 287, 329, 287, 502, 421, 207, 496, 549, 503, 549, 514, 296, 547, 524, 184, 184, 471,
  184, 807, 524, 530, 549, 549, 305, 450, 321, 524, 475, 715, 487, 475, 454, 275, 242, 275, 596,
];
const NAME_PX = 13.5;
const SMALL_PX = 12;
const ROW_GAP_PX = 72;
const ROW_GAP_PER_STEP_PX = 12;
const MOST_COUNTED_STEPS = 10;
const CELL_GAP_PX = 44;
const MARGIN_PX = 28;
const PORT_GAP_PX = 18;
const LANE_PX = 8;
const MOST_LANES = 12;
const RAIL_LABEL_REACH_PX = 320;
const MOST_CROSSING_CHECKS = 150;
export const LABEL_HEIGHT_PX = 18;
const CURVE_STEPS = 16;
const LABEL_STOPS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78];
const FRAME_PX = 14;
const FRAME_TOP_PX = 30;
const LANE_REACH_PX = 12;
const SWEEPS = 6;

const getWidth = (text: string, size: number) =>
  ([...text].reduce(
    (total, character) => total + (WIDTHS[character.charCodeAt(0) - 32] ?? 850),
    0,
  ) *
    size) /
  890;

const getMean = (cells: Cell[], fallback: number) =>
  cells.length === 0 ? fallback : cells.reduce((total, cell) => total + cell.x, 0) / cells.length;

const placeRow = (row: Cell[], targets: number[]) => {
  const offsets: number[] = [];
  const blocks: { total: number; count: number }[] = [];
  for (const [index, cell] of row.entries()) {
    offsets.push(
      index === 0 ? 0 : offsets[index - 1] + (row[index - 1].width + cell.width) / 2 + CELL_GAP_PX,
    );
    blocks.push({ total: targets[index] - offsets[index], count: 1 });
    while (blocks.length > 1) {
      const last = blocks[blocks.length - 1];
      const previous = blocks[blocks.length - 2];
      if (previous.total / previous.count <= last.total / last.count) break;
      previous.total += last.total;
      previous.count += last.count;
      blocks.pop();
    }
  }
  let index = 0;
  for (const block of blocks) {
    for (let placed = 0; placed < block.count; placed++, index++) {
      row[index].x = block.total / block.count + offsets[index];
    }
  }
};

export interface CurveEnds {
  upX: number;
  upBottom: number;
  lowX: number;
  lowTop: number;
  isUp: boolean;
  lanes: number[];
  isSide: boolean;
  railUse: RailUse;
}

export const getCurve = (ends: CurveEnds) => {
  if (ends.isSide) {
    const dip = Math.max(ends.upBottom, ends.lowTop) + 56;
    const line = `M${ends.upX},${ends.upBottom}C${ends.upX},${dip} ${ends.lowX},${dip} ${ends.lowX},${ends.lowTop + 7}`;
    return {
      line,
      shownLine: line,
      head: `M${ends.lowX - 4.5},${ends.lowTop + 7}h9l-4.5,-7z`,
      points: [{ x: (ends.upX + ends.lowX) / 2, y: Math.max(ends.upBottom, ends.lowTop) + 46 }],
    };
  }
  const upY = ends.upBottom + (ends.isUp ? 7 : 0);
  const lowY = ends.lowTop - (ends.isUp ? 0 : 7);
  let line = `M${ends.upX},${upY}`;
  let lastX = ends.upX;
  let lastY = upY;
  const points: Point[] = [];
  const addSamples = (toX: number, toY: number, bend: number) => {
    for (let step = 0; step <= CURVE_STEPS; step++) {
      const along = step / CURVE_STEPS;
      const rest = 1 - along;
      points.push({
        x: lastX * (rest ** 3 + 3 * rest ** 2 * along) + toX * (3 * rest * along ** 2 + along ** 3),
        y: lastY * rest ** 3 + bend * 3 * rest * along + toY * along ** 3,
      });
    }
  };
  for (let index = 0; index < ends.lanes.length; index += 3) {
    const bend = (lastY + ends.lanes[index + 1]) / 2;
    line += `C${lastX},${bend} ${ends.lanes[index]},${bend} ${ends.lanes[index]},${ends.lanes[index + 1]}V${ends.lanes[index + 2]}`;
    addSamples(ends.lanes[index], ends.lanes[index + 1], bend);
    lastX = ends.lanes[index];
    if (ends.railUse === "none") {
      for (let laneY = ends.lanes[index + 1]; laneY < ends.lanes[index + 2]; laneY += 12) {
        points.push({ x: lastX, y: laneY });
      }
    }
    lastY = ends.lanes[index + 2];
  }
  const middle = (lastY + lowY) / 2;
  addSamples(ends.lowX, lowY, middle);
  const lastCurve = `C${lastX},${middle} ${ends.lowX},${middle} ${ends.lowX},${lowY}`;
  const branch = ends.isUp ? `M${lastX},${lastY}${lastCurve}` : line.slice(0, line.indexOf("V"));
  return {
    line: line + lastCurve,
    shownLine: ends.railUse === "branch" ? branch : line + lastCurve,
    head: ends.isUp
      ? `M${ends.upX - 4.5},${upY}h9l-4.5,-7z`
      : `M${ends.lowX - 4.5},${lowY}h9l-4.5,7z`,
    points:
      ends.railUse === "none"
        ? points
        : points.filter(
            (point, index) =>
              index > CURVE_STEPS === ends.isUp &&
              Math.abs(point.x - (ends.isUp ? ends.lowX : ends.upX)) < RAIL_LABEL_REACH_PX,
          ),
  };
};

export const getStepText = (step: Pick<Curve, "isUp" | "isSide" | "label">) =>
  step.isUp || step.isSide ? `↑ ${step.label}` : step.label;

const isOverlapping = (first: Box, second: Box) =>
  first.left < second.right &&
  second.left < first.right &&
  first.top < second.bottom &&
  second.top < first.bottom;

export const getLabelBox = (
  points: Point[],
  width: number,
  taken: Box[],
  frames: Box[],
  others: Point[][],
) => {
  const shifts = [
    [0, 0],
    [width / 2 + 8, 0],
    [-width / 2 - 8, 0],
    [0, -LABEL_HEIGHT_PX],
    [0, LABEL_HEIGHT_PX],
    [width / 2 + 8, -LABEL_HEIGHT_PX],
    [-width / 2 - 8, LABEL_HEIGHT_PX],
  ];
  const spots = LABEL_STOPS.flatMap((stop) => {
    const point = points[Math.round(stop * (points.length - 1))];
    return shifts.map((shift): Box => ({
      left: point.x + shift[0] - width / 2,
      right: point.x + shift[0] + width / 2,
      top: point.y + shift[1] - LABEL_HEIGHT_PX / 2,
      bottom: point.y + shift[1] + LABEL_HEIGHT_PX / 2,
    }));
  });
  const reach = {
    left: Math.min(...spots.map((spot) => spot.left)),
    right: Math.max(...spots.map((spot) => spot.right)),
    top: Math.min(...spots.map((spot) => spot.top)),
    bottom: Math.max(...spots.map((spot) => spot.bottom)),
  };
  const obstacles = taken.filter((box) => isOverlapping(reach, box));
  const nearFrames = frames.filter((box) => isOverlapping(reach, box));
  let best = spots[0];
  let bestCost = Infinity;
  for (let index = 0; index < spots.length && index < bestCost; index++) {
    const spot = spots[index];
    let cost = index + (index % shifts.length === 0 ? 0 : 45);
    for (const box of obstacles) if (isOverlapping(spot, box)) cost += 1000;
    for (const box of nearFrames) if (isOverlapping(spot, box)) cost += 400;
    for (const other of others) {
      if (other === points) continue;
      if (
        other.some(
          (point) =>
            point.x > spot.left - 3 &&
            point.x < spot.right + 3 &&
            point.y > spot.top - 2 &&
            point.y < spot.bottom + 2,
        )
      )
        cost += 60;
    }
    if (cost < bestCost) {
      bestCost = cost;
      best = spot;
    }
  }
  return best;
};

export const getChartLayout = (
  states: LayoutState[],
  arrows: ChartArrow[],
  colors: Record<string, string>,
  cardSize: CardSize | undefined,
) => {
  const cardHeight = cardSize?.height ?? CARD_HEIGHT_PX;
  const outgoing = Map.groupBy(arrows, (arrow) => arrow.fromId);
  const loops = new Set<ChartArrow>();
  const finished: string[] = [];
  const seen = new Set<string>();
  const open = new Set<string>();
  for (const root of [...states].toSorted(
    (first, second) => Number(second.isStart) - Number(first.isStart),
  )) {
    if (seen.has(root.id)) continue;
    const stack = [{ id: root.id, next: 0 }];
    seen.add(root.id);
    open.add(root.id);
    for (let frame = stack.at(-1); frame !== undefined; frame = stack.at(-1)) {
      const arrow = (outgoing.get(frame.id) ?? [])[frame.next++];
      if (arrow === undefined) {
        open.delete(frame.id);
        finished.push(frame.id);
        stack.pop();
      } else if (open.has(arrow.toId)) loops.add(arrow);
      else if (!seen.has(arrow.toId)) {
        seen.add(arrow.toId);
        open.add(arrow.toId);
        stack.push({ id: arrow.toId, next: 0 });
      }
    }
  }
  const ranks = new Map(states.map((state) => [state.id, 0]));
  for (const stateId of finished.toReversed()) {
    for (const arrow of outgoing.get(stateId) ?? []) {
      if (loops.has(arrow)) continue;
      ranks.set(arrow.toId, Math.max(ranks.get(arrow.toId) ?? 0, (ranks.get(stateId) ?? 0) + 1));
    }
  }
  const depths = new Map(states.filter((state) => state.isStart).map((state) => [state.id, 0]));
  const queue = [...depths.keys()];
  for (let index = 0; index < queue.length; index++) {
    for (const arrow of outgoing.get(queue[index]) ?? []) {
      if (depths.has(arrow.toId)) continue;
      depths.set(arrow.toId, (depths.get(queue[index]) ?? 0) + 1);
      queue.push(arrow.toId);
    }
  }
  const getStretch = (levels: Map<string, number>) =>
    arrows.reduce((total, arrow) => {
      const drop = Math.abs((levels.get(arrow.toId) ?? 0) - (levels.get(arrow.fromId) ?? 0));
      return total + (drop === 0 ? 1 : drop - 1);
    }, 0);
  const levels = getStretch(depths) * 2 < getStretch(ranks) ? depths : ranks;
  const getRank = (stateId: string) => levels.get(stateId) ?? 0;

  const rows: Cell[][] = [];
  const cards = new Map<string, Card>();
  const cells = states.map((state, index) => {
    const cell: Card = {
      index,
      id: state.id,
      text: state.label,
      width:
        cardSize?.width ??
        Math.max(
          MIN_CARD_PX,
          getWidth(state.label, NAME_PX) + (state.hasIcon ? 50 : state.color ? 42 : 26),
        ),
      height: cardHeight,
      x: 0,
      top: 0,
      sideCount: 0,
      above: [],
      below: [],
    };
    (rows[getRank(state.id)] ??= []).push(cell);
    cards.set(state.id, cell);
    return cell;
  });
  const createLane = (): Cell => ({
    id: "",
    width: LANE_PX,
    height: CARD_HEIGHT_PX,
    x: 0,
    top: 0,
    sideCount: 0,
    above: [],
    below: [],
  });
  const getLaneCount = (arrow: ChartArrow) =>
    Math.max(0, Math.abs(getRank(arrow.toId) - getRank(arrow.fromId)) - 1);
  const rails = new Map<string, Cell>();
  for (const arrow of arrows) {
    const isPlaced = cards.has(arrow.fromId) && cards.has(arrow.toId);
    if (isPlaced && getLaneCount(arrow) > MOST_LANES) rails.set(arrow.toId, createLane());
  }
  const curves: Curve[] = [];
  for (const arrow of arrows) {
    const from = cards.get(arrow.fromId);
    const target = cards.get(arrow.toId);
    if (from === undefined || target === undefined) continue;
    const drop = getRank(arrow.toId) - getRank(arrow.fromId);
    const upper = drop >= 0 ? from : target;
    const lower = drop >= 0 ? target : from;
    const top = Math.min(getRank(arrow.fromId), getRank(arrow.toId));
    const laneCount = getLaneCount(arrow);
    const rail = laneCount > 0 ? rails.get(arrow.toId) : undefined;
    const lanes = rail
      ? [rail]
      : Array.from({ length: laneCount }, (_lane, index) => {
          const lane = createLane();
          (rows[top + 1 + index] ??= []).push(lane);
          return lane;
        });
    if (drop === 0) upper.sideCount++;
    else if (rail) {
      const rowAboveGap = rows.at(getRank(arrow.fromId) - (drop < 0 ? 1 : 0));
      if (rowAboveGap) rowAboveGap[0].sideCount++;
    } else {
      let previous: Cell = upper;
      for (const lane of lanes) {
        previous.below.push(lane);
        lane.above.push(previous);
        previous = lane;
      }
      previous.below.push(lower);
      lower.above.push(previous);
    }
    curves.push({
      upper,
      lower,
      lanes,
      isUp: drop < 0,
      isSide: drop === 0,
      railUse: rail ? "branch" : "none",
      label: arrow.label,
      isOnBugPath: arrow.isOnBugPath,
    });
  }
  const filled = rows.filter((row) => row.length > 0);

  const orderRow = (row: Cell[], getNeighbors: (cell: Cell) => Cell[]) => {
    const means = new Map(row.map((cell) => [cell, getMean(getNeighbors(cell), cell.x)]));
    row.sort((first, second) => (means.get(first) ?? 0) - (means.get(second) ?? 0));
    for (const [index, cell] of row.entries()) cell.x = index;
  };
  for (const row of filled) for (const [index, cell] of row.entries()) cell.x = index;
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    for (const row of filled) orderRow(row, (cell) => cell.above);
    for (const row of filled.toReversed()) orderRow(row, (cell) => cell.below);
  }
  for (const row of filled) orderRow(row, (cell) => cell.above);
  const groupOf = new Map(states.map((state) => [state.id, state.color]));
  const share = new Map(
    filled.flatMap((row) =>
      row.map((cell, index): [Cell, number] => [
        cell,
        row.length === 1 ? 0.5 : index / (row.length - 1),
      ]),
    ),
  );
  const bands = Map.groupBy(
    filled.flat().filter((cell) => groupOf.get(cell.id) !== undefined),
    (cell) => groupOf.get(cell.id),
  );
  const getBand = (cell: Cell) => {
    const band = bands.get(groupOf.get(cell.id)) ?? [cell];
    return band.reduce((total, found) => total + (share.get(found) ?? 0), 0) / band.length;
  };
  for (const row of filled) {
    row.sort((first, second) => getBand(first) - getBand(second) || first.x - second.x);
    for (const [index, cell] of row.entries()) cell.x = index;
    placeRow(
      row,
      row.map(() => 0),
    );
  }
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    for (const row of filled) {
      placeRow(
        row,
        row.map((cell) => getMean(cell.above, cell.x)),
      );
    }
    for (const row of filled.toReversed()) {
      placeRow(
        row,
        row.map((cell) => getMean(cell.below, cell.x)),
      );
    }
  }
  let left = Infinity;
  let right = -Infinity;
  let rowTop = 0;
  const rowTops: number[] = [];
  for (const row of filled) {
    let crossing = 0;
    rowTops.push(rowTop);
    for (const cell of row) {
      cell.top = rowTop + (cardHeight - cell.height) / 2;
      crossing += cell.below.length + cell.sideCount;
      left = Math.min(left, cell.x - cell.width / 2);
      right = Math.max(right, cell.x + cell.width / 2);
    }
    rowTop =
      rowTop +
      cardHeight +
      ROW_GAP_PX +
      ROW_GAP_PER_STEP_PX * Math.min(crossing, MOST_COUNTED_STEPS);
  }
  for (const rail of rails.values()) {
    right += CELL_GAP_PX;
    rail.x = right;
  }

  const frames = Object.keys(colors).flatMap((name) => {
    const inside = cells.filter((cell) => groupOf.get(cell.id) === name);
    if (inside.length === 0) return [];
    const frame = {
      name,
      left: Math.min(...inside.map((cell) => cell.x - cell.width / 2)) - FRAME_PX,
      right: Math.max(...inside.map((cell) => cell.x + cell.width / 2)) + FRAME_PX,
      top: Math.min(...inside.map((cell) => cell.top)) - FRAME_TOP_PX,
      bottom: Math.max(...inside.map((cell) => cell.top + cell.height)) + FRAME_PX,
    };
    const isClean = cells.every(
      (cell) =>
        inside.includes(cell) ||
        cell.x + cell.width / 2 < frame.left ||
        cell.x - cell.width / 2 > frame.right ||
        cell.top + cell.height < frame.top ||
        cell.top > frame.bottom,
    );
    return isClean ? [frame] : [];
  });
  const legend = Object.keys(colors).filter(
    (name) =>
      states.some((state) => state.color === name) && !frames.some((frame) => frame.name === name),
  );
  const getOffset = (cell: Cell, side: Curve[], curve: Curve, getOther: (found: Curve) => Cell) => {
    const width = cell.width - 28;
    const port = side
      .toSorted(
        (first, second) =>
          getOther(first).x - getOther(second).x || Number(first.isUp) - Number(second.isUp),
      )
      .indexOf(curve);
    return port === -1
      ? width / 2
      : (port - (side.length - 1) / 2) * Math.min(PORT_GAP_PX, width / side.length);
  };
  const belowByCell = new Map<Cell, Curve[]>();
  const aboveByCell = new Map<Cell, Curve[]>();
  for (const curve of curves) {
    if (curve.railUse === "none" || !curve.isUp) {
      belowByCell.set(curve.upper, [...(belowByCell.get(curve.upper) ?? []), curve]);
    }
    if (curve.isSide && curve.lower !== curve.upper) {
      belowByCell.set(curve.lower, [...(belowByCell.get(curve.lower) ?? []), curve]);
    }
    if (!curve.isSide && (curve.railUse === "none" || curve.isUp)) {
      aboveByCell.set(curve.lower, [...(aboveByCell.get(curve.lower) ?? []), curve]);
    }
  }
  const longestCurves = new Map<string, Curve>();
  for (const curve of curves) {
    if (curve.railUse === "none") continue;
    const railEnd = `${curve.isUp ? curve.upper.id : curve.lower.id} ${curve.isUp}`;
    const longest = longestCurves.get(railEnd) ?? curve;
    const isLonger = curve.lower.top - curve.upper.top >= longest.lower.top - longest.upper.top;
    longestCurves.set(railEnd, isLonger ? curve : longest);
  }
  for (const curve of longestCurves.values()) curve.railUse = "whole";
  const routes = curves.map((curve) => {
    const below = belowByCell.get(curve.upper) ?? [];
    const above = aboveByCell.get(curve.lower) ?? [];
    const fromDx = getOffset(
      curve.upper,
      below,
      curve,
      (found) => found.lanes.at(0) ?? found.lower,
    );
    const toDx = curve.isSide
      ? 0
      : getOffset(curve.lower, above, curve, (found) => found.lanes.at(-1) ?? found.upper);
    const laneSpots =
      curve.railUse === "none"
        ? curve.lanes.flatMap((lane) => [
            lane.x,
            lane.top - LANE_REACH_PX,
            lane.top + lane.height + LANE_REACH_PX,
          ])
        : [
            curve.lanes[0].x,
            rowTops[rowTops.indexOf(curve.upper.top) + 1] - LANE_REACH_PX,
            rowTops[rowTops.indexOf(curve.lower.top) - 1] + cardHeight + LANE_REACH_PX,
          ];
    const ends = {
      upX: curve.upper.x + fromDx,
      upBottom: curve.upper.top + curve.upper.height,
      lowX: curve.lower.x + toDx,
      lowTop: curve.lower.top + (curve.isSide ? curve.lower.height : 0),
      isUp: curve.isUp,
      lanes: laneSpots,
      isSide: curve.isSide,
      railUse: curve.railUse,
    };
    return { curve, fromDx, toDx, laneSpots, shape: getCurve(ends) };
  });

  const taken = cells.map((cell): Box => ({
    left: cell.x - cell.width / 2 - 6,
    right: cell.x + cell.width / 2 + 6,
    top: cell.top - 6,
    bottom: cell.top + cell.height + 6,
  }));
  const frameBoxes = frames.map((frame): Box => ({
    left: frame.left,
    right: frame.left + getWidth(frame.name, SMALL_PX) + 12,
    top: frame.top - 22,
    bottom: frame.top,
  }));
  const labelBoxes = new Map<Curve, Box>();
  const paths =
    routes.length > MOST_CROSSING_CHECKS ? [] : routes.map((route) => route.shape.points);
  for (const route of routes.toSorted(
    (first, second) => Number(second.curve.isOnBugPath) - Number(first.curve.isOnBugPath),
  )) {
    const width = getWidth(getStepText(route.curve), SMALL_PX) + 10;
    const box = getLabelBox(route.shape.points, width, taken, frameBoxes, paths);
    labelBoxes.set(route.curve, box);
    taken.push(box);
    left = Math.min(left, box.left);
    right = Math.max(right, box.right);
  }

  let bottom = -Infinity;
  for (const cell of cells) bottom = Math.max(bottom, cell.top + cell.height);

  return {
    cells: cells.map((cell): PlacedCell => ({
      id: cell.id,
      text: cell.text,
      x: cell.x,
      top: cell.top,
      width: cell.width,
      height: cell.height,
    })),
    links: routes.map((route): PlacedLink => {
      const box = labelBoxes.get(route.curve) ?? { left: 0, right: 0, top: 0, bottom: 0 };
      return {
        fromIndex: route.curve.upper.index,
        toIndex: route.curve.lower.index,
        isUp: route.curve.isUp,
        isSide: route.curve.isSide,
        railUse: route.curve.railUse,
        fromDx: route.fromDx,
        toDx: route.toDx,
        lanes: route.laneSpots,
        label: route.curve.label,
        isOnBugPath: route.curve.isOnBugPath,
        line: route.shape.line,
        shownLine: route.shape.shownLine,
        head: route.shape.head,
        labelX: (box.left + box.right) / 2,
        labelY: (box.top + box.bottom) / 2,
        labelWidth: box.right - box.left,
      };
    }),
    frames,
    legend,
    left: left - MARGIN_PX,
    right: right + MARGIN_PX,
    top: -MARGIN_PX - 24,
    bottom: bottom + MARGIN_PX,
  };
};
