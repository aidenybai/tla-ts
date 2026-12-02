import { Bug, CornersOut, FlagCheckered, Minus, Play, Plus } from "@phosphor-icons/react";
import {
  memo,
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
import { cn } from "cn";
import {
  getCurve,
  getCurvePoints,
  getLabelBox,
  LABEL_HEIGHT_PX,
  type Box,
  type PlacedCell,
  type PlacedLink,
} from "../../../../skills/statechart/layout";
import { Button } from "@/components/ui/button";
import { getSearchChart, type ChartRole } from "@/lib/search-chart";
import type { Search, SearchState } from "@/lib/search";
import { createPartsContext } from "@/lib/utils";

const MOST_ZOOM = 2.5;
const LEAST_ZOOM = 0.2;
const LEAST_OPENING_ZOOM = 0.7;
const ZOOM_STEP = 1.25;
const DOUBLE_CLICK_ZOOM = 1.6;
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
const MINIMAP_WIDTH_PX = 160;
const MINIMAP_HEIGHT_PX = 100;
const ICON_PX = 14;
const START_MARK_PX = 28;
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

type Focus = { kind: "cell"; index: number } | { kind: "link"; index: number } | undefined;

type Gesture =
  | { kind: "none" }
  | { kind: "pan"; travel: number }
  | { kind: "move"; cell: number; travel: number; isAdding: boolean }
  | { kind: "box"; startX: number; startY: number };

const getStepName = (text: string) => text.replace(/^↑ /, "").replace(/\(.*$/, "");

const getCardBox = (cell: PlacedCell): Box => ({
  left: cell.x - cell.width / 2 - CARD_MARGIN_PX,
  right: cell.x + cell.width / 2 + CARD_MARGIN_PX,
  top: cell.top - CARD_MARGIN_PX,
  bottom: cell.top + cell.height + CARD_MARGIN_PX,
});

const getLinkBox = (link: PlacedLink): Box => {
  const points = [...link.line.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)];
  const pointXs = points.map((point) => Number(point[1]));
  const pointYs = [
    ...points.map((point) => Number(point[2])),
    ...[...link.line.matchAll(/V(-?[\d.]+)/g)].map((point) => Number(point[1])),
  ];
  return {
    left: Math.min(link.labelX - link.labelWidth / 2, ...pointXs) - CARD_MARGIN_PX,
    right: Math.max(link.labelX + link.labelWidth / 2, ...pointXs) + CARD_MARGIN_PX,
    top: Math.min(link.labelY - LABEL_HEIGHT_PX, ...pointYs) - CARD_MARGIN_PX,
    bottom: Math.max(link.labelY + LABEL_HEIGHT_PX, ...pointYs) + CARD_MARGIN_PX,
  };
};

const isTouching = (box: Box, area: Box | undefined) =>
  area === undefined ||
  (box.left < area.right &&
    area.left < box.right &&
    box.top < area.bottom &&
    area.top < box.bottom);

const useStatechartState = (
  search: Search,
  colors: Record<string, string>,
  onHover: (stateId: string | undefined) => void,
) => {
  const chart = useMemo(() => getSearchChart(search), [search]);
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
  const [focus, setFocus] = useState<Focus>(undefined);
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
    const cards = cells.map(getCardBox);
    const taken = layout.links.flatMap((link): Box[] =>
      moved.has(link.fromIndex) || moved.has(link.toIndex)
        ? []
        : [
            {
              left: link.labelX - link.labelWidth / 2,
              right: link.labelX + link.labelWidth / 2,
              top: link.labelY - LABEL_HEIGHT_PX / 2,
              bottom: link.labelY + LABEL_HEIGHT_PX / 2,
            },
          ],
    );
    return layout.links.map((link) => {
      if (!moved.has(link.fromIndex) && !moved.has(link.toIndex)) return link;
      const upper = cells[link.fromIndex];
      const lower = cells[link.toIndex];
      const upX = upper.x + link.fromDx;
      const upBottom = upper.top + upper.height;
      const lowX = lower.x + link.toDx;
      const lowTop = lower.top + (link.isSide ? lower.height : 0);
      const shape = getCurve(
        upX,
        upBottom,
        lowX,
        lowTop,
        link.isUp,
        link.place,
        LABEL_HEIGHT_PX,
        link.lanes,
        link.isSide,
      );
      const box = getLabelBox(
        getCurvePoints(upX, upBottom, lowX, lowTop, link.isUp, link.lanes, link.isSide),
        link.labelWidth,
        cards,
        taken,
        [],
        [],
      );
      taken.push(box);
      return {
        ...link,
        line: shape.line,
        head: shape.head,
        labelX: (box.left + box.right) / 2,
        labelY: (box.top + box.bottom) / 2,
      };
    });
  }, [layout, cells, moved]);

  const linkBoxes = useMemo(() => links.map(getLinkBox), [links]);

  const applyView = (isSmooth: boolean) => {
    const surface = surfaceRef.current;
    const zoom = zoomRef.current;
    const root = rootRef.current;
    const view = viewRef.current;
    if (surface === null || zoom === null || root === null) return;
    const transition = isSmooth ? "transform 220ms cubic-bezier(0.25, 1, 0.5, 1)" : "";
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
    shown.setAttribute("x", String(layout.left - view.left / view.scale));
    shown.setAttribute("y", String(layout.top - view.top / view.scale));
    shown.setAttribute("width", String(root.clientWidth / view.scale));
    shown.setAttribute("height", String(root.clientHeight / view.scale));
  };
  const fitView = (isSmooth: boolean) => {
    const root = rootRef.current;
    if (root === null) return;
    const width = layout.right - layout.left;
    const height = layout.bottom - layout.top;
    const scale = Math.min(1, root.clientWidth / width, root.clientHeight / height);
    viewRef.current = {
      scale,
      left: (root.clientWidth - width * scale) / 2,
      top: Math.max(0, (root.clientHeight - height * scale) / 2),
    };
    applyView(isSmooth);
  };
  const zoomAt = (clientX: number, clientY: number, factor: number, isSmooth: boolean) => {
    const root = rootRef.current;
    if (root === null) return;
    const bounds = root.getBoundingClientRect();
    const view = viewRef.current;
    const scale = Math.min(MOST_ZOOM, Math.max(LEAST_ZOOM, view.scale * factor));
    view.left = clientX - bounds.left - ((clientX - bounds.left - view.left) * scale) / view.scale;
    view.top = clientY - bounds.top - ((clientY - bounds.top - view.top) * scale) / view.scale;
    view.scale = scale;
    applyView(isSmooth);
  };
  const zoomFromCenter = (factor: number) => {
    const bounds = rootRef.current?.getBoundingClientRect();
    if (bounds === undefined) return;
    zoomAt(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, factor, true);
  };
  const panBy = (left: number, top: number, isSmooth: boolean) => {
    viewRef.current.left += left;
    viewRef.current.top += top;
    applyView(isSmooth);
  };
  const lookAt = (x: number, y: number) => {
    const root = rootRef.current;
    if (root === null) return;
    const view = viewRef.current;
    view.left = root.clientWidth / 2 - (x - layout.left) * view.scale;
    view.top = root.clientHeight / 2 - (y - layout.top) * view.scale;
    applyView(false);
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
    return { cells: [...cellIndexes], links: [...linkIndexes] };
  }, [focus, layout]);
  const hover = (next: Focus) => {
    if (next?.kind === focus?.kind && next?.index === focus?.index) return;
    setFocus(next);
    onHover(next?.kind === "cell" ? chart.states.at(next.index)?.id : undefined);
  };

  const handleLayout = useEffectEvent(() => {
    const root = rootRef.current;
    if (root === null) return;
    const width = layout.right - layout.left;
    const height = layout.bottom - layout.top;
    const scale = Math.min(
      1,
      Math.max(LEAST_OPENING_ZOOM, Math.min(root.clientWidth / width, root.clientHeight / height)),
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
    applyView(false);
  });
  const handleResize = useEffectEvent(() => applyView(false));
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
        false,
      );
    } else panBy(-event.deltaX, -event.deltaY, false);
  });
  useLayoutEffect(() => {
    handleLayout();
  }, [layout]);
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
      cell !== undefined
        ? { kind: "move", cell, travel: 0, isAdding }
        : event.shiftKey
          ? { kind: "box", startX: event.clientX, startY: event.clientY }
          : { kind: "pan", travel: 0 };
    if (gestureRef.current.kind === "pan")
      surfaceRef.current?.style.setProperty("will-change", "transform");
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    const last = pointers.get(event.pointerId);
    if (last === undefined) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      const other = [...pointers].find((pointer) => pointer[0] !== event.pointerId)?.[1];
      if (other === undefined) return;
      zoomAt(
        (event.clientX + other.x) / 2,
        (event.clientY + other.y) / 2,
        Math.hypot(event.clientX - other.x, event.clientY - other.y) /
          Math.hypot(last.x - other.x, last.y - other.y),
        false,
      );
      return;
    }
    const gesture = gestureRef.current;
    const root = event.currentTarget.getBoundingClientRect();
    if (gesture.kind === "pan") {
      gesture.travel += Math.abs(event.movementX) + Math.abs(event.movementY);
      panBy(event.movementX, event.movementY, false);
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
      if (drift.left !== 0 || drift.top !== 0) panBy(drift.left, drift.top, false);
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
    surfaceRef.current?.style.removeProperty("will-change");
    if (gesture.kind === "box" && marquee) {
      const root = event.currentTarget.getBoundingClientRect();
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
            area.top < cell.top + cell.height &&
            root.width > 0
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
      else panBy(-arrow[0] * PAN_STEP_PX, -arrow[1] * PAN_STEP_PX, true);
    } else if (event.key === "+" || event.key === "=") zoomFromCenter(ZOOM_STEP);
    else if (event.key === "-") zoomFromCenter(1 / ZOOM_STEP);
    else if (event.key === "0") fitView(true);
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
    colors,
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

const statechartContext =
  createPartsContext<ReturnType<typeof useStatechartState>>("Statechart.Root");

interface RootProps {
  search: Search;
  colors: Record<string, string>;
  onHover: (stateId: string | undefined) => void;
  children: ReactNode;
}

const StatechartRoot = (props: RootProps) => {
  const state = useStatechartState(props.search, props.colors, props.onHover);
  return (
    <statechartContext.PartsContext value={state}>
      <div
        ref={state.rootRef}
        role="application"
        aria-label="Statechart"
        tabIndex={0}
        onPointerDown={state.handlePointerDown}
        onPointerMove={state.handlePointerMove}
        onPointerUp={state.handlePointerUp}
        onPointerCancel={state.handlePointerUp}
        onPointerOver={(event) => {
          const cell = state.getTarget(event.target, "cell");
          const link = state.getTarget(event.target, "link");
          state.hover(
            cell !== undefined
              ? { kind: "cell", index: cell }
              : link !== undefined
                ? { kind: "link", index: link }
                : undefined,
          );
        }}
        onPointerLeave={() => state.hover(undefined)}
        onDoubleClick={(event) => {
          if (state.getTarget(event.target, "cell") !== undefined) return;
          if (event.target instanceof Element && event.target.closest("[data-chrome]")) return;
          state.zoomAt(event.clientX, event.clientY, DOUBLE_CLICK_ZOOM, true);
        }}
        onKeyDown={state.handleKeyDown}
        className="relative size-full cursor-grab touch-none overflow-hidden outline-none select-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset active:cursor-grabbing"
      >
        {props.children}
        {state.marquee && (
          <div
            aria-hidden
            style={state.marquee}
            className="pointer-events-none absolute rounded-xs border border-faint bg-faint/10"
          />
        )}
      </div>
    </statechartContext.PartsContext>
  );
};

interface LinkProps {
  link: PlacedLink;
  index: number;
  color: string | undefined;
}

const ChartLink = memo((props: LinkProps) => (
  <g
    data-link={props.index}
    style={{ color: props.color }}
    className={cn(
      "cursor-pointer",
      props.link.isOnBugPath
        ? "fill-destructive stroke-destructive"
        : props.color
          ? "fill-current stroke-current"
          : "fill-input stroke-input",
    )}
  >
    <path d={props.link.line} className="fill-none stroke-transparent stroke-[14]" />
    <path
      d={props.link.line}
      strokeLinecap="round"
      className={cn(
        "fill-none stroke-[1.5]",
        (props.link.isUp || props.link.isSide) && "[stroke-dasharray:5_4]",
      )}
    />
    <path d={props.link.head} className="stroke-none" />
  </g>
));

const ChartLabel = memo((props: LinkProps) => (
  <text
    data-link={props.index}
    x={props.link.labelX}
    y={props.link.labelY + 4}
    textAnchor="middle"
    strokeLinejoin="round"
    style={{ color: props.color }}
    className={cn(
      "cursor-pointer stroke-background stroke-[6px] text-xs [paint-order:stroke]",
      props.link.isOnBugPath ? "fill-destructive" : props.color ? "fill-current" : "fill-faint",
    )}
  >
    {props.link.text}
  </text>
));

interface CellProps {
  cell: PlacedCell;
  index: number;
  text: string | undefined;
  role: ChartRole;
  isPicked: boolean;
}

const ChartCell = memo((props: CellProps) => {
  const Icon = { failing: Bug, start: Play, end: FlagCheckered, plain: undefined }[props.role];
  const isFailing = props.role === "failing";
  return (
    <g
      data-cell={props.index}
      role="button"
      tabIndex={-1}
      aria-label={props.text ?? props.cell.text}
      aria-pressed={props.isPicked}
      transform={`translate(${props.cell.x - props.cell.width / 2},${props.cell.top})`}
      className="cursor-grab outline-none active:cursor-grabbing"
    >
      <title>{props.text}</title>
      {props.role === "start" && (
        <g className="fill-faint stroke-faint">
          <circle cx={props.cell.width / 2} cy={-24} r={4} className="stroke-none" />
          <path d={`M${props.cell.width / 2},-20V-7`} className="fill-none stroke-[1.5]" />
          <path d={`M${props.cell.width / 2 - 4.5},-7h9l-4.5,7z`} className="stroke-none" />
        </g>
      )}
      <rect
        width={props.cell.width}
        height={props.cell.height}
        rx={8}
        className={cn(
          isFailing ? "fill-destructive/15 stroke-destructive" : "fill-card stroke-border",
          props.isPicked && "stroke-foreground stroke-[1.5]",
        )}
      />
      {Icon && (
        <Icon
          aria-hidden
          x={10}
          y={(props.cell.height - ICON_PX) / 2}
          size={ICON_PX}
          className={isFailing ? "text-destructive" : "text-faint"}
        />
      )}
      <text
        x={Icon ? 33 : 12}
        y={props.cell.height / 2 + 4.5}
        className={cn("text-[13.5px]", isFailing ? "fill-destructive" : "fill-foreground")}
      >
        {props.cell.text}
      </text>
    </g>
  );
});

interface BaseProps {
  cells: PlacedCell[];
  links: PlacedLink[];
  linkBoxes: Box[];
  shownArea: Box | undefined;
  states: SearchState[];
  roles: ChartRole[];
  picked: ReadonlySet<number>;
}

const ChartBase = memo((props: BaseProps) => (
  <>
    {props.links.map((link, index) =>
      isTouching(props.linkBoxes[index], props.shownArea) ? (
        <ChartLink
          key={`${link.fromIndex} ${link.toIndex}`}
          link={link}
          index={index}
          color={undefined}
        />
      ) : null,
    )}
    {props.links.map((link, index) =>
      isTouching(props.linkBoxes[index], props.shownArea) ? (
        <ChartLabel
          key={`${link.fromIndex} ${link.toIndex}`}
          link={link}
          index={index}
          color={undefined}
        />
      ) : null,
    )}
    {props.cells.map((cell, index) => {
      const box = getCardBox(cell);
      return isTouching({ ...box, top: box.top - START_MARK_PX }, props.shownArea) ? (
        <ChartCell
          key={cell.id}
          cell={cell}
          index={index}
          text={props.states.at(index)?.text}
          role={props.roles[index]}
          isPicked={props.picked.has(index)}
        />
      ) : null;
    })}
  </>
));

const StatechartCanvas = () => {
  const state = statechartContext.useParts();
  const layout = state.layout;
  const width = layout.right - layout.left;
  const height = layout.bottom - layout.top;
  const viewBox = `${layout.left} ${layout.top} ${width} ${height}`;
  const isFocused = state.lit.cells.length > 0;
  const getColor = (index: number) => state.colors[getStepName(state.links[index].text)];
  return (
    <div ref={state.surfaceRef} className="absolute top-0 left-0 origin-top-left">
      <div ref={state.zoomRef} className="relative origin-top-left">
        <svg
          width={width}
          height={height}
          viewBox={viewBox}
          className={cn(
            "block overflow-visible font-sans transition-opacity duration-150 ease-out",
            isFocused && "opacity-25",
          )}
        >
          <ChartBase
            cells={state.cells}
            links={state.links}
            linkBoxes={state.linkBoxes}
            shownArea={state.shownArea}
            states={state.states}
            roles={state.roles}
            picked={state.picked}
          />
        </svg>
        {isFocused && (
          <svg
            aria-hidden
            width={width}
            height={height}
            viewBox={viewBox}
            className="pointer-events-none absolute top-0 left-0 overflow-visible font-sans"
          >
            {state.lit.links.map((index) => (
              <ChartLink
                key={index}
                link={state.links[index]}
                index={index}
                color={getColor(index)}
              />
            ))}
            {state.lit.links.map((index) => (
              <ChartLabel
                key={index}
                link={state.links[index]}
                index={index}
                color={getColor(index)}
              />
            ))}
            {state.lit.cells.map((index) => (
              <ChartCell
                key={index}
                cell={state.cells[index]}
                index={index}
                text={state.states.at(index)?.text}
                role={state.roles[index]}
                isPicked={state.picked.has(index)}
              />
            ))}
          </svg>
        )}
      </div>
    </div>
  );
};

const StatechartControls = () => {
  const state = statechartContext.useParts();
  return (
    <div data-chrome className="absolute bottom-3 left-3 flex cursor-auto flex-col gap-1">
      <Button size="icon" aria-label="Zoom in" onClick={() => state.zoomFromCenter(ZOOM_STEP)}>
        <Plus />
      </Button>
      <Button size="icon" aria-label="Zoom out" onClick={() => state.zoomFromCenter(1 / ZOOM_STEP)}>
        <Minus />
      </Button>
      <Button size="icon" aria-label="Fit to view" onClick={() => state.fitView(true)}>
        <CornersOut />
      </Button>
    </div>
  );
};

const StatechartMinimap = () => {
  const state = statechartContext.useParts();
  const layout = state.layout;
  const lookAtPointer = (event: PointerEvent<SVGSVGElement>) => {
    if (event.buttons !== 1) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const width = layout.right - layout.left;
    const height = layout.bottom - layout.top;
    const scale = Math.min(bounds.width / width, bounds.height / height);
    state.lookAt(
      layout.left + width / 2 + (event.clientX - bounds.left - bounds.width / 2) / scale,
      layout.top + height / 2 + (event.clientY - bounds.top - bounds.height / 2) / scale,
    );
  };
  return (
    <svg
      data-chrome
      aria-hidden
      width={MINIMAP_WIDTH_PX}
      height={MINIMAP_HEIGHT_PX}
      viewBox={`${layout.left} ${layout.top} ${layout.right - layout.left} ${layout.bottom - layout.top}`}
      onPointerDown={lookAtPointer}
      onPointerMove={lookAtPointer}
      className="absolute right-3 bottom-3 cursor-pointer overflow-hidden rounded-lg border bg-card max-sm:hidden"
    >
      {state.cells.map((cell, index) => (
        <rect
          key={cell.id}
          x={cell.x - cell.width / 2}
          y={cell.top}
          width={cell.width}
          height={cell.height}
          rx={6}
          className={state.states.at(index)?.isFailing ? "fill-destructive" : "fill-input"}
        />
      ))}
      <rect
        ref={state.windowRef}
        vectorEffect="non-scaling-stroke"
        className="fill-foreground/5 stroke-faint"
      />
    </svg>
  );
};

const SKELETON_WIDTHS = [132, 156, 116];

const StatechartSkeleton = () => (
  <div role="status" className="relative grid size-full place-items-center">
    <span className="sr-only">Checking…</span>
    <svg
      aria-hidden
      width={156}
      height={276}
      className="animate-pulse overflow-visible transition-opacity delay-150 duration-150 ease-out motion-reduce:animate-none starting:opacity-0"
    >
      <g className="fill-input stroke-input">
        <circle cx={78} cy={0} r={4} className="stroke-none" />
        <path d="M78,4V17" className="fill-none stroke-[1.5]" />
        <path d="M73.5,17h9l-4.5,7z" className="stroke-none" />
      </g>
      {SKELETON_WIDTHS.map((width, index) => (
        <g key={index} transform={`translate(0,${24 + index * 108})`}>
          {index > 0 && (
            <g className="fill-input stroke-input">
              <path d="M78,-72V-7" strokeLinecap="round" className="fill-none stroke-[1.5]" />
              <path d="M73.5,-7h9l-4.5,7z" className="stroke-none" />
              <rect x={50} y={-48} width={56} height={16} className="fill-background stroke-none" />
              <rect
                x={56}
                y={-44}
                width={44}
                height={8}
                rx={2}
                className="fill-border stroke-none"
              />
            </g>
          )}
          <rect
            x={78 - width / 2}
            width={width}
            height={36}
            rx={8}
            className="fill-card stroke-border"
          />
          <rect
            x={90 - width / 2}
            y={14}
            width={width * 0.6}
            height={8}
            rx={2}
            className="fill-border"
          />
        </g>
      ))}
    </svg>
  </div>
);

export const Statechart = {
  Skeleton: StatechartSkeleton,
  Root: StatechartRoot,
  Canvas: StatechartCanvas,
  Controls: StatechartControls,
  Minimap: StatechartMinimap,
};
