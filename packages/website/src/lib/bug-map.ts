import { bugPoints, listings } from "virtual:bugs";
import { clamp } from "./sandbox-figure";
import type { BugListing } from "./site-data";

export interface Rotation {
  yaw: number;
  pitch: number;
}

export interface BugMarker {
  bug: BugListing;
  left: number;
  top: number;
  depth: number;
  color: string;
}

const RADIUS = Math.max(...bugPoints.map((point) => Math.hypot(point[0], point[1], point[2])));
const ROLL = Math.PI / 6;
const positions = bugPoints.map((point, index) => {
  const horizontal = (point[2] * Math.cos(ROLL) - point[1] * Math.sin(ROLL)) / RADIUS;
  const vertical = (point[1] * Math.cos(ROLL) + point[2] * Math.sin(ROLL)) / RADIUS;
  return {
    bug: listings[index],
    horizontal,
    vertical,
    depth: -point[0] / RADIUS,
    color: `oklch(63% 0.19 ${252 + horizontal * 104 + vertical * 58})`,
  };
});

export const getClosestBug = (bug: BugListing) => listings[bugPoints[listings.indexOf(bug)][3]];

const projectBugs = (scene: Scene, width: number, height: number) => {
  const view = scene.rotation;
  const cosine = Math.cos(view.yaw);
  const sine = Math.sin(view.yaw);
  const tilt = Math.sin(view.pitch);
  const level = Math.cos(view.pitch);
  let span = 0.8;
  let rise = 0.56;
  const points = positions.map((position) => {
    const distance = position.depth * cosine - position.horizontal * sine;
    const depth = position.vertical * tilt + distance * level;
    const perspective = 1 / (1 - depth * 0.38);
    const left = (position.horizontal * cosine + position.depth * sine) * perspective;
    const top = (position.vertical * level - distance * tilt) * perspective;
    span = Math.max(span, Math.abs(left));
    rise = Math.max(rise, Math.abs(top));
    return { bug: position.bug, left, top, depth, color: position.color };
  });
  const scale = Math.min((width / 2 - 22) / span, (height / 2 - 20) / rise);
  const focus = points.find((point) => point.bug === scene.selected);
  const shift = Math.max(0, scene.zoom - 1) * scale;
  const centerX = width / 2 - (focus?.left ?? 0) * shift;
  const centerY = height / 2 - (focus?.top ?? 0) * shift;
  for (const point of points) {
    point.left = centerX + point.left * scale * scene.zoom;
    point.top = centerY + point.top * scale * scene.zoom;
  }
  return points;
};

const drawDot = (context: CanvasRenderingContext2D, point: BugMarker, radius: number) => {
  context.beginPath();
  context.arc(point.left, point.top, radius, 0, 2 * Math.PI);
  context.fillStyle = point.color;
  context.fill();
};

interface Scene {
  canvas: HTMLCanvasElement;
  rotation: Rotation;
  zoom: number;
  matches: Set<BugListing>;
  selected: BugListing | undefined;
  hovered: BugListing | undefined;
  labels: Map<BugListing, HTMLButtonElement>;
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
  const points = projectBugs(scene, width, height);
  const shown = points.filter((point) => scene.matches.has(point.bug));
  const active = scene.selected ?? scene.hovered;
  const focus = points.find((point) => point.bug === active);
  const closest = active && getClosestBug(active);
  const neighbor = shown.find((point) => point.bug === closest);
  context.lineWidth = 0.85;
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    const nearest = bugPoints[index][3];
    const other = points[nearest];
    if (!scene.matches.has(point.bug) || !scene.matches.has(other.bug)) continue;
    if (nearest < index && bugPoints[nearest][3] === index) continue;
    const length = Math.hypot(point.left - other.left, point.top - other.top);
    context.globalAlpha = (active ? 0.09 : 0.36) / (1 + length / 80);
    context.strokeStyle = point.color;
    context.beginPath();
    context.moveTo(point.left, point.top);
    context.lineTo(other.left, other.top);
    context.stroke();
  }
  const radius = Math.min(1, width / 520) * Math.sqrt(scene.zoom);
  shown.sort((first, second) => first.depth - second.depth);
  for (const point of shown) {
    context.globalAlpha = (active ? 0.28 : 1) * Math.min(1, 0.7 + point.depth * 0.62);
    drawDot(context, point, (3.15 + 2.5 * point.depth) * radius);
  }
  context.globalAlpha = 1;
  if (focus && neighbor) {
    context.strokeStyle = focus.color;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(focus.left, focus.top);
    context.lineTo(neighbor.left, neighbor.top);
    context.stroke();
  }
  for (const point of [neighbor, focus]) {
    if (!point) continue;
    drawDot(context, point, point === focus ? 6 : 4);
    context.strokeStyle = "#fff";
    context.lineWidth = 2;
    context.stroke();
    context.beginPath();
    context.arc(point.left, point.top, point === focus ? 10 : 8, 0, 2 * Math.PI);
    context.strokeStyle = point.color;
    context.stroke();
  }

  const placed: { left: number; top: number }[] = [];
  for (const [bug, label] of scene.labels) {
    const point = points[listings.indexOf(bug)];
    const isAbove =
      scene.selected && neighbor && focus
        ? point === (focus.top < neighbor.top ? focus : neighbor)
        : point.top < height / 2;
    const left = clamp(point.left + (point.left - width / 2) * 0.28, 70, width - 70);
    const top = clamp(point.top + (isAbove ? -58 : 58), left < 165 ? 54 : 24, height - 24);
    const isHidden =
      point.left < 0 ||
      point.left > width ||
      point.top < 0 ||
      point.top > height ||
      (!scene.selected &&
        (placed.length >= (width < 500 ? 4 : 7) ||
          placed.some(
            (other) =>
              Math.abs(other.left - left) < Math.max(130, width / 5) &&
              Math.abs(other.top - top) < height / 4,
          )));
    if (label.hidden !== isHidden) label.hidden = isHidden;
    if (isHidden) continue;
    placed.push({ left, top });
    label.style.transform = `translate(${left}px, ${top}px) translate(-50%, -50%)`;
    const isDimmed = active && active !== bug && neighbor?.bug !== bug;
    label.style.opacity = isDimmed ? "0.4" : "1";
    context.strokeStyle = point.color;
    context.lineWidth = 1;
    context.globalAlpha = isDimmed ? 0.25 : 0.85;
    context.beginPath();
    context.moveTo(left, top);
    context.lineTo(point.left, point.top);
    context.stroke();
    if (point !== focus && point !== neighbor) {
      drawDot(context, point, 4.5);
      context.strokeStyle = "#fff";
      context.stroke();
    }
  }
  return shown;
};
