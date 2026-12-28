import { getCountFormation } from "./bug-count";
import { createLight } from "./bug-map-light";
import { createRenderer } from "./bug-map-renderer";
import {
  type BugLayout,
  type BugScene,
  createBugScene,
  DRIFT_RADIANS,
  edges,
  getFeaturedBugs,
  type Place,
  placeLabels,
  projectBugs,
} from "./bug-map";
import type { BugPreview } from "./site-data";

const MAX_PIXEL_RATIO = 2;
const FEATURED_SIZE = 2;
const FOCUS_SIZE = 2.2;
const MATCH_SIZE = 1.35;
const IGNITION_SPEED = 1.3;
const IGNITED = 4;
const DRIFT_SECONDS = 26;
const GATHER_SECONDS = 0.8;
const HOLD_SECONDS = 1.6;
const SCATTER_SECONDS = 1;
const COUNT_SECONDS = GATHER_SECONDS + HOLD_SECONDS + SCATTER_SECONDS;
const RADIANS_PER_PX = 1 / 180;
const GLIDE_WITHIN_MS = 100;
const DARK_PAPER: Place = [0.039, 0.039, 0.039];
const LIGHT_PAPER: Place = [1, 1, 1];

interface BugMapState {
  plot: BugScene;
  featured: BugPreview[];
  hovered: BugPreview | undefined;
  isInView: boolean;
  isReduced: boolean;
}

interface Turn {
  yaw: number;
  pitch: number;
}

const getGather = (seconds: number) =>
  seconds < GATHER_SECONDS + HOLD_SECONDS
    ? Math.min(1, seconds / GATHER_SECONDS)
    : Math.max(0, (COUNT_SECONDS - seconds) / SCATTER_SECONDS);

export const createBugMapView = (
  canvas: HTMLCanvasElement,
  labels: Map<BugPreview, HTMLAnchorElement>,
  layout: BugLayout,
  initial: BugMapState,
  isCounting: boolean,
) => {
  const gl = canvas.getContext("webgl2");
  if (!gl) return;

  const places = layout.places;
  let state = initial;
  const whole = createBugScene();
  const stops = getFeaturedBugs(whole).flatMap((bug) => whole.markers.get(bug) ?? []);
  const light = createLight(stops.map((stop) => places[stop.index]));
  const formation =
    isCounting && !initial.isReduced ? getCountFormation(places, layout.reach.across) : undefined;
  let render = createRenderer(gl, places, edges, light.route, formation);
  const looks = Float32Array.from({ length: places.length * 2 }, () => 1);
  let rotation: Turn = { yaw: 0, pitch: 0 };
  let glide: Turn = { yaw: 0, pitch: 0 };
  let draggedAt = 0;
  let isDragging = false;
  let clock = formation ? IGNITED / IGNITION_SPEED : 0;
  let countedFor = formation ? 0 : COUNT_SECONDS;
  let dim = 1;
  let pace = 0;
  let phase = 0;
  let request = 0;

  const getLook = (bug: BugPreview, isSearching: boolean) => {
    if (bug === state.hovered) return [1.6, FOCUS_SIZE];
    if (!state.plot.markers.has(bug)) return [0, 1];
    if (state.featured.includes(bug)) return [1, FEATURED_SIZE];
    return [1, isSearching ? MATCH_SIZE : 1];
  };

  const settle = (share: number) => {
    const isSearching = state.plot.shown.length < state.plot.points.length;
    let gap = 0;
    for (const point of state.plot.points) {
      for (const [offset, value] of getLook(point.bug, isSearching).entries()) {
        const slot = point.index * 2 + offset;
        const change = value - looks[slot];
        looks[slot] += change * share;
        gap = Math.max(gap, Math.abs(change));
      }
    }
    const change = (state.hovered ? 0.55 : 1) - dim;
    dim += change * share;
    return Math.max(gap, Math.abs(change)) < 0.01;
  };

  const draw = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    const ratio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    const isDark = canvas.closest(".dark") !== null;
    const isSearching = state.plot.shown.length < state.plot.points.length;
    const focus = state.hovered && state.plot.markers.get(state.hovered);
    const now = light.getLight(clock);
    const gather = getGather(countedFor);
    render({
      ...projectBugs(state.plot.points, { layout, width, height, rotation }),
      ...rotation,
      width,
      height,
      ignition: state.isReduced ? IGNITED : clock * IGNITION_SPEED,
      ripple: now.ripple,
      head: {
        ...now.head,
        power: state.isReduced || isSearching || gather > 0 ? 0 : now.head.power,
      },
      isDark,
      paper: isDark ? DARK_PAPER : LIGHT_PAPER,
      dim,
      states: looks,
      focus: focus ? focus.index : -1,
      gather,
    });
    placeLabels({
      plot: state.plot,
      featured: state.featured,
      hovered: state.hovered,
      labels,
      width,
      height,
      isHidden: gather > 0.2,
    });
  };

  const run = () => {
    cancelAnimationFrame(request);
    if (state.isReduced) {
      settle(1);
      draw();
      return;
    }
    let previous = performance.now();
    request = requestAnimationFrame(function step(now) {
      const seconds = Math.min(0.05, Math.max(0, now - previous) / 1000);
      previous = now;
      const isTurning = state.isInView && !isDragging && !state.hovered;
      const isIgniting = state.isInView && clock * IGNITION_SPEED < 2.4;
      const isCounted = countedFor >= COUNT_SECONDS;
      if (state.isInView) countedFor += seconds;
      const isGliding = !isDragging && Math.hypot(glide.yaw, glide.pitch) > 0.01;
      pace += (Number(isTurning) - pace) * (1 - Math.exp(-seconds * (isTurning ? 3 : 6)));
      const nextPhase = phase + (seconds * pace * 2 * Math.PI) / DRIFT_SECONDS;
      rotation.yaw += DRIFT_RADIANS * (Math.sin(nextPhase) - Math.sin(phase));
      phase = nextPhase;
      clock += seconds * (isIgniting ? 1 : pace);
      if (isGliding) {
        const slowing = Math.exp(-seconds * 4);
        rotation.yaw += glide.yaw * seconds;
        rotation.pitch += glide.pitch * seconds;
        glide = { yaw: glide.yaw * slowing, pitch: glide.pitch * slowing };
      }
      const isSettled = settle(1 - Math.exp(-seconds * 12));
      draw();
      if (
        isTurning ||
        isIgniting ||
        (state.isInView && !isCounted) ||
        isGliding ||
        pace > 0.01 ||
        !isSettled
      )
        request = requestAnimationFrame(step);
    });
  };

  const turnTo = (next: Turn) => {
    rotation = next;
    draw();
  };

  const restore = () => {
    render = createRenderer(gl, places, edges, light.route, formation);
    draw();
  };
  const keepContext = (event: Event) => event.preventDefault();
  canvas.addEventListener("webglcontextlost", keepContext);
  canvas.addEventListener("webglcontextrestored", restore);

  return {
    draw,
    update: (next: BugMapState) => {
      state = next;
      draw();
      run();
    },
    turnBy: (yaw: number, pitch: number) =>
      turnTo({ yaw: rotation.yaw + yaw, pitch: rotation.pitch + pitch }),
    reset: () => {
      glide = { yaw: 0, pitch: 0 };
      pace = 0;
      phase = 0;
      turnTo({ yaw: 0, pitch: 0 });
    },
    startDrag: (time: number) => {
      isDragging = true;
      draggedAt = time;
      glide = { yaw: 0, pitch: 0 };
      pace = 0;
      return { ...rotation };
    },
    drag: (start: Turn, across: number, down: number, time: number) => {
      const next = {
        yaw: start.yaw + across * RADIANS_PER_PX,
        pitch: start.pitch - down * RADIANS_PER_PX,
      };
      const seconds = Math.max(0.008, (time - draggedAt) / 1000);
      glide = {
        yaw: glide.yaw + ((next.yaw - rotation.yaw) / seconds - glide.yaw) * 0.4,
        pitch: glide.pitch + ((next.pitch - rotation.pitch) / seconds - glide.pitch) * 0.4,
      };
      draggedAt = time;
      turnTo(next);
    },
    endDrag: (time: number) => {
      isDragging = false;
      if (state.isReduced || time - draggedAt > GLIDE_WITHIN_MS) glide = { yaw: 0, pitch: 0 };
      run();
    },
    dispose: () => {
      cancelAnimationFrame(request);
      canvas.removeEventListener("webglcontextlost", keepContext);
      canvas.removeEventListener("webglcontextrestored", restore);
    },
  };
};

export type BugMapView = NonNullable<ReturnType<typeof createBugMapView>>;
