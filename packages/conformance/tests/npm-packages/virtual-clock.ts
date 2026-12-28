interface Timer {
  id: number;
  at: number;
  every: number;
  run: () => void;
}

const START = 1000;

let now = START;
let timers: Timer[] = [];
let ids = 0;

const addRepeatedTimer = (run: () => void, delay: number, every: number) => {
  ids += 1;
  timers.push({ id: ids, at: now + delay, every, run });
  return ids;
};

const removeTimer = (id: number) => {
  timers = timers.filter((timer) => timer.id !== id);
};

export const addTimer = (run: () => void, delay: number) => addRepeatedTimer(run, delay, 0);

export const countTimers = () => timers.length;

export const getElapsed = () => now - START;

export const settle = async () => {
  for (let tick = 0; tick < 12; tick++) await Promise.resolve();
};

export const passTime = async () => {
  await settle();
  while (timers.length > 0) {
    const next = timers.toSorted((left, right) => left.at - right.at || left.id - right.id)[0];
    now = next.at;
    if (next.every === 0) removeTimer(next.id);
    else next.at += next.every;
    next.run();
    await settle();
  }
  now = START;
  ids = 0;
};

export const sleep = (delay: number) =>
  new Promise<void>((resolve) => {
    addTimer(resolve, delay);
  });

Date.now = () => now;
Object.assign(globalThis, {
  setTimeout: addTimer,
  setInterval: (run: () => void, delay: number) => addRepeatedTimer(run, delay, delay),
  clearTimeout: removeTimer,
  clearInterval: removeTimer,
});
