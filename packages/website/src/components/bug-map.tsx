import {
  IconArrowUpRight,
  IconBug,
  IconFullscreen,
  IconMinus,
  IconPlus,
  IconX,
} from "@pierre/icons";
import {
  type PointerEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "cn";
import { BugName, ProjectLogo } from "@/components/found-bugs";
import { PlayPauseIcon } from "@/components/play-pause-icon";
import { useInView } from "@/hooks/use-in-view";
import { useMediaQuery } from "@/hooks/use-media-query";
import { TitleText } from "@/components/ui/title-text";
import { ToolbarButton, ToolbarRoot } from "@/components/ui/toolbar";
import { ZOOM_STEP } from "@/hooks/use-statechart-state";
import { drawBugMap, getClosestBug, type BugMarker, type Rotation } from "@/lib/bug-map";
import type { BugListing } from "@/lib/site-data";

interface BugMapProps {
  matches: BugListing[];
}

interface Drag extends Rotation {
  left: number;
  top: number;
  didMove: boolean;
}

interface PreviewProps {
  bug: BugListing;
  label: string;
}

const BugPreview = (props: PreviewProps) => (
  <div className="relative flex min-w-0 flex-1 flex-col gap-1.5 px-4 py-3 hover:bg-muted/50">
    <div className="flex items-center gap-2">
      <BugName bug={props.bug} />
      <span className="shrink-0 text-xs text-faint">{props.label}</span>
      <IconArrowUpRight className="ml-auto size-3.5 shrink-0 text-faint" />
    </div>
    <span className="text-sm wrap-anywhere">
      <TitleText text={props.bug.title} />
    </span>
  </div>
);

interface BugMapHeaderProps {
  count: number;
  isSelected: boolean;
  hovered: BugListing | undefined;
  onClear: () => void;
}

const BugMapHeader = (props: BugMapHeaderProps) => (
  <div className="flex h-11 items-center gap-3 px-4 text-xs text-faint">
    {props.isSelected ? (
      <button
        type="button"
        onClick={props.onClear}
        className="flex cursor-pointer items-center gap-1.5 text-foreground pointer-coarse:min-h-11"
      >
        <IconX className="size-3.5" /> Clear selection
      </button>
    ) : props.hovered ? (
      <span className="flex min-w-0 items-center gap-2 text-foreground">
        <ProjectLogo bug={props.hovered} className="size-3.5" />
        <span className="truncate font-medium">{props.hovered.project}</span>
        <span className="min-w-0 flex-1 truncate text-prose">
          <TitleText text={props.hovered.title} />
        </span>
      </span>
    ) : (
      <>
        <div className="flex shrink-0 items-center gap-1.5 tabular-nums">
          <IconBug className="size-3.5" />
          {props.count.toLocaleString("en-US")} {props.count === 1 ? "bug" : "bugs"}
        </div>
        <span className="max-sm:hidden">
          {props.count === 1
            ? "Select the point to preview the report."
            : "Select a point to compare bugs with similar wording."}
        </span>
        <span className="ml-auto -rotate-3 font-hand text-xl text-muted-foreground">
          Drag to rotate
        </span>
      </>
    )}
  </div>
);

export const BugMap = (props: BugMapProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<BugListing, HTMLButtonElement>());
  const drag = useRef<Drag | null>(null);
  const rotation = useRef<Rotation>({ yaw: 0, pitch: 0 });
  const visible = useRef<BugMarker[]>([]);
  const [hovered, setHovered] = useState<BugListing>();
  const [selected, setSelected] = useState<BugListing>();
  const [zoom, setZoom] = useState(1);
  const [isRotating, setIsRotating] = useState(false);
  const isInView = useInView(canvasRef, { amount: 0.25 });
  const isNarrow = useMediaQuery("(max-width: 639px)");
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const matches = useMemo(() => new Set(props.matches), [props.matches]);
  const nearest = selected && getClosestBug(selected);
  const related = nearest && matches.has(nearest) ? nearest : undefined;
  const projects = useMemo(
    () =>
      [
        ...Map.groupBy(
          props.matches.filter((bug) => bug.logo),
          (bug) => bug.project,
        ).values(),
      ]
        .map((group) => group[0])
        .sort((first, second) => second.stars - first.stars),
    [props.matches],
  );
  const markers = selected ? (related ? [selected, related] : [selected]) : projects;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    visible.current = drawBugMap({
      canvas,
      rotation: rotation.current,
      zoom,
      matches,
      hovered,
      selected,
      labels: labels.current,
    });
  }, [matches, hovered, selected, zoom]);
  const redraw = useEffectEvent(draw);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    const theme = new MutationObserver(redraw);
    theme.observe(document.documentElement, { attributeFilter: ["class"] });
    return () => {
      observer.disconnect();
      theme.disconnect();
    };
  }, []);
  useLayoutEffect(draw, [draw]);

  useEffect(() => {
    if (!isRotating || !isInView || isReduced || hovered) return;
    let previous = performance.now();
    let frame = requestAnimationFrame(function rotate(now) {
      rotation.current.yaw += (now - previous) * 0.00022;
      previous = now;
      redraw();
      frame = requestAnimationFrame(rotate);
    });
    return () => cancelAnimationFrame(frame);
  }, [isRotating, isInView, isReduced, hovered]);

  const reset = () => {
    setIsRotating(false);
    rotation.current = { yaw: 0, pitch: 0 };
    setZoom(1);
    setSelected(undefined);
    setHovered(undefined);
    draw();
  };

  const pick = (event: PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    let distance = event.pointerType === "touch" ? 20 : 9;
    let closest: BugListing | undefined;
    for (const point of visible.current) {
      const gap = Math.hypot(
        event.clientX - bounds.left - point.left,
        event.clientY - bounds.top - point.top,
      );
      if (gap > distance) continue;
      closest = point.bug;
      distance = gap;
    }
    return closest;
  };

  const select = (bug: BugListing | undefined) => {
    setIsRotating(false);
    setHovered(undefined);
    setSelected(bug === selected ? undefined : bug);
  };

  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!event.isPrimary) return;
    const start = drag.current;
    if (!start) {
      if (!selected && event.pointerType === "mouse") setHovered(pick(event));
      return;
    }
    const across = event.clientX - start.left;
    const down = event.clientY - start.top;
    if (!start.didMove && Math.hypot(across, down) < 4) return;
    if (!start.didMove) setHovered(undefined);
    start.didMove = true;
    rotation.current.yaw = start.yaw + across / 180;
    rotation.current.pitch = start.pitch - down / 180;
    draw();
  };

  return (
    <figure className="relative overflow-hidden rounded-[18px] bg-card font-sans text-sm shadow-raised">
      <BugMapHeader
        count={props.matches.length}
        isSelected={selected !== undefined}
        hovered={hovered}
        onClear={() => select(undefined)}
      />
      <div className="relative pb-3 max-sm:pb-16">
        <div className="relative isolate sm:ml-14">
          <canvas
            aria-label="3D map of bugs. Use the arrow keys to rotate. The list below contains the same bugs."
            tabIndex={0}
            ref={canvasRef}
            className="block h-64 w-full touch-pan-y focus:touch-none sm:h-88 cursor-grab outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-faint active:cursor-grabbing"
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              setIsRotating(false);
              event.currentTarget.setPointerCapture(event.pointerId);
              drag.current = {
                left: event.clientX,
                top: event.clientY,
                yaw: rotation.current.yaw,
                pitch: rotation.current.pitch,
                didMove: false,
              };
            }}
            onPointerMove={move}
            onPointerUp={(event) => {
              if (event.isPrimary && drag.current && !drag.current.didMove) select(pick(event));
            }}
            onLostPointerCapture={() => {
              drag.current = null;
            }}
            onPointerLeave={() => setHovered(undefined)}
            onKeyDown={(event) => {
              if (event.key === "Escape") return reset();
              const across = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
              const down = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
              if (!across && !down) return;
              event.preventDefault();
              setIsRotating(false);
              setHovered(undefined);
              rotation.current.yaw += across / 8;
              rotation.current.pitch -= down / 8;
              draw();
            }}
          />
          {markers.map((bug) => (
            <button
              key={bug.slug}
              type="button"
              hidden
              ref={(button) => {
                if (button) labels.current.set(bug, button);
                else labels.current.delete(bug);
              }}
              aria-pressed={selected === bug}
              onClick={() => select(bug)}
              onPointerEnter={(event) => {
                if (!selected && event.pointerType === "mouse") setHovered(bug);
              }}
              onPointerLeave={() => setHovered(undefined)}
              className="absolute top-0 left-0 flex min-h-11 cursor-pointer items-center justify-center outline-none select-none focus-visible:z-10"
            >
              <span
                className={cn(
                  "flex max-w-32 items-center gap-1.5 rounded-md border bg-card px-2 py-1 font-mono text-xs whitespace-nowrap text-foreground hover:border-faint in-focus-visible:border-foreground",
                  selected && "max-w-44",
                  (selected === bug || hovered === bug) &&
                    "border-destructive bg-[color-mix(in_oklab,var(--destructive)_10%,var(--card))] text-destructive",
                )}
              >
                <ProjectLogo bug={bug} className="size-3.5" />
                <span className="truncate">{bug.project}</span>
              </span>
            </button>
          ))}
        </div>
        <ToolbarRoot
          label="Map controls"
          orientation={isNarrow ? "horizontal" : "vertical"}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 sm:left-3 sm:translate-x-0"
        >
          {!isReduced && (
            <ToolbarButton
              label={isRotating ? "Pause rotation" : "Start rotation"}
              onClick={() => setIsRotating(!isRotating)}
            >
              <PlayPauseIcon isPaused={!isRotating} />
            </ToolbarButton>
          )}
          <ToolbarButton
            label="Zoom in"
            isDisabled={zoom >= 4}
            onClick={() => setZoom(zoom * ZOOM_STEP)}
          >
            <IconPlus />
          </ToolbarButton>
          <ToolbarButton
            label="Zoom out"
            isDisabled={zoom <= 0.5}
            onClick={() => setZoom(zoom / ZOOM_STEP)}
          >
            <IconMinus />
          </ToolbarButton>
          <ToolbarButton label="Reset view" onClick={reset}>
            <IconFullscreen />
          </ToolbarButton>
        </ToolbarRoot>
      </div>
      {selected && (
        <figcaption className="flex flex-col divide-y border-t sm:flex-row sm:divide-x sm:divide-y-0">
          <BugPreview bug={selected} label="Selected" />
          {related && <BugPreview bug={related} label="Closest match" />}
        </figcaption>
      )}
    </figure>
  );
};
