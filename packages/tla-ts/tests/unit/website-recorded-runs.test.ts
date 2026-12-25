import { once } from "node:events";
import { globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import ts from "@typescript/typescript6";
import { afterAll, beforeEach, describe, expect, it } from "vite-plus/test";
import { getProgramPaths, readProgram } from "../../../website/scripts/programs";
import { recordRun } from "../../../website/scripts/record-run";
import { createJsTlaWorker, type CompileRequest } from "../../../website/src/lib/js-tla-worker";
import type { Checker, RunRequest, RunResult } from "../../../website/src/lib/run-check";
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
  const events: string[] = [];

  Object.assign(globalThis, {
    sessionStorage: { setItem: () => {}, removeItem: () => {} },
    Worker: class {
      onmessage: ((event: { data: RunResult }) => void) | undefined;
      async postMessage(request: RunRequest) {
        events.push("check");
        this.onmessage?.({ data: await runInBrowser(request.typescript) });
      }
      terminate() {
        events.push("terminate");
      }
    },
  });

  beforeEach(() => {
    events.length = 0;
  });

  const run = (loadRun: (() => Promise<RunResult>) | undefined) =>
    new Promise<RunResult>((resolve) =>
      createJsTlaWorker().run({ typescript: program }, resolve, loadRun),
    );

  it("shows the recorded result without a check", async () => {
    expect(await run(() => Promise.resolve(RECORDED))).toBe(RECORDED);
    expect(events).toEqual([]);
  });

  it("checks a program without a recorded result", async () => {
    expect(await run(undefined)).toMatchObject({
      status: "failed",
      title: "Invariant neverNegative is violated",
    });
    expect(events).toEqual(["check"]);
  });

  it("checks an example whose recorded result doesn't load", async () => {
    expect(await run(() => Promise.reject(new TypeError("Failed to fetch")))).toMatchObject({
      status: "failed",
      title: "Invariant neverNegative is violated",
    });
    expect(events).toEqual(["check"]);
  });

  it.each([
    ["loads", () => Promise.resolve(RECORDED)],
    ["fails to load", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("shows nothing where the recorded result %s after Stop", async (_name, loadRun) => {
    const worker = createJsTlaWorker();
    const results: RunResult[] = [];
    worker.start();
    worker.run({ typescript: program }, (result) => results.push(result), loadRun);
    worker.stopRun();
    await new Promise((resolve) => setImmediate(resolve));
    expect(results).toEqual([]);
    expect(events).toEqual([]);
  });
});
