import { getJsTlaRuntime } from "./compile";
import { TlaWithheldValueError } from "./errors";
import { natives } from "./js-tla-native";
import type { PlainRecord } from "./plain-module";
import { createCheckEnvironment, createSearch, reportStartup } from "./search";
import {
  CLAIM,
  LIMIT,
  getClaimWord,
  getStatusWord,
  notify,
  PUBLISHED,
  RESULTS,
  SIGNAL,
  STARTED,
  STOPPED,
  WORKER_GONE,
  WORKER_READY,
} from "./successor-control";
import {
  addTableObjects,
  createObjectTable,
  createSuccessorList,
  extendStringOrder,
  type ObjectTable,
  type WorkerResult,
  type WorkerData,
  type WorkerMessage,
  type WorkerStartup,
  type WorkerUpdate,
} from "./successor-workers";
import { forEachSuccessor } from "./successors";
import { readWorkerProgram } from "./typescript/spec/worker-program";
import { installWorkerValues } from "./typescript/spec/worker-values";
import { createStateDecoder, createStateEncoder } from "./transfer";
import {
  freezeStringOrder,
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

const threads: typeof import("node:worker_threads") =
  process.getBuiltinModule("node:worker_threads");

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
  const runtime = await getJsTlaRuntime();
  const plain = await new Promise<PlainRecord | undefined>((resolve) =>
    port.once("message", resolve),
  );
  const preparedModules = readWorkerProgram({ ...start.program, plain }, runtime);
  const laidOut =
    preparedModules[
      start.program.modules.findIndex((workerModule) => workerModule.kind === "layout")
    ]?.module;
  let isPlainRebuilt = false;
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
      onPlainModule: start.settings.isSanyAccepted
        ? undefined
        : (module) => {
            if (module === laidOut) isPlainRebuilt = true;
          },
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
  reportStartup(
    specification,
    start.config,
    (progress) => {
      if (progress.kind === "warning") isShown = true;
    },
    undefined,
    false,
  );
  const search = createSearch(
    start.config,
    environment,
    created,
    undefined,
    specification.moduleOperators,
  );
  const next = search.spec.next;
  if (next === undefined || isPlainRebuilt || getRankedCount() > startup.strings.length) {
    return end();
  }
  raiseValueFlags(startup.flags);
  if (getValueFlags() !== startup.flags) return end();
  const decoder = createStateDecoder(environment.variables.length);
  const encoder = createStateEncoder();
  const queued = new Map<
    number,
    { state: Value[] | undefined; level: number; table: ObjectTable }
  >();
  let table = createObjectTable(-1, seeds);
  let seenSlots = new Int32Array(start.seen);
  const receive = () => {
    let incoming = threads.receiveMessageOnPort(port);
    while (incoming) {
      const update: WorkerUpdate = incoming.message;
      for (const item of update.strings) rankString(item);
      raiseValueFlags(update.flags);
      if (update.seen !== undefined) seenSlots = new Int32Array(update.seen);
      if (update.epoch !== table.epoch) table = createObjectTable(update.epoch, seeds);
      for (let offset = 0; offset < update.starts.length; offset++) {
        const position = update.starts[offset];
        const objectLists: object[][] = [];
        const state =
          position === -1
            ? undefined
            : decoder.decodeAt(update.states, table, position, objectLists);
        if (state !== undefined) addTableObjects(table, objectLists[0]);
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
        kind: "expanded",
        index,
        epoch: entry.table.epoch,
        expansionTime: 0,
        successors: undefined,
        starts: undefined,
        hashes: undefined,
        fingerprints: undefined,
        actions: [],
        strings: [],
        marks: [],
        flags,
        events: undefined,
      });
    }
    const startedAt = performance.now();
    const rankedCount = getRankedCount();
    freezeStringOrder();
    isShown = false;
    environment.runtime.reportedEvents.clear();
    environment.runtime.getLevel = (state) => (state === parent ? entry.level : entry.level + 1);
    environment.runtime.getCurrentState = () => parent;
    const actions: (string | undefined)[] = [];
    const marks: number[] = [];
    const successors = createSuccessorList(seenSlots, startup.isRepeatSkipped);
    const isThrown = (() => {
      try {
        forEachSuccessor(
          next,
          parent,
          environment,
          (successor) => {
            actions.push(successor.action);
            marks.push(getRankedCount() - rankedCount);
            successors.add(successor.state);
            return false;
          },
          search.spec.scope,
        );
        return false;
      } catch (error) {
        if (error instanceof TlaWithheldValueError) throw error;
        return true;
      }
    })();
    const expandedAt = performance.now();
    const strings = getRankedStrings(rankedCount);
    const isOrdered = getUnorderedString() === undefined;
    truncateStringOrder(rankedCount);
    const isKept =
      !isThrown &&
      !isShown &&
      isOrdered &&
      getValueFlags() === flags &&
      getModelValueCount() === modelValueCount;
    const starts = new Int32Array(successors.states.length);
    let isEncoded = isKept;
    for (let position = 0; isEncoded && position < starts.length; position++) {
      const state = successors.states[position];
      const earlier = successors.repeats[position];
      if (state === undefined) {
        starts[position] = earlier === -1 ? -1 : starts[earlier];
        continue;
      }
      starts[position] = encoder.getLength();
      isEncoded = encoder.encode(state, entry.table);
    }
    const encoded = encoder.finish();
    const result: WorkerResult = {
      kind: "expanded",
      index,
      epoch: entry.table.epoch,
      expansionTime: expandedAt - startedAt,
      successors: isEncoded ? encoded : undefined,
      starts: isEncoded ? starts : undefined,
      hashes: isEncoded ? Int32Array.from(successors.hashes) : undefined,
      fingerprints: isEncoded ? Int32Array.from(successors.fingerprints) : undefined,
      actions,
      strings,
      marks,
      flags,
      events:
        environment.runtime.reportedEvents.size === 0
          ? undefined
          : [...environment.runtime.reportedEvents],
    };
    send(result);
    if (isThrown) end();
  };
  Atomics.store(control, getStatusWord(data.worker), WORKER_READY);
  for (let index = claim(); index !== -1; index = claim()) expand(index);
  end();
};

const workerData: WorkerData = threads.workerData;
work(workerData).catch((error: unknown) => {
  if (error instanceof TlaWithheldValueError) {
    workerData.port.postMessage({
      kind: "withheld",
      definition: error.definition,
    } satisfies WorkerMessage);
  }
  throw error;
});
