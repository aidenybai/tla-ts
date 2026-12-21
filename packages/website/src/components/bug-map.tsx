import { IconBug, IconFullscreen, IconMinus, IconPlus, IconX } from "@pierre/icons";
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

interface BugMapHeaderProps {
  count: number;
  isSelected: boolean;
  hovered: BugPreview | undefined;
  onClear: () => void;
}

const BugMapHeader = (props: BugMapHeaderProps) => (
  <div className="flex h-11 shrink-0 items-center gap-3 px-[16px] text-xs text-faint">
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
        <div className="flex items-center gap-1.5 tabular-nums @max-[8rem]:[&_svg]:hidden">
          <IconBug className="size-3.5" />
          {props.count.toLocaleString("en-US")} {props.count === 1 ? "bug" : "bugs"}
        </div>
        <span className="ml-auto w-[5.5em] @max-[16rem]:hidden -rotate-3 text-start font-hand text-xl whitespace-nowrap text-muted-foreground">
          Drag to rotate
        </span>
      </>
    )}
  </div>
);

export const BugMap = (props: BugMapProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<BugPreview, HTMLButtonElement>());
  const drag = useRef<Drag | null>(null);
  const rotation = useRef<Rotation>({ yaw: 0, pitch: 0 });
  const visible = useRef<BugMarker[]>([]);
  const [hovered, setHovered] = useState<BugPreview>();
  const [selected, setSelected] = useState<BugPreview>();
  const [zoom, setZoom] = useState(1);
  const isHydrated = useIsHydrated();
  const isInView = useInView(canvasRef, { amount: 0.25 });
  const isNarrow = useMediaQuery("(max-width: 639px)");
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
    if (!canvas) return;
    visible.current = drawBugMap({
      canvas,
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
      <BugMapHeader
        count={plot.shown.length}
        isSelected={selected !== undefined}
        hovered={hovered}
        onClear={() => select(undefined)}
      />
      <div className="relative min-h-0 flex-1 pb-[12px] max-sm:pb-[64px]">
        <div className="relative isolate h-full sm:ml-[56px]">
          {!isHydrated && (
            <div className="absolute inset-0 grid place-items-center text-faint starting:opacity-0 transition-opacity delay-400">
              <Spinner className="size-5" />
            </div>
          )}
          <canvas
            aria-label="3D map of bugs. Use the arrow keys to rotate."
            tabIndex={0}
            ref={canvasRef}
            className="block size-full touch-pan-y focus:touch-none cursor-grab outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-faint active:cursor-grabbing"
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
                  "flex max-w-[128px] items-center gap-1.5 rounded-md border bg-card px-[8px] py-[4px] font-mono text-xs whitespace-nowrap text-foreground hover:border-faint in-focus-visible:border-foreground",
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
        <ToolbarRoot
          label="Map controls"
          orientation={isNarrow ? "horizontal" : "vertical"}
          className="pointer-events-none absolute bottom-[12px] left-1/2 -translate-x-1/2 gap-[2px] p-[4px] sm:left-[12px] sm:translate-x-0 max-sm:data-[orientation=vertical]:flex-row [&_button]:pointer-events-auto [&_button]:size-[32px] pointer-coarse:[&_button]:size-[44px] [&_svg]:size-[16px]"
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
      {selected && (
        <figcaption className="relative flex shrink-0 flex-col gap-1 border-t px-[16px] py-[12px] wrap-anywhere hover:bg-muted/50">
          <BugName bug={selected} />
          <span className="line-clamp-2">
            <TitleText text={selected.title} />
          </span>
        </figcaption>
      )}
    </>
  );
};
