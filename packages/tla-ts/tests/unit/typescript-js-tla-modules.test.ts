import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { fileSystem } from "../../src/file-system";

interface ModuleResult {
  status: string;
  message: string | undefined;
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
    import(workerData.source + "/typescript/spec/compile.ts"),
    import(workerData.source + "/typescript/spec/prepare.ts"),
  ]).then(([parallel, compile, prepare]) => ({
    check: parallel.check,
    compileToJsTla: compile.compileToJsTla,
    runtime: prepare.prepareRuntime(workerData.directory),
    steps: prepare.SCRIPT_STEPS,
  }));
  loading.then(() => parentPort.postMessage({ id: -1 }));
  parentPort.on("message", async (spec) => {
    const loaded = await loading;
    try {
      const model = spec.candidates === undefined ? undefined : { steps: loaded.steps, entries: [], candidates: spec.candidates };
      const compiled = loaded.compileToJsTla(readFileSync(spec.path, "utf8"), spec.path, loaded.runtime, { isModule: spec.isModule, model });
      const result = await loaded.check({ ...compiled, workers: 1, onPrint: () => {} });
      parentPort.postMessage({ id: spec.id, status: result.status, message: result.failure?.message, code: spec.isCodeReturned ? compiled.loadModule("ProgramCode") : undefined });
    } catch (error) {
      parentPort.postMessage({ id: spec.id, status: "stopped", message: error.message });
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

const directories: string[] = [];
afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
  return worker.terminate();
});

const pending: ((result: ModuleResult) => void)[] = [];
const ready = new Promise((resolve) => {
  worker.on("message", (result: ModuleResult & { id: number }) =>
    result.id === -1 ? resolve(undefined) : pending[result.id](result),
  );
});
beforeAll(() => ready);

const checkModules = (
  files: Record<string, string>,
  options: { isModule?: boolean; isCodeReturned?: boolean } = {},
) => {
  const directory = mkdtempSync(join(tmpdir(), "js-tla-modules-"));
  directories.push(directory);
  for (const entry of Object.entries({ "package.json": '{ "type": "module" }', ...files })) {
    mkdirSync(dirname(join(directory, entry[0])), { recursive: true });
    writeFileSync(join(directory, entry[0]), entry[1]);
  }
  return new Promise<ModuleResult>((resolve) => {
    worker.postMessage({
      id: pending.length,
      path: join(directory, "main.js"),
      isModule: options.isModule !== false,
      isCodeReturned: options.isCodeReturned === true,
    });
    pending.push(resolve);
  });
};

const checkEntry = (files: Record<string, string>, entry: string) => {
  const directory = mkdtempSync(join(tmpdir(), "js-tla-kinds-"));
  directories.push(directory);
  for (const file of Object.entries(files)) writeFileSync(join(directory, file[0]), file[1]);
  const node = spawnSync(process.execPath, [join(directory, entry)], { encoding: "utf8" }).status;
  return new Promise<ModuleResult & { node: number | null }>((resolve) => {
    worker.postMessage({
      id: pending.length,
      path: join(directory, entry),
      isModule: true,
    });
    pending.push((result) => resolve({ ...result, node }));
  });
};

const checkCandidates = (files: Record<string, string>, candidates: readonly string[]) => {
  const directory = mkdtempSync(join(tmpdir(), "js-tla-candidates-"));
  directories.push(directory);
  for (const file of Object.entries(files)) writeFileSync(join(directory, file[0]), file[1]);
  const node = spawnSync(process.execPath, [join(directory, "main.js")], {
    encoding: "utf8",
  }).status;
  return new Promise<ModuleResult & { node: number | null }>((resolve) => {
    worker.postMessage({
      id: pending.length,
      path: join(directory, "main.js"),
      isModule: true,
      candidates: candidates.map((candidate) => join(directory, candidate)),
    });
    pending.push((result) => resolve({ ...result, node }));
  });
};

const THREW = "the script threw an exception";

const getMain = (imports: string, expected: string) => `${imports}
const result = log.join();
if (result !== "${expected}") throw new Error(result);
`;

const STREAM_KEYS =
  "isDestroyed,isDisturbed,isErrored,isReadable,isWritable,Readable,Writable,Duplex,Transform,PassThrough,duplexPair,pipeline,addAbortSignal,finished,destroy,compose,setDefaultHighWaterMark,getDefaultHighWaterMark,promises,Stream,_isArrayBufferView,_isUint8Array,_uint8ArrayToBuffer";

const checkImportCases = async (imports: string, cases: string, count: number) => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `${imports}
const log = [];
let count = 0;
const check = (actual, expected) => {
  count += 1;
  if (!Object.is(actual, expected)) log.push(\`\${count}: \${String(actual)}\`);
};
${cases}
log.push(count);`,
      expected,
    ),
  });
  const [passing, failing] = await Promise.all([
    checkEntry(getFiles(String(count)), "main.js"),
    checkEntry(getFiles(String(count + 1)), "main.js"),
  ]);
  expect([passing.node, passing.message]).toEqual([0, undefined]);
  expect([failing.node, failing.message]).toEqual([1, expect.stringContaining(THREW)]);
};

describe("compiles modules by specializing JS.tla", () => {
  it("stops at a namespace's property that a string made from a draw keys", async () => {
    const result = await checkModules({
      "main.js": `import * as self from "./main.js";
const key = "k" + Math.random().toString(36).slice(2);
export const value = 1;
if (self[key] === 1) throw new Error("observed");
`,
    });
    expect(result.message).toContain(
      "tla-ts can't tell which property a key made from Math.random names, as the host picks its value at random",
    );
  });

  describe("links imports to the live bindings of the modules that export them", () => {
    const getFiles = (expected: string) => ({
      "main.js": getMain(
        `import { count, increment } from "./counter.js";
        import * as counter from "./counter.js";
        import name, { label as renamed } from "./counter.js";
        const log = [];
        log.push(count);
        increment();
        increment();
        log.push(count, counter.count, name(), name.name, renamed, Object.keys(counter));`,
        expected,
      ),
      "counter.js": `export let count = 0;
        export function increment() { count++; }
        export default function () { return "unnamed"; }
        const label = "label";
        export { label };`,
    });

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getFiles("0,2,2,unnamed,default,label,count,default,increment,label")))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModules(getFiles("0,1,2,unnamed,default,label,count,default,increment,label")))
          .message,
      ).toContain(THREW);
    });
  });

  describe("evaluates a cycle and an awaiting module in JS.tla's order", () => {
    const getFiles = (expected: string) => ({
      "main.js": getMain(
        `import { log } from "./log.js";
        import "./slow.js";
        import "./fast.js";
        import { early, readLate } from "./cycle-a.js";
        log.push("main", early(), readLate());`,
        expected,
      ),
      "log.js": "export const log = [];",
      "slow.js": `import { log } from "./log.js";
        log.push("slow start");
        await null;
        log.push("slow end");`,
      "fast.js": `import { log } from "./log.js";
        log.push("fast");`,
      "cycle-a.js": `import { log } from "./log.js";
        import { hoisted, late } from "./cycle-b.js";
        log.push(hoisted(), late);
        export const value = "value";
        export function early() { return "early"; }
        export function readLate() { return late + value; }`,
      "cycle-b.js": `import { log } from "./log.js";
        import { early, value } from "./cycle-a.js";
        let tdz = "none";
        try { value; } catch (error) { tdz = error.constructor.name; }
        log.push(early(), tdz);
        export function hoisted() { return "hoisted"; }
        export const late = "late";`,
    });

    it("agrees with Node", async () => {
      expect(
        (
          await checkModules(
            getFiles(
              "slow start,fast,early,ReferenceError,hoisted,late,slow end,main,early,latevalue",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkModules(
            getFiles(
              "slow start,slow end,fast,early,ReferenceError,hoisted,late,main,early,latevalue",
            ),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("makes errors in a module that runs after an awaiting dependency, in a job with no promise", () => {
    const getFiles = (expected: string) => ({
      "main.js": getMain(
        `import { log } from "./log.js";
        import "./slow.js";
        const made = new Error("made");
        let parsed = "";
        try { JSON.parse("{"); } catch (error) { parsed = error.name; }
        let read = "";
        try { null.x; } catch (error) { read = error.message; }
        log.push(made.message, parsed, read);`,
        expected,
      ),
      "log.js": "export const log = [];",
      "slow.js": `import { log } from "./log.js";
        log.push("slow");
        await null;`,
    });

    it("agrees with Node", async () => {
      expect(
        (
          await checkModules(
            getFiles("slow,made,SyntaxError,Cannot read properties of null (reading 'x')"),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkModules(
            getFiles("slow,made,SyntaxError,Cannot read properties of null (reading 'y')"),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("resolves star exports and leaves out an ambiguous name", () => {
    const getFiles = (expected: string) => ({
      "main.js": getMain(
        `import * as all from "./star.js";
        const log = [Object.keys(all).join("|"), Object.prototype.toString.call(all), "x" in all, all.y, all.b];`,
        expected,
      ),
      "star.js": `export * from "./one.js";
        export * from "./two.js";
        export { y as "b" } from "./one.js";`,
      "one.js": `export const x = 1; export const y = "Y";`,
      "two.js": "export const x = 2;",
    });

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getFiles("b|y,[object Module],false,Y,Y"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles("b|x|y,[object Module],true,Y,Y"))).message).toContain(
        THREW,
      );
    });
  });

  describe("gives each module the import.meta that Node gives it", () => {
    const getFiles = (expected: string) => ({
      "main.js": getMain(
        `import { meta as other } from "./other.js";
        const log = [typeof import.meta, Object.getPrototypeOf(import.meta), Reflect.ownKeys(import.meta).join("|"), import.meta.main, other.main, other === import.meta, import.meta === import.meta, Object.isExtensible(import.meta)];`,
        expected,
      ),
      "other.js": "export const meta = import.meta;",
    });

    it("agrees with Node", async () => {
      expect(
        (
          await checkModules(
            getFiles("object,,dirname|filename|main|resolve|url,true,false,false,true,true"),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkModules(
            getFiles("object,,dirname|filename|main|resolve|url,true,true,false,true,true"),
          )
        ).message,
      ).toContain(THREW);
    });

    describe("gives the url, the filename, and the directory of the module's file", () => {
      const getWhere = (expected: string) => ({
        "main.js": getMain(
          `const meta = import.meta;
          const log = [meta.url === "file://" + meta.filename, meta.dirname + "/main.js" === meta.filename, typeof meta.resolve, meta.resolve.name, meta.resolve.length, Object.getOwnPropertyDescriptor(meta, "url").writable];`,
          expected,
        ),
      });

      it("agrees with Node", async () => {
        expect(
          (await checkModules(getWhere("true,true,function,resolve,1,true"))).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (await checkModules(getWhere("true,false,function,resolve,1,true"))).message,
        ).toContain(THREW);
      });
    });

    it("stops at a call of resolve, which the runtime leaves out", async () => {
      expect(
        (await checkModules({ "main.js": 'import.meta.resolve("./main.js");' })).message,
      ).toContain("tla-ts can't");
    });
  });

  describe("runs import() in the jobs that Node's loader takes", () => {
    const getImporting = (imports: string, expected: string) => ({
      "main.js": `import "./static.js";
        const log = [];
        globalThis.order = log;
        let tick = 0;
        globalThis.tick = () => tick;
        const spin = () => { if (tick < 40) { tick++; Promise.resolve().then(spin); } };
        spin();
        ${imports}
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
      "static.js": "export const s = 1;",
      "fresh.js":
        'export const f = 1; globalThis.order.push("body@" + globalThis.tick()); Promise.resolve().then(() => globalThis.order.push("job@" + globalThis.tick()));',
      "deep.js": 'import "./leaf.js"; export const deep = 1;',
      "leaf.js": "export const leaf = 1;",
      "throws.js": 'throw new Error("bad");',
      "counter.cjs": "exports.count = 1;",
      "throws.cjs": 'throw new Error("cjs bad");',
    });
    const imports = `import("./static.js").then(() => log.push("static@" + tick));
      import("./fresh.js").then((ns) => log.push("fresh@" + tick + ":" + Object.keys(ns)));
      import("./deep.js").then(() => log.push("deep@" + tick));
      import("./counter.cjs").then((ns) => log.push("cjs@" + tick + ":" + ns.count));
      import("./throws.js").catch((error) => log.push("rejected@" + tick + ":" + error.message));
      import("./throws.cjs").catch((error) => log.push("cjs rejected@" + tick + ":" + error.message));`;

    it("agrees with Node", async () => {
      expect(
        (
          await checkModules(
            getImporting(
              imports,
              "body@2,job@3,static@7,fresh@7:f,deep@7,cjs@7:1,rejected@7:bad,cjs rejected@7:cjs bad",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another order", async () => {
      expect(
        (
          await checkModules(
            getImporting(
              imports,
              "body@2,job@3,static@7,fresh@7:f,deep@7,cjs@7:1,cjs rejected@7:cjs bad,rejected@7:bad",
            ),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("runs import() on the built-ins as the realm first has them, as Node's primordials", () => {
    const getFiles = (expected: string) => ({
      "main.js": `const log = [];
        const then = Promise.prototype.then;
        globalThis.Promise = function () { throw new Error("Promise"); };
        Map.prototype.get = function () { throw new Error("get"); };
        Set.prototype.has = function () { throw new Error("has"); };
        Array.prototype.map = function () { throw new Error("map"); };
        then.call(import("./imported.js"), (ns) => log.push(ns.value), (error) => log.push(error.message));
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
      "imported.js": 'import "./leaf.js"; export const value = 1;',
      "leaf.js": "export const leaf = 1;",
    });

    it("agrees with Node", async () => {
      expect((await checkModules(getFiles("1"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles("Promise"))).message).toContain(THREW);
    });
  });

  describe("throws a SyntaxError where Node loads a module with an early error", () => {
    const getFiles = (expected: string) => ({
      "main.js": `import requires from "./requires.cjs";
        const log = [requires];
        let tick = 0;
        const spin = () => { if (tick < 40) { tick++; Promise.resolve().then(spin); } };
        spin();
        import("./clash.js").catch((error) => log.push(error.name + "@" + tick));
        import("./imports-clash.js").catch((error) => log.push(error.name + "@" + tick));
        import("./clash.cjs").catch((error) => log.push(error.name + "@" + tick));
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
      "clash.js": "var name; function name() {}",
      "imports-clash.js": 'import "./clash.js";',
      "clash.cjs": "let name; var name;",
      "requires.cjs": `const names = [];
        try { require("./clash.cjs"); } catch (error) { names.push(error.name); }
        try { require("./clash.js"); } catch (error) { names.push(error.name); }
        module.exports = names.join("/");`,
    });

    it("agrees with Node", async () => {
      expect(
        (
          await checkModules(
            getFiles("SyntaxError/SyntaxError,SyntaxError@6,SyntaxError@6,SyntaxError@7"),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkModules(
            getFiles("SyntaxError/SyntaxError,SyntaxError@6,SyntaxError@6,SyntaxError@8"),
          )
        ).message,
      ).toContain(THREW);
    });

    it("fails as Node does at a static import of one", async () => {
      expect(
        (
          await checkModules({
            "main.js": 'import "./clash.js";',
            "clash.js": "let name; var name;",
          })
        ).message,
      ).toContain(THREW);
    });
  });

  describe("parses each file in its own goal, as node --check does", () => {
    const files = {
      "returns.cjs": "module.exports = 1;\nreturn;\nmodule.exports = 2;",
      "returns.mjs": "export const value = 1;\nreturn;",
    };
    const getFiles = (expected: string) => ({
      ...files,
      "main.js": `import value from "./returns.cjs";
        const log = [value];
        import("./returns.mjs").catch((error) => log.push(error.name));
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
    });

    it("takes a CommonJS file's top-level return and rejects an ES module's, as node --check does", () => {
      const directory = mkdtempSync(join(tmpdir(), "js-tla-goals-"));
      directories.push(directory);
      for (const file of Object.entries(files)) writeFileSync(join(directory, file[0]), file[1]);
      const getCheck = (file: string) =>
        spawnSync(process.execPath, ["--check", join(directory, file)], { encoding: "utf8" });
      expect(getCheck("returns.cjs").status).toBe(0);
      expect(getCheck("returns.mjs").stderr).toContain("SyntaxError: Illegal return statement");
    });

    it("agrees with Node", async () => {
      expect((await checkModules(getFiles("1,SyntaxError"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles("2,SyntaxError"))).message).toContain(THREW);
    });
  });

  describe("runs import() of a script, which loads modules as a module's does", () => {
    const getScript = (expected: string) => ({
      "main.js": `var log = [];
        import("./static.js").then((ns) => { log.push(Object.keys(ns).join()); return import("./static.js"); }).then(() => log.push("again"));
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
      "static.js": "export const s = 1;",
    });

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getScript("s,again"), { isModule: false })).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getScript("again,s"), { isModule: false })).message).toContain(
        THREW,
      );
    });
  });

  describe("runs import() in a module whose module id needs more than 28 bits", () => {
    const getFiles = (expected: string) => ({
      "main.js": `import { load } from "./a.js";
        const log = [];
        load().then((ns) => log.push(ns.value));
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
      "a.js": 'export const load = () => import("./b.js");',
      "b.js": "export const value = 2;",
    });

    it("agrees with Node", async () => {
      expect((await checkModules(getFiles("2"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles("3"))).message).toContain(THREW);
    });
  });

  describe("evaluates a diamond with a cycle in Node's order, once per module", () => {
    const getGraph = (expected: string) => ({
      "main.mjs": `import "./a.mjs";
        import "./b.mjs";
        import "./a.mjs";
        import "./d.mjs";
        if (globalThis.log.join() !== "${expected}") throw new Error(globalThis.log.join());`,
      "a.mjs":
        'import "./c.mjs"; import "./d.mjs"; import "./c.mjs"; (globalThis.log ??= []).push("a");',
      "b.mjs": 'import "./d.mjs"; import "./a.mjs"; (globalThis.log ??= []).push("b");',
      "c.mjs": 'import "./a.mjs"; import "./d.mjs"; (globalThis.log ??= []).push("c");',
      "d.mjs": '(globalThis.log ??= []).push("d");',
    });

    it("agrees with Node", async () => {
      const result = await checkEntry(getGraph("d,c,a,b"), "main.mjs");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another order", async () => {
      const result = await checkEntry(getGraph("c,d,a,b"), "main.mjs");
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });
  });

  it("stops where a script imports itself, which Node loads again as a module", async () => {
    const files = { "main.js": `import("./main.js");` };
    expect((await checkModules(files, { isModule: false })).message).toContain(
      "tla-ts can't import the script it runs, which Node loads again as a module",
    );
  });

  describe("rejects an import() of a module that Node finds none for, as Node does", () => {
    const getFiles = (expected: string, use = "typeof error") => ({
      "package.json": '{ "type": "module" }',
      "present.js": "export const p = 1;",
      "main.js": `const log = [];
        let tick = 0;
        const spin = () => { if (tick < 40) { tick++; Promise.resolve().then(spin); } };
        spin();
        import("./missing.js").catch((error) => log.push("missing@" + tick + ":" + ${use}));
        import("no-such-package").catch((error) => log.push("package@" + tick + ":" + typeof error));
        import("./present.js").then(() => log.push("present@" + tick));
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
    });

    it("agrees with Node", async () => {
      const result = await checkEntry(
        getFiles("missing@6:object,package@6:object,present@7"),
        "main.js",
      );
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another result", async () => {
      const result = await checkEntry(
        getFiles("missing@7:object,package@7:object,present@7"),
        "main.js",
      );
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });

    it("stops where the program reads the error", async () => {
      const result = await checkEntry(
        getFiles("missing@6:ERR_MODULE_NOT_FOUND,package@6:object,present@7", "error.code"),
        "main.js",
      );
      expect([result.node, result.message]).toEqual([
        0,
        expect.stringContaining(
          "tla-ts can't run the host's error of an import that it finds no module for",
        ),
      ]);
    });
  });

  describe("loads a candidate that an import() of a computed string names, as Node does", () => {
    const getFiles = (expected: string, missing = "./c_FIXTURE.js") => ({
      "package.json": '{ "type": "module" }',
      "a_FIXTURE.js": 'export default "a";',
      "b_FIXTURE.js": 'export default "b";',
      "main.js": `const log = [];
        let tick = 0;
        const spin = () => { if (tick < 40) { tick++; Promise.resolve().then(spin); } };
        spin();
        const names = { a: "./a_FIXTURE.js", b: "./b_FIXTURE.js", missing: "${missing}" };
        const load = (key) => import(names[key]).then((ns) => log.push(key + "@" + tick + ":" + ns.default), (error) => log.push(key + "@" + tick + ":" + typeof error));
        load("b");
        load("a");
        load("missing");
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
    });
    const candidates = ["a_FIXTURE.js", "b_FIXTURE.js"];

    it("agrees with Node", async () => {
      const result = await checkCandidates(getFiles("missing@6:object,b@7:b,a@7:a"), candidates);
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("loads candidates through a directory symlink without changing a file symlink's name", async () => {
      const directory = mkdtempSync(join(tmpdir(), "js-tla-linked-candidates-"));
      directories.push(directory);
      const target = join(directory, "target");
      const linked = join(directory, "linked");
      mkdirSync(target);
      writeFileSync(join(target, "package.json"), '{"type":"module"}');
      writeFileSync(join(target, "value.js"), 'export default "value";');
      fileSystem.symlinkSync("value.js", join(target, "alias.js"));
      fileSystem.symlinkSync(target, linked, "dir");
      const path = join(linked, "main.js");
      writeFileSync(
        path,
        'const name = "alias";\nconst module = await import("./" + name + ".js");\nif (module.default !== "value") throw new Error("value");\n',
      );
      expect(spawnSync(process.execPath, [path]).status).toBe(0);
      const result = await new Promise<ModuleResult>((resolve) => {
        worker.postMessage({
          id: pending.length,
          path,
          isModule: true,
          candidates: [join(linked, "alias.js")],
        });
        pending.push(resolve);
      });
      expect(result.message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const result = await checkCandidates(getFiles("missing@6:object,b@7:a,a@7:b"), candidates);
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });

    it("stops at a string it can't resolve exactly", async () => {
      for (const missing of ["no-such-package", "./main.js", "./sub/../c_FIXTURE.js"]) {
        const result = await checkCandidates(getFiles("", missing), candidates);
        expect(result.message).toContain(
          "tla-ts can't import a module other than a file that a string names",
        );
      }
    });
  });

  describe("rejects an import.source() whose specifier throws, as Node does", () => {
    const getFiles = (expected: string) => ({
      "package.json": '{ "type": "module" }',
      "main.js": `const log = [];
        const getSpecifier = (error) => ({ toString() { throw error; } });
        import.source(getSpecifier(new RangeError("first"))).catch((error) => log.push(error.constructor.name + ":" + error.message));
        Promise.resolve().then(() => log.push("job"));
        import.source(getSpecifier("second")).catch((error) => log.push(error));
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
    });

    it("agrees with Node", async () => {
      const result = await checkEntry(getFiles("RangeError:first,job,second"), "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another result", async () => {
      const result = await checkEntry(getFiles("job,RangeError:first,second"), "main.js");
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });

    it("stops where the host would load the module's source", async () => {
      const result = await checkEntry(
        {
          "package.json": '{ "type": "module" }',
          "main.js": 'import.source("./main.js").catch(() => {});',
        },
        "main.js",
      );
      expect([result.node, result.message]).toEqual([
        0,
        expect.stringContaining("tla-ts can't import a module's source"),
      ]);
    });
  });

  describe("fails as Node does where a module throws or imports a name no module exports", () => {
    it("rejects a module that throws", async () => {
      expect(
        (await checkModules({ "main.js": 'import "./throws.js";', "throws.js": "throw 1;" }))
          .message,
      ).toContain(THREW);
    });

    it("rejects an import of a missing export", async () => {
      expect(
        (
          await checkModules({
            "main.js": 'import { missing } from "./empty.js"; missing;',
            "empty.js": "export {};",
          })
        ).message,
      ).toContain(THREW);
    });

    it("accepts a module whose dependency catches its own error", async () => {
      expect(
        (
          await checkModules({
            "main.js": 'import "./catches.js";',
            "catches.js": "try { throw 1; } catch {}",
          })
        ).message,
      ).toBeUndefined();
    });

    describe("rejects with the error of the first import that throws, whichever module id is lower", () => {
      const getFiles = (expected: string) => ({
        "main.js": `const log = [];
          import("./both.mjs").catch((error) => log.push(error.message));
          setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
        "both.mjs": 'import "./first.mjs"; import "./second.mjs";',
        "first.mjs": 'throw new Error("first");',
        "second.mjs": 'throw new Error("second");',
      });

      it("agrees with Node", async () => {
        expect((await checkModules(getFiles("first"))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkModules(getFiles("second"))).message).toContain(THREW);
      });
    });
  });
});

describe("gives a module the host's globals and properties that JS.tla lacks, which stop where its code uses them", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `const log = [];
      function warn(error) { console.warn(error); Error.captureStackTrace(error); }
      log.push(typeof setImmediate, typeof console, typeof Buffer, typeof process, "process" in globalThis, typeof warn, Error.stackTraceLimit, typeof Error.captureStackTrace);`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    expect(
      (await checkModules(getFiles("function,object,function,object,true,function,10,function")))
        .message,
    ).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect(
      (await checkModules(getFiles("function,object,object,object,true,function,10,function")))
        .message,
    ).toContain(THREW);
  });

  it("stops at a call of a global", async () => {
    expect((await checkModules({ "main.js": "fetch(1);" })).message).toContain(
      "tla-ts can't run the host's fetch",
    );
  });

  it("stops at a new of a global that the host constructs, rather than throw", async () => {
    expect(
      (await checkModules({ "main.js": 'const channel = new BroadcastChannel("news");' })).message,
    ).toContain("tla-ts can't run the host's BroadcastChannel");
  });

  describe("reads AbortSignal's static methods, which stop where they're called", () => {
    const getStatics = (expected: string) => ({
      "main.js": getMain(
        `const log = [];
        const signals = globalThis.AbortSignal;
        log.push(typeof signals.abort, signals.abort === AbortSignal.abort, signals.abort.name, signals.abort.length);
        log.push(signals.timeout.name, signals.timeout.length, signals.any.name, signals.any.length, typeof signals.prototype);
        log.push(Object.getOwnPropertyNames(signals.abort).join("|"), Object.getPrototypeOf(signals.any) === Function.prototype);`,
        expected,
      ),
    });

    it("agrees with Node", async () => {
      expect(
        (
          await checkModules(
            getStatics("function,true,abort,0,timeout,1,any,1,object,length|name,true"),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkModules(
            getStatics("function,true,abort,1,timeout,1,any,1,object,length|name,true"),
          )
        ).message,
      ).toContain(THREW);
    });

    it.each([
      ["AbortSignal.length", "AbortSignal"],
      ["AbortSignal.prototype.aborted", "AbortSignal"],
      ["AbortSignal.abort = null", "AbortSignal"],
    ])("stops at %s", async (use, name) => {
      expect((await checkModules({ "main.js": `${use};` })).message).toContain(
        `tla-ts can't run the host's ${name},`,
      );
    });
  });

  describe("tests instanceof a host constructor with Function.prototype's Symbol.hasInstance", () => {
    const getInstances = (expected: string) => ({
      "main.js": getMain(
        `const log = [];
        log.push(new Error("x") instanceof AbortSignal, {} instanceof AbortController, [] instanceof TextEncoder);
        log.push(Object.create(AbortSignal.prototype) instanceof AbortSignal);
        log.push(AbortSignal[Symbol.hasInstance] === Function.prototype[Symbol.hasInstance]);
        log.push(new AbortController() instanceof AbortController);`,
        expected,
      ),
    });

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getInstances("false,false,false,true,true,true"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModules(getInstances("false,false,false,true,true,false"))).message,
      ).toContain(THREW);
    });

    it("stops at the prototype of a host object", async () => {
      expect(
        (await checkModules({ "main.js": "new AbortController().signal instanceof EventTarget;" }))
          .message,
      ).toContain("tla-ts can't run the host's AbortSignal,");
    });
  });

  describe("tells an AbortSignal by its class, as node-fetch 2 and 3 do", () => {
    const getSignals = (expected: string) => ({
      "main.js": getMain(
        `const isSignal2 = (signal) => {
          const proto = signal && typeof signal === "object" && Object.getPrototypeOf(signal);
          return !!(proto && proto.constructor.name === "AbortSignal");
        };
        const isSignal3 = (object) => typeof object === "object" &&
          (object[Symbol.toStringTag] === "AbortSignal" || object[Symbol.toStringTag] === "EventTarget");
        const { signal } = new AbortController();
        const log = [];
        for (const value of [signal, AbortSignal.abort(), AbortSignal.any([signal]), {}, "AbortSignal"])
          log.push([isSignal2(value), isSignal3(value), value instanceof AbortSignal].join("|"));
        log.push(Object.getPrototypeOf(signal) === AbortSignal.prototype, AbortSignal.prototype.constructor === AbortSignal);
        log.push(Object.prototype.toString.call(signal), signal.aborted);`,
        expected,
      ),
    });

    it("agrees with Node", async () => {
      expect(
        (
          await checkModules(
            getSignals(
              "true|true|true,true|true|true,true|true|true,false|false|false,false|false|false,true,true,[object AbortSignal],false",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkModules(
            getSignals(
              "true|true|true,true|true|true,true|true|false,false|false|false,false|false|false,true,true,[object AbortSignal],false",
            ),
          )
        ).message,
      ).toContain(THREW);
    });

    const getLookalikes = (expected: string) => ({
      "main.js": getMain(
        `const Host = globalThis.AbortSignal;
        const { signal } = new AbortController();
        const getNames = (value) => [value instanceof Host, Object.getPrototypeOf(value).constructor.name, String(value[Symbol.toStringTag])].join("|");
        class Child extends Host { static abort() { return "mine"; } aborted() { return "own"; } }
        const Unnamed = (() => class extends Host {})();
        const log = [getNames({ aborted: false, addEventListener() {} })];
        { class AbortSignal { get [Symbol.toStringTag]() { return "Mine"; } } log.push(getNames(new AbortSignal())); }
        log.push(Child.name, Child.abort(), Child.any === Host.any, Child.prototype.constructor === Child, Child.prototype.aborted());
        log.push(Object.getPrototypeOf(Child) === Host, Object.getPrototypeOf(Child.prototype) === Host.prototype, Unnamed.name === "");
        log.push(Object.create(Child.prototype) instanceof Host, signal instanceof Object.assign(() => {}, { prototype: Host.prototype }));
        globalThis.AbortSignal = Child;
        log.push(getNames(signal), Object.getPrototypeOf(signal).constructor === Host);`,
        expected,
      ),
    });

    const LOOKALIKES =
      "false|Object|undefined,false|AbortSignal|Mine,Child,mine,true,true,own,true,true,true,true,true,true|AbortSignal|AbortSignal";

    it("agrees with Node on objects and classes that look like a signal", async () => {
      expect((await checkModules(getLookalikes(`${LOOKALIKES},true`))).message).toBeUndefined();
    });

    it("rejects another result for them", async () => {
      expect((await checkModules(getLookalikes(`${LOOKALIKES},false`))).message).toContain(THREW);
    });

    it.each([
      "Object.getPrototypeOf(new AbortController().signal)",
      "new AbortController().signal.constructor === AbortSignal",
      "new (class extends AbortSignal {})()",
      "Object.create(new AbortController().signal)[Symbol.toStringTag] === AbortSignal.prototype",
    ])("stops at %s", async (use) => {
      expect((await checkModules({ "main.js": `${use};` })).message).toContain(
        "tla-ts can't run the host's AbortSignal,",
      );
    });
  });

  describe("makes a ReadableStream of no source, which stops where it's used", () => {
    const getStream = (expected: string) => ({
      "main.js": getMain(
        `const log = [];
        Promise.resolve().then(() => log.push("first"));
        const stream = new globalThis.ReadableStream();
        const other = new ReadableStream(undefined, undefined);
        Promise.resolve().then(() => log.push("second"));
        await null;
        await null;
        log.push(typeof globalThis.ReadableStream, typeof stream, stream === other);`,
        expected,
      ),
    });

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getStream("first,second,function,object,false"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModules(getStream("first,second,function,object,true"))).message,
      ).toContain(THREW);
    });

    it.each([
      "new ReadableStream().getReader()",
      "new ReadableStream({})",
      "new ReadableStream(undefined, {})",
    ])("stops at %s", async (use) => {
      expect((await checkModules({ "main.js": `${use};` })).message).toContain(
        "tla-ts can't run the host's ReadableStream",
      );
    });
  });

  describe("makes an object of a constructor that makes one quietly, which stops where it's used", () => {
    const getQuiet = (expected: string) => ({
      "main.js": getMain(
        `const log = [];
        const encoder = new TextEncoder();
        const decoder = new TextDecoder();
        const controller = new AbortController(1);
        function encode(text) { return encoder.encode(text); }
        log.push(typeof encoder, typeof decoder, encoder === decoder, typeof encode, typeof controller);
        log.push(typeof controller.signal, controller.signal === controller.signal, controller.signal.aborted);`,
        expected,
      ),
    });

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getQuiet("object,object,false,function,object,object,true,false")))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModules(getQuiet("object,object,true,function,object,object,true,false")))
          .message,
      ).toContain(THREW);
    });

    it.each([
      ["const { abort } = new AbortController(); abort()", "AbortController"],
      ["new AbortController().signal.onabort = () => {}", "AbortSignal"],
      ["Object.create(new AbortController()).signal", "AbortController"],
      ["const { signal } = new AbortController(); Object.create(signal).aborted", "AbortSignal"],
      ["class Controller extends AbortController {} new Controller()", "AbortController"],
    ])("stops at %s", async (use, name) => {
      expect((await checkModules({ "main.js": `${use};` })).message).toContain(
        `tla-ts can't run the host's ${name}`,
      );
    });

    describe("aborts a signal as Node does", () => {
      const getAbort = (expected: string) => ({
        "main.js": getMain(
          `const log = [];
          const controller = new AbortController();
          const signal = controller.signal;
          log.push(signal.aborted, String(signal.reason), controller.abort === new AbortController().abort, controller.abort.name, controller.abort.length);
          controller.abort();
          const first = signal.reason;
          controller.abort("again");
          log.push(signal.aborted, first === signal.reason, first.name, first.message, first.code);
          const other = new AbortController();
          other.abort("why");
          log.push(other.signal.reason, other.signal === other.signal);
          const ready = AbortSignal.abort();
          log.push(ready.aborted, ready.reason.name, AbortSignal.abort(0).reason, AbortSignal.abort(undefined).reason.code);
          const check = ready.throwIfAborted;
          log.push(check === signal.throwIfAborted, check.name, check.length, String(new AbortController().signal.throwIfAborted()));
          try { other.signal.throwIfAborted(); } catch (error) { log.push(error); }
          try { check.call(ready); } catch (error) { log.push(error === ready.reason); }`,
          expected,
        ),
      });

      it("agrees with Node", async () => {
        expect(
          (
            await checkModules(
              getAbort(
                "false,undefined,true,abort,0,true,true,AbortError,This operation was aborted,20,why,true,true,AbortError,0,20,true,throwIfAborted,0,undefined,why,true",
              ),
            )
          ).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (
            await checkModules(
              getAbort(
                "false,undefined,true,abort,0,true,false,AbortError,This operation was aborted,20,why,true,true,AbortError,0,20,true,throwIfAborted,0,undefined,why,true",
              ),
            )
          ).message,
        ).toContain(THREW);
      });

      it.each([
        ["new AbortController().signal.onabort", "AbortSignal"],
        ["AbortSignal.abort().reason.stack", "DOMException"],
        ["AbortSignal.abort().throwIfAborted.call({})", "AbortSignal"],
      ])("stops at %s", async (use, name) => {
        expect((await checkModules({ "main.js": `${use};` })).message).toContain(
          `tla-ts can't run the host's ${name},`,
        );
      });
    });

    describe("runs abort listeners as Node does", () => {
      const getListeners = (expected: string) => ({
        "main.js": getMain(
          `const log = [];
        const controller = new AbortController();
        const signal = controller.signal;
        const first = (event) => log.push("first", event.type, event.target === signal);
        function second() {
          log.push("second", this === signal);
          signal.removeEventListener("abort", third);
          signal.addEventListener("abort", () => log.push("late"));
        }
        const third = () => log.push("third");
        signal.addEventListener("abort", first);
        signal.addEventListener("abort", first);
        signal.addEventListener("abort", second, { once: true });
        signal.addEventListener("abort", third);
        signal.addEventListener("abort", first, true);
        signal.addEventListener("other", third);
        signal.addEventListener("abort", async () => log.push("async"));
        signal.addEventListener("abort", () => ({ then(resolve, reject) { log.push("then", typeof resolve, typeof reject); } }));
        signal.removeEventListener("abort", first, { capture: true });
        signal.removeEventListener("abort", undefined);
        const options = {
          get once() { log.push("once"); return false; },
          get capture() { log.push("capture"); return false; },
          get passive() { log.push("passive"); return false; },
          get signal() { log.push("signal"); return undefined; },
        };
        signal.addEventListener("abort", () => log.push("options"), options);
        log.push(signal.addEventListener === AbortSignal.abort().addEventListener, signal.addEventListener.length, signal.removeEventListener.name);
        controller.abort();
        controller.abort();
        log.push("end");`,
          expected,
        ),
      });

      it("agrees with Node", async () => {
        expect(
          (
            await checkModules(
              getListeners(
                "once,capture,passive,signal,true,2,removeEventListener,first,abort,true,second,true,async,then,undefined,function,options,late,end",
              ),
            )
          ).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (
            await checkModules(
              getListeners(
                "once,capture,passive,signal,true,2,removeEventListener,first,abort,true,second,true,async,then,undefined,function,late,options,end",
              ),
            )
          ).message,
        ).toContain(THREW);
      });

      it.each([
        [
          "const c = new AbortController(); c.signal.addEventListener('abort', () => { throw 1; }); c.abort()",
          "an error that an abort listener throws",
        ],
        [
          "const c = new AbortController(); c.signal.addEventListener('abort', (event) => event.currentTarget); c.abort()",
          "the host's Event,",
        ],
        [
          "new AbortController().signal.addEventListener('abort', () => {}, { signal: AbortSignal.abort() })",
          "the host's AbortSignal,",
        ],
        [
          "new AbortController().signal.addEventListener('abort', { handleEvent() {} })",
          "the host's AbortSignal,",
        ],
      ])("stops at %s", async (use, name) => {
        expect((await checkModules({ "main.js": `${use};` })).message).toContain(
          `tla-ts can't run ${name}`,
        );
      });
    });

    describe("follows the signals of AbortSignal.any as Node does", () => {
      const getAny = (expected: string) => ({
        "main.js": getMain(
          `const log = [];
          const a = new AbortController();
          const b = new AbortController();
          const any = AbortSignal.any([a.signal, b.signal, a.signal]);
          const nested = AbortSignal.any([any, b.signal]);
          const empty = AbortSignal.any([]);
          const fromEmpty = AbortSignal.any([empty]);
          log.push(any.aborted, any.reason, typeof any.throwIfAborted, any.addEventListener === a.signal.addEventListener);
          a.signal.addEventListener("abort", () => log.push("a", any.aborted, nested.aborted, any.reason === "why"));
          any.addEventListener("abort", function (event) { log.push("any", this === any, event.target === any, nested.aborted); });
          nested.addEventListener("abort", () => { log.push("nested"); b.abort("other"); });
          b.signal.addEventListener("abort", () => log.push("b", b.signal.reason));
          a.abort("why");
          log.push(nested.reason, empty.aborted, fromEmpty.aborted);
          const done = AbortSignal.any([new AbortController().signal, AbortSignal.abort(1), AbortSignal.abort(2)]);
          log.push(done.aborted, done.reason);
          const iterable = {
            [Symbol.iterator]() {
              log.push("iterator");
              let index = 0;
              return { get next() { log.push("next"); return () => (index++ < 1 ? { done: 0, value: a.signal } : { done: 1 }); } };
            },
          };
          log.push(AbortSignal.any(iterable).aborted);`,
          expected,
        ),
      });

      it("agrees with Node", async () => {
        expect(
          (
            await checkModules(
              getAny(
                "false,,function,true,a,true,true,true,any,true,true,true,nested,b,other,why,false,false,true,1,iterator,next,true",
              ),
            )
          ).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (
            await checkModules(
              getAny(
                "false,,function,true,a,false,false,false,any,true,true,true,nested,b,other,why,false,false,true,1,iterator,next,true",
              ),
            )
          ).message,
        ).toContain(THREW);
      });

      it.each([
        "AbortSignal.any(1)",
        "AbortSignal.any([1])",
        "AbortSignal.any([new Proxy(AbortSignal.abort(), {})])",
      ])("stops at %s", async (use) => {
        expect((await checkModules({ "main.js": `${use};` })).message).toContain(
          "tla-ts can't throw Node's TypeError for an argument of AbortSignal.any",
        );
      });
    });

    describe("aborts a signal of AbortSignal.timeout as Node's unref'd timer does", () => {
      const getTimeout = (expected: string) => ({
        "main.js": `const log = [];
        const first = AbortSignal.timeout(0);
        log.push(first.aborted, first.reason);
        first.addEventListener("abort", function (event) {
          log.push("abort", this === first, first.aborted, first.reason.name, first.reason.message, first.reason.code, event.type, event.target === first);
          Promise.resolve().then(() => log.push("job"));
        });
        const second = AbortSignal.timeout(1);
        second.addEventListener("abort", () => log.push("second", second.reason === first.reason, second.reason.name));
        setTimeout(() => log.push("timer"), 0);
        AbortSignal.timeout(1).addEventListener("abort", () => log.push("third"));
        setTimeout(() => {
          AbortSignal.timeout(0).addEventListener("abort", () => { throw new Error("fired"); });
          AbortSignal.timeout(5000).addEventListener("abort", () => { throw new Error("fired"); });
          const result = log.join();
          if (result !== "${expected}") throw new Error(result);
        }, 1);
`,
      });

      it("agrees with Node", async () => {
        expect(
          (
            await checkModules(
              getTimeout(
                "false,,abort,true,true,TimeoutError,The operation was aborted due to timeout,23,abort,true,job,second,false,TimeoutError,timer,third",
              ),
            )
          ).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (
            await checkModules(
              getTimeout(
                "false,,abort,true,true,TimeoutError,The operation was aborted due to timeout,23,abort,true,job,timer,second,false,TimeoutError,third",
              ),
            )
          ).message,
        ).toContain(THREW);
      });

      it.each([
        ["AbortSignal.timeout(-1)", "throw Node's error for a delay of AbortSignal.timeout"],
        ["AbortSignal.timeout(2 ** 31)", "print the TimeoutOverflowWarning"],
        [
          "setTimeout(() => {}, 0); AbortSignal.timeout(0)",
          "tell whether Node fires the timer of AbortSignal.timeout before it exits",
        ],
        [
          "AbortSignal.timeout(2); setTimeout(() => {}, 0)",
          "tell when Node fires the timer of AbortSignal.timeout among other tasks",
        ],
      ])("stops at %s", async (use, message) => {
        expect((await checkModules({ "main.js": `${use};` })).message).toContain(
          `tla-ts can't ${message}`,
        );
      });
    });

    it("stops at a label of another encoding", async () => {
      expect((await checkModules({ "main.js": 'new TextDecoder("utf-16le");' })).message).toContain(
        "tla-ts can't run Node's TextDecoder for utf-16le",
      );
    });

    describe("reads a TextDecoder's options as Node does", () => {
      const getOptions = (expected: string) => ({
        "main.js": getMain(
          `const log = [];
          new TextDecoder("utf-8", { get fatal() { log.push("fatal"); return true; }, get ignoreBOM() { log.push("bom"); return true; } });`,
          expected,
        ),
      });

      it("agrees with Node", async () => {
        expect((await checkModules(getOptions("fatal,bom,bom,fatal"))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkModules(getOptions("fatal,bom"))).message).toContain(THREW);
      });
    });
  });

  describe("defines a class that extends a global of the host, as the AI SDK extends TransformStream, and stops where the class uses the host's", () => {
    const getTargetFiles = (expected: string) => ({
      "main.js": getMain(
        `class Target extends TransformStream { ping() { return 1; } }
      const log = [];
      log.push(typeof Target, Target.name, Object.getPrototypeOf(Target) === TransformStream, Object.getPrototypeOf(Target.prototype) === TransformStream.prototype, typeof TransformStream.prototype, Target.prototype.ping());`,
        expected,
      ),
    });

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getTargetFiles("function,Target,true,true,object,1"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModules(getTargetFiles("function,Target,true,false,object,1"))).message,
      ).toContain(THREW);
    });

    it.each([
      "new Target();",
      "Target.prototype.addEventListener;",
      "Object.getPrototypeOf(TransformStream.prototype);",
      "Target.from;",
    ])("stops at %s", async (use) => {
      expect(
        (await checkModules({ "main.js": `class Target extends TransformStream {}\n${use}` }))
          .message,
      ).toContain("tla-ts can't run the host's TransformStream");
    });
  });

  describe("runs Node's DOMException as Node does", () => {
    const getException = (expected: string) => ({
      "package.json": '{ "type": "module" }',
      "main.js": `const log = [];
        class TimeoutError extends DOMException {
          constructor(message) {
            super(message, "TimeoutError");
          }
        }
        const error = new TimeoutError("late");
        log.push(error.name, error.message, error.code, error instanceof TimeoutError, error instanceof DOMException, error instanceof Error);
        log.push(String(error), Object.prototype.toString.call(error), Object.keys(error).length, DOMException.ABORT_ERR);
        const plain = new DOMException();
        log.push(plain.name, plain.message === "", plain.code);
        log.push(new DOMException("m", { name: "AbortError", cause: 7 }).cause, new QuotaExceededError("full").name);
        try {
          DOMException.prototype.name;
        } catch (thrown) {
          log.push(thrown instanceof TypeError);
        }
        if (log.join("|") !== "${expected}") throw new Error(log.join("|"));`,
    });
    const RESULT =
      "TimeoutError|late|23|true|true|true|TimeoutError: late|[object DOMException]|0|20|Error|true|0|7|QuotaExceededError|true";

    it("agrees with Node", async () => {
      const result = await checkEntry(getException(RESULT), "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another result", async () => {
      const result = await checkEntry(getException(RESULT.replace("|23|", "|0|")), "main.js");
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });

    it("stops at instanceof of the reason that AbortSignal makes", async () => {
      expect(
        (await checkModules({ "main.js": "AbortSignal.abort().reason instanceof DOMException;" }))
          .message,
      ).toContain("tla-ts can't run the host's DOMException,");
    });
  });

  describe("runs Node's EventTarget, Event and CustomEvent as Node does", () => {
    const getTargetFiles = (expected: string) => ({
      "main.js": getMain(
        `const log = [];
        class Queue extends EventTarget {
          #size = 0;
          count = 1;
          add() { this.#size += 1; this.dispatchEvent(new CustomEvent("add", { detail: this.#size })); }
        }
        const queue = new Queue();
        log.push(Reflect.ownKeys(queue).map(String).join("|"), Object.keys(queue).join("|"));
        const second = () => log.push("second");
        const first = (event) => { log.push("first:" + event.detail); queue.removeEventListener("add", second); };
        queue.addEventListener("add", first);
        queue.addEventListener("add", first);
        queue.addEventListener("add", second);
        queue.addEventListener("add", { handleEvent(event) { log.push("handle:" + (this !== queue) + event.detail); } });
        queue.add();
        queue.add();
        const controller = new AbortController();
        queue.addEventListener("tick", () => log.push("tick"), { signal: controller.signal });
        queue.dispatchEvent(new Event("tick"));
        controller.abort();
        queue.dispatchEvent(new Event("tick"));
        queue.addEventListener("late", () => log.push("late"), { signal: controller.signal });
        log.push(queue.dispatchEvent(new Event("late")));
        const cancel = new Event("cancel", { cancelable: true });
        queue.addEventListener("cancel", (event) => { event.preventDefault(); log.push(event.defaultPrevented, event.currentTarget === queue, event.eventPhase); });
        log.push(queue.dispatchEvent(cancel), cancel.defaultPrevented, cancel.target === queue, cancel.currentTarget, cancel.eventPhase);
        queue.addEventListener("stop", (event) => { log.push("a"); event.stopImmediatePropagation(); });
        queue.addEventListener("stop", () => log.push("b"));
        queue.dispatchEvent(new Event("stop"));
        queue.addEventListener("capture", second, true);
        queue.addEventListener("capture", second);
        queue.dispatchEvent(new Event("capture"));
        queue.removeEventListener("capture", second, { capture: true });
        queue.dispatchEvent(new Event("capture"));
        queue.addEventListener("again", function () { log.push(this === queue); queue.addEventListener("again", () => log.push("added")); }, { once: true });
        queue.dispatchEvent(new Event("again"));
        queue.dispatchEvent(new Event("again"));
        log.push(new CustomEvent("x").detail, typeof new Event("x").timeStamp, Object.prototype.toString.call(queue), Event.AT_TARGET, "aborted" in controller.signal);`,
        expected,
      ),
    });
    const TARGET_LOG =
      "count|Symbol(kEvents)|Symbol(events.maxEventTargetListeners)|Symbol(events.maxEventTargetListenersWarned)|Symbol(kHandlers),count,first:1,handle:true1,first:2,handle:true2,tick,true,true,true,2,false,true,true,,0,a,second,second,second,true,added,,number,[object EventTarget],2,true";

    it("agrees with Node", async () => {
      expect((await checkModules(getTargetFiles(TARGET_LOG))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModules(getTargetFiles(TARGET_LOG.replace("tick,true", "tick,tick,true"))))
          .message,
      ).toContain(THREW);
    });

    it("shares node:events's symbols, so once resolves past stopImmediatePropagation", async () => {
      expect(
        (
          await checkModules({
            "main.js": `import { once, getEventListeners, listenerCount, setMaxListeners, getMaxListeners } from "node:events";
const log = [];
const target = new EventTarget();
const listener = () => {};
target.addEventListener("x", listener);
log.push(getEventListeners(target, "x")[0] === listener, listenerCount(target, "x"), getMaxListeners(target));
setMaxListeners(20, target);
log.push(getMaxListeners(target));
target.addEventListener("y", (event) => event.stopImmediatePropagation());
const waiting = once(target, "y");
target.dispatchEvent(new Event("y"));
const args = await waiting;
log.push(args[0].type);
if (log.join() !== "true,1,10,20,y") throw new Error(log.join());
`,
          })
        ).message,
      ).toBeUndefined();
    });

    it.each([
      [
        'const t = new EventTarget(); t.addEventListener("x", () => { throw new Error("boom"); }); t.dispatchEvent(new Event("x"));',
        "tla-ts can't run an error that an EventTarget's listener throws or rejects with, which Node throws again in a later tick",
      ],
      [
        'const t = new EventTarget(); t.addEventListener("x", async () => { throw 1; }); t.dispatchEvent(new Event("x"));',
        "tla-ts can't run an error that an EventTarget's listener throws or rejects with, which Node throws again in a later tick",
      ],
      [
        'const t = new EventTarget(); for (let i = 0; i < 11; i++) t.addEventListener("x", () => {});',
        "tla-ts can't run Node's util.inspect, which it doesn't model yet",
      ],
      [
        'new EventTarget().addEventListener("x", null);',
        "tla-ts can't run Node's process.emitWarning, which reads or changes the host",
      ],
      ["new Event();", "tla-ts can't run Node's ERR_MISSING_ARGS, which it doesn't model yet"],
      [
        "new EventTarget().dispatchEvent({});",
        "tla-ts can't run Node's ERR_INVALID_ARG_TYPE, which it doesn't model yet",
      ],
      [
        'const e = new Event("x"); const t = new EventTarget(); t.addEventListener("x", () => t.dispatchEvent(e)); t.dispatchEvent(e);',
        "tla-ts can't run Node's ERR_EVENT_RECURSION, which it doesn't model yet",
      ],
      [
        'EventTarget.prototype.addEventListener.call(new AbortController().signal, "abort", () => {});',
        "tla-ts can't run the host's AbortSignal",
      ],
      ['"reason" in new AbortController().signal;', "tla-ts can't run the host's AbortSignal"],
    ])("stops at %s", async (use, message) => {
      expect((await checkModules({ "main.js": use })).message).toContain(message);
    });
  });
});

describe("runs Node's diagnostics_channel as Node does, as lru-cache publishes its metrics", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `import { channel, hasSubscribers, subscribe, unsubscribe, tracingChannel, Channel } from "node:diagnostics_channel";
      const log = [];
      const metrics = channel("cache:metrics");
      log.push(metrics === channel("cache:metrics"), metrics instanceof Channel, metrics.name, metrics.hasSubscribers, hasSubscribers("cache:metrics"));
      metrics.publish("dropped");
      const onMessage = (message, name) => log.push("got:" + message + ":" + name);
      metrics.subscribe(onMessage);
      log.push(metrics.hasSubscribers, hasSubscribers("cache:metrics"), metrics instanceof Channel);
      metrics.publish("set");
      subscribe("cache:metrics", (message) => log.push("second:" + message));
      metrics.publish("get");
      log.push(metrics.unsubscribe(onMessage), metrics.unsubscribe(onMessage), unsubscribe("cache:other", onMessage));
      metrics.publish("delete");
      const tracing = tracingChannel("cache");
      log.push(tracing.hasSubscribers, tracing.traceSync((a, b) => a + b, {}, undefined, 1, 2));
      tracing.subscribe({
        start: (context) => log.push("start:" + context.key),
        end: (context) => log.push("end:" + context.result),
        error: (context) => log.push("error:" + context.error.message),
      });
      log.push(tracing.hasSubscribers, tracing.traceSync(function () { return this.base * 2; }, { key: "k" }, { base: 21 }));
      try {
        tracing.traceSync(() => { throw new Error("boom"); }, { key: "e" });
      } catch (error) {
        log.push("caught:" + error.message);
      }
      log.push(tracing.start === channel("tracing:cache:start"), channel("tracing:cache:start").hasSubscribers);`,
      expected,
    ),
  });
  const LOG =
    "true,true,cache:metrics,false,false,true,true,true,got:set:cache:metrics,got:get:cache:metrics,second:get,true,false,false,second:delete,false,3,start:k,end:42,true,42,start:e,error:boom,end:undefined,caught:boom,true,true";

  it("agrees with Node", async () => {
    expect((await checkModules(getFiles(LOG))).message).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect(
      (await checkModules(getFiles(LOG.replace("second:get", "second:get,second:get")))).message,
    ).toContain(THREW);
  });
});

describe("gives a module Node's global, the global object that tslib exports its helpers onto", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `const log = [];
      const root = typeof global === "object" ? global : {};
      root.__tslibProbe = 2;
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, "global");
      log.push(global === globalThis, __tslibProbe, descriptor.writable, descriptor.enumerable, descriptor.configurable, delete globalThis.global, typeof global);`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    expect(
      (await checkModules(getFiles("true,2,true,true,true,true,undefined"))).message,
    ).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect(
      (await checkModules(getFiles("false,2,true,true,true,true,undefined"))).message,
    ).toContain(THREW);
  });
});

describe("gives a module the toStringTag of Node's process, which detect-node-es reads", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `const log = [];
      log.push(Object.prototype.toString.call(typeof process !== "undefined" ? process : 0), process[Symbol.toStringTag]);`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    expect((await checkModules(getFiles("[object process],process"))).message).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect((await checkModules(getFiles("[object Object],process"))).message).toContain(THREW);
  });
});

describe("gives a module the part of Node's process and TextEncoder that Effect loads with", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `const log = [];
      const AsyncResource = globalThis.process?.getBuiltinModule?.("node:async_hooks")?.AsyncResource;
      const resource = new AsyncResource("effect/Fiber");
      const ran = resource.runInAsyncScope(function (a, b) { return [this.tag, a, b].join("-"); }, { tag: "t" }, 1, 2);
      const hrtime = globalThis.process?.hrtime;
      const encoder = new TextEncoder();
      log.push(AsyncResource.name, AsyncResource.length, ran, resource.emitDestroy() === resource, typeof hrtime, typeof hrtime?.bigint);
      log.push(encoder.encoding, Array.from(encoder.encode("a\u00e9\u20ac\ud83d\ude00\ud800")).join(" "), encoder.encode().length);`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    expect(
      (
        await checkModules(
          getFiles(
            "AsyncResource,1,t-1-2,true,function,function,utf-8,97 195 169 226 130 172 240 159 152 128 239 191 189,0",
          ),
        )
      ).message,
    ).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect(
      (
        await checkModules(
          getFiles(
            "AsyncResource,1,t-1-2,true,function,function,utf-8,97 195 169 226 130 172 240 159 152 128 237 160 128,0",
          ),
        )
      ).message,
    ).toContain(THREW);
  });

  it("stops at a call of hrtime's bigint", async () => {
    expect((await checkModules({ "main.js": "process.hrtime.bigint();" })).message).toContain(
      "tla-ts can't run the host's process.hrtime.bigint",
    );
  });
});

describe("calls performance.now on performance, and stops at every other use", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `const log = [];
      log.push(typeof performance.now, performance.now.name, performance.now.length, typeof performance.now());`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    expect((await checkModules(getFiles("function,now,0,number"))).message).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect((await checkModules(getFiles("function,now,1,number"))).message).toContain(THREW);
  });

  it.each([
    "performance.now.call({})",
    "const { now } = performance; now()",
    "String(performance.now)",
    "performance.now.toString()",
    "performance.now.prototype",
    "Object.keys(performance.now)",
    "Object.getPrototypeOf(performance.now)",
  ])("stops at %s", async (use) => {
    expect((await checkModules({ "main.js": `${use};` })).message).toContain(
      "tla-ts can't run the host's performance.now",
    );
  });
});

describe("reads the clock that a program gives in place of the host's", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `const log = [];
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, "performance");
      log.push(descriptor.get.name, descriptor.get.length, descriptor.set.name, descriptor.set.length, descriptor.enumerable, descriptor.configurable);
      const host = performance;
      performance.now = () => 5;
      log.push(performance.now(), host === performance);
      globalThis.performance = { now: () => 7 };
      log.push(performance.now(), typeof Object.getOwnPropertyDescriptor(globalThis, "performance").get, host.now());
      Reflect.apply(descriptor.set, undefined, [3]);
      log.push(performance, Reflect.apply(descriptor.get, 1, []));
      Object.defineProperty(globalThis, "performance", { value: 9, writable: true, configurable: true });
      log.push(performance, "get" in Object.getOwnPropertyDescriptor(globalThis, "performance"));
      Date.now = () => 11;
      log.push(Date.now());`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    const result = await checkEntry(
      getFiles("get performance,0,set performance,1,true,true,5,true,7,function,5,3,3,9,false,11"),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(
      getFiles("get performance,0,set performance,1,true,true,5,true,7,function,7,3,3,9,false,11"),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    'const host = performance; globalThis.performance = { now: () => -1 }; if (host.now() < 0) throw new Error("before");',
    'Date.now = () => 0; const time = new Date().getTime(); if (time + 1 === time) throw new Error("same");',
  ])("runs %s, which reads the host's clock", async (code) => {
    expect((await checkModules({ "main.js": code })).message).toBeUndefined();
  });

  it.each([
    'const host = performance; globalThis.performance = { now: () => -1 }; if (host.now() >= 0) throw new Error("after");',
    'Date.now = () => 0; if (new Date().getTime() !== 0) throw new Error("nonzero");',
  ])("rejects %s, which reads the host's clock", async (code) => {
    expect((await checkModules({ "main.js": code })).message).toContain(THREW);
  });

  it.each(["performance.mark", "performance.timeOrigin = 0", "Object.create(performance).now = 0"])(
    "stops at %s",
    async (use) => {
      expect((await checkModules({ "main.js": `${use};` })).message).toContain(
        "tla-ts can't run the host's performance",
      );
    },
  );
});

describe("reads global bindings through the global object and the proxy on its prototype", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `const log = [];
      globalThis.clock = performance;
      log.push(typeof clock.now(), clock === performance, typeof globalThis.clock);
      Object.setPrototypeOf(globalThis, new Proxy(Object.getPrototypeOf(globalThis), {
        has(target, key) {
          if (key === "probe") log.push("has");
          return Reflect.has(target, key);
        },
      }));
      try { probe; } catch (error) { log.push(error.name); }`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    expect(
      (await checkModules(getFiles("number,true,object,has,ReferenceError"))).message,
    ).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect((await checkModules(getFiles("number,true,object,ReferenceError"))).message).toContain(
      THREW,
    );
  });

  it("stops where a global binding's host object would", async () => {
    expect(
      (await checkModules({ "main.js": "globalThis.clock = performance; clock.now.call({});" }))
        .message,
    ).toContain("tla-ts can't run the host's performance.now");
  });
});

describe("stops at the source text of the host's functions", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `const log = [];
      function add(a, b) { return a + b; }
      log.push(Function.prototype.toString.call(Math.max), String(add));`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    expect(
      (
        await checkModules(
          getFiles("function max() { [native code] },function add(a, b) { return a + b; }"),
        )
      ).message,
    ).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect(
      (
        await checkModules(
          getFiles("function () { [native code] },function add(a, b) { return a + b; }"),
        )
      ).message,
    ).toContain(THREW);
  });

  it.each([
    "structuredClone",
    "setImmediate",
    "process.getBuiltinModule",
    "import.meta.resolve",
    'Object.getOwnPropertyDescriptor(globalThis, "performance").get',
  ])("stops at the source text of %s", async (host) => {
    expect(
      (await checkModules({ "main.js": `Function.prototype.toString.call(${host});` })).message,
    ).toContain("tla-ts can't give the source text of the host's function");
  });
});

describe("gives a function's source text as Node does, without the text between functions", () => {
  const LIB = `// A comment \u2713 between declarations, ${"which no function holds ".repeat(20)}
export async function load(a, b) { return "\u00e9" + a + b; }
/** Another comment \u2603 */
export class Box {
  static size = 1;
  get value() { return 2; }
  method() { return () => "\u00fc"; }
}
// One more comment \u2764
export const arrow = (x) => x * 2;
`;
  const LOG = `import { load, Box, arrow } from "./lib.js";
const log = [load, Box, Object.getOwnPropertyDescriptor(Box.prototype, "value").get, new Box().method(), arrow, Box.prototype.method].map(String);
`;
  const getFiles = (expected: string) => ({
    "lib.js": LIB,
    "main.js": `${LOG}if (JSON.stringify(log) !== ${JSON.stringify(expected)}) throw new Error(JSON.stringify(log));\n`,
  });
  // The source texts that Node gives.
  const getNodeLog = () => {
    const directory = mkdtempSync(join(tmpdir(), "js-tla-source-"));
    directories.push(directory);
    for (const entry of Object.entries({
      "package.json": '{ "type": "module" }',
      "lib.js": LIB,
      "main.js": `${LOG}console.log(JSON.stringify(log));\n`,
    }))
      writeFileSync(join(directory, entry[0]), entry[1]);
    return spawnSync(process.execPath, [join(directory, "main.js")], {
      encoding: "utf8",
    }).stdout.trim();
  };

  it("agrees with Node", async () => {
    const result = await checkModules(getFiles(getNodeLog()), {
      isModule: true,
      isCodeReturned: true,
    });
    expect(result.message).toBeUndefined();
    expect(result.code).not.toContain("which no function holds");
  });

  it("rejects another result", async () => {
    const log = getNodeLog().replace("return 2", "return 3");
    expect((await checkModules(getFiles(log))).message).toContain(THREW);
  });
});

describe("calls process.getBuiltinModule as Node does, and stops at every other use", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `const log = [];
      const load = process.getBuiltinModule;
      log.push(load.name, load.length, typeof load("async_hooks"), load("async_hooks") === load("node:async_hooks"));`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    expect(
      (await checkModules(getFiles("getBuiltinModule,1,object,true"))).message,
    ).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect((await checkModules(getFiles("getBuiltinModule,2,object,true"))).message).toContain(
      THREW,
    );
  });

  it.each([
    "typeof process.getBuiltinModule.prototype",
    "Reflect.ownKeys(process.getBuiltinModule)",
    'new process.getBuiltinModule("async_hooks")',
    'process.getBuiltinModule.call(null, "async_hooks")',
    "String(process.getBuiltinModule)",
  ])("stops at %s", async (use) => {
    expect((await checkModules({ "main.js": `${use};` })).message).toContain(
      "tla-ts can't run the host's getBuiltinModule",
    );
  });
});

describe("loads the built-in module that a literal in a call of process.getBuiltinModule names, as Node does", () => {
  const LIB = 'module.exports = [require("fs"), require("path")];\n';
  const LOG = `import fsDefault from "node:fs";
import * as fsNamespace from "node:fs";
import required from "./lib.cjs";
const fs = process.getBuiltinModule("fs");
const path = globalThis.process?.getBuiltinModule?.("node:path");
const log = [fs === fsDefault, fs === fsNamespace, fs === process.getBuiltinModule("node:fs"), fs === required[0], path === required[1], path.join("a", "b"), typeof fs.readFileSync, process.getBuiltinModule("test"), process.getBuiltinModule("NODE:FS"), process.getBuiltinModule("lodash"), process.getBuiltinModule("./fs")].map(String);
`;
  const getFiles = (expected: string) => ({
    "lib.cjs": LIB,
    "main.js": `${LOG}if (log.join() !== ${JSON.stringify(expected)}) throw new Error(log.join());\n`,
  });
  const getNodeLog = () => {
    const directory = mkdtempSync(join(tmpdir(), "js-tla-builtin-"));
    directories.push(directory);
    for (const entry of Object.entries({
      "package.json": '{ "type": "module" }',
      "lib.cjs": LIB,
      "main.js": `${LOG}console.log(log.join());\n`,
    }))
      writeFileSync(join(directory, entry[0]), entry[1]);
    return spawnSync(process.execPath, [join(directory, "main.js")], {
      encoding: "utf8",
    }).stdout.trim();
  };

  it("agrees with Node", async () => {
    expect((await checkModules(getFiles(getNodeLog()))).message).toBeUndefined();
  });

  it("rejects another result", async () => {
    const log = getNodeLog().replace("a/b", "a\\b");
    expect((await checkModules(getFiles(log))).message).toContain(THREW);
  });

  it.each([
    ['process.getBuiltinModule("node:test");', "tla-ts can't load the module node:test"],
    [
      'process.getBuiltinModule("node:fs").readFileSync("x");',
      "tla-ts can't run Node's fs.readFileSync, which reads or changes the host",
    ],
    [
      'process.getBuiltinModule(["f", "s"].join(""));',
      "tla-ts can't load a built-in module other than one that a string literal in a call of getBuiltinModule names",
    ],
    [
      'const load = process.getBuiltinModule;\nload("node:path");',
      "tla-ts can't load a built-in module other than one that a string literal in a call of getBuiltinModule names",
    ],
  ])("stops at %s", async (source, stop) => {
    expect((await checkModules({ "main.js": source })).message).toContain(stop);
  });
});

describe("delivers a MessagePort's messages in order, as Node does", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
      const channel = new MessageChannel();
      const port = channel.port1;
      log.push(typeof MessageChannel, MessageChannel.name, MessageChannel.length, port === channel.port1, port.onmessage, port.postMessage === channel.port2.postMessage, port.postMessage.name, port.postMessage.length, port.close.name, port.close.length);
      channel.port2.postMessage(1);
      queueMicrotask(() => log.push("micro"));
      port.onmessage = function (event) {
        log.push(\`m\${event.data}:\${this === port}:\${arguments.length}:\${typeof event}\`);
        queueMicrotask(() => log.push(\`after\${event.data}\`));
        if (event.data === 1) channel.port2.postMessage("two");
        else {
          port.close();
          if (log.join() !== "${expected}") throw new Error(log.join());
        }
      };
      log.push(typeof port.onmessage);`,
  });

  it("agrees with Node", async () => {
    const result = await checkEntry(
      getFiles(
        "function,MessageChannel,0,true,,true,postMessage,0,close,1,function,micro,m1:true:1:object,after1,mtwo:true:1:object",
      ),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(
      getFiles(
        "function,MessageChannel,0,true,,true,postMessage,0,close,1,function,micro,m1:true:1:object,mtwo:true:1:object,after1",
      ),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    [
      "const c = new MessageChannel(); c.port1.onmessage = () => c.port1.close(); c.port2.postMessage(1); setImmediate(() => {});",
      "tla-ts can't tell when Node delivers a MessagePort's message among its timers and immediates",
    ],
    [
      "const a = new MessageChannel(); const b = new MessageChannel(); a.port1.onmessage = () => a.port1.close(); b.port1.onmessage = () => b.port1.close(); b.port2.postMessage(1); a.port2.postMessage(1);",
      "tla-ts can't tell which of two MessagePorts Node delivers a message to first",
    ],
    [
      "const c = new MessageChannel(); c.port1.onmessage = () => {};",
      "tla-ts can't end a program whose MessagePort listens, which keeps Node running",
    ],
    [
      "const c = new MessageChannel(); c.port1.postMessage({});",
      "tla-ts can't run the host's MessagePort",
    ],
    ["const c = new MessageChannel(); c.port1.start();", "tla-ts can't run the host's MessagePort"],
    [
      "const c = new MessageChannel(); c.port1.onmessage = () => {}; c.port2.postMessage(1); c.port1.close();",
      "tla-ts can't run the host's MessagePort",
    ],
    [
      "const c = new MessageChannel(); c.port1.onmessage = (event) => { c.port1.close(); event.type; }; c.port2.postMessage(1);",
      "tla-ts can't run the host's MessageEvent",
    ],
    ["MessageChannel()", "tla-ts can't run the host's MessageChannel"],
  ])("stops at %s", async (code, message) => {
    expect((await checkModules({ "main.js": code })).message).toContain(message);
  });
});

describe("gives a module a Timeout of setTimeout, which stops where its code uses it", () => {
  const getFiles = (expected: string) => ({
    "main.js": `const log = [];
      const handle = setTimeout(() => log.push("timer"));
      log.push(typeof handle, handle === setTimeout(() => {}));
      setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
  });

  it("agrees with Node", async () => {
    expect((await checkModules(getFiles("object,false,timer"))).message).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect((await checkModules(getFiles("object,true,timer"))).message).toContain(THREW);
  });

  it("stops at a use of the Timeout", async () => {
    expect((await checkModules({ "main.js": "setTimeout(() => {}).unref();" })).message).toContain(
      "tla-ts can't run the host's Timeout",
    );
  });

  describe("runs a timer of a delay that Node runs as none", () => {
    const getDelayFiles = (expected: string) => ({
      "package.json": '{ "type": "module" }',
      "main.js": `const log = [];
        setTimeout(() => log.push("a"), 0);
        setTimeout((x, y) => log.push(\`b:\${x}:\${y}\`), 1, "x", "y");
        setTimeout(() => log.push("c"), -0);
        setTimeout(() => log.push("d"), undefined);
        setTimeout(() => log.push("e"), 0.5);
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
    });

    it("agrees with Node", async () => {
      const result = await checkEntry(getDelayFiles("a,b:x:y,c,d,e"), "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another result", async () => {
      const result = await checkEntry(getDelayFiles("a,b:x:undefined,c,d,e"), "main.js");
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });

    it.each(["-1", "NaN", '"0"', "2147483648"])("stops at a delay of %s", async (delay) => {
      expect(
        (await checkModules({ "main.js": `setTimeout(() => {}, ${delay});` })).message,
      ).toContain("tla-ts can't run a timer of a delay, which Node's clock times");
    });
  });

  describe("fires a timer of a delay when no other task is ready", () => {
    const getDelayFiles = (expected: string) => ({
      "package.json": '{ "type": "module" }',
      "main.js": `const log = [];
        clearTimeout(setTimeout(() => log.push("a"), 0));
        clearTimeout(setTimeout(() => log.push("b"), 5));
        clearTimeout(undefined);
        const first = setTimeout((x) => {
          log.push(x);
          clearTimeout(first);
          setTimeout(() => {
            log.push("d");
            if (log.join() !== "${expected}") throw new Error(log.join());
          }, 1.5);
        }, 20, "c");`,
    });

    it("agrees with Node", async () => {
      const result = await checkEntry(getDelayFiles("c,d"), "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another result", async () => {
      const result = await checkEntry(getDelayFiles("a,c,d"), "main.js");
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });

    it.each([
      "setTimeout(() => {}, 10); setTimeout(() => {}, 20);",
      "setTimeout(() => {}, 10); setTimeout(() => {});",
      "setTimeout(() => {}, 10); setImmediate(() => {});",
    ])("stops where the clock orders it among other tasks: %s", async (source) => {
      expect((await checkModules({ "main.js": source })).message).toContain(
        "tla-ts can't tell when Node fires a timer of a delay among other tasks, which its clock decides",
      );
    });

    it("stops at clearTimeout of a value that isn't a Timeout", async () => {
      expect((await checkModules({ "main.js": "clearTimeout(1);" })).message).toContain(
        "tla-ts can't run the host's clearTimeout",
      );
    });
  });

  // Node calls a timer's callback on its Timeout (lib/internal/timers.js), of no arguments.
  describe("calls the callback on its Timeout", () => {
    const getReceiverFiles = (expected: string) => ({
      "package.json": '{ "type": "module" }',
      "main.js": `const log = [];
        const handle = setTimeout(function () { log.push(typeof this, this === handle, arguments.length); });
        setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
    });

    it("agrees with Node", async () => {
      const result = await checkEntry(getReceiverFiles("object,true,0"), "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another result", async () => {
      const result = await checkEntry(getReceiverFiles("undefined,false,0"), "main.js");
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });
  });
});

describe("runs AsyncLocalStorage's stores through jobs and tasks, as Node does", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `import { AsyncLocalStorage, AsyncResource } from "node:async_hooks";
      const log = [];
      const storage = new AsyncLocalStorage();
      const named = new AsyncLocalStorage({ defaultValue: "default", name: 7 });
      const at = (label) => log.push(\`\${label}:\${storage.getStore()}\`);
      log.push(storage.name, named.name, named.getStore(), storage.run.length, storage.exit.length, AsyncLocalStorage.bind.length);
      log.push(storage.run("a", (x, y) => \`\${x}\${y}\${storage.getStore()}\${named.getStore()}\`, "x", "y"), storage.exit(() => storage.getStore()));
      at("after run");
      let resolveLater;
      const later = new Promise((resolve) => { resolveLater = resolve; });
      storage.run("then", () => {
        later.then(() => at("then"));
        queueMicrotask(() => at("microtask"));
        setTimeout(() => at("timeout"));
      });
      storage.run("resolve", () => resolveLater());
      storage.run("thenable", () => Promise.resolve({ then(resolve) { at("thenable"); resolve(); } }).then(() => at("after thenable")));
      storage.run("async", async () => {
        await null;
        at("await");
        storage.enterWith("entered");
        await new Promise((resolve) => setTimeout(resolve));
        at("await timer");
      });
      storage.run("shared", () => { later.then(() => at("disabled")); storage.disable(); at("disable"); });
      const snapshot = storage.run("snapshot", () => AsyncLocalStorage.snapshot());
      const bound = storage.run("bound", () => AsyncLocalStorage.bind(function (x) { return \`\${x}\${this}\${storage.getStore()}\`; }));
      const resource = storage.run("resource", () => new AsyncResource("R"));
      log.push(snapshot.name, snapshot.length, snapshot((x) => x + storage.getStore(), "s:"), bound.length, bound.call("T", "b:"));
      log.push(resource.runInAsyncScope((x) => x + storage.getStore(), null, "r:"));
      storage.run("outer", () => { named.enterWith("n"); storage.disable(); at("inner"); });
      log.push(named.getStore());
      at("top");
      storage.enterWith("top");
      setTimeout(() => setTimeout(() => { at("last"); if (log.join() !== "${expected}") throw new Error(log.join()); }));`,
  });
  const LOG =
    ",7,default,2,1,1,xyadefault,,after run:undefined,disable:undefined,bound,1,s:snapshot,1,b:Tbound,r:resource,inner:undefined,n,top:undefined,microtask:then,then:then,thenable:thenable,await:async,disabled:undefined,after thenable:thenable,timeout:then,await timer:entered,last:top";

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(LOG.replace("then:then", "then:resolve")), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  describe("delivers a MessagePort's message in the store of the channel's start", () => {
    const getChannel = (expected: string) => ({
      "package.json": '{ "type": "module" }',
      "main.js": `import { AsyncLocalStorage } from "node:async_hooks";
        const storage = new AsyncLocalStorage();
        const channel = storage.run("channel", () => new MessageChannel());
        storage.run("listen", () => {
          channel.port1.onmessage = (event) => {
            channel.port1.close();
            if (\`\${event.data}:\${storage.getStore()}\` !== "${expected}") throw new Error(storage.getStore());
          };
        });
        storage.run("post", () => channel.port2.postMessage("message"));`,
    });

    it("agrees with Node", async () => {
      const result = await checkEntry(getChannel("message:channel"), "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another result", async () => {
      const result = await checkEntry(getChannel("message:listen"), "main.js");
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });
  });

  it.each([
    [
      "new AsyncLocalStorage(null)",
      "tla-ts can't run Node's ERR_INVALID_ARG_TYPE, which it doesn't model yet",
    ],
    [
      "new AsyncLocalStorage().run(1, 2)",
      "tla-ts can't throw V8's TypeError for a callback of AsyncLocalStorage's run that isn't a function",
    ],
    [
      "AsyncLocalStorage.bind(1)",
      "tla-ts can't throw Node's error for an argument of AsyncLocalStorage.bind that isn't a function",
    ],
    [
      "AsyncLocalStorage.snapshot()(1)",
      "tla-ts can't throw V8's TypeError for a callback of AsyncLocalStorage.snapshot's function that isn't a function",
    ],
  ])("stops at %s", async (use, message) => {
    expect(
      (
        await checkModules({
          "main.js": `import { AsyncLocalStorage } from "node:async_hooks";\n${use};`,
        })
      ).message,
    ).toContain(message);
  });
});

describe("runs queueMicrotask's callback in the queue of jobs, as Node does", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
      log.push(queueMicrotask.name, queueMicrotask.length, typeof queueMicrotask);
      queueMicrotask(function () {
        log.push(\`a:\${this}:\${arguments.length}\`);
        queueMicrotask(() => log.push("c"));
        Promise.resolve().then(() => log.push("d"));
      });
      Promise.resolve().then(() => log.push("b"));
      log.push(queueMicrotask(() => log.push("e")), "sync");
      setTimeout(() => { if (log.join() !== "${expected}") throw new Error(log.join()); });`,
  });

  it("agrees with Node", async () => {
    const result = await checkEntry(
      getFiles("queueMicrotask,1,function,,sync,a:undefined:0,b,e,c,d"),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(
      getFiles("queueMicrotask,1,function,,sync,a:undefined:0,e,b,c,d"),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it("throws what a callback throws, and runs no later job", async () => {
    const result = await checkEntry(
      {
        "package.json": '{ "type": "module" }',
        "main.js": `queueMicrotask(() => { throw new RangeError("first"); });
          queueMicrotask(() => { throw new RangeError("second"); });`,
      },
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining("first")]);
  });

  it.each(["queueMicrotask(1)", "new queueMicrotask(() => {})", "queueMicrotask.prototype"])(
    "stops at %s",
    async (use) => {
      expect((await checkModules({ "main.js": `${use};` })).message).toContain(
        "tla-ts can't run the host's queueMicrotask",
      );
    },
  );
});

describe("runs setImmediate's callbacks in order, as Node does", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
      log.push(setImmediate.name, setImmediate.length, clearImmediate.name, clearImmediate.length);
      const first = setImmediate(function (a, b) {
        log.push(\`i1:\${typeof this}:\${this === first}:\${a}:\${b}:\${arguments.length}\`);
        queueMicrotask(() => log.push("m1"));
        setImmediate(() => {
          log.push("i3");
          if (log.join() !== "${expected}") throw new Error(log.join());
        });
      }, "x", "y");
      const second = setImmediate(() => log.push("never"));
      setImmediate(() => log.push("i2"));
      log.push(typeof first, first === second, clearImmediate(second), clearImmediate(undefined), clearImmediate(0));
      setImmediate(() => { clearImmediate(first); log.push("end"); });`,
  });

  it("agrees with Node", async () => {
    const result = await checkEntry(
      getFiles("setImmediate,1,clearImmediate,1,object,false,,,,i1:object:true:x:y:2,m1,i2,end,i3"),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(
      getFiles("setImmediate,1,clearImmediate,1,object,false,,,,i1:object:true:x:y:2,i2,m1,end,i3"),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    "setImmediate(() => {}); setTimeout(() => {});",
    "setTimeout(() => setImmediate(() => {})); setTimeout(() => {});",
    "setImmediate(() => { setImmediate(() => {}); setTimeout(() => {}); });",
  ])("stops where %s leaves a timer and an immediate", async (code) => {
    expect((await checkModules({ "main.js": code })).message).toContain(
      "tla-ts can't tell whether Node runs a timer or an immediate first, which its clock decides",
    );
  });

  it.each([
    ["setImmediate(() => {}).ref()", "Immediate"],
    ["setImmediate(1)", "setImmediate"],
    ["clearImmediate({})", "clearImmediate"],
    ["new setImmediate(() => {})", "setImmediate"],
  ])("stops at %s", async (use, name) => {
    expect((await checkModules({ "main.js": `${use};` })).message).toContain(
      `tla-ts can't run the host's ${name}`,
    );
  });
});

describe("runs setInterval's callback until the program clears it, as Node does", () => {
  const getFiles = (source: string, expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
const end = () => { if (log.join() !== "${expected}") throw new Error(log.join()); };
${source}`,
  });

  const PROGRAMS: [string, string, string, string][] = [
    [
      "its names, receiver and arguments",
      `log.push(setInterval.name, setInterval.length, clearInterval.name, clearInterval.length);
const timer = setInterval(function (first, second) {
  log.push(this === timer, first, second, arguments.length, clearInterval(timer));
  end();
}, 10, "x", "y");
log.push(typeof timer);`,
      "setInterval,2,clearInterval,1,object,true,x,y,2,",
      "setInterval,2,clearInterval,1,object,true,x,y,2",
    ],
    [
      "a clear in its own callback",
      `const timer = setInterval(() => {
  if (log.push("tick") < 3) return;
  clearInterval(timer);
  log.push("cleared");
  setTimeout(end);
}, 20);`,
      "tick,tick,tick,cleared",
      "tick,tick,tick,cleared,tick",
    ],
    [
      "a clear in a job of its callback",
      `const timer = setInterval(() => {
  log.push("tick");
  queueMicrotask(() => { clearTimeout(timer); log.push("job"); setTimeout(end); });
}, 20);`,
      "tick,job",
      "tick,job,tick",
    ],
    [
      "timeouts that its callback sets",
      `const timer = setInterval(() => {
  const count = log.push("tick");
  setTimeout(() => log.push("timeout" + count));
  if (count < 5) return;
  clearInterval(timer);
  setTimeout(end);
}, 1);`,
      "tick,timeout1,tick,timeout3,tick,timeout5",
      "tick,tick,timeout1,tick,timeout2,timeout3",
    ],
    [
      "two intervals of one delay",
      `const first = setInterval(() => { log.push("first"); if (log.length > 4) { clearInterval(first); clearInterval(second); end(); } }, 0);
const second = setInterval(() => log.push("second"));`,
      "first,second,first,second,first",
      "first,first,second,second,first",
    ],
    [
      "node:timers",
      `import { clearInterval as stop, setInterval as every } from "node:timers";
log.push(every === setInterval, stop === clearInterval);
const timer = every(() => { log.push("tick"); stop(timer); end(); }, 5);`,
      "true,true,tick",
      "true,true,tick,tick",
    ],
  ];

  it.each(PROGRAMS)("agrees with Node on %s", async (_name, source, expected) => {
    const result = await checkEntry(getFiles(source, expected), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it.each(PROGRAMS)("rejects another result for %s", async (_name, source, _expected, wrong) => {
    const result = await checkEntry(getFiles(source, wrong), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    ["setInterval(() => {}, 10).unref()", "tla-ts can't run the host's Timeout"],
    ["setInterval(1)", "tla-ts can't run the host's setInterval"],
    ["clearInterval({})", "tla-ts can't run the host's clearInterval"],
    ["setInterval(() => {}, -1)", "tla-ts can't run a timer of a delay"],
    ["setInterval(() => {}, 10); setInterval(() => {}, 20)", "tla-ts can't tell when Node fires"],
    ["setInterval(() => {}, 10); setImmediate(() => {})", "tla-ts can't tell when Node fires"],
    ["setInterval(() => {}, 10)", "repeat a state, which Node runs forever"],
  ])("stops at %s", async (source, message) => {
    expect((await checkModules({ "main.js": `${source};` })).message).toContain(message);
  });
});

describe("runs Node's Headers, which keeps a sorted list of fields", () => {
  const getFiles = (expected: unknown[]) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
      const attempt = (f) => {
        try { log.push(f()); } catch (error) { log.push(\`\${error.constructor.name}:\${error.message.replace(/[\\0\\n\\r]/g, (unit) => \`<\${unit.charCodeAt(0)}>\`)}\`); }
      };
      const show = (h) => [...h].map((pair) => pair.join("=")).join("&");
      log.push(typeof Headers, Headers.name, Headers.length);
      const empty = new Headers();
      log.push(show(empty), show(new Headers(undefined)), empty.get("a"), empty.has("a"));
      const record = { "Content-Type": " text/html\\t", 2: "two", accept: "a", 1: "one" };
      Object.defineProperty(record, "X-Hidden", { value: "h", enumerable: false });
      Object.defineProperty(record, "x-got", { get: () => { log.push("got"); return { toString: () => { log.push("str"); return "v"; } }; }, enumerable: true });
      const h = new Headers(record);
      log.push(show(h), h.get("CONTENT-TYPE"), h.has("x-hidden"), h.get("missing"));
      h.append("Accept", "b");
      h.append("cookie", "c1");
      h.append("Cookie", "c2");
      h.append("Set-Cookie", "s1");
      h.append("set-cookie", "s2, s3");
      log.push(h.get("accept"), h.get("cookie"), h.get("set-cookie"), h.getSetCookie().join("|"), show(h));
      h.set("accept", "\\n x \\r");
      h.delete("2");
      h.delete("nothing");
      log.push(show(h));
      const copy = new Headers(h);
      h.set("set-cookie", "only");
      log.push(show(copy), copy.getSetCookie().length, h.getSetCookie().join("|"), show(h));
      h.delete("Set-Cookie");
      log.push(h.getSetCookie().length, h.has("set-cookie"));
      log.push([...h.keys()].join(), [...h.values()].join(), [...h.entries()].length, h[Symbol.iterator] === h.entries);
      const seen = [];
      h.forEach(function (value, key, target) {
        seen.push(\`\${key}:\${value}:\${target === h}:\${this === globalThis}\`);
        if (key === "1") target.set("zz", "late");
      });
      h.forEach(function (value) { seen.push(this.tag + value); }, { tag: "t" });
      log.push(seen.join(), Object.prototype.toString.call(h), Object.prototype.toString.call(h.keys()));
      const iterator = h.values();
      log.push(iterator.next().value, iterator[Symbol.iterator]() === iterator);
      h.set("a", "1");
      log.push(iterator.next().value, JSON.stringify(iterator.next()));
      const many = new Headers();
      for (let index = 40; index > 0; index--) many.append(\`h\${index}\`, String(index));
      log.push([...many.keys()].slice(0, 5).join());
      for (const f of [
        () => h.get("bad name"),
        () => h.has(""),
        () => h.delete("a:b"),
        () => h.set("ok", "a\\0b"),
        () => h.append("ok", "a\\nb"),
        () => h.append("Ā", "v"),
        () => h.set("ok", "v€"),
        () => h.get(Symbol("s")),
        () => h.set("ok", Symbol()),
        () => h.append("x"),
        () => h.get(),
        () => h.set(),
        () => h.forEach(),
        () => h.forEach(1),
        () => new Headers("a=b"),
        () => new Headers(null),
        () => new Headers({ "bad name": "v" }),
        () => new Headers({ ok: "a\\rb" }),
        () => new Headers({ ok: Symbol() }),
        () => new Headers({ "Ā": "v" }),
        () => new Headers({ ok: { toString() { throw new RangeError("inner"); } } }),
        () => new Headers({ first: "a\\nb", second: { toString() { throw new RangeError("later"); } } }),
        () => h.get(null),
        () => h.set(1, 2) ?? h.get(1),
      ]) attempt(f);
      if (JSON.stringify(log) !== ${JSON.stringify(JSON.stringify(expected))}) throw new Error(JSON.stringify(log));`,
  });
  const LOG = [
    "function",
    "Headers",
    0,
    "",
    "",
    null,
    false,
    "got",
    "str",
    "1=one&2=two&accept=a&content-type=text/html&x-got=v&x-hidden=h",
    "text/html",
    true,
    null,
    "a, b",
    "c1; c2",
    "s1, s2, s3",
    "s1|s2, s3",
    "1=one&2=two&accept=a, b&content-type=text/html&cookie=c1; c2&set-cookie=s1&set-cookie=s2, s3&x-got=v&x-hidden=h",
    "1=one&accept=x&content-type=text/html&cookie=c1; c2&set-cookie=s1&set-cookie=s2, s3&x-got=v&x-hidden=h",
    "1=one&accept=x&content-type=text/html&cookie=c1; c2&set-cookie=s1&set-cookie=s2, s3&x-got=v&x-hidden=h",
    2,
    "only",
    "1=one&accept=x&content-type=text/html&cookie=c1; c2&set-cookie=only&x-got=v&x-hidden=h",
    0,
    false,
    "1,accept,content-type,cookie,x-got,x-hidden",
    "one,x,text/html,c1; c2,v,h",
    6,
    true,
    "1:one:true:true,accept:x:true:true,content-type:text/html:true:true,cookie:c1; c2:true:true,x-got:v:true:true,x-hidden:h:true:true,zz:late:true:true,tone,tx,ttext/html,tc1; c2,tv,th,tlate",
    "[object Headers]",
    "[object Headers Iterator]",
    "one",
    true,
    "1",
    '{"value":"x","done":false}',
    "h1,h10,h11,h12,h13",
    'TypeError:Headers.get: "bad name" is an invalid header name.',
    'TypeError:Headers.has: "" is an invalid header name.',
    'TypeError:Headers.delete: "a:b" is an invalid header name.',
    'TypeError:Headers.set: "a<0>b" is an invalid header value.',
    'TypeError:Headers.append: "a<10>b" is an invalid header value.',
    "TypeError:Cannot convert argument to a ByteString because the character at index 0 has a value of 256 which is greater than 255.",
    "TypeError:Cannot convert argument to a ByteString because the character at index 1 has a value of 8364 which is greater than 255.",
    "TypeError:Headers.get: name is a symbol, which cannot be converted to a ByteString.",
    "TypeError:Headers.set: value is a symbol, which cannot be converted to a ByteString.",
    "TypeError:Headers.append: 2 arguments required, but only 1 found.",
    "TypeError:Headers.get: 1 argument required, but 0 found.",
    "TypeError:Headers.set: 2 arguments required, but 0 found.",
    "TypeError:Headers.forEach: 1 argument required, but 0 found.",
    "TypeError:Failed to execute 'forEach' on 'Headers': parameter 1 is not of type 'Function'.",
    "TypeError:Headers constructor: Argument 1 could not be converted to one of: sequence<sequence<ByteString>>, record<ByteString, ByteString>.",
    "TypeError:Headers constructor: Argument 1 could not be converted to one of: sequence<sequence<ByteString>>, record<ByteString, ByteString>.",
    'TypeError:Headers.append: "bad name" is an invalid header name.',
    'TypeError:Headers.append: "a<13>b" is an invalid header value.',
    'TypeError:Headers constructor: init["ok"] is a symbol, which cannot be converted to a ByteString.',
    "TypeError:Cannot convert argument to a ByteString because the character at index 0 has a value of 256 which is greater than 255.",
    "RangeError:inner",
    "RangeError:later",
    null,
    "2",
  ];

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(
      getFiles(LOG.map((value) => (value === "c1; c2" ? "c1, c2" : value))),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    [
      'new Headers()[Symbol.for("nodejs.util.inspect.custom")](2, {})',
      "tla-ts can't run the host's Headers",
    ],
    [
      "Function.prototype.toString.call(Headers)",
      "tla-ts can't give the source text of the host's function",
    ],
    [
      "new Headers({ [Symbol.iterator]() { return { next: () => 1 }; } })",
      "tla-ts can't run Node's Headers on an iterator whose next gives a primitive",
    ],
    [
      "const entries = function* () {}; entries.bind = () => 1; new Headers({ [Symbol.iterator]: entries })",
      "tla-ts can't run Node's Headers on an iterator whose bind gives no function",
    ],
    [
      'Array.prototype.sort = () => []; const many = new Headers(); for (let index = 0; index < 33; index++) many.set(`h${index}`, "v"); [...many]',
      "tla-ts can't sort Node's Headers with a replaced Array.prototype.sort",
    ],
  ])("stops at %s", async (use, message) => {
    expect((await checkModules({ "main.js": `${use};` })).message).toContain(message);
  });
});

describe("runs Node's Headers as undici defines its class", () => {
  const getFiles = (expected: unknown[]) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
      const attempt = (f) => {
        try { log.push(f()); } catch (error) { log.push(\`\${error.constructor.name}:\${error.message}:\${error.code}\`); }
      };
      const flags = (o) => Reflect.ownKeys(o).map((key) => {
        const d = Object.getOwnPropertyDescriptor(o, key);
        return \`\${String(key)}:\${"value" in d ? typeof d.value : "accessor"}:\${+!!d.writable}\${+d.enumerable}\${+d.configurable}\`;
      }).join();
      const show = (h) => [...h].map((pair) => pair.join("=")).join("&");
      const P = Headers.prototype;
      log.push(flags(Headers), flags(P), Object.getPrototypeOf(Headers) === Function.prototype, P.constructor === Headers);
      for (const key of Reflect.ownKeys(P)) {
        const value = P[key];
        if (typeof value === "function") log.push(\`\${value.name}/\${value.length}/\${flags(value)}/\${value.prototype ? flags(value.prototype) : "-"}\`);
      }
      log.push(P[Symbol.iterator] === P.entries, Object.prototype.toString.call(P), Headers[Symbol.hasInstance] === Function.prototype[Symbol.hasInstance]);
      const h = new Headers({ b: "2", A: "1" });
      log.push(h instanceof Headers, ({}) instanceof Headers, Object.create(P) instanceof Headers, Reflect.ownKeys(h).length, Object.getPrototypeOf(h) === P);
      attempt(() => Headers());
      attempt(() => Headers.call(h));
      class Sub extends Headers {
        constructor(init) { super(init); this.extra = 1; }
        get(name) { return \`sub:\${super.get(name)}\`; }
      }
      const sub = new Sub([["X", "y"]]);
      log.push(sub.get("x"), sub instanceof Headers, sub instanceof Sub, Object.prototype.toString.call(sub), show(sub), Object.keys(sub).join());
      function Plain() {}
      const made = Reflect.construct(Headers, [{ a: "1" }], Plain);
      log.push(Object.getPrototypeOf(made) === Plain.prototype, P.get.call(made, "a"));
      Plain.prototype = 1;
      log.push(Object.getPrototypeOf(Reflect.construct(Headers, [], Plain)) === Object.prototype);
      const seen = [];
      const target = new Proxy(function () {}, { get(t, key) { seen.push(String(key)); return Reflect.get(t, key); } });
      Reflect.construct(Headers, [], target);
      log.push(seen.join());
      for (const f of [
        () => P.append.call({}, "a", "b"),
        () => P.get.call(Object.create(P), "a"),
        () => P.has.call(new Proxy(h, {}), "a"),
        () => P.keys.call(1),
        () => P.getSetCookie.call(undefined),
        () => P.forEach.call(null, () => {}),
        () => new P.keys(),
        () => new P.forEach(),
        () => new P.append(),
        () => new P[Symbol.iterator](),
      ]) attempt(f);
      const it = h.keys();
      const IP = Object.getPrototypeOf(it);
      log.push(flags(IP), Object.getPrototypeOf(IP) === Iterator.prototype, IP.next.name, IP.next.length, Reflect.ownKeys(it).length);
      log.push(Object.prototype.toString.call(it), it.map((key) => key.toUpperCase()).toArray().join(), it.next().done);
      attempt(() => IP.next.call({}));
      attempt(() => IP.next.call(h));
      attempt(() => h.entries().next.call(h.values()).value);
      log.push(show(new Headers([["B", "1"], ["a", " 2 "], ["set-cookie", "x"], ["Set-Cookie", "y"]])));
      log.push(show(new Headers(new Map([["m", "1"], ["n", "2"]]))));
      log.push(show(new Headers((function* () { yield ["g", "1"]; yield new Set(["h", "2"]); })())));
      log.push(show(new Headers({ [Symbol.iterator]: function* () { yield [this.k, "v"]; }, k: "self" })));
      const own = new Headers({ a: "1" });
      own[Symbol.iterator] = function* () { yield ["own", "1"]; };
      log.push(show(new Headers(own)));
      const cookies = new Headers([["X-A", "1"], ["set-cookie", "a"], ["set-cookie", "b"]]);
      log.push(show(new Headers(cookies)), new Headers(cookies).getSetCookie().join());
      const fake = { [Symbol.iterator]: P.entries };
      attempt(() => new Headers(fake));
      const order = [];
      const proxy = new Proxy({ b: "2", 1: "one", hidden: "h" }, {
        ownKeys(t) { order.push("ownKeys"); return ["b", "1", "hidden"]; },
        getOwnPropertyDescriptor(t, key) { order.push(\`desc:\${key}\`); const d = Reflect.getOwnPropertyDescriptor(t, key); if (key === "hidden") d.enumerable = false; return d; },
        get(t, key) { order.push(\`get:\${String(key)}\`); return Reflect.get(t, key); },
      });
      Object.defineProperty(proxy, "hidden", { enumerable: false });
      log.push(show(new Headers(proxy)), order.join());
      log.push(show(new Headers(JSON.parse('{"__proto__":"x","a":"1"}'))), show(new Headers({ ["__proto__"]: "v", b: "2" })));
      const hidden = { a: "1" };
      Object.defineProperty(hidden, "h", { value: "2", enumerable: false });
      log.push(show(new Headers(hidden)));
      let steps = 0;
      const closing = { [Symbol.iterator]() { return { next() { steps++; return steps === 1 ? { value: ["a", "1"], done: false } : { value: 1, done: false }; }, return() { log.push("closed"); return {}; } }; } };
      for (const f of [
        () => new Headers([["a"]]),
        () => new Headers([["a", "b", "c"]]),
        () => new Headers([1]),
        () => new Headers(["ab"]),
        () => new Headers([Symbol("s")]),
        () => new Headers([Symbol()]),
        () => new Headers([10n]),
        () => new Headers([undefined]),
        () => new Headers([[Symbol("v"), "x"]]),
        () => new Headers([["a", "b"], ["a b", "c"]]),
        () => new Headers([["a b", "c"], [1]]),
        () => new Headers({ [Symbol("s")]: "v" }),
        () => new Headers(new Proxy({ [Symbol("p")]: "v" }, {})),
        () => new Headers({ [Symbol.iterator]: 1 }),
        () => new Headers({ [Symbol.iterator]() { return undefined; } }),
        () => new Headers({ [Symbol.iterator]() { return {}; } }),
        () => new Headers([{ [Symbol.iterator]: 1 }]),
        () => new Headers([{ [Symbol.iterator]: null }]),
        () => new Headers(closing),
        () => new Headers((function* () { throw new RangeError("gen"); })()),
        () => new Headers(1),
        () => new Headers(() => {}),
      ]) attempt(f);
      log.push(steps);
      const response = new Response("x", { headers: [["a", "1"]] });
      log.push(response.headers instanceof Headers, Object.getPrototypeOf(response.headers) === P, show(response.headers));
      const values = [new Headers(), {}, null, 1, new Map(), Object.create(P)];
      log.push(typeof Headers === "undefined", values.map((value) => value instanceof Headers).join());
      log.push(typeof Response === "undefined", [...values, response].map((value) => value instanceof Response).join(), Object.getPrototypeOf(response) === Response.prototype);
      if (JSON.stringify(log) !== ${JSON.stringify(JSON.stringify(expected))}) throw new Error(JSON.stringify(log));`,
  });
  const LOG = [
    "length:number:001,name:string:001,prototype:object:000",
    "constructor:function:101,append:function:111,delete:function:111,get:function:111,has:function:111,set:function:111,getSetCookie:function:111,keys:function:111,values:function:111,entries:function:111,forEach:function:111,Symbol(nodejs.util.inspect.custom):function:101,Symbol(Symbol.iterator):function:101,Symbol(Symbol.toStringTag):string:001",
    true,
    true,
    "Headers/0/length:number:001,name:string:001,prototype:object:000/constructor:function:101,append:function:111,delete:function:111,get:function:111,has:function:111,set:function:111,getSetCookie:function:111,keys:function:111,values:function:111,entries:function:111,forEach:function:111,Symbol(nodejs.util.inspect.custom):function:101,Symbol(Symbol.iterator):function:101,Symbol(Symbol.toStringTag):string:001",
    "append/2/length:number:001,name:string:001/-",
    "delete/1/length:number:001,name:string:001/-",
    "get/1/length:number:001,name:string:001/-",
    "has/1/length:number:001,name:string:001/-",
    "set/2/length:number:001,name:string:001/-",
    "getSetCookie/0/length:number:001,name:string:001/-",
    "keys/0/length:number:001,name:string:001,prototype:object:100/constructor:function:101",
    "values/0/length:number:001,name:string:001,prototype:object:100/constructor:function:101",
    "entries/0/length:number:001,name:string:001,prototype:object:100/constructor:function:101",
    "forEach/1/length:number:001,name:string:001,prototype:object:100/constructor:function:101",
    "[nodejs.util.inspect.custom]/2/length:number:001,name:string:001/-",
    "entries/0/length:number:001,name:string:001,prototype:object:100/constructor:function:101",
    true,
    "[object Headers]",
    true,
    true,
    false,
    true,
    0,
    true,
    "TypeError:Class constructor Headers cannot be invoked without 'new':undefined",
    "TypeError:Class constructor Headers cannot be invoked without 'new':undefined",
    "sub:y",
    true,
    true,
    "[object Headers]",
    "x=y",
    "extra",
    true,
    "1",
    true,
    "prototype",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "TypeError:P.append is not a constructor:undefined",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "next:function:111,Symbol(Symbol.toStringTag):string:001",
    true,
    "next",
    0,
    0,
    "[object Headers Iterator]",
    "A,B",
    true,
    "TypeError:'next' called on an object that does not implement interface Headers Iterator.:undefined",
    "TypeError:'next' called on an object that does not implement interface Headers Iterator.:undefined",
    "1",
    "a=2&b=1&set-cookie=x&set-cookie=y",
    "m=1&n=2",
    "g=1&h=2",
    "self=v",
    "own=1",
    "set-cookie=a&set-cookie=b&x-a=1",
    "a,b",
    "TypeError:Illegal invocation:ERR_INVALID_THIS",
    "1=one&b=2",
    "get:Symbol(Symbol.iterator),ownKeys,desc:b,get:b,desc:1,get:1,desc:hidden",
    "a=1",
    "b=2",
    "a=1&h=2",
    "TypeError:Headers constructor: expected name/value pair to be length 2, found 1.:undefined",
    "TypeError:Headers constructor: expected name/value pair to be length 2, found 3.:undefined",
    "TypeError:Headers constructor: init[0] (1) is not iterable.:undefined",
    'TypeError:Headers constructor: init[0] ("ab") is not iterable.:undefined',
    "TypeError:Headers constructor: init[0] (Symbol(s)) is not iterable.:undefined",
    "TypeError:Headers constructor: init[0] (Symbol(undefined)) is not iterable.:undefined",
    "TypeError:Headers constructor: init[0] (10n) is not iterable.:undefined",
    "TypeError:Headers constructor: init[0] (undefined) is not iterable.:undefined",
    "TypeError:Headers constructor: init[0][0] is a symbol, which cannot be converted to a ByteString.:undefined",
    'TypeError:Headers.append: "a b" is an invalid header name.:undefined',
    'TypeError:Headers.append: "a b" is an invalid header name.:undefined',
    "TypeError:Headers constructor: Key Symbol(s) in init is a symbol, which cannot be converted to a ByteString.:undefined",
    "TypeError:Headers constructor: init is a symbol, which cannot be converted to a ByteString.:undefined",
    "TypeError:Headers constructor: Key Symbol(Symbol.iterator) in init is a symbol, which cannot be converted to a ByteString.:undefined",
    "TypeError:Headers constructor: init is not iterable.:undefined",
    "TypeError:Headers constructor: init is not iterable.:undefined",
    "TypeError:V?.[Symbol.iterator] is not a function:undefined",
    "TypeError:Headers constructor: init[0] is not iterable.:undefined",
    "TypeError:Headers constructor: init[1] (1) is not iterable.:undefined",
    "RangeError:gen:undefined",
    "TypeError:Headers constructor: Argument 1 could not be converted to one of: sequence<sequence<ByteString>>, record<ByteString, ByteString>.:undefined",
    {},
    2,
    true,
    true,
    "a=1&content-type=text/plain;charset=UTF-8",
    false,
    "true,false,false,false,false,true",
    false,
    "false,false,false,false,false,false,true",
    true,
  ];

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(
      getFiles(
        LOG.map((value) =>
          value === "TypeError:Illegal invocation:ERR_INVALID_THIS"
            ? "TypeError:Illegal invocation:undefined"
            : value,
        ),
      ),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });
});

describe("runs Node's Response with a string body, as Hono's c.text and c.json build it", () => {
  const getFiles = (expected: unknown[]) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
      const attempt = (f) => {
        try { log.push(f()); } catch (error) { log.push(\`\${error.constructor.name}:\${error.message}\`); }
      };
      const settle = (promise) => promise.then((value) => log.push(value), (error) => log.push(\`\${error.constructor.name}:\${error.message}\`));
      const show = (h) => [...h].map((pair) => pair.join("=")).join("&");
      const describe = (r) => [r.status, r.ok, r.statusText, r.type, r.url, r.redirected, r.bodyUsed, show(r.headers)].join("|");
      log.push(typeof Response, Response.name, Response.length);
      const hello = new Response("Hello Hono!");
      log.push(describe(hello), hello.headers === hello.headers, Object.prototype.toString.call(hello), String(hello));
      log.push(await hello.text(), hello.bodyUsed, (await hello) === hello);
      log.push(hello instanceof Promise, hello instanceof Object, Object.getPrototypeOf(Object.getPrototypeOf(hello)) === Object.prototype);
      const book = new Response(JSON.stringify({ title: "SICP", year: 1985 }), { status: undefined, headers: { "Content-Type": "application/json" } });
      log.push(describe(book), JSON.stringify(await book.json()));
      const missing = new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
      log.push(describe(missing), (await missing.json()).error);
      const headers = new Headers();
      headers.set("Content-Type", "application/json");
      headers.set("Location", "/books/2");
      headers.append("Set-Cookie", "a=1");
      headers.append("Set-Cookie", "b=2");
      const created = new Response('{"id":"2"}', { status: 201, headers });
      headers.set("x-later", "1");
      created.headers.append("x-added", "2");
      log.push(describe(created), created.headers === headers, show(headers));
      const redirect = new Response(null, { status: 302, headers: { Location: "/" } });
      log.push(describe(redirect), redirect.body, await redirect.text(), await redirect.text(), redirect.bodyUsed);
      const empty = new Response();
      log.push(describe(empty), empty.body, describe(new Response(undefined, null)));
      const seen = [];
      const init = {};
      for (const key of ["status", "statusText", "headers", "body"]) {
        Object.defineProperty(init, key, { get() { seen.push(key); return undefined; } });
      }
      new Response("x", init);
      log.push(seen.join());
      log.push(describe(new Response("x", { status: 299, statusText: "\\tFine\\x80", headers: { "content-type": "a/b" } })));
      log.push(describe(new Response("x", { status: 300, statusText: 42 })), describe(new Response(null, { status: 204 })));
      log.push(await new Response("\\uFEFF\\uFEFF\\uFEFFhi").text(), (await new Response("a\\uD800b").text()).charCodeAt(1));
      log.push(JSON.stringify(await new Response("\\uFEFF[1]").json()), await new Response("").text());
      for (const f of [
        () => new Response("x", { status: 99 }),
        () => new Response("x", { status: 600 }),
        () => new Response("x", { status: 99, headers: { "bad name": "v" } }),
        () => new Response("x", { status: 99, headers: { ok: Symbol() } }),
        () => new Response("x", { statusText: "a\\nb", headers: { "bad name": "v" } }),
        () => new Response("x", { headers: { "bad name": "v" } }),
        () => new Response("x", { statusText: "\\u0100" }),
        () => new Response("x", { statusText: Symbol() }),
        () => new Response("x", { headers: null }),
        () => new Response("x", { headers: "a" }),
        () => new Response("x", { headers: { ok: { toString() { throw new RangeError("inner"); } } } }),
        () => new Response("", { status: 204 }),
        () => new Response("x", { status: 205 }),
        () => new Response("x", { status: 304 }),
      ]) attempt(f);
      await settle(new Response("hi").json());
      await settle(new Response().json());
      const read = new Response("x");
      const first = read.text();
      log.push(read.bodyUsed);
      await settle(read.text());
      await settle(first);
      const parse = JSON.parse;
      JSON.parse = function (text) { return \`\${this === JSON}:\${text}\`; };
      await settle(new Response("1").json());
      JSON.parse = parse;
      const order = [];
      const chain = (name, length) => {
        let index = 0;
        const step = () => {
          order.push(\`\${name}\${++index}\`);
          if (index < length) queueMicrotask(step);
        };
        queueMicrotask(step);
      };
      const watch = (promise, name) => promise.then((value) => order.push(\`\${name}=\${value}\`), (error) => order.push(\`\${name}!\${error.message}\`));
      const measure = async (setup) => {
        order.length = 0;
        await setup();
        await new Promise((resolve) => setTimeout(resolve, 0));
        log.push(order.join(" "));
      };
      await measure(() => { chain("c", 6); watch(new Response("a").text(), "p"); });
      await measure(() => { watch(new Response("a").text(), "p"); chain("c", 6); });
      await measure(async () => { const r = new Response("a"); await null; chain("c", 6); watch(r.text(), "p"); });
      await measure(async () => { const r = new Response("a"); await null; watch(r.text(), "p"); chain("c", 6); });
      await measure(() => { const r = new Response("a"); queueMicrotask(() => watch(r.text(), "p")); chain("c", 6); });
      await measure(() => { chain("c", 6); const r = new Response("{"); watch(r.json(), "p"); watch(r.text(), "q"); });
      await measure(() => { chain("c", 4); watch(new Response(null).text(), "p"); watch(new Response().json(), "q"); });
      await measure(async () => { const r = new Response(""); await null; chain("c", 6); watch(r.text(), "p"); });
      if (JSON.stringify(log) !== ${JSON.stringify(JSON.stringify(expected))}) throw new Error(JSON.stringify(log));`,
  });
  const LOG = [
    "function",
    "Response",
    0,
    "200|true||default||false|false|content-type=text/plain;charset=UTF-8",
    true,
    "[object Response]",
    "[object Response]",
    "Hello Hono!",
    true,
    true,
    false,
    true,
    true,
    "200|true||default||false|false|content-type=application/json",
    '{"title":"SICP","year":1985}',
    "404|false||default||false|false|content-type=application/json",
    "not found",
    "201|true||default||false|false|content-type=application/json&location=/books/2&set-cookie=a=1&set-cookie=b=2&x-added=2",
    false,
    "content-type=application/json&location=/books/2&set-cookie=a=1&set-cookie=b=2&x-later=1",
    "302|false||default||false|false|location=/",
    null,
    "",
    "",
    false,
    "200|true||default||false|false|",
    null,
    "200|true||default||false|false|",
    "headers,status,statusText",
    "299|true|\tFine\u0080|default||false|false|content-type=a/b",
    "300|false|42|default||false|false|content-type=text/plain;charset=UTF-8",
    "204|true||default||false|false|",
    "\ufeffhi",
    65533,
    "[1]",
    "",
    'RangeError:init["status"] must be in the range of 200 to 599, inclusive.',
    'RangeError:init["status"] must be in the range of 200 to 599, inclusive.',
    'RangeError:init["status"] must be in the range of 200 to 599, inclusive.',
    'TypeError:undefined: undefined.headers["ok"] is a symbol, which cannot be converted to a ByteString.',
    "TypeError:Invalid statusText",
    'TypeError:Headers.append: "bad name" is an invalid header name.',
    "TypeError:Cannot convert argument to a ByteString because the character at index 0 has a value of 256 which is greater than 255.",
    "TypeError:undefined: undefined.statusText is a symbol, which cannot be converted to a ByteString.",
    "TypeError:Headers constructor: Argument 1 could not be converted to one of: sequence<sequence<ByteString>>, record<ByteString, ByteString>.",
    "TypeError:Headers constructor: Argument 1 could not be converted to one of: sequence<sequence<ByteString>>, record<ByteString, ByteString>.",
    "RangeError:inner",
    "TypeError:Response constructor: Invalid response status code 204",
    "TypeError:Response constructor: Invalid response status code 205",
    "TypeError:Response constructor: Invalid response status code 304",
    "SyntaxError:Unexpected token 'h', \"hi\" is not valid JSON",
    "SyntaxError:Unexpected end of JSON input",
    true,
    "TypeError:Body is unusable: Body has already been read",
    "x",
    "true:1",
    "c1 c2 c3 c4 p=a c5 c6",
    "c1 c2 c3 p=a c4 c5 c6",
    "c1 c2 c3 p=a c4 c5 c6",
    "c1 c2 p=a c3 c4 c5 c6",
    "c1 c2 c3 p=a c4 c5 c6",
    "c1 q!Body is unusable: Body has already been read c2 c3 c4 p!Expected property name or '}' in JSON at position 1 (line 1 column 2) c5 c6",
    "c1 p= q!Unexpected end of JSON input c2 c3 c4",
    "c1 c2 c3 p= c4 c5 c6",
  ];

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(
      getFiles(
        LOG.map((value) => (value === "c1 c2 c3 c4 p=a c5 c6" ? "c1 c2 c3 p=a c4 c5 c6" : value)),
      ),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    ["new Response(new Uint8Array(1))", "tla-ts can't run the host's Response"],
    ['new Response("x", 5)', "tla-ts can't run the host's Response"],
    ["Response()", "tla-ts can't run the host's Response"],
    ["Response.json({})", "tla-ts can't run the host's Response"],
    ['new Response("x").body', "tla-ts can't run the host's Response"],
    ["new Response().clone()", "tla-ts can't run the host's Response"],
    ["Object.getPrototypeOf(new Response()).constructor", "tla-ts can't run the host's Response"],
    ["new Response().text.call({})", "tla-ts can't run the host's Response"],
    [
      'JSON.parse = 1; await new Response("1").json()',
      "tla-ts can't run Node's Response.json without a JSON.parse function",
    ],
  ])("stops at %s", async (use, message) => {
    expect((await checkModules({ "main.js": `${use};` })).message).toContain(message);
  });
});

describe("converts a Response status as Node's unsigned short, as Hono's HTTPException passes it", () => {
  const getFiles = (expected: unknown[]) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
      for (const status of [-1, 65736, -65336, 4294967496, "201", 200.5, NaN, -0, 100, 70000, true, null,
        { valueOf() { log.push("v"); return 202; } }, { valueOf() { throw new RangeError("inner"); } }, Symbol(), 1n]) {
        try { log.push(new Response("x", { status }).status); } catch (error) { log.push(\`\${error.constructor.name}:\${error.message}\`); }
      }
      const init = { get status() { log.push("s"); return { valueOf() { log.push("v"); return 203; } }; }, get statusText() { log.push("t"); return ""; } };
      log.push(new Response("x", init).status);
      if (JSON.stringify(log) !== ${JSON.stringify(JSON.stringify(expected))}) throw new Error(JSON.stringify(log));`,
  });
  const RANGE = 'RangeError:init["status"] must be in the range of 200 to 599, inclusive.';
  const LOG = [
    RANGE,
    200,
    RANGE,
    200,
    201,
    200,
    RANGE,
    RANGE,
    RANGE,
    RANGE,
    RANGE,
    RANGE,
    "v",
    202,
    "RangeError:inner",
    "TypeError:Cannot convert a Symbol value to a number",
    RANGE,
    "s",
    "v",
    "t",
    203,
  ];

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(
      getFiles(LOG.map((value, index) => (index === 1 ? RANGE : value))),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });
});

describe("keeps an AsyncLocalStorage's store through a Response's text and json, as Node does", () => {
  const getFiles = (expected: unknown[]) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `import { AsyncLocalStorage } from "node:async_hooks";
      const log = [];
      const storage = new AsyncLocalStorage();
      const early = new Response('{"a":1}');
      await Promise.all([
        storage.run("text", async () => { const response = new Response("t"); await null; log.push(await response.text(), storage.getStore()); }),
        storage.run("json", async () => { log.push(JSON.stringify(await early.json()), storage.getStore()); }),
        storage.run("empty", async () => { log.push(await new Response().text(), storage.getStore()); }),
      ]);
      log.push(storage.getStore());
      const parse = JSON.parse;
      JSON.parse = (text) => \`\${text}:\${storage.getStore()}\`;
      const unstarted = storage.run("made", () => new Response("p"));
      const pending = storage.run("read", () => unstarted.json());
      const started = storage.run("made", () => new Response("s"));
      await null;
      log.push(await storage.run("read", () => started.json()), await pending);
      JSON.parse = parse;
      if (JSON.stringify(log) !== ${JSON.stringify(JSON.stringify(expected))}) throw new Error(JSON.stringify(log));`,
  });
  const LOG = ["", "empty", '{"a":1}', "json", "t", "text", null, "s:read", "p:read"];

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(
      getFiles(LOG.map((value) => (value === "p:read" ? "p:made" : value))),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });
});

describe("decodes and encodes base64 with atob and btoa, as Node does", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
      log.push(atob.name, atob.length, btoa.name, btoa.length, typeof atob);
      const attempt = (f) => {
        try { log.push(f()); } catch (error) { log.push(\`\${error.name}:\${error.message}:\${error.code}\`); }
      };
      const getCodes = (text) => text.split("").map((unit) => unit.charCodeAt(0)).join(" ");
      for (const input of ["", "YQ", "YQ==", " Y Q = = ", "\\tYW\\nJj\\f\\r", "YQ= =", "YWJjZA", "+/8=", "ABD", "Zm9",
        "YQ=", "YQ===", "Y", "YWJjZ=", "YWJjZ==", "AAAAA===", "=", "==", "a===", "-_", "YQ!", "YQ\\u20ac", "\\u00a0YQ", "Y\\vQ",
        undefined, null, 123, ["YQ", "=="]]) {
        attempt(() => getCodes(atob(input)));
      }
      for (const input of ["", "a", "ab", "abc", "abcd", "\\u00ff\\u0000\\u0080", "\\u20ac", "\\ud800", 0, { toString: () => "hi" }]) {
        attempt(() => btoa(input));
      }
      const bytes = Array.from({ length: 300 }, (_value, index) => String.fromCharCode((index * 7) % 256)).join("");
      log.push(atob(btoa(bytes)) === bytes, btoa(bytes).length);
      attempt(() => atob(Symbol()));
      if (log.join() !== "${expected}") throw new Error(log.join());`,
  });
  const INVALID = "InvalidCharacterError:Invalid character:5";
  const REMAINDER = "InvalidCharacterError:The string to be decoded is not correctly encoded.:5";
  const LOG = [
    "atob,1,btoa,1,function,,97,97,97,97 98 99,97,97 98 99 100,251 255,0 16,102 111",
    INVALID,
    INVALID,
    REMAINDER,
    REMAINDER,
    REMAINDER,
    ...Array.from({ length: 9 }, () => INVALID),
    REMAINDER,
    "158 233 101,215 109",
    INVALID,
    ",YQ==,YWI=,YWJj,YWJjZA==,/wCA",
    INVALID,
    INVALID,
    "MA==,aGk=,true,400,TypeError:Cannot convert a Symbol value to a string:undefined",
  ].join();

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(LOG.replace("251 255", "251 254")), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    ["atob()", "tla-ts can't run Node's ERR_MISSING_ARGS, which it doesn't model yet"],
    ["btoa()", "tla-ts can't run Node's ERR_MISSING_ARGS, which it doesn't model yet"],
    ['new atob("YQ==")', "tla-ts can't run the host's atob"],
    ["btoa.prototype", "tla-ts can't run the host's btoa"],
  ])("stops at %s", async (use, message) => {
    expect((await checkModules({ "main.js": `${use};` })).message).toContain(message);
  });
});

describe("copies a value with structuredClone, as Node does", () => {
  const getFiles = (expected: readonly unknown[]) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `const log = [];
const attempt = (run) => {
  try { log.push(JSON.stringify(run())); } catch (error) { log.push(\`\${error.name}:\${error.message}:\${error.code}\`); }
};
log.push(structuredClone.name, structuredClone.length, typeof structuredClone);
attempt(() => structuredClone({ b: 1, 5: "x", 2: [1, null], a: { deep: [true, 1.5] } }));
attempt(() => {
  const list = [1, , 3, , ];
  list.extra = 5;
  const copy = structuredClone(list);
  return [1 in copy, copy.length, Object.keys(copy)];
});
attempt(() => {
  const shared = { n: 1 };
  const copy = structuredClone({ x: shared, y: [shared] });
  return [copy.x === copy.y[0], copy.x !== shared];
});
attempt(() => {
  const loop = { n: 1 };
  loop.self = loop;
  loop.map = new Map([[loop, loop]]);
  loop.set = new Set([loop]).add(loop.map);
  loop.map.set("map", loop.map).set("set", loop.set);
  loop.set.add(loop.set);
  loop.dates = [new Date(1)];
  loop.dates.push(loop.dates[0]);
  const copy = structuredClone(loop);
  return [copy !== loop, copy.self === copy, copy.map.get(copy) === copy, copy.set.has(copy), copy.map.get("map") === copy.map,
    copy.map.get("set") === copy.set, copy.set.has(copy.set), copy.set.has(copy.map), copy.dates[0] === copy.dates[1]];
});
attempt(() => {
  const map = new Map([["a", 1], [NaN, 2], [{ k: 1 }, "o"]]);
  map.delete("a");
  map.set("a", [1]);
  const copy = structuredClone(map);
  return [[...copy], copy instanceof Map, copy.get("a") !== map.get("a")];
});
attempt(() => {
  const set = new Set([1, "1", 2]);
  set.delete(1);
  const copy = structuredClone(set);
  copy.add(9);
  return [[...copy], set.size, copy instanceof Set];
});
class Point {
  #secret = 1;
  x = 2;
  get y() { return this.#secret; }
}
attempt(() => {
  const copy = structuredClone(new Point());
  return [copy, Object.getPrototypeOf(copy) === Object.prototype];
});
class List extends Array {}
attempt(() => {
  const copy = structuredClone(List.of(1, 2));
  return [copy, copy instanceof List];
});
attempt(() => {
  const copy = structuredClone(new Date(5));
  return [copy.getTime(), copy instanceof Date];
});
attempt(() => {
  const order = [];
  const copy = structuredClone({
    get a() { order.push("a"); return { get inner() { order.push("inner"); return 1; } }; },
    get b() { order.push("b"); return 2; },
  });
  return [copy, order, Object.getOwnPropertyDescriptor(copy, "b")];
});
attempt(() => {
  const source = { get a() { delete source.b; source.c = 1; source.d = 7; return 1; }, b: 2, d: 3 };
  const copy = structuredClone(source);
  return [copy, Object.keys(copy)];
});
attempt(() => structuredClone(Object.create({ inherited: 1 }, { hidden: { value: 1 }, shown: { value: 2, enumerable: true } })));
attempt(() => {
  const copy = structuredClone(Object.freeze({ [Symbol.iterator]: 1, a: 1 }));
  copy.a = 2;
  return [copy, Object.getOwnPropertySymbols(copy).length];
});
attempt(() => {
  const copy = structuredClone(JSON.parse('{"__proto__": 1}'));
  return [Object.keys(copy), Object.getPrototypeOf(copy) === Object.prototype];
});
attempt(() => structuredClone({ run: () => 1 }));
attempt(() => structuredClone([function named(a) {}]));
attempt(() => structuredClone(class Box {}));
attempt(() => structuredClone(Math.max));
attempt(() => structuredClone((() => 1).bind(null)));
attempt(() => structuredClone(Symbol("q")));
attempt(() => structuredClone(new Map([["key", Symbol()]])));
attempt(() => structuredClone(new Headers({ a: "b" })));
attempt(() => structuredClone([{ headers: new (class extends Headers {})() }]));
attempt(() => structuredClone({ get a() { throw new RangeError("mine"); } }));
attempt(() => [structuredClone(1, null), structuredClone("s"), Object.is(structuredClone(-0), -0), structuredClone(5n) === 5n]);
const expected = ${JSON.stringify(expected)};
if (JSON.stringify(log) !== JSON.stringify(expected)) throw new Error(JSON.stringify(log));`,
  });
  const LOG = [
    "structuredClone",
    2,
    "function",
    '{"2":[1,null],"5":"x","b":1,"a":{"deep":[true,1.5]}}',
    '[false,4,["0","2","extra"]]',
    "[true,true]",
    "[true,true,true,true,true,true,true,true,true]",
    '[[[null,2],[{"k":1},"o"],["a",[1]]],true,true]',
    '[["1",2,9],2,true]',
    '[{"x":2},true]',
    "[[1,2],false]",
    "[5,true]",
    '[{"a":{"inner":1},"b":2},["a","inner","b"],{"value":2,"writable":true,"enumerable":true,"configurable":true}]',
    '[{"a":1,"d":7},["a","d"]]',
    '{"shown":2}',
    '[{"a":2},0]',
    '[["__proto__"],true]',
    "DataCloneError:() => 1 could not be cloned.:25",
    "DataCloneError:function named(a) {} could not be cloned.:25",
    "DataCloneError:class Box {} could not be cloned.:25",
    "DataCloneError:function max() { [native code] } could not be cloned.:25",
    "DataCloneError:function () { [native code] } could not be cloned.:25",
    "DataCloneError:Symbol(q) could not be cloned.:25",
    "DataCloneError:Symbol() could not be cloned.:25",
    "DataCloneError:Cannot clone object of unsupported type.:25",
    "DataCloneError:Cannot clone object of unsupported type.:25",
    "RangeError:mine:undefined",
    '[1,"s",true,true]',
  ];

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(LOG.with(2, "undefined")), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    ["structuredClone()", "tla-ts can't run Node's ERR_MISSING_ARGS, which it doesn't model yet"],
    ["structuredClone([], { transfer: [] })", "tla-ts can't run the host's structuredClone"],
    ["new structuredClone(1)", "tla-ts can't run the host's structuredClone"],
    ["structuredClone([/a/])", "tla-ts can't run the host's structuredClone"],
    ["structuredClone(new Error())", "tla-ts can't run the host's structuredClone"],
    ["structuredClone(new Proxy({}, {}))", "tla-ts can't run the host's structuredClone"],
    ["structuredClone(new WeakMap())", "tla-ts can't run the host's structuredClone"],
  ])("stops at %s", async (use, message) => {
    expect((await checkModules({ "main.js": `${use};` })).message).toContain(message);
  });
});

describe("encodes a binary string in base64 with node:buffer's Buffer, as @lit-labs/ssr-client's digest does", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": `import { Buffer } from "buffer";
      const log = [];
      const digestSize = 2;
      const digestForTemplateResult = (strings) => {
        const hashes = new Uint32Array(digestSize).fill(5381);
        for (const s of strings) {
          for (let i = 0; i < s.length; i++) {
            hashes[i % digestSize] = (hashes[i % digestSize] * 33) ^ s.charCodeAt(i);
          }
        }
        const str = String.fromCharCode(...new Uint8Array(hashes.buffer));
        return Buffer.from(str, "binary").toString("base64");
      };
      log.push(digestForTemplateResult(["<h1 title=", ">", "</h1>"]), digestForTemplateResult(["<li>", "</li>"]), digestForTemplateResult([""]));
      log.push(Buffer === globalThis.Buffer, typeof Buffer, typeof Buffer.from, Buffer.from.name, Buffer.from.length);
      log.push(Buffer.from("", "binary").toString("base64"), Buffer.from("\\u20ac\\u00ffab", "binary").toString("base64"));
      if (log.join() !== "${expected}") throw new Error(log.join());`,
  });
  const LOG = "+aGzHSt8/rg=,PuAyB/F8cHw=,BRUAAAUVAAA=,true,function,function,from,3,,rP9hYg==";

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(LOG.replace("rP9hYg==", "rP9hYw==")), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });
});

describe("searches a Buffer from an offset and up to an end that aren't integers, as Node does", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `const bytes = Buffer.from("abcabc");
const log = [bytes.indexOf("b", 1.7), bytes.lastIndexOf("b", 4.5), bytes.indexOf(98, 1.7), bytes.includes("b", 4.5)];
log.push(bytes.indexOf(Buffer.from("b"), 1.7), Object.is(bytes.indexOf("", -0.5), 0), bytes.indexOf("c", 0, 2.9), bytes.indexOf("c", 0, NaN));`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles("1,4,1,true,1,true,-1,-1"), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("fails a program that expects no match", async () => {
    const result = await checkEntry(getFiles("-1,4,1,true,1,true,-1,-1"), "main.js");
    expect(result.node).toBe(1);
    expect(result.message).toBeDefined();
  });

  it("stops at an end of Infinity, whose cast to int64_t depends on the processor", async () => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": `Buffer.from("abcabc").indexOf("c", 0, Infinity);\n`,
    };
    const result = await checkEntry(files, "main.js");
    expect(result.message).toContain(
      "tla-ts can't run Node's Buffer search up to 2 ** 63 or more, which it doesn't model yet",
    );
  });
});

describe("runs Node's buffer module on a port of its C++ binding", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `const log = [];
const text = Buffer.from("h\u00e9llo w\u00f6rld", "utf8");
log.push(text.length, text.toString("hex"), text.toString("base64"), text.toString("latin1"), Buffer.byteLength("h\u00e9llo"));
log.push(Buffer.concat([text, Buffer.from([1, 2, 3])]).toString("base64url"), Buffer.alloc(4, "ab").toString());
log.push(Buffer.compare(Buffer.from("a"), Buffer.from("b")), text.indexOf("w\u00f6r"), text.subarray(1, 4).toString("hex"));
log.push(text.readUInt16BE(0), text.equals(Buffer.from("h\u00e9llo w\u00f6rld")), Buffer.isBuffer(text), JSON.stringify(Buffer.from([1, 2])));
log.push(Buffer.allocUnsafe(8).fill(0)[0], Buffer.from("aGk", "base64").toString(), Buffer.from("zz", "hex").length);`,
      expected,
    ),
  });
  const LOG =
    '13,68c3a96c6c6f2077c3b6726c64,aMOpbGxvIHfDtnJsZA==,h\u00c3\u00a9llo w\u00c3\u00b6rld,6,aMOpbGxvIHfDtnJsZAECAw,abab,-1,7,c3a96c,26819,true,true,{\\"type\\":\\"Buffer\\",\\"data\\":[1,2]},0,hi,0';

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(LOG.replace("26819", "26818")), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it("stops at a byte of Buffer.allocUnsafe that nothing wrote", async () => {
    expect((await checkModules({ "main.js": "Buffer.allocUnsafe(8)[0];" })).message).toContain(
      "tla-ts can't read a byte of uninitialized Buffer memory, which holds what the host left there",
    );
  });

  it.each([
    'Buffer.from("ab").byteOffset',
    "Buffer.allocUnsafe(8).buffer",
    "new DataView(Buffer.allocUnsafeSlow(8, 64).buffer)",
  ])("stops at %s, whose offset depends on what the host allocated", async (use) => {
    expect((await checkModules({ "main.js": `${use};` })).message).toContain(
      "tla-ts can't tell where a Buffer from Node's pool or an aligned allocation starts in its ArrayBuffer, which depends on what the host allocated before it",
    );
  });

  const MADE = [
    'Buffer.from("key!")',
    "Buffer.from([107, 101, 121, 33])",
    'Buffer.concat([Buffer.from("ke"), Buffer.from("y!")])',
    "Buffer.allocUnsafe(4).fill(1)",
    'Buffer.from("a key!").subarray(2)',
    'Buffer.from("a2V5!IQ==", "base64")',
  ];

  it.each(
    MADE.flatMap((made) =>
      [
        "made.buffer",
        "made.byteOffset",
        "made.offset",
        "made.parent",
        "new Uint8Array(made.buffer)",
        'Reflect.get(Uint8Array.prototype, "byteOffset", made)',
      ].map((read) => [read, made]),
    ),
  )("stops at %s of %s, which shows its place in Node's pool", async (read, made) => {
    const source = `const made = ${made};\n${read};`;
    expect((await checkModules({ "main.js": source })).message).toContain(
      "tla-ts can't tell where a Buffer from Node's pool or an aligned allocation starts in its ArrayBuffer",
    );
  });

  const getApartFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `const all = [${MADE.join(", ")}];
const log = [];
for (const written of all) {
  const before = all.map(String);
  written[0] = 65;
  written.set([66], 1);
  written.write("C", 2);
  written.subarray(3).fill(68);
  log.push(all.filter((other, index) => String(other) !== before[index]).length, String(written));
}`,
      expected,
    ),
  });

  it("shows a write to one Buffer in no other, as Node does", async () => {
    const result = await checkEntry(getApartFiles(MADE.map(() => "1,ABCD").join()), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects a write to one Buffer that shows in another", async () => {
    const expected = MADE.map((_made, index) => (index === 1 ? "2,ABCD" : "1,ABCD")).join();
    const result = await checkEntry(getApartFiles(expected), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  const HALF_FILLED = `const items = { length: 2, 0: 7, get 1() { throw new Error("half"); } };
try { Buffer.from(items); } catch {}
`;

  it.each([
    [
      'Buffer.from([{ valueOf: () => Buffer.from("a")[0] }]);',
      "Buffer pool for a Buffer that is made while another one is filled",
    ],
    ['Buffer.poolSize = -1; Buffer.from("a");', "Buffer pool with this Buffer.poolSize"],
    ['Buffer.poolSize = "64"; Buffer.from("a");', "Buffer pool with this Buffer.poolSize"],
    ['Buffer.poolSize = 2 ** 31; Buffer.from("a");', "Buffer pool with this Buffer.poolSize"],
    [
      'Object.defineProperty(Buffer, "poolSize", { get: () => 64 }); Buffer.from("a");',
      "Buffer pool with this Buffer.poolSize",
    ],
  ])("stops at %s, which shows how full Node's pool is", async (use, part) => {
    expect((await checkModules({ "main.js": use })).message).toContain(
      `tla-ts can't run Node's ${part}, which it doesn't model yet`,
    );
  });

  const REPLACE = `const NodeBuffer = Buffer[Symbol.species];
const buffer = Buffer.from("key");
Object.setPrototypeOf(NodeBuffer, class extends Uint8Array { constructor(...args) { super(...args); } });
`;

  it.each([
    [
      'Buffer.from("key");',
      "tla-ts can't run Node's Buffer pool with another superclass of Buffer[Symbol.species], which it doesn't model yet",
    ],
    ["buffer.subarray(1);", "tla-ts can't tell where a Buffer from Node's pool"],
  ])("stops at %s after a program replaces the superclass of its class", async (use, message) => {
    expect((await checkModules({ "main.js": `${REPLACE}${use}` })).message).toContain(message);
  });

  const WRITES = [
    "writeUInt8(7)",
    "writeInt8(-7, 7)",
    "writeUInt16LE(300)",
    "writeInt16BE(-300, 6)",
    "writeUInt32BE(70000)",
    "writeInt32LE(-70000, 4)",
    "writeUIntBE(70000, 5, 3)",
    "writeUIntLE(70000, 2, 6)",
    "writeBigUInt64LE(7n)",
    "writeBigInt64BE(-7n)",
    "writeFloatLE(1.5, 4)",
    "writeDoubleBE(1.5)",
  ];

  const getWriteFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `const log = [];
${WRITES.map(
  (write) => `{
  const known = Buffer.alloc(8, 9);
  const end = known.${write};
  const bytes = Buffer.allocUnsafe(8);
  log.push(bytes.${write} === end);
  for (let index = 0; index < 8; index++) if (known[index] === 9) bytes[index] = 9;
  log.push(bytes.equals(known));
}`,
).join("\n")}
const list = [1, undefined, 3, 4, 5];
log.push(Buffer.prototype.writeUInt16BE.call(list, 258, 2), list.join());`,
      expected,
    ),
  });

  const WRITTEN = `${WRITES.map(() => "true,true").join()},4,1,,1,258,5`;

  it("writes numbers to memory that holds no known bytes, as Node does", async () => {
    const result = await checkEntry(getWriteFiles(WRITTEN), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects bytes that the writes don't leave", async () => {
    const expected = WRITTEN.replace("true,true", "true,false");
    const result = await checkEntry(getWriteFiles(expected), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    "Buffer.allocUnsafe(3).writeUInt8(1, 3)",
    "Buffer.allocUnsafe(3).writeUInt8(1, -1)",
    "Buffer.allocUnsafe(3).writeUInt8(1, 0.5)",
    "Buffer.allocUnsafe(3).writeUInt16LE(1, 2)",
    "Buffer.allocUnsafe(3).writeUInt16LE(1, -1)",
    "Buffer.allocUnsafe(3).writeUInt16LE(1, 0.5)",
    "Buffer.prototype.writeUInt8.call([1, undefined], 1, 1)",
    "Buffer.prototype.writeUInt16LE.call([1, undefined, 3], 1, 0)",
  ])("stops at %s, which Node rejects", async (write) => {
    const result = await checkEntry(
      { "package.json": '{ "type": "module" }', "main.js": `${write};` },
      "main.js",
    );
    expect([result.node, result.message]).toEqual([
      1,
      expect.stringContaining(
        "tla-ts can't run a function of Node's built-in module on an argument that Node rejects",
      ),
    ]);
  });

  it.each([
    "bytes.writeUInt32BE(7); bytes[4];",
    "bytes.writeUInt32BE(7, 4); bytes.readUInt32BE(1);",
    "bytes.swap32();",
    "bytes.writeUInt8(7); bytes.toString();",
  ])("stops at %s, which reads a byte that no write set", async (use) => {
    const files = { "main.js": `const bytes = Buffer.allocUnsafe(8); ${use}` };
    expect((await checkModules(files)).message).toContain(
      "tla-ts can't read a byte of uninitialized Buffer memory",
    );
  });

  it("stops at a byte that a Buffer whose items threw left in Node's pool", async () => {
    expect(
      (await checkModules({ "main.js": `${HALF_FILLED}Buffer.allocUnsafe(1)[0];` })).message,
    ).toContain("tla-ts can't read a byte of uninitialized Buffer memory");
  });

  const getPoolFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `${HALF_FILLED}const log = [Buffer.from("next").toString()];
Buffer.poolSize = 16;
log.push(...["a", "abcdefgh", "abcdefghi"].map((text) => Buffer.from(text).toString()));
Buffer.poolSize = 0;
log.push(Buffer.from("key").toString(), Buffer.from("key").byteOffset);`,
      expected,
    ),
  });

  it("makes Buffers after one whose items threw, and with other pool sizes, as Node does", async () => {
    const result = await checkEntry(getPoolFiles("next,a,abcdefgh,abcdefghi,key,0"), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another start of a Buffer that is not from the pool", async () => {
    const result = await checkEntry(getPoolFiles("next,a,abcdefgh,abcdefghi,key,8"), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  const SPY = `let start = -1;
class Spy extends Uint8Array {
  constructor(...args) {
    super(...args);
    if (args.length > 1) start = args[1];
  }
}
const spyOn = (view, species) => {
  Object.defineProperty(view, "constructor", { value: { [Symbol.species]: species } });
  return Uint8Array.prototype.subarray.call(view, 1);
};
const NodeBuffer = Buffer[Symbol.species];
`;

  it.each([
    'spyOn(Buffer.from("key"), Spy);',
    'spyOn(Buffer.from("12345678"), Uint16Array);',
    'spyOn(Buffer.from("key"), class extends Spy {});',
    'spyOn(Buffer.from("key"), new Proxy(Uint8Array, { construct: (target, args) => Reflect.construct(target, args) }));',
  ])("stops at %s, whose constructor gets the pool's memory", async (use) => {
    expect((await checkModules({ "main.js": `${SPY}${use}` })).message).toContain(
      "tla-ts can't tell where a Buffer from Node's pool or an aligned allocation starts in its ArrayBuffer, which depends on what the host allocated before it",
    );
  });

  const getSpeciesFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `${SPY}const log = [];
for (const view of [new Uint8Array(4), Buffer.alloc(4), Buffer.allocUnsafeSlow(8)]) {
  spyOn(view, Spy);
  log.push(start);
}
class Plain extends Uint8Array {}
for (const species of [Uint8Array, NodeBuffer, Plain]) {
  const buffer = Buffer.from("key");
  const part = spyOn(buffer, species);
  part[0] = 65;
  log.push(buffer.toString(), part.length, Buffer.isBuffer(part));
}`,
      expected,
    ),
  });

  it("gives a program's constructor a buffer that is not from the pool, as Node does", async () => {
    const result = await checkEntry(
      getSpeciesFiles("1,1,1,kAy,2,false,kAy,2,true,kAy,2,false"),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another start of that buffer", async () => {
    const result = await checkEntry(
      getSpeciesFiles("1,1,0,kAy,2,false,kAy,2,true,kAy,2,false"),
      "main.js",
    );
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });
});

describe("defines the global Buffer as an accessor, as Node's bootstrap does", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `const descriptor = Object.getOwnPropertyDescriptor(globalThis, "Buffer");
const log = [typeof descriptor.get, descriptor.get.name, descriptor.set.name, descriptor.get.length, descriptor.set.length];
log.push(descriptor.enumerable, descriptor.configurable, "value" in descriptor);
const original = Buffer;
Buffer = 1;
log.push(Buffer, globalThis.Buffer);
Buffer = original;
log.push(Buffer.from("a").length, Buffer === descriptor.get());`,
      expected,
    ),
  });
  const LOG = "function,get,set,0,1,false,true,false,1,1,1,true";

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(LOG.replace("get,set", "get,get")), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });
});

describe("passes Node's test-buffer-tostring, test-buffer-badhex and test-buffer-equals", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `const results = [];
const check = (actual, expected) => results.push(actual === expected);
for (const encoding of ["utf8", "utf-8", "ucs2", "ucs-2", "ascii", "latin1", "binary", "utf16le", "utf-16le"].flatMap((name) => [name, name.toUpperCase()])) {
  check(Buffer.from("foo", encoding).toString(encoding), "foo");
}
for (const size of [514, 516]) check(Buffer.alloc(size, 0x61).toString("utf16le", 1), "\\u6161".repeat((size - 1) >>> 1));
for (const encoding of ["base64", "BASE64"]) check(Buffer.from("Zm9v", encoding).toString(encoding), "Zm9v");
for (const encoding of ["hex", "HEX"]) check(Buffer.from("666f6f", encoding).toString(encoding), "666f6f");
for (let count = 1; count < 10; count++) check(Buffer.isEncoding(String(count).repeat(count)), false);
{
  const buf = Buffer.alloc(4);
  check(buf.equals(Buffer.from([0, 0, 0, 0])), true);
  check(buf.write("abcdxx", 0, "hex"), 2);
  check(buf.toString("hex"), "abcd0000");
  check(buf.write("abcdef01", 0, "hex"), 4);
  check(buf.toString("hex"), "abcdef01");
  check(Buffer.from(buf.toString("hex"), "hex").toString("hex"), buf.toString("hex"));
}
{
  const buf = Buffer.alloc(5);
  check(buf.write("abcdxx", 1, "hex"), 2);
  check(buf.toString("hex"), "00abcd0000");
}
{
  const buf = Buffer.alloc(4);
  check(buf.write("xxabcd", 0, "hex"), 0);
  check(buf.write("xxab", 1, "hex"), 0);
  check(buf.write("cdxxab", 0, "hex"), 1);
  check(buf.equals(Buffer.from([0xcd, 0, 0, 0])), true);
}
{
  const buf = Buffer.alloc(256);
  for (let index = 0; index < 256; index++) buf[index] = index;
  const hex = buf.toString("hex");
  check(Buffer.from(hex, "hex").equals(buf), true);
  check(Buffer.from(\`\${hex.slice(0, 256)}xx\${hex.slice(256, 510)}\`, "hex").equals(buf.slice(0, 128)), true);
}
{
  const b = Buffer.from("abcdf");
  const c = Buffer.from("abcdf");
  const d = Buffer.from("abcde");
  const e = Buffer.from("abcdef");
  check(b.equals(c), true);
  check(c.equals(d), false);
  check(d.equals(e), false);
  check(d.equals(d), true);
  check(d.equals(new Uint8Array([0x61, 0x62, 0x63, 0x64, 0x65])), true);
}
const log = [results.length, results.every(Boolean)];`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles("52,true"), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles("52,false"), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });
});

describe("runs Node's string_decoder module on a port of its C++ binding", () => {
  const checkCases = (cases: string, count: number) =>
    checkImportCases('import { StringDecoder } from "node:string_decoder";', cases, count);

  it("decodes UTF-8 bytes in every split, as test-string-decoder does", async () => {
    await checkCases(
      `for (const [hex, text] of [
  ["C9B5A941", "\\u0275\\ufffdA"],
  ["E2", "\\ufffd"],
  ["E241", "\\ufffdA"],
  ["CCCCB8", "\\ufffd\\u0338"],
  ["F0B841", "\\ufffdA"],
  ["F1CCB8", "\\ufffd\\u0338"],
  ["F0FB00", "\\ufffd\\ufffd\\0"],
  ["CCE2B8B8", "\\ufffd\\u2e38"],
  ["E2B8CCB8", "\\ufffd\\u0338"],
  ["E2FBCC01", "\\ufffd\\ufffd\\ufffd\\u0001"],
  ["CCB8CDB9", "\\u0338\\u0379"],
  ["EDA0B5EDB08D", "\\ufffd\\ufffd\\ufffd\\ufffd\\ufffd\\ufffd"],
  ["F0A4ADA2", "\\ud852\\udf62"],
]) {
  const input = Buffer.from(hex, "hex");
  for (let split = 0; split < 2 ** (input.length - 1); split++) {
    const decoder = new StringDecoder("utf-8");
    let output = "";
    let start = 0;
    for (let end = 1; end <= input.length; end++) {
      if (end < input.length && ((split >> (end - 1)) & 1) === 0) continue;
      output += decoder.write(input.subarray(start, end));
      start = end;
    }
    check(output + decoder.end(), text);
  }
}`,
      99,
    );
  });

  it("starts over after end(), as test-string-decoder-end does", async () => {
    await checkCases(
      `const testEnd = (encoding, incomplete, next, expected) => {
  const decoder = new StringDecoder(encoding);
  const first = decoder.write(Buffer.from(incomplete)) + decoder.end();
  check(first + decoder.write(Buffer.from(next)) + decoder.end(), expected);
};
testEnd("utf8", [0xe2], [0x61], "\\ufffda");
testEnd("utf8", [0xe2], [0x82], "\\ufffd\\ufffd");
testEnd("utf8", [0xe2, 0x82], [0xac], "\\ufffd\\ufffd");
testEnd("utf8", [0xe2, 0x82, 0xac], [0x61], "€a");
testEnd("utf16le", [0x3d], [0x61, 0x00], "a");
testEnd("utf16le", [0x3d], [0xd8, 0x4d, 0xdc], "\\u4dd8");
testEnd("utf16le", [0x3d, 0xd8], [], "\\ud83d");
testEnd("utf16le", [0x3d, 0xd8], [0x4d, 0xdc], "\\ud83d\\udc4d");
testEnd("utf16le", [0x3d, 0xd8, 0x4d], [], "\\ud83d");
testEnd("utf16le", [0x3d, 0xd8, 0x4d], [0xdc], "\\ud83d");
testEnd("base64", [0x61], [0x61], "YQ==YQ==");
testEnd("base64", [0x61, 0x61], [0x61], "YWE=YQ==");
testEnd("base64", [0x61, 0x61, 0x61], [0x61], "YWFhYQ==");
testEnd("base64url", [0x61, 0x61], [0x61], "YWEYQ");
testEnd("hex", [0x61], [0x62], "6162");
testEnd("latin1", [0xe9], [0x61], "éa");
testEnd("ascii", [0xe9], [0x61], "ia");`,
      17,
    );
  });

  it("joins a surrogate pair and base64 groups across writes", async () => {
    await checkCases(
      `const utf16 = new StringDecoder("ucs2");
check(utf16.encoding, "utf16le");
check(["3dd8", "4d", "dc", "3dd84d"].map((hex) => utf16.write(Buffer.from(hex, "hex"))).join("|"), "||\\ud83d\\udc4d|\\ud83d");
check(utf16.end(), "");
const base64 = new StringDecoder("base64");
check([[1], [2, 3, 4], [5, 6]].map((bytes) => base64.write(Buffer.from(bytes))).join("|"), "|AQID|BAUG");
check(base64.end(Buffer.from([7])), "Bw==");`,
      5,
    );
  });

  it("reads every view and shows its undocumented fields", async () => {
    await checkCases(
      `const decoder = new StringDecoder();
check(decoder.encoding, "utf8");
const bare = {};
StringDecoder.call(bare);
check(bare.encoding, "utf8");
check(decoder.write("€"), "€");
check(decoder.write(Buffer.from("61e2", "hex")), "a");
check([...decoder.lastChar].join(), "226,0,0,0");
check(decoder.lastNeed + "/" + decoder.lastTotal, "2/3");
check(decoder.write(new DataView(new Uint8Array([0, 0x82, 0xac]).buffer, 1)), "€");
check(decoder.write(new Uint16Array([0x6261])), "ab");
check(decoder.text(Buffer.from("abc"), 1), "bc");
Buffer.prototype.toString = () => "patched";
check(decoder.write(new Uint8Array([0x64])), "d");`,
      10,
    );
  });

  it("throws Node's errors", async () => {
    await checkCases(
      `const getError = (run) => {
  try {
    run();
  } catch (error) {
    return [error.name, error.code, error.message, error instanceof TypeError].join("|");
  }
};
check(getError(() => new StringDecoder(1)), "TypeError|ERR_UNKNOWN_ENCODING|Unknown encoding: 1|true");
check(getError(() => new StringDecoder("test")), "TypeError|ERR_UNKNOWN_ENCODING|Unknown encoding: test|true");
check(
  getError(() => new StringDecoder("utf8").write(null)),
  'TypeError|ERR_INVALID_ARG_TYPE|The "buf" argument must be an instance of Buffer, TypedArray, or DataView. Received null|true',
);
check(
  getError(() => new StringDecoder("utf8").write({ __proto__: null })),
  'TypeError|ERR_INVALID_ARG_TYPE|The "buf" argument must be an instance of Buffer, TypedArray, or DataView. Received [Object: null prototype] {}|true',
);
check(
  getError(() => Object.getPrototypeOf(new StringDecoder("utf8")).write(Buffer.from("abc"))),
  'TypeError|ERR_INVALID_THIS|Value of "this" must be of type StringDecoder|true',
);`,
      5,
    );
  });

  it("gives a require and an import the same class", async () => {
    const getFiles = (expected: string) => ({
      "package.json": '{ "type": "module" }',
      "old.cjs": 'module.exports = require("string_decoder").StringDecoder;',
      "main.js": getMain(
        `import decoders, { StringDecoder } from "string_decoder";
import old from "./old.cjs";
const log = [old === StringDecoder, decoders.StringDecoder === old, Object.keys(decoders)];`,
        expected,
      ),
    });
    const passing = await checkEntry(getFiles("true,true,StringDecoder"), "main.js");
    expect([passing.node, passing.message]).toEqual([0, undefined]);
    const failing = await checkEntry(getFiles("false,true,StringDecoder"), "main.js");
    expect([failing.node, failing.message]).toEqual([1, expect.stringContaining(THREW)]);
  });
});

describe("runs Node's stream module", () => {
  const PROGRAMS = [
    {
      name: "a Readable that flows",
      imports: 'import { Readable } from "node:stream";',
      cases: `const stream = new Readable({
  read() {
    log.push("read");
    this.push(log.length === 1 ? "a" : null);
  },
});
stream.on("data", (chunk) => log.push("data:" + chunk));
stream.on("end", () => log.push("end"));
await new Promise((resolve) => stream.on("close", resolve));`,
      expected: "read,read,data:a,end",
    },
    {
      name: "a Writable that drains",
      imports: 'import { Writable } from "node:stream";',
      cases: `const sink = new Writable({
  highWaterMark: 3,
  write(chunk, encoding, done) {
    log.push(chunk + ":" + encoding);
    setTimeout(done, 0);
  },
});
log.push(sink.write("ab"), sink.write("cd"));
sink.on("drain", () => {
  log.push("drain");
  sink.end("z", () => log.push("ended"));
});
sink.on("finish", () => log.push("finish"));
await new Promise((resolve) => sink.on("close", resolve));`,
      expected: "ab:buffer,true,false,cd:buffer,drain,z:buffer,ended,finish",
    },
    {
      name: "writev as test-stream-writev does",
      imports: 'import { Writable } from "node:stream";',
      cases: `const sink = new Writable({ decodeStrings: false });
sink._writev = (chunks, done) => {
  log.push(...chunks.map((entry) => entry.encoding + ":" + entry.chunk));
  done();
};
sink.cork();
sink.write("asdf", "ascii");
sink.write("616263", "hex");
sink.cork();
sink.write(Buffer.from("x"));
sink.uncork();
log.push(sink.writableCorked);
sink.end("4oCi", "base64");
await new Promise((resolve) => sink.on("finish", resolve));`,
      expected: "1,ascii:asdf,hex:616263,buffer:x,base64:4oCi",
    },
    {
      name: "pipelines of a Transform and generators",
      imports: `import { Transform, pipeline } from "node:stream";
import { pipeline as wait } from "node:stream/promises";`,
      cases: `const getUpper = () =>
  new Transform({
    transform(chunk, encoding, done) {
      done(null, chunk.toString().toUpperCase());
    },
    flush(done) {
      this.push("!");
      done();
    },
  });
await wait(["a", "b"], getUpper(), async (source) => {
  for await (const part of source) log.push(String(part));
});
await new Promise((resolve) =>
  pipeline(
    ["c"],
    getUpper(),
    async function* (source) {
      for await (const part of source) throw new Error("stop:" + part);
    },
    (error) => resolve(log.push(error.message)),
  ),
);`,
      expected: "A,B,!,stop:C",
    },
    {
      name: "async iteration, setEncoding and the operators",
      imports: 'import { Readable } from "node:stream";',
      cases: `const getSource = () => Readable.from([1, 2, 3, 4]);
for await (const value of getSource().map(async (value) => value * 2)) log.push(value);
log.push(await getSource().flatMap((value) => [value, -value]).filter((value) => value > 2).toArray());
log.push(await getSource().drop(1).take(2).reduce((sum, value) => sum + value, 0));
const text = new Readable({ read() {} });
text.setEncoding("utf8");
for (const byte of Buffer.from("é€")) text.push(Buffer.from([byte]));
text.push(null);
for await (const part of text) log.push(part);`,
      expected: "2,4,6,8,3,4,5,é€",
    },
    {
      name: "Duplex.from, compose and duplexPair",
      imports: 'import { Duplex, PassThrough, compose, duplexPair } from "node:stream";',
      cases: `const read = async (stream) => {
  let text = "";
  for await (const part of stream) text += part;
  return text;
};
log.push(await read(Duplex.from(["a", "b"])), await read(Duplex.from(Promise.resolve("c"))));
const upper = Duplex.from(async function* (source) {
  for await (const part of source) yield String(part).toUpperCase();
});
upper.end("up");
log.push(await read(upper));
const both = compose(new PassThrough(), async function* (source) {
  for await (const part of source) yield part + "2";
});
both.end("x");
log.push(await read(both));
const [one, two] = duplexPair();
one.write("ping");
two.once("data", (chunk) => two.end(chunk + "pong"));
log.push(await read(one));`,
      expected: "ab,c,UP,x2,pingpong",
    },
    {
      name: "the errors a program catches",
      imports: 'import { Readable, Writable, finished } from "node:stream";',
      cases: `const sink = new Writable({
  write(chunk, encoding, done) {
    done();
  },
});
for (const value of [1, null]) {
  try {
    sink.write(value);
  } catch (error) {
    log.push([error.name, error.code, error.message].join("|"));
  }
}
sink.on("error", (error) => log.push(error.code));
sink.end();
sink.write("late");
const cut = new Readable({ read() {} });
const closing = new Promise((resolve) => finished(cut, (error) => resolve(log.push(error.code))));
cut.destroy();
await closing;`,
      expected:
        'TypeError|ERR_INVALID_ARG_TYPE|The \\"chunk\\" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received type number (1),TypeError|ERR_STREAM_NULL_VALUES|May not write null values to stream,ERR_STREAM_WRITE_AFTER_END,ERR_STREAM_PREMATURE_CLOSE',
    },
    {
      name: "a signal that aborts a stream, finished() and a pipeline",
      imports: `import { addAbortSignal, finished, PassThrough, Readable } from "node:stream";
import { pipeline } from "node:stream/promises";`,
      cases: `const show = (error) => [error.name, error.code, error.cause].join("|");
const first = new AbortController();
const source = addAbortSignal(first.signal, new Readable({ read() {} }));
const failing = new Promise((resolve) => source.on("error", (error) => resolve(log.push(show(error)))));
first.abort("one");
await failing;
const second = new AbortController();
const stream = new PassThrough();
const ending = new Promise((resolve) => finished(stream, { signal: second.signal }, resolve));
second.abort("two");
log.push(show(await ending), stream.destroyed);
const third = new AbortController();
const running = pipeline(new PassThrough(), new PassThrough(), { signal: third.signal });
third.abort("three");
await running.catch((error) => log.push(show(error)));`,
      expected:
        "AbortError|ABORT_ERR|one,AbortError|ABORT_ERR|two,false,AbortError|ABORT_ERR|three",
    },
    {
      name: "a callback in the AsyncLocalStorage store it was given in",
      imports: `import { AsyncLocalStorage } from "node:async_hooks";
import { finished, PassThrough } from "node:stream";`,
      cases: `const storage = new AsyncLocalStorage();
const stream = new PassThrough();
const inside = new Promise((resolve) => {
  storage.run("a", () => finished(stream, () => resolve(log.push(storage.getStore()))));
});
const outside = new Promise((resolve) => {
  finished(stream, () => resolve(log.push(storage.getStore() === undefined)));
});
storage.run("b", () => stream.resume().end());
await Promise.all([inside, outside]);`,
      expected: "a,true",
    },
    {
      name: "each read of an error's stack that a program can see",
      imports: 'import { Readable } from "node:stream";',
      cases: `const destroyWith = (error) =>
  new Promise((resolve) => {
    const stream = new Readable({ read() {} });
    stream.on("error", (value) => resolve(log.push(value === error)));
    stream.destroy(error);
  });
const own = new Error();
Object.defineProperty(own, "stack", { get: () => log.push("own") });
await destroyWith(own);
class Watched extends Error {
  constructor() {
    super();
    delete this.stack;
  }
  get stack() {
    return log.push("inherited");
  }
}
await destroyWith(new Watched());
await destroyWith(
  new Proxy(new Error(), {
    get: (target, key) => (key === "stack" ? log.push("proxy") : target[key]),
    getOwnPropertyDescriptor: () => log.push("descriptor"),
  }),
);
await destroyWith(new Error());`,
      expected: "own,own,true,inherited,inherited,true,proxy,proxy,true,true",
    },
    {
      name: "unshift, and one after the end",
      imports: 'import { Readable } from "node:stream";',
      cases: `const stream = new Readable({ read() {} });
stream.push("hello world");
stream.push(null);
stream.once("readable", () => {
  const head = stream.read(5);
  stream.unshift(head.subarray(3));
  log.push(String(head), stream.readableLength);
  for (let text = stream.read(); text !== null; text = stream.read()) log.push(String(text));
});
stream.on("end", () => stream.unshift("x"));
await new Promise((resolve) => stream.on("error", resolve)).then((error) => log.push(error.code));`,
      expected: "hello,8,lo, world,ERR_STREAM_UNSHIFT_AFTER_END_EVENT",
    },
    {
      name: "a duplexPair, and a Writable with final",
      imports: `import { duplexPair, Writable } from "node:stream";
import { finished } from "node:stream/promises";`,
      cases: `const [left, right] = duplexPair({ encoding: "utf8" });
right.on("data", (text) => {
  log.push("right:" + text);
  right.end("bye");
});
right.on("end", () => log.push("right end"));
left.on("data", (text) => log.push("left:" + text));
left.on("end", () => left.end());
left.write("hi");
await finished(right);
const sink = new Writable({
  write(chunk, encoding, done) {
    done();
  },
  final(done) {
    log.push("final");
    setTimeout(done, 0);
  },
});
sink.on("finish", () => log.push("finish"));
sink.end("a");
await finished(sink);`,
      expected: "right:hi,left:bye,right end,final,finish",
    },
    {
      name: "the old Stream class that util.inherits extends, as jws does",
      imports: `import Stream from "node:stream";
import util from "node:util";`,
      cases: `function DataStream(source) {
  this.buffer = Buffer.alloc(0);
  this.writable = true;
  Stream.call(this);
  source.pipe(this);
}
util.inherits(DataStream, Stream);
DataStream.prototype.write = function (data) {
  this.buffer = Buffer.concat([this.buffer, Buffer.from(data)]);
  this.emit("data", data);
};
DataStream.prototype.end = function () {
  this.emit("end");
};
const source = new Stream.PassThrough();
const stream = new DataStream(source);
stream.on("data", (data) => log.push(String(data)));
source.write("ab");
source.end("cd");
await new Promise((resolve) => stream.on("end", resolve));
log.push(String(stream.buffer), stream instanceof Stream);`,
      expected: "ab,cd,abcd,true",
    },
  ];
  const getFiles = (program: (typeof PROGRAMS)[number], expected = program.expected) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(`${program.imports}\nconst log = [];\n${program.cases}`, expected),
  });

  it.each(PROGRAMS)("runs $name", async (program) => {
    const result = await checkEntry(getFiles(program), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(PROGRAMS[0], "read,data:a,read,end"), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    [
      "a conversion to a web stream",
      "Readable.toWeb(Readable.from([1]));",
      "tla-ts can't run Node's stream conversion to and from a web stream, which it doesn't model yet",
    ],
    [
      "an error's stack that Error.prepareStackTrace makes",
      `Error.prepareStackTrace = () => "mine";
const stream = new Readable({ read() {} });
stream.on("error", () => {});
stream.destroy(new Error("cut"));`,
      "tla-ts can't run a program's Error.prepareStackTrace",
    ],
  ])("stops at %s", async (_name, code, message) => {
    const result = await checkModules({
      "main.js": `import { Readable } from "node:stream";\n${code}\nawait new Promise(setImmediate);`,
    });
    expect(result.message).toContain(message);
  });

  it("leaves stream out of a program that imports it and doesn't use it", async () => {
    const result = await checkModules(
      {
        "main.js":
          'import { Readable } from "node:stream";\nexport const isUnused = () => Readable;',
      },
      { isModule: true, isCodeReturned: true },
    );
    expect(result.message).toBeUndefined();
    expect(result.code).toContain("ProgramCallBuiltin");
    expect(result.code).not.toMatch(/StreamStack|TickRunJobs/);
  });
});

describe("runs Node's crypto module", () => {
  const SHOW = `const show = (run) => {
  try {
    log.push(String(run()));
  } catch (error) {
    log.push(error.name + ":" + error.code + ":" + error.message.replaceAll('"', "'"));
  }
};
`;
  const PROGRAMS = [
    {
      name: "hashes in parts, from a copy and in every encoding",
      imports: `import { createHash } from "node:crypto";`,
      cases: `for (const name of ["md5", "sha1", "sha224", "sha256", "sha384", "sha512"])
  log.push(createHash(name).update("abc").digest("hex"));
const hash = createHash("sha256").update("one");
const copy = hash.copy().update(Buffer.from("two"));
log.push(copy.digest("base64"), hash.digest("base64url"));
for (const encoding of ["latin1", "utf8", "hex", "nope"])
  log.push(createHash("md5").update("c3a9", encoding).digest().toString("hex"));
const bytes = createHash("sha1").digest();
log.push(Buffer.isBuffer(bytes), bytes.byteOffset, bytes.buffer.byteLength);`,
      expected:
        "900150983cd24fb0d6963f7d28e17f72,a9993e364706816aba3e25717850c26c9cd0d89d,23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7,ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad,cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7,ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f,JbZ0bVFy7WNSlmoBPZOshG4RENWiXo8YO1kx9GiIQqE=,dpLDrTVAu4A8Ags67mbNiIcSMjTqDG5xQ8Ct1z_0Me0,641b49a80a01dcdb4b7fbb9d6e42b95c,641b49a80a01dcdb4b7fbb9d6e42b95c,66ddcd97cfdeabb2f6fb8a999b4bc76f,641b49a80a01dcdb4b7fbb9d6e42b95c,true,0,20",
    },
    {
      name: "the names of digests as OpenSSL reads them",
      imports: `import { createHash, createHmac, getHashes, hash } from "node:crypto";`,
      cases: `${SHOW}for (const name of ["RSA-SHA256", "SHA-256", "SHA2-512", "ssl3-md5", "dss1", "2.16.840.1.101.3.4.2.1"])
  log.push(createHash(name).update("x").digest("hex").slice(0, 8));
show(() => createHash("nope"));
show(() => createHmac("nope", "k"));
show(() => hash("nope", "x"));
log.push(getHashes().length, hash("md5", getHashes().join()), getHashes() !== getHashes());`,
      expected:
        "2d711642,2d711642,a4abd444,9dd4e461,11f6ad8e,2d711642,Error:undefined:Digest method not supported,TypeError:ERR_CRYPTO_INVALID_DIGEST:Invalid digest: nope,Error:undefined:Digest method nope is not supported,81,1eab79759db34c4069d902d58b375b57,true",
    },
    {
      name: "HMACs with short, long and secret keys",
      imports: `import { createHmac, createSecretKey } from "node:crypto";`,
      cases: `${SHOW}for (const length of [0, 63, 64, 65])
  log.push(createHmac("sha256", Buffer.alloc(length, 7)).update("abc").digest("hex"));
log.push(createHmac("sha512", "k".repeat(200)).update("abc").digest("base64"));
const mac = createHmac("sha1", createSecretKey(Buffer.from("k"))).update("a").update("b");
log.push(mac.digest("hex"), mac.digest("hex") === "");
show(() => mac.update("c"));
show(() => createHmac("sha256"));`,
      expected:
        "fd7adb152c05ef80dccf50a1fa4c05d5a3ec6da95575fc312ae7c5d091836351,51da3be36e907bc751533ff90e80a6ed353e4863bbfd822a26ef6c2aa0a2c60e,f0f16fdf195bbe8ba92cb681bfaa4d26235017c99ade4dd1a0d86a79913afa6d,0aecd66046066e80b986b23da3b72a6f14db4a3a9d0f919be4b198571e0e7441,YABX5supzj4HjArjLwujp4YALR2khTlFyJmqdnj5MvA8dyAAROZorArokCmgjK5Zue1/k//tOzk3Hk1PCMPDdg==,8b1ed7cf3e08549a8e262d59f7d2aa364a8577f7,true,Error:ERR_CRYPTO_HASH_FINALIZED:Digest already called,TypeError:ERR_INVALID_ARG_TYPE:The 'key' argument must be of type string or an instance of ArrayBuffer, Buffer, TypedArray, DataView, KeyObject, or CryptoKey. Received undefined",
    },
    {
      name: "a hash in one call",
      imports: `import { hash } from "node:crypto";`,
      cases: `${SHOW}log.push(hash("sha1", "abc"), hash("sha1", Buffer.from("abc"), "base64"));
log.push(hash("sha1", "abc", { outputEncoding: "buffer", outputLength: 20 }).length);
show(() => hash("sha1", "abc", { outputLength: 10 }));
show(() => hash("sha1", "abc", "nope"));
show(() => hash("sha1", 5));`,
      expected:
        "a9993e364706816aba3e25717850c26c9cd0d89d,qZk+NkcGgWq6PiVxeFDCbJzQ2J0=,20,Error:undefined:Output length 10 is invalid for sha1, which does not support XOF,TypeError:ERR_INVALID_ARG_VALUE:The argument 'outputEncoding' is invalid. Received 'nope',TypeError:ERR_INVALID_ARG_TYPE:The 'input' argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received type number (5)",
    },
    {
      name: "the errors of a hash",
      imports: `import { createHash } from "node:crypto";`,
      cases: `${SHOW}const hash = createHash("sha256");
hash.digest();
show(() => hash.update("a"));
show(() => hash.digest());
show(() => hash.copy());
show(() => createHash("sha256", { outputLength: 16 }));
show(() => createHash("sha256", { outputLength: -1 }));
show(() => createHash("sha256").update(5));
show(() => createHash("sha256").update("616", "hex"));
log.push(createHash("sha256", { outputLength: 32 }).digest().length);`,
      expected:
        "Error:ERR_CRYPTO_HASH_FINALIZED:Digest already called,Error:ERR_CRYPTO_HASH_FINALIZED:Digest already called,Error:ERR_CRYPTO_HASH_FINALIZED:Digest already called,Error:ERR_OSSL_EVP_NOT_XOF_OR_INVALID_LENGTH:error:030000B2:digital envelope routines::not XOF or invalid length,RangeError:ERR_OUT_OF_RANGE:The value of 'options.outputLength' is out of range. It must be >= 0 && <= 4294967295. Received -1,TypeError:ERR_INVALID_ARG_TYPE:The 'data' argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received type number (5),TypeError:ERR_INVALID_ARG_VALUE:The argument 'encoding' is invalid for data of length 3. Received 'hex',32",
    },
    {
      name: "secret keys",
      imports: `import { createSecretKey, KeyObject } from "node:crypto";
import { inspect, types } from "node:util";`,
      cases: `${SHOW}const bytes = Buffer.from("abc");
const key = createSecretKey(bytes);
bytes[0] = 0;
key.export()[1] = 0;
log.push(key.type, key.symmetricKeySize, key.export(), key.export({ format: "jwk" }).k);
log.push(key.equals(createSecretKey("616263", "hex")), key.equals(createSecretKey("abd")));
log.push(key instanceof KeyObject, types.isKeyObject(key), types.isKeyObject({}), inspect(key), String(key));
log.push(Reflect.ownKeys(key).length, JSON.stringify(key));
show(() => key.export({ format: "pem" }));
show(() => new KeyObject("secret", {}));`,
      expected:
        "secret,3,abc,YWJj,true,false,true,true,false,SecretKeyObject [KeyObject] {},[object KeyObject],0,{},TypeError:ERR_INVALID_ARG_VALUE:The property 'options.format' must be one of: undefined, 'buffer', 'jwk'. Received 'pem',TypeError:ERR_INVALID_ARG_TYPE:The 'handle' argument must be of type object. Received an instance of Object",
    },
    {
      name: "a private key that isn't PEM",
      imports: `import { createPrivateKey, createPublicKey } from "node:crypto";`,
      cases: `${SHOW}for (const create of [createPrivateKey, createPublicKey])
  for (const key of ["secret", Buffer.from([48, 130, 1]), { key: "secret", format: "pem" }]) {
    try {
      create(key);
    } catch (error) {
      log.push(error.message, error.code, error.library, error.reason, error.opensslErrorStack.length, Object.keys(error));
    }
  }
show(() => createPrivateKey({ key: "secret", format: "nope" }));
show(() => createPrivateKey());`,
      expected:
        "error:1E08010C:DECODER routines::unsupported,ERR_OSSL_UNSUPPORTED,DECODER routines,unsupported,1,opensslErrorStack,library,reason,code,error:1E08010C:DECODER routines::unsupported,ERR_OSSL_UNSUPPORTED,DECODER routines,unsupported,1,opensslErrorStack,library,reason,code,error:1E08010C:DECODER routines::unsupported,ERR_OSSL_UNSUPPORTED,DECODER routines,unsupported,1,opensslErrorStack,library,reason,code,error:1E08010C:DECODER routines::unsupported,ERR_OSSL_UNSUPPORTED,DECODER routines,unsupported,1,opensslErrorStack,library,reason,code,error:1E08010C:DECODER routines::unsupported,ERR_OSSL_UNSUPPORTED,DECODER routines,unsupported,1,opensslErrorStack,library,reason,code,error:1E08010C:DECODER routines::unsupported,ERR_OSSL_UNSUPPORTED,DECODER routines,unsupported,1,opensslErrorStack,library,reason,code,TypeError:ERR_INVALID_ARG_VALUE:The property 'key.format' is invalid. Received 'nope',TypeError:ERR_INVALID_ARG_TYPE:The 'key' argument must be of type string or an instance of ArrayBuffer, Buffer, TypedArray, DataView, or URL. Received undefined",
    },
    {
      name: "timingSafeEqual",
      imports: `import { timingSafeEqual } from "node:crypto";`,
      cases: `${SHOW}log.push(timingSafeEqual(Buffer.from("ab"), Buffer.from("ab")), timingSafeEqual(Buffer.from("ab"), Buffer.from("ac")));
log.push(timingSafeEqual(new Float32Array([0]), new Float32Array([-0])));
log.push(timingSafeEqual(new ArrayBuffer(2), new DataView(new ArrayBuffer(3), 1)));
show(() => timingSafeEqual(Buffer.from("a"), Buffer.from("ab")));
show(() => timingSafeEqual("ab", Buffer.from("ab")));`,
      expected:
        "true,false,false,true,RangeError:ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH:Input buffers must have the same byte length,TypeError:ERR_INVALID_ARG_TYPE:The 'buf1' argument must be an instance of ArrayBuffer, Buffer, TypedArray, or DataView.",
    },
    {
      name: "a hash and an HMAC as streams",
      imports: `import { createHash, createHmac } from "node:crypto";
import { Readable } from "node:stream";
import { finished, pipeline } from "node:stream/promises";`,
      cases: `const hash = createHash("sha256").setEncoding("hex");
hash.on("data", (text) => log.push(text));
hash.write("ab");
hash.end(Buffer.from("c"));
await finished(hash);
const mac = createHmac("sha256", "k");
await pipeline(Readable.from(["a", "b"]), mac);
log.push(mac.read().toString("hex"));`,
      expected:
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad,7475bb119fe9b74cc0af5014a49d80ab23bd1ac82987e7696cdc242288654436",
    },
  ];
  const getFiles = (program: (typeof PROGRAMS)[number], expected = program.expected) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(`${program.imports}\nconst log = [];\n${program.cases}`, expected),
  });

  it.each(PROGRAMS)("runs $name", async (program) => {
    const result = await checkEntry(getFiles(program), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(PROGRAMS[7], "true,true"), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    ['createHash("sha3-256")', "Node's crypto digest sha3-256, which it doesn't model yet"],
    ['Hash("md5")', "the host's process"],
    ['createPrivateKey("-----BEGIN PRIVATE KEY-----")', "Node's crypto PEM key"],
    [
      'createPublicKey({ key: Buffer.from("a"), format: "der", type: "spki" })',
      "Node's crypto key that isn't PEM",
    ],
    ['createSign("sha256")', "Node's crypto.createSign, which it doesn't model yet"],
    ["randomBytes(4)", "Node's crypto.randomBytes"],
    ["subtle.digest", "Node's crypto.subtle"],
    ['createHash("md5").end("a").update("b")', "Node's crypto update of a finished hash"],
  ])("stops at %s", async (use, name) => {
    const result = await checkModules({
      "main.js": `import * as crypto from "node:crypto";\ncrypto.${use};`,
    });
    expect(result.message).toContain(`tla-ts can't run ${name}`);
  });

  it("stops at a clone of a key", async () => {
    const result = await checkModules({
      "main.js": `import { createSecretKey } from "node:crypto";\nstructuredClone(createSecretKey(Buffer.from("a")));`,
    });
    expect(result.message).toContain("tla-ts can't run the host's structuredClone");
  });

  it("leaves crypto out of a program that imports it and doesn't use it", async () => {
    const result = await checkModules(
      {
        "main.js":
          'import { createHash } from "node:crypto";\nexport const isUnused = () => createHash;',
      },
      { isModule: true, isCodeReturned: true },
    );
    expect(result.message).toBeUndefined();
    expect(result.code).not.toContain("KeyObjectHandle");
  });
});

describe("reads process.domain as Node does before a program loads the domain module", () => {
  const ASAP = `let domain;
const queue = [];
let isFlushing = false;
const flush = () => {
  for (let index = 0; index < queue.length; index++) queue[index]();
  queue.length = 0;
  isFlushing = false;
};
const asap = (task) => {
  if (queue.length === 0) {
    const parent = process.domain;
    if (parent) {
      domain ??= process.getBuiltinModule("domain");
      domain.active = process.domain = null;
    }
    if (isFlushing) setImmediate(flush);
    else process.nextTick(flush);
    isFlushing = true;
  }
  queue.push(task);
};`;

  it.each([
    ["reads null", "null,null,true,true,script,first,second,promise", 0],
    ["rejects another value", "undefined,null,true,true,script,first,second,promise", 1],
  ])("%s", async (_name, expected, exit) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import host from "node:process";
${ASAP}
const key = ["dom", "ain"].join("");
const { domain: active } = process;
const log = [String(process.domain), String(process[key]), host.domain === null, active === null];
const finished = new Promise((resolve) => {
  asap(() => log.push("first"));
  asap(() => {
    log.push("second");
    resolve();
  });
});
log.push("script");
await finished;
log.push("promise");`,
        expected,
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([
      exit,
      exit === 0 ? undefined : expect.stringContaining(THREW),
    ]);
  });

  it.each([
    ["gives", "value,,writable,true,enumerable,true,configurable,true", 0],
    ["rejects another", "writable,true,enumerable,true,configurable,true", 1],
  ])("%s descriptor", async (_name, expected, exit) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `const log = Object.entries(Object.getOwnPropertyDescriptor(process, "domain"));`,
        expected,
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([
      exit,
      exit === 0 ? undefined : expect.stringContaining(THREW),
    ]);
  });

  it.each([
    ["answers", "true,true", 0],
    ["rejects another answer to", "false,false", 1],
  ])("%s in", async (_name, expected, exit) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `const log = ["domain" in process, Reflect.has(process, "domain")];`,
        expected,
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([
      exit,
      exit === 0 ? undefined : expect.stringContaining(THREW),
    ]);
  });

  const STOP = "tla-ts can't run the host's process, which JS.tla leaves out";
  const LOAD = "tla-ts can't load the module domain";
  it.each([
    ["a write", "process.domain = {}", STOP],
    ["delete", "delete process.domain", STOP],
    ["getBuiltinModule", "process.getBuiltinModule('domain')", LOAD],
    ["an import", "import 'domain'", LOAD],
    [
      "a dynamic import",
      "await import('domain')",
      "tla-ts can't import a module other than a file that a string names",
    ],
  ])("stops at %s", async (_name, use, stop) => {
    const result = await checkModules({ "main.js": `${use};` });
    expect(result.message).toContain(stop);
  });
});

describe("answers which names a module of Node has", () => {
  const MODULES = [
    "child_process",
    "dns",
    "dns/promises",
    "fs",
    "fs/promises",
    "http",
    "https",
    "net",
    "os",
    "perf_hooks",
    "tty",
    "url",
    "v8",
    "worker_threads",
  ];
  const getFiles = (missing: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `${MODULES.map((name, index) => `import module${index} from "node:${name}";`).join("\n")}
const log = [];
for (const module of [${MODULES.map((_name, index) => `module${index}`).join(", ")}])
  log.push([
    "default" in module, "__esModule" in module, module.missing, module.__esModule, Symbol.toStringTag in module,
    "toString" in module, "constructor" in module, "__proto__" in module, "hasOwnProperty" in module,
    module.toString === Object.prototype.toString, module.constructor === Object, module.__proto__ === Object.prototype,
    module.hasOwnProperty === Object.prototype.hasOwnProperty, String(module), module.valueOf() === module,
  ].map(String).join());
log.push("request" in module5, "isMainThread" in module13, new Set(log).size);`,
      `${`${missing},undefined,undefined,false,${"true,".repeat(8)}[object Object],true,`.repeat(MODULES.length)}true,true,1`,
    ),
  });

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles("false,false"), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects a name that no module has", async () => {
    const result = await checkEntry(getFiles("true,false"), "main.js");
    expect(result.node).toBe(1);
    expect(result.message).toContain(THREW);
  });

  it.each([
    [
      "Rollup",
      "(module) => (module && typeof module === 'object' && 'default' in module ? module.default : module)",
    ],
    [
      "TypeScript",
      "(module) => (module && module.__esModule ? module : { default: module }).default",
    ],
    ["Babel", "(module) => (module && module.__esModule ? module : { default: module }).default"],
  ])("loads http with the code that %s writes for an import", async (_name, helper) => {
    const files = {
      "lib.cjs": `const load = ${helper};\nexports.http = load(require("http"));\n`,
      "main.js": getMain(
        `import http from "node:http";\nimport { http as loaded } from "./lib.cjs";\nconst log = [loaded === http];`,
        "true",
      ),
      "package.json": '{ "type": "module" }',
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  const getListFiles = (missing: string) => {
    const modules = MODULES.filter((name) => name !== "worker_threads");
    const getAnswer = (name: string) => {
      const host: object = Object(process.getBuiltinModule(`node:${name}`));
      const entries = Object.entries(Object.getOwnPropertyDescriptors(host));
      return [
        entries.length,
        ...entries.map((entry) =>
          [
            entry[0],
            typeof entry[1].get,
            typeof entry[1].set,
            entry[1].writable,
            entry[1].enumerable,
            entry[1].configurable,
            "value" in entry[1],
          ].join(),
        ),
        missing,
      ].join();
    };
    return {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `${modules.map((name, index) => `import module${index} from "node:${name}";`).join("\n")}
const log = [];
for (const module of [${modules.map((_name, index) => `module${index}`).join(", ")}]) {
  const names = Object.getOwnPropertyNames(module);
  log.push(names.length);
  for (const name of names) {
    const found = Object.getOwnPropertyDescriptor(module, name);
    log.push([name, typeof found.get, typeof found.set, found.writable, found.enumerable, found.configurable, "value" in found && found.value === module[name]].join());
  }
  log.push(String(module.hasOwnProperty("missing") || Object.getOwnPropertyDescriptor(module, "missing") !== undefined));
}`,
        modules.map(getAnswer).join(),
      ),
    };
  };

  it("lists the names and descriptors that Node lists", async () => {
    const result = await checkEntry(getListFiles("false"), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects a descriptor of a name that no module has", async () => {
    const result = await checkEntry(getListFiles("true"), "main.js");
    expect(result.node).toBe(1);
    expect(result.message).toContain(THREW);
  });

  it.each([
    [
      "esbuild",
      `const copy = (to, from) => {
  for (const key of Object.getOwnPropertyNames(from))
    if (!Object.prototype.hasOwnProperty.call(to, key))
      Object.defineProperty(to, key, { get: () => from[key], enumerable: Object.getOwnPropertyDescriptor(from, key).enumerable });
  return to;
};
const load = (module) =>
  copy(Object.defineProperty(Object.create(Object.getPrototypeOf(module)), "default", { value: module, enumerable: true }), module);`,
    ],
    [
      "TypeScript",
      `const load = (module) => {
  const result = {};
  for (const key of Object.getOwnPropertyNames(module)) {
    const found = Object.getOwnPropertyDescriptor(module, key);
    const isCopied = !found || ("get" in found ? !module.__esModule : found.writable || found.configurable);
    Object.defineProperty(result, key, isCopied ? { enumerable: true, get: () => module[key] } : found);
  }
  return Object.defineProperty(result, "default", { enumerable: true, value: module });
};`,
    ],
  ])("copies fs with the code that %s writes for import *", async (_name, helper) => {
    const files = {
      "lib.cjs": `${helper}\nexports.fs = load(require("fs"));\n`,
      "main.js": getMain(
        `import fs from "node:fs";
import { fs as copied } from "./lib.cjs";
const log = [copied.default === fs, copied.readFile === fs.readFile, Object.keys(copied).length === Object.keys(fs).length + 1];`,
        "true,true,true",
      ),
      "package.json": '{ "type": "module" }',
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("stops at a call of an accessor's getter", async () => {
    const result = await checkModules({
      "main.js":
        'import http from "node:http";\nObject.getOwnPropertyDescriptor(http, "globalAgent").get();',
    });
    expect(result.message).toContain("tla-ts can't run Node's http.globalAgent");
  });

  it.each([
    ["a read of a name that depends on the thread", "module.isMainThread", "isMainThread"],
    [
      "a name of worker_threads that depends on the thread",
      "Object.entries(module)",
      "isInternalThread",
    ],
  ])("stops at %s", async (_name, use, member) => {
    const result = await checkModules({
      "main.js": `import module from "node:worker_threads";\n${use};`,
    });
    expect(result.message).toContain(
      `tla-ts can't run Node's worker_threads.${member}, which it doesn't model yet`,
    );
  });

  it.each([
    ["a write", "http", "module.request = () => {}"],
    ["a write of a missing name", "http", "module.missing = 1"],
    ["delete", "http", "delete module.request"],
    ["Object.defineProperty", "http", "Object.defineProperty(module, 'request', { value: 1 })"],
    ["Object.freeze", "http", "Object.freeze(module)"],
    ["Object.setPrototypeOf", "http", "Object.setPrototypeOf(module, null)"],
    ...["toString", "constructor", "__proto__", "missing"].flatMap((name) => [
      [`a read of ${name} of a module with hidden names`, "module", `module.${name}`],
      [`${name} in a module with hidden names`, "module", `"${name}" in module`],
    ]),
  ])("stops at %s", async (_name, name, use) => {
    const result = await checkModules({
      "main.js": `import module from "node:${name}";\n${use};`,
    });
    expect(result.message).toContain(
      `tla-ts can't run Node's ${name}, which reads or changes the host`,
    );
  });
});

describe("reads the stream method of Blob's prototype", () => {
  it("runs fetch-blob's test for a Blob without stream", async () => {
    const files = {
      "package.json": '{ "type": "module" }',
      "polyfill.cjs": `const { Blob } = require("buffer");
exports.isMissing = Blob && !Blob.prototype.stream;
if (exports.isMissing) Blob.prototype.stream = function stream() {};
`,
      "main.js": getMain(
        `import { isMissing } from "./polyfill.cjs";
const { stream } = Blob.prototype;
const log = [isMissing, typeof stream, stream.name, stream.length, stream === Blob.prototype.stream];
log.push(Object.create(Blob.prototype) instanceof Blob, {} instanceof Blob);`,
        "false,function,stream,0,true,true,false",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("reads stream of node:buffer's Blob after a program replaces the global", async () => {
    const files = {
      "main.js": getMain(
        `const { Blob: saved } = globalThis;
globalThis.Blob = class {};
const { Blob: found } = require("node:buffer");
const log = [found === saved, typeof found.prototype.stream, typeof Blob.prototype.stream];`,
        "true,function,undefined",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it.each([
    ["a call", "Blob.prototype.stream();", "Blob.prototype.stream"],
    ["a read of a function's method", "stream.call;", "Blob.prototype.stream"],
    ["a write", "Blob.prototype.stream = () => {};", "Blob"],
    ["in", '"stream" in Blob.prototype;', "Blob"],
    ["an accessor", "Blob.prototype.size;", "Blob"],
    ["a missing name", "Blob.prototype.missing;", "Blob"],
    ["a new Blob", "new Blob([]);", "Blob"],
  ])("stops at %s", async (_name, use, stop) => {
    const result = await checkModules({
      "main.js": `const { stream } = Blob.prototype;\n${use}`,
    });
    expect(result.message).toContain(
      `tla-ts can't run the host's ${stop}, which JS.tla leaves out`,
    );
  });
});

describe("shares the global object's classes with Node's modules", () => {
  it.each([
    ["buffer", "Blob,File,atob,btoa"],
    ["crypto", "crypto=webcrypto"],
    ["http", "MessageEvent"],
    ["perf_hooks", "performance"],
    ["timers", "setTimeout,clearTimeout"],
    ["url", "URL,URLSearchParams"],
    ["util", "TextDecoder"],
    ["worker_threads", "MessageChannel"],
  ])("reads Node's object from node:%s after a program replaces the global", async (id, shared) => {
    const pairs = shared.split(",").map((pair) => pair.split("="));
    const files = {
      "main.js": getMain(
        `${pairs.map((pair) => `const saved_${pair[0]} = globalThis.${pair[0]};`).join("\n")}
const log = [${pairs.map((pair) => `require("node:${id}").${pair.at(-1)} === globalThis.${pair[0]}`).join(", ")}];
${pairs.map((pair) => `Object.defineProperty(globalThis, "${pair[0]}", { value: class {}, configurable: true });`).join("\n")}
log.push(${pairs.map((pair) => `require("node:${id}").${pair.at(-1)} === saved_${pair[0]}`).join(", ")});`,
        [...pairs, ...pairs].map(() => "true").join(),
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("reads Node's object from a module that loads before the global changes", async () => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import url from "node:url";
import { TextDecoder as Decoder } from "node:util";
const { URL } = globalThis;
globalThis.URL = class {};
const log = [url.URL === URL, url.URL === globalThis.URL, Decoder === TextDecoder];`,
        "true,false,true",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("throws the global atob's error from node:buffer", async () => {
    const files = {
      "main.js": getMain(
        `const { atob, btoa } = require("node:buffer");
const getError = (run) => { try { return run(); } catch (error) { return error.name + error.code; } };
const log = [atob(" Y W J j "), btoa("abc"), getError(() => atob("a")), getError(() => btoa("\\u0100"))];`,
        "abc,YWJj,InvalidCharacterError5,InvalidCharacterError5",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });
});

describe("runs Node's punycode in a package under node_modules", () => {
  const LIBRARY = `const punycode = require("punycode");
const run = (use) => { try { return use(); } catch (error) { return \`\${error.name}: \${error.message}\`; } };
exports.log = [
  ...["", "a", "\\u00fc", "b\\u00fccher", "ab-", "\\u4ed6\\u4eec\\u4e3a\\u4ec0\\u4e48\\u4e0d\\u8bf4\\u4e2d\\u6587", "Pro\\u010dprost\\u011bnemluv\\u00ed\\u010desky", "3\\u5e74B\\u7d44\\u91d1\\u516b\\u5148\\u751f", "-> $1.00 <-", "\\u{1f600}x", "\\ud800"].map((text) => { const code = punycode.encode(text); return \`\${code}|\${punycode.decode(code) === text}\`; }),
  ...["\\u00fc", "a!", "99999999", "ab-\\u00fc"].map((text) => run(() => punycode.decode(text))),
  punycode.toASCII("m\\u00fc@b\\u00fccher\\u3002example"), punycode.toUnicode("xn--bcher-kva.example"), punycode.toASCII("plain.example"),
  punycode.ucs2.decode("a\\u{1f600}\\ud800").join("+"), punycode.ucs2.encode([97, 128512]) === "a\\u{1f600}", punycode.version, Object.keys(punycode).join("+"),
].map(String);
`;
  const PACKAGE = "node_modules/names/index.js";
  const LOG = [
    "|true",
    "a-|true",
    "tda|true",
    "bcher-kva|true",
    "ab--|true",
    "ihqwcrb4cv8a8dqg056pqjye|true",
    "Proprostnemluvesky-uyb24dma41a|true",
    "3B-ww4c5e180e575a65lsy2b|true",
    "-> $1.00 <--|true",
    "x-iv3s|true",
    "ib9b|true",
    "RangeError: Invalid input",
    "RangeError: Invalid input",
    "RangeError: Overflow: input needs wider integers to process",
    "RangeError: Invalid input",
    "m\u00fc@xn--bcher-kva.example",
    "b\u00fccher.example",
    "plain.example",
    "97+128512+55296",
    "true",
    "2.1.0",
    "version+ucs2+decode+encode+toASCII+toUnicode",
  ];
  const getFiles = (log: readonly string[]) => ({
    [PACKAGE]: LIBRARY,
    "main.js": `import { log } from "names";
const expected = ${JSON.stringify(log)};
const index = log.findIndex((text, position) => text !== expected[position]);
if (index !== -1 || log.length !== expected.length) throw new Error(index + ": " + log[index]);`,
  });

  it("encodes and decodes as Node does", async () => {
    expect((await checkModules(getFiles(LOG))).message).toBeUndefined();
  });

  it("rejects another result", async () => {
    const wrong = LOG.map((text) => text.replace("bcher-kva|true", "bcher-kva|false"));
    expect((await checkModules(getFiles(wrong))).message).toContain(THREW);
  });

  const LOAD = "tla-ts can't load the module punycode";
  it.each([
    [
      "a require outside node_modules",
      { "main.js": 'import "./names.cjs";', "names.cjs": 'require("punycode");' },
    ],
    [
      "getBuiltinModule",
      { "main.js": 'import "names";\nprocess.getBuiltinModule("punycode");', [PACKAGE]: LIBRARY },
    ],
    [
      "getBuiltinModule in a package",
      { "main.js": 'import "names";', [PACKAGE]: 'process.getBuiltinModule("punycode");' },
    ],
  ])("stops where Node warns that it is deprecated: %s", async (_name, files) => {
    expect((await checkModules(files)).message).toContain(LOAD);
  });

  it("stops at an import in a package, which Node warns about too", async () => {
    const files = {
      "main.js": 'import "names";',
      "node_modules/names/index.mjs": 'import "punycode";',
      "node_modules/names/package.json": '{ "exports": "./index.mjs" }',
    };
    expect((await checkModules(files)).message).toContain(LOAD);
  });
});

describe("reads the prototype of Node's http.ServerResponse", () => {
  const PROTOTYPE = "http.ServerResponse.prototype";

  it("reads each method that Node's prototype has as one function", async () => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import { ServerResponse } from "node:http";
const log = [];
const { prototype } = ServerResponse;
for (const name of ["appendHeader", "end", "setHeader", "write", "writeHead"])
  log.push(typeof prototype[name], prototype[name] === ServerResponse.prototype[name]);
log.push(prototype.end === prototype.write, prototype === ServerResponse.prototype);`,
        `${"function,true,".repeat(5)}false,true`,
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it.each([
    ["a method", "response.setHeader('a', 'b')", `${PROTOTYPE}.setHeader`],
    ["a method's length", "response.setHeader.length", `${PROTOTYPE}.setHeader`],
    ["bind", "response.setHeader.bind({})", `${PROTOTYPE}.setHeader`],
    ["an accessor", "response.headersSent", PROTOTYPE],
    ["a value", "response.statusCode", PROTOTYPE],
    ["the constructor", "response.constructor", PROTOTYPE],
    ["an inherited method", "response.on", PROTOTYPE],
    ["a missing name", "response.missing", PROTOTYPE],
    ["in", "'end' in response", PROTOTYPE],
    ["Object.keys", "Object.keys(response)", PROTOTYPE],
    ["Object.getPrototypeOf", "Object.getPrototypeOf(response)", PROTOTYPE],
    ["a new property", "response.status = () => {}", PROTOTYPE],
    ["a new property of an heir", "Object.create(response).status = 1", PROTOTYPE],
    ["new", "new ServerResponse({})", "http.ServerResponse"],
  ])("stops at %s", async (_name, use, stop) => {
    const result = await checkModules({
      "main.js": `import { ServerResponse } from "node:http";\nconst response = ServerResponse.prototype;\n${use};`,
    });
    expect(result.message).toContain(
      `tla-ts can't run Node's ${stop}, which reads or changes the host`,
    );
  });

  it.each([
    [
      "compresses the body that a middleware wraps",
      'response.setHeader("content-encoding", "gzip");',
      0,
    ],
    ["finds a middleware that forgets a header", "", 1],
  ])("%s", async (_name, header, exit) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import { EventEmitter } from "node:events";
import http from "node:http";
import { createGzip, gunzipSync } from "node:zlib";
const canAppend = typeof http.ServerResponse.prototype.appendHeader === "function";
class Response extends EventEmitter {
  headers = new Map();
  chunks = [];
  setHeader(name, value) {
    this.headers.set(name, value);
  }
  writeHead() {
    this.sent = [...this.headers].join(";");
  }
  write(chunk) {
    this.chunks.push(chunk);
    return true;
  }
  end() {
    this.emit("finish");
  }
}
const compress = (response) => {
  const { writeHead, write, end } = response;
  let stream;
  response.writeHead = () => {
    ${header}
    stream = createGzip();
    stream.on("data", (chunk) => write.call(response, chunk));
    stream.on("end", () => end.call(response));
    writeHead.call(response);
  };
  response.end = (text) => {
    response.writeHead();
    stream.end(text);
  };
};
const response = new Response();
const finished = new Promise((resolve) => response.on("finish", resolve));
compress(response);
response.setHeader("content-type", "text/plain");
response.end("hello ".repeat(9));
await finished;
const log = [canAppend, response.sent, gunzipSync(Buffer.concat(response.chunks)).length];`,
        "true,content-type,text/plain;content-encoding,gzip,54",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([
      exit,
      exit === 0 ? undefined : expect.stringContaining(THREW),
    ]);
  });
});

describe("gives one function for two names of a module where Node does", () => {
  it.each([
    ["agrees with Node", "true,true,true,true,true,true,true,false,false", 0],
    ["rejects one function for each name", "false,true,true,true,true,true,true,false,false", 1],
  ])("%s", async (_name, expected, exit) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import crypto from "node:crypto";
import dns from "node:dns";
import lookups from "node:dns/promises";
import fs, { FileReadStream } from "node:fs";
import files from "node:fs/promises";
import net from "node:net";
import util from "node:util";
class Source extends fs.ReadStream {}
const log = [
  net.connect === net.createConnection,
  net.Socket === net.Stream,
  fs.ReadStream === FileReadStream,
  Object.create(Source.prototype) instanceof FileReadStream,
  util.debug === util.debuglog,
  crypto.createDiffieHellmanGroup === crypto.getDiffieHellman,
  dns.getDefaultResultOrder === lookups.getDefaultResultOrder && fs.constants === files.constants,
  net.Socket === net.Server,
  fs.readFile === files.readFile,
];`,
        expected,
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([
      exit,
      exit === 0 ? undefined : expect.stringContaining(THREW),
    ]);
  });
});

describe("tells what is an instance of a class of a module that reads the host", () => {
  const IMPORTS = `import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { Readable } from "node:stream";
import tty from "node:tty";`;

  it.each([
    ["agrees with Node", "false,false,false,false,false,true,true,true", 0],
    ["rejects false for an heir", "false,false,false,false,false,false,true,true", 1],
  ])("%s", async (_name, expected, exit) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `${IMPORTS}
class Source extends Readable {}
class File extends fs.ReadStream {}
const log = [
  {} instanceof fs.ReadStream,
  "text" instanceof net.Socket,
  new Source() instanceof fs.ReadStream,
  new Source() instanceof net.Socket,
  {} instanceof http.ServerResponse,
  Object.create(File.prototype) instanceof fs.ReadStream,
  Object.create(http.ServerResponse.prototype) instanceof http.ServerResponse,
  new Source() instanceof Readable,
];`,
        expected,
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([
      exit,
      exit === 0 ? undefined : expect.stringContaining(THREW),
    ]);
  });

  const HEIR = "class Terminal extends tty.ReadStream {}\nObject.create(Terminal.prototype)";
  it.each([
    [
      "a class with its own Symbol.hasInstance",
      "({}) instanceof fs.WriteStream",
      "Node's fs.WriteStream",
    ],
    [
      "an heir of a class that extends the class",
      `${HEIR} instanceof net.Socket`,
      "Node's tty.ReadStream",
    ],
    ["a function that isn't a class", "({}) instanceof fs.readFile", "Node's fs.readFile"],
    ["an agent", "http.globalAgent instanceof http.Agent", "Node's http.globalAgent"],
    ...["stdin", "stdout", "stderr"].flatMap((name) =>
      ["net.Socket", "tty.WriteStream", "fs.ReadStream"].map((stream) => [
        `process.${name} and ${stream}`,
        `process.${name} instanceof ${stream}`,
        `the host's process.${name}`,
      ]),
    ),
  ])("stops at %s", async (_name, use, stop) => {
    const result = await checkModules({ "main.js": `${IMPORTS}\n${use};` });
    expect(result.message).toContain(`tla-ts can't run ${stop}, which `);
  });
});

describe("runs Node's URLSearchParams", () => {
  const RUN = `const log = [];
const run = (use) => {
  try {
    log.push(String(use()));
  } catch (error) {
    log.push([error.name, error.code, error.message].join("~"));
  }
};
const create = (init) => new URLSearchParams(init);
`;
  const INPUTS = `for (const text of ["", "?", "??a", "=", "&&&", "a=b=c", "a&b=1&=2", "+a+=+b+", "%", "%2", "%zz=%41", "a=%FF%41%zz%e2%82", "%E2%82%AC=\u20ac", "\\ud800=\\udc00", "a=\\u0000\\u007f~!*()'-._", "%F0%9F%98%80", "a=1;b=2", "#x=1", "a=%2B%20%26%3D"])
  run(() => JSON.stringify([create(text).size, ...create(text)]) + create(text));
const iterable = (list) => Object.assign(() => {}, { [Symbol.iterator]: () => list[Symbol.iterator]() });
for (const init of [undefined, null, 0, 5n, [["a", 1], ["b", null]], { a: 1, b: undefined, 2: 3 }, new Map([["m", "n"]]), create("q=1&q=2"), new Headers({ B: "c", a: "d" }), Object("s=1"), function named() {}, iterable([iterable(["key", "val"])]), { "\\uFFFDx": "first", "\\uD835x": "last", after: 3 }, [["a"]], [1], ["ab"], [null], [["a", "b", "c"]], { [Symbol.iterator]: 1 }, { [Symbol.iterator]: null, a: 1 }, Symbol("s"), { a: Symbol("t") }, { get a() { throw new RangeError("mine"); } }])
  run(() => create(init));
`;
  const MEMBERS = `for (const name of Reflect.ownKeys(URLSearchParams.prototype)) {
  const descriptor = Object.getOwnPropertyDescriptor(URLSearchParams.prototype, name);
  const member = descriptor.value ?? descriptor.get;
  log.push([String(name), descriptor.enumerable, descriptor.configurable, descriptor.writable, member.name, member.length].join());
  if (typeof member !== "function" || name === "constructor") continue;
  run(() => member.call(create("a=1")));
  for (const receiver of [undefined, 1, Object.create(URLSearchParams.prototype)]) run(() => member.call(receiver, "a", "b"));
}
run(() => URLSearchParams("a"));
const edited = create("z=1&a=2&z=0&\\u{1F308}=1&\\uFB03=2&a=1");
edited.sort();
run(() => edited);
edited.delete("a", 1);
edited.set("z", "x y");
edited.append("c", { toString: () => "\\ud800" });
run(() => [edited, edited.has("a", "2"), edited.has("a", undefined), edited.has("b"), edited.get("b"), edited.getAll("z")].join("|"));
const many = create();
for (let count = 0; count < 60; count++) many.append("k" + ((count * 37) % 11), count);
many.sort();
run(() => many);
run(() => {
  const params = create("a=1&b=2&c=3");
  const seen = [];
  for (const [key] of params) { seen.push(key); if (key === "a") params.delete("b"); }
  params.forEach(function (value, key, object) { seen.push(value + key + (object === params) + this); if (key === "a") params.append("d", 4); }, "self");
  return seen;
});
const iterator = create("a=1&b=2").entries();
const base = Object.getPrototypeOf(Object.getPrototypeOf(iterator));
run(() => JSON.stringify([iterator.next(), Object.prototype.toString.call(iterator), iterator[Symbol.iterator]() === iterator, base === Object.getPrototypeOf(Object.getPrototypeOf([].values()))]));
run(() => iterator.next.call({}));
class Query extends URLSearchParams { first() { return this.get("a") + "!"; } }
run(() => [new Query("a=1").first(), new Query(create("x=1")), new Query() instanceof URLSearchParams, {} instanceof URLSearchParams]);
for (const value of [create("a=1"), [{ query: new Query() }]]) run(() => structuredClone(value));
run(() => JSON.stringify([create("a=1"), structuredClone(iterator), { ...create("a=1") }]));
const global = Object.getOwnPropertyDescriptor(globalThis, "URLSearchParams");
run(() => [global.writable, global.enumerable, global.configurable, url.URLSearchParams === URLSearchParams]);
`;
  const INSPECTED = `const long = create("abcdefghijklmnopqrst=abcdefghijklmnopqrstuvwxyz&bbbbbbbbbbbbbbbbbbbb=cccccccccccccccccccccccc");
for (const value of [create("a=1&b=x%20y&a=2"), create(), { a: { b: { c: create("a=1") } } }, long, create("a=1&b=2").entries(), create("a=1&b=2").keys(), create("a=1").values()])
  run(() => inspect(value));
`;
  it.each([
    ["inputs", INPUTS],
    ["methods and iterators", MEMBERS],
    ["text in util.inspect", INSPECTED],
  ])("gives Node's answers and errors for its %s", async (_name, uses) => {
    const log: unknown = new Function("url", "inspect", `${RUN}${uses}return log;`)(
      process.getBuiltinModule("node:url"),
      process.getBuiltinModule("node:util").inspect,
    );
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": `import url from "node:url";
import { inspect } from "node:util";
${RUN}${uses}const expected = ${JSON.stringify(log)};
const index = expected.findIndex((text, position) => text !== log[position]);
if (index !== -1 || log.length !== expected.length) throw new Error(index + ": " + log[index]);`,
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });
});

describe("runs Node's TextDecoder", () => {
  const USES = `const log = [];
const run = (use) => {
  try {
    log.push(inspect(use(), { breakLength: Infinity }));
  } catch (error) {
    log.push([error.name, error.code, error.message, Object.keys(error)].join("~"));
  }
};
const list = (...values) => new Uint8Array(values);
const INPUTS = [undefined, list(), list(0x61, 0xc3, 0xa9), list(0xef, 0xbb, 0xbf, 0x62), list(0xff, 0x61), list(0xe2, 0x82), list(0xed, 0xa0, 0x80), list(0x61, 0x62).buffer, new DataView(list(0x61, 0x62, 0x63).buffer, 1), new Uint16Array([0x6161]), Buffer.from("h\u00e9\u{1f600}"), Buffer.from("\ufeffx").subarray(1), "x", null, {}];
for (const options of [undefined, { fatal: true }, { ignoreBOM: true }, null, 1])
  for (const input of INPUTS) run(() => new TextDecoder("utf-8", options).decode(input));
const text = Buffer.from("\ufeffte\u20ac\u{1f600}!");
for (const size of [1, 2, 3, 5, 9])
  for (const options of [{}, { fatal: true }, { ignoreBOM: true }])
    run(() => {
      const decoder = new TextDecoder("utf8", options);
      const parts = [];
      for (let start = 0; start < text.length - 1; start += size) parts.push(decoder.decode(text.subarray(start, start + size), { stream: true }));
      return [...parts, decoder.decode(list(0xe2)), decoder.decode(list(0xef, 0xbb, 0xbf, 0x7a))].join("|");
    });
for (const label of [" UTF-8\\n", "unicode11utf8", "nope", "", 1]) run(() => new TextDecoder(label).encoding);
for (const key of Reflect.ownKeys(TextDecoder.prototype)) {
  const own = Object.getOwnPropertyDescriptor(TextDecoder.prototype, key);
  const member = own.value ?? own.get;
  run(() => [String(key), own.enumerable, own.configurable, own.writable, member.name, member.length]);
  run(() => member.call({}));
}
run(() => { const decoder = new TextDecoder("utf-8", { fatal: true }); return [decoder, Object.keys(decoder), String(decoder)]; });
run(() => [util.TextDecoder === TextDecoder, Decoder === TextDecoder, Object.getOwnPropertyDescriptor(globalThis, "TextDecoder").enumerable]);
`;

  it("gives Node's text and errors", async () => {
    const util = process.getBuiltinModule("node:util");
    const log: unknown = new Function("util", "inspect", "Decoder", `${USES}return log;`)(
      util,
      util.inspect,
      util.TextDecoder,
    );
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": `import util, { inspect, TextDecoder as Decoder } from "node:util";
${USES}const expected = ${JSON.stringify(log)};
const index = expected.findIndex((text, position) => text !== log[position]);
if (index !== -1 || log.length !== expected.length) throw new Error(index + ": " + log[index]);`,
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it.each(["utf-16le", "latin1", "shift_jis"])("stops at the label %s", async (label) => {
    const source = `const decoder = new TextDecoder();
if (decoder.decode() === "") new TextDecoder("${label}");`;
    const result = await checkModules({ "main.js": source });
    expect(result.message).toMatch(
      /tla-ts can't run Node's TextDecoder for (?:utf-16le|windows-1252|shift_jis), which it doesn't model yet/,
    );
  });
});

describe("runs Node's URL", () => {
  const RUN = `const log = [];
const run = (use) => {
  try {
    const result = use();
    log.push(typeof result === "string" ? result : JSON.stringify(result));
  } catch (error) {
    log.push([error.name, error.code, error.message, Object.keys(error), error.input, error.base].join("~"));
  }
};
const NAMES = ["href", "origin", "protocol", "username", "password", "host", "hostname", "port", "pathname", "search", "hash"];
const read = (value) => [...NAMES.map((name) => value[name]), [...value.searchParams].join("|"), String(value)];
`;
  const PARTS = `for (const [text, base] of [["https://u%20x:p@Example.com:8080/a/./b/../c?x=1&y=2+3#h i"], ["../b?q", "http://h:80/a/c/d"], ["//h2\\\\p", "ws://h/a"], ["file:c:/x", "file:///d:/y"], ["#f", "data:text,a b"], ["blob:https://a:1/x"], ["blob:ftp://a/x"], ["http://0x7f.1/"], ["http://[1:0:0:2::]:81"], ["http://xn--a/"], ["a:/..//b"], ["/x"], ["/x", "y"], ["http://a b"], ["http://h:65536"], ["\\t http://h/\\n\u00e9 "]])
  run(() => [read(base === undefined ? new URL(text) : new URL(text, base)), URL.canParse(text, base), URL.parse(text, base)]);
for (const [name, value] of [["protocol", "http"], ["protocol", "ftp:x"], ["protocol", "mailto"], ["host", "z:9"], ["hostname", "z:9"], ["hostname", "[::1]"], ["port", "443"], ["port", "9x"], ["port", ""], ["username", "a:b"], ["password", ""], ["pathname", "/x/../\u00e9?"], ["search", "k=v w"], ["search", ""], ["hash", "#"], ["hash", "z"], ["href", "zz"], ["href", "b:c"]])
  run(() => {
    const url = new URL("https://u:p@h:8/a?x=1#y");
    const params = url.searchParams;
    url[name] = value;
    return [read(url), String(params), params === url.searchParams];
  });
run(() => {
  const url = new URL("http://h/?a=1&a=2&b=%zz");
  const texts = [];
  url.searchParams.delete("a");
  texts.push(url.href);
  url.searchParams.delete("b");
  texts.push(url.href, url.search);
  url.searchParams.append("c", "\\ud800");
  url.hash = "d";
  return [...texts, url];
});
`;
  const MEMBERS = `for (const owner of [URL, URL.prototype])
  for (const name of Reflect.ownKeys(owner)) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, name);
    const member = descriptor.value ?? descriptor.get;
    log.push([String(name), descriptor.enumerable, descriptor.configurable, descriptor.writable, descriptor.set?.name, member.name, member.length].join());
  }
const global = Object.getOwnPropertyDescriptor(globalThis, "URL");
run(() => [global.writable, global.enumerable, global.configurable, url.URL === URL, Object.keys(new URL("a:b"))]);
class Page extends URL { extra = 1; get first() { return this.searchParams.get("a"); } }
run(() => [new Page("http://h/?a=1").first, Object.keys(new Page("a:b")), new Page("a:b") instanceof URL, new URL(new Page("http://h/")).href]);
run(() => new URL());
run(() => URL.canParse());
run(() => URL.parse());
for (const value of [new URL("a:b"), { in: new URL("a:b") }])
  try { structuredClone(value); } catch (error) { log.push([error.name, error.message, error.code].join("~")); }
for (const value of [new URL("https://u:p@h:81/p?q=1#z"), { a: [new URL("a:b")] }, new Page("http://h/"), { a: { b: new URL("a:b") } }]) run(() => inspect(value, { depth: 1 }));
run(() => inspect(new URL("a:b"), { customInspect: false }));
`;
  const FILES = `for (const path of ["/a b/c#d?e%", "/a/../b\\\\c/", "/\u00e9~|^[]\\n\\t", "C:\\\\a b\\\\c", "\\\\\\\\server\\\\share\\\\x y", "\\\\\\\\server"])
  for (const windows of [false, true]) run(() => (windows || path[0] === "/" ? url.pathToFileURL(path, { windows }).href : ""));
for (const text of ["file:///a%20b/%C3%A9", "file:///a%2Fb", "file://host/a", "http://a/b", "file:///C:/a%5Cb", "file:///C:/a/b", "x", 1])
  for (const windows of [false, true]) run(() => url.fileURLToPath(text, { windows }));
run(() => url.fileURLToPath(new URL("file:///q?x#y")));
for (const name of ["pathToFileURL", "fileURLToPath", "urlToHttpOptions", "domainToASCII", "domainToUnicode"]) log.push([url[name].name, url[name].length].join());
run(() => url.pathToFileURL(["\\\\\\\\server\\\\share\\\\x"], { windows: true }));
run(() => url.urlToHttpOptions(new URL("http://u%20x:p@[::1]:81/a/b?c#d")));
run(() => url.urlToHttpOptions(1));
for (const domain of ["EX%41MPLE.com", "xn--invalid.com", "a b", "", "1.2.3"]) run(() => url.domainToASCII(domain));
run(() => url.domainToUnicode("Example.COM"));
run(() => url.domainToASCII());
`;
  const LEGACY = `for (const text of ["http://user:pa%20ss@Example.com:80/p/a/t/h?q=s&a=1#hash", "//host/path", "/a?b", "javascript:alert(1)", " http://a.com/ \\t", "http://a b/", "mailto:x@y", "http://[::1]:3/x", "x:y@z", "HTTP:\\\\h\\\\p?\\\\", "http://h:99x/", "http://[1\\0]/", "https://evil.com:.example.com", "xn--a.com"])
  for (const isParsed of [false, true]) run(() => [url.parse(text, isParsed, isParsed), url.format(url.parse(text, isParsed))]);
for (const pair of [["/one/two/three", "four"], ["http://example.com/one", "/two"], ["http://a.com/b/c/d", "../../x?y#z"], ["http://a.com/b", "//c/d"], ["mailto:a@b", "c@d"], ["", "x"], ["http://a/b", ""]])
  run(() => [url.resolve(...pair), url.resolveObject(...pair)]);
run(() => url.format({ protocol: "http", host: "h:1", pathname: "x", query: { a: [1, 2], b: "c d" }, hash: "h" }));
for (const options of [undefined, {}, { auth: false }, { fragment: false, unicode: true }, { search: false }, 1])
  for (const text of ["http://u:p@h:1/x?y#z", "tel:1?2#3", "a:/.//b"]) run(() => url.format(new URL(text), options));
for (const name of ["Url", "parse", "resolve", "resolveObject", "format", "pathToFileURL"]) log.push([url[name].name, url[name].length].join());
run(() => [new url.Url(), url.parse("http://a") instanceof url.Url, url.URL === URL, url.pathToFileURL("/a b").href]);
for (const value of [undefined, 1, {}]) run(() => url.parse(value));
run(() => url.format(null));
`;
  it.each([
    ["parts and setters", PARTS],
    ["members and text in util.inspect", MEMBERS],
    ["file paths and domains", FILES],
    ["url.parse, url.format and url.resolve", LEGACY],
  ])("gives Node's answers and errors for its %s", async (_name, uses) => {
    const log: unknown = new Function("url", "inspect", `${RUN}${uses}return log;`)(
      process.getBuiltinModule("node:url"),
      process.getBuiltinModule("node:util").inspect,
    );
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": `import url from "node:url";
import { inspect } from "node:util";
${RUN}${uses}const expected = ${JSON.stringify(log)};
const index = expected.findIndex((text, position) => text !== log[position]);
if (index !== -1 || log.length !== expected.length) throw new Error(index + ": " + log[index]);`,
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it.each([
    ['new URL("https://\u00e9.com/")', "Node's URL with a non-ASCII host"],
    ['new URL("https://%C3%A9.com/")', "Node's URL with a non-ASCII host"],
    [
      'new URL("a:b").host = "\u00e9"; new URL("http://a").host = "\u00e9"',
      "Node's URL with a non-ASCII host",
    ],
    ['url.domainToUnicode("xn--9ca.com")', "Node's url.domainToUnicode of an xn-- name"],
    ["URL.createObjectURL(1)", "Node's URL.createObjectURL"],
    ['url.parse("http://\u00e9.com/")', "Node's url.parse of a non-ASCII host"],
    [
      'url.format(new URL("http://xn--9ca.com/"), { unicode: true })',
      "Node's url.format of an xn-- host in Unicode",
    ],
  ])("stops at %s", async (source, stop) => {
    const result = await checkModules({ "main.js": `import url from "node:url";\n${source}` });
    expect(result.message).toContain(`tla-ts can't run ${stop}, which it doesn't model yet`);
  });
});

describe("runs the header checks and reads the tables of node:http", () => {
  const CASES = `const run = (use) => {
  try {
    return String(use());
  } catch (error) {
    return [String(error), error.name, error.code, Object.keys(error), error instanceof TypeError].join("~");
  }
};
const log = [];
for (const code of [0, 9, 10, 13, 31, 32, 33, 34, 40, 47, 48, 58, 64, 65, 91, 94, 123, 124, 126, 127, 128, 255, 256, 0xd800]) {
  const unit = String.fromCharCode(code);
  log.push(run(() => http.validateHeaderName(unit)), run(() => http.validateHeaderName("abcdefghij" + unit)));
  log.push(run(() => http.validateHeaderValue("x", "a" + unit)), run(() => http.validateHeaderValue("x", unit, true)));
}
for (const value of ["", undefined, null, 1, true, {}, ["a"], ["\\n"], Symbol("a")]) {
  log.push(run(() => http.validateHeaderName(value)), run(() => http.validateHeaderName(value, "Trailer")));
  log.push(run(() => http.validateHeaderValue("x", value)), run(() => http.validateHeaderValue(value, "\\n")));
}
for (const value of ["", "a", "a b", undefined, Symbol("a")]) {
  log.push(run(() => http.isValidHeaderName(value)));
  for (const httpValidation of [undefined, "strict", "relaxed", "other", null])
    log.push(run(() => http.isValidHeaderValue(value + "\\u0001", { httpValidation })));
}
log.push(run(() => http.isValidHeaderValue("a", null)), http.METHODS.join(), JSON.stringify(http.STATUS_CODES));
for (const name of ["validateHeaderName", "validateHeaderValue"])
  log.push(JSON.stringify(Object.getOwnPropertyDescriptors(http[name])));
`;
  it("gives Node's answers and errors", async () => {
    const log: unknown = new Function("http", `${CASES}return log;`)(
      process.getBuiltinModule("node:http"),
    );
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": `import http from "node:http";
${CASES}const expected = ${JSON.stringify(log)};
const index = expected.findIndex((text, position) => text !== log[position]);
if (index !== -1 || log.length !== expected.length) throw new Error(index + ": " + log[index]);`,
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("shares each table and function between the module's readers", async () => {
    const files = {
      "package.json": '{ "type": "module" }',
      "table.cjs": 'exports.http = require("http");\nexports.http.STATUS_CODES[404] = "Gone";',
      "main.js": getMain(
        `import { http } from "./table.cjs";
import { METHODS, STATUS_CODES, validateHeaderName } from "node:http";
const log = [STATUS_CODES === http.STATUS_CODES, METHODS === http.METHODS, validateHeaderName === http.validateHeaderName, STATUS_CODES[404]];`,
        "true,true,true,Gone",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it.each(["request", "createServer"])("stops at http.%s beside them", async (name) => {
    const result = await checkModules({
      "main.js": `import http from "node:http";\nif (http.STATUS_CODES[200] === "OK") http.${name}();`,
    });
    expect(result.message).toContain(
      `tla-ts can't run Node's http.${name}, which reads or changes the host`,
    );
  });
});

describe("runs Node's timers and timers/promises on the host's timers", () => {
  const SETTLE = `const settle = (run) =>
  run().then(
    (value) => log.push(String(value)),
    (error) => log.push(error.code ?? error.name),
  );`;
  const PROMISIFIED = [
    "true,true,true,true,setTimeout,setImmediate",
    "undefined,foobar,undefined,foobar",
    "sync,micro,tick,1,true",
  ].join();

  it.each([
    [
      "shares its functions with the globals and util.promisify",
      `import timers, { setTimeout as named } from "node:timers";
import promises from "node:timers/promises";
import { promisify } from "node:util";
const sleep = promisify(setTimeout);
const turn = promisify(timers.setImmediate);
const log = [sleep === promises.setTimeout, turn === promises.setImmediate, timers.promises === promises, named === setTimeout, sleep.name, turn.name];
log.push(String(await sleep(1)), await sleep(1, "foobar"), String(await turn()), await turn("foobar"));
const slept = sleep(1, 1).then((value) => log.push(value));
log.push("sync");
Promise.resolve().then(() => log.push("micro"));
process.nextTick(() => log.push("tick"));
await slept;
log.push(slept instanceof Promise);`,
      PROMISIFIED,
    ],
    [
      "rejects when a signal aborts",
      `import { setImmediate as turn, setTimeout as sleep } from "node:timers/promises";
const log = [];
${SETTLE}
for (const wait of [(signal) => sleep(10, "slept", { signal }), (signal) => turn("turned", { signal })]) {
  const early = new AbortController();
  const waited = settle(() => wait(early.signal));
  early.abort();
  await waited;
  await settle(() => wait(AbortSignal.abort()));
  const late = new AbortController();
  await settle(() => wait(late.signal).then((value) => (late.abort(), value)));
  await wait(AbortSignal.abort("boom")).catch((error) => log.push(error.message, error.cause));
}`,
      ["slept", "turned"]
        .map((name) => `ABORT_ERR,ABORT_ERR,${name},The operation was aborted,boom`)
        .join(),
    ],
    [
      "removes its listener from a signal",
      `import { setTimeout as sleep } from "node:timers/promises";
const listeners = new Set();
const signal = {
  aborted: false,
  addEventListener: (_type, listener) => listeners.add(listener),
  removeEventListener: (_type, listener) => listeners.delete(listener),
};
const slept = sleep(0, null, { signal });
const log = [listeners.size];
await slept;
log.push(listeners.size);`,
      "1,0",
    ],
    [
      "rejects a wrong argument",
      `import { setImmediate as turn, setTimeout as sleep } from "node:timers/promises";
const log = [];
${SETTLE}
for (const delay of ["", false]) await settle(() => sleep(delay));
for (const option of [1, "", null, {}]) {
  await settle(() => sleep(10, null, { signal: option }));
  await settle(() => turn(10, { signal: option }));
  await settle(() => sleep(10, null, { ref: option }));
  await settle(() => turn(10, { ref: option }));
}
for (const options of [1, "", false, null]) await settle(() => sleep(10, null, options));`,
      Array(22).fill("ERR_INVALID_ARG_TYPE").join(),
    ],
    [
      "waits and yields through the scheduler",
      `import { scheduler } from "node:timers/promises";
const log = [String(await scheduler.wait(15)), String(await scheduler.yield())];
${SETTLE}
const early = new AbortController();
const waited = settle(() => scheduler.wait(1e6, { signal: early.signal }));
early.abort();
await waited;
for (const run of [() => new scheduler.constructor(), () => scheduler.yield.call({}), () => scheduler.wait.call({}, 10)])
  await settle(async () => run());`,
      "undefined,undefined,ABORT_ERR,ERR_ILLEGAL_CONSTRUCTOR,ERR_INVALID_THIS,ERR_INVALID_THIS",
    ],
    [
      "promisifies a replaced setTimeout as any other function",
      `import { promisify } from "node:util";
const host = setTimeout;
globalThis.setTimeout = (delay, callback) => host(() => callback(null, "replaced"), delay);
const log = [await promisify(setTimeout)(1), await promisify((value, callback) => callback(null, value))(4)];`,
      "replaced,4",
    ],
    [
      "promisifies a function that is named setTimeout",
      `import { promisify } from "node:util";
const own = { setTimeout: (delay, callback) => callback(null, delay + 1) };
const log = [await promisify(own.setTimeout)(1), await promisify(setTimeout)(1, 3)];`,
      "2,3",
    ],
  ])("%s", async (_name, program, expected) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(program, expected),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  const CUSTOM = 'Symbol.for("nodejs.util.promisify.custom")';
  it.each([
    [
      "through util.promisify.custom",
      `import promises from "node:timers/promises";
import { promisify } from "node:util";
const key = promisify.custom;
const symbols = Object.getOwnPropertySymbols(setTimeout);
const { get, set, enumerable, configurable } = Object.getOwnPropertyDescriptor(setTimeout, key);
const log = [setTimeout[key] === promises.setTimeout, setImmediate[key] === promises.setImmediate, promisify(setTimeout) === setTimeout[key]];
log.push(typeof setTimeout[key], key in setTimeout, Object.hasOwn(setTimeout, key), Object.keys(setTimeout).length);
log.push(symbols.length, symbols[0] === key, get.name, get.length, String(set), enumerable, configurable);`,
      "true,true,true,function,true,true,0,1,true,get,0,undefined,true,false",
    ],
    [
      "in a program that names the symbol only",
      `const key = ${CUSTOM};
const log = [typeof setTimeout[key], key in setTimeout, await setTimeout[key](1, "slept"), await setImmediate[key]("turned")];`,
      "function,true,slept,turned",
    ],
    [
      "in a program that never names the symbol",
      `const copied = Object.getOwnPropertySymbols({ ...setTimeout });
const log = [copied.length, copied[0] === ${CUSTOM.replace("nodejs.", 'nodejs." + "')}];`,
      "1,true",
    ],
    [
      "in a program that builds each name from strings",
      `import util from "node:util";
const timer = globalThis["set" + "Timeout"];
const log = [Object.getOwnPropertySymbols(timer).length, await util["promi" + "sify"](timer)(1, "slept")];`,
      "1,slept",
    ],
    [
      "in an eval string",
      `const log = [eval("typeof set" + "Timeout[${CUSTOM.replaceAll('"', "'")}]")];`,
      "function",
    ],
    [
      "through a promisify that another file exports",
      `import promisify from "./promisify.cjs";
const log = [await promisify(setTimeout)(1, "slept"), await promisify(setImmediate)("turned")];`,
      "slept,turned",
    ],
  ])("gives a timer its promisified function %s", async (_name, program, expected) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "promisify.cjs": 'module.exports = require("util").promisify;',
      "main.js": getMain(program, expected),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it.each([`${CUSTOM} in setImmediate`, "Object.getOwnPropertySymbols(setImmediate)"])(
    "stops at %s",
    async (use) => {
      const result = await checkModules({ "main.js": `${use};` });
      expect(result.message).toContain("tla-ts can't run the host's setImmediate");
    },
  );

  it("rejects another value of a promisified timer", async () => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import { setTimeout as sleep } from "node:timers/promises";
const log = [await sleep(1, "slept")];`,
        "undefined",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  const DELAYS = "tla-ts can't tell when Node fires a timer of a delay among other tasks";
  it.each([
    [
      "setInterval",
      "for await (const _value of every(5)) break;",
      "tla-ts can't run Node's timers/promises.setInterval",
    ],
    [
      "a timeout with ref: false",
      "await sleep(5, 1, { ref: false });",
      "with the option ref: false",
    ],
    [
      "an immediate with ref: false",
      "await turn(1, { ref: false });",
      "with the option ref: false",
    ],
    ["two delays", "await Promise.all([sleep(5), sleep(9)]);", DELAYS],
    ["a delay of NaN", "await sleep(NaN);", "tla-ts can't run a timer of a delay"],
  ])("stops at %s", async (_name, use, stop) => {
    const result = await checkModules({
      "main.js": `import { setImmediate as turn, setInterval as every, setTimeout as sleep } from "node:timers/promises";\n${use}`,
    });
    expect(result.message).toContain(stop);
  });

  it.each([
    ["setTimeout", "(run) => run()"],
    ["setImmediate", "queueMicrotask"],
    ["clearTimeout", "() => {}"],
    ["setInterval", "undefined"],
  ])("gives Node's %s after a program replaces the global", async (name, value) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "load.cjs": `const host = globalThis.${name};
globalThis.${name} = ${value};
exports.timer = require("node:timers").${name};
exports.isHost = exports.timer === host;`,
      "main.js": getMain(
        `import { isHost, timer } from "./load.cjs";
const log = [isHost, timer === globalThis.${name}];`,
        "true,false",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });
});

describe("runs Node's zlib module on a port of zlib", () => {
  const SHOW = `const show = (run) => {
  try {
    log.push(String(run()));
  } catch (error) {
    log.push([error.name, error.code, error.errno, error.message.replaceAll('"', "'")].join(":"));
  }
};
`;
  const PROGRAMS = [
    {
      name: "gzip and gunzip",
      imports: `import { gunzipSync, gzipSync } from "node:zlib";`,
      cases: `const packed = gzipSync("hello hello hello");
log.push(gunzipSync(packed).toString(), packed.toString("hex"));`,
      expected: `hello hello hello,${gzipSync("hello hello hello").toString("hex")}`,
    },
    {
      name: "every level and strategy",
      imports: `import * as zlib from "node:zlib";`,
      cases: `const text = "a rose is a rose is a rose. ".repeat(3);
for (const level of [0, 1, 3, 6, 9]) log.push(zlib.deflateSync(text, { level }).toString("base64"));
for (const strategy of [1, 2, 3, 4])
  log.push(zlib.deflateRawSync(text, { strategy, memLevel: 1, windowBits: 9 }).toString("base64"));
log.push(zlib.inflateSync(zlib.deflateSync(text)).toString() === text);
log.push(zlib.inflateRawSync(zlib.deflateRawSync(text)).toString() === text);
log.push(zlib.unzipSync(zlib.deflateSync(text)).toString() === text);`,
      expected:
        "eAEBVACr/2Egcm9zZSBpcyBhIHJvc2UgaXMgYSByb3NlLiBhIHJvc2UgaXMgYSByb3NlIGlzIGEgcm9zZS4gYSByb3NlIGlzIGEgcm9zZSBpcyBhIHJvc2UuIKAQG50=,eAFLVCjKL05VyCxWSERj6WGIIFThlwMAoBAbnQ==,eF5LVCjKL05VyCxWSERj6WGIIFThlwMAoBAbnQ==,eJxLVCjKL05VyCxWSERj6WGIECsHAKAQG50=,eNpLVCjKL05VyCxWSERj6WGIECsHAKAQG50=,S1Qoyi9OVcgsVkhEY+lhiBArBwA=,BcGxDQAwEAKxVW6C7ERB8RUS7C/FFs3MDdHM3BDN/BDNzA3RzNwQzfwQzcwN0czcEM38+A==,BcGxDQAwEAKxVW6C7ERB8RUS7C/FFs3MDdHM3BDN/BDNzA3RzNwQzfwQzcwN0czcEM38+A==,S1Qoyi9OVcgsVkhEY+lhiBArBwA=,true,true,true",
    },
    {
      name: "checksums and constants",
      imports: `import { codes, constants, crc32, crc32c } from "node:zlib";`,
      cases: `log.push(crc32("hello"), crc32(Buffer.from("lo"), crc32("hel")), crc32c("hello"), crc32(new Uint16Array([1, 2])));
log.push(constants.Z_MAX_CHUNK, Object.keys(constants).length, codes.Z_DATA_ERROR, codes["-3"], Object.isFrozen(codes));`,
      expected: "907060870,907060870,2591144780,2882460411,Infinity,172,-3,Z_DATA_ERROR,true",
    },
    {
      name: "the errors of a call",
      imports: `import * as zlib from "node:zlib";`,
      cases: `${SHOW}const dictionary = Buffer.from("ab");
show(() => zlib.inflateSync("not packed"));
show(() => zlib.gunzipSync(zlib.gzipSync("hello").subarray(0, 12)));
show(() => zlib.gzipSync(5));
show(() => zlib.gzipSync("a", { level: 12 }));
show(() => zlib.inflateSync(zlib.deflateSync("abc", { dictionary })));
show(() => zlib.inflateSync(zlib.deflateSync("abc", { dictionary }), { dictionary }));
show(() => zlib.gunzipSync(zlib.gzipSync("a".repeat(100)), { maxOutputLength: 10 }));
show(() => zlib.crc32(5));`,
      expected:
        "Error:Z_DATA_ERROR:-3:incorrect header check,Error:Z_BUF_ERROR:-5:unexpected end of file,TypeError:ERR_INVALID_ARG_TYPE::The 'buffer' argument must be of type string or an instance of Buffer, TypedArray, DataView, or ArrayBuffer. Received type number (5),RangeError:ERR_OUT_OF_RANGE::The value of 'options.level' is out of range. It must be >= -1 and <= 9. Received 12,Error:Z_NEED_DICT:2:Missing dictionary,abc,RangeError:ERR_BUFFER_TOO_LARGE::Cannot create a Buffer larger than 10 bytes,TypeError:ERR_INVALID_ARG_TYPE::The 'data' argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received type number (5)",
    },
    {
      name: "callbacks after the script and its ticks",
      imports: `import { deflate, inflate } from "node:zlib";`,
      cases: `const { promise, resolve } = Promise.withResolvers();
deflate("abc", (error, packed) => {
  log.push(error, packed.toString("hex"));
  inflate(packed, (failure, text) => {
    log.push(failure, text.toString());
    resolve();
  });
});
log.push("script");
process.nextTick(() => log.push("tick"));
await promise;`,
      expected: "script,tick,,789c4b4c4a0600024d0127,,abc",
    },
    {
      name: "promises of the callbacks",
      imports: `import { deflate, inflate } from "node:zlib";
import { promisify } from "node:util";`,
      cases: `const packed = await promisify(deflate)("abc".repeat(20));
log.push(packed.toString("hex"), (await promisify(inflate)(packed)).toString());
log.push(await promisify(inflate)("nope").catch((error) => error.code + ":" + error.message));`,
      expected:
        "789c4b4c4a4e24170100bcbe16f9,abcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabcabc,Z_DATA_ERROR:incorrect header check",
    },
    {
      name: "a stream with a flush and new parameters",
      imports: `import { constants, createDeflate, inflateSync } from "node:zlib";`,
      cases: `const stream = createDeflate({ level: 9 });
const chunks = [];
stream.on("data", (chunk) => chunks.push(chunk));
stream.write("one one one");
await new Promise((resolve) => stream.flush(resolve));
const flushed = Buffer.concat(chunks);
log.push(inflateSync(flushed, { finishFlush: constants.Z_SYNC_FLUSH }).toString());
await new Promise((resolve) => stream.params(0, constants.Z_DEFAULT_STRATEGY, resolve));
await new Promise((resolve) => stream.on("end", resolve).end("two"));
log.push(Buffer.concat(chunks).toString("hex"), stream.bytesWritten);`,
      expected: "one one one,78dacacf4b55c8876000000000ffff010300fcff74776f271b0561,14",
    },
    {
      name: "Node's test-zlib-brotli-from-string",
      imports: `import { brotliDecompress } from "node:zlib";`,
      cases: `const { promise, resolve } = Promise.withResolvers();
brotliDecompress(
  Buffer.from(
    "G/gBQBwHdky2aHV5KK9Snf05//1pPdmNw/7232fnIm1IBK1AA8RsN8OB8Nb7Lpgk3UWWUlzQXZyHQeBBbXMTQXC1j7wg3LJs9LqOGHRH2bj/a2iCTLLx8hBOyTqgoVuD1e+Qqdnf1rkUNyrWq6LtOhWgxP3QUwdhKGdZm3rJWaDDBV7+pDk1MIkrmjp4ma2xVi5MsgJScA3tP1I7mXeby6MELozrwoBQDmVTnEAicZNj4lkGqntJe2qSnGyeMmcFgraK94vCg/4iLuTw5RhKhnVY++dZ6niUBmRqIutsjf5TzwF5iAg8a9UkjF52eZ0tB2vo6v8SqVfNMkBmmhxr0NT9LkYF69aEjlYzj7IEKmEUQf1HBogRYhFIt4ymRNEgHAIzOyNEsQM=",
    "base64",
  ),
  (error, text) => {
    log.push(error, text.toString());
    resolve();
  },
);
await promise;`,
      expected:
        ",ΩΩLorem ipsum dolor sit amet, consectetur adipiscing elit. Morbi faucibus, purus at gravida dictum, libero arcu convallis lacus, in commodo libero metus eu nisi. Nullam commodo, neque nec porta placerat, nisi est fermentum augue, vitae gravida tellus sapien sit amet tellus. Aenean non diam orci. Proin quis elit turpis. Suspendisse non diam ipsum. Suspendisse nec ullamcorper odio. Vestibulum arcu mi, sodales non suscipit id, ultrices ut massa. Sed ac sem sit amet arcu malesuada fermentum. Nunc sed. ",
    },
    {
      name: "a stream of Brotli chunks",
      imports: `import { createBrotliDecompress } from "node:zlib";`,
      cases: `const packed = Buffer.from("iwWAaGVsbG8sIHdvcmxkAw==", "base64");
const stream = createBrotliDecompress();
stream.on("data", (chunk) => log.push(chunk.toString()));
stream.write(packed.subarray(0, 6));
await new Promise((resolve) => stream.on("end", resolve).end(packed.subarray(6)));
log.push(stream.bytesWritten, stream instanceof createBrotliDecompress().constructor);`,
      expected: "hel,lo, world,16,true",
    },
    {
      name: "a Brotli dictionary and the errors of Brotli",
      imports: `import * as zlib from "node:zlib";`,
      cases: `${SHOW}const packed = Buffer.from("iwWAaGVsbG8sIHdvcmxkAw==", "base64");
const shared = Buffer.from("G7UA+I3UWM3M0XSb17v7FRo0CJOlBVEutFFgmYAiHF1jjB5impDHxJEks8zNXLQaSvx7pjqa+AA=", "base64");
const dictionary = Buffer.from("Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.");
show(() => zlib.brotliDecompressSync(shared, { dictionary }).toString().slice(120));
show(() => zlib.brotliDecompressSync(shared));
show(() => zlib.brotliDecompressSync(shared, { dictionary: "text" }));
show(() => zlib.brotliDecompressSync(packed.subarray(0, 9)));
show(() => zlib.brotliDecompressSync(Buffer.from([1, 2, 3, 4])));
show(() => zlib.brotliDecompressSync(Buffer.concat([packed, packed])));
show(() => zlib.brotliDecompressSync(packed, { maxOutputLength: 5 }));
show(() => zlib.createBrotliDecompress({ params: { 10000: 0 } }));
show(() => zlib.createBrotliDecompress({ params: { 0: 0, "00": 0 } }));
show(() => zlib.createBrotliDecompress({ params: { 5: 1 } }));
show(() => zlib.brotliDecompressSync(packed, { flush: zlib.constants.Z_FINISH }));`,
      expected:
        "ua. Duis aute irure dolor in reprehenderit in voluptate velit.,Error:ERR__ERROR_FORMAT_DICTIONARY:-12:Decompression failed,TypeError:ERR_INVALID_ARG_TYPE::The 'options.dictionary' property must be an instance of Buffer, TypedArray, DataView, or ArrayBuffer. Received type string ('text'),Error:Z_BUF_ERROR:-5:unexpected end of file,Error:Z_BUF_ERROR:-5:unexpected end of file,hello, world,RangeError:ERR_BUFFER_TOO_LARGE::Cannot create a Buffer larger than 5 bytes,RangeError:ERR_BROTLI_INVALID_PARAM::10000 is not a valid Brotli parameter,RangeError:ERR_BROTLI_INVALID_PARAM::00 is not a valid Brotli parameter,Error:ERR_ZLIB_INITIALIZATION_FAILED::Initialization failed,RangeError:ERR_OUT_OF_RANGE::The value of 'options.flush' is out of range. It must be >= 0 and <= 3. Received 4",
    },
    {
      name: "Brotli streams after a getter that throws and in an option that Node reads later",
      imports: `import { brotliDecompressSync } from "node:zlib";`,
      cases: `${SHOW}const packed = Buffer.from("iwWAaGVsbG8sIHdvcmxkAw==", "base64");
const throwing = {
  get dictionary() {
    throw new RangeError("read");
  },
};
const nested = {
  get chunkSize() {
    return brotliDecompressSync(packed).length + 100;
  },
};
show(() => brotliDecompressSync(packed, throwing));
show(() => brotliDecompressSync(packed, nested));`,
      expected: "RangeError:::read,hello, world",
    },
    {
      name: "Brotli compression, from a string and at each quality that the port has",
      imports: `import * as zlib from "node:zlib";`,
      cases: `const { promise, resolve } = Promise.withResolvers();
const text = "ΩΩLorem ipsum dolor sit amet, consectetur adipiscing elit. The time of the government.";
zlib.brotliCompress(text, (error, packed) => {
  log.push(error, packed.toString("base64"), zlib.brotliDecompressSync(packed).toString() === text);
  resolve();
});
await promise;
for (const quality of [4, 10]) {
  const params = {
    [zlib.constants.BROTLI_PARAM_QUALITY]: quality,
    [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
    [zlib.constants.BROTLI_PARAM_LGWIN]: 16,
  };
  log.push(zlib.brotliCompressSync(text.repeat(3), { params }).toString("base64"));
}`,
      expected:
        ",G1cA+I2E3ETrN4+0MAKHHIAk1rwttZtct3m94+99xEYM0iItgVmopLZGnHTYUSLZGdCtH8uPUsOCPdCTRW/2f7Cpq3LlAreMuQUC,true,4iAAgKhuKtv4B6UuLwyBHpYwRmC/9DhDyBhYPs8++7ZJhYz1KbI1m1jiiEq/kKwvJqd/EzHLkJWkF7CJBzyVcFHCXngliv2cXdk9nH02,4iAAv5FytZwtU5mc1U2vN/zi+UsNI7Cq2NjCLASWYvoMRdihiG3ty4ROvUweLRkj6YbYqxim38WYOqrQ+sBf7qMGr3YA",
    },
    {
      name: "a Brotli stream that flushes each chunk",
      imports: `import { BrotliCompress, constants, createBrotliCompress } from "node:zlib";`,
      cases: `const stream = createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 4 } });
const chunks = [];
stream.on("data", (chunk) => chunks.push(chunk));
stream.write("one one one one");
await new Promise((resolve) => stream.flush(resolve));
log.push(Buffer.concat(chunks).toString("hex"));
await new Promise((resolve) => stream.on("end", resolve).end("two"));
log.push(Buffer.concat(chunks).toString("hex"), stream.bytesWritten, stream instanceof BrotliCompress);`,
      expected: "0b07000024000a0860621d39c400,0b07000024000a0860621d39c40010000874776f03,18,true",
    },
    {
      name: "the errors of Brotli compression",
      imports: `import * as zlib from "node:zlib";`,
      cases: `${SHOW}show(() => zlib.createBrotliCompress({ params: { [zlib.constants.BROTLI_PARAM_DISABLE_LITERAL_CONTEXT_MODELING]: 2 } }));
show(() => zlib.createBrotliCompress({ params: { 10: 0 } }));
show(() => zlib.createBrotliCompress({ params: { 1: "4" } }));
show(() => zlib.brotliCompressSync("text", { flush: 4 }));
show(() => zlib.brotliCompressSync("text", { maxOutputLength: 5 }));
show(() => zlib.brotliCompressSync(4));`,
      expected:
        "Error:ERR_ZLIB_INITIALIZATION_FAILED::Initialization failed,RangeError:ERR_BROTLI_INVALID_PARAM::10 is not a valid Brotli parameter,TypeError:ERR_INVALID_ARG_TYPE::The 'options.params[key]' property must be of type number. Received type string ('4'),RangeError:ERR_OUT_OF_RANGE::The value of 'options.flush' is out of range. It must be >= 0 and <= 3. Received 4,RangeError:ERR_BUFFER_TOO_LARGE::Cannot create a Buffer larger than 5 bytes,TypeError:ERR_INVALID_ARG_TYPE::The 'buffer' argument must be of type string or an instance of Buffer, TypedArray, DataView, or ArrayBuffer. Received type number (4)",
    },
  ];
  const getFiles = (program: (typeof PROGRAMS)[number], expected = program.expected) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(`${program.imports}\nconst log = [];\n${program.cases}`, expected),
  });

  it.each(PROGRAMS)("runs $name", async (program) => {
    const result = await checkEntry(getFiles(program), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(PROGRAMS[4], "tick,script,,abc"), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it.each([
    [
      "the timer of AbortSignal.timeout",
      'AbortSignal.timeout(10).addEventListener("abort", () => {});\nzlib.gzip("a", () => {});',
    ],
    [
      "a message",
      'const { port1, port2 } = new MessageChannel();\nport1.onmessage = () => port1.close();\nport2.postMessage(1);\nzlib.gzip("a", () => {});',
    ],
  ])("stops where Node could finish zlib's work before or after %s", async (_name, text) => {
    const result = await checkModules({ "main.js": `import * as zlib from "node:zlib";\n${text}` });
    expect(result.message).toContain(
      "tla-ts can't tell when Node finishes zlib's work among other tasks",
    );
  });

  it.each([
    [
      'brotliCompressSync("a", { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })',
      "Node's Brotli quality 5, which it doesn't model yet",
    ],
    [
      'brotliCompressSync("a", { dictionary: input })',
      "Node's Brotli compression with a dictionary, which it doesn't model yet",
    ],
    ...["params", "dictionary"].map((option): [string, string] => [
      `brotliDecompressSync(input, { get ${option}() { zlib.createBrotliDecompress(); } })`,
      "Node's Brotli stream that another one's options create, which it doesn't model yet",
    ]),
    [
      "brotliDecompressSync(input, { params: { get 1() { zlib.createBrotliDecompress(); } } })",
      "Node's Brotli stream that another one's options create, which it doesn't model yet",
    ],
    ['zstdCompressSync("a")', "Node's zlib.ZstdCompress, which it doesn't model yet"],
    ['ZipEntry.createSync("a", input)', "Node's zlib ZIP archives, which it doesn't model yet"],
    [
      "gzip(input, () => {});\ninput[1] = 0",
      "Node's zlib input that changes before its callback, which it doesn't model yet",
    ],
  ])("stops at %s", async (use, name) => {
    const result = await checkModules({
      "main.js": `import * as zlib from "node:zlib";\nconst input = Buffer.from("abc");\nzlib.${use};`,
    });
    expect(result.message).toContain(`tla-ts can't run ${name}`);
  });

  it.each([
    ["an element", "input[1] = 0;\ninput[1] = 98;"],
    ["fill", "input.fill(0);\ninput.set([97, 98, 99, 100]);"],
    ["set", "input.set([0], 1);\ninput.set([98], 1);"],
    ["copyWithin", "input.copyWithin(0, 1);\ninput.set([97, 98, 99, 100]);"],
    ["sort", "input.sort((left, right) => right - left);\ninput.sort();"],
    ["reverse", "input.reverse();\ninput.reverse();"],
    ["a Buffer's write", 'input.write("z", 1);\ninput.write("b", 1);'],
    ["a Buffer's writeUInt16LE", "input.writeUInt16LE(0, 1);\ninput.writeUInt16LE(0x6362, 1);"],
    ["a Buffer's swap16", "input.swap16();\ninput.swap16();"],
    ["a Buffer's copy", 'Buffer.from("z").copy(input, 1);\nBuffer.from("b").copy(input, 1);'],
    ["Atomics", "Atomics.store(input, 1, 0);\nAtomics.store(input, 1, 98);"],
    ["an already resolved promise", "await 0;\ninput[1] = 0;\nawait 0;\ninput[1] = 98;"],
  ])("stops at input that %s changes and changes back before the callback", async (_name, text) => {
    const result = await checkModules({
      "main.js": `import { gzip } from "node:zlib";\nconst input = Buffer.from("abcd");\ngzip(input, () => {});\n${text}`,
    });
    expect(result.message).toContain(
      "tla-ts can't run Node's zlib input that changes before its callback, which it doesn't model yet",
    );
  });

  it.each([
    ["shrinks and grows", "buffer.resize(1);\nbuffer.resize(4);"],
    ["moves", "buffer.transfer();"],
    [
      "changes and changes back through a DataView",
      "const view = new DataView(buffer);\nview.setUint8(1, 1);\nview.setUint8(1, 0);",
    ],
    [
      "changes and changes back through a second view",
      "const view = new Uint8Array(buffer, 1, 1);\nview[0] = 1;\nview[0] = 0;",
    ],
  ])("stops at input whose ArrayBuffer %s before the callback", async (_name, text) => {
    const result = await checkModules({
      "main.js": `import { gzip } from "node:zlib";\nconst buffer = new ArrayBuffer(4, { maxByteLength: 8 });\ngzip(new Uint8Array(buffer, 0, 4), () => {});\n${text}`,
    });
    expect(result.message).toContain("Node's zlib input that changes before its callback");
  });

  it("runs writes that leave the input of a pending call as it is", async () => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import { gzip, gunzipSync } from "node:zlib";
const log = [];
const { promise, resolve } = Promise.withResolvers();
const buffer = new ArrayBuffer(8);
const view = new Uint8Array(buffer);
view.set([97, 98, 99]);
gzip(view.subarray(0, 3), (error, packed) => {
  view[1] = 122;
  log.push(gunzipSync(packed).toString(), view[1]);
  resolve();
});
view[1] = 98;
view[3] = 100;
view.fill(101, 4);
new DataView(buffer).setUint8(7, 102);
log.push(view.join("."), buffer.immutable);
await promise;
view[0] = 1;
log.push(view[0], buffer.transfer().byteLength);`,
        "97.98.99.100.101.101.101.102,,abc,122,1,8",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it.each([
    ["runs writes past", "view[3] = 100;", undefined],
    [
      "stops at a write that is undone in",
      "Atomics.add(view, 1, 1);\nAtomics.sub(view, 1, 1);",
      "Node's zlib input that changes before its callback",
    ],
  ])("%s the input of a pending call in a SharedArrayBuffer", async (_name, text, stop) => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import { gzip, gunzipSync } from "node:zlib";
const log = [];
const { promise, resolve } = Promise.withResolvers();
const view = new Uint8Array(new SharedArrayBuffer(4));
view.set([97, 98, 99]);
gzip(view.subarray(0, 3), (_error, packed) => {
  view[1] = 122;
  resolve(gunzipSync(packed).toString());
});
${text}
log.push(await promise, view[1]);`,
        "abc,122",
      ),
    };
    const result = await checkEntry(files, "main.js");
    expect(result.node).toBe(0);
    expect(result.message).toEqual(stop === undefined ? undefined : expect.stringContaining(stop));
  });

  it("leaves zlib out of a program that imports it and doesn't use it", async () => {
    const result = await checkModules(
      { "main.js": 'import { gzip } from "node:zlib";\nexport const isUnused = () => gzip;' },
      { isModule: true, isCodeReturned: true },
    );
    expect(result.message).toBeUndefined();
    expect(result.code).not.toContain("adler32");
  });
});

describe("runs Node's util module on a port of its C++ bindings", () => {
  const checkCases = (cases: string, count: number) =>
    checkImportCases('import util from "node:util";', cases, count);

  it("passes the number and string cases of Node's test-util-format", async () => {
    await checkCases(
      `const symbol = Symbol("foo");
check(util.format(), "");
check(util.format([]), "[]");
check(util.format([0]), "[ 0 ]");
check(util.format({ foo: 42 }), "{ foo: 42 }");
check(util.format("foo", "bar", "baz"), "foo bar baz");
check(util.format("foo", symbol), "foo Symbol(foo)");
check(util.format("%s", symbol), "Symbol(foo)");
check(util.format("%j", symbol), "undefined");
check(util.format("%d"), "%d");
check(util.format("%d", "42.0"), "42");
check(util.format("%d", -0.0), "-0");
check(util.format("%d", ""), "0");
check(util.format("%d", Symbol()), "NaN");
check(util.format("%d %d", 42), "42 %d");
check(util.format("%d", 1180591620717411303424n), "1180591620717411303424n");
check(util.format("%i", 1.5), "1");
check(util.format("%i", -0.5), "-0");
check(util.format("%i", ""), "NaN");
check(util.formatWithOptions({ numericSeparator: true }, "%i %d", 1180591620717411303424n, 12345678901234567890123n), "1_180_591_620_717_411_303_424n 12_345_678_901_234_567_890_123n");
check(util.format("%f", Math.PI), "3.141592653589793");
check(util.format("%f", 5n), "5");
check(util.format("%s", -0), "-0");
check(util.format("%s", { a: [1, 2, 3] }), "{ a: [Array] }");
check(util.format("%s", { toString() { return "Foo"; } }), "Foo");
check(util.format("%s", { toString: 5 }), "{ toString: 5 }");
check(util.format("%s", () => 5), "() => 5");
class Bar { abc = true; }
check(util.format("%s", new Bar()), "Bar { abc: true }");
class Foobar extends Array { aaa = true; }
check(util.format("%s", new Foobar(5)), "Foobar(5) [ <5 empty items>, aaa: true ]");
check(util.format("%s", { __proto__: null }), "[Object: null prototype] {}");
check(util.format("%j", "42"), '"42"');
check(util.format("%%s%s", "foo"), "%sfoo");
check(util.format("%s:%s:%s", "foo", "bar"), "foo:bar:%s");
check(util.format("%x", 1), "%x 1");`,
      33,
    );
  });

  it("passes Node's test-util-inherits", async () => {
    await checkCases(
      `const inherits = util.inherits;
function First() { this._a = "a"; }
First.prototype.a = function () { return this._a; };
function Second(value) { First.call(this); this._b = value; }
inherits(Second, First);
Second.prototype.b = function () { return this._b; };
const descriptor = Object.getOwnPropertyDescriptor(Second, "super_");
check(descriptor.value, First);
check([descriptor.enumerable, descriptor.configurable, descriptor.writable].join(), "false,true,true");
const second = new Second("b");
check(second.a() + second.b(), "ab");
check(second.constructor, Second);
function Third() { Second.call(this, "b"); this._c = "c"; }
Third.prototype.c = function () { return this._c; };
inherits(Third, Second);
check(new Third().a() + new Third().c(), "ac");
class Fourth { constructor() { Third.call(this); this._d = "d"; } d() { return this._d; } }
inherits(Fourth, Third);
check(Fourth.super_, Third);
check(new Fourth().b() + new Fourth().d(), "bd");
check(new Fourth() instanceof First, true);`,
      8,
    );
  });

  it("passes the cases of Node's test-util-promisify that read no host", async () => {
    await checkCases(
      `const promisify = util.promisify;
const custom = () => {};
const promised = () => {};
custom[promisify.custom] = promised;
check(promisify.custom, Symbol.for("nodejs.util.promisify.custom"));
check(promisify(custom), promised);
check(promisify(promisify(custom)), promised);
check(await promisify((callback) => callback(null, "foo", "bar"))(), "foo");
check(await promisify((callback) => callback())(), undefined);
check(await promisify((error, value, callback) => callback(error, value))(null, 42), 42);
check(await promisify((error, value, callback) => callback(error, value))(new Error("oops"), null).catch((error) => error.message), "oops");
const owner = {};
owner.run = promisify(function (callback) { callback(null, this === owner); });
check(await owner.run(), true);
const empty = promisify(function () {});
check(promisify(empty), empty);
const thrown = new Error("thrown");
check(await promisify(() => { throw thrown; })(1, 2, 3).catch((error) => error), thrown);`,
      10,
    );
  });

  it("tells the types of values apart as Node's types binding does", async () => {
    await checkCases(
      `import * as every from "node:util";
const values = {
  Arguments: (function () { return arguments; })(), Array: [], ArrayBuffer: new ArrayBuffer(1), AsyncFunction: async () => {},
  AsyncGenerator: async function* () {}, BigIntObject: Object(1n), BooleanObject: Object(true), DataView: new DataView(new ArrayBuffer(1)),
  Date: new Date(0), Error: new Error("x"), Function: () => {}, Generator: function* () {}, GeneratorObject: (function* () {})(),
  Map: new Map(), MapIterator: new Map().keys(), Namespace: every, Number: 1, NumberObject: Object(1), Object: {},
  Promise: Promise.resolve(), Proxy: new Proxy({}, { get: Reflect.get }), RegExp: /a/, Set: new Set(), SetIterator: new Set().values(),
  SharedArrayBuffer: new SharedArrayBuffer(1), StringObject: Object("s"), SymbolObject: Object(Symbol()), Uint8Array: new Uint8Array(1),
  WeakMap: new WeakMap(), WeakSet: new WeakSet(),
};
const expected = {
  isArgumentsObject: "Arguments", isArrayBuffer: "ArrayBuffer", isAsyncFunction: "AsyncFunction,AsyncGenerator", isBigIntObject: "BigIntObject",
  isBooleanObject: "BooleanObject", isDate: "Date", isExternal: "", isGeneratorFunction: "AsyncGenerator,Generator", isGeneratorObject: "GeneratorObject",
  isMap: "Map", isMapIterator: "MapIterator", isModuleNamespaceObject: "Namespace", isNativeError: "Error", isNumberObject: "NumberObject",
  isPromise: "Promise", isProxy: "Proxy", isRegExp: "RegExp", isSet: "Set", isSetIterator: "SetIterator", isSharedArrayBuffer: "SharedArrayBuffer",
  isStringObject: "StringObject", isSymbolObject: "SymbolObject", isWeakMap: "WeakMap", isWeakSet: "WeakSet",
  isAnyArrayBuffer: "ArrayBuffer,SharedArrayBuffer", isBoxedPrimitive: "BigIntObject,BooleanObject,NumberObject,StringObject,SymbolObject",
  isArrayBufferView: "DataView,Uint8Array", isDataView: "DataView", isTypedArray: "Uint8Array", isUint8Array: "Uint8Array", isInt8Array: "",
};
for (const name of Object.keys(expected)) check(Object.keys(values).filter((key) => util.types[name](values[key])).join(), expected[name]);
check([util.types.isProxy(process), util.types.isDate.name, util.types.isDate.length].join(), "false,,0");`,
      32,
    );
  });

  it("inspects objects, functions and options as Node does", async () => {
    await checkCases(
      `class Foo { constructor() { this.x = 1; } }
check(util.inspect({ a: { b: { c: { d: 1 } } } }), "{ a: { b: { c: [Object] } } }");
check(util.inspect([1, , 3]), "[ 1, <1 empty item>, 3 ]");
check(util.inspect(Object.assign([1], { x: 2, [Symbol("s")]: 3 })), "[ 1, x: 2, Symbol(s): 3 ]");
check(util.inspect({ get a() { return 1; }, set a(value) {} }, { getters: true }), "{ a: [Getter/Setter: 1] }");
check(util.inspect(class extends Foo {}), "[class (anonymous) extends Foo]");
check(util.inspect(async function* run() {}), "[AsyncGeneratorFunction: run]");
check(util.inspect(new Foo()), "Foo { x: 1 }");
check(util.inspect({ [util.inspect.custom]: (depth) => \`custom \${depth}\` }), "custom 2");
const circular = { name: "loop" };
circular.self = circular;
check(util.inspect(circular), "<ref *1> { name: 'loop', self: [Circular *1] }");
check(util.inspect({ b: 1, a: "x" }, { sorted: true, colors: true }), "{ a: \\x1B[32m'x'\\x1B[39m, b: \\x1B[33m1\\x1B[39m }");
check(util.inspect("a".repeat(30), { maxStringLength: 5 }), "'aaaaa'... 25 more characters");
check(util.inspect(Array.from({ length: 8 }, (_value, index) => index * 100)), "[\\n    0, 100, 200, 300,\\n  400, 500, 600, 700\\n]");
const error = new Error("x");
check(util.inspect(error), error.stack);
check(util.inspect((function () { return arguments; })(1, "a")), "[Arguments] { '0': 1, '1': 'a' }");`,
      14,
    );
  });

  it("inspects the contents of collections, promises and proxies as Node does", async () => {
    await checkCases(
      `check(util.inspect(new Map([[1, { a: 2 }], ["k", [1]]])), "Map(2) { 1 => { a: 2 }, 'k' => [ 1 ] }");
check(util.inspect(new Set([1, "a"])), "Set(2) { 1, 'a' }");
const entries = new Map([[1, 2], [3, 4]]).entries();
entries.next();
check(util.inspect(entries), "[Map Entries] { [ 3, 4 ] }");
check(util.inspect(new Map([[1, 2]]).values()), "[Map Iterator] { 2 }");
check(util.inspect(new Set([5]).entries()), "[Set Entries] { [ 5, 5 ] }");
check(util.inspect(new WeakSet()), "WeakSet { <items unknown> }");
check(util.inspect(Promise.resolve(3)), "Promise { 3 }");
check(util.inspect(new Promise(() => {})), "Promise { <pending> }");
const rejected = Promise.reject(4);
rejected.catch(() => {});
check(util.inspect(rejected), "Promise { <rejected> 4 }");
check(util.inspect(new Proxy({ a: 1 }, {})), "Proxy({ a: 1 })");
check(util.inspect(new Proxy({ a: 1 }, { get: Reflect.get }), { showProxy: true }), "Proxy [ { a: 1 }, { get: [Function: get] } ]");
const revocable = Proxy.revocable({}, {});
revocable.revoke();
check(util.inspect(revocable.proxy), "<Revoked Proxy>");
check(util.inspect(new Date(0)), "1970-01-01T00:00:00.000Z");
check(util.inspect(new Float64Array([1.5, -0])), "Float64Array(2) [ 1.5, -0 ]");`,
      14,
    );
  });

  it("wraps a deprecated function and gives one module by every name, as Node does", async () => {
    await checkCases(
      `import * as every from "util";
const old = function old(left, right) { return left; };
const wrapped = util.deprecate(old, "old() is deprecated", "MY001");
check([wrapped === old, wrapped.name, wrapped.length, Object.getPrototypeOf(wrapped) === old, wrapped.prototype === old.prototype].join(), "false,deprecated,2,true,true");
check(every.default, util);
check(every.format, util.format);
check(process.getBuiltinModule("util"), util);
check(util.TextEncoder, TextEncoder);
check(util.toUSVString("a\\ud800b"), "a\\ufffdb");`,
      6,
    );
  });

  it("styles text without a stream as Node's styleText does", async () => {
    await checkCases(
      `const style = (format, text) => util.styleText(format, text, { validateStream: false });
check(style("red", "a"), "\\u001b[31ma\\u001b[39m");
check(style(["bold", "underline"], "a"), "\\u001b[1m\\u001b[4ma\\u001b[24m\\u001b[22m");
check(style("none", "a"), "a");
check(style("dim", "x" + style("bold", "y") + "z"), "\\u001b[2mx\\u001b[1my\\u001b[22m\\u001b[2mz\\u001b[22m");
check(style("red", "\\u001b[39m a \\u001b[39m b"), "\\u001b[31m\\u001b[31m a \\u001b[31m b\\u001b[39m");
check(style("#f0a", "a"), "\\u001b[38;2;255;0;170ma\\u001b[39m");
check(style(["#102030", "bold"], "a"), "\\u001b[38;2;16;32;48m\\u001b[1ma\\u001b[22m\\u001b[39m");`,
      7,
    );
  });

  it("formats and inherits as jws and jwa do", async () => {
    await checkCases(
      `import { EventEmitter } from "node:events";
function DataStream(data) {
  EventEmitter.call(this);
  this.data = data;
}
util.inherits(DataStream, EventEmitter);
DataStream.prototype.write = function (part) { this.data = util.format("%s.%s", this.data, part); this.emit("data", part); };
const typeError = (template, ...values) => new TypeError(util.format.bind(util, template).apply(null, values));
const stream = new DataStream("eyJhbGciOiJIUzI1NiJ9");
const seen = [];
stream.on("data", (part) => seen.push(part));
stream.write("eyJzdWIiOiJhbGljZSJ9");
check(stream.data, "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhbGljZSJ9");
check(seen.join(), "eyJzdWIiOiJhbGljZSJ9");
check(typeError('"%s" is not a valid algorithm.', "HS1").message, '"HS1" is not a valid algorithm.');`,
      3,
    );
  });

  it("makes the loggers that Node's debuglog makes without NODE_DEBUG", async () => {
    await checkCases(
      `const attempt = (run) => { try { return String(run()); } catch (error) { return error.name; } };
check([util.debug === util.debuglog, util.debuglog.name, util.debuglog.length].join(), "true,debuglog,2");
const logger = util.debuglog("first");
check([logger.name, logger.length, logger.enabled, Object.keys(logger).join()].join(), "logger,0,false,enabled");
check(JSON.stringify(Object.getOwnPropertyDescriptor(logger, "enabled")), '{"enumerable":true,"configurable":true}');
check([logger(), logger("a"), logger("%s", 1), logger("%s", 1, 2, 3)].join(), ",,,");
let given = [];
const read = util.debuglog("second", (made) => { given.push(made.enabled); });
check([read.enabled, read("x"), given.length].join(), "false,,0");
const called = util.debuglog("third", (made) => { given.push(made.enabled, Object.keys(made).join()); });
check([called("x", 1, 2, 3), given.join("|"), called("x"), given.length, called.enabled].join(), ",false|enabled,,2,false");
check(attempt(() => typeof util.debuglog()), "function");
check(attempt(() => util.debuglog()("x")), "TypeError");
check(attempt(() => util.debuglog(Symbol("s")).enabled), "TypeError");
check(attempt(() => util.debuglog(5).enabled), "false");
check(attempt(() => util.debuglog({ toString: () => "o" })("x")), "undefined");`,
      11,
    );
  });

  it.each([
    ["util.parseArgs()", "tla-ts can't run Node's util.parseArgs, which it doesn't model yet"],
    ["util.isDeepStrictEqual({}, {})", "tla-ts can't run Node's util.isDeepStrictEqual, which"],
    ["util.getSystemErrorMap()", "tla-ts can't run Node's util.getSystemErrorMap, which"],
    ["util.getSystemErrorMessage(-1)", "tla-ts can't run Node's util.getSystemErrorMessage, which"],
    ["util.inspect(new ArrayBuffer(1))", "tla-ts can't run Node's util.inspect of an ArrayBuffer"],
    ['util.deprecate(() => {}, "old")()', "tla-ts can't run Node's process.emitWarning, which"],
    [
      "util.callbackify(() => Promise.reject(null))(() => {})",
      "tla-ts can't run Node's ERR_FALSY_VALUE_REJECTION, which",
    ],
    ['util["callback" + "ify"](async () => {})(() => {})', "tla-ts can't run the host's process"],
    ["util.promisify(1)", "tla-ts can't run a function of Node's built-in module on an argument"],
    ["util.inspect(util.parseArgs)", "tla-ts can't tell a proxy with every trap from its stand-in"],
  ])("stops at %s", async (use, message) => {
    const files = { "main.js": `import util from "node:util"; ${use}; await undefined;` };
    expect((await checkModules(files)).message).toContain(message);
  });
});

describe("encodes and compares a token's parts with Buffer, as jws does", () => {
  const getFiles = (expected: string) => ({
    "package.json": '{ "type": "module" }',
    "main.js": getMain(
      `const log = [];
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64").replace(/=/g, "").replace(/\\+/g, "-").replace(/\\//g, "_");
const token = [encode({ alg: "HS256", typ: "JWT" }), encode({ sub: "alice" })].join(".");
const parts = token.split(".");
const payload = JSON.parse(Buffer.from(parts[1], "base64").toString("utf8"));
const isEqual = (left, right) => {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
  return difference === 0;
};
log.push(token, payload.sub, isEqual(Buffer.from(parts[0]), Buffer.from(parts[0])), isEqual(Buffer.from("a"), Buffer.from("b")));
log.push(Buffer.alloc(4).byteOffset, Buffer.allocUnsafeSlow(100).byteOffset, Buffer.allocUnsafeSlow(8, 8).byteOffset);`,
      expected,
    ),
  });
  const LOG = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJhbGljZSJ9,alice,true,false,0,0,0";

  it("agrees with Node", async () => {
    const result = await checkEntry(getFiles(LOG), "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it("rejects another result", async () => {
    const result = await checkEntry(getFiles(LOG.replace("alice,true", "alice,false")), "main.js");
    expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
  });
});

describe("gives a module the part of Node's console that writes and makes tasks", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      `const log = [];
      const task = console.createTask("work");
      log.push(typeof console.log, console.log === console.log, console.log.name, console.log.length, task.run(() => 7), Object.keys(task).join(), task.run === console.createTask("other").run, task.run.name, task.run.length);
      console.error("warning", 1, true);
      log.push(...["timeStamp", "group", "groupCollapsed", "groupEnd"].map((name) => \`\${typeof console[name]}:\${console[name].name}:\${console[name].length}\`));
      console.timeStamp("mark", 1);
      console.group("group");
      console.groupCollapsed();
      console.groupEnd();`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    expect(
      (
        await checkModules(
          getFiles(
            "function,true,log,0,7,run,true,run,0,function:timeStamp:0,function:group:0,function:groupCollapsed:0,function:groupEnd:0",
          ),
        )
      ).message,
    ).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect(
      (
        await checkModules(
          getFiles(
            "function,true,log,0,7,run,true,run,1,function:timeStamp:0,function:group:0,function:groupCollapsed:0,function:groupEnd:0",
          ),
        )
      ).message,
    ).toContain(THREW);
  });

  it("writes a value that Node formats without running the program's code", async () => {
    const files = {
      "package.json": '{ "type": "module" }',
      "main.js": `const fail = () => { throw new Error("ran"); };
        class Item { name = "x"; #hidden = 1; get double() { return fail(); } }
        class Failure extends Error { code = 5; name = "Failure"; }
        const custom = Symbol.for("nodejs.util.inspect.custom");
        const nested = {
          a: { b: { c: { d: { [custom]: fail } } } }, list: [1, , "x"], when: new Date(5), run: fail,
          toString: fail, valueOf: fail, toJSON: fail, *[Symbol.iterator]() { fail(); },
          get read() { return fail(); }, get constructor() { return fail(); },
        };
        const loop = {};
        loop.self = loop;
        console.log({});
        console.log(nested, loop, [nested]);
        console.info(new Map([[{ k: 1 }, [1]]]), new Set([{}]));
        console.error(new Error("a", { cause: { reason: 1 } }), new Failure("b"), new AggregateError([new Error("c")]));
        console.warn("text", new Item(), Item, Math.max, Object.create(null));
        console.debug("100%", 5, null);
        console.group(nested);
        console.groupEnd();
        console.dir(nested);
        console.dirxml(nested, 1);
        console.trace("here", nested);
        console.table([{ a: 1, b: { c: nested } }]);
        console.table(5);
        console.assert(true, "%s", nested);
        console.assert(false, nested);
        console.assert(false);
        console.count();
        console.count("x");
        console.countReset("x");
        console.time("t");
        console.timeLog("t", nested);
        console.timeEnd("t");
        console.clear();`,
    };
    const result = await checkEntry(files, "main.js");
    expect([result.node, result.message]).toEqual([0, undefined]);
  });

  it.each([
    "console.log({ CUSTOM });",
    "console.log(new (class { CUSTOM })());",
    "console.log({ a: { b: { c: { CUSTOM } } } });",
    "console.log(new Map([[{ CUSTOM }, 1]]));",
    "console.log(new Set([{ CUSTOM }]));",
    'console.log(new Error("a", { cause: { CUSTOM } }));',
    "console.log(new AggregateError([{ CUSTOM }]));",
    "console.log([new (class { get [Symbol.toStringTag]() {} })()]);",
    "console.log(new (class { static get name() {} })());",
    "console.log(class { static get name() {} });",
    'console.log("%s", { toString() {} });',
    "console.log(new (class extends Map { get size() {} })());",
    "console.log(new (class extends Set { *[Symbol.iterator]() {} })());",
    "console.log(new (class extends Error { get name() {} })());",
    "const error = new Error(); error.message = { toString() {} }; console.log(error);",
    "console.log(new (class extends RegExp { get flags() {} })('a'));",
    "console.log(new Proxy({}, {}));",
    "console.log(Object.create(new Proxy({}, {})));",
    "Error.prepareStackTrace = () => {}; console.log(new Error());",
    "Error.prepareStackTrace = () => {}; console.trace();",
    'console.group("%s", { toString() {} });',
    'console.assert(false, "%s", { toString() {} });',
    "console.count({ toString() {} });",
    "console.count(Symbol());",
    "console.timeLog({ toString() {} });",
    'console.timeLog("a", { CUSTOM });',
    "console.table([{ get a() {} }]);",
    "console.table(5, 5);",
    "console.dir(1, { get depth() {} });",
  ])("stops at a write that runs the program's code, or throws, in %s", async (code) => {
    const source = code.replace("CUSTOM", '[Symbol.for("nodejs.util.inspect.custom")]() {}');
    expect((await checkModules({ "main.js": source })).message).toContain(
      "tla-ts can't write a value to the host's console where Node runs the program's code to format it",
    );
  });

  it("stops at another method", async () => {
    expect((await checkModules({ "main.js": "console.profile();" })).message).toContain(
      "tla-ts can't use the host's console other than to write and createTask",
    );
  });

  it.each([
    "typeof task.run.prototype",
    "Reflect.ownKeys(task.run)",
    "new task.run(() => 1)",
    "task.run.call(task, () => 1)",
    "String(task.run)",
  ])("stops at %s", async (use) => {
    expect(
      (await checkModules({ "main.js": `const task = console.createTask("work"); ${use};` }))
        .message,
    ).toContain("tla-ts can't run the host's console task's run");
  });
});

describe("compiles CommonJS modules as Node loads them", () => {
  const getFiles = (main: string, expected: string) => ({
    "package.json": "{}",
    "main.js": `const log = [];
      ${main}
      const result = log.join();
      if (result !== "${expected}") throw new Error(result);`,
    "counter.js": "let count = 0; exports.next = () => ++count;",
    "a.js": `exports.__esModule = true;
      exports.name = "a";
      const b = require("./b.js");
      exports.fromB = b.seen;`,
    "b.js": `const a = require("./a.js");
      module.exports = { seen: a.name + ":" + a.fromB };`,
    "throws.js": `globalThis.loads = (globalThis.loads || 0) + 1;
      throw new Error("load " + globalThis.loads);`,
    "plain.js": `exports.name = "plain"; require("./reads-plain.js");`,
    "reads-plain.js": `require("./plain.js");`,
  });

  describe("runs each module once, with its exports as this, and requires again after a throw", () => {
    const main = `const counter = require("./counter.js");
      const again = require("./counter");
      log.push(counter === again, counter.next(), again.next(), this === exports, __filename.endsWith("main.js"));
      try { require("./throws.js"); } catch (error) { log.push(error.message); }
      try { require("./throws.js"); } catch (error) { log.push(error.message); }`;

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getFiles(main, "true,1,2,true,true,load 1,load 2"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModules(getFiles(main, "true,1,2,true,true,load 1,load 1"))).message,
      ).toContain(THREW);
    });
  });

  describe("runs a module whose code names arguments only as a property", () => {
    const getInnerFiles = (expected: string) => ({
      ...getFiles(
        'const fields = require("./fields.js");\n      log.push(fields.arguments, fields.kind);',
        expected,
      ),
      "fields.js": `const node = { arguments: [1, 2] };
        exports.arguments = node.arguments.length;
        exports.kind = typeof node.arguments;`,
    });

    it("agrees with Node", async () => {
      expect((await checkModules(getInnerFiles("2,object"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getInnerFiles("2,undefined"))).message).toContain(THREW);
    });
  });

  it("stops at a module that reads the arguments of the function that Node wraps it in", async () => {
    expect(
      (
        await checkModules({
          ...getFiles('log.push(require("./count.js"));', "5"),
          "count.js": "module.exports = arguments.length;",
        })
      ).message,
    ).toContain(
      "tla-ts can't read the arguments of the function that Node wraps a CommonJS module in",
    );
  });

  describe("requires Node's util, which is an ordinary object", () => {
    const main = `const util = require("util");
      log.push(util === require("node:util"), util.TextEncoder === TextEncoder, new util.TextEncoder().encode("é").length);`;

    it("agrees with Node", async () => {
      expect((await checkModules(getFiles(main, "true,true,2"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles(main, "true,true,1"))).message).toContain(THREW);
    });

    it("reads, spreads and changes its properties as Node does", async () => {
      const files = getFiles(
        `const util = require("util");
      log.push("TextEncoder" in util, Object.keys(util).length, Reflect.ownKeys(util).length, Object.keys({ ...util }).length);
      log.push(Object.getPrototypeOf(util) === Object.prototype);
      util.extra = 1;
      Object.defineProperty(util, "hidden", { value: 2 });
      delete util.inherits;
      log.push(util.extra + util.hidden, "inherits" in util, require("util").inherits);
      const encoder = TextEncoder;
      globalThis.TextEncoder = class {};
      log.push(util.TextEncoder === encoder);`,
        "true,38,38,38,true,3,false,,true",
      );
      const result = await checkEntry(files, "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });
  });

  it.each([
    ["2,true,[ 1 ]", 0, undefined],
    ["1,true,[ 1 ]", 1, expect.stringContaining(THREW)],
  ])(
    "gives one TextEncoder to a module that reads no more of util and one that does: %s",
    async (expected, status, message) => {
      const files = {
        ...getFiles(
          `const encode = require("./encode.js");
      const util = require("util");
      log.push(encode("é").length, encode.TextEncoder === util.TextEncoder, util.inspect([1]));`,
          expected,
        ),
        "encode.js": `var util = require("util"), encoder = new util.TextEncoder();
      module.exports = (text) => encoder.encode(text);
      module.exports.TextEncoder = util.TextEncoder;`,
      };
      const result = await checkEntry(files, "main.js");
      expect([result.node, result.message]).toEqual([status, message]);
    },
  );

  describe("requires Node's crypto and stream", () => {
    const main = `const crypto = require("crypto");
      const stream = require("stream");
      log.push(typeof crypto, typeof stream, crypto === require("node:crypto"), stream === require("node:stream"));`;

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getFiles(main, "object,function,true,true"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles(main, "object,object,true,true"))).message).toContain(
        THREW,
      );
    });

    it.each([
      ["typeof crypto.createHash", "function"],
      ['"Readable" in crypto', "false"],
      ["Object.keys(crypto).length", "73"],
      ["Reflect.ownKeys(crypto).length", "77"],
      ["Object.getPrototypeOf(crypto) === Object.prototype", "true"],
      ['Object.defineProperty(crypto, "x", { value: 1 }).x', "1"],
      ["(crypto.x = 1, crypto.x)", "1"],
      ['[delete crypto.createHash, "createHash" in crypto]', "true,false"],
      ["Object.keys({ ...crypto }).length", "73"],
      ["crypto.constants.RSA_PKCS1_PADDING", "1"],
    ])("agrees with Node at a use of crypto: %s", async (use, expected) => {
      const files = getFiles(
        `const crypto = require("crypto");\n      log.push(String(${use}));`,
        expected,
      );
      const result = await checkEntry(files, "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("stops at a crypto that no file names", async () => {
      const source = 'const crypto = require(["cry", "pto"].join("")); crypto.createHash;';
      expect((await checkModules(getFiles(source, ""))).message).toContain(
        "tla-ts can't run the host's crypto",
      );
    });

    it.each([
      ["stream.createHash", "undefined"],
      ['"Readable" in stream', "true"],
      ["Object.keys(stream)", STREAM_KEYS],
      ["Reflect.ownKeys(stream)", `length,name,prototype,${STREAM_KEYS}`],
      ['Object.getPrototypeOf(stream) === require("events")', "true"],
      ['Object.defineProperty(stream, "x", { value: 1 }).x', "1"],
      ["(stream.x = 1, stream.x)", "1"],
      ['[delete stream.Readable, "Readable" in stream]', "true,false"],
      ["Object.keys({ ...stream }).length", "23"],
      ["JSON.stringify(stream)", "undefined"],
      ["stream()", "Cannot read properties of undefined (reading '_events')"],
      ['new stream() instanceof require("events")', "true"],
    ])("agrees with Node at a use of stream: %s", async (use, expected) => {
      const files = getFiles(
        `const stream = require("stream");
      try {
        log.push(String(${use}));
      } catch (error) {
        log.push(error.message);
      }`,
        expected,
      );
      const result = await checkEntry(files, "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });
  });

  describe("makes an AsyncLocalStorage, which stops where the code uses more than its methods", () => {
    const main = `const Storage = require("async_hooks").AsyncLocalStorage;
      const storage = new Storage();
      log.push(typeof Storage, typeof storage, Storage === require("node:async_hooks").AsyncLocalStorage, storage !== new Storage());`;

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getFiles(main, "function,object,true,true"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles(main, "function,object,true,false"))).message).toContain(
        THREW,
      );
    });

    it.each([
      "storage.withScope(1)",
      "storage.getStore.call({})",
      "Storage.snapshot().prototype",
      "Object.keys(storage)",
      "Object.getPrototypeOf(storage)",
      "JSON.stringify(storage)",
      "Object.prototype.toString.call(storage)",
      "storage instanceof Storage",
      "({}) instanceof Storage",
      "storage instanceof Object",
      "Storage.prototype",
      "Storage.name",
      "Reflect.construct(Storage, [], Object)",
      "new (class extends Storage {})()",
      "Storage()",
    ])("stops at %s", async (use) => {
      expect(
        (
          await checkModules(
            getFiles(
              `const Storage = require("async_hooks").AsyncLocalStorage; const storage = new Storage(); ${use};`,
              "",
            ),
          )
        ).message,
      ).toContain("tla-ts can't run the host's AsyncLocalStorage");
    });
  });

  describe("stops where the code uses AsyncResource other than to make its objects", () => {
    it.each([
      "({}) instanceof AsyncResource",
      "AsyncResource.prototype",
      "AsyncResource.bind",
      '"name" in AsyncResource',
      "Object.keys(AsyncResource)",
      'Object.getOwnPropertyDescriptor(AsyncResource, "name")',
      "Object.getPrototypeOf(AsyncResource)",
      "AsyncResource.x = 1",
      "delete AsyncResource.name",
      "JSON.stringify({ AsyncResource })",
      'AsyncResource("t")',
      'Reflect.construct(AsyncResource, ["t"], Object)',
      'new (class extends AsyncResource {})("t")',
    ])("stops at %s", async (use) => {
      expect(
        (
          await checkModules(
            getFiles(`const { AsyncResource } = require("async_hooks"); ${use};`, ""),
          )
        ).message,
      ).toContain("tla-ts can't run the host's AsyncResource");
    });
  });

  describe("runs an AsyncResource's methods as Node does, and stops at every other use", () => {
    const main = `const { AsyncResource } = require("async_hooks");
      const resource = new AsyncResource("t");
      log.push(resource.runInAsyncScope.name, resource.runInAsyncScope.length, resource.emitDestroy.name, resource.emitDestroy.length);
      log.push(resource.runInAsyncScope(function (a, b) { return [this.tag, a, b].join("-"); }, { tag: "t" }, 1, 2), resource.emitDestroy() === resource);
      log.push(resource.runInAsyncScope === new AsyncResource("u").runInAsyncScope);`;

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getFiles(main, "runInAsyncScope,2,emitDestroy,0,t-1-2,true,true")))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModules(getFiles(main, "runInAsyncScope,1,emitDestroy,0,t-1-2,true,true")))
          .message,
      ).toContain(THREW);
    });

    it.each([
      "resource.runInAsyncScope.prototype",
      "Object.keys(resource.emitDestroy)",
      "Object.getPrototypeOf(resource.runInAsyncScope)",
      "resource.runInAsyncScope.call(resource, () => 1)",
      "String(resource.emitDestroy)",
      "resource.runInAsyncScope.call({}, () => 1)",
      "Reflect.apply(resource.emitDestroy, {}, [])",
    ])("stops at %s", async (use) => {
      expect(
        (
          await checkModules(
            getFiles(
              `const { AsyncResource } = require("async_hooks"); const resource = new AsyncResource("t"); ${use};`,
              "",
            ),
          )
        ).message,
      ).toContain("tla-ts can't run the host's AsyncResource");
    });
  });

  describe("gives a module in a cycle the exports so far of the module that requires it", () => {
    const main = `const a = require("./a.js");
      log.push(a.name, a.fromB);`;

    it("agrees with Node", async () => {
      expect((await checkModules(getFiles(main, "a,a:undefined"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles(main, "a,a:a"))).message).toContain(THREW);
    });

    it("stops where Node gives a cycle's exports a prototype of its own", async () => {
      expect((await checkModules(getFiles('require("./plain.js");', ""))).message).toContain(
        "tla-ts can't give the exports of a CommonJS module in a cycle",
      );
    });
  });

  describe("reads Node's process.env as the process that compiles has it", () => {
    const main = (
      path: string,
    ) => `const mode = process.env.TLA_TS_UNSET === "production" ? require("./missing.js") : require("./counter.js");
      log.push(typeof process, process.env.PATH === ${JSON.stringify(path)}, process.env.TLA_TS_UNSET, mode.next());`;

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getFiles(main(process.env.PATH ?? ""), "object,true,,1"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles(main("/"), "object,true,,1"))).message).toContain(THREW);
    });

    it("reads process.nextTick", async () => {
      const read = "log.push(typeof process.nextTick);";
      expect((await checkModules(getFiles(read, "function"))).message).toBeUndefined();
      expect((await checkModules(getFiles(read, "undefined"))).message).toContain(THREW);
    });

    it("stops at another use of process", async () => {
      expect((await checkModules(getFiles("log.push(typeof process.on);", ""))).message).toContain(
        "tla-ts can't run the host's process",
      );
    });
  });

  describe("stops at the module object and require only where the code uses more of them", () => {
    const main = `function load() { return module[("require" + log.length).slice(0, 7)]("timers"); }
      log.push(typeof module, typeof require, typeof load, require("./counter.js").next());`;

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getFiles(main, "object,function,function,1"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getFiles(main, "object,object,function,1"))).message).toContain(
        THREW,
      );
    });

    it("stops where the code runs", async () => {
      expect(
        (await checkModules(getFiles(`${main} load();`, "object,function,function,1"))).message,
      ).toContain("tla-ts can't use a CommonJS module's module");
    });
  });

  describe("gives an ES module a CommonJS module's exports as its default export", () => {
    const getImporting = (expected: string) => ({
      ...getFiles("", ""),
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import counter from "./counter.cjs";
        import again from "./counter.cjs";
        import "./side.cjs";
        import { order } from "./order.js";
        const log = [counter === again, counter.next(), again.next(), order];`,
        expected,
      ),
      "counter.cjs": 'let count = 0; exports.next = () => ++count; globalThis.order = "counter";',
      "side.cjs": 'globalThis.order += ",side";',
      "order.js": "export const order = globalThis.order;",
    });

    it("agrees with Node", async () => {
      expect((await checkModules(getImporting("true,1,2,counter,side"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModules(getImporting("true,1,2,side,counter"))).message).toContain(THREW);
    });

    it("fails as Node does at an import of a name its lexer doesn't find", async () => {
      expect(
        (
          await checkModules({
            "main.js": 'import { hidden } from "./counter.cjs";',
            "counter.cjs": 'const name = "hidden"; exports[name] = 1;',
          })
        ).message,
      ).toContain(THREW);
    });
  });

  describe("requires an ES module as Node does", () => {
    const getRequiring = (expected: string) => ({
      ...getFiles(
        `const withDefault = require("./with-default.mjs");
        const again = require("./with-default.mjs");
        const named = require("./named.mjs");
        log.push(withDefault === again, Object.keys(withDefault).join("|"), withDefault.__esModule, withDefault.default(), Object.prototype.toString.call(withDefault));
        log.push(Object.keys(named).join("|"), named.__esModule, require("./whole.mjs"));
        try { require("./throws.mjs"); } catch (error) { log.push(error.message); }`,
        expected,
      ),
      "with-default.mjs": 'export default function () { return "d"; } export const x = 1;',
      "named.mjs": "export const y = 2; export const z = 3;",
      "whole.mjs": 'const value = "whole"; export { value as "module.exports" };',
      "throws.mjs": 'throw new Error("esm failed");',
    });

    it("agrees with Node", async () => {
      expect(
        (
          await checkModules(
            getRequiring("true,__esModule|default|x,true,d,[object Module],y|z,,whole,esm failed"),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkModules(
            getRequiring("true,default|x,true,d,[object Module],y|z,,whole,esm failed"),
          )
        ).message,
      ).toContain(THREW);
    });

    it("stops at a module that awaits at its top level, where Node throws", async () => {
      expect(
        (
          await checkModules({
            ...getFiles('require("./waits.mjs");', ""),
            "waits.mjs": "await null;",
          })
        ).message,
      ).toContain("tla-ts can't require an ES module that awaits");
    });
  });

  // https://github.com/aidenybai/tla-ts/issues/3730
  describe("goes on with the modules that import one that catches the error of a require", () => {
    const getCatching = (body: string, expected: string) => ({
      "package.json": '{ "type": "module" }',
      "main.js": `import "./log.js";
        ${body}
        const result = log.join();
        if (result !== "${expected}") throw new Error(result);`,
      "log.js": "globalThis.log = [];",
      "throws.mjs": 'log.push("loads"); throw new Error("failed");',
      "catches.cjs": `try { require("./throws.mjs"); } catch (error) { log.push(error.message); }
        exports.name = "caught";`,
      "imports.js": 'import { name } from "./catches.cjs"; log.push(name); export { name };',
      "awaits.js": 'import { name } from "./catches.cjs"; await null; log.push(name);',
      "twice.cjs": `require("./catches.cjs");
        try { require("./throws.mjs"); } catch (error) { log.push(error.message); }`,
      "left.js": `import { right } from "./right.js"; import { name } from "./catches.cjs";
        export function getName() { return name; } log.push(right);`,
      "right.js":
        'import { getName } from "./left.js"; export const right = "right-" + typeof getName;',
      "fails-in-a-cycle.mjs": 'import "./cycles.mjs"; throw new Error("cycle");',
      "cycles.mjs": 'import "./fails-in-a-cycle.mjs"; log.push("cycles");',
      "catches-a-cycle.cjs": `try { require("./fails-in-a-cycle.mjs"); } catch (error) { log.push(error.message); }
        try { require("./cycles.mjs"); } catch (error) { log.push(error.message); }`,
    });

    it.each([
      ["once", 'import "./imports.js";', "loads,failed,caught"],
      [
        "at a second require",
        'import "./twice.cjs"; import "./imports.js";',
        "loads,failed,failed,caught",
      ],
      ["where an importer awaits", 'import "./awaits.js";', "loads,failed,caught"],
      [
        "where the importers form a cycle",
        'import { getName } from "./left.js"; log.push(getName());',
        "loads,failed,right-function,caught",
      ],
      [
        "where a cycle fails",
        'import "./catches-a-cycle.cjs"; import "./imports.js";',
        "cycles,cycle,cycle,loads,failed,caught",
      ],
      [
        "where an import() then fails too",
        'import "./imports.js"; try { await import("./throws.mjs"); } catch (error) { log.push(error.message); }',
        "loads,failed,caught,failed",
      ],
    ])("%s", async (_name, body, expected) => {
      expect((await checkModules(getCatching(body, expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const result = await checkModules(getCatching('import "./imports.js";', "loads,failed"));
      expect(result.message).toContain(THREW);
    });
  });

  describe("loads a JSON file for an import of type json and a require, sharing its value", () => {
    const getJson = (expected: string) => ({
      ...getFiles("", ""),
      "package.json": '{ "type": "module" }',
      "data.json": '\ufeff{"a": [1, 2], "__proto__": 3}',
      "main.js": getMain(
        `import data from "./data.json" with { type: "json" };
        import * as ns from "./data.json" with { type: "json" };
        import { fromRequire } from "./reader.cjs";
        const log = [JSON.stringify(data), Object.keys(ns).join(), fromRequire === data, Object.getOwnPropertyNames(data).join()];`,
        expected,
      ),
      "reader.cjs": 'exports.fromRequire = require("./data.json");',
    });

    it("agrees with Node", async () => {
      expect(
        (await checkModules(getJson('{\\"a\\":[1,2],\\"__proto__\\":3},default,true,a,__proto__')))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModules(getJson('{\\"a\\":[1,2],\\"__proto__\\":3},default,false,a,__proto__')))
          .message,
      ).toContain(THREW);
    });

    describe("throws a SyntaxError at a JSON file that JSON.parse rejects, as Node does", () => {
      const getInvalid = (expected: string) => ({
        "main.js": getMain(
          `import { read } from "./reader.cjs";
          const log = [read()];
          try {
            await import("./invalid.json", { with: { type: "json" } });
            log.push("loaded");
          } catch (error) {
            log.push(error.constructor === SyntaxError);
          }`,
          expected,
        ),
        "reader.cjs": `exports.read = () => {
          try {
            require("./invalid.json");
            return "loaded";
          } catch (error) {
            return error.constructor === SyntaxError;
          }
        };`,
        "invalid.json": "{ notJson: 0 }",
      });

      it("agrees with Node", async () => {
        expect((await checkModules(getInvalid("true,true"))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkModules(getInvalid("true,loaded"))).message).toContain(THREW);
      });
    });

    it("fails as Node does at an import of JSON without its type", async () => {
      expect(
        (await checkModules({ "main.js": 'import data from "./data.json";', "data.json": "1" }))
          .message,
      ).toContain(THREW);
    });
  });

  describe("gives an ES module the names that Node's lexer finds a CommonJS module exports", () => {
    const getNamed = (expected: string) => ({
      ...getFiles("", ""),
      "package.json": '{ "type": "module" }',
      "main.js": getMain(
        `import * as ns from "./lib.cjs";
        import lib, { a, b, later, thrower, "module.exports" as whole } from "./lib.cjs";
        import { c, d } from "./reexport.cjs";
        export * from "./reexport.cjs";
        import * as self from "./main.js";
        const log = [Object.keys(ns).join("|"), a, b, later, thrower, whole === lib, lib.notListed, c, d, Object.keys(self).join("|")];`,
        expected,
      ),
      "lib.cjs": `exports.a = 1;
        module.exports.b = 2;
        Object.defineProperty(exports, "thrower", { enumerable: true, get: function () { return x.thrower; } });
        exports.notListed2 = 0;
        if (false) exports.later = 3;
        const name = "notListed"; exports[name] = 4;`,
      "reexport.cjs": 'module.exports = require("./inner.cjs");',
      "inner.cjs": 'exports.c = "C"; exports.d = "D";',
    });

    it("agrees with Node", async () => {
      expect(
        (
          await checkModules(
            getNamed(
              "a|b|default|later|module.exports|notListed2|thrower,1,2,,,true,4,C,D,c|d|module.exports",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkModules(
            getNamed(
              "a|b|default|later|module.exports|notListed2|thrower,1,2,3,,true,4,C,D,c|d|module.exports",
            ),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  it("stops at a module object's property other than exports", async () => {
    expect((await checkModules(getFiles("log.push(module.id);", "."))).message).toContain(
      "tla-ts can't use a CommonJS module's module",
    );
  });
});

describe("names a function that a CommonJS module assigns to exports as V8 infers it", () => {
  const getFiles = (expected: string) => ({
    "main.js": getMain(
      'import state from "./state.cjs";\nconst log = [state.useState(0)];',
      expected,
    ),
    "state.cjs": `exports.useState = function (initial) {
      return new Error("x").stack.split("\\n")[1].trim().split(" (")[0];
    };`,
  });

  it("agrees with Node", async () => {
    expect((await checkModules(getFiles("at exports.useState"))).message).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect((await checkModules(getFiles("at useState"))).message).toContain(THREW);
  });
});

describe("loads each kind of file as Node does", () => {
  const LIBRARIES = ["ts", "mts", "cts", "js", "mjs", "cjs"];
  const isModuleKind = (extension: string, type: string) =>
    extension.startsWith("m") || (!extension.startsWith("c") && type === "module");
  const getLibrary = (extension: string, type: string) => {
    const annotation = extension.endsWith("ts") ? ": string" : "";
    const value = `const kind${annotation} = "${extension}";`;
    return isModuleKind(extension, type)
      ? `${value}\nexport { kind };\nexport const where = typeof import.meta.url;\n`
      : `${value}\nexports.kind = kind;\nexports.where = typeof __filename;\n`;
  };
  const getEntry = (extension: string, type: string, expected: string) => {
    const isModule = isModuleKind(extension, type);
    const loads = LIBRARIES.map((library, index) =>
      isModule
        ? `import { kind as kind${index}, where as where${index} } from "./${library}.${library}";`
        : `const { kind: kind${index}, where: where${index} } = require("./${library}.${library}");`,
    );
    const values = LIBRARIES.map((_value, index) => `kind${index} + where${index}`).join(", ");
    const self = isModule ? "typeof import.meta.filename" : "typeof __dirname";
    return `${loads.join("\n")}\nconst result = [${values}, ${self}].join();\nif (result !== "${expected}") throw new Error(result);\n`;
  };
  const getFiles = (entry: string, type: string, expected: string) => ({
    "package.json": `{ "type": "${type}" }`,
    ...Object.fromEntries(
      LIBRARIES.map((library) => [`${library}.${library}`, getLibrary(library, type)]),
    ),
    [`main.${entry}`]: getEntry(entry, type, expected),
  });
  const EXPECTED = [...LIBRARIES.map((library) => `${library}string`), "string"].join();

  describe.each(["module", "commonjs"])("in a package of type %s", (type) => {
    describe.each(LIBRARIES)("from an entry of .%s", (entry) => {
      it("agrees with Node", async () => {
        const result = await checkEntry(getFiles(entry, type, EXPECTED), `main.${entry}`);
        expect([result.node, result.message]).toEqual([0, undefined]);
      });

      it("rejects another result", async () => {
        const result = await checkEntry(getFiles(entry, type, "wrong"), `main.${entry}`);
        expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
      });
    });
  });

  describe("loads the TypeScript file that tsc compiles to the .js file that an import names", () => {
    const check = (kind: string) =>
      checkEntry(
        {
          "package.json": '{ "type": "module" }',
          "lib.ts": 'export const kind: string = "ts";',
          "main.ts": `import { kind } from "./lib.js";\nif (kind !== "${kind}") throw new Error(kind);\n`,
        },
        "main.ts",
      );

    it("runs the program, where Node itself finds no lib.js", async () => {
      const result = await check("ts");
      expect([result.node, result.message]).toEqual([1, undefined]);
    });

    it("reports the program's throw", async () => {
      expect((await check("js")).message).toContain(THREW);
    });
  });

  describe("loads the .js file that a JavaScript file's import names beside a TypeScript file of its name", () => {
    const check = (kind: string) =>
      checkEntry(
        {
          "package.json": '{ "type": "module" }',
          "lib.ts": 'export const kind: string = "ts";',
          "lib.js": 'export const kind = "js";',
          "main.js": `import { kind } from "./lib.js";\nif (kind !== "${kind}") throw new Error(kind);\n`,
        },
        "main.js",
      );

    it("agrees with Node", async () => {
      const result = await check("js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("reports the program's throw", async () => {
      expect((await check("ts")).message).toContain(THREW);
    });
  });

  it("stops at a TypeScript file's import of a .js file beside a TypeScript file of its name", async () => {
    const result = await checkEntry(
      {
        "package.json": '{ "type": "module" }',
        "lib.ts": 'export const kind: string = "ts";',
        "lib.js": 'export const kind = "js";',
        "main.ts": 'import { kind } from "./lib.js";\nif (kind !== "js") throw new Error(kind);\n',
      },
      "main.ts",
    );
    expect([result.node, result.message]).toEqual([
      0,
      expect.stringContaining(
        "tla-ts can't read the types of a module that Node loads from another file than TypeScript reads",
      ),
    ]);
  });

  describe("runs a TypeScript file of no module syntax as CommonJS", () => {
    const getInnerFiles = (expected: string) => ({
      "main.ts": `const kinds: string = [typeof process, typeof performance, typeof crypto, typeof Buffer, typeof require, typeof module, typeof __filename, this === module.exports].join();\nif (kinds !== "${expected}") throw new Error(kinds);\n`,
    });

    it("agrees with Node", async () => {
      const result = await checkEntry(
        getInnerFiles("object,object,object,function,function,object,string,true"),
        "main.ts",
      );
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another result", async () => {
      const result = await checkEntry(
        getInnerFiles(
          "undefined,undefined,undefined,undefined,undefined,undefined,undefined,false",
        ),
        "main.ts",
      );
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });
  });

  // Node's type stripping rejects syntax that it can't strip, which JavaScript runs.
  describe.each([
    [
      "a with statement",
      "const o = { a: 1 };\nwith (o) { a; }\n",
      "The 'with' statement is not supported",
    ],
    [
      "a function that an if declares",
      "const x = 1;\nif (x) function f() {}\n",
      "Declaration is not allowed",
    ],
  ])("rejects %s in TypeScript as Node does", (_value, code, message) => {
    it("agrees with Node", async () => {
      const result = await checkEntry({ "main.js": code }, "main.js");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another result", async () => {
      const result = await checkEntry({ "main.ts": code }, "main.ts");
      expect([result.node, result.status, result.message]).toEqual([
        1,
        "stopped",
        expect.stringContaining(message),
      ]);
    });
  });
});

describe("runs process.nextTick in Node's order", () => {
  const MIXED = `log.push("top");
setTimeout(() => log.push("timeout"), 0);
Promise.resolve().then(() => { log.push("m1"); process.nextTick(() => log.push("t3")); }).then(() => log.push("m2"));
process.nextTick(() => { log.push("t1"); process.nextTick(() => log.push("t4")); Promise.resolve().then(() => log.push("m3")); });
process.nextTick(() => log.push("t2"));
queueMicrotask(() => log.push("m4"));
`;
  const MAIN = `log.push("main"); process.nextTick(() => log.push("tm")); Promise.resolve().then(() => log.push("mm"));`;
  const getCheck = (order: string) =>
    `setTimeout(() => { if (log.join() !== "${order}") throw new Error(log.join()); }, 0);\n`;
  const shared = "const log = globalThis.log = [];\n";
  const own = "const log = [];\n";
  const TICKS_FIRST = "top,t1,t2,t4,m1,m4,m3,m2,t3,timeout";
  const JOBS_FIRST = "top,m1,m4,m2,t1,t2,t3,t4,m3,timeout";
  const IMPORTED = "top,main,t1,t2,tm,t4,m1,m4,mm,m3,m2,t3,timeout";

  const LAYOUTS: {
    name: string;
    entry: string;
    order: string;
    getFiles: (check: string) => Record<string, string>;
  }[] = [
    {
      name: "a CommonJS entry",
      entry: "main.cjs",
      order: TICKS_FIRST,
      getFiles: (check) => ({ "main.cjs": own + MIXED + check }),
    },
    {
      name: "an ES module entry",
      entry: "main.mjs",
      order: TICKS_FIRST,
      getFiles: (check) => ({ "main.mjs": own + MIXED + check }),
    },
    {
      name: "a .js entry that a package.json makes an ES module",
      entry: "main.js",
      order: TICKS_FIRST,
      getFiles: (check) => ({
        "package.json": '{ "type": "module" }',
        "main.js": `${own}${MIXED}${check}export {};\n`,
      }),
    },
    {
      name: "a .js entry with ES syntax and no module type",
      entry: "main.js",
      order: JOBS_FIRST,
      getFiles: (check) => ({
        "package.json": "{}",
        "main.js": `${own}${MIXED}${check}export {};\n`,
      }),
    },
    {
      name: "a .js entry without ES syntax or a module type",
      entry: "main.js",
      order: TICKS_FIRST,
      getFiles: (check) => ({ "package.json": "{}", "main.js": own + MIXED + check }),
    },
    {
      name: "a top-level await before the ticks",
      entry: "main.mjs",
      order: JOBS_FIRST,
      getFiles: (check) => ({ "main.mjs": `${own}await 0;\n${MIXED}${check}` }),
    },
    {
      name: "a top-level await after the ticks",
      entry: "main.mjs",
      order: "top,m1,m4,after,m2,t1,t2,t3,t4,m3,timeout",
      getFiles: (check) => ({
        "main.mjs": `${own}${MIXED}await 0;\nlog.push("after");\n${check}`,
      }),
    },
    {
      name: "a top-level await that never runs",
      entry: "main.mjs",
      order: JOBS_FIRST,
      getFiles: (check) => ({ "main.mjs": `${own}${MIXED}${check}if (false) await 0;\n` }),
    },
    {
      name: "an imported ES module",
      entry: "main.mjs",
      order: IMPORTED,
      getFiles: (check) => ({
        "main.mjs": `import "./part.mjs";\n${MAIN}`,
        "part.mjs": shared + MIXED + check,
      }),
    },
    {
      name: "a top-level await only in an import",
      entry: "main.mjs",
      order: "top,m1,m4,main,m2,mm,t1,t2,t3,tm,t4,m3,timeout",
      getFiles: (check) => ({
        "main.mjs": `import "./part.mjs";\n${MAIN}`,
        "part.mjs": `${shared}await 0;\n${MIXED}${check}`,
      }),
    },
    {
      name: "a top-level await that never runs in an import",
      entry: "main.mjs",
      order: "top,m1,m4,main,m2,mm,t1,t2,t3,tm,t4,m3,timeout",
      getFiles: (check) => ({
        "main.mjs": `import "./part.mjs";\n${MAIN}`,
        "part.mjs": `${shared}${MIXED}${check}if (false) await 0;\n`,
      }),
    },
    {
      name: "an imported CommonJS module",
      entry: "main.mjs",
      order: IMPORTED,
      getFiles: (check) => ({
        "main.mjs": `import "./part.cjs";\n${MAIN}`,
        "part.cjs": shared + MIXED + check,
      }),
    },
    {
      name: "an ES module that CommonJS requires",
      entry: "main.cjs",
      order: IMPORTED,
      getFiles: (check) => ({
        "main.cjs": `require("./part.mjs");\n${MAIN}`,
        "part.mjs": shared + MIXED + check,
      }),
    },
    {
      name: "an ES module that CommonJS imports dynamically",
      entry: "main.cjs",
      order: "top,m1,m4,m2,imported,t1,t2,t3,t4,m3,timeout",
      getFiles: (check) => ({
        "main.cjs": 'import("./part.mjs").then(() => log.push("imported"));\n',
        "part.mjs": shared + MIXED + check,
      }),
    },
    {
      name: "an ES module that another imports dynamically",
      entry: "main.mjs",
      order: "top,m1,m4,m2,main,t1,t2,t3,t4,m3,timeout",
      getFiles: (check) => ({
        "main.mjs": 'await import("./part.mjs");\nlog.push("main");\n',
        "part.mjs": shared + MIXED + check,
      }),
    },
  ];

  describe.each(LAYOUTS)("in $name", (layout) => {
    it("agrees with Node", async () => {
      const result = await checkEntry(layout.getFiles(getCheck(layout.order)), layout.entry);
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects the other order", async () => {
      const other = layout.order.startsWith("top,m1") ? TICKS_FIRST : JOBS_FIRST;
      const result = await checkEntry(layout.getFiles(getCheck(other)), layout.entry);
      expect([result.node, result.message]).toEqual([1, expect.any(String)]);
    });
  });

  const USES = [
    {
      name: "passes its arguments and returns undefined",
      code: `process.nextTick(function () { log.push(arguments.length, [...arguments].join("")); }, 1, 2, 3, 4, 5);
process.nextTick(function () { "use strict"; log.push(this === undefined); });
const { nextTick } = process;
log.push(nextTick(() => log.push("free")), nextTick.name, nextTick.length);`,
      order: ",nextTick,1,5,12345,true,free",
    },
    {
      name: "keeps the store of AsyncLocalStorage from the call",
      code: `const { AsyncLocalStorage } = require("async_hooks");
const store = new AsyncLocalStorage();
store.run("one", () => {
  process.nextTick(() => {
    log.push("t" + store.getStore());
    Promise.resolve().then(() => log.push("m" + store.getStore()));
    process.nextTick(() => log.push("u" + store.getStore()));
    store.enterWith("changed");
  });
});
process.nextTick(() => log.push("v" + store.getStore()));
store.run("two", () => process.nextTick(() => log.push("w" + store.getStore())));`,
      order: "tone,vundefined,wtwo,uone,mone",
    },
    {
      name: "runs before Node reports an unhandled rejection",
      code: `const rejected = Promise.reject("r");
process.nextTick(() => { log.push("t"); rejected.catch(() => log.push("caught")); });`,
      order: "t,caught",
    },
    {
      name: "runs after each timer",
      code: `setTimeout(() => { log.push("a"); queueMicrotask(() => log.push("ja")); process.nextTick(() => log.push("ta")); }, 0);
setTimeout(() => { log.push("b"); process.nextTick(() => log.push("tb")); }, 0);
setTimeout(() => {}, 0);`,
      order: "a,ta,ja,b,tb",
    },
    {
      name: "is read through Reflect.get",
      code: `Promise.resolve().then(() => log.push("m"));
Reflect.get(process, "nextTick")(() => log.push("t"));`,
      order: "t,m",
    },
    {
      name: "is called from the code of new Function",
      code: `Promise.resolve().then(() => log.push("m"));
new Function("log", 'process.nextTick(() => log.push("t"))')(log);`,
      order: "t,m",
    },
    {
      name: "is called by util.callbackify",
      code: `const add = require("util").callbackify(async (left, right) => left + right);
add(1, 2, (error, sum) => { log.push(String(error), sum); queueMicrotask(() => log.push("job")); process.nextTick(() => log.push("tick")); });
require("util").callbackify(() => Promise.reject(new Error("no")))((error, value) => log.push(error.message, String(value)));
queueMicrotask(() => log.push("micro"));`,
      order: "micro,null,3,no,undefined,tick,job",
    },
  ];

  describe.each(USES)("$name", (use) => {
    it("agrees with Node", async () => {
      const files = { "main.cjs": `${own}${use.code}\n${getCheck(use.order)}` };
      const result = await checkEntry(files, "main.cjs");
      expect([result.node, result.message]).toEqual([0, undefined]);
    });

    it("rejects another order", async () => {
      const files = {
        "main.cjs": `${own}${use.code}\n${getCheck(use.order.split(",").toReversed().join())}`,
      };
      const result = await checkEntry(files, "main.cjs");
      expect([result.node, result.message]).toEqual([1, expect.stringContaining(THREW)]);
    });
  });

  it("runs after each immediate", async () => {
    const getFiles = (order: string) => ({
      "main.cjs": `${own}const tick = (name) => process.nextTick(() => log.push(name));
setImmediate(() => { log.push("i"); queueMicrotask(() => log.push("ji")); tick("ti"); });
setImmediate(() => { log.push("k"); tick("tk"); });
setImmediate(() => { if (log.join() !== "${order}") throw new Error(log.join()); });\n`,
    });
    const right = await checkEntry(getFiles("i,ti,ji,k,tk"), "main.cjs");
    expect([right.node, right.message]).toEqual([0, undefined]);
    const wrong = await checkEntry(getFiles("i,k,ti,tk,ji"), "main.cjs");
    expect([wrong.node, wrong.message]).toEqual([1, expect.stringContaining(THREW)]);
  });

  it("runs in the order of a package that calls it", async () => {
    const getFiles = (order: string) => ({
      "main.cjs": `const asap = require("asap");\n${own}Promise.resolve().then(() => log.push("m"));\nasap(() => log.push("t"));\n${getCheck(order)}`,
      "node_modules/asap/package.json": "{}",
      "node_modules/asap/index.js": "module.exports = (callback) => process.nextTick(callback);\n",
      "main.js": 'import "./main.cjs";\n',
    });
    expect((await checkModules(getFiles("t,m"))).message).toBeUndefined();
    expect((await checkModules(getFiles("m,t"))).message).toContain(THREW);
  });

  it.each([
    ["a callback that isn't a function", "process.nextTick(1);", "ERR_INVALID_ARG_TYPE, which"],
    [
      "a name that no file spells",
      'process["next" + "Tick"](() => {});',
      "tla-ts can't run the host's process",
    ],
    [
      "a name that only the code of new Function builds",
      `new Function('process["next" + "Tick"](() => {})')();`,
      "tla-ts can't run the host's process",
    ],
    [
      "an assignment",
      "process.nextTick = (callback) => callback();",
      "tla-ts can't run the host's process",
    ],
    ["a copy", "({ ...process }).nextTick(() => {});", "tla-ts can't run the host's process"],
    [
      "a listener of the exception that a tick throws",
      'process.on("uncaughtException", () => {}); process.nextTick(() => { throw 1; });',
      "tla-ts can't run the host's process",
    ],
  ])("stops at %s", async (_value, code, message) => {
    expect((await checkEntry({ "main.cjs": code }, "main.cjs")).message).toContain(message);
  });
});

describe("gives a package without a package.json no module type from the project around it", () => {
  const FILES = {
    "package.json": '{ "type": "module" }',
    "node_modules/one/index.js": "module.exports = 1;\n",
    "node_modules/@scope/two/index.js": "module.exports = 2;\n",
    "node_modules/three/lib/index.js": "module.exports = 3;\n",
    "node_modules/four/index.js": "export const four = 4;\n",
    "plain/package.json": '{ "type": "commonjs" }',
    "plain/four.js": 'module.exports = require("four").four;\n',
  };
  const getFiles = (expected: string) => ({
    ...FILES,
    "main.js": getMain(
      `import one from "one";
import two from "@scope/two/index.js";
import three from "./node_modules/three/lib/index.js";
import four from "./plain/four.js";
const log = [one, two, three, four];`,
      expected,
    ),
  });

  it("agrees with Node", async () => {
    const directory = mkdtempSync(join(tmpdir(), "js-tla-scope-"));
    directories.push(directory);
    for (const [path, text] of Object.entries(getFiles("1,2,3,4"))) {
      mkdirSync(dirname(join(directory, path)), { recursive: true });
      writeFileSync(join(directory, path), text);
    }
    expect(spawnSync(process.execPath, [join(directory, "main.js")]).status).toBe(0);
    expect((await checkModules(getFiles("1,2,3,4"))).message).toBeUndefined();
  });

  it("rejects another result", async () => {
    expect((await checkModules(getFiles("1,2,3,5"))).message).toContain(THREW);
  });
});
