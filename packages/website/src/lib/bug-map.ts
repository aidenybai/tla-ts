import { bugPoints, previews } from "virtual:bug-map";
import { clamp } from "./sandbox-figure";
import type { BugPreview } from "./site-data";

export interface Rotation {
  yaw: number;
  pitch: number;
}

export interface BugMarker {
  bug: BugPreview;
  left: number;
  top: number;
  depth: number;
}

const RADIUS = Math.max(...bugPoints.map((point) => Math.hypot(point[0], point[1], point[2])));
const ROLL = Math.PI / 6;
const LABEL_RISE_PX = 28;
const MAX_LABELS = 4;
const GLOW_SCALE = 1 / 8;
const positions = bugPoints.map((point) => {
  const horizontal = (point[2] * Math.cos(ROLL) - point[1] * Math.sin(ROLL)) / RADIUS;
  const vertical = (point[1] * Math.cos(ROLL) + point[2] * Math.sin(ROLL)) / RADIUS;
  return {
    horizontal,
    vertical,
    depth: -point[0] / RADIUS,
  };
});

export const createBugScene = (matches: BugPreview[] = previews) => {
  const slugs = new Set(matches.map((bug) => bug.slug));
  const points = previews.map((bug, index) => ({ bug, index, left: 0, top: 0, depth: 0 }));
  const shown = points.filter((point) => slugs.has(point.bug.slug));
  const markers = new Map(shown.map((point) => [point.bug, point]));
  const edges: [BugMarker, BugMarker][] = [];
  for (let index = 0; index < bugPoints.length; index++) {
    const nearest = bugPoints[index][3];
    if (nearest < index && bugPoints[nearest][3] === index) continue;
    if (markers.has(points[index].bug) && markers.has(points[nearest].bug))
      edges.push([points[index], points[nearest]]);
  }
  return { points, shown, markers, edges };
};

const projectBugs = (scene: Scene, width: number, height: number) => {
  const view = scene.rotation;
  const cosine = Math.cos(view.yaw);
  const sine = Math.sin(view.yaw);
  const tilt = Math.sin(view.pitch);
  const level = Math.cos(view.pitch);
  let span = 0.8;
  let rise = 0.56;
  const points = scene.plot.points;
  for (let index = 0; index < positions.length; index++) {
    const position = positions[index];
    const distance = position.depth * cosine - position.horizontal * sine;
    const depth = position.vertical * tilt + distance * level;
    const perspective = 1 / (1 - depth * 0.5);
    const left = (position.horizontal * cosine + position.depth * sine) * perspective;
    const top = (position.vertical * level - distance * tilt) * perspective;
    span = Math.max(span, Math.abs(left));
    rise = Math.max(rise, Math.abs(top));
    const point = points[index];
    point.left = left;
    point.top = top;
    point.depth = depth;
  }
  const scale = Math.min((width * 0.45) / span, (height * 0.46) / rise);
  const focus = scene.selected && scene.plot.markers.get(scene.selected);
  const shift = Math.max(0, scene.zoom - 1) * scale;
  const centerX = width / 2 - (focus?.left ?? 0) * shift;
  const centerY = height * 0.48 - (focus?.top ?? 0) * shift;
  for (const point of points) {
    point.left = centerX + point.left * scale * scene.zoom;
    point.top = centerY + point.top * scale * scene.zoom;
  }
};

const drawMarker = (context: CanvasRenderingContext2D, point: BugMarker, size: number) => {
  context.fillRect(Math.round(point.left - size / 2), Math.round(point.top - size / 2), size, size);
};

interface FadeStop {
  offset: number;
  opacity: number;
}

const FADE_DOWN: FadeStop[] = [
  { offset: 0, opacity: 0 },
  { offset: 0.1, opacity: 1 },
  { offset: 0.82, opacity: 1 },
  { offset: 0.96, opacity: 0 },
];
const FADE_ACROSS: FadeStop[] = [
  { offset: 0, opacity: 0 },
  { offset: 0.08, opacity: 1 },
  { offset: 0.92, opacity: 1 },
  { offset: 1, opacity: 0 },
];

const fadeEdges = (context: CanvasRenderingContext2D, width: number, height: number) => {
  const down = context.createLinearGradient(0, 0, 0, height);
  for (const stop of FADE_DOWN) down.addColorStop(stop.offset, `rgb(0 0 0 / ${stop.opacity})`);
  const across = context.createLinearGradient(0, 0, width, 0);
  for (const stop of FADE_ACROSS) across.addColorStop(stop.offset, `rgb(0 0 0 / ${stop.opacity})`);
  context.globalAlpha = 1;
  context.globalCompositeOperation = "destination-in";
  context.fillStyle = down;
  context.fillRect(0, 0, width, height);
  context.fillStyle = across;
  context.fillRect(0, 0, width, height);
  context.globalCompositeOperation = "source-over";
};

interface Scene {
  canvas: HTMLCanvasElement;
  glow: HTMLCanvasElement;
  rotation: Rotation;
  zoom: number;
  plot: ReturnType<typeof createBugScene>;
  selected: BugPreview | undefined;
  hovered: BugPreview | undefined;
  labels: Map<BugPreview, HTMLButtonElement>;
}

export const drawBugMap = (scene: Scene): BugMarker[] => {
  const canvas = scene.canvas;
  const context = canvas.getContext("2d");
  if (!context) return [];
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const ratio = window.devicePixelRatio;
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const style = getComputedStyle(canvas);
  const ink = style.getPropertyValue("--foreground");
  const accent = style.getPropertyValue("--destructive");
  const paper = style.getPropertyValue("--background");
  projectBugs(scene, width, height);
  const shown = scene.plot.shown;
  const active = scene.selected ?? scene.hovered;
  const focus = active && scene.plot.markers.get(active);
  context.strokeStyle = ink;
  context.lineWidth = 1;
  for (const [point, other] of scene.plot.edges) {
    const length = Math.hypot(point.left - other.left, point.top - other.top);
    context.globalAlpha = (active ? 0.06 : 0.2) / (1 + length / 160);
    context.beginPath();
    context.moveTo(point.left, point.top);
    context.lineTo(other.left, other.top);
    context.stroke();
  }
  context.fillStyle = ink;
  const scale = clamp(width / 900, 0.7, 1.3) * Math.sqrt(scene.zoom);
  if (shown.length < scene.plot.points.length) {
    context.globalAlpha = 0.12;
    for (const point of scene.plot.points)
      if (!scene.plot.markers.has(point.bug))
        drawMarker(context, point, (4 + 3.4 * point.depth) * scale);
  }
  shown.sort((first, second) => first.depth - second.depth || first.index - second.index);
  for (const point of shown) {
    context.globalAlpha = (active ? 0.3 : 1) * clamp(0.5 + point.depth * 0.6, 0.12, 1);
    drawMarker(context, point, (4 + 3.4 * point.depth) * scale);
  }
  context.globalAlpha = 1;
  if (focus) {
    context.fillStyle = paper;
    drawMarker(context, focus, 12);
    context.fillStyle = accent;
    drawMarker(context, focus, 8);
  }

  const placed = focus ? [{ left: focus.left, top: focus.top - LABEL_RISE_PX }] : [];
  for (const [bug, label] of scene.labels) {
    const point = scene.plot.markers.get(bug);
    if (!point) continue;
    const isActive = active === bug;
    const inset = scene.selected ? 96 : isActive ? 138 : 70;
    const left = clamp(point.left, inset, width - inset);
    const top = point.top - LABEL_RISE_PX;
    const isHidden =
      point.left < 0 ||
      point.left > width ||
      point.top < 0 ||
      point.top > height ||
      (!isActive &&
        (top < 48 ||
          point.top > height * 0.84 ||
          placed.length === MAX_LABELS ||
          placed.some(
            (other) => Math.abs(other.top - top) < 96 && Math.abs(other.left - left) < 190,
          )));
    if (label.hidden !== isHidden) label.hidden = isHidden;
    if (isHidden) continue;
    if (!isActive) placed.push({ left, top });
    label.style.transform = `translate(${left}px, ${top}px) translate(-50%, -100%)`;
    const isDimmed = active && !isActive;
    label.style.opacity = isDimmed ? "0.8" : "1";
    context.strokeStyle = active && !isDimmed ? accent : ink;
    context.globalAlpha = isDimmed ? 0.15 : 0.55;
    context.beginPath();
    context.moveTo(left, top);
    context.lineTo(point.left, point.top);
    context.stroke();
    if (point !== focus) {
      context.globalAlpha = isDimmed ? 0.25 : 1;
      context.fillStyle = paper;
      drawMarker(context, point, 10);
      context.fillStyle = accent;
      drawMarker(context, point, 6);
    }
  }
  fadeEdges(context, width, height);
  const glow = scene.glow;
  glow.width = Math.ceil(width * GLOW_SCALE);
  glow.height = Math.ceil(height * GLOW_SCALE);
  glow.getContext("2d")?.drawImage(canvas, 0, 0, glow.width, glow.height);
  return shown;
};
