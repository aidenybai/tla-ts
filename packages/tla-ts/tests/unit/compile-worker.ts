import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll } from "vite-plus/test";
import type { CheckOptions } from "../../src/check";
import type { CliSettings } from "../../src/search";

export interface Checked {
  name?: string;
  status?: string;
  generatedStates?: number;
  distinctStates?: number;
  depth?: number;
  traceLength?: number;
  violated?: string;
  failure?: string;
  error?: string;
}

const WORKER = `const { register } = require("node:module");
const { parentPort, workerData } = require("node:worker_threads");
// HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
  next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
// index.ts reaches directories' modules, which the hook doesn't resolve, so compile and check load
// from their own files.
const loading = Promise.all([
  import(workerData.source + "/compile.ts"),
  import(workerData.source + "/parallel.ts"),
]).then(([compile, parallel]) => ({ compile: compile.compile, check: parallel.check }));
parentPort.on("message", async (request) => {
  const loaded = await loading;
  if (request.isExplored) {
    const search = await import(workerData.tests + "/model-bfs.ts");
    try {
      parentPort.postMessage({ id: request.id, checked: await search.exploreModel(request.source, request.fileName) });
    } catch (error) {
      parentPort.postMessage({ id: request.id, checked: { error: error.message } });
    }
    return;
  }
  try {
    const spec = await loaded.compile({ source: request.source, fileName: request.fileName, libraries: request.libraries, files: request.files });
    for (const edit of request.edits ?? []) {
      if (!spec[edit.part].includes(edit.text)) throw new Error("the " + edit.part + " has no " + edit.text);
      spec[edit.part] = spec[edit.part].replace(edit.text, () => edit.replacement);
    }
    if (request.isRechecked) await loaded.check({ ...spec, onPrint: () => {} });
    const config = request.isRechecked ? spec.config + "\\n" : spec.config;
    const result = await loaded.check({ ...spec, config, ...request.options, onPrint: () => {} });
    parentPort.postMessage({
      id: request.id,
      checked: {
        name: spec.name,
        status: result.status,
        generatedStates: result.generatedStates,
        distinctStates: result.distinctStates,
        depth: result.depth,
        traceLength: result.violation?.trace.length,
        violated: result.violation?.name,
        failure: result.failure?.message,
      },
    });
  } catch (error) {
    parentPort.postMessage({ id: request.id, checked: { error: error.message } });
  }
});`;

const pending: ((checked: Checked) => void)[] = [];
let worker: Worker | undefined;

const getWorker = () => {
  const started =
    worker ??
    new Worker(WORKER, {
      eval: true,
      workerData: {
        source: pathToFileURL(join(import.meta.dirname, "../../src")).href,
        tests: pathToFileURL(import.meta.dirname).href,
      },
      resourceLimits: { stackSizeMb: 256 },
    }).on("message", (response: { id: number; checked: Checked }) =>
      pending[response.id](response.checked),
    );
  if (worker === undefined) started.unref();
  worker = started;
  return started;
};

const post = (request: object) =>
  new Promise<Checked>((resolve) => {
    getWorker().postMessage({ ...request, id: pending.length });
    pending.push(resolve);
  });

export const compileAndCheck = (
  source: string,
  fileName: string,
  libraries?: ReadonlyMap<string, string>,
) => post({ source, fileName, libraries });

export const compileAndCheckWith = (
  source: string,
  fileName: string,
  options: Pick<CheckOptions & CliSettings, "workers" | "runtimeInvariants">,
) => post({ source, fileName, options });

export interface SpecChange {
  part: "source" | "config";
  text: string;
  replacement: string;
}

export const compileAndCheckEdited = (
  source: string,
  fileName: string,
  edits: SpecChange[],
  files?: ReadonlyMap<string, string>,
) => post({ source, fileName, edits, files });

export const recheckWithNewConfig = (source: string, fileName: string) =>
  post({ source, fileName, isRechecked: true });

// Searches a model's states in Node, as model-bfs.ts does.
export const exploreInNode = (source: string, fileName: string) =>
  post({ source, fileName, isExplored: true });

afterAll(() => worker?.terminate());
