export interface ViewerNode {
  id: string;
  title: string;
  left: number;
  top: number;
  width: number;
  isStart: boolean;
  isEnd: boolean;
  isFailing: boolean;
}

export interface ViewerEdge {
  fromId: string;
  toId: string;
  label: string;
  backLabel: string;
  isFailing: boolean;
}

export interface ViewerData {
  nodes: ViewerNode[];
  edges: ViewerEdge[];
}

// HACK: this function is written into the page with toString, so it can't read anything outside itself.
export const startViewer = (data: ViewerData) => {
  const NODE_HEIGHT_PX = 44;
  const START_PX = 30;
  const ARROW_PX = 8;
  const CORNER_PX = 10;
  const LONG_STEP_PX = 200;
  const LONG_SWING_PX = 110;
  const FIT_PADDING_PX = 56;
  const SVG = "http://www.w3.org/2000/svg";
  const canvas = document.querySelector<HTMLElement>(".canvas");
  const world = document.querySelector<HTMLElement>(".world");
  const lines = document.querySelector<SVGSVGElement>(".world svg");
  if (canvas === null || world === null || lines === null) return;

  const view = { left: 0, top: 0, scale: 1 };
  const applyView = () => {
    world.style.transform = `translate(${view.left}px, ${view.top}px) scale(${view.scale})`;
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
  const ends = data.nodes
    .filter((node) => node.isEnd)
    .map((node) => {
      const mark = document.createElementNS(SVG, "path");
      const ring = document.createElementNS(SVG, "circle");
      mark.setAttribute("class", "start");
      ring.setAttribute("class", "ring");
      ring.setAttribute("r", "7");
      lines.append(mark, ring);
      return { node, mark, ring };
    });
  const drawn = data.edges.map((edge) => {
    const group = document.createElementNS(SVG, "g");
    const line = document.createElementNS(SVG, "path");
    const arrow = document.createElementNS(SVG, "path");
    arrow.setAttribute("class", "arrow");
    group.append(line, arrow);
    lines.append(group);
    const label = document.createElement("span");
    label.className = edge.isFailing ? "action failing" : "action";
    if (edge.isFailing) group.setAttribute("class", "failing");
    world.append(label);
    return { edge, group, line, arrow, label };
  });

  const getHead = (tipX: number, tipY: number, towardX: number, towardY: number) =>
    `M${tipX + towardX * ARROW_PX - towardY * 4.5},${tipY + towardY * ARROW_PX + towardX * 4.5}L${tipX + towardX * ARROW_PX + towardY * 4.5},${tipY + towardY * ARROW_PX - towardX * 4.5}L${tipX},${tipY}Z`;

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
    for (const end of ends) {
      const right = end.node.left + end.node.width;
      const middle = end.node.top + NODE_HEIGHT_PX / 2;
      end.mark.setAttribute(
        "d",
        `M${right + START_PX - 4},${middle}a4,4 0 1 0 8,0a4,4 0 1 0 -8,0ZM${right},${middle}H${right + START_PX - 7 - ARROW_PX}${getHead(right + START_PX - 7, middle, -1, 0)}`,
      );
      end.ring.setAttribute("cx", String(right + START_PX));
      end.ring.setAttribute("cy", String(middle));
    }
    for (const item of drawn) {
      const source = nodes.get(item.edge.fromId);
      const target = nodes.get(item.edge.toId);
      if (source === undefined || target === undefined) continue;
      const isBelow = target.top >= source.top + NODE_HEIGHT_PX;
      const isAbove = target.top + NODE_HEIGHT_PX <= source.top;
      const isRight = target.left + target.width / 2 >= source.left + source.width / 2;
      const isLong = Math.abs(target.top - source.top) > LONG_STEP_PX;
      const stepY = isBelow ? 1 : isAbove ? -1 : 0;
      const stepX = stepY === 0 || isLong ? (isRight ? 1 : -1) : 0;
      const hasBack = item.edge.backLabel !== "";
      const leaveX = isLong ? stepX : stepY === 0 ? stepX : 0;
      const leaveY = isLong ? 0 : stepY;
      const fromTipX = source.left + (source.width * (1 + leaveX)) / 2;
      const fromTipY = source.top + (NODE_HEIGHT_PX * (1 + leaveY)) / 2;
      const toTipX = target.left + (target.width * (1 - (stepY === 0 ? stepX : 0))) / 2;
      const toTipY = target.top + (NODE_HEIGHT_PX * (1 - stepY)) / 2;
      const fromX = fromTipX + (hasBack ? leaveX * ARROW_PX : 0);
      const fromY = fromTipY + (hasBack ? leaveY * ARROW_PX : 0);
      const toX = toTipX - (stepY === 0 ? stepX * ARROW_PX : 0);
      const toY = toTipY - stepY * ARROW_PX;
      const bendX = (fromX + toX) / 2;
      const bendY = fromY + (toY - fromY) * 0.3;
      const turnX = Math.sign(toX - fromX);
      const turnY = Math.sign(toY - fromY);
      const radius =
        stepY === 0
          ? Math.min(CORNER_PX, Math.abs(toY - fromY) / 2, Math.abs(toX - fromX) / 2)
          : Math.min(
              CORNER_PX,
              Math.abs(toX - fromX) / 2,
              Math.abs(bendY - fromY),
              Math.abs(toY - bendY),
            );
      const swingX = fromX + stepX * LONG_SWING_PX;
      const swingY = toY - stepY * LONG_SWING_PX;
      item.line.setAttribute(
        "d",
        isLong
          ? `M${fromX},${fromY}C${swingX},${fromY} ${toX},${swingY} ${toX},${toY}`
          : stepY === 0
            ? `M${fromX},${fromY}H${bendX - turnX * radius}Q${bendX},${fromY} ${bendX},${fromY + turnY * radius}V${toY - turnY * radius}Q${bendX},${toY} ${bendX + turnX * radius},${toY}H${toX}`
            : `M${fromX},${fromY}V${bendY - turnY * radius}Q${fromX},${bendY} ${fromX + turnX * radius},${bendY}H${toX - turnX * radius}Q${toX},${bendY} ${toX},${bendY + turnY * radius}V${toY}`,
      );
      item.arrow.setAttribute(
        "d",
        getHead(toTipX, toTipY, stepY === 0 ? -stepX : 0, -stepY) +
          (hasBack ? getHead(fromTipX, fromTipY, leaveX, leaveY) : ""),
      );
      const glyphs = stepY === 1 ? "↓↑" : stepY === -1 ? "↑↓" : stepX === 1 ? "→←" : "←→";
      item.label.textContent = hasBack
        ? `${glyphs[0]} ${item.edge.label}\n${glyphs[1]} ${item.edge.backLabel}`
        : item.edge.label;
      item.label.style.translate = isLong
        ? `calc(${(fromX + 3 * swingX + 4 * toX) / 8}px - 50%) calc(${(4 * fromY + 3 * swingY + toY) / 8}px - 50%)`
        : stepY === 0
          ? `calc(${bendX}px - 50%) calc(${(fromY + toY) / 2}px - 50%)`
          : `calc(${toX}px - 50%) calc(${(bendY + toY) / 2}px - 50%)`;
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
