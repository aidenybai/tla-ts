import pLimit, { limitFunction } from "p-limit";

const limit = pLimit(2);

let running = 0;
let peak = 0;
let finished = "";

const work = async (name: number, ticks: number) => {
  running += 1;
  peak = Math.max(peak, running);
  for (let tick = 0; tick < ticks; tick++) await Promise.resolve();
  running -= 1;
  finished += name;
  return name * 2;
};

let size = 0;
let isOrderKept = true;
let isCountRight = true;

export const setConcurrency = (next: 1 | 2 | 3) => {
  limit.concurrency = next;
  peak = 0;
  size = 0;
  finished = "";
};

export const run = async (count: 0 | 1 | 2 | 3 | 4) => {
  peak = 0;
  size = count;
  finished = "";
  const names = [1, 2, 3, 4].slice(0, count);
  const results = names.map((name) => limit(work, name, 5 - name));
  isCountRight =
    limit.activeCount === Math.min(count, limit.concurrency) &&
    limit.pendingCount === Math.max(0, count - limit.concurrency);
  isOrderKept = (await Promise.all(results)).join() === names.map((name) => name * 2).join();
};

export const isLimitKept = () => peak === Math.min(size, limit.concurrency);

export const isEveryTaskFinished = () => finished.length === size && running === 0;

export const isLimiterIdle = () => limit.activeCount === 0 && limit.pendingCount === 0;

export const areTasksCounted = () => isCountRight && isOrderKept;

const isRefused = (create: () => unknown) => {
  try {
    create();
    return false;
  } catch (error) {
    return error instanceof TypeError;
  }
};

const areOptionsChecked = () =>
  [0, -1, 1.5, Number.NaN].every((concurrency) => isRefused(() => pLimit(concurrency))) &&
  isRefused(() => {
    pLimit(1).concurrency = 0;
  }) &&
  isRefused(() => Reflect.apply(pLimit, undefined, [{ concurrency: 1, rejectOnClear: "yes" }])) &&
  pLimit(Number.POSITIVE_INFINITY).concurrency === Number.POSITIVE_INFINITY &&
  pLimit({ concurrency: 3 }).concurrency === 3;

const checkFailure = async () => {
  const limiter = pLimit(1);
  const results = await Promise.allSettled([
    limiter(() => {
      throw new RangeError("first");
    }),
    limiter(async () => {
      await Promise.resolve();
      throw new RangeError("second");
    }),
    limiter(() => "third"),
  ]);
  return results.map((result) => result.status).join() === "rejected,rejected,fulfilled";
};

const checkClear = async () => {
  const limiter = pLimit(1);
  const ran: number[] = [];
  const first = limiter(() => ran.push(1));
  void limiter(() => ran.push(2));
  limiter.clearQueue();
  await first;
  return ran.join() === "1" && limiter.pendingCount === 0;
};

const checkRejectedClear = async () => {
  const limiter = pLimit({ concurrency: 1, rejectOnClear: true });
  const results = Promise.allSettled([limiter(() => 1), limiter(() => 2), limiter(() => 3)]);
  limiter.clearQueue();
  const settled = await results;
  return (
    settled.map((result) => result.status).join() === "fulfilled,rejected,rejected" &&
    settled.every((result) => result.status === "fulfilled" || result.reason.name === "AbortError")
  );
};

const checkGrowth = async () => {
  const limiter = pLimit(1);
  let active = 0;
  let most = 0;
  const task = async () => {
    active += 1;
    most = Math.max(most, active);
    for (let tick = 0; tick < 6; tick++) await Promise.resolve();
    active -= 1;
  };
  const tasks = [limiter(task), limiter(task), limiter(task), limiter(task)];
  limiter.concurrency = 3;
  await Promise.all(tasks);
  return most === 3;
};

const checkMap = async () => {
  const limiter = pLimit(2);
  const doubled = await limiter.map(new Set([4, 5, 6]), async (value, index) => value * 2 + index);
  const failing = function* () {
    yield 1;
    throw new RangeError("iterable");
  };
  try {
    await limiter.map(failing(), (value) => value);
    return false;
  } catch (error) {
    return doubled.join() === "8,11,14" && error instanceof RangeError;
  }
};

const checkFunction = async () => {
  const limited = limitFunction(async (left: number, right: number) => left + right, {
    concurrency: 1,
  });
  const sums = await Promise.all([limited(1, 2), limited(3, 4)]);
  const dropped = limited(5, 6);
  void limited(7, 8);
  limited.clearQueue();
  return sums.join() === "3,7" && (await dropped) === 11;
};

let isFeatureRight = true;

export const readFeatures = async () => {
  isFeatureRight =
    areOptionsChecked() &&
    (await checkFailure()) &&
    (await checkClear()) &&
    (await checkRejectedClear()) &&
    (await checkGrowth()) &&
    (await checkMap()) &&
    (await checkFunction());
};

export const areFeaturesKept = () => isFeatureRight;
