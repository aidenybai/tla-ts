import type { Expression } from "./ast";
import type { CheckOptions } from "./check";
import type { ModelConfig } from "./config";
import type { Environment } from "./evaluate";
import { TlaWithheldValueError } from "./errors";
import { addSeenFingerprint, createSeenFingerprints, type SeenFingerprints } from "./fingerprints";
import type { PlainRecord } from "./plain-module";
import type { CliSettings } from "./search";
import {
  CLAIM,
  getClaimWord,
  getControlLength,
  getStatusWord,
  getWindow,
  LIMIT,
  markExpandedBySearch,
  notify,
  PUBLISHED,
  releaseTasks,
  RESULTS,
  SIGNAL,
  STARTED,
  STOPPED,
  WORKER_GONE,
} from "./successor-control";
import type { ActionRange, StateExpansion } from "./state-expansion";
import type { Successor } from "./successors";
import type { PreparedModule } from "./tlc/order";
import {
  createStateDecoder,
  createStateEncoder,
  type EncodedStates,
  type ObjectBase,
  type Seeds,
} from "./transfer";
import { getRankedCount, getRankedStrings, getValueFlags, rankString, type Value } from "./values";
import type { WorkerProgram } from "./typescript/spec/worker-program";
import {
  encodeWorkerValues,
  getWorkerReach,
  type WorkerValues,
} from "./typescript/spec/worker-values";
import { CHECK_STACK_MB, getHeapLimitMb, getWorkerThreads, type WorkerThreads } from "./worker";

// Deviation from TLC: reports what one worker does, where TLC's workers can vary between runs.

const PAUSE_PER_LOSS = 16;

export interface SplitLimits {
  leastActions: number;
  leastActionTime: number;
}

const SPLIT_LIMITS: SplitLimits = { leastActions: 16_384, leastActionTime: 0.1 };

export const isStateSplit = (
  actionCount: number,
  stateTime: number,
  waitingStates: number,
  workers: number,
  limits: SplitLimits,
) =>
  actionCount >= limits.leastActions &&
  stateTime >= limits.leastActionTime * actionCount &&
  waitingStates <= workers;

export const getActionRange = (part: number, parts: number, actionCount: number): ActionRange => ({
  from: Math.floor((actionCount * part) / parts),
  to: Math.floor((actionCount * (part + 1)) / parts),
});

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
  parts: number;
  epoch: number;
  states: EncodedStates[];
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
  successors: (EncodedStates | undefined)[] | undefined;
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

export type ExpandHere = (
  state: Value[],
  level: number,
  seen: Int32Array,
  isRepeatSkipped: boolean,
  shouldLeave: () => boolean,
) => StateExpansion | undefined;

type IsSeenSuccessor = (hash: number, first: number, second: number) => boolean;

type OnSuccessor = (successor: Successor) => boolean;

export interface SuccessorVisitor {
  isSeen: IsSeenSuccessor | undefined;
  onSuccessor: OnSuccessor;
  onSeen: () => void;
  expand: (onSuccessor: OnSuccessor, range: ActionRange | undefined) => number;
}

export interface SuccessorWorkers {
  visit: (index: number, visitor: SuccessorVisitor) => number;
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
    reportedEvents: ReadonlySet<string>,
    expandHere: ExpandHere | undefined,
    actionCount: number,
    stateTime: number,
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
  splitLimits = SPLIT_LIMITS,
): SuccessorLaunch | undefined => {
  const threads = getWorkerThreads();
  const heapLimitMb = getHeapLimitMb();
  if (threads === undefined || heapLimitMb === undefined) return undefined;
  const window = getWindow(count);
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
    start: (
      startup,
      seeds,
      states,
      levels,
      first,
      leastWaiting,
      reportedEvents,
      expandHere,
      actionCount,
      stateTime,
    ) => {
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
        {
          control,
          window,
          seen,
          ports,
          receive: threads.receiveMessageOnPort,
          stop,
          splitLimits,
        },
        seeds,
        states,
        levels,
        first,
        leastWaiting,
        reportedEvents,
        expandHere &&
          ((state, level, shouldLeave) =>
            expandHere(state, level, seen.slots, startup.isRepeatSkipped, shouldLeave)),
        actionCount,
        stateTime,
      );
    },
    stop,
  };
};

interface ExpandedState extends Pick<
  WorkerResult,
  "actions" | "strings" | "marks" | "flags" | "events"
> {
  count: number;
  hashes: Int32Array | undefined;
  fingerprints: Int32Array | undefined;
  hasState: (position: number) => boolean;
  getState: (position: number) => Value[] | undefined;
}

const getExpandedHere = (expansion: StateExpansion): ExpandedState => {
  const successors = expansion.successors;
  const getState = (position: number) =>
    successors.states[position] ?? successors.states[successors.repeats[position]];
  return {
    ...expansion,
    count: successors.states.length,
    hashes: Int32Array.from(successors.hashes),
    fingerprints: Int32Array.from(successors.fingerprints),
    hasState: (position) => getState(position) !== undefined,
    getState,
  };
};

const visitExpanded = (
  expanded: ExpandedState,
  reportedEvents: ReadonlySet<string>,
  visitor: Pick<SuccessorVisitor, "isSeen" | "onSuccessor" | "onSeen">,
) => {
  const isSeen = visitor.isSeen;
  if (expanded.flags !== getValueFlags()) return undefined;
  if (expanded.events !== undefined) {
    for (const event of expanded.events) if (!reportedEvents.has(event)) return undefined;
  }
  const hashes = expanded.hashes;
  const fingerprints = expanded.fingerprints;
  const isSeenAt = (position: number) =>
    isSeen !== undefined &&
    hashes !== undefined &&
    fingerprints !== undefined &&
    hashes[position] !== -1 &&
    isSeen(hashes[position], fingerprints[2 * position], fingerprints[2 * position + 1]);
  for (let position = 0; position < expanded.count; position++) {
    if (!expanded.hasState(position) && !isSeenAt(position)) return undefined;
  }
  let ranked = 0;
  const rankUntil = (mark: number) => {
    for (; ranked < mark; ranked++) rankString(expanded.strings[ranked]);
  };
  for (let position = 0; position < expanded.count; position++) {
    rankUntil(expanded.marks[position]);
    const state = isSeenAt(position) ? undefined : expanded.getState(position);
    if (state === undefined) {
      visitor.onSeen();
      continue;
    }
    const hash = hashes?.[position] ?? -1;
    const isStoppedThere = visitor.onSuccessor({
      state,
      action: expanded.actions[position],
      fingerprint:
        fingerprints !== undefined && hash !== -1
          ? fingerprints.subarray(2 * position, 2 * position + 2)
          : undefined,
    });
    if (isStoppedThere) return position + 1;
  }
  rankUntil(expanded.strings.length);
  return expanded.count;
};

export const visitExpansion = (
  expansion: StateExpansion,
  reportedEvents: ReadonlySet<string>,
  visitor: SuccessorVisitor,
) => visitExpanded(getExpandedHere(expansion), reportedEvents, visitor);

interface LaunchedWorkers {
  control: Int32Array;
  window: number;
  seen: SeenFingerprints;
  ports: import("node:worker_threads").MessagePort[];
  receive: WorkerThreads["receiveMessageOnPort"];
  stop: () => void;
  splitLimits: SplitLimits;
}

export const startSuccessorWorkers = (
  launched: LaunchedWorkers,
  seeds: Seeds,
  states: readonly Value[][],
  levels: readonly number[],
  first: number,
  leastWaiting: number,
  reportedEvents: ReadonlySet<string>,
  expandHere:
    | ((state: Value[], level: number, shouldLeave: () => boolean) => StateExpansion | undefined)
    | undefined,
  actionCount: number,
  stateTime: number,
): SuccessorWorkers => {
  const control = launched.control;
  const window = launched.window;
  const seen = launched.seen;
  const ports = launched.ports;
  const count = ports.length;
  let sentSeen = seen.slots;
  const decode = createStateDecoder(states[first]?.length ?? 0);
  const results = new Map<number, WorkerResult>();
  let table = createObjectTable(0, seeds);
  let previousTable: ObjectTable | undefined;
  let published = first;
  let publishedStates = first;
  let rankedCount = getRankedCount();
  let flags = getValueFlags();
  let isStopped = false;
  const expandedHere = new Map<number, StateExpansion | undefined>();
  let expandLast = expandHere;
  let nextTaken = first;
  let timeHere = 0;
  const pace = createHandoffPace(window, leastWaiting);
  const getTask = (index: number) => index + published - publishedStates;
  const publish = (index: number, limit: number, parts: number) => {
    const from = Math.max(publishedStates, index);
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
    const update: WorkerUpdate = {
      first: getTask(from),
      parts,
      epoch: table.epoch,
      states: [],
      levels: [],
      strings,
      flags,
      seen: isSeenGrown ? seen.slots.buffer : undefined,
    };
    for (let position = from; position < end; position++) {
      const encoder = createStateEncoder();
      if (encoder.encode(states[position], table)) {
        addTableObjects(table, encoder.getObjects());
      } else {
        expandLast = undefined;
      }
      update.states.push(encoder.finish());
      update.levels.push(levels[position]);
    }
    for (const port of ports) port.postMessage(update);
    if (end > from) {
      published = getTask(from) + (end - from) * parts;
      publishedStates = end;
    }
    Atomics.store(control, PUBLISHED, published);
  };
  const drain = () => {
    for (const port of ports) {
      let received = launched.receive(port);
      while (received) {
        const message: WorkerMessage = received.message;
        if (message.kind === "withheld") throw new TlaWithheldValueError(message.definition);
        if (message.index >= nextTaken && !expandedHere.has(message.index)) {
          results.set(message.index, message);
        }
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
  const isAnswered = (index: number) => {
    const owner = findOwner(index);
    return owner === -1 || Atomics.load(control, getStatusWord(owner)) === WORKER_GONE;
  };
  const expandLastWaiting = (awaited: number) => {
    if (expandLast === undefined) return false;
    const least = Atomics.load(control, CLAIM) + count;
    let position = Math.min(published, Atomics.load(control, LIMIT)) - 1;
    while (position >= least && expandedHere.has(position)) position--;
    if (position < least) return false;
    const startedAt = performance.now();
    markExpandedBySearch(control, window, position);
    const index = position - getTask(0);
    const expansion = expandLast(states[index], levels[index], () => isAnswered(awaited));
    if (expansion?.isThrown !== false) expandLast = undefined;
    expandedHere.set(position, expansion?.isKept === true ? expansion : undefined);
    timeHere += performance.now() - startedAt;
    return true;
  };
  const claimHere = (task: number) => {
    if (Atomics.compareExchange(control, CLAIM, task, task + 1) === task) return true;
    if (Atomics.load(control, CLAIM) > task) return false;
    markExpandedBySearch(control, window, task);
    expandedHere.set(task, undefined);
    return true;
  };
  const getResult = (task: number): WorkerResult | undefined => {
    for (;;) {
      const resultCount = Atomics.load(control, RESULTS);
      drain();
      const result = results.get(task);
      results.delete(task);
      if (result || claimHere(task)) return result;
      const owner = findOwner(task);
      if (owner === -1) continue;
      if (Atomics.load(control, getStatusWord(owner)) === WORKER_GONE) {
        drain();
        const sent = results.get(task);
        results.delete(task);
        return sent;
      }
      if (!expandLastWaiting(task)) Atomics.wait(control, RESULTS, resultCount);
    }
  };
  const takeTask = (task: number, handedOverAt: number | undefined): ExpandedState | undefined => {
    if (expandedHere.has(task)) {
      const expansion = expandedHere.get(task);
      expandedHere.delete(task);
      Atomics.compareExchange(control, CLAIM, task, task + 1);
      return expansion && getExpandedHere(expansion);
    }
    timeHere = 0;
    const result = getResult(task);
    if (handedOverAt !== undefined) {
      const now = performance.now();
      pace.add(now, now - handedOverAt - timeHere, result?.expansionTime);
    }
    const base =
      result?.epoch === table.epoch
        ? table
        : result?.epoch === previousTable?.epoch
          ? previousTable
          : undefined;
    if (result?.successors === undefined || !base) return undefined;
    const encoded = result.successors;
    return {
      ...result,
      count: encoded.length,
      hasState: (position) => encoded[position] !== undefined,
      getState: (position) => {
        const state = encoded[position];
        return state && decode(state, base)[0];
      },
    };
  };
  const offer = (index: number, stateCount: number, parts: number) => {
    const firstTask = getTask(index);
    publish(index, index + stateCount, parts);
    Atomics.store(control, LIMIT, firstTask + stateCount * parts);
    notify(control, SIGNAL);
  };
  const visitTask = (
    task: number,
    handedOverAt: number | undefined,
    visitor: SuccessorVisitor,
    range: ActionRange | undefined,
  ) => {
    const expanded = takeTask(task, handedOverAt);
    return (
      (expanded && visitExpanded(expanded, reportedEvents, visitor)) ??
      visitor.expand(visitor.onSuccessor, range)
    );
  };
  const visitParts = (firstTask: number, parts: number, visitor: SuccessorVisitor) => {
    let isVisitStopped = false;
    let successorCount = 0;
    const visited: SuccessorVisitor = {
      ...visitor,
      onSuccessor: (successor) => {
        isVisitStopped = visitor.onSuccessor(successor);
        return isVisitStopped;
      },
    };
    for (let part = 0; part < parts && !isVisitStopped; part++) {
      successorCount += visitTask(
        firstTask + parts - 1 - part,
        undefined,
        visited,
        getActionRange(part, parts, actionCount),
      );
    }
    releaseTasks(control, firstTask + parts);
    for (let task = firstTask; task < firstTask + parts; task++) {
      results.delete(task);
      expandedHere.delete(task);
    }
    return successorCount;
  };
  return {
    visit: (index, visitor) => {
      if (isStopped) return visitor.expand(visitor.onSuccessor, undefined);
      const startedAt = performance.now();
      const waitingStates = states.length - index;
      const firstTask = getTask(index);
      nextTaken = firstTask;
      if (
        index >= publishedStates &&
        isStateSplit(actionCount, stateTime, waitingStates, count, launched.splitLimits)
      ) {
        const parts = Math.min(window, actionCount);
        offer(index, 1, parts);
        return visitParts(firstTask, parts, visitor);
      }
      if (pace.isDue(startedAt, waitingStates)) offer(index, window, 1);
      const handedOverAt = index < publishedStates ? startedAt : undefined;
      return visitTask(firstTask, handedOverAt, visitor, undefined);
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
