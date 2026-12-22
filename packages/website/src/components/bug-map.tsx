import { IconFullscreen, IconMinus, IconPlus } from "@pierre/icons";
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
import { ProjectLogo } from "@/components/found-bugs";
import { PlayPauseIcon } from "@/components/play-pause-icon";
import { Spinner } from "@/components/ui/spinner";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { useInView } from "@/hooks/use-in-view";
import { useMediaQuery } from "@/hooks/use-media-query";
import { TitleText } from "@/components/ui/title-text";
import { ToolbarButton, ToolbarRoot } from "@/components/ui/toolbar";
import { ZOOM_STEP } from "@/lib/utils";
import {
  createBugScene,
  drawBugMap,
  getFeaturedBugs,
  type BugMarker,
  type Rotation,
} from "@/lib/bug-map";
import type { BugPreview } from "@/lib/site-data";
import { BUGS_ROUTE } from "@/router";

const DRAG_PX = 4;

interface BugMapProps {
  matches?: BugPreview[];
  isRotating: boolean;
  setIsRotating: (isRotating: boolean) => void;
}

interface Press {
  left: number;
  top: number;
}

interface Drag extends Rotation, Press {
  didMove: boolean;
}

export const BugMap = (props: BugMapProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labels = useRef(new Map<BugPreview, HTMLAnchorElement>());
  const drag = useRef<Drag | null>(null);
  const press = useRef<Press | null>(null);
  const rotation = useRef<Rotation>({ yaw: 0, pitch: 0 });
  const visible = useRef<BugMarker[]>([]);
  const [hovered, setHovered] = useState<BugPreview>();
  const [zoom, setZoom] = useState(1);
  const isHydrated = useIsHydrated();
  const isInView = useInView(canvasRef, { amount: 0.25 });
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const plot = useMemo(() => createBugScene(props.matches), [props.matches]);
  const featured = useMemo(() => (isHydrated ? getFeaturedBugs(plot) : []), [plot, isHydrated]);
  const markers = hovered && !featured.includes(hovered) ? [...featured, hovered] : featured;

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    visible.current = drawBugMap({
      canvas,
      rotation: rotation.current,
      zoom,
      plot,
      featured,
      hovered,
      labels: labels.current,
    });
  }, [plot, featured, hovered, zoom]);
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

  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!event.isPrimary) return;
    const start = drag.current;
    if (!start) {
      if (event.pointerType === "mouse") setHovered(pick(event));
      return;
    }
    const across = event.clientX - start.left;
    const down = event.clientY - start.top;
    if (!start.didMove && Math.hypot(across, down) < DRAG_PX) return;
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
          aria-label="3D map of bugs. Use the arrow keys to rotate."
          tabIndex={0}
          ref={canvasRef}
          className={cn(
            "relative block size-full touch-pan-y outline-none focus:touch-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-faint",
            hovered ? "cursor-pointer" : "cursor-grab active:cursor-grabbing",
          )}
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
            if (!event.isPrimary || !drag.current || drag.current.didMove) return;
            const bug = pick(event);
            if (!bug) return;
            const href = `${BUGS_ROUTE}/${bug.slug}`;
            if (event.metaKey || event.ctrlKey) window.open(href, "_blank", "noopener");
            else location.assign(href);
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
          <a
            key={bug.slug}
            href={`${BUGS_ROUTE}/${bug.slug}`}
            draggable={false}
            ref={(link) => {
              if (link) labels.current.set(bug, link);
              else labels.current.delete(bug);
            }}
            aria-label={`${bug.project}. ${bug.title.replaceAll("`", "")}`}
            onPointerDown={(event) => {
              press.current = { left: event.clientX, top: event.clientY };
            }}
            onClick={(event) => {
              const start = press.current;
              if (event.detail === 0 || !start) return;
              if (Math.hypot(event.clientX - start.left, event.clientY - start.top) >= DRAG_PX)
                event.preventDefault();
            }}
            onFocus={(event) => {
              props.setIsRotating(false);
              if (event.currentTarget.matches(":focus-visible")) setHovered(bug);
            }}
            onBlur={() => setHovered(undefined)}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") setHovered(bug);
            }}
            onPointerLeave={() => setHovered(undefined)}
            className={cn(
              "absolute top-0 left-0 flex transition-opacity duration-300 ease-out min-h-[44px] min-w-[44px] cursor-pointer justify-center outline-none select-none focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-faint",
              featured.includes(bug) ? "items-start" : "items-end",
              hovered === bug && "z-10",
            )}
          >
            <span
              className={cn(
                "flex max-w-[260px] flex-col gap-0.5 rounded-md border border-transparent px-[8px] py-[4px] font-serif text-sm whitespace-nowrap text-foreground italic [text-shadow:0_0_4px_var(--background),0_0_8px_var(--background)] in-focus-visible:border-foreground",
                hovered === bug && "w-max border-faint bg-popover [text-shadow:none]",
              )}
            >
              <span
                className={cn("flex items-center gap-1.5", hovered !== bug && "justify-center")}
              >
                <ProjectLogo bug={bug} className="size-[14px] text-muted-foreground" />
                <span className="truncate">{bug.project}</span>
              </span>
              {hovered === bug && (
                <span className="text-left font-sans text-xs whitespace-normal text-prose not-italic">
                  <TitleText text={bug.title} />
                </span>
              )}
            </span>
          </a>
        ))}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 mx-auto flex max-w-[644px] justify-end px-[24px] max-sm:justify-center">
        <ToolbarRoot label="Map controls" orientation="horizontal" className="pointer-events-auto">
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
