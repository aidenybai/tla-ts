import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

interface Outcome {
  id: number;
  status: string;
  message?: string;
  code?: string;
}

const worker = new Worker(
  `const { register } = require("node:module");
  const { readFileSync } = require("node:fs");
  const { parentPort, workerData } = require("node:worker_threads");
  // HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
  register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
    next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
  const loading = Promise.all([
    import(workerData.source + "/parallel.ts"),
    import(workerData.source + "/typescript/spec/model.ts"),
    import(workerData.source + "/typescript/spec/prepare.ts"),
  ]).then(([parallel, model, prepare]) => ({
    check: parallel.check,
    compile: model.compileModelToJsTla,
    runtime: prepare.prepareRuntime(workerData.directory),
  }));
  loading.then(() => parentPort.postMessage({ id: -1 }));
  parentPort.on("message", async (request) => {
    const loaded = await loading;
    try {
      const spec = loaded.compile(readFileSync(request.path, "utf8"), request.path, loaded.runtime);
      const result = await loaded.check({ ...spec, workers: 1, onPrint: () => {} });
      parentPort.postMessage({ id: request.id, status: result.status, message: result.failure?.message, code: spec.loadModule("ProgramCode") });
    } catch (error) {
      parentPort.postMessage({ id: request.id, status: "stopped", message: error.message });
    }
  });`,
  {
    eval: true,
    workerData: {
      source: pathToFileURL(join(import.meta.dirname, "../../src")).href,
      directory: join(import.meta.dirname, "../../ecmascript"),
    },
    resourceLimits: { stackSizeMb: 256 },
  },
);
worker.unref();

const directory = mkdtempSync(join(tmpdir(), "js-tla-globals-"));
const pending: ((outcome: Outcome) => void)[] = [];
const ready = new Promise<void>((resolve) => {
  worker.on("message", (outcome: Outcome) =>
    outcome.id === -1 ? resolve() : pending[outcome.id](outcome),
  );
});
beforeAll(async () => {
  writeFileSync(join(directory, "package.json"), '{ "type": "module" }');
  writeFileSync(join(directory, "keys.js"), 'export const shared = "fetch";\n');
  await ready;
});
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
  return worker.terminate();
});

const checkSource = (source: string) => {
  const path = join(directory, `main-${pending.length}.js`);
  writeFileSync(path, source);
  return new Promise<Outcome & { path: string }>((resolve) => {
    worker.postMessage({ id: pending.length, path });
    pending.push((outcome) => resolve({ ...outcome, path }));
  });
};

const getNodeAnswer = (path: string) =>
  spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `const { isTrue } = await import(${JSON.stringify(pathToFileURL(path).href)}); console.log(isTrue());`,
    ],
    { encoding: "utf8" },
  ).stdout.trim();

const PRELUDE = `import { shared } from "./keys.js";
import * as keys from "./keys.js";
const key = ["fe", "tch"].join("");
const named = "fetch";
function status() {}
`;

const getSource = (expression: string, options: { isNegated: boolean }) =>
  `${/\bshared\b/.test(expression) ? PRELUDE : PRELUDE.replace(/^import.*\n/gm, "")}const found = ${expression};
export const isTrue = () => ${options.isNegated ? "!" : ""}found;
`;

const checkCases = (cases: [string, string][]) => {
  it.each(cases)("%s", async (_name, expression) => {
    const right = await checkSource(getSource(expression, { isNegated: false }));
    const wrong = await checkSource(getSource(expression, { isNegated: true }));
    expect([right.status, right.message, getNodeAnswer(right.path)]).toEqual([
      "success",
      undefined,
      "true",
    ]);
    expect([wrong.status, getNodeAnswer(wrong.path)]).toEqual(["invariant-violation", "false"]);
  });
};

describe("reads Node's globals through the global object as Node does", () => {
  describe("where the source shows the key", () => {
    checkCases([
      ["a string with in", '"fetch" in globalThis'],
      ["a string as an element", 'globalThis["fetch"] !== undefined'],
      ["a member", "globalThis.process !== undefined"],
      ["a member with in", '"process" in globalThis'],
      ["Object.hasOwn", 'Object.hasOwn(globalThis, "fetch")'],
      [
        "destructuring with a default",
        '(() => { const { "fetch": value = null } = globalThis; return value !== null; })()',
      ],
      [
        "a descriptor",
        'Object.getOwnPropertyDescriptor(globalThis, "setTimeout").enumerable === true',
      ],
      ["a constant", "globalThis[named] !== undefined"],
      ["an imported constant", "globalThis[shared] !== undefined"],
      ["a constant of an imported namespace", "globalThis[keys.shared] !== undefined"],
    ]);
  });

  describe("where a key is known only at run time", () => {
    checkCases([
      ["in", "key in globalThis"],
      ["an element", "globalThis[key] !== undefined"],
      ["typeof", 'typeof globalThis[key] === "function"'],
      ["optional chaining", "globalThis?.[key] !== undefined"],
      ["Object.hasOwn", "Object.hasOwn(globalThis, key)"],
      ["Reflect.has", "Reflect.has(globalThis, key)"],
      [
        "destructuring with a default",
        "(() => { const { [key]: value = null } = globalThis; return value !== null; })()",
      ],
      ["Object.keys", "Object.keys(globalThis).includes(key)"],
      [
        "for...in",
        "(() => { for (const name in globalThis) if (name === key) return true; return false; })()",
      ],
      ["Reflect.ownKeys", "Reflect.ownKeys(globalThis).includes(key)"],
      ["spread", "key in { ...globalThis }"],
      ["Object.getOwnPropertyDescriptors", "key in Object.getOwnPropertyDescriptors(globalThis)"],
      ["global", "key in global"],
    ]);
  });

  describe("where the global object goes by another name", () => {
    checkCases([
      ["a variable", "(() => { const root = globalThis; return key in root; })()"],
      [
        "a parameter that passes it on",
        "(() => { const read = (target, name) => target[name]; const pass = (target) => read(target, key); return pass(globalThis) !== undefined; })()",
      ],
      ["a default parameter", "((target = globalThis) => key in target)()"],
      ["a field", "(() => { const box = { root: globalThis }; return key in box.root; })()"],
      ["Function", 'key in Function("return this")()'],
      ["indirect eval", 'key in (0, eval)("this")'],
      [
        "this in a method of its own",
        "(() => { globalThis.own = function () { return key in this; }; return globalThis.own(); })()",
      ],
    ]);
  });

  describe("where Node has no such global", () => {
    checkCases([
      [
        "a name Node lacks",
        '!("window" in globalThis) && !(["win", "dow"].join("") in globalThis)',
      ],
      [
        "a global the program deletes",
        "(() => { delete globalThis.fetch; return !(key in globalThis); })()",
      ],
      [
        "a global the program deletes and sets",
        "(() => { delete globalThis.fetch; const wasIn = key in globalThis; globalThis.fetch = 1; return !wasIn && globalThis[key] === 1; })()",
      ],
      [
        "a name the program adds",
        '(() => { globalThis.mine = 1; return globalThis[["mi", "ne"].join("")] === 1; })()',
      ],
      ["a parameter named globalThis", "((globalThis) => !(key in globalThis))({})"],
      ["a variable named global", "(() => { const global = {}; return !(key in global); })()"],
    ]);
  });

  describe("where code that a string holds names the module's own function", () => {
    checkCases([
      ["indirect eval", '(0, eval)("typeof status") === "undefined"'],
      ["Function", 'new Function("return typeof status")() === "undefined"'],
    ]);
  });

  describe("lists the names of Node's main thread, in its order", () => {
    it.each(["Object.keys(globalThis)", "Object.getOwnPropertyNames(globalThis)"])(
      "%s",
      async (list) => {
        const file = join(directory, "list.js");
        writeFileSync(file, `console.log(JSON.stringify(${list}.join()));\n`);
        const names = spawnSync(process.execPath, [file], { encoding: "utf8" }).stdout.trim();
        const getListed = (expected: string) =>
          `export const isTrue = () => ${list}.join() === ${expected};\n`;
        const right = await checkSource(getListed(names));
        const wrong = await checkSource(getListed(names.replace("setTimeout,", "")));
        expect(names).toContain("setTimeout,");
        expect([right.status, right.message]).toEqual(["success", undefined]);
        expect(wrong.status).toBe("invariant-violation");
      },
    );
  });

  it("leaves out a global that a program which shows every key doesn't name", async () => {
    const isAdded = async (expression: string) =>
      (await checkSource(getSource(expression, { isNegated: false }))).code?.includes(
        '"structuredClone"',
      );
    expect(await isAdded("globalThis.mine === undefined")).toBe(false);
    expect(await isAdded("(() => { const global = {}; return !(key in global); })()")).toBe(false);
    expect(await isAdded("key in globalThis")).toBe(true);
  });
});
