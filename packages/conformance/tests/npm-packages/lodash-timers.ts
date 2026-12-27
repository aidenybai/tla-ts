import "#fixed-host";
import { addTimer, countTimers, getElapsed, passTime } from "#virtual-clock";
import { debounce, defer, delay, throttle } from "lodash-es";

type Gap = 30 | 60 | 150;

interface Run {
  time: number;
  call: number;
}

const WAIT = 100;

let isLeading = false;
let isTrailing = true;
let runCount = 0;
let isDebounceRight = true;
let isThrottleRight = true;
let isFeatureRight = true;

export const setEdges = (isNextLeading: boolean, isNextTrailing: boolean) => {
  isLeading = isNextLeading;
  isTrailing = isNextTrailing;
  runCount = 0;
};

const record = async (
  wrap: (run: (call: number) => void) => (call: number) => void,
  times: readonly number[],
) => {
  const runs: Run[] = [];
  const call = wrap((index) => {
    runs.push({ time: getElapsed(), call: index });
  });
  for (const [index, time] of times.entries()) addTimer(() => call(index), time);
  await passTime();
  return runs;
};

const getTimes = (first: Gap, second: Gap) => [0, first, first + second];

const predictRuns = (times: readonly number[]) =>
  times.flatMap((time, call) => {
    const isStart = call === 0 || time - times[call - 1] >= WAIT;
    const isEnd = call === times.length - 1 || times[call + 1] - time >= WAIT;
    const isLedOnly = isStart && isLeading;
    return [
      ...(isLedOnly ? [{ time, call }] : []),
      ...(isEnd && isTrailing && !isLedOnly ? [{ time: time + WAIT, call }] : []),
    ];
  });

const getText = (runs: readonly Run[]) => runs.map((run) => `${run.call}@${run.time}`).join();

export const runDebounced = async (first: Gap, second: Gap) => {
  const times = getTimes(first, second);
  const runs = await record(
    (run) => debounce(run, WAIT, { leading: isLeading, trailing: isTrailing }),
    times,
  );
  runCount = runs.length;
  isDebounceRight = getText(runs) === getText(predictRuns(times));
};

export const runThrottled = async (first: Gap, second: Gap) => {
  const times = getTimes(first, second);
  const runs = await record(
    (run) => throttle(run, WAIT, { leading: isLeading, trailing: isTrailing }),
    times,
  );
  const isSpaced = runs.every((run, index) => {
    if (index === 0 || run.time - runs[index - 1].time >= WAIT) return true;
    return isLeading && isTrailing && times[run.call] - times[run.call - 1] >= WAIT;
  });
  const isLed = !isLeading || (runs[0].time === 0 && runs[0].call === 0);
  const isLastRun = !isTrailing || runs.at(-1)?.call === times.length - 1;
  isThrottleRight =
    isSpaced && isLed && isLastRun && (isLeading || isTrailing || runs.length === 0);
};

export const isDebounced = () => isDebounceRight;

export const isThrottled = () => isThrottleRight;

export const isRunCountSmall = () => runCount <= (isLeading || isTrailing ? 3 : 0);

const isRefused = (create: () => unknown) => {
  try {
    create();
    return false;
  } catch (error) {
    return error instanceof TypeError && error.message === "Expected a function";
  }
};

const checkMaxWait = async () => {
  const runs = await record(
    (run) => debounce(run, WAIT, { maxWait: 150 }),
    [0, 60, 120, 180, 240, 300],
  );
  return (
    runs[0].time === 150 &&
    runs.every((run, index) => index === 0 || run.time - runs[index - 1].time <= 150) &&
    runs.at(-1)?.call === 5
  );
};

const checkCancelAndFlush = async () => {
  const log: string[] = [];
  const save = debounce((text: string) => {
    log.push(`${text}@${getElapsed()}`);
    return text;
  }, WAIT);
  const isUnset = save.flush() === undefined;
  save("a");
  save.cancel();
  const isCancelled = countTimers() === 0;
  save("b");
  const isFlushed = save.flush() === "b" && save("c") === "b";
  save.cancel();
  const limited = throttle((text: string) => log.push(text), WAIT);
  limited("d");
  limited("e");
  limited.cancel();
  limited("f");
  limited.flush();
  await passTime();
  return isUnset && isCancelled && isFlushed && log.join() === "b@0,d,f";
};

const checkDelays = async () => {
  const log: string[] = [];
  const write = (left: string, right: string) => log.push(`${left}${right}@${getElapsed()}`);
  delay(write, 40, "a", "b");
  defer(write, "c", "d");
  clearTimeout(delay(write, 20, "e", "f"));
  delay(write, Number.NaN, "g", "h");
  const isLater = log.length === 0;
  await passTime();
  return isLater && log.join() === "gh@0,cd@1,ab@40";
};

const checkThis = async () => {
  const counter = {
    count: 0,
    add: debounce(function (this: { count: number }, value: number) {
      this.count += value;
    }, WAIT),
  };
  counter.add(1);
  counter.add(2);
  await passTime();
  return counter.count === 2;
};

export const readFeatures = async () => {
  isFeatureRight =
    (await checkMaxWait()) &&
    (await checkCancelAndFlush()) &&
    (await checkDelays()) &&
    (await checkThis()) &&
    [debounce, throttle, defer, delay].every((wrap) =>
      isRefused(() => Reflect.apply(wrap, undefined, ["text", 1])),
    );
};

export const isFeatureKept = () => isFeatureRight;
