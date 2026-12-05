import type { CheckOptions } from "./check";
import type { ModelConfig } from "./config";
import type { CliSettings } from "./search";
import type { Successor } from "./successors";
import {
  createSharedFingerprints,
  getSharedFingerprintBuffers,
  growSharedFingerprints,
  insertSharedFingerprint,
  isSharedFingerprintsFull,
  type SharedFingerprintBuffers,
} from "./fingerprints";
import { createStateDecoder, createStateEncoder, type EncodedStates } from "./transfer";
import { getRankedCount, getRankedStrings, getValueFlags, rankString, type Value } from "./values";
import type { WorkerProgram } from "./typescript/spec/worker-program";
import { CHECK_STACK_MB } from "./worker";

// Deviation from TLC: reports what one worker does, where TLC's workers can vary between runs.

export const CLAIM = 0;
export const PUBLISHED = 1;
export const EXPANDING = 2;
export const SIGNAL = 3;
export const RESULTS = 4;
export const STOPPED = 5;
const FIRST_WORKER = 6;

export const getStatusWord = (worker: number) => FIRST_WORKER + 2 * worker;
export const getClaimWord = (worker: number) => FIRST_WORKER + 2 * worker + 1;

export const WORKER_READY = 1;
export const WORKER_GONE = 2;

const WINDOW_PER_WORKER = 16;

interface WorkerSettings extends Pick<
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
  source: string;
  program: WorkerProgram;
  config: ModelConfig;
  settings: WorkerSettings;
  modules: [string, string | undefined][];
  classes: [string, Uint8Array | undefined][];
  strings: string[];
  flags: number;
  control: Int32Array;
  window: number;
  stored: SharedFingerprintBuffers;
}

export interface ObjectTable {
  epoch: number;
  objects: object[];
  numbers: Map<object, number>;
}

const MAX_TABLE_OBJECTS = 1 << 21;

export const createObjectTable = (epoch: number): ObjectTable => ({
  epoch,
  objects: [],
  numbers: new Map(),
});

export const addTableObjects = (table: ObjectTable, objects: readonly object[]) => {
  for (const object of objects) {
    table.numbers.set(object, table.objects.length);
    table.objects.push(object);
  }
};

export interface WorkerUpdate {
  first: number;
  epoch: number;
  states: EncodedStates[];
  levels: number[];
  strings: string[];
  flags: number;
  stored: SharedFingerprintBuffers | undefined;
}

export interface WorkerResult {
  index: number;
  epoch: number;
  successors: (EncodedStates | undefined)[] | undefined;
  hashes: Int32Array | undefined;
  fingerprints: Int32Array | undefined;
  actions: (string | undefined)[];
  strings: string[];
  marks: number[];
  flags: number;
}

export const notify = (control: Int32Array, word: number) => {
  Atomics.add(control, word, 1);
  Atomics.notify(control, word);
};

type IsStoredSuccessor = (hash: number, first: number, second: number) => boolean;

export interface SuccessorWorkers {
  markStored: (firstHalf: number, secondHalf: number) => void;
  take: (
    index: number,
    isStored: IsStoredSuccessor | undefined,
  ) => ((onSuccessor: (successor: Successor) => boolean, onSeen: () => void) => number) | undefined;
  stop: () => void;
}

interface WorkerThreads {
  Worker: typeof import("node:worker_threads").Worker;
  MessageChannel: typeof import("node:worker_threads").MessageChannel;
  receiveMessageOnPort: typeof import("node:worker_threads").receiveMessageOnPort;
}

export const getWorkerThreads = (): WorkerThreads | undefined =>
  globalThis.process?.getBuiltinModule?.("node:worker_threads");

const getHeapLimitMb = () => {
  const v8: typeof import("node:v8") | undefined =
    globalThis.process?.getBuiltinModule?.("node:v8");
  return v8 && Math.floor(v8.getHeapStatistics().heap_size_limit / 2 ** 20);
};

export const startSuccessorWorkers = (
  start: Omit<WorkerStart, "control" | "window" | "strings" | "flags" | "stored">,
  count: number,
  states: readonly Value[][],
  levels: readonly number[],
  first: number,
): SuccessorWorkers | undefined => {
  const threads = getWorkerThreads();
  const heapLimitMb = getHeapLimitMb();
  if (threads === undefined || heapLimitMb === undefined) return undefined;
  const window = WINDOW_PER_WORKER * count;
  let stored = createSharedFingerprints();
  let isStoredGrown = false;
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
        stored: getSharedFingerprintBuffers(stored),
        strings: getRankedStrings(),
        flags: getValueFlags(),
      } satisfies WorkerStart,
      ports: channels.map((channel) => channel.port2),
      heapLimitMb,
    },
    transferList: channels.map((channel) => channel.port2),
    resourceLimits: { stackSizeMb: CHECK_STACK_MB, maxOldGenerationSizeMb: heapLimitMb },
  });
  supervisor.unref();
  for (const port of ports) port.unref();
  const decode = createStateDecoder(states[first]?.length ?? 0);
  const results = new Map<number, WorkerResult>();
  let table = createObjectTable(0);
  let previousTable: ObjectTable | undefined;
  let published = first;
  let rankedCount = getRankedCount();
  let flags = getValueFlags();
  let isStopped = false;
  const publish = (index: number) => {
    const end = Math.min(states.length, index + 1 + window);
    const strings = getRankedStrings(rankedCount);
    const isFlagged = getValueFlags() !== flags;
    if (end <= published && strings.length === 0 && !isFlagged && !isStoredGrown) return;
    rankedCount += strings.length;
    flags = getValueFlags();
    if (table.objects.length >= MAX_TABLE_OBJECTS) {
      previousTable = table;
      table = createObjectTable(table.epoch + 1);
    }
    const update: WorkerUpdate = {
      first: published,
      epoch: table.epoch,
      states: [],
      levels: [],
      strings,
      flags,
      stored: isStoredGrown ? getSharedFingerprintBuffers(stored) : undefined,
    };
    isStoredGrown = false;
    for (let position = published; position < end; position++) {
      const encoder = createStateEncoder();
      if (encoder.encode(states[position], table.numbers)) {
        addTableObjects(table, encoder.getObjects());
      }
      update.states.push(encoder.finish());
      update.levels.push(levels[position]);
    }
    for (const port of ports) port.postMessage(update);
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
        drain();
        const sent = results.get(index);
        results.delete(index);
        return sent;
      }
      Atomics.wait(control, RESULTS, resultCount);
    }
  };
  return {
    markStored: (firstHalf, secondHalf) => {
      if (isSharedFingerprintsFull(stored)) {
        stored = growSharedFingerprints(stored);
        isStoredGrown = true;
      }
      insertSharedFingerprint(stored, firstHalf, secondHalf);
    },
    take: (index, isStored) => {
      if (isStopped) return undefined;
      publish(index);
      Atomics.store(control, EXPANDING, index);
      notify(control, SIGNAL);
      const result = getResult(index);
      for (const resultIndex of results.keys()) {
        if (resultIndex < index) results.delete(resultIndex);
      }
      const base =
        result?.epoch === table.epoch
          ? table.objects
          : result?.epoch === previousTable?.epoch
            ? previousTable?.objects
            : undefined;
      if (result?.successors === undefined || result.flags !== getValueFlags() || !base) {
        return undefined;
      }
      const successors = result.successors;
      const hashes = result.hashes;
      const fingerprints = result.fingerprints;
      for (let position = 0; position < successors.length; position++) {
        if (
          successors[position] === undefined &&
          (isStored === undefined ||
            hashes === undefined ||
            fingerprints === undefined ||
            !isStored(hashes[position], fingerprints[2 * position], fingerprints[2 * position + 1]))
        ) {
          return undefined;
        }
      }
      return (onSuccessor, onSeen) => {
        let ranked = 0;
        const rankUntil = (mark: number) => {
          for (; ranked < mark; ranked++) rankString(result.strings[ranked]);
        };
        for (let position = 0; position < successors.length; position++) {
          rankUntil(result.marks[position]);
          const hash = hashes?.[position] ?? -1;
          const encoded = successors[position];
          if (
            encoded === undefined ||
            (isStored !== undefined &&
              fingerprints !== undefined &&
              hash !== -1 &&
              isStored(hash, fingerprints[2 * position], fingerprints[2 * position + 1]))
          ) {
            onSeen();
            continue;
          }
          const isStoppedThere = onSuccessor({
            state: decode(encoded, base)[0],
            action: result.actions[position],
            fingerprint:
              fingerprints !== undefined && hash !== -1
                ? fingerprints.subarray(2 * position, 2 * position + 2)
                : undefined,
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
