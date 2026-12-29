import type { Expression } from "./ast";
import type { CheckOptions } from "./check";
import type { ModelConfig } from "./config";
import type { Environment } from "./evaluate";
import { TlaWithheldValueError } from "./errors";
import {
  addSeenFingerprint,
  createSeenFingerprints,
  getStateHash,
  hasSeenFingerprint,
  type SeenFingerprints,
  writeStateFingerprint,
} from "./fingerprints";
import type { PlainRecord } from "./plain-module";
import type { CliSettings } from "./search";
import {
  CLAIM,
  getClaimWord,
  getControlLength,
  getStatusWord,
  LIMIT,
  notify,
  PUBLISHED,
  RESULTS,
  SIGNAL,
  STARTED,
  STOPPED,
  WORKER_GONE,
} from "./successor-control";
import type { Successor } from "./successors";
import type { PreparedModule } from "./tlc/order";
import {
  createStateDecoder,
  createStateEncoder,
  type EncodedStates,
  type ObjectBase,
  type Seeds,
} from "./transfer";
import {
  getFingerprintError,
  getRankedCount,
  getRankedStrings,
  getValueFlags,
  rankString,
  type Value,
} from "./values";
import type { WorkerProgram } from "./typescript/spec/worker-program";
import {
  encodeWorkerValues,
  getWorkerReach,
  type WorkerValues,
} from "./typescript/spec/worker-values";
import { CHECK_STACK_MB, getHeapLimitMb, getWorkerThreads, type WorkerThreads } from "./worker";

// Deviation from TLC: reports what one worker does, where TLC's workers can vary between runs.

const WINDOW_PER_WORKER = 16;

const PAUSE_PER_LOSS = 16;

export const createHandoffPace = (window: number, leastWaiting: number) => {
  let isAnswered = false;
  let measuredStates = 0;
  let waitingTime = 0;
  let expansionTime = 0;
  let pausedUntil = 0;
  return {
    isDue: (now: number, waitingStates: number) =>
      waitingStates >= leastWaiting && now >= pausedUntil,
    add: (now: number, waited: number, expanded: number | undefined) => {
      if (!isAnswered) {
        isAnswered = expanded !== undefined;
        return;
      }
      measuredStates++;
      waitingTime += waited;
      expansionTime += expanded ?? 0;
      if (measuredStates < window) return;
      if (waitingTime > expansionTime) pausedUntil = now + PAUSE_PER_LOSS * waitingTime;
      measuredStates = 0;
      waitingTime = 0;
      expansionTime = 0;
    },
  };
};

interface WorkerSettings extends Pick<
  CheckOptions & CliSettings,
  | "seed"
  | "fingerprintPolynomial"
  | "isLazyValueExpanded"
  | "isViewPrinted"
  | "maxSetSize"
  | "maxHeapObjects"
  | "isTool"
  | "traceSpec"
  | "isSanyReported"
  | "isSanyAccepted"
  | "isWarningEnabled"
  | "version"
  | "moduleOperators"
  | "runtimeInvariants"
  | "hasUserFile"
  | "errorCodes"
> {}

export interface WorkerStart {
  source: string;
  program: Omit<WorkerProgram, "plain">;
  config: ModelConfig;
  settings: WorkerSettings;
  modules: [string, string | undefined][];
  classes: [string, Uint8Array | undefined][];
  strings: string[];
  control: Int32Array;
  window: number;
  seen: SharedArrayBuffer;
}

export interface WorkerData {
  isOwnThread: true;
  start: WorkerStart;
  port: import("node:worker_threads").MessagePort;
  worker: number;
}

export interface WorkerStartup {
  strings: string[];
  flags: number;
  isRepeatSkipped: boolean;
  values: WorkerValues;
  modules: WorkerStart["modules"];
  classes: WorkerStart["classes"];
}

export const extendStringOrder = (strings: readonly string[]) => {
  const ranked = getRankedStrings();
  if (ranked.some((text, rank) => text !== strings[rank])) return false;
  for (let rank = ranked.length; rank < strings.length; rank++) rankString(strings[rank]);
  return true;
};

export interface ObjectTable extends ObjectBase {
  epoch: number;
  objects: object[];
  numbers: Map<object, number>;
}

const MAX_TABLE_OBJECTS = 1 << 21;

export const createObjectTable = (
  epoch: number,
  seeds: Seeds = { objects: [], numbers: new Map() },
): ObjectTable => ({ epoch, seeds, objects: [], numbers: new Map() });

export const addTableObjects = (table: ObjectTable, objects: readonly object[]) => {
  for (const object of objects) {
    table.numbers.set(object, table.seeds.objects.length + table.objects.length);
    table.objects.push(object);
  }
};

export interface WorkerUpdate {
  first: number;
  epoch: number;
  states: EncodedStates;
  /** Where each state's words start, or -1 for one that can't be encoded. */
  starts: number[];
  levels: number[];
  strings: string[];
  flags: number;
  seen: SharedArrayBuffer | undefined;
}

export interface WorkerResult {
  kind: "expanded";
  index: number;
  epoch: number;
  expansionTime: number;
  successors: EncodedStates | undefined;
  /** Where each successor's words start, or -1 for one that the search has seen. */
  starts: Int32Array | undefined;
  hashes: Int32Array | undefined;
  fingerprints: Int32Array | undefined;
  actions: (string | undefined)[];
  strings: string[];
  marks: number[];
  flags: number;
  events: string[] | undefined;
}

interface WorkerWithheld {
  kind: "withheld";
  definition: string;
}

export type WorkerMessage = WorkerResult | WorkerWithheld;

export const createSuccessorList = (seen: Int32Array, isRepeatSkipped: boolean) => {
  const states: (Value[] | undefined)[] = [];
  const repeats: number[] = [];
  const hashes: number[] = [];
  const fingerprints: number[] = [];
  const firstAt = new Map<number, number>();
  const fingerprint = new Int32Array(2);
  const add = (state: Value[]) => {
    const position = states.length;
    if (state.some((value) => getFingerprintError(value) !== undefined)) {
      states.push(state);
      repeats.push(-1);
      hashes.push(-1);
      fingerprints.push(0, 0);
      return;
    }
    const hash = getStateHash(state);
    writeStateFingerprint(state, fingerprint);
    const first = fingerprint[0];
    const second = fingerprint[1];
    hashes.push(hash);
    fingerprints.push(first, second);
    if (hasSeenFingerprint(seen, hash, first, second)) {
      states.push(undefined);
      repeats.push(-1);
      return;
    }
    const earlier = isRepeatSkipped ? firstAt.get(hash) : undefined;
    const isRepeat =
      earlier !== undefined &&
      fingerprints[2 * earlier] === first &&
      fingerprints[2 * earlier + 1] === second;
    states.push(isRepeat ? undefined : state);
    repeats.push(isRepeat ? earlier : -1);
    if (earlier === undefined) firstAt.set(hash, position);
  };
  return { states, repeats, hashes, fingerprints, add };
};

/** The successors of a state that the search expanded before its turn. */
export interface AheadExpansion {
  successors: Successor[];
  strings: string[];
  marks: number[];
  flags: number;
}

type ExpandAhead = (state: Value[], level: number) => AheadExpansion | undefined;

type IsSeenSuccessor = (hash: number, first: number, second: number) => boolean;

export interface SuccessorWorkers {
  take: (
    index: number,
    isSeen?: IsSeenSuccessor,
  ) => ((onSuccessor: (successor: Successor) => boolean, onSeen: () => void) => number) | undefined;
  addSeen: (hash: number, first: number, second: number) => void;
  stop: () => void;
}

export interface SuccessorLaunch {
  start: (
    startup: Omit<WorkerStartup, "strings" | "flags">,
    seeds: Seeds,
    states: readonly Value[][],
    levels: readonly number[],
    first: number,
    leastWaiting: number,
    expandAhead: ExpandAhead,
    reportedEvents: ReadonlySet<string>,
  ) => SuccessorWorkers;
  stop: () => void;
}

export const postPlainRecord = (
  ports: readonly import("node:worker_threads").MessagePort[],
  recordPlain: (() => PlainRecord) | undefined,
) => {
  const plain = recordPlain?.();
  for (const port of ports) port.postMessage(plain);
};

const launchSuccessorWorkers = (
  start: Omit<WorkerStart, "control" | "window" | "strings" | "seen">,
  count: number,
  recordPlain: (() => PlainRecord) | undefined,
): SuccessorLaunch | undefined => {
  const threads = getWorkerThreads();
  const heapLimitMb = getHeapLimitMb();
  if (threads === undefined || heapLimitMb === undefined) return undefined;
  const window = WINDOW_PER_WORKER * count;
  const control = new Int32Array(new SharedArrayBuffer(getControlLength(count) * 4));
  for (let worker = 0; worker < count; worker++) control[getClaimWord(worker)] = -1;
  const seen = createSeenFingerprints();
  const channels = Array.from({ length: count }, () => new threads.MessageChannel());
  const ports = channels.map((channel) => channel.port1);
  const supervisor = new threads.Worker(new URL("./successor-supervisor.js", import.meta.url), {
    workerData: {
      start: {
        ...start,
        control,
        window,
        strings: getRankedStrings(),
        seen: seen.slots.buffer,
      } satisfies WorkerStart,
      ports: channels.map((channel) => channel.port2),
      heapLimitMb,
    },
    transferList: channels.map((channel) => channel.port2),
    resourceLimits: { stackSizeMb: CHECK_STACK_MB, maxOldGenerationSizeMb: heapLimitMb },
  });
  supervisor.unref();
  for (const port of ports) port.unref();
  postPlainRecord(ports, recordPlain);
  const stop = () => {
    Atomics.store(control, STOPPED, 1);
    notify(control, SIGNAL);
    notify(control, STARTED);
    void supervisor.terminate();
  };
  return {
    start: (startup, seeds, states, levels, first, leastWaiting, expandAhead, reportedEvents) => {
      const message: WorkerStartup = {
        ...startup,
        strings: getRankedStrings(),
        flags: getValueFlags(),
      };
      for (const port of ports) port.postMessage(message);
      control[CLAIM] = first;
      control[PUBLISHED] = first;
      control[LIMIT] = first;
      notify(control, STARTED);
      return startSuccessorWorkers(
        { control, window, seen, ports, receive: threads.receiveMessageOnPort, stop },
        seeds,
        states,
        levels,
        first,
        leastWaiting,
        expandAhead,
        reportedEvents,
      );
    },
    stop,
  };
};

interface LaunchedWorkers {
  control: Int32Array;
  window: number;
  seen: SeenFingerprints;
  ports: import("node:worker_threads").MessagePort[];
  receive: WorkerThreads["receiveMessageOnPort"];
  stop: () => void;
}

export const startSuccessorWorkers = (
  launched: LaunchedWorkers,
  seeds: Seeds,
  states: readonly Value[][],
  levels: readonly number[],
  first: number,
  leastWaiting: number,
  expandAhead: ExpandAhead,
  reportedEvents: ReadonlySet<string>,
): SuccessorWorkers => {
  const control = launched.control;
  const window = launched.window;
  const seen = launched.seen;
  const ports = launched.ports;
  const count = ports.length;
  let sentSeen = seen.slots;
  const decoder = createStateDecoder(states[first]?.length ?? 0);
  const encoder = createStateEncoder();
  const results = new Map<number, WorkerResult>();
  let table = createObjectTable(0, seeds);
  let previousTable: ObjectTable | undefined;
  let published = first;
  let rankedCount = getRankedCount();
  let flags = getValueFlags();
  let isStopped = false;
  const pace = createHandoffPace(window, leastWaiting);
  const expansions = new Map<number, AheadExpansion | undefined>();
  let aheadTime = 0;
  const publish = (index: number, limit: number) => {
    const from = Math.max(published, index);
    const end = Math.min(states.length, limit);
    const strings = getRankedStrings(rankedCount);
    const isFlagged = getValueFlags() !== flags;
    const isSeenGrown = seen.slots !== sentSeen;
    if (end <= from && strings.length === 0 && !isFlagged && !isSeenGrown) return;
    sentSeen = seen.slots;
    rankedCount += strings.length;
    flags = getValueFlags();
    if (table.objects.length >= MAX_TABLE_OBJECTS) {
      previousTable = table;
      table = createObjectTable(table.epoch + 1, seeds);
    }
    const starts: number[] = [];
    for (let position = from; position < end; position++) {
      const start = encoder.getLength();
      const isEncoded = encoder.encode(states[position], table);
      if (isEncoded) addTableObjects(table, encoder.getObjects());
      starts.push(isEncoded ? start : -1);
    }
    const update: WorkerUpdate = {
      first: from,
      epoch: table.epoch,
      states: encoder.finish(),
      starts,
      levels: levels.slice(from, end),
      strings,
      flags,
      seen: isSeenGrown ? seen.slots.buffer : undefined,
    };
    for (const port of ports) port.postMessage(update);
    published = Math.max(published, end);
    Atomics.store(control, PUBLISHED, published);
  };
  const drain = () => {
    for (const port of ports) {
      let received = launched.receive(port);
      while (received) {
        const message: WorkerMessage = received.message;
        if (message.kind === "withheld") throw new TlaWithheldValueError(message.definition);
        results.set(message.index, message);
        received = launched.receive(port);
      }
    }
  };
  const findOwner = (index: number) => {
    for (let worker = 0; worker < count; worker++) {
      if (Atomics.load(control, getClaimWord(worker)) === index) return worker;
    }
    return -1;
  };
  const expandNext = () => {
    const index = Atomics.load(control, CLAIM);
    if (index >= published || index >= Atomics.load(control, LIMIT)) return false;
    if (Atomics.compareExchange(control, CLAIM, index, index + 1) !== index) return true;
    const startedAt = performance.now();
    expansions.set(index, expandAhead(states[index], levels[index]));
    aheadTime += performance.now() - startedAt;
    return true;
  };
  const createAheadVisitor =
    (expansion: AheadExpansion) => (onSuccessor: (successor: Successor) => boolean) => {
      const successors = expansion.successors;
      const strings = expansion.strings;
      let ranked = 0;
      for (let position = 0; position < successors.length; position++) {
        for (; ranked < expansion.marks[position]; ranked++) rankString(strings[ranked]);
        if (onSuccessor(successors[position])) return position + 1;
      }
      for (; ranked < strings.length; ranked++) rankString(strings[ranked]);
      return successors.length;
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
      if (!expandNext()) Atomics.wait(control, RESULTS, resultCount);
    }
  };
  return {
    take: (index, isSeen) => {
      if (isStopped) return undefined;
      const startedAt = performance.now();
      const limit = pace.isDue(startedAt, states.length - index) ? index + window : index;
      if (limit > index) {
        publish(index, limit);
        Atomics.store(control, LIMIT, limit);
        notify(control, SIGNAL);
      }
      if (expansions.has(index)) {
        const expansion = expansions.get(index);
        expansions.delete(index);
        return expansion === undefined || expansion.flags !== getValueFlags()
          ? undefined
          : createAheadVisitor(expansion);
      }
      const isHandedOver = index < published;
      aheadTime = 0;
      const result = getResult(index);
      if (isHandedOver) {
        const now = performance.now();
        pace.add(now, now - startedAt - aheadTime, result?.expansionTime);
      }
      const base =
        result?.epoch === table.epoch
          ? table
          : result?.epoch === previousTable?.epoch
            ? previousTable
            : undefined;
      if (
        result?.successors === undefined ||
        result.starts === undefined ||
        result.flags !== getValueFlags() ||
        !base ||
        result.events?.some((event) => !reportedEvents.has(event)) === true
      ) {
        return undefined;
      }
      const successors = result.successors;
      const starts = result.starts;
      const hashes = result.hashes;
      const fingerprints = result.fingerprints;
      const isSeenAt = (position: number) =>
        isSeen !== undefined &&
        hashes !== undefined &&
        fingerprints !== undefined &&
        hashes[position] !== -1 &&
        isSeen(hashes[position], fingerprints[2 * position], fingerprints[2 * position + 1]);
      for (let position = 0; position < starts.length; position++) {
        if (starts[position] === -1 && !isSeenAt(position)) return undefined;
      }
      return (onSuccessor, onSeen) => {
        let ranked = 0;
        const rankUntil = (mark: number) => {
          for (; ranked < mark; ranked++) rankString(result.strings[ranked]);
        };
        for (let position = 0; position < starts.length; position++) {
          rankUntil(result.marks[position]);
          const start = starts[position];
          if (start === -1 || isSeenAt(position)) {
            onSeen();
            continue;
          }
          const hash = hashes?.[position] ?? -1;
          const isStoppedThere = onSuccessor({
            state: decoder.decodeAt(successors, base, start),
            action: result.actions[position],
            fingerprint:
              fingerprints !== undefined && hash !== -1
                ? fingerprints.subarray(2 * position, 2 * position + 2)
                : undefined,
          });
          if (isStoppedThere) return position + 1;
        }
        rankUntil(result.strings.length);
        return starts.length;
      };
    },
    addSeen: (hash, firstWord, secondWord) => addSeenFingerprint(seen, hash, firstWord, secondWord),
    stop: () => {
      if (isStopped) return;
      isStopped = true;
      launched.stop();
      drain();
    },
  };
};

export interface SuccessorWorkerLauncher {
  launch: typeof launchSuccessorWorkers;
  encodeValues: (
    preparedModules: readonly PreparedModule[],
    environment: Environment,
    next: Expression,
  ) => ReturnType<typeof encodeWorkerValues>;
}

export const successorWorkerLauncher: SuccessorWorkerLauncher = {
  launch: launchSuccessorWorkers,
  encodeValues: (preparedModules, environment, next) =>
    encodeWorkerValues(preparedModules, environment, getWorkerReach(environment, next)),
};
