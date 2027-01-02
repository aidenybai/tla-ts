import { getJsTlaRuntime } from "./compile";
import { TlaWithheldValueError } from "./errors";
import { natives } from "./js-tla-native";
import type { PlainRecord } from "./plain-module";
import { createCheckEnvironment, createSearch, reportStartup } from "./search";
import { getSpecDescription, type SpecAction } from "./spec-description";
import {
  claimState,
  getClaimWord,
  getStatusWord,
  notify,
  RESULTS,
  STARTED,
  STOPPED,
  WORKER_GONE,
  WORKER_READY,
} from "./successor-control";
import {
  addTableObjects,
  createObjectTable,
  extendStringOrder,
  getActionRange,
  type ObjectTable,
  type WorkerResult,
  type WorkerData,
  type WorkerMessage,
  type WorkerStartup,
  type WorkerUpdate,
} from "./successor-workers";
import { expandAhead } from "./state-expansion";
import { getCheckerConfigStrings } from "./tlc/tlc-operators";
import { readWorkerProgram } from "./typescript/spec/worker-program";
import { installWorkerValues } from "./typescript/spec/worker-values";
import { createStateDecoder, createStateEncoder, type EncodedStates } from "./transfer";
import { getRankedCount, getValueFlags, raiseValueFlags, rankString, type Value } from "./values";

const SHOULD_NOT_USE_STARTUP_CACHE = false;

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
    SHOULD_NOT_USE_STARTUP_CACHE,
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
  const decode = createStateDecoder(environment.variables.length);
  const queued = new Map<
    number,
    {
      state: Value[] | undefined;
      level: number;
      table: ObjectTable;
      part: number;
      parts: number;
    }
  >();
  let nextActions: readonly SpecAction[] | undefined;
  const getPartActions = (part: number, parts: number) => {
    if (parts === 1) return undefined;
    nextActions ??= getSpecDescription(
      start.config,
      environment,
      specification.instanceActions,
      getCheckerConfigStrings(environment.runtime.seed),
    ).actions;
    const range = getActionRange(part, parts, nextActions.length);
    return nextActions.slice(range.from, range.to);
  };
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
      for (let offset = 0; offset < update.states.length; offset++) {
        const objectLists: object[][] = [];
        const state = decode(update.states[offset], table, objectLists)[0];
        if (state !== undefined) addTableObjects(table, objectLists[0] ?? []);
        for (let part = 0; part < update.parts; part++) {
          queued.set(update.first + (offset + 1) * update.parts - 1 - part, {
            state,
            level: update.levels[offset],
            table,
            part,
            parts: update.parts,
          });
        }
      }
      incoming = threads.receiveMessageOnPort(port);
    }
  };
  const send = (result: WorkerResult) => {
    port.postMessage(result);
    Atomics.store(control, claimWord, -1);
    notify(control, RESULTS);
  };
  const expand = (index: number) => {
    receive();
    for (const queuedIndex of queued.keys()) if (queuedIndex < index) queued.delete(queuedIndex);
    const entry = queued.get(index);
    queued.delete(index);
    if (entry === undefined) return end();
    const parent = entry.state;
    if (parent === undefined) {
      return send({
        kind: "expanded",
        index,
        epoch: entry.table.epoch,
        expansionTime: 0,
        successors: undefined,
        hashes: undefined,
        fingerprints: undefined,
        actions: [],
        strings: [],
        marks: [],
        flags: getValueFlags(),
        events: undefined,
      });
    }
    isShown = false;
    const expansion = expandAhead(
      {
        next,
        scope: search.spec.scope,
        environment,
        actions: getPartActions(entry.part, entry.parts),
      },
      parent,
      entry.level,
      seenSlots,
      startup.isRepeatSkipped,
    );
    const successors = expansion.successors;
    const encoded: (EncodedStates | undefined)[] = [];
    const isEncoded =
      expansion.isKept &&
      !isShown &&
      successors.states.every((state, position) => {
        if (state === undefined) {
          const earlier = successors.repeats[position];
          encoded.push(earlier === -1 ? undefined : encoded[earlier]);
          return true;
        }
        const encoder = createStateEncoder();
        if (!encoder.encode(state, entry.table)) return false;
        encoded.push(encoder.finish());
        return true;
      });
    const result: WorkerResult = {
      kind: "expanded",
      index,
      epoch: entry.table.epoch,
      expansionTime: expansion.expansionTime,
      successors: isEncoded ? encoded : undefined,
      hashes: isEncoded ? Int32Array.from(successors.hashes) : undefined,
      fingerprints: isEncoded ? Int32Array.from(successors.fingerprints) : undefined,
      actions: expansion.actions,
      strings: expansion.strings,
      marks: expansion.marks,
      flags: expansion.flags,
      events: expansion.events,
    };
    send(result);
    if (expansion.isThrown) end();
  };
  Atomics.store(control, getStatusWord(data.worker), WORKER_READY);
  const claim = () => claimState(control, start.window, data.worker);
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
