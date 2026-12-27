import PQueue from "p-queue";

interface Timer {
  id: number;
  at: number;
  every: number;
  run: () => void;
}

const START = 1000;
const INTERVAL = 100;

let now = START;
let timers: Timer[] = [];
let ids = 0;

const addTimer = (run: () => void, delay: number, every: number) => {
  ids += 1;
  timers.push({ id: ids, at: now + delay, every, run });
  return ids;
};

const removeTimer = (id: number) => {
  timers = timers.filter((timer) => timer.id !== id);
};

Date.now = () => now;
Object.assign(globalThis, {
  setTimeout: (run: () => void, delay: number) => addTimer(run, delay, 0),
  setInterval: (run: () => void, delay: number) => addTimer(run, delay, delay),
  clearTimeout: removeTimer,
  clearInterval: removeTimer,
});

const settle = async () => {
  for (let tick = 0; tick < 12; tick++) await Promise.resolve();
};

const passTime = async () => {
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

const sleep = (delay: number) =>
  new Promise<void>((resolve) => {
    addTimer(resolve, delay, 0);
  });

let cap: 1 | 2 | 3 = 1;
let isStrict = false;
let starts = "";
let isRateRight = true;
let isFeatureRight = true;

export const setRate = (nextCap: 1 | 2 | 3, isNextStrict: boolean) => {
  cap = nextCap;
  isStrict = isNextStrict;
  starts = "";
};

const predictStarts = (arrivals: readonly number[]) => {
  const times: number[] = [];
  for (const arrival of arrivals) {
    const getWindow = (time: number) => Math.floor(time / INTERVAL);
    let time = Math.max(arrival, times.at(-1) ?? 0);
    const isFull = () =>
      times.filter((start) =>
        isStrict ? time - start < INTERVAL : getWindow(start) === getWindow(time),
      ).length >= cap;
    while (isFull()) time += 10;
    times.push(time);
  }
  return times.join();
};

export const run = async (gap: 0 | 30 | 90) => {
  const queue = new PQueue({ intervalCap: cap, interval: INTERVAL, strict: isStrict });
  const times: number[] = [];
  const add = () => void queue.add(() => times.push(now - START));
  add();
  addTimer(
    () => {
      for (let index = 0; index < 4; index++) add();
    },
    gap,
    0,
  );
  await passTime();
  starts = times.join();
  isRateRight =
    starts === predictStarts([0, gap, gap, gap, gap]) && queue.size === 0 && queue.pending === 0;
};

export const isRateKept = () => isRateRight;

export const isEachTaskStarted = () => starts === "" || starts.split(",").length === 5;

const getStarts = async (isCarried: boolean) => {
  const queue = new PQueue({
    intervalCap: 1,
    interval: INTERVAL,
    carryoverIntervalCount: isCarried,
  });
  const times: number[] = [];
  for (let index = 0; index < 3; index++) {
    void queue.add(() => {
      times.push(now - START);
      return sleep(150);
    });
  }
  await passTime();
  return times.join();
};

const checkRateEvents = async () => {
  const queue = new PQueue({ intervalCap: 1, interval: INTERVAL });
  const events: string[] = [];
  queue.addEventListener("rateLimit", () => events.push(`limit ${now - START}`));
  queue.addEventListener("rateLimitCleared", () => events.push(`cleared ${now - START}`));
  void queue.onRateLimit().then(() => events.push("onRateLimit"));
  void queue.add(() => 1);
  void queue.add(() => 2);
  await settle();
  const isLimited = queue.isRateLimited && queue.isSaturated;
  void queue.onRateLimitCleared().then(() => events.push("onRateLimitCleared"));
  await passTime();
  return `${isLimited} ${queue.isRateLimited} ${events.join()}`;
};

const checkTimeouts = async () => {
  const queue = new PQueue({ timeout: 50 });
  const ends: string[] = [];
  const add = (name: string, delay: number, timeout?: number) =>
    queue
      .add(() => sleep(delay), timeout === undefined ? {} : { timeout })
      .then(
        () => ends.push(`${name} done ${now - START}`),
        (error: unknown) =>
          ends.push(`${name} ${error instanceof Error ? error.name : ""} ${now - START}`),
      );
  void add("a", 40);
  void add("b", 70);
  void add("c", 70, 90);
  queue.timeout = undefined;
  void add("d", 200);
  addTimer(
    () => ends.push(`left ${queue.runningTasks.map((task) => task.timeoutRemaining).join()}`),
    10,
    0,
  );
  await passTime();
  return ends.join();
};

class LastFirst {
  #tasks: (() => Promise<unknown>)[] = [];
  get size() {
    return this.#tasks.length;
  }
  filter() {
    return this.#tasks;
  }
  dequeue() {
    return this.#tasks.pop();
  }
  enqueue(task: () => Promise<unknown>) {
    this.#tasks.push(task);
  }
  setPriority() {}
  remove() {}
}

const checkQueueClass = async () => {
  const queue = new PQueue({ concurrency: 1, autoStart: false, queueClass: LastFirst });
  let order = "";
  for (const name of ["a", "b", "c"]) void queue.add(() => (order += name));
  queue.start();
  await passTime();
  return order;
};

export const readFeatures = async () => {
  isFeatureRight =
    (await getStarts(false)) === "0,100,200" &&
    (await getStarts(true)) === "0,200,400" &&
    (await checkRateEvents()) === "true false limit 0,onRateLimit,cleared 100,onRateLimitCleared" &&
    (await checkTimeouts()) === "left 40,40,80,,a done 40,b TimeoutError 50,c done 70,d done 200" &&
    (await checkQueueClass()) === "cba";
};

export const isFeatureKept = () => isFeatureRight;
