export interface ChartState {
  id: string;
  label: string;
  color: string | undefined;
  mark: "none" | "breaks" | "mayBreak";
  isStart: boolean;
}

export interface ChartArrow {
  fromId: string;
  toId: string;
  label: string;
  isOnBugPath: boolean;
}

interface Cell {
  kind: "state" | "chip";
  id: string;
  text: string;
  width: number;
  height: number;
  x: number;
  above: Cell[];
  below: Cell[];
}

interface Curve {
  from: Cell;
  target: Cell;
  label: string;
  backLabel: string;
  isOnBugPath: boolean;
}

const DOTS: Record<string, string> = {
  blue: "#3b82f6",
  orange: "#f97316",
  purple: "#8b5cf6",
  yellow: "#eab308",
  teal: "#14b8a6",
  tan: "#a8a29e",
  pink: "#ec4899",
};
const CARD_HEIGHT_PX = 44;
const MIN_CARD_PX = 132;
const CHIP_HEIGHT_PX = 28;
const CHARACTER_PX = 7.9;
const SMALL_CHARACTER_PX = 6.7;
const ROW_GAP_PX = 84;
const CELL_GAP_PX = 28;
const MARGIN_PX = 28;
const ARROW_PX = 6;
const LABEL_GAP_PX = 8;
const SWEEPS = 6;
const DARK =
  "--bg: #111110; --fg: #eeeeec; --muted: #8a8982; --line: #45443f; --tray: #161615; --card: #1c1c1b; --ring: rgb(255 255 255 / 0.09); --shade: transparent; --red: #ff6b6b; --red-fill: #3a1d1d;";
const STYLE = `
.chart { --bg: #fcfcfb; --fg: #21201c; --muted: #74746e; --line: #d4d3ce; --tray: #f2f2f0; --card: #fff; --ring: rgb(0 0 0 / 0.07); --shade: rgb(0 0 0 / 0.07); --red: #dc2f3c; --red-fill: #fdeceb; background: var(--bg); font-family: "Geist Mono Variable", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
@media (prefers-color-scheme: dark) { .chart { ${DARK} } }
[data-theme="dark"] .chart { ${DARK} }
[data-theme="light"] .chart { --bg: #fcfcfb; --fg: #21201c; --muted: #74746e; --line: #d4d3ce; --tray: #f2f2f0; --card: #fff; --ring: rgb(0 0 0 / 0.07); --shade: rgb(0 0 0 / 0.07); --red: #dc2f3c; --red-fill: #fdeceb; }
.chart .tray { fill: var(--tray); stroke: var(--ring); }
.chart .card { fill: var(--card); stroke: var(--ring); filter: drop-shadow(0 1px 1.5px var(--shade)); }
.chart .breaks .card { fill: var(--red-fill); stroke: var(--red); }
.chart .breaks text { fill: var(--red); }
.chart .mayBreak .card { stroke: var(--red); }
.chart .name { fill: var(--fg); font-size: 13px; }
.chart .chip rect { fill: none; stroke: var(--line); stroke-dasharray: 3 3; }
.chart .chip text { fill: var(--muted); font-size: 12px; }
.chart .curve { fill: none; stroke: var(--line); stroke-width: 1.5; stroke-linecap: round; }
.chart .head { fill: var(--line); }
.chart .step rect { fill: var(--bg); }
.chart .step text, .chart .legend text { fill: var(--muted); font-size: 11px; }
.chart .start { fill: var(--muted); }
.chart .bug .curve, .chart .bug.chip rect { stroke: var(--red); }
.chart .bug .head { fill: var(--red); }
.chart .bug text { fill: var(--red); }
`;

const escapeXml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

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

export const drawChart = (
  states: ChartState[],
  arrows: ChartArrow[],
  colors: Record<string, string>,
) => {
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
  for (const id of finished.toReversed()) {
    for (const arrow of outgoing.get(id) ?? []) {
      if (loops.has(arrow)) continue;
      ranks.set(arrow.toId, Math.max(ranks.get(arrow.toId) ?? 0, (ranks.get(id) ?? 0) + 1));
    }
  }
  const getRank = (id: string) => ranks.get(id) ?? 0;

  const rows = Array.from({ length: Math.max(...ranks.values()) + 2 }, (): Cell[] => []);
  const cards = new Map(
    states.map((state) => {
      const cell: Cell = {
        kind: "state",
        id: state.id,
        text: state.label,
        width: Math.max(MIN_CARD_PX, state.label.length * CHARACTER_PX + (state.color ? 54 : 38)),
        height: CARD_HEIGHT_PX,
        x: 0,
        above: [],
        below: [],
      };
      rows[getRank(state.id)].push(cell);
      return [state.id, cell];
    }),
  );
  const labels = new Map(states.map((state) => [state.id, state.label]));
  const curves = new Map<string, Curve>();
  const connect = (curve: Curve) => {
    curve.from.below.push(curve.target);
    curve.target.above.push(curve.from);
    return curve;
  };
  for (const arrow of arrows) {
    const from = cards.get(arrow.fromId);
    const target = cards.get(arrow.toId);
    if (from === undefined || target === undefined) continue;
    if (getRank(arrow.toId) === getRank(arrow.fromId) + 1) {
      curves.set(
        `${arrow.fromId} ${arrow.toId}`,
        connect({
          from,
          target,
          label: arrow.label,
          backLabel: "",
          isOnBugPath: arrow.isOnBugPath,
        }),
      );
    }
  }
  for (const arrow of arrows) {
    const from = cards.get(arrow.fromId);
    if (from === undefined || getRank(arrow.toId) === getRank(arrow.fromId) + 1) continue;
    const forward = curves.get(`${arrow.toId} ${arrow.fromId}`);
    if (forward !== undefined) {
      forward.backLabel = arrow.label;
      forward.isOnBugPath ||= arrow.isOnBugPath;
      continue;
    }
    const text = `→ ${labels.get(arrow.toId) ?? ""}`;
    const chip: Cell = {
      kind: "chip",
      id: `${arrow.fromId} ${arrow.toId}`,
      text,
      width: text.length * 7.3 + 20,
      height: CHIP_HEIGHT_PX,
      x: 0,
      above: [],
      below: [],
    };
    rows[getRank(arrow.fromId) + 1].push(chip);
    curves.set(
      chip.id,
      connect({
        from,
        target: chip,
        label: arrow.label,
        backLabel: "",
        isOnBugPath: arrow.isOnBugPath,
      }),
    );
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
  for (const row of filled) {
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
  const cells = filled.flat();
  const tops = new Map(
    filled.flatMap((row, index) =>
      row.map((cell): [Cell, number] => [
        cell,
        index * (CARD_HEIGHT_PX + ROW_GAP_PX) + (CARD_HEIGHT_PX - cell.height) / 2,
      ]),
    ),
  );
  const getTop = (cell: Cell) => tops.get(cell) ?? 0;

  const legend = Object.keys(colors).filter((name) => states.some((state) => state.color === name));
  const left = Math.min(...cells.map((cell) => cell.x - cell.width / 2)) - MARGIN_PX;
  const right = Math.max(...cells.map((cell) => cell.x + cell.width / 2)) + MARGIN_PX;
  const top = -MARGIN_PX - 24;
  const bottom = Math.max(...cells.map((cell) => getTop(cell) + cell.height)) + MARGIN_PX;

  const drawnCurves = [...curves.values()].map((curve) => {
    const hasBack = curve.backLabel !== "";
    const fromY = getTop(curve.from) + curve.from.height + (hasBack ? ARROW_PX : 0);
    const toY = getTop(curve.target) - ARROW_PX;
    const middle = (fromY + toY) / 2;
    const fromX = curve.from.x;
    const toX = curve.target.x;
    const texts = hasBack ? [`↓ ${curve.label}`, `↑ ${curve.backLabel}`] : [curve.label];
    const width = Math.max(...texts.map((text) => text.length)) * SMALL_CHARACTER_PX + 12;
    const height = texts.length * 15 + 4;
    const isNearTarget = curve.target.above.length === 1;
    const isNearSource = !isNearTarget && curve.from.below.length === 1;
    const labelX = isNearTarget ? toX : isNearSource ? fromX : (fromX + toX) / 2;
    const labelY = isNearTarget
      ? toY - LABEL_GAP_PX - height / 2
      : isNearSource
        ? fromY + LABEL_GAP_PX + height / 2
        : middle;
    return `<g class="${curve.isOnBugPath ? "bug" : ""}"><path class="curve" d="M${fromX},${fromY}C${fromX},${middle} ${toX},${middle} ${toX},${toY}"/><path class="head" d="M${toX - 4},${toY}h8l-4,${ARROW_PX}z"/>${
      hasBack ? `<path class="head" d="M${fromX - 4},${fromY}h8l-4,${-ARROW_PX}z"/>` : ""
    }<g class="step"><rect x="${labelX - width / 2}" y="${labelY - height / 2}" width="${width}" height="${height}" rx="4"/>${texts
      .map(
        (text, index) =>
          `<text x="${labelX}" y="${labelY - height / 2 + 13 + index * 15}" text-anchor="middle">${escapeXml(text)}</text>`,
      )
      .join("")}</g></g>`;
  });

  const drawnCells = cells.map((cell) => {
    const cellTop = getTop(cell);
    const cellLeft = cell.x - cell.width / 2;
    if (cell.kind === "chip") {
      return `<g class="chip${curves.get(cell.id)?.isOnBugPath ? " bug" : ""}"><rect x="${cellLeft}" y="${cellTop}" width="${cell.width}" height="${cell.height}" rx="14"/><text x="${cell.x}" y="${cellTop + 18}" text-anchor="middle">${escapeXml(cell.text)}</text></g>`;
    }
    const state = states.find((found) => found.id === cell.id);
    const dot = DOTS[colors[state?.color ?? ""] ?? ""];
    return `<g class="${state?.mark ?? "none"}">${
      state?.isStart
        ? `<circle class="start" cx="${cell.x}" cy="${cellTop - 22}" r="4"/><path class="curve" d="M${cell.x},${cellTop - 18}V${cellTop - ARROW_PX}"/><path class="head" d="M${cell.x - 4},${cellTop - ARROW_PX}h8l-4,${ARROW_PX}z"/>`
        : ""
    }<rect class="tray" x="${cellLeft}" y="${cellTop}" width="${cell.width}" height="${cell.height}" rx="12"/><rect class="card" x="${cellLeft + 4}" y="${cellTop + 4}" width="${cell.width - 8}" height="${cell.height - 8}" rx="8"/>${
      dot === undefined
        ? ""
        : `<circle cx="${cellLeft + 19}" cy="${cellTop + cell.height / 2}" r="3.5" fill="${dot}"/>`
    }<text class="name" x="${cellLeft + (dot === undefined ? 16 : 31)}" y="${cellTop + cell.height / 2 + 4.5}">${escapeXml(cell.text)}</text></g>`;
  });

  let legendX = left + MARGIN_PX;
  const drawnLegend = legend.map((name) => {
    const item = `<circle cx="${legendX + 4}" cy="${top + 14}" r="3.5" fill="${DOTS[colors[name] ?? ""] ?? "none"}"/><text x="${legendX + 13}" y="${top + 18}">${escapeXml(name)}</text>`;
    legendX += name.length * SMALL_CHARACTER_PX + 32;
    return item;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" class="chart" viewBox="${left} ${top} ${right - left} ${bottom - top}" width="${right - left}" height="${bottom - top}"><style>${STYLE}</style><g class="legend">${drawnLegend.join("")}</g>${drawnCurves.join("")}${drawnCells.join("")}</svg>\n`;
};
