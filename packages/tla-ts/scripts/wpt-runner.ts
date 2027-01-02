import { fork } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { getHeapStatistics } from "node:v8";
import { parentPort, Worker } from "node:worker_threads";
import { TlaTypeScriptError } from "../src/errors";
import { check } from "../src/parallel";
import type { JsTlaSpec } from "../src/typescript/spec/compile";
import { type EvalKey, getLearnedSource } from "../src/typescript/spec/eval-code";
import type { Page, PageResource } from "../src/typescript/spec/page";
import { getScriptSteps } from "../src/typescript/spec/prepare";
import { createWebRuntime } from "../src/typescript/spec/web-program";
import {
  createRecord,
  createSet,
  getSequenceElements,
  stringToUnits,
  type Value,
} from "../src/values";
import {
  getFolderResources,
  getListedSources,
  getMissingResource,
  getPage,
  getTestedObjects,
} from "./wpt-files";
import { type Subtest, getBatch, getBatched, getOwnMarkup } from "./wpt-reftests";
import {
  getObservedId,
  getObservedMarkup,
  getObservedUrls,
  type ObservedReport,
} from "./web-observer";

interface HarnessReport {
  status: number;
  message: string | null;
  tests: Subtest[];
}

interface SketchReport {
  sketches: Record<string, string>;
}

export interface WptReport {
  kind: "reported";
  id: string;
  report: HarnessReport;
}

export interface WptBatch {
  kind: "sketched";
  ids: string[];
  report: SketchReport;
}

export interface WptObserved {
  kind: "observed";
  ids: string[];
  report: ObservedReport;
}

export type WptRun = WptReport | { kind: "stopped"; id: string; reason: string };

const SERVER_STAMP = /1767225600\.\d{6}/;
const STAMPS_AHEAD = 4;
const HANDLER_EVENT = /^return \{on(\w+): function/;
const WINDOW_EVENTS = [
  "blur",
  "error",
  "focus",
  "load",
  "resize",
  "scroll",
  "afterprint",
  "beforeprint",
  "beforeunload",
  "hashchange",
  "languagechange",
  "message",
  "messageerror",
  "offline",
  "online",
  "pagehide",
  "pagereveal",
  "pageshow",
  "pageswap",
  "popstate",
  "rejectionhandled",
  "storage",
  "unhandledrejection",
  "unload",
];
const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../ecmascript");
const STACK_MB = 64;
const MOST_REASON_UNITS = 65_536;
const REPORT_STEPS = getScriptSteps(
  `PrintT([report |-> ApplyTo(LAMBDA t : Val(Get(t.s, Intrinsic(t.s, "GlobalObject"), SV("__wptrunner_report"))), r)])`,
)
  .replaceAll("InitialState", "WebInitialState")
  .replace(
    'IF r.c.type = "throw" THEN',
    'IF r.c.type = "throw" /\\ Val(Get(r.s, Intrinsic(r.s, "GlobalObject"), SV("__wptrunner_report"))) = Undefined THEN',
  );

const getPrintedText = (printed: string) =>
  (printed.match(/\d+/g) ?? []).map((unit) => String.fromCharCode(Number(unit))).join("");

const getNextStamped = (key: Value | undefined): Value[] => {
  if (key !== undefined && getSequenceElements(key) !== undefined) return [];
  const learned = getLearnedSource(key);
  if (learned.kind !== "agent") return [];
  const stamp = SERVER_STAMP.exec(learned.source)?.[0];
  if (stamp === undefined) return [];
  const [seconds, count] = stamp.split(".");
  return Array.from({ length: STAMPS_AHEAD }, (_value, index) =>
    createRecord([
      ["goal", learned.isModule ? "module" : "agent"],
      [
        "source",
        stringToUnits(
          learned.source.replaceAll(stamp, () => `${seconds}.${Number(count) + index + 1}`),
        ),
      ],
    ]),
  );
};

const getFunctionKey = (kind: string, params: string, body: string) =>
  createRecord([
    ["goal", kind],
    ["params", stringToUnits(params)],
    ["body", stringToUnits(body)],
  ]);

const getSiblingHandlers = (key: Value | undefined): Value[] => {
  if (key === undefined || getSequenceElements(key) !== undefined) return [];
  const learned = getLearnedSource(key);
  if (learned.kind !== "function") return [];
  const event = HANDLER_EVENT.exec(learned.key.body)?.[1];
  if (event === undefined || !learned.key.body.includes(`on${event}Happened`)) return [];
  return WINDOW_EVENTS.filter((name) => name !== event).map((name) =>
    getFunctionKey(
      learned.key.kind,
      learned.key.params,
      learned.key.body.replaceAll(`on${event}`, () => `on${name}`),
    ),
  );
};

const getEvalKey = (key: EvalKey) =>
  createRecord([
    ["goal", "eval"],
    ["source", stringToUnits(key.source)],
    ["strict", key.isStrict],
    ["newTarget", key.isInFunction],
    ["superProperty", key.hasSuperProperty],
    ["superCall", key.hasSuperCall],
    ["privateNames", createSet(key.privateNames.map(stringToUnits))],
  ]);

const getObjectKey = (source: string) =>
  getEvalKey({
    source,
    isStrict: true,
    isInFunction: true,
    hasSuperProperty: false,
    hasSuperCall: false,
    privateNames: [],
  });

const getListedSiblings = (key: Value | undefined, listed: readonly string[]): Value[] => {
  if (key === undefined || getSequenceElements(key) !== undefined) return [];
  const learned = getLearnedSource(key);
  return learned.kind === "eval" && listed.includes(learned.key.source)
    ? listed
        .filter((source) => source !== learned.key.source)
        .map((source) => getEvalKey({ ...learned.key, source }))
    : [];
};

const createRunner = () => {
  const runtime = createWebRuntime(ECMASCRIPT_DIRECTORY);
  const addSources = (
    spec: JsTlaSpec,
    sources: (Value | undefined)[],
    listed: readonly string[],
  ): JsTlaSpec => ({
    ...spec,
    learnKeys: (keys) => {
      const added = [
        ...keys,
        ...keys.flatMap(getNextStamped),
        ...keys.flatMap(getSiblingHandlers),
        ...keys.flatMap((key) => getListedSiblings(key, listed)),
      ];
      sources.push(...added);
      return addSources(spec.learnKeys(added), sources, listed);
    },
  });
  const run = async (
    id: string,
    learned: readonly PageResource[],
    sources: (Value | undefined)[],
  ): Promise<WptRun | WptBatch | WptObserved> => {
    try {
      const page = getPage(id, learned, getObservedMarkup(id) ?? getOwnMarkup(id));
      const spec = runtime.compilePage(page, REPORT_STEPS, "");
      const prints: string[] = [];
      const result = await check({
        ...addSources(
          sources.length === 0 ? spec : spec.learnKeys(sources),
          sources,
          getListedSources(page),
        ),
        onPrint: (text) => {
          prints.push(text);
        },
      });
      const printed = prints.find((text) => /^\[\s*report \|->/.test(text));
      if (printed === undefined || !printed.includes('type |-> "string"')) {
        const reason = `${result.failure?.message ?? "no report"} ${prints.at(-1) ?? ""}`;
        return await retry(id, page, learned, sources, reason);
      }
      const report = JSON.parse(getPrintedText(printed));
      const observed = getObservedUrls(id);
      if (observed !== undefined) return { kind: "observed", ids: observed, report };
      const batched = getBatched(id);
      return batched === undefined
        ? { kind: "reported", id, report }
        : { kind: "sketched", ids: batched, report };
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
      return { kind: "stopped", id, reason: error.message };
    }
  };
  const retry = async (
    id: string,
    page: Page,
    learned: readonly PageResource[],
    sources: (Value | undefined)[],
    reason: string,
  ): Promise<WptRun | WptBatch | WptObserved> => {
    const missing = getMissingResource(reason, id);
    return missing === undefined || learned.some((resource) => resource.url === missing.url)
      ? { kind: "stopped", id, reason }
      : run(id, [...learned, missing, ...getFolderResources(missing, page)], sources);
  };
  return (id: string) => {
    const isWritten = (getObservedMarkup(id) ?? getOwnMarkup(id)) !== undefined;
    const objects = isWritten ? [] : [...new Set(getTestedObjects(id))];
    return run(
      id,
      [],
      [
        ...objects.map(getObjectKey),
        ...(id.includes("idlharness") ? [getFunctionKey("normal", "", "return this;")] : []),
      ],
    );
  };
};

export const runWorker = async (
  queue: string[],
  onRun: (run: WptRun | WptBatch | WptObserved) => void,
) => {
  const worker = fork(process.argv[1], [...process.argv.slice(2), "--worker"], {
    env: { ...process.env, TLA_TS_NO_MODULE_UNITS: "1", TZ: "UTC" },
    execArgv: [...process.execArgv, "--max-old-space-size=8192"],
  });
  let current: string | undefined;
  const sendNext = () => {
    current = queue.shift();
    if (current === undefined) worker.disconnect();
    else worker.send(current);
  };
  const settle = (run: WptRun | WptBatch | WptObserved) => {
    if (run.kind !== "stopped") {
      onRun(run);
      return;
    }
    const observed = getObservedUrls(run.id);
    const parts = observed ?? getBatched(run.id);
    if (parts === undefined) onRun(run);
    else if (parts.length === 1) onRun({ ...run, id: parts[0] });
    else {
      const middle = Math.ceil(parts.length / 2);
      const getPart = observed === undefined ? getBatch : getObservedId;
      queue.unshift(getPart(parts.slice(0, middle)), getPart(parts.slice(middle)));
    }
  };
  worker.on("message", (run: WptRun | WptBatch | WptObserved) => {
    settle(run);
    sendNext();
  });
  sendNext();
  const [code, signal] = await once(worker, "exit");
  if (current !== undefined) {
    settle({ kind: "stopped", id: current, reason: `the worker died with ${signal ?? code}` });
  }
};

export const isRunnerWorker = parentPort !== null || process.argv.includes("--worker");

export const serveTests = () => {
  if (parentPort !== null) {
    const runTest = createRunner();
    parentPort.on("message", (id: string) => {
      void runTest(id).then((run) => parentPort?.postMessage(run));
    });
  } else {
    const thread = new Worker(new URL(import.meta.url), {
      argv: process.argv.slice(2),
      resourceLimits: {
        stackSizeMb: STACK_MB,
        maxOldGenerationSizeMb: Math.floor(getHeapStatistics().heap_size_limit / 2 ** 20),
      },
    });
    thread.on("message", (run: WptRun | WptBatch | WptObserved) =>
      process.send?.(
        run.kind === "stopped"
          ? {
              ...run,
              reason: `${run.reason.slice(0, MOST_REASON_UNITS)}${run.reason.slice(MOST_REASON_UNITS).slice(-MOST_REASON_UNITS)}`,
            }
          : run,
      ),
    );
    process.on("message", (id: string) => thread.postMessage(id));
    process.on("disconnect", () => void thread.terminate());
  }
};
