import type { Environment } from "./evaluate";
import { isStackOverflow } from "./errors";
import {
  createFingerprintTable,
  createSharedFingerprintsFromBuffers,
  flushSharedFingerprints,
  insertSharedFingerprint,
  isSharedFingerprintsFull,
  type SharedFingerprintBuffers,
  writeStateFingerprint,
} from "./fingerprints";
import { WORKER_COUNT_STRIDE, WORKER_INT_STRIDE } from "./parallel";
import type { Search } from "./search";
import { forEachSuccessor, type Successor } from "./successors";
import { OUT_DEGREE_BUCKETS } from "./tlc/summary";
import { createStateDecoder, createStateEncoder, type EncodedStates } from "./transfer";
import { createCanonicalizer, getUnorderedString, type Value } from "./values";
import { createBreak } from "./worker";

const LOCKED = -1;
const BREAK_INTERVAL = 100;

export interface SharedSearch {
  index: number;
  ports: (MessagePort | undefined)[];
  fingerprints: SharedFingerprintBuffers;
  requests: Int32Array;
  remaining: Int32Array;
  counts: BigInt64Array;
}

/** A thread's share of a level. The search has handled `handled` successors of its first state, and `isInserted` says that the next one is in the shared table. */
export interface LevelStart {
  frontier: Value[][];
  nextFrontier: Value[][];
  handled: number;
  added: number;
  isInserted: boolean;
}

/** What a step found that another search took for the first state of a level. */
export interface FinishedStep {
  states: Value[][];
  fingerprintStates: Value[][];
  generated: number;
}

export interface LevelMessage {
  type: "level";
  generated: number;
  added: number;
  outDegrees: Int32Array;
  fingerprints: BigInt64Array;
}

export interface AbortMessage {
  type: "abort";
  string?: string;
}

/** The level so far of a thread whose stack is too small for the next state. */
export interface HandBackMessage {
  type: "hand-back";
  level: LevelMessage;
  rest: LevelStart;
}

export type LevelReport = AbortMessage | { type: "paused" } | LevelMessage | HandBackMessage;

export type CoordinatorMessage =
  | { type: "level" }
  | { type: "resize"; fingerprints: SharedFingerprintBuffers };

interface Expansion {
  states: Value[][];
  origin: number;
  end: number;
  handled: number;
  isHandling: boolean;
  isInserted: boolean;
  stop: "paused" | "violated" | undefined;
  added: number;
  generated: number;
  outDegrees: Int32Array;
  next: Value[][];
  fingerprintStates: Value[][];
  breakAt: number;
  canonicalize: (state: Value[]) => Value[];
}

interface LevelSearch {
  search: Search;
  environment: Environment;
  isDeadlockChecked: boolean;
  shared: SharedSearch;
  start: LevelStart;
  step?: FinishedStep;
  report: (message: LevelReport) => void;
}

/** Expands this thread's share of each level, from the level that the other threads are at. */
export const searchLevels = (options: LevelSearch) => {
  const search = options.search;
  const environment = options.environment;
  const shared = options.shared;
  const report = options.report;
  const nextAction = search.spec.next;
  const workerIndex = shared.index;
  const workerSlot = workerIndex * WORKER_INT_STRIDE;
  const countOffset = workerIndex * WORKER_COUNT_STRIDE;
  const decode = createStateDecoder(environment.variables.length);
  let sharedFingerprints = createSharedFingerprintsFromBuffers(shared.fingerprints);
  const usedBatch = { count: 0 };
  const requests = shared.requests;
  const remaining = shared.remaining;
  const counts = shared.counts;
  const generatedStates = search.isSymmetric ? createFingerprintTable() : undefined;
  const isCanonicalizedFirst = search.isSymmetric && !search.isFingerprintedFirst;
  const fingerprint = new Int32Array(2);
  let resumeLevel = () => {};
  let receiveLoot = (_states: EncodedStates) => {};
  for (const port of shared.ports) {
    if (port === undefined) continue;
    port.addEventListener("message", (event) => receiveLoot(event.data));
    port.start?.();
  }
  const isDeadlockChecked = options.isDeadlockChecked;
  const start = options.start;
  let step = options.step;
  let isStopped = false;
  let isDrawnAfterNext = false;
  let isWarned = false;
  environment.runtime.warn = () => {
    isWarned = true;
  };
  const takeBreak = createBreak();

  const answerRequest = (expansion: Expansion, request: number) => {
    const thief = Atomics.load(requests, workerSlot) - 1;
    const given = Math.floor((expansion.end - expansion.origin - 1) / 2);
    const encoder = createStateEncoder();
    const states = expansion.states.slice(expansion.end - given, expansion.end);
    const isEncoded = given > 0 && states.every((state) => encoder.encode(state));
    if (isEncoded) expansion.end -= given;
    const loot = isEncoded ? encoder.finish() : createStateEncoder().finish();
    shared.ports[thief]?.postMessage(loot, [loot.words.buffer]);
    Atomics.store(requests, workerSlot, request);
    Atomics.notify(requests, workerSlot);
  };

  const lockRequests = (expansion: Expansion) => {
    Atomics.store(remaining, workerSlot, 0);
    if (Atomics.compareExchange(requests, workerSlot, 0, LOCKED) === 0) return;
    answerRequest(expansion, LOCKED);
  };

  const unlockRequests = (expansion: Expansion) => {
    Atomics.store(remaining, workerSlot, expansion.end - expansion.origin);
    Atomics.store(requests, workerSlot, 0);
  };

  const acceptSuccessor = (expansion: Expansion, state: Value[], successor: Value[]) => {
    if (search.findViolatedActionProperty(state, successor)) return false;
    if (!search.satisfiesActionConstraints(state, successor)) {
      // TLC checks the invariants of every successor it has not seen, even outside the model.
      return !search.findViolatedInvariant(successor, state);
    }
    if (generatedStates) {
      writeStateFingerprint(successor, fingerprint);
      if (!generatedStates.insert(fingerprint[0], fingerprint[1])) return true;
    }
    if (isCanonicalizedFirst) expansion.canonicalize(successor);
    const fingerprintState = search.getFingerprintState(successor);
    writeStateFingerprint(fingerprintState, fingerprint);
    if (
      !insertSharedFingerprint(sharedFingerprints, fingerprint[0], fingerprint[1], usedBatch) &&
      !expansion.isInserted
    ) {
      return true;
    }
    expansion.isInserted = true;
    if (!isCanonicalizedFirst) expansion.canonicalize(successor);
    if (search.findViolatedInvariant(successor, state)) return false;
    if (!search.satisfiesConstraints(successor, state)) return true;
    expansion.next.push(successor);
    expansion.fingerprintStates.push(fingerprintState);
    expansion.added++;
    return true;
  };

  const finishState = (expansion: Expansion, generated: number) => {
    expansion.generated += generated;
    expansion.outDegrees[Math.min(expansion.added, OUT_DEGREE_BUCKETS - 1)]++;
    expansion.handled = 0;
    expansion.added = 0;
    expansion.origin++;
  };

  const addStep = (expansion: Expansion, finished: FinishedStep) => {
    for (; expansion.handled < finished.states.length; expansion.handled++) {
      if (isSharedFingerprintsFull(sharedFingerprints, usedBatch.count)) return "paused";
      const fingerprintState = finished.fingerprintStates[expansion.handled];
      writeStateFingerprint(fingerprintState, fingerprint);
      if (!insertSharedFingerprint(sharedFingerprints, fingerprint[0], fingerprint[1], usedBatch)) {
        continue;
      }
      expansion.next.push(finished.states[expansion.handled]);
      expansion.fingerprintStates.push(fingerprintState);
      expansion.added++;
    }
    finishState(expansion, finished.generated);
    step = undefined;
    return undefined;
  };

  const expand = (expansion: Expansion) => {
    let state: Value[];
    let position = 0;
    const onSuccessor = (successor: Successor) => {
      if (position++ < expansion.handled) return false;
      if (isSharedFingerprintsFull(sharedFingerprints, usedBatch.count)) {
        expansion.stop = "paused";
        return true;
      }
      expansion.isHandling = true;
      const isAccepted = acceptSuccessor(expansion, state, successor.state);
      expansion.isHandling = false;
      expansion.isInserted = false;
      expansion.handled++;
      if (!isAccepted) expansion.stop = "violated";
      return !isAccepted;
    };
    while (expansion.origin < expansion.end) {
      if (performance.now() >= expansion.breakAt) return "break";
      if (Atomics.load(requests, workerSlot) > 0) answerRequest(expansion, 0);
      Atomics.store(remaining, workerSlot, expansion.end - expansion.origin - 1);
      state = expansion.states[expansion.origin];
      position = 0;
      const generated =
        nextAction === undefined
          ? 0
          : forEachSuccessor(nextAction, state, environment, onSuccessor, search.spec.scope);
      if (expansion.stop === "paused") {
        expansion.stop = undefined;
        // TLC's TLCStateRandom reseeds when it draws for another state object, so the copy draws the same values again.
        expansion.states[expansion.origin] = [...state];
        return "paused";
      }
      if (expansion.stop === "violated" || (generated === 0 && isDeadlockChecked)) return undefined;
      finishState(expansion, generated);
    }
    return "done";
  };

  const steal = async (expansion: Expansion) => {
    const skipped = new Uint8Array(shared.ports.length);
    for (;;) {
      const victim = shared.ports.reduce<number | undefined>((best, port, index) => {
        if (!port || skipped[index] === 1 || Atomics.load(remaining, index * WORKER_INT_STRIDE) < 2)
          return best;
        return best === undefined ||
          Atomics.load(remaining, index * WORKER_INT_STRIDE) >
            Atomics.load(remaining, best * WORKER_INT_STRIDE)
          ? index
          : best;
      }, undefined);
      if (victim === undefined) return false;
      const victimSlot = victim * WORKER_INT_STRIDE;
      const request = Atomics.compareExchange(requests, victimSlot, 0, workerIndex + 1);
      if (request === LOCKED) skipped[victim] = 1;
      if (request > 0) await Atomics.waitAsync(requests, victimSlot, request).value;
      if (request !== 0) continue;
      const loot = await new Promise<EncodedStates>((resolve) => (receiveLoot = resolve));
      if (loot.count === 0) {
        skipped[victim] = 1;
        continue;
      }
      expansion.states = decode(loot).map(expansion.canonicalize);
      expansion.origin = 0;
      expansion.end = expansion.states.length;
      unlockRequests(expansion);
      return true;
    }
  };

  const publishCounts = (expansion: Expansion) => {
    const expanded = expansion.outDegrees.reduce((sum, count) => sum + count, 0);
    Atomics.add(counts, countOffset, 1n);
    Atomics.store(counts, countOffset + 1, BigInt(expansion.generated));
    Atomics.store(counts, countOffset + 2, BigInt(expansion.next.length));
    Atomics.store(counts, countOffset + 3, BigInt(expanded));
    Atomics.add(counts, countOffset, 1n);
  };

  const getAbort = (): AbortMessage | undefined => {
    const unorderedString = getUnorderedString();
    if (isDrawnAfterNext || isWarned) return { type: "abort" };
    return unorderedString === undefined ? undefined : { type: "abort", string: unorderedString };
  };

  const createLevelMessage = (expansion: Expansion): LevelMessage => ({
    type: "level",
    generated: expansion.generated,
    added: expansion.next.length,
    outDegrees: expansion.outDegrees,
    fingerprints: search.getStoredFingerprints(expansion.next, expansion.fingerprintStates),
  });

  const createExpansion = (): Expansion => ({
    states: start.frontier,
    origin: 0,
    end: start.frontier.length,
    handled: start.handled,
    isHandling: false,
    isInserted: start.isInserted,
    stop: undefined,
    added: start.added,
    generated: 0,
    outDegrees: new Int32Array(OUT_DEGREE_BUCKETS),
    next: [],
    fingerprintStates: [],
    breakAt: performance.now() + BREAK_INTERVAL,
    canonicalize: createCanonicalizer(),
  });

  const runLevel = async (expansion: Expansion): Promise<LevelReport> => {
    environment.runtime.getCurrentState = () => {
      if (expansion.isHandling) isDrawnAfterNext = true;
      return expansion.states[expansion.origin];
    };
    while (!isStopped) {
      const status = (step && addStep(expansion, step)) ?? expand(expansion);
      if (status === undefined) return { type: "abort" };
      // HACK: Bun frees memory on event loop timers, so a long level returns to the loop.
      if (status === "break") {
        publishCounts(expansion);
        await takeBreak();
        expansion.breakAt = performance.now() + BREAK_INTERVAL;
        continue;
      }
      lockRequests(expansion);
      if (status === "paused") {
        flushSharedFingerprints(sharedFingerprints, usedBatch);
        const resumed = new Promise<void>((resolve) => (resumeLevel = resolve));
        report({ type: "paused" });
        await resumed;
        unlockRequests(expansion);
        continue;
      }
      if (!(await steal(expansion))) break;
    }
    flushSharedFingerprints(sharedFingerprints, usedBatch);
    publishCounts(expansion);
    const abort = getAbort();
    if (abort) return abort;
    start.frontier = start.nextFrontier.concat(expansion.next);
    start.nextFrontier = [];
    start.handled = 0;
    start.added = 0;
    start.isInserted = false;
    Atomics.store(remaining, workerSlot, start.frontier.length);
    return createLevelMessage(expansion);
  };

  const handBack = (expansion: Expansion): LevelReport => {
    lockRequests(expansion);
    Atomics.store(requests, workerSlot, 0);
    flushSharedFingerprints(sharedFingerprints, usedBatch);
    return (
      getAbort() ?? {
        type: "hand-back",
        level: createLevelMessage(expansion),
        rest: {
          frontier: expansion.states.slice(expansion.origin, expansion.end),
          nextFrontier: start.nextFrontier.concat(expansion.next),
          handled: expansion.handled,
          added: expansion.added,
          isInserted: expansion.isInserted,
        },
      }
    );
  };

  const startLevel = () => {
    const expansion = createExpansion();
    runLevel(expansion)
      .catch((error: unknown): LevelReport =>
        isStackOverflow(error) ? handBack(expansion) : { type: "abort" },
      )
      .then((message) => {
        if (!isStopped) report(message);
      });
  };
  startLevel();
  return {
    receive: (message: CoordinatorMessage) => {
      if (message.type === "level") return startLevel();
      sharedFingerprints = createSharedFingerprintsFromBuffers(message.fingerprints);
      resumeLevel();
    },
    stop: () => {
      isStopped = true;
    },
  };
};
