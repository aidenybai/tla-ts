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
  const statesById = useMemo(
    () => new Map(props.search.listedStates.map((state) => [state.id, state])),
    [props.search],
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const start = chart.nodes.at(0);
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
          className="absolute inset-0 fill-none stroke-[1.5]"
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
        {chart.nodes.map((placed) => {
          const state = statesById.get(placed.id);
          return state === undefined ? null : (
            <button
              key={placed.id}
              type="button"
              data-state-id={state.id}
              title={state.text}
              onClick={() => props.onSelect(state)}
              style={{ left: placed.left, top: placed.top, width: placed.width }}
              className={cn(
                "absolute cursor-pointer rounded-xl bg-muted p-1 text-left text-[13px]/5 ring-1 ring-border outline-none transition-opacity duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring",
                pathIds.size > 0 && !pathIds.has(state.id) && "opacity-50",
              )}
            >
              <span
                className={cn(
                  "block truncate rounded-lg px-3 py-2 ring-1 ring-border",
                  state.isFailing
                    ? "bg-destructive/15 text-destructive"
                    : "bg-card text-foreground",
                )}
              >
                {state.change}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
