import {
  brokenStates,
  edges,
  getPath,
  places,
  reachTimes,
  type SearchMode,
  testEdges,
} from "./state-space";

const MAX_PIXEL_RATIO = 2;
const CAMERA_DISTANCE = 4.2;
const MARGIN_PX = 12;
const MIN_REACH = 0.9;
const RADIANS_PER_PX = 1 / 180;
const START_TURN = { yaw: 0.35, pitch: -0.28 };
const DRIFT_RADIANS = 0.3;
const DRIFT_SECONDS = 24;
const GLIDE_WITHIN_MS = 100;
const REACH_SECONDS = 0.35;
const PULSE_SECONDS = 0.9;
const STATE_PX = 2.3;
const BROKEN_PX = 3.4;

interface Turn {
  yaw: number;
  pitch: number;
}

interface Spot {
  left: number;
  top: number;
  near: number;
}

interface ViewState {
  mode: SearchMode;
  hovered: number | undefined;
  isInView: boolean;
  isReduced: boolean;
}

interface Counts {
  reached: number;
  broken: number;
}

export const createStateSpaceView = (
  canvas: HTMLCanvasElement,
  initial: ViewState,
  onCount: (counts: Counts) => void,
) => {
  const context = canvas.getContext("2d");
  if (!context) return;

  let state = initial;
  let turn: Turn = { ...START_TURN };
  let glide: Turn = { yaw: 0, pitch: 0 };
  let draggedAt = 0;
  let isDragging = false;
  let clock = 0;
  let phase = 0;
  let pace = 0;
  let request = 0;
  let counted = -1;
  let spots: Spot[] = [];

  const getSpots = (width: number, height: number): Spot[] => {
    const yaw = turn.yaw + Math.sin(phase) * DRIFT_RADIANS;
    const projected = places.map((place) => {
      const turnedDepth = place.near * Math.cos(yaw) - place.across * Math.sin(yaw);
      const near = turnedDepth * Math.cos(turn.pitch) + place.down * Math.sin(turn.pitch);
      const zoom = CAMERA_DISTANCE / (CAMERA_DISTANCE - near);
      return {
        left: (place.across * Math.cos(yaw) + place.near * Math.sin(yaw)) * zoom,
        top: (place.down * Math.cos(turn.pitch) - turnedDepth * Math.sin(turn.pitch)) * zoom,
        near,
      };
    });
    const lefts = projected.map((spot) => spot.left);
    const tops = projected.map((spot) => spot.top);
    const [minLeft, maxLeft] = [Math.min(...lefts), Math.max(...lefts)];
    const [minTop, maxTop] = [Math.min(...tops), Math.max(...tops)];
    const scale = Math.min(
      (width / 2 - MARGIN_PX) / Math.max(MIN_REACH, (maxLeft - minLeft) / 2),
      (height / 2 - MARGIN_PX) / Math.max(MIN_REACH, (maxTop - minTop) / 2),
    );
    return projected.map((spot) => ({
      left: width / 2 + (spot.left - (minLeft + maxLeft) / 2) * scale,
      top: height / 2 + (spot.top - (minTop + maxTop) / 2) * scale,
      near: spot.near,
    }));
  };

  const count = (seconds: number) => {
    const times = reachTimes[state.mode];
    const reached = times.filter((time) => time <= seconds).length;
    if (reached === counted) return;
    counted = reached;
    onCount({
      reached,
      broken: [...brokenStates].filter((index) => times[index] <= seconds).length,
    });
  };

  const draw = () => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    const ratio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);

    const style = getComputedStyle(canvas);
    const ink = style.getPropertyValue("--foreground");
    const danger = style.getPropertyValue("--destructive");
    const paper = style.getPropertyValue("--background");
    const times = reachTimes[state.mode];
    const seconds = state.isReduced ? Infinity : clock;
    const getReach = (index: number) =>
      times[index] === Infinity
        ? 0
        : Math.min(1, Math.max(0, (seconds - times[index]) / REACH_SECONDS));
    const path = state.hovered === undefined ? [] : getPath(state.hovered);
    const pathStates = new Set(path);
    const rest = path.length > 0 ? 0.3 : 1;
    count(seconds);
    spots = getSpots(width, height);

    context.strokeStyle = ink;
    context.lineWidth = 0.75;
    for (const [index, edge] of edges.entries()) {
      const isTaken = state.mode === "check" || testEdges[index];
      const reach = isTaken ? Math.min(getReach(edge.from), getReach(edge.to)) : 0;
      const fade = 0.75 + (spots[edge.from].near + spots[edge.to].near) * 0.2;
      context.globalAlpha =
        Math.max(0.05, (0.06 + reach * (state.mode === "tests" ? 0.8 : 0.16)) * fade) * rest;
      context.beginPath();
      context.moveTo(spots[edge.from].left, spots[edge.from].top);
      context.lineTo(spots[edge.to].left, spots[edge.to].top);
      context.stroke();
    }

    if (state.hovered !== undefined) {
      context.globalAlpha = 1;
      context.lineWidth = 1.75;
      context.strokeStyle = brokenStates.has(state.hovered) ? danger : ink;
      context.beginPath();
      for (const index of path) context.lineTo(spots[index].left, spots[index].top);
      context.stroke();
    }

    const order = [...spots.keys()].sort((left, right) => spots[left].near - spots[right].near);
    for (const index of order) {
      const spot = spots[index];
      const reach = getReach(index);
      const isBroken = brokenStates.has(index) && reach > 0;
      const isOnPath = pathStates.has(index);
      const zoom = CAMERA_DISTANCE / (CAMERA_DISTANCE - spot.near);
      const radius = (isBroken ? BROKEN_PX : STATE_PX) * zoom * (isOnPath ? 1.5 : 1);
      context.beginPath();
      context.arc(spot.left, spot.top, radius + 1, 0, 2 * Math.PI);
      context.globalAlpha = 1;
      context.fillStyle = paper;
      context.fill();
      context.beginPath();
      context.arc(spot.left, spot.top, radius, 0, 2 * Math.PI);
      context.fillStyle = isBroken ? danger : ink;
      context.globalAlpha = isOnPath
        ? 1
        : (0.16 + reach * (0.62 + spot.near * 0.22)) * (isBroken ? Math.max(rest, 0.5) : rest);
      context.fill();
      const age = (seconds - times[index]) / PULSE_SECONDS;
      if (!isBroken || age < 0 || age >= 1) continue;
      context.beginPath();
      context.arc(spot.left, spot.top, radius + age * 14, 0, 2 * Math.PI);
      context.strokeStyle = danger;
      context.lineWidth = 1;
      context.globalAlpha = (1 - age) * 0.7;
      context.stroke();
    }
    context.globalAlpha = 1;
  };

  const run = () => {
    cancelAnimationFrame(request);
    draw();
    if (state.isReduced) return;
    let previous = performance.now();
    request = requestAnimationFrame(function step(now) {
      const seconds = Math.min(0.05, Math.max(0, now - previous) / 1000);
      previous = now;
      const isDrifting = state.isInView && !isDragging && state.hovered === undefined;
      const isGliding = !isDragging && Math.hypot(glide.yaw, glide.pitch) > 0.01;
      pace += (Number(isDrifting) - pace) * (1 - Math.exp(-seconds * 4));
      phase += (seconds * pace * 2 * Math.PI) / DRIFT_SECONDS;
      if (state.isInView) clock += seconds;
      if (isGliding) {
        const slowing = Math.exp(-seconds * 4);
        turn = { yaw: turn.yaw + glide.yaw * seconds, pitch: turn.pitch + glide.pitch * seconds };
        glide = { yaw: glide.yaw * slowing, pitch: glide.pitch * slowing };
      }
      draw();
      if (state.isInView || isGliding) request = requestAnimationFrame(step);
    });
  };

  return {
    draw,
    update: (next: ViewState) => {
      if (next.mode !== state.mode) clock = 0;
      state = next;
      run();
    },
    replay: () => {
      clock = 0;
      run();
    },
    pick: (left: number, top: number, within: number) => {
      let closest: number | undefined;
      let distance = within;
      for (const [index, spot] of spots.entries()) {
        const gap = Math.hypot(left - spot.left, top - spot.top);
        if (gap > distance) continue;
        closest = index;
        distance = gap;
      }
      return closest;
    },
    turnBy: (yaw: number, pitch: number) => {
      turn = { yaw: turn.yaw + yaw, pitch: turn.pitch + pitch };
      draw();
    },
    startDrag: (time: number) => {
      isDragging = true;
      draggedAt = time;
      glide = { yaw: 0, pitch: 0 };
      return turn;
    },
    drag: (start: Turn, across: number, down: number, time: number) => {
      const next = {
        yaw: start.yaw + across * RADIANS_PER_PX,
        pitch: start.pitch - down * RADIANS_PER_PX,
      };
      const seconds = Math.max(0.008, (time - draggedAt) / 1000);
      glide = {
        yaw: glide.yaw + ((next.yaw - turn.yaw) / seconds - glide.yaw) * 0.4,
        pitch: glide.pitch + ((next.pitch - turn.pitch) / seconds - glide.pitch) * 0.4,
      };
      draggedAt = time;
      turn = next;
      draw();
    },
    endDrag: (time: number) => {
      isDragging = false;
      if (state.isReduced || time - draggedAt > GLIDE_WITHIN_MS) glide = { yaw: 0, pitch: 0 };
      run();
    },
    dispose: () => cancelAnimationFrame(request),
  };
};

export type StateSpaceView = NonNullable<ReturnType<typeof createStateSpaceView>>;
