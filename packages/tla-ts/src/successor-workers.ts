import type { CheckOptions } from "./check";
import type { ModelConfig } from "./config";
import type { CliSettings } from "./search";
import type { Successor } from "./successors";
import { createStateDecoder, createStateEncoder, type EncodedStates } from "./transfer";
import { getRankedCount, getRankedStrings, getValueFlags, rankString, type Value } from "./values";
import { CHECK_STACK_MB } from "./worker";

// Workers that compute the successors of the states the sequential search will expand next, which
// the search visits as it would those it computes, so that it reports what one worker does. Each
// worker compiles the program again and starts its spec as the search did, then takes the next
// queued state that no one has, until the search stops it. The search computes a state itself
// where no worker has it, and where a worker's evaluation could differ from its own: it printed,
// threw, raised a value flag, made a model value, or compared two strings whose order depends on
// which the search ranked first.
// Deviation from TLC: its workers share one queue, and the first that finds a violation reports
// it, with the counts of that moment, so that TLC with several workers can report another trace and
// other counts from run to run; tla-ts reports what one worker does.

// The words of the array that the search and its workers share: the next state to take, how many
// states the workers can read, the state the search expands, two counters that a thread waits on
// for the others to move on, and whether the search stopped; then each worker's status and the
// state it took.
export const CLAIM = 0;
export const PUBLISHED = 1;
export const EXPANDING = 2;
export const SIGNAL = 3;
export const RESULTS = 4;
export const STOPPED = 5;
const FIRST_WORKER = 6;

export const getStatusWord = (worker: number) => FIRST_WORKER + 2 * worker;
export const getClaimWord = (worker: number) => FIRST_WORKER + 2 * worker + 1;

// A worker's status, which is 0 as it starts.
export const WORKER_READY = 1;
export const WORKER_GONE = 2;

// How far past the state being expanded the workers take states, as a count per worker.
const WINDOW_PER_WORKER = 16;

// The settings of a check that a worker starts its own from, as the search's options give them.
export interface WorkerSettings extends Pick<
  CheckOptions & CliSettings,
  | "seed"
  | "fingerprintPolynomial"
  | "isLazyValueExpanded"
  | "isViewPrinted"
  | "maxSetSize"
  | "isTool"
  | "traceSpec"
  | "isSanyReported"
  | "isWarningEnabled"
  | "version"
  | "moduleOperators"
  | "runtimeInvariants"
  | "hasUserFile"
  | "errorCodes"
> {}

export interface WorkerStart {
  programPath: string;
  config: ModelConfig;
  settings: WorkerSettings;
  modules: [string, string | undefined][];
  classes: [string, Uint8Array | undefined][];
  // The strings the search had ranked, in order, and its value flags, as the workers started.
  strings: string[];
  flags: number;
  control: Int32Array;
  window: number;
}

export interface WorkerUpdate {
  first: number;
  states: EncodedStates[];
  levels: number[];
  strings: string[];
  flags: number;
}

export interface WorkerResult {
  index: number;
  successors: EncodedStates | undefined;
  actions: (string | undefined)[];
  // The strings that the worker ranked, and how many of them it had ranked by each successor.
  strings: string[];
  marks: number[];
  flags: number;
}

export const notify = (control: Int32Array, word: number) => {
  Atomics.add(control, word, 1);
  Atomics.notify(control, word);
};

export interface SuccessorWorkers {
  // Visits the successors of the state at index that a worker computed in their order, as
  // forEachSuccessor does, until onSuccessor stops, or undefined where the search computes them.
  take: (index: number) => ((onSuccessor: (successor: Successor) => boolean) => number) | undefined;
  stop: () => void;
}

interface WorkerThreads {
  Worker: typeof import("node:worker_threads").Worker;
  MessageChannel: typeof import("node:worker_threads").MessageChannel;
  receiveMessageOnPort: typeof import("node:worker_threads").receiveMessageOnPort;
}

const getWorkerThreads = (): WorkerThreads | undefined =>
  globalThis.process?.getBuiltinModule?.("node:worker_threads");

const getHeapLimitMb = () => {
  const v8: typeof import("node:v8") | undefined =
    globalThis.process?.getBuiltinModule?.("node:v8");
  return v8 && Math.floor(v8.getHeapStatistics().heap_size_limit / 2 ** 20);
};

// Starts count workers on the states from first on, which the search holds in states at the levels
// in levels, or undefined where this host has no threads to start them on.
export const startSuccessorWorkers = (
  start: Omit<WorkerStart, "control" | "window" | "strings" | "flags">,
  count: number,
  states: readonly Value[][],
  levels: readonly number[],
  first: number,
): SuccessorWorkers | undefined => {
  const threads = getWorkerThreads();
  const heapLimitMb = getHeapLimitMb();
  if (threads === undefined || heapLimitMb === undefined) return undefined;
  const window = WINDOW_PER_WORKER * count;
  const control = new Int32Array(new SharedArrayBuffer((FIRST_WORKER + 2 * count) * 4));
  for (let worker = 0; worker < count; worker++) control[getClaimWord(worker)] = -1;
  control[CLAIM] = first;
  control[PUBLISHED] = first;
  control[EXPANDING] = first;
  const channels = Array.from({ length: count }, () => new threads.MessageChannel());
  const ports = channels.map((channel) => channel.port1);
  const supervisor = new threads.Worker(new URL("./successor-worker.js", import.meta.url), {
    workerData: {
      start: {
        ...start,
        control,
        window,
        strings: getRankedStrings(),
        flags: getValueFlags(),
      } satisfies WorkerStart,
      ports: channels.map((channel) => channel.port2),
      heapLimitMb,
    },
    transferList: channels.map((channel) => channel.port2),
    resourceLimits: { stackSizeMb: CHECK_STACK_MB, maxOldGenerationSizeMb: heapLimitMb },
  });
  // The supervisor's thread ends with the check's; the search never waits on its events.
  supervisor.unref();
  ports.forEach((port) => port.unref());
  const decode = createStateDecoder(states[first]?.length ?? 0);
  const results = new Map<number, WorkerResult>();
  // The objects of each state that the workers hold, by the numbers that they write them as.
  const publishedObjects = new Map<number, object[]>();
  let published = first;
  let rankedCount = getRankedCount();
  let flags = getValueFlags();
  let isStopped = false;
  // Sends the states up to the window past index that the workers lack, and the strings the search
  // ranked and the flags it raised since it last sent them.
  const publish = (index: number) => {
    const end = Math.min(states.length, index + 1 + window);
    const strings = getRankedStrings(rankedCount);
    const isFlagged = getValueFlags() !== flags;
    if (end <= published && strings.length === 0 && !isFlagged) return;
    rankedCount += strings.length;
    flags = getValueFlags();
    const update: WorkerUpdate = {
      first: published,
      states: [],
      levels: [],
      strings,
      flags,
    };
    // A state that the encoder can't write reads back as none, which a worker leaves to the search.
    for (let position = published; position < end; position++) {
      const encoder = createStateEncoder();
      if (encoder.encode(states[position])) publishedObjects.set(position, encoder.getObjects());
      update.states.push(encoder.finish());
      update.levels.push(levels[position]);
    }
    ports.forEach((port) => port.postMessage(update));
    published = Math.max(published, end);
    Atomics.store(control, PUBLISHED, published);
  };
  const drain = () => {
    for (const port of ports) {
      let received = threads.receiveMessageOnPort(port);
      while (received) {
        const result: WorkerResult = received.message;
        results.set(result.index, result);
        received = threads.receiveMessageOnPort(port);
      }
    }
  };
  const findOwner = (index: number) => {
    for (let worker = 0; worker < count; worker++) {
      if (Atomics.load(control, getClaimWord(worker)) === index) return worker;
    }
    return -1;
  };
  // A worker's result for the state at index, or undefined where the search computes the state.
  const getResult = (index: number): WorkerResult | undefined => {
    for (;;) {
      const resultCount = Atomics.load(control, RESULTS);
      drain();
      const result = results.get(index);
      if (result) {
        results.delete(index);
        return result;
      }
      if (Atomics.compareExchange(control, CLAIM, index, index + 1) === index) return undefined;
      const owner = findOwner(index);
      if (owner === -1) continue;
      if (Atomics.load(control, getStatusWord(owner)) === WORKER_GONE) {
        // A worker that ended took the state with it, unless it sent it first.
        drain();
        const sent = results.get(index);
        results.delete(index);
        return sent;
      }
      Atomics.wait(control, RESULTS, resultCount);
    }
  };
  return {
    take: (index) => {
      if (isStopped) return undefined;
      publish(index);
      Atomics.store(control, EXPANDING, index);
      notify(control, SIGNAL);
      const result = getResult(index);
      for (const resultIndex of results.keys()) {
        if (resultIndex < index) results.delete(resultIndex);
      }
      const base = publishedObjects.get(index);
      for (const position of publishedObjects.keys()) {
        if (position <= index) publishedObjects.delete(position);
      }
      if (result?.successors === undefined || result.flags !== getValueFlags()) return undefined;
      const successors = decode(result.successors, base);
      return (onSuccessor) => {
        let ranked = 0;
        const rankUntil = (mark: number) => {
          for (; ranked < mark; ranked++) rankString(result.strings[ranked]);
        };
        for (let position = 0; position < successors.length; position++) {
          rankUntil(result.marks[position]);
          const isStoppedThere = onSuccessor({
            state: successors[position],
            action: result.actions[position],
          });
          if (isStoppedThere) return position + 1;
        }
        rankUntil(result.strings.length);
        return successors.length;
      };
    },
    stop: () => {
      if (isStopped) return;
      isStopped = true;
      Atomics.store(control, STOPPED, 1);
      notify(control, SIGNAL);
      void supervisor.terminate();
    },
  };
};
