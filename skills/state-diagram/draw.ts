export interface ChartIcon {
  markup: string;
  width: number;
  height: number;
}

export interface ChartState {
  id: string;
  label: string;
  color: string | undefined;
  icon: ChartIcon | undefined;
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
const CARD_HEIGHT_PX = 36;
const MIN_CARD_PX = 96;
const CHIP_HEIGHT_PX = 28;
const WIDTHS = [
  228, 198, 342, 624, 588, 776, 621, 231, 310, 310, 427, 596, 198, 404, 198, 329, 587, 339, 536,
  573, 591, 551, 549, 490, 556, 549, 198, 200, 596, 596, 596, 499, 966, 626, 618, 703, 670, 579,
  533, 717, 683, 210, 515, 594, 516, 829, 685, 732, 596, 732, 611, 588, 580, 676, 625, 931, 627,
  595, 589, 287, 329, 287, 502, 421, 207, 496, 549, 503, 549, 514, 296, 547, 524, 184, 184, 471,
  184, 807, 524, 530, 549, 549, 305, 450, 321, 524, 475, 715, 487, 475, 454, 275, 242, 275, 596,
];
const NAME_PX = 13.5;
const SMALL_PX = 12;
const ROW_GAP_PX = 84;
const CELL_GAP_PX = 28;
const MARGIN_PX = 28;
const ARROW_PX = 6;
const SWEEPS = 6;
const DARK =
  "--bg: #111110; --fg: #eeeeec; --muted: #8a8982; --line: #45443f; --card: #1c1c1b; --ring: rgb(255 255 255 / 0.09); --shade: transparent; --red: #ff6b6b; --red-fill: #3a1d1d;";
const STYLE = `
.chart { overflow: visible; --bg: #fcfcfb; --fg: #21201c; --muted: #74746e; --line: #d4d3ce; --card: #fff; --ring: rgb(0 0 0 / 0.07); --shade: rgb(0 0 0 / 0.07); --red: #dc2f3c; --red-fill: #fdeceb; background: var(--bg); font-family: "Allo", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
@media (prefers-color-scheme: dark) { .chart { ${DARK} } }
[data-theme="dark"] .chart { ${DARK} }
[data-theme="light"] .chart { --bg: #fcfcfb; --fg: #21201c; --muted: #74746e; --line: #d4d3ce; --card: #fff; --ring: rgb(0 0 0 / 0.07); --shade: rgb(0 0 0 / 0.07); --red: #dc2f3c; --red-fill: #fdeceb; }
.chart .card { fill: var(--card); stroke: var(--ring); filter: drop-shadow(0 1px 1.5px var(--shade)); }
.chart .breaks .card { fill: var(--red-fill); stroke: var(--red); }
.chart .breaks text { fill: var(--red); }
.chart .mayBreak .card { stroke: var(--red); }
.chart .name { fill: var(--fg); font-size: 13.5px; }
.chart .chip rect { fill: none; stroke: var(--line); stroke-dasharray: 3 3; }
.chart .chip text { fill: var(--muted); font-size: 12px; }
.chart .curve { fill: none; stroke: var(--line); stroke-width: 1.5; stroke-linecap: round; }
.chart .head { fill: var(--line); }
.chart .step text { paint-order: stroke; stroke: var(--bg); stroke-width: 6px; stroke-linejoin: round; }
.chart .step text, .chart .legend text { fill: var(--muted); font-size: 12px; }
.chart .start { fill: var(--muted); }
.chart .bug .curve, .chart .bug.chip rect { stroke: var(--red); }
.chart .bug .head { fill: var(--red); }
.chart .bug text, .chart .step.bug text { fill: var(--red); }
`;

const getWidth = (text: string, size: number) =>
  ([...text].reduce(
    (total, character) => total + (WIDTHS[character.charCodeAt(0) - 32] ?? 850),
    0,
  ) *
    size) /
  930;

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

// HACK: getCurve and startViewer are written into the page with toString, so they can't read anything outside themselves.
export const getCurve = (
  fromX: number,
  fromBottom: number,
  toX: number,
  toTop: number,
  hasBack: boolean,
  place: string,
  labelHeight: number,
) => {
  const fromY = fromBottom + (hasBack ? 6 : 0);
  const toY = toTop - 6;
  const middle = (fromY + toY) / 2;
  return {
    line: `M${fromX},${fromY}C${fromX},${middle} ${toX},${middle} ${toX},${toY}`,
    heads: `M${toX - 4},${toY}h8l-4,6z${hasBack ? `M${fromX - 4},${fromY}h8l-4,-6z` : ""}`,
    labelX: place === "target" ? toX : place === "source" ? fromX : (fromX + toX) / 2,
    labelY:
      place === "target"
        ? toY - 8 - labelHeight / 2
        : place === "source"
          ? fromY + 8 + labelHeight / 2
          : middle,
  };
};

export const startViewer = (curve: typeof getCurve) => {
  const canvas = document.querySelector<HTMLElement>(".canvas");
  const chart = document.querySelector<SVGSVGElement>(".canvas svg");
  if (canvas === null || chart === null) return;
  const view = { left: 0, top: 0, scale: 1 };
  const applyView = () => {
    chart.style.transform = `translate(${view.left}px, ${view.top}px) scale(${view.scale})`;
  };
  const fitView = () => {
    const width = chart.width.baseVal.value;
    const height = chart.height.baseVal.value;
    view.scale = Math.min(1, canvas.clientWidth / width, canvas.clientHeight / height);
    view.left = (canvas.clientWidth - width * view.scale) / 2;
    view.top = Math.max(0, (canvas.clientHeight - height * view.scale) / 2);
    applyView();
  };
  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const bounds = canvas.getBoundingClientRect();
    const scale = Math.min(2.5, Math.max(0.2, view.scale * factor));
    view.left = clientX - bounds.left - ((clientX - bounds.left - view.left) * scale) / view.scale;
    view.top = clientY - bounds.top - ((clientY - bounds.top - view.top) * scale) / view.scale;
    view.scale = scale;
    applyView();
  };
  const cells = [...chart.querySelectorAll<SVGGElement>("[data-cell]")];
  const links = [...chart.querySelectorAll<SVGGElement>("[data-from]")];
  const labels = [...chart.querySelectorAll<SVGGElement>(".step")];
  const redraw = (cell: SVGGElement) => {
    const index = cell.dataset.cell;
    cell.setAttribute(
      "transform",
      `translate(${Number(cell.dataset.x) - Number(cell.dataset.width) / 2},${cell.dataset.top})`,
    );
    for (const [position, link] of links.entries()) {
      if (link.dataset.from !== index && link.dataset.to !== index) continue;
      const from = cells[Number(link.dataset.from)].dataset;
      const target = cells[Number(link.dataset.to)].dataset;
      const shape = curve(
        Number(from.x),
        Number(from.top) + Number(from.height),
        Number(target.x),
        Number(target.top),
        link.dataset.back === "true",
        link.dataset.place ?? "",
        Number(link.dataset.height),
      );
      link.querySelector(".curve")?.setAttribute("d", shape.line);
      link.querySelector(".head")?.setAttribute("d", shape.heads);
      labels[position]?.setAttribute("transform", `translate(${shape.labelX},${shape.labelY})`);
    }
  };
  let dragged: SVGGElement | null = null;
  let isDragging = false;
  canvas.addEventListener("pointerdown", (event) => {
    if (!(event.target instanceof Element) || event.target.closest(".controls")) return;
    dragged = event.target.closest<SVGGElement>("[data-cell]");
    isDragging = true;
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!isDragging) return;
    if (dragged === null) {
      view.left += event.movementX;
      view.top += event.movementY;
      applyView();
      return;
    }
    dragged.dataset.x = String(Number(dragged.dataset.x) + event.movementX / view.scale);
    dragged.dataset.top = String(Number(dragged.dataset.top) + event.movementY / view.scale);
    redraw(dragged);
  });
  const endDrag = () => {
    isDragging = false;
    dragged = null;
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      zoomAt(
        event.clientX,
        event.clientY,
        Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002)),
      );
    },
    { passive: false },
  );
  const zoomFromCenter = (factor: number) => {
    const bounds = canvas.getBoundingClientRect();
    zoomAt(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, factor);
  };
  document.querySelector(".zoom-in")?.addEventListener("click", () => zoomFromCenter(1.25));
  document.querySelector(".zoom-out")?.addEventListener("click", () => zoomFromCenter(0.8));
  document.querySelector(".fit")?.addEventListener("click", fitView);
  addEventListener("resize", fitView);
  fitView();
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
        width: Math.max(
          MIN_CARD_PX,
          getWidth(state.label, NAME_PX) + (state.icon ? 46 : state.color ? 40 : 24),
        ),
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
    const text = labels.get(arrow.toId) ?? "";
    const chip: Cell = {
      kind: "chip",
      id: `${arrow.fromId} ${arrow.toId}`,
      text,
      width: getWidth(text, SMALL_PX) + 24,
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
    const texts = hasBack ? [`↓ ${curve.label}`, `↑ ${curve.backLabel}`] : [curve.label];
    const height = texts.length * 15 + 4;
    const place =
      curve.target.above.length === 1
        ? "target"
        : curve.from.below.length === 1
          ? "source"
          : "middle";
    const shape = getCurve(
      curve.from.x,
      getTop(curve.from) + curve.from.height,
      curve.target.x,
      getTop(curve.target),
      hasBack,
      place,
      height,
    );
    return {
      line: `<g class="${curve.isOnBugPath ? "bug" : ""}" data-from="${cells.indexOf(curve.from)}" data-to="${cells.indexOf(curve.target)}" data-back="${hasBack}" data-place="${place}" data-height="${height}"><path class="curve" d="${shape.line}"/><path class="head" d="${shape.heads}"/></g>`,
      label: `<g class="step${curve.isOnBugPath ? " bug" : ""}" transform="translate(${shape.labelX},${shape.labelY})">${texts
        .map(
          (text, index) =>
            `<text y="${-height / 2 + 13 + index * 15}" text-anchor="middle">${escapeXml(text)}</text>`,
        )
        .join("")}</g>`,
    };
  });

  const drawnCells = cells.map((cell, index) => {
    const data = `data-cell="${index}" data-x="${cell.x}" data-top="${getTop(cell)}" data-width="${cell.width}" data-height="${cell.height}" transform="translate(${cell.x - cell.width / 2},${getTop(cell)})"`;
    if (cell.kind === "chip") {
      return `<g class="chip${curves.get(cell.id)?.isOnBugPath ? " bug" : ""}" ${data}><rect width="${cell.width}" height="${cell.height}" rx="8"/><text x="${cell.width / 2}" y="18" text-anchor="middle">${escapeXml(cell.text)}</text></g>`;
    }
    const state = states.find((found) => found.id === cell.id);
    const dot = DOTS[colors[state?.color ?? ""] ?? ""];
    const middle = cell.width / 2;
    return `<g class="${state?.mark ?? "none"}" ${data}>${
      state?.isStart
        ? `<circle class="start" cx="${middle}" cy="-22" r="4"/><path class="curve" d="M${middle},-18V${-ARROW_PX}"/><path class="head" d="M${middle - 4},${-ARROW_PX}h8l-4,${ARROW_PX}z"/>`
        : ""
    }<rect class="card" width="${cell.width}" height="${cell.height}" rx="8"/>${
      state?.icon
        ? `<g transform="translate(${10 + (16 - (state.icon.width * 14) / state.icon.height) / 2},${(cell.height - 14) / 2}) scale(${14 / state.icon.height})" style="color:${dot ?? "var(--muted)"}">${state.icon.markup}</g>`
        : dot === undefined
          ? ""
          : `<circle cx="15" cy="${cell.height / 2}" r="3.5" fill="${dot}"/>`
    }<text class="name" x="${state?.icon ? 33 : dot === undefined ? 12 : 27}" y="${cell.height / 2 + 4.5}">${escapeXml(cell.text)}</g>`;
  });

  let legendX = left + MARGIN_PX;
  const drawnLegend = legend.map((name) => {
    const item = `<circle cx="${legendX + 4}" cy="${top + 14}" r="3.5" fill="${DOTS[colors[name] ?? ""] ?? "none"}"/><text x="${legendX + 13}" y="${top + 18}">${escapeXml(name)}</text>`;
    legendX += getWidth(name, SMALL_PX) + 32;
    return item;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" class="chart" viewBox="${left} ${top} ${right - left} ${bottom - top}" width="${right - left}" height="${bottom - top}"><style>${STYLE}</style><g class="legend">${drawnLegend.join("")}</g><g class="lines">${drawnCurves.map((drawn) => drawn.line).join("")}</g><g class="labels">${drawnCurves.map((drawn) => drawn.label).join("")}</g>${drawnCells.join("")}</svg>\n`;
};
