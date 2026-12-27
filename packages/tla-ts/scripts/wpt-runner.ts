import { fork } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getHeapStatistics } from "node:v8";
import { parentPort, Worker } from "node:worker_threads";
import { TlaTypeScriptError } from "../src/errors";
import { check } from "../src/parallel";
import { compileToJsTla, type JsTlaSpec } from "../src/typescript/spec/compile";
import { foldNames } from "../src/typescript/spec/library";
import { getLearnedSource } from "../src/typescript/spec/eval-code";
import type { PageResource } from "../src/typescript/spec/page";
import { getScriptSteps, prepareRuntime, prepareWeb } from "../src/typescript/spec/prepare";
import {
  createRecord,
  createSet,
  getSequenceElements,
  stringToUnits,
  type Value,
} from "../src/values";
import { getPage, getMissingResource, getTestedObjects } from "./wpt-files";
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
const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../ecmascript");
const STACK_MB = 64;
const MOST_REASON_UNITS = 65_536;
const REPORT_STEPS = foldNames(
  getScriptSteps(
    `PrintT([report |-> ApplyTo(LAMBDA t : Val(Get(t.s, Intrinsic(t.s, "GlobalObject"), SV("__wptrunner_report"))), r)])`,
  )
    .replaceAll("InitialState", "WebInitialState")
    .replace(
      'IF r.c.type = "throw" THEN',
      'IF r.c.type = "throw" /\\ Val(Get(r.s, Intrinsic(r.s, "GlobalObject"), SV("__wptrunner_report"))) = Undefined THEN',
    ),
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
        stringToUnits(learned.source.replaceAll(stamp, `${seconds}.${Number(count) + index + 1}`)),
      ],
    ]),
  );
};

const getObjectKey = (source: string) =>
  createRecord([
    ["goal", "eval"],
    ["source", stringToUnits(source)],
    ["strict", true],
    ["newTarget", true],
    ["superProperty", false],
    ["superCall", false],
    ["privateNames", createSet([])],
  ]);

const createRunner = () => {
  const runtime = prepareRuntime(ECMASCRIPT_DIRECTORY);
  const web = prepareWeb(
    {
      dom: readFileSync(join(ECMASCRIPT_DIRECTORY, "DOM.tla"), "utf8"),
      worker: readFileSync(join(ECMASCRIPT_DIRECTORY, "Worker.tla"), "utf8"),
      workerConfig: readFileSync(join(ECMASCRIPT_DIRECTORY, "Worker.cfg"), "utf8"),
    },
    runtime,
  );
  const addWeb = (spec: JsTlaSpec, sources: (Value | undefined)[]): JsTlaSpec => ({
    ...spec,
    preparedModules: [...spec.preparedModules, ...web.modules],
    learnKeys: (keys) => {
      const added = [...keys, ...keys.flatMap(getNextStamped)];
      sources.push(...added);
      return addWeb(spec.learnKeys(added), sources);
    },
  });
  const run = async (
    id: string,
    learned: readonly PageResource[],
    sources: (Value | undefined)[],
  ): Promise<WptRun | WptBatch | WptObserved> => {
    try {
      const spec = compileToJsTla("", "page.js", runtime, {
        isModule: false,
        model: {
          steps: REPORT_STEPS,
          entries: [],
          extensions: ["ESDom", "ESWorker"],
          reads: web.text,
          web: {
            ...web.library,
            page: getPage(id, learned, getObservedMarkup(id) ?? getOwnMarkup(id)),
          },
        },
      });
      const prints: string[] = [];
      const result = await check({
        ...addWeb(sources.length === 0 ? spec : spec.learnKeys(sources), sources),
        onPrint: (text) => {
          prints.push(text);
        },
      });
      const printed = prints.find((text) => /^\[\s*report \|->/.test(text));
      if (printed === undefined || !printed.includes('type |-> "string"')) {
        const reason = `${result.failure?.message ?? "no report"} ${prints.at(-1) ?? ""}`;
        return await retry(id, learned, sources, reason);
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
    learned: readonly PageResource[],
    sources: (Value | undefined)[],
    reason: string,
  ): Promise<WptRun | WptBatch | WptObserved> => {
    const missing = getMissingResource(reason, id);
    return missing === undefined || learned.some((resource) => resource.url === missing.url)
      ? { kind: "stopped", id, reason }
      : run(id, [...learned, missing], sources);
  };
  return (id: string) => {
    const isWritten = (getObservedMarkup(id) ?? getOwnMarkup(id)) !== undefined;
    const objects = isWritten ? [] : [...new Set(getTestedObjects(id))];
    return run(id, [], objects.map(getObjectKey));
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
