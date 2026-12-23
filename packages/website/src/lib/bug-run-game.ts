import { previews } from "virtual:bug-map";
import { createRun, stepRun } from "./bug-run";
import { createRunInput } from "./bug-run-input";
import { createRunRenderer } from "./bug-run-renderer";
import { createRunSound } from "./bug-run-sound";
import { createRunView } from "./bug-run-view";
import { clamp } from "./sandbox-figure";
import type { BugPreview } from "./site-data";

const FOUND_KEY = "bug-run-found";
const STEP_SECONDS = 1 / 120;
const MAX_FRAME_SECONDS = 0.05;
const OVER_LIGHT = 0.3;

export interface RunResults {
  bugs: BugPreview[];
  meters: number;
  /** How many different bugs this browser has found over every run. */
  total: number;
}

interface GameEvents {
  onMove: (meters: number) => void;
  onCatch: (bug: BugPreview) => void;
  onOver: (results: RunResults) => void;
}

const readFound = () => new Set((localStorage.getItem(FOUND_KEY) ?? "").split(" "));

const getQueue = (found: Set<string>) =>
  previews
    .map((bug, index) => ({
      bug,
      index,
      rank: Math.random() ** (1 / Math.log10(bug.stars + 10) ** 3) - Number(found.has(bug.slug)),
    }))
    .toSorted((first, second) => second.rank - first.rank);

export const createBugRunGame = (
  canvas: HTMLCanvasElement,
  isReduced: boolean,
  events: GameEvents,
) => {
  const renderer = createRunRenderer(canvas);
  if (!renderer) return;
  const input = createRunInput();
  const sound = createRunSound();
  const view = createRunView(renderer, isReduced);
  let run = createRun(Math.random);
  let queue = getQueue(readFound());
  let lit = new Set<number>();
  let light = 1;
  let unstepped = 0;
  let previous = performance.now();
  let request = 0;

  const start = () => {
    const found = readFound();
    run = createRun(Math.random);
    queue = getQueue(found);
    lit = new Set(queue.flatMap((entry) => (found.has(entry.bug.slug) ? [entry.index] : [])));
    unstepped = 0;
  };

  const finish = () => {
    const bugs = queue.slice(0, run.caught.length).map((entry) => entry.bug);
    const found = readFound();
    for (const bug of bugs) found.add(bug.slug);
    localStorage.setItem(FOUND_KEY, [...found].join(" "));
    events.onOver({
      bugs,
      meters: Math.floor(run.distance),
      total: previews.filter((bug) => found.has(bug.slug)).length,
    });
  };

  const drawFrame = (now: number) => {
    const seconds = clamp((now - previous) / 1000, 0, MAX_FRAME_SECONDS);
    previous = now;
    const didEnd = run.status === "over";
    const held = input.read(now);
    for (unstepped += seconds; unstepped >= STEP_SECONDS; unstepped -= STEP_SECONDS)
      stepRun(run, held, STEP_SECONDS);
    for (const event of run.events) {
      sound.play(event, run.caught.length - 1);
      if (event !== "catch") continue;
      const entry = queue[run.caught.length - 1];
      lit.add(entry.index);
      view.burst(run);
      events.onCatch(entry.bug);
    }
    run.events = [];
    if (run.status === "running") sound.keepBeat(run.distance);
    if (run.status === "over" && !didEnd) finish();
    light += ((run.status === "over" ? OVER_LIGHT : 1) - light) * (1 - Math.exp(-seconds * 6));
    events.onMove(Math.floor(run.distance));
    view.draw(run, lit, seconds, light);
    request = requestAnimationFrame(drawFrame);
  };

  start();
  request = requestAnimationFrame(drawFrame);
  return {
    input,
    start,
    setMuted: sound.setMuted,
    resumeSound: sound.resume,
    dispose: () => {
      cancelAnimationFrame(request);
      sound.close();
    },
  };
};

export type BugRunGame = NonNullable<ReturnType<typeof createBugRunGame>>;
