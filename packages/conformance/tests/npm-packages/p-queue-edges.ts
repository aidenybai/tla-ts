import { AsyncLocalStorage } from "node:async_hooks";
import PQueue, { PriorityQueue } from "p-queue";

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

const getFailure = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return "none";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};

const isRefused = (create: () => unknown) => {
  try {
    create();
    return false;
  } catch (error) {
    return error instanceof TypeError || error instanceof ReferenceError;
  }
};

const checkSkippedTask = async (isStrict: boolean) => {
  const queue = new PQueue({
    intervalCap: 1,
    interval: INTERVAL,
    strict: isStrict,
    autoStart: false,
  });
  const controller = new AbortController();
  controller.signal.addEventListener("abort", () => queue.start());
  const starts: number[] = [];
  const skipped = getFailure(queue.add(() => "never", { signal: controller.signal }));
  void queue.add(() => starts.push(now - START));
  void queue.add(() => starts.push(now - START));
  controller.abort(new Error("skipped"));
  await passTime();
  return (await skipped) === "skipped" && starts.join() === "0,100";
};

const checkUnlimitedSkip = async () => {
  const queue = new PQueue({ autoStart: false });
  const controller = new AbortController();
  controller.signal.addEventListener("abort", () => queue.start());
  const skipped = getFailure(queue.add(() => "never", { signal: controller.signal }));
  const next = queue.add(() => "ran");
  controller.abort(new Error("skipped"));
  await passTime();
  return (await skipped) === "skipped" && (await next) === "ran";
};

const checkResume = async () => {
  const queue = new PQueue({ intervalCap: 1, interval: INTERVAL });
  await queue.add(() => 1);
  await settle();
  const failure = getFailure(queue.add(() => "never"));
  const isWaiting = queue.size === 1 && timers.length === 1;
  queue.clear();
  const isStopped = timers.length === 0;
  await passTime();
  return isWaiting && isStopped && (await failure) === "The queue was cleared";
};

const checkSyncThrow = async () => {
  const queue = new PQueue({ concurrency: 1 });
  const events: string[] = [];
  queue.addEventListener("active", () => events.push("active"));
  queue.addEventListener("error", (event) => events.push(String(event.detail)));
  const failure = getFailure(
    queue.add(() => {
      throw new Error("at once");
    }),
  );
  events.push("added");
  await passTime();
  return (await failure) === "at once" && events.join() === "active,added,Error: at once";
};

const checkAbortWithTimeout = async () => {
  const queue = new PQueue({ timeout: 50 });
  const controller = new AbortController();
  const failure = getFailure(queue.add(() => sleep(200), { signal: controller.signal }));
  addTimer(() => controller.abort(new Error("stopped")), 20, 0);
  let end = 0;
  void failure.then(() => (end = now - START));
  await passTime();
  return (await failure) === "stopped" && end === 20;
};

const checkClear = async () => {
  const queue = new PQueue({ intervalCap: 1, interval: INTERVAL });
  const events: string[] = [];
  queue.addEventListener("rateLimitCleared", () => events.push("cleared"));
  queue.clear();
  const controller = new AbortController();
  void queue.add(() => 1);
  const failure = getFailure(queue.add(() => "never", { signal: controller.signal }));
  await settle();
  const isLimited = queue.isRateLimited;
  queue.pause();
  void queue.add(() => "never").catch(() => {});
  queue.clear();
  controller.abort();
  const isEmpty = queue.size === 0 && !queue.isRateLimited && events.join() === "cleared";
  const time = now;
  await passTime();
  return isLimited && isEmpty && time === START && (await failure) === "The queue was cleared";
};

const checkClearOnAdd = async () => {
  const queue = new PQueue({ autoStart: false });
  queue.addEventListener("add", () => queue.clear(), { once: true });
  const failure = getFailure(queue.add(() => "never"));
  return (await failure) === "The queue was cleared" && queue.size === 0;
};

const checkPausedWindow = async () => {
  const queue = new PQueue({ intervalCap: 1, interval: INTERVAL, concurrency: 2 });
  const starts: number[] = [];
  const add = () => void queue.add(() => starts.push(now - START));
  add();
  add();
  queue.pause();
  addTimer(() => queue.start(), 350, 0);
  await passTime();
  const isSame = queue.start() === queue;
  return isSame && starts.join() === "0,350" && !queue.isRateLimited;
};

const checkWaits = async () => {
  const queue = new PQueue({ intervalCap: 1, interval: INTERVAL });
  const events: string[] = [];
  const note = (name: string) => () => events.push(`${name} ${now - START}`);
  void queue.add(() => sleep(30));
  void queue.add(() => sleep(30));
  void queue.onPendingZero().then(note("zero"));
  await settle();
  void queue.onRateLimit().then(note("limit"));
  void queue.onIdle().then(note("idle"));
  await passTime();
  return events.join() === "limit 0,zero 30,idle 130";
};

const checkCompaction = () => {
  const queue = new PriorityQueue();
  const order: number[] = [];
  const push = (value: number, priority: number) =>
    queue.enqueue(
      async () => {
        order.push(value);
      },
      { id: String(value), priority },
    );
  const pull = (count: number) => {
    for (let index = 0; index < count; index++) void queue.dequeue()?.();
  };
  for (let value = 0; value < 210; value++) push(value, 0);
  pull(3);
  push(300, 1);
  queue.setPriority("300", 1);
  queue.remove("none");
  queue.remove("300");
  pull(207);
  queue.enqueue(async () => {});
  const isMissing = isRefused(() => queue.setPriority("none", 1));
  return (
    isMissing &&
    queue.size === 1 &&
    order.join() === Array.from({ length: 210 }, (_value, index) => index).join()
  );
};

const checkStrictTicks = async () => {
  const queue = new PQueue({ intervalCap: 102, interval: INTERVAL, strict: true });
  const starts: number[] = [];
  const add = (count: number) => {
    for (let index = 0; index < count; index++) void queue.add(() => starts.push(now - START));
  };
  add(101);
  addTimer(() => add(3), 50, 0);
  await passTime();
  const getCount = (time: number) => starts.filter((start) => start === time).length;
  return getCount(0) === 101 && getCount(50) === 1 && getCount(100) === 2;
};

class FirstFirst {
  tasks: { id: string | undefined; run: () => Promise<unknown> }[] = [];
  get size() {
    return this.tasks.length;
  }
  filter() {
    return this.tasks.map((task) => task.run);
  }
  dequeue() {
    return this.tasks.shift()?.run;
  }
  enqueue(run: () => Promise<unknown>, options?: { id?: string }) {
    this.tasks.push({ id: options?.id, run });
  }
  setPriority() {}
  remove(idOrRun: unknown) {
    this.tasks = this.tasks.filter((task) => task.id !== idOrRun);
  }
}

const checkRemoveById = async () => {
  const queue = new PQueue({ autoStart: false, queueClass: FirstFirst });
  const controller = new AbortController();
  let order = "";
  void queue.add(() => (order += "a"));
  const failure = getFailure(
    queue.add(() => (order += "b"), { id: "b", signal: controller.signal }),
  );
  void queue.add(() => (order += "c"));
  controller.abort(new Error("removed"));
  queue.start();
  await passTime();
  return (await failure) === "removed" && order === "ac";
};

const storage = new AsyncLocalStorage<string>();

const checkContext = async () => {
  const queue = new PQueue({ concurrency: 1, autoStart: false });
  const seen: string[] = [];
  for (const name of ["a", "b"]) {
    storage.run(name, () => void queue.add(() => seen.push(storage.getStore() ?? "none")));
  }
  storage.run("start", () => queue.start());
  await passTime();
  return seen.join() === "a,b";
};

const checkLimits = () => {
  const longest = 2 ** 31 - 1;
  return (
    isRefused(() => new PQueue({ intervalCap: 1, interval: longest + 1 })) &&
    isRefused(() => new PQueue({ interval: 1, strict: true })) &&
    isRefused(() => new PQueue({ timeout: longest + 1 })) &&
    new PQueue({ interval: longest + 1 }).size === 0 &&
    new PQueue({ timeout: longest }).timeout === longest
  );
};

const CHECKS = [
  () => checkSkippedTask(false),
  () => checkSkippedTask(true),
  checkUnlimitedSkip,
  checkResume,
  checkSyncThrow,
  checkAbortWithTimeout,
  checkClear,
  checkClearOnAdd,
  checkPausedWindow,
  checkWaits,
  checkCompaction,
  checkStrictTicks,
  checkRemoveById,
  checkContext,
  checkLimits,
];

let position = 0;
let isEdgeRight = true;

export const checkNext = async () => {
  isEdgeRight = await CHECKS[position]();
  position = (position + 1) % CHECKS.length;
};

export const isEdgeKept = () => isEdgeRight;

export const isPositionKnown = () => position < CHECKS.length;
