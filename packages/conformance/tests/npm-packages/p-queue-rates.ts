import PQueue from "p-queue";
import { addTimer, getElapsed, passTime, settle, sleep } from "#virtual-clock";

const INTERVAL = 100;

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
  if (starts !== "") return;
  const queue = new PQueue({ intervalCap: cap, interval: INTERVAL, strict: isStrict });
  const times: number[] = [];
  const add = () => void queue.add(() => times.push(getElapsed()));
  add();
  addTimer(() => {
    for (let index = 0; index < 4; index++) add();
  }, gap);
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
      times.push(getElapsed());
      return sleep(150);
    });
  }
  await passTime();
  return times.join();
};

const checkRateEvents = async () => {
  const queue = new PQueue({ intervalCap: 1, interval: INTERVAL });
  const events: string[] = [];
  queue.addEventListener("rateLimit", () => events.push(`limit ${getElapsed()}`));
  queue.addEventListener("rateLimitCleared", () => events.push(`cleared ${getElapsed()}`));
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
        () => ends.push(`${name} done ${getElapsed()}`),
        (error: unknown) =>
          ends.push(`${name} ${error instanceof Error ? error.name : ""} ${getElapsed()}`),
      );
  void add("a", 40);
  void add("b", 70);
  void add("c", 70, 90);
  queue.timeout = undefined;
  void add("d", 200);
  addTimer(
    () => ends.push(`left ${queue.runningTasks.map((task) => task.timeoutRemaining).join()}`),
    10,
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
  if (starts !== "") return;
  isFeatureRight =
    (await getStarts(false)) === "0,100,200" &&
    (await getStarts(true)) === "0,200,400" &&
    (await checkRateEvents()) === "true false limit 0,onRateLimit,cleared 100,onRateLimitCleared" &&
    (await checkTimeouts()) === "left 40,40,80,,a done 40,b TimeoutError 50,c done 70,d done 200" &&
    (await checkQueueClass()) === "cba";
};

export const isFeatureKept = () => isFeatureRight;
