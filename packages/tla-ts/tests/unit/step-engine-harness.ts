import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll } from "vite-plus/test";
import type { CheckOptions, EndlessCounter } from "../../src/check";
import type { CliSettings } from "../../src/search";

export interface EngineResult {
  status: string;
  distinct: number;
  generated: number;
  queued: number;
  counter: EndlessCounter | undefined;
  /** Whether a proof covered every later value of a stored time. */
  isTimeProved: boolean;
  message: string | undefined;
  trace: string[];
  /** Each step of the trace with its location, then the locations of the error's call stack. */
  locations: string[];
  prints: string[];
  /** The task that each function leaves and the functions that throw, once each and in the order that the check meets them. */
  notes: string[];
  overflowPoints: number;
  metLaws: string[];
  entries: [string, number][];
  fallbacks: [string, number][];
  crossings: [string, number][];
  pureCrossingSites: [string, number][];
  isHeapKept: boolean;
  /** For each start of several workers, how many states waited each time the check offered them some. */
  offers: number[][];
  isLowered: boolean;
  rankedCount: number;
  unorderedString: string | undefined;
}

export type Mode = "default" | "off" | "on" | "differential" | "differential-nested";

export interface CheckSettings
  extends
    Pick<
      CheckOptions,
      "coverage" | "dump" | "isContinued" | "maxHeapObjects" | "maxStoredValues" | "workers"
    >,
    Pick<CliSettings, "runtimeInvariants"> {
  /** Lines to add to the model's configuration. */
  config?: string;
  /** False where a call may throw an error that isn't a fault, as without -strictThrows. */
  isStrict?: boolean;
  /** True to check each written type while the model runs, as with -checkTypes. */
  isTypeChecked?: boolean;
  /** True to run the model on the fast path where it can, as the command line does. */
  isLowerable?: boolean;
  /** The point of the native code where a stack overflow is thrown, of the overflowPoints that the check passes. */
  overflowAt?: number;
}

interface StepEngineHarness {
  checkModel: (
    source: string,
    mode: Mode,
    fileName?: string,
    change?: [string, string],
    settings?: CheckSettings,
  ) => Promise<EngineResult>;
  checkTest262Script: (source: string, mode: Mode) => Promise<EngineResult>;
  checkSloppyScript: (source: string, mode: Mode) => Promise<EngineResult>;
}

const createWorker = (
  mode: Mode,
  countedSuccessors: number,
  countedStates: number,
  countedClockStates: number,
  countedOrderStates: number,
) => {
  const worker = new Worker(
    `const { register } = require("node:module");
  const { parentPort, workerData } = require("node:worker_threads");
  // HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
  register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
    next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context).catch(() => next(specifier + "/index.ts", context)) : Promise.reject(error)));
  // HACK: a proof about an endless counter starts at a count of calls that takes a test too long to reach.
  export const load = async (url, context, next) => {
    const loaded = await next(url, context);
    const overflow = url.endsWith("/src/step-engine/native-code.ts")
      ? "  natives.fragments.set(key, placeholder);\\\\n"
      : url.endsWith("/src/step-engine/native-heap.ts") ? "    this.objectClass[id] = cls;\\\\n" : undefined;
    // HACK: a stack overflow comes at a point of the native code that depends on the machine, so a test throws one at a count of these points.
    if (overflow !== undefined) {
      const source = String(loaded.source);
      if (!source.includes(overflow)) throw new Error("no place for an overflow in " + url);
      return { ...loaded, source: source.replaceAll(overflow, overflow + "globalThis.overflow();\\\\n") };
    }
    if (!url.endsWith("/src/endless-counter.ts")) return loaded;
    return { ...loaded, source: String(loaded.source).replace("COUNTED_SUCCESSORS = 10_000", "COUNTED_SUCCESSORS = " + \` + workerData.countedSuccessors + \`).replace("COUNTED_STATES = 500_000", "COUNTED_STATES = " + \` + workerData.countedStates + \`).replace("COUNTED_CLOCK_STATES = 100_000", "COUNTED_CLOCK_STATES = " + \` + workerData.countedClockStates + \`).replace("COUNTED_ORDER_STATES = 100", "COUNTED_ORDER_STATES = " + \` + workerData.countedOrderStates + \`) };
  };\`));
  const loading = Promise.all([
    import(workerData.source + "/parallel.ts"),
    import(workerData.source + "/typescript/spec/model.ts"),
    import(workerData.source + "/typescript/spec/prepare.ts"),
    import(workerData.source + "/step-engine/engine.ts"),
    import(workerData.source + "/values.ts"),
    import(workerData.source + "/typescript/spec/compile.ts"),
    import(workerData.source + "/typescript/spec/worker-program.ts"),
    import(workerData.source + "/successor-workers.ts"),
    import(workerData.source + "/contracts/desugar.ts"),
  ]).then((modules) => {
    // HACK: ProgramCode holds the environment of a model that reads process, so every mode needs the same one.
    delete process.env.TLA_TS_STEP_ENGINE;
    return modules;
  }).then(([parallel, model, prepare, engine, values, compile, workerProgram, successorWorkers, language]) => ({
    desugar: language.desugar,
    check: parallel.check,
    compileModelToJsTla: model.compileModelToJsTla,
    compileToJsTla: compile.compileToJsTla,
    steps: prepare.SCRIPT_STEPS,
    runtime: prepare.prepareRuntime(workerData.directory),
    counts: engine.counts,
    registers: engine.registers,
    formatValue: values.formatValue,
    getRankedCount: values.getRankedCount,
    getUnorderedString: values.getUnorderedString,
    encodeWorkerModules: workerProgram.encodeWorkerModules,
    createHandoffPace: successorWorkers.createHandoffPace,
    encodeValues: successorWorkers.successorWorkerLauncher.encodeValues,
  }));
  const createOfferRecorder = (loaded, offers) => ({
    encodeValues: loaded.encodeValues,
    launch: () => ({
      start: (_startup, _seeds, states, _levels, _first, leastWaiting) => {
        const pace = loaded.createHandoffPace(1, leastWaiting);
        const offered = [];
        offers.push(offered);
        return {
          take: (index) => {
            if (pace.isDue(0, states.length - index)) offered.push(states.length - index);
            return undefined;
          },
          addSeen: () => {},
          stop: () => {},
        };
      },
      stop: () => {},
    }),
  });
  parentPort.on("message", async (spec) => {
    const loaded = await loading;
    const counts = loaded.counts;
    let overflowPoints = 0;
    let prints = [];
    globalThis.overflow = () => {
      overflowPoints += 1;
      if (overflowPoints === spec.settings?.overflowAt) throw new RangeError("Maximum call stack size exceeded");
    };
    const run = async (limitedInstances) => {
      counts.entries.clear();
      counts.fallbacks.clear();
      counts.crossings.clear();
      counts.pureCrossingSites.clear();
      const compiled = spec.isTest262Host
        ? loaded.compileToJsTla(spec.source, spec.fileName, loaded.runtime, { isModule: false, model: { steps: loaded.steps, entries: [], isTest262Host: true } })
        : loaded.compileModelToJsTla(loaded.desugar(spec.source, spec.fileName, "check"), spec.fileName, loaded.runtime, { isStrict: spec.settings?.isStrict ?? true, isLowerable: spec.settings?.isLowerable ?? false, isTypeChecked: spec.settings?.isTypeChecked ?? false, limitedInstances });
      const code = compiled.loadModule("ProgramCode");
      if (spec.change !== undefined && !code.includes(spec.change[0])) throw new Error("ProgramCode has no " + spec.change[0]);
      let counter;
      let isTimeProved = false;
      prints = [];
      const metLaws = [];
      const notes = new Set();
      const offers = [];
      const change = (given) => (spec.change === undefined ? {} : {
        preparedModules: given.preparedModules.filter((prepared) => prepared.name !== "ProgramCode"),
        loadModule: (name) => (name === "ProgramCode" ? given.loadModule(name).replace(spec.change[0], spec.change[1]) : given.loadModule(name)),
      });
      const configure = (given) => ({
        ...given,
        ...change(given),
        config: [given.config, spec.settings?.config ?? ""].join("\\n"),
        learnKeys: (keys) => configure(given.learnKeys(keys)),
      });
      const result = await loaded.check({
        ...spec.settings,
        ...configure(compiled),
        ...(spec.settings?.workers === undefined
          ? { workers: 1 }
          : {
              getWorkerProgram: loaded.encodeWorkerModules(compiled.preparedModules),
              successorWorkers: createOfferRecorder(loaded, offers),
            }),
        onPrint: (text) => prints.push(text),
        onLawMet: (name) => metLaws.push(name),
        onTaskLeft: (binding, task) => notes.add(binding + ": " + task),
        onThrow: (binding) => {
          notes.add(binding + ": throw");
          return undefined;
        },
        writeFile: () => {},
        onProgress: (progress) => {
          if (progress.kind === "endless-counter") counter = progress;
          if (progress.kind === "endless-time") isTimeProved = true;
        },
      });
      const limited = compiled.limitedClasses;
      if (limited?.isDroppable === true && result.status === "success" && result.distinctStates > limited.mostStates) {
        return run(new Map([
          ...(limitedInstances ?? []),
          ...Array.from(limited.growths, (entry) => [entry[0], { growth: entry[1], states: result.distinctStates }]),
        ]));
      }
      parentPort.postMessage({
        id: spec.id,
        status: result.status,
        distinct: result.distinctStates,
        generated: result.generatedStates,
        queued: result.queuedStates,
        counter,
        isTimeProved,
        message: result.failure?.message ?? result.violation?.message,
        trace: ((result.failure ?? result.violation)?.trace ?? []).map((step) =>
          Object.entries(step.state).map(([name, value]) => name + " = " + loaded.formatValue(value)).join("\\n")),
        locations: [
          ...((result.failure ?? result.violation)?.trace ?? []).map((step) => step.label),
          ...(result.failure?.callStack ?? []).map((expression) => JSON.stringify(expression.location)),
        ],
        prints,
        notes: [...notes],
        overflowPoints,
        metLaws,
        entries: [...counts.entries],
        fallbacks: [...counts.fallbacks],
        crossings: [...counts.crossings],
        pureCrossingSites: [...counts.pureCrossingSites],
        isHeapKept: loaded.registers.nativeHeap !== undefined,
        offers,
        isLowered: compiled.isLowered,
        rankedCount: loaded.getRankedCount(),
        unorderedString: loaded.getUnorderedString(),
      });
    };
    try {
      await run();
    } catch (error) {
      parentPort.postMessage({ id: spec.id, status: "stopped", isTimeProved: false, message: error.message, trace: [], locations: [], prints, notes: [], overflowPoints, metLaws: [], entries: [], fallbacks: [], crossings: [], pureCrossingSites: [], isHeapKept: false, offers: [], isLowered: false });
    }
  });`,
    {
      eval: true,
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter((entry) => entry[0] !== "TLA_TS_STEP_ENGINE"),
        ),
        ...(mode === "default" ? {} : { TLA_TS_STEP_ENGINE: mode }),
      },
      workerData: {
        source: pathToFileURL(join(import.meta.dirname, "../../src")).href,
        directory: join(import.meta.dirname, "../../ecmascript"),
        countedSuccessors,
        countedStates,
        countedClockStates,
        countedOrderStates,
      },
      resourceLimits: { stackSizeMb: 256 },
    },
  );
  worker.unref();
  const pending: ((result: EngineResult) => void)[] = [];
  worker.on("message", (result: EngineResult & { id: number }) => pending[result.id](result));
  return {
    worker,
    check: (
      source: string,
      fileName: string,
      change: [string, string] | undefined,
      isTest262Host: boolean,
      settings?: CheckSettings,
    ) =>
      new Promise<EngineResult>((resolve) => {
        worker.postMessage({
          id: pending.length,
          source,
          fileName,
          change,
          isTest262Host,
          settings,
        });
        pending.push(resolve);
      }),
  };
};

export const createStepEngineHarness = (
  countedSuccessors = 10_000,
  countedStates = 500_000,
  countedClockStates = 100_000,
  countedOrderStates = 100,
): StepEngineHarness => {
  const workers = new Map<Mode, ReturnType<typeof createWorker>>();
  afterAll(() => Promise.all([...workers.values()].map((entry) => entry.worker.terminate())));

  const getWorker = (mode: Mode) => {
    const worker =
      workers.get(mode) ??
      createWorker(mode, countedSuccessors, countedStates, countedClockStates, countedOrderStates);
    workers.set(mode, worker);
    return worker;
  };

  return {
    checkModel: (source, mode, fileName = "spec.ts", change, settings) =>
      getWorker(mode).check(source, fileName, change, false, settings),
    checkTest262Script: (source, mode) =>
      getWorker(mode).check(`"use strict";\n${source}`, "spec.ts", undefined, true),
    checkSloppyScript: (source, mode) => getWorker(mode).check(source, "spec.cjs", undefined, true),
  };
};

export const getCounts = (result: EngineResult): (number | string | undefined)[] => [
  result.status,
  result.distinct,
  result.generated,
  result.message,
];
