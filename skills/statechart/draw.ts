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
  kind: "state" | "lane";
  id: string;
  text: string;
  width: number;
  height: number;
  x: number;
  above: Cell[];
  below: Cell[];
}

interface Point {
  x: number;
  y: number;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface Curve {
  upper: Cell;
  lower: Cell;
  lanes: Cell[];
  isUp: boolean;
  isSide: boolean;
  label: string;
  isOnBugPath: boolean;
}

export const DOTS: Record<string, string> = {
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
const LABEL_HEIGHT_PX = 18;
const CURVE_STEPS = 16;
const LABEL_STOPS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78];
const FRAME_PX = 14;
const FRAME_TOP_PX = 30;
const LANE_REACH_PX = 12;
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
.chart .curve { fill: none; stroke: var(--line); stroke-width: 1.5; stroke-linecap: round; }
.chart .head { fill: var(--line); }
.chart .step text { paint-order: stroke; stroke: var(--bg); stroke-width: 6px; stroke-linejoin: round; }
.chart .step text, .chart .legend text { fill: var(--muted); font-size: 12px; }
.chart .start { fill: var(--muted); }
.chart .frame rect { fill: color-mix(in oklab, currentColor 5%, transparent); stroke: color-mix(in oklab, currentColor 32%, transparent); }
.chart .frame text { fill: currentColor; font-size: 11.5px; font-style: italic; }
.chart .hit { fill: none; stroke: transparent; stroke-width: 14; }
.chart [data-cell], .chart [data-from], .chart .step { transition: opacity 150ms ease-out; }
.chart.focused [data-cell]:not(.lit), .chart.focused [data-from]:not(.lit), .chart.focused .step:not(.lit) { opacity: 0.25; }
.chart .back .curve { stroke-dasharray: 5 4; }
.chart .lit:not(.bug) .curve { stroke: var(--muted); }
.chart .lit:not(.bug) .head { fill: var(--muted); }
.chart .lit.out:not(.bug) .curve { stroke: var(--fg); }
.chart .lit.out:not(.bug) .head { fill: var(--fg); }
.chart .step.lit.out:not(.bug) text { fill: var(--fg); }
.chart .selected .card { stroke: var(--fg); stroke-width: 1.5; }
.chart [data-from], .chart .step { cursor: pointer; }
.chart [data-from].selected:not(.bug) .curve { stroke: var(--fg); stroke-width: 2; }
.chart [data-from].selected .curve { stroke-width: 2; }
.chart [data-from].selected:not(.bug) .head { fill: var(--fg); }
.chart .step.selected:not(.bug) text { fill: var(--fg); }
.chart .step.selected text { font-weight: 500; }
.chart.smooth { transition: transform 220ms cubic-bezier(0.25, 1, 0.5, 1); }
@media (prefers-reduced-motion: reduce) { .chart.smooth { transition: none; } }
.chart .bug .curve { stroke: var(--red); }
.chart .bug .head { fill: var(--red); }
.chart .bug text, .chart .step.bug text { fill: var(--red); }
`;

const getWidth = (text: string, size: number) =>
  ([...text].reduce(
    (total, character) => total + (WIDTHS[character.charCodeAt(0) - 32] ?? 850),
    0,
  ) *
    size) /
  890;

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
  upX: number,
  upBottom: number,
  lowX: number,
  lowTop: number,
  isUp: boolean,
  place: string,
  labelHeight: number,
  lanes: number[],
  isSide: boolean,
) => {
  if (isSide) {
    const dip = Math.max(upBottom, lowTop) + 56;
    return {
      line: `M${upX},${upBottom}C${upX},${dip} ${lowX},${dip} ${lowX},${lowTop + 7}`,
      head: `M${lowX - 4.5},${lowTop + 7}h9l-4.5,-7z`,
      labelX: (upX + lowX) / 2,
      labelY: dip - 10,
    };
  }
  const upY = upBottom + (isUp ? 7 : 0);
  const lowY = lowTop - (isUp ? 0 : 7);
  let line = `M${upX},${upY}`;
  let lastX = upX;
  let lastY = upY;
  for (let index = 0; index < lanes.length; index += 3) {
    const bend = (lastY + lanes[index + 1]) / 2;
    line += `C${lastX},${bend} ${lanes[index]},${bend} ${lanes[index]},${lanes[index + 1]}V${lanes[index + 2]}`;
    lastX = lanes[index];
    lastY = lanes[index + 2];
  }
  const middle = (lastY + lowY) / 2;
  const spot = lanes.length > 0 ? "lane" : place;
  const along = isUp ? 0.34 : 0.66;
  const rest = 1 - along;
  return {
    line: `${line}C${lastX},${middle} ${lowX},${middle} ${lowX},${lowY}`,
    head: isUp ? `M${upX - 4.5},${upY}h9l-4.5,-7z` : `M${lowX - 4.5},${lowY}h9l-4.5,7z`,
    labelX:
      spot === "lane"
        ? lanes[0]
        : spot === "along"
          ? upX * (rest ** 3 + 3 * rest ** 2 * along) +
            lowX * (3 * rest * along ** 2 + along ** 3) +
            (isUp ? 8 : -8)
          : (spot === "head") === isUp
            ? upX
            : lowX,
    labelY:
      spot === "lane"
        ? (lanes[1] + lanes[2]) / 2
        : spot === "along"
          ? upY * rest ** 3 + middle * 3 * rest * along + lowY * along ** 3
          : (spot === "head") === isUp
            ? upY + 8 + labelHeight / 2
            : lowY - 8 - labelHeight / 2,
  };
};

export interface DetailStep {
  label: string;
  stateId: string;
  state: string;
  isOnBugPath: boolean;
}

export interface StateDetail {
  label: string;
  phase: string;
  color: string;
  rules: string[];
  bugPath: string[];
  variables: { name: string; values: string[] }[];
  leadsTo: DetailStep[];
  reachedFrom: DetailStep[];
  states: string[];
  total: number;
}

export interface StepDetail {
  label: string;
  fromId: string;
  toId: string;
  from: string;
  to: string;
  calls: string[];
  total: number;
  changes: { name: string; values: string[] }[];
  rules: string[];
}

export const startViewer = (
  root: ParentNode & { hidden?: boolean },
  curve: typeof getCurve,
  details: Record<string, StateDetail>,
  stepDetails: Record<string, StepDetail>,
) => {
  const canvas = root.querySelector<HTMLElement>(".canvas");
  const chart = root.querySelector<SVGSVGElement>(".canvas > svg");
  const panel = root.querySelector<HTMLElement>(".detail");
  if (canvas === null || chart === null || panel === null) return;
  const cells = [...chart.querySelectorAll<SVGGElement>("[data-cell]")];
  const links = [...chart.querySelectorAll<SVGGElement>("[data-from]")];
  const labels = [...chart.querySelectorAll<SVGGElement>(".step")];

  const view = { left: 0, top: 0, scale: 1 };
  const applyView = (isSmooth: boolean) => {
    chart.classList.toggle("smooth", isSmooth);
    chart.style.transform = `translate(${view.left}px, ${view.top}px) scale(${view.scale})`;
  };
  const fitView = (isSmooth: boolean) => {
    const width = chart.width.baseVal.value;
    const height = chart.height.baseVal.value;
    const room = canvas.clientWidth - (panel.hidden ? 0 : panel.offsetWidth);
    view.scale = Math.min(1, room / width, canvas.clientHeight / height);
    view.left = (room - width * view.scale) / 2;
    view.top = Math.max(0, (canvas.clientHeight - height * view.scale) / 2);
    applyView(isSmooth);
  };
  const zoomAt = (clientX: number, clientY: number, factor: number, isSmooth: boolean) => {
    const bounds = canvas.getBoundingClientRect();
    const scale = Math.min(3, Math.max(0.2, view.scale * factor));
    view.left = clientX - bounds.left - ((clientX - bounds.left - view.left) * scale) / view.scale;
    view.top = clientY - bounds.top - ((clientY - bounds.top - view.top) * scale) / view.scale;
    view.scale = scale;
    applyView(isSmooth);
  };
  const zoomFromCenter = (factor: number) => {
    const bounds = canvas.getBoundingClientRect();
    zoomAt(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, factor, true);
  };
  const panBy = (left: number, top: number, isSmooth: boolean) => {
    view.left += left;
    view.top += top;
    applyView(isSmooth);
  };

  const redraw = (cell: SVGGElement) => {
    const index = cell.dataset.cell;
    const frame = chart.querySelector<SVGGElement>(
      `[data-frame="${CSS.escape(cell.dataset.group ?? "")}"]`,
    );
    const inside = cells.filter((found) => found.dataset.group === cell.dataset.group);
    if (frame) {
      const left =
        Math.min(
          ...inside.map((found) => Number(found.dataset.x) - Number(found.dataset.width) / 2),
        ) - 14;
      const right =
        Math.max(
          ...inside.map((found) => Number(found.dataset.x) + Number(found.dataset.width) / 2),
        ) + 14;
      const top = Math.min(...inside.map((found) => Number(found.dataset.top))) - 30;
      const bottom =
        Math.max(
          ...inside.map((found) => Number(found.dataset.top) + Number(found.dataset.height)),
        ) + 14;
      const box = frame.querySelector("rect");
      box?.setAttribute("x", String(left));
      box?.setAttribute("y", String(top));
      box?.setAttribute("width", String(right - left));
      box?.setAttribute("height", String(bottom - top));
      frame.querySelector("text")?.setAttribute("x", String(left + 4));
      frame.querySelector("text")?.setAttribute("y", String(top - 7));
    }
    cell.setAttribute(
      "transform",
      `translate(${Number(cell.dataset.x) - Number(cell.dataset.width) / 2},${cell.dataset.top})`,
    );
    const moved: number[] = [];
    for (const [position, link] of links.entries()) {
      if (link.dataset.from !== index && link.dataset.to !== index) continue;
      const upper = cells[Number(link.dataset.from)].dataset;
      const lower = cells[Number(link.dataset.to)].dataset;
      const isSide = link.dataset.side === "true";
      const shape = curve(
        Number(upper.x) + Number(link.dataset.fromDx),
        Number(upper.top) + Number(upper.height),
        Number(lower.x) + Number(link.dataset.toDx),
        Number(lower.top) + (isSide ? Number(lower.height) : 0),
        link.dataset.up === "true",
        link.dataset.place ?? "",
        Number(link.dataset.height),
        (link.dataset.lanes ?? "").split(" ").filter(Boolean).map(Number),
        isSide,
      );
      link.querySelector(".curve")?.setAttribute("d", shape.line);
      link.querySelector(".hit")?.setAttribute("d", shape.line);
      link.querySelector(".head")?.setAttribute("d", shape.head);
      moved.push(position);
    }
    const cards = cells.map((found) => found.dataset);
    for (const position of moved) {
      const path = links[position].querySelector<SVGPathElement>(".curve");
      const label = labels[position];
      if (path === null || label === undefined) continue;
      const width = Number(label.dataset.width);
      const length = path.getTotalLength();
      let best = { x: 0, y: 0, cost: Infinity };
      for (const [order, stop] of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78].entries()) {
        const point = path.getPointAtLength(length * stop);
        for (const [shift, offset] of [
          [0, 0],
          [width / 2 + 8, 0],
          [-width / 2 - 8, 0],
          [0, -18],
          [0, 18],
        ].entries()) {
          const spotX = point.x + offset[0];
          const spotY = point.y + offset[1];
          const isHitting = (
            otherX: number,
            otherY: number,
            otherWidth: number,
            otherHeight: number,
          ) =>
            Math.abs(spotX - otherX) < (width + otherWidth) / 2 &&
            Math.abs(spotY - otherY) < (18 + otherHeight) / 2;
          const cost =
            order * 5 +
            (shift === 0 ? 0 : 45) +
            1000 *
              cards.filter((card) =>
                isHitting(
                  Number(card.x),
                  Number(card.top) + Number(card.height) / 2,
                  Number(card.width) + 12,
                  Number(card.height) + 12,
                ),
              ).length +
            1000 *
              labels.filter(
                (other) =>
                  other !== label &&
                  isHitting(
                    Number(other.dataset.x),
                    Number(other.dataset.y),
                    Number(other.dataset.width),
                    18,
                  ),
              ).length;
          if (cost < best.cost) best = { x: spotX, y: spotY, cost };
        }
      }
      label.dataset.x = String(best.x);
      label.dataset.y = String(best.y);
      label.setAttribute("transform", `translate(${best.x},${best.y})`);
    }
  };

  const light = (lit: Set<Element>, leaving: Set<Element>) => {
    chart.classList.toggle("focused", lit.size > 0);
    for (const element of [...cells, ...links, ...labels]) {
      element.classList.toggle("lit", lit.has(element));
      element.classList.toggle("out", leaving.has(element));
    }
  };
  const lightCell = (cell: SVGGElement) => {
    const lit = new Set<Element>([cell]);
    const leaving = new Set<Element>();
    for (const [position, link] of links.entries()) {
      if (link.dataset.from !== cell.dataset.cell && link.dataset.to !== cell.dataset.cell)
        continue;
      lit.add(link).add(labels[position]);
      lit.add(cells[Number(link.dataset.from)]).add(cells[Number(link.dataset.to)]);
      const source =
        link.dataset.up === "true" && link.dataset.side !== "true"
          ? link.dataset.to
          : link.dataset.from;
      if (source === cell.dataset.cell) leaving.add(link).add(labels[position]);
    }
    light(lit, leaving);
  };
  const lightLink = (position: number) => {
    const link = links[position];
    light(
      new Set<Element>([
        link,
        labels[position],
        cells[Number(link.dataset.from)],
        cells[Number(link.dataset.to)],
      ]),
      new Set<Element>([link, labels[position]]),
    );
  };

  const make = (tag: string, className: string, text: string, children: Node[]) => {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== "") element.textContent = text;
    element.append(...children);
    return element;
  };
  const picked = new Set<SVGGElement>();
  let pickedLink = -1;
  const select = (next: SVGGElement[]) => {
    links[pickedLink]?.classList.remove("selected");
    labels[pickedLink]?.classList.remove("selected");
    pickedLink = -1;
    const heading = panel.querySelector("h2");
    if (heading) heading.textContent = "State";
    for (const found of picked) found.classList.remove("selected");
    picked.clear();
    for (const found of next) {
      picked.add(found);
      found.classList.add("selected");
    }
    const cell = next.length === 1 ? next[0] : undefined;
    const detail = details[cell?.dataset.state ?? ""];
    panel.hidden = cell === undefined || detail === undefined;
    if (cell === undefined || detail === undefined) return;
    const reveal = (stateId: string) => {
      const target = cells.find((found) => found.dataset.state === stateId);
      if (target === undefined) return;
      const room = canvas.clientWidth - panel.offsetWidth;
      view.left =
        room / 2 - Number(target.dataset.x) * view.scale - chart.viewBox.baseVal.x * -view.scale;
      view.top =
        canvas.clientHeight / 2 -
        (Number(target.dataset.top) - chart.viewBox.baseVal.y) * view.scale;
      applyView(true);
      select([target]);
    };
    const getSection = (title: string, count: string, children: Node[]) =>
      make("section", "", "", [
        make("header", "", "", [make("h3", "", title, []), make("span", "count", count, [])]),
        ...children,
      ]);
    const lightStep = (fromState: string, toState: string) => {
      const lit = new Set<Element>(
        cells.filter(
          (found) => found.dataset.state === fromState || found.dataset.state === toState,
        ),
      );
      const leaving = new Set<Element>();
      for (const [position, link] of links.entries()) {
        const isBack = link.dataset.up === "true" && link.dataset.side !== "true";
        const source = cells[Number(isBack ? link.dataset.to : link.dataset.from)];
        const target = cells[Number(isBack ? link.dataset.from : link.dataset.to)];
        if (source.dataset.state !== fromState || target.dataset.state !== toState) continue;
        lit.add(link).add(labels[position]);
        leaving.add(link).add(labels[position]);
      }
      light(lit, leaving);
    };
    const watch = (row: HTMLElement, show: () => void) => {
      row.addEventListener("pointerenter", show);
      row.addEventListener("pointerleave", () => light(new Set(), new Set()));
      return row;
    };
    const getSteps = (title: string, steps: DetailStep[], isLeaving: boolean) =>
      steps.length === 0
        ? []
        : [
            getSection(title, String(steps.length), [
              make(
                "ul",
                "tree",
                "",
                steps.map((step) => {
                  const box = make("button", "box", step.state, []);
                  box.title = step.state;
                  box.addEventListener("click", () => reveal(step.stateId));
                  return watch(
                    make("li", step.isOnBugPath ? "bug" : "", "", [
                      make("span", "call", step.label, []),
                      box,
                    ]),
                    () =>
                      isLeaving
                        ? lightStep(cell.dataset.state ?? "", step.stateId)
                        : lightStep(step.stateId, cell.dataset.state ?? ""),
                  );
                }),
              ),
            ]),
          ];
    const dot = make("span", "dot", "", []);
    dot.style.background = detail.color;
    const getBox = (text: string, className: string) => {
      const box = make("span", className, text, []);
      box.title = text;
      return box;
    };
    panel.querySelector(".detail-body")?.replaceChildren(
      getSection(detail.label, "", [
        make("p", "line", "", detail.phase === "" ? [] : [dot, make("span", "", detail.phase, [])]),
      ]),
      ...(detail.rules.length === 0
        ? []
        : [
            getSection(
              "Issue",
              "",
              detail.rules.map((rule) =>
                make("p", "line broken", `✕ Invariant ${rule} violated`, []),
              ),
            ),
            getSection("Steps to the failing state", String(detail.bugPath.length), [
              make(
                "ol",
                "chain",
                "",
                detail.bugPath.map((name, index) =>
                  watch(
                    make("li", "", "", [
                      getBox(name, index === detail.bugPath.length - 1 ? "box failing" : "box"),
                    ]),
                    () => {
                      const found = cells.find(
                        (other) => details[other.dataset.state ?? ""]?.label === name,
                      );
                      if (found) lightCell(found);
                    },
                  ),
                ),
              ),
            ]),
          ]),
      ...getSteps("Leads to", detail.leadsTo, true),
      ...getSteps("Reached from", detail.reachedFrom, false),
      getSection("Variables", String(detail.variables.length), [
        make(
          "dl",
          "",
          "",
          detail.variables.flatMap((variable) => [
            make("dt", "", variable.name, []),
            make(
              "dd",
              variable.values.length > 1 ? "varies" : "",
              variable.values.join("  ·  "),
              [],
            ),
          ]),
        ),
      ]),
      getSection("States", String(detail.total), [
        make(
          "ul",
          "rows",
          "",
          detail.states.map((text) =>
            make("li", "", "", [getBox(text.replaceAll("\n", ", "), "box")]),
          ),
        ),
      ]),
    );
    panel.scrollTop = 0;
  };

  const getBlock = (title: string, count: string, children: Node[]) =>
    make("section", "", "", [
      make("header", "", "", [make("h3", "", title, []), make("span", "count", count, [])]),
      ...children,
    ]);
  const selectLink = (position: number) => {
    select([]);
    const link = links[position];
    const isBack = link.dataset.up === "true" && link.dataset.side !== "true";
    const source = cells[Number(isBack ? link.dataset.to : link.dataset.from)];
    const target = cells[Number(isBack ? link.dataset.from : link.dataset.to)];
    const detail = stepDetails[`${source.dataset.state} ${target.dataset.state}`];
    if (detail === undefined) return;
    pickedLink = position;
    link.classList.add("selected");
    labels[position].classList.add("selected");
    panel.hidden = false;
    const heading = panel.querySelector("h2");
    if (heading) heading.textContent = "Step";
    const getEnd = (name: string, end: SVGGElement) => {
      const box = make("button", "box", name, []);
      box.title = name;
      box.addEventListener("click", () => select([end]));
      return make("li", "", "", [box]);
    };
    panel.querySelector(".detail-body")?.replaceChildren(
      getBlock(detail.label, "", [
        make(
          "p",
          "line",
          detail.total === 1 ? "1 transition" : `${detail.total} transitions merged`,
          [],
        ),
      ]),
      ...(detail.rules.length === 0
        ? []
        : [
            getBlock(
              "Issue",
              "",
              detail.rules.map((rule) =>
                make("p", "line broken", `✕ On the shortest path to ${rule}`, []),
              ),
            ),
          ]),
      getBlock("From and to", "", [
        make("ol", "chain", "", [getEnd(detail.from, source), getEnd(detail.to, target)]),
      ]),
      getBlock("Calls", String(detail.calls.length), [
        make(
          "ul",
          "rows",
          "",
          detail.calls.map((call) => make("li", "", "", [make("span", "box", call, [])])),
        ),
      ]),
      getBlock("Changes", String(detail.changes.length), [
        make(
          "dl",
          "rows changes",
          "",
          detail.changes.flatMap((change) => [
            make("dt", "", change.name, []),
            make("dd", "", change.values.join("\n"), []),
          ]),
        ),
      ]),
    );
    panel.scrollTop = 0;
  };

  let dragged: SVGGElement | null = null;
  let pressedLink = -1;
  let marquee: HTMLElement | null = null;
  let isDragging = false;
  let isAdding = false;
  let travel = 0;
  let startX = 0;
  let startY = 0;
  canvas.addEventListener("pointerdown", (event) => {
    if (!(event.target instanceof Element) || event.target.closest(".controls, .detail")) return;
    dragged = event.target.closest<SVGGElement>("[data-cell]");
    const pressed = event.target.closest<SVGGElement>("[data-from], .step");
    pressedLink = pressed === null ? -1 : Math.max(links.indexOf(pressed), labels.indexOf(pressed));
    isAdding = event.shiftKey;
    isDragging = true;
    travel = 0;
    startX = event.clientX;
    startY = event.clientY;
    if (dragged) chart.append(dragged);
    else if (isAdding) {
      marquee = document.createElement("div");
      marquee.className = "marquee";
      canvas.append(marquee);
    }
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!isDragging) return;
    travel += Math.abs(event.movementX) + Math.abs(event.movementY);
    if (marquee) {
      const bounds = canvas.getBoundingClientRect();
      marquee.style.left = `${Math.min(startX, event.clientX) - bounds.left}px`;
      marquee.style.top = `${Math.min(startY, event.clientY) - bounds.top}px`;
      marquee.style.width = `${Math.abs(event.clientX - startX)}px`;
      marquee.style.height = `${Math.abs(event.clientY - startY)}px`;
      return;
    }
    if (dragged === null) return panBy(event.movementX, event.movementY, false);
    for (const moved of picked.has(dragged) ? picked : [dragged]) {
      moved.dataset.x = String(Number(moved.dataset.x) + event.movementX / view.scale);
      moved.dataset.top = String(Number(moved.dataset.top) + event.movementY / view.scale);
      redraw(moved);
    }
  });
  canvas.addEventListener("pointerup", () => {
    if (marquee) {
      const area = marquee.getBoundingClientRect();
      select([
        ...new Set([
          ...picked,
          ...cells.filter((cell) => {
            const box = cell.getBoundingClientRect();
            return (
              box.left < area.right &&
              area.left < box.right &&
              box.top < area.bottom &&
              area.top < box.bottom
            );
          }),
        ]),
      ]);
      marquee.remove();
    } else if (isDragging && travel < 4) {
      const cell = dragged;
      if (cell === null && pressedLink >= 0) selectLink(pressedLink);
      else if (cell === null) select([]);
      else if (isAdding) {
        select(
          picked.has(cell) ? [...picked].filter((found) => found !== cell) : [...picked, cell],
        );
      } else select(picked.size === 1 && picked.has(cell) ? [] : [cell]);
    }
    isDragging = false;
    dragged = null;
    marquee = null;
  });
  canvas.addEventListener("pointercancel", () => {
    marquee?.remove();
    isDragging = false;
    dragged = null;
    marquee = null;
  });
  chart.addEventListener("pointerover", (event) => {
    if (isDragging || !(event.target instanceof Element)) return;
    const cell = event.target.closest<SVGGElement>("[data-cell]");
    const link = event.target.closest<SVGGElement>("[data-from], .step");
    if (cell) lightCell(cell);
    else if (link) lightLink(Math.max(links.indexOf(link), labels.indexOf(link)));
    else light(new Set(), new Set());
  });
  chart.addEventListener("pointerleave", () => light(new Set(), new Set()));
  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const isWheel =
        event.deltaMode !== 0 ||
        (event.deltaX === 0 && Number.isInteger(event.deltaY) && Math.abs(event.deltaY) >= 50);
      if (event.ctrlKey || event.metaKey || isWheel) {
        zoomAt(
          event.clientX,
          event.clientY,
          Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002)),
          false,
        );
      } else panBy(-event.deltaX, -event.deltaY, false);
    },
    { passive: false },
  );
  canvas.addEventListener("dblclick", (event) => {
    if (
      event.target instanceof Element &&
      event.target.closest("[data-cell], .controls, .detail")
    ) {
      return;
    }
    zoomAt(event.clientX, event.clientY, 1.6, true);
  });
  addEventListener("keydown", (event) => {
    if (root.hidden || event.altKey) return;
    if (event.metaKey || event.ctrlKey) {
      if (event.key !== "a") return;
      event.preventDefault();
      select(cells);
      return;
    }
    if (event.key === "+" || event.key === "=") zoomFromCenter(1.25);
    else if (event.key === "-") zoomFromCenter(0.8);
    else if (event.key === "0") fitView(true);
    else if (event.key === "Escape") select([]);
    else if (event.key === "ArrowLeft") panBy(80, 0, true);
    else if (event.key === "ArrowRight") panBy(-80, 0, true);
    else if (event.key === "ArrowUp") panBy(0, 80, true);
    else if (event.key === "ArrowDown") panBy(0, -80, true);
  });
  root.querySelector(".zoom-in")?.addEventListener("click", () => zoomFromCenter(1.25));
  root.querySelector(".zoom-out")?.addEventListener("click", () => zoomFromCenter(0.8));
  root.querySelector(".fit")?.addEventListener("click", () => fitView(true));
  root.querySelector(".detail-close")?.addEventListener("click", () => select([]));
  addEventListener("resize", () => fitView(false));
  root.addEventListener("shown", () => fitView(false));
  fitView(false);
};

const getStepText = (curve: Curve) =>
  curve.isUp || curve.isSide ? `↑ ${curve.label}` : curve.label;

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
  const getRank = (id: string) => levels.get(id) ?? 0;

  const rows = Array.from({ length: Math.max(...levels.values()) + 2 }, (): Cell[] => []);
  const cards = new Map(
    states.map((state) => {
      const cell: Cell = {
        kind: "state",
        id: state.id,
        text: state.label,
        width: Math.max(
          MIN_CARD_PX,
          getWidth(state.label, NAME_PX) + (state.icon ? 50 : state.color ? 42 : 26),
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
  const curves: Curve[] = [];
  for (const arrow of arrows) {
    const from = cards.get(arrow.fromId);
    const target = cards.get(arrow.toId);
    if (from === undefined || target === undefined) continue;
    const drop = getRank(arrow.toId) - getRank(arrow.fromId);
    const upper = drop >= 0 ? from : target;
    const lower = drop >= 0 ? target : from;
    const top = Math.min(getRank(arrow.fromId), getRank(arrow.toId));
    const lanes = Array.from({ length: Math.max(0, Math.abs(drop) - 1) }, (_lane, index) => {
      const lane: Cell = {
        kind: "lane",
        id: "",
        text: "",
        width: LANE_PX,
        height: CARD_HEIGHT_PX,
        x: 0,
        above: [],
        below: [],
      };
      rows[top + 1 + index].push(lane);
      return lane;
    });
    const chain = drop === 0 ? [] : [upper, ...lanes, lower];
    for (const [index, cell] of chain.entries()) {
      if (index > 0) cell.above.push(chain[index - 1]);
      if (index < chain.length - 1) cell.below.push(chain[index + 1]);
    }
    curves.push({
      upper,
      lower,
      lanes,
      isUp: drop < 0,
      isSide: drop === 0,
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
  const lanes = filled.flat();
  const cells = lanes.filter((cell) => cell.kind === "state");
  const rowOf = new Map(
    filled.flatMap((row, index) => row.map((cell): [Cell, number] => [cell, index])),
  );
  const rowTops: number[] = [];
  for (const index of filled.keys()) {
    const crossing = curves.filter((curve) => {
      const upper = rowOf.get(curve.upper) ?? 0;
      const lower = rowOf.get(curve.lower) ?? 0;
      return curve.isSide ? upper === index - 1 : upper < index && lower >= index;
    }).length;
    rowTops.push(
      index === 0
        ? 0
        : rowTops[index - 1] +
            CARD_HEIGHT_PX +
            ROW_GAP_PX +
            ROW_GAP_PER_STEP_PX * Math.min(crossing, MOST_COUNTED_STEPS),
    );
  }
  const tops = new Map(
    filled.flatMap((row, index) =>
      row.map((cell): [Cell, number] => [
        cell,
        rowTops[index] + (CARD_HEIGHT_PX - cell.height) / 2,
      ]),
    ),
  );
  const getTop = (cell: Cell) => tops.get(cell) ?? 0;

  const frames = Object.keys(colors).flatMap((name) => {
    const inside = cells.filter((cell) => groupOf.get(cell.id) === name);
    if (inside.length === 0) return [];
    const frame = {
      name,
      left: Math.min(...inside.map((cell) => cell.x - cell.width / 2)) - FRAME_PX,
      right: Math.max(...inside.map((cell) => cell.x + cell.width / 2)) + FRAME_PX,
      top: Math.min(...inside.map(getTop)) - FRAME_TOP_PX,
      bottom: Math.max(...inside.map((cell) => getTop(cell) + cell.height)) + FRAME_PX,
    };
    const isClean = cells.every(
      (cell) =>
        inside.includes(cell) ||
        cell.x + cell.width / 2 < frame.left ||
        cell.x - cell.width / 2 > frame.right ||
        getTop(cell) + cell.height < frame.top ||
        getTop(cell) > frame.bottom,
    );
    return isClean ? [frame] : [];
  });
  const legend = Object.keys(colors).filter(
    (name) =>
      states.some((state) => state.color === name) && !frames.some((frame) => frame.name === name),
  );
  const getOffset = (cell: Cell, side: Curve[], curve: Curve, getOther: (found: Curve) => Cell) =>
    (side
      .toSorted(
        (first, second) =>
          getOther(first).x - getOther(second).x || Number(first.isUp) - Number(second.isUp),
      )
      .indexOf(curve) -
      (side.length - 1) / 2) *
    Math.min(PORT_GAP_PX, (cell.width - 28) / side.length);
  const routes = curves.map((curve) => {
    const below = curves.filter(
      (other) => other.upper === curve.upper || (other.isSide && other.lower === curve.upper),
    );
    const above = curves.filter((other) => other.lower === curve.lower && !other.isSide);
    const headCount = curve.isUp ? below.length : above.length;
    const tailCount = curve.isUp ? above.length : below.length;
    const place = headCount === 1 ? "head" : tailCount === 1 ? "tail" : "along";
    const fromDx = getOffset(
      curve.upper,
      below,
      curve,
      (found) => found.lanes.at(0) ?? found.lower,
    );
    const toDx = curve.isSide
      ? 0
      : getOffset(curve.lower, above, curve, (found) => found.lanes.at(-1) ?? found.upper);
    const laneSpots = curve.lanes.flatMap((lane) => [
      lane.x,
      getTop(lane) - LANE_REACH_PX,
      getTop(lane) + lane.height + LANE_REACH_PX,
    ]);
    const upX = curve.upper.x + fromDx;
    const upBottom = getTop(curve.upper) + curve.upper.height;
    const lowX = curve.lower.x + toDx;
    const lowTop = getTop(curve.lower) + (curve.isSide ? curve.lower.height : 0);
    const shape = getCurve(
      upX,
      upBottom,
      lowX,
      lowTop,
      curve.isUp,
      place,
      LABEL_HEIGHT_PX,
      laneSpots,
      curve.isSide,
    );
    const points: Point[] = [];
    let lastX = upX;
    let lastY = upBottom + (curve.isUp ? 7 : 0);
    const addCurve = (toX: number, toY: number) => {
      const bend = (lastY + toY) / 2;
      for (let step = 0; step <= CURVE_STEPS; step++) {
        const along = step / CURVE_STEPS;
        const rest = 1 - along;
        points.push({
          x:
            lastX * (rest ** 3 + 3 * rest ** 2 * along) +
            toX * (3 * rest * along ** 2 + along ** 3),
          y: lastY * rest ** 3 + bend * 3 * rest * along + toY * along ** 3,
        });
      }
      lastX = toX;
      lastY = toY;
    };
    for (let index = 0; index < laneSpots.length; index += 3) {
      addCurve(laneSpots[index], laneSpots[index + 1]);
      for (let laneY = laneSpots[index + 1]; laneY < laneSpots[index + 2]; laneY += 12) {
        points.push({ x: laneSpots[index], y: laneY });
      }
      lastY = laneSpots[index + 2];
    }
    if (curve.isSide) points.push({ x: shape.labelX, y: shape.labelY });
    else addCurve(lowX, lowTop - (curve.isUp ? 0 : 7));
    return { curve, place, fromDx, toDx, laneSpots, shape, points };
  });

  const isOverlapping = (first: Box, second: Box) =>
    first.left < second.right &&
    second.left < first.right &&
    first.top < second.bottom &&
    second.top < first.bottom;
  const cardBoxes = cells.map((cell): Box => ({
    left: cell.x - cell.width / 2 - 6,
    right: cell.x + cell.width / 2 + 6,
    top: getTop(cell) - 6,
    bottom: getTop(cell) + cell.height + 6,
  }));
  const frameBoxes = frames.map((frame): Box => ({
    left: frame.left,
    right: frame.left + getWidth(frame.name, SMALL_PX) + 12,
    top: frame.top - 22,
    bottom: frame.top,
  }));
  const labelBoxes = new Map<Curve, Box>();
  for (const route of routes.toSorted(
    (first, second) => Number(second.curve.isOnBugPath) - Number(first.curve.isOnBugPath),
  )) {
    const width = getWidth(getStepText(route.curve), SMALL_PX) + 10;
    const spots = LABEL_STOPS.flatMap((stop) => {
      const point = route.points[Math.round(stop * (route.points.length - 1))];
      return [
        [0, 0],
        [width / 2 + 8, 0],
        [-width / 2 - 8, 0],
        [0, -LABEL_HEIGHT_PX],
        [0, LABEL_HEIGHT_PX],
        [width / 2 + 8, -LABEL_HEIGHT_PX],
        [-width / 2 - 8, LABEL_HEIGHT_PX],
      ].map((shift): Box => ({
        left: point.x + shift[0] - width / 2,
        right: point.x + shift[0] + width / 2,
        top: point.y + shift[1] - LABEL_HEIGHT_PX / 2,
        bottom: point.y + shift[1] + LABEL_HEIGHT_PX / 2,
      }));
    });
    const costs = spots.map(
      (spot, index) =>
        index +
        (index % 7 === 0 ? 0 : 45) +
        1000 * cardBoxes.filter((box) => isOverlapping(spot, box)).length +
        1000 * [...labelBoxes.values()].filter((box) => isOverlapping(spot, box)).length +
        400 * frameBoxes.filter((box) => isOverlapping(spot, box)).length +
        60 *
          routes.filter(
            (other) =>
              other !== route &&
              other.points.some(
                (point) =>
                  point.x > spot.left - 3 &&
                  point.x < spot.right + 3 &&
                  point.y > spot.top - 2 &&
                  point.y < spot.bottom + 2,
              ),
          ).length,
    );
    labelBoxes.set(route.curve, spots[costs.indexOf(Math.min(...costs))]);
  }

  const drawnCurves = routes.map((route) => {
    const curve = route.curve;
    const box = labelBoxes.get(curve) ?? { left: 0, right: 0, top: 0, bottom: 0 };
    return {
      line: `<g class="${curve.isOnBugPath ? "bug" : ""}${curve.isUp || curve.isSide ? " back" : ""}" data-from="${cells.indexOf(curve.upper)}" data-to="${cells.indexOf(curve.lower)}" data-up="${curve.isUp}" data-side="${curve.isSide}" data-place="${route.place}" data-height="${LABEL_HEIGHT_PX}" data-from-dx="${route.fromDx}" data-to-dx="${route.toDx}" data-lanes="${route.laneSpots.join(" ")}"><path class="hit" d="${route.shape.line}"/><path class="curve" d="${route.shape.line}"/><path class="head" d="${route.shape.head}"/></g>`,
      label: `<g class="step${curve.isOnBugPath ? " bug" : ""}" data-x="${(box.left + box.right) / 2}" data-y="${(box.top + box.bottom) / 2}" data-width="${box.right - box.left}" transform="translate(${(box.left + box.right) / 2},${(box.top + box.bottom) / 2})"><text y="4" text-anchor="middle">${escapeXml(getStepText(curve))}</text></g>`,
    };
  });
  const labelEdges = [...labelBoxes.values()];
  const left =
    Math.min(
      ...lanes.map((cell) => cell.x - cell.width / 2),
      ...labelEdges.map((box) => box.left),
    ) - MARGIN_PX;
  const right =
    Math.max(
      ...lanes.map((cell) => cell.x + cell.width / 2),
      ...labelEdges.map((box) => box.right),
    ) + MARGIN_PX;
  const top = -MARGIN_PX - 24;
  const bottom = Math.max(...cells.map((cell) => getTop(cell) + cell.height)) + MARGIN_PX;

  const drawnCells = cells.map((cell, index) => {
    const data = `data-cell="${index}" data-state="${cell.id}" data-group="${escapeXml(groupOf.get(cell.id) ?? "")}" data-x="${cell.x}" data-top="${getTop(cell)}" data-width="${cell.width}" data-height="${cell.height}" transform="translate(${cell.x - cell.width / 2},${getTop(cell)})"`;
    const state = states.find((found) => found.id === cell.id);
    const dot = DOTS[colors[state?.color ?? ""] ?? ""];
    const middle = cell.width / 2;
    return `<g class="${state?.mark ?? "none"}" ${data}>${
      state?.isStart
        ? `<circle class="start" cx="${middle}" cy="-24" r="4"/><path class="curve" d="M${middle},-20V-7"/><path class="head" d="M${middle - 4.5},-7h9l-4.5,7z"/>`
        : ""
    }<rect class="card" width="${cell.width}" height="${cell.height}" rx="8"/>${
      state?.icon
        ? `<g transform="translate(${10 + (16 - (state.icon.width * 14) / state.icon.height) / 2},${(cell.height - 14) / 2}) scale(${14 / state.icon.height})" style="color:${dot ?? "var(--muted)"}">${state.icon.markup}</g>`
        : dot === undefined
          ? ""
          : `<circle cx="15" cy="${cell.height / 2}" r="3.5" fill="${dot}"/>`
    }<text class="name" x="${state?.icon ? 33 : dot === undefined ? 12 : 27}" y="${cell.height / 2 + 4.5}">${escapeXml(cell.text)}</g>`;
  });

  let legendX =
    right - MARGIN_PX - legend.reduce((total, name) => total + getWidth(name, SMALL_PX) + 32, 0);
  const drawnLegend = legend.map((name) => {
    const item = `<circle cx="${legendX + 4}" cy="${top + 14}" r="3.5" fill="${DOTS[colors[name] ?? ""] ?? "none"}"/><text x="${legendX + 13}" y="${top + 18}">${escapeXml(name)}</text>`;
    legendX += getWidth(name, SMALL_PX) + 32;
    return item;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" class="chart" viewBox="${left} ${top} ${right - left} ${bottom - top}" width="${right - left}" height="${bottom - top}"><style>${STYLE}</style><g class="legend">${drawnLegend.join("")}</g>${frames
    .map(
      (frame) =>
        `<g class="frame" data-frame="${escapeXml(frame.name)}" style="color:${DOTS[colors[frame.name] ?? ""] ?? "var(--muted)"}"><rect x="${frame.left}" y="${frame.top}" width="${frame.right - frame.left}" height="${frame.bottom - frame.top}" rx="12"/><text x="${frame.left + 4}" y="${frame.top - 7}">${escapeXml(frame.name)}</text></g>`,
    )
    .join(
      "",
    )}<g class="lines">${drawnCurves.map((drawn) => drawn.line).join("")}</g><g class="labels">${drawnCurves.map((drawn) => drawn.label).join("")}</g>${drawnCells.join("")}</svg>\n`;
};
