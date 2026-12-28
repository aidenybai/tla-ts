import PQueue, { PriorityQueue, TimeoutError } from "p-queue";

type Priority = 0 | 1 | 2;

const NOW = 1000;

Date.now = () => NOW;

let concurrency: 1 | 2 | 3 = 2;
let started = "";
let peak = 0;
let isRunRight = true;
let isChangeRight = true;
let isFeatureRight = true;

export const setConcurrency = (next: 1 | 2 | 3) => {
  concurrency = next;
  started = "";
  peak = 0;
};

const waitTicks = async (count: number) => {
  for (let tick = 0; tick < count; tick++) await Promise.resolve();
};

const listByPriority = (priorities: readonly number[]) =>
  priorities
    .map((priority, index) => ({ priority, name: "abc"[index] }))
    .toSorted((left, right) => right.priority - left.priority)
    .map((task) => task.name)
    .join("");

const isIdle = (queue: PQueue) => queue.size === 0 && queue.pending === 0;

export const run = async (first: Priority, second: Priority, third: Priority) => {
  if (started !== "") return;
  const queue = new PQueue({ concurrency, autoStart: false });
  const priorities = [first, second, third];
  let running = 0;
  let most = 0;
  let order = "";
  const results = priorities.map((priority, index) =>
    queue.add(
      async () => {
        order += "abc"[index];
        running += 1;
        most = Math.max(most, running);
        await waitTicks(3);
        running -= 1;
        return index;
      },
      { priority },
    ),
  );
  const isWaiting =
    queue.size === 3 &&
    queue.isPaused &&
    order === "" &&
    queue.sizeBy({ priority: 1 }) === priorities.filter((priority) => priority === 1).length;
  queue.start();
  const isStarted = queue.pending === concurrency && queue.size === 3 - concurrency;
  await queue.onIdle();
  isRunRight =
    isWaiting &&
    isStarted &&
    order === listByPriority(priorities) &&
    isIdle(queue) &&
    (await Promise.all(results)).join() === "0,1,2";
  started = order;
  peak = most;
};

export const change = async (first: Priority, next: Priority) => {
  if (started !== "") return;
  const queue = new PQueue({ concurrency: 1, autoStart: false });
  let order = "";
  void queue.add(() => (order += "a"), { id: "a", priority: first });
  void queue.add(() => (order += "b"), { id: "b", priority: 1 });
  queue.setPriority("a", next);
  queue.start();
  await queue.onIdle();
  const isFirst = first === next ? first >= 1 : next > 1;
  isChangeRight = order === (isFirst ? "ab" : "ba");
};

export const isEachTaskRun = () => started === "" || started.length === 3;

export const isConcurrencyKept = () => peak === (started === "" ? 0 : concurrency);

export const isOrderKept = () => isRunRight;

export const isPriorityChanged = () => isChangeRight;

const getFailure = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return "none";
  } catch (error) {
    return error instanceof Error ? `${error.name}:${error.message}` : String(error);
  }
};

const checkTimeout = async () => {
  const queue = new PQueue({ concurrency: 1, timeout: 50 });
  let signal: AbortSignal | undefined;
  const failure = await getFailure(
    queue.add((options) => {
      signal = options.signal;
      return new Promise(() => {});
    }),
  );
  const error = new TimeoutError("late");
  return (
    failure === "TimeoutError:Task timed out after 50ms (queue has 1 running, 0 waiting)" &&
    signal?.aborted === true &&
    queue.timeout === 50 &&
    error.name === "TimeoutError" &&
    error.message === "late" &&
    error instanceof TimeoutError
  );
};

const checkClear = async () => {
  const queue = new PQueue({ concurrency: 1 });
  const first = queue.add(() => waitTicks(2));
  const failure = getFailure(queue.add(() => "never"));
  queue.clear();
  const isEmpty = queue.size === 0 && queue.pending === 1;
  await first;
  return isEmpty && (await failure) === "AbortError:The queue was cleared";
};

const checkAbort = async () => {
  const queue = new PQueue({ concurrency: 1 });
  const running = new AbortController();
  const waiting = new AbortController();
  const failures = [
    getFailure(queue.add(() => new Promise(() => {}), { signal: running.signal })),
    getFailure(queue.add(() => "never", { signal: waiting.signal })),
    getFailure(queue.add(() => "never", { signal: AbortSignal.abort(new Error("before")) })),
  ];
  waiting.abort(new Error("waiting"));
  const isRemoved = queue.size === 0 && queue.pending === 1;
  await waitTicks(3);
  running.abort(new Error("running"));
  return (
    isRemoved && (await Promise.all(failures)).join() === "Error:running,Error:waiting,Error:before"
  );
};

const checkEvents = async () => {
  const queue = new PQueue({ concurrency: 1 });
  const events: string[] = [];
  for (const name of [
    "add",
    "active",
    "next",
    "empty",
    "idle",
    "pendingZero",
    "completed",
    "error",
  ] as const) {
    queue.addEventListener(name, () => events.push(name));
  }
  const failed = queue.onError();
  await queue.add(() => 1);
  await getFailure(queue.add(() => Promise.reject(new Error("bad"))));
  await queue.onIdle();
  return (
    (await getFailure(failed)) === "Error:bad" &&
    events.join() ===
      "add,active,completed,pendingZero,empty,idle,next,add,active,error,pendingZero,empty,idle,next"
  );
};

const checkWaits = async () => {
  const queue = new PQueue({ concurrency: 1 });
  let order = "";
  const waits = [
    queue.onSizeLessThan(1).then(() => (order += "0")),
    queue.onEmpty().then(() => (order += "e")),
    queue.onIdle().then(() => (order += "i")),
    queue.onPendingZero().then(() => (order += "z")),
    queue.onRateLimitCleared().then(() => (order += "c")),
  ];
  await Promise.all(waits);
  const tasks = queue.addAll([() => waitTicks(4), () => waitTicks(4), () => waitTicks(4)]);
  const isBusy = queue.isSaturated && !queue.isRateLimited && queue.runningTasks.length === 1;
  const later = [
    queue.onSizeLessThan(2).then(() => (order += "s")),
    queue.onEmpty().then(() => (order += "E")),
    queue.onIdle().then(() => (order += "I")),
  ];
  await Promise.all([...later, tasks]);
  return isBusy && order.slice(5) === "sEI";
};

const checkRunningTasks = async () => {
  const queue = new PQueue({ concurrency: 1 });
  const task = queue.add(() => waitTicks(1), { id: "one", priority: 4, timeout: 30 });
  const running = queue.runningTasks[0];
  await task;
  await queue.onIdle();
  return (
    running.id === "one" &&
    running.priority === 4 &&
    running.startTime === NOW &&
    running.timeout === 30 &&
    running.timeoutRemaining === 30 &&
    queue.runningTasks.length === 0
  );
};

const checkPause = async () => {
  const queue = new PQueue({ concurrency: 1 });
  let count = 0;
  queue.pause();
  void queue.add(() => count++);
  void queue.add(() => count++);
  await waitTicks(3);
  const isHeld = count === 0 && queue.isPaused && queue.size === 2;
  queue.concurrency = 2;
  const isSame = queue.start() === queue && queue.concurrency === 2;
  await queue.onIdle();
  return isHeld && isSame && !queue.isPaused && count === 2;
};

const checkPriorityQueue = () => {
  const queue = new PriorityQueue();
  const tasks = ["a", "b", "c", "d"].map((name) => async () => name);
  for (const [index, task] of tasks.entries()) {
    queue.enqueue(task, { id: String(index), priority: index % 2 });
  }
  queue.setPriority("2", 5);
  queue.remove("3");
  return (
    queue.size === 3 &&
    queue.filter({ priority: 1 })[0] === tasks[1] &&
    queue.dequeue() === tasks[2] &&
    queue.dequeue() === tasks[1] &&
    queue.dequeue() === tasks[0] &&
    queue.dequeue() === undefined
  );
};

const isRefused = (create: () => unknown) => {
  try {
    create();
    return false;
  } catch (error) {
    return error instanceof TypeError || error instanceof ReferenceError;
  }
};

const isEachOptionChecked = async () => {
  const queue = new PQueue();
  return (
    [0, -1, 1.5, Number.NaN].every((limit) =>
      isRefused(() => new PQueue({ concurrency: limit })),
    ) &&
    isRefused(() => new PQueue({ intervalCap: 0 })) &&
    isRefused(() => new PQueue({ interval: -1 })) &&
    isRefused(() => new PQueue({ timeout: 0 })) &&
    isRefused(() => new PQueue({ strict: true })) &&
    isRefused(() => queue.setPriority("none", 1)) &&
    isRefused(() => queue.setPriority("none", Number.NaN)) &&
    (await getFailure(queue.add(() => 1, { priority: Number.NaN }))).startsWith("TypeError") &&
    queue.concurrency === Number.POSITIVE_INFINITY
  );
};

export const readFeatures = async () => {
  if (started !== "") return;
  isFeatureRight =
    checkPriorityQueue() &&
    (await isEachOptionChecked()) &&
    (await checkTimeout()) &&
    (await checkClear()) &&
    (await checkAbort()) &&
    (await checkEvents()) &&
    (await checkWaits()) &&
    (await checkRunningTasks()) &&
    (await checkPause());
};

export const isFeatureKept = () => isFeatureRight;
