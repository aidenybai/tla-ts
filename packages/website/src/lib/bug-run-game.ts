import { previews } from "virtual:bug-map";
import { createRun, getLevel, type Run, stepRun } from "./bug-run";
import { createRunInput } from "./bug-run-input";
import { createRunRenderer } from "./bug-run-renderer";
import { createRunSound } from "./bug-run-sound";
import { createRunView } from "./bug-run-view";
import { clamp } from "./sandbox-figure";
import type { BugPreview } from "./site-data";

const FOUND_KEY = "bug-run-found";
const BEST_KEY = "bug-run-best";
const GOLD_STARS = 20_000;
const STEP_SECONDS = 1 / 120;
const MAX_FRAME_SECONDS = 0.05;
const OVER_LIGHT = 0.42;
const FALL_PACE = 0.75;

export interface RunResults {
  bugs: BugPreview[];
  score: number;
  best: number;
  isBest: boolean;
  level: number;
  /** How many different bugs this browser has found over every run. */
  total: number;
}

interface GameEvents {
  onFrame: (run: Run) => void;
  onCatch: (bug: BugPreview, points: number, isGold: boolean) => void;
  onLevel: (level: number) => void;
  onOver: (results: RunResults) => void;
}

const readFound = () => new Set((localStorage.getItem(FOUND_KEY) ?? "").split(" "));

const getQueues = (found: Set<string>) => {
  const bugs = previews
    .map((bug, index) => ({ bug, index, rank: Math.random() - Number(found.has(bug.slug)) }))
    .toSorted((first, second) => second.rank - first.rank);
  return Map.groupBy(bugs, (entry) => (entry.bug.stars >= GOLD_STARS ? "gold" : "bug"));
};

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
  let queues = getQueues(readFound());
  let caught: BugPreview[] = [];
  let lit = new Set<number>();
  let light = 1;
  let unstepped = 0;
  let previous = performance.now();
  let request = 0;

  const start = () => {
    const found = readFound();
    run = createRun(Math.random);
    queues = getQueues(found);
    caught = [];
    lit = new Set(previews.flatMap((bug, index) => (found.has(bug.slug) ? [index] : [])));
    unstepped = 0;
  };

  const finish = () => {
    const found = readFound();
    for (const bug of caught) found.add(bug.slug);
    localStorage.setItem(FOUND_KEY, [...found].join(" "));
    const score = Math.floor(run.score);
    const best = Number(localStorage.getItem(BEST_KEY) ?? 0);
    localStorage.setItem(BEST_KEY, String(Math.max(best, score)));
    events.onOver({
      bugs: caught,
      score,
      best,
      isBest: score > best,
      level: getLevel(run.distance) + 1,
      total: previews.filter((bug) => found.has(bug.slug)).length,
    });
  };

  const catchBug = () => {
    const isGold = run.taken.at(-1)?.kind === "gold";
    const queue = queues.get(isGold ? "gold" : "bug") ?? [];
    const entry = queue[caught.length % queue.length];
    lit.add(entry.index);
    caught = [...caught, entry.bug];
    events.onCatch(entry.bug, (isGold ? 100 : 20) * run.combo, isGold);
  };

  const drawFrame = (now: number) => {
    const seconds = clamp((now - previous) / 1000, 0, MAX_FRAME_SECONDS);
    previous = now;
    const didEnd = run.status === "over";
    const held = input.read(now);
    const pace = run.status === "falling" ? FALL_PACE : 1;
    for (unstepped += seconds * pace; unstepped >= STEP_SECONDS; unstepped -= STEP_SECONDS)
      stepRun(run, held, STEP_SECONDS);
    view.react(run);
    for (const event of run.events) {
      sound.play(event, run.combo);
      if (event === "catch") catchBug();
      if (event === "level") events.onLevel(getLevel(run.distance) + 1);
    }
    run.events = [];
    if (run.status === "running")
      sound.keepBeat(
        clamp(run.combo / 9 + run.distance / 2000 + Number(run.boostLeft > 0) * 0.4, 0, 1),
      );
    if (run.status === "over" && !didEnd) finish();
    light += ((run.status === "over" ? OVER_LIGHT : 1) - light) * (1 - Math.exp(-seconds * 6));
    events.onFrame(run);
    view.draw(run, lit, seconds, light);
    request = requestAnimationFrame(drawFrame);
  };

  start();
  request = requestAnimationFrame(drawFrame);
  return {
    input,
    restart: () => {
      start();
      view.restart();
    },
    setMuted: sound.setMuted,
    resumeSound: sound.resume,
    dispose: () => {
      cancelAnimationFrame(request);
      sound.close();
    },
  };
};

export type BugRunGame = NonNullable<ReturnType<typeof createBugRunGame>>;
