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
    const perspective = 1 / (1 - depth * 0.38);
    const left = (position.horizontal * cosine + position.depth * sine) * perspective;
    const top = (position.vertical * level - distance * tilt) * perspective;
    span = Math.max(span, Math.abs(left));
    rise = Math.max(rise, Math.abs(top));
    const point = points[index];
    point.left = left;
    point.top = top;
    point.depth = depth;
  }
  const scale = Math.min((width / 2 - 22) / span, (height / 2 - 46) / rise);
  const focus = scene.selected && scene.plot.markers.get(scene.selected);
  const shift = Math.max(0, scene.zoom - 1) * scale;
  const centerX = width / 2 - (focus?.left ?? 0) * shift;
  const centerY = height / 2 - (focus?.top ?? 0) * shift;
  for (const point of points) {
    point.left = centerX + point.left * scale * scene.zoom;
    point.top = centerY + point.top * scale * scene.zoom;
  }
};

const drawMarker = (context: CanvasRenderingContext2D, point: BugMarker, size: number) => {
  context.fillRect(Math.round(point.left - size / 2), Math.round(point.top - size / 2), size, size);
};

interface Scene {
  canvas: HTMLCanvasElement;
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
  const paper = style.getPropertyValue("--card");
  projectBugs(scene, width, height);
  const shown = scene.plot.shown;
  const active = scene.selected ?? scene.hovered;
  const focus = active && scene.plot.markers.get(active);
  context.strokeStyle = ink;
  context.lineWidth = 1;
  for (const [point, other] of scene.plot.edges) {
    const length = Math.hypot(point.left - other.left, point.top - other.top);
    context.globalAlpha = (active ? 0.055 : 0.19) / (1 + length / 80);
    context.beginPath();
    context.moveTo(point.left, point.top);
    context.lineTo(other.left, other.top);
    context.stroke();
  }
  context.fillStyle = ink;
  const scale = Math.min(1, width / 500) * Math.sqrt(scene.zoom);
  shown.sort((first, second) => first.depth - second.depth || first.index - second.index);
  for (const point of shown) {
    context.globalAlpha = (active ? 0.3 : 1) * Math.min(1, 0.57 + point.depth * 0.54);
    drawMarker(context, point, (4.2 + 2.7 * point.depth) * scale);
  }
  context.globalAlpha = 1;
  if (focus) {
    context.fillStyle = paper;
    drawMarker(context, focus, 12);
    context.fillStyle = accent;
    drawMarker(context, focus, 8);
  }

  const placed: { left: number; top: number }[] = [];
  for (const [bug, label] of scene.labels) {
    const point = scene.plot.markers.get(bug);
    if (!point) continue;
    const inset = scene.selected ? 96 : 70;
    const left = clamp(point.left + (point.left - width / 2) * 0.28, inset, width - inset);
    const top = point.top < height / 2 ? 22 : height - 22;
    const isHidden =
      point.left < 0 ||
      point.left > width ||
      point.top < 0 ||
      point.top > height ||
      placed.some((other) => other.top === top && Math.abs(other.left - left) < 136);
    if (label.hidden !== isHidden) label.hidden = isHidden;
    if (isHidden) continue;
    placed.push({ left, top });
    label.style.transform = `translate(${left}px, ${top}px) translate(-50%, -50%)`;
    const isDimmed = active && active !== bug;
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
  return shown;
};
