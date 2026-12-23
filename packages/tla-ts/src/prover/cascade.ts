const SPARE_DELAY_MS = 500;

export interface Slots {
  take: (use: "obligation" | "spare") => Promise<void>;
  release: () => void;
}

interface CascadeOptions<Step, Result> {
  slots: Slots;
  steps: readonly Step[];
  shouldStart: (step: Step) => boolean;
  start: (step: Step, signal: AbortSignal) => Promise<Result>;
}

interface StartedStep<Result> {
  result: Promise<Result>;
  isHoldingSlot: boolean;
}

export const createSlots = (count: number): Slots => {
  let free = count;
  const waiting: Record<"obligation" | "spare", (() => void)[]> = { obligation: [], spare: [] };
  return {
    take: (use) => {
      if (free === 0) return new Promise((resolve) => waiting[use].push(resolve));
      free--;
      return Promise.resolve();
    },
    release: () => {
      const next = waiting.obligation.shift() ?? waiting.spare.shift();
      if (next === undefined) free++;
      else next();
    },
  };
};

export const openCascade = <Step, Result>(options: CascadeOptions<Step, Result>) => {
  const finished = new AbortController();
  const started = new Map<Step, StartedStep<Result>>();
  const start = (step: Step, isHoldingSlot: boolean) => {
    const startedStep = { result: options.start(step, finished.signal), isHoldingSlot };
    started.set(step, startedStep);
    return startedStep;
  };
  const freeSlot = (step: StartedStep<Result>) => {
    if (step.isHoldingSlot) options.slots.release();
    step.isHoldingSlot = false;
  };
  const startSpares = async () => {
    for (const step of options.steps.slice(1)) {
      await options.slots.take("spare");
      if (finished.signal.aborted) return options.slots.release();
      if (started.has(step) || !options.shouldStart(step)) options.slots.release();
      else {
        const spare = start(step, true);
        const free = () => freeSlot(spare);
        spare.result.then(free, free);
      }
    }
  };
  // HACK: most proofs end sooner, and starting another prover for each would slow the rest down.
  const timer = setTimeout(() => void startSpares(), SPARE_DELAY_MS);
  return {
    run: (step: Step) => {
      const running = started.get(step) ?? start(step, false);
      freeSlot(running);
      return running.result;
    },
    close: () => {
      clearTimeout(timer);
      finished.abort();
    },
  };
};
