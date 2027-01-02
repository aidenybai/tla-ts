import { EventEmitter, once } from "node:events";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import ts from "@typescript/typescript6";
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { getProgramPaths, readProgram } from "../../../website/scripts/programs";
import { recordRun } from "../../../website/scripts/record-run";
import {
  createJsTlaWorker,
  type CompileRequest,
  type JsTlaResponse,
  type ResultOrigin,
} from "../../../website/src/lib/js-tla-worker";
import type { Checker, RunRequest, RunResult } from "../../../website/src/lib/run-check";
import { getErrorResult, UNFINISHED_TITLE } from "../../../website/src/lib/run-error";
import { compileJsTla } from "../../src/typescript/spec/api";
import { getExportLines } from "../../src/typescript/spec/frame";
import { createLibrary, readJsTlaFiles } from "../../src/typescript/spec/library";
import { type JsTlaHost, prepareHostRuntime } from "../../src/typescript/spec/prepare";
import { getRealmQuery, recordHostRealm } from "../../src/typescript/spec/realm";

const WEBSITE = join(import.meta.dirname, "../../../website");

const readTexts = (directory: string, pattern: string, prefix: string) =>
  new Map(
    globSync(pattern, { cwd: directory, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [`${prefix}${path.slice(directory.length + 1)}`, readFileSync(path, "utf8")];
      }),
  );

const jsTlaFiles = readJsTlaFiles(join(import.meta.dirname, "../../ecmascript"));
const host: JsTlaHost = JSON.parse(
  JSON.stringify({
    files: jsTlaFiles,
    realm: recordHostRealm(getRealmQuery(createLibrary(jsTlaFiles))),
  }),
);
const libraries = readTexts(dirname(ts.getDefaultLibFilePath({})), "lib.*.d.ts", "");
const files = new Map(
  ["react", "react-dom"].flatMap((name) => [
    ...readTexts(join(WEBSITE, "node_modules", name), "**/*", `/node_modules/${name}/`),
  ]),
);

const checker: Checker = {
  compile: compileJsTla,
  getExportLines,
  runtime: prepareHostRuntime(host),
  library: { files: new Map(), texts: libraries },
  files,
};

// HACK: Node strips the types of these sources, whose imports leave out the extension.
const browser = new Worker(
  `const { register } = require("node:module");
const { parentPort, workerData } = require("node:worker_threads");
register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
  next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
// HACK: TypeScript leaves out ts.sys where process.browser is set, as in a browser's bundle.
process.browser = true;
const loading = Promise.all(["website/src/lib/run-check.ts", "tla-ts/src/typescript/spec/api.ts", "tla-ts/src/typescript/spec/frame.ts", "tla-ts/src/typescript/spec/prepare.ts", "tla-ts/src/typescript/program.ts"].map((path) => import(workerData.packages + path)))
  .then(([check, api, frame, prepare, program]) => {
    for (const name of ["process", "Buffer", "global", "setImmediate", "clearImmediate"]) {
      Object.defineProperty(globalThis, name, { value: undefined, configurable: true, writable: true });
    }
    const checker = {
      compile: api.compileJsTla,
      getExportLines: frame.getExportLines,
      runtime: prepare.prepareHostRuntime(workerData.host),
      library: program.createLibrary(workerData.libraries),
      files: workerData.files,
    };
    return (program) => check.runCheck({ typescript: program }, checker, () => {});
  });
parentPort.on("message", async (program) => parentPort.postMessage(await (await loading)(program)));`,
  {
    eval: true,
    workerData: {
      packages: pathToFileURL(join(import.meta.dirname, "../../../")).href,
      host,
      libraries,
      files,
    },
  },
);
afterAll(() => browser.terminate());

const runInBrowser = async (program: CompileRequest): Promise<RunResult> => {
  browser.postMessage(program);
  const [result] = await once(browser, "message");
  return result;
};

const programs = getProgramPaths().map(readProgram);

describe("record the run of each built-in playground example", () => {
  it.each(programs)(
    "gives $fileName the result that a browser's worker computes",
    async (program) => {
      const recorded: RunResult = JSON.parse(await recordRun(program, checker));
      expect(recorded.search?.checkedStates.length).toBeGreaterThan(0);
      expect(recorded).toEqual(await runInBrowser(program));
    },
  );
});

describe("run a built-in playground example", () => {
  const program = programs.find((found) => found.fileName === "likes.ts") ?? programs[0];
  const RECORDED: RunResult = {
    status: "passed",
    title: "Recorded",
    activeLine: undefined,
    notes: [],
  };
  const FAILED = { status: "failed", title: "Invariant neverNegative is violated" };
  const events: string[] = [];
  const browsers: FakeWorker[] = [];

  class FakeWorker {
    onmessage: ((event: { data: JsTlaResponse }) => void) | undefined;
    constructor() {
      events.push("start");
      browsers.push(this);
    }
    async postMessage(request: RunRequest) {
      events.push("check");
      this.onmessage?.({ data: await runInBrowser(request.typescript) });
    }
    terminate() {
      events.push("terminate");
    }
  }

  Object.assign(globalThis, {
    sessionStorage: { setItem: () => {}, removeItem: () => {} },
    Worker: FakeWorker,
  });

  const send = (data: JsTlaResponse) => browsers.at(-1)?.onmessage?.({ data });
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  const run = (loadRun: (() => Promise<RunResult>) | undefined) => {
    const worker = createJsTlaWorker();
    const shown: [RunResult, ResultOrigin][] = [];
    const results = new EventEmitter();
    worker.run(
      { typescript: program },
      (result, origin) => {
        shown.push([result, origin]);
        results.emit("result");
      },
      loadRun,
      () => {},
    );
    return { worker, shown, results };
  };

  beforeEach(() => {
    events.length = 0;
  });

  it("shows the recorded result before the checker loads", async () => {
    const started = run(() => Promise.resolve(RECORDED));
    await settle();
    expect(started.shown).toEqual([[RECORDED, "recorded"]]);
    expect(events).toEqual(["start"]);
  });

  it("confirms the recorded result with a check once the checker loads", async () => {
    const recorded: RunResult = JSON.parse(await recordRun(program, checker));
    const started = run(() => Promise.resolve(recorded));
    await settle();
    expect(started.worker.isChecking()).toBe(false);
    send({ isLoaded: true });
    await settle();
    expect(started.worker.isChecking()).toBe(true);
    await once(started.results, "result");
    expect(started.shown[1][0]).toBe(recorded);
    expect(started.shown.map((entry) => entry[1])).toEqual(["recorded", "confirmed"]);
  });

  it("replaces a recorded result that the browser's check contradicts", async () => {
    const started = run(() => Promise.resolve(RECORDED));
    await settle();
    send({ isLoaded: true });
    await once(started.results, "result");
    expect(started.shown[1]).toEqual([expect.objectContaining(FAILED), "checked"]);
  });

  it("keeps the recorded result where the checker doesn't load", async () => {
    const started = run(() => Promise.resolve(RECORDED));
    await settle();
    send({ unloaded: "The checker didn’t load" });
    await settle();
    expect(started.shown).toEqual([[RECORDED, "recorded"]]);
  });

  it("keeps the recorded result where the browser's check can't finish", async () => {
    const started = run(() => Promise.resolve(RECORDED));
    await settle();
    send({ isLoaded: true });
    await settle();
    send(getErrorResult(UNFINISHED_TITLE, "Out of memory"));
    expect(started.shown).toEqual([[RECORDED, "recorded"]]);
    expect(started.worker.isChecking()).toBe(false);
  });

  it("keeps a worker that is still loading when an edit stops the run", async () => {
    const started = run(() => Promise.resolve(RECORDED));
    await settle();
    started.worker.stopRun();
    send({ isLoaded: true });
    await settle();
    expect(events).toEqual(["start"]);
  });

  it.each([
    ["without a recorded result", undefined],
    [
      "whose recorded result doesn't load",
      () => Promise.reject<RunResult>(new TypeError("Failed to fetch")),
    ],
  ])("checks a program %s", async (_name, loadRun) => {
    const started = run(loadRun);
    await once(started.results, "result");
    expect(started.shown).toEqual([[expect.objectContaining(FAILED), "checked"]]);
    expect(events).toEqual(["start", "check"]);
  });

  it.each([
    ["loads", () => Promise.resolve(RECORDED)],
    ["fails to load", () => Promise.reject<RunResult>(new TypeError("Failed to fetch"))],
  ])("shows nothing where the recorded result %s after Stop", async (_name, loadRun) => {
    const started = run(loadRun);
    started.worker.stopRun();
    await settle();
    expect(started.shown).toEqual([]);
    expect(events).toEqual([]);
  });
});
