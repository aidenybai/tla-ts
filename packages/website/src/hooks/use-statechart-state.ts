import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import {
  getCurve,
  getLabelBox,
  LABEL_HEIGHT_PX,
  type Box,
  type PlacedCell,
  type PlacedLink,
} from "@/lib/statechart-layout";
import { ZOOM_STEP } from "@/lib/utils";
import { getSearchChart } from "@/lib/search-chart";
import type { Search, SearchState } from "@/lib/search";

const MOST_ZOOM = 2.5;
const LEAST_ZOOM = 0.2;
const LEAST_OPENING_ZOOM = 0.7;
const SMOOTH_MS = 220;
const FRAME_MS = 700;
const FRAME_MARGIN_PX = 56;
export const DOUBLE_CLICK_ZOOM = 1.6;
const KEY_ZOOM = 0.002;
const PINCH_ZOOM = 0.01;
const WHEEL_NOTCH_PX = 50;
const CLICK_TRAVEL_PX = 4;
const NUDGE_PX = 8;
const LARGE_NUDGE_PX = 32;
const PAN_STEP_PX = 80;
const EDGE_PX = 28;
const EDGE_PAN_PX = 10;
const CARD_MARGIN_PX = 6;
export const START_MARK_PX = 28;
const OVERSCAN = 0.5;
const MOST_OVERSCAN_AREA = 20;

interface Spot {
  x: number;
  top: number;
}

interface Marquee {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Focus = { kind: "cell"; index: number } | { kind: "link"; index: number };

type Gesture =
  | { kind: "none" }
  | { kind: "pan"; travel: number }
  | { kind: "move"; cell: number; travel: number; isAdding: boolean }
  | { kind: "box"; startX: number; startY: number };

export const getCardBox = (cell: PlacedCell): Box => ({
  left: cell.x - cell.width / 2 - CARD_MARGIN_PX,
  right: cell.x + cell.width / 2 + CARD_MARGIN_PX,
  top: cell.top - CARD_MARGIN_PX,
  bottom: cell.top + cell.height + CARD_MARGIN_PX,
});

const getLinkBox = (link: PlacedLink): Box => {
  const points = [...link.shownLine.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)];
  const pointXs = points.map((point) => Number(point[1]));
  const pointYs = [
    ...points.map((point) => Number(point[2])),
    ...[...link.shownLine.matchAll(/V(-?[\d.]+)/g)].map((point) => Number(point[1])),
  ];
  return {
    left: Math.min(link.labelX - link.labelWidth / 2, ...pointXs) - CARD_MARGIN_PX,
    right: Math.max(link.labelX + link.labelWidth / 2, ...pointXs) + CARD_MARGIN_PX,
    top: Math.min(link.labelY - LABEL_HEIGHT_PX, ...pointYs) - CARD_MARGIN_PX,
    bottom: Math.max(link.labelY + LABEL_HEIGHT_PX, ...pointYs) + CARD_MARGIN_PX,
  };
};

export const isTouching = (box: Box, area: Box | undefined) =>
  area === undefined ||
  (box.left < area.right &&
    area.left < box.right &&
    box.top < area.bottom &&
    area.top < box.bottom);

export interface ChartCard {
  width: number;
  height: number;
  render: (state: SearchState) => ReactNode;
}

interface ViewMotion {
  isSmooth: boolean;
  duration?: number;
}

export interface StatechartOptions {
  search: Search;
  colors: Record<string, string>;
  onHover: (stateId: string | undefined) => void;
  /** Draws each state as a card of this size instead of its text. */
  card?: ChartCard;
  /** Zooms out until the whole path to the failing state shows, and dims the rest. */
  isBugFramed?: boolean;
  /** Keeps the whole trace visible when the reader rotates a phone. */
  shouldFitOnResize?: boolean;
}

export const useStatechartState = (options: StatechartOptions) => {
  const search = options.search;
  const card = options.card;
  const isBugFramed = options.isBugFramed ?? false;
  const cardWidth = card?.width;
  const cardHeight = card?.height;
  const chart = useMemo(
    () =>
      getSearchChart(
        search,
        cardWidth === undefined || cardHeight === undefined
          ? undefined
          : { width: cardWidth, height: cardHeight },
      ),
    [search, cardWidth, cardHeight],
  );
  const layout = chart.layout;
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef<HTMLDivElement>(null);
  const windowRef = useRef<SVGRectElement>(null);
  const viewRef = useRef({ left: 0, top: 0, scale: 1 });
  const gestureRef = useRef<Gesture>({ kind: "none" });
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const [moved, setMoved] = useState<ReadonlyMap<number, Spot>>(new Map());
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [focus, setFocus] = useState<Focus | undefined>(undefined);
  const [shownArea, setShownArea] = useState<Box | undefined>(undefined);
  const [marquee, setMarquee] = useState<Marquee | undefined>(undefined);
  const [shownChart, setShownChart] = useState(chart);
  if (shownChart !== chart) {
    setShownChart(chart);
    setMoved(new Map());
    setPicked(new Set());
    setFocus(undefined);
    setShownArea(undefined);
  }

  const cells = useMemo(
    () =>
      layout.cells.map((cell, index) => {
        const spot = moved.get(index);
        return spot ? { ...cell, x: spot.x, top: spot.top } : cell;
      }),
    [layout, moved],
  );
  const links = useMemo(() => {
    const taken = cells.map(getCardBox);
    for (const link of layout.links) {
      if (moved.has(link.fromIndex) || moved.has(link.toIndex)) continue;
      taken.push({
        left: link.labelX - link.labelWidth / 2,
        right: link.labelX + link.labelWidth / 2,
        top: link.labelY - LABEL_HEIGHT_PX / 2,
        bottom: link.labelY + LABEL_HEIGHT_PX / 2,
      });
    }
    return layout.links.map((link) => {
      if (!moved.has(link.fromIndex) && !moved.has(link.toIndex)) return link;
      const upper = cells[link.fromIndex];
      const lower = cells[link.toIndex];
      const ends = {
        upX: upper.x + link.fromDx,
        upBottom: upper.top + upper.height,
        lowX: lower.x + link.toDx,
        lowTop: lower.top + (link.isSide ? lower.height : 0),
        isUp: link.isUp,
        lanes: link.lanes,
        isSide: link.isSide,
        railUse: link.railUse,
      };
      const shape = getCurve(ends);
      const box = getLabelBox(shape.points, link.labelWidth, taken, [], []);
      taken.push(box);
      return {
        ...link,
        line: shape.line,
        shownLine: shape.shownLine,
        head: shape.head,
        labelX: (box.left + box.right) / 2,
        labelY: (box.top + box.bottom) / 2,
      };
    });
  }, [layout, cells, moved]);

  const linkBoxes = useMemo(() => links.map(getLinkBox), [links]);

  const applyView = (motion: ViewMotion) => {
    const surface = surfaceRef.current;
    const zoom = zoomRef.current;
    const root = rootRef.current;
    const view = viewRef.current;
    if (surface === null || zoom === null || root === null) return;
    const transition =
      motion.isSmooth && !matchMedia("(prefers-reduced-motion: reduce)").matches
        ? `transform ${motion.duration ?? SMOOTH_MS}ms cubic-bezier(0.25, 1, 0.5, 1)`
        : "";
    surface.style.transition = transition;
    zoom.style.transition = transition;
    surface.style.transform = `translate(${view.left}px, ${view.top}px)`;
    zoom.style.transform = `scale(${view.scale})`;
    const seen = {
      left: layout.left - view.left / view.scale,
      top: layout.top - view.top / view.scale,
      right: layout.left + (root.clientWidth - view.left) / view.scale,
      bottom: layout.top + (root.clientHeight - view.top) / view.scale,
    };
    const width = seen.right - seen.left;
    const height = seen.bottom - seen.top;
    setShownArea((current) =>
      current !== undefined &&
      current.left <= seen.left &&
      seen.right <= current.right &&
      current.top <= seen.top &&
      seen.bottom <= current.bottom &&
      (current.right - current.left) * (current.bottom - current.top) <
        MOST_OVERSCAN_AREA * width * height
        ? current
        : {
            left: seen.left - width * OVERSCAN,
            right: seen.right + width * OVERSCAN,
            top: seen.top - height * OVERSCAN,
            bottom: seen.bottom + height * OVERSCAN,
          },
    );
    const shown = windowRef.current;
    if (shown === null) return;
    shown.setAttribute("x", String(seen.left));
    shown.setAttribute("y", String(seen.top));
    shown.setAttribute("width", String(width));
    shown.setAttribute("height", String(height));
  };
  const fitView = (leastScale: number, motion: ViewMotion) => {
    const root = rootRef.current;
    if (root === null) return;
    const width = layout.right - layout.left;
    const height = layout.bottom - layout.top;
    const scale = Math.min(
      1,
      Math.max(leastScale, Math.min(root.clientWidth / width, root.clientHeight / height)),
    );
    const start = layout.cells.at(Math.max(0, chart.roles.indexOf("start")));
    viewRef.current = {
      scale,
      left:
        width * scale <= root.clientWidth || start === undefined
          ? (root.clientWidth - width * scale) / 2
          : root.clientWidth / 2 - (start.x - layout.left) * scale,
      top: Math.max(0, (root.clientHeight - height * scale) / 2),
    };
    applyView(motion);
  };
  const frameBug = () => {
    const root = rootRef.current;
    const statesById = new Map(chart.states.map((state, index) => [state.id, index]));
    const boxes: Box[] = [];
    for (
      let index = chart.roles.indexOf("failing");
      index !== -1 && boxes.length < chart.states.length;
      index = statesById.get(chart.states[index].parentId ?? "") ?? -1
    )
      boxes.push(getCardBox(layout.cells[index]));
    if (root === null || boxes.length === 0) return;
    const left = Math.min(...boxes.map((box) => box.left));
    const right = Math.max(...boxes.map((box) => box.right));
    const top = Math.min(...boxes.map((box) => box.top));
    const bottom = Math.max(...boxes.map((box) => box.bottom));
    const scale = Math.min(
      1,
      (root.clientWidth - 2 * FRAME_MARGIN_PX) / (right - left),
      (root.clientHeight - 2 * FRAME_MARGIN_PX) / (bottom - top),
    );
    viewRef.current = {
      scale,
      left: root.clientWidth / 2 - ((left + right) / 2 - layout.left) * scale,
      top: root.clientHeight / 2 - ((top + bottom) / 2 - layout.top) * scale,
    };
    applyView({ isSmooth: true, duration: FRAME_MS });
  };
  const zoomAt = (clientX: number, clientY: number, factor: number, motion: ViewMotion) => {
    const root = rootRef.current;
    if (root === null) return;
    const bounds = root.getBoundingClientRect();
    const view = viewRef.current;
    const scale = Math.min(MOST_ZOOM, Math.max(LEAST_ZOOM, view.scale * factor));
    view.left = clientX - bounds.left - ((clientX - bounds.left - view.left) * scale) / view.scale;
    view.top = clientY - bounds.top - ((clientY - bounds.top - view.top) * scale) / view.scale;
    view.scale = scale;
    applyView(motion);
  };
  const zoomFromCenter = (factor: number) => {
    const bounds = rootRef.current?.getBoundingClientRect();
    if (bounds === undefined) return;
    zoomAt(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, factor, {
      isSmooth: true,
    });
  };
  const panBy = (left: number, top: number, motion: ViewMotion) => {
    viewRef.current.left += left;
    viewRef.current.top += top;
    applyView(motion);
  };
  const lookAt = (x: number, y: number) => {
    const root = rootRef.current;
    if (root === null) return;
    const view = viewRef.current;
    view.left = root.clientWidth / 2 - (x - layout.left) * view.scale;
    view.top = root.clientHeight / 2 - (y - layout.top) * view.scale;
    applyView({ isSmooth: false });
  };
  const moveCells = (indexes: Iterable<number>, left: number, top: number) => {
    setMoved((current) => {
      const next = new Map(current);
      for (const index of indexes) {
        const spot = next.get(index) ?? layout.cells[index];
        next.set(index, { x: spot.x + left, top: spot.top + top });
      }
      return next;
    });
  };

  const lit = useMemo(() => {
    const cellIndexes = new Set<number>();
    const linkIndexes = new Set<number>();
    if (focus?.kind === "cell") {
      cellIndexes.add(focus.index);
      for (const [index, link] of layout.links.entries()) {
        if (link.fromIndex !== focus.index && link.toIndex !== focus.index) continue;
        linkIndexes.add(index);
        cellIndexes.add(link.fromIndex).add(link.toIndex);
      }
    }
    if (focus?.kind === "link") {
      const link = layout.links[focus.index];
      linkIndexes.add(focus.index);
      cellIndexes.add(link.fromIndex).add(link.toIndex);
    }
    if (focus === undefined && isBugFramed)
      for (const [index, link] of layout.links.entries()) {
        if (!link.isOnBugPath) continue;
        linkIndexes.add(index);
        cellIndexes.add(link.fromIndex).add(link.toIndex);
      }
    return { cells: [...cellIndexes], links: [...linkIndexes] };
  }, [focus, layout, isBugFramed]);
  const hover = (next: Focus | undefined) => {
    if (next?.kind === focus?.kind && next?.index === focus?.index) return;
    setFocus(next);
    options.onHover(next?.kind === "cell" ? chart.states.at(next.index)?.id : undefined);
  };

  const handleLayout = useEffectEvent(() => fitView(LEAST_OPENING_ZOOM, { isSmooth: false }));
  const handleFrame = useEffectEvent(() => {
    if (isBugFramed) frameBug();
  });
  const handleResize = useEffectEvent(() => {
    if (options.shouldFitOnResize) return fitView(0, { isSmooth: false });
    applyView({ isSmooth: false });
  });
  const handleWheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault();
    const isWheel =
      event.deltaMode !== 0 ||
      (event.deltaX === 0 &&
        Number.isInteger(event.deltaY) &&
        Math.abs(event.deltaY) >= WHEEL_NOTCH_PX);
    if (event.ctrlKey || event.metaKey || isWheel) {
      zoomAt(
        event.clientX,
        event.clientY,
        Math.exp(-event.deltaY * (event.ctrlKey ? PINCH_ZOOM : KEY_ZOOM)),
        { isSmooth: false },
      );
    } else panBy(-event.deltaX, -event.deltaY, { isSmooth: false });
  });
  useLayoutEffect(() => {
    handleLayout();
  }, [layout]);
  useEffect(() => {
    handleFrame();
  }, [isBugFramed, layout]);
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) return;
    const observer = new ResizeObserver(handleResize);
    observer.observe(root);
    root.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      observer.disconnect();
      root.removeEventListener("wheel", handleWheel);
    };
  }, []);

  const getTarget = (target: EventTarget, name: string) => {
    const found = target instanceof Element ? target.closest(`[data-${name}]`) : null;
    return found instanceof SVGElement ? Number(found.dataset[name]) : undefined;
  };
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("[data-chrome]")) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    event.currentTarget.setPointerCapture(event.pointerId);
    const cell = getTarget(event.target, "cell");
    const isAdding = event.shiftKey || event.metaKey || event.ctrlKey;
    gestureRef.current =
      pointersRef.current.size > 1
        ? { kind: "none" }
        : cell !== undefined
          ? { kind: "move", cell, travel: 0, isAdding }
          : event.shiftKey
            ? { kind: "box", startX: event.clientX, startY: event.clientY }
            : { kind: "pan", travel: 0 };
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    const last = pointers.get(event.pointerId);
    if (last === undefined) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      const other = [...pointers].find((pointer) => pointer[0] !== event.pointerId)?.[1];
      if (other === undefined) return;
      viewRef.current.left += (event.clientX - last.x) / 2;
      viewRef.current.top += (event.clientY - last.y) / 2;
      zoomAt(
        (event.clientX + other.x) / 2,
        (event.clientY + other.y) / 2,
        Math.hypot(event.clientX - other.x, event.clientY - other.y) /
          Math.hypot(last.x - other.x, last.y - other.y),
        { isSmooth: false },
      );
      return;
    }
    const gesture = gestureRef.current;
    const root = event.currentTarget.getBoundingClientRect();
    if (gesture.kind === "pan") {
      gesture.travel += Math.abs(event.movementX) + Math.abs(event.movementY);
      panBy(event.movementX, event.movementY, { isSmooth: false });
    }
    if (gesture.kind === "box") {
      setMarquee({
        left: Math.min(gesture.startX, event.clientX) - root.left,
        top: Math.min(gesture.startY, event.clientY) - root.top,
        width: Math.abs(event.clientX - gesture.startX),
        height: Math.abs(event.clientY - gesture.startY),
      });
    }
    if (gesture.kind === "move") {
      gesture.travel += Math.abs(event.movementX) + Math.abs(event.movementY);
      const drift = {
        left:
          event.clientX < root.left + EDGE_PX
            ? EDGE_PAN_PX
            : event.clientX > root.right - EDGE_PX
              ? -EDGE_PAN_PX
              : 0,
        top:
          event.clientY < root.top + EDGE_PX
            ? EDGE_PAN_PX
            : event.clientY > root.bottom - EDGE_PX
              ? -EDGE_PAN_PX
              : 0,
      };
      if (drift.left !== 0 || drift.top !== 0) panBy(drift.left, drift.top, { isSmooth: false });
      const scale = viewRef.current.scale;
      moveCells(
        picked.has(gesture.cell) ? picked : [gesture.cell],
        (event.movementX - drift.left) / scale,
        (event.movementY - drift.top) / scale,
      );
    }
  };
  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(event.pointerId);
    const gesture = gestureRef.current;
    gestureRef.current = { kind: "none" };
    if (gesture.kind === "box" && marquee) {
      const view = viewRef.current;
      const area = {
        left: (marquee.left - view.left) / view.scale + layout.left,
        top: (marquee.top - view.top) / view.scale + layout.top,
        right: (marquee.left + marquee.width - view.left) / view.scale + layout.left,
        bottom: (marquee.top + marquee.height - view.top) / view.scale + layout.top,
      };
      setPicked(
        new Set([
          ...picked,
          ...cells.flatMap((cell, index) =>
            cell.x - cell.width / 2 < area.right &&
            area.left < cell.x + cell.width / 2 &&
            cell.top < area.bottom &&
            area.top < cell.top + cell.height
              ? [index]
              : [],
          ),
        ]),
      );
    }
    setMarquee(undefined);
    if (gesture.kind === "pan" && gesture.travel < CLICK_TRAVEL_PX) setPicked(new Set());
    if (gesture.kind === "move" && gesture.travel < CLICK_TRAVEL_PX) {
      const cell = gesture.cell;
      setPicked(
        gesture.isAdding
          ? picked.symmetricDifference(new Set([cell]))
          : picked.size === 1 && picked.has(cell)
            ? new Set()
            : new Set([cell]),
      );
    }
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey) return;
    if (event.metaKey || event.ctrlKey) {
      if (event.key !== "a") return;
      event.preventDefault();
      setPicked(new Set(cells.keys()));
      return;
    }
    const arrow = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    }[event.key];
    if (arrow) {
      event.preventDefault();
      const step = event.shiftKey ? LARGE_NUDGE_PX : NUDGE_PX;
      if (picked.size > 0) moveCells(picked, arrow[0] * step, arrow[1] * step);
      else panBy(-arrow[0] * PAN_STEP_PX, -arrow[1] * PAN_STEP_PX, { isSmooth: true });
    } else if (event.key === "+" || event.key === "=") zoomFromCenter(ZOOM_STEP);
    else if (event.key === "-") zoomFromCenter(1 / ZOOM_STEP);
    else if (event.key === "0") fitView(0, { isSmooth: true });
    else if (event.key === "Escape") setPicked(new Set());
  };

  return {
    layout,
    states: chart.states,
    cells,
    links,
    linkBoxes,
    shownArea,
    roles: chart.roles,
    colors: options.colors,
    renderCard: card?.render,
    lit,
    picked,
    marquee,
    rootRef,
    surfaceRef,
    zoomRef,
    windowRef,
    zoomFromCenter,
    fitView,
    lookAt,
    hover,
    getTarget,
    zoomAt,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleKeyDown,
  };
};
