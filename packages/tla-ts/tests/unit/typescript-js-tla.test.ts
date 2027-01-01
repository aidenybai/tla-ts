import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { stripTypeScriptTypes } from "node:module";
import { constants, createContext, runInContext, runInNewContext, Script } from "node:vm";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import type { LearnedSource } from "../../src/typescript/spec/eval-code";
import { getSchedulingReason } from "../../src/typescript/spec/prepare";

interface ScriptResult {
  status: string;
  message: string | undefined;
  prints: string[];
}

const WORKER = `const { register } = require("node:module");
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
    agentSteps: prepare.getAgentSteps({ kind: "check", ended: "TRUE" }),
    getAgentSteps: prepare.getAgentSteps,
  }));
  loading.then(() => parentPort.postMessage({ id: -1 }));
  parentPort.on("message", async (spec) => {
    const loaded = await loading;
    try {
      const model = spec.isTest262Host ? { steps: loaded.steps, agentSteps: spec.sought === undefined ? loaded.agentSteps : loaded.getAgentSteps({ kind: "search", sought: spec.sought }), entries: [], isTest262Host: true } : undefined;
      const compiled = loaded.compileToJsTla(spec.source, spec.fileName, loaded.runtime, { isModule: spec.isModule, model, learned: spec.learned });
      const appended = compiled.loadModule("ProgramCode").replace("\\n====", "\\n" + spec.appended + "\\n====");
      const code = spec.edit === undefined ? appended : appended.replace(new RegExp(spec.edit[0]), spec.edit[1]);
      if (spec.edit !== undefined && code === appended) throw new Error("the edit leaves the code as it is");
      const prints = [];
      const isChanged = spec.appended !== "" || spec.edit !== undefined;
      // The code's text where the definitions appended or the edit change it, in place of its tree, which a recompile would drop.
      const result = await loaded.check({
        ...compiled,
        preparedModules: isChanged
          ? compiled.preparedModules.filter((prepared) => prepared.name !== "ProgramCode")
          : compiled.preparedModules,
        learnKeys: isChanged ? undefined : compiled.learnKeys,
        answerHost: isChanged ? undefined : spec.answer === undefined ? compiled.answerHost : () => spec.answer,
        loadModule: (name) => (name === "ProgramCode" ? code : undefined),
        workers: 1,
        onPrint: (text) => prints.push(text),
      });
      parentPort.postMessage({ id: spec.id, status: result.status, message: result.failure?.message, prints });
    } catch (error) {
      parentPort.postMessage({ id: spec.id, status: "stopped", message: error.message, prints: [] });
    }
  });`;

const workers = Array.from(
  { length: Number(process.env.JS_TLA_WORKERS ?? 1) },
  () =>
    new Worker(WORKER, {
      eval: true,
      workerData: {
        source: pathToFileURL(join(import.meta.dirname, "../../src")).href,
        directory: join(import.meta.dirname, "../../ecmascript"),
      },
      resourceLimits: { stackSizeMb: 256 },
    }),
);
for (const worker of workers) worker.unref();
afterAll(() => Promise.all(workers.map((worker) => worker.terminate())));

const pending: ((result: ScriptResult) => void)[] = [];
const idle: Worker[] = [];
const queued: ((worker: Worker) => void)[] = [];
const ready = Promise.all(
  workers.map(
    (worker) =>
      new Promise((resolve) => {
        worker.on("message", (result: ScriptResult & { id: number }) => {
          (result.id === -1 ? resolve : pending[result.id])(result);
          const post = queued.shift();
          return post === undefined ? idle.push(worker) : post(worker);
        });
      }),
  ),
);
beforeAll(() => ready);

interface Spec {
  source: string;
  fileName: string;
  isModule: boolean;
  appended: string;
  isTest262Host?: boolean;
  sought?: string;
  edit?: [string, string];
  learned?: LearnedSource[];
  answer?: string;
}

const checkSpec = (spec: Spec) =>
  new Promise<ScriptResult>((resolve) => {
    const id = pending.length;
    pending.push(resolve);
    const post = (worker: Worker) => worker.postMessage({ ...spec, id });
    const worker = idle.pop();
    return worker === undefined ? queued.push(post) : post(worker);
  });

const compileOnTest262Stack = async (program: string) => {
  const compiler = new Worker(
    `const { register } = require("node:module");
    const { parentPort, workerData } = require("node:worker_threads");
    register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
      next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
    Promise.all([
      import(workerData.source + "/typescript/spec/compile.ts"),
      import(workerData.source + "/typescript/spec/prepare.ts"),
    ]).then(([compile, prepare]) => {
      try {
        compile.compileToJsTla(workerData.program, "spec.ts", prepare.prepareRuntime(workerData.directory));
        parentPort.postMessage("compiled");
      } catch (error) {
        parentPort.postMessage(error.message);
      }
    });`,
    {
      eval: true,
      workerData: {
        source: pathToFileURL(join(import.meta.dirname, "../../src")).href,
        directory: join(import.meta.dirname, "../../ecmascript"),
        program,
      },
      resourceLimits: { stackSizeMb: 4 },
    },
  );
  const message = await new Promise((resolve) => compiler.once("message", resolve));
  await compiler.terminate();
  return message;
};

const checkScript = (
  source: string,
  options: { isStrict?: boolean; isTest262Host?: boolean } = {},
  appended = "",
  fileName = "spec.ts",
) =>
  checkSpec({
    source: `${options.isStrict !== false ? '"use strict";' : ""}\n${source}`,
    fileName,
    isModule: false,
    appended,
    isTest262Host: options.isTest262Host === true,
  });

// Checks an ES module at fileName, the entry Node runs, as node /tla-ts/stack.ts would.
const checkModule = (source: string, fileName = "/tla-ts/stack.ts") =>
  checkSpec({ source, fileName, isModule: true, appended: "" });

const THREW = "the script threw an exception";

describe.concurrent("compiles scripts by specializing JS.tla", () => {
  describe("computes doubles, their powers and floors, and signed zeros", () => {
    const getSource = (expected: string) => `
      const values = [0.1, -2.5, 3, 2 ** 53 + 2, 1e-310];
      let text = "";
      for (const left of values) {
        for (const right of values) text += \`\${left / right},\${left % right},\${left * right},\${left + right};\`;
      }
      text += [2 ** 10, 3 ** 5, (-2) ** 3, 0.5 ** 3, Math.floor(-0.5), Math.floor(2.75), 1 / -0, -0 % 1, Object.is(3 * -0, -0)]
        .map(String)
        .join(",");
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "1,0,0.010000000000000002,0.2;-0.04,0.1,-0.25,-2.4;0.03333333333333333,0.1,0.30000000000000004,3.1;1.1102230246251563e-17,0.1,900719925474099.5,9007199254740994;Infinity,3.135287412051e-311,1e-311,0.1;-25,-0.09999999999999987,-0.25,-2.4;1,0,6.25,-5;-0.8333333333333334,-2.5,-7.5,0.5;-2.775557561562891e-16,-2.5,-22517998136852484,9007199254740992;-Infinity,-8.7685794026083e-311,-2.5e-310,-2.5;30,0.09999999999999984,0.30000000000000004,3.1;-1.2,0.5,-7.5,0.5;1,0,9,6;3.330669073875469e-16,3,27021597764222984,9007199254740996;Infinity,5.2229528313e-312,3e-310,3;90071992547409940,0.09999999999999992,900719925474099.5,9007199254740994;-3602879701896397.5,1.5,-22517998136852484,9007199254740992;3002399751580331.5,1,27021597764222984,9007199254740996;1,0,8.112963841460672e+31,18014398509481988;Infinity,9.01884420564e-312,9.007199254740966e-295,9007199254740994;9.99999999999997e-310,1e-310,1e-311,0.1;-4e-311,1e-310,-2.5e-310,-2.5;3.333333333333e-311,1e-310,3e-310,3;0,1e-310,9.007199254740966e-295,9007199254740994;1,0,0,2e-310;1024,243,-8,0.125,-1,2,-Infinity,0,true";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("-1,2,-Infinity", "-0,2,-Infinity");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("reads the code units of strings and keys", () => {
    const getSource = (expected: string) => `
      const words = ["", "a", "\u00e9", "\\ud800", "\\u{1F600}", "h\u00e9\\u{1F600}\\udc00", "constructor"];
      const object = { "\u00e9": 1, "\\ud800x": 2, constructor: 3 };
      let text = words
        .map((word) => \`\${word.length}:\${[...word].length}:\${word.split("").map((unit) => unit.charCodeAt(0)).join(".")}\`)
        .join(";");
      text += \`;\${Object.keys(object).map((key) => key.length).join(",")};\${[1, 2, 70000].join(",")}\`;
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "0:0:;1:1:97;1:1:233;1:1:55296;2:1:55357.56832;5:4:104.233.55357.56832.56320;11:11:99.111.110.115.116.114.117.99.116.111.114;1,2,11;1,2,70000";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("1:1:233", "1:1:234");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("resolves the locale tags that the program writes as the host does", () => {
    const getSource = (expected: string) => `
      const tags = ["en-us", "EN", "x", "en-\u00df", "fr-FR"].map((tag) => {
        try {
          return new Intl.Collator(tag).resolvedOptions().locale;
        } catch (error) {
          return error.name;
        }
      });
      const text = \`\${tags.join(",")};\${Intl.Collator.supportedLocalesOf(["en-US", "fr", "zz"]).join("|")}\`;
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = "en-US,en,RangeError,RangeError,fr;en-US|fr";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("en-US,en,", "en-US,EN,");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("resolves the time zones that the program writes as the host does", () => {
    const getSource = (expected: string) => `
      const zones = ["America/New_York", "asia/tokyo", "Mars/Base", "UTC"].map((zone) => {
        try {
          return new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone;
        } catch (error) {
          return error.name;
        }
      });
      if (zones.join(",") !== "${expected}") throw new Error(zones.join(","));
    `;
    const expected = "America/New_York,Asia/Tokyo,RangeError,UTC";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("Asia/Tokyo", "asia/tokyo");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("learns the host's Intl answers for the locales that the program builds as it runs", () => {
    const getSource = (expected: string) => `
      const tags = ["de", "fr"].map((language) => language + "-CH");
      const text = tags.map((tag) => new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }).format(1234.56)).join("|");
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = "1'234.6|1'234,6";
    const BOGUS = '[found |-> "error", error |-> "RangeError"]';

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("1'234,6", "1'234.6");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });

    it("keeps a wrong answer that a run learns from out of the output", async () => {
      const check = async (source: string, answer?: string) => {
        const result = await checkSpec({
          source: `"use strict";\n${source}`,
          fileName: "spec.ts",
          isModule: false,
          appended: "",
          answer,
        });
        return [result.status, result.message, result.prints];
      };
      expect(await check(getSource(expected), BOGUS)).toEqual(["success", undefined, []]);
      const wrong = await check(getSource("1'234.6|1'234.6"), BOGUS);
      expect(wrong[1]).toContain(THREW);
      expect(wrong).toEqual(await check(getSource("1'234.6|1'234.6")));
    });

    const computed = [
      [
        'new Date("abcd".length * 1000).toLocaleString("de-DE")',
        "1.1.1970, 00:00:04",
        "1.1.1970, 00:00:05",
      ],
      [
        'new Date("abcd".length * 1000).toLocaleString("en-US")',
        "1/1/1970, 12:00:04 AM",
        "1/1/1970, 12:00:05 AM",
      ],
      [
        '[new Date("abcd".length * 1000)].toLocaleString("de-DE")',
        "1.1.1970, 00:00:04",
        "1.1.1970, 00:00:05",
      ],
      [
        'new Intl.DateTimeFormat("de", { timeZone: "UTC" }).format(Date.UTC([2024].length))',
        "1.1.1901",
        "1.1.1900",
      ],
      ['new Intl.NumberFormat("en-US").format(Math.PI)', "3.142", "3.14159"],
      ['new Intl.NumberFormat("en").format("abc".length ** 10)', "59,049", "59049"],
      ['new Intl.NumberFormat(["d", "e"].join("")).format(1234.5)', "1.234,5", "1,234.5"],
      [
        'new Intl.DurationFormat("en", { numberingSystem: ["ar", "ab"].join("") }).format({ hours: 12 })',
        "\u0661\u0662 hr",
        "12 hr",
      ],
      ['Intl.getCanonicalLocales(["de", "AT"].join("-")).join()', "de-AT", "de-at"],
      ['"I".toLocaleLowerCase(["t", "r"].join(""))', "\u0131", "i"],
      ['String.fromCharCode(105).toLocaleUpperCase("tr")', "\u0130", "I"],
    ];
    const getComputed = (expression: string, answer: string) =>
      `const value = ${expression};\nif (value !== ${JSON.stringify(answer)}) throw new Error(value);`;

    it.each(computed)("agrees with Node on %s", async (expression, answer) => {
      expect(runInNewContext(expression)).toBe(answer);
      expect((await checkScript(getComputed(expression, answer))).message).toBeUndefined();
    });

    it.each(computed)("rejects another result of %s", async (expression, _answer, wrong) => {
      expect(runInNewContext(expression)).not.toBe(wrong);
      expect((await checkScript(getComputed(expression, wrong))).message).toContain(THREW);
    });

    it("stops as before at a key whose host call it can't rebuild", async () => {
      const source = `
        const words = ["a", "b"].map((word) => word + "c");
        if (new Intl.Collator("de").compare(words[0], words[1]) !== -1) throw new Error("order");
      `;
      expect(new Intl.Collator("de").compare("ac", "bc")).toBe(-1);
      expect((await checkScript(source)).message).toContain(
        "tla-ts can't model a value the host's Intl table leaves out",
      );
    });
  });

  describe("reads own and inherited properties", () => {
    const getSource = (expected: string) => `
      const base: Record<string, number> = { a: 1 };
      const derived = Object.create(base) as Record<string, number>;
      derived.b = 2;
      const list = [10, 20, 30];
      const text = [
        derived.a,
        derived.b,
        derived.c,
        "a" in derived,
        Object.prototype.hasOwnProperty.call(derived, "a"),
        Object.getOwnPropertyDescriptor(derived, "b")?.value,
        Object.getOwnPropertyDescriptor(derived, "a"),
        list[1],
        list[5],
        Object.prototype.hasOwnProperty.call(list, "2"),
      ]
        .map(String)
        .join(",");
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = "1,2,undefined,true,false,2,undefined,20,undefined,true";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("true,false", "true,true");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("finds keys and names among many of an object's and a scope's", () => {
    const getSource = (expected: string) => `
      const object: Record<string, number> = {};
      for (let index = 0; index < 40; index++) object["k" + index] = index;
      for (let index = 0; index < 300; index += 7) object[index] = index * 2;
      const read = (key: string | number) => (key in object ? object[key] : "-");
      const scope = () => {
        const v0 = 0, v1 = 1, v2 = 2, v3 = 3, v4 = 4, v5 = 5, v6 = 6, v7 = 7, v8 = 8, v9 = 9, v10 = 10, v11 = 11;
        return () => [v11, v0, v7, typeof v12].join(":");
      };
      const v12 = 12;
      const text = [read("k0"), read("k39"), read("k40"), read("k17"), read(7), read(294), read(150), read(299), scope()()].join(",");
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = "0,39,-,17,14,588,-,-,11:0:7:number";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("17,14", "17,-");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("keeps a typed array's keys that aren't canonical numeric strings", () => {
    const getSource = (expected: string) => `
      const array = new Uint8Array(3);
      const view = array as unknown as Record<string, unknown>;
      for (const key of ["foo", "NaN", "Infinity", "-Infinity", "1.5", "1e21", "0.5", "-0", "01"]) {
        view[key] = 9;
      }
      let text = Object.keys(array).join(",") + ";";
      for (const key of ["foo", "NaN", "Infinity", "1.5", "1e21", "01", "length", "-1", "3"]) {
        text += String(view[key]) + ",";
      }
      text += String("foo" in array) + String("1.5" in array) + String("01" in array);
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "0,1,2,foo,1e21,01;9,undefined,undefined,undefined,9,9,3,undefined,undefined,truefalsetrue";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("foo,1e21", "foo,NaN,1e21");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("orders an object's keys and reads objects past a page of the heap", () => {
    const getSource = (expected: string) => `
      const object: Record<string, number> = {};
      for (const key of ["b", "250", "4294967295", "4294967294", "01", "7", "100", "99", "a", "12345"]) {
        object[key] = key.length;
      }
      const objects: { index: number }[] = [];
      for (let index = 0; index < 300; index++) objects.push({ index });
      let total = 0;
      for (const item of objects) total += item.index;
      const text =
        Object.keys(object).join(",") + ";" + String(total) + ";" + String(object["4294967295"]) + String(object["01"]);
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = "7,99,100,250,12345,4294967294,b,4294967295,01,a;44850;102";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("250,12345", "12345,250");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("reads the keys of a typed array that are canonical numeric strings", () => {
    const getSource = (expected: string) => `
      const array = new Uint8Array(4);
      const view = array as unknown as Record<string, number | undefined>;
      view["1"] = 7;
      view["-1"] = 5;
      view["01"] = 6;
      view["4"] = 8;
      let text = "";
      for (const key of ["0", "1", "-0", "01", "+1", "1.0", "-1", "4", "1073741823", "1073741824"]) {
        text += String(view[key]) + ",";
      }
      text += String(Number("-12") + Number("+3") + Number("007"));
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "0,7,undefined,6,undefined,undefined,undefined,undefined,undefined,undefined,-2";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("0,7", "0,5");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("sets and gets the keys of a WeakMap that grows a key at a time", () => {
    const getSource = (expected: string) => `
      const map = new WeakMap<object, object>();
      const head = {};
      let key: object | undefined = head;
      for (let index = 0; index < 300; index++) {
        const next = {};
        map.set(key as object, next);
        key = next;
      }
      map.set(head, map.get(head) as object);
      let count = 0;
      for (key = head; key !== undefined; key = map.get(key)) count++;
      if (String(count) !== "${expected}") throw new Error(String(count));
    `;

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource("301")))).not.toThrow();
      expect((await checkScript(getSource("301"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource("300")))).toThrow("301");
      expect((await checkScript(getSource("300"))).message).toContain(THREW);
    });
  });

  describe("runs closures that keep their environments", () => {
    const getSource = (expected: string) => `
      const makeCounter = () => {
        let count = 0;
        return { next: () => ++count, peek() { return count; } };
      };
      const first = makeCounter();
      const second = makeCounter();
      first.next();
      first.next();
      second.next();
      const adders: ((value: number) => number)[] = [];
      for (let index = 0; index < 3; index++) adders.push((value) => value + index);
      const result = [first.peek(), second.peek(), adders[0](10), adders[2](10)].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("2,1,10,12"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("2,2,10,12"))).message).toContain(THREW);
    });
  });

  describe("holds the bindings that only a function's own code reaches in its frame", () => {
    const getSource = (expected: string) => `
      function fib(n: number): number { if (n < 2) return n; const a = fib(n - 1); const b = fib(n - 2); return a + b; }
      function sum(list: number[]) { let total = 0; for (const item of list) { total += item; } return total; }
      const holder = { base: 10, get twice() { let d = this.base; d = d * 2; return d; } };
      function viaGetter(k: number) { const before = k; const t = holder.twice; return before + t; }
      function mapped(xs: number[]) { const off = 3; return xs.map((x) => x + 1).map(function (y) { const z = y * 2; return z; }).join("-") + off; }
      function* numbers(n: number) { for (let i = 0; i < n; i++) yield fib(i); }
      function shadow(p: number) { let r = p; { const p = 100; r += p; } for (let p = 0; p < 2; p++) { r += p; } return r + p; }
      function update(v: number) { let c = v; c++; ++c; c--; let d = c ** 2; d %= 7; return [c, d]; }
      function labels() { let n = 0; outer: for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) { if (j === 1) continue outer; if (i === 2) break outer; n += 10 * i + j; } } return n; }
      function cases(x: number) { let out = ""; switch (x) { case 1: const a = "one"; out = a; case 2: out += "two"; break; default: out = "other"; } return out; }
      function hoisted() { function read() { return v; } var v = 4; return read(); }
      function early() { try { u; const u = 1; return "no"; } catch (error) { return (error as Error).constructor.name; } }
      function fixed() { const c = 1; try { (c as number) = 2; } catch (error) { return (error as Error).constructor.name; } return "no"; }
      function caught() { let y = 1; try { throw 3; } catch (e) { y += e as number; } let s = 0; for (const key in { p: 1, q: 2 }) s += key.length; return y + s; }
      const kept = (a: number) => { let k = a; return () => ++k; };
      const counter = kept(5);
      counter();
      const result = [fib(10), sum([1, 2, 3]), viaGetter(1), mapped([1, 2]), [...numbers(5)].join(), shadow(5), update(3).join(), labels(), cases(1), cases(2), cases(3), hoisted(), early(), fixed(), caught(), counter()].join(";");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "55;6;21;4-63;0,1,1,2,3;111;4,2;10;onetwo;two;other;4;ReferenceError;TypeError;6;7",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "55;6;21;4-63;0,1,1,2,3;111;4,2;10;onetwo;two;other;4;ReferenceError;TypeError;6;6",
            ),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("keeps a binding that a class's extends clause reads in its environment", () => {
    const getSource = (expected: string) => `
      class Base {
        static make() { return new this(); }
        kind() { return "base"; }
      }
      function derive(parent: typeof Base, label: string) {
        let made = 0;
        class Derived extends parent {
          constructor() { made += 1; super(); }
          kind() { return label + ":" + super.kind(); }
        }
        const instance = Derived.make();
        return [instance.kind(), made, Object.getPrototypeOf(Derived) === parent].join();
      }
      function extendsCall(pick: () => typeof Base) { class Picked extends pick() {} return new Picked().kind(); }
      const result = [derive(Base, "d"), extendsCall(() => Base)].join(";");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("d:base,1,true;base"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("d:base,2,true;base"))).message).toContain(THREW);
    });
  });

  describe("calls a function that needs no environment without making one", () => {
    const getSource = (expected: string) => `
      const flip = (bit: number) => (bit === 0 ? 1 : 0);
      function made(this: { n?: number }, v: number) { let w = v + 1; return w; }
      const owner = {
        n: 5,
        arrow() { const read = () => this.n; return read(); },
        bare(k: number) { const j = k * 2; return j; },
      };
      function depth(n: number): number { return n === 0 ? 0 : 1 + depth(n - 1); }
      const instance = new (made as unknown as new (v: number) => object)(1);
      const result = [flip(0), flip(1), made.call(undefined, 2), owner.arrow(), owner.bare(4), depth(20), typeof instance, [3, 1, 2].map(flip).join("")].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("1,0,3,5,8,20,object,000"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("1,0,3,5,8,20,object,001"))).message).toContain(THREW);
    });
  });

  describe("counts the arguments of a function that reads only arguments.length", () => {
    const getSource = (expected: string) => `
      function pair(a: number, b?: number) { if (arguments.length >= 2) return a + (b as number); return (c: number) => a + c; }
      function count() { switch (arguments.length) { case 0: return "none"; case 1: return "one"; default: return "many"; } }
      function tested(x?: number) { return arguments.length > 1 ? "extra" : x === undefined ? "missing" : "given"; }
      function nested(a: number) { const inner = function () { return arguments.length; }; return arguments.length === 1 ? inner(a, a, a) : -1; }
      function viaArrow(a: number) { const counted = () => arguments.length; return counted() + a; }
      function indexed(a: number) { return arguments.length > 0 ? arguments[0] : a; }
      function captured(a: number) { const isMore = () => arguments.length > 1; return isMore() ? "more" : a; }
      const call = (f: Function, ...values: unknown[]) => f(...values);
      const result = [pair(1, 2), (pair(1) as (c: number) => number)(5), call(pair, 1, 2, 3), call(count), call(count, 1), call(count, 1, 2), tested(), tested(1), call(tested, 1, 2), nested(4), viaArrow(2), indexed(7), captured(1), call(captured, 1, 2)].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("3,6,3,none,one,many,missing,given,extra,3,3,7,1,more")))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource("3,6,3,none,one,many,missing,given,extra,3,3,7,1,less")))
          .message,
      ).toContain(THREW);
    });
  });

  describe("makes the arguments object of a function whose nested computed key reads it", () => {
    const getSource = (shape: string, call: string, expected: string) =>
      `${shape}\nconst result = ${call};\nif (result !== ${expected}) throw new Error(String(result));\n`;

    it.each([
      [
        "a method",
        "function f() { return Object.keys({ [arguments[0]]() {} })[0]; }",
        'f("m")',
        '"m"',
        '"x"',
      ],
      [
        "a getter",
        "function f() { return Object.keys({ get [arguments[0]]() { return 1; } })[0]; }",
        'f("g")',
        '"g"',
        '"x"',
      ],
      [
        "a setter",
        "function f() { return Object.keys({ set [arguments[0]](value) {} })[0]; }",
        'f("s")',
        '"s"',
        '"x"',
      ],
      [
        "a class's method",
        "function f() { return Object.getOwnPropertyNames((class { [arguments[0]]() {} }).prototype)[1]; }",
        'f("i")',
        '"i"',
        '"x"',
      ],
      [
        "a class's static field",
        "function f() { return Object.keys(class { static [arguments[0]] = 1; })[0]; }",
        'f("t")',
        '"t"',
        '"x"',
      ],
      [
        "a class's field",
        "function f() { return Object.keys(new (class { [arguments[0]] = 1; })())[0]; }",
        'f("d")',
        '"d"',
        '"x"',
      ],
      [
        "a shorthand property",
        "function f() { return Object.keys({ [Object.keys({ arguments })[0]]() {} })[0]; }",
        "f()",
        '"arguments"',
        '"x"',
      ],
      [
        "an arrow function",
        "function f() { return Object.keys({ [(() => arguments[0])()]() {} })[0]; }",
        'f("a")',
        '"a"',
        '"x"',
      ],
      [
        "a class's extends clause",
        "function f() { return new (class extends arguments[0] {})() instanceof arguments[0]; }",
        "f(Object)",
        "true",
        "false",
      ],
      [
        "a mapped parameter",
        'function f(a) { ({ [(arguments[0] = 5, "k")]() {} }); return a; }',
        "f(1)",
        "5",
        "1",
      ],
      [
        "a count of the arguments",
        "function f() { return Object.keys({ [arguments[0]]() {} })[0] + arguments.length; }",
        'f("c", 2)',
        '"c2"',
        '"c1"',
      ],
    ])("reads them in %s", async (_name, shape, call, expected, wrong) => {
      expect(() => runInNewContext(getSource(shape, call, expected))).not.toThrow();
      expect(
        (await checkScript(getSource(shape, call, expected), { isStrict: false }, "", "spec.js"))
          .message,
      ).toBeUndefined();
      expect(() => runInNewContext(getSource(shape, call, wrong))).toThrow();
      expect(
        (await checkScript(getSource(shape, call, wrong), { isStrict: false }, "", "spec.js"))
          .message,
      ).toContain(THREW);
    });
  });

  describe("assigns each enumerable own property of a source as Object.assign does", () => {
    const getSource = (expected: string) => `
      const symbol = Symbol("s");
      const keysOf = (o: object) => Reflect.ownKeys(o).map(String).join("|");
      const made: any = Object.assign({}, { a: 1, 2: "x", [symbol]: 3, 10: "y", 150: "z" });
      const merged = Object.assign({ a: 0, b: 1 }, { b: 2, c: 3 }, null, { d: 4 });
      const hidden = Object.defineProperty({ shown: 1 }, "hidden", { value: 2, enumerable: false });
      const copied = Object.assign({}, hidden, { get counted() { return 5; } });
      const log: number[] = [];
      const withSetter = Object.assign(Object.create({ set s(value: number) { log.push(value); } }), { s: 7, t: 8 });
      const frozen = Object.create(Object.freeze({ r: 1 }));
      let readOnly = "none";
      try { Object.assign(frozen, { q: 1, r: 2 }); } catch (error) { readOnly = error instanceof TypeError ? "TypeError" : "other"; }
      const closed = Object.preventExtensions({ p: 1 });
      let notExtensible = "none";
      try { Object.assign(closed, { p: 2, n: 3 }); } catch (error) { notExtensible = error instanceof TypeError ? "TypeError" : "other"; }
      const bare = Object.assign(Object.create(null), { a: 1 });
      class Node { kind = "node"; encoding: string | undefined = undefined; describe() { return this.kind + ":" + this.encoding; } }
      const node = new Node();
      const copy = Object.assign(Object.create(Object.getPrototypeOf(node)), node, { encoding: "utf8" });
      const result = [
        keysOf(made), made[2] + made[10] + made[150] + made[symbol],
        keysOf(merged), Object.values(merged).join(""),
        keysOf(copied), copied.counted,
        keysOf(withSetter), log.join(""),
        readOnly, keysOf(frozen), notExtensible, closed.p,
        keysOf(bare), Object.getPrototypeOf(bare) === null,
        keysOf(copy), copy.describe(), copy instanceof Node, node.encoding,
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "2|10|150|a|Symbol(s),xyz3,a|b|c|d,0234,shown|counted,5,t,7,TypeError,q,TypeError,2,a,true,kind|encoding,node:utf8,true,",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "2|10|150|a|Symbol(s),xyz3,a|b|c|d,0234,shown|counted,5,t,7,TypeError,,TypeError,2,a,true,kind|encoding,node:utf8,true,",
            ),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("reads and writes an ordinary object's own data properties as [[Get]] and [[Set]] do", () => {
    const getSource = (expected: string) => `
      const o: any = { a: 1, b: "x" };
      o.a = o.a + 1;
      o.c = 3;
      const frozen = Object.freeze({ k: 1 });
      let threw = "";
      try { (frozen as any).k = 2; } catch (error) { threw = (error as Error).constructor.name; }
      const arr: any = [1, 2];
      arr.length = 1;
      arr.extra = 5;
      class Point { x: number; constructor(x: number) { this.x = x; } get double() { return this.x * 2; } }
      const p = new Point(3);
      p.x = p.x + 1;
      const proto = { inherited: 7 };
      const child: any = Object.create(proto);
      child.inherited = 8;
      const setterHost = { set v(n: number) { (this as any).w = n * 10; } } as any;
      setterHost.v = 2;
      const result = [o.a, o.b, o.c, threw, arr.length, arr.extra, p.x, p.double, child.inherited, proto.inherited, setterHost.w, "abc".length].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("2,x,3,TypeError,1,5,4,8,8,7,20,3"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("2,x,3,TypeError,1,5,4,8,8,7,20,4"))).message).toContain(
        THREW,
      );
    });
  });

  describe("calls a function that only a value at run time picks", () => {
    const getSource = (expected: string) => `
      const handlers = [(value: number) => value * 2, (value: number) => value + 100];
      function apply(this: { offset: number }, pick: number, value: number) {
        return handlers[pick % handlers.length](value) + this.offset;
      }
      const bound = apply.bind({ offset: 1 }, 3);
      const result = [bound(5), apply.call({ offset: 0 }, 2, 7), apply.apply({ offset: 2 }, [1, 1])].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("106,14,103"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("106,14,104"))).message).toContain(THREW);
    });
  });

  describe("calls a function that an object's keys reach, which the script names nowhere else", () => {
    const getSource = (expected: string) => `
      const replacer = {
        "a-b": function () {
          return "first";
        },
        "c-d": () => "second",
      };
      const result = Object.entries(replacer)
        .map((entry) => entry[0] + entry[1]())
        .join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(() =>
        runInNewContext(stripTypeScriptTypes(getSource("a-bfirst,c-dsecond"))),
      ).not.toThrow();
      expect((await checkScript(getSource("a-bfirst,c-dsecond"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource("a-bsecond,c-dfirst")))).toThrow(
        "a-bfirst,c-dsecond",
      );
      expect((await checkScript(getSource("a-bsecond,c-dfirst"))).message).toContain(THREW);
    });
  });

  describe("calls a function that the keys of a nested object reach", () => {
    const getSource = (expected: string) => `
      const replacers = [{ inner: { "a-b": () => "first", "c-d": () => "second" } }];
      const result = Object.entries(replacers[0].inner)
        .map((entry) => entry[0] + entry[1]())
        .join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(() =>
        runInNewContext(stripTypeScriptTypes(getSource("a-bfirst,c-dsecond"))),
      ).not.toThrow();
      expect((await checkScript(getSource("a-bfirst,c-dsecond"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("a-bsecond,c-dfirst"))).message).toContain(THREW);
    });
  });

  describe("runs a script outside strict mode as sloppy code", () => {
    const getSource = (expected: string) => `
      function mapped(first: unknown) {
        arguments[0] = 9;
        return first;
      }
      function getThis(this: unknown) {
        return this === globalThis;
      }
      const result = [mapped(1), getThis()].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("9,true"), { isStrict: false })).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("1,true"), { isStrict: false })).message).toContain(
        THREW,
      );
    });
  });

  describe("runs classes, accessors, loops, and exceptions as JS.tla does", () => {
    const getSource = (expected: string) => `
      class Shape {
        sides = 0;
        name: string;
        constructor(name: string) {
          this.name = name;
        }
        get label() { return this.name + ":" + this.sides; }
        static make(name: string) { return new this(name); }
      }
      class Square extends Shape {
        sides = 4;
        get label() { return "[" + super.label + "]"; }
      }
      const square = Square.make("sq");
      let log = square.label + "," + (square instanceof Shape);
      try {
        (Shape as unknown as () => void)();
      } catch (error) {
        log += "," + (error as Error).constructor.name;
      } finally {
        log += ",done";
      }
      outer: for (const value of [1, 2, 3]) {
        switch (value) {
          case 2:
            continue outer;
          default:
            log += value;
        }
      }
      if (log !== "${expected}") throw new Error(log);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("[sq:4],true,TypeError,done13"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("[sq:4],true,TypeError,done123"))).message).toContain(
        THREW,
      );
    });
  });

  describe("makes a regular expression of a literal", () => {
    const getSource = (expected: string) => `
      const pattern = /a(b+)c/g;
      const result = [pattern.test("xabbc"), pattern.lastIndex, "2024-01".replace(/(\\d+)-(\\d+)/, "$2/$1")].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("true,5,01/2024"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("true,4,01/2024"))).message).toContain(THREW);
    });
  });

  describe("starts a Unicode RegExp at the character containing lastIndex", () => {
    const getSource = (first: number) => String.raw`
      const text = "x😀𐐀z";
      function checkMatch(pattern, offset, start, end) {
        pattern.lastIndex = offset;
        const match = pattern.exec(text);
        if (match === null || match.index !== start || match[0] !== text.slice(start, end) ||
            match.indices[0][0] !== start || match.indices[0][1] !== end ||
            pattern.lastIndex !== end) throw new Error("wrong match");
      }
      checkMatch(/./duy, 2, ${first}, 3);
      checkMatch(/\p{Letter}+/dgv, 4, 3, 6);
      checkMatch(/(?:)/dgu, 4, 3, 3);
      checkMatch(/z/dgu, 2, 5, 6);
      checkMatch(/./dy, 2, 2, 3);
      checkMatch(/$/duy, text.length, 6, 6);
      const sticky = /z/duy;
      sticky.lastIndex = 2;
      if (sticky.exec(text) !== null || sticky.lastIndex !== 0) throw new Error("wrong reset");
    `;

    it("agrees with Node on the match, its indices and the next offset", async () => {
      expect(() => runInNewContext(getSource(1))).not.toThrow();
      expect((await checkScript(getSource(1))).message).toBeUndefined();
    });

    it("rejects a match starting on the trailing surrogate", async () => {
      expect(() => runInNewContext(getSource(2))).toThrow("wrong match");
      expect((await checkScript(getSource(2))).message).toContain(THREW);
    });
  });

  describe("holds a long string of runs of consecutive code points as the runs", () => {
    const literal = `${[
      ...Array.from({ length: 5000 }, (_value, index) => 0x4e00 + index),
      ...Array.from({ length: 3000 }, (_value, index) => 0x1f000 + index),
    ]
      .map((codePoint) => `\\u{${codePoint.toString(16)}}`)
      .join("")}\\uD800\\uDBFF`;
    const getSource = (expected: string) => `
      const literal = "${literal}";
      let built = "";
      for (let code = 0x4e00; code < 0x4e00 + 5000; code++) built += String.fromCharCode(code);
      const result = [
        literal.length,
        literal.charCodeAt(4999),
        literal.charCodeAt(5000),
        literal.charCodeAt(5001),
        literal.codePointAt(5000 + 2 * 2999),
        literal.charCodeAt(literal.length - 1),
        literal.slice(0, 5000) === built,
        /^\\p{Script=Han}+/u.exec(literal)?.[0].length,
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("11002,24967,55356,56320,129975,56319,true,5000"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource("11002,24967,55356,56320,129975,56320,true,5000"))).message,
      ).toContain(THREW);
    });
  });

  describe("repeats a character class and searches a long string as RepeatMatcher does", () => {
    const getSource = (expected: string) => `
      const run = "a".repeat(30000);
      const result = [
        /^\\p{L}+$/u.test(run),
        /^\\P{L}+$/u.test(run),
        /a+b/.test(run.slice(0, 200)),
        /a+?a$/.exec(run)?.[0].length,
        /(?<=a{3})b/.exec(run + "b")?.index,
        /a{2,5}?/.exec(run)?.[0].length,
        /[^a]/u.exec(run + "😀")?.index,
        /b|a$/u.exec(run)?.index,
        /^a*a{199}$/.test(run.slice(0, 200)),
        "aab".replace(/a*?b/, "-"),
        /(?<!a+)b/.test("ab"),
        /x*/.exec("y")?.[0].length,
        /\\p{Lu}{2,}/u.exec("aBCd")?.[0],
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (
          await checkScript(
            getSource("true,false,false,30000,30000,2,30000,29999,true,-,false,0,BC"),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkScript(
            getSource("true,false,false,30000,30000,2,30000,29999,true,-,false,0,B"),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("searches after a leading unbounded character set", () => {
    const getSource = (expected: string) => `
      const text = "a".repeat(512) + "!aaaab";
      const pattern = /a+?(b)/dg;
      pattern.lastIndex = 2;
      const match = pattern.exec(text);
      const result = [
        match?.index,
        match?.indices?.[1].join("-"),
        pattern.lastIndex,
        /a{1,3}b/.exec(text)?.index,
        /a{5,}b/.test(text),
        /a*b/.exec("aa!b")?.index,
        /a+b|a!/.exec("aa!")?.index,
        /a+?b/y.test(text),
        /[^!]+b/u.exec("😀!𐐀b")?.index,
        "x  y  ".replace(/\\s+$/g, ""),
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("keeps the earliest match, captures, and the next lastIndex", async () => {
      const source = getSource("513,517-518,518,514,false,3,1,false,3,x  y");
      expect(() => runInNewContext(source)).not.toThrow();
      expect((await checkScript(source)).message).toBeUndefined();
    });

    it("rejects a match that starts inside the successful run", async () => {
      const source = getSource("514,517-518,518,514,false,3,1,false,3,x  y");
      expect(() => runInNewContext(source)).toThrow("513,517-518");
      expect((await checkScript(source)).message).toContain(THREW);
    });
  });

  it("keeps multiline alternatives when skipping a failed run", async () => {
    const source = `
      const result = [
        "   a  b   ".replace(/^\\s+|\\s+$/g, ""),
        "  x  \\n y ".replace(/^\\s+|\\s+$/gm, ""),
        /^ok|\\s+$/m.exec("ab\\nok ")?.[0],
        /^a|b+c|a+!/.exec("xaa!")?.[0],
        /a*b/.exec("x".repeat(256) + "b")?.index,
        /a*b/.exec("x".repeat(256) + "aab")?.index,
      ].join();
      if (result !== "a  b,x\\ny,ok,aa!,256,256") throw new Error(result);
    `;
    expect(() => runInNewContext(source)).not.toThrow();
    expect((await checkScript(source)).message).toBeUndefined();
  });

  describe("finishes a greedy repetition at the end of a pattern", () => {
    const getSource = (expected: string) => `
      const text = "ab".repeat(4096) + "!";
      const match = /^((?:(a)|(b))+)/d.exec(text);
      const result = [
        match?.[1].length,
        match?.[2],
        match?.[3],
        match?.indices?.[3].join("-"),
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("resets the captures on the last of 8192 iterations", async () => {
      const source = getSource("8192,,b,8191-8192");
      expect(() => runInNewContext(source)).not.toThrow();
      expect((await checkScript(source)).message).toBeUndefined();
    });

    it("rejects a capture left over from the previous iteration", async () => {
      const source = getSource("8192,a,b,8191-8192");
      expect(() => runInNewContext(source)).toThrow("8192,,b,8191-8192");
      expect((await checkScript(source)).message).toContain(THREW);
    });

    it("skips an empty branch before a long run of different widths", async () => {
      const source = `
      const text = "ab".repeat(2048) + "a!";
      const match = /^((?:|ab|(a))*)/d.exec(text);
      if (match?.[1].length !== 4097 || match.indices?.[2].join("-") !== "4096-4097") {
        throw new Error("wrong last iteration");
      }
      `;
      expect(() => runInNewContext(source)).not.toThrow();
      expect((await checkScript(source)).message).toBeUndefined();
    });

    it("matches backwards and keeps the first nonempty alternative", async () => {
      const source = `
        const text = "ab".repeat(2048) + "!";
        const match = /(?<=((?:(a)|(b))+))!/d.exec(text);
        const result = [
          match?.indices?.[1].join("-"),
          match?.[2],
          match?.[3],
          /(?<!a)b/i.exec("abB")?.index,
          /(?=([ab]))[AB]/i.exec("xyb")?.[1],
          /(?<=a(?=b))b/.exec("ab")?.index,
          /^(?:|a)*/.exec("aa!")?.[0],
          /^(?:ab|a)+b/.exec("abab")?.[0],
          /^(?:ab|a){0,2}/.exec("ababa")?.[0],
          /^(?:ab|a|b){2,}/.exec("ab")?.[0],
          /^(?:a|aa)+?/.exec("aaaa")?.[0],
        ].join();
        if (result !== "0-4096,a,,2,b,1,aa,abab,abab,ab,a") throw new Error(result);
      `;
      expect(() => runInNewContext(source)).not.toThrow();
      expect((await checkScript(source)).message).toBeUndefined();
    });
  });

  it("backtracks before an end anchor when alternatives have different lengths", async () => {
    const source = `
      const text = "ab".repeat(2048);
      const match = /^((a)|(b))+$/d.exec(text);
      const result = [
        match?.indices?.[1].join("-"),
        match?.[2],
        match?.[3],
        /^(?:a|ab)+$/.exec("ab")?.[0],
        /^(?:ab|a)+b$/.exec("abab")?.[0],
        /^(?:a|b)+$/m.exec("abb\\ncc")?.[0],
        /(?<=^((a)|(b))+)!/d.exec("ab!x")?.indices?.[2].join("-"),
      ].join();
      if (result !== "4095-4096,,b,ab,abab,abb,0-1") throw new Error(result);
    `;
    expect(() => runInNewContext(source)).not.toThrow();
    expect((await checkScript(source)).message).toBeUndefined();
  });

  describe("replays the last character of a repetition with captures", () => {
    it("skips failed runs only when the last capture is independent of the start", async () => {
      const source = String.raw`
      const text = "a".repeat(2048) + "!aaab";
      const match = /(a)+\1b/d.exec(text);
      const result = [
        match?.index,
        match?.indices?.[1].join("-"),
        /(a)*\1b/.exec("ab")?.index,
        /(?:(?i:(a))|(b))+!/.exec("AbA!")?.[1],
        /(?:(?i:(a))|(b))+!/.exec("AbB!")?.index,
        /(?:(a)|[^b])+b/.exec("xacb")?.[1],
      ].join();
      if (result !== "2049,2050-2051,1,A,,") throw new Error(result);
      `;
      expect(() => runInNewContext(source)).not.toThrow();
      expect((await checkScript(source)).message).toBeUndefined();
    });

    it("keeps the last iteration in the direction of matching", async () => {
      const source = `
        const text = "a😀".repeat(4096);
        const forward = /^((a)|(😀)){8192}$/du.exec(text);
        const backward = /(?<=^((a)|(😀)){8192})!/du.exec(text + "!");
        if (forward?.indices?.[3].join("-") !== "12286-12288" || forward[2] !== undefined) {
          throw new Error("wrong last capture");
        }
        if (backward?.indices?.[2].join("-") !== "0-1" || backward[3] !== undefined) {
          throw new Error("wrong first capture");
        }
        if (/^((a)|(😀)){8193,}/u.test(text)) throw new Error("too few iterations");
      `;
      expect(() => runInNewContext(source)).not.toThrow();
      expect((await checkScript(source)).message).toBeUndefined();
    });

    const getSource = (expected: string) => String.raw`
      const text = "ab".repeat(4096);
      const same = /^((a)|(b))+\1$/d.exec(text + "b");
      const lazy = /^((a)|(b))+?b$/d.exec(text);
      const overlap = /^((a)|(a))+\2!$/d.exec("aaaa!");
      const result = [
        same?.indices?.[3].join("-"),
        lazy?.indices?.[2].join("-"),
        overlap?.[2],
        overlap?.[3],
        /(a)*\1b/.exec("ab")?.index,
        /([a-z]|[^!])+b/i.exec("a1B!")?.[1],
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("backtracks over counts and alternatives when a backreference fails", async () => {
      const source = getSource("8191-8192,8190-8191,,a,1,1");
      expect(() => runInNewContext(source)).not.toThrow();
      expect((await checkScript(source)).message).toBeUndefined();
    });

    it("rejects a capture from the first alternative after backtracking", async () => {
      const source = getSource("8191-8192,8190-8191,a,,1,1");
      expect(() => runInNewContext(source)).toThrow("8191-8192,8190-8191,,a,1,1");
      expect((await checkScript(source)).message).toContain(THREW);
    });
  });

  describe("repeats a class of strings over a long string as RepeatMatcher does", () => {
    const getSource = (expected: string, length = 4000) => `
      const result = [
        /^[\\q{ab|c}]+$/v.test("ab".repeat(${length}) + "c"),
        /^[\\q{abc|ab|a}]+$/v.exec("abcab")?.[0],
        /^[\\q{ab|a}]+b$/v.exec("ab")?.[0],
        /[\\q{ab|a}]{2}/v.exec("aab")?.[0],
        /[\\q{xy|x}]{2,3}/v.exec("xyxyxyx")?.[0],
        /^\\p{RGI_Emoji}+$/v.test("😀👍🏽".repeat(${length / 4})),
        /[\\q{ab|a}]+?/v.exec("abab")?.[0],
        /^[\\q{aa|1}]+$/iv.test("aA1".repeat(${length / 2})),
        /^[\\q{ab|c}]+$/v.test("ab".repeat(${length}) + "d"),
        /[\\q{ab|a}]*c/v.exec("abaabc")?.[0],
        /^[\\q{abc|ab|a}]{2,4}c$/v.exec("abcabcabc")?.[0],
        /^(?:[\\q{ab|a}]{3})+$/v.test("abaab"),
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (
          await checkScript(
            getSource("true,abcab,ab,aab,xyxyxy,true,ab,true,false,abaabc,abcabcabc,true"),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkScript(
            getSource("true,abcab,ab,aab,xyxyxy,true,ab,true,false,abaabc,abcabc,true"),
          )
        ).message,
      ).toContain(THREW);
    });

    it("rejects another result over a shorter string in a check's time", async () => {
      expect(
        (
          await checkScript(
            getSource("true,abcab,ab,aab,xyxyxy,true,ab,true,false,abaabc,abcabc,true", 1200),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("keeps absolute indices when a Unicode match starts late in a string", () => {
    const getSource = (capture: string) => String.raw`
      const text = "😀".repeat(1024) + "ab\n🚲xz";
      const check = (pattern, start, expected) => {
        pattern.lastIndex = start;
        const match = pattern.exec(text);
        const actual = match
          ? [match.index, match.indices[1].join("-"), pattern.lastIndex, match[1]].join(":")
          : String(pattern.lastIndex);
        if (actual !== expected) throw new Error(String(pattern) + " gave " + actual);
      };
      check(/(🚲x)/dgu, 2048, "2051:${capture}:2054:🚲x");
      check(/^(🚲)/dmyu, 2051, "2051:2051-2053:2053:🚲");
      check(/^(x)/dyu, 2053, "0");
      check(/\b(x)/dyu, 2053, "2053:2053-2054:2054:x");
      check(/(?<=(a)b\n🚲)x/dyu, 2053, "2053:2048-2049:2054:a");
      check(/(?<!ab\n🚲)(x)/dyu, 2053, "0");
      check(new RegExp("(?=(?<=ab\\n🚲))(x)", "dyu"), 2053, "2053:2053-2054:2054:x");
      check(/(z?)/dyu, 2055, "2055:2055-2055:2055:");
    `;

    it("keeps the preceding character for anchors and the whole prefix for lookbehind", async () => {
      expect((await checkScript(getSource("2051-2054"))).message).toBeUndefined();
    });

    it("rejects a capture index relative to the suffix", async () => {
      expect((await checkScript(getSource("5-8"))).message).toContain(THREW);
    });
  });

  describe("stops where a code point folds to a ClassString of one code point under the i and v flags", () => {
    const getSource = (expected: string) => `
      const result = [
        /^[\\q{1|ab}]+$/iv.test("1aB"),
        /[\\q{a}]/v.test("A"),
        /^[\\q{KK|ß}]$/iv.test("Kk"),
        /[\\q{a}]/iv.test("ab"),
        /[\\q{ß}]/iv.test("xß"),
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("true,false,true,true,true"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("true,false,true,false,true"))).message).toContain(THREW);
    });

    it("stops where V8 matches only the folded code point", async () => {
      expect((await checkScript('/[\\q{a}]/iv.test("A");')).message).toContain("tla-ts can't");
    });
  });

  describe("skips only positions that a RegExp anchor rules out", () => {
    const getSource = (later: number) => String.raw`
      if (/^a|^b/.test("ca") || /^a|b/.exec("cb").index !== ${later}) {
        throw new Error("alternative");
      }
      if (/(^a)?b/.exec("cb").index !== 1 || /(?!^a)a/.exec("aa").index !== 1 || /(?=^a)a/.test("ba")) {
        throw new Error("optional or negated anchor");
      }
      if (/^a/m.exec("b\na").index !== 2 || /(?m:^a)/.exec("b\na").index !== 2 ||
          /a+?$/m.exec("aa\na")[0] !== "aa") {
        throw new Error("multiline");
      }
      if (/^a{1,2}$/.test("aaa") || /^(a+)(?:$|b)/.exec("aab")[1] !== "aa") {
        throw new Error("end anchor");
      }
      if (/(?<=^(a+))b/.exec("aaab")[1] !== "aaa" || /(?<=^a+)b/.test("caab")) {
        throw new Error("lookbehind");
      }
      const pattern = /^(a+?)$/dg;
      const match = pattern.exec("aaa");
      if (match[1] !== "aaa" || match.indices[1].join("-") !== "0-3" || pattern.lastIndex !== 3 ||
          pattern.exec("aaa") !== null || pattern.lastIndex !== 0) {
        throw new Error("lazy capture");
      }
    `;

    it("agrees with Node on alternatives, assertions, captures and lastIndex", async () => {
      expect(() => runInNewContext(getSource(1))).not.toThrow();
      expect((await checkScript(getSource(1))).message).toBeUndefined();
    });

    it("rejects an alternative at the wrong index", async () => {
      expect(() => runInNewContext(getSource(0))).toThrow("alternative");
      expect((await checkScript(getSource(0))).message).toContain(THREW);
    });
  });

  describe("substitutes a replacement's captures, and stops at one longer than tla-ts holds", () => {
    const getSource = (expected: string) => `
      const x = "ab".repeat(1 << 15);
      const result = [x.replace(/(.+)/, "$1-$1-$1").length, "abc".replace(/(b)/, "[$1$&$\`$']")].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("196610,a[bbac]c"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("196610,a[bbac]"))).message).toContain(THREW);
    });

    it("stops at a replacement of millions of code units", async () => {
      expect(
        (await checkScript('"ab".repeat(1 << 15).replace(/(.+)/, "$1".repeat(65));')).message,
      ).toContain("tla-ts can't");
    });
  });

  describe("matches runs of Unicode properties in either direction", () => {
    const getSource = (expected: string) => String.raw`
      const input = "\udc00😀A𐐀b9\ud800";
      const letters = /\p{Letter}+/gu;
      const match = letters.exec(input);
      const result = [
        match?.index,
        match?.[0],
        letters.lastIndex,
        /\P{Letter}+/u.exec(input)?.[0].length,
        /\p{Letter}{1,2}/u.exec(input)?.[0],
        /(?<=\p{Letter}+)9/u.test(input),
        /\p{Letter}+b/u.exec(input)?.[0],
        /\p{ASCII}+/iuy.test("K"),
        /\p{Letter}+/v.test("😀"),
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;
    const expected = "3|A𐐀b|7|3|A𐐀|true|A𐐀b|true|false";

    it("agrees with Node on offsets, bounds, backtracking and complements", async () => {
      expect(() => runInNewContext(getSource(expected))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects a lastIndex counted in code points", async () => {
      const wrong = getSource(expected.replace("|7|", "|5|"));
      expect(() => runInNewContext(wrong)).toThrow(expected);
      expect((await checkScript(wrong)).message).toContain(THREW);
    });
  });

  describe("reads RegExp's legacy static properties after a match, and stops where V8 differs", () => {
    const getSource = (expected: string) => `
      /(b)(c)?/.exec("abd");
      const legacy = RegExp as unknown as Record<string, string>;
      const result = ["$1", "$2", "lastMatch", "leftContext", "rightContext", "input", "lastParen"]
        .map((key) => legacy[key])
        .join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("b||b|a|d|abd|"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("b||b|a|d|abd|c"))).message).toContain(THREW);
    });

    it("stops where V8 reads an empty string before any match", async () => {
      expect(
        (await checkScript("const first = (RegExp as unknown as Record<string, string>).$1;"))
          .message,
      ).toContain("tla-ts can't read a legacy static property of RegExp");
    });
  });

  describe("calls a sort comparator on the pairs that V8's TimSort compares, in its order", () => {
    const getSource = (expected: string) => `
      const log: string[] = [];
      const sortLogged = (items: number[]) =>
        items
          .slice()
          .sort((a, b) => {
            log.push(\`\${a}\${b}\`);
            return a - b;
          })
          .join("");
      const holey = [2, undefined, 1, , 3];
      const result = [
        sortLogged([5, 4, 3, 1, 2, 3]),
        log.splice(0).join(" "),
        sortLogged([3, 1, 4, 1, 5, 9, 2, 6]),
        log.splice(0).join(" "),
        holey
          .sort((a, b) => {
            log.push(\`\${a}\${b}\`);
            return (b as number) - (a as number);
          })
          .join(),
        log.splice(0).join(" "),
        Array.from({ length: 70 }, (_, index) => 70 - index).sort((a, b) => {
          log.push("");
          return a - b;
        })[0],
        log.splice(0).length,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;
    const expected =
      "123345|45 35 34 14 13 24 23 21 33 35 34|11234569|13 41 43 13 11 53 54 93 95 24 21 23 63 65 69|3,2,1,,|12 31 32|1|69";

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource(expected.replace("45 35", "45 34")))).message).toContain(
        THREW,
      );
    });

    const getMerged = (innerExpected: string) => `
      let calls = 0;
      let hash = 0;
      const sorted = Array.from({ length: 150 }, (_, index) => (index * 37) % 101).sort((a, b) => {
        calls += 1;
        hash = (hash * 31 + a * 1009 + b) % 1000000007;
        return a - b;
      });
      const result = calls + ":" + hash + ":" + sorted.slice(0, 5).join(",");
      if (result !== "${innerExpected}") throw new Error(result);
    `;

    it("agrees with Node where TimSort merges runs", async () => {
      expect((await checkScript(getMerged("889:821657304:0,0,1,2,2"))).message).toBeUndefined();
    });

    it("rejects another result where TimSort merges runs", async () => {
      expect((await checkScript(getMerged("888:821657304:0,0,1,2,2"))).message).toContain(THREW);
    });
  });

  describe("calls a typed array's sort comparator on the pairs that V8's merge sort compares, in its order", () => {
    const getSource = (expected: string) => `
      let text = "";
      for (const size of [1, 3, 7, 63, 64, 65, 129]) {
        const array = Int16Array.from({ length: size }, (_, index) => ((index * 7919) % 101) - 50);
        let calls = 0;
        let hash = 0;
        array.sort((left, right) => {
          calls += 1;
          hash = (hash * 31 + (left + 50) * 101 + (right + 50)) % 1000003;
          return left - right;
        });
        text += \`\${size}:\${calls}:\${hash}:\${array[0]}:\${array[size - 1]};\`;
      }
      const thrown = Int16Array.from({ length: 65 }, (_, index) => ((index * 7919) % 101) - 50);
      let calls = 0;
      try {
        thrown.sort((left, right) => {
          calls += 1;
          if (calls === 50) throw new Error(\`at \${left},\${right}\`);
          return left - right;
        });
      } catch (error) {
        text += \`\${(error as Error).message}:\${thrown[0]}:\${thrown[64]}\`;
      }
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "1:0:0:-50:-50;3:2:130954:-50:32;7:13:117066:-50:32;63:308:764496:-50:50;64:317:878231:-50:50;65:321:94865:-50:50;129:769:469886:-50:50;at -19,22:-50:49";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("129:769:469886", "129:769:469887");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("parses JSON arrays, strings and objects across chunks, reviving in order", () => {
    const getSource = (expected: string) => `
      const quote = String.fromCharCode(34);
      const slash = String.fromCharCode(92);
      let text = "";
      for (const size of [0, 1, 63, 64, 65, 129]) {
        const items = Array.from({ length: size }, (_, index) =>
          index % 3 === 0 ? quote + "s" + index + slash + "n" + slash + "u0041" + quote : String(index * 7),
        );
        const array = JSON.parse("[" + items.join(", ") + "]") as unknown[];
        const value = ("ab" + slash + quote).repeat(size) + slash + "u00e9" + "c".repeat(size);
        const string = JSON.parse(quote + value + quote) as string;
        const members = Array.from({ length: size }, (_, index) => quote + "k" + (index % 50) + quote + ": " + index);
        const last = array.at(-1);
        const object = JSON.parse("{" + members.join(",") + "}") as Record<string, number>;
        text += [size, array.length, typeof last === "string" ? last.length + "/" + last.charCodeAt(last.length - 2) : String(last), string.length, string.charCodeAt(size * 3), Object.keys(object).length, object.k0].join(":") + ";";
      }
      let hash = 0;
      let calls = 0;
      const records = Array.from({ length: 70 }, (_, index) => "{" + quote + "a" + quote + ": " + index + ", " + quote + "b" + quote + ": [" + index + "]}");
      JSON.parse("[" + records.join(",") + "]", (key, value) => {
        calls += 1;
        hash = (hash * 31 + key.length * 101 + (typeof value === "number" ? value : 7)) % 1000003;
        return value;
      });
      text += calls + ":" + hash;
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "0:0:undefined:1:233:0:;1:1:4/10:5:233:1:0;63:63:434:253:233:50:50;64:64:5/10:257:233:50:50;65:65:448:261:233:50:50;129:129:896:517:233:50:100;281:4386";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("281:4386", "281:4387");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("joins arrays across chunks of parts, converting the elements in order", () => {
    const getSource = (expected: string) => `
      let text = "";
      for (const size of [0, 1, 63, 64, 65, 129, 300]) {
        const values = Array.from({ length: size }, (_, index) => (index % 7 === 0 ? null : index % 5 === 0 ? undefined : index * 3));
        const joined = values.join(size % 2 === 0 ? "--" : "");
        const sparse = new Array(size);
        sparse[size >> 1] = "x";
        let hash = 0;
        for (let index = 0; index < joined.length; index++) hash = (hash * 31 + joined.charCodeAt(index)) % 1000003;
        text += [size, joined.length, hash, sparse.join().length, String(values)].map((part) => String(part).length > 40 ? String(part).length : part).join(":") + ";";
      }
      const order: number[] = [];
      const logged = Array.from({ length: 70 }, (_, index) => ({ toString: () => (order.push(index), String(index % 10)) }));
      text += logged.join("") + ":" + order.join(",").length + ":" + order.slice(60).join(",");
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "0:0:0:1:;1:0:0:1:;63:103:126117:63:165;64:229:330458:64:166;65:106:189182:65:170;129:238:86159:129:366;300:1190:686128:300:891;0123456789012345678901234567890123456789012345678901234567890123456789:199:60,61,62,63,64,65,66,67,68,69";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("300:1190:686128", "300:1190:686129");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("reads and writes an array's elements across chunks", () => {
    const getSource = (expected: string) => `
      let text = "";
      for (const size of [0, 1, 63, 64, 65, 129]) {
        const values = Array.from({ length: size }, (_, index) => (index * 37) % 101);
        const reversed = values.toReversed();
        const spliced = values.toSpliced(size >> 1, 2, -1, -2, -3);
        const replaced = size === 0 ? [] : values.with(size - 1, -9);
        const sorted = [...values, undefined].sort((left, right) => (left as number) - (right as number));
        const pushed = [...values];
        pushed.push(...values.slice(0, 5));
        let hash = 0;
        for (const list of [reversed, spliced, replaced, sorted, pushed]) {
          for (const value of list) hash = (hash * 31 + (value === undefined ? 7 : (value as number) + 50)) % 1000003;
        }
        text += [size, reversed.length, spliced.length, sorted.length, pushed.length, hash].join(":") + ";";
      }
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "0:0:3:1:0:507348;1:1:3:2:2:962946;63:63:64:64:68:688589;64:64:65:65:69:172146;65:65:66:66:70:13726;129:129:130:130:134:539989;";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("129:129:130:130:134:539989", "129:129:130:130:134:539988");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("splits a string into substrings across chunks", () => {
    const getSource = (expected: string) => `
      let text = "";
      for (const size of [1, 63, 64, 65, 129]) {
        const source = Array.from({ length: size }, (_, index) => (index * 37) % 101).join("--");
        for (const limit of [size - 1, size, size + 1, 2 ** 32 - 1]) {
          const calls: string[] = [];
          const separator = { toString: () => { calls.push("separator"); return "--"; } };
          const count = { valueOf: () => { calls.push("limit"); return limit; } };
          const parts = source.split(separator as unknown as string, count as unknown as number);
          let hash = 0;
          for (const part of parts) hash = (hash * 31 + Number(part) + 1) % 1000003;
          text += [size, limit, calls.join(","), parts.length, hash].join(":") + ";";
        }
      }
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = [
      "1:0:limit,separator:0:0;1:1:limit,separator:1:1;1:2:limit,separator:1:1;1:4294967295:limit,separator:1:1;",
      "63:62:limit,separator:62:604679;63:63:limit,separator:63:745068;63:64:limit,separator:63:745068;63:4294967295:limit,separator:63:745068;",
      "64:63:limit,separator:63:745068;64:64:limit,separator:64:97048;64:65:limit,separator:64:97048;64:4294967295:limit,separator:64:97048;",
      "65:64:limit,separator:64:97048;65:65:limit,separator:65:8525;65:66:limit,separator:65:8525;65:4294967295:limit,separator:65:8525;",
      "129:128:limit,separator:128:444689;129:129:limit,separator:129:785411;129:130:limit,separator:129:785411;129:4294967295:limit,separator:129:785411;",
    ].join("");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace(
        "129:129:limit,separator:129:785411",
        "129:129:limit,separator:128:785411",
      );
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("reads an array-like's elements into a list across chunks", () => {
    const getSource = (expected: string) => `
      let text = "";
      const getHash = (values: unknown[]) => {
        let hash = 0;
        for (const value of String(values).split("")) hash = (hash * 31 + value.charCodeAt(0)) % 1000003;
        return hash;
      };
      for (const size of [0, 1, 63, 64, 65, 129]) {
        const gets: string[] = [];
        const arrayLike = new Proxy({} as Record<string, number>, {
          get: (_, key) => {
            gets.push(String(key));
            return key === "length" ? size : (Number(key) * 37) % 101;
          },
        });
        const applied = function (...values: number[]) {
          return getHash(values);
        }.apply(null, arrayLike as unknown as number[]);
        const reflected = Reflect.apply((...values: number[]) => getHash(values), null, arrayLike);
        const constructed = Reflect.construct(function (this: { hash: number }, ...values: number[]) {
          this.hash = getHash(values);
        }, arrayLike) as { hash: number };
        const keys = Reflect.ownKeys(
          new Proxy({}, { ownKeys: () => Array.from({ length: size }, (_, index) => \`k\${(index * 37) % 1000}\`) }),
        );
        text += [size, gets.length, getHash(gets), applied, reflected, constructed.hash, keys.length, getHash(keys)].join(":") + ";";
      }
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = [
      "0:3:203473:0:0:0:0:0;1:6:232754:48:48:48:1:3365;63:192:602842:675116:675116:675116:63:414857;",
      "64:195:338231:785952:785952:785952:64:938576;65:198:750854:269739:269739:269739:65:290487;",
      "129:390:367503:795648:795648:795648:129:141019;",
    ].join("");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("129:390:367503", "129:390:367504");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("joins a typed array's elements across chunks", () => {
    const getSource = (expected: string) => `
      let text = "";
      const getHash = (value: string) => {
        let hash = 0;
        for (const unit of value.split("")) hash = (hash * 31 + unit.charCodeAt(0)) % 1000003;
        return hash;
      };
      const calls: string[] = [];
      const original = Number.prototype.toLocaleString;
      Number.prototype.toLocaleString = function (this: number, ...args: unknown[]) {
        calls.push(\`\${this}/\${args.length}\`);
        if (calls.length === 400) throw new Error(\`at \${this}\`);
        return \`<\${this}>\`;
      };
      for (const size of [0, 1, 63, 64, 65, 129]) {
        const values = Int16Array.from({ length: size }, (_, index) => ((index * 7919) % 2001) - 1000);
        const separator = { toString: () => { calls.push("separator"); return "; "; } };
        const joined = values.join(separator as unknown as string);
        const local = values.toLocaleString();
        text += [size, joined.length, getHash(joined), local.length, getHash(local), calls.length, getHash(calls.join())].join(":") + ";";
      }
      try {
        Int16Array.from({ length: 129 }, (_, index) => index).toLocaleString();
      } catch (error) {
        text += \`\${(error as Error).message}:\${calls.length}\`;
      }
      Number.prototype.toLocaleString = original;
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = [
      "0:0:0:0:0:1:167319;1:5:65739:7:99075:3:99678;63:336:817088:400:599327:67:198855;",
      "64:342:260352:407:213189:132:710292;65:348:227341:414:549646:198:961919;",
      "129:692:512630:822:449920:328:683678;at 71:400",
    ].join("");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("129:692:512630", "129:692:512631");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("makes a string from thousands of code units and code points across chunks", () => {
    const getSource = (expected: string) => `
      let text = "";
      const getHash = (value: string) => {
        let hash = 0;
        for (const unit of value.split("")) hash = (hash * 31 + unit.charCodeAt(0)) % 1000003;
        return hash;
      };
      for (const size of [0, 1, 63, 64, 65, 129]) {
        const calls: number[] = [];
        const getCode = (index: number, code: number) => ({ valueOf: () => (calls.push(index), code) });
        const units = String.fromCharCode(
          ...(Array.from({ length: size }, (_, index) => getCode(index, 65 + ((index * 7919) % 70000))) as unknown as number[]),
        );
        const points = String.fromCodePoint(
          ...(Array.from({ length: size }, (_, index) => getCode(index, (index * 7919) % 0x110000)) as unknown as number[]),
        );
        text += [size, units.length, getHash(units), points.length, getHash(points), calls.length, getHash(calls.join())].join(":") + ";";
      }
      const calls: number[] = [];
      try {
        String.fromCodePoint(
          ...(Array.from({ length: 129 }, (_, index) => ({ valueOf: () => (calls.push(index), index === 70 ? -1 : index) })) as unknown as number[]),
        );
      } catch (error) {
        text += \`\${(error as Error).name}:\${calls.length}\`;
      }
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = [
      "0:0:0:0:0:0:0;1:1:65:1:0:2:47540;63:63:865908:117:835321:126:785769;",
      "64:64:852032:119:524887:128:363083;65:65:429795:121:199675:130:283046;",
      "129:129:687348:249:933119:258:436396;RangeError:71",
    ].join("");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("RangeError:71", "RangeError:72");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("parses a JSON object's members across chunks, reviving each key's last member", () => {
    const getSource = (expected: string) => `
      let text = "";
      const getHash = (value: string) => {
        let hash = 0;
        for (const unit of value.split("")) hash = (hash * 31 + unit.charCodeAt(0)) % 1000003;
        return hash;
      };
      for (const size of [0, 1, 63, 64, 65, 129]) {
        const members = Array.from({ length: size }, (_, index) => \`"k\${(index * 37) % 50}":\${index % 3 === 0 ? \`[\${index}]\` : index}\`);
        const calls: string[] = [];
        const parsed = JSON.parse(\`{\${members.join(",")}}\`, (key, value, context?: { source?: string }) => {
          calls.push(\`\${key}=\${context?.source ?? typeof value}\`);
          return typeof value === "number" ? value + 1 : value;
        });
        text += [size, Object.keys(parsed).length, getHash(JSON.stringify(parsed)), calls.length, getHash(calls.join())].join(":") + ";";
      }
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = [
      "0:0:3938:1:151225;1:1:490178:3:764143;63:50:392656:67:131654;",
      "64:50:919176:68:575278;65:50:636994:68:608573;129:50:816072:67:412439;",
    ].join("");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("129:50:816072:67:412439", "129:50:816072:67:412438");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("gives a new array and an arguments object their elements across buckets", () => {
    const getSource = (expected: string) => `
      let text = "";
      const getHash = (value: string) => {
        let hash = 0;
        for (const unit of value.split("")) hash = (hash * 31 + unit.charCodeAt(0)) % 1000003;
        return hash;
      };
      const describe = (array: ArrayLike<unknown>) => {
        const last = Object.getOwnPropertyDescriptor(array, String(array.length - 1));
        const flags = last === undefined ? "-" : [last.writable, last.enumerable, last.configurable].join("");
        return [array.length, getHash(Object.getOwnPropertyNames(array).join()), getHash(JSON.stringify(Array.from(array))), flags].join(":");
      };
      for (const size of [0, 1, 99, 100, 101, 250]) {
        const values = Array.from({ length: size }, (_, index) => (index * 37) % 101);
        const split = values.join(",").split(",");
        split[150] = "x";
        split.push("y");
        const getArguments = function (..._: number[]) {
          return arguments;
        };
        const keys = Object.keys(Object.fromEntries(values.map((value, index) => [\`k\${value}-\${index}\`, value])));
        text += [describe(split), describe(values.toReversed()), describe(values.toSpliced(50, 3, -1)), describe(getArguments(...values)), getHash(keys.join())].join("|") + ";";
      }
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = [
      "152:920023:832376:truetruetrue|0:594058:2914:-|1:154394:755832:truetruetrue|0:661962:2914:-|0;",
      "152:920023:148775:truetruetrue|1:154394:89032:truetruetrue|2:170131:929460:truetruetrue|1:972304:89032:truetruetrue|235199;",
      "152:907340:542115:truetruetrue|99:306507:813980:truetruetrue|97:183960:418936:truetruetrue|99:197699:573284:truetruetrue|741050;",
      "152:157383:900218:truetruetrue|100:822622:729363:truetruetrue|98:972751:75028:truetruetrue|100:205765:242502:truetruetrue|686246;",
      "152:155249:500665:truetruetrue|101:416298:428706:truetruetrue|99:306507:746289:truetruetrue|101:173438:949256:truetruetrue|195358;",
      "251:96220:590072:truetruetrue|250:299485:766427:truetruetrue|248:827650:302748:truetruetrue|250:489248:420040:truetruetrue|947575;",
    ].join("");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("250:489248:420040", "250:489248:420041");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("parses JSON with and without a callable reviver", () => {
    const getSource = (expected: string) => `
      let text = "";
      const getHash = (value: string) => {
        let hash = 0;
        for (const unit of value.split("")) hash = (hash * 31 + unit.charCodeAt(0)) % 1000003;
        return hash;
      };
      const document = { a: [1, 2.5, { b: "c", d: [true, null] }], e: { f: -0, a: 3 }, g: Array.from({ length: 130 }, (_, index) => index % 7) };
      const source = JSON.stringify(document).replace('"a":3', '"a":3,"a":4');
      const calls: string[] = [];
      const revive = (key: string, value: unknown, context?: { source?: string }) => {
        calls.push(\`\${key}=\${context?.source ?? typeof value}\`);
        return typeof value === "number" ? value * 2 : value;
      };
      const revivers: unknown[] = [undefined, {}, revive, new Proxy(revive, {}), new Proxy({}, {})];
      for (const reviver of revivers) {
        const parsed = JSON.parse(source, reviver as never);
        text += [getHash(JSON.stringify(parsed)), calls.length, getHash(calls.join())].join(":") + ";";
      }
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = "546821:0:0;546821:0:0;267604:143:567419;267604:286:465905;546821:286:465905;";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("267604:143:567419", "267604:143:567418");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("copies buffer pages independently across slice, copyWithin and transfer", () => {
    const source = `
      const buffer = new ArrayBuffer(769, { maxByteLength: 1024 });
      const source = new Uint8Array(buffer);
      source[255] = 1;
      source[256] = 2;
      source[511] = 3;
      source[768] = 4;
      const full = new Uint8Array(buffer.slice());
      const middle = new Uint8Array(buffer.slice(256, 768));
      const tail = new Uint8Array(buffer.slice(255));
      source[256] = 5;
      full[511] = 6;
      middle[0] = 7;
      tail[1] = 8;
      if (full[256] !== 2 || source[256] !== 5 || source[511] !== 3) throw new Error("shared write");
      if (middle[255] !== 3 || tail[0] !== 1 || tail[513] !== 4) throw new Error("offset");
      source.copyWithin(256, 0, 512);
      if (source[511] !== 1 || source[512] !== 5) throw new Error("overlap");
      buffer.resize(512);
      buffer.resize(769);
      const moved = new Uint8Array(buffer.transfer(1024));
      if (source.length !== 0 || moved[511] !== 1 || moved[512] !== 0 || moved[768] !== 0) {
        throw new Error("resize");
      }
      if (full[768] !== 4 || middle[0] !== 7 || tail[1] !== 8) throw new Error("detached copy");
    `;

    it("preserves the original bytes and clears the truncated range", async () => {
      expect(() => runInNewContext(source)).not.toThrow();
      expect((await checkScript(source)).message).toBeUndefined();
    });

    it("rejects an overlapping copy that reads the bytes it just wrote", async () => {
      const wrong = source.replace("source[512] !== 5", "source[512] !== 0");
      expect(() => runInNewContext(wrong)).toThrow("overlap");
      expect((await checkScript(wrong)).message).toContain(THREW);
    });
  });

  describe("stores a typed array's elements across byte pages", () => {
    const getSource = (expected: string) => `
      let text = "";
      const getHash = (bytes: Uint8Array) => {
        let hash = 0;
        for (const byte of bytes) hash = (hash * 31 + byte) % 1000003;
        return hash;
      };
      const buffer = new ArrayBuffer(1100);
      const view = new DataView(buffer);
      const words = new Int32Array(buffer, 12, 270);
      words.fill(-123456789, 3, 200);
      for (let index = 0; index < 270; index += 7) words[index] = index * 1000003;
      view.setFloat64(253, Math.PI, true);
      view.setUint16(511, 0xabcd);
      text += getHash(new Uint8Array(buffer)) + ";";
      words.reverse();
      text += getHash(new Uint8Array(buffer)) + ";";
      new Float64Array(buffer, 520, 70).set([1.5, -2.25, NaN], 60);
      new Int16Array(buffer, 8, 500).sort();
      text += getHash(new Uint8Array(buffer)) + ";";
      const bytes = Uint8Array.from({ length: 300 }, (_, index) => (index * 7919) % 256);
      text += [getHash(bytes.toSorted()), getHash(bytes.toReversed()), getHash(bytes.slice(5, 290)), getHash(new Uint8Array(new Float32Array(bytes).buffer))].join(":") + ";";
      const resizable = new ArrayBuffer(600, { maxByteLength: 600 });
      const shrinking = new Uint16Array(resizable);
      shrinking.set(Array.from({ length: 300 }, (_, index) => (index * 7919) % 65536));
      shrinking.sort((left, right) => {
        if (resizable.byteLength === 600) resizable.resize(300);
        return left - right;
      });
      text += [shrinking.length, getHash(new Uint8Array(resizable))].join(":") + ";";
      resizable.resize(600);
      shrinking.fill({ valueOf: () => (resizable.resize(260), 9) } as unknown as number, 2);
      text += [shrinking.length, getHash(new Uint8Array(resizable))].join(":");
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = "387505;518159;639084;69618:666030:429389:288694;150:655352;130:120016";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("150:655352", "150:655353");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("reserves a growable buffer's maxByteLength without building its bytes", () => {
    const getSource = (expected: string) => `
      const results: string[] = [];
      const attempt = (run: () => unknown) => {
        try {
          results.push(String(run()));
        } catch (error) {
          results.push(error instanceof Error ? error.name : String(error));
        }
      };
      attempt(() => new SharedArrayBuffer(0, { maxByteLength: 2 ** 28 }).maxByteLength);
      attempt(() => new ArrayBuffer(8, { maxByteLength: 2 ** 40 }).maxByteLength);
      attempt(() => new ArrayBuffer(0, { maxByteLength: 7 * 1125899906842624 }).maxByteLength);
      attempt(() => new ArrayBuffer(0, { maxByteLength: 2 ** 53 - 1 }).maxByteLength);
      attempt(() => {
        const buffer = new ArrayBuffer(0, { maxByteLength: 2 ** 40 });
        buffer.resize(16);
        return buffer.byteLength;
      });
      attempt(() => new ArrayBuffer(4, { maxByteLength: 2 ** 30 }).transfer().maxByteLength);
      attempt(() => {
        const buffer = new SharedArrayBuffer(2, { maxByteLength: 2 ** 33 });
        buffer.grow(10);
        return buffer.byteLength + "/" + buffer.maxByteLength;
      });
      attempt(() => new ArrayBuffer(7 * 1125899906842624).byteLength);
      const text = results.join(";");
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "268435456;1099511627776;RangeError;RangeError;16;1073741824;10/8589934592;RangeError";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("268435456", "RangeError");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });

    it("stops at a buffer of more bytes than tla-ts builds, which Node allocates", async () => {
      const source = `
        const buffer = new ArrayBuffer(0, { maxByteLength: 2 ** 30 });
        try {
          buffer.resize(2 ** 27);
        } catch {
          throw new Error("unreachable");
        }
      `;
      expect(() => runInNewContext(stripTypeScriptTypes(source))).not.toThrow();
      expect((await checkScript(source)).message).toContain(
        "tla-ts can't build an ArrayBuffer of more than 67108864 bytes",
      );
    });
  });

  describe("computes BigInts up to the size that V8 allows", () => {
    const getSource = (expected: string) => `
      const top = 2n ** 30n;
      const huge = 2n ** 70n;
      const text = [
        () => 2n ** top,
        () => (-2n) ** top,
        () => 3n ** top,
        () => 0n ** huge,
        () => 1n ** huge,
        () => (-1n) ** (huge + 1n),
        () => 1n << top,
        () => -1n << top,
        () => 3n << (top - 1n),
        () => 1n << huge,
        () => 0n << top,
        () => 0n << huge,
        () => 1n >> -top,
        () => 0n >> -huge,
        () => 5n >> top,
        () => -5n >> top,
        () => 5n >> huge,
        () => -5n >> huge,
        () => 5n << -huge,
        () => -5n << -huge,
        () => (2n ** 100000n) % 1000007n,
        () => (1n << 100000n) % 1000007n,
        () => (-2n) ** 100001n % 1000007n,
        () => (1n << 100000n) * 0n,
        () => ((1n << 1000000n) * 3n) >> 999999n,
        () => 2n ** 2000000n >> 1999999n,
      ]
        .map((run) => {
          try {
            return String(run());
          } catch (error) {
            return error.name;
          }
        })
        .join(",");
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected =
      "RangeError,RangeError,RangeError,0,1,-1,RangeError,RangeError,RangeError,RangeError,0,0,RangeError,0,0,-1,0,-1,0,-1,351226,351226,-702452,0,6,2";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("RangeError,RangeError", "0,RangeError");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow(expected);
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });

    it.each(["3n ** (2n ** 30n - 1n)", "3n ** 677900000n", "(10n ** 20n) ** 16200000n"])(
      "throws at %s, as Node does",
      async (expression) => {
        const source = `
        let name = "none";
        try {
          ${expression};
        } catch (error) {
          name = error.name;
        }
        if (name !== "RangeError") throw new Error(name);
      `;
        expect((await checkScript(source)).message).toBeUndefined();
      },
    );

    it.each(["3n ** 677400000n", "(10n ** 20n) ** 16100000n"])(
      "stops at %s, whose value Node computes",
      async (expression) => {
        expect((await checkScript(`${expression};`)).message).toContain(
          "tla-ts can't multiply two BigInts of more than 983,025 bits",
        );
      },
    );
  });

  describe("compares values of different types as unequal", () => {
    const getSource = (expected: string) => `
      const values: unknown[] = [null, true, "", 0];
      const result = [JSON.stringify(""), JSON.stringify([true, ""]), values.indexOf(""), values.includes(false)].join();
      if (result !== '${expected}') throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource('"",[true,""],2,false'))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource('"",[true,""],1,false'))).message).toContain(THREW);
    });
  });

  describe("runs the helpers of the iterators that collections and arrays give", () => {
    const getSource = (expected: string) => `
      const set = new Set([1, 2, 3]);
      const map = new Map([["a", 1], ["b", 2]]);
      const result = [
        set.values().every((value) => value > 0),
        map.keys().some((key) => key === "b"),
        [5, 6].entries().map((entry) => entry.join(":")).toArray().join(" "),
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("true,true,0:5 1:6"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("true,false,0:5 1:6"))).message).toContain(THREW);
    });
  });

  describe("runs the built-ins that a generator's helpers and an async disposal reach", () => {
    const getSource = (expected: string) => `
      function* numbers() {
        yield 1;
        yield 2;
        yield 3;
      }
      const helped = numbers()
        .filter((value) => value !== 2)
        .map((value) => value * 10)
        .toArray();
      const stack = new AsyncDisposableStack();
      stack.disposeAsync();
      const result = [helped.join(), stack.disposed].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("10,30,true"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("10,20,30,true"))).message).toContain(THREW);
    });
  });

  describe("reads the tag that every built-in iterator inherits", () => {
    const getSource = (expected: string) => `
      const iterator = ""[Symbol.iterator]();
      delete Object.getPrototypeOf(iterator)[Symbol.toStringTag];
      const result = Object.prototype.toString.call(iterator);
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("[object Iterator]"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("[object Object]"))).message).toContain(THREW);
    });
  });

  describe("runs the methods of a buffer's view", () => {
    const getSource = (expected: string) => `
      const view = new DataView(new ArrayBuffer(4));
      view.setUint8(1, 200);
      const result = [view.getUint8(1), view.getUint8(0), Math.max(1, 5)].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("200,0,5"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("200,0,1"))).message).toContain(THREW);
    });
  });

  describe("binds and assigns through destructuring patterns", () => {
    const getSource = (expected: string) => `
      const { a, b: { c = 5 } = {}, ...rest } = { a: 1, x: 2, y: 3 } as { a: number; b?: { c?: number }; x: number; y: number };
      const [p, , q = 9, ...others] = [1, 2, undefined, 4, 5];
      let m = 1;
      let n = 2;
      [m, n] = [n, m];
      let isClosed = false;
      const iterable = {
        [Symbol.iterator]: () => ({ next: () => ({ value: 1, done: false }), return: () => { isClosed = true; return {}; } }),
      };
      const [first] = iterable as unknown as number[];
      const sum = ({ x, y = x + 1 }: { x: number; y?: number }) => x + y;
      const result = [a, c, Object.keys(rest).join(""), p, q, others.join(""), m, n, first, isClosed, sum({ x: 1 })].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("1,5,xy,1,9,45,2,1,1,true,3"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("1,5,xy,1,9,45,2,1,1,false,3"))).message).toContain(
        THREW,
      );
    });
  });

  describe("calls a tag with its site's template object", () => {
    const getSource = (expected: string) => `
      const sites: TemplateStringsArray[] = [];
      const keep = (strings: TemplateStringsArray, ...values: unknown[]) => {
        sites.push(strings);
        return strings.raw.join("|") + "#" + values.join();
      };
      let text = "";
      for (let index = 0; index < 2; index++) text = keep\`a\${index}b\\n\`;
      const result = [text, sites[0] === sites[1], Object.isFrozen(sites[0])].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("a|b\\\\n#1,true,true"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("a|b\\\\n#1,false,true"))).message).toContain(THREW);
    });
  });

  describe("scopes a block's function declaration to the block in strict mode", () => {
    const getSource = (expected: string) => `
      let inner = "";
      {
        function scoped() {
          return 1;
        }
        inner = typeof scoped;
      }
      const result = [inner, typeof (globalThis as Record<string, unknown>).scoped].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("function,undefined"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("function,function"))).message).toContain(THREW);
    });
  });

  describe("stops where the host's locale or date parsing would decide", () => {
    const getSource = (expected: string) => `
      const result = [
        Date.parse("1970-01-01T00:00:00.000Z"),
        new Date(0).toISOString(),
        "Ab".toLocaleLowerCase(),
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("0,1970-01-01T00:00:00.000Z,ab"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("0,1970-01-01T00:00:00.000Z,Ab"))).message).toContain(
        THREW,
      );
    });

    it("stops at a computed date string outside ECMA-262's formats", async () => {
      expect((await checkScript('Date.parse("Thu Jan 01 " + 1970);')).message).toContain(
        "tla-ts can't",
      );
    });
  });

  describe("maps case in a locale that tailors it as Node does", () => {
    const getSource = (expected: string) => `
      const result = [
        "\u0130".toLocaleLowerCase("tr"),
        "I".toLocaleLowerCase("az"),
        "i\u0307".toLocaleUpperCase("lt"),
        "\u0130".toLocaleLowerCase("und").length,
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;
    const expected = "i,\u0131,I,2";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = "i,i,I,2";
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("reads a date string outside ECMA-262's formats that the program writes as the host does", () => {
    const getSource = (expected: string) => `
      const result = [
        new Date("10/31/2010 08:00").getTime(),
        Date.parse("-000000-03-31T00:45Z"),
        new Date({}).getTime(),
        Date.parse("Thu, 01 Jan 1970 00:00:00 GMT+0100"),
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource(`${Date.parse("10/31/2010 08:00")},NaN,NaN,-3600000`)))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(`${Date.parse("10/31/2010 08:00")},NaN,NaN,NaN`))).message,
      ).toContain(THREW);
    });
  });

  describe("joins the elements' toLocaleString with their locales and options, as ECMA-402 does", () => {
    const getSource = (expected: string) => `
      const seen: string[] = [];
      const element = {
        toLocaleString(...args: unknown[]) {
          seen.push(args.length + ":" + String(args[0]));
          return "e";
        },
      };
      const result = [
        [undefined, element, null, element].toLocaleString("zh", {}),
        Array.prototype.toLocaleString.call({ length: 2, 0: element, 1: element }),
        new Uint8Array(2).subarray(0, 0).toLocaleString(),
        ({ toString: () => "plain" }).toLocaleString(),
        [true, "x"].toLocaleString(),
        seen.join(" "),
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource(",e,,e|e,e||plain|true,x|2:zh 2:zh 2:undefined 2:undefined")))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(",e,,e|e,e||plain|true,x|1:zh 1:zh 0:undefined 0:undefined")))
          .message,
      ).toContain(THREW);
    });

    it("formats an element whose toLocaleString reads the host's locale as the host does", async () => {
      expect(
        (
          await checkScript(
            'if ([1234.5].toLocaleString() !== "1,234.5") throw new Error("other");',
          )
        ).message,
      ).toBeUndefined();
      expect(
        (await checkScript('if ([1234.5].toLocaleString() !== "1234.5") throw new Error("other");'))
          .message,
      ).toContain(THREW);
    });
  });

  describe("resumes a generator where it yielded", () => {
    const getSource = (expected: string) => `
      const log: unknown[] = [];
      function* inner() {
        const received = yield "i1";
        log.push("inner got " + received);
        return "inner done";
      }
      function* outer() {
        try {
          log.push(yield* inner());
          log.push(1 + (yield "o1") * 2);
          while (true) {
            const value = yield "loop";
            if (value === undefined) break;
            log.push(value);
          }
        } catch (error) {
          log.push("caught " + error);
          yield "after catch";
        } finally {
          log.push("finally");
        }
      }
      const generator = outer();
      log.push(generator.next().value);
      log.push(generator.next("a").value);
      log.push(generator.next(5).value);
      log.push(generator.next("v1").value);
      log.push(generator.throw("boom").value);
      log.push(generator.next().done);
      const methods = { *pair() { yield 1; yield 2; } };
      for (const value of methods.pair()) log.push(value);
      class Single { *[Symbol.iterator]() { yield "c"; } }
      log.push([...new Single()].join());
      function* countdown(count: number): Generator<number, number> {
        while (count > 0) yield yield* countdown(--count);
        return 34;
      }
      log.push([...countdown(2)].join());
      const result = log.join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "i1|inner got a|inner done|o1|11|loop|v1|loop|caught boom|after catch|finally|true|1|2|c|34,34,34",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "i1|inner got a|inner done|o1|11|loop|v1|loop|caught boom|after catch|finally|true|1|2|c|34,34",
            ),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("resumes an async function when the promise it awaits settles", () => {
    const getSource = (expected: string) => `
      const log: string[] = [];
      const settle = (value: number) => new Promise<number>((resolve) => resolve(value));
      const add = async (left: number, right: number) => (await settle(left)) + (await settle(right));
      class Rejecting {
        async run(value: number) {
          try {
            await Promise.reject(new Error("no " + value));
          } catch (error) {
            return (error as Error).message;
          }
          return "unreached";
        }
      }
      async function main() {
        log.push(String(await add(1, 2)));
        log.push(await new Rejecting().run(3));
        for (const promise of [settle(4), settle(5)]) log.push(String(await promise));
        try {
          await (async () => {
            throw new TypeError("t");
          })();
        } catch (error) {
          log.push((error as Error).name);
        }
        return log.join("|");
      }
      log.push("sync");
      main().then((result) => {
        if (result !== "${expected}") throw new Error(result);
      });
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("sync|3|no 3|4|5|TypeError"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("3|no 3|4|5|TypeError|sync"))).message).toContain(THREW);
    });
  });

  describe("queues an async generator's results as promises", () => {
    const getSource = (expected: string) => `
      const log: unknown[] = [];
      async function* numbers() {
        const received = yield 1;
        log.push("got " + received);
        yield await Promise.resolve(2);
        return 3;
      }
      const iterator = numbers();
      iterator
        .next()
        .then((first) => {
          log.push(first.value);
          return iterator.next("a");
        })
        .then((second) => {
          log.push(second.value);
          return iterator.next();
        })
        .then((last) => {
          log.push(last.value, last.done);
          if (log.join() !== "${expected}") throw new Error(log.join());
        });
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("1,got a,2,3,true"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("1,got a,2,3,false"))).message).toContain(THREW);
    });
  });

  describe("awaits each result of a for-await statement's iterator", () => {
    const getSource = (expected: string) => `
      const log: string[] = [];
      async function* numbers() {
        yield 1;
        yield await Promise.resolve(2);
      }
      const closing = {
        [Symbol.asyncIterator]() {
          return {
            next: async () => ({ value: "c", done: false }),
            return: async () => {
              log.push("closed");
              return {};
            },
          };
        },
      };
      async function main() {
        for await (const value of numbers()) log.push(String(value));
        for await (const value of [Promise.resolve("a"), "b"]) log.push(value);
        for await (const value of closing) {
          log.push(value);
          break;
        }
        log.push("after");
      }
      main().then(() => {
        if (log.join() !== "${expected}") throw new Error(log.join());
      });
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("1,2,a,b,c,closed,after"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("1,2,a,b,c,after"))).message).toContain(THREW);
    });
  });

  describe("disposes a using declaration's resources once its scope completes", () => {
    const getSource = (expected: string) => `
      const log: string[] = [];
      const resource = (name: string) => ({
        [Symbol.dispose]() {
          log.push("dispose " + name);
        },
      });
      {
        using first = resource("a"),
          second = resource("b");
        using none = null;
        log.push("body");
      }
      function returning() {
        using held = resource("c");
        return "ret";
      }
      log.push(returning());
      for (using each of [resource("d1"), resource("d2")]) log.push("iter");
      for (using head = resource("e"), unused = null; !log.includes("for"); ) log.push("for");
      try {
        using throwing = {
          [Symbol.dispose]() {
            throw new Error("g");
          },
        };
        throw new Error("body");
      } catch (error) {
        log.push(error.constructor.name + ":" + error.error.message + "/" + error.suppressed.message);
      }
      try {
        using bad = 1 as unknown as Disposable;
      } catch (error) {
        log.push(error.constructor.name);
      }
      const result = log.join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "body,dispose b,dispose a,dispose c,ret,iter,dispose d1,iter,dispose d2,for,dispose e,SuppressedError:g/body,TypeError",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "body,dispose a,dispose b,dispose c,ret,iter,dispose d1,iter,dispose d2,for,dispose e,SuppressedError:g/body,TypeError",
            ),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("awaits the disposal of an await using declaration's resources", () => {
    const getSource = (expected: string) => `
      const log: string[] = [];
      const resource = (name: string) => ({
        async [Symbol.asyncDispose]() {
          await null;
          log.push("dispose " + name);
        },
      });
      const syncOnly = {
        [Symbol.dispose]() {
          log.push("sync");
        },
      };
      async function run() {
        {
          await using first = resource("a"),
            second = syncOnly;
          await using none = undefined;
          log.push("body");
        }
        for (await using each of [resource("c")]) log.push("iter");
        for await (await using each of [resource("d")]) log.push("iter2");
        log.push("end");
      }
      run().then(() => {
        if (log.join() !== "${expected}") throw new Error(log.join());
      });
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("body,sync,dispose a,iter,dispose c,iter2,dispose d,end")))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource("body,dispose a,sync,iter,dispose c,iter2,dispose d,end")))
          .message,
      ).toContain(THREW);
    });

    const getModule = (expected: string) => `
      const log: string[] = [];
      {
        await using held = {
          async [Symbol.asyncDispose]() {
            log.push("disposed");
          },
        };
        log.push("body");
      }
      if (log.join() !== "${expected}") throw new Error(log.join());
    `;

    it("agrees with Node where a module's code awaits the disposal", async () => {
      expect((await checkModule(getModule("body,disposed"))).message).toBeUndefined();
    });

    it("rejects another result where a module's code awaits the disposal", async () => {
      expect((await checkModule(getModule("body"))).message).toContain(THREW);
    });
  });

  describe("reads await as an operator in a module that neither imports nor exports", () => {
    const getSource = (expected: string) => `
      let isRead = false;
      const x = { get y() { isRead = true; return 1; } };
      const g = 2;
      const values = [await [], await \`\`, String(await /x.y/g)];
      if (isRead || values.join("|") !== "${expected}") throw new Error(values.join("|"));
    `;
    const runNode = (source: string) =>
      spawnSync(process.execPath, ["--input-type=module", "-e", source], { encoding: "utf8" })
        .status;

    it("agrees with Node", async () => {
      expect(runNode(getSource("||/x.y/g"))).toBe(0);
      expect((await checkModule(getSource("||/x.y/g"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(runNode(getSource("||0.5"))).toBe(1);
      expect((await checkModule(getSource("||0.5"))).message).toContain(THREW);
    });
  });

  describe("awaits the value that an async generator returns", () => {
    const getSource = (expected: string) => `
      const actual: string[] = [];
      async function* implicit() {}
      async function* explicit() {
        return undefined;
      }
      Promise.resolve(0)
        .then(() => actual.push("tick 1"))
        .then(() => actual.push("tick 2"))
        .then(() => {
          if (actual.join() !== "${expected}") throw new Error(actual.join());
        });
      implicit().next().then(() => actual.push("implicit"));
      explicit().next().then(() => actual.push("explicit"));
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("tick 1,implicit,tick 2,explicit"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("tick 1,implicit,explicit,tick 2"))).message).toContain(
        THREW,
      );
    });
  });

  describe("throws what a promise capability's reject function throws", () => {
    const getSource = (expected: string) => `
      class Rejecting {
        constructor(executor: (resolve: () => void, reject: () => void) => void) {
          executor(
            () => {},
            () => {
              throw new Error("from reject");
            },
          );
        }
        static resolve() {
          throw new Error("from resolve");
        }
      }
      let caught = "none";
      try {
        Promise.race.call(Rejecting, [1]);
      } catch (error) {
        caught = (error as Error).message;
      }
      if (caught !== "${expected}") throw new Error(caught);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("from reject"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("none"))).message).toContain(THREW);
    });
  });

  describe("runs each timer of no delay as a task once the jobs before it ran", () => {
    const getSource = (expected: string) => `
      declare function setTimeout(callback: () => void): void;
      const log: string[] = [];
      setTimeout(() => {
        log.push("t1");
        Promise.resolve().then(() => log.push("j2"));
        setTimeout(() => {
          log.push("t3");
          if (log.join() !== "${expected}") throw new Error(log.join());
        });
      });
      setTimeout(() => log.push("t2"));
      Promise.resolve().then(() => log.push("j1"));
      log.push("sync");
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("sync,j1,t1,j2,t2,t3"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("sync,t1,j1,j2,t2,t3"))).message).toContain(THREW);
    });

    it("stops where a program reads what setTimeout returns", async () => {
      const source =
        "declare function setTimeout(callback: () => void): unknown; const timer = setTimeout(() => {});";
      expect((await checkScript(source)).message).toContain("tla-ts can't");
    });
  });

  describe("runs a program whose object has a property named setTimeout", () => {
    const getSource = (expected: string) => `
      declare function setTimeout(callback: () => void): void;
      const log: string[] = [];
      const host = { setTimeout: (name: string) => log.push(name) };
      host.setTimeout("own");
      setTimeout(() => {
        log.push("timer");
        if (log.join() !== "${expected}") throw new Error(log.join());
      });
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("own,timer"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("timer,own"))).message).toContain(THREW);
    });
  });

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "runs a named time zone from the host's recorded table",
    () => {
      const getSource = (expected: string) => `
      const zoned = new Temporal.ZonedDateTime(1588402800_000_000_000n, "America/Vancouver");
      const gap = Temporal.ZonedDateTime.from({
        year: 2020,
        month: 3,
        day: 8,
        hour: 2,
        minute: 30,
        timeZone: "America/Vancouver",
      });
      const fold = Temporal.PlainDateTime.from("2020-11-01T01:30").toZonedDateTime("America/Vancouver", {
        disambiguation: "later",
      });
      const later = new Temporal.ZonedDateTime(2200000000_000_000_000n, "America/Vancouver");
      const link = new Temporal.ZonedDateTime(0n, "Asia/Calcutta");
      let rejected = "none";
      try {
        new Temporal.ZonedDateTime(0n, "Mars/Olympus");
      } catch (error) {
        rejected = (error as Error).name;
      }
      const result = [
        zoned.offset,
        gap.toString(),
        fold.offset,
        String(zoned.getTimeZoneTransition("next")),
        later.offset,
        link.timeZoneId,
        link.equals(new Temporal.ZonedDateTime(0n, "Asia/Kolkata")),
        rejected,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        expect(
          (
            await checkScript(
              getSource(
                "-07:00|2020-03-08T03:30:00-07:00[America/Vancouver]|-08:00|2020-11-01T01:00:00-08:00[America/Vancouver]|-07:00|Asia/Calcutta|true|RangeError",
              ),
            )
          ).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (
            await checkScript(
              getSource(
                "-07:00|2020-03-08T03:30:00-07:00[America/Vancouver]|-07:00|2020-11-01T01:00:00-08:00[America/Vancouver]|-07:00|Asia/Calcutta|true|RangeError",
              ),
            )
          ).message,
        ).toContain(THREW);
      });

      it("stops at a time zone that the table leaves out", async () => {
        const source = 'new Temporal.ZonedDateTime(0n, ["Europe", "Oslo"].join("/"));';
        expect((await checkScript(source)).message).toContain("tla-ts can't");
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "runs the calendars other than ISO 8601",
    () => {
      const getSource = (expected: string) => `
      const hebrew = Temporal.PlainDate.from({ year: 5784, monthCode: "M05L", day: 30, calendar: "hebrew" });
      const reiwa = Temporal.PlainDate.from({ era: "reiwa", eraYear: 1, month: 5, day: 1, calendar: "japanese" });
      const umalqura = Temporal.PlainDate.from("2024-03-11[u-ca=islamic-umalqura]");
      const coptic = Temporal.PlainYearMonth.from({ year: 1740, month: 13, calendar: "coptic" });
      const persian = Temporal.PlainMonthDay.from({ monthCode: "M12", day: 30, calendar: "persian" });
      let rejected = "none";
      try {
        Temporal.PlainDate.from({ year: 5785, monthCode: "M05L", day: 1, calendar: "hebrew" }, { overflow: "reject" });
      } catch (error) {
        rejected = (error as Error).name;
      }
      const result = [
        hebrew.toString(),
        hebrew.month,
        hebrew.monthsInYear,
        hebrew.add({ years: 1 }).monthCode,
        hebrew.until("2027-01-05[u-ca=hebrew]", { largestUnit: "years" }).toString(),
        reiwa.subtract({ days: 1 }).era,
        reiwa.subtract({ days: 1 }).eraYear,
        umalqura.year + "-" + umalqura.month + "-" + umalqura.day,
        umalqura.daysInMonth,
        coptic.daysInMonth,
        coptic.toString(),
        persian.toString(),
        rejected,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        const expected =
          "2024-03-10[u-ca=hebrew]|6|13|M06|P2Y9M26D|heisei|31|1445-9-1|30|5|2024-09-06[u-ca=coptic]|1972-03-20[u-ca=persian]|RangeError";
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected =
          "2024-03-10[u-ca=hebrew]|6|13|M06|P2Y9M26D|heisei|31|1445-9-1|30|6|2024-09-06[u-ca=coptic]|1972-03-20[u-ca=persian]|RangeError";
        expect((await checkScript(getSource(expected))).message).toContain(THREW);
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "runs the Chinese and Dangi calendars from the years that the host's table records",
    () => {
      const getSource = (expected: string) => `
      const date = Temporal.PlainDate.from({ year: 2023, monthCode: "M02L", day: 29, calendar: "chinese" });
      const dangi = Temporal.PlainDate.from("2023-03-22[u-ca=dangi]");
      const monthDay = Temporal.PlainMonthDay.from({ monthCode: "M09L", day: 30, calendar: "chinese" });
      let rejected = "none";
      try {
        Temporal.PlainMonthDay.from({ monthCode: "M01L", day: 1, calendar: "chinese" }, { overflow: "reject" });
      } catch (error) {
        rejected = (error as Error).name;
      }
      const result = [
        date.toString(),
        date.month,
        date.monthsInYear,
        date.daysInYear,
        date.era,
        date.add({ years: 1 }).monthCode,
        date.add({ months: 13 }).toString(),
        date.until("2025-06-01[u-ca=chinese]", { largestUnit: "years" }).toString(),
        dangi.monthCode,
        dangi.day,
        monthDay.toString(),
        monthDay.monthCode,
        rejected,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        const expected =
          "2023-04-19[u-ca=chinese]|3|13|384||M02|2024-05-07[u-ca=chinese]|P2Y2M6D|M02L|1|1972-11-05[u-ca=chinese]|M09|RangeError";
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected =
          "2023-04-19[u-ca=chinese]|3|13|384||M02|2024-05-07[u-ca=chinese]|P2Y2M6D|M02L|1|1972-11-05[u-ca=chinese]|M09L|RangeError";
        expect((await checkScript(getSource(expected))).message).toContain(THREW);
      });

      it("stops at a year that the host's table leaves out", async () => {
        const source =
          'Temporal.PlainDate.from({ year: 3000, month: 1, day: 1, calendar: "chinese" });';
        expect((await checkScript(source)).message).toContain("tla-ts can't");
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "formats Temporal's toLocaleString through the host's recorded English patterns",
    () => {
      const getSource = (expected: string) => `
      const date = new Temporal.PlainDate(2024, 12, 26);
      const time = new Temporal.PlainTime(14, 5, 9, 321);
      const instant = Temporal.Instant.from("2024-12-26T11:46:40.321Z");
      const read: string[] = [];
      const options = new Proxy(
        { month: "long" },
        {
          get: (target, key) => {
            read.push(String(key));
            return Reflect.get(target, key);
          },
        },
      );
      let errors = "";
      for (const make of [
        () => date.toLocaleString("en", { month: "longer" } as unknown as Intl.DateTimeFormatOptions),
        () => date.toLocaleString("en", { timeStyle: "short" }),
        () => time.toLocaleString("en", { dateStyle: "short" }),
        () => Temporal.PlainDate.prototype.toLocaleString.call(time),
      ]) {
        try {
          make();
        } catch (error) {
          errors += (error as Error).name + ";";
        }
      }
      const result = [
        date.toLocaleString(),
        date.toLocaleString("en", options),
        read.join(","),
        time.toLocaleString("en-US", { hourCycle: "h23", hour: "numeric" }),
        instant.toLocaleString("en", { dateStyle: "full", timeStyle: "short" }),
        errors,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;
      const read =
        "localeMatcher,calendar,numberingSystem,hour12,hourCycle,timeZone,weekday,era,year,month,day,dayPeriod,hour,minute,second,fractionalSecondDigits,timeZoneName,formatMatcher,dateStyle,timeStyle";

      it("agrees with Node", async () => {
        const expected = `12/26/2024|December|${read}|14|Thursday, December 26, 2024 at 11:46 AM|RangeError;TypeError;TypeError;TypeError;`;
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected = `12/26/2024|December|${read}|14|Thursday, December 26, 2024 at 11:46 PM|RangeError;TypeError;TypeError;TypeError;`;
        expect((await checkScript(getSource(expected))).message).toContain(THREW);
      });

      it("stops at a locale other than English for an object that the host's Intl doesn't format", async () => {
        const source = 'new Temporal.PlainDate(2024, 12, [26].length).toLocaleString("de");';
        expect((await checkScript(source)).message).toContain("tla-ts can't");
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "formats the Temporal objects that a program's literals make through the host's Intl",
    () => {
      const getSource = (expected: string) => `
      const date = new Temporal.PlainDate(2021, 8, 4);
      let error = "none";
      try {
        new Intl.DateTimeFormat("en-US", { timeStyle: "short" }).format(date);
      } catch (caught) {
        error = (caught as Error).name;
      }
      try {
        new Intl.DurationFormat("en", { hours: "numeric", minutes: "long" });
      } catch (caught) {
        error += (caught as Error).name;
      }
      const result = [
        date.toLocaleString("de-AT", { dateStyle: "long" }),
        new Intl.DateTimeFormat("en-US", { dateStyle: "short" }).format(date),
        Temporal.Instant.fromEpochMilliseconds(0).toLocaleString("en-US", { timeZone: "UTC", timeStyle: "short" }),
        new Intl.DurationFormat("en", { style: "long" }).format({ hours: 1, minutes: 2 }),
        Temporal.Duration.from({ hours: 1 }).toLocaleString("en"),
        Intl.supportedValuesOf("calendar").includes("chinese"),
        error,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        const expected =
          "4. August 2021|8/4/21|12:00 AM|1 hour, 2 minutes|1 hr|true|TypeErrorRangeError";
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected =
          "4. August 2021|8/4/21|12:00 AM|1 hour, 2 minute|1 hr|true|TypeErrorRangeError";
        expect((await checkScript(getSource(expected))).message).toContain(THREW);
      });

      it("stops at a Temporal object that the program's literals don't make", async () => {
        const source =
          'new Temporal.PlainDate(2021, 8, 4).add({ days: [1].length }).toLocaleString("de-AT");';
        expect((await checkScript(source)).message).toContain("tla-ts can't");
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "formats the Temporal objects that a program converts another to, whose kind it doesn't name",
    () => {
      const getSource = (expected: string) => `
      const date = new Temporal.PlainDate(2000, 1, 1, "gregory");
      let error = "none";
      try {
        new Temporal.PlainDate(2000, 1, 1).toPlainMonthDay().toLocaleString();
      } catch (caught) {
        error = (caught as Error).name;
      }
      const result = [
        date.toPlainYearMonth().toLocaleString(),
        date.toPlainMonthDay().toLocaleString(),
        error,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        const expected = "1/2000|1/1|RangeError";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const wrong = "1/2000|1/1|TypeError";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
        expect((await checkScript(getSource(wrong))).message).toContain(THREW);
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "rejects a Chinese or Dangi year past Temporal's limits before it computes its months",
    () => {
      const getSource = (expected: string) => `
      let errors = "";
      for (const year of [999999, -999999]) {
        try {
          Temporal.PlainMonthDay.from({ year, monthCode: "M06L", day: 30, calendar: "chinese" });
        } catch (error) {
          errors += (error as Error).name + ";";
        }
      }
      const day = Temporal.PlainMonthDay.from({ year: 2000, monthCode: "M05", day: 1, calendar: "dangi" });
      const result = [errors, day.toString()].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        const expected = "RangeError;RangeError;|1972-06-11[u-ca=dangi]";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const wrong = "RangeError;|1972-06-11[u-ca=dangi]";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
        expect((await checkScript(getSource(wrong))).message).toContain(THREW);
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "reads the time zones that Node takes, by their links and names joined of parts",
    () => {
      const getSource = (expected: string) => `
      const zone = new Temporal.ZonedDateTime(0n, "Asia/Calcutta");
      let rejected = "none";
      try {
        new Temporal.ZonedDateTime(0n, "Etc/GMT-" + "0" + 1);
      } catch (error) {
        rejected = (error as Error).name;
      }
      const result = [
        zone.timeZoneId,
        zone.equals(new Temporal.ZonedDateTime(0n, "asia/kolkata")),
        new Temporal.ZonedDateTime(0n, "Etc/GMT-" + 14).timeZoneId,
        rejected,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        const expected = "Asia/Calcutta|true|Etc/GMT-14|RangeError";
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected = "Asia/Calcutta|false|Etc/GMT-14|RangeError";
        expect((await checkScript(getSource(expected))).message).toContain(THREW);
      });

      it("stops at a joined name that the host's table leaves out", async () => {
        const source = 'new Temporal.ZonedDateTime(0n, "Etc/GMT-" + "1x");';
        expect((await checkScript(source)).message).toContain("tla-ts can't");
      });
    },
  );

  describe("lays Intl out as ECMA-402 does, without its locale data", () => {
    const getSource = (expected: string) => `
      let errors = "";
      for (const run of [
        () => Reflect.apply(Intl.PluralRules, undefined, []),
        () => Intl.ListFormat.prototype.format.call({}, []),
        () => Intl.supportedValuesOf("colors" as "unit"),
        () => Intl.getCanonicalLocales([1 as unknown as string]),
        () => Reflect.getOwnPropertyDescriptor(Intl.NumberFormat.prototype, "format")?.get?.call(5),
        () => Intl.Collator.supportedLocalesOf([], { localeMatcher: "first" as "lookup" }),
        () => Intl.getCanonicalLocales("en_US"),
      ]) {
        try {
          run();
        } catch (error) {
          errors += (error as Error).name + ";";
        }
      }
      const result = [
        Object.prototype.toString.call(Intl),
        Intl.Collator.length,
        Intl.DisplayNames.length,
        Intl.Locale.name,
        Object.getOwnPropertyNames(Intl.Locale.prototype).length,
        Object.prototype.toString.call(Intl.Segmenter.prototype),
        Intl.getCanonicalLocales().length,
        Intl.Collator.supportedLocalesOf([]).length,
        Intl.getCanonicalLocales(["EN-us", "en-US", "art-lojban"]).join(),
        Intl.ListFormat.supportedLocalesOf(["art-lojban", "en-US"], { localeMatcher: "lookup" }).join(),
        errors,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      const expected =
        "[object Intl]|0|2|Locale|22|[object Intl.Segmenter]|0|0|en-US,jbo|en-US|TypeError;TypeError;RangeError;TypeError;TypeError;RangeError;RangeError;";
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const expected =
        "[object Intl]|0|2|Locale|22|[object Intl.Segmenter]|0|0|en-US,jbo|jbo,en-US|TypeError;TypeError;RangeError;TypeError;TypeError;RangeError;RangeError;";
      expect((await checkScript(getSource(expected))).message).toContain(THREW);
    });

    describe("rejects a string that isn't a tag as Node does", () => {
      const getInnerSource = (expected: string) => `
        let names = "";
        for (const tag of ["", "en-ß", " en"]) {
          try {
            new Intl.Collator(tag);
          } catch (error) {
            names += (error as Error).name + ";";
          }
        }
        if (names !== "${expected}") throw new Error(names);
      `;

      it("agrees with Node", async () => {
        const expected = "RangeError;RangeError;RangeError;";
        expect(() => runInNewContext(stripTypeScriptTypes(getInnerSource(expected)))).not.toThrow();
        expect((await checkScript(getInnerSource(expected))).message).toBeUndefined();
      });

      it("rejects another error", async () => {
        const expected = "RangeError;RangeError;TypeError;";
        expect(() => runInNewContext(stripTypeScriptTypes(getInnerSource(expected)))).toThrow();
        expect((await checkScript(getInnerSource(expected))).message).toContain(THREW);
      });
    });

    describe("holds a tag whose canonical form Node can't parse, as Node does", () => {
      const getInnerSource = (expected: string) => `
        const cls = "min-w-true";
        const result = [
          new Intl.Collator(cls).resolvedOptions().locale,
          Intl.getCanonicalLocales(cls).join(),
          Intl.Collator.supportedLocalesOf(cls).join(),
          Intl.Collator.supportedLocalesOf("en-a-true").join(),
        ].join("|");
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        const expected = "en-US|min-w||en-a";
        expect(() => runInNewContext(stripTypeScriptTypes(getInnerSource(expected)))).not.toThrow();
        expect((await checkScript(getInnerSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected = "en-US|min-w|min-w|en-a";
        expect(() => runInNewContext(stripTypeScriptTypes(getInnerSource(expected)))).toThrow();
        expect((await checkScript(getInnerSource(expected))).message).toContain(THREW);
      });
    });
  });

  describe("formats the BigInts that a program converts its integers to", () => {
    const getSource = (expected: string) => `
      const values = [0, 1000, -2];
      const result = values.map((value) => BigInt(value).toLocaleString()).join("|");
      if (result !== "${expected}") throw new Error(result);
    `;
    const getArraySource = (expected: string) => `
      const result = new BigInt64Array(2).toLocaleString();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("formats the zeros of a BigInt typed array as Node does", async () => {
      expect(() => runInNewContext(getArraySource("0,0"))).not.toThrow();
      expect((await checkScript(getArraySource("0,0"))).message).toBeUndefined();
      expect(() => runInNewContext(getArraySource("0,1"))).toThrow();
      expect((await checkScript(getArraySource("0,1"))).message).toContain(THREW);
    });

    it("agrees with Node", async () => {
      const expected = "0|1,000|-2";
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = "0|1000|-2";
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("constructs an Intl object of a list of locales that the program names by a variable", () => {
    const getSource = (expected: string) => `
      const locales = ["tlh", "id", "en"];
      const rules = new Intl.PluralRules(locales);
      const result = [rules.select(1), rules.resolvedOptions().locale].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      const expected = "other|id";
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = "one|id";
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("constructs a DurationFormat whose answers a full table leaves out", () => {
    const getSource = (expected: string) => `
      const tags = ["en", "de", "fr", "es", "it", "ja", "ko", "nl", "pt", "ru", "sv", "tr"];
      const values = [${Array.from({ length: 412 }, (_value, index) => index + 0.5).join(", ")}];
      new Intl.NumberFormat(tags[0]).format(values[0]);
      const result = new Intl.DurationFormat("en").resolvedOptions().style;
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource("short")))).not.toThrow();
      expect((await checkScript(getSource("short"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource("long")))).toThrow();
      expect((await checkScript(getSource("long"))).message).toContain(THREW);
    });
  });

  describe("formats the duration strings that a program writes, of either case and sign", () => {
    const getSource = (expected: string) => `
      const format = new Intl.DurationFormat("en", { style: "long" });
      const result = ["p1dt2h", "+PT1H30M", "-P2D"].map((text) => format.format(text)).join("|");
      if (result !== "${expected}") throw new Error(result);
    `;
    const expected = "1 day, 2 hours|1 hour, 30 minutes|-2 days";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });
  });

  describe("reads the locales that a template or a sum writes of a literal prefix", () => {
    const getSource = (expected: string) => `
      const result = [
        ...["h11", "h23"].map(
          (cycle) =>
            new Intl.DateTimeFormat(\`de-u-hc-\${cycle}\`, { hour: "numeric" }).resolvedOptions().hourCycle,
        ),
        Intl.getCanonicalLocales("und-u-ks-" + ["primary"][0])[0],
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      const expected = "h11,h23,und-u-ks-level1";
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = "h11,h23,und-u-ks-primary";
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("constructs an Intl object of each value that Intl.supportedValuesOf gives", () => {
    const getSource = (expected: string) => `
      const result = Intl.supportedValuesOf("calendar")
        .map((calendar) => new Intl.Locale("und", { calendar }).calendar)
        .join();
      if (result !== "${expected}") throw new Error(result);
    `;
    const expected = Intl.supportedValuesOf("calendar").join();

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("buddhist", "gregory");
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });
  });

  describe("compares the strings that a program writes by their ranks in the host's order", () => {
    const words = [
      "a",
      "A",
      "\u00e1",
      "\u00e4",
      "ae",
      "\u00c4pfel",
      "apfel",
      "1",
      "9",
      "10",
      "",
      " ",
    ];
    for (const letter of "bcdefghijklmnopqrstuvwxyz")
      words.push(letter, letter.toUpperCase(), `${letter}\u0301`);
    const source = `
      const words = ${JSON.stringify(words.slice(0, 80))};
      const collator = new Intl.Collator("de", { sensitivity: "base" });
      const result = [
        words.slice().sort(collator.compare).join(),
        words.slice().sort((left, right) => left.localeCompare(right, "sv")).join(),
        collator.compare(words[0], words[1]),
      ].join("|");
    `;
    const expected = String(runInNewContext(`${source}\nresult`));
    const getSource = (text: string) =>
      `${source}\nif (result !== ${JSON.stringify(text)}) throw new Error(result);`;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(expected.endsWith("|0")).toBe(true);
      expect((await checkScript(getSource(`${expected.slice(0, -2)}|-1`))).message).toContain(
        THREW,
      );
    });
  });

  describe("constructs the Intl objects whose options read no locale data", () => {
    const getSource = (expected: string) => `
      const read: string[] = [];
      const options = new Proxy(
        {},
        {
          get: (target, key) => {
            read.push(String(key));
            return Reflect.get(target, key);
          },
        },
      );
      const collator = new Intl.Collator(["EN-us"], options);
      class Lists extends Intl.ListFormat {}
      let errors = "";
      for (const run of [
        () => new Intl.Segmenter([], { granularity: "line" as "word" }),
        () => new Intl.DisplayNames([], {} as Intl.DisplayNamesOptions),
        () => new Intl.RelativeTimeFormat([], { numberingSystem: "ab" }),
        () => new Intl.ListFormat([], 5 as Intl.ListFormatOptions),
        () => Intl.Collator.prototype.resolvedOptions.call(new Intl.Segmenter()),
      ]) {
        try {
          run();
        } catch (error) {
          errors += (error as Error).name + ";";
        }
      }
      const result = [
        read.join(),
        collator instanceof Intl.Collator,
        Object.getPrototypeOf(new Lists()) === Lists.prototype,
        Reflect.apply(Intl.Collator, undefined, []) instanceof Intl.Collator,
        errors,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;
    const read = "usage,localeMatcher,collation,numeric,caseFirst,sensitivity,ignorePunctuation";

    it("agrees with Node", async () => {
      const expected = `${read}|true|true|true|RangeError;TypeError;RangeError;TypeError;TypeError;`;
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const expected = `${read}|true|true|true|RangeError;TypeError;TypeError;TypeError;TypeError;`;
      expect((await checkScript(getSource(expected))).message).toContain(THREW);
    });

    it("stops at a method, which reads locale data", async () => {
      const source = 'new Intl.Collator().compare(String.fromCharCode(233), "b");';
      expect((await checkScript(source)).message).toContain("tla-ts can't");
    });
  });

  describe("constructs an Intl.DateTimeFormat from its options", () => {
    const getSource = (expected: string) => `
      const read: string[] = [];
      const options = new Proxy(
        {},
        {
          get: (target, key) => {
            read.push(String(key));
            return Reflect.get(target, key);
          },
        },
      );
      const format = new Intl.DateTimeFormat(["en-US"], options);
      let errors = "";
      for (const run of [
        () => new Intl.DateTimeFormat([], { dateStyle: "short", hour: "numeric" }),
        () => new Intl.DateTimeFormat([], { calendar: "ab" }),
        () => new Intl.DateTimeFormat([], { fractionalSecondDigits: 4 as 3 }),
        () => new Intl.DateTimeFormat([], { timeZone: "+01:00:30" }),
        () => Intl.DateTimeFormat.prototype.formatToParts.call({}),
      ]) {
        try {
          run();
        } catch (error) {
          errors += (error as Error).name + ";";
        }
      }
      const result = [
        read.join(),
        format instanceof Intl.DateTimeFormat,
        Reflect.apply(Intl.DateTimeFormat, {}, []) instanceof Intl.DateTimeFormat,
        errors,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;
    const read =
      "localeMatcher,calendar,numberingSystem,hour12,hourCycle,timeZone,weekday,era,year,month,day,dayPeriod,hour,minute,second,fractionalSecondDigits,timeZoneName,formatMatcher,dateStyle,timeStyle";

    it("agrees with Node", async () => {
      const expected = `${read}|true|true|TypeError;RangeError;RangeError;RangeError;TypeError;`;
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const expected = `${read}|true|true|TypeError;RangeError;TypeError;RangeError;TypeError;`;
      expect((await checkScript(getSource(expected))).message).toContain(THREW);
    });
  });

  describe("answers Intl's methods from the host's Intl for the literals a program writes", () => {
    const getSource = (expected: string) => `
      const format = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
      const parts = format.formatToParts(-1234.5).map((part) => part.type).join(",");
      const list = new Intl.ListFormat("en-US", { type: "disjunction" });
      const time = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
      const locale = new Intl.Locale("en", { region: "GB" });
      const dates = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
      const words = [...new Intl.Segmenter("en-US", { granularity: "word" }).segment("Hi there")];
      let errors = "";
      for (const run of [
        () => new Intl.NumberFormat("en-US", { style: "currency" }),
        () => new Intl.NumberFormat("en-US", { maximumFractionDigits: 101 }),
        () => new Intl.ListFormat("en-US").format(["a", 1 as unknown as string]),
        () => time.format(1, "fortnight" as "day"),
      ]) {
        try {
          run();
        } catch (error) {
          errors += (error as Error).name + ";";
        }
      }
      const result = [
        format.format(-1234.5),
        parts,
        (12345.678).toLocaleString("en-US"),
        format.resolvedOptions().minimumFractionDigits,
        list.format(["a", "b", "c"]),
        time.format(-1, "day"),
        new Intl.Collator("en-US").compare("a", "B"),
        locale.toString(),
        locale.maximize().toString(),
        dates.format(0),
        words.filter((word) => word.isWordLike).map((word) => word.segment).join("+"),
        errors,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      const expected =
        "-1.234,50\\u00a0€|minusSign,integer,group,integer,decimal,fraction,literal,currency|12,345.678|2|a, b, or c|yesterday|-1|en-GB|en-Latn-GB|Jan 1, 1970|Hi+there|TypeError;RangeError;TypeError;RangeError;";
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const expected =
        "-1.234,50\\u00a0€|minusSign,integer,group,integer,decimal,fraction,literal,currency|12,345.678|2|a, b, or c|tomorrow|-1|en-GB|en-Latn-GB|Jan 1, 1970|Hi+there|TypeError;RangeError;TypeError;RangeError;";
      expect((await checkScript(getSource(expected))).message).toContain(THREW);
    });

    const getCompareSource = (count: number) => `
      const words = [${Array.from({ length: count }, (_value, index) => `"é${index}"`).join(", ")}];
      if (new Intl.Collator("en").compare(words[1], words[2]) !== -1) throw new Error("compare");`;

    it("compares the strings of a program whose ranks the table holds", async () => {
      expect((await checkScript(getCompareSource(80))).message).toBeUndefined();
    });

    it("stops at a compare of a program whose ranks the table can't hold", async () => {
      expect((await checkScript(getCompareSource(5001))).message).toContain("tla-ts can't");
    });
  });

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "formats dates that a program computes and chains legacy Intl objects",
    () => {
      const getSource = (expected: string) => `
      const format = new Intl.DateTimeFormat("en", { hour: "numeric", dayPeriod: "long" });
      const hours: string[] = [];
      for (let hour = 9; hour < 24; hour += 6) hours.push(format.format(Date.UTC(2017, 11, 12, hour)));
      const chained = Intl.NumberFormat.call(Object.create(Intl.NumberFormat.prototype));
      const symbol = Object.getOwnPropertySymbols(chained)[0];
      const result = [
        hours.join(","),
        symbol.description,
        Intl.NumberFormat.prototype.resolvedOptions.call(chained).locale,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        const expected =
          "9 in the morning,3 in the afternoon,9 at night|IntlLegacyConstructedSymbol|en-US";
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected =
          "9 in the morning,3 in the afternoon,9 in the evening|IntlLegacyConstructedSymbol|en-US";
        expect((await checkScript(getSource(expected))).message).toContain(THREW);
      });

      it.each([
        ["reads", "now.length;", "tla-ts can't read a text of the time now"],
        [
          "compares",
          "now === format.format();",
          "tla-ts can't tell whether a text of the time now",
        ],
      ])("stops where a program %s a format of the time now", async (_verb, use, message) => {
        const source = `const format = new Intl.DateTimeFormat(); const now = format.format(); ${use}`;
        expect((await checkScript(source)).message).toContain(message);
      });

      it("runs a program that formats the time now to check a time zone, as Luxon does", async () => {
        const source = `
          const isZone = (timeZone: string) => {
            try {
              new Intl.DateTimeFormat("en-US", { timeZone }).format();
              return true;
            } catch {
              return false;
            }
          };
          if (!isZone("UTC") || isZone("nowhere")) throw new Error("wrong");
        `;
        expect((await checkScript(source)).message).toBeUndefined();
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "answers each locale and options of a DateTimeFormat as Node does, from a shared table",
    () => {
      const getSource = (expected: string) => `
      const locales = ["en-US", "en-GB", "de", "fr", "ja"];
      const options = [{}, { hour: "numeric" }, { timeZone: "UTC" }, { hour12: false, timeZone: "UTC" }] as const;
      const result = locales
        .flatMap((locale) =>
          options.map((option) => {
            const resolved = new Intl.DateTimeFormat(locale, option).resolvedOptions();
            return [resolved.locale, resolved.hourCycle ?? "-", resolved.timeZone].join(" ");
          }),
        )
        .join("|");
      if (result !== "${expected}") throw new Error(result);
    `;
      const bags: Intl.DateTimeFormatOptions[] = [
        {},
        { hour: "numeric" },
        { timeZone: "UTC" },
        { hour12: false, timeZone: "UTC" },
      ];
      const getExpected = () =>
        ["en-US", "en-GB", "de", "fr", "ja"]
          .flatMap((locale) =>
            bags.map((option) => {
              const resolved = new Intl.DateTimeFormat(locale, option).resolvedOptions();
              return [resolved.locale, resolved.hourCycle ?? "-", resolved.timeZone].join(" ");
            }),
          )
          .join("|");

      it("agrees with Node", async () => {
        expect((await checkScript(getSource(getExpected()))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected = getExpected().replace("en-GB", "en-AU");
        expect((await checkScript(getSource(expected))).message).toContain(THREW);
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "runs the locale-sensitive methods of arrays and strings as ECMA-402 does",
    () => {
      const getSource = (expected: string) => `
      const lengths = [{ toLocaleString: (...args: unknown[]) => String(args.length) }].toLocaleString();
      const result = [
        [1234.5, 6].toLocaleString("de-DE"),
        new Int8Array([7]).toLocaleString("en"),
        lengths,
        "a".localeCompare("B", "en"),
        "i".toLocaleUpperCase("tr"),
        "I".toLocaleLowerCase("en"),
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        expect((await checkScript(getSource("1.234,5,6|7|2|-1|İ|i"))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkScript(getSource("1.234,5,6|7|0|-1|İ|i"))).message).toContain(THREW);
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "records the Intl objects of subclasses, computed option names, and locales the host gives back",
    () => {
      const getSource = (expected: string) => `
      const key = "style";
      class Formatter extends Intl.NumberFormat {}
      const result = [
        new Formatter("de-DE").format(1234.5),
        new Intl.NumberFormat("en", { [key]: "percent" }).format(0.5),
        new Intl.NumberFormat("en").format("abc"),
        Intl.getCanonicalLocales(new Intl.NumberFormat().resolvedOptions().locale).join(),
        new Intl.NumberFormat("en", { style: "currency", currency: "USD", currencySign: "accounting", signDisplay: "never" }).format(-5),
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        expect(
          (await checkScript(getSource("1.234,5|50%|NaN|en-US|$5.00"))).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkScript(getSource("1.234,5|50%|NaN|en-US|($5.00)"))).message).toContain(
          THREW,
        );
      });
    },
  );

  describe("orders the ASCII strings that a program builds as V8 orders them in English", () => {
    const source = `
      const characters = [];
      for (let code = 32; code < 127; code++) characters.push(String.fromCharCode(code));
      characters.reverse();
      const words = ["ab", "aB", "Ab", "a b", "a-b", "a", "b"].map((word) => word + characters[0]);
      const compare = (left, right) => left.localeCompare(right, "en");
      const result = characters.sort(compare).join("") + words.sort(compare).join("");
    `;
    const expected = String(runInNewContext(`${source}\nresult`));

    it("agrees with Node", async () => {
      const checked = await checkScript(
        `${source}\nif (result !== ${JSON.stringify(expected)}) throw new Error(result);`,
      );
      expect(checked.message).toBeUndefined();
    });
  });

  describe("answers for a locale that V8 resolves to its default as it answers for none", () => {
    const getSource = (expected: string) => `
      const tags = ["laaaa", "lbaaa", "en-GB"];
      const format = new Intl.NumberFormat(tags[1], { style: "percent" });
      const result = [
        format.format(0.5),
        format.resolvedOptions().locale === new Intl.NumberFormat().resolvedOptions().locale,
        new Intl.NumberFormat(tags[2]).format(1234.5),
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("50%|true|1,234.5"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("50%|false|1,234.5"))).message).toContain(THREW);
    });
  });

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "gives Date's locale strings through Intl.DateTimeFormat",
    () => {
      const getSource = (expected: string) => `
      const date = new Date(0);
      const result = [
        date.toLocaleString("en-US", { timeZone: "UTC" }),
        date.toLocaleDateString("en-US", { month: "long" }),
        date.toLocaleTimeString("en-US", { hour: "numeric" }),
        new Date(Number.NaN).toLocaleString("en-US"),
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        expect(
          (await checkScript(getSource("1/1/1970, 12:00:00 AM|January|12 AM|Invalid Date")))
            .message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (await checkScript(getSource("1/1/1970, 12:00:00 PM|January|12 AM|Invalid Date")))
            .message,
        ).toContain(THREW);
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "records the values that a program's arithmetic of literals makes",
    () => {
      const getSource = (expected: string) => `
      const result = [
        new Intl.NumberFormat("en").format(2 ** 10),
        new Intl.DurationFormat("en").format({ years: 2 ** 32 - 1 }),
        new Intl.NumberFormat("en").format(Number.MAX_SAFE_INTEGER),
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        const expected = "1,024|4,294,967,295 yrs|9,007,199,254,740,991";
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected = "1,024|4,294,967,295 yrs|9,007,199,254,740,990";
        expect((await checkScript(getSource(expected))).message).toContain(THREW);
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "throws a range's TypeError for a Temporal object and a time value before its RangeError",
    () => {
      const getSource = (expected: string) => `
      const format = new Intl.DateTimeFormat("en");
      let errors = "";
      for (const run of [
        () => format.formatRange({ valueOf: () => Number.NaN }, new Temporal.PlainDate(1970, 1, 1)),
        () => format.formatRange(Number.NaN, 0),
      ]) {
        try {
          run();
        } catch (error) {
          errors += (error as Error).name + ";";
        }
      }
      if (errors !== "${expected}") throw new Error(errors);
    `;

      it("agrees with Node", async () => {
        expect((await checkScript(getSource("TypeError;RangeError;"))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkScript(getSource("RangeError;RangeError;"))).message).toContain(THREW);
      });

      it("learns a range of time values that the program doesn't write", async () => {
        const getRange = (expected: string) =>
          `const range = new Intl.DateTimeFormat("de").formatRange(0, "abcd".length * 1000);\nif (range !== "${expected}") throw new Error(range);`;
        expect(() => runInNewContext(getRange("1.1.1970"))).not.toThrow();
        expect((await checkScript(getRange("1.1.1970"))).message).toBeUndefined();
        expect((await checkScript(getRange("1.1.1970 – 1.1.1970"))).message).toContain(THREW);
      });
    },
  );

  describe("records the host's Intl answers to its table's bound, and learns past it", () => {
    const getSource = (count: number, expected: string) => `
      const values = [${Array.from({ length: count }, (_value, index) => index + 1).join(", ")}];
      const range = new Intl.NumberFormat().formatRange(1, values.length > 1 ? 2 : 1);
      if (range !== "${expected}") throw new Error(range);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(32, "1–2"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource(32, "1-2"))).message).toContain(THREW);
    });

    it.each([33, 3000])("learns a range of %i numbers, past the bound", async (count) => {
      expect(() => runInNewContext(getSource(count, "1–2"))).not.toThrow();
      expect((await checkScript(getSource(count, "1–2"))).message).toBeUndefined();
      expect((await checkScript(getSource(count, "1-2"))).message).toContain(THREW);
    });
  });

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "formats the Temporal objects that a program computes through the host's recorded English patterns",
    () => {
      const getSource = (expected: string) => `
      const date = new Temporal.PlainDate(2000, 5, [2].length);
      let error = "none";
      try {
        new Intl.DateTimeFormat("en", { month: "long" }).format(date.toPlainYearMonth());
      } catch (caught) {
        error = (caught as Error).name;
      }
      const result = [
        new Intl.DateTimeFormat("en").format(date),
        new Intl.DateTimeFormat("en", { month: "long" }).format(date.withCalendar("gregory").toPlainYearMonth()),
        new Intl.DateTimeFormat("en", { hour: "numeric" }).format(new Temporal.PlainTime([3].length)),
        error,
      ].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        expect(
          (await checkScript(getSource("5/1/2000|May|1 AM|RangeError"))).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkScript(getSource("5/1/2000|May|1 PM|RangeError"))).message).toContain(
          THREW,
        );
      });

      it("stops at a locale whose patterns the table leaves out", async () => {
        const source =
          'new Intl.DateTimeFormat("de").format(new Temporal.PlainDate(2000, 5, [2].length));';
        expect((await checkScript(source)).message).toContain("tla-ts can't");
      });
    },
  );

  describe.runIf(Reflect.has(globalThis, "Temporal"))(
    "throws a RangeError where a Temporal object's calendar isn't its English formatter's",
    () => {
      const getSource = (expected: string) => `
      const calendar = ["greg", "ory"].join("");
      let errors = "";
      for (const make of [
        () => new Temporal.PlainDate(2000, 5, 2, "hebrew").toLocaleString(),
        () => new Temporal.PlainDate(2000, 5, 2, "hebrew").toPlainYearMonth().toLocaleString("en"),
        () => new Temporal.PlainDate(2000, 5, 2, "hebrew").toLocaleString("en", { timeStyle: "short" }),
      ]) {
        try {
          make();
        } catch (error) {
          errors += (error as Error).name + ";";
        }
      }
      const result = [new Temporal.PlainDate(2000, 5, 2, calendar).toLocaleString(), errors].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

      it("agrees with Node", async () => {
        const expected = "5/2/2000|RangeError;RangeError;TypeError;";
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const expected = "5/2/2000|RangeError;RangeError;RangeError;";
        expect((await checkScript(getSource(expected))).message).toContain(THREW);
      });

      it("stops at a calendar option", async () => {
        const source =
          'new Temporal.PlainDate(2000, 5, [2].length).toLocaleString("en", { calendar: "hebrew" });';
        expect((await checkScript(source)).message).toContain("tla-ts can't");
      });
    },
  );

  describe("gives each error V8's own stack accessor", () => {
    const getSource = (expected: string) => `
      const error = new Error("m");
      const own = Object.getOwnPropertyDescriptor(error, "stack");
      const other = Object.getOwnPropertyDescriptor(new TypeError("t"), "stack");
      const set = new Error("s");
      set.stack = "mine";
      const result = [
        Object.getOwnPropertyNames(error).join(),
        Object.getOwnPropertyNames(new AggregateError([])).join(),
        typeof own?.get,
        own?.get === other?.get && own?.set === other?.set,
        JSON.stringify(own?.get?.name),
        own?.enumerable,
        set.stack,
        "stack" in Error.prototype,
      ].join("|");
      if (result !== '${expected}') throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (
          await checkScript(
            getSource('stack,message|stack,errors|function|true|""|false|mine|false'),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource('message|stack,errors|function|true|""|false|mine|false')))
          .message,
      ).toContain(THREW);
    });

    it("gives an object the same accessor where a script captures its stack, as Node does", async () => {
      const source = `
        const log: unknown[] = [];
        const report = (target: any, skipped?: any) => {
          try {
            log.push(Error.captureStackTrace(target, skipped));
          } catch (error: any) {
            log.push(error.name + ": " + error.message);
          }
        };
        const captured: any = { a: 1 };
        report(captured);
        report(7);
        report(new Proxy({}, {}));
        report(Object.freeze({}));
        report(Object.defineProperty({}, "stack", { value: 1 }));
        const own = Object.getOwnPropertyDescriptor(captured, "stack");
        log.push(own?.get === Object.getOwnPropertyDescriptor(new Error(), "stack")?.get, own?.enumerable, own?.configurable);
        log.push(JSON.stringify(captured), "stack" in captured, "captureStackTrace" in Error, Error.captureStackTrace.length);
        const result = log.join("|");
      `;
      const expected =
        '|TypeError: invalid_argument|TypeError: invalid_argument|TypeError: Cannot define property stack, object is not extensible|TypeError: Cannot redefine property: stack|true|false|true|{"a":1}|true|true|2';
      const getChecked = (text: string) =>
        `${source}if (result !== ${JSON.stringify(text)}) throw new Error(result);`;
      expect(() => runInNewContext(stripTypeScriptTypes(getChecked(expected)))).not.toThrow();
      expect((await checkScript(getChecked(expected))).message).toBeUndefined();
      expect((await checkScript(getChecked(`${expected}!`))).message).toContain(THREW);
    });

    it("stops where code captures a stack on an object that isn't a plain one, an array or an error", async () => {
      expect((await checkScript("Error.captureStackTrace(new Map());")).message).toContain(
        "tla-ts can't capture a stack on an object other than a plain one",
      );
    });
  });

  describe("keeps a stack whose frames are in a script, which Node gives no location, as unknown text", () => {
    const FRAMES = "as it can't tell the frames that Node writes in it";
    const READ = `tla-ts can't read an error's stack, ${FRAMES}`;
    const EQUAL = `tla-ts can't tell whether an error's stack equals another string, ${FRAMES}`;
    const DECLARED =
      'const error = new Error("m"); const stack: any = error.stack; const other: any = new Error("m").stack;';

    describe("answers what holds of every stack with its header", () => {
      const getSource = (expected: string) => `
        ${DECLARED}
        const copy: any = new Error("copy");
        copy.stack = stack;
        const plain: any = Object.create(Error.prototype);
        plain.stack = stack;
        const held = { stack, list: [stack] };
        const isShort = (text: string) => { switch (text) { case "Error": return true; default: return false; } };
        const result = [
          typeof stack, stack === undefined, stack == null, stack === "", stack === "Error: m", stack !== "Error: x\\n", !stack,
          stack ? 1 : 2, typeof (stack ?? "none"), typeof copy.stack, typeof held.stack, typeof held.list[0], isShort(stack),
          typeof ("at " + stack), "at " + stack === "in " + other, ({ a: 1 } as any)[stack], typeof stack.split,
          typeof (stack || 1), typeof plain.stack, (() => stack)() === null,
        ].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        const expected =
          "string,false,false,false,false,true,false,1,string,string,string,string,false,string,false,,function,string,string,false";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const wrong =
          "string,false,false,false,false,true,true,1,string,string,string,string,false,string,false,,function,string,string,false";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
        expect((await checkScript(getSource(wrong))).message).toContain(THREW);
      });
    });

    it.each([
      ["itself", "stack === stack"],
      ["the stack read again", "error.stack === stack"],
      ["another error's stack", "stack !== other"],
      ["another error's stack loosely", "stack == other"],
      ["a string that starts as it does", 'stack === "Error: m\\n    at z"'],
      [
        "a case of a switch",
        "(() => { switch (stack) { case other: return true; default: return false; } })()",
      ],
      ["the same text joined to each", '"x" + stack === "x" + other'],
      ["text joined after each", 'stack + "x" === other + "x"'],
    ])("stops where a script compares a stack with %s", async (_name, condition) => {
      const result = await checkScript(
        `${DECLARED} if (${condition}) throw new Error("observed");`,
      );
      expect(result.message).toContain(EQUAL);
    });

    it.each([
      ["its length", "stack.length > 1"],
      ["a code unit", 'stack[0] === "E"'],
      ["a template literal", '`${stack}` === "z"'],
      ["a relational comparison", 'stack < "m"'],
      ["a number", "+stack === 0"],
      ["a loose comparison with a number", "stack == 0"],
      ["split", 'stack.split("\\n").length === 2'],
      ["slice", 'stack.slice(1) === "z"'],
      ["includes", 'stack.includes("at")'],
      ["replace", 'stack.replace("E", "e") === "z"'],
      ["a pattern's test", "/at/.test(stack)"],
      ["a spread", "[...stack].length === 1"],
      ["a for-of loop", "(() => { for (const unit of stack) return unit; })() === 1"],
      ["String", 'String(stack) === "z"'],
      ["Boolean", "Boolean(stack)"],
      ["JSON.stringify", 'JSON.stringify(stack) === "z"'],
      ["JSON.stringify of an object that holds it", 'JSON.stringify({ a: [stack] }) === "z"'],
      ["join", '[stack].join() === "z"'],
      ["Array's indexOf", "[stack].indexOf(other) === 0"],
      ["Array's includes", '["z"].includes(stack)'],
      ["includes of an array that holds it", '[stack].includes("z")'],
      ["sort", '[stack, other].sort()[0] === "z"'],
      ["Object.is", "Object.is(stack, other)"],
      ["Object.is of itself", "Object.is(stack, stack)"],
      ["localeCompare", "stack.localeCompare(stack) === 0"],
      ["a Map's key that it is itself", "new Map([[stack, 1]]).has(stack)"],
      ["a Map's key", "new Map([[stack, 1]]).has(other)"],
      ["a Set's value", "new Set([stack, other]).size === 1"],
      ["Object.assign", '(Object.assign({}, { stack }) as any).stack === "z"'],
      ["an error's message", 'new Error(stack).message === "z"'],
      ["a symbol's description", 'Symbol(stack).description === "z"'],
      ["Symbol.for", "Symbol.for(stack) === Symbol.for(other)"],
      ["eval", "(0, eval)(stack) === 1"],
      ["a conversion of an object to it", '"" + { toString: () => stack } === "z"'],
      ["a property that it would set", "((stack as any).z = 1) === 1"],
      [
        "a key that it sets",
        "(() => { const o: any = {}; o[stack] = 1; return o[other] === 1; })()",
      ],
      ["a key of a literal", "({ [stack]: 1 } as any)[other] === 1"],
      ["a key that joins it", '({ ["k" + stack]: 1 } as any)["k" + other] === 1'],
      [
        "a key of a class",
        "(() => { class Keyed { static [stack] = 1; } return (Keyed as any)[other]; })() === 1",
      ],
      ["Object.defineProperty", "Object.defineProperty({}, stack, { value: 1 }) === null"],
      ["Object.fromEntries", 'Object.keys(Object.fromEntries([[stack, 1]]))[0] === "z"'],
    ])("stops where a script reads a stack through %s", async (_name, condition) => {
      const result = await checkScript(
        `${DECLARED} if (${condition}) throw new Error("observed");`,
      );
      expect(result.message).toContain(READ);
    });

    it("stops at a name of a frame that a program makes from Math.random", async () => {
      const result = await checkScript(
        'const tagged = { [Symbol.toStringTag]: Math.random().toString(36), stack() { return new Error().stack; } }; if (typeof tagged.stack() === "z") throw new Error("observed");',
      );
      expect(result.message).toContain("tla-ts can't read a value made from Math.random");
    });
  });

  // Each program's stack text, as Node 26 writes it for node /tla-ts/stack.ts.
  describe("writes an error's stack as Node 26 does", () => {
    const cases = [
      {
        name: "the top level of an entry module and the frames Node runs it from",
        program: 'const result = new Error("m").stack;',
        expected:
          "Error: m\n    at file:///tla-ts/stack.ts:1:16\n    at #evaluateSync (node:internal/modules/esm/module_job:702:24)\n    at ModuleJobSync.run (node:internal/modules/esm/module_job:687:25)\n    at node:internal/modules/esm/loader:704:42",
      },
      {
        name: "a named function's frame and an anonymous function's location",
        program:
          'function named() { return [1].map(() => new Error(""))[0]; }\nconst result = named().stack;',
        expected:
          "Error\n    at file:///tla-ts/stack.ts:1:41\n    at Array.map (<anonymous>)\n    at named (file:///tla-ts/stack.ts:1:31)\n    at file:///tla-ts/stack.ts:2:16\n    at #evaluateSync (node:internal/modules/esm/module_job:702:24)\n    at ModuleJobSync.run (node:internal/modules/esm/module_job:687:25)\n    at node:internal/modules/esm/loader:704:42",
      },
      {
        name: "a method's frame by its receiver's type and the key it's called by",
        program:
          'const key = "~effect/Effect/stackProbe";\nconst probe = { [key]: function stackProbe() { return new Error(); } };\nError.stackTraceLimit = 1;\nconst result = probe[key]().stack;',
        expected:
          "Error\n    at Object.stackProbe [as ~effect/Effect/stackProbe] (file:///tla-ts/stack.ts:2:55)",
      },
      {
        name: "a class's methods, a constructor called by new, and a default one",
        program:
          "class Base { error: Error; constructor() { this.error = new Error(); } static make() { return new Derived(); } }\nclass Derived extends Base {}\nconst result = Base.make().error.stack;",
        expected:
          "Error\n    at new Base (file:///tla-ts/stack.ts:1:57)\n    at new Derived (file:///tla-ts/stack.ts:2:1)\n    at Base.make (file:///tla-ts/stack.ts:1:95)\n    at file:///tla-ts/stack.ts:3:21\n    at #evaluateSync (node:internal/modules/esm/module_job:702:24)\n    at ModuleJobSync.run (node:internal/modules/esm/module_job:687:25)\n    at node:internal/modules/esm/loader:704:42",
      },
      {
        name: "the frames a built-in shows and those it hides",
        program:
          "function cb(this: unknown) { return new Error(); }\nconst result = [cb].map((f) => f.call(new Map()))[0].stack;",
        expected:
          "Error\n    at Map.cb (file:///tla-ts/stack.ts:1:37)\n    at file:///tla-ts/stack.ts:2:34\n    at Array.map (<anonymous>)\n    at file:///tla-ts/stack.ts:2:21\n    at #evaluateSync (node:internal/modules/esm/module_job:702:24)\n    at ModuleJobSync.run (node:internal/modules/esm/module_job:687:25)\n    at node:internal/modules/esm/loader:704:42",
      },
      {
        name: "a generator's body above its next",
        program:
          'function* steps() { yield new Error("g"); }\nError.stackTraceLimit = 1;\nconst named = steps().next().value.stack;\nError.stackTraceLimit = 10;\nconst result = named + "|" + (function* () { yield new Error(); })().next().value.stack;',
        expected:
          "Error: g\n    at steps (file:///tla-ts/stack.ts:1:27)|Error\n    at file:///tla-ts/stack.ts:5:52\n    at Generator.next (<anonymous>)\n    at file:///tla-ts/stack.ts:5:70\n    at #evaluateSync (node:internal/modules/esm/module_job:702:24)\n    at ModuleJobSync.run (node:internal/modules/esm/module_job:687:25)\n    at node:internal/modules/esm/loader:704:42",
      },
      {
        name: "the frame of a promise job's function",
        program:
          'let result = "";\nPromise.resolve().then(function job() { result = new Error().stack ?? ""; });\nawait null;',
        expected: "Error\n    at job (file:///tla-ts/stack.ts:2:50)",
      },
      {
        name: "Error.stackTraceLimit and the header of an error that a program renames",
        program:
          'Error.stackTraceLimit = 0;\nconst zero = new Error("z").stack;\n(Error as { stackTraceLimit: unknown }).stackTraceLimit = "3";\nconst none = new Error("z").stack;\nError.stackTraceLimit = 1.9;\nconst late = new Error("a");\nlate.message = "b";\nlate.name = "N";\nconst result = [zero, none, late.stack].join("|");',
        expected: "Error: z||N: b\n    at file:///tla-ts/stack.ts:6:14",
      },
      {
        name: "a promise job's frame whose then chain ends without an await",
        program:
          'let result = "";\nPromise.resolve().then(function job() { result = new Error().stack ?? ""; }).then(() => {});\nawait null;\nawait null;',
        expected: "Error\n    at job (file:///tla-ts/stack.ts:2:50)",
      },
      {
        name: "an async function's frame where an await resumes it",
        program:
          'let result = "";\nasync function f() { await null; result = new Error("f").stack ?? ""; }\nf();\nawait null;',
        expected: "Error: f\n    at f (file:///tla-ts/stack.ts:2:43)",
      },
      {
        name: "an async method's frame by the receiver it was called on",
        program:
          'let result = "";\nconst o = { async m() { await null; await null; result = new Error("m").stack ?? ""; } };\no.m();\nawait null;\nawait null;',
        expected: "Error: m\n    at Object.m (file:///tla-ts/stack.ts:2:58)",
      },
      {
        name: "an async arrow's frame by its call's receiver rather than its this",
        program:
          'let result = "";\nclass A { m() { const g = async () => { await null; result += new Error("g").stack; }; g(); } }\nconst p = { h: async () => { await null; result += "|" + new Error("h").stack; } };\nnew A().m();\np.h();\nawait null;',
        expected:
          "Error: g\n    at g (file:///tla-ts/stack.ts:2:63)|Error: h\n    at Object.h (file:///tla-ts/stack.ts:3:58)",
      },
      {
        name: "a static async method's frame and a primitive receiver's",
        program:
          'let result = "";\nclass K { static async s(this: unknown) { await null; result += new Error("s").stack; } }\nasync function sloppy(this: unknown) { await null; result += "|" + new Error("n").stack; }\nK.s();\nsloppy.call(5);\nawait null;',
        expected:
          "Error: s\n    at K.s (file:///tla-ts/stack.ts:2:65)|Error: n\n    at Number.sloppy (file:///tla-ts/stack.ts:3:68)",
      },
      {
        name: "an async generator's frame where an await resumes it",
        program:
          'let result = "";\nconst o = { async *m() { await null; result = new Error("ag").stack ?? ""; } };\no.m().next();\nawait null;',
        expected: "Error: ag\n    at Object.m (file:///tla-ts/stack.ts:2:47)",
      },
      {
        name: "a call from an async function that an await resumed, whose promise a then follows",
        program:
          'let result = "";\nfunction inner() { return new Error("inner"); }\nasync function outer() { await null; result = inner().stack ?? ""; }\nouter().then(() => {});\nawait null;',
        expected:
          "Error: inner\n    at inner (file:///tla-ts/stack.ts:2:27)\n    at outer (file:///tla-ts/stack.ts:3:47)",
      },
      {
        name: "a reaction that a reaction adds",
        program:
          'let result = "";\nPromise.resolve().then(() => Promise.resolve().then(function inner() { result = new Error("inner").stack ?? ""; })).then(() => {});\nawait null;\nawait null;',
        expected: "Error: inner\n    at inner (file:///tla-ts/stack.ts:2:81)",
      },
      {
        name: "a reaction whose promise resolves another",
        program:
          'let result = "";\nnew Promise((resolve) => { Promise.resolve().then(() => { result = new Error("made").stack ?? ""; }).then(resolve); }).then(() => {});\nawait null;',
        expected: "Error: made\n    at file:///tla-ts/stack.ts:2:68",
      },
      {
        name: "a reaction whose promise two others wait for",
        program:
          'let result = "";\nconst made = Promise.resolve().then(() => { result = new Error("two").stack ?? ""; });\n(async () => { await made; })();\nmade.then(() => {});\nawait null;',
        expected: "Error: two\n    at file:///tla-ts/stack.ts:2:54",
      },
      {
        name: "the top level of a module that an await resumed",
        program: 'await null;\nconst result = new Error("top").stack;',
        expected: "Error: top\n    at file:///tla-ts/stack.ts:2:16",
      },
      {
        name: "Error.captureStackTrace on a plain object, above the function it's told to skip to",
        program:
          'Error.stackTraceLimit = 2;\nconst o: { stack?: string; name: string; message: string } = { name: "N", message: "m" };\nfunction inner() { Error.captureStackTrace(o, inner); }\nfunction outer() { inner(); }\nouter();\nconst result = o.stack;',
        expected:
          "N: m\n    at outer (file:///tla-ts/stack.ts:4:20)\n    at file:///tla-ts/stack.ts:5:1",
      },
      {
        name: "Error.captureStackTrace in a class of errors, with the frame of the code that makes one",
        program:
          'class Failure extends Error { constructor(message: string) { super(message); Error.captureStackTrace(this, Failure); this.name = "Failure"; } }\nfunction make() { return new Failure("x"); }\nError.stackTraceLimit = 1;\nconst result = make().stack;',
        expected: "Failure: x\n    at make (file:///tla-ts/stack.ts:2:26)",
      },
      {
        name: "Error.captureStackTrace's own frame, which only a function it's told to skip to can hide",
        program:
          'Error.stackTraceLimit = 2;\nconst list: { stack?: string }[] = [{}, {}];\nlist.forEach(Error.captureStackTrace as (value: object) => void);\nconst other: { stack?: string } = {};\nError.captureStackTrace(other, () => {});\nconst result = list[0].stack + "|" + other.stack;',
        expected:
          "Error\n    at Array.forEach (<anonymous>)\n    at file:///tla-ts/stack.ts:3:6|Error",
      },
      {
        name: "the stack of the object that holds it where code reads another through its prototype",
        program:
          'Error.stackTraceLimit = 1;\nconst error = new Error("m");\nconst child: Error = Object.create(error, { message: { value: "child" } });\nconst captured: { stack?: string } = {};\nError.captureStackTrace(captured);\nconst heir: { stack?: string } = Object.create(captured);\nconst before = [child.stack, heir.stack].join("|");\nheir.stack = "set";\nconst result = before + "|" + captured.stack + "|" + Object.keys(heir).length;',
        expected:
          "Error: m\n    at file:///tla-ts/stack.ts:2:15|Error\n    at file:///tla-ts/stack.ts:5:7|set|0",
      },
      {
        name: "a call and a new through a proxy at their positions",
        program:
          'Error.stackTraceLimit = 2;\nfunction target() { return new Error(); }\nconst wrapped = new Proxy(target, {});\nclass Made { error: Error; constructor() { this.error = new Error(); } }\nconst Wrapped = new Proxy(Made, {});\nclass Derived extends Wrapped { constructor() { super(); } }\nfunction call() { return wrapped(); }\nfunction callNested() { return new Proxy(wrapped, {})(); }\nfunction callBound() { return wrapped.bind(null)(); }\nfunction make() { return new Wrapped().error; }\nfunction makeNested() { return new (new Proxy(Wrapped, {}))().error; }\nfunction makeDerived() { return new Derived().error; }\nconst result = [call(), callNested(), callBound(), make(), makeNested(), makeDerived()].map((error) => error.stack).join("|");',
        expected:
          "Error\n    at target (file:///tla-ts/stack.ts:2:28)\n    at call (file:///tla-ts/stack.ts:7:26)|Error\n    at target (file:///tla-ts/stack.ts:2:28)\n    at callNested (file:///tla-ts/stack.ts:8:54)|Error\n    at target (file:///tla-ts/stack.ts:2:28)\n    at callBound (file:///tla-ts/stack.ts:9:49)|Error\n    at new Made (file:///tla-ts/stack.ts:4:57)\n    at make (file:///tla-ts/stack.ts:10:26)|Error\n    at new Made (file:///tla-ts/stack.ts:4:57)\n    at makeNested (file:///tla-ts/stack.ts:11:32)|Error\n    at new Made (file:///tla-ts/stack.ts:4:57)\n    at new Derived (file:///tla-ts/stack.ts:6:49)",
      },
      {
        name: "a proxy's apply and construct traps at the positions of the call and the new",
        program:
          'Error.stackTraceLimit = 2;\nlet error = new Error();\nconst applied = new Proxy(function () {}, { apply() { error = new Error(); } });\nconst constructed = new Proxy(class {}, { construct() { error = new Error(); return {}; } });\nfunction call() { applied(); return error.stack; }\nfunction make() { new constructed(); return error.stack; }\nconst result = [call(), make()].join("|");',
        expected:
          "Error\n    at Object.apply (file:///tla-ts/stack.ts:3:63)\n    at call (file:///tla-ts/stack.ts:5:19)|Error\n    at Object.construct (file:///tla-ts/stack.ts:4:65)\n    at make (file:///tla-ts/stack.ts:6:19)",
      },
    ];
    const getSource = (program: string, expected: string) =>
      `${program}\nif (result !== ${JSON.stringify(expected)}) throw new Error(result);`;

    for (const entry of cases) {
      it(`agrees with Node on ${entry.name}`, async () => {
        expect(
          (await checkModule(getSource(entry.program, entry.expected))).message,
        ).toBeUndefined();
      });

      it(`rejects another result for ${entry.name}`, async () => {
        const wrong = entry.expected.replace(
          /:(\d+)\b(?!.*:\d+:\d+)/s,
          (_value, column) => `:${Number(column) + 1}`,
        );
        expect((await checkModule(getSource(entry.program, wrong))).message).toContain(THREW);
      });
    }

    it("stops at the async frames V8 finds when it makes an error, not when its stack is read", async () => {
      const programs = [
        [
          "let e: Error | undefined;\nasync function g() { await Promise.resolve().then(() => { e = new Error(); }); }\nawait g();\nconst result = e?.stack;",
          "Error\n    at file:///tla-ts/stack.ts:2:63\n    at async g (file:///tla-ts/stack.ts:2:22)\n    at async file:///tla-ts/stack.ts:3:1",
          "Error\n    at file:///tla-ts/stack.ts:2:63",
        ],
        [
          "let e: Error | undefined;\nawait Promise.resolve().then(function job() { e = new Error(); }).then(() => {});\nconst result = e?.stack;",
          "Error\n    at job (file:///tla-ts/stack.ts:2:51)\n    at async file:///tla-ts/stack.ts:2:1",
          "Error\n    at job (file:///tla-ts/stack.ts:2:51)",
        ],
        [
          "let e: Error | undefined;\nawait Promise.all([Promise.resolve().then(() => { e = new Error(); })]);\nconst result = e?.stack;",
          "Error\n    at file:///tla-ts/stack.ts:2:55\n    at async Promise.all (index 0)\n    at async file:///tla-ts/stack.ts:2:1",
          "Error\n    at file:///tla-ts/stack.ts:2:55",
        ],
        [
          "let e: Error | undefined;\nawait Promise.allSettled([Promise.resolve().then(() => { e = new Error(); })]);\nconst result = e?.stack;",
          "Error\n    at file:///tla-ts/stack.ts:2:62\n    at async Promise.allSettled (index 0)\n    at async file:///tla-ts/stack.ts:2:1",
          "Error\n    at file:///tla-ts/stack.ts:2:62",
        ],
        [
          "let e: Error | undefined;\nawait Promise.any([Promise.resolve().then(() => { e = new Error(); })]);\nconst result = e?.stack;",
          "Error\n    at file:///tla-ts/stack.ts:2:55\n    at async Promise.any (index 0)\n    at async file:///tla-ts/stack.ts:2:1",
          "Error\n    at file:///tla-ts/stack.ts:2:55",
        ],
      ];
      for (const [program, node, wrong] of programs) {
        for (const expected of [node, wrong]) {
          expect((await checkModule(getSource(program, expected))).message).toContain(
            "the async frames of a stack",
          );
        }
      }
    });

    it("stops at what tla-ts can't tell of a frame", async () => {
      const stops = [
        [
          "const o = { get g() { return new Error(); } };\no.g.stack;",
          "the position V8 gives this frame",
        ],
        [
          "function* steps() { yield new Error(); }\nsteps().next().value.stack;",
          "the constructor name V8 gives this object",
        ],
        [
          "async function f() { await null; return new Error(); }\n(await f()).stack;",
          "tla-ts can't",
        ],
        [
          'const f = eval("(0, function () { return new Error(); })");\nf().stack;',
          "the name V8 infers for this function",
        ],
        [
          "let e: Error | undefined;\nlet resolveP: (value: unknown) => void = () => {};\nnew Promise((resolve) => { resolveP = resolve; });\nconst c = Promise.resolve().then(() => { e = new Error(); });\nc.then(resolveP);\nresolveP(1);\nawait null;\nawait null;\ne?.stack;",
          "the async frames of a stack",
        ],
        [
          "Error.prepareStackTrace = () => 1;\nnew Error().stack;",
          "a program's Error.prepareStackTrace",
        ],
      ];
      for (const [source, stop] of stops) {
        expect((await checkModule(source)).message).toContain(stop);
      }
    });

    it("stops at a stack captured again on an error whose message Node writes", async () => {
      const caught =
        'let error: unknown;\ntry { decodeURIComponent("%"); } catch (thrown) { error = thrown; }\nconst holder: { stack?: string; message?: string } = Object(error);\n';
      const child = "const heir: { stack?: string } = Object.create(holder);\n";
      const reads = [
        `${caught}Error.captureStackTrace(holder);\nholder.stack;`,
        `${caught}${child}Error.captureStackTrace(heir);\nheir.stack;`,
      ];
      for (const source of reads) {
        expect((await checkModule(source)).message).toContain(
          "tla-ts can't read the message that Node writes for an error it throws",
        );
      }
    });

    it("reads a stack captured again after the program gives the error a message", async () => {
      const getProgram = (expected: string) =>
        `let error: unknown;\ntry { decodeURIComponent("%"); } catch (thrown) { error = thrown; }\nconst holder: { stack?: string; message?: string } = Object(error);\nholder.message = "mine";\nError.captureStackTrace(holder);\nconst result = holder.stack?.split("\\n")[0] ?? "";\nif (result !== "${expected}") throw new Error(result);`;
      expect((await checkModule(getProgram("URIError: mine"))).message).toBeUndefined();
      expect((await checkModule(getProgram("URIError"))).message).toContain(THREW);
    });
  });

  // Each anonymous function's frame name, as Node 26 writes it for node /tla-ts/stack.ts.
  describe("names an anonymous function as V8's FuncNameInferrer does", () => {
    const literal = "function () { return new Error(); }";
    const cases = [
      [
        "Foo.a.b",
        `const a = {};\nfunction Foo() { a.b = ${literal}; }\nFoo();\nresult = frame(a.b());`,
      ],
      ["Point.f", `function Point() { this.f = ${literal}; }\nresult = frame(new Point().f());`],
      [
        "Box.f",
        `class Box { constructor() { this.f = ${literal}; } }\nresult = frame(new Box().f());`,
      ],
      [
        "error",
        `function catchError(fn, handler) { try { return fn(); } catch (e) { return handler(e); } }\nfunction createMemo(fn) { return fn(); }\nfunction ErrorBoundary() {\n  let error;\n  return createMemo(() => {\n    let res;\n    catchError(() => (res = new Error()), (err) => { error = err; });\n    return res;\n  });\n}\nresult = frame(ErrorBoundary());`,
      ],
      [
        "B1.error",
        `let error;\nconst taken = [];\nfunction take(fn) { taken.push(fn); }\nfunction B1() { take(${literal}, (err) => { error = err; }); }\nB1();\nresult = frame(taken[0]());`,
      ],
      [
        "B2.y",
        `let y;\nconst taken = [];\nfunction take(fn) { taken.push(fn); }\nfunction B2() { take(${literal}, function (err) { y = err; }); y = 3; }\nB2();\nresult = frame(taken[0]());`,
      ],
      [
        "Array.error",
        `let error;\nconst taken = [];\nfunction take(fn) { taken.push(fn); }\nconst run = (fn) => fn();\nrun(() => { take(${literal}, (err) => { error = err; }); });\nresult = frame(taken[0]());`,
      ],
      [
        "Array.<anonymous>",
        `let y;\nconst taken = [];\nfunction take(fn) { taken.push(fn); }\nfunction C() { take(${literal}); y = 2; }\nC();\nresult = frame(taken[0]());`,
      ],
      [
        "a.b",
        `let x;\nconst a = {};\nx = (function () { a.b = ${literal}; })();\nresult = frame(a.b());`,
      ],
      [
        "Y.a.c",
        `const a = {};\nconst Y = function () { a.c = ${literal}; };\nY();\nresult = frame(a.c());`,
      ],
      ["a.d", `const a = {};\n!function Foo() { a.d = ${literal}; }();\nresult = frame(a.d());`],
      [
        "Foo.a.d",
        `const a = {};\nvoid function Foo() { a.d = ${literal}; }();\nresult = frame(a.d());`,
      ],
      [
        "a.e",
        `const a = {};\n!function () {}(), function Bar() { a.e = ${literal}; }();\nresult = frame(a.e());`,
      ],
      [
        "o.h.k.g",
        `const o = {};\nconst k = {};\no.h = (() => { k.g = ${literal}; })();\nresult = frame(k.g());`,
      ],
      [
        "o.h.k.g",
        `const o = {};\nconst k = {};\no.h = (async () => { k.g = ${literal}; })();\nresult = frame(k.g());`,
      ],
      [
        "k.g",
        `const o = {};\nconst k = {};\no.h = () => { k.g = ${literal}; };\no.h();\nresult = frame(k.g());`,
      ],
      [
        "o.h.k.g",
        `const o = {};\nconst k = {};\no.h = (() => { k.g = ${literal}; });\no.h();\nresult = frame(k.g());`,
      ],
      [
        "Array.<anonymous>",
        `const a = {};\nconst taken = [];\nfunction take(fn) { taken.push(fn); }\na.b = take(${literal}, function () {});\nresult = frame(taken[0]());`,
      ],
      ["f", `const f = [() => new Error()][0];\nresult = frame(f());`],
      [
        "g",
        `namespace N {\n  export type T = 1;\n}\nconst g = [() => new Error()][0];\nresult = frame(g());`,
      ],
      ["a.<computed>", `const a = [];\na[0] = ${literal};\nresult = frame(a[0]());`],
      ["A.p", `function A() {}\nA["prototype"].p = ${literal};\nresult = frame(new A().p());`],
      ["obj.w", `let z;\nconst obj = {};\nz = obj.w = ${literal};\nresult = frame(z());`],
      ["<anonymous>", `function Mk() { return ${literal}; }\nresult = frame(Mk()());`],
      ["q.p", `const q = { p: [${literal}] };\nresult = frame(q.p[0]());`],
      [
        "f.a.r",
        `const a = {};\nclass Field { f = (a.r = ${literal}); }\nnew Field();\nresult = frame(a.r());`,
      ],
      [
        "new list",
        `const list = [class { constructor() { this.e = new Error(); } }];\nresult = frame(new list[0]().e);`,
      ],
      [
        "Array.<anonymous>",
        `const taken = [];\nfunction take(fn) { taken.push(fn); }\nfunction N() { take(${literal}, function named() {}); n = 1; }\nlet n;\nN();\nresult = frame(taken[0]());`,
      ],
      [
        "Array.<anonymous>",
        `let y;\nlet z;\nconst taken = [];\nfunction take(fn) { taken.push(fn); }\nfunction U() { take(${literal}, function () {}); class K {} z = new Object(); y = 3; }\nU();\nresult = frame(taken[0]());`,
      ],
      ["a.t", `let c;\nconst a = {};\nc = true ? (a.t = ${literal}) : 0;\nresult = frame(a.t());`],
      ["Object.b", `const a = {};\na.b = (${literal});\nresult = frame(a.b());`],
      ["Object.d", `const a = {};\na.d = (() => new Error());\nresult = frame(a.d());`],
      [
        "Object.q",
        `const a = {};\nconst o = { p: undefined ?? (${literal}) };\na.q = o.p;\nresult = frame(a.q());`,
      ],
    ];
    const getSource = (program: string, expected: string) =>
      `let result = "";\nfunction frame(error) {\n  const match = /^    at (.*) \\(/.exec(error.stack.split("\\n")[1]);\n  return match === null ? "<anonymous>" : match[1];\n}\n${program}\nif (result !== ${JSON.stringify(expected)}) throw new Error(result);`;

    for (const [expected, program] of cases) {
      it(`agrees with Node on ${expected} from ${program.split("\n").at(-2)}`, async () => {
        expect((await checkModule(getSource(program, expected))).message).toBeUndefined();
      });

      it(`rejects another name than ${expected} from ${program.split("\n").at(-2)}`, async () => {
        expect((await checkModule(getSource(program, `${expected}.x`))).message).toContain(THREW);
      });
    }
  });

  // Each frame as Node 26 writes it for node /tla-ts/stack.ts.
  describe("names a function by the name V8 infers only while V8's map for it keeps that name", () => {
    const getSource = (setup: string, name: string) =>
      `const a: { b: () => Error } = { b: () => new Error() };\na.b = function () { return new Error(); };\n${setup}\nError.stackTraceLimit = 1;\nconst result = a.b().stack;\nif (result !== "Error\\n    at ${name} (file:///tla-ts/stack.ts:2:28)") throw new Error(result);`;
    const cases = [
      { name: "no change to the function", setup: "", expected: "a.b" },
      {
        name: "a class that extends it",
        setup: "class Derived extends (a.b as unknown as new () => object) {}",
        expected: "a.b",
      },
      { name: "a property added to it", setup: "Object.assign(a.b, { x: 1 });", expected: "a.b" },
      { name: "Object.freeze", setup: "Object.freeze(a.b);", expected: "a.b" },
      {
        name: "a define that changes nothing",
        setup: 'Object.defineProperty(a.b, "name", { writable: false });',
        expected: "a.b",
      },
      {
        name: "15 keyed properties",
        setup: 'for (let i = 0; i < 15; i++) Reflect.set(a.b, "p" + i, i);',
        expected: "a.b",
      },
      {
        name: "a deleted name",
        setup: 'Reflect.deleteProperty(a.b, "name");',
        expected: "Object.b",
      },
      {
        name: "a name defined again",
        setup: 'Object.defineProperty(a.b, "name", { value: "" });',
        expected: "Object.b",
      },
      {
        name: "an enumerable name",
        setup: 'Object.defineProperty(a.b, "name", { enumerable: true });',
        expected: "Object.b",
      },
      {
        name: "a length defined again",
        setup: 'Object.defineProperty(a.b, "length", { value: 0 });',
        expected: "Object.b",
      },
      {
        name: "a deleted property",
        setup: 'Object.assign(a.b, { x: 1, y: 2 });\nReflect.deleteProperty(a.b, "x");',
        expected: "Object.b",
      },
    ];

    for (const entry of cases) {
      it(`agrees with Node on ${entry.name}`, async () => {
        expect((await checkModule(getSource(entry.setup, entry.expected))).message).toBeUndefined();
      });

      it(`rejects another result for ${entry.name}`, async () => {
        const wrong = entry.expected === "a.b" ? "Object.b" : "a.b";
        expect((await checkModule(getSource(entry.setup, wrong))).message).toContain(THREW);
      });
    }

    const stops = [
      { name: "Object.setPrototypeOf", setup: "Object.setPrototypeOf({}, a.b);" },
      { name: "Reflect.setPrototypeOf", setup: "Reflect.setPrototypeOf({}, a.b);" },
      { name: "a literal's __proto__", setup: "const derived = { __proto__: a.b };" },
      {
        name: "the __proto__ setter",
        setup: "const derived: { __proto__?: unknown } = {};\nderived.__proto__ = a.b;",
      },
      { name: "Object.create", setup: "Object.create(a.b);" },
      { name: "a function's prototype", setup: "function F() {}\nF.prototype = a.b;" },
      {
        name: "16 keyed properties",
        setup: 'for (let i = 0; i < 16; i++) Reflect.set(a.b, "p" + i, i);',
      },
      {
        name: "a property made an accessor",
        setup: 'Object.assign(a.b, { x: 1 });\nObject.defineProperty(a.b, "x", { get: () => 1 });',
      },
      {
        name: "a prototype that a property read may make fast again",
        setup: "Object.setPrototypeOf({}, a.b);\na.b.length;",
      },
    ];

    for (const entry of stops) {
      it(`stops at ${entry.name}`, async () => {
        expect((await checkModule(getSource(entry.setup, "Object.b"))).message).toContain(
          "tla-ts can't tell whether V8 still names this function by the name it infers",
        );
      });
    }

    const getClassSource = (name: string) =>
      `const a: { C: new () => { e: Error } } = { C: class { e = new Error(); } };\na.C = class { static length() { return 0; } static x = 1; e: Error; constructor() { this.e = new Error(); } };\nError.stackTraceLimit = 1;\nconst result = new a.C().e.stack;\nif (result !== "Error\\n    at ${name} (file:///tla-ts/stack.ts:2:94)") throw new Error(result);`;

    it("agrees with Node on a class's static length method", async () => {
      expect((await checkModule(getClassSource("new a.C"))).message).toBeUndefined();
    });

    it("rejects another result for a class's static length method", async () => {
      expect((await checkModule(getClassSource("new <anonymous>"))).message).toContain(THREW);
    });

    it("doesn't stop where nothing reads the stack", async () => {
      const source =
        "const a: { b: () => Error } = { b: () => new Error() };\na.b = function () { return new Error(); };\nObject.setPrototypeOf({}, a.b);\na.b();";
      expect((await checkModule(source)).message).toBeUndefined();
    });
  });

  describe("keeps an error that JS.tla throws exact but for the message Node writes", () => {
    const getSource = (expected: string) => `
      let caught: unknown;
      try {
        (null as unknown as { x: number }).x;
      } catch (error) {
        caught = error;
      }
      let rethrown = "";
      try {
        try {
          [].reduce(() => 0);
        } catch (error) {
          throw error;
        }
      } catch (error) {
        rethrown = (error as Error).name;
      }
      const error = caught as Error;
      const result = [error instanceof TypeError, error.name, error.constructor === TypeError, rethrown].join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("true|TypeError|true|TypeError"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("true|TypeError|true|RangeError"))).message).toContain(
        THREW,
      );
    });

    it("stops where a program reads the message or lists the error's keys", async () => {
      const reads = [
        "error.message",
        "String(error)",
        "Object.keys(error)",
        "JSON.stringify(error)",
      ];
      for (const read of reads) {
        const source = `try { (null as unknown as Record<string, number>)[{} as unknown as string]; } catch (error) { ${read}; }`;
        expect((await checkScript(source)).message).toContain(
          "tla-ts can't read the message that Node writes for an error it throws",
        );
      }
    });

    it("names the constructor of such an error left uncaught, as Node does", async () => {
      const getName = (source: string) => {
        try {
          runInNewContext(source);
          return undefined;
        } catch (error) {
          return Object(error).constructor.name;
        }
      };
      const getPrintedName = async (source: string) => {
        const result = await checkScript(source);
        expect(result.message).toContain(THREW);
        const units = /name \|->\s*<<([^>]*)>>/.exec(result.prints.at(-1) ?? "")?.[1] ?? "";
        return String.fromCharCode(...(units.match(/\d+/g) ?? []).map(Number));
      };
      const property = "(null as unknown as Record<string, number>)[{} as unknown as string];";
      const array = "new Array(-1);";
      expect(getName(stripTypeScriptTypes(property))).toBe("TypeError");
      expect(await getPrintedName(property)).toBe("TypeError");
      expect(getName(array)).toBe("RangeError");
      expect(await getPrintedName(array)).toBe("RangeError");
    });
  });

  describe("runs the built-ins of a global that a table of names links", () => {
    const getSource = (expected: string) => `
      const result = [...new Float32Array([3, 1.5])].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("3,1.5"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("3,1"))).message).toContain(THREW);
    });
  });

  describe("defines a static method named constructor, which TypeScript parses as a constructor", () => {
    const getSource = (expected: string) => `
      const A = class {
        static constructor() { return 1; }
        x = 0;
        constructor() { this.x = 2; }
      } as unknown as { new (): { x: number }; constructor(): number; prototype: object };
      const B = class {
        constructor() {}
        static constructor(value: number) { return value * 2; }
      } as unknown as { constructor(value: number): number };
      const result = [
        A.constructor(),
        new A().x,
        Object.getOwnPropertyNames(A).join(),
        A.constructor.name,
        (A.prototype as { constructor: unknown }).constructor === A,
        B.constructor(4),
        String(A.constructor),
        Object.getOwnPropertyDescriptor(A, "constructor")?.enumerable,
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "1,2,length,name,prototype,constructor,constructor,true,8,constructor() { return 1; },false",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "1,2,length,name,prototype,constructor,constructor,false,8,constructor() { return 1; },false",
            ),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("keeps private names in each class's private environment", () => {
    const getSource = (expected: string) => `
      class Counter {
        #count = 0;
        static #made = 0;
        get #doubled() { return this.#count * 2; }
        constructor() { Counter.#made++; }
        increment() { this.#count += 1; return this; }
        get doubled() { return this.#doubled; }
        static made() { return Counter.#made; }
        static has(value: object) { return #count in value; }
      }
      const counter = new Counter().increment().increment();
      new Counter();
      let isRejected = false;
      try {
        Counter.prototype.increment.call({});
      } catch (error) {
        isRejected = error instanceof TypeError;
      }
      const result = [counter.doubled, Counter.made(), Counter.has(counter), Counter.has({}), isRejected].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("4,2,true,false,true"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("4,2,true,true,true"))).message).toContain(THREW);
    });
  });

  describe("adds private elements to a non-extensible object, as ECMA-262 and V8 do", () => {
    const getSource = (expected: string) => `
      class Base {
        constructor(target: object) {
          return target;
        }
      }
      class Stamped extends Base {
        #mark = "mark";
        #method() { return "method"; }
        get #accessor() { return "accessor"; }
        static read(value: object) {
          const stamped = value as Stamped;
          return [stamped.#mark, stamped.#method(), stamped.#accessor].join("+");
        }
      }
      const frozen = Object.freeze({});
      new Stamped(frozen);
      let trapped = 0;
      const proxy = new Proxy(Object.preventExtensions({}), {
        isExtensible: (target) => {
          trapped += 1;
          return Reflect.isExtensible(target);
        },
      });
      new Stamped(proxy);
      const result = [Stamped.read(frozen), Stamped.read(proxy), Object.isFrozen(frozen), trapped].join();
      if (result !== "${expected}") throw new Error(result);
    `;
    const expected = "mark+method+accessor,mark+method+accessor,true,0";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(expected.replace("true,0", "true,1")))).message,
      ).toContain(THREW);
    });
  });

  describe("hoists a block's function to its var scope outside strict mode, as Annex B does", () => {
    const getSource = (expected: string) => `
      const before = typeof hoisted;
      {
        function hoisted() {
          return 1;
        }
      }
      const inFunction = (function () {
        const initial = typeof inner;
        switch (1) {
          case 1:
            function inner() {
              return 2;
            }
        }
        return initial + inner();
      })();
      const result = [before, typeof hoisted, inFunction].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("undefined,function,undefined2"), { isStrict: false }))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource("undefined,undefined,undefined2"), { isStrict: false }))
          .message,
      ).toContain(THREW);
    });
  });

  describe("sets the arguments binding to a block function named arguments, as Annex B and V8 do", () => {
    const BODY =
      "const before = typeof arguments; { function arguments() {} } return before + typeof arguments;";
    const getSource = (expected: string) => `
      const specialized = (function () { ${BODY} })();
      const evaluated = eval(["(function () {", ${JSON.stringify(BODY)}, "})"].join(""))();
      const result = [specialized, evaluated].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource("objectfunction,objectfunction"))).not.toThrow();
      expect(
        (await checkScript(getSource("objectfunction,objectfunction"), { isStrict: false }))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(() => runInNewContext(getSource("objectobject,objectobject"))).toThrow(
        "objectfunction",
      );
      expect(
        (await checkScript(getSource("objectobject,objectobject"), { isStrict: false })).message,
      ).toContain(THREW);
    });

    it("stops where a parameter has an expression, since V8 then sets another binding", async () => {
      const body = "{ function arguments() {} } return typeof arguments;";
      const specialized = `(function (read = () => typeof arguments) { ${body} })();`;
      const evaluated = `eval(["(function (read = () => typeof arguments) {", ${JSON.stringify(body)}, "})"].join(""))();`;
      for (const source of [specialized, evaluated]) {
        expect((await checkScript(source, { isStrict: false })).message).toContain(
          "tla-ts can't tell which arguments binding a block function named arguments sets",
        );
      }
    });
  });

  describe("hoists a block's plain function, labelled or declared twice, but no generator, as V8 does", () => {
    const getSource = (expected: string) => `
      const log = [];
      { function twice() { return 3; } function twice() { return 4; } }
      log.push(twice());
      { label: function labelled() { return 1; } }
      log.push(labelled());
      { function nested() { return 1; } { function nested() { return 2; } } }
      log.push(nested());
      { function* generator() {} }
      { async function asynchronous() {} }
      log.push(typeof generator, typeof asynchronous);
      log.push((function () { { function inner() { return 1; } function inner() { return 2; } } return inner(); })());
      switch (1) { case 1: outer: function cased() { return 6; } }
      log.push(cased());
      log.push((function () { { let blocking = 1; { function blocking() {} } } return typeof blocking; })());
      if (log.join() !== "${expected}") throw new Error(log.join());
    `;
    const expected = "4,1,2,undefined,undefined,2,6,undefined";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource(expected))).not.toThrow();
      expect((await checkScript(getSource(expected), { isStrict: false })).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("4,1,2,undefined", "4,1,1,undefined");
      expect(() => runInNewContext(getSource(wrong))).toThrow(expected);
      expect((await checkScript(getSource(wrong), { isStrict: false })).message).toContain(THREW);
    });
  });

  describe("runs a direct eval of a string that the program spells out", () => {
    const getSource = (expected: string) => `
      function scoped(a) {
        eval("var x = a + 1; a = 10;");
        var double = eval("(function () { return x * 2; })");
        return [x, a, arguments[0], double(), eval("1; if (true) { 2; }"), eval("'use strict'; var y = 1; y"), typeof y, eval("let z = 3; z"), typeof z].join();
      }
      var log = [scoped(1)];
      eval("var made = 5;");
      log.push(made, Object.getOwnPropertyDescriptor(globalThis, "made").configurable);
      try { eval("let q = 1; let q = 2;"); } catch (error) { log.push(error.constructor.name); }
      try { (function () { let w; { eval("var w;"); } })(); } catch (error) { log.push(error.constructor.name); }
      var o = { m() { return this === o; } };
      with (o) { log.push(eval("m()"), eval("(function () { return m(); })")()); }
      var tag = (strings) => strings;
      var first = eval("tag\`\`"), second = eval("tag\`\`");
      log.push(first === second, eval("[1, 2].map(function () { return tag\`\`; })").reduce((left, right) => left === right));
      log.push(eval("eval('var nested = 7'); nested"), typeof eval(42), eval());
      log.push((function () { "use strict"; return eval("#!\\n1"); })());
      if (log.join(";") !== "${expected}") throw new Error(log.join(";"));
    `;
    const expected =
      "2,10,10,4,2,1,undefined,3,undefined;5;true;SyntaxError;SyntaxError;true;true;false;true;7;number;;1";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource(expected))).not.toThrow();
      expect(
        (await checkScript(getSource(expected), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("7;number", "undefined;number");
      expect(() => runInNewContext(getSource(wrong))).toThrow(expected);
      expect(
        (await checkScript(getSource(wrong), { isStrict: false }, "", "spec.js")).message,
      ).toContain(THREW);
    });
  });

  describe("reads JavaScript that TypeScript's parser rejects as V8 reads it", () => {
    const getSource = (expected: string) => `
      var counter = 0;
      <!-- an HTML-like comment
      counter += 1; /*
      */ --> a comment after a comment with a line break
      counter += 1;
      class C {
        #f = "private";
        st\\u0061tic
        a = 1;
        ᲊ = 2;
        static read(o) { return o?.c.#f; }
      }
      var let = "";
      for (let in { k: 1 });
      var await = 4;
      var text = [
        counter, Object.keys(new C()).join("."), Object.keys(C).join("."), C.read({ c: new C() }),
        C.read(null), let, await instanceof Object, "\\101\\8", 010, 09, String(C).length,
        eval("1 <!-- 2"), eval("var \\\\u0061wait = 5; await"),
      ].join(",");
      if (text !== "${expected}") throw new Error(text);
    `;
    const expected = "2,static.a.ᲊ,,private,,k,false,A8,8,9,134,1,5";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource(expected))).not.toThrow();
      expect(
        (await checkScript(getSource(expected), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("static.a", "a");
      expect(() => runInNewContext(getSource(wrong))).toThrow(expected);
      expect(
        (await checkScript(getSource(wrong), { isStrict: false }, "", "spec.js")).message,
      ).toContain(THREW);
    });
  });

  describe("reads a script's <!-- as a comment where TypeScript reads an expression", () => {
    const getSource = (expected: string) => `
      var x = 3;
      x = -1 <!--x;
      if (x !== ${expected}) throw new Error(String(x));
    `;

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource("-1"))).not.toThrow();
      expect(
        (await checkScript(getSource("-1"), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(() => runInNewContext(getSource("false"))).toThrow("-1");
      expect(
        (await checkScript(getSource("false"), { isStrict: false }, "", "spec.js")).message,
      ).toContain(THREW);
    });
  });

  describe("reads the HTML-like comments of a direct eval in its caller's scope as V8 reads them", () => {
    const getSource = (expected: string) => `
      var holder = { k: 1, m() { return eval("var y = this.k <!-- }\\n--> })\\ny + 1"); } };
      class Private { #p = 3; read() { return eval("this.#p <!-- }"); } }
      var read = function () { return eval("var z = 4; <!-- {\\nz"); };
      var text = [holder.m(), new Private().read(), read()].join(",");
      if (text !== "${expected}") throw new Error(text);
    `;

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource("2,3,4"))).not.toThrow();
      expect(
        (await checkScript(getSource("2,3,4"), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(() => runInNewContext(getSource("2,3,5"))).toThrow("2,3,4");
      expect(
        (await checkScript(getSource("2,3,5"), { isStrict: false }, "", "spec.js")).message,
      ).toContain(THREW);
    });
  });

  describe("keeps the HTML-like comments in a function's source text, as V8 does", () => {
    const getSource = (expected: string) => `
      var f = function () {
      <!-- x
      };
      class C { m() {}
      --> y
      }
      var text = [String(f), String(C), String(Function("<!--", "\\n-->")), String(eval("(function g() { <!-- z\\n })"))]
        .join("|");
      if (text !== ${JSON.stringify(expected)}) throw new Error(text);
    `;
    const expected =
      "function () {\n      <!-- x\n      }|class C { m() {}\n      --> y\n      }|function anonymous(<!--\n) {\n\n-->\n}|function g() { <!-- z\n }";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource(expected))).not.toThrow();
      expect(
        (await checkScript(getSource(expected), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("<!-- x", "//// x");
      expect(() => runInNewContext(getSource(wrong))).toThrow("<!-- x");
      expect(
        (await checkScript(getSource(wrong), { isStrict: false }, "", "spec.js")).message,
      ).toContain(THREW);
    });
  });

  describe("runs a direct eval in a method, a class field, or a function that shadows arguments", () => {
    const getSource = (expected: string) => `
      var log = [];
      var holder = { k: 1, m() { return eval("this === holder") + "," + eval("(() => this.k)()"); } };
      log.push(holder.m());
      class Field { x = eval("1 + 1"); static #hidden = 3; static read() { return eval("Field.name"); } }
      log.push(new Field().x, Field.read());
      class Derived extends Object { constructor() { super(); this.v = eval("3"); } }
      log.push(new Derived().v);
      try { class Bad { x = eval("() => arguments"); } new Bad(); } catch (error) { log.push(error.constructor.name); }
      class Good { x = eval("(function () { return arguments.length; })(1)"); }
      log.push(new Good().x);
      class Nested { x = eval("eval('1') + ({ arguments() { return 1; } }).arguments() + ({ arguments: 1 }).arguments"); }
      log.push(new Nested().x);
      try { class Keyed { x = eval("({ [arguments]() {} })"); } new Keyed(); } catch (error) { log.push(error.constructor.name); }
      function mapped(a) { eval("arguments[0] = 9"); return a; }
      function unmapped(a) { "use strict"; eval("arguments[0] = 9"); return a; }
      function parameter(arguments) { return eval("arguments"); }
      function arrowed(a) { return eval("(() => arguments[0])()"); }
      log.push(mapped(1), unmapped(1), parameter(6), arrowed(5));
      function strictBody() { eval("'use strict'; var inner = 1"); return typeof inner; }
      log.push(strictBody(), (() => eval("typeof arguments"))());
      log.push(eval("function declared() { return 3; } declared()") + typeof declared);
      if (log.join() !== "${expected}") throw new Error(log.join());
    `;
    const expected =
      "true,1,2,Field,3,SyntaxError,1,3,SyntaxError,9,1,6,5,undefined,undefined,3function";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource(expected))).not.toThrow();
      expect(
        (await checkScript(getSource(expected), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("9,1,6", "1,1,6");
      expect(() => runInNewContext(getSource(wrong))).toThrow(expected);
      expect(
        (await checkScript(getSource(wrong), { isStrict: false }, "", "spec.js")).message,
      ).toContain(THREW);
    });
  });

  describe("stops at a direct eval whose context or string differs from the one it compiled", () => {
    const getSource = (code: string) =>
      `class Keyed extends Object { #p = 1; constructor() { super(); this.v = eval(${code}); } }\nif (new Keyed().v !== 2) throw new Error("v");\n`;
    const pattern = String.raw`\[goal \|-> "eval", source \|-> (Units\d+), strict \|-> TRUE, newTarget \|-> TRUE, superProperty \|-> TRUE, superCall \|-> TRUE, privateNames \|-> \{(Units\d+)\}\]`;
    const key =
      '[goal |-> "eval", source |-> $1, strict |-> TRUE, newTarget |-> TRUE, superProperty |-> TRUE, superCall |-> TRUE, privateNames |-> {$2}]';
    const MISSED = "tla-ts can't run eval of a string that the program doesn't spell out";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource('"1 + 1"'))).not.toThrow();
      expect(
        (await checkScript(getSource('"1 + 1"'), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it.each([
      ["strict |-> TRUE", "strict |-> FALSE"],
      ["newTarget |-> TRUE", "newTarget |-> FALSE"],
      ["superProperty |-> TRUE", "superProperty |-> FALSE"],
      ["superCall |-> TRUE", "superCall |-> FALSE"],
      ["{$2}", "{}"],
      ["source |-> $1", "source |-> <<50>>"],
    ])("stops where the compiled key's %s is %s", async (field, flipped) => {
      const result = await checkSpec({
        source: getSource('"1 + 1"'),
        fileName: "spec.js",
        isModule: false,
        appended: "",
        edit: [pattern, key.replace(field, flipped)],
      });
      expect(result.message).toContain(MISSED);
    });
  });

  describe("runs an indirect eval of a string that the program spells out", () => {
    const getSource = (expected: string) => `
      var log = [(0, eval)("var made = 1; made + 1"), made];
      var aliased = eval;
      log.push(aliased("typeof this"), globalThis.eval("typeof made"), eval?.("made * 3"));
      function local() { var hidden = 1; return (0, eval)("typeof hidden"); }
      function strict() { "use strict"; return (0, eval)("var loose = 4; this === globalThis"); }
      log.push(local(), strict(), loose, (0, eval)(5));
      try { (0, eval)("let twice; let twice;"); } catch (error) { log.push(error.constructor.name); }
      log.push((0, eval)("'use strict'; var kept = 1; typeof kept"), typeof kept);
      if (log.join() !== "${expected}") throw new Error(log.join());
    `;
    const expected = "2,1,object,number,3,undefined,true,4,5,SyntaxError,number,undefined";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource(expected))).not.toThrow();
      expect(
        (await checkScript(getSource(expected), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("5,SyntaxError", "undefined,SyntaxError");
      expect(() => runInNewContext(getSource(wrong))).toThrow(expected);
      expect(
        (await checkScript(getSource(wrong), { isStrict: false }, "", "spec.js")).message,
      ).toContain(THREW);
    });
  });

  describe("runs Function of strings that the program spells out", () => {
    const getSource = (expected: string) => `
      var shadowed = "global";
      function make() { var shadowed = "local"; return Function("return shadowed;"); }
      var add = new Function("a", "b", "return a + b;");
      var log = [add(1, 2), Function("a, b", "return a * b;")(2, 3), make()(), add.name, add.length];
      log.push(Function("a", "return a").toString() === "function anonymous(a\\n) {\\nreturn a\\n}", typeof Function()());
      log.push(Function("return this")() === globalThis, Function("'use strict'; return this")());
      log.push(Function("return typeof anonymous")(), Function.call(null, "return 7")());
      var GeneratorFunction = Object.getPrototypeOf(function* () {}).constructor;
      log.push([...new GeneratorFunction("n", "yield n; yield n + 1;")(5)].join("-"));
      try { Function("a) { return 1; }, function (b", "return b;"); } catch (error) { log.push(error.constructor.name); }
      try { Function("}).call(function () {"); } catch (error) { log.push(error.constructor.name); }
      var tag = (strings) => strings;
      var first = Function("tag", "return tag\`\`;"), second = Function("tag", "return tag\`\`;");
      log.push(first(tag) === first(tag), first(tag) === second(tag));
      if (log.join() !== "${expected}") throw new Error(log.join());
    `;
    const expected =
      "3,6,global,anonymous,2,true,undefined,true,,undefined,7,5-6,SyntaxError,SyntaxError,true,false";

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource(expected))).not.toThrow();
      expect(
        (await checkScript(getSource(expected), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.replace("true,false", "true,true");
      expect(() => runInNewContext(getSource(wrong))).toThrow(expected);
      expect(
        (await checkScript(getSource(wrong), { isStrict: false }, "", "spec.js")).message,
      ).toContain(THREW);
    });
  });

  for (const testCase of [
    {
      title: "a function's eval of strings it builds, in its own scope",
      body: `function local(a) { var code = "a + " + 1; return eval(code); }
      function target() { return eval("new" + ".target") === undefined; }
      log.push(local(4), target(), new (function () { this.t = eval("new." + "target") !== undefined; })().t);`,
      expected: "5,true,true",
      wrong: "5,true,false",
    },
    {
      title: "a constructor's eval of a string it builds that reads a private name",
      body: `class Keyed extends Object { #p = 1; constructor() { super(); this.v = eval(["this.#p", "1"].join(" + ")); } }
      log.push(new Keyed().v);`,
      expected: "2",
      wrong: "1",
    },
    {
      title: "an indirect eval and a Function of strings the program builds",
      body: `(0, eval)(["var", "made", "=", "3"].join(" "));
      log.push(made, Function("a", ["return", "a * 2"].join(" "))(4));`,
      expected: "3,8",
      wrong: "3,9",
    },
    {
      title: "an eval that throws a SyntaxError and a Function's source, both of built strings",
      body: `try { eval("1 +" + ""); } catch (error) { log.push(error.constructor.name); }
      log.push(Function("x", "y", "return " + "x - y").toString().split("\\n").join("|"));`,
      expected: "SyntaxError,function anonymous(x,y|) {|return x - y|}",
      wrong: "SyntaxError,function anonymous(x,y) {|return x - y|}",
    },
    {
      title: "an eval and a Function that the program calls through values it keeps",
      body: `var runners = [eval, Function];
      log.push(runners[0]("1 + " + 1), runners[1]("return " + 3)());`,
      expected: "2,3",
      wrong: "2,4",
    },
    {
      title: "an eval of a different built string on each pass of a loop",
      body: `var sum = 0;
      for (var i = 1; i <= 2; i++) sum += eval(String(i * i));
      log.push(sum);`,
      expected: "5",
      wrong: "4",
    },
  ]) {
    describe(`runs ${testCase.title}`, () => {
      const getSource = (expected: string) => `
      var log = [];
      ${testCase.body}
      if (log.join() !== "${expected}") throw new Error(log.join());
    `;

      it("agrees with Node", async () => {
        expect(() => runInNewContext(getSource(testCase.expected))).not.toThrow();
        expect(
          (await checkScript(getSource(testCase.expected), { isStrict: false }, "", "spec.js"))
            .message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(() => runInNewContext(getSource(testCase.wrong))).toThrow(testCase.expected);
        expect(
          (await checkScript(getSource(testCase.wrong), { isStrict: false }, "", "spec.js"))
            .message,
        ).toContain(THREW);
      });
    });
  }

  it("stops at a string that the program builds for eval past 65,536 code units", async () => {
    const source =
      '\nvar made = (0, eval)("1" + " ".repeat(70000));\nif (made !== 1) throw new Error("made");\n';
    expect(() => runInNewContext(source)).not.toThrow();
    expect((await checkScript(source, { isStrict: false }, "", "spec.js")).message).toContain(
      "tla-ts can't run eval or Function of strings that the program builds as it runs, past 65536 code units in all",
    );
  });

  it("stops at the 65th string that the program builds for eval, past the 64 it has learned", async () => {
    const learned = Array.from({ length: 64 }, (_value, index): LearnedSource => ({
      kind: "eval",
      key: {
        source: String(index),
        isStrict: false,
        isInFunction: false,
        hasSuperProperty: false,
        hasSuperCall: false,
        privateNames: [],
      },
    }));
    const source = "\nvar sum = 0;\nfor (var i = 0; i < 65; i++) sum += (0, eval)(String(i));\n";
    expect(() => runInNewContext(source)).not.toThrow();
    expect(
      (await checkSpec({ source, fileName: "spec.js", isModule: false, appended: "", learned }))
        .message,
    ).toContain(
      "tla-ts can't run eval or Function of more than 64 strings that the program builds as it runs",
    );
  });

  describe("runs a generator function and an async function that the program makes of strings with no Function in its text", () => {
    const getSource = (expected: string) => `
      var Generator = Object.getPrototypeOf(function* () {}).constructor;
      var made = Generator("n", "yie" + "ld n; yield n * 2;");
      var log = [...made(3)];
      var Async = Object.getPrototypeOf(async function () {}).constructor;
      log.push(typeof Async("return 1"));
      if (log.join() !== "${expected}") throw new Error(log.join());
    `;

    it("agrees with Node", async () => {
      expect(() => runInNewContext(getSource("3,6,function"))).not.toThrow();
      expect(
        (await checkScript(getSource("3,6,function"), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(() => runInNewContext(getSource("3,7,function"))).toThrow("3,6,function");
      expect(
        (await checkScript(getSource("3,7,function"), { isStrict: false }, "", "spec.js")).message,
      ).toContain(THREW);
    });
  });

  // A .js file, as Node's type stripping rejects a function declaration that an if clause is.
  describe("scopes an if clause's function declaration to a block of its own outside strict mode", () => {
    const getSource = (expected: string) => `
      const result = (function () {
        let shadowed = 1;
        if (true) function shadowed() {}
        if (false);
        else function shadowed() {}
        return String(shadowed);
      })();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("1"), { isStrict: false }, "", "spec.js")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource("function shadowed() {}"), { isStrict: false }, "", "spec.js"))
          .message,
      ).toContain(THREW);
    });
  });

  describe("assigns each key of a for-in statement to the identifier let outside strict mode", () => {
    const getSource = (expected: string) => `
      var let;
      for (let in { key: 1 });
      const inner = (function () {
        var let;
        for (let in { first: 1, last: 2 });
        return let;
      })();
      const result = [let, inner].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("key,last"), { isStrict: false })).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("key,first"), { isStrict: false })).message).toContain(
        THREW,
      );
    });
  });

  describe("runs a var's initializer in a for-in head before its expression, as Annex B does", () => {
    const getSource = (expected: string) => `
      let effects = 0;
      let stored;
      for (var key = (++effects, -1) in ((stored = key), { first: 0, last: 1 }));
      for (var named = function () {} in {});
      const result = [stored, effects, key, named.name].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("-1,1,last,named"), { isStrict: false })).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(",1,last,named"), { isStrict: false })).message,
      ).toContain(THREW);
    });
  });

  describe("models the realm of the host that compiles it", () => {
    const getSource = (expected: string) => `
      const result = [
        "transferToImmutable" in ArrayBuffer.prototype,
        typeof (globalThis as Record<string, unknown>).print,
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;
    const host = [
      "transferToImmutable" in ArrayBuffer.prototype,
      typeof Reflect.get(globalThis, "print"),
    ].join();

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(host))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource(`${host}!`))).message).toContain(THREW);
    });

    it("stops at a global that only the host has", async () => {
      expect((await checkScript("setImmediate(() => {});")).message).toContain(
        "tla-ts can't run the host's setImmediate",
      );
    });

    it("runs a script's own binding named as one of Node's module globals", async () => {
      expect(
        (await checkScript("var global = this; if (global !== globalThis) throw 0;")).message,
      ).toBeUndefined();
      expect(
        (await checkScript("var global = this; if (global === globalThis) throw 0;")).message,
      ).toContain(THREW);
    });
  });

  // Node runs a .ts file with its types stripped to whitespace.
  describe("gives a function's source text, of a script a TLA+ string can hold or not", () => {
    const getSource = (text: string, expected: string) => `
      const f = (a: number) => a + 1;
      const g = () => "${text}";
      const result = [String(f), String(g)].join("|");
      if (result !== '(a        ) => a + 1|() => "${text}"' + "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("e", ""))).message).toBeUndefined();
      expect((await checkScript(getSource("\u00e9", ""))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("e", "!"))).message).toContain(THREW);
      expect((await checkScript(getSource("\u00e9", "!"))).message).toContain(THREW);
    });
  });

  describe("starts a static method's source text after static, as V8 does", () => {
    const getSource = (expected: string) => `
      class Point {
        static make(n: number): number { return n; }
        public static async load(): Promise<void> {}
        static *keys() {}
        static get origin(): number { return 0; }
      }
      const origin = Object.getOwnPropertyDescriptor(Point, "origin")!.get!;
      const result = JSON.stringify([Point.make, Point.load, Point.keys, origin].map(String));
      if (result !== ${JSON.stringify(expected)}) throw new Error(result);
    `;
    const expected = JSON.stringify([
      "make(n        )         { return n; }",
      "async load()                {}",
      "*keys() {}",
      "get origin()         { return 0; }",
    ]);

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(expected.replace("make(", "static make(")))).message,
      ).toContain(THREW);
    });
  });

  describe("gives each function the source text that Node strips its types from", () => {
    const program = [
      "const arrow = <T,>(value: T, rest?: number): T => value;",
      "class Box<T> implements Iterable<T> {",
      "  private readonly items: T[] = [];",
      "  declare tag: string;",
      "  public add(item: T): this { this.items.push(item!); return this; }",
      "  get size(): number { return this.items.length; }",
      "  set size(value: number) {}",
      "  *[Symbol.iterator](): Iterator<T> { yield* this.items; }",
      "}",
      "const object = { get first(): number { return 1; }, method<T>(this: unknown, value: T) { return value as T; } };",
      "function generic<T extends object = {}>(value: T): asserts value is T {}",
      'const getter = Object.getOwnPropertyDescriptor(Box.prototype, "size")!.get!;',
      'const result = [arrow, Box, Box.prototype.add, getter, Box.prototype[Symbol.iterator], Object.getOwnPropertyDescriptor(object, "first")!.get!, object.method, generic].map(String);',
    ].join("\n");
    const expected = [
      "(value   , rest         )    => value",
      "class Box                           {\n                   items      = [];\n                      \n         add(item   )       { this.items.push(item ); return this; }\n  get size()         { return this.items.length; }\n  set size(value        ) {}\n  *[Symbol.iterator]()              { yield* this.items; }\n}",
      "add(item   )       { this.items.push(item ); return this; }",
      "get size()         { return this.items.length; }",
      "*[Symbol.iterator]()              { yield* this.items; }",
      "get first()         { return 1; }",
      "method   (               value   ) { return value     ; }",
      "function generic                       (value   )                     {}",
    ];
    const getSource = (texts: string[]) =>
      `${program}\nif (JSON.stringify(result) !== ${JSON.stringify(JSON.stringify(texts))}) throw new Error(JSON.stringify(result));`;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const wrong = expected.map((text) => text.replaceAll(/ +/g, " "));
      expect((await checkScript(getSource(wrong))).message).toContain(THREW);
    });

    it("rejects an enum and a namespace as Node does", async () => {
      expect((await checkScript("enum Color { Red }")).message).toContain(
        "TypeScript enum is not supported in strip-only mode",
      );
      expect((await checkScript("namespace N { export const x = 1; }")).message).toContain(
        "TypeScript namespace declaration is not supported in strip-only mode",
      );
      expect((await checkScript("namespace N { export type T = 1; }")).message).toBeUndefined();
    });

    it.each([
      ["an object's", "const holder = { get a(PARAMETER) { return 1; } };\nholder.a;"],
      ["a class's", "class Holder { get a(PARAMETER) { return 1; } }\nnew Holder().a;"],
    ])("rejects a parameter of %s getter as Node does, but this", async (_title, source) => {
      expect((await checkScript(source.replace("PARAMETER", "value = null"))).message).toContain(
        "A `get` accessor cannot have parameters",
      );
      expect(
        (await checkScript(source.replace("PARAMETER", "this: unknown"))).message,
      ).toBeUndefined();
    });
  });

  describe("keeps a date's local time as a host in UTC does", () => {
    const getSource = (expected: string) => `
      const day = new Date(86400000);
      const result = [String(day), day.toTimeString(), day.getHours(), day.getTimezoneOffset(), new Date(1970, 0, 2).getTime()].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      const expected =
        "Fri Jan 02 1970 00:00:00 GMT+0000 (Coordinated Universal Time),00:00:00 GMT+0000 (Coordinated Universal Time),0,0,86400000";
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      const expected = "Fri Jan 02 1970 00:00:00 GMT+0000,00:00:00 GMT+0000,0,0,86400000";
      expect((await checkScript(getSource(expected))).message).toContain(THREW);
    });

    describe.runIf(Reflect.has(globalThis, "Temporal"))("gives the host's time zone", () => {
      it("agrees with Node", async () => {
        expect(
          (await checkScript('if (Temporal.Now.timeZoneId() !== "UTC") throw new Error();'))
            .message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (await checkScript('if (Temporal.Now.timeZoneId() !== "Etc/UTC") throw new Error();'))
            .message,
        ).toContain(THREW);
      });
    });
  });

  describe("throws V8's message for an error that JS.tla throws itself", () => {
    const getSource = (expected: string) => `
declare const undeclared: number;
const read = (run: () => unknown) => {
  try {
    run();
    return "none";
  } catch (error) {
    return \`\${(error as Error).constructor.name}: \${(error as Error).message}\`;
  }
};
const nothing = null as unknown as { x: number };
const result = [
  read(() => undeclared),
  read(() => nothing.x),
  read(() => (nothing as unknown as Record<symbol, number>)[Symbol("d")]),
  read(() => { (undefined as unknown as { x: number }).x = 1; }),
  read(() => { late; let late = 1; }),
  read(() => { const fixed = 1; (fixed as number) = 2; }),
  read(() => "a".repeat(-1.5)),
  read(() => String.fromCodePoint(65.5)),
  read(() => [].reduce((a: number) => a)),
  read(() => (1n as unknown as number) + 1),
  read(() => 1n / 0n),
  read(() => \`\${Symbol("q")}\`),
  read(() => String.prototype.trim.call(null)),
  read(() => Object.keys(null as unknown as object)),
  read(() => Object.setPrototypeOf(null, {})),
].join("|");
      if (result !== ${JSON.stringify(expected)}) throw new Error(result);
    `;
    const expected =
      "ReferenceError: undeclared is not defined|TypeError: Cannot read properties of null (reading 'x')|TypeError: Cannot read properties of null (reading 'Symbol(d)')|TypeError: Cannot set properties of undefined (setting 'x')|ReferenceError: Cannot access 'late' before initialization|TypeError: Assignment to constant variable.|RangeError: Invalid count value: -1.5|RangeError: Invalid code point 65.5|TypeError: Reduce of empty array with no initial value|TypeError: Cannot mix BigInt and other types, use explicit conversions|RangeError: Division by zero|TypeError: Cannot convert a Symbol value to a string|TypeError: String.prototype.trim called on null or undefined|TypeError: Cannot convert undefined or null to object|TypeError: Object.setPrototypeOf called on null or undefined";

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(expected.replace("(reading 'x')", "(reading x)")))).message,
      ).toContain(THREW);
    });
  });

  describe("throws V8's message for each way that JSON.parse finds text that isn't JSON", () => {
    const TEXTS = [
      "",
      "  ",
      "{",
      '{"a" 1}',
      '{"a": 1 "b": 2}',
      '{"a": 1,}',
      "{,}",
      "[1 2]",
      "[1,]",
      "[",
      "1 2",
      '"abc',
      '"\\x"',
      '"\\u12g4"',
      '"\\u12',
      '"a\u0001"',
      '"\\',
      '"\\Ā"',
      "-",
      "-a",
      "01",
      "-01",
      "1.",
      "1.e5",
      "1e",
      "1e+",
      "1E-x",
      "tru",
      "nul",
      "trux",
      "t1",
      'f"',
      "fals ",
      "undefined",
      "NaN",
      "Infinity",
      "[object Object]",
      "[1, 2, 3, 4, 5, 6, x, 8, 9, 10, 11, 12]",
      "x234567890123456789012345",
      "[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, x]",
      '{"a":1}x',
      "[1, Ā]",
      "'a'",
      "[\r1,\r\n\r\n 2 3]",
    ];
    const EXPECTED =
      "SyntaxError: Unexpected end of JSON input|SyntaxError: Unexpected end of JSON input|SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)|SyntaxError: Expected ':' after property name in JSON at position 5 (line 1 column 6)|SyntaxError: Expected ',' or '}' after property value in JSON at position 8 (line 1 column 9)|SyntaxError: Expected double-quoted property name in JSON at position 8 (line 1 column 9)|SyntaxError: Expected property name or '}' in JSON at position 1 (line 1 column 2)|SyntaxError: Expected ',' or ']' after array element in JSON at position 3 (line 1 column 4)|SyntaxError: Unexpected token ']', \"[1,]\" is not valid JSON|SyntaxError: Unexpected end of JSON input|SyntaxError: Unexpected non-whitespace character after JSON at position 2 (line 1 column 3)|SyntaxError: Unterminated string in JSON at position 4 (line 1 column 5)|SyntaxError: Bad escaped character in JSON at position 2 (line 1 column 3)|SyntaxError: Bad Unicode escape in JSON at position 5 (line 1 column 6)|SyntaxError: Bad Unicode escape in JSON at position 5 (line 1 column 6)|SyntaxError: Bad control character in string literal in JSON at position 2 (line 1 column 3)|SyntaxError: Unexpected end of JSON input|SyntaxError: Unexpected token 'Ā', \"\"\\Ā\"\" is not valid JSON|SyntaxError: No number after minus sign in JSON at position 1 (line 1 column 2)|SyntaxError: No number after minus sign in JSON at position 1 (line 1 column 2)|SyntaxError: Unexpected number in JSON at position 1 (line 1 column 2)|SyntaxError: Unexpected number in JSON at position 2 (line 1 column 3)|SyntaxError: Unterminated fractional number in JSON at position 2 (line 1 column 3)|SyntaxError: Unterminated fractional number in JSON at position 2 (line 1 column 3)|SyntaxError: Exponent part is missing a number in JSON at position 2 (line 1 column 3)|SyntaxError: Exponent part is missing a number in JSON at position 3 (line 1 column 4)|SyntaxError: Exponent part is missing a number in JSON at position 3 (line 1 column 4)|SyntaxError: Unexpected end of JSON input|SyntaxError: Unexpected end of JSON input|SyntaxError: Unexpected token 'x', \"trux\" is not valid JSON|SyntaxError: Unexpected number in JSON at position 1 (line 1 column 2)|SyntaxError: Unexpected string in JSON at position 1 (line 1 column 2)|SyntaxError: Unexpected token ' ', \"fals \" is not valid JSON|SyntaxError: \"undefined\" is not valid JSON|SyntaxError: \"NaN\" is not valid JSON|SyntaxError: \"Infinity\" is not valid JSON|SyntaxError: \"[object Object]\" is not valid JSON|SyntaxError: Unexpected token 'x', ...\" 4, 5, 6, x, 8, 9, 1\"... is not valid JSON|SyntaxError: Unexpected token 'x', \"x234567890\"... is not valid JSON|SyntaxError: Unexpected token 'x', ...\", 10, 11, x]\" is not valid JSON|SyntaxError: Unexpected non-whitespace character after JSON at position 7 (line 1 column 8)|SyntaxError: Unexpected token 'Ā', \"[1, Ā]\" is not valid JSON|SyntaxError: Unexpected token ''', \"'a'\" is not valid JSON|SyntaxError: Expected ',' or ']' after array element in JSON at position 11 (line 4 column 4)|SyntaxError: Unexpected token ']', \"{\"a\": [1, 2,]}\" is not valid JSON";
    const getSource = (expected: string) => `
const read = (run: () => unknown) => {
  try {
    run();
    return "none";
  } catch (error) {
    return \`\${(error as Error).constructor.name}: \${(error as Error).message}\`;
  }
};
const texts: string[] = ${JSON.stringify(TEXTS)};
const result = [
  ...texts.map((text) => read(() => JSON.parse(text))),
  read(() => JSON.parse('{"a": [1, 2,]}', (_key, value) => value)),
].join("|");
if (result !== ${JSON.stringify(expected)}) throw new Error(result);
`;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(EXPECTED))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(EXPECTED.replace("(line 4 column 4)", "(line 2 column 4)"))))
          .message,
      ).toContain(THREW);
    });
  });

  describe("throws V8's message for a refused write, an iteration, and a typed array's bounds", () => {
    const getSource = (expected: string) => `
const read = (run: () => unknown) => {
  try {
    run();
    return "none";
  } catch (error) {
    return (error as Error).message;
  }
};
type Loose = Record<string | symbol, unknown>;
const frozen = Object.freeze({ a: 1 }) as Loose;
const closed = Object.preventExtensions({}) as Loose;
const getter = { get a() { return 1; } } as Loose;
const number = 5 as unknown as number[];
const result = [
  read(() => { frozen.a = 2; }),
  read(() => { closed.b = 1; }),
  read(() => { getter.a = 2; }),
  read(() => { (Object.freeze([]) as number[]).push(1); }),
  read(() => Object.defineProperty(frozen, "a", { value: 2 })),
  read(() => [...number]),
  read(() => { for (const item of number) void item; }),
  read(() => Math.max(...number)),
  read(() => new Uint8Array(new ArrayBuffer(4), 8)),
  read(() => new Int32Array(new ArrayBuffer(4), 2)),
  read(() => new Uint8Array(4).set([1], -1)),
  read(() => new Uint8Array(-1)),
].join("|");
      if (result !== ${JSON.stringify(expected)}) throw new Error(result);
    `;
    const expected =
      "Cannot assign to read only property 'a' of object '#<Object>'|Cannot add property b, object is not extensible|Cannot set property a of #<Object> which has only a getter|Cannot add property 0, object is not extensible|Cannot redefine property: a|number is not iterable|number is not iterable|Spread syntax requires ...iterable[Symbol.iterator] to be a function|Start offset 8 is outside the bounds of the buffer|start offset of Int32Array should be a multiple of 4|offset is out of bounds|Invalid typed array length: -1";

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(expected.replace("number is", "5 is")))).message,
      ).toContain(THREW);
    });
  });

  describe("throws V8's message for a derived constructor, an instanceof, and a conversion to a primitive", () => {
    const getSource = (expected: string) => `
const read = (run: () => unknown) => {
  try {
    run();
    return "none";
  } catch (error) {
    return \`\${(error as Error).constructor.name}: \${(error as Error).message}\`;
  }
};
class Base {}
class Returns extends Base {
  constructor() {
    super();
    return 1 as unknown as Returns;
  }
}
class Skips extends Base {
  constructor(isCalled: boolean) {
    if (isCalled) super();
  }
}
class Reads extends Base {
  constructor() {
    const getThis = () => this;
    getThis();
    super();
  }
}
class Twice extends Base {
  constructor() {
    super();
    super();
  }
}
const getMade = (prototype: unknown) => {
  const made = function () {};
  made.prototype = prototype;
  return made as unknown as typeof Base;
};
const result = [
  read(() => new Returns()),
  read(() => new Skips(false)),
  read(() => new Reads()),
  read(() => new Twice()),
  read(() => ({}) instanceof (1 as unknown as typeof Base)),
  read(() => ({}) instanceof ({} as unknown as typeof Base)),
  read(() => ({}) instanceof getMade(3)),
  read(() => ({}) instanceof getMade("ab")),
  read(() => ({}) instanceof getMade(Symbol("p"))),
  read(() => ({}) instanceof getMade(undefined)),
  read(() => ({}) instanceof getMade(2n)),
  read(() => ({}) instanceof (getMade(1) as unknown as () => void).bind(null)),
  read(() => \`\${{ toString: null, valueOf: null }}\`),
  read(() => +({ [Symbol.toPrimitive]: () => ({}) } as unknown as number)),
  read(() => \`\${Object.create(null)}\`),
].join("|");
      if (result !== ${JSON.stringify(expected)}) throw new Error(result);
    `;
    const expected = [
      "TypeError: Derived constructors may only return object or undefined",
      "ReferenceError: Must call super constructor in derived class before accessing 'this' or returning from derived constructor",
      "ReferenceError: Must call super constructor in derived class before accessing 'this' or returning from derived constructor",
      "ReferenceError: Super constructor may only be called once",
      "TypeError: Right-hand side of 'instanceof' is not an object",
      "TypeError: Right-hand side of 'instanceof' is not callable",
      "TypeError: Function has non-object prototype '3' in instanceof check",
      "TypeError: Function has non-object prototype 'ab' in instanceof check",
      "TypeError: Function has non-object prototype 'Symbol(p)' in instanceof check",
      "TypeError: Function has non-object prototype 'undefined' in instanceof check",
      "TypeError: Function has non-object prototype '2' in instanceof check",
      "TypeError: Function has non-object prototype '1' in instanceof check",
      "TypeError: Cannot convert object to primitive value",
      "TypeError: Cannot convert object to primitive value",
      "TypeError: Cannot convert object to primitive value",
    ].join("|");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(expected.replace("prototype '3'", "prototype 3")))).message,
      ).toContain(THREW);
    });
  });

  describe("throws V8's message for a class called without new and a super constructor that isn't one", () => {
    const getSource = (expected: string) => `
const read = (run: () => unknown) => {
  try {
    run();
    return "none";
  } catch (error) {
    return \`\${(error as Error).constructor.name}: \${(error as Error).message}\`;
  }
};
class Named {}
const Inferred = class {};
const holder = { ["computed" + 1]: class {}, ["written" + 2]: class { constructor() {} } };
class Derived extends Named {}
class NullBase extends Named {}
Object.setPrototypeOf(NullBase, null);
class ArrowBase extends Named {
  constructor() {
    super();
  }
}
Object.setPrototypeOf(ArrowBase, () => 1);
class MathBase extends Named {}
Object.setPrototypeOf(MathBase, Math.max);
class ObjectBase extends Named {
  constructor() {
    super();
  }
}
Object.setPrototypeOf(ObjectBase, {});
const AnonymousBase = [class extends Named {}][0];
Object.setPrototypeOf(AnonymousBase, null);
const call = (made: unknown) => (made as () => void)();
const result = [
  read(() => call(Named)),
  read(() => call(Inferred)),
  read(() => call(holder.computed1)),
  read(() => call(holder.written2)),
  read(() => call(Derived)),
  read(() => new NullBase()),
  read(() => new ArrowBase()),
  read(() => new MathBase()),
  read(() => new ObjectBase()),
  read(() => new AnonymousBase()),
].join("|");
if (result !== ${JSON.stringify(expected)}) throw new Error(result);
`;
    const expected = [
      "TypeError: Class constructor Named cannot be invoked without 'new'",
      "TypeError: Class constructor Inferred cannot be invoked without 'new'",
      "TypeError: Class constructors cannot be invoked without 'new'",
      "TypeError: Class constructors cannot be invoked without 'new'",
      "TypeError: Class constructor Derived cannot be invoked without 'new'",
      "TypeError: Super constructor null of NullBase is not a constructor",
      "TypeError: Super constructor null of ArrowBase is not a constructor",
      "TypeError: Super constructor max of MathBase is not a constructor",
      "TypeError: Super constructor #<Object> of ObjectBase is not a constructor",
      "TypeError: Super constructor null of anonymous class is not a constructor",
    ].join("|");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(expected.replace("of MathBase", "of Math")))).message,
      ).toContain(THREW);
    });
  });

  describe("throws V8's message for a private member that an object lacks or can't read or write", () => {
    const getSource = (expected: string) => `
const read = (run: () => unknown) => {
  try {
    run();
    return "none";
  } catch (error) {
    return \`\${(error as Error).constructor.name}: \${(error as Error).message}\`;
  }
};
class Holder {
  #field = 1;
  static #shared = 2;
  #method() {}
  get #getter() {
    return 1;
  }
  set #setter(_value: number) {}
  static readField(target: unknown) {
    return (target as Holder).#field;
  }
  static writeField(target: unknown) {
    (target as Holder).#field = 3;
  }
  static readShared(target: unknown) {
    return (target as typeof Holder).#shared;
  }
  static writeMethod(target: Holder) {
    // @ts-expect-error
    target.#method = () => {};
  }
  static readSetter(target: Holder) {
    // @ts-expect-error
    return target.#setter;
  }
  static writeGetter(target: Holder) {
    // @ts-expect-error
    target.#getter = 1;
  }
}
class Base {
  constructor(target: object) {
    return target;
  }
}
class Twice extends Base {
  #twice = 1;
}
const target = {};
new Twice(target);
const result = [
  read(() => Holder.readField({})),
  read(() => Holder.readField(1)),
  read(() => Holder.writeField({})),
  read(() => Holder.readShared({})),
  read(() => Holder.writeMethod(new Holder())),
  read(() => Holder.readSetter(new Holder())),
  read(() => Holder.writeGetter(new Holder())),
  read(() => Holder.readField(null)),
  read(() => Holder.writeField(null)),
  read(() => new Twice(target)),
].join("|");
if (result !== ${JSON.stringify(expected)}) throw new Error(result);
`;
    const expected = [
      "TypeError: Cannot read private member #field from an object whose class did not declare it",
      "TypeError: Cannot read private member #field from an object whose class did not declare it",
      "TypeError: Cannot write private member #field to an object whose class did not declare it",
      "TypeError: Cannot read private member #shared from an object whose class did not declare it",
      "TypeError: Private method '#method' is not writable",
      "TypeError: '#setter' was defined without a getter",
      "TypeError: '#getter' was defined without a setter",
      "TypeError: Cannot read properties of null (reading '#field')",
      "TypeError: Cannot set properties of null (setting '#field')",
      "TypeError: Cannot initialize #twice twice on the same object",
    ].join("|");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(expected.replace("'#setter'", "#setter")))).message,
      ).toContain(THREW);
    });
  });

  describe("throws V8's message for an in, an iterator result, and a class heritage that aren't objects", () => {
    const getSource = (expected: string) => `
const read = (run: () => unknown) => {
  try {
    run();
    return "none";
  } catch (error) {
    return \`\${(error as Error).constructor.name}: \${(error as Error).message}\`;
  }
};
const search = (key: unknown, target: unknown) => (key as string) in (target as object);
class Marked {
  #mark = 1;
  static has(target: unknown) {
    return #mark in (target as object);
  }
}
const getIterable = (result: unknown, closed?: unknown) =>
  ({
    [Symbol.iterator]: () => ({ next: () => result, return: () => closed }),
  }) as unknown as Iterable<unknown>;
const getClass = (base: unknown) => class extends (base as ObjectConstructor) {};
const getMade = (prototype: unknown) => {
  const made = function () {};
  made.prototype = prototype;
  return made;
};
const result = [
  read(() => search("a", 1)),
  read(() => search(2, "abc")),
  read(() => search({}, undefined)),
  read(() => search(Symbol("q"), null)),
  read(() => search([], true)),
  read(() => search("k", 5n)),
  read(() => Marked.has(1)),
  read(() => [...getIterable(1)]),
  read(() => Array.from(getIterable("abc"))),
  read(() => {
    for (const _item of getIterable(undefined));
  }),
  read(() => {
    const [_first] = getIterable(Symbol("z"));
  }),
  read(() => {
    for (const _item of getIterable({ value: 1, done: false }, 2)) break;
  }),
  read(() => getClass(1)),
  read(() => getClass("ab")),
  read(() => getClass({})),
  read(() => getClass(undefined)),
  read(() => getClass(Symbol("e"))),
  read(() => getClass(2n)),
  read(() => getClass([])),
  read(() => getClass(Object.create(null))),
  read(() => getClass(getMade(1))),
  read(() => getClass(getMade("s"))),
  read(() => getClass(getMade(undefined))),
  read(() => getClass(getMade(Symbol("p")))),
  read(() => getClass(getMade(3n))),
].join("|");
if (result !== ${JSON.stringify(expected)}) throw new Error(result);
`;
    const expected = [
      "TypeError: Cannot use 'in' operator to search for 'a' in 1",
      "TypeError: Cannot use 'in' operator to search for '2' in abc",
      "TypeError: Cannot use 'in' operator to search for '#<Object>' in undefined",
      "TypeError: Cannot use 'in' operator to search for 'Symbol(q)' in null",
      "TypeError: Cannot use 'in' operator to search for '[object Array]' in true",
      "TypeError: Cannot use 'in' operator to search for 'k' in 5",
      "TypeError: Cannot use 'in' operator to search for '#mark' in 1",
      "TypeError: Iterator result 1 is not an object",
      "TypeError: Iterator result abc is not an object",
      "TypeError: Iterator result undefined is not an object",
      "TypeError: Iterator result Symbol(z) is not an object",
      "TypeError: Iterator result 2 is not an object",
      "TypeError: Class extends value 1 is not a constructor or null",
      "TypeError: Class extends value ab is not a constructor or null",
      "TypeError: Class extends value #<Object> is not a constructor or null",
      "TypeError: Class extends value undefined is not a constructor or null",
      "TypeError: Class extends value Symbol(e) is not a constructor or null",
      "TypeError: Class extends value 2 is not a constructor or null",
      "TypeError: Class extends value [object Array] is not a constructor or null",
      "TypeError: Class extends value [object Object] is not a constructor or null",
      "TypeError: Class extends value does not have valid prototype property 1",
      "TypeError: Class extends value does not have valid prototype property s",
      "TypeError: Class extends value does not have valid prototype property undefined",
      "TypeError: Class extends value does not have valid prototype property Symbol(p)",
      "TypeError: Class extends value does not have valid prototype property 3",
    ].join("|");

    it("agrees with Node", async () => {
      expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource(expected.replace("in 5", "in 5n")))).message).toContain(
        THREW,
      );
    });
  });

  describe("names a callee that isn't callable by its text, as V8 does", () => {
    const getSource = (expected: string) => `
const read = (run: () => unknown) => {
  try {
    run();
    return "none";
  } catch (error) {
    return (error as Error).message;
  }
};
const box = { f: 1, inner: { g: "x" } } as unknown as { f: () => void; inner: { g: () => void } };
const value = 5 as unknown as () => void;
const Made = 1 as unknown as new () => object;
const result = [read(() => box.f()), read(() => box.inner.g()), read(() => value()), read(() => new Made()), read(() => box.f?.())].join("|");
      if (result !== ${JSON.stringify(expected)}) throw new Error(result);
    `;
    const expected =
      "box.f is not a function|box.inner.g is not a function|value is not a function|Made is not a constructor|box.f is not a function";

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(expected))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource(expected.replace("value is", "value() is")))).message,
      ).toContain(THREW);
    });
  });

  describe("names the part of ECMAScript that JS.tla leaves out where it stops", () => {
    it("stops at Atomics.wait with no agent to notify it", async () => {
      const result = await checkScript(
        "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);",
      );
      expect(result.message).toContain(
        "tla-ts can't model Atomics.wait with no agent to notify it",
      );
    });

    describe.each([
      ["a script", false],
      ["a test262 script, which Node runs in a vm context", true],
    ])("runs %s that names the host's console without using it", (_kind, isTest262Host) => {
      const getSource = (expected: string) => `
        const log = () => console.log("never");
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, "console");
        const result = [typeof log, typeof console, descriptor?.writable, descriptor?.enumerable, descriptor?.configurable].join();
        if (result !== "${expected}") throw new Error(result);
      `;
      const checkHostScript = (source: string) =>
        checkScript(source, { isStrict: true, isTest262Host }, "", "spec.ts");

      it("agrees with Node", async () => {
        expect(
          (await checkHostScript(getSource("function,object,true,false,true"))).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (await checkHostScript(getSource("function,object,true,true,true"))).message,
        ).toContain(THREW);
      });

      it("stops where the script uses the console", async () => {
        expect((await checkHostScript('console.log("x");')).message).toContain(
          "tla-ts can't run the host's console, which JS.tla leaves out",
        );
      });
    });
  });

  describe("stops where a program reads what the host picks at random or reads from its clock", () => {
    const RANDOM =
      "tla-ts can't read a value made from Math.random, which the host picks at random";
    const CLOCK = "tla-ts can't read the host's clock, whose time each run reads anew";

    it("stops at a read of Math.random's draw, which Node's runs of this script throw at about half of the time", async () => {
      const result = await checkScript('if (Math.random() >= 0.5) throw new Error("high");');
      expect(result.message).toContain(RANDOM);
    });

    it.each([
      ["Date.now", "Date.now() % 2 === 0"],
      ["the time of a Date that new Date makes", "new Date().getTime() % 2 === 0"],
      ["Date called as a function", 'Date().includes(":00 ")'],
    ])("stops at %s, which reads the time of the run", async (_value, condition) => {
      const result = await checkScript(`if (${condition}) throw new Error("even");`);
      expect(result.message).toContain(CLOCK);
    });

    describe("runs a program that names Math.random and the time without reading either", () => {
      const getSource = (expected: string) => `
        const pick = () => Math.random();
        const now = new Date();
        const day = new Date(86400000);
        const result = [typeof pick, now instanceof Date, Object.prototype.toString.call(now), day.getUTCDate(), day.toISOString(), Date.UTC(1970, 0, 2)].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        expect(
          (
            await checkScript(
              getSource("function,true,[object Date],2,1970-01-02T00:00:00.000Z,86400000"),
            )
          ).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (
            await checkScript(
              getSource("function,true,[object Date],2,1970-01-02T00:00:00.000Z,86400001"),
            )
          ).message,
        ).toContain(THREW);
      });
    });

    describe("keeps the time Date.now gives where a program only stores, passes, and returns it", () => {
      const getSource = (expected: string) => `
        const time = Date.now();
        const box = { time };
        const pass = (value: number) => value;
        const day = new Date(pass(time));
        const result = [typeof time, typeof box.time, [time].length, day instanceof Date, typeof new Date(Date.now())].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        expect(
          (await checkScript(getSource("number,number,1,true,object"))).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkScript(getSource("number,number,1,false,object"))).message).toContain(
          THREW,
        );
      });
    });

    it.each([
      ["a comparison", "Date.now() > 0"],
      ["arithmetic", "Date.now() + 1 === 0"],
      ["an equality", "Date.now() === Date.now()"],
      ["a Date's time value", "new Date(Date.now()).getTime() === 0"],
    ])("throws in a run where %s of the time Date.now gives holds", async (_value, condition) => {
      const result = await checkScript(`if (${condition}) throw new Error("read");`);
      expect(result.message).toContain(THREW);
    });

    it.each([
      ["a comparison", "time > time"],
      ["arithmetic", "time + 1 === time"],
      ["an equality", "time !== time"],
      ["a Date's time value", "new Date(time).getTime() !== time"],
    ])(
      "runs a program where %s of the time Date.now gives never holds",
      async (_value, condition) => {
        const result = await checkScript(
          `const time = Date.now();\nif (${condition}) throw new Error("read");`,
        );
        expect(result.message).toBeUndefined();
      },
    );

    it.each([
      ["an increment", "(() => { let time = Date.now(); time++; return time === 0; })()"],
      ["a string", '`${Date.now()}` === ""'],
      ["a branch", "Date.now() ? false : true"],
      ["JSON", 'JSON.stringify([Date.now()]) === "[0]"'],
      ["a property key", '({ [Date.now()]: 1 }).hasOwnProperty("0")'],
      ["Number.isInteger", "!Number.isInteger(Date.now())"],
    ])("stops where %s reads the time Date.now gives", async (_value, condition) => {
      const result = await checkScript(`if (${condition}) throw new Error("read");`);
      expect(result.message).toContain(CLOCK);
    });

    it.runIf(Reflect.has(globalThis, "Temporal"))(
      "stops at Temporal.Now.instant, which reads the time of the run",
      async () => {
        const result = await checkScript(
          "if (Temporal.Now.instant().epochMilliseconds % 2 === 0) throw new Error();",
        );
        expect(result.message).toContain(CLOCK);
      },
    );

    it("stops at a WeakRef's target after the job that kept it, which Node may collect", async () => {
      const result = await checkModule(`
        const ref = new WeakRef({});
        setTimeout(() => {
          if (ref.deref() === undefined) throw new Error("collected");
        });
      `);
      expect(result.message).toContain(
        "tla-ts can't tell whether the host collected a WeakRef's target after the job that kept it",
      );
    });

    describe("reads a WeakRef's target in the job that keeps it", () => {
      const getSource = (expected: string) => `
        const target = { label: "kept" };
        const ref = new WeakRef(target);
        const result = [ref.deref() === target, ref.deref()?.label].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        expect((await checkScript(getSource("true,kept"))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkScript(getSource("false,kept"))).message).toContain(THREW);
      });
    });

    it("stops where a registry holds a target, whose collection runs its callback", async () => {
      const result = await checkScript(`
        const registry = new FinalizationRegistry(() => {
          throw new Error("collected");
        });
        registry.register({}, "held");
      `);
      expect(result.message).toContain(
        "tla-ts can't tell when the host collects a registered target, which runs the registry's callback",
      );
    });

    describe.each(["() => {}", "function () {}"])(
      "registers a target where the callback %s does nothing when the host collects it",
      (callback) => {
        const getSource = (expected: string) => `
          const registry = new FinalizationRegistry(${callback});
          const token = {};
          const result = [
            registry.register({}, "held", token),
            registry.register(token, "token"),
            registry.unregister(token),
            registry.unregister(token),
          ].join();
          if (result !== "${expected}") throw new Error(result);
        `;

        it("agrees with Node", async () => {
          expect((await checkScript(getSource(",,true,false"))).message).toBeUndefined();
        });

        it("rejects another result", async () => {
          expect((await checkScript(getSource(",,true,true"))).message).toContain(THREW);
        });
      },
    );

    it.each([
      "(held: unknown) => {}",
      "(held = 0) => {}",
      "({}) => {}",
      "async () => {}",
      "function* () {}",
      "() => { 0; }",
      "() => 0",
      "({ method() {} }).method",
      "(() => {}).bind(null)",
    ])("stops where a registry whose callback is %s holds a target", async (callback) => {
      const result = await checkScript(`
        const registry = new FinalizationRegistry(${callback});
        registry.register({}, "held");
      `);
      expect(result.message).toContain(
        "tla-ts can't tell when the host collects a registered target, which runs the registry's callback",
      );
    });

    it.each(["setTimeout", "queueMicrotask"])(
      "stops where a %s callback unregisters a target, which the host may have collected",
      async (schedule) => {
        const result = await checkModule(`
          const registry = new FinalizationRegistry(() => {});
          const token = {};
          registry.register({}, "held", token);
          ${schedule}(() => {
            if (!registry.unregister(token)) throw new Error("collected");
          });
        `);
        expect(result.message).toContain(
          "tla-ts can't tell whether the host collected a registered target before a later job unregisters it",
        );
      },
    );

    describe("throws the TypeError of a registry's register that holds no target", () => {
      const getSource = (expected: string) => `
        const registry = new FinalizationRegistry(() => {});
        let kind = "none";
        try {
          registry.register(1 as unknown as object, "held");
        } catch (error) {
          kind = (error as Error).constructor.name;
        }
        const result = [kind, registry.unregister({})].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        expect((await checkScript(getSource("TypeError,false"))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkScript(getSource("none,false"))).message).toContain(THREW);
      });
    });

    it("stops where an Atomics.waitAsync's timeout runs a reaction, which Node may exit before", async () => {
      const result = await checkModule(`
        const shared = new Int32Array(new SharedArrayBuffer(4));
        Atomics.waitAsync(shared, 0, 0, 10).value.then((value) => {
          throw new Error(String(value));
        });
      `);
      expect(result.message).toContain(
        "tla-ts can't tell whether the host times out this wait, which it may leave as it exits",
      );
    });

    describe("resolves the waits that notifies wake in one task, as V8 does", () => {
      const getSource = (expected: string) => `
        const shared = new Int32Array(new SharedArrayBuffer(8));
        const log: string[] = [];
        const first = Atomics.waitAsync(shared, 0, 0).value;
        const second = Atomics.waitAsync(shared, 1, 0).value;
        first.then((value) => {
          log.push("first " + value);
          Promise.resolve().then(() => log.push("after first"));
        });
        second.then((value) => log.push("second " + value));
        log.push("woke " + Atomics.notify(shared, 0));
        Promise.resolve().then(() => log.push("job"));
        log.push("woke " + Atomics.notify(shared, 1));
        await Promise.resolve();
        log.push("tick");
        await second;
        await Promise.resolve();
        const result = log.join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        expect(
          (await checkModule(getSource("woke 1,woke 1,job,tick,first ok,second ok,after first")))
            .message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (await checkModule(getSource("woke 1,woke 1,job,tick,first ok,after first,second ok")))
            .message,
        ).toContain(THREW);
      });
    });

    it("stops where a timer and a notify's task both wait, which Node runs in an order its clock decides", async () => {
      const result = await checkModule(`
        const shared = new Int32Array(new SharedArrayBuffer(4));
        Atomics.waitAsync(shared, 0, 0).value.then(() => {});
        setTimeout(() => {}, 0);
        Atomics.notify(shared, 0);
      `);
      expect(result.message).toContain(
        "tla-ts can't tell when Node runs the task that resolves a woken wait among its timers, immediates and messages",
      );
    });

    describe("runs an Atomics.waitAsync that times out at once or finds another value", () => {
      const getSource = (expected: string) => `
        const shared = new Int32Array(new SharedArrayBuffer(4));
        const first = Atomics.waitAsync(shared, 0, 0, 0);
        const second = Atomics.waitAsync(shared, 0, 1, 10);
        const result = [first.async, first.value, second.async, second.value, Atomics.notify(shared, 0)].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        expect(
          (await checkModule(getSource("false,timed-out,false,not-equal,0"))).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkModule(getSource("false,timed-out,false,ok,0"))).message).toContain(
          THREW,
        );
      });
    });
  });

  describe("keeps what Math.random gives as values made from its draw", () => {
    const READ = "tla-ts can't read a value made from Math.random, which the host picks at random";
    const EQUAL =
      "tla-ts can't tell whether a value made from Math.random equals another, as the host picks its value at random";
    const KEY =
      "tla-ts can't tell which property a key made from Math.random names, as the host picks its value at random";
    const KEYS =
      "tla-ts can't list the keys of an object with a key made from Math.random, as the host picks its value at random";

    describe("keys an object's properties with strings made from draws, as React DOM does", () => {
      const getSource = (expected: string) => `
        class FakeNode { childNodes: FakeNode[] = []; get firstChild() { return this.childNodes[0] ?? null; } }
        class FakeElement extends FakeNode { tagName = "DIV"; }
        const randomKey = Math.random().toString(36).slice(2);
        const fiberKey = "__reactFiber$" + randomKey;
        const listeningKey = "_reactListening" + Math.random().toString(36).slice(2);
        const node: any = new FakeElement();
        node[fiberKey] = { tag: 5 };
        const before = node[listeningKey];
        node[listeningKey] = true;
        const result = [
          node[fiberKey].tag, before, node[listeningKey], node.firstChild, node.tagName, fiberKey in node,
          Object.prototype.hasOwnProperty.call(node, listeningKey), delete node[fiberKey], node[fiberKey],
          { [fiberKey]: 1 }[fiberKey], typeof randomKey, randomKey.slice === String.prototype.slice, fiberKey === listeningKey,
          randomKey.toString() === randomKey, randomKey.valueOf() === randomKey,
          String.prototype.slice.apply(randomKey, [1]) === randomKey.slice(1), String.prototype.slice.bind(randomKey)(1) === randomKey.slice(1),
          { [Symbol.iterator]: 1, [fiberKey]: 2 }[fiberKey], 0 in { [randomKey + "-" + randomKey]: 1 },
        ].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        const expected =
          "5,,true,,DIV,true,true,true,,1,string,true,false,true,true,true,true,2,false";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const wrong =
          "5,,true,,DIV,false,true,true,,1,string,true,false,true,true,true,true,2,false";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
        expect((await checkScript(getSource(wrong))).message).toContain(THREW);
      });
    });

    describe("tells strings made from draws apart by the code units they start and end with", () => {
      const getSource = (expected: string) => `
        const key = Math.random().toString(36).slice(2);
        const other = Math.random().toString(36).slice(2);
        const result = [
          "a" + key === "b" + key, "ab" + key === "a", key + "x" === key + "y", "a" + key + "b" === "a" + key + "b",
          ("p" + key) + "q" === "p" + (key + "q"), "a" + key == "b" + key, key == null, "x" + key === "y" + other,
          key.slice(1, 3) === key.slice(1, 3), "a" === "ab" + key, key === undefined, "" + key === key,
          "a" + ("b" + key) === "ab" + key, (() => { const draw = Math.random(); return draw.toString() === draw.toString(10); })(),
        ].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        const expected =
          "false,false,false,true,true,false,false,false,true,false,false,true,true,true";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(expected)))).not.toThrow();
        expect((await checkScript(getSource(expected))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        const wrong =
          "false,false,false,true,true,false,false,true,true,false,false,true,true,true";
        expect(() => runInNewContext(stripTypeScriptTypes(getSource(wrong)))).toThrow();
        expect((await checkScript(getSource(wrong))).message).toContain(THREW);
      });
    });

    describe("converts a draw to a string in a radix, and throws a RangeError for another", () => {
      const getSource = (expected: string) => `
        function box() { return this; }
        let isRangeError = false;
        try { Math.random().toString(37); } catch (error) { isRangeError = error instanceof RangeError; }
        const result = [typeof Math.random().toString(), typeof Math.random().toString(2), typeof box.call(Math.random()).toString(36), isRangeError].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        expect(() => runInNewContext(getSource("string,string,string,true"))).not.toThrow();
        expect(
          (await checkScript(getSource("string,string,string,true"), { isStrict: false })).message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(() => runInNewContext(getSource("string,string,string,false"))).toThrow();
        expect(
          (await checkScript(getSource("string,string,string,false"), { isStrict: false })).message,
        ).toContain(THREW);
      });
    });

    describe("sorts an array-like that a string made from a draw keys", () => {
      const getSource = (expected: string) => `
        const items: any = { length: 3, 0: "c", 2: "a" };
        items["k" + Math.random().toString(36).slice(2)] = 1;
        Array.prototype.sort.call(items);
        const result = [items[0], items[1], 2 in items].join();
        if (result !== "${expected}") throw new Error(result);
      `;

      it("agrees with Node", async () => {
        expect(() => runInNewContext(stripTypeScriptTypes(getSource("a,c,false")))).not.toThrow();
        expect((await checkScript(getSource("a,c,false"))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(() => runInNewContext(stripTypeScriptTypes(getSource("a,c,true")))).toThrow();
        expect((await checkScript(getSource("a,c,true"))).message).toContain(THREW);
      });
    });

    it("stops where a string made from a draw may equal another, as its digits may be none", async () => {
      expect((0).toString(36).slice(2)).toBe("");
      const result = await checkScript(
        'const key = Math.random().toString(36).slice(2); if ("x" + key === "x") throw new Error("none");',
      );
      expect(result.message).toContain(EQUAL);
    });

    it.each([
      ["its length", "key.length > 100", READ],
      ["a code unit of it", 'key[0] === "z"', READ],
      ["its truthiness", "!key", READ],
      ["a template literal of it", '`${key}` === "z"', READ],
      ["a property it would set", "((key as any).z = 1) === 1", READ],
      ["a relational comparison", 'key < "m"', READ],
      ["a loose comparison with a number", "(key as any) == 0", READ],
      ["a built-in that takes it", "new Date(key).getTime() === 1", READ],
      [
        "a built-in that takes it as this",
        'Object.prototype.toLocaleString.call(key) === "z"',
        READ,
      ],
      [
        "a built-in's conversion of an object to it",
        "new Date({ toString: () => key } as any).getTime() === 1",
        READ,
      ],
      [
        "a built-in's read of an object's property",
        'Object.prototype.toString.call({ [Symbol.toStringTag]: key }) === "z"',
        READ,
      ],
      [
        "a value that Object.assign copies",
        "(Object.assign({}, { a: 1, b: key }) as any).a === 2",
        READ,
      ],
      ["what JSON.stringify's replacer gives", 'JSON.stringify(1, () => key) === "z"', READ],
      [
        "a draw that JSON.stringify's replacer gives",
        'JSON.stringify(1, () => Math.random()) === "z"',
        READ,
      ],
      ["a property of it that a string made from a draw keys", "(key as any)[key] === 1", READ],
      [
        "a slice of a string with code units before the draw's",
        '("x" + key).slice(1) === "z"',
        READ,
      ],
      ["a slice past the integers JS.tla holds", 'key.slice(2 ** 40) === "z"', READ],
      ["two slices of a draw's digits", "key.slice(1) === key.slice(1, 3)", EQUAL],
      [
        "a draw's increment",
        "(() => { let draw = Math.random(); draw++; return draw > 5; })()",
        READ,
      ],
      [
        "a function that a string made from a draw names",
        'typeof { ["k" + key]: function () {} } === "z"',
        READ,
      ],
      ["two draws", "Math.random() === Math.random()", EQUAL],
      [
        "a key that the object's own key may equal",
        '({ __reactFiber$z: 1 } as any)["__reactFiber$" + key] === 1',
        EQUAL,
      ],
      [
        "an object's key that a key may equal",
        '(() => { const o: any = {}; o["__reactFiber$" + key] = 1; return o.__reactFiber$z === 1; })()',
        EQUAL,
      ],
      [
        "a key that may be an array index",
        "(() => { const o: any = {}; o[key] = 1; return o[0] === 1; })()",
        KEY,
      ],
      [
        "the keys of an object that it keys",
        '(() => { const o: any = {}; o["k" + key] = 1; return Object.keys(o).length === 2; })()',
        KEYS,
      ],
      ["a String object's property", 'new String("z")["k" + key] === 1', KEY],
      ["a typed array's property", 'new Uint8Array(1)["k" + key] === 1', KEY],
      [
        "a typed array's property that it sets",
        '((new Uint8Array(1) as any)["k" + key] = 1) === 2',
        KEY,
      ],
      ["a typed array's property that it tests", '"k" + key in new Uint8Array(1)', KEY],
      [
        "a typed array's property that it deletes",
        'delete (new Uint8Array(1) as any)["k" + key]',
        KEY,
      ],
      [
        "a typed array's own property",
        'Object.prototype.hasOwnProperty.call(new Uint8Array(1), "k" + key)',
        KEY,
      ],
      [
        "a typed array's field",
        '(() => { class Bytes extends Uint8Array { ["k" + key] = 1; } return new Bytes(1).length === 2; })()',
        KEY,
      ],
    ])("stops at %s", async (_name, condition, message) => {
      const result = await checkScript(
        `const key = Math.random().toString(36).slice(2); if (${condition}) throw new Error("observed");`,
      );
      expect(result.message).toContain(message);
    });

    it.each([
      [
        "a class's default constructor",
        "class Named { static name = key; static stack() { return new Error().stack; } }",
        "Named.stack()",
      ],
      [
        "a class's constructor",
        "class Named { constructor() {} static name = key; static stack() { return new Error().stack; } }",
        "Named.stack()",
      ],
      [
        "an object's class",
        "const tagged = { [Symbol.toStringTag]: key, stack() { return new Error().stack; } };",
        "tagged.stack()",
      ],
      [
        "a function that a key holds",
        'const holder: any = {}; holder["k" + key] = function () { return new Error().stack; };',
        'holder["k" + key]()',
      ],
      [
        "a renamed function without a name of its own that a key holds",
        'const fns = [function () { return new Error().stack; }]; Object.defineProperty(fns[0], "name", { value: "named" }); const holder: any = {}; holder["k" + key] = fns[0];',
        'holder["k" + key]()',
      ],
      [
        "a named function that a key holds",
        'function named() { return new Error().stack; } const holder: any = {}; holder["k" + key] = named;',
        'holder["k" + key]()',
      ],
    ])("stops at the name a stack trace gives %s", async (_name, declarations, call) => {
      const result = await checkScript(
        `const key = Math.random().toString(36).slice(2); ${declarations} if (${call} === "z") throw new Error("observed");`,
      );
      expect(result.message).toContain(READ);
    });

    // A module reads Error.stackTraceLimit as V8 does where an error captures its stack.
    it("stops at a stack trace limit that a draw gives", async () => {
      const result = await checkModule(
        '(Error as any).stackTraceLimit = Math.random(); if (new Error().stack === "z") throw new Error("observed");',
      );
      expect(result.message).toContain(READ);
    });

    it("stops at a method of a draw's Number object, which a sloppy function's this boxes", async () => {
      const result = await checkScript(
        'function box() { return this; } if (box.call(Math.random()).toFixed(2) === "0.50") throw new Error("half");',
        { isStrict: false },
      );
      expect(result.message).toContain(READ);
    });
  });

  describe("runs a function that its script names nowhere else", () => {
    it("runs a script that never calls it", async () => {
      expect(
        (await checkScript("function unused() { return 1; } const used = () => 2; used();"))
          .message,
      ).toBeUndefined();
    });

    it("runs an accessor that an index the runtime computes reaches", async () => {
      const getSource = (expected: string) => `
        const arrayLike = { get "1"() { return "got"; }, length: 2 };
        const result = Array.prototype.join.call(arrayLike);
        if (result !== "${expected}") throw new Error(result);
      `;
      expect((await checkScript(getSource(",got"))).message).toBeUndefined();
      expect((await checkScript(getSource(",got!"))).message).toContain(THREW);
    });

    it("runs a function of an object that a call takes, which reads it by a name it makes", async () => {
      const getSource = (expected: string) => `
        const call = (handlers: Record<string, () => string>, name: string) => handlers["on" + name]();
        const result = call({ onSubmit: () => "sent" }, "Submit");
        if (result !== "${expected}") throw new Error(result);
      `;
      expect((await checkScript(getSource("sent"))).message).toBeUndefined();
      expect((await checkScript(getSource("sent!"))).message).toContain(THREW);
    });

    it("runs a method that the script reaches by the start of its name", async () => {
      const getSource = (expected: string) => `
        const checks = {
          run(name: string) { return (this as any)["test_" + name]() + (this as any)[\`is\${name}\`](); },
          test_Size() { return "sized"; },
          isSize() { return "!"; },
        };
        const result = checks.run("Size");
        if (result !== "${expected}") throw new Error(result);
      `;
      expect((await checkScript(getSource("sized!"))).message).toBeUndefined();
      expect((await checkScript(getSource("sized"))).message).toContain(THREW);
    });

    it("runs a function that the script reaches by a name it makes", async () => {
      const getSource = (expected: number) =>
        `function unused() { return 1; } const result = (globalThis as any)["un" + "used"](); if (result !== ${expected}) throw new Error(String(result));`;
      expect((await checkScript(getSource(1))).message).toBeUndefined();
      expect((await checkScript(getSource(2))).message).toContain(THREW);
    });
  });

  describe("runs a file of JSX as the ES module that TypeScript emits for it", () => {
    const getSource = (expected: string) => `/** @jsxRuntime classic */
/** @jsx h */
/** @jsxFrag Fragment */
const Fragment = "frag";
const h = (type: unknown, props: Record<string, unknown> | null, ...children: unknown[]) =>
  \`\${String(type)}(\${props === null ? "" : Object.keys(props).join("+")}:\${children.join(",")})\`;
const label = "t";
const view = (
  <div id="a" title={label}>
    {1}
    {" "}
    <span>x</span>
    <>y</>
  </div>
);
if (view !== "${expected}") throw new Error(view);
`;

    it("agrees with Node", async () => {
      expect(
        (await checkModule(getSource("div(id+title:1, ,span(:x),frag(:y))"), "spec.tsx")).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkModule(getSource("div(id+title:1,span(:x),frag(:y))"), "spec.tsx")).message,
      ).toContain(THREW);
    });
  });

  describe("runs a file of JavaScript's JSX as the ES module that TypeScript emits for it", () => {
    const getSource = (expected: string) => `/** @jsxRuntime classic */
/** @jsx h */
const h = (type, props, ...children) => \`\${type}(\${props === null ? "" : Object.keys(props).join("+")}:\${children.join(",")})\`;
const view = <p id="a">{1}<b>x</b></p>;
if (view !== "${expected}") throw new Error(view);
`;

    it("agrees with Node", async () => {
      expect((await checkModule(getSource("p(id:1,b(:x))"), "spec.jsx")).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkModule(getSource("p(id:b(:x))"), "spec.jsx")).message).toContain(THREW);
    });
  });

  describe("runs an array literal of thousands of elements", () => {
    const elements = Array.from({ length: 5000 }, (_value, index) =>
      index === 2500 ? '...["x", "y"]' : index === 100 ? "" : String(index % 10),
    ).join(", ");
    const getSource = (expected: string) => `
      const list = [${elements}];
      const result = [list.length, list[99], 100 in list, list[2500], list[2501], list[2502], list[4999]].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("5001,9,false,x,y,1,8"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("5001,9,false,x,y,2,8"))).message).toContain(THREW);
    });
  });

  describe("joins an array of thousands of elements", () => {
    const getSource = (expected: string) => `
      const list = [${Array.from({ length: 5000 }, (_value, index) => index % 7).join(", ")}];
      const result = [list.join("-").length, list.join().slice(-9)].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("9999,4,5,6,0,1"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("9999,4,5,6,0,2"))).message).toContain(THREW);
    });
  });

  describe("defines a class of thousands of elements", () => {
    const body = Array.from(
      { length: 1000 },
      (_value, index) =>
        `f${index} = ${index}; #p${index} = ${index * 2}; m${index}() { return this.#p${index}; } static s${index}() { return ${index * 3}; }`,
    ).join("\n");
    const getSource = (expected: string) => `
      class C {
        ${body}
        static ready = 0;
        static { C.ready = 7; }
        get g() { return this.#p999 + this.f999; }
      }
      const c = new C() as unknown as Record<string, () => number>;
      const methods = C as unknown as Record<string, () => number>;
      const result = [C.ready, c.f0, c.f999, c.m500(), methods.s999(), c.g, Object.keys(c).length, Object.getOwnPropertyNames(C.prototype).length].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("7,0,999,1000,2997,2997,1000,1002"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("7,0,999,1000,2997,2997,1000,1001"))).message).toContain(
        THREW,
      );
    });
  });

  describe("serializes thousands of keys, elements, and replacer names to JSON", () => {
    const getSource = (expected: string) => `
      const replacer: number[] = [];
      for (let index = 0; index < 4096; index++) replacer.push(index);
      const list: (number | undefined)[] = [];
      for (let index = 0; index < 3000; index++) list.push(index % 3 === 0 ? undefined : index);
      const wide: Record<string, number> = {};
      for (let index = 0; index < 3000; index++) wide["k" + index] = index;
      const result = [
        JSON.stringify({ foopy: "FAIL", "4093": 17 }, replacer),
        JSON.stringify(list).length,
        JSON.stringify(list, null, 1).length,
        JSON.stringify(wide).length,
        JSON.stringify(wide).slice(-12),
        JSON.stringify(list).slice(0, 12),
      ].join();
      if (result !== '${expected}') throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource('{"4093":17},14263,20264,36781,k2999":2999},[null,1,2,nu')))
          .message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource('{"4093":17},14263,20264,36782,k2999":2999},[null,1,2,nu')))
          .message,
      ).toContain(THREW);
    });
  });

  describe("fills an array of thousands of elements", () => {
    const getSource = (expected: string) => `
      const list = new Array<number>(5000).fill(3);
      list.fill(1, 2, 4900);
      const result = [list.length, list[1], list[2], list[4899], list[4900], list.join("").length, list.join("").slice(-4)].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource("5000,3,1,1,3,5000,3333"))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource("5000,3,1,1,1,5000,3333"))).message).toContain(THREW);
    });
  });

  describe("visits the present elements of an array of thousands", () => {
    const getSource = (expected: string) => `
      const list = new Array<number>(5000).fill(2);
      delete list[10];
      delete list[4000];
      const result = [
        list.reduce((total, item) => total + item, 0),
        list.reduceRight((total, item) => total + item),
        list.indexOf(2, 11),
        list.lastIndexOf(2, 4000),
        list.map((item) => item * 2).filter((item) => item === 4).length,
        ([] as number[]).concat(list, list).length,
        list.some((_, index) => index === 4999),
        list.every((item) => item === 2),
      ].join();
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (await checkScript(getSource("9996,9996,11,3999,4998,10000,true,true"))).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (await checkScript(getSource("9996,9996,11,4000,4998,10000,true,true"))).message,
      ).toContain(THREW);
    });
  });

  describe("gives a static method's source text from the token after static", () => {
    const getSource = (expected: string) => `
      class A {
        static m() { return 1; }
        static async n() {}
        static /* c */ get g() { return 1; }
        static *gen() {}
        m2() {}
        static async *ag() {}
        static #p() {}
        static pm() { return A.#p; }
      }
      const getter = Object.getOwnPropertyDescriptor(A, "g")?.get;
      const result = [A.m, A.n, getter, A.gen, A.prototype.m2, A.ag, A.pm()].map(String).join("|");
      if (result !== "${expected}") throw new Error(result);
    `;

    it("agrees with Node", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "m() { return 1; }|async n() {}|get g() { return 1; }|*gen() {}|m2() {}|async *ag() {}|#p() {}",
            ),
          )
        ).message,
      ).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect(
        (
          await checkScript(
            getSource(
              "static m() { return 1; }|async n() {}|get g() { return 1; }|*gen() {}|m2() {}|async *ag() {}|#p() {}",
            ),
          )
        ).message,
      ).toContain(THREW);
    });
  });

  describe("runs a script of thousands of statements and global vars", () => {
    const getSource = (expected: number) => `
      let count = 0;
      ${Array.from({ length: 3000 }, (_value, index) => `var global${index};\ncount += ${index % 3};`).join("\n")}
      if (count !== ${expected} || global2999 !== undefined) throw new Error(String(count));
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(3000), { isStrict: false })).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource(2999), { isStrict: false })).message).toContain(THREW);
    });
  });

  describe("compiles a program whose strings run to a million characters", () => {
    const getSource = (escapes: number, wides: number, expected: number) => `
      const escaped = "${'ab\\n\\"'.repeat(escapes)}";
      const wide = "${"é".repeat(wides)}";
      if (escaped.length + wide.length !== ${expected}) throw new Error(String(escaped.length));
    `;

    it("agrees with Node", async () => {
      expect((await checkScript(getSource(300_000, 20_000, 1_220_000))).message).toBeUndefined();
    });

    it("rejects another result", async () => {
      expect((await checkScript(getSource(300_000, 20_000, 1_220_001))).message).toContain(THREW);
    });

    it("compiles it on the stack that test262's runner gives Node", async () => {
      expect(
        await compileOnTest262Stack(`"use strict";\n${getSource(300_000, 200_000, 1_400_000)}`),
      ).toBe("compiled");
    });
  });

  describe("checks the names and levels of a program's code", () => {
    it("rejects a definition that names an unknown operator", async () => {
      expect(
        (await checkScript("const x = 1;", { isStrict: true }, "Broken(s) == NoSuchOperator(s)"))
          .message,
      ).toContain("Unknown operator: `NoSuchOperator'");
    });

    it("rejects a definition whose argument exceeds an operator's level", async () => {
      expect(
        (await checkScript("const x = 1;", { isStrict: true }, "Broken(s) == {[](s = 1)}")).message,
      ).toContain("Level error in applying operator $Set");
    });

    it("accepts a definition of constant level", async () => {
      expect(
        (await checkScript("const x = 1;", { isStrict: true }, "Fine(s) == {s = 1}")).message,
      ).toBeUndefined();
    });
  });

  // Node throws a SyntaxError as it parses a program with an early error, and runs nothing of it.
  describe("rejects the early errors of the program's own file, as Node does", () => {
    const getSource = (statement: string) =>
      `"use strict";\nconst box = { total: 1 };\nlet total = 1;\n${statement};\nif (total !== 1) throw new Error("total");\n`;

    describe("an assignment to eval in strict mode", () => {
      it("agrees with Node", async () => {
        expect(() => new Script(getSource("eval = 2"))).toThrow(SyntaxError);
        expect((await checkScript(getSource("eval = 2"), { isStrict: false })).message).toContain(
          "SyntaxError: Unexpected eval or arguments in strict mode",
        );
      });

      it("rejects another result", async () => {
        expect(() => runInNewContext(getSource("total = 2"))).toThrow("total");
        expect((await checkScript(getSource("total = 2"), { isStrict: false })).message).toContain(
          THREW,
        );
      });
    });

    describe("a delete of a name in strict mode", () => {
      it("agrees with Node", async () => {
        expect(() => new Script(getSource("delete total"))).toThrow(SyntaxError);
        expect(
          (await checkScript(getSource("delete total"), { isStrict: false })).message,
        ).toContain("SyntaxError: Delete of an unqualified identifier in strict mode.");
      });

      it("rejects another result", async () => {
        expect(() => runInNewContext(getSource("delete box.total"))).not.toThrow();
        expect(
          (await checkScript(getSource("delete box.total"), { isStrict: false })).message,
        ).toBeUndefined();
      });
    });

    describe.each([
      [
        "an export",
        "export const step = 1",
        "const step = 1",
        "SyntaxError: Unexpected token 'export'",
      ],
      [
        "an import",
        'import "./step.js"',
        'const step = "./step.js"',
        "SyntaxError: Cannot use import statement outside a module",
      ],
      [
        "an import.meta",
        "const url = import.meta.url",
        'const url = "./step.js"',
        "SyntaxError: Cannot use 'import.meta' outside a module",
      ],
    ])("%s in a script", (_name, statement, accepted, message) => {
      it("agrees with Node", async () => {
        expect(() => new Script(getSource(statement))).toThrow(
          message.slice("SyntaxError: ".length),
        );
        expect(
          (await checkScript(getSource(statement), { isStrict: false }, "", "spec.js")).message,
        ).toContain(message);
      });

      it("rejects another result", async () => {
        expect(() => runInNewContext(getSource(accepted))).not.toThrow();
        expect(
          (await checkScript(getSource(accepted), { isStrict: false }, "", "spec.js")).message,
        ).toBeUndefined();
      });
    });

    const isNodeParsed = (source: string, options: { isModule: boolean }) => {
      try {
        const stripped = stripTypeScriptTypes(source);
        if (options.isModule) {
          return (
            spawnSync(process.execPath, ["--input-type=module", "--check"], { input: stripped })
              .status === 0
          );
        }
        new Script(stripped);
        return true;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return false;
      }
    };

    const REJECTED: [string, string, boolean][] = [
      ["a malformed regular expression", "const pattern = /[$$]/v;", false],
      [
        "a var that redeclares a function in its block",
        "{\n  function step() {}\n  var step = 1;\n}",
        false,
      ],
      [
        "a function that redeclares a catch parameter",
        "try {} catch (error) {\n  function error() {}\n}",
        false,
      ],
      [
        "two functions with one name in a block in strict mode",
        '"use strict";\n{\n  function step() {}\n  function step() {}\n}',
        false,
      ],
      [
        "a generator and a function with one name in a block",
        "{\n  function* step() {}\n  function step() {}\n}",
        false,
      ],
      [
        "a function as an if's branch in strict mode",
        '"use strict";\nif (true) function step() {}',
        false,
      ],
      [
        "a labelled function as the body of a loop",
        "while (false) label: function step() {}",
        false,
      ],
      ["an arrow that names a parameter twice", "const step = (a: number, a: number) => a;", false],
      [
        "a function that names a parameter twice in strict mode",
        '"use strict";\nfunction step(a: number, a: number) {\n  return a;\n}',
        false,
      ],
      ["a class as the body of an if", "if (true) class Step {}", false],
      ["a function as the body of a loop", "while (false) function step() {}", false],
      [
        "a private name in a pattern",
        "class Box {\n  #size = 1;\n  read() {\n    const { #size: size } = this;\n  }\n}",
        false,
      ],
      ["an escape in new.target", "function make() {\n  return new.t\\u0061rget;\n}", false],
      [
        "assigning arguments in strict mode",
        '"use strict";\nfunction make() {\n  [arguments] = [[]];\n}',
        false,
      ],
      [
        "an export name with a lone surrogate",
        'function step() {}\nexport { step as "\\uD83D" };',
        true,
      ],
      ["an import call that -= assigns", "import('') -= 1;", false],
      ["an import call that **= assigns", "(import('')) **= 1;", false],
      ["an import call that ++ increments", "import('')++;", false],
      ["an import call that -- decrements", "--import('');", false],
      ["a named back reference to a missing group", "var pattern = /(?<a>.)\\k<b>/u;", false],
      [
        "await in an arrow's parameters",
        "export {};\nasync () => { (a = await/r/g) => {}; };",
        true,
      ],
      ["await as a rest parameter", "export {};\nasync (a = (...await) => {}) => {};", true],
      ["an undeclared private name", "export {};\nclass C { x = this.#foo; }", true],
      ["arguments in a field", "export {};\nvar C = class { x = () => arguments; };", true],
      ["arguments in a static block", "export {};\nclass C { static { arguments; } }", true],
      ["super's private name", "export {};\nclass C { #x() {} m() { super.#x(); } }", true],
      [
        "a private name in a class's heritage",
        "export {};\nvar C = class extends class { x = this.#foo; } { #foo; };",
        true,
      ],
      ["a module's repeated function", "export {};\nfunction x() {}\nfunction x() {}", true],
      ["an import of eval", 'export {};\nimport eval from "./missing.js";', true],
      [
        "an import of arguments",
        'export {};\nimport { x as arguments } from "./missing.js";',
        true,
      ],
      [
        "an import's repeated attribute",
        'export {};\nimport x from "./missing.json" with { type: "json", type: "json" };',
        true,
      ],
      [
        "a labelled function as a with statement's body",
        "with ({}) label: function step() {}",
        false,
      ],
      ["a let as a with statement's body", "with ({}) let x = 1;", false],
      ["a let pattern as a with statement's body", "with ({}) let\n[x] = [1];", false],
      ["a with statement in strict mode", '"use strict";\nwith ({}) {}', false],
    ];

    describe.each(REJECTED)("rejects %s, as V8's parse does", (_value, source, isModule) => {
      it("agrees with Node", async () => {
        expect(isNodeParsed(source, { isModule })).toBe(false);
        const result = isModule
          ? await checkModule(source)
          : await checkScript(source, { isStrict: false });
        expect(result.message).toMatch(/SyntaxError(?: \[ERR_INVALID_TYPESCRIPT_SYNTAX\])?: /);
      });
    });

    // V8 places this SyntaxError on line 0, outside the file.
    describe("rejects a rest element's initializer in a for-await-of, as V8's parse does", () => {
      const getInnerSource = (pattern: string) =>
        `async function walk() {\n  for await (const [...${pattern}] of []) {}\n}\nwalk();\n`;

      it("agrees with Node", async () => {
        expect(isNodeParsed(getInnerSource("[x] = []"), { isModule: false })).toBe(false);
        expect(
          (await checkScript(getInnerSource("[x] = []"), { isStrict: false })).message,
        ).toContain(
          "SyntaxError: Invalid left-hand side in for-await-of loop: Must have a single binding.",
        );
      });

      it("runs the rest element without one", async () => {
        expect(isNodeParsed(getInnerSource("[x]"), { isModule: false })).toBe(true);
        expect(
          (await checkScript(getInnerSource("[x]"), { isStrict: false })).message,
        ).toBeUndefined();
      });
    });

    describe("runs a module that V8's parse accepts", () => {
      const getInnerSource = (expected: number) =>
        `export {};\nvar box = { await: 1 };\nbox.await = box.await + 1;\nif (box.await !== ${expected}) throw new Error("seen " + box.await);\n`;

      it("agrees with Node", async () => {
        expect(isNodeParsed(getInnerSource(2), { isModule: true })).toBe(true);
        expect((await checkModule(getInnerSource(2))).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect((await checkModule(getInnerSource(3))).message).toContain(THREW);
      });
    });

    describe("runs a script that V8's parse accepts", () => {
      const getInnerSource = (expected: number) =>
        `function make() {\n  function step() { return 1; }\n  var step = 2;\n  return step;\n}\nif (make() !== ${expected}) throw new Error("make");\n`;

      it("agrees with Node", async () => {
        expect(isNodeParsed(getInnerSource(2), { isModule: false })).toBe(true);
        expect(() => runInNewContext(getInnerSource(2))).not.toThrow();
        expect((await checkScript(getInnerSource(2), { isStrict: false })).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(() => runInNewContext(getInnerSource(1))).toThrow("make");
        expect((await checkScript(getInnerSource(1), { isStrict: false })).message).toContain(
          THREW,
        );
      });
    });

    describe("reads a let that a line break follows in a with statement as a name", () => {
      const getInnerSource = (expected: string) =>
        `var seen = [];\nvar scope = { get let() { seen.push("read"); return 1; } };\nwith (scope) let // ASI\n{}\nwith (scope) let\nx = 2;\nif (seen.join() + x !== "${expected}") throw new Error(seen.join() + x);\n`;

      it("agrees with Node", async () => {
        expect(() => runInNewContext(getInnerSource("read,read2"))).not.toThrow();
        expect(
          (await checkScript(getInnerSource("read,read2"), { isStrict: false }, "", "spec.js"))
            .message,
        ).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(
          (await checkScript(getInnerSource("2"), { isStrict: false }, "", "spec.js")).message,
        ).toContain(THREW);
      });
    });

    describe("a redeclaration that Annex B allows", () => {
      const getCaught = (expected: number) =>
        `try { throw 1; } catch (caught) { var caught = 2; if (caught !== ${expected}) throw new Error("caught"); }\n`;

      it("agrees with Node", async () => {
        expect(() => runInNewContext(getCaught(2))).not.toThrow();
        expect((await checkScript(getCaught(2), { isStrict: false })).message).toBeUndefined();
      });

      it("rejects another result", async () => {
        expect(() => runInNewContext(getCaught(1))).toThrow("caught");
        expect((await checkScript(getCaught(1), { isStrict: false })).message).toContain(THREW);
      });
    });

    describe.each([
      ["f() = 1", "Invalid left-hand side in assignment"],
      ["(f()) += 1", "Invalid left-hand side in assignment"],
      ["++f()", "Invalid left-hand side expression in prefix operation"],
      ["f()--", "Invalid left-hand side expression in postfix operation"],
      ["for (f() in { a: 1 });", "Invalid left-hand side in for-loop"],
      ["for (f() of [1]);", "Invalid left-hand side in for-loop"],
      ["f() /* a */ // b\u2028= 1", "Invalid left-hand side in assignment"],
    ])("an assignment to a call in %s, which V8 throws at run time", (target, message) => {
      const getInnerSource = (directive: string) =>
        `${directive}var seen = [];\nfunction f() { seen.push("called"); return {}; }\ntry { ${target}; } catch (error) { seen.push(error.name); }\nif (seen.join() !== "called,ReferenceError") throw new Error(seen.join());\n`;

      it("rejects strict code, as the spec does", async () => {
        expect(() => runInNewContext(getInnerSource('"use strict";\n'))).not.toThrow();
        expect(
          (await checkScript(getInnerSource('"use strict";\n'), { isStrict: false })).message,
        ).toContain(`SyntaxError: ${message}`);
        expect(
          (
            await checkScript(`eval(${JSON.stringify(getInnerSource('"use strict";\n'))});`, {
              isStrict: false,
            })
          ).message,
        ).toContain(THREW);
      });

      it("runs sloppy code, as V8 does", async () => {
        expect(() => runInNewContext(getInnerSource(""))).not.toThrow();
        expect(
          (await checkScript(getInnerSource(""), { isStrict: false })).message,
        ).toBeUndefined();
        expect(
          (await checkScript(`eval(${JSON.stringify(getInnerSource(""))});`, { isStrict: false }))
            .message,
        ).toBeUndefined();
      });
    });

    it("runs a strict script whose comment ends in a parenthesis above a line of slashes", async () => {
      const source = `"use strict";\n// ToInteger(undefined)\n${"/".repeat(78)}\nvar x;\n`;
      expect((await checkScript(source, { isStrict: false })).message).toBeUndefined();
    });

    it("runs a sloppy script whose comment ends in with above a line of slashes", async () => {
      const source = `// A counter that starts with\n${"/".repeat(78)}\nvar x;\n`;
      expect((await checkScript(source, { isStrict: false })).message).toBeUndefined();
    });

    it("runs a module whose comment ends in with above a line of slashes", async () => {
      const source = `// A counter that starts with\n${"/".repeat(78)}\nexport const x = 1;\n`;
      expect((await checkModule(source)).message).toBeUndefined();
    });
  });

  it("starts JS.tla's realm within a 1 MB stack", async () => {
    const shallow = new Worker(
      `const { register } = require("node:module");
      const { parentPort, workerData } = require("node:worker_threads");
      // HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
      register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
        next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
      import(workerData.source + "/typescript/spec/prepare.ts").then((prepare) => {
        try {
          prepare.prepareRuntime(workerData.directory);
          parentPort.postMessage({ name: undefined, message: undefined });
        } catch (error) {
          parentPort.postMessage({ name: error.name, message: error.message });
        }
      });`,
      {
        eval: true,
        workerData: {
          source: pathToFileURL(join(import.meta.dirname, "../../src")).href,
          directory: join(import.meta.dirname, "../../ecmascript"),
        },
        resourceLimits: { stackSizeMb: 1 },
      },
    );
    const thrown = await new Promise<{ name?: string; message?: string }>((resolve) =>
      shallow.once("message", resolve),
    );
    await shallow.terminate();
    expect(thrown).toEqual({ name: undefined, message: undefined });
  });

  it("compiles an object literal of 6,000 computed names on the stack that test262's runner gives Node", async () => {
    const names = Array.from({ length: 6000 }, (_value, index) => `["name" + ${index}]: ${index}`);
    expect(
      await compileOnTest262Stack(`"use strict";\nconst made = { ${names.join(", ")} };\n`),
    ).toBe("compiled");
  });
});

describe.concurrent("gives test262's host a $262 whose createRealm makes a new context's realm", () => {
  const DESCRIBE = `(global) => Reflect.ownKeys(global).map((key) => {
    const d = Reflect.getOwnPropertyDescriptor(global, key);
    return String(key) + ":" + ("value" in d ? typeof d.value : "accessor") + ":" + (d.writable ? "w" : "") + (d.enumerable ? "e" : "") + (d.configurable ? "c" : "");
  }).join(" ")`;
  const STOPPING = ["console", "WebAssembly"];
  const nodeKeys: string = runInContext(
    `(${DESCRIBE})(globalThis)`,
    createContext(constants.DONT_CONTEXTIFY),
  );
  const getSource = (expected: string) => `
    const keys = (${DESCRIBE})(Reflect.get(globalThis, "$262").createRealm());
    if (keys !== ${JSON.stringify(expected)}) throw new Error(keys);
  `;

  it("has a new context's own keys, as Node's vm gives them", async () => {
    expect(STOPPING.map((name) => nodeKeys.includes(` ${name}:object:wc`))).toEqual([true, true]);
    expect(
      (
        await checkScript(
          getSource(nodeKeys),
          { isStrict: true, isTest262Host: true },
          "",
          "spec.ts",
        )
      ).message,
    ).toBeUndefined();
  });

  it("rejects other keys", async () => {
    const wrong = nodeKeys.replace(" console:object:wc", "");
    expect(
      (await checkScript(getSource(wrong), { isStrict: true, isTest262Host: true }, "", "spec.ts"))
        .message,
    ).toContain(THREW);
  });

  it("stops where a program uses a global that JS.tla lacks", async () => {
    for (const name of STOPPING) {
      const source = `Reflect.get(globalThis, "$262").createRealm().${name}.x;`;
      expect(
        (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
      ).toContain(`tla-ts can't run the host's ${name}`);
    }
  });

  it("stops where a test reads the clock of test262's agent", async () => {
    const source = `$262.agent.start("");\n$262.agent.monotonicNow();`;
    expect(
      (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
    ).toContain("tla-ts can't read the host's clock");
  });

  const getRealmSource = (expected: string) => `
    const other = Reflect.get(globalThis, "$262").createRealm();
    const result = [other === globalThis, other.Array === Array, Object.getPrototypeOf(other.Array.prototype) === other.Object.prototype, other.Array.isArray(new Array()), new other.Array() instanceof Array].join();
    if (result !== "${expected}") throw new Error(result);
  `;

  it("makes a realm of its own intrinsics, as Node's vm does", async () => {
    const node = runInContext(
      `const other = newGlobal(); [other === globalThis, other.Array === Array, Object.getPrototypeOf(other.Array.prototype) === other.Object.prototype, other.Array.isArray(new Array()), new other.Array() instanceof Array].join()`,
      Object.assign(createContext(constants.DONT_CONTEXTIFY), {
        newGlobal: () => runInContext("globalThis", createContext(constants.DONT_CONTEXTIFY)),
      }),
    );
    expect(node).toBe("false,false,true,true,false");
    expect(
      (
        await checkScript(
          getRealmSource(node),
          { isStrict: true, isTest262Host: true },
          "",
          "spec.ts",
        )
      ).message,
    ).toBeUndefined();
  });

  it("rejects a realm that shares the first realm's intrinsics", async () => {
    expect(
      (
        await checkScript(
          getRealmSource("false,false,true,true,true"),
          { isStrict: true, isTest262Host: true },
          "",
          "spec.ts",
        )
      ).message,
    ).toContain(THREW);
  });
});

describe.concurrent("suspends test262's agent where it calls $262.agent's methods", () => {
  const PROGRAM = `
    const agent = $262.agent;
    const log = [];
    function poll(n) { let last = 1; for (let i = 0; i < n; i++) last = agent.getReport(); return last; }
    log.push(poll(2));
    function withDefault(x = agent.getReport()) { return x; }
    log.push(withDefault());
    const object = { method() { return agent.getReport(); } };
    log.push(object.method());
    function thrower() { agent.sleep(1); throw new Error("thrown"); }
    try { thrower(); } catch (error) { log.push(error.message); } finally { log.push("finally"); }
    function outer() { let x = 1; function inner() { agent.sleep(1); return x; } x = 2; return inner(); }
    log.push(outer());
    function add(a, b) { return a + b; }
    log.push(add(agent.getReport() === null ? 1 : 2, add(3, (agent.sleep(1), 4))));
    function depth(n) { if (n === 0) { agent.sleep(1); return 0; } return 1 + depth(n - 1); }
    log.push(depth(3));
    const bound = add.bind(null, 10);
    function viaBound() { agent.sleep(1); return bound(5); }
    log.push(viaBound());
    class Counter { count = 7; read() { agent.sleep(1); return this.count; } }
    log.push(new Counter().read());
    for (let i = 0; i < 2; i++) { const j = i; log.push((() => { agent.sleep(1); return j; })()); }
    function locals(a) { let b = a + 1; agent.sleep(1); b += a; return a * 10 + b; }
    log.push(locals(1));
    const fromOther = new ($262.createRealm().Function)("agent", "agent.sleep(1); return [] instanceof Array;");
    log.push(fromOther(agent), [] instanceof Array);
  `;
  const getSource = (expected: string) =>
    `${PROGRAM}\nif (log.join() !== ${JSON.stringify(expected)}) throw new Error(log.join());`;
  const getNewGlobal = () => runInContext("globalThis", createContext(constants.DONT_CONTEXTIFY));
  const node: string = runInContext(
    `${PROGRAM}\nlog.join()`,
    Object.assign(createContext(constants.DONT_CONTEXTIFY), {
      $262: { agent: { getReport: () => null, sleep: () => {} }, createRealm: getNewGlobal },
    }),
  );

  it("agrees with Node", async () => {
    expect(node).toBe(",,,thrown,finally,2,8,3,15,7,0,1,13,true,true");
    expect(
      (await checkScript(getSource(node), { isStrict: true, isTest262Host: true }, "", "spec.ts"))
        .message,
    ).toBeUndefined();
  });

  it("rejects another result", async () => {
    const wrong = node.replace("13,true,true", "13,true,false");
    expect(
      (await checkScript(getSource(wrong), { isStrict: true, isTest262Host: true }, "", "spec.ts"))
        .message,
    ).toContain(THREW);
  });

  it("stops where it suspends in a call that the host or a generator makes", async () => {
    const calls = [
      "({ get value() { return agent.getReport(); } }).value;",
      "[1].forEach(() => agent.sleep(1));",
      "(function* () { agent.sleep(1); })().next();",
      "(async () => { agent.sleep(1); })();",
      "new (function () { agent.sleep(1); })();",
    ];
    for (const call of calls) {
      const source = `const agent = $262.agent;\n${call}`;
      expect(
        (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
      ).toContain("tla-ts can't suspend test262's agent other than in calls of its own functions");
    }
  });

  it("suspends in the target and the apply trap of a proxy, and stops in a construct trap", async () => {
    const source = `const agent = $262.agent;
      const plain = new Proxy((a, b) => { agent.sleep(1); return a + b; }, {});
      const trapped = new Proxy(plain, { apply(target, _receiver, args) { agent.sleep(1); return target(...args) * 10; } });
      if (plain(1, 2) + trapped(3, 4) !== 73) throw new Error("another sum");`;
    expect(
      (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
    ).toBeUndefined();
    const construct = `const agent = $262.agent;
      new (new Proxy(class {}, { construct() { agent.sleep(1); return {}; } }))();`;
    expect(
      (await checkScript(construct, { isStrict: true, isTest262Host: true }, "", "spec.ts"))
        .message,
    ).toContain("tla-ts can't suspend test262's agent in a construct trap");
  });

  it.each([
    ["a bound method", "agent.getReport.bind(agent)", null],
    ["a proxy", "new Proxy(agent.getReport, {})", null],
    ["a proxy of a proxy", "new Proxy(new Proxy(agent.getReport, {}), {})", null],
    ["a bound proxy", "new Proxy(agent.getReport, {}).bind(agent)", null],
    ["an apply trap", "new Proxy(() => 1, { apply: agent.getReport })", null],
    [
      "a function that is the apply trap of a method",
      "new Proxy(agent.getReport, { apply() { const before = 2; agent.sleep(1); return before; } })",
      2,
    ],
  ])("returns the value of %s", async (_name, wrapped, value) => {
    const source = `const agent = $262.agent;
      const call = ${wrapped};
      function getPair(a) { const report = call(); return [a, report]; }
      const [first, report] = getPair(3);
      if (first !== 3 || report !== ${value}) throw new Error(String(report));`;
    expect(
      (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
    ).toBeUndefined();
  });

  it("stops where it suspends in eval code", async () => {
    const source = `const agent = $262.agent;\neval("agent.sleep(1)");`;
    expect(
      (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
    ).toContain("tla-ts can't suspend test262's agent in eval code");
  });

  it("reports a main agent that waits forever for a report", async () => {
    const source = `const agent = $262.agent;
      while (agent.getReport() === null) agent.sleep(1);`;
    expect(
      (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).status,
    ).toBe("liveness-violation");
  });
});

describe.concurrent("runs test262's agents in every order their synchronization allows", () => {
  const AGENT = `$262.agent.start(\`
    $262.agent.receiveBroadcast(function (sab) {
      const a = new Int32Array(sab);
      $262.agent.report(Atomics.wait(a, 1, 0, 10) + "," + Atomics.wait(a, 0, 0));
    });
  \`);
  const a = new Int32Array(new SharedArrayBuffer(8));
  $262.agent.broadcast(a.buffer);
  function wake() { let count; while ((count = Atomics.notify(a, 0)) === 0) {} return count; }
  const woken = wake();
  function getReport() { let report; while ((report = $262.agent.getReport()) === null) {} return report; }
  const reports = getReport() + "," + woken;`;
  const RACE = `$262.agent.start(\`
    $262.agent.receiveBroadcast(function (sab) {
      Atomics.store(new Int32Array(sab), 0, 1);
      $262.agent.leaving();
    });
  \`);
  const a = new Int32Array(new SharedArrayBuffer(4));
  $262.agent.broadcast(a.buffer);
  if (Atomics.load(a, 0) !== 1) throw new Error("the main agent loads first");`;
  const getSource = (expected: string) =>
    `${AGENT}\nif (reports !== ${JSON.stringify(expected)}) throw new Error(reports);`;

  it("reads the bytes another agent copied after growing the shared buffer", async () => {
    const source = `$262.agent.start(\`
    $262.agent.receiveBroadcast(function (buffer) {
      const bytes = new Uint8Array(buffer);
      const copy = bytes.slice(0, 2);
      buffer.grow(6);
      bytes.set(copy, 4);
      bytes.copyWithin(0, 2, 4);
      $262.agent.report(bytes[0] + "," + copy[0]);
    });
  \`);
  const buffer = new SharedArrayBuffer(4, { maxByteLength: 6 });
  const bytes = new Uint8Array(buffer);
  bytes.set([1, 2, 3, 4]);
  $262.agent.broadcast(buffer);
  let report;
  while ((report = $262.agent.getReport()) === null) {}
  if (report !== "3,1" || buffer.byteLength !== 6 || bytes[0] !== 3 || bytes[1] !== 4 ||
      bytes[4] !== 1 || bytes[5] !== 2) throw new Error("shared copy");`;
    const result = await checkScript(
      source,
      { isStrict: true, isTest262Host: true },
      "",
      "spec.ts",
    );
    expect(result.message).toBeUndefined();
    expect(result.status).toBe("success");
  });

  it("agrees with Node where an agent times out, waits and is woken", async () => {
    const result = await checkScript(
      getSource("timed-out,ok,1"),
      { isStrict: true, isTest262Host: true },
      "",
      "spec.ts",
    );
    expect(result.message).toBeUndefined();
  });

  it("rejects another result", async () => {
    const result = await checkScript(
      getSource("timed-out,ok,2"),
      { isStrict: true, isTest262Host: true },
      "",
      "spec.ts",
    );
    expect(result.message).toContain(THREW);
  });

  it("stops where a test starts a second agent", async () => {
    const source = `$262.agent.start("");\n$262.agent.start("");`;
    expect(
      (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
    ).toContain("tla-ts can't yet explore the orders of more than one of test262's agents");
  });

  it("stops where an agent throws", async () => {
    const source = `$262.agent.start("throw 1;");\n$262.agent.getReport();`;
    expect(
      (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
    ).toContain(
      "tla-ts can't tell what the host does with an exception that one of test262's agents throws",
    );
  });

  it("stops where an agent queues a job", async () => {
    const source = `$262.agent.start("Promise.resolve().then(function () {});");\n$262.agent.getReport();`;
    expect(
      (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
    ).toContain("tla-ts can't run the jobs, tasks and asynchronous waits of test262's agents");
  });

  it("stops where a test waits asynchronously on memory that it shares with an agent", async () => {
    const source = `$262.agent.start("$262.agent.receiveBroadcast(function () {});");
const a = new Int32Array(new SharedArrayBuffer(4));
$262.agent.broadcast(a.buffer);
Atomics.waitAsync(a, 0, 0);`;
    expect(
      (await checkScript(source, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
    ).toContain("tla-ts can't run asynchronous waits on memory that test262's agents share");
  });

  it("never passes a race that fails in some orders, and names its assertion", async () => {
    const failed = await checkScript(RACE, { isStrict: true, isTest262Host: true }, "", "spec.ts");
    expect(failed.message).toContain(THREW);
    const passed = await checkSpec({
      source: `"use strict";\n${RACE}`,
      fileName: "spec.ts",
      isModule: false,
      appended: "",
      isTest262Host: true,
      sought: `r.c.type = "normal"`,
    });
    expect(passed.status).toBe("invariant-violation");
    expect(getSchedulingReason(failed.status, failed.message, failed.prints)).toBe(
      "tla-ts can't tell whether the test throws Error: the main agent loads first, which the host's scheduling decides",
    );
  });

  it("reports the whole exception when a race throws a long message", () => {
    const message = "A".repeat(200_000);
    const printed = `[name |-> <<69, 114, 114, 111, 114>>, message |-> <<${Array(message.length).fill(65).join(", ")}>>]`;
    expect(getSchedulingReason("error", THREW, [printed])).toBe(
      `tla-ts can't tell whether the test throws ${message}, which the host's scheduling decides`,
    );
  });

  const getUnthrown = (source: string) =>
    checkSpec({
      source: `"use strict";\n${source}`,
      fileName: "spec.ts",
      isModule: false,
      appended: "",
      isTest262Host: true,
      sought: `~(r.c.type = "throw" /\\ ApplyTo(DescribeResult, r).name = <<69, 114, 114, 111, 114>>)`,
    });

  it("never passes a negative test that throws in only some orders", async () => {
    expect(
      (await checkScript(RACE, { isStrict: true, isTest262Host: true }, "", "spec.ts")).message,
    ).toContain(THREW);
    expect((await getUnthrown(RACE)).status).toBe("invariant-violation");
  });

  it("passes a negative test that throws in every order", async () => {
    const source = RACE.replace("Atomics.store(new Int32Array(sab), 0, 1);", "");
    expect((await getUnthrown(source)).status).toBe("success");
  });
});

describe.concurrent("ports test262's harness includes", () => {
  const readPort = (name: string) =>
    readFileSync(join(import.meta.dirname, "../conformance", name), "utf8");
  const getNodeError = (source: string) => {
    try {
      runInNewContext(stripTypeScriptTypes(source));
      return undefined;
    } catch (error) {
      return String(error);
    }
  };

  const ASSERT = `
    const assert = {
      sameValue(actual: unknown, expected: unknown, message?: string) {
        if (!Object.is(actual, expected)) throw new Error(\`\${message ?? ""} \${String(actual)} !== \${String(expected)}\`);
      },
    };
  `;

  describe("SpiderMonkey's Set shell", () => {
    const port = ASSERT + readPort("test262-sm-set-shell.ts");
    const uses = `
      assertSetContainsExactOrderedItems(new Set([3, 1, 2]), [3, 1, 2]);
      const like = new SetLike([1, 2]);
      const keys = like.keys();
      const first = keys.next();
      if (like.size !== 2 || !like.has(2) || like.has(3) || first.value !== 1) throw new Error("SetLike");
      const log: unknown[] = [];
      const logged = LoggingProxy({ a: 1 }, log);
      if (logged.proxy.a !== 1 || log.join() !== "[[get]],a") throw new Error(log.join());
      let isRejected = false;
      try {
        keys.return();
      } catch (error) {
        isRejected = String(error).includes("|return|");
      }
      if (!isRejected) throw new Error("return");
    `;

    it("checks a Set's items in order and logs a proxy's reads", async () => {
      expect(getNodeError(port + uses)).toBeUndefined();
      expect((await checkScript(port + uses)).message).toBeUndefined();
    });

    it("rejects a Set whose items come in another order", async () => {
      const wrong = "assertSetContainsExactOrderedItems(new Set([1, 2]), [2, 1]);";
      expect(getNodeError(port + wrong)).toContain("Element at index 0:");
      expect((await checkScript(port + wrong)).message).toContain(THREW);
    });
  });

  describe("SpiderMonkey's TypedArray shell", () => {
    const port = ASSERT + readPort("test262-sm-typed-array-shell.ts");
    const uses = `
      const shared = sharedTypedArrayConstructors[1];
      const array = new shared([1, 2, 3]);
      if (!(array.buffer instanceof SharedArrayBuffer) || array[2] !== 3) throw new Error("shared");
      if (shared.name !== "Uint8Array" || shared.BYTES_PER_ELEMENT !== 1) throw new Error("name");
      if (anyTypedArrayConstructors.length !== 2 * typedArrayConstructors.length) throw new Error("any");
      if (!isSharedConstructor(shared) || isSharedConstructor(Uint8Array)) throw new Error("isShared");
      if (!isUnsignedConstructor(shared) || isFloatConstructor(shared)) throw new Error("kind");
      if (!isFloatConstructor(Float64Array) || isUnsignedConstructor(Int8Array)) throw new Error("float");
    `;

    it("makes a shared constructor of each typed array's and tells their kinds", async () => {
      expect(getNodeError(port + uses)).toBeUndefined();
      expect((await checkScript(port + uses)).message).toBeUndefined();
    });

    it("tells that a signed array's constructor isn't unsigned", async () => {
      const wrong = 'if (isUnsignedConstructor(Int8Array)) throw new Error("unsigned");';
      expect(getNodeError(port + wrong)).toBeUndefined();
      expect((await checkScript(port + wrong)).message).toBeUndefined();
      const asserted = 'if (!isUnsignedConstructor(Int8Array)) throw new Error("signed");';
      expect(getNodeError(port + asserted)).toContain("signed");
      expect((await checkScript(port + asserted)).message).toContain(THREW);
    });
  });

  describe("testIntl.js", () => {
    const port =
      `class Test262Error extends Error {}\n` +
      `function assert(value: unknown, message?: string) { if (value !== true) throw new Test262Error(message); }\n${readPort(
        "test262-test-intl.ts",
      )}`;
    const uses = `
      const names: string[] = [];
      testWithIntlConstructors((Constructor: { name: string }) => names.push(Constructor.name));
      if (names.slice(0, 3).join() !== "Collator,NumberFormat,DateTimeFormat") throw new Error(names.join());
      if (!isCanonicalizedStructurallyValidLanguageTag("de-DE")) throw new Error("de-DE");
      if (isCanonicalizedStructurallyValidLanguageTag("DE-de")) throw new Error("DE-de");
      if (getLocaleBaseName("en-US-u-va-posix") !== "en-US") throw new Error("baseName");
      if (getInvalidLanguageTags().indexOf("x-") === -1) throw new Error("invalid");
    `;

    it("runs a test on each service constructor and tells canonical language tags", async () => {
      expect(getNodeError(port + uses)).toBeUndefined();
      expect((await checkScript(port + uses)).message).toBeUndefined();
    });

    it("rejects a tag that isn't canonical", async () => {
      const wrong =
        'if (!isCanonicalizedStructurallyValidLanguageTag("de-de")) throw new Error("de-de");';
      expect(getNodeError(port + wrong)).toContain("de-de");
      expect((await checkScript(port + wrong)).message).toContain(THREW);
    });
  });

  describe("propertyHelper.js", () => {
    const port = `
      class Test262Error extends Error {}
      function assert(value: unknown, message?: string) {
        if (value !== true) throw new Test262Error(message);
      }
      assert.sameValue = (actual: unknown, expected: unknown, message?: string) =>
        assert(Object.is(actual, expected), message);
      ${readPort("test262-property-helper.ts")}
    `;
    const uses = `
      verifyPrimordialCallableProperty(Math, "max", "max", 2, undefined, { restore: true });
      verifyPrimordialAccessorProperty(Map.prototype, "size", { get: {} }, { restore: true });
      verifyCallableProperty(Map.prototype, Symbol.iterator, "entries", 0);
    `;

    it("verifies a built-in function's name and length and a built-in getter", async () => {
      expect(getNodeError(port + uses)).toBeUndefined();
      expect((await checkScript(port + uses)).message).toBeUndefined();
    });

    it("rejects a built-in function of another length and an accessor with no setter", async () => {
      const length = 'verifyPrimordialCallableProperty(Math, "max", "max", 1);';
      expect(getNodeError(port + length)).toContain("max length value should be 1");
      expect((await checkScript(port + length)).message).toContain(THREW);
      const setter =
        'verifyPrimordialAccessorProperty(Map.prototype, "size", { get: {}, set: {} });';
      expect(getNodeError(port + setter)).toContain("size setter should be a function");
      expect((await checkScript(port + setter)).message).toContain(THREW);
    });
  });

  describe("wellKnownIntrinsicObjects.js", () => {
    const port = `class Test262Error extends Error {}\n${readPort("test262-well-known-intrinsic-objects.ts")}`;
    const uses = `
      if (Object.getPrototypeOf(async () => {}) !== getWellKnownIntrinsicObject("%AsyncFunction%").prototype) throw new Error("AsyncFunction");
      if (getWellKnownIntrinsicObject("%ArrayIteratorPrototype%") !== Object.getPrototypeOf([].values())) throw new Error("ArrayIteratorPrototype");
      if (getWellKnownIntrinsicObject("%Function%") !== Function) throw new Error("Function");
      let isUnobtainable = false;
      try {
        getWellKnownIntrinsicObject("%AsyncFromSyncIteratorPrototype%");
      } catch (error) {
        isUnobtainable = String(error).includes("could not obtain");
      }
      if (!isUnobtainable) throw new Error("AsyncFromSyncIteratorPrototype");
    `;

    it("gets each intrinsic that code can reach", async () => {
      expect(getNodeError(port + uses)).toBeUndefined();
      expect((await checkScript(port + uses)).message).toBeUndefined();
    });

    it("rejects a name that names no intrinsic and tells intrinsics apart", async () => {
      const unknown = 'getWellKnownIntrinsicObject("%NotSoWellKnownIntrinsicObject%");';
      expect(getNodeError(port + unknown)).toContain("unknown well-known intrinsic");
      expect((await checkScript(port + unknown)).message).toContain(THREW);
      const other =
        'if (getWellKnownIntrinsicObject("%GeneratorFunction%") === (async function () {}).constructor) throw new Error("same");';
      expect(getNodeError(port + other)).toBeUndefined();
      expect((await checkScript(port + other)).message).toBeUndefined();
    });
  });

  describe("testIntlNumberFormat.js", () => {
    const port = readPort("test262-test-intl-number-format.ts");
    const uses = `
      const long = getUnitSeparators("ja-JP", "long");
      if (long.prefix !== " " || long.suffix !== " ") throw new Error(JSON.stringify(long));
      const narrow = getUnitSeparators("ja-JP", "narrow");
      if (narrow.prefix !== "" || narrow.suffix !== "") throw new Error(JSON.stringify(narrow));
    `;

    it("reads the separators around a unit", async () => {
      expect(getNodeError(port + uses)).toBeUndefined();
      expect((await checkScript(port + uses)).message).toBeUndefined();
    });

    it("rejects a separator that the format leaves out", async () => {
      const wrong =
        'if (getUnitSeparators("ja-JP", "short").suffix !== "") throw new Error("short");';
      expect(getNodeError(port + wrong)).toContain("short");
      expect((await checkScript(port + wrong)).message).toContain(THREW);
    });
  });

  describe("SpiderMonkey's Date shell", () => {
    const port = ASSERT + readPort("test262-sm-date-shell.ts");

    it("computes each timestamp's offset", async () => {
      const uses = "runDSTOffsetCachingTestsFraction(1, 40);";
      expect(getNodeError(port + uses)).toBeUndefined();
      expect((await checkScript(port + uses)).message).toBeUndefined();
    });

    it("rejects the offset of a timestamp past the last", async () => {
      const past = "runDSTOffsetCachingTestsFraction(9, 8);";
      expect(getNodeError(port + past)).toContain("NaN !== undefined");
      expect((await checkScript(port + past)).message).toContain(THREW);
    });
  });

  describe("SpiderMonkey's Math shell", () => {
    const port = readPort("test262-sm-math-shell.ts");
    const near = `
      assertNear(Math.cbrt(27), 3);
      assertNear(-0, 0);
      assertNear(ONE_PLUS_EPSILON, 1);
      let isRejected = false;
      try {
        assertNear(1.5, 1);
      } catch (error) {
        isRejected = String(error).includes("expected a number near 1");
      }
      if (!isRejected) throw new Error("assertNear accepted 1.5 near 1");
    `;

    it("accepts a number near the expected one and rejects one far from it", async () => {
      expect(getNodeError(port + near)).toBeUndefined();
      expect((await checkModule(port + near)).message).toBeUndefined();
    });

    it("rejects a number two representable values away", async () => {
      const far = "assertNear(1 + 2 * Number.EPSILON, 1);";
      expect(getNodeError(port + far)).toContain("expected a number near 1");
      expect((await checkModule(port + far)).message).toContain(THREW);
    });
  });
});
