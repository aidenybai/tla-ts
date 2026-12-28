import { bugPoints, previews } from "virtual:bug-map";
import { clamp } from "./sandbox-figure";
import type { BugPreview } from "./site-data";

export type Place = [across: number, down: number, depth: number];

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

interface Position {
  horizontal: number;
  vertical: number;
  depth: number;
}

const RADIUS = Math.max(...bugPoints.map((point) => Math.hypot(point[0], point[1], point[2])));
const MAX_FEATURED = 7;
const MIN_SPACING = 0.35;
const MAX_LINK = 0.28;
const LABEL_GAP_PX = 10;
const ACTIVE_GAP_PX = 18;
export const DRIFT_RADIANS = 0.38;

const getSpan = (values: number[]) => Math.max(...values) - Math.min(...values);
const getMiddle = (values: number[]) => (Math.min(...values) + Math.max(...values)) / 2;

const turnPoints = (roll: number) =>
  bugPoints.map((point) => ({
    horizontal: (point[2] * Math.cos(roll) - point[1] * Math.sin(roll)) / RADIUS,
    vertical: (point[1] * Math.cos(roll) + point[2] * Math.sin(roll)) / RADIUS,
    depth: -point[0] / RADIUS,
  }));

// The points move whenever bugs are added, so this finds the turn that lays the map widest.
const offCenter = Array.from({ length: 36 }, (_turn, index) => turnPoints((index * Math.PI) / 36))
  .map((points) => ({
    points,
    shape:
      getSpan(points.map((point) => point.horizontal)) /
      getSpan(points.map((point) => point.vertical)),
  }))
  .reduce((widest, turned) => (turned.shape > widest.shape ? turned : widest)).points;

const middle = {
  horizontal: getMiddle(offCenter.map((position) => position.horizontal)),
  vertical: getMiddle(offCenter.map((position) => position.vertical)),
  depth: getMiddle(offCenter.map((position) => position.depth)),
};
const positions = offCenter.map((position) => ({
  horizontal: position.horizontal - middle.horizontal,
  vertical: position.vertical - middle.vertical,
  depth: position.depth - middle.depth,
}));

const getDistance = (first: number, second: number) =>
  Math.hypot(
    positions[first].horizontal - positions[second].horizontal,
    positions[first].vertical - positions[second].vertical,
    positions[first].depth - positions[second].depth,
  );

export const edges = bugPoints.flatMap((point, index) => {
  const nearest = point[3];
  const isRepeated = nearest < index && bugPoints[nearest][3] === index;
  return isRepeated || getDistance(index, nearest) > MAX_LINK ? [] : [{ from: index, to: nearest }];
});

export const createBugScene = (matches: BugPreview[] = previews) => {
  const slugs = new Set(matches.map((bug) => bug.slug));
  const points = previews.map((bug, index) => ({ bug, index, left: 0, top: 0, depth: 0 }));
  const shown = points.filter((point) => slugs.has(point.bug.slug));
  const markers = new Map(shown.map((point) => [point.bug, point]));
  return { points, shown, markers };
};

export type BugScene = ReturnType<typeof createBugScene>;

export const getFeaturedBugs = (plot: BugScene): BugPreview[] => {
  const featured: BugScene["shown"] = [];
  const candidates = plot.shown
    .filter((point) => point.bug.logo)
    .sort((first, second) => second.bug.stars - first.bug.stars);
  for (const point of candidates) {
    if (featured.length === MAX_FEATURED) break;
    const isCrowded = featured.some(
      (other) =>
        other.bug.project === point.bug.project ||
        getDistance(other.index, point.index) < MIN_SPACING,
    );
    if (!isCrowded) featured.push(point);
  }
  return featured.map((point) => point.bug);
};

const project = (position: Position, rotation: Rotation) => {
  const cosine = Math.cos(rotation.yaw);
  const sine = Math.sin(rotation.yaw);
  const tilt = Math.sin(rotation.pitch);
  const level = Math.cos(rotation.pitch);
  const distance = position.depth * cosine - position.horizontal * sine;
  const depth = position.vertical * tilt + distance * level;
  const perspective = 1 / (1 - depth * 0.5);
  return {
    across: (position.horizontal * cosine + position.depth * sine) * perspective,
    down: (position.vertical * level - distance * tilt) * perspective,
    depth,
  };
};

const createLayout = (laid: Position[]) => {
  const drifted = [-DRIFT_RADIANS, 0, DRIFT_RADIANS].flatMap((yaw) =>
    laid.map((position) => project(position, { yaw, pitch: 0 })),
  );
  return {
    positions: laid,
    places: laid.map((position): Place => [position.horizontal, position.vertical, position.depth]),
    reach: {
      across: Math.max(...drifted.map((spot) => Math.abs(spot.across))),
      down: Math.max(...drifted.map((spot) => Math.abs(spot.down))),
    },
  };
};

export type BugLayout = ReturnType<typeof createLayout>;

export const WIDE_LAYOUT = createLayout(positions);
export const TALL_LAYOUT = createLayout(
  positions.map((position) => ({
    horizontal: -position.vertical,
    vertical: position.horizontal,
    depth: position.depth,
  })),
);

interface View {
  layout: BugLayout;
  width: number;
  height: number;
  rotation: Rotation;
}

export const projectBugs = (points: BugMarker[], view: View) => {
  const reach = view.layout.reach;
  const scale = Math.min((view.width * 0.43) / reach.across, (view.height * 0.48) / reach.down);
  const top = view.height * 0.5;
  const spots = view.layout.positions.map((position) => project(position, view.rotation));
  const across = spots.map((spot) => spot.across);
  // The map is lopsided, so the middle of what shows moves as it turns.
  const left = view.width / 2 - ((Math.min(...across) + Math.max(...across)) / 2) * scale;
  for (const [index, spot] of spots.entries()) {
    const point = points[index];
    point.left = left + spot.across * scale;
    point.top = top + spot.down * scale;
    point.depth = spot.depth;
  }
  return { scale, top, left };
};

interface Labels {
  plot: BugScene;
  featured: BugPreview[];
  hovered: BugPreview | undefined;
  labels: Map<BugPreview, HTMLAnchorElement>;
  width: number;
  height: number;
  isHidden: boolean;
}

export const placeLabels = (scene: Labels) => {
  const placed: { left: number; top: number }[] = [];
  const focus = scene.hovered && scene.plot.markers.get(scene.hovered);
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
    const left = clamp(point.left, inset, scene.width - inset);
    const gap = isActive ? ACTIVE_GAP_PX : LABEL_GAP_PX;
    const top = point.top + (isFeatured ? gap : -gap);
    const isVisible =
      !scene.isHidden &&
      (isActive ||
        (point.left > 0 &&
          point.left < scene.width &&
          point.top > 0 &&
          point.top < scene.height * 0.9 &&
          placed.every(
            (other) => Math.abs(other.top - top) > 30 || Math.abs(other.left - left) > 116,
          )));
    if (isVisible) placed.push({ left, top });
    label.style.transform = `translate(${left}px, ${top}px) translate(-50%, ${isFeatured ? 0 : -100}%)`;
    label.style.opacity = isVisible ? (isActive ? "1" : `${0.825 + point.depth * 0.175}`) : "0";
    label.style.pointerEvents = isVisible ? "auto" : "none";
  }
};
