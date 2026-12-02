import { Bug, CornersOut, FlagCheckered, Minus, Play, Plus } from "@phosphor-icons/react";
import { memo, type PointerEvent, type ReactNode } from "react";
import { cn } from "cn";
import type { Box, PlacedCell, PlacedLink } from "../../../../skills/statechart/layout";
import { Button } from "@/components/ui/button";
import {
  DOUBLE_CLICK_ZOOM,
  getCardBox,
  getStepName,
  isTouching,
  START_MARK_PX,
  useStatechartState,
  type ChartCard,
  ZOOM_STEP,
} from "@/hooks/use-statechart-state";
import type { ChartRole } from "@/lib/search-chart";
import type { Search, SearchState } from "@/lib/search";
import { createPartsContext } from "@/lib/utils";

const MINIMAP_WIDTH_PX = 160;
const MINIMAP_HEIGHT_PX = 100;
const ICON_PX = 14;

const statechartContext =
  createPartsContext<ReturnType<typeof useStatechartState>>("Statechart.Root");

interface RootProps {
  search: Search;
  colors: Record<string, string>;
  onHover: (stateId: string | undefined) => void;
  /** Draws each state as a card of this size instead of its text. */
  card?: ChartCard;
  /** Zooms out until the whole path to the failing state shows, and dims the rest. */
  isBugFramed?: boolean;
  children: ReactNode;
}

const StatechartRoot = (props: RootProps) => {
  const state = useStatechartState(
    props.search,
    props.colors,
    props.onHover,
    props.card,
    props.isBugFramed ?? false,
  );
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
  found: SearchState | undefined;
  role: ChartRole;
  isPicked: boolean;
  isPoured: boolean;
  renderCard: ChartCard["render"] | undefined;
}

const ChartCell = memo((props: CellProps) => {
  const Icon = { failing: Bug, start: Play, end: FlagCheckered, plain: undefined }[props.role];
  const isFailing = props.role === "failing";
  return (
    <g
      data-cell={props.index}
      role="button"
      tabIndex={-1}
      aria-label={props.found?.text ?? props.cell.text}
      aria-pressed={props.isPicked}
      transform={`translate(${props.cell.x - props.cell.width / 2},${props.cell.top})`}
      className="cursor-grab outline-none active:cursor-grabbing"
    >
      <g
        className={cn(
          props.isPoured && "origin-top [transform-box:fill-box] motion-safe:animate-pour-in",
        )}
      >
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
        {props.renderCard && props.found ? (
          props.renderCard(props.found)
        ) : (
          <>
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
          </>
        )}
      </g>
    </g>
  );
});

interface BaseProps {
  cells: PlacedCell[];
  links: PlacedLink[];
  linkBoxes: Box[];
  shownArea: Box | undefined;
  shownCount: number;
  states: SearchState[];
  roles: ChartRole[];
  picked: ReadonlySet<number>;
  renderCard: ChartCard["render"] | undefined;
}

const ChartBase = memo((props: BaseProps) => (
  <>
    {props.links.map((link, index) =>
      Math.max(link.fromIndex, link.toIndex) < props.shownCount &&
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
      Math.max(link.fromIndex, link.toIndex) < props.shownCount &&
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
      if (index >= props.shownCount) return null;
      const box = getCardBox(cell);
      return isTouching({ ...box, top: box.top - START_MARK_PX }, props.shownArea) ? (
        <ChartCell
          key={cell.id}
          cell={cell}
          index={index}
          found={props.states.at(index)}
          renderCard={props.renderCard}
          role={props.roles[index]}
          isPicked={props.picked.has(index)}
          isPoured={Number.isFinite(props.shownCount)}
        />
      ) : null;
    })}
  </>
));

interface CanvasProps {
  /** Draws only the first states, in the order the search found them. */
  shownCount?: number;
}

const StatechartCanvas = (props: CanvasProps) => {
  const state = statechartContext.useParts();
  const layout = state.layout;
  const width = layout.right - layout.left;
  const height = layout.bottom - layout.top;
  const viewBox = `${layout.left} ${layout.top} ${width} ${height}`;
  const isFocused = state.lit.cells.length > 0;
  const getColor = (index: number) => state.colors[getStepName(state.links[index].text)];
  return (
    <div
      ref={state.surfaceRef}
      className="absolute top-0 left-0 origin-top-left will-change-transform"
    >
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
            shownCount={props.shownCount ?? Infinity}
            states={state.states}
            roles={state.roles}
            picked={state.picked}
            renderCard={state.renderCard}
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
                found={state.states.at(index)}
                renderCard={state.renderCard}
                role={state.roles[index]}
                isPicked={state.picked.has(index)}
                isPoured={false}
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
      <Button size="icon" aria-label="Fit to view" onClick={() => state.fitView(true, 0)}>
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
