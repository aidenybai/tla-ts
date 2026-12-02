import { useLayoutEffect, useMemo, useRef } from "react";
import { cn } from "cn";
import type { Search, SearchState } from "@/lib/search";
import { getStatechart } from "@/lib/statechart";

interface StatechartProps {
  search: Search;
  path: SearchState[];
  onHover: (stateId: string | undefined) => void;
  onSelect: (state: SearchState) => void;
  className?: string;
}

export const Statechart = (props: StatechartProps) => {
  const chart = useMemo(() => getStatechart(props.search), [props.search]);
  const scrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const start = chart.states.at(0);
    if (scroller === null || start === undefined) return;
    scroller.scrollTop = start.top - scroller.clientHeight / 2;
  }, [chart]);
  const pathIds = new Set(props.path.map((state) => state.id));
  const pathSteps = new Set(props.path.map((state) => `${state.parentId} ${state.id}`));
  const getStateId = (target: EventTarget) =>
    target instanceof Element
      ? target.closest<HTMLElement>("[data-state-id]")?.dataset.stateId
      : undefined;
  return (
    <div ref={scrollRef} className={cn("overflow-auto overscroll-none", props.className)}>
      <div
        onPointerOver={(event) => {
          const stateId = getStateId(event.target);
          if (stateId !== undefined) props.onHover(stateId);
        }}
        onPointerLeave={() => props.onHover(undefined)}
        onFocus={(event) => props.onHover(getStateId(event.target))}
        onBlur={() => props.onHover(undefined)}
        style={{ width: chart.width, height: chart.height }}
        className="relative mx-auto font-mono text-xs"
      >
        <svg
          aria-hidden
          width={chart.width}
          height={chart.height}
          className="absolute inset-0 fill-none"
        >
          {chart.edges.map((edge) => {
            const isOnPath = pathSteps.has(`${edge.fromId} ${edge.toId}`);
            return (
              <g
                key={`${edge.fromId} ${edge.toId}`}
                className={cn(
                  "transition-opacity duration-150 ease-out",
                  isOnPath ? "fill-faint stroke-faint" : "fill-input stroke-input",
                  pathIds.size > 0 && !isOnPath && "opacity-50",
                )}
              >
                <path d={edge.line} className="fill-none" />
                <path d={edge.arrow} className="stroke-none" />
              </g>
            );
          })}
        </svg>
        {chart.edges.map((edge) => (
          <span
            key={`${edge.fromId} ${edge.toId}`}
            style={{ left: edge.labelLeft, top: edge.labelTop, width: edge.labelWidth }}
            className={cn(
              "absolute h-4 bg-background text-center text-[11px]/4 whitespace-nowrap transition-colors duration-150 ease-out",
              pathIds.size > 0 && !pathSteps.has(`${edge.fromId} ${edge.toId}`)
                ? "text-faint/50"
                : "text-faint",
            )}
          >
            {edge.label}
          </span>
        ))}
        {chart.states.map((placed) => (
          <button
            key={placed.state.id}
            type="button"
            data-state-id={placed.state.id}
            title={placed.state.text}
            onClick={() => props.onSelect(placed.state)}
            style={{ left: placed.left, top: placed.top, width: placed.width }}
            className={cn(
              "absolute cursor-pointer truncate rounded-md border px-2 py-0.5 text-left outline-none transition-opacity duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring",
              placed.state.isFailing
                ? "border-transparent bg-destructive/15 text-destructive"
                : "bg-card text-foreground",
              pathIds.size > 0 && !pathIds.has(placed.state.id) && "opacity-50",
            )}
          >
            {placed.state.change}
          </button>
        ))}
      </div>
    </div>
  );
};
