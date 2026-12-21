import { IconFullscreen, IconMinus, IconPlus } from "@pierre/icons";
import { type PointerEvent, useLayoutEffect, useRef, useState } from "react";
import { bugPoints } from "virtual:bugs";
import { BugName } from "@/components/found-bugs";
import { TitleText } from "@/components/ui/title-text";
import { ToolbarButton, ToolbarRoot } from "@/components/ui/toolbar";
import { ZOOM_STEP } from "@/hooks/use-statechart-state";
import type { BugListing } from "@/lib/site-data";

interface BugMapProps {
  bugs: BugListing[];
  matches: BugListing[];
}

interface View {
  yaw: number;
  pitch: number;
  zoom: number;
}

interface Drag {
  left: number;
  top: number;
  view: View;
  didMove: boolean;
}

interface Point {
  left: number;
  top: number;
  depth: number;
  index: number;
}

const INITIAL_VIEW = { yaw: Math.PI / 2, pitch: 0, zoom: 1 };

const RADIUS = Math.max(...bugPoints.map((point) => Math.hypot(point[0], point[1], point[2])));

const projectPoints = (view: View, width: number, height: number) => {
  const cosine = Math.cos(view.yaw);
  const sine = Math.sin(view.yaw);
  const tilt = Math.sin(view.pitch);
  const level = Math.cos(view.pitch);
  const points = bugPoints.map((point, index) => {
    const distance = point[2] * cosine - point[0] * sine;
    const depth = (point[1] * tilt + distance * level) / RADIUS;
    const perspective = 1 / (1 - depth * 0.25);
    return {
      left: (point[0] * cosine + point[2] * sine) * perspective,
      top: (point[1] * level - distance * tilt) * perspective,
      depth,
      index,
    };
  });
  const horizontal = points.map((point) => point.left);
  const vertical = points.map((point) => point.top);
  const left = Math.min(...horizontal);
  const top = Math.min(...vertical);
  const span = Math.max(...horizontal) - left;
  const rise = Math.max(...vertical) - top;
  const scale = Math.min((width - 40) / span, (height - 40) / rise) * view.zoom;
  for (const point of points) {
    point.left = width / 2 + (point.left - left - span / 2) * scale;
    point.top = height / 2 + (point.top - top - rise / 2) * scale;
  }
  return points;
};

export const BugMap = (props: BugMapProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<Drag | null>(null);
  const visible = useRef<Point[]>([]);
  const [view, setView] = useState(INITIAL_VIEW);
  const [hovered, setHovered] = useState<BugListing>();
  const [selected, setSelected] = useState<BugListing>();
  const preview = selected ?? hovered;

  const [size, setSize] = useState<DOMRectReadOnly>();
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver((entries) => setSize(entries[0].contentRect));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context || !size) return;
    const matches = new Set(props.matches);
    const width = size.width;
    const height = size.height;
    const ratio = window.devicePixelRatio;
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const points = projectPoints(view, width, height);
    const shown = points.filter((point) => matches.has(props.bugs[point.index]));
    visible.current = shown.sort((first, second) => first.depth - second.depth);
    context.strokeStyle = "#7798cf";
    context.globalAlpha = 0.26;
    context.beginPath();
    for (const point of shown) {
      const neighbor = points[bugPoints[point.index][3]];
      if (!matches.has(props.bugs[neighbor.index])) continue;
      context.moveTo(point.left, point.top);
      context.lineTo(neighbor.left, neighbor.top);
    }
    context.stroke();
    for (const point of shown) {
      const isActive = props.bugs[point.index] === preview;
      const hue = 216 + (55 * bugPoints[point.index][2]) / RADIUS;
      context.fillStyle = `hsl(${hue} 77% 55%)`;
      context.globalAlpha = isActive ? 1 : 0.68 + point.depth * 0.3;
      context.beginPath();
      context.arc(point.left, point.top, isActive ? 5 : 2.6 + point.depth, 0, 2 * Math.PI);
      context.fill();
      if (isActive) {
        context.strokeStyle = context.fillStyle;
        context.beginPath();
        context.arc(point.left, point.top, 8, 0, 2 * Math.PI);
        context.stroke();
      }
    }
  }, [props.bugs, props.matches, preview, view, size]);

  const pick = (event: PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    let distance = event.pointerType === "touch" ? 18 : 9;
    let closest: BugListing | undefined;
    for (const point of visible.current) {
      const gap = Math.hypot(
        event.clientX - bounds.left - point.left,
        event.clientY - bounds.top - point.top,
      );
      if (gap > distance) continue;
      closest = props.bugs[point.index];
      distance = gap;
    }
    return closest;
  };

  return (
    <figure className="overflow-hidden rounded-[0.875rem] border font-sans text-sm">
      <div className="relative">
        <canvas
          aria-label="3D map of bugs. Use the arrow keys to rotate. The list below contains the same bugs."
          tabIndex={0}
          ref={canvasRef}
          className="block h-80 w-full touch-none cursor-grab outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-faint active:cursor-grabbing sm:h-96"
          onPointerDown={(event) => {
            if (!event.isPrimary || event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = { left: event.clientX, top: event.clientY, view, didMove: false };
          }}
          onPointerMove={(event) => {
            if (!event.isPrimary) return;
            const start = drag.current;
            if (!start) {
              if (!selected) setHovered(pick(event));
              return;
            }
            const across = event.clientX - start.left;
            const down = event.clientY - start.top;
            if (!start.didMove && Math.hypot(across, down) < 4) return;
            start.didMove = true;
            setHovered(undefined);
            setView({
              ...start.view,
              yaw: start.view.yaw + across / 150,
              pitch: start.view.pitch - down / 150,
            });
          }}
          onPointerUp={(event) => {
            if (!event.isPrimary || !drag.current || drag.current.didMove) return;
            const bug = pick(event);
            setHovered(undefined);
            setSelected(bug === selected ? undefined : bug);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onPointerLeave={() => setHovered(undefined)}
          onKeyDown={(event) => {
            const across = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
            const down = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
            if (!across && !down) return;
            event.preventDefault();
            setView({ ...view, yaw: view.yaw + across / 8, pitch: view.pitch - down / 8 });
          }}
        />
        <div className="pointer-events-none absolute top-3 left-4 text-xs text-faint tabular-nums">
          3D map of {props.matches.length.toLocaleString("en-US")}{" "}
          {props.matches.length === 1 ? "bug" : "bugs"}
        </div>
        <ToolbarRoot
          label="Map controls"
          orientation="horizontal"
          className="absolute right-3 bottom-3"
        >
          <ToolbarButton
            label="Zoom out"
            isDisabled={view.zoom <= 0.5}
            onClick={() => setView({ ...view, zoom: view.zoom / ZOOM_STEP })}
          >
            <IconMinus />
          </ToolbarButton>
          <ToolbarButton
            label="Zoom in"
            isDisabled={view.zoom >= 4}
            onClick={() => setView({ ...view, zoom: view.zoom * ZOOM_STEP })}
          >
            <IconPlus />
          </ToolbarButton>
          <ToolbarButton
            label="Reset view"
            onClick={() => {
              setView(INITIAL_VIEW);
              setSelected(undefined);
            }}
          >
            <IconFullscreen />
          </ToolbarButton>
        </ToolbarRoot>
      </div>
      <figcaption className="relative flex min-h-14 items-center gap-x-3 gap-y-1 border-t px-4 py-2 max-sm:min-h-20 max-sm:flex-wrap">
        {preview ? (
          <>
            <BugName bug={preview} />
            <span className="line-clamp-2 min-w-0 text-xs wrap-anywhere max-sm:order-last max-sm:basis-full sm:flex-1 sm:text-sm">
              <TitleText text={preview.title} />
            </span>
            <span className="ml-auto text-faint">→</span>
          </>
        ) : (
          <span className="text-xs text-faint">
            Lines connect bugs with similar wording. Drag to rotate. Select a point to preview a
            bug.
          </span>
        )}
      </figcaption>
    </figure>
  );
};
