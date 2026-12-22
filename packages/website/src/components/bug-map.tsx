import { IconFullscreen, IconMinus, IconPlus, IconX } from "@pierre/icons";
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
import { Spinner } from "@/components/ui/spinner";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { useInView } from "@/hooks/use-in-view";
import { useMediaQuery } from "@/hooks/use-media-query";
import { TitleText } from "@/components/ui/title-text";
import { ToolbarButton, ToolbarRoot } from "@/components/ui/toolbar";
import { ZOOM_STEP } from "@/lib/utils";
import { createBugScene, drawBugMap, type BugMarker, type Rotation } from "@/lib/bug-map";
import type { BugPreview } from "@/lib/site-data";

interface BugMapProps {
  matches?: BugPreview[];
  isRotating: boolean;
  setIsRotating: (isRotating: boolean) => void;
}

interface Drag extends Rotation {
  left: number;
  top: number;
  didMove: boolean;
}

interface BugMapStatusProps {
  count: number;
  selected: BugPreview | undefined;
  hovered: BugPreview | undefined;
  onClear: () => void;
}

const BugMapStatus = (props: BugMapStatusProps) => {
  if (props.selected)
    return (
      <figcaption className="pointer-events-auto flex min-w-0 items-start gap-2 rounded-xl border bg-card/80 py-2.5 pr-2 pl-3 wrap-anywhere backdrop-blur-md">
        <span className="relative flex min-w-0 flex-1 flex-col gap-1">
          <BugName bug={props.selected} />
          <span className="line-clamp-2">
            <TitleText text={props.selected.title} />
          </span>
        </span>
        <button
          type="button"
          aria-label="Clear selection"
          onClick={props.onClear}
          className="flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-faint hover:text-foreground pointer-coarse:size-11"
        >
          <IconX className="size-3.5" />
        </button>
      </figcaption>
    );
  if (props.hovered)
    return (
      <span className="flex h-10 min-w-0 items-center gap-2 text-xs text-foreground">
        <ProjectLogo bug={props.hovered} className="size-3.5" />
        <span className="shrink-0 font-medium">{props.hovered.project}</span>
        <span className="min-w-0 truncate text-prose">
          <TitleText text={props.hovered.title} />
        </span>
      </span>
    );
  return (
    <span className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-faint tabular-nums max-sm:justify-center">
      <span className="flex items-center gap-2">
        <span aria-hidden className="size-2 bg-foreground" />
        {props.count.toLocaleString("en-US")} {props.count === 1 ? "bug" : "bugs"}
      </span>
      <span className="flex items-center gap-2">
        <span aria-hidden className="w-4 border-t border-faint" />
        Similar descriptions
      </span>
    </span>
  );
};

export const BugMap = (props: BugMapProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const glowRef = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<BugPreview, HTMLButtonElement>());
  const drag = useRef<Drag | null>(null);
  const rotation = useRef<Rotation>({ yaw: 0, pitch: 0 });
  const visible = useRef<BugMarker[]>([]);
  const [hovered, setHovered] = useState<BugPreview>();
  const [selected, setSelected] = useState<BugPreview>();
  const [zoom, setZoom] = useState(1);
  const isHydrated = useIsHydrated();
  const isInView = useInView(canvasRef, { amount: 0.25 });
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const plot = useMemo(() => createBugScene(props.matches), [props.matches]);
  const projects = useMemo(
    () =>
      [
        ...Map.groupBy(
          plot.shown.map((point) => point.bug).filter((bug) => bug.logo),
          (bug) => bug.project,
        ).values(),
      ]
        .map((group) => group[0])
        .sort((first, second) => second.stars - first.stars),
    [plot],
  );
  const markers = selected ? [selected] : projects;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const glow = glowRef.current;
    if (!canvas || !glow) return;
    visible.current = drawBugMap({
      canvas,
      glow,
      rotation: rotation.current,
      zoom,
      plot,
      hovered,
      selected,
      labels: labels.current,
    });
  }, [plot, hovered, selected, zoom]);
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
    if (!props.isRotating || !isInView || isReduced || hovered) return;
    let previous = performance.now();
    let frame = requestAnimationFrame(function rotate(now) {
      rotation.current.yaw += (now - previous) * 0.00022;
      previous = now;
      redraw();
      frame = requestAnimationFrame(rotate);
    });
    return () => cancelAnimationFrame(frame);
  }, [props.isRotating, isInView, isReduced, hovered]);

  const reset = () => {
    props.setIsRotating(false);
    rotation.current = { yaw: 0, pitch: 0 };
    setZoom(1);
    setSelected(undefined);
    setHovered(undefined);
    draw();
  };

  const pick = (event: PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    let distance = event.pointerType === "touch" ? 20 : 9;
    let closest: BugPreview | undefined;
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

  const select = (bug: BugPreview | undefined) => {
    props.setIsRotating(false);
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
    <>
      <div className="relative isolate min-h-0 flex-1">
        {!isHydrated && (
          <div className="absolute inset-0 grid place-items-center text-faint starting:opacity-0 transition-opacity delay-400">
            <Spinner className="size-5" />
          </div>
        )}
        <canvas
          ref={glowRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 size-full opacity-30 blur-2xl dark:opacity-100 dark:brightness-150"
        />
        <canvas
          aria-label="3D map of bugs. Use the arrow keys to rotate."
          tabIndex={0}
          ref={canvasRef}
          className="relative block size-full cursor-grab touch-pan-y outline-none focus:touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-faint active:cursor-grabbing"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            props.setIsRotating(false);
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
          onTouchEnd={(event) => event.preventDefault()}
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
            props.setIsRotating(false);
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
            aria-label={`${bug.project}. ${bug.title.replaceAll("`", "")}`}
            onFocus={() => props.setIsRotating(false)}
            onClick={() => select(bug)}
            onPointerEnter={(event) => {
              if (!selected && event.pointerType === "mouse") setHovered(bug);
            }}
            onPointerLeave={() => setHovered(undefined)}
            className="absolute top-0 left-0 flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center outline-none select-none focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-faint"
          >
            <span
              className={cn(
                "flex max-w-[128px] items-center gap-1.5 rounded-md border bg-card/90 px-[8px] py-[4px] font-mono text-xs whitespace-nowrap text-foreground hover:border-faint in-focus-visible:border-foreground",
                selected && "max-w-[176px]",
                (selected === bug || hovered === bug) &&
                  "border-destructive bg-[color-mix(in_oklab,var(--destructive)_10%,var(--card))] text-[color-mix(in_oklab,var(--destructive)_80%,var(--foreground))]",
              )}
            >
              <ProjectLogo bug={bug} className="size-[14px]" />
              <span className="truncate">{bug.project}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-4 max-sm:flex-col max-sm:items-center max-sm:gap-2">
        <BugMapStatus
          count={plot.shown.length}
          selected={selected}
          hovered={hovered}
          onClear={() => select(undefined)}
        />
        <ToolbarRoot
          label="Map controls"
          orientation="horizontal"
          className="pointer-events-auto shrink-0"
        >
          {!isReduced && (
            <ToolbarButton
              className="motion-reduce:hidden"
              label={props.isRotating ? "Pause rotation" : "Start rotation"}
              onClick={() => props.setIsRotating(!props.isRotating)}
            >
              <PlayPauseIcon isPaused={!props.isRotating} />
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
    </>
  );
};
