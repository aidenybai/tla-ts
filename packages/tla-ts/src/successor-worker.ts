import type { MessagePort } from "node:worker_threads";
import { compileTypeScriptFile } from "./cli/typescript";
import { printModule } from "./printer";
import { createCheckEnvironment, createSearch, reportStartup } from "./search";
import {
  CLAIM,
  EXPANDING,
  getClaimWord,
  getStatusWord,
  notify,
  PUBLISHED,
  RESULTS,
  SIGNAL,
  STOPPED,
  WORKER_GONE,
  WORKER_READY,
  type WorkerResult,
  type WorkerStart,
  type WorkerUpdate,
} from "./successor-workers";
import { forEachSuccessor, type Successor } from "./successors";
import { createStateDecoder, createStateEncoder, type EncodedStates } from "./transfer";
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
import { CHECK_STACK_MB } from "./worker";

// A thread of a check's successor workers (see successor-workers.ts): the supervisor, which starts
// the workers and marks each one gone as it ends, out of memory too, which the search, blocked as it
// waits, can't hear of itself; or a worker.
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
  data.ports.forEach((port, worker) => {
    const thread = new threads.Worker(new URL(import.meta.url), {
      workerData: { start: data.start, port, worker } satisfies WorkerData,
      transferList: [port],
      resourceLimits: { stackSizeMb: CHECK_STACK_MB, maxOldGenerationSizeMb: data.heapLimitMb },
      // The check prints what the program prints, so a worker's own output goes nowhere.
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
  });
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
  const compiled = await compileTypeScriptFile(start.programPath, start.settings.maxSetSize);
  const modules = new Map(start.modules);
  const classes = new Map(start.classes);
  // Whether the expansion under way printed, or warned, which the search would show as it expands.
  let isShown = false;
  const created = createCheckEnvironment(
    start.config,
    {
      ...start.settings,
      source: printModule(compiled.source),
      loadModule: (name) => (modules.has(name) ? modules.get(name) : compiled.loadModule(name)),
      loadClass: (name) => classes.get(name),
      preparedModules: compiled.preparedModules,
    },
    () => {
      isShown = true;
    },
  );
  const specification = created.specification;
  const environment = specification.environment;
  reportStartup(specification, start.config, (progress) => {
    if (progress.kind === "warning") isShown = true;
  });
  const search = createSearch(
    start.config,
    environment,
    () => created.order.getDeclarationOrder("variable"),
    undefined,
    specification.moduleOperators,
    specification.runtimeInvariants,
  );
  const next = search?.spec.next;
  // The worker ranked the strings that the search ranked as it started, before those it ranked
  // since, unless their starts differ, where the worker leaves the search to itself.
  const ranked = getRankedStrings();
  if (
    search === undefined ||
    next === undefined ||
    ranked.length > start.strings.length ||
    ranked.some((text, rank) => start.strings[rank] !== text)
  ) {
    return end();
  }
  start.strings.slice(ranked.length).forEach(rankString);
  raiseValueFlags(start.flags);
  if (getValueFlags() !== start.flags) return end();
  const decode = createStateDecoder(environment.variables.length);
  const queued = new Map<number, { state: EncodedStates; level: number }>();
  const receive = () => {
    let received = threads.receiveMessageOnPort(port);
    while (received) {
      const update: WorkerUpdate = received.message;
      update.strings.forEach(rankString);
      raiseValueFlags(update.flags);
      update.states.forEach((state, offset) =>
        queued.set(update.first + offset, { state, level: update.levels[offset] }),
      );
      received = threads.receiveMessageOnPort(port);
    }
  };
  const send = (result: WorkerResult) => {
    port.postMessage(result);
    Atomics.store(control, claimWord, -1);
    notify(control, RESULTS);
  };
  // The next state that no one has taken, once the search publishes it, or -1 once it stops.
  const claim = () => {
    for (;;) {
      if (Atomics.load(control, STOPPED) === 1) return -1;
      const signal = Atomics.load(control, SIGNAL);
      const index = Atomics.load(control, CLAIM);
      const bound = Math.min(
        Atomics.load(control, PUBLISHED),
        Atomics.load(control, EXPANDING) + start.window,
      );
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
    const objectLists: object[][] = [];
    const parent: Value[] | undefined = decode(entry.state, [], objectLists)[0];
    if (parent === undefined) {
      return send({ index, successors: undefined, actions: [], strings: [], marks: [], flags });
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
    const strings = getRankedStrings(rankedCount);
    const isOrdered = getUnorderedString() === undefined;
    truncateStringOrder(rankedCount);
    const isKept =
      !isThrown &&
      !isShown &&
      isOrdered &&
      getValueFlags() === flags &&
      getModelValueCount() === modelValueCount;
    const encoder = createStateEncoder();
    const numbers = new Map(objectLists[0]?.map((object, number) => [object, number]));
    const isEncoded =
      isKept && successors.every((successor) => encoder.encode(successor.state, numbers));
    const result: WorkerResult = {
      index,
      successors: isEncoded ? encoder.finish() : undefined,
      actions: successors.map((successor) => successor.action),
      strings,
      marks,
      flags,
    };
    send(result);
    // An evaluation that threw may leave what it cached half made, and ends the search anyway.
    if (isThrown) end();
  };
  Atomics.store(control, getStatusWord(data.worker), WORKER_READY);
  for (let index = claim(); index !== -1; index = claim()) expand(index);
  end();
};

const data: SupervisorData | WorkerData = threads.workerData;
if ("ports" in data) supervise(data);
else void work(data);
