import type { MessagePort } from "node:worker_threads";
import { getJsTlaRuntime } from "./compile";
import { natives } from "./js-tla-native";
import { createCheckEnvironment, createSearch, reportStartup } from "./search";
import {
  CLAIM,
  LIMIT,
  getClaimWord,
  getThreadTime,
  getStatusWord,
  notify,
  PUBLISHED,
  RESULTS,
  SIGNAL,
  STARTED,
  STOPPED,
  WORKER_GONE,
  WORKER_READY,
  addTableObjects,
  createObjectTable,
  extendStringOrder,
  type ObjectTable,
  type WorkerResult,
  type WorkerStart,
  type WorkerStartup,
  type WorkerUpdate,
} from "./successor-workers";
import { getStateHash, hasSeenFingerprint, writeStateFingerprint } from "./fingerprints";
import { forEachSuccessor, type Successor } from "./successors";
import { readWorkerProgram } from "./typescript/spec/worker-program";
import { installWorkerValues } from "./typescript/spec/worker-values";
import { createStateDecoder, createStateEncoder, type EncodedStates } from "./transfer";
import {
  freezeStringOrder,
  getFingerprintError,
  getModelValueCount,
  getRankedCount,
  getRankedStrings,
  getUnorderedString,
  getValueFlags,
  raiseValueFlags,
  rankString,
  truncateStringOrder,
  type Value,
} from "./values";
import { CHECK_STACK_MB } from "./worker";

const threads: typeof import("node:worker_threads") =
  process.getBuiltinModule("node:worker_threads");

interface SupervisorData {
  start: WorkerStart;
  ports: MessagePort[];
  heapLimitMb: number;
}

interface WorkerData {
  start: WorkerStart;
  port: MessagePort;
  worker: number;
}

const supervise = (data: SupervisorData) => {
  const control = data.start.control;
  const spawn = (worker: number, port: MessagePort) => {
    const thread = new threads.Worker(new URL(import.meta.url), {
      workerData: { start: data.start, port, worker } satisfies WorkerData,
      transferList: [port],
      resourceLimits: { stackSizeMb: CHECK_STACK_MB, maxOldGenerationSizeMb: data.heapLimitMb },
      stdout: true,
      stderr: true,
    });
    thread.stdout.resume();
    thread.stderr.resume();
    const end = () => {
      Atomics.store(control, getStatusWord(worker), WORKER_GONE);
      notify(control, RESULTS);
    };
    thread.on("error", end);
    thread.on("exit", end);
  };
  for (let worker = 0; worker < data.ports.length; worker++) spawn(worker, data.ports[worker]);
};

const work = async (data: WorkerData) => {
  const start = data.start;
  const control = start.control;
  const port = data.port;
  const claimWord = getClaimWord(data.worker);
  const end = () => {
    Atomics.store(control, getStatusWord(data.worker), WORKER_GONE);
    notify(control, RESULTS);
    process.exit(0);
  };
  const preparedModules = readWorkerProgram(start.program, await getJsTlaRuntime());
  const modules = new Map(start.modules);
  const classes = new Map(start.classes);
  let isShown = false;
  const created = createCheckEnvironment(
    start.config,
    {
      ...start.settings,
      source: start.source,
      rankedStrings: start.strings,
      loadModule: (name) => modules.get(name),
      loadClass: (name) => classes.get(name),
      preparedModules,
      natives,
      localFacts: start.program.localFacts,
    },
    () => {
      isShown = true;
    },
  );
  const specification = created.specification;
  const environment = specification.environment;
  Atomics.wait(control, STARTED, 0);
  const received = threads.receiveMessageOnPort(port);
  if (Atomics.load(control, STOPPED) === 1 || received === undefined) return end();
  const startup: WorkerStartup = received.message;
  for (const entry of startup.modules) modules.set(entry[0], entry[1]);
  for (const entry of startup.classes) classes.set(entry[0], entry[1]);
  if (!extendStringOrder(startup.strings)) return end();
  const seeds = installWorkerValues(startup.values, preparedModules, environment);
  reportStartup(specification, start.config, (progress) => {
    if (progress.kind === "warning") isShown = true;
  });
  const search = createSearch(
    start.config,
    environment,
    created,
    undefined,
    specification.moduleOperators,
  );
  const next = search.spec.next;
  if (next === undefined || getRankedCount() > startup.strings.length) return end();
  raiseValueFlags(startup.flags);
  if (getValueFlags() !== startup.flags) return end();
  const decode = createStateDecoder(environment.variables.length);
  const encodedAt = new Map<number, number>();
  const queued = new Map<
    number,
    { state: Value[] | undefined; level: number; table: ObjectTable }
  >();
  let table = createObjectTable(-1);
  let seenSlots = new Int32Array(start.seen);
  const receive = () => {
    let incoming = threads.receiveMessageOnPort(port);
    while (incoming) {
      const update: WorkerUpdate = incoming.message;
      for (const item of update.strings) rankString(item);
      raiseValueFlags(update.flags);
      if (update.seen !== undefined) seenSlots = new Int32Array(update.seen);
      if (update.epoch !== table.epoch) table = createObjectTable(update.epoch, seeds);
      for (let offset = 0; offset < update.states.length; offset++) {
        const objectLists: object[][] = [];
        const state = decode(update.states[offset], table.objects, objectLists)[0];
        if (state !== undefined) addTableObjects(table, objectLists[0] ?? []);
        queued.set(update.first + offset, { state, level: update.levels[offset], table });
      }
      incoming = threads.receiveMessageOnPort(port);
    }
  };
  const send = (result: WorkerResult) => {
    port.postMessage(result);
    Atomics.store(control, claimWord, -1);
    notify(control, RESULTS);
  };
  const claim = () => {
    for (;;) {
      if (Atomics.load(control, STOPPED) === 1) return -1;
      const signal = Atomics.load(control, SIGNAL);
      const index = Atomics.load(control, CLAIM);
      const bound = Math.min(Atomics.load(control, PUBLISHED), Atomics.load(control, LIMIT));
      if (index < bound) {
        Atomics.store(control, claimWord, index);
        if (Atomics.compareExchange(control, CLAIM, index, index + 1) === index) return index;
        Atomics.store(control, claimWord, -1);
        continue;
      }
      Atomics.wait(control, SIGNAL, signal);
    }
  };
  const expand = (index: number) => {
    receive();
    for (const queuedIndex of queued.keys()) if (queuedIndex < index) queued.delete(queuedIndex);
    const entry = queued.get(index);
    queued.delete(index);
    if (entry === undefined) return end();
    const flags = getValueFlags();
    const modelValueCount = getModelValueCount();
    const parent = entry.state;
    if (parent === undefined) {
      return send({
        index,
        epoch: entry.table.epoch,
        overhead: 0,
        successors: undefined,
        hashes: undefined,
        fingerprints: undefined,
        actions: [],
        strings: [],
        marks: [],
        flags,
      });
    }
    const rankedCount = getRankedCount();
    freezeStringOrder();
    isShown = false;
    environment.runtime.getLevel = (state) => (state === parent ? entry.level : entry.level + 1);
    environment.runtime.getCurrentState = () => parent;
    const successors: Successor[] = [];
    const marks: number[] = [];
    const isThrown = (() => {
      try {
        forEachSuccessor(
          next,
          parent,
          environment,
          (successor) => {
            successors.push(successor);
            marks.push(getRankedCount() - rankedCount);
            return false;
          },
          search.spec.scope,
        );
        return false;
      } catch {
        return true;
      }
    })();
    const expandedAt = getThreadTime();
    const strings = getRankedStrings(rankedCount);
    const isOrdered = getUnorderedString() === undefined;
    truncateStringOrder(rankedCount);
    const isKept =
      !isThrown &&
      !isShown &&
      isOrdered &&
      getValueFlags() === flags &&
      getModelValueCount() === modelValueCount;
    const hashes = new Int32Array(successors.length).fill(-1);
    const fingerprints = new Int32Array(2 * successors.length);
    if (isKept) {
      for (const [position, successor] of successors.entries()) {
        if (successor.state.some((value) => getFingerprintError(value) !== undefined)) continue;
        hashes[position] = getStateHash(successor.state);
        writeStateFingerprint(successor.state, fingerprints.subarray(2 * position));
      }
    }
    const numbers = entry.table.numbers;
    const encoded: (EncodedStates | undefined)[] = [];
    encodedAt.clear();
    const isEncoded =
      isKept &&
      successors.every((successor, position) => {
        const hash = hashes[position];
        const first = fingerprints[2 * position];
        const second = fingerprints[2 * position + 1];
        if (hash !== -1 && hasSeenFingerprint(seenSlots, hash, first, second)) {
          encoded.push(undefined);
          return true;
        }
        const earlier = startup.isRepeatSkipped && hash !== -1 ? encodedAt.get(hash) : undefined;
        if (
          earlier !== undefined &&
          fingerprints[2 * earlier] === first &&
          fingerprints[2 * earlier + 1] === second
        ) {
          encoded.push(encoded[earlier]);
          return true;
        }
        const encoder = createStateEncoder();
        if (!encoder.encode(successor.state, numbers)) return false;
        encoded.push(encoder.finish());
        if (hash !== -1 && earlier === undefined) encodedAt.set(hash, position);
        return true;
      });
    const result: WorkerResult = {
      index,
      epoch: entry.table.epoch,
      overhead: getThreadTime() - expandedAt,
      successors: isEncoded ? encoded : undefined,
      hashes: isEncoded ? hashes : undefined,
      fingerprints: isEncoded ? fingerprints : undefined,
      actions: successors.map((successor) => successor.action),
      strings,
      marks,
      flags,
    };
    send(result);
    if (isThrown) end();
  };
  Atomics.store(control, getStatusWord(data.worker), WORKER_READY);
  for (let index = claim(); index !== -1; index = claim()) expand(index);
  end();
};

const data: SupervisorData | WorkerData = threads.workerData;
if ("ports" in data) supervise(data);
else void work(data);
