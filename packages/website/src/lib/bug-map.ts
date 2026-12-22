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

const RADII = bugPoints
  .map((point) => Math.hypot(point[0], point[1], point[2]))
  .sort((first, second) => first - second);
const ROLL = Math.PI / 6;
const FEATURED_REACH = 1.06;
const MAX_FEATURED = 7;
const MAX_ALIGNMENT = 0.55;
const DEPTH_BANDS = 6;
const MAX_LINK = 0.28;
const PULSE_EVERY = 9;
const PULSE_LENGTH = 0.3;
const LABEL_GAP_PX = 7;

const positions = bugPoints.map((point) => {
  const length = Math.hypot(point[0], point[1], point[2]);
  const reach = 0.94 * Math.cbrt(RADII.indexOf(length) / RADII.length);
  return {
    horizontal: (point[2] * Math.cos(ROLL) - point[1] * Math.sin(ROLL)) / length,
    vertical: (point[1] * Math.cos(ROLL) + point[2] * Math.sin(ROLL)) / length,
    depth: -point[0] / length,
    reach,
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
    const source = positions[index];
    const target = positions[nearest];
    const distance = Math.hypot(
      source.horizontal * source.reach - target.horizontal * target.reach,
      source.vertical * source.reach - target.vertical * target.reach,
      source.depth * source.reach - target.depth * target.reach,
    );
    if (distance > MAX_LINK) continue;
    if (markers.has(points[index].bug) && markers.has(points[nearest].bug))
      edges.push([points[index], points[nearest]]);
  }
  return { points, shown, markers, edges };
};

type BugScene = ReturnType<typeof createBugScene>;

export const getFeaturedBugs = (plot: BugScene): BugPreview[] => {
  const featured: BugScene["shown"] = [];
  const candidates = plot.shown
    .filter((point) => point.bug.logo)
    .sort((first, second) => second.bug.stars - first.bug.stars);
  for (const point of candidates) {
    if (featured.length === MAX_FEATURED) break;
    const position = positions[point.index];
    const isCrowded = featured.some((other) => {
      const placed = positions[other.index];
      const alignment =
        position.horizontal * placed.horizontal +
        position.vertical * placed.vertical +
        position.depth * placed.depth;
      return other.bug.project === point.bug.project || alignment > MAX_ALIGNMENT;
    });
    if (!isCrowded) featured.push(point);
  }
  return featured.map((point) => point.bug);
};

interface Globe {
  left: number;
  top: number;
  radius: number;
}

const projectBugs = (scene: Scene, globe: Globe) => {
  const cosine = Math.cos(scene.rotation.yaw);
  const sine = Math.sin(scene.rotation.yaw);
  const tilt = Math.sin(scene.rotation.pitch);
  const level = Math.cos(scene.rotation.pitch);
  const featured = new Set(scene.featured);
  for (const point of scene.plot.points) {
    const position = positions[point.index];
    const reach = featured.has(point.bug) ? FEATURED_REACH : position.reach;
    const distance = position.depth * cosine - position.horizontal * sine;
    point.depth = position.vertical * tilt + distance * level;
    const scale = (globe.radius * reach) / (1 - point.depth * reach * 0.24);
    point.left = globe.left + (position.horizontal * cosine + position.depth * sine) * scale;
    point.top = globe.top + (position.vertical * level - distance * tilt) * scale;
  }
};

const drawSphere = (context: CanvasRenderingContext2D, globe: Globe, ink: string) => {
  const body = context.createRadialGradient(
    globe.left,
    globe.top,
    globe.radius * 0.6,
    globe.left,
    globe.top,
    globe.radius,
  );
  body.addColorStop(0, `${ink}00`);
  body.addColorStop(1, `${ink}14`);
  const reach = globe.radius * Math.SQRT1_2;
  const rim = context.createLinearGradient(
    globe.left - reach,
    globe.top - reach,
    globe.left + reach,
    globe.top + reach,
  );
  rim.addColorStop(0, `${ink}b0`);
  rim.addColorStop(0.5, `${ink}38`);
  rim.addColorStop(1, `${ink}18`);
  context.beginPath();
  context.arc(globe.left, globe.top, globe.radius, 0, Math.PI * 2);
  context.fillStyle = body;
  context.fill();
  context.strokeStyle = rim;
  context.stroke();
};

const traceEdge = (path: Path2D, edge: [BugMarker, BugMarker], start: number, end: number) => {
  const across = edge[1].left - edge[0].left;
  const down = edge[1].top - edge[0].top;
  path.moveTo(edge[0].left + across * start, edge[0].top + down * start);
  path.lineTo(edge[0].left + across * end, edge[0].top + down * end);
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
  rotation: Rotation;
  zoom: number;
  plot: BugScene;
  featured: BugPreview[];
  hovered: BugPreview | undefined;
  labels: Map<BugPreview, HTMLAnchorElement>;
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
  const ink = style.getPropertyValue("--muted-foreground");
  const strong = style.getPropertyValue("--foreground");
  const accent = style.getPropertyValue("--destructive");
  const paper = style.getPropertyValue("--background");
  const globe = {
    left: width / 2,
    top: height * 0.47,
    radius: Math.min(width * 0.38, height * 0.4) * scene.zoom,
  };
  projectBugs(scene, globe);
  const shown = scene.plot.shown;
  const active = scene.hovered;
  const focus = active && scene.plot.markers.get(active);
  context.lineWidth = 1;
  drawSphere(context, globe, ink);

  const bands = Array.from({ length: DEPTH_BANDS }, () => new Path2D());
  const pulses = new Path2D();
  const links = new Path2D();
  for (const [index, edge] of scene.plot.edges.entries()) {
    const depth = (edge[0].depth + edge[1].depth) / 2;
    const band = Math.min(DEPTH_BANDS - 1, Math.floor(((depth + 1) / 2) * DEPTH_BANDS));
    traceEdge(bands[band], edge, 0, 1);
    if (focus && edge.includes(focus)) traceEdge(links, edge, 0, 1);
    if (index % PULSE_EVERY > 0) continue;
    const turn = scene.rotation.yaw * 1.4 + index * 0.618;
    const start = turn - Math.floor(turn);
    traceEdge(pulses, edge, start, Math.min(1, start + PULSE_LENGTH));
  }
  context.strokeStyle = ink;
  for (const [band, path] of bands.entries()) {
    context.globalAlpha = (active ? 0.5 : 1) * (0.05 + 0.33 * (band / (DEPTH_BANDS - 1)));
    context.stroke(path);
  }
  context.globalAlpha = active ? 0.2 : 0.6;
  context.strokeStyle = strong;
  context.stroke(pulses);
  context.globalAlpha = 1;
  context.strokeStyle = accent;
  context.stroke(links);

  const scale = clamp(width / 900, 0.7, 1.3) * Math.sqrt(scene.zoom);
  context.fillStyle = ink;
  if (shown.length < scene.plot.points.length) {
    context.globalAlpha = 0.12;
    for (const point of scene.plot.points)
      if (!scene.plot.markers.has(point.bug))
        drawMarker(context, point, (2.4 + point.depth) * scale);
  }
  for (const point of shown) {
    context.globalAlpha = (active ? 0.5 : 1) * clamp(0.5 + point.depth * 0.6, 0.12, 1);
    drawMarker(context, point, (2.4 + point.depth) * scale);
  }

  const placed: { left: number; top: number }[] = [];
  const labeled = [...scene.labels.keys()]
    .flatMap((bug) => scene.plot.markers.get(bug) ?? [])
    .sort(
      (first, second) =>
        Number(second === focus) - Number(first === focus) || second.depth - first.depth,
    );
  for (const point of labeled) {
    const isActive = point === focus;
    const isFeatured = scene.featured.includes(point.bug);
    const label = scene.labels.get(point.bug);
    if (!label) continue;
    const inset = isActive ? 138 : 70;
    const left = clamp(point.left, inset, width - inset);
    const top = point.top + (isFeatured ? LABEL_GAP_PX : -LABEL_GAP_PX);
    const isVisible =
      isActive ||
      (point.left > 0 &&
        point.left < width &&
        point.top > 0 &&
        point.top < height * 0.9 &&
        placed.every(
          (other) => Math.abs(other.top - top) > 30 || Math.abs(other.left - left) > 116,
        ));
    if (isVisible) placed.push({ left, top });
    label.style.transform = `translate(${left}px, ${top}px) translate(-50%, ${isFeatured ? 0 : -100}%)`;
    label.style.opacity = isVisible ? (isActive ? "1" : `${0.825 + point.depth * 0.175}`) : "0";
    label.style.pointerEvents = isVisible ? "auto" : "none";
    context.globalAlpha = isActive ? 1 : (active ? 0.4 : 1) * (0.7 + point.depth * 0.3);
    context.fillStyle = paper;
    drawMarker(context, point, 11);
    context.fillStyle = isActive ? accent : strong;
    drawMarker(context, point, 7);
  }
  fadeEdges(context, width, height);
  return shown;
};
