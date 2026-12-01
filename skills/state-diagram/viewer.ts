export interface ViewerNode {
  id: string;
  title: string;
  left: number;
  top: number;
  width: number;
  isStart: boolean;
  isFailing: boolean;
}

export interface ViewerEdge {
  fromId: string;
  toId: string;
  label: string;
  backLabel: string;
}

export interface ViewerData {
  nodes: ViewerNode[];
  edges: ViewerEdge[];
}

// HACK: this function is written into the page with toString, so it can't read anything outside itself.
export const startViewer = (data: ViewerData) => {
  const NODE_HEIGHT_PX = 44;
  const START_PX = 30;
  const ARROW_PX = 6;
  const FIT_PADDING_PX = 56;
  const SVG = "http://www.w3.org/2000/svg";
  const canvas = document.querySelector<HTMLElement>(".canvas");
  const world = document.querySelector<HTMLElement>(".world");
  const lines = document.querySelector<SVGSVGElement>(".world svg");
  if (canvas === null || world === null || lines === null) return;

  const view = { left: 0, top: 0, scale: 1 };
  const applyView = () => {
    world.style.transform = `translate(${view.left}px, ${view.top}px) scale(${view.scale})`;
    canvas.style.backgroundPosition = `${view.left}px ${view.top}px`;
    canvas.style.backgroundSize = `${20 * view.scale}px ${20 * view.scale}px`;
  };
  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const bounds = canvas.getBoundingClientRect();
    const scale = Math.min(2, Math.max(0.25, view.scale * factor));
    view.left = clientX - bounds.left - ((clientX - bounds.left - view.left) * scale) / view.scale;
    view.top = clientY - bounds.top - ((clientY - bounds.top - view.top) * scale) / view.scale;
    view.scale = scale;
    applyView();
  };
  const fitView = () => {
    const right = Math.max(...data.nodes.map((node) => node.left + node.width));
    const bottom = Math.max(...data.nodes.map((node) => node.top + NODE_HEIGHT_PX));
    const left = Math.min(...data.nodes.map((node) => node.left));
    const top = Math.min(...data.nodes.map((node) => node.top));
    view.scale = Math.min(
      1,
      (canvas.clientWidth - 2 * FIT_PADDING_PX) / (right - left),
      (canvas.clientHeight - 2 * FIT_PADDING_PX) / (bottom - top),
    );
    view.left = (canvas.clientWidth - (right + left) * view.scale) / 2;
    view.top = (canvas.clientHeight - (bottom + top) * view.scale) / 2;
    applyView();
  };

  const nodes = new Map(data.nodes.map((node) => [node.id, node]));
  const boxes = new Map(
    data.nodes.map((node) => {
      const box = document.createElement("button");
      box.type = "button";
      box.className = node.isFailing ? "state failed" : "state";
      box.title = node.title;
      box.style.width = `${node.width}px`;
      box.append(Object.assign(document.createElement("span"), { textContent: node.id }));
      world.append(box);
      return [node.id, box];
    }),
  );
  const starts = data.nodes
    .filter((node) => node.isStart)
    .map((node) => {
      const mark = document.createElementNS(SVG, "path");
      mark.setAttribute("class", "start");
      lines.append(mark);
      return { node, mark };
    });
  const drawn = data.edges.map((edge, index) => {
    const group = document.createElementNS(SVG, "g");
    const line = document.createElementNS(SVG, "path");
    const arrow = document.createElementNS(SVG, "path");
    const pulse = document.createElementNS(SVG, "path");
    const backPulse = document.createElementNS(SVG, "path");
    arrow.setAttribute("class", "arrow");
    for (const dash of [pulse, backPulse]) {
      dash.setAttribute("class", dash === pulse ? "pulse" : "pulse back");
      dash.setAttribute("pathLength", "100");
      dash.style.animationDelay = `${-((index * 0.7) % 3.2)}s`;
    }
    group.append(line, arrow, pulse);
    if (edge.backLabel !== "") group.append(backPulse);
    lines.append(group);
    const label = document.createElement("span");
    label.className = "action";
    world.append(label);
    return { edge, group, line, arrow, pulse, backPulse, label };
  });

  const getHead = (tipX: number, tipY: number, towardX: number, towardY: number) =>
    `M${tipX + towardX * ARROW_PX - towardY * 3.5},${tipY + towardY * ARROW_PX + towardX * 3.5}L${tipX + towardX * ARROW_PX + towardY * 3.5},${tipY + towardY * ARROW_PX - towardX * 3.5}L${tipX},${tipY}Z`;

  const render = () => {
    for (const node of data.nodes) {
      const box = boxes.get(node.id);
      if (box) box.style.translate = `${node.left}px ${node.top}px`;
    }
    for (const start of starts) {
      const middle = start.node.left + start.node.width / 2;
      const top = start.node.top - START_PX;
      start.mark.setAttribute(
        "d",
        `M${middle - 4},${top}a4,4 0 1 0 8,0a4,4 0 1 0 -8,0ZM${middle},${top + 4}V${start.node.top - ARROW_PX}${getHead(middle, start.node.top, 0, -1)}`,
      );
    }
    for (const item of drawn) {
      const source = nodes.get(item.edge.fromId);
      const target = nodes.get(item.edge.toId);
      if (source === undefined || target === undefined) continue;
      const isBelow = target.top >= source.top + NODE_HEIGHT_PX;
      const isAbove = target.top + NODE_HEIGHT_PX <= source.top;
      const isRight = target.left > source.left;
      const stepX = isBelow || isAbove ? 0 : isRight ? 1 : -1;
      const stepY = isBelow ? 1 : isAbove ? -1 : 0;
      const hasBack = item.edge.backLabel !== "";
      const fromTipX = source.left + (source.width * (1 + stepX)) / 2;
      const fromTipY = source.top + (NODE_HEIGHT_PX * (1 + stepY)) / 2;
      const toTipX = target.left + (target.width * (1 - stepX)) / 2;
      const toTipY = target.top + (NODE_HEIGHT_PX * (1 - stepY)) / 2;
      const fromX = fromTipX + (hasBack ? stepX * ARROW_PX : 0);
      const fromY = fromTipY + (hasBack ? stepY * ARROW_PX : 0);
      const toX = toTipX - stepX * ARROW_PX;
      const toY = toTipY - stepY * ARROW_PX;
      const reach = Math.max(
        24,
        (Math.abs(toX - fromX) * Math.abs(stepX) + Math.abs(toY - fromY) * Math.abs(stepY)) / 2,
      );
      const firstX = fromX + stepX * reach;
      const firstY = fromY + stepY * reach;
      const secondX = toX - stepX * reach;
      const secondY = toY - stepY * reach;
      const path = `M${fromX},${fromY}C${firstX},${firstY} ${secondX},${secondY} ${toX},${toY}`;
      item.line.setAttribute("d", path);
      item.pulse.setAttribute("d", path);
      item.backPulse.setAttribute("d", path);
      item.arrow.setAttribute(
        "d",
        getHead(toTipX, toTipY, -stepX, -stepY) +
          (hasBack ? getHead(fromTipX, fromTipY, stepX, stepY) : ""),
      );
      const glyphs = stepY === 1 ? "↓↑" : stepY === -1 ? "↑↓" : stepX === 1 ? "→←" : "←→";
      item.label.textContent = hasBack
        ? `${glyphs[0]} ${item.edge.label}\n${glyphs[1]} ${item.edge.backLabel}`
        : item.edge.label;
      item.label.style.translate = `calc(${(fromX + 3 * firstX + 3 * secondX + toX) / 8}px - 50%) calc(${(fromY + 3 * firstY + 3 * secondY + toY) / 8}px - 50%)`;
    }
  };

  const focus = (id: string | undefined) => {
    const near = new Set(id === undefined ? [] : [id]);
    for (const item of drawn) {
      const isNear = item.edge.fromId === id || item.edge.toId === id;
      if (isNear) near.add(item.edge.fromId).add(item.edge.toId);
      item.group.classList.toggle("near", isNear);
      item.group.classList.toggle("far", id !== undefined && !isNear);
      item.label.classList.toggle("near", isNear);
      item.label.classList.toggle("far", id !== undefined && !isNear);
    }
    for (const [nodeId, box] of boxes)
      box.classList.toggle("far", id !== undefined && !near.has(nodeId));
  };

  let dragged: ViewerNode | undefined;
  let isDragging = false;
  for (const [id, box] of boxes) {
    box.addEventListener("pointerenter", () => {
      if (!isDragging) focus(id);
    });
    box.addEventListener("pointerleave", () => {
      if (!isDragging) focus(undefined);
    });
    box.addEventListener("focus", () => focus(id));
    box.addEventListener("blur", () => focus(undefined));
    box.addEventListener("pointerdown", (event) => {
      dragged = nodes.get(id);
      event.stopPropagation();
      canvas.setPointerCapture(event.pointerId);
      isDragging = true;
    });
  }
  canvas.addEventListener("pointerdown", (event) => {
    if (event.target instanceof Element && event.target.closest(".controls")) return;
    canvas.setPointerCapture(event.pointerId);
    isDragging = true;
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!isDragging) return;
    if (dragged) {
      dragged.left += event.movementX / view.scale;
      dragged.top += event.movementY / view.scale;
      render();
      return;
    }
    view.left += event.movementX;
    view.top += event.movementY;
    applyView();
  });
  const endDrag = () => {
    isDragging = false;
    dragged = undefined;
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

  render();
  fitView();
};
