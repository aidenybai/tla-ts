import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { FRAME_ARG_KINDS, type FrameArg } from "../../src/js-tla-frames";
import { IO_MODEL } from "../../src/typescript/spec/io";
import { exploreInNode } from "./compile-worker";
import { runStepsInNode } from "./node-steps";
import { countStatesInNode } from "./node-paths";

interface ModelResult {
  status: string;
  /** The invariant that a violation breaks. */
  name: string | undefined;
  /** How many canonical forms reused the walk of their step's start, and why the others didn't. */
  reused: number;
  fallbacks: [string, number][];
  distinct: number;
  generated: number;
  message: string | undefined;
  trace: Record<string, string>[] | undefined;
  code: string | undefined;
}

const worker = new Worker(
  `const { register } = require("node:module");
  const { parentPort, workerData } = require("node:worker_threads");
  // HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
  register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
    next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
  const loading = Promise.all([
    import(workerData.source + "/parallel.ts"),
    import(workerData.source + "/values.ts"),
    import(workerData.source + "/typescript/spec/model.ts"),
    import(workerData.source + "/typescript/spec/prepare.ts"),
    import(workerData.source + "/js-tla-canonical.ts"),
    import(workerData.source + "/typescript/spec/linearize.ts"),
    import(workerData.source + "/contracts/desugar.ts"),
    import(workerData.source + "/contracts/language-system.ts"),
    import(workerData.source + "/typescript/system.ts"),
  ]).then(([parallel, values, model, prepare, canonical, linearize, language, languageSystem, system]) => ({
    desugar: language.desugar,
    getSystem: () => languageSystem.createLanguageSystem(system.getHostSystem(), "check"),
    check: parallel.check,
    createCallGraph: linearize.createCallGraph,
    canonicalCounts: canonical.canonicalCounts,
    formatValue: values.formatValue,
    compileModelToJsTla: model.compileModelToJsTla,
    runtime: prepare.prepareRuntime(workerData.directory),
  }));
  loading.then(() => parentPort.postMessage({ id: -1 }));
  parentPort.on("message", async (spec) => {
    const loaded = await loading;
    try {
      const isHeap = spec.mode === "raw" || spec.mode === "compared";
      const model = loaded.compileModelToJsTla(loaded.desugar(spec.source, spec.fileName, "check"), spec.fileName, loaded.runtime, { system: loaded.getSystem(), isLowerable: !isHeap, isStrict: spec.isStrict, isService: spec.calls !== undefined, calls: spec.calls });
      // spec.mutation replaces text in ESCanonicalPlain where the model compares canonical forms,
      // and in the model's code otherwise.
      const isCompared = spec.mode === "compared";
      // A compared model also checks that each canonical form that keeps records as they are is
      // the one that renames every record anew.
      loaded.canonicalCounts.isDifferential = isCompared;
      const isOperators = spec.mode === "operators";
      let didMutate = spec.mutation === undefined;
      let modelCode;
      // A model that loads a library compiles again as it runs, which changes the spec again.
      const getChanged = (compiled) => {
      const mutate = (text, isMutated) => {
        if (!isMutated || !text.includes(spec.mutation?.[0] ?? "")) return text;
        didMutate = true;
        return text.replace(spec.mutation?.[0] ?? "", spec.mutation?.[1] ?? "");
      };
      // A mutation runs ESNative's TLA+, which tla-ts otherwise runs natively where it can, as the
      // module ESNativeTla.
      const nativeName = spec.mutation !== undefined && !isCompared && !isOperators ? "ESNativeTla" : "ESNative";
      const code = mutate(compiled.loadModule("ProgramCode"), !isCompared && !isOperators).replace(
        /^(EXTENDS .*)ESNative$/m,
        "$1" + nativeName,
      );
      const native = compiled.loadModule("ESNative") ?? "";
      const nativeTla = mutate(native.replace("MODULE ESNative", "MODULE " + nativeName), !isCompared && !isOperators);
      modelCode ??= code;
      // The operators mode compares ESNative's operators with their TLA+, as the module
      // ESNativePlain whose definitions take other names, on every argument of a pool.
      const nativeNames = [...native.matchAll(/^([A-Z]\\w*)(?:\\(.*\\))? ==/gm)].map((match) => match[1]);
      const nativePlain = mutate(
        native
          .replace("MODULE ESNative", "MODULE ESNativePlain")
          .replace(new RegExp("\\\\b(" + nativeNames.join("|") + ")\\\\b", "g"), "Plain$1"),
        isOperators,
      );
      // A raw model's steps end in the state they leave, and a compared model's compute the
      // canonical form and the step end of clock reads and draws both natively and with ESCanonical's TLA+, as
      // the module ESCanonicalPlain whose definitions take other names, which tla-ts runs as
      // written, with spec.mutation replaced in it.
      const canonical = compiled.loadModule("ESCanonical");
      const names = [...canonical.matchAll(/^([A-Z]\\w*)(?:\\(.*\\))? ==/gm)].map((match) => match[1]);
      const plain = mutate(
        canonical
          .replace("MODULE ESCanonical", "MODULE ESCanonicalPlain")
          .replace(new RegExp("\\\\b(" + names.join("|") + ")\\\\b", "g"), "Plain$1"),
        isCompared,
      );
      const stepEnd = /^StepEnd\\(s\\) == (OrderEnd\\(s, )?ClockStepEnd\\(RandomStepEnd\\(CanonicalState\\((.*?)\\), FALSE\\)\\)(\\)?)$/m;
      if (isHeap && !stepEnd.test(code)) throw new Error("the model's StepEnd has no canonical form to replace");
      const changed = code.replace(stepEnd, (line, start = "", state, end) =>
        spec.mode === "raw"
          ? "StepEnd(s) == " + start + "ClockStepEnd(RandomStepEnd(" + state + ", FALSE))" + end
          : spec.mode === "compared"
            ? "StepEnd(s) == " + start + "LET canonical == CanonicalState(" + state + ") IN IF canonical # PlainCanonicalStateOf(" + state + ", InitialState, HostFileIds) THEN Assert(FALSE, \\"the native canonical form differs\\") ELSE LET drawn == RandomStepEnd(canonical, FALSE) native == ClockStepEnd(drawn) IN IF drawn # PlainRandomStepEnd(canonical, FALSE) THEN Assert(FALSE, \\"the native draw numbers differ\\") ELSE IF native = PlainClockStepEnd(drawn) THEN native ELSE Assert(FALSE, \\"the native clock scan differs\\")" + end
            : line,
      // A lowered model's steps run on JS.tla and check that each state they lower materializes
      // to the canonical state it lowers, and a native one's that each native call that doesn't
      // bail gives what JS.tla's gives.
      ).replace(/^StepEnd\\(s\\) == LowerModel\\((s|WithoutMatch\\(s\\))\\)$/m, (line, state) =>
        spec.mode === "lowered"
          ? "StepEnd(s) == LET m == LowerModel(" + state + ") IN IF CanonicalState(ModelState(m)) = CanonicalState([" + state + " EXCEPT !.written = FALSE, !.writeMark = [objects |-> 0, environments |-> 0]]) THEN m ELSE Assert(FALSE, \\"the lowered state materializes to another state\\")"
          : line,
      ).replace(/IF n\\.type = "bail" THEN (\\w+)\\(a\\) ELSE (IF n\\.w THEN \\{n\\.m\\} ELSE \\{\\}|n\\.v = True|TRUE)$/gm, (line, jsTla, native) =>
        spec.mode === "native"
          ? "LET e == " + jsTla + "(a) IN IF n.type = \\"bail\\" THEN e ELSE IF e = (" + native + ") THEN e ELSE Assert(FALSE, \\"the native call differs from JS.tla's\\")"
          : spec.mode === "lowered"
            ? jsTla + "(a)"
            : spec.mode === "fast"
              ? "IF n.type = \\"bail\\" THEN Assert(FALSE, \\"the native call needs JS.tla\\") ELSE " + native
              : line,
      // A native guard's domain is JS.tla's, and in the lowered mode the domain is JS.tla's alone.
      ).replace(/^  IF n\\.type # "bail" (.*) THEN (GuardValues\\(.*\\)) ELSE (\\w+)\\(a\\)$/gm, (line, test, native, jsTla) =>
        spec.mode === "native"
          ? "  LET domain == " + jsTla + "(a) IN IF n.type # \\"bail\\" " + test + " THEN IF domain = " + native + " THEN domain ELSE Assert(FALSE, \\"the native call differs from JS.tla's\\") ELSE domain"
          : spec.mode === "lowered"
            ? "  " + jsTla + "(a)"
            : line,
      // A lowered model's lowered converters check that each gives what lowering the objects of
      // its converter gives.
      ).replace(/^LowerConvert(\\d+)\\(x\\) == (.*)$/gm, (line, number, body) =>
        spec.mode === "lowered"
          ? "LowerConvert" + number + "(x) == LET d == (" + body + ") IN LET c == Convert" + number + "(ModelBase, x) IN IF d = LowerValue(c.s, c.v, 0).v THEN d ELSE Assert(FALSE, \\"the lowered converter differs\\")"
          : line,
      ).replace("\\nEXTENDS ESRuntime, ESCanonical", spec.mode === "compared" ? "\\nEXTENDS ESRuntime, ESCanonical, ESCanonicalPlain" : "\\nEXTENDS ESRuntime, ESCanonical")
        .replace(/^(EXTENDS .*)$/m, (line) => (isOperators ? line + ", ESNativePlain" : line))
        .replace(/\\n====\\n$/, isOperators ? "\\n" + spec.operators + "\\n====\\n" : "\\n====\\n");
      // The code's text where the test changes it, in place of its tree. The unprepared mode reads
      // ESCanonical and ESNative as the spec's texts rather than as the runtime prepared them.
      const isChanged = changed !== compiled.loadModule("ProgramCode");
      const preparedModules = compiled.preparedModules.filter(
        (prepared) =>
          (!isChanged || prepared.name !== "ProgramCode") &&
          (spec.mode !== "unprepared" || (prepared.name !== "ESCanonical" && prepared.name !== "ESNative")),
      );
      return {
        ...compiled,
        // ESCanonicalPlain reads the program's types of its suspended calls' captures as ESCanonical does.
        config: isCompared
          ? compiled.config.replace("CONSTANT CodeArgs <- ProgramCodeArgs", "$&\\nCONSTANT PlainCodeArgs <- ProgramCodeArgs")
          : compiled.config,
        preparedModules,
        loadModule: (name) =>
          name === "ProgramCode"
            ? changed
            : name === "ESCanonicalPlain"
              ? plain
              : name === nativeName
                ? nativeTla
                : name === "ESNativePlain"
                  ? nativePlain
                  : compiled.loadModule(name),
        learnKeys: (keys) => getChanged(compiled.learnKeys(keys)),
      };
      };
      loaded.canonicalCounts.reused = 0;
      loaded.canonicalCounts.full = 0;
      loaded.canonicalCounts.fallbacks.clear();
      const callGraph = model.serviceVariables && loaded.createCallGraph(model.serviceVariables);
      const checked = await loaded.check({
        ...getChanged(model),
        stateGraph: callGraph?.stateGraph,
        workers: 1,
        onPrint: () => {},
      });
      if (!didMutate) throw new Error("the model has no " + spec.mutation[0]);
      const result = callGraph ? callGraph.getResult(checked) : checked;
      parentPort.postMessage({
        id: spec.id,
        status: result.status,
        name: result.violation?.name,
        distinct: result.distinctStates,
        generated: result.generatedStates,
        message: result.failure?.message ?? result.violation?.message,
        reused: loaded.canonicalCounts.reused,
        fallbacks: [...loaded.canonicalCounts.fallbacks],
        trace: (result.violation ?? result.failure)?.trace.map((step) =>
          Object.fromEntries(Object.entries(step.state).map((entry) => [entry[0], loaded.formatValue(entry[1])])),
        ),
        code: modelCode,
      });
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
afterAll(() => worker.terminate());

const pending: ((result: ModelResult) => void)[] = [];
const ready = new Promise((resolve) => {
  worker.on("message", (result: ModelResult & { id: number }) =>
    result.id === -1 ? resolve(undefined) : pending[result.id](result),
  );
});
beforeAll(() => ready);

const died = new Promise<never>((_resolve, reject) => {
  worker.on("error", reject);
});
died.catch(() => {});

const runAtOnce = (path: string, call: string, name: string) =>
  spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "const [path, call, name] = process.argv.slice(1); const model = await import(path); void model[call](); console.log(model[name]())",
      pathToFileURL(path).href,
      call,
      name,
    ],
    { encoding: "utf8" },
  ).stdout;

const checkModel = (
  source: string,
  fileName = "spec.ts",
  mode:
    | "canonical"
    | "raw"
    | "compared"
    | "lowered"
    | "fast"
    | "native"
    | "operators"
    | "unprepared" = "canonical",
  mutation?: [string, string],
  operators?: string,
  isStrict = true,
  calls?: number,
) =>
  Promise.race([
    died,
    new Promise<ModelResult>((resolve) => {
      worker.postMessage({
        id: pending.length,
        source,
        fileName,
        mode,
        mutation,
        operators,
        isStrict,
        calls,
      });
      pending.push(resolve);
    }),
  ]);

const EXAMPLES = join(import.meta.dirname, "../fixtures/typescript/examples");

const SERVICE = join(import.meta.dirname, "../fixtures/typescript/cli/service");

interface ServiceOptions {
  calls?: number;
  isStrict?: boolean;
  invariant?: string;
}

interface NodeRun {
  seen: string[][];
  results: string[];
  status: string;
  holds?: boolean;
}

const getCounts = (result: ModelResult) => [result.status, result.distinct, result.generated];

const expectCounts = (result: ModelResult) => expect(getCounts(result), result.message);

const getNativeStep = (action: string) =>
  new RegExp(`^${action}(\\(.*\\))? == model' \\\\in ApplyTo\\(Native`, "m");

describe("checks a module's exported functions as a model on JS.tla", () => {
  describe("checks the calls of a model without state", () => {
    const getSource = (expected: number) =>
      `const memo = [1, 2];\nexport const isTotal = () => memo.reduce((sum, value) => sum + value, 0) === ${expected};\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource(3))).toEqual(["success", 0, 0]);
    });

    it("rejects another result", async () => {
      const result = await checkModel(getSource(4));
      expect(result.status).toBe("invariant-violation");
      expect(result.message ?? "").not.toContain("The invariant of isTotal is equal to FALSE");
    });
  });

  describe("views a Buffer of an earlier step through Uint8Array's subarray as Node does", () => {
    const VIEWED = `const whole = Buffer.from([0, 0, 0]);
const view = () => Uint8Array.prototype.subarray.call(whole, 1);
export const setFirst = () => { whole[1] = 1 - whole[1]!; };
export const setSecond = () => { const part = view(); part[1] = 1 - part[1]!; };
`;

    it("agrees with Node", async () => {
      expect(countStatesInNode(VIEWED, ["setFirst()", "setSecond()"], "whole")).toBe(4);
      const result = await checkModel(
        `${VIEWED}export const holds = () => view()[0] === whole[1] && Buffer.isBuffer(view());\n`,
      );
      expectCounts(result).toEqual(["success", 4, 9]);
    });

    it("rejects another byte", async () => {
      const result = await checkModel(
        `${VIEWED}export const holds = () => view()[0] === whole[2];\n`,
      );
      expect(result.status).toBe("invariant-violation");
    });
  });

  describe("counts the states of a model that makes Buffers as Node does", () => {
    const COMPARED = `let isSame = false;
let isOdd = false;
export const compare = () => {
  isOdd = !isOdd;
  if (Buffer.from("key").equals(Buffer.from("other"))) isSame = true;
};
`;
    const STORED = `let token = Buffer.from("a");
export const setSame = () => { token = Buffer.from("a"); };
export const setOther = () => { token = Buffer.from("b"); };
export const setLong = () => { token = Buffer.concat([Buffer.from("ab"), Buffer.from([99])]); };
`;
    const DECODED = `let token = Buffer.from("");
export const setText = () => { token = Buffer.from("hi"); };
export const setGap = (gap: "\\n" | "\\n\\n" | "!") => { token = Buffer.from("aG" + gap + "k=", "base64"); };
export const setHex = () => { token = Buffer.from("6869zz", "hex"); };
`;
    const SHARED = `const whole = Buffer.from([0, 0, 0]);
const part = whole.subarray(1);
export const setFirst = () => { whole[1] = 1 - whole[1]!; };
export const setSecond = () => { part[1] = 1 - part[1]!; };
`;

    it.each([
      ["only compares them", COMPARED, ["compare()"], "[isSame, isOdd]", 2, "!isSame"],
      [
        "keeps one",
        STORED,
        ["setSame()", "setOther()", "setLong()"],
        "token",
        3,
        "token.length < 4",
      ],
      [
        "makes one from a string or from an array",
        `let token = Buffer.from("");
export const setText = () => { token = Buffer.from("key"); };
export const setCodes = () => { token = Buffer.from([107, 101, 121]); };
`,
        ["setText()", "setCodes()"],
        "token",
        2,
        "token.length < 4",
      ],
      [
        "makes one from base64 and hex with characters that Node skips",
        DECODED,
        ["setText()", ...["\\n", "\\n\\n", "!"].map((gap) => `setGap("${gap}")`), "setHex()"],
        "token",
        2,
        "token.length < 3",
      ],
      [
        "writes to one through a view of it",
        SHARED,
        ["setFirst()", "setSecond()"],
        "whole",
        4,
        "whole[1] === part[0]",
      ],
    ])("that %s", async (_title, source, calls, read, count, invariant) => {
      expect(countStatesInNode(source, calls, read)).toBe(count);
      const result = await checkModel(`${source}export const holds = () => ${invariant};\n`);
      expectCounts(result).toEqual(["success", count, expect.any(Number)]);
    });

    it.each([
      ["a wrong comparison", COMPARED, "isSame"],
      ["a wrong length", STORED, "token.length < 3"],
      ["a wrong byte", SHARED, "whole[1] === part[1]"],
      ["a wrong decoded text", DECODED, 'token.length === 0 || token.toString() === "ho"'],
    ])("rejects %s", async (_title, source, invariant) => {
      const result = await checkModel(`${source}export const holds = () => ${invariant};\n`);
      expect(result.status).toBe("invariant-violation");
    });
  });

  describe("counts the states of a model that waits with timers/promises as with its own promise", () => {
    const getSource = (sleep: string, stock: string) => `${sleep}
let stock = 2;
let sold = 0;
let tries = 0;
const buy = async () => {
  if (tries >= 4) return;
  tries++;
  const seen = stock;
  await sleep(1);
  if (seen > 0) {
    stock = ${stock};
    sold++;
  }
};
export const buyOne = () => buy();
export const buyTwo = () => Promise.all([buy(), buy()]);
export const restart = () => {
  stock = 2;
  sold = 0;
  tries = 0;
};
export const isRight = () => sold + stock === 2;
`;
    const OWN =
      "const sleep = (delay: number) => new Promise((resolve) => setTimeout(resolve, delay));";
    const NODE = 'import { setTimeout as sleep } from "node:timers/promises";';
    const PROMISIFIED =
      'import { promisify } from "node:util";\nconst sleep = promisify(setTimeout);';
    const CUSTOM =
      'const sleep = Reflect.get(setTimeout, Symbol.for("nodejs.util.promisify.custom"));';

    it.each([
      ["timers/promises", NODE],
      ["util.promisify", PROMISIFIED],
      ["util.promisify.custom", CUSTOM],
    ])("with %s", async (_title, sleep) => {
      const own = getCounts(await checkModel(getSource(OWN, "stock - 1")));
      expect(own[0]).toBe("success");
      expectCounts(await checkModel(getSource(sleep, "stock - 1"))).toEqual(own);
    });

    it("keeps the stock right where the shop restarts only while nobody buys", async () => {
      const getIdleSource = (stock: string) =>
        getSource(OWN, stock)
          .replace("let tries = 0;", "let tries = 0;\nlet buying = 0;")
          .replace("  await sleep(1);", "  buying++;\n  await sleep(1);\n  buying--;")
          .replace("restart = () => {", "restart = () => {\n  if (buying > 0) return;");
      const right = await checkModel(getIdleSource("stock - 1"));
      expect([right.status, right.distinct], right.message).toEqual(["success", 92]);
      expect((await checkModel(getIdleSource("seen - 1"))).name).toBe("isRight");
    });

    it("finds a sale that writes a stock it read before the wait", async () => {
      const result = await checkModel(getSource(NODE, "seen - 1"));
      expect(result.status).toBe("invariant-violation");
    });
  });

  describe("counts states that differ only in how often eval or Function ran once", () => {
    const getSource = (code: string, limit: number) =>
      `let calls = 0;\nlet total = 1;\nexport const run = (isEvaluated: boolean) => {\n  if (calls === 3) process.exit();\n  calls += 1;\n  if (isEvaluated) total = ${code};\n};\nexport const holds = () => calls + total < ${limit};\n`;

    it.each([
      ["a direct eval", 'eval("2 - 1")'],
      ["an indirect eval", '(0, eval)("2 - 1")'],
      ["Function", 'new Function("return 2 - 1")()'],
      ["a function that eval makes", 'eval("() => 2 - 1")()'],
    ])("runs %s", async (_name, code) => {
      expectCounts(await checkModel(getSource(code, 5))).toEqual(["success", 4, 9]);
      expect((await checkModel(getSource(code, 4))).status).toBe("invariant-violation");
    });
  });

  describe("calls a method that the program reaches only by a computed name", () => {
    const getSource = (table: string, limit: number) =>
      `let total = 0;\n${table}\nexport const up = () => {\n  total = (total + 1) % 9;\n};\nexport const run = (name: "add" | "drop") => {\n  if (total > 5) table[name](3);\n};\nexport const holds = () => total < ${limit};\n`;

    it.each([
      [
        "an object",
        "const table = { add(by: number) { total = by * 10; }, drop(by: number) { total -= by; } };",
      ],
      [
        "a class",
        "class Table { add(by: number) { total = by * 10; } drop(by: number) { total -= by; } }\nconst table = new Table();",
      ],
      [
        "an object that a function makes",
        "const makeTable = () => ({ add: (by: number) => { total = by * 10; }, drop: (by: number) => { total -= by; } });\nconst table = makeTable();",
      ],
    ])("of %s", async (_name, table) => {
      expectCounts(await checkModel(getSource(table, 31))).toEqual(["success", 17, 40]);
      expect((await checkModel(getSource(table, 30))).status).toBe("invariant-violation");
    });
  });

  describe("checks each call of functions that only return", () => {
    const getSource = (thrown: number) =>
      `export const twice = (n: 0 | 1) => n * 2;\nexport const thrice = (n: 0 | 1) => {\n  if ((n as number) === ${thrown}) throw new Error("thrown");\n  return n * 3;\n};\n`;

    it("agrees with Node", async () => {
      expect((await checkModel(getSource(2))).status).toBe("success");
    });

    it("rejects another result", async () => {
      expect((await checkModel(getSource(1))).status).toBe("assumption-violation");
    });
  });

  describe("calls each function from the state the module's top level leaves", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-started-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (most: number) =>
      `const sizes = [1, 2].map((size) => size * 2);\nexport const fits = (n: 0 | 1 | 2) => {\n  if (sizes[0] + n > ${most}) throw new Error("too big");\n  return sizes.length;\n};\n`;
    // Whether each call throws in Node, each on a fresh import of the module.
    const getThrows = async (most: number) => {
      const path = join(directory, `fits-${most}.ts`);
      writeFileSync(path, getSource(most));
      return Promise.all(
        [0, 1, 2].map(async (count) => {
          const module = await import(`${pathToFileURL(path).href}?${count}`);
          try {
            module.fits(count);
            return false;
          } catch {
            return true;
          }
        }),
      );
    };

    it("agrees with Node", async () => {
      expect(await getThrows(4)).toEqual([false, false, false]);
      expectCounts(await checkModel(getSource(4))).toEqual(["success", 0, 0]);
    });

    it("rejects another result", async () => {
      expect(await getThrows(3)).toEqual([false, false, true]);
      const result = await checkModel(getSource(3));
      expect(result.status).toBe("assumption-violation");
      expect(result.message).toContain('"too big"');
    });
  });

  describe("takes an export that writes state through a helper as a step", () => {
    const getSource = (most: number) =>
      `let count = 0;\nconst add = () => {\n  count = Math.min(count + 1, 3);\n};\nexport const bump = () => {\n  add();\n};\nexport const isSmall = () => count <= ${most};\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource(3))).toEqual(["success", 4, 5]);
    });

    it("rejects another result", async () => {
      expect((await checkModel(getSource(2))).status).toBe("invariant-violation");
    });
  });

  describe("runs a model as the ES module that Node runs", () => {
    it.each([
      ["in a function", "", "typeof this", "undefined"],
      [
        "in a computed name",
        "class Box { static [String(this)]() {} }",
        'Object.hasOwn(Box, "undefined")',
        "true",
      ],
      [
        "through globalThis, for a function",
        "function status() {}",
        "typeof (globalThis as any).status",
        "undefined",
      ],
      [
        "through globalThis, for a variable",
        "var status = 3;",
        "typeof (globalThis as any).status + status",
        "undefined3",
      ],
    ])("reads the module's own scope %s", async (_title, setup, read, expected) => {
      const source = `let seen = "";\n${setup}\nexport const run = () => { seen = String(${read}); };\nexport const isExpected = () => seen === "" || seen === "${expected}";\n`;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.status).toBe("success");
      expectCounts(await checkModel(source)).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("keeps a model on the fast path whose functions each have their own this", async () => {
      const source = `
        class Full extends Error { code = this.name; getCode() { return this.code; } }
        const getOwn = function (this: unknown) { return this; };
        function getThis(this: unknown) { return this; }
        let count = 0;
        export const inc = () => {
          try {
            if (count > 2) throw new Full(String(getOwn() ?? getThis()));
            count += 1;
          } catch {
            count = 0;
          }
        };
        export const isSmall = () => count < 4;
      `;
      const explored = await exploreInNode(source, "spec.ts");
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toContain("LowerModel(s)");
      expectCounts(result).toEqual(["success", explored.distinctStates, explored.generatedStates]);
    });
  });

  describe("starts a model each way a comparison of the host's times goes as it loads", () => {
    const getSource = (excluded: number) => `
      let last = 0;
      let way = 0;
      let turns = 0;
      const load = () => {
        const stamp = Date.now();
        way = 16 - (stamp - last) > 0 ? 1 : 2;
        last = stamp;
      };
      load();
      export const turn = () => {
        turns = (turns + 1) % 3;
      };
      export const isOther = () => way !== ${excluded};
    `;

    it("starts once for each way", async () => {
      expectCounts(await checkModel(getSource(0))).toEqual(["success", 6, 8]);
    });

    it.each([1, 2])("rejects an invariant that way %i breaks", async (way) => {
      expect((await checkModel(getSource(way))).status).toBe("invariant-violation");
    });
  });

  describe("takes a check that leaves a RegExp's lastIndex as it was as one that changes nothing", () => {
    const getSource = (read: string) => `
      const words = /[a-z]+/g;
      let text = "";
      export const setText = (value: "one two" | "three") => {
        text = value;
      };
      const read = () => ${read};
      export const isRead = () => read() !== "none";
    `;

    it.each(['text.replace(words, "x")', '(words.test(text), (words.lastIndex = 0), "read")'])(
      "agrees with Node on %s",
      async (read) => {
        expectCounts(await checkModel(getSource(read))).toEqual(["success", 3, 7]);
        expectCounts(await checkModel(getSource(read), "spec.ts", "raw")).toEqual([
          "success",
          3,
          7,
        ]);
      },
    );

    it("stops where the check leaves another lastIndex", async () => {
      const result = await checkModel(getSource("String(words.test(text))"));
      expect(result.message).toContain(
        "tla-ts can't check isRead as a function that changes nothing: its call changes the program's state",
      );
    });

    it("stops where the check reads the last match, which its calls write", async () => {
      const result = await checkModel(getSource('(text.replace(words, "x"), RegExp.lastMatch)'));
      expect(result.message).toContain(
        "tla-ts can't read or set a legacy static property of RegExp",
      );
    });
  });

  describe("counts states that differ only by RegExp's last match as one", () => {
    const steps =
      'let name = "a1";\nlet count = 0;\nexport const add = (by: 0 | 1) => {\n  count = (count + by) % 3;\n};\nexport const holds = () => count < 3 && /^[a-z]/.test(name);\n';

    it.each([
      [
        "test, with a RegExp that the module keeps",
        'const pattern = /^[a-z]+\\d?$/;\nexport const rename = (to: "b" | "a1" | "A2") => {\n  if (pattern.test(to)) name = to;\n};\n',
      ],
      [
        "exec, replace and split",
        'export const rename = (to: "b" | "a1" | "a-1") => {\n  name = to.replace(/-/g, "").split(/x/)[0];\n  if (/\\d/.exec(name)) count = 0;\n};\n',
      ],
      [
        "match with a string, after a match as the module loads",
        'let isLoaded = /x(.)/.test("xy");\nexport const rename = (to: "b" | "a1") => {\n  name = to;\n  isLoaded = to.match("a") !== null;\n};\n',
      ],
    ])("of %s, as Node does", async (_title, rename) => {
      const source = `${steps}${rename}`;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("counts them apart where a step's state keeps the match", async () => {
      const source =
        'const every = /a/g;\nlet hasLetter = false;\nexport const read = (text: "b" | "a1" | "A2") => {\n  hasLetter = text.replace(every, "") !== text;\n};\n';
      expectCounts(await checkModel(source)).toEqual(["success", 2, 7]);
      expectCounts(
        await checkModel(source, "spec.ts", "canonical", ["[WithoutMatch(s) EXCEPT", "[s EXCEPT"]),
      ).toEqual(["success", 3, 10]);
    });
  });

  describe("calls an export that a call builds, by its inferred type's signature", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-built-exports-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (built: string) => `
      let n = 0;
      const incImpl = () => {
        if (n < 3) n += 1;
      };
      const makeInc = () => () => {
        if (n < 3) n += 1;
      };
      const withLog = <T,>(fn: T): T => fn;
      export const inc = ${built};
      export const small = () => n < 2;
    `;

    it.each(["makeInc()", "withLog(incImpl)", "incImpl.bind(null)"])(
      "finds Node's violation where %s builds the action",
      async (built) => {
        const source = getSource(built);
        const path = join(directory, "built.ts");
        writeFileSync(path, source);
        expect(runStepsInNode(path, ["inc", "inc"]).at(-1)).toEqual({ small: false });
        expect((await checkModel(source)).status).toBe("invariant-violation");
      },
    );

    it("fails where a built check throws", async () => {
      const result = await checkModel(`
        let count = 0;
        export function advance() {
          count = 1;
        }
        const makeCheck = () => () => {
          if (count === 1) throw new TypeError("broken");
          return count;
        };
        export const read = makeCheck();
      `);
      expect(result.message).toContain("broken");
    });
  });

  describe("passes undefined to a parameter with a default, as a call without it does", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-default-parameter-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const source = `
      let missed = false;
      function fallback() {
        missed = true;
        return false;
      }
      export function submit(value: boolean = fallback()) {
        if (value) missed = false;
      }
      export const safe = () => !missed;
    `;

    it("finds the violation that Node's call without the argument makes", async () => {
      const path = join(directory, "submit.ts");
      writeFileSync(path, source);
      expect(runStepsInNode(path, ["submit"])).toEqual([{ safe: true }, { safe: false }]);
      expect((await checkModel(source)).status).toBe("invariant-violation");
    });
  });

  describe("calls no function whose parameter has more values than TLC lists", () => {
    const getSource = (thrown: number) =>
      `export const isCode = (codes: [number, number, number, number, number, number, number, number]) => codes.length === 8;\nexport const twice = (n: 0 | 1) => {\n  if ((n as number) === ${thrown}) throw new Error("thrown");\n  return n * 2;\n};\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource(2))).toEqual(["success", 0, 0]);
    });

    it("rejects another result", async () => {
      expect((await checkModel(getSource(1))).status).toBe("assumption-violation");
    });
  });

  describe("calls a function with each set of an object's optional fields", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-optional-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    // A call that throws is one Node's call would throw too, which the check finds.
    const getSource = (most: number) =>
      `export const hold = (options: { size?: 1 | 2; label?: "a" }) => {\n  if (Object.keys(options).length > ${most}) throw new Error("held");\n  return options.label ?? "none";\n};\nexport const size = (options: { size?: 1 | 2 }) => {\n  if ("size" in options && options.size === undefined) throw new Error("undefined");\n  return "size" in options;\n};\n`;
    const innerCheck = (most: number, isExact: boolean) => {
      const project = join(directory, isExact ? "exact" : "loose");
      mkdirSync(project, { recursive: true });
      writeFileSync(
        join(project, "tsconfig.json"),
        JSON.stringify({ compilerOptions: { strict: true, exactOptionalPropertyTypes: isExact } }),
      );
      const path = join(project, `options-${most}.ts`);
      const source = getSource(most);
      writeFileSync(path, source);
      return checkModel(source, path);
    };

    it("agrees with Node where optional fields are exact", async () => {
      expectCounts(await innerCheck(2, true)).toEqual(["success", 0, 0]);
    });

    it("rejects another result", async () => {
      expect((await innerCheck(1, true)).status).toBe("assumption-violation");
    });

    it("calls the function with a field held as undefined where they aren't exact", async () => {
      const result = await innerCheck(2, false);
      expect(result.status).toBe("assumption-violation");
      expect(result.message).toContain('"undefined"');
    });
  });

  describe("calls a function with each BigInt from -3n to 3n", () => {
    const STATE = `let count!: bigint;\nexport const bump = () => {\n  if (count >= 3n) return;\n  count = count + 1n;\n};\nexport const isSmall = () => typeof count === "bigint" && count <= 3n;\n`;
    const getSource = (thrown: string) =>
      `export const half = (n: bigint) => {\n  if ((n as unknown) === 1 || typeof n !== "bigint" || n === ${thrown}) throw new Error("thrown");\n  return n / 2n;\n};\nexport const either = (n: bigint | number) => (typeof n === "bigint" ? n / 2n : n / 2);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("4n"))).toEqual(["success", 0, 0]);
    });

    it("keeps a BigInt in the state, lowered or not", async () => {
      expectCounts(await checkModel(STATE)).toEqual(["deadlock", 7, 10]);
      expectCounts(await checkModel(STATE, "spec.ts", "lowered")).toEqual(["deadlock", 7, 10]);
    });

    it("tells a lowered converter that flips a BigInt", async () => {
      const result = await checkModel(STATE, "spec.ts", "lowered", [
        "(x) == BigInt(BigIntFromInt(x.bigint))",
        "(x) == BigInt(BigIntFromInt(-x.bigint))",
      ]);
      expect(result.message).toContain("the lowered converter differs");
    });

    it("rejects another result", async () => {
      expect((await checkModel(getSource("-3n"))).status).toBe("assumption-violation");
    });

    it("rejects a number in a BigInt's place", async () => {
      const result = await checkModel(getSource("4n"), "spec.ts", "canonical", [
        "BigInt(BigIntFromInt(x.bigint))",
        "IntV(x.bigint)",
      ]);
      expect(result.status).toBe("assumption-violation");
    });
  });

  describe("keeps the entries of a WeakMap that a step can read", () => {
    const getSource = (operator: string) =>
      `const keys = [{}, {}];\nconst cache = new WeakMap<object, number>();\nlet count = 0;\nexport const tick = () => {\n  cache.set({}, count);\n  if (count < 2) {\n    cache.set(keys[count], count);\n    count += 1;\n  }\n};\nexport const isCached = () =>\n  count ${operator} 2 && keys.slice(0, count).every((key, index) => cache.get(key) === index);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["success", 3, 4]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.ts", "compared")).toEqual([
        "success",
        3,
        4,
      ]);
    });
  });

  describe("walks only from the weak collections where a step adds cache entries", () => {
    const getSource = (operator: string) =>
      `const keys = [{ name: "a" }, { name: "b" }, { name: "c" }];\nconst cache = new WeakMap<object, { index: number; key: object }>();\nconst state = { count: 0 };\nconst getReader = () => () => state.count;\nexport const tick = () => {\n  cache.set({}, { index: -1, key: getReader() });\n  if (state.count < 3) {\n    cache.set(keys[state.count], { index: state.count, key: keys[(state.count + 1) % 3] });\n    state.count += 1;\n  }\n};\nexport const peek = () => {\n  cache.set({}, { index: -1, key: getReader() });\n  return state.count;\n};\nexport const isCached = () =>\n  state.count ${operator} 3 && keys.slice(0, state.count).every((key, index) => cache.get(key)?.index === index);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["success", 4, 5]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 4, 4]);
    });

    it("numbers the state as a full walk and ESCanonical do", async () => {
      const result = await checkModel(getSource("<="), "spec.ts", "compared");
      expectCounts(result).toEqual(["success", 4, 5]);
      expect(result.fallbacks.map((fallback) => fallback[0])).toEqual([
        "the start has no walk log",
      ]);
      expect(result.reused).toBeGreaterThan(0);
    });
  });

  describe("walks WeakMap values in the order of the keys' new numbers", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-weak-keys-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (expected: number) => `
      const keys: object[] = [];
      const values = new WeakMap<object, { index: number }>();
      const links = new WeakMap<object, object>();
      export const fill = () => {
        const second = {};
        const first = {};
        keys[0] = first;
        keys[1] = second;
        const left = {};
        const right = {};
        links.set(first, left);
        links.set(second, right);
        values.set(left, { index: 1 });
        values.set(right, { index: 2 });
      };
      const read = (key: object) => values.get(links.get(key) ?? key)?.index;
      export const isLinked = () =>
        keys.length === 0 || (read(keys[0]) === 1 && read(keys[1]) === ${expected});
    `;

    it("revisits the map whose keys the other map reached", async () => {
      const path = join(directory, "linked.ts");
      const source = getSource(2);
      writeFileSync(path, source);
      expect(runStepsInNode(path, ["fill", "fill"])).toEqual([
        { isLinked: true },
        { isLinked: true },
        { isLinked: true },
      ]);
      expectCounts(await checkModel(source, path, "compared")).toEqual(["success", 2, 3]);
    });

    it("rejects another result", async () => {
      const path = join(directory, "wrong.ts");
      const source = getSource(1);
      writeFileSync(path, source);
      expect(runStepsInNode(path, ["fill"])).toEqual([{ isLinked: true }, { isLinked: false }]);
      expectCounts(await checkModel(source, path)).toEqual(["invariant-violation", 2, 2]);
    });
  });

  describe("keeps an async call that waits on a pending promise across a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-held-call-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (captured = "") => `
      const log: string[] = [];
      let release: (() => void) | undefined;
      const wait = async (label: string) => {${captured}
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        log.push(label);
      };
      const makeGarbage = () => {
        let hidden = 0;
        return () => (hidden += 1);
      };
      export const startFirst = () => {
        if (release !== undefined || log.length > 0) return;
        makeGarbage();
        void wait("done");
      };
      export const startLast = () => {
        if (release !== undefined || log.length > 0) return;
        void wait("done");
        makeGarbage();
      };
      export const finish = () => {
        release?.();
        release = undefined;
      };
      export const isDoneOnce = () => log.length <= 1;
    `;

    it("agrees with Node", async () => {
      const path = join(directory, "held.ts");
      writeFileSync(path, getSource());
      expect(runStepsInNode(path, ["startFirst", "startLast", "finish", "startLast"])).toEqual(
        Array.from({ length: 5 }, () => ({ isDoneOnce: true })),
      );
      expectCounts(await checkModel(getSource())).toEqual(["success", 3, 6]);
    });

    it("numbers the waiting call's objects and environments the same in either allocation order", async () => {
      expectCounts(await checkModel(getSource(), "spec.ts", "raw")).toEqual(["success", 5, 8]);
      expectCounts(await checkModel(getSource())).toEqual(["success", 3, 6]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource(), "spec.ts", "compared")).toEqual(["success", 3, 6]);
    });

    it("fails where the walk skips the environments of a suspended call's context", async () => {
      const result = await checkModel(getSource(), "spec.ts", "compared", [
        `[] kind = ${FRAME_ARG_KINDS.indexOf("context")} -> PlainContextRefs(a, r)`,
        `[] kind = ${FRAME_ARG_KINDS.indexOf("context")} -> <<>>`,
      ]);
      expect(result.message).toContain("which is not in the domain of the function");
    });

    it("keeps a call that waits after a declaration, whose result it reads only as a value", async () => {
      const source = getSource("\n        const before = log.length;").replace(
        "log.push(label)",
        "log.push(label + before)",
      );
      expectCounts(await checkModel(source)).toEqual(["success", 3, 6]);
    });

    const bindingSource = getSource()
      .replace("log.push(label);", "")
      .replace(
        "await new Promise<void>",
        "log.push(label);\n        const got = await new Promise<void>",
      );

    it("keeps a call whose last statement waits to initialize a binding with the awaited value", async () => {
      const path = join(directory, "binding.ts");
      writeFileSync(path, bindingSource);
      expect(runStepsInNode(path, ["startFirst", "startLast", "finish", "startLast"])).toEqual(
        Array.from({ length: 5 }, () => ({ isDoneOnce: true })),
      );
      expectCounts(await checkModel(bindingSource, "spec.ts", "compared")).toEqual([
        "success",
        3,
        6,
      ]);
    });

    it("fails where the walk skips the environment of a binding that a call waits to initialize", async () => {
      const result = await checkModel(bindingSource, "spec.ts", "compared", [
        `[] kind = ${FRAME_ARG_KINDS.indexOf("binding")} -> PlainReferenceRefs(a.c.value, r)`,
        `[] kind = ${FRAME_ARG_KINDS.indexOf("binding")} -> PlainMaybeRef(a.c.value.this, r)`,
      ]);
      expect(result.message).toContain("which is not in the domain of the function");
    });

    it("fails where the rename skips the environment of a binding that a call waits to initialize", async () => {
      const result = await checkModel(bindingSource, "spec.ts", "compared", [
        `[] kind = ${FRAME_ARG_KINDS.indexOf("binding")} -> [a EXCEPT !.s = Empty, !.c.value = PlainRenameReference(@, number, r)]`,
        `[] kind = ${FRAME_ARG_KINDS.indexOf("binding")} -> [a EXCEPT !.s = Empty]`,
      ]);
      expect(result.message).toContain("the native canonical form differs");
    });

    const getKeySource = (assign: string) => `
      const box: any = {
        async wait() {
          ${assign.replace("KEY", 'makeKey("a") as unknown as string').replace("LATE", 'await new Promise<string>((resolve) => { release = () => resolve("kept"); })')};
        },
      };
      let release: (() => void) | undefined;
      const makeKey = (name: string) => ({ toString: () => name });
      const isWritten = () => Reflect.ownKeys(box).length > 1;
      export const startFirst = () => {
        if (release !== undefined || isWritten()) return;
        makeKey("unused");
        void box.wait();
      };
      export const startLast = () => {
        if (release !== undefined || isWritten()) return;
        void box.wait();
        makeKey("unused");
      };
      export const finish = () => {
        makeKey("other");
        release?.();
        release = undefined;
      };
      export const isKeyKept = () =>
        Reflect.ownKeys(box).every((key) =>
          typeof key === "symbol" ? key.description === "a" : key === "a" || key === "wait");
    `;

    it.each([
      "this[KEY] = LATE",
      "this[KEY] += LATE",
      "this[KEY] ??= LATE",
      "super[KEY] = LATE",
      'this[Symbol("a")] = LATE',
    ])("keeps the key of a call that waits in %s", async (assign) => {
      const source = getKeySource(assign);
      const path = join(directory, "key.ts");
      writeFileSync(path, source);
      expect(runStepsInNode(path, ["startFirst", "finish", "startLast"])).toEqual(
        Array.from({ length: 4 }, () => ({ isKeyKept: true })),
      );
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(["success", 3, 6]);
    });

    it("finds that a call writes the name of an object key after it waits", async () => {
      const source = getKeySource("this[KEY] = LATE").replace(
        /export const isKeyKept[^]*/,
        'export const isUnwritten = () => !("a" in box);',
      );
      expect((await checkModel(source, "spec.ts", "compared")).status).toBe("invariant-violation");
    });

    it("fails where the walk skips the object key of a waiting assignment", async () => {
      const source = getKeySource("this[KEY] = LATE");
      const result = await checkModel(source, "spec.ts", "compared", [
        String.raw`\o PlainMaybeRef(ref.name, r)`,
        "",
      ]);
      expect(result.message).toContain("which is not in the domain of the function");
    });

    it("fails where the rename skips the object key of a waiting assignment", async () => {
      const source = getKeySource("this[KEY] = LATE");
      const result = await checkModel(source, "spec.ts", "compared", [
        "!.name = PlainRenameMaybe(@, number, r), ",
        "",
      ]);
      expect(result.message).toContain("the native canonical form differs");
    });
  });

  describe("starts a service's exported async calls and completes their requests in any order", () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "tla-ts-service-")));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    mkdirSync(join(directory, "src"));
    copyFileSync(join(SERVICE, "store.ts"), join(directory, "store.ts"));
    const getRuns = (
      cancel: string,
      invariant: string,
    ) => `import { isCompletedKept, select, update, updateUnless } from "../store.ts";
export const cancel = async (id: "a") => {
  ${cancel}
};
export const complete = async (id: "a") => {
  await update(id, "completed");
};
${invariant}`;
    const racing = `const status = await select(id);
  if (status === "completed") throw new Error("The run is already complete");
  await update(id, "cancelling");`;
    const checkRuns = (source: string, options: ServiceOptions = {}) => {
      writeFileSync(join(directory, "src", "runs.ts"), source);
      return checkModel(
        'export * as runs from "./runs.ts";\n',
        join(directory, "src", "tla-ts-service.ts"),
        "compared",
        undefined,
        undefined,
        options.isStrict ?? false,
        options.calls ?? 2,
      );
    };
    const checkService = (cancel: string, options: ServiceOptions = {}) =>
      checkRuns(
        getRuns(
          cancel,
          options.invariant ?? "export const staysCompleted = () => isCompletedKept();\n",
        ),
        options,
      );
    const ioUrl = `data:text/javascript,${encodeURIComponent(IO_MODEL)}`;
    const runsUrl = pathToFileURL(join(directory, "src", "runs.ts")).href;
    const runScript = <Result>(body: string): Result =>
      JSON.parse(
        spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `import { registerHooks } from "node:module";
registerHooks({ resolve: (specifier, context, next) => specifier === "tla-ts:io" ? { url: ${JSON.stringify(ioUrl)}, shortCircuit: true } : next(specifier, context) });
const io = await import(${JSON.stringify(ioUrl)});
${body}`,
          ],
          { encoding: "utf8" },
        ).stdout,
      );
    const runInNode = (steps: (["start", string] | ["complete", number])[]): NodeRun => {
      const script = `const runs = await import(${JSON.stringify(runsUrl)});
const store = await import(${JSON.stringify(pathToFileURL(join(directory, "store.ts")).href)});
const seen = [];
const results = [];
for (const [kind, step] of ${JSON.stringify(steps)}) {
  if (kind === "start") runs[step]("a").then((value) => results.push(\`runs.\${step}("a") returns \${value}\`), (error) => results.push(\`runs.\${step}("a") throws \${error.message}\`));
  else io.complete(step);
  await new Promise((resolve) => setImmediate(resolve));
  seen.push(io.getLabels());
}
const holds = runs.staysCompleted?.();
const read = store.select("a");
io.complete(io.getLabels().length - 1);
console.log(JSON.stringify({ seen, results, status: await read, holds }));`;
      return runScript<NodeRun>(script);
    };
    const getOutcome = (run: NodeRun) => ({ results: run.results.toSorted(), status: run.status });
    const orders: (["start", string] | ["complete", number])[][] = [
      [
        ["start", "cancel"],
        ["complete", 0],
        ["complete", 0],
        ["start", "complete"],
        ["complete", 0],
      ],
      [
        ["start", "complete"],
        ["complete", 0],
        ["start", "cancel"],
        ["complete", 0],
      ],
    ];
    const getTraceTexts = (labels: string[]) =>
      `<<${labels.map((label) => JSON.stringify(label)).join(", ")}>>`;

    it("finds the trace where cancel reads running, complete writes completed, then cancel writes cancelling", async () => {
      const result = await checkService(racing);
      expect(result.status).toBe("invariant-violation");
      const trace = [
        [],
        ["select a"],
        ["select a", "update a completed"],
        ["update a completed", "update a cancelling"],
        ["update a cancelling"],
        [],
      ];
      expect(result.trace?.map((state) => state.openRequests)).toEqual(trace.map(getTraceTexts));
      expect(
        runInNode([
          ["start", "cancel"],
          ["start", "complete"],
          ["complete", 0],
          ["complete", 0],
          ["complete", 0],
        ]),
      ).toEqual({
        seen: trace.slice(1),
        results: ['runs.complete("a") returns undefined', 'runs.cancel("a") returns undefined'],
        status: "cancelling",
        holds: false,
      });
    });

    it("reports the same trace with no invariant, as no order of the calls run one at a time gives its results and state", async () => {
      const result = await checkService(racing, { invariant: "", calls: 1 });
      expect([result.status, result.name]).toEqual(["invariant-violation", "Linearizable"]);
      const racingRun = runInNode([
        ["start", "cancel"],
        ["start", "complete"],
        ["complete", 0],
        ["complete", 0],
        ["complete", 0],
      ]);
      expect(
        result.trace?.map((state) => [state.openRequests, state.running, state.returned]),
      ).toEqual(
        [[], ...racingRun.seen].map((labels, index) => [
          getTraceTexts(labels),
          getTraceTexts(
            [[], ["cancel"], ["cancel", "complete"], ["cancel", "complete"], ["cancel"], []][
              index
            ].map((name) => `runs.${name}("a")`),
          ),
          getTraceTexts(
            index === 4 ? [racingRun.results[0]] : index === 5 ? [racingRun.results[1]] : [],
          ),
        ]),
      );
      expect(getOutcome(racingRun)).toEqual({
        results: ['runs.cancel("a") returns undefined', 'runs.complete("a") returns undefined'],
        status: "cancelling",
      });
      expect(orders.map((order) => getOutcome(runInNode(order)))).toEqual([
        {
          results: ['runs.cancel("a") returns undefined', 'runs.complete("a") returns undefined'],
          status: "completed",
        },
        {
          results: [
            'runs.cancel("a") throws The run is already complete',
            'runs.complete("a") returns undefined',
          ],
          status: "completed",
        },
      ]);
    });

    it("passes with no invariant where cancel checks and writes in one request, whose runs each give what an order gives", async () => {
      expectCounts(
        await checkService(`await updateUnless(id, "cancelling", "completed");`, {
          invariant: "",
          calls: 1,
        }),
      ).toEqual(["success", 19, 60]);
      const sequential = [
        runInNode([
          ["start", "cancel"],
          ["complete", 0],
          ["start", "complete"],
          ["complete", 0],
        ]),
        runInNode([
          ["start", "complete"],
          ["complete", 0],
          ["start", "cancel"],
          ["complete", 0],
        ]),
      ].map(getOutcome);
      for (const first of [0, 1]) {
        expect(sequential).toContainEqual(
          getOutcome(
            runInNode([
              ["start", "cancel"],
              ["start", "complete"],
              ["complete", first],
              ["complete", 0],
            ]),
          ),
        );
      }
    });

    const getSharedRead = (shared: string, alone: string) => `import { request } from "tla-ts:io";
let running = 0;
export const read = async () => {
  running += 1;
  await request("read", () => {});
  const isShared = running > 1;
  running -= 1;
  return isShared ? ${shared} : ${alone};
};
`;

    it.each([
      ['"1.5"', "1.5", '"1.5"'],
      ["1.5", '"1.5"', "1.5"],
      ['"NaN"', "NaN", '"NaN"'],
      ["-0", "0", "-0"],
      ['"1.6"', "1.5", '"1.6"'],
    ])(
      "reports overlapping calls that return %s where one alone returns %s",
      async (shared, alone, shown) => {
        const result = await checkRuns(getSharedRead(shared, alone));
        expect([result.status, result.name]).toEqual(["invariant-violation", "Linearizable"]);
        expect(result.trace?.at(-1)?.returned).toBe(
          `<<${JSON.stringify(`runs.read() returns ${shown}`)}>>`,
        );
        expect(
          runScript(`const { read } = await import(${JSON.stringify(runsUrl)});
const overlapping = [read(), read()];
io.complete(0);
io.complete(0);
const [first, last] = await Promise.all(overlapping);
const alone = read();
io.complete(0);
console.log(JSON.stringify([Object.is(first, ${shared}), Object.is(last, ${alone}), Object.is(await alone, ${alone})]));`),
        ).toEqual([true, true, true]);
      },
    );

    it.each(["1.5", "NaN", "2 ** 40"])("passes where every call returns %s", async (value) => {
      expect((await checkRuns(getSharedRead(value, value))).status).toBe("success");
    });

    it("reports a result that no order of the calls gives while a call still runs", async () => {
      const result = await checkRuns(`import { request } from "tla-ts:io";
let isBusy = false;
export const work = async () => {
  isBusy = true;
  await request("work", () => {});
  isBusy = false;
};
export const isWorking = async () => isBusy;
`);
      expect([result.status, result.name]).toEqual(["invariant-violation", "Linearizable"]);
      expect(result.trace?.map((state) => [state.running, state.returned])).toEqual([
        ["<<>>", "<<>>"],
        ['<<"runs.work()">>', "<<>>"],
        ['<<"runs.work()">>', '<<"runs.isWorking() returns TRUE">>'],
      ]);
      expect(
        runScript(`const concurrent = await import(${JSON.stringify(`${runsUrl}?concurrent`)});
concurrent.work();
const whileWorking = await concurrent.isWorking();
io.complete(0);
const alone = await (await import(${JSON.stringify(`${runsUrl}?alone`)})).isWorking();
const after = await import(${JSON.stringify(`${runsUrl}?after`)});
const working = after.work();
io.complete(0);
await working;
console.log(JSON.stringify([whileWorking, alone, await after.isWorking()]));`),
      ).toEqual([true, false, false]);
    });

    it("checks a service whose only functions are checks", async () => {
      const isOk = await checkRuns("export const isOk = () => true;\n");
      expectCounts(isOk).toEqual(["success", 0, 0]);
      const isNotOk = await checkRuns("export const isOk = () => false;\n");
      expect(isNotOk.name, isNotOk.message).toBe("runs_isOk");
    });

    describe("calls a service's sync function as a call that returns in the step it starts", () => {
      const getBump = (bound: number) =>
        `let n = 0;\nexport const bump = () => {\n  if (n < 2) n += 1;\n};\nexport const isSmall = () => n <= ${bound};\n`;
      const runBumps = (name: string) =>
        runScript<boolean[]>(`const runs = await import(${JSON.stringify(`${runsUrl}?${name}`)});
const holds = [runs.isSmall()];
for (let index = 0; index < 3; index++) {
  runs.bump();
  holds.push(runs.isSmall());
}
console.log(JSON.stringify(holds));`);

      it("agrees with Node", async () => {
        const result = await checkRuns(getBump(2));
        expect([result.status, result.message]).toEqual(["success", undefined]);
        expect(runBumps("two")).toEqual([true, true, true, true]);
      });

      it("rejects another result", async () => {
        const result = await checkRuns(getBump(1));
        expect([result.status, result.name]).toEqual(["invariant-violation", "runs_isSmall"]);
        expect(result.trace?.map((state) => [state.running, state.returned])).toEqual([
          ["<<>>", "<<>>"],
          ["<<>>", '<<"runs.bump() returns undefined">>'],
          ["<<>>", '<<"runs.bump() returns undefined">>'],
        ]);
        expect(runBumps("one")).toEqual([true, true, false, false]);
      });

      it.each([
        ["sync", ""],
        ["async", "async "],
      ])("reports what a %s function throws as the call's result", async (_value, modifier) => {
        const result = await checkRuns(
          `let calls = 0;\nexport const fail = ${modifier}() => {\n  calls += 1;\n  throw new Error("boom");\n};\nexport const isUncalled = () => calls === 0;\n`,
        );
        expect([result.status, result.name]).toEqual(["invariant-violation", "runs_isUncalled"]);
        expect(result.trace?.map((state) => state.returned)).toEqual([
          "<<>>",
          '<<"runs.fail() throws Error: boom">>',
        ]);
      });
    });

    it("passes where cancel checks and writes in one request", async () => {
      expectCounts(
        await checkService(`await updateUnless(id, "cancelling", "completed");`),
      ).toEqual(["success", 191, 885]);
    });

    it("starts at most the given number of calls of each function at once", async () => {
      expectCounts(await checkService(racing, { calls: 1 })).toEqual([
        "invariant-violation",
        23,
        44,
      ]);
      expectCounts(await checkService(racing, { calls: 2 })).toEqual([
        "invariant-violation",
        118,
        184,
      ]);
    });

    describe("shows the variables of a service's modules in a trace", () => {
      const getLast = (trace: readonly Record<string, string>[] | undefined) => trace?.at(-1);

      it("names each by its module, where two increments leave one, as in Node", async () => {
        const result = await checkRuns(`import { request } from "tla-ts:io";
let stored = 0;
export const increment = async () => {
  const value = await request("read", () => stored);
  if (value >= 2) return;
  await request(\`write \${value + 1}\`, () => {
    stored = value + 1;
  });
};
export const getStored = () => \`stored \${stored}\`;
`);
        expect([result.status, result.name]).toEqual(["invariant-violation", "Linearizable"]);
        expect(getLast(result.trace)?.["runs.stored"]).toBe("1");
        expect(
          runScript<string>(`const runs = await import(${JSON.stringify(runsUrl)});
const settle = () => new Promise((resolve) => setImmediate(resolve));
const calls = [runs.increment(), runs.increment()];
await settle();
for (let index = 0; index < 4; index++) {
  io.complete(0);
  await settle();
}
await Promise.all(calls);
console.log(JSON.stringify(runs.getStored()));`),
        ).toBe("stored 1");
      });

      it("names two modules of one base name by their paths", async () => {
        mkdirSync(join(directory, "lib"), { recursive: true });
        writeFileSync(
          join(directory, "lib", "runs.ts"),
          "export const seen = new Set<string>();\nconst limit = 3;\nexport const isFull = () => seen.size === limit;\n",
        );
        const result = await checkRuns(`import { seen } from "../lib/runs.ts";
let count = 0;
export const add = async () => {
  if (count === 1) return;
  count += 1;
  seen.add("one");
};
export const isEmpty = () => count === 0;
`);
        expect([result.status, result.name]).toEqual(["invariant-violation", "runs_isEmpty"]);
        expect(
          result.trace?.map((state) => [state["runs.count"], state["../lib/runs.seen"]]),
        ).toEqual([
          ["0", "{}"],
          ["1", '{"one"}'],
        ]);
        expect(Object.keys(getLast(result.trace) ?? {})).not.toContain("../lib/runs.limit");
      });

      it("shows the fields of a constant instance of the service's own class, as in Node", async () => {
        mkdirSync(join(directory, "lib"), { recursive: true });
        writeFileSync(
          join(directory, "lib", "box.ts"),
          "export class Box {\n  count = 0;\n  items: number[] = [];\n  add(item: number) {\n    this.count += item;\n    this.items.push(item);\n  }\n}\n",
        );
        const result = await checkRuns(`import { Box } from "../lib/box.ts";
const box = new Box();
const started = new Date(0);
export const add = async () => {
  if (box.count < 4) box.add(2);
};
export const isSmall = () => box.count < 4 && started.getTime() === 0;
export const getFields = () => JSON.stringify({ count: box.count, items: box.items });
`);
        expect([result.status, result.name]).toEqual(["invariant-violation", "runs_isSmall"]);
        expect(result.trace?.map((state) => state["runs.box"])).toEqual([
          "[count |-> 0, items |-> <<>>]",
          "[count |-> 2, items |-> <<2>>]",
          "[count |-> 4, items |-> <<2, 2>>]",
        ]);
        expect(Object.keys(getLast(result.trace) ?? {})).not.toContain("runs.started");
        expect(
          runScript<string[]>(`const runs = await import(${JSON.stringify(`${runsUrl}?box`)});
const fields = [runs.getFields()];
for (let index = 0; index < 2; index++) {
  await runs.add();
  fields.push(runs.getFields());
}
console.log(JSON.stringify(fields));`).map((fields): unknown => JSON.parse(fields)),
        ).toEqual([
          { count: 0, items: [] },
          { count: 2, items: [2] },
          { count: 4, items: [2, 2] },
        ]);
      });

      it("shows a value that TLA+ can't hold as Node's util.inspect does", async () => {
        const result = await checkRuns(`let count = 0;
const cyclic: { self?: unknown } = {};
let mixed = new Set<unknown>([1, "a"]);
let large = 1n;
export const step = async () => {
  if (count === 1) return;
  count += 1;
  cyclic.self = cyclic;
};
export const isStart = () => count === 0 || mixed.size === 0 || large === 0n;
`);
        expect([result.status, result.name]).toEqual(["invariant-violation", "runs_isStart"]);
        expect(getLast(result.trace)).toEqual({
          openRequests: "<<>>",
          running: "<<>>",
          returned: '<<"runs.step() returns undefined">>',
          "runs.count": "1",
          "runs.cyclic": '"{ self: [Circular] }"',
          "runs.mixed": `"Set(2) { 1, 'a' }"`,
          "runs.large": '"1n"',
        });
      });

      it("shows a Set's elements and a Map's keys that have one TLA+ value apart, as Node's util.inspect does", async () => {
        mkdirSync(join(directory, "lib"), { recursive: true });
        writeFileSync(
          join(directory, "lib", "held.ts"),
          "export const seen = new Set<unknown>([NaN]);\nexport const counts = new Map<unknown, number>([[NaN, 1]]);\n",
        );
        const result = await checkRuns(`import { counts, seen } from "../lib/held.ts";
export const step = async () => {
  seen.add("NaN");
  counts.set("NaN", 2);
};
export const isStart = () => seen.size === 1 && counts.size === 1;
`);
        expect([result.status, result.name]).toEqual(["invariant-violation", "runs_isStart"]);
        const last = getLast(result.trace);
        expect([last?.["held.seen"], last?.["held.counts"]]).toEqual(
          runScript<string[]>(`import { inspect } from "node:util";
const runs = await import(${JSON.stringify(`${runsUrl}?apart`)});
const held = await import(${JSON.stringify(new URL("../lib/held.ts", runsUrl).href)});
await runs.step();
console.log(JSON.stringify([inspect(held.seen), inspect(held.counts)]));`).map((shown) =>
            JSON.stringify(shown),
          ),
        );
      });
    });

    it("names the export in a stop on an invariant that writes state", async () => {
      const result = await checkRuns(
        'import { request } from "tla-ts:io";\nlet reads = 0;\nexport const read = () => request("read", () => reads);\nexport const isSmall = () => {\n  reads += 1;\n  return reads < 5;\n};\n',
      );
      expect(result.message).toContain(
        "tla-ts can't check runs.isSmall as a function that changes nothing: its call changes the program's state",
      );
    });

    it("tells apart concurrent calls with the same arguments", async () => {
      const result = await checkRuns(`import { request } from "tla-ts:io";
let stored = 0;
let fetched: number | undefined;
let isStaleServed = false;
export const write = async () => {
  stored = 1;
};
export const read = async () => {
  if (fetched !== undefined && !isStaleServed) {
    isStaleServed = true;
    return fetched;
  }
  fetched = stored;
  const fresh = await request("fetch", () => stored);
  fetched = undefined;
  isStaleServed = false;
  return fresh;
};
`);
      expect([result.status, result.name]).toEqual(["invariant-violation", "Linearizable"]);
      expect(
        runScript<string[]>(`const runs = await import(${JSON.stringify(runsUrl)});
const results = [];
const settle = () => new Promise((resolve) => setImmediate(resolve));
const complete = async (label) => {
  io.complete(io.getLabels().indexOf(label));
  await settle();
};
runs.read().then((value) => results.push(\`first read returns \${value}\`));
runs.write().then(() => results.push("write returns"));
await settle();
runs.read().then((value) => results.push(\`second read returns \${value}\`));
await settle();
await complete("fetch");
const alone = runs.read();
await settle();
await complete("fetch");
results.push(\`a read alone returns \${await alone}\`);
console.log(JSON.stringify(results));`),
      ).toEqual([
        "write returns",
        "second read returns 0",
        "first read returns 1",
        "a read alone returns 1",
      ]);
    });

    const getBooking = (
      sequential: string,
      concurrent: string,
    ) => `import { request } from "tla-ts:io";
class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
let isTaken = false;
export const book = async () => {
  if (await request("is taken", () => isTaken)) throw ${sequential};
  await request("take", () => {
    if (isTaken) throw ${concurrent};
    isTaken = true;
  });
  return "booked";
};
`;
    const compareRejections = () =>
      runScript(`const { isDeepStrictEqual } = await import("node:util");
const runs = await import(${JSON.stringify(runsUrl)});
const settle = () => new Promise((resolve) => setImmediate(resolve));
const complete = async (label) => {
  io.complete(io.getLabels().indexOf(label));
  await settle();
};
const first = runs.book();
const second = runs.book().catch((error) => error);
await settle();
await complete("is taken");
await complete("is taken");
await complete("take");
await complete("take");
const alone = runs.book().catch((error) => error);
await settle();
await complete("is taken");
const concurrent = await second;
const sequential = await alone;
console.log(JSON.stringify([await first, concurrent.message === sequential.message, isDeepStrictEqual(concurrent, sequential)]));`);

    it("compares the fields of an error that a call rejects with", async () => {
      const result = await checkRuns(
        getBooking('new HttpError(409, "seat taken")', 'new HttpError(500, "seat taken")'),
      );
      expect([result.status, result.name]).toEqual(["invariant-violation", "Linearizable"]);
      expect(compareRejections()).toEqual(["booked", true, false]);
    });

    it.each([
      ["a number and its string", "1.5", "'1.5'"],
      ["a zero's sign", "-0", "0"],
    ])(
      "tells apart the primitives that calls reject with by %s",
      async (_what, sequential, concurrent) => {
        const result = await checkRuns(getBooking(sequential, concurrent));
        expect([result.status, result.name]).toEqual(["invariant-violation", "Linearizable"]);
        expect(compareRejections()).toEqual(["booked", true, false]);
      },
    );

    it.each([
      [
        "a message that reads like a field",
        "new Error('full [code |-> 1]')",
        "Object.assign(new Error('full'), { code: 1 })",
        false,
      ],
      [
        "a message that reads like fields before a message",
        "new Error('[code |-> 1]: full')",
        "Object.assign(new Error('full'), { code: 1 })",
        false,
      ],
      [
        "a property's name that reads like two fields",
        "Object.assign(new Error('full'), { 'a |-> 1, b': 2 })",
        "Object.assign(new Error('full'), { a: 1, b: 2 })",
        true,
      ],
      [
        "a string that reads like two fields",
        "Object.assign(new Error('full'), { a: 'x\", b |-> \"y' })",
        "Object.assign(new Error('full'), { a: 'x', b: 'y' })",
        true,
      ],
      [
        "a class name that reads like a message",
        "new (class extends Error { static name = 'Error: full'; })('now')",
        "new Error('full: now')",
        false,
      ],
      [
        "whether a loop lists the message",
        "new Error('full')",
        "Object.defineProperty(new Error('full'), 'message', { enumerable: true })",
        true,
      ],
    ])(
      "tells apart the errors that calls reject with by %s",
      async (_what, sequential, concurrent, hasSameMessage) => {
        const result = await checkRuns(getBooking(sequential, concurrent));
        expect([result.status, result.name]).toEqual(["invariant-violation", "Linearizable"]);
        expect(compareRejections()).toEqual(["booked", hasSameMessage, false]);
      },
    );

    it("stops where an error that a call rejects with has a message that isn't a string", async () => {
      const result = await checkRuns(
        getBooking(
          "Object.assign(new Error('full'), { message: 5 })",
          "Object.assign(new Error('full'), { message: '5' })",
        ),
      );
      expect(result.message).toContain(
        "tla-ts can't compare what runs.book() throws: its Error has a message that isn't a string",
      );
      expect(compareRejections()).toEqual(["booked", false, false]);
    });

    it("passes where the errors that calls reject with are equal", async () => {
      const result = await checkRuns(
        getBooking('new HttpError(409, "seat taken")', 'new HttpError(409, "seat taken")'),
      );
      expect(result.status).toBe("success");
      expect(compareRejections()).toEqual(["booked", true, true]);
    });

    it.each([
      [
        "a fraction",
        "code",
        "Object.assign(new Error('taken'), { code: 1.5 })",
        "Object.assign(new Error('taken'), { code: '1.5' })",
      ],
      [
        "a zero's sign",
        "code",
        "Object.assign(new Error('taken'), { code: -0 })",
        "Object.assign(new Error('taken'), { code: 0 })",
      ],
      [
        "an array",
        "seats",
        "Object.assign(new Error('taken'), { seats: [1] })",
        "Object.assign(new Error('taken'), { seats: new Set([1]) })",
      ],
      [
        "the cause",
        "cause",
        "new Error('taken', { cause: 'sold' })",
        "new Error('taken', { cause: 'held' })",
      ],
    ])(
      "stops where the errors that calls reject with differ in %s, which it doesn't compare",
      async (_what, property, sequential, concurrent) => {
        const result = await checkRuns(getBooking(sequential, concurrent));
        expect(result.message).toContain(
          `tla-ts can't compare what runs.book() throws: its Error has the property ${property}, and tla-ts compares only enumerable properties that hold a string, a boolean, an integer, null or undefined`,
        );
        expect(compareRejections()).toEqual(["booked", true, false]);
      },
    );

    const faulting = `const status = ((await select(id)) as unknown as { status: string }).status.length;
  if (status === 0) await update(id, "cancelling");`;

    it("stops on a fault that a call rejects with", async () => {
      const result = await checkService(faulting);
      expect(result.message).toContain(
        "TypeError: Cannot read properties of undefined (reading 'length')",
      );
    });

    it("stops on any rejection where it checks strictly", async () => {
      const result = await checkService(racing, { isStrict: true });
      expect(result.message).toContain("The run is already complete");
    });

    const getPoller = (isStopping: string) => `import { request } from "tla-ts:io";
let isStarted = false;
let phase = 0;
const loop = (): void => {
  if (${isStopping}) return;
  void request("tick", () => {
    phase = (phase + 1) % 3;
  }).then(loop);
};
export const start = async () => {
  if (isStarted) return "already";
  isStarted = true;
  loop();
  return "started";
};
`;

    it("stops where a call run alone leaves work running that never finishes", async () => {
      const result = await checkRuns(getPoller("false"));
      expect(result.message).toContain(
        "tla-ts can't compare runs.start() with a run of it alone: run alone, it leaves work running that never finishes",
      );
      expect(
        runScript<[string, string[][]]>(`const runs = await import(${JSON.stringify(runsUrl)});
const value = await runs.start();
const seen = [];
for (let tick = 0; tick < 3; tick += 1) {
  seen.push(io.getLabels());
  io.complete(0);
  await new Promise((resolve) => setImmediate(resolve));
}
console.log(JSON.stringify([value, seen]));`),
      ).toEqual(["started", [["tick"], ["tick"], ["tick"]]]);
    });

    it("passes where a call's work goes on after it returns and then finishes", async () => {
      expect((await checkRuns(getPoller("phase === 2"))).status).toBe("success");
    });

    it("names the module that throws as the service loads", async () => {
      const result = await checkService(
        `${racing}\n};\nthrow new Error("boom");\nexport const unused = () => {`,
      );
      expect(result.message).toContain(
        `tla-ts can't load the service: ${realpathSync(join(directory, "src", "runs.ts"))} throws boom`,
      );
    });
  });

  describe("keeps a generator suspended at a yield across a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-held-generator-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (limit: number) => `
      function* once(value: number) {
        return (yield value) as number;
      }
      const made: Generator<number, number, number>[] = [];
      let seen = 0;
      export const make = () => {
        if (made.length === 0) made.push(once(1), once(2));
      };
      export const next = () => {
        if (made.length > 0 && seen < 3) seen += made[seen % 2].next(seen).value;
      };
      export const isSmall = () => seen <= ${limit};
    `;

    it("agrees with Node", async () => {
      const path = join(directory, "generator.ts");
      writeFileSync(path, getSource(4));
      expect(runStepsInNode(path, ["make", "next", "next", "next"])).toEqual(
        Array.from({ length: 5 }, () => ({ isSmall: true })),
      );
      expectCounts(await checkModel(getSource(4), "spec.ts", "compared")).toEqual([
        "deadlock",
        4,
        4,
      ]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource(2), "spec.ts", "compared")).toEqual([
        "invariant-violation",
        4,
        4,
      ]);
    });
  });

  describe("keeps a generator suspended at a yield in a block of more than 64 statements", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-held-block-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (count: number, limit: number) => `
      let seen = 0;
      function* run(): Generator<number, number, number> {
        ${"seen = 1;\n".repeat(count)}
        seen += yield seen;
        return seen;
      }
      let iterator: Generator<number, number, number> | undefined;
      export const start = () => {
        if (iterator !== undefined) return;
        iterator = run();
        iterator.next();
      };
      export const send = () => {
        if (iterator !== undefined && seen === 1) iterator.next(2);
      };
      export const isSmall = () => seen <= ${limit};
    `;

    const counts = [64, 200];

    it.each(counts)("agrees with Node after %i statements", async (count) => {
      const path = join(directory, `after${count}.ts`);
      writeFileSync(path, getSource(count, 3));
      expect(runStepsInNode(path, ["start", "send", "send"])).toEqual(
        Array.from({ length: 4 }, () => ({ isSmall: true })),
      );
      expectCounts(await checkModel(getSource(count, 3), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });

    it.each(counts)("rejects another result after %i statements", async (count) => {
      expectCounts(await checkModel(getSource(count, 2), "spec.ts", "compared")).toEqual([
        "invariant-violation",
        3,
        3,
      ]);
    });
  });

  describe("checks a list of objects past the first 512 states, which share equal objects", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-shared-objects-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (most: number) => `
      const holder = { kept: 0 };
      const seen = new WeakSet<object>([holder]);
      let items: { value: number; tail: { value: number } }[] = [];
      export const add = (value: 0 | 1 | 2) => {
        if (items.length < 5) items = [...items, { value, tail: { value: value + 1 } }];
      };
      export const change = () => {
        if (items.length === 5) items[0].tail.value = 9;
      };
      export const isSmall = () =>
        seen.has(holder) && items.reduce((sum, item) => sum + item.tail.value, 0) <= ${most};
    `;

    it.each([
      [21, true, "success"],
      [20, false, "invariant-violation"],
    ])("agrees with Node on a sum of at most %i", async (most, isSmall, status) => {
      const path = join(directory, `most${most}.ts`);
      writeFileSync(path, getSource(most));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          "const { add, change, isSmall } = await import(process.argv[1]);\nfor (let count = 0; count < 5; count++) add(2);\nchange();\nconsole.log(isSmall());",
          pathToFileURL(path).href,
        ],
        { encoding: "utf8" },
      );
      expect(node.stdout.trim()).toBe(String(isSmall));
      const result = await checkModel(getSource(most), "spec.ts", "compared");
      expect(result.status, result.message).toBe(status);
      if (isSmall) expect(result.distinct).toBe(1 + 3 + 9 + 27 + 81 + 243 + 243);
    });
  });

  describe("keeps a generator suspended at a yield among the operands it evaluated first", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-held-operands-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (statement: string, limit = 3) => `
      const append = (list: number[], item: number) => [...list, item];
      const appendLast = (...parts: (number[] | number)[]) => [...(parts[0] as number[]), parts[1] as number];
      const merge = (pair: { list: number[]; item: number }) => [...pair.list, pair.item];
      let seen: number[] = [];
      function* run(): Generator<number, never, number> {
        while (true) ${statement};
      }
      let iterator: Generator<number, never, number> | undefined;
      export const start = () => {
        if (iterator !== undefined) return;
        iterator = run();
        iterator.next(0);
      };
      export const send = (value: 1 | 2) => {
        if (iterator !== undefined && seen.length < 3) iterator.next(value);
      };
      export const isSmall = () => seen.length <= ${limit};
    `;
    const statements = {
      spread: "seen = [...seen, yield seen.length]",
      argument: "seen = append(seen, yield seen.length)",
      method: "seen = [...seen].concat(yield seen.length)",
      spreadArgument: "seen = appendLast(...[[...seen]], yield seen.length)",
      object: "seen = merge({ list: seen, item: yield seen.length })",
      template: "seen = [...seen, Number(`${seen.length}${yield seen.length}`)]",
    };
    const getArm = (kind: FrameArg, body: string) =>
      `[] kind = ${FRAME_ARG_KINDS.indexOf(kind)} -> ${body}`;

    it.each(Object.entries(statements))(
      "agrees with Node where the yield is in %s",
      async (name, statement) => {
        const path = join(directory, `${name}.ts`);
        writeFileSync(path, getSource(statement));
        expect(runStepsInNode(path, ["start", "send", "send", "send", "send"])).toEqual(
          Array.from({ length: 6 }, () => ({ isSmall: true })),
        );
        expectCounts(await checkModel(getSource(statement), "spec.ts", "compared")).toEqual([
          "deadlock",
          16,
          16,
        ]);
      },
    );

    it("rejects another result", async () => {
      expectCounts(
        await checkModel(getSource(statements.spread, 2), "spec.ts", "compared"),
      ).toEqual(["invariant-violation", 9, 9]);
    });

    it.each([
      [
        "list",
        getArm("list", "PlainValueRefs(a.c.value, r)"),
        getArm("list", "<<>>"),
        statements.spreadArgument,
      ],
      [
        "callee",
        getArm("callee", "PlainMaybeRef(a.c.value.f, r) \\o PlainMaybeRef(a.c.value.this, r)"),
        getArm("callee", "PlainMaybeRef(a.c.value.f, r)"),
        statements.method,
      ],
    ] as const)(
      "fails where the walk skips the objects of a %s capture",
      async (_kind, walk, skipped, statement) => {
        const result = await checkModel(getSource(statement), "spec.ts", "compared", [
          walk,
          skipped,
        ]);
        expect(result.message).toContain("which is not in the domain of the function");
      },
    );

    it.each([
      [
        "index",
        getArm("index", "[a EXCEPT !.s = Empty]"),
        getArm("index", "a"),
        "{ const [next = [...seen, yield seen.length]] = []; seen = next; }",
      ],
      [
        "list",
        "!.c.value = PlainRenameValues(@, number, r)]",
        "!.c.value = @]",
        statements.spreadArgument,
      ],
      [
        "callee",
        "!.c.value.this = PlainRenameMaybe(@, number, r)]",
        "!.c.value.this = @]",
        statements.method,
      ],
    ] as const)(
      "fails where the rename skips a %s capture",
      async (_kind, rename, skipped, statement) => {
        const result = await checkModel(getSource(statement), "spec.ts", "compared", [
          rename,
          skipped,
        ]);
        expect(result.message).toContain("the native canonical form differs");
      },
    );
  });

  describe("keeps a generator paused in a loop after a declaration", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-held-loop-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (pause: string) => `
      function* count() {
        let n = 0;
        while (true) {
          ${pause}
          n += 1;
        }
      }
      let counter: Generator<number> | undefined;
      let bumped = 0;
      let seen = -1;
      export const start = () => {
        if (counter === undefined) {
          counter = count();
          seen = counter.next().value as number;
        }
      };
      export const bump = () => {
        bumped = 1;
      };
      export const next = () => {
        if (counter !== undefined && seen < 1) seen = counter.next().value as number;
      };
      export const isSmall = () => seen <= 1;
    `;

    it("agrees with Node", async () => {
      const source = getSource("yield n;");
      const path = join(directory, "count.ts");
      writeFileSync(path, source);
      expect(runStepsInNode(path, ["start", "bump", "next", "next"])).toEqual(
        Array.from({ length: 5 }, () => ({ isSmall: true })),
      );
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(["success", 6, 11]);
    });

    it("merges the states that differ only in the state a paused statement list left behind", async () => {
      const source = getSource("const [_sent = yield n] = [];");
      expectCounts(await checkModel(source, "spec.ts", "raw")).toEqual(["success", 8, 14]);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(["success", 6, 11]);
    });
  });

  describe("checks a model that sleeps on a promise that setTimeout resolves", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-sleep-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (expected: string) => `let order = "";
let isDone = false;
export const run = async () => {
  if (isDone) return;
  isDone = true;
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  await sleep(0);
  order += "slept";
};
export const isSleptAfterRun = () => !isDone || ${expected};
`;

    it("agrees with Node once the timer has fired", async () => {
      const path = join(directory, "spec.ts");
      writeFileSync(path, getSource('["", "slept"].includes(order)'));
      expect(runStepsInNode(path, ["run"])).toEqual([
        { isSleptAfterRun: true },
        { isSleptAfterRun: true },
      ]);
      expectCounts(await checkModel(getSource('["", "slept"].includes(order)'))).toEqual([
        "deadlock",
        3,
        3,
      ]);
      writeFileSync(path, getSource('order === ""'));
      expect(runStepsInNode(path, ["run"])).toEqual([
        { isSleptAfterRun: true },
        { isSleptAfterRun: false },
      ]);
      const wrong = await checkModel(getSource('order === ""'));
      expect(wrong.name, wrong.message).toBe("isSleptAfterRun");
      expect(wrong.trace).toHaveLength(3);
    });

    it("agrees with Node before the timer fires", async () => {
      const path = join(directory, "early.ts");
      writeFileSync(path, getSource('order === "slept"'));
      expect(runAtOnce(path, "run", "isSleptAfterRun")).toBe("false\n");
      const early = await checkModel(getSource('order === "slept"'));
      expect(early.name, early.message).toBe("isSleptAfterRun");
      expect(early.trace).toHaveLength(2);
    });
  });

  describe("checks a model that awaits at its top level", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-top-level-await-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (limit: number) => `const load = async () => {
  await null;
  return 2;
};
let x = await load();
export const dec = () => {
  if (x <= 0) return;
  x -= 1;
};
export const isAbove = () => x > ${limit};
`;

    it("agrees with Node", async () => {
      const path = join(directory, "spec.ts");
      writeFileSync(path, getSource(0));
      expect(runStepsInNode(path, ["dec", "dec"])).toEqual([
        { isAbove: true },
        { isAbove: true },
        { isAbove: false },
      ]);
      const result = await checkModel(getSource(0));
      expect(result.name, result.message).toBe("isAbove");
      expect(result.trace?.length).toBe(3);
      writeFileSync(path, getSource(-1));
      expect(runStepsInNode(path, ["dec", "dec", "dec"])).toEqual(
        Array.from({ length: 4 }, () => ({ isAbove: true })),
      );
      expectCounts(await checkModel(getSource(-1))).toEqual(["deadlock", 3, 3]);
    });
  });

  describe("merges the states of a loop that pauses at the same place on each iteration", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-paused-loop-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const generator = (bits: string) => `function* forever() {
  while (true) yield 1;
}
const iterator = forever();
let n = 0;
let budget = 3;
const advance = (times: number) => {
  if (budget === 0) return;
  budget -= 1;
  for (let index = 0; index < times; index++) {
    iterator.next();
    n = 1 - n;
  }
};
export const stepOnce = () => advance(1);
export const stepThrice = () => advance(3);
export const isBit = () => ${bits};
`;
    const awaiting = (bits: string) => `let resolveNext: (() => void) | undefined;
let n = 0;
let budget = 3;
let isStarted = false;
export const spin = async () => {
  if (isStarted) return;
  isStarted = true;
  while (true) {
    await new Promise<void>((resolve) => {
      resolveNext = resolve;
    });
    n = 1 - n;
  }
};
const wake = () => {
  const resolve = resolveNext;
  resolveNext = undefined;
  resolve?.();
};
export const fireOnce = () => {
  if (budget === 0) return;
  budget -= 1;
  wake();
};
export const fireThrice = async () => {
  if (budget === 0) return;
  budget -= 1;
  for (let index = 0; index < 3; index++) {
    wake();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
};
export const isBit = () => ${bits};
`;

    it.each([
      ["yield", generator, ["stepOnce", "stepThrice", "stepOnce"], 4],
      ["await", awaiting, ["spin", "fireOnce", "fireThrice", "fireOnce"], 90],
    ])("at %s", async (_value, getSource, steps, distinct) => {
      const path = join(directory, "spec.ts");
      writeFileSync(path, getSource("n === 0 || n === 1"));
      expect(runStepsInNode(path, steps)).toEqual(
        Array.from({ length: steps.length + 1 }, () => ({ isBit: true })),
      );
      const result = await checkModel(getSource("n === 0 || n === 1"));
      expect([result.status, result.distinct]).toEqual(["deadlock", distinct]);
      writeFileSync(path, getSource("n === 0"));
      expect(runStepsInNode(path, steps).map((checks) => checks.isBit)).toContain(false);
      expect((await checkModel(getSource("n === 0"))).name).toBe("isBit");
    });
  });

  it("runs timers that poll until a later call makes the change", async () => {
    const source = `let isReady = false;
let got = 0;
const poll = () => {
  if (isReady) {
    got = 1;
    return;
  }
  setTimeout(poll);
};
export const start = () => {
  poll();
};
export const markReady = () => {
  isReady = true;
};
export const isGotAtMostOne = () => got <= 1;
`;
    expectCounts(await checkModel(source)).toEqual(["success", 9, 24]);
    const wrong = await checkModel(source.replace("got <= 1", "got <= 0"));
    expect(wrong.name, wrong.message).toBe("isGotAtMostOne");
  });

  describe("disposes a using declaration's resource in the step that leaves its block", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-using-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (declaration: string, method: string, expected: string) => `let log = "";
export const run = ${declaration === "await using" ? "async " : ""}() => {
  if (log !== "") return;
  {
    ${declaration} resource = { ${method}() { log += "disposed"; } };
    log += "body;";
  }
};
export const isDisposedAfterBody = () => log === "" || log === "${expected}";
`;

    it.each([
      ["using", "[Symbol.dispose]"],
      ["await using", "async [Symbol.asyncDispose]"],
    ])("agrees with Node for %s", async (declaration, method) => {
      const path = join(directory, "using.ts");
      const source = getSource(declaration, method, "body;disposed");
      writeFileSync(path, source);
      expect(runStepsInNode(path, ["run"])).toEqual([
        { isDisposedAfterBody: true },
        { isDisposedAfterBody: true },
      ]);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(["deadlock", 2, 2]);
      const wrong = getSource(declaration, method, "disposed;body");
      writeFileSync(path, wrong);
      expect(runStepsInNode(path, ["run"])).toEqual([
        { isDisposedAfterBody: true },
        { isDisposedAfterBody: false },
      ]);
      expect((await checkModel(wrong, "spec.ts", "compared")).name).toBe("isDisposedAfterBody");
    });
  });

  describe("keeps the WeakRefs whose targets a step reaches, and a FinalizationRegistry", () => {
    const getSource = (operator: string, target = "fibers[count]") =>
      `const fibers = [{ id: 1 }, { id: 2 }];\nconst registry = new FinalizationRegistry<number>(() => {});\nconst refs: WeakRef<object>[] = [];\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) {\n    refs.push(new WeakRef(${target}));\n    count += 1;\n  }\n};\nexport const isHeld = () =>\n  count ${operator} 2 &&\n  registry instanceof FinalizationRegistry &&\n  refs.every((ref, index) => ref.deref() === fibers[index]);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });

    it("stops where a WeakRef's target is an object nothing else reaches", async () => {
      expect((await checkModel(getSource("<=", "{}"))).message).toContain(
        "tla-ts can't keep a WeakRef whose target nothing else reaches",
      );
    });

    it("prints the module's variables in the state whose first step stops", async () => {
      const result = await checkModel(getSource("<=", "{}"), "spec.ts", "canonical");
      expect(result.message).toContain(
        "tla-ts can't keep a WeakRef whose target nothing else reaches",
      );
      expect(result.trace).toEqual([{ refs: "<<>>", count: "0" }]);
    });

    it.each(["canonical", "compared"] as const)(
      "stops where a registry holds a target after a step, which the host may collect (%s)",
      async (mode) => {
        const source = `const registry = new FinalizationRegistry(() => {});\nconst token = {};\nregistry.register({}, "held", token);\nlet count = 0;\nexport const tick = () => {\n  if (count < 1 && registry.unregister(token)) count += 1;\n};\nexport const isSmall = () => count <= 1;\n`;
        expect((await checkModel(source, "spec.ts", mode)).message).toContain(
          "tla-ts can't keep an object of class finalizationRegistry in a model's state yet",
        );
      },
    );
  });

  describe("keeps a RegExp that a step uses", () => {
    const getSource = (operator: string) =>
      `const pattern = /a/g;\nlet count = 0;\nexport const tick = () => {\n  if (count < 2 && pattern.test("aa")) count += 1;\n};\nexport const isSmall = () => count ${operator} 2 && pattern.lastIndex === count;\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });
  });

  describe("keeps a key made from Math.random in the state", () => {
    const getSource = (operator: string) =>
      `class FakeNode {\n  tag = "div";\n}\nconst node: any = new FakeNode();\nconst key = "__reactFiber$" + Math.random().toString(36).slice(2);\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) {\n    node[key] = count;\n    count += 1;\n  }\n};\nexport const isKeyed = () => count ${operator} 2 && (count === 0 || node[key] === count - 1);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });

    it.each([
      [
        "a value made from Math.random",
        'let key = "";\nexport const draw = () => {\n  key = Math.random().toString(36).slice(2);\n};\nexport const isText = () => typeof key === "string";\n',
      ],
      [
        "an object with a key made from Math.random",
        'let keys = {};\nexport const draw = () => {\n  keys = { ["k" + Math.random().toString(36).slice(2)]: 1 };\n};\nexport const isObject = () => typeof keys === "object";\n',
      ],
    ])("stops where a lowered state would keep %s", async (what, source) => {
      expect((await checkModel(source)).message).toContain(
        `tla-ts can't keep ${what} in a model's lowered state yet`,
      );
    });

    it.each([
      ["a Set of a number and a string", "new Set<unknown>([1])", 'value.add("a")', false],
      ["a Set of integers and NaN", "new Set<unknown>([1])", "value.add(NaN)", false],
      ["a Set of a number and a boolean", "new Set<unknown>([1])", "value.add(true)", false],
      [
        "a Map with keys of two types",
        'new Map<unknown, unknown>([[1, "one"]])',
        'value.set("b", [2, null])',
        false,
      ],
      [
        "a Map with the keys NaN and its text",
        "new Map<unknown, number>([[NaN, 1]])",
        'value.set("NaN", 2)',
        false,
      ],
      [
        "a Map with the keys 1.5 and its text",
        "new Map<unknown, number>([[1.5, 1]])",
        'value.set("1.5", 2)',
        false,
      ],
      [
        "a Map with the keys 1 and its text",
        "new Map<unknown, number>([[1, 1]])",
        'value.set("1", 2)',
        false,
      ],
      [
        "a Map with the keys true and its text",
        "new Map<unknown, number>([[true, 1]])",
        'value.set("true", 2)',
        false,
      ],
      [
        "a Map with the keys 1 and 1n",
        "new Map<unknown, number>([[1, 1]])",
        "value.set(1n, 2)",
        false,
      ],
      [
        "a Map with two equal objects as keys",
        "new Map<unknown, number>([[{ a: 1 }, 1]])",
        "value.set({ a: 1 }, 2)",
        false,
      ],
      [
        "a Set of Infinity and its text",
        "new Set<unknown>([Infinity])",
        'value.add("Infinity")',
        false,
      ],
      [
        "a Set of -1.5 and its text in an object in an array",
        "[] as unknown[]",
        'value.push({ seen: new Set<unknown>([-1.5, "-1.5"]) })',
        false,
      ],
      [
        "a Map value that holds NaN and its text",
        'new Map<unknown, unknown>([["a", 1]])',
        'value.set("b", new Set<unknown>([NaN, "NaN"]))',
        false,
      ],
      ["a BigInt", "[] as unknown[]", "value.push(2n ** 70n)", false],
      [
        "a BigInt five levels deep",
        "new Set<unknown>([1])",
        "value.add({ a: { b: { c: { d: [1n] } } } })",
        false,
      ],
      [
        "an array of 120 BigInts",
        "[] as unknown[]",
        "for (let index = 0; index < 120; index++) value.push(BigInt(index))",
        false,
      ],
      [
        "a string of 200 characters beside a BigInt",
        "[] as unknown[]",
        'value.push("x".repeat(200), 1n)',
        false,
      ],
      ["a negative zero beside a BigInt", "[] as unknown[]", "value.push(-0, 1n)", true],
      [
        "the holes of an array beside a BigInt",
        "[] as unknown[]",
        "value.length = 2; value.push(1n); value.length = 4; value.push(undefined)",
        true,
      ],
      ["a symbol", "[] as unknown[]", 'value.push(Symbol("key"))', true],
      [
        "keys that aren't identifiers beside a BigInt",
        "{} as Record<string, unknown>",
        String.raw`value.a_1 = 1n; Object.assign(value, { "a-b": 1, "a: 1, b": 2, "": 3, "01": 4, 7: 5, "it's": 6, $a: 7, "a\nb": 8 })`,
        false,
      ],
      [
        "a key named __proto__ beside a BigInt",
        "{} as Record<string, unknown>",
        'value.first = 1n; Object.defineProperty(value, "__proto__", { value: 1, enumerable: true })',
        true,
      ],
      [
        "a symbol key and accessors beside a BigInt",
        "{} as Record<string, unknown>",
        String.raw`value.first = 1n; Object.assign(value, { [Symbol("it's\n")]: 1 }); Object.defineProperties(value, { read: { enumerable: true, get: () => 1 }, write: { enumerable: true, set: () => {} }, both: { enumerable: true, get: () => 1, set: () => {} } })`,
        true,
      ],
      [
        "strings with quotes beside a BigInt",
        "[] as unknown[]",
        `value.push(1n, "it's", 'say "a"', "it's \\"a\\"", "it's \\"a\\" \`b\`", "it's \\"a\\" $" + "{b}")`,
        false,
      ],
      [
        "a string with control characters beside a BigInt",
        "[] as unknown[]",
        String.raw`value.push(1n, "a\n\t\b\v\f\r\0\x1b\x7f\x9f\\")`,
        false,
      ],
      [
        "a symbol and a function with a quote and a backslash in their names",
        "[] as unknown[]",
        String.raw`value.push(Symbol("it's\\"), Object.defineProperty(() => {}, "name", { value: "it's\\" }))`,
        true,
      ],
      [
        "a function beside a BigInt",
        "[] as unknown[]",
        "value.push(1n, function named() {}, () => {})",
        true,
      ],
    ])(
      "shows %s in a trace as Node's util.inspect does",
      async (_value, initial, change, isHeap) => {
        const result = await checkModel(
          `const value = ${initial};\nlet count = 0;\nexport const step = () => {\n  if (count === 1) return;\n  count += 1;\n  ${change};\n};\nexport const isUnchanged = () => count === 0;\n`,
          "spec.ts",
          isHeap ? "compared" : "canonical",
        );
        expect([result.status, result.name]).toEqual(["invariant-violation", "isUnchanged"]);
        const inspected = spawnSync(
          process.execPath,
          [
            "--input-type=module-typescript",
            "--eval",
            `import { inspect } from "node:util";\nconst value = ${initial};\n${change};\nprocess.stdout.write(inspect(value, { breakLength: Infinity, compact: true, depth: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity }));`,
          ],
          { encoding: "utf8" },
        ).stdout;
        expect(result.trace?.at(-1)).toEqual({ value: JSON.stringify(inspected), count: "1" });
      },
    );

    it.each([
      [
        "undefined and its text",
        'new Map<unknown, number>([[undefined, 1], ["undefined", 2]])',
        '(Undefined :> 1 @@ "undefined" :> 2)',
      ],
      [
        "null and its text",
        'new Map<unknown, number>([[null, 1], ["null", 2]])',
        '(Null :> 1 @@ "null" :> 2)',
      ],
      ["-0 and 0", "new Map<unknown, number>([[-0, 1], [0, 2]])", "(0 :> 2)"],
      ["NaN alone", "new Map<unknown, number>([[NaN, 1]])", "[NaN |-> 1]"],
    ])("shows a Map with the keys %s as a TLA+ function", async (_keys, value, shown) => {
      const result = await checkModel(
        `const value = ${value};\nexport const clear = () => {\n  value.clear();\n};\nexport const isEmpty = () => value.size === 0;\n`,
      );
      expect(result.trace).toEqual([{ value: shown }]);
    });

    it("shows an object that holds itself in a trace, and the state's other variables as before", async () => {
      const result = await checkModel(
        "const node: { next?: unknown; size: number } = { size: 2 };\nlet sizes = new Set([3, 1]);\nlet count = 0;\nexport const step = () => {\n  if (count === 1) return;\n  count += 1;\n  node.next = { node };\n};\nexport const isUnchanged = () => count === 0 || sizes.size === 0;\n",
        "spec.ts",
        "compared",
      );
      expect(result.trace).toEqual([
        { node: "[size |-> 2]", sizes: "{1, 3}", count: "0" },
        { node: '"{ size: 2, next: { node: [Circular] } }"', sizes: "{1, 3}", count: "1" },
      ]);
    });

    it.each(["box", "$box", "WF_box"])(
      "shows the fields of a constant instance %s of the model's own class",
      async (name) => {
        const source = `class Box {\n  count = 0;\n  items: number[] = [];\n  add(item: number) {\n    this.count += item;\n    this.items.push(item);\n  }\n}\nconst ${name} = new Box();\nexport const add = () => {\n  ${name}.add(2);\n};\nexport const isSmall = () => ${name}.count < 4;\n`;
        const directory = mkdtempSync(join(tmpdir(), "tla-ts-instance-"));
        try {
          const path = join(directory, "model.ts");
          writeFileSync(
            path,
            `${source}export const getFields = () => ({ count: ${name}.count, items: [...${name}.items] });\n`,
          );
          const states = runStepsInNode(path, ["add", "add"]);
          expect(states.map((state) => state.isSmall)).toEqual([true, true, false]);
          expect(states.map((state) => state.getFields)).toEqual([
            { count: 0, items: [] },
            { count: 2, items: [2] },
            { count: 4, items: [2, 2] },
          ]);
        } finally {
          rmSync(directory, { recursive: true });
        }
        expect((await checkModel(source)).trace).toEqual([
          { [name]: "[count |-> 0, items |-> <<>>]" },
          { [name]: "[count |-> 2, items |-> <<2>>]" },
          { [name]: "[count |-> 4, items |-> <<2, 2>>]" },
        ]);
      },
    );

    it("shows a model's variables beside a constant instance that it can't show", async () => {
      const result = await checkModel(
        "class Session {\n  id = Math.random();\n}\nconst session = new Session();\nlet count = 0;\nexport const add = () => {\n  count += 1;\n};\nexport const isSmall = () => count < 1 || session === undefined;\n",
      );
      expect(result.trace).toEqual([
        { count: "0", session: '"tla-ts can\'t show this instance"' },
        { count: "1", session: '"tla-ts can\'t show this instance"' },
      ]);
    });

    it("shows a time from the host's clock as the times it can be, beside the model's other variables", async () => {
      const result = await checkModel(
        'let last = 0;\nlet seen = {};\nlet calls = 0;\nexport const run = () => {\n  const now = Date.now();\n  if (now - last > 100) {\n    last = now;\n    seen = { at: now, name: "run" };\n    calls += 1;\n  }\n};\nexport const isSmall = () => calls < 2;\n',
      );
      expect(result.trace).toEqual([
        { last: "0", seen: "<<>>", calls: "0" },
        {
          last: '"Date.now() read 1, 101 or more"',
          seen: "\"{ at: Date.now() read 1, 101 or more, name: 'run' }\"",
          calls: "1",
        },
        {
          last: '"Date.now() read 1, 202 or more"',
          seen: "\"{ at: Date.now() read 1, 202 or more, name: 'run' }\"",
          calls: "2",
        },
      ]);
    });

    it("shows two times from the host's clock by the read that gave them", async () => {
      const result = await checkModel(
        "let first = 0;\nlet second = 0;\nlet copy = 0;\nlet expires = 0;\nlet between = 0;\nlet calls = 0;\nexport const run = () => {\n  first = Date.now();\n  second = Date.now();\n  copy = second;\n  expires = first + 1000;\n  between = second - first;\n  calls += 1;\n};\nexport const isUnset = () => calls === 0;\n",
      );
      expect(result.trace?.at(-1)).toMatchObject({
        first: '"Date.now() read 1"',
        second: '"Date.now() read 2"',
        copy: '"Date.now() read 2"',
        expires: '"Date.now() read 1 + 1000"',
        between: '"Date.now() read 2 - Date.now() read 1"',
      });
    });

    it.each([
      [
        "beside the read it starts from",
        "let start = 0;\nlet spent = 0;\nlet isSlow = false;\nexport const run = () => {\n  start = performance.now();\n  spent = performance.now() - start;\n  isSlow = spent > 5;\n};\nexport const isQuick = () => !isSlow;\n",
        {
          start: '"performance.now() read 1"',
          spent: '"(performance.now() read 2 - performance.now() read 1), above 5"',
          isSlow: "TRUE",
        },
      ],
      [
        "alone",
        "let spent = 0;\nlet isSlow = false;\nexport const run = () => {\n  const start = performance.now();\n  spent = performance.now() - start;\n  isSlow = spent > 5;\n};\nexport const isQuick = () => !isSlow;\n",
        { spent: '"number 1 computed from performance.now(), above 5"', isSlow: "TRUE" },
      ],
    ])("shows how long a step took, %s", async (_title, source, shown) => {
      const result = await checkModel(source);
      expect(result.trace?.at(-1)).toEqual(shown);
    });

    it.each([
      [
        "a later read that gave less",
        "let created = 0;\nlet updated = 0;\nlet isBad = false;\nexport const run = () => {\n  created = Date.now();\n  updated = Date.now();\n  isBad = updated < created;\n};\nexport const isGood = () => !isBad;\n",
        {
          created: '"Date.now() read 1"',
          updated: '"Date.now() read 2, below Date.now() read 1"',
          isBad: "TRUE",
        },
      ],
      [
        "a read more than 100 ms after another",
        "let last = 0;\nlet next = 0;\nlet isLate = false;\nexport const run = () => {\n  last = Date.now();\n  next = Date.now();\n  isLate = next - last > 100;\n};\nexport const isSoon = () => !isLate;\n",
        {
          last: '"Date.now() read 1"',
          next: '"Date.now() read 2, Date.now() read 1 + 101 or more"',
          isLate: "TRUE",
        },
      ],
      [
        "two reads that gave the same time",
        "let first = 0;\nlet second = 0;\nlet isSame = false;\nexport const run = () => {\n  first = Date.now();\n  second = Date.now();\n  isSame = first === second;\n};\nexport const isMoved = () => !isSame;\n",
        {
          first: '"Date.now() read 1"',
          second: '"Date.now() read 2, equal to Date.now() read 1"',
          isSame: "TRUE",
        },
      ],
      [
        "three rising reads, each beside the one before it",
        "let first = 0;\nlet second = 0;\nlet third = 0;\nlet isRising = false;\nexport const run = () => {\n  first = Date.now();\n  second = Date.now();\n  third = Date.now();\n  isRising = first < second && second < third;\n};\nexport const isFlat = () => !isRising;\n",
        {
          first: '"Date.now() read 1"',
          second: '"Date.now() read 2, above Date.now() read 1"',
          third: '"Date.now() read 3, above Date.now() read 2"',
          isRising: "TRUE",
        },
      ],
      [
        "reads of performance.now(), which never go back",
        "let first = 0;\nlet second = 0;\nlet third = 0;\nlet isRising = false;\nexport const run = () => {\n  first = performance.now();\n  second = performance.now();\n  third = performance.now();\n  isRising = second < third;\n};\nexport const isFlat = () => !isRising;\n",
        {
          first: '"performance.now() read 1"',
          second: '"performance.now() read 2"',
          third: '"performance.now() read 3, above performance.now() read 2"',
          isRising: "TRUE",
        },
      ],
      [
        "a read of performance.now() more than 5 ms after another",
        "let start = 0;\nlet end = 0;\nlet isSlow = false;\nexport const run = () => {\n  start = performance.now();\n  end = performance.now();\n  isSlow = end - start > 5;\n};\nexport const isQuick = () => !isSlow;\n",
        {
          start: '"performance.now() read 1"',
          end: '"performance.now() read 2, above performance.now() read 1 + 5"',
          isSlow: "TRUE",
        },
      ],
      [
        "reads of performance.now() after a limit of its own",
        "let start = 0;\nlet end = 0;\nlet isSlow = false;\nexport const run = () => {\n  start = performance.now();\n  end = performance.now();\n  isSlow = start > 100 && end > start;\n};\nexport const isQuick = () => !isSlow;\n",
        {
          start: '"performance.now() read 1, above 100"',
          end: '"performance.now() read 2, above 100, above performance.now() read 1"',
          isSlow: "TRUE",
        },
      ],
      [
        "three rising reads of performance.now()",
        "let first = 0;\nlet second = 0;\nlet third = 0;\nlet isDone = false;\nexport const run = () => {\n  first = performance.now();\n  second = performance.now();\n  third = performance.now();\n  isDone = second > first && third - second > 5;\n};\nexport const isOpen = () => !isDone;\n",
        {
          first: '"performance.now() read 1"',
          second: '"performance.now() read 2, above performance.now() read 1"',
          third: '"performance.now() read 3, above performance.now() read 2 + 5"',
          isDone: "TRUE",
        },
      ],
      [
        "a read of performance.now() that only follows the read before it",
        "let first = 0;\nlet second = 0;\nlet third = 0;\nlet isDone = false;\nexport const run = () => {\n  first = performance.now();\n  second = performance.now();\n  third = performance.now();\n  isDone = second - first > 5;\n};\nexport const isOpen = () => !isDone;\n",
        {
          first: '"performance.now() read 1"',
          second: '"performance.now() read 2, above performance.now() read 1 + 5"',
          third: '"performance.now() read 3, above 5"',
          isDone: "TRUE",
        },
      ],
      [
        "one read by one name, alone and in a sum",
        "let entry = {};\nlet deadline = 0;\nlet isSet = false;\nexport const run = () => {\n  const now = Date.now();\n  if (now > 1000) {\n    entry = { at: now, until: now + 5000 };\n    deadline = now + 5000;\n    isSet = true;\n  }\n};\nexport const isUnset = () => !isSet;\n",
        {
          entry:
            '"{ at: Date.now() read 1, 1001 or more, until: Date.now() read 1 + 5000, 6001 or more }"',
          deadline: '"Date.now() read 1 + 5000, 6001 or more"',
          isSet: "TRUE",
        },
      ],
    ])("shows how the times it holds compare: %s", async (_title, source, shown) => {
      const result = await checkModel(source);
      expect(result.trace?.at(-1)).toEqual(shown);
    });

    it("shows both limits of a time from the host's clock", async () => {
      const result = await checkModel(
        "let last = 0;\nlet isInside = false;\nexport const run = () => {\n  last = Date.now();\n  isInside = last > 100 && last < 200;\n};\nexport const isOutside = () => !isInside;\n",
      );
      expect(result.trace?.at(-1)).toEqual({
        last: '"Date.now() read 1, 101 or more and 199 or less"',
        isInside: "TRUE",
      });
    });

    it("shows no instance of a class that the host or a library declares", async () => {
      const result = await checkModel(
        "const start = new Date(0);\nlet count = 0;\nexport const add = () => {\n  count += 1;\n};\nexport const isSmall = () => count < 1 && start.getTime() === 0;\n",
      );
      expect(result.trace).toEqual([{ count: "0" }, { count: "1" }]);
    });

    it.each([
      [
        "a value made from Math.random",
        "class Marker {}\nlet key: string | undefined = undefined;\nexport const draw = () => {\n  key = Math.random().toString(36).slice(2);\n};\nexport const isUnset = () => key === undefined && Marker !== undefined;\n",
      ],
      [
        "an object with a key made from Math.random",
        'class Marker {}\nlet keys = {};\nlet count = 0;\nexport const draw = () => {\n  keys = { ["k" + Math.random().toString(36).slice(2)]: 1 };\n  count = 1;\n};\nexport const isZero = () => count === 0 && Marker !== undefined;\n',
      ],
    ])("stops where a trace would show %s", async (what, source) => {
      const result = await checkModel(source);
      expect(result.status).toBe("invariant-violation");
      expect(result.trace?.at(-1)?._ALIASEvalError).toContain(
        `tla-ts can't show ${what}, which the host picks at random`,
      );
    });
  });

  describe("keeps a typed array that a step writes", () => {
    const getSource = (operator: string) =>
      `const bytes = new Uint8Array(2);\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) {\n    bytes[count] = 1;\n    count += 1;\n  }\n};\nexport const isSmall = () => count ${operator} 2 && bytes[0] + bytes[1] === count;\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });
  });

  it.each([
    ["holds a draw", "let held = 0;", "held = Math.random();", 2],
    ["holds a draw and draws another", "let held = 0;", "held = Math.random(); Math.random();", 2],
    ["draws and holds nothing", "let held = 0;", "held = 1; Math.random();", 2],
    ["draws nothing", "let held = 0;", "held = (held + 1) % 3;", 3],
    [
      "calls the program's own Math.random",
      "let held = 0;\nMath.random = () => 0.5;",
      "held = Math.random();",
      2,
    ],
    [
      "draws after the program deletes Math",
      "let held = 0;\nconst math = Math;\ndelete (globalThis as any).Math;",
      "held = math.random();",
      2,
    ],
  ])("ends a step that %s as ESCanonical does", async (_step, declare, body, distinct) => {
    const source = `${declare}\nexport const run = () => { ${body} };\nexport const isNumber = () => typeof held === "number";\n`;
    const result = await checkModel(source, "spec.ts", "compared");
    expect(result.message).toBeUndefined();
    expect(result.distinct).toBe(distinct);
  });

  describe("renumbers the objects after one a step adds ahead of them", () => {
    const getSource = (operator: string) =>
      `const front: object[] = [];\nconst items = Array.from({ length: 300 }, (_, index) => ({ index }));\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) {\n    front.unshift({ count });\n    count += 1;\n  }\n};\nexport const isKept = () =>\n  count ${operator} 2 && front.length === count && items.every((item, index) => item.index === index);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });
  });

  describe("renumbers the environments after a closure a step adds ahead of them", () => {
    const getSource = (operator: string) =>
      `const handlers: (() => number)[] = [];\nconst items = [{ index: 0 }, { index: 1 }];\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) {\n    const seen = count;\n    handlers.unshift(() => seen);\n    count += 1;\n  }\n};\nexport const isKept = () =>\n  count ${operator} 2 &&\n  handlers.every((handler, index) => handler() === count - 1 - index) &&\n  items.every((item, index) => item.index === index);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"), "spec.ts", "compared")).toEqual([
        "invariant-violation",
        3,
        3,
      ]);
    });
  });

  describe("keeps a WeakMap that no step writes until a step drops a key", () => {
    const getSource = (operator: string) =>
      `const keys = [{ id: 0 }, { id: 1 }];\nconst cache = new WeakMap<object, number>();\nkeys.forEach((key, index) => cache.set(key, index));\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) {\n    count += 1;\n    if (count === 2) keys.pop();\n  }\n};\nexport const isCached = () =>\n  count ${operator} 2 && keys.every((key, index) => cache.get(key) === index);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });
  });

  describe("keeps the unwritten objects around ones a step writes or reaches out of order", () => {
    const getSource = (operator: string) =>
      `type Pair = [{ first: { count: number } }, { count: number }];\nconst rows: { index: number }[] = [];\nconst items: object[] = [];\nconst cache = new WeakMap<object, number | Pair>();\nfor (let index = 0; index < 300; index++) {\n  const row = { index };\n  rows.push(row);\n  items.push(index % 40 === 7 ? new Map([[index, row]]) : index % 40 === 9 ? Promise.resolve(row) : row);\n  if (index % 40 === 3) cache.set(row, index);\n  if (index % 40 === 5) items.push(new WeakRef(row), new WeakSet([row]));\n}\nconst seen = (() => {\n  const initial = { count: -1 };\n  cache.set(rows[3], [{ first: initial }, initial]);\n  return new WeakSet([initial]);\n})();\nlet count = 0;\nexport const tick = () => {\n  if (count < 3) {\n    rows[100 + 40 * count].index = -count;\n    const first = { count };\n    const second = { first };\n    cache.set(rows[3], [second, first]);\n    count += 1;\n  }\n};\nexport const isKept = () => {\n  const entry = cache.get(rows[3]);\n  return (\n    count ${operator} 3 &&\n    rows.every((row, index) =>\n      row.index === (index >= 100 && index < 100 + 40 * count && index % 40 === 20 ? (100 - index) / 40 : index),\n    ) &&\n    typeof entry === "object" &&\n    entry[0].first === entry[1] &&\n    entry[1].count === count - 1 &&\n    seen.has(entry[1]) === (count === 0)\n  );\n};\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 4, 4]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 4, 4]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      const result = await checkModel(getSource("<="), "spec.ts", "compared");
      expectCounts(result).toEqual(["deadlock", 4, 4]);
      expect(result.fallbacks.map((fallback) => fallback[0])).toEqual([
        "the start has no walk log",
      ]);
      expect(result.reused).toBeGreaterThan(0);
    });
  });

  describe("reuses the walk where a step replaces objects and closures with ones of the same shape", () => {
    const getSource = (operator: string) =>
      `const make = (count: number) => ({ count, inner: { half: count >> 1 }, list: [{ count }, { count: -count }], read: () => count });\nconst rows = Array.from({ length: 200 }, (_, index) => ({ index }));\nlet current = make(0);\nexport const tick = () => {\n  if (current.count < 4) current = make(current.count + 1);\n};\nexport const isMade = () =>\n  current.count ${operator} 4 &&\n  current.inner.half === current.count >> 1 &&\n  current.list[1].count === -current.count &&\n  current.read() === current.count &&\n  rows.every((row, index) => row.index === index);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 5, 5]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 5, 5]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      const result = await checkModel(getSource("<="), "spec.ts", "compared");
      expectCounts(result).toEqual(["deadlock", 5, 5]);
      expect(result.fallbacks.map((fallback) => fallback[0])).toEqual([
        "the start has no walk log",
      ]);
      expect(result.reused).toBeGreaterThan(0);
    });
  });

  describe("walks the heap again where something else still reaches a replaced object", () => {
    const getSource = (operator: string) =>
      `let current = { count: 0 };\nconst holder = { kept: current };\nconst notes = new WeakMap<object, number>([[current, 0]]);\nexport const tick = () => {\n  if (current.count < 3) current = { count: current.count + 1 };\n};\nexport const keep = () => {\n  holder.kept = current;\n};\nexport const move = () => {\n  if (current.count < 3) {\n    current = { count: current.count + 1 };\n    holder.kept = current;\n    notes.set(current, current.count);\n  }\n};\nexport const isBehind = () =>\n  holder.kept.count ${operator} current.count && (notes.get(current) ?? current.count) === current.count;\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["success", 16, 35]);
    });

    it("rejects another result", async () => {
      expect((await checkModel(getSource("<"))).status).toBe("invariant-violation");
    });

    it("numbers the state natively as ESCanonical does", async () => {
      const result = await checkModel(getSource("<="), "spec.ts", "compared");
      expectCounts(result).toEqual(["success", 16, 35]);
      expect(result.fallbacks.map((fallback) => fallback[0])).toContain(
        "another node still holds a replaced node",
      );
      expect(result.reused).toBeGreaterThan(0);
    });
  });

  describe("drops a WeakMap's entry for a key that a new object replaces", () => {
    const getSource = (operator: string) =>
      `let current = { count: 0 };\nconst notes = new WeakMap<object, number>([[current, 0]]);\nexport const tick = () => {\n  if (current.count < 3) {\n    current = { count: current.count + 1 };\n    notes.set({}, current.count);\n  }\n};\nexport const isNoted = () =>\n  current.count ${operator} 3 && notes.has(current) === (current.count === 0);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 4, 4]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 4, 4]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      const result = await checkModel(getSource("<="), "spec.ts", "compared");
      expectCounts(result).toEqual(["deadlock", 4, 4]);
      expect(result.reused).toBeGreaterThan(0);
    });
  });

  describe("walks the heap again where a step replaces a WeakMap", () => {
    const getSource = (operator: string) =>
      `const keys = [{ id: 0 }, { id: 1 }];\nlet notes = new WeakMap<object, { note: number }>([[keys[0], { note: 0 }]]);\nlet count = 0;\nexport const tick = () => {\n  if (count < 3) {\n    count += 1;\n    notes = new WeakMap([[keys[count % 2], { note: count }]]);\n  }\n};\nexport const isNoted = () =>\n  count ${operator} 3 && notes.get(keys[count % 2])?.note === count && !notes.has(keys[(count + 1) % 2]);\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 4, 4]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 4, 4]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      const result = await checkModel(getSource("<="), "spec.ts", "compared");
      expectCounts(result).toEqual(["deadlock", 4, 4]);
      expect(result.fallbacks.map((fallback) => fallback[0])).toContain(
        "a weak collection was replaced",
      );
    });
  });

  describe("walks the heap again where a step links a new object and then replaces the holder", () => {
    const getSource = (operator: string) =>
      `const holder = { kept: { tag: 0 } };\nconst seen = new WeakSet<object>([holder]);\nlet current = { tag: 0, link: holder.kept };\nexport const tick = () => {\n  if (current.tag < 3) {\n    current.link = { tag: current.tag + 1 };\n    current = { tag: current.link.tag, link: current.link };\n  }\n};\nexport const isKept = () =>\n  holder.kept.tag === 0 && seen.has(holder) && current.link.tag === current.tag && current.tag ${operator} 3;\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 4, 4]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 4, 4]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      const result = await checkModel(getSource("<="), "spec.ts", "compared");
      expectCounts(result).toEqual(["deadlock", 4, 4]);
      expect(result.fallbacks.map((fallback) => fallback[0])).toContain(
        "the step changed the edges of a node it replaced",
      );
    });
  });

  describe("checks a function named as one of the runtime's operators", () => {
    const getSource = (thrown: number) =>
      `export function BigInt(n: 0 | 1) {\n  if ((n as number) === ${thrown}) throw new Error("thrown");\n  return n;\n}\n`;

    it("agrees with Node", async () => {
      expect((await checkModel(getSource(2))).status).toBe("success");
    });

    it("rejects another result", async () => {
      expect((await checkModel(getSource(1))).status).toBe("assumption-violation");
    });
  });

  describe("checks no deadlock of a model with state and no action", () => {
    const getSource = (operator: string) =>
      `let count = 0;\nexport const isSmall = () => count ${operator} 0;\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["success", 1, 1]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 1, 1]);
    });
  });

  describe("checks the deadlock of a model whose action never writes", () => {
    const getSource = (bound: number) =>
      `let count = 0;\nexport const tick = (n: 0 | 1) => {\n  if (n > ${bound} && count < 1) count += 1;\n};\nexport const isSmall = () => count <= 1;\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource(1))).toEqual(["deadlock", 1, 1]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource(0))).toEqual(["deadlock", 2, 2]);
    });
  });

  describe("starts a variable of a type it can't list at undefined", () => {
    const getSource = (operator: string) =>
      `let handler: (() => number) | undefined;\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) count += handler === undefined ? 1 : handler();\n};\nexport const isSmall = () => count ${operator} 2;\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 3, 3]);
    });
  });

  describe("settles a step of a program that names then but not Promise", () => {
    const getSource = (limit: number) =>
      `const box = { then: 1 };\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) count += box.then;\n};\nexport const isSmall = () => count < ${limit};\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource(3))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource(2))).toEqual(["invariant-violation", 3, 3]);
    });
  });

  describe("keeps the promises that each step settles", () => {
    const getSource = (operator: string, rejected = "Promise.reject(count).catch(() => count)") =>
      `const promises: Promise<number>[] = [];\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) {\n    promises.push(Promise.resolve(count), ${rejected});\n    count += 1;\n  }\n};\nexport const isSmall = () => count ${operator} 2;\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });

    it("stops at a promise that a step rejects with no handler", async () => {
      expect(
        (
          await checkModel(
            getSource("<=", "count === 1 ? Promise.reject(count) : Promise.resolve(count)"),
          )
        ).message,
      ).toContain('the second argument was:\n"tick throws: 1 (arguments <<>>, at spec.ts:3)"');
    });
  });

  describe("keeps a pending Promise combinator across a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-kept-combinator-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (combinator: string, expected: string) =>
      `let resolveFirst: ((value: number) => void) | undefined = undefined;\nlet result = "";\nexport const start = () => {\n  if (resolveFirst !== undefined) return;\n  void Promise.${combinator}([\n    new Promise<number>((resolve) => {\n      resolveFirst = resolve;\n    }),\n    2,\n  ]).then((value) => {\n    result = JSON.stringify(value);\n  });\n};\nexport const finish = () => {\n  resolveFirst?.(1);\n};\nexport const isSettled = () => result === "" || result === ${JSON.stringify(expected)};\n`;
    const CASES = [
      ["all", "[1,2]", 3],
      ["allSettled", '[{"status":"fulfilled","value":1},{"status":"fulfilled","value":2}]', 3],
      ["any", "2", 2],
    ] as const;

    it.each(CASES)("agrees with Node (%s)", async (combinator, expected) => {
      const path = join(directory, `${combinator}.ts`);
      writeFileSync(path, getSource(combinator, expected));
      expect(runStepsInNode(path, ["start", "finish"])).toEqual(
        Array.from({ length: 3 }, () => ({ isSettled: true })),
      );
      expectCounts(await checkModel(getSource(combinator, expected))).toEqual(["deadlock", 3, 3]);
    });

    it.each(CASES)("rejects another result (%s)", async (combinator, _expected, violatedStates) => {
      expectCounts(await checkModel(getSource(combinator, "[]"))).toEqual([
        "invariant-violation",
        violatedStates,
        violatedStates,
      ]);
    });

    it.each(CASES)(
      "numbers the state natively as ESCanonical does (%s)",
      async (combinator, expected) => {
        expectCounts(
          await checkModel(getSource(combinator, expected), "spec.ts", "compared"),
        ).toEqual(["deadlock", 3, 3]);
      },
    );
  });

  describe("keeps the functions that a pending built-in leaves across a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-kept-builtin-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const SOURCES = {
      finally: (expected: string) => `
        let resolveFirst: ((value: number) => void) | undefined = undefined;
        let result = "";
        export const start = () => {
          if (resolveFirst !== undefined) return;
          void new Promise<number>((resolve) => {
            resolveFirst = resolve;
          })
            .finally(() => {})
            .then((value) => {
              result = String(value);
            });
        };
        export const finish = () => {
          resolveFirst?.(1);
        };
        export const isSettled = () => result === "" || result === "${expected}";
      `,
      finallyAwaiting: (expected: string) => `
        let settleFirst: ((isFulfilled: boolean) => void) | undefined = undefined;
        let release: (() => void) | undefined = undefined;
        let result = "";
        export const start = () => {
          if (settleFirst !== undefined) return;
          void new Promise<number>((resolve, reject) => {
            settleFirst = (isFulfilled) => (isFulfilled ? resolve(1) : reject(2));
          })
            .finally(
              () =>
                new Promise<void>((resolve) => {
                  release = resolve;
                }),
            )
            .then(
              (value) => {
                result = \`fulfilled \${value}\`;
              },
              (reason: number) => {
                result = \`rejected \${reason}\`;
              },
            );
        };
        export const fulfill = () => {
          settleFirst?.(true);
        };
        export const reject = () => {
          settleFirst?.(false);
        };
        export const finish = () => {
          release?.();
        };
        export const isSettled = () => result === "" || result === "fulfilled 1" || result === "${expected}";
      `,
      messageEvent: (expected: string) => `
        let event: MessageEvent<number> | undefined = undefined;
        export const send = () => {
          if (event !== undefined) return;
          const channel = new MessageChannel();
          channel.port1.onmessage = (received: MessageEvent<number>) => {
            event = received;
            channel.port1.close();
          };
          channel.port2.postMessage(1);
        };
        export const isSettled = () => event === undefined || String(event.data) === "${expected}";
      `,
      revocable: (expected: string) => `
        let revocable: { proxy: { count: number }; revoke: () => void } | undefined = undefined;
        let result = "";
        export const make = () => {
          revocable ??= Proxy.revocable({ count: 1 }, {});
        };
        export const revoke = () => {
          if (revocable === undefined || result !== "") return;
          revocable.revoke();
          try {
            result = String(revocable.proxy.count);
          } catch (error) {
            result = (error as Error).name;
          }
        };
        export const isSettled = () => result === "" || result === "${expected}";
      `,
      fromAsync: (expected: string) => `
        let resolveFirst: ((value: number) => void) | undefined = undefined;
        let result = "";
        export const start = () => {
          if (resolveFirst !== undefined) return;
          void Array.fromAsync([
            new Promise<number>((resolve) => {
              resolveFirst = resolve;
            }),
            2,
          ]).then((values) => {
            result = JSON.stringify(values);
          });
        };
        export const finish = () => {
          resolveFirst?.(1);
        };
        export const isSettled = () => result === "" || result === ${JSON.stringify(expected)};
      `,
      generatorReturn: (expected: string) => `
        async function* numbers() {
          yield 1;
        }
        let resolveFirst: ((value: number) => void) | undefined = undefined;
        let result = "";
        export const start = () => {
          if (resolveFirst !== undefined) return;
          void numbers()
            .return(
              new Promise<number>((resolve) => {
                resolveFirst = resolve;
              }),
            )
            .then((step) => {
              result = JSON.stringify(step);
            });
        };
        export const finish = () => {
          resolveFirst?.(2);
        };
        export const isSettled = () => result === "" || result === ${JSON.stringify(expected)};
      `,
    };
    const CASES = [
      ["finally", ["start", "finish"], "1", 3],
      ["finallyAwaiting", ["start", "reject", "finish"], "rejected 2", 6],
      ["messageEvent", ["send"], "1", 2],
      ["revocable", ["make", "revoke"], "TypeError", 3],
      ["fromAsync", ["start", "finish"], "[1,2]", 3],
      ["generatorReturn", ["start", "finish"], '{"value":2,"done":true}', 3],
    ] as const;

    it.each(CASES)("agrees with Node (%s)", async (name, steps, expected, states) => {
      const path = join(directory, `${name}.ts`);
      writeFileSync(path, SOURCES[name](expected));
      expect(runStepsInNode(path, [...steps])).toEqual(
        Array.from({ length: steps.length + 1 }, () => ({ isSettled: true })),
      );
      expectCounts(await checkModel(SOURCES[name](expected))).toEqual(["deadlock", states, states]);
    });

    it.each(CASES)("rejects another result (%s)", async (name, _steps, _expected, states) => {
      expectCounts(await checkModel(SOURCES[name]("wrong"))).toEqual([
        "invariant-violation",
        states,
        states,
      ]);
    });

    it.each(CASES)(
      "numbers the state natively as ESCanonical does (%s)",
      async (name, _steps, expected, states) => {
        expectCounts(await checkModel(SOURCES[name](expected), "spec.ts", "compared")).toEqual([
          "deadlock",
          states,
          states,
        ]);
      },
    );
  });

  describe("keeps an iterator across a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-kept-iterator-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const SOURCES = {
      string: (expected: string) => `
        let iterator: StringIterator<string> | undefined = undefined;
        let result = "";
        export const start = () => {
          if (iterator !== undefined) return;
          iterator = "ab"[Symbol.iterator]();
          iterator.next();
        };
        export const finish = () => {
          if (iterator === undefined || result !== "") return;
          result = JSON.stringify(iterator.next());
        };
        export const isRead = () => result === "" || result === ${JSON.stringify(expected)};
      `,
      regExpString: (expected: string) => `
        let iterator: RegExpStringIterator<RegExpExecArray> | undefined = undefined;
        let result = "";
        export const start = () => {
          if (iterator !== undefined) return;
          iterator = "a1b2".matchAll(/\\d/g);
          iterator.next();
        };
        export const finish = () => {
          if (iterator === undefined || result !== "") return;
          result = JSON.stringify(iterator.next().value?.[0]);
        };
        export const isRead = () => result === "" || result === ${JSON.stringify(expected)};
      `,
      forIn: (expected: string) => `
        const object = { a: 1, b: 2 };
        function* getKeys() {
          for (const key in object) yield key;
        }
        let iterator: Generator<string> | undefined = undefined;
        let result = "";
        export const start = () => {
          if (iterator !== undefined) return;
          iterator = getKeys();
          iterator.next();
        };
        export const finish = () => {
          if (iterator === undefined || result !== "") return;
          result = JSON.stringify(iterator.next());
        };
        export const isRead = () => result === "" || result === ${JSON.stringify(expected)};
      `,
      wrapForValid: (expected: string) => `
        let count = 0;
        const source = {
          next: () => ({ value: ++count, done: false }),
        };
        let iterator: IteratorObject<number> | undefined = undefined;
        let result = "";
        export const start = () => {
          if (iterator !== undefined) return;
          iterator = Iterator.from(source);
          iterator.next();
        };
        export const finish = () => {
          if (iterator === undefined || result !== "") return;
          result = JSON.stringify(iterator.next());
        };
        export const isRead = () => result === "" || result === ${JSON.stringify(expected)};
      `,
      helperMap: (expected: string) => `
        let iterator: IteratorObject<number> | undefined = undefined;
        let result = "";
        export const start = () => {
          if (iterator !== undefined) return;
          iterator = [1, 2, 3].values().map((value) => value * 2);
          iterator.next();
        };
        export const finish = () => {
          if (iterator === undefined || result !== "") return;
          result = JSON.stringify(iterator.next());
        };
        export const isRead = () => result === "" || result === ${JSON.stringify(expected)};
      `,
      helperFlatMap: (expected: string) => `
        let iterator: IteratorObject<number> | undefined = undefined;
        let result = "";
        export const start = () => {
          if (iterator !== undefined) return;
          iterator = [1, 2].values().flatMap((value) => [value, value * 10]);
          iterator.next();
        };
        export const finish = () => {
          if (iterator === undefined || result !== "") return;
          result = JSON.stringify(iterator.next());
        };
        export const isRead = () => result === "" || result === ${JSON.stringify(expected)};
      `,
      helperConcat: (expected: string) => `
        let iterator: IteratorObject<number> | undefined = undefined;
        let result = "";
        export const start = () => {
          if (iterator !== undefined) return;
          iterator = Iterator.concat([1, 2], [3]);
          iterator.next();
        };
        export const finish = () => {
          if (iterator === undefined || result !== "") return;
          result = JSON.stringify(iterator.next());
        };
        export const isRead = () => result === "" || result === ${JSON.stringify(expected)};
      `,
    };
    const CASES = [
      ["string", '{"value":"b","done":false}', 3],
      ["regExpString", '"2"', 3],
      ["forIn", '{"value":"b","done":false}', 3],
      ["wrapForValid", '{"value":2,"done":false}', 3],
      ["helperMap", '{"value":4,"done":false}', 3],
      ["helperFlatMap", '{"value":10,"done":false}', 3],
      ["helperConcat", '{"value":2,"done":false}', 3],
    ] as const;

    it.each(CASES)("agrees with Node (%s)", async (name, expected, states) => {
      const path = join(directory, `${name}.ts`);
      writeFileSync(path, SOURCES[name](expected));
      expect(runStepsInNode(path, ["start", "finish"])).toEqual(
        Array.from({ length: 3 }, () => ({ isRead: true })),
      );
      expectCounts(await checkModel(SOURCES[name](expected), "spec.ts", "compared")).toEqual([
        "deadlock",
        states,
        states,
      ]);
    });

    it.each(CASES)("rejects another result (%s)", async (name, _expected, states) => {
      expectCounts(await checkModel(SOURCES[name]("wrong"), "spec.ts", "compared")).toEqual([
        "invariant-violation",
        states,
        states,
      ]);
    });
  });

  describe("keeps a Map or Set iterator across a step that changes its collection", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-kept-collection-iterator-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (collection: string, change: string, changed: string, kept: string) => `
      const collection = ${collection};
      let iterator: IteratorObject<unknown> | undefined = undefined;
      let isChanged = false;
      let result = "";
      export const start = () => {
        if (iterator !== undefined) return;
        iterator = collection.values();
        iterator.next();
      };
      export const change = () => {
        if (iterator === undefined || isChanged || result !== "") return;
        isChanged = true;
        ${change};
      };
      export const finish = () => {
        if (iterator === undefined || result !== "") return;
        result = JSON.stringify(iterator.next().value);
      };
      export const isRead = () => result === "" || result === (isChanged ? ${JSON.stringify(changed)} : ${JSON.stringify(kept)});
    `;
    const MAP = 'new Map([[1, "a"], [2, "b"], [3, "c"]])';
    const SET = "new Set([1, 2, 3])";
    const CASES = [
      ["map-before", MAP, "collection.delete(1)", '"b"', '"b"'],
      ["map-at", MAP, "collection.delete(2)", '"c"', '"b"'],
      ["map-clear", MAP, 'collection.clear(); collection.set(4, "d")', '"d"', '"b"'],
      ["set-before", SET, "collection.delete(1)", "2", "2"],
      ["set-at", SET, "collection.delete(2)", "3", "2"],
      ["set-clear", SET, "collection.clear(); collection.add(4)", "4", "2"],
    ] as const;

    it.each(CASES)("agrees with Node (%s)", async (name, collection, change, changed, kept) => {
      const path = join(directory, `${name}.ts`);
      writeFileSync(path, getSource(collection, change, changed, kept));
      expect(runStepsInNode(path, ["start", "change", "finish"])).toEqual(
        Array.from({ length: 4 }, () => ({ isRead: true })),
      );
      expectCounts(
        await checkModel(getSource(collection, change, changed, kept), "spec.ts", "compared"),
      ).toEqual(["deadlock", 5, 5]);
    });

    it.each(CASES)(
      "rejects another result (%s)",
      async (_name, collection, change, _changed, kept) => {
        expectCounts(
          await checkModel(getSource(collection, change, "wrong", kept), "spec.ts", "compared"),
        ).toEqual(["invariant-violation", 5, 5]);
      },
    );
  });

  describe("keeps a time of the host's clock that only a built-in holds across a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-kept-time-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const HOLDERS = {
      weakMap: (read: string) => `
        const key = {};
        const times = new WeakMap<object, number>();
        let result = "";
        export const start = () => {
          if (times.has(key)) return;
          times.set(key, ${read});
        };
        export const finish = () => {
          if (!times.has(key) || result !== "") return;
          result = String(compare(times.get(key) ?? 0));
        };
      `,
      finally: (read: string) => `
        let release: (() => void) | undefined = undefined;
        let result = "";
        export const start = () => {
          if (release !== undefined) return;
          Promise.reject(${read})
            .finally(
              () =>
                new Promise<void>((resolve) => {
                  release = resolve;
                }),
            )
            .catch((time: number) => {
              result = String(compare(time));
            });
        };
        export const finish = () => {
          release?.();
        };
      `,
      any: (read: string) => `
        let rejectSecond: ((reason: number) => void) | undefined = undefined;
        let result = "";
        export const start = () => {
          if (rejectSecond !== undefined) return;
          Promise.any([
            Promise.reject(${read}),
            new Promise<number>((_resolve, reject) => {
              rejectSecond = reject;
            }),
          ]).catch((error: AggregateError) => {
            result = String(compare(error.errors[0]));
          });
        };
        export const finish = () => {
          rejectSecond?.(0);
        };
      `,
      generator: (read: string) => `
        let result = "";
        function* run(): Generator<undefined, void, undefined> {
          const time = ${read};
          yield;
          result = String(compare(time));
        }
        let iterator: Generator<undefined, void, undefined> | undefined = undefined;
        export const start = () => {
          if (iterator !== undefined) return;
          iterator = run();
          iterator.next();
        };
        export const finish = () => {
          iterator?.next();
        };
      `,
    };
    const getSource = (holder: keyof typeof HOLDERS, read: string, relation: string) =>
      `const compare = (time: number) => time ${relation} ${read};\n${HOLDERS[holder](read)}\nexport const isTrue = () => result !== "false";\n`;
    const CASES = [
      ["weakMap", 3, 4, "canonical"],
      ["finally", 3, 4, "canonical"],
      ["any", 3, 4, "canonical"],
      ["generator", 3, 4, "compared"],
    ] as const;

    it.each(CASES)(
      "agrees with Node that a time of performance.now comes no later than the next (%s)",
      async (holder, states) => {
        const path = join(directory, `${holder}.ts`);
        writeFileSync(path, getSource(holder, "performance.now()", "<="));
        expect(runStepsInNode(path, ["start", "finish"])).toEqual(
          Array.from({ length: 3 }, () => ({ isTrue: true })),
        );
        expectCounts(await checkModel(getSource(holder, "performance.now()", "<="))).toEqual([
          "deadlock",
          states,
          states,
        ]);
      },
    );

    it.each(CASES)(
      "takes the run where a time of Date.now differs from the next (%s)",
      async (holder, _states, violationStates, mode) => {
        expectCounts(
          await checkModel(getSource(holder, "Date.now()", "==="), "spec.ts", mode),
        ).toEqual(["invariant-violation", violationStates, violationStates]);
      },
    );

    it.each(CASES)("scans the times natively as ESCanonical does (%s)", async (holder, states) => {
      expectCounts(
        await checkModel(getSource(holder, "performance.now()", "<="), "spec.ts", "compared"),
      ).toEqual(["deadlock", states, states]);
    });
  });

  describe("takes each way where a step looks up a time from the host's clock", () => {
    const EQUALS = 'last = at === 0 || at === 1000 ? "known" : "other";';
    const getSource = (step: string, invariant: string) =>
      `let at = 1;\nlet last = "none";\nexport const visit = () => {\n  at = Date.now();\n  ${step}\n};\nexport const isRight = () => last !== "${invariant}";\n`;

    it.each([
      [
        "a switch",
        'switch (at) {\n    case 0:\n    case 1000:\n      last = "known";\n      break;\n    default:\n      last = "other";\n  }',
      ],
      ["includes", 'last = [0, 1000].includes(at) ? "known" : "other";'],
      ["indexOf", 'last = [0, 1000].indexOf(at) === -1 ? "other" : "known";'],
      ["Object.is", 'last = Object.is(at, 0) || Object.is(at, 1000) ? "known" : "other";'],
      ["a Map", 'last = new Map([[0, "known"], [1000, "known"]]).get(at) ?? "other";'],
      ["a Set", 'last = new Set([0, 1000]).has(at) ? "known" : "other";'],
    ])("as === does (%s)", async (_form, step) => {
      const expected = await checkModel(getSource(EQUALS, "never"));
      expect(expected.distinct).toBe(6);
      expectCounts(await checkModel(getSource(step, "never"))).toEqual(getCounts(expected));
      for (const outcome of ["known", "other"]) {
        expectCounts(await checkModel(getSource(step, outcome))).toEqual(
          getCounts(await checkModel(getSource(EQUALS, outcome))),
        );
      }
    });

    it("keeps two times in a Set where they differ", async () => {
      const getSeen = (relation: string) =>
        `const seen = new Set<number>();\nexport const add = () => {\n  if (seen.size < 2) seen.add(Date.now());\n};\nexport const isSmall = () => seen.size ${relation} 2;\n`;
      const right = await checkModel(getSeen("<="), "spec.ts", "compared");
      expect([right.message, right.distinct]).toEqual([undefined, 4]);
      expect((await checkModel(getSeen("<"), "spec.ts", "compared")).status).toBe(
        "invariant-violation",
      );
    });
  });

  describe("runs the step after a job outside the job, as Node does", () => {
    const getSource = (operator: string) =>
      `let count = 0;\nexport const once = () => {\n  if (count === 0) Promise.resolve().then(() => {\n    count = 1;\n  });\n};\nexport const twice = () => {\n  if (count === 0) {\n    Promise.resolve();\n    Promise.resolve().then(() => {\n      count = 1;\n    });\n  }\n};\nexport const isSmall = () => count ${operator} 1;\n`;

    it("agrees with Node, whichever promise the last job settled", async () => {
      expectCounts(await checkModel(getSource("<="))).toEqual(["deadlock", 2, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"))).toEqual(["invariant-violation", 2, 2]);
    });

    it("derefs a WeakRef whose target the module keeps after a step's job", async () => {
      expectCounts(
        await checkModel(
          `export const target = { size: 1 };\nconst ref = new WeakRef(target);\nlet count = 0;\nexport const tick = () => {\n  if (count < 1) Promise.resolve().then(() => {\n    count += 1;\n  });\n};\nexport const look = () => {\n  if (ref.deref() !== target) throw new Error("collected");\n};\nexport const isSmall = () => count <= 1;\n`,
        ),
      ).toEqual(["deadlock", 2, 2]);
    });
  });

  describe("runs the jobs that a step queues before its immediates, as Node does", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-loop-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getPath = (rest: string) => {
      const path = join(directory, `loop-${rest}.ts`);
      writeFileSync(
        path,
        `let rounds = 0;\nlet order = "";\nexport const start = () => {\n  if (rounds >= 2) {\n    rounds = 2;\n    return;\n  }\n  rounds += 1;\n  setImmediate(() => {\n    order += "i";\n    queueMicrotask(() => {\n      order += "n";\n    });\n  });\n  setImmediate(() => {\n    order += "j";\n  });\n  queueMicrotask(() => {\n    order += "m";\n  });\n  Promise.resolve().then(() => {\n    order += "p";\n  });\n  order += "s";\n};\nexport const isOrdered = () => /^(smp|(smp){1,2}(${rest}){1,2}|smp${rest}smp|(smp${rest}){2}|smpsmp)?$/.test(order);\n`,
      );
      return path;
    };

    it("agrees with Node", async () => {
      const path = getPath("inj");
      expect(runStepsInNode(path, ["start", "start", "start"])).toEqual(
        Array.from({ length: 4 }, () => ({ isOrdered: true })),
      );
      expectCounts(await checkModel(readFileSync(path, "utf8"), path)).toEqual(["success", 8, 13]);
    });

    it("rejects another result", async () => {
      const path = getPath("ijn");
      expect(runStepsInNode(path, ["start"])).toEqual([{ isOrdered: true }, { isOrdered: false }]);
      const result = await checkModel(readFileSync(path, "utf8"), path);
      expect([result.status, result.trace?.length]).toEqual(["invariant-violation", 3]);
    });

    const getRoundPath = (expected: string) => {
      const path = join(directory, `round-${expected}.ts`);
      writeFileSync(
        path,
        `let rounds = 0;\nlet order = "";\nexport const start = () => {\n  if (rounds >= 2) {\n    rounds = 2;\n    return;\n  }\n  rounds += 1;\n  setImmediate(() => {\n    order += "i";\n    queueMicrotask(() => {\n      order += "n";\n    });\n  });\n  setImmediate(() => {\n    order += "j";\n  });\n  queueMicrotask(() => {\n    order += "m";\n  });\n  Promise.resolve().then(() => {\n    order += "p";\n  });\n  order += "s";\n};\nexport const isOrdered = () => order === "${expected}".repeat(rounds);\n`,
      );
      return path;
    };

    it("reports the state where the immediates of a round still wait", async () => {
      const path = getRoundPath("smpinj");
      expect(runStepsInNode(path, ["start", "start", "start"])).toEqual(
        Array.from({ length: 4 }, () => ({ isOrdered: true })),
      );
      expect(runAtOnce(path, "start", "isOrdered")).toBe("false\n");
      for (const expected of ["smpinj", "smpijn"]) {
        const early = getRoundPath(expected);
        const result = await checkModel(readFileSync(early, "utf8"), early);
        expect([result.status, result.trace?.length]).toEqual(["invariant-violation", 2]);
      }
    });

    it("counts a step that leaves a timer and an immediate before they run", async () => {
      const result = await checkModel(
        "let count = 0;\nexport const start = () => {\n  count += 1;\n  setImmediate(() => {});\n  setTimeout(() => {});\n};\nexport const isSmall = () => count < 3;\n",
      );
      expect([result.name, result.trace?.length], result.message).toEqual(["isSmall", 6]);
    });

    const getRace = (invariant: string, load: string) =>
      `let order = "";\nexport const start = () => {\n  if (order !== "") return;\n  order = "s";\n  setImmediate(() => {\n    order += "i";\n  });\n  setTimeout(() => {\n    order += "t";\n  });\n};\nexport const isAllowed = () => ${invariant};\n${load}`;

    it.each(["sit", "sti"])("finds the order %s of a timer and an immediate", async (order) => {
      expect((await checkModel(getRace("order.length <= 3", ""))).status).toBe("deadlock");
      const found = await checkModel(getRace(`order !== "${order}"`, ""));
      expect(found.name, found.message).toBe("isAllowed");
    });

    it("stops where a module's load waits for a timer and an immediate, which Node runs as its clock decides", async () => {
      const result = await checkModel(
        getRace("true", "start();\nawait new Promise((resolve) => setImmediate(resolve));\n"),
      );
      expect(result.message).toContain(
        "tla-ts can't tell whether Node runs a timer or an immediate first, which its clock decides",
      );
    });
  });

  describe("checks an ES module that reads the host's console", () => {
    const getSource = (operator: string) =>
      `let count = 0;\nexport const tick = () => {\n  if (count < 2 && typeof console.warn === "function") count += 1;\n};\nexport const isSmall = () => count ${operator} 2;\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("<="), "spec.mts")).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("<"), "spec.mts")).toEqual([
        "invariant-violation",
        3,
        3,
      ]);
    });
  });

  describe("checks the functions that a CommonJS module exports by name", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-commonjs-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (operator: string, mode?: "compared") => {
      const source = `let count = 0;\nfunction tick() {\n  if (count < 2) count += 1;\n}\nfunction isSmall() {\n  return count ${operator} 2;\n}\nexports.tick = tick;\nexports.isSmall = isSmall;\n`;
      const path = join(directory, `${mode ?? "spec"}-${operator === "<" ? "less" : "most"}.cjs`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("agrees with Node", async () => {
      expectCounts(await innerCheck("<=")).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await innerCheck("<")).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck("<=", "compared")).toEqual(["deadlock", 3, 3]);
    });
  });

  describe("checks a model whose actions count without end within its bound", () => {
    const getSource = (innerCheck: string) =>
      `let count = 0;\nexport const tick = () => {\n  count += 1;\n};\nexport const isSmall = () => ${innerCheck};\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("count < 3"))).toEqual(["invariant-violation", 4, 4]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("count < 2"))).toEqual(["invariant-violation", 3, 3]);
    });

    it("stops where the invariant holds within the bound, never reporting success", async () => {
      const result = await checkModel(getSource("count >= 0"));
      expect(result.status).not.toBe("success");
      expect(result.message).toContain(
        "tla-ts can't check a model whose states never end: an action counts count on at each step",
      );
    });
  });

  describe("stops at a function that returns a boolean and writes state, as both an action and an invariant do", () => {
    const getSource = (read: string) => `
      let count = 0;
      let listener = "none";
      const untrack = (read: () => number) => {
        const previous = listener;
        listener = "untracked";
        try {
          return read();
        } finally {
          listener = previous;
        }
      };
      export const increment = () => {
        if (count < 3) count += 1;
      };
      export const isSmall = () => ${read} < 2;
    `;

    it("stops where it restores what it writes", async () => {
      const result = await checkModel(getSource("untrack(() => count)"));
      expect(result.status).not.toBe("success");
      expect(result.message).toContain(
        "tla-ts can't tell whether isSmall is an action or an invariant: it returns a boolean, as an invariant does, and writes listener, as an action does",
      );
    });

    it("finds Node's violation where it writes no state", async () => {
      const explored = await exploreInNode(getSource("count"), "spec.ts");
      expect(explored.status).toBe("invariant-violation");
      expectCounts(await checkModel(getSource("count"))).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("stops where a function whose return type may be a boolean returns false", () => {
    const getSource = (returned: string, isZ = true) => `
      let text = "abc";
      export const append = () => {
        if (text.length < 4) text += "${isZ ? "z" : "y"}";
      };
      export const hasNoZ = ()${returned === "" ? "" : `: ${returned}`} => !text.includes("z");
    `;
    const STOP =
      "tla-ts can't tell whether hasNoZ is an invariant: it returns false, and its return type may be a boolean but needn't be";

    it("stops for any, unknown and a union with a boolean", async () => {
      for (const returned of ["any", "unknown", "boolean | undefined"]) {
        const result = await checkModel(getSource(returned));
        expect(result.status).not.toBe("success");
        expect(result.message).toContain(STOP);
      }
    });

    it("names a default export in the stop", async () => {
      const result = await checkModel(
        "let reads = 0;\nexport const read = () => {\n  if (reads < 2) reads += 1;\n};\nexport default (): unknown => reads < 1;\n",
      );
      expect(result.message).toContain(
        "tla-ts can't tell whether default is an invariant: it returns false",
      );
    });

    it("checks the rest of the states where it never returns false, as Node finds", async () => {
      const explored = await exploreInNode(getSource("boolean", false), "spec.ts");
      expect(explored.status).toBe("deadlock");
      expectCounts(await checkModel(getSource("any", false))).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("finds Node's violation where the function returns a boolean", async () => {
      const explored = await exploreInNode(getSource("boolean"), "spec.ts");
      expect(explored.status).toBe("invariant-violation");
      expectCounts(await checkModel(getSource(""))).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("stops where an async function with no parameters resolves to false", () => {
    const getSource = (isZ: boolean, declared: string, modifier = "async ") => `
      let text = "abc";
      export const append = () => {
        if (text.length < 4) text += "${isZ ? "z" : "y"}";
      };
      export const hasNoZ = ${modifier}()${declared} => !text.includes("z");
    `;
    const STOP =
      "tla-ts can't tell whether hasNoZ is an invariant: it resolves to false, and only a function that returns a boolean is one";

    it.each(["", ": Promise<boolean>", ": Promise<any>", ": Promise<boolean | undefined>"])(
      "stops for the return type %s",
      async (declared) => {
        const result = await checkModel(getSource(true, declared));
        expect(result.status).not.toBe("success");
        expect(result.message).toContain(STOP);
      },
    );

    it("checks the rest of the states where it never resolves to false, as Node finds", async () => {
      const explored = await exploreInNode(getSource(false, "", ""), "spec.ts");
      expect(explored.status).toBe("deadlock");
      expectCounts(await checkModel(getSource(false, ""))).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("keeps what an action changed before it threw its own error, as Node does", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-thrown-step-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (validated: string) => `
      let balance = 2;
      export const withdraw = (amount: 1 | 2 | 3) => {
        ${validated}
      };
      export const nonNegative = () => balance >= 0;
    `;

    it("finds the state that a throw after a write leaves, as Node reaches it", async () => {
      const source = getSource(
        'balance -= amount;\n        if (balance < 0) throw new Error("insufficient funds");',
      );
      const path = join(directory, "throw.ts");
      writeFileSync(path, source);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const m = await import(${JSON.stringify(pathToFileURL(path).href)});\ntry { m.withdraw(3); } catch {}\nconsole.log(m.nonNegative());`,
        ],
        { encoding: "utf8" },
      );
      expect(node.stdout).toBe("false\n");
      const result = await checkModel(source, "spec.ts", "canonical", undefined, undefined, false);
      expect(result.status).toBe("invariant-violation");
      expect(result.trace?.at(-1)).toEqual({ balance: "-1" });
    });

    it.each([
      ["a promise job", "Promise.resolve().then(() => { balance -= amount; });"],
      ["a timer", "setTimeout(() => { balance -= amount; }, 0);"],
    ])("runs %s that the action queued before it threw, as Node does", async (name, queued) => {
      const source = getSource(
        `${queued}\n        if (balance < amount) throw new Error("insufficient funds");`,
      );
      const path = join(directory, `${name.replaceAll(" ", "-")}.ts`);
      writeFileSync(path, source);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const m = await import(${JSON.stringify(pathToFileURL(path).href)});\ntry { m.withdraw(3); } catch {}\nawait new Promise((resolve) => setTimeout(resolve, 5));\nconsole.log(m.nonNegative());`,
        ],
        { encoding: "utf8" },
      );
      expect(node.stdout).toBe("false\n");
      const result = await checkModel(source, "spec.ts", "canonical", undefined, undefined, false);
      expect(result.status).toBe("invariant-violation");
      expect(result.trace?.at(-1)).toEqual({ balance: "-1" });
    });

    it("makes no step where the action throws before it writes", async () => {
      const result = await checkModel(
        getSource(
          'if (balance < amount) throw new Error("insufficient funds");\n        balance -= amount;',
        ),
        "spec.ts",
        "canonical",
        undefined,
        undefined,
        false,
      );
      expectCounts(result).toEqual(["deadlock", 3, 4]);
    });

    it("keeps what a check changed before it threw its own error", async () => {
      const result = await checkModel(
        `let count = 0;
        const seen: number[] = [];
        export const step = () => {
          if (count < 1) count += 1;
        };
        export const peek = (): number => {
          if (count === 1) {
            const list = seen;
            list.push(count);
            throw new Error("peeked");
          }
          return count;
        };
        export const isEmpty = () => seen.length === 0;`,
        "spec.ts",
        "canonical",
        undefined,
        undefined,
        false,
      );
      expect(result.status).toBe("invariant-violation");
    });
  });

  describe("fails where a call leaves a promise rejected with no handler, as Node's process ends", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-floating-rejection-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (floated: string) => `
      let cart: string[] = [];
      const syncCart = async () => {
        await null;
        throw new Error("offline");
      };
      export const add = (item: "a" | "b") => {
        if (cart.length >= 2) return;
        cart.push(item);
        ${floated}
      };
      export const noDuplicates = () => new Set(cart).size === cart.length;
    `;
    const FAILURE = '"a promise is left rejected with no handler: offline"';

    it("fails at an action's floating promise, which Node ends the process on", async () => {
      const path = join(directory, "cart.ts");
      writeFileSync(path, getSource("void syncCart();"));
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `(await import(${JSON.stringify(pathToFileURL(path).href)})).add("a");`,
        ],
        { encoding: "utf8" },
      );
      expect([node.status, node.stderr]).toEqual([1, expect.stringContaining("Error: offline")]);
      const result = await checkModel(
        getSource("void syncCart();"),
        "spec.ts",
        "canonical",
        undefined,
        undefined,
        false,
      );
      expect(result.status).toBe("error");
      expect(result.message).toContain(
        '"add throws: a promise is left rejected with no handler: offline (arguments <<\\"a\\">>, at spec.ts:7)"',
      );
    });

    it("fails at a check's floating promise", async () => {
      const result = await checkModel(
        `let count = 0;
        export const step = () => {
          if (count < 1) count += 1;
        };
        export const look = () => {
          if (count === 1) void Promise.reject(new Error("offline"));
          return count;
        };`,
        "spec.ts",
        "canonical",
        undefined,
        undefined,
        false,
      );
      expect(result.status).toBe("error");
      expect(result.message).toContain(FAILURE);
    });

    it("handles an async action's own promise, as a caller's await does", async () => {
      const result = await checkModel(
        getSource("").replace(
          "export const add = (item",
          `export const save = async (item: "a" | "b") => {
        if (cart.includes(item)) throw new Error("saved");
      };
      export const add = (item`,
        ),
        "spec.ts",
        "canonical",
        undefined,
        undefined,
        false,
      );
      expect(result.status).toBe("invariant-violation");
    });

    it("fails at a floating promise that rejects after the action's own promise rejects", async () => {
      const result = await checkModel(
        getSource("").replace(
          "export const add = (item",
          `export const save = async (item: "a" | "b") => {
        setTimeout(() => void syncCart(), 0);
        throw new Error("saved");
      };
      export const add = (item`,
        ),
        "spec.ts",
        "canonical",
        undefined,
        undefined,
        false,
      );
      expect([result.status, result.message]).toEqual([
        "assumption-violation",
        expect.stringContaining(FAILURE.slice(1, -1)),
      ]);
    });
  });

  describe("keeps a CommonJS module's require in the state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-require-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (operator: string, mode?: "compared") => {
      const source = `let count = 0;\nfunction tick() {\n  if (count < 2 && typeof require === "function") count += 1;\n}\nfunction isSmall() {\n  return count ${operator} 2;\n}\nexports.tick = tick;\nexports.isSmall = isSmall;\n`;
      const path = join(directory, `${mode ?? "spec"}-${operator === "<" ? "less" : "most"}.cjs`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("agrees with Node", async () => {
      expectCounts(await innerCheck("<=")).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await innerCheck("<")).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck("<=", "compared")).toEqual(["deadlock", 3, 3]);
    });
  });

  describe("keeps Node's util in the state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-util-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (
      operator: string,
      mode?: "compared",
      read = "util.TextEncoder === TextEncoder",
    ) => {
      const source = `const util = require("util");\nlet count = 0;\nfunction tick() {\n  if (count < 2 && ${read}) count += 1;\n}\nfunction isSmall() {\n  return count ${operator} 2;\n}\nexports.tick = tick;\nexports.isSmall = isSmall;\n`;
      const path = join(directory, `${mode ?? "spec"}-${operator === "<" ? "less" : "most"}.cjs`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("agrees with Node", async () => {
      expectCounts(await innerCheck("<=")).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await innerCheck("<")).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck("<=", "compared")).toEqual(["deadlock", 3, 3]);
    });

    it("keeps all of util where the program reads more than TextEncoder", async () => {
      const read = 'util.format("%d", count) === String(count)';
      expectCounts(await innerCheck("<=", "compared", read)).toEqual(["deadlock", 3, 3]);
      expectCounts(await innerCheck("<", undefined, read)).toEqual(["invariant-violation", 3, 3]);
    });
  });

  describe("keeps a StringDecoder in the state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-decoder-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (decode: string, mode?: "compared") => {
      const source = `import { StringDecoder } from "node:string_decoder";
const input = Buffer.from("é€");
const decoder = new StringDecoder("utf8");
let read = 0;
let text = "";
const receive = (count: number) => {
  if (read + count > input.length) return;
  const chunk = input.subarray(read, read + count);
  text += ${decode};
  read += count;
};
export const receiveOne = () => receive(1);
export const receiveTwo = () => receive(2);
export const isWhole = () => "é€".startsWith(text);
`;
      const path = join(directory, `${mode ?? "spec"}-${decode.length}.ts`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("keeps decoders apart by the leftover bytes that lastChar shows, as Node does", async () => {
      expectCounts(await innerCheck("decoder.write(chunk)")).toEqual(["deadlock", 8, 14]);
    });

    it("finds a character that chunks split without a decoder", async () => {
      expect((await innerCheck("chunk.toString()")).status).toBe("invariant-violation");
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck("decoder.write(chunk)", "compared")).toEqual([
        "deadlock",
        8,
        14,
      ]);
    });
  });

  describe("keeps a Writable in the state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-stream-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (finished: string, mode?: "compared") => {
      const source = `import { Writable } from "node:stream";
const LIMIT = 2;
let written = 0;
let isFinished = false;
const pending: (() => void)[] = [];
const sink = new Writable({
  highWaterMark: LIMIT,
  write(chunk: Buffer, _encoding, done) {
    pending.push(() => {
      written += chunk.length;
      done();
    });
  },
});
sink.on("finish", () => {
  isFinished = true;
});
export const write = () => {
  if (!sink.writableEnded && written + sink.writableLength < LIMIT) sink.write("x");
};
export const flush = () => {
  pending.shift()?.();
};
export const end = () => {
  if (!sink.writableEnded) sink.end();
};
export const isFinishedLast = () => !isFinished || ${finished};
`;
      const path = join(directory, `${mode ?? "spec"}-${finished.length}.ts`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };
    const isDrained = "(pending.length === 0 && sink.writableLength === 0)";

    it("finds the 15 states that Node's own Writable reaches", async () => {
      expectCounts(await innerCheck(isDrained)).toEqual(["success", 15, 26]);
    });

    it("finds a finish that a wrong invariant rules out", async () => {
      expect((await innerCheck("written < LIMIT")).status).toBe("invariant-violation");
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck(isDrained, "compared")).toEqual(["success", 15, 26]);
    });
  });

  describe("keeps a hash and a secret key in the state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-crypto-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (hashed: string, mode?: "compared") => {
      const source = `import { createHash, createSecretKey, type Hash, type KeyObject } from "node:crypto";
let hash: Hash = createHash("sha256");
let text = "";
let digest = "";
let key: KeyObject = createSecretKey(Buffer.from("a"));
export const add = () => {
  if (digest !== "" || text.length === 2) return;
  hash.update("x");
  text += "x";
};
export const finish = () => {
  if (digest === "") digest = hash.digest("hex");
};
export const restart = () => {
  hash = createHash("sha256");
  text = "";
  digest = "";
};
export const rotate = () => {
  key = createSecretKey(Buffer.from(key.export().toString() === "a" ? "b" : "a"));
};
export const isTextHashed = () =>
  digest === "" || digest === createHash("sha256").update(${hashed}).digest("hex");
export const isKeyShort = () => key.symmetricKeySize === 1;
`;
      const path = join(directory, `${mode ?? "spec"}-${hashed.length}.ts`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("finds one state for each text, digest and key", async () => {
      expectCounts(await innerCheck("text")).toEqual(["success", 12, 35]);
    });

    it("finds a text that a wrong invariant rules out", async () => {
      expect((await innerCheck('"x"')).status).toBe("invariant-violation");
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck("text", "compared")).toEqual(["success", 12, 35]);
    });
  });

  describe("keeps gzipped bytes in the state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-gzip-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (reset: string, mode?: "compared") => {
      const source = `import { gunzipSync, gzip } from "node:zlib";
let text = "";
let packed: Buffer | undefined;
export const add = () => {
  if (text.length === 2) return;
  text += "a";
${reset}};
export const pack = () => {
  gzip(text, (_error, result) => {
    packed = result;
  });
};
export const isCurrent = () => packed === undefined || gunzipSync(packed).toString() === text;
`;
      const path = join(directory, `${mode ?? "spec"}-${reset.length}.ts`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("finds each text with and without its bytes", async () => {
      expectCounts(await innerCheck("  packed = undefined;\n")).toEqual(["success", 6, 11]);
    });

    it("finds bytes that a change of the text leaves behind", async () => {
      expect((await innerCheck("")).status).toBe("invariant-violation");
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck("  packed = undefined;\n", "compared")).toEqual([
        "success",
        6,
        11,
      ]);
    });
  });

  it("leaves the input of a gzip as it was after its callback", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-gzip-input-"));
    const source = `import { gzip } from "node:zlib";
const input = new Uint8Array([97]);
let size = 0;
export const pack = () => {
  gzip(input, (_error, packed) => {
    size = packed.length;
  });
};
export const clear = () => {
  size = 0;
};
`;
    const path = join(directory, "spec.ts");
    writeFileSync(path, source);
    const result = await checkModel(source, path);
    rmSync(directory, { recursive: true, force: true });
    expectCounts(result).toEqual(["success", 2, 5]);
  });

  it("runs zlib in a program that looks up a time in a Map", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-gzip-clock-"));
    const source = `import { gunzipSync, gzip } from "node:zlib";
const seen = new Map<number, string>();
let packed: Buffer | undefined;
let outcome = "";
export const start = () => {
  if (seen.size > 0) return;
  gzip("first", (_error, result) => {
    packed = result;
    seen.set(Date.now(), "first");
  });
};
export const look = () => {
  if (packed === undefined || outcome !== "") return;
  const text = gunzipSync(packed).toString();
  outcome = seen.get(Date.now()) === text ? "same time" : "later";
};
`;
    const path = join(directory, "spec.ts");
    writeFileSync(path, source);
    const result = await checkModel(source, path);
    rmSync(directory, { recursive: true, force: true });
    expectCounts(result).toEqual(["deadlock", 5, 5]);
  });

  describe("keeps a live Gzip in the state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-gzip-stream-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (write: string, mode?: "compared") => {
      const source = `import { createGzip, gunzipSync, type Gzip } from "node:zlib";
let stream: Gzip;
let text: string;
let chunks: Buffer[];
let isDone: boolean;
export const restart = () => {
  stream = createGzip();
  text = "";
  chunks = [];
  isDone = false;
  stream.on("data", (chunk: Buffer) => chunks.push(chunk));
  stream.on("end", () => {
    isDone = true;
  });
};
restart();
export const add = () => {
  if (stream.writableEnded || text.length === 2) return;
  text += "a";
  ${write}
};
export const finish = () => {
  if (!stream.writableEnded) stream.end();
};
export const isWhole = () => !isDone || gunzipSync(Buffer.concat(chunks)).toString() === text;
`;
      const path = join(directory, `${mode ?? "spec"}-${write.length}.ts`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("finds each text, written and finished", async () => {
      expectCounts(await innerCheck('stream.write("a");')).toEqual(["success", 6, 12]);
    });

    it("finds a write that the model drops", async () => {
      expect((await innerCheck('if (text.length === 1) stream.write("a");')).status).toBe(
        "invariant-violation",
      );
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck('stream.write("a");', "compared")).toEqual(["success", 6, 12]);
    });
  });

  describe("takes each order of zlib's work and the other tasks of a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-gzip-order-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (
      queue: string,
      length: number,
      claim: string,
      mutation?: [string, string],
      mode?: "compared",
    ) => {
      const source = `import { gzip } from "node:zlib";
let order = "";
export const start = () => {
  if (order !== "") return;
  let seen = "";
  const add = (letter: string) => {
    seen += letter;
    if (seen.length === ${length}) order = seen;
  };
  ${queue}
};
export const isRight = () => order === "" || (${claim});
`;
      const path = join(directory, `${createHash("sha1").update(source).digest("hex")}.ts`);
      writeFileSync(path, source);
      return checkModel(source, path, mode, mutation);
    };
    const MIXED = `setImmediate(add, "i");
  gzip("a", () => add("w"));
  setTimeout(add, 10, "t");
  setImmediate(add, "j");`;
    const isMixedOrder = `["wijt", "twij", "tijw", "ijtw", "ijwt"].includes(order)`;

    it("finds the five orders of Node, whose event loop runs immediates between work and a timer", async () => {
      expectCounts(await innerCheck(MIXED, 4, isMixedOrder)).toEqual(["deadlock", 6, 6]);
    });

    it("rejects a loop that takes every permutation", async () => {
      const result = await innerCheck(MIXED, 4, isMixedOrder, [
        `hasWork == \\E i \\in DOMAIN ready : ready[i].kind = "work"\n      lap == IF OrderTasks(s, {"immediate"}) = <<>> THEN OrderLap(s) ELSE last`,
        "hasWork == TRUE\n      lap == OrderLap(s)",
      ]);
      const last = result.trace?.at(-1);
      expect([result.status, last?.order, last?.["task order"]]).toEqual([
        "invariant-violation",
        '"wtij"',
        '"gzip call 1 finishes, then the timer fires, then the 2 immediates run"',
      ]);
    });

    it("ends each poll phase before the work that it starts", async () => {
      const queue = `gzip("a", () => {
    add("a");
    process.nextTick(add, "n");
    Promise.resolve("p").then(add);
    gzip("b", () => add("b"));
    setImmediate(add, "i");
  });
  gzip("c", () => add("c"));`;
      expectCounts(
        await innerCheck(queue, 6, `["canpib", "anpcib", "anpicb", "anpibc"].includes(order)`),
      ).toEqual(["deadlock", 5, 5]);
    });

    it("combines each order with each way a comparison of times goes", async () => {
      const queue = `const start = Date.now();
  add(Date.now() - start > 5 ? "late" : "soon");
  gzip("a", () => add("w"));
  setImmediate(add, "i");`;
      expectCounts(
        await innerCheck(queue, 6, `["latewi", "lateiw", "soonwi", "sooniw"].includes(order)`),
      ).toEqual(["deadlock", 5, 5]);
    });

    it("merges the orders that end alike", async () => {
      const queue = `gzip("a", () => add("w"));\n  setImmediate(add, "w");`;
      expectCounts(await innerCheck(queue, 2, `order === "ww"`, undefined, "compared")).toEqual([
        "deadlock",
        2,
        3,
      ]);
    });

    it("names the order in which a callback throws", async () => {
      const queue = `gzip("a", () => {
    if (seen === "i") throw new Error("the immediate ran first");
    add("w");
  });
  setImmediate(add, "i");`;
      expect((await innerCheck(queue, 2, "true")).message).toContain("the immediate ran first");
    });

    it("rejects a loop that takes only the first order", async () => {
      expectCounts(
        await innerCheck(MIXED, 4, isMixedOrder, [
          "choices == OrderChoices(s, lap)",
          "choices == SubSeq(OrderChoices(s, lap), 1, 1)",
        ]),
      ).not.toEqual(["deadlock", 6, 6]);
    });
  });

  it("decompresses Brotli in an invariant, which leaves the state as it was", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-brotli-invariant-"));
    const source = `import { brotliDecompressSync } from "node:zlib";
let count = 0;
export const add = () => {
  if (count < 2) count += 1;
};
export const isHello = () =>
  brotliDecompressSync(Buffer.from("iwWAaGVsbG8sIHdvcmxkAw==", "base64")).toString() ===
  "hello, world";
`;
    const path = join(directory, "spec.ts");
    writeFileSync(path, source);
    const result = await checkModel(source, path);
    rmSync(directory, { recursive: true, force: true });
    expectCounts(result).toEqual(["deadlock", 3, 3]);
  });

  describe("keeps the newest page in a cache of Brotli bytes", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-brotli-cache-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const checkCache = (guard: string) => {
      const source = `import { brotliCompress, constants } from "node:zlib";
const params = { [constants.BROTLI_PARAM_QUALITY]: 4 };
let version = 0;
let cached = "";
const publish = (page: string) => {
  const mine = ++version;
  brotliCompress(page, { params }, (_error, packed) => {
    ${guard}cached = packed.toString("base64");
  });
};
export const edit = () => {
  if (version > 0) return;
  publish("draft");
  publish("final");
};
export const isNewest = () => version === 0 || cached === "CwKAZmluYWwD";
`;
      const path = join(directory, `${createHash("sha1").update(source).digest("hex")}.ts`);
      writeFileSync(path, source);
      return checkModel(source, path);
    };

    it("in either order of the two calls", async () => {
      expectCounts(await checkCache("if (mine === version) ")).toEqual(["deadlock", 2, 3]);
    });

    it("and finds the order that keeps an old page", async () => {
      const result = await checkCache("");
      expect([result.status, result.trace?.at(-1)?.["task order"]]).toEqual([
        "invariant-violation",
        '"brotliCompress call 2 finishes, then brotliCompress call 1 finishes"',
      ]);
    });
  });

  it("describes a reference the canonical walk dropped", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-dropped-"));
    const source = `let count = 0;\nfunction tick() {\n  if (count < 2) count += 1;\n}\nexports.tick = tick;\n`;
    const path = join(directory, "spec.cjs");
    writeFileSync(path, source);
    const result = await checkModel(source, path, "canonical", [
      "CanonicalStateOf(s, InitialState, HostFileIds)",
      "CanonicalStateOf(s, InitialState, <<>>)",
    ]);
    rmSync(directory, { recursive: true, force: true });
    expect([result.status, result.message]).toEqual([
      "error",
      expect.stringMatching(
        /^A reference to a dropped node: object \d+ \(ordinary\), held by the state's required entry (\d+)\nrealm: \d+ objects, \d+ environments\nrequired: \1\nfile ids: \nnumbered: \d+ objects, \d+ environments\nwalk: full\npath to the holder: a root\npath to the node: none$/,
      ),
    ]);
  });

  describe("keeps an AsyncLocalStorage in the state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-storage-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (operator: string, mode?: "compared") => {
      const source = `const storage = new (require("async_hooks").AsyncLocalStorage)();\nlet count = 0;\nfunction tick() {\n  if (count < 2 && typeof storage === "object") count += 1;\n}\nfunction isSmall() {\n  return count ${operator} 2;\n}\nexports.tick = tick;\nexports.isSmall = isSmall;\n`;
      const path = join(directory, `${mode ?? "spec"}-${operator === "<" ? "less" : "most"}.cjs`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("agrees with Node", async () => {
      expectCounts(await innerCheck("<=")).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await innerCheck("<")).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck("<=", "compared")).toEqual(["deadlock", 3, 3]);
    });
  });

  describe("keeps an AsyncLocalStorage's store in the state and in a pending promise's reactions", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-stores-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (expected: string, mode?: "compared") => {
      const source = `const storage = new (require("async_hooks").AsyncLocalStorage)();\nlet count = 0;\nlet resolve;\nlet seen = "none";\nfunction tick() {\n  if (count < 2) {\n    count += 1;\n    storage.enterWith(count);\n  }\n}\nfunction wait() {\n  if (resolve === undefined && seen === "none") storage.run("waiting", () => new Promise((settle) => { resolve = settle; }).then(() => { seen = storage.getStore(); }));\n}\nfunction wake() {\n  if (resolve !== undefined) {\n    resolve();\n    resolve = undefined;\n  }\n}\nfunction isSeen() {\n  return (seen === "none" || seen === "${expected}") && storage.getStore() === (count === 0 ? undefined : count);\n}\nexports.tick = tick;\nexports.wait = wait;\nexports.wake = wake;\nexports.isSeen = isSeen;\n`;
      const path = join(directory, `${mode ?? "spec"}-${expected}.cjs`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("agrees with Node", async () => {
      expectCounts(await innerCheck("waiting")).toEqual(["deadlock", 9, 13]);
    });

    it("rejects another result", async () => {
      expectCounts(await innerCheck("count")).toEqual(["invariant-violation", 6, 7]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck("waiting", "compared")).toEqual(["deadlock", 9, 13]);
    });
  });

  describe("keeps the handler of the host's objects in the state", () => {
    const getSource = (innerCheck: string) =>
      `Function.prototype.box = { get: () => "wrong" };\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) count += 1;\n};\nexport const isDecoder = () => ${innerCheck};\n`;

    it("agrees with Node", async () => {
      expectCounts(
        await checkModel(getSource('typeof new TextDecoder() === "object"'), "spec.mjs"),
      ).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(
        await checkModel(getSource('typeof new TextDecoder() === "function"'), "spec.mjs"),
      ).toEqual(["invariant-violation", 1, 1]);
    });

    it("stops where a step reads the AbortController that it makes", async () => {
      const result = await checkModel(
        getSource('new AbortController().reason !== "wrong"'),
        "spec.mjs",
      );
      expect(result.status).not.toBe("invariant-violation");
      expect(result.message).toContain("tla-ts can't run the host's AbortController");
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(
        await checkModel(
          getSource('typeof new TextDecoder() === "object"'),
          "spec.mjs",
          "compared",
        ),
      ).toEqual(["deadlock", 3, 3]);
    });
  });

  describe("keeps an EventTarget and its listeners across a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-kept-target-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (most: number) =>
      `class Counter extends EventTarget {\n  count = 0;\n}\nconst counter = new Counter();\nlet heard = 0;\nconst listener = () => {\n  heard += 1;\n};\nexport const listen = () => {\n  counter.addEventListener("tick", listener);\n};\nexport const mute = () => {\n  counter.removeEventListener("tick", listener);\n};\nexport const tick = () => {\n  if (counter.count === 2) return;\n  counter.count += 1;\n  counter.dispatchEvent(new Event("tick"));\n};\nexport const isHeard = () => heard <= ${most};\n`;

    it("agrees with Node", async () => {
      const path = join(directory, "counter.ts");
      writeFileSync(path, getSource(2));
      expect(runStepsInNode(path, ["listen", "listen", "tick", "mute", "tick"])).toEqual(
        Array.from({ length: 6 }, () => ({ isHeard: true })),
      );
      expectCounts(await checkModel(getSource(2))).toEqual(["success", 15, 24]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource(1))).toEqual(["invariant-violation", 10, 11]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource(2), "spec.ts", "compared")).toEqual([
        "success",
        15,
        24,
      ]);
    });
  });

  describe("keeps an aborted AbortController across a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-kept-abort-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (name: string) =>
      `let controller: AbortController | undefined = undefined;\nlet count = 0;\nexport const open = () => {\n  if (controller !== undefined) return;\n  controller = new AbortController();\n  controller.signal.addEventListener("abort", () => {\n    count += 1;\n  });\n};\nexport const abort = () => {\n  controller?.abort();\n};\nexport const isAborted = () =>\n  controller === undefined ||\n  (controller.signal.aborted ? count === 1 && controller.signal.reason.name === "${name}" : count === 0);\n`;

    it("agrees with Node", async () => {
      const path = join(directory, "abort.ts");
      writeFileSync(path, getSource("AbortError"));
      expect(runStepsInNode(path, ["open", "abort", "abort"])).toEqual(
        Array.from({ length: 4 }, () => ({ isAborted: true })),
      );
      expectCounts(await checkModel(getSource("AbortError"))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource("TimeoutError"))).toEqual([
        "invariant-violation",
        3,
        3,
      ]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource("AbortError"), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });
  });

  describe("stops where a step uses AsyncResource other than to make its objects", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-resource-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const innerCheck = (expression: string, mode?: "compared") => {
      const source = `const { AsyncResource } = require("async_hooks");\nlet count = 0;\nfunction tick() {\n  if (count < 2) count += 1;\n}\nfunction isPlain() {\n  try {\n    return ${expression};\n  } catch {\n    return false;\n  }\n}\nexports.tick = tick;\nexports.isPlain = isPlain;\n`;
      const path = join(directory, `${mode ?? "spec"}-${expression.length}.cjs`);
      writeFileSync(path, source);
      return checkModel(source, path, mode);
    };

    it("agrees with Node", async () => {
      expectCounts(await innerCheck('typeof AsyncResource === "function"')).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });

    it("rejects another result", async () => {
      expectCounts(await innerCheck('typeof AsyncResource === "object"')).toEqual([
        "invariant-violation",
        1,
        1,
      ]);
    });

    it("stops at an instanceof", async () => {
      const result = await innerCheck("!(({}) instanceof AsyncResource)");
      expect(result.status).not.toBe("invariant-violation");
      expect(result.message).toContain("tla-ts can't run the host's AsyncResource");
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await innerCheck('typeof AsyncResource === "function"', "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });
  });

  describe("keeps an AsyncResource across a step", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-kept-resource-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (most: number) =>
      `import { AsyncResource } from "node:async_hooks";\nlet resource: AsyncResource | undefined = undefined;\nlet count = 0;\nexport const keep = () => {\n  resource ??= new AsyncResource("task");\n};\nexport const run = () => {\n  if (count < 1) {\n    resource?.runInAsyncScope(() => {\n      count += 1;\n    });\n  }\n};\nexport const isSmall = () => count <= ${most};\n`;

    it("agrees with Node", async () => {
      const path = join(directory, "resource.ts");
      writeFileSync(path, getSource(1));
      expect(runStepsInNode(path, ["keep", "run", "run"])).toEqual(
        Array.from({ length: 4 }, () => ({ isSmall: true })),
      );
      expectCounts(await checkModel(getSource(1))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource(0))).toEqual(["invariant-violation", 3, 3]);
    });

    it("numbers the state natively as ESCanonical does", async () => {
      expectCounts(await checkModel(getSource(1), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });
  });

  describe("settles a step of a program that queues no jobs", () => {
    const getSource = (limit: number) =>
      `// Each step then counts one more.\nlet count = 0;\nexport const step = () => {\n  if (count < 2) count++;\n};\nexport const isSmall = () => count < ${limit};\n`;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource(3))).toEqual(["deadlock", 3, 3]);
    });

    it("rejects another result", async () => {
      expectCounts(await checkModel(getSource(2))).toEqual(["invariant-violation", 3, 3]);
    });
  });

  describe("reads the tags of a function that a module re-exports from another .ts file", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-imported-tags-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const counter = `import { TLA } from "tla";
let count = 0;
export const increment = () => {
  count += 1;
};
export const small = TLA.constraint(() => count < 3);
`;
    writeFileSync(join(directory, "c.ts"), counter);

    it.each([
      ["star.ts", 'export * as m from "./c.ts";\n'],
      ["named.ts", 'export { increment, small } from "./c.ts";\n'],
    ])(
      "takes %s's re-exported TLA.constraint as a constraint, as the file itself does",
      async (file, source) => {
        const direct = await checkModel(counter, join(directory, "c.ts"));
        expect(getCounts(direct)).toEqual(["success", 3, 4]);
        writeFileSync(join(directory, file), source);
        expect(getCounts(await checkModel(source, join(directory, file)))).toEqual(
          getCounts(direct),
        );
      },
    );

    it.each([
      ["a @throws tag", "/**\n * @throws {RangeError} when b is 0n\n */"],
      ["a sentence", "/**\n * Divides a by b.\n *\n * Throws a `RangeError` when b is 0n.\n */"],
    ])(
      "notes the error that %s documents on a re-exported function, as the file itself does",
      async (kind, documentation) => {
        const divide = `${documentation}\nexport const divide = (a: bigint, b: bigint) => a / b;\n`;
        const file = kind === "a sentence" ? "sentence" : "tag";
        writeFileSync(join(directory, `${file}.ts`), divide);
        const direct = await checkModel(
          divide,
          join(directory, `${file}.ts`),
          "canonical",
          undefined,
          undefined,
          false,
        );
        expect(direct.status).toBe("success");
        const source = `export { divide } from "./${file}.ts";\n`;
        writeFileSync(join(directory, `${file}-named.ts`), source);
        const named = await checkModel(
          source,
          join(directory, `${file}-named.ts`),
          "canonical",
          undefined,
          undefined,
          false,
        );
        expect([named.status, named.message]).toEqual([direct.status, direct.message]);
      },
    );

    it("checks a re-exported function whose file has only tags it doesn't read, as the file itself does", async () => {
      const library = `let count = 0;
/**
 * @since 1.0.0
 * @category counters
 */
export const increment = () => {
  if (count < 2) count += 1;
};
/** @since 1.0.0 */
export const small = () => count < 2;
`;
      writeFileSync(join(directory, "library.ts"), library);
      const direct = await checkModel(library, join(directory, "library.ts"));
      expect(getCounts(direct)).toEqual(["invariant-violation", 3, 3]);
      const source = 'export { increment, small } from "./library.ts";\n';
      writeFileSync(join(directory, "library-named.ts"), source);
      expect(getCounts(await checkModel(source, join(directory, "library-named.ts")))).toEqual(
        getCounts(direct),
      );
    });
  });

  describe("checks the exported functions of a model that imports a file", () => {
    const STOPPED_ASSUMPTION = ["assumption-violation", 0, 0];
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-plan-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(
      join(directory, "flip.ts"),
      "export const flip = (value: 0 | 1) => (value === 0 ? 1 : 0);\n",
    );
    const innerCheck = (body: string) => {
      const source = `import { flip } from "./flip.ts";\n${body}`;
      writeFileSync(join(directory, "model.ts"), source);
      return checkModel(source, join(directory, "model.ts"));
    };

    it("agrees with Node", async () => {
      expectCounts(
        await innerCheck(
          'export const undo = (value: 0 | 1) => {\n  if (flip(flip(value)) !== value) throw new Error("undone");\n  return value;\n};\n',
        ),
      ).toEqual(["success", 0, 0]);
    });

    it("rejects another result", async () => {
      expectCounts(
        await innerCheck(
          'export const undo = (value: 0 | 1) => {\n  if (flip(value) !== value) throw new Error("undone");\n  return value;\n};\n',
        ),
      ).toEqual(STOPPED_ASSUMPTION);
    });

    describe("checks a call that only returns where the module declares a variable without a value", () => {
      const getBody = (undone: string) =>
        `export let name: "a" | "b" | undefined;\nexport const rename = (value: "a" | "b" | undefined) => {\n  name = value;\n};\nexport const undo = (value: 0 | 1) => {\n  if (${undone} !== value) throw new Error("undone");\n  return value;\n};\n`;

      it("agrees with Node", async () => {
        expectCounts(await innerCheck(getBody("flip(flip(value))"))).toEqual(["success", 3, 12]);
      });

      it("rejects another result", async () => {
        const result = await innerCheck(getBody("flip(value)"));
        expect([...getCounts(result), result.message?.includes("undone")]).toEqual([
          ...STOPPED_ASSUMPTION,
          true,
        ]);
      });
    });

    it("fails where a call that only returns throws for a value it takes", async () => {
      const result = await innerCheck(
        'export const twice = (value: 0 | 1 | 2) => {\n  if (value === 2) throw new RangeError("two");\n  return flip(flip(value));\n};\n',
      );
      expectCounts(result).toEqual(STOPPED_ASSUMPTION);
    });

    describe("keeps the state of a module whose step writes it", () => {
      const getBody = (operator: string) =>
        `let count = 0;\nexport const tick = () => {\n  count = count === flip(0) + 1 ? 0 : count + 1;\n};\nexport const isBounded = () => count ${operator} 2;\n`;

      it("agrees with Node", async () => {
        expectCounts(await innerCheck(getBody("<="))).toEqual(["success", 3, 4]);
      });

      it("rejects another result", async () => {
        expectCounts(await innerCheck(getBody("<"))).toEqual(["invariant-violation", 3, 3]);
      });

      it("numbers the state natively as ESCanonical does", async () => {
        const source = `import { flip } from "./flip.ts";\n${getBody("<=")}`;
        writeFileSync(join(directory, "compared.ts"), source);
        expectCounts(await checkModel(source, join(directory, "compared.ts"), "compared")).toEqual([
          "success",
          3,
          4,
        ]);
      });
    });

    describe("passes a value of a union with undefined", () => {
      const getBody = (bound: number) =>
        `export const short = (text: "a" | "bb" | undefined) => {\n  if (flip(0) !== 1 || (text !== undefined && text.length >= ${bound})) throw new Error("long");\n  return text;\n};\n`;

      it("agrees with Node", async () => {
        expectCounts(await innerCheck(getBody(3))).toEqual(["success", 0, 0]);
      });

      it("rejects another result", async () => {
        expectCounts(await innerCheck(getBody(2))).toEqual(STOPPED_ASSUMPTION);
      });
    });

    describe("calls a function whose name TLA+ takes another for", () => {
      const getBody = (operator: string) =>
        `export const Undone = (value: 0 | 1) => {\n  if (flip(${operator}) !== value) throw new Error("undone");\n  return value;\n};\nexport const heap = () => flip(1);\n`;

      it("agrees with Node", async () => {
        expectCounts(await innerCheck(getBody("flip(value)"))).toEqual(["success", 0, 0]);
      });

      it("rejects another result", async () => {
        expectCounts(await innerCheck(getBody("value"))).toEqual(STOPPED_ASSUMPTION);
      });
    });

    describe("keeps the host's globals that stop where a program calls them", () => {
      const getBody = (operator: string) =>
        `let count = 0;\nconst later = typeof setImmediate;\nexport const tick = () => {\n  if (count < 2 && later === "function") count += flip(0);\n};\nexport const isSmall = () => count ${operator} 2;\n`;

      it("agrees with Node", async () => {
        expectCounts(await innerCheck(getBody("<="))).toEqual(["deadlock", 3, 3]);
      });

      it("rejects another result", async () => {
        expectCounts(await innerCheck(getBody("<"))).toEqual(["invariant-violation", 3, 3]);
      });

      it("numbers the state natively as ESCanonical does", async () => {
        const source = `import { flip } from "./flip.ts";\n${getBody("<=")}`;
        writeFileSync(join(directory, "host.ts"), source);
        expectCounts(await checkModel(source, join(directory, "host.ts"), "compared")).toEqual([
          "deadlock",
          3,
          3,
        ]);
      });
    });

    describe("keeps the host's console and process", () => {
      const getBody = (operator: string) =>
        `let count = 0;\nconst host = [console, process];\nexport const tick = () => {\n  if (count < 2 && typeof host[0].log === "function") count += flip(0);\n};\nexport const isSmall = () => count ${operator} 2;\n`;

      it("agrees with Node", async () => {
        expectCounts(await innerCheck(getBody("<="))).toEqual(["deadlock", 3, 3]);
      });

      it("rejects another result", async () => {
        expectCounts(await innerCheck(getBody("<"))).toEqual(["invariant-violation", 3, 3]);
      });

      it("numbers the state natively as ESCanonical does", async () => {
        const source = `import { flip } from "./flip.ts";\n${getBody("<=")}`;
        writeFileSync(join(directory, "console.ts"), source);
        expectCounts(await checkModel(source, join(directory, "console.ts"), "compared")).toEqual([
          "deadlock",
          3,
          3,
        ]);
      });
    });

    describe("keeps a class whose constructor is the default one", () => {
      writeFileSync(join(directory, "box.ts"), "export class Box {\n  size = 1;\n}\n");
      const getSource = (operator: string) =>
        `import { Box } from "./box.ts";\nlet made = 0;\nlet last: Box | undefined = undefined;\nexport const make = () => {\n  if (made < 2) {\n    last = new Box();\n    made += last.size;\n  }\n};\nexport const isSmall = () => made ${operator} 2;\n`;
      const checkBox = (operator: string, mode: "canonical" | "compared" = "canonical") => {
        const source = getSource(operator);
        writeFileSync(join(directory, "boxes.ts"), source);
        return checkModel(source, join(directory, "boxes.ts"), mode);
      };

      it("agrees with Node", async () => {
        expectCounts(await checkBox("<=")).toEqual(["deadlock", 3, 3]);
      });

      it("rejects another result", async () => {
        expectCounts(await checkBox("<")).toEqual(["invariant-violation", 3, 3]);
      });

      it("numbers the state natively as ESCanonical does", async () => {
        expectCounts(await checkBox("<=", "compared")).toEqual(["deadlock", 3, 3]);
      });
    });

    describe("calls a function that a cast gives or a list exports", () => {
      const getBody = (operator: string) =>
        `const Undone = ((value: 0 | 1) => {\n  if (flip(${operator}) !== value) throw new Error("undone");\n  return value;\n}) as (value: 0 | 1) => number;\nexport { Undone };\n`;

      it("agrees with Node", async () => {
        expectCounts(await innerCheck(getBody("flip(value)"))).toEqual(["success", 0, 0]);
      });

      it("rejects another result", async () => {
        expectCounts(await innerCheck(getBody("value"))).toEqual(STOPPED_ASSUMPTION);
      });
    });

    it("calls none of the functions whose parameters take values it can't list", async () => {
      expectCounts(
        await innerCheck(
          "export const isSame = (get: () => 0 | 1) => flip(get()) === get();\nexport const isFlipped = () => flip(0) === 1;\n",
        ),
      ).toEqual(["success", 0, 0]);
    });
  });

  describe("checks the port of DieHard.tla as TLC checks its JS.tla model", () => {
    const path = join(EXAMPLES, "die-hard/die-hard.ts");
    const source = readFileSync(path, "utf8");

    it("finds TLC's counterexample, showing the script's variables", async () => {
      const result = await checkModel(source, path);
      expectCounts(result).toEqual(["invariant-violation", 14, 73]);
      expect(result.trace?.map((state) => `${state.big},${state.small}`)).toEqual([
        "0,0",
        "5,0",
        "2,3",
        "2,0",
        "0,2",
        "5,2",
        "4,3",
      ]);
    });

    it("finds none where no state has 4 gallons in the big jug", async () => {
      const result = await checkModel(source.replace("big !== 4", "big !== 6"), path);
      expectCounts(result).toEqual(["success", 16, 97]);
    });
  });

  describe("takes a step on each call that writes the state", () => {
    const getSource = (limit: number) => `
      let isOpen = false;
      let openings = 0;
      export const open = () => {
        if (isOpen || openings >= ${limit}) return;
        isOpen = true;
        openings++;
      };
      export const close = () => {
        if (!isOpen) return;
        isOpen = false;
      };
      export const reopen = () => {
        if (!isOpen) return;
        isOpen = true;
      };
    `;

    it("deadlocks where no call writes, and steps where one writes what it holds", async () => {
      expectCounts(await checkModel(getSource(2))).toEqual(["deadlock", 5, 7]);
    });

    it("reaches more states under a higher limit", async () => {
      expectCounts(await checkModel(getSource(3))).toEqual(["deadlock", 7, 10]);
    });
  });

  describe("checks a function that reads no state as an invariant", () => {
    const getSource = (limit: number) => `
      const LIMIT = ${limit};
      let count = 0;
      export const step = () => {
        count = 1 - count;
      };
      export const isPositive = () => LIMIT > 0;
    `;

    it("holds where the constants satisfy it", async () => {
      expectCounts(await checkModel(getSource(1))).toEqual(["success", 2, 3]);
    });

    it("fails in the initial state where they don't", async () => {
      expectCounts(await checkModel(getSource(0))).toEqual(["invariant-violation", 1, 1]);
    });
  });

  describe("quantifies each call's step over the argument domain that startup evaluates", () => {
    const source = `
      export class Counter {
        readonly count: 0 | 1;
        readonly next: number;
        constructor(count: 0 | 1) {
          this.count = count;
          this.next = count + 1;
        }
      }
      export const read = (counter: Counter) => counter.count;
      export const bump = (counter: Counter) => counter.next;
    `;

    it("constructs the counters that both calls take once", async () => {
      const result = await checkModel(source);
      expect(result.status).toBe("success");
      const code = result.code ?? "";
      const next = code.slice(code.indexOf("\nNext == "));
      const domains = [...next.matchAll(/\\E \w+ \\in (\w+) : (?:read|bump)\(/g)].map(
        (match) => match[1],
      );
      expect(domains).toHaveLength(2);
      expect(new Set(domains).size).toBe(1);
      expect(code).toMatch(new RegExp(`^${domains[0]} == \\{constructed `, "m"));
      expect(code.match(/^Constructs\d+\(x\) ==/gm)).toHaveLength(1);
    });

    it("builds the counters once where tla-ts checks their class too", async () => {
      const result = await checkModel(
        source.replace("readonly next", "get twice() { return this.count * 2; } readonly next"),
      );
      expect(result.status).toBe("success");
      const code = result.code ?? "";
      const domains = [...code.matchAll(/^Calls\d+ == .* : (Constructs\d+)\(constructed\)/gm)].map(
        (match) => match[1],
      );
      expect(domains).toHaveLength(2);
      expect(new Set(domains).size).toBe(1);
      expect(code.match(/^Constructs\d+\(x\) ==/gm)).toHaveLength(1);
      expect(code.match(/^Construct\d+\(s, x\) ==/gm)).toHaveLength(1);
      expect(code.match(/^Built\d+ == /gm)).toHaveLength(1);
    });
  });

  describe("constructs each argument once for the domain's filter and the converted table", () => {
    const source = `
      export class Inner {
        readonly value: 0 | 1;
        constructor(value: 0 | 1 | 2) {
          if (value === 2) throw new Error("two");
          this.value = value;
        }
      }
      export class Outer {
        readonly inner: Inner;
        constructor(inner: Inner, flag: boolean) {
          if (flag && inner.value === 1) throw new Error("flagged");
          this.inner = inner;
        }
      }
      export const read = (outer: Outer) => outer.inner.value;
      export const pair = (outer: Outer, inner: Inner) => outer.inner.value + inner.value;
    `;

    it("reads each class's constructions from one table in its filter and converter", async () => {
      const result = await checkModel(source);
      expect(result.status).toBe("success");
      const code = result.code ?? "";
      expect(code.match(/^Construct\d+\(s, x\) ==/gm)).toHaveLength(2);
      const filtered = [...code.matchAll(/^Constructs\d+\(x\) == (Built\d+)\[x\]/gm)].map(
        (match) => match[1],
      );
      const converted = [
        ...code.matchAll(/IF s = ModelStepStart \/\\ x \\in DOMAIN (Built\d+)/g),
      ].map((match) => match[1]);
      expect(new Set(filtered).size).toBe(2);
      expect(new Set(converted)).toEqual(new Set(filtered));
    });
  });

  describe("tells the constructed values of a union apart by their constructors", () => {
    const getSource = (areas: string) => `
      export class Circle {
        readonly kind = "circle";
        readonly radius: 1 | 2;
        constructor(radius: 1 | 2) {
          this.radius = radius;
        }
      }
      export class Square {
        readonly kind = "square";
        readonly side: 1 | 2;
        constructor(side: 1 | 2) {
          this.side = side;
        }
      }
      export class Line {
        readonly kind = "line";
        readonly size: 1 | 2;
        constructor(size: 1 | 2) {
          this.size = size;
        }
      }
      let area = 0;
      export const measure = (shape: Circle | Square | Line) => {
        area =
          shape.kind === "circle"
            ? shape.radius * 10
            : shape.kind === "square"
              ? shape.side * 100
              : shape.size;
      };
      export const isKnown = () => [${areas}].includes(area);
    `;

    it("constructs each shape without a search of the shapes", async () => {
      const result = await checkModel(getSource("0, 1, 2, 10, 20, 100, 200"));
      expectCounts(result).toEqual(["success", 7, 43]);
      const code = result.code ?? "";
      expect(code).toMatch(
        /^(Convert\d+)In1 == DOMAIN \[new_Circle \|-> TRUE\] \1In2 == DOMAIN \[new_Square \|-> TRUE\]$/m,
      );
      expect(code).not.toMatch(/IF x \\in Convert\d+In1 THEN/);
    });

    it("rejects a list that leaves out one shape's area", async () => {
      const result = await checkModel(getSource("0, 1, 2, 10, 20, 100"));
      expect(result.status).toBe("invariant-violation");
    });

    it("still searches a union that holds a value no constructor builds", async () => {
      const result = await checkModel(`
        export class Circle {
          readonly radius: 1 | 2;
          constructor(radius: 1 | 2) {
            this.radius = radius;
          }
        }
        let area = 0;
        export const measure = (shape: Circle | undefined) => {
          area = shape === undefined ? 5 : shape.radius * 10;
        };
        export const isKnown = () => [0, 5, 10, 20].includes(area);
      `);
      expectCounts(result).toEqual(["success", 4, 13]);
      expect(result.code).toMatch(/^Convert\d+In1 == \{TsUndefined\}$/m);
    });
  });

  describe("converts one generic instance once for the checks that take it", () => {
    const source = `
      export class Box<A> {
        readonly values: readonly A[];
        constructor(values: readonly A[]) {
          this.values = values;
        }
      }
      export const count = <E>(box: Box<E>) => box.values.length;
      export const first = <E>(box: Box<E>) => box.values[0];
    `;

    it("checks both calls on one converted table", async () => {
      const result = await checkModel(source);
      expect(result.status).toBe("success");
      const tables = [
        ...(result.code ?? "").matchAll(/^Calls\d+ == .*?(ConvertedTable\d+)\[/gm),
      ].map((match) => match[1]);
      expect(tables).toHaveLength(2);
      expect(new Set(tables).size).toBe(1);
    });
  });

  describe("checks each chosen initial state with a throw at the top of the module", () => {
    const getSource = (start: number) => `
      let value!: 0 | 1;
      if (value === ${start}) throw new Error("starts at ${start}");
      export const step = () => {
        value = 0;
      };
    `;

    it("fails where a chosen initial state throws", async () => {
      expect((await checkModel(getSource(1))).message).toContain('"starts at 1"');
    });

    it("finds Node's states where none does", async () => {
      const explored = await exploreInNode(getSource(2), "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(getSource(2))).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  it("checks TLA.always of a function without parameters as an invariant", async () => {
    const getSource = (most: number) => `
      import { TLA } from "tla";
      let count = 0;
      export const step = () => {
        count = 1 - count;
      };
      export const isAtMost = TLA.always(() => count <= ${most});
    `;
    expectCounts(await checkModel(getSource(1))).toEqual(["success", 2, 3]);
    expect(await checkModel(getSource(0))).toMatchObject({
      status: "invariant-violation",
      name: "isAtMost",
    });
  });

  describe("checks the initial state with a throw at the top of the module", () => {
    const getSource = (length: number) => `
      interface Box {
        items: number[];
      }
      let state: Box = { items: [] };
      if (state.items.length !== ${length}) throw new Error("not fresh");
      export const add = (value: 0 | 1) => {
        const list = state.items;
        if (list.length < 2) list.push(value);
      };
    `;

    it("holds where the initial state satisfies it", async () => {
      expectCounts(await checkModel(getSource(0))).toEqual(["deadlock", 7, 7]);
    });

    it("fails where the initial state doesn't", async () => {
      expect((await checkModel(getSource(1))).message).toContain('"not fresh"');
    });
  });

  describe("stops where an action counts on forever and the model checks nothing", () => {
    const ENDLESS = "tla-ts can't check a model whose states never end";

    it.each([
      [
        "in a for-in over an object literal with a key",
        "() => { for (const key in { a: 1 }) count++; }",
      ],
      ["by a defaulted parameter of literals", "(amount: 1 | 2 = 1) => { count += amount; }"],
    ])("counting %s", async (_title, action) => {
      const result = await checkModel(`let count = 0;\nexport const step = ${action};\n`);
      expect([result.status, result.message]).toEqual([
        "stopped",
        expect.stringContaining(ENDLESS),
      ]);
    });

    it.each([
      [
        "a for-in over an object literal without a key",
        "() => { for (const key in {}) count++; }",
        1,
      ],
      [
        "a guard that bounds a for-in",
        "() => { if (count < 2) for (const key in { a: 1 }) count++; }",
        3,
      ],
      [
        "a guard that bounds a parameter's count",
        "(amount: 1 | 2 = 1) => { if (count < 4) count += amount; }",
        6,
      ],
    ])("checks the model where %s", async (_title, action, distinct) => {
      const result = await checkModel(`let count = 0;\nexport const step = ${action};\n`);
      expect([result.status, result.distinct]).toEqual(["deadlock", distinct]);
    });
  });

  describe("stops where an export that a call builds counts a captured let on forever", () => {
    const getSource = (counted: string, invariant = "") => `
      const getCounter = () => {
        let count = 0;
        return () => ${counted};
      };
      export const counter = getCounter();${invariant}
    `;
    const ENDLESS =
      "tla-ts can't check a model whose states never end: an action counts counter's captured count on at each step";

    it("stops where the model checks nothing", async () => {
      const result = await checkModel(getSource("++count"));
      expect([result.status, result.message]).toEqual(["error", expect.stringContaining(ENDLESS)]);
    });

    it("stops after the steps it checks where the model checks something", async () => {
      const result = await checkModel(
        getSource("++count", '\n      export const isKnown = () => typeof counter === "function";'),
      );
      expect(result.message).toContain(ENDLESS);
    });

    it("checks the model where a guard bounds the count", async () => {
      const result = await checkModel(getSource("(count < 2 ? ++count : count)"));
      expect([result.status, result.distinct]).toEqual(["success", 3]);
    });
  });

  describe("runs a step that reads a binding of the module's declarations", () => {
    const getSource = (declaration: string) => `
      ${declaration}
      let seen = new Set<number>();
      export const take = () => {
        if (seen.size > 0) return;
        pending.add(1);
        seen = new Set(pending);
      };
    `;

    it("throws where a declare binds nothing, as Node does", async () => {
      const result = await checkModel(getSource("declare const pending: Set<number>;"));
      expect([result.status, result.distinct]).toEqual(["error", 1]);
      expect(result.message).toContain(
        '"take throws: pending is not defined (arguments <<>>, at spec.ts:4)"',
      );
    });

    it("takes the step where the module binds it", async () => {
      const result = await checkModel(getSource("const pending = new Set<number>();"));
      expect([result.status, result.distinct]).toEqual(["deadlock", 2]);
    });
  });

  describe("keeps one state for errors that differ only in the calls that made them", () => {
    const getSource = (message: string, isRead = false) => `
      let last: Error | undefined = undefined;
      let text = "";
      let steps = 0;
      export const fail = (n: 1 | 2) => {
        if (steps >= 1) return;
        last = new Error(${message});
        steps++;
      };
      ${isRead ? 'export const read = () => { if (last !== undefined && text === "") text = last.stack ?? ""; };' : ""}
    `;

    it("merges errors made by calls with other arguments", async () => {
      expectCounts(await checkModel(getSource('"x"'), "spec.ts", "compared")).toEqual([
        "deadlock",
        2,
        3,
      ]);
    });

    it("tells apart errors whose messages differ", async () => {
      expectCounts(await checkModel(getSource('"x" + n'), "spec.ts", "compared")).toEqual([
        "deadlock",
        3,
        3,
      ]);
    });

    it("stops where a later step reads such an error's stack", async () => {
      const result = await checkModel(getSource('"x"', true));
      expect(result.message).toContain(
        "tla-ts can't read the stack of an error that a model's earlier step made",
      );
    });

    it("merges an error that the console showed with one that it didn't", async () => {
      const getLoggingSource = (logged: string) => `
        Error.stackTraceLimit = 1;
        let kept: Error | undefined;
        let isRead = false;
        export const keep = (isLogged: boolean) => {
          if (kept !== undefined) return;
          const error = new Error("x");
          if (isLogged) console.log(${logged});
          kept = error;
        };
        export const log = () => {
          if (kept !== undefined) console.log({ kept });
        };
        export const read = () => {
          const text = new Error("read").stack;
          if (kept !== undefined) isRead = typeof text === "string";
        };
        export const isKept = () => !isRead || kept !== undefined;
      `;
      for (const logged of ['"no error"', "error", "{ error }"]) {
        expectCounts(await checkModel(getLoggingSource(logged))).toEqual(["success", 3, 5]);
      }
    });
  });

  describe("keeps an error's stack in the state as text that it can't tell", () => {
    const FRAMES = "as it can't tell the frames that Node writes in it";
    const getSource = (kept: string) =>
      `class Failure {\n  stack: string | undefined;\n  constructor() {\n    this.stack = new Error("full").stack;\n  }\n}\nlet count = 0;\nlet last: Failure | undefined = undefined;\nexport const add = (by: 1 | 2) => {\n  if (count > 2) {\n    last = new Failure();\n    count = 0;\n    return;\n  }\n  count += by;\n};\nexport const isKept = () => ${kept};\n`;

    it("agrees with Node", async () => {
      expectCounts(
        await checkModel(
          getSource('last === undefined || typeof last.stack === "string"'),
          "spec.ts",
          "compared",
        ),
      ).toEqual(["success", 10, 21]);
    });

    it("counts the states that Node reaches", async () => {
      const source =
        'let count = 0;\nlet last: { stack: string | undefined } | undefined = undefined;\nexport const add = (by: 1 | 2) => {\n  if (count > 2) {\n    last = { stack: new Error("full").stack };\n    count = 0;\n    return;\n  }\n  count += by;\n};\nexport const isKept = () => last === undefined || typeof last.stack === "string";\n';
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(source)).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it.each([
      ["one state for stacks with the same header", "x", 2],
      ["two states for stacks with different headers", "y", 3],
    ])("keeps %s, as it keeps the errors", async (_name, message, states) => {
      const getSites = (read: string) =>
        `let last: unknown = undefined;\nexport const first = () => {\n  last = new Error("x")${read};\n};\nexport const second = () => {\n  last = new Error("${message}")${read};\n};\nexport const isKept = () => last !== null;\n`;
      for (const read of ["", ".stack"]) {
        const result = await checkModel(getSites(read), "spec.ts", "compared");
        expect([result.status, result.distinct], result.message).toEqual(["success", states]);
      }
    });

    it("rejects another result", async () => {
      const result = await checkModel(getSource("last === undefined || !last.stack"));
      expect(result.status).toBe("invariant-violation");
    });

    it("stops where a later step tells it apart from another", async () => {
      expect(
        (
          await checkModel(
            getSource('last === undefined || last.stack === new Error("full").stack'),
          )
        ).message,
      ).toContain(`tla-ts can't tell whether an error's stack equals another string, ${FRAMES}`);
    });

    describe("with an error class of another file, as rxjs makes its own", () => {
      const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-stacks-"));
      const path = join(directory, "gate.ts");
      afterAll(() => rmSync(directory, { recursive: true, force: true }));
      const checkGate = (named: string) => {
        writeFileSync(
          join(directory, "closed.ts"),
          'const createErrorClass = (create: (base: (error: any) => void) => any): any => {\n  const base = (error: any) => {\n    Error.call(error);\n    error.stack = new Error().stack;\n  };\n  const made = create(base);\n  made.prototype = Object.create(Error.prototype);\n  made.prototype.constructor = made;\n  return made;\n};\nexport const Closed = createErrorClass(\n  (base) =>\n    function ClosedImpl(this: any) {\n      base(this);\n      this.name = "Closed";\n    },\n);\n',
        );
        const source = `import { Closed } from "./closed.ts";\nlet isOpen = true;\nlet caught: any = undefined;\nexport const next = () => {\n  try {\n    if (!isOpen) throw new Closed();\n  } catch (error) {\n    caught = error;\n  }\n};\nexport const close = () => {\n  isOpen = false;\n};\nexport const isNamed = () => caught === undefined || (${named});\n`;
        writeFileSync(path, source);
        return checkModel(source, path, "compared");
      };

      it("agrees with Node", async () => {
        expectCounts(
          await checkGate('caught.name === "Closed" && typeof caught.stack === "string"'),
        ).toEqual(["success", 3, 6]);
      });

      it("rejects another result", async () => {
        expect((await checkGate('caught.name !== "Closed" && !!caught.stack')).status).toBe(
          "invariant-violation",
        );
      });
    });

    it("stops where a lowered state would keep it", async () => {
      expect(
        (
          await checkModel(
            'let text = "";\nexport const read = () => {\n  try {\n    JSON.parse("{");\n  } catch (error: any) {\n    text = error.stack;\n  }\n};\nexport const isText = () => typeof text === "string";\n',
          )
        ).message,
      ).toContain("tla-ts can't keep an error's stack in a model's lowered state yet");
    });

    it.each([
      ["a timer", "setTimeout(() => {\n    keep();\n  }, 1);", 6],
      ["a promise job", "return Promise.resolve().then(keep);", 2],
    ])("keeps one that %s of a model with an import reads", async (_name, body, distinct) => {
      const result = await checkModel(
        `import { join } from "node:path";\nconst name = join("a", "b");\nlet text: string | undefined = undefined;\nconst keep = () => {\n  text = new Error(name).stack;\n};\nexport const read = () => {\n  ${body}\n};\nexport const isText = () => text === undefined || typeof text === "string";\n`,
      );
      expect([result.status, result.distinct], result.message).toEqual(["success", distinct]);
    });

    it("stops at a stack that skips every frame above the check's own call", async () => {
      const result = await checkModel(
        'let isEmpty = false;\nexport const read = () => {\n  const holder: { stack?: string } = {};\n  Error.captureStackTrace(holder, read);\n  isEmpty = holder.stack === "Error";\n};\nexport const isFull = () => !isEmpty;\n',
      );
      expect(result.message).toContain("tla-ts can't tell the position V8 gives this frame");
    });

    it("stops where a trace would show it", async () => {
      const result = await checkModel(
        'class Marker {}\nlet text: string | undefined = undefined;\nexport const fail = () => {\n  text = new Error("full").stack;\n};\nexport const isUnset = () => text === undefined && Marker !== undefined;\n',
      );
      expect(result.status).toBe("invariant-violation");
      expect(result.trace?.at(-1)?._ALIASEvalError).toContain(
        `tla-ts can't show an error's stack, ${FRAMES}`,
      );
    });
  });

  describe("keeps Intl's objects and the formats they bind in a model's state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-js-tla-intl-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (read: string) =>
      `const formats = new Map<string, Intl.DateTimeFormat>();\nexport const format = (style: "short" | "long") => {\n  const known = formats.get(style) ?? new Intl.DateTimeFormat("en-US", { dateStyle: style, timeZone: "UTC" });\n  formats.set(style, known);\n  return ${read}.format(0);\n};\n`;
    // What each call of a fresh import gives in Node, or the error it throws.
    const getResults = async (read: string) => {
      const path = join(directory, `format-${read.length}.ts`);
      writeFileSync(path, getSource(read));
      const module = await import(pathToFileURL(path).href);
      return ["short", "long", "short"].map((style) => {
        try {
          return module.format(style);
        } catch (error) {
          return String(error);
        }
      });
    };

    it("agrees with Node", async () => {
      expect(await getResults("known")).toEqual(["1/1/70", "January 1, 1970", "1/1/70"]);
      expectCounts(await checkModel(getSource("known"))).toEqual(["success", 5, 11]);
      expectCounts(await checkModel(getSource("known"), "spec.ts", "compared")).toEqual([
        "success",
        5,
        11,
      ]);
    });

    it("rejects another result", async () => {
      const read = "(formats.size > 1 ? undefined : known)!";
      const fault = "TypeError: Cannot read properties of undefined (reading 'format')";
      expect(await getResults(read)).toEqual(["1/1/70", fault, fault]);
      const result = await checkModel(
        getSource(read),
        "spec.ts",
        "compared",
        undefined,
        undefined,
        false,
      );
      expect(result.status).not.toBe("success");
      expect(result.message).toContain(fault);
    });
  });

  describe("drops what a step leaves behind and numbers the rest as the heap's graph does", () => {
    const getSource = (bound: number) => `
      export const stop = () => process.exit();
      let items: number[] = [];
      let steps = 0;
      export const add = (item: 1 | 2) => {
        if (steps >= 2) return;
        items = [...items, item].slice(-1);
        steps++;
      };
      export const isBounded = () => steps <= ${bound};
    `;

    it("merges the states that differ only in the objects a step left behind", async () => {
      expectCounts(await checkModel(getSource(2))).toEqual(["success", 5, 7]);
      expectCounts(await checkModel(getSource(2), "spec.ts", "raw")).toEqual(["success", 7, 7]);
    });

    it("shows the arrays of a counterexample as sequences", async () => {
      const result = await checkModel(getSource(1));
      expectCounts(result).toEqual(["invariant-violation", 4, 4]);
      expect(result.trace).toEqual([
        { items: "<<>>", steps: "0" },
        { items: "<<1>>", steps: "1" },
        { items: "<<1>>", steps: "2" },
      ]);
    });
  });

  describe("tells no array that a step emptied from one never filled", () => {
    const getSource = (pops: string) => `
      export const stop = () => process.exit();
      let q: number[] = [];
      export const push = () => {
        if (q.length > 0) return;
        q.push(1);
      };
      export const pop = () => {
        if (q.length === 0) return;
        ${pops};
      };
    `;

    it("merges the state after a shift with the initial one", async () => {
      expectCounts(await checkModel(getSource("q.shift()"), "spec.ts", "compared")).toEqual([
        "success",
        2,
        3,
      ]);
    });

    it("tells a TLA+ that keeps the emptied bucket", async () => {
      const result = await checkModel(getSource("q.shift()"), "spec.ts", "compared", [
        "{c \\in DOMAIN @ : DOMAIN @[c] # {}}",
        "DOMAIN @",
      ]);
      expect(result.message).toContain("the native canonical form differs");
    });
  });

  describe("computes natively the canonical form that ESCanonical's TLA+ defines", () => {
    const source = `
      type Key = "a" | "b";
      let owners = new Map<Key, number[]>();
      let log: { key: Key }[] = [];
      export const own = (key: Key) => {
        if (log.length >= 2) return;
        owners.set(key, [...(owners.get(key) ?? []), log.length]);
        log = [...log, { key }];
      };
      export const drop = (key: Key) => {
        if (!owners.has(key)) return;
        owners.delete(key);
      };
      export const isShort = () => log.length <= LIMIT;
    `;

    it("agrees with the TLA+ in every step", async () => {
      expectCounts(await checkModel(source.replace("LIMIT", "2"), "spec.ts", "compared")).toEqual(
        getCounts(await checkModel(source.replace("LIMIT", "2"))),
      );
    });

    it("tells a TLA+ that numbers the objects otherwise", async () => {
      const result = await checkModel(source.replace("LIMIT", "2"), "spec.ts", "compared", [
        "r.objects + walk.objects + 1",
        "r.objects + walk.objects + 2",
      ]);
      expect(result.message).toContain("the native canonical form differs");
    });
  });

  describe("lowers the state out of JS.tla's heap, one to one with the canonical heap", () => {
    const source = `
      type Key = "a" | "b";
      let owners = new Map<Key, number[]>();
      let log: { key: Key }[] = [];
      export const own = (key: Key) => {
        if (log.length >= 2) return;
        owners.set(key, [...(owners.get(key) ?? []), log.length]);
        log = [...log, { key }];
      };
      export const drop = (key: Key) => {
        if (!owners.has(key)) return;
        owners.delete(key);
      };
      export const isShort = () => log.length <= 2;
    `;

    it("materializes each lowered state to the canonical state it lowers, as TLC counts", async () => {
      const counts = ["deadlock", 17, 19];
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a lowering that loses an array's numbers", async () => {
      const result = await checkModel(source, "spec.ts", "lowered", [
        "MaterializeList(s, v.elems) IN NewArray(e.s, e.args)",
        'MaterializeList(s, v.elems) IN NewArray(e.s, SelectSeq(e.args, LAMBDA x : x.type # "number"))',
      ]);
      expect(result.message).toContain("the lowered state materializes to another state");
    });
  });

  it.each([
    ["model", "const doubled = [1, 2].map((value) => value * 2);", "doubled[1]"],
    [
      "model",
      "const doublers = [(value: number) => value * 2, (value: number) => value * 4];",
      "doublers[1](1)",
    ],
    [
      "heap",
      "let doublers = [(value: number) => value * 2, (value: number) => value * 4];",
      "doublers[1](1)",
    ],
    ["model", "// Only then does an async step use a Promise or setTimeout.", "4"],
    ["model", 'const mode = "async";', "mode.length - 1"],
    ["model", "const typedError = 4;", "typedError"],
    ["heap", "const later = async () => 1;", "later.length + 4"],
    ["heap", "const wait = () => setTimeout(() => {}, 0);", "wait.length + 4"],
    ["heap", "const chain = (value: any) => value.then();", "chain.length + 3"],
    ["heap", "const fail = () => new RangeError();", "fail.length + 4"],
  ])(
    "keeps the state in its %s variable where a binding is %s",
    async (variable, binding, value) => {
      const result = await checkModel(
        `${binding}\nlet count = 0;\nexport const tick = () => {\n  if (count < 2) count += 1;\n};\nexport const isFour = () => ${value} === 4 && count <= 2;\n`,
      );
      expectCounts(result).toEqual(["deadlock", 3, 3]);
      expect(result.code).toMatch(new RegExp(`^VARIABLE ${variable}$`, "m"));
    },
  );

  describe("lowers a model whose names end in Error and whose comments and strings say async", () => {
    const getSource = (expected: string) => `
      // The watcher fails, and only then is its mode async.
      let mode: "sync" | "async" = "sync";
      let typedError = false;
      export const watcherError = () => {
        if (typedError) return;
        typedError = true;
        mode = "async";
      };
      export const isKept = () => typedError === (mode === "${expected}");
    `;

    it("counts the states that JS.tla's heap does", async () => {
      const counts = ["deadlock", 2, 2];
      const lowered = await checkModel(getSource("async"), "spec.ts", "lowered");
      expect(lowered.code).toMatch(/^VARIABLE model$/m);
      expectCounts(lowered).toEqual(counts);
      expectCounts(await checkModel(getSource("async"), "spec.ts", "compared")).toEqual(counts);
    });

    it("rejects another mode", async () => {
      expect((await checkModel(getSource("sync"))).status).toBe("invariant-violation");
    });
  });

  describe("lowers the values an initial state chooses without making them on the heap", () => {
    const symmetric = `
      type Key = "a" | "b";
      let slot!: { owner: Key | null; count: 0 | 1 };
      let pair!: [Key, boolean];
      let seen!: Set<Key>;
      let totals!: Map<Key, 0 | 1>;
      export const bump = () => {
        if (slot.count === 1) return;
        slot.count = 1;
      };
      export const isPaired = () => pair.length === 2 && slot.count <= 1;
    `;
    const source = `${symmetric}\nconst first: Key = "a";\n`;

    it("gives what lowering the converted objects gives, as TLC counts", async () => {
      const counts = ["deadlock", 864, 891];
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
      expectCounts(await checkModel(source)).toEqual(counts);
    });

    it("tells a lowered converter that flips a number", async () => {
      const result = await checkModel(source, "spec.ts", "lowered", [
        "(x) == IntV(x)",
        "(x) == IntV(1 - x)",
      ]);
      expect(result.message).toContain("the lowered converter differs");
    });

    it("keeps one of each two states that swap the keys, where no step names a key", async () => {
      const counts = ["deadlock", 432, 891];
      expectCounts(await checkModel(symmetric, "spec.ts", "lowered")).toEqual(counts);
      expectCounts(await checkModel(symmetric)).toEqual(counts);
    });
  });

  describe("checks an invariant's level through the runtime's prepared levels", () => {
    const source = `
      let count = 0;
      export const step = () => {
        if (count < 2) count += 1;
      };
      export const isSmall = () => count <= 2;
    `;

    it("checks a state predicate, as TLC counts", async () => {
      expectCounts(await checkModel(source)).toEqual(["deadlock", 3, 3]);
    });

    it("tells an invariant that reads the next state", async () => {
      const result = await checkModel(source, "spec.ts", "canonical", [
        "isSmall == ApplyTo(",
        "isSmall == model' = model /\\ ApplyTo(",
      ]);
      expect(result.message).toContain("The invariant isSmall is not a state predicate");
    });
  });

  describe("computes a model's initial states once, as a constant", () => {
    const source = `
      export const stop = () => process.exit();
      let count!: 0 | 1 | 2;
      if (count > 1) process.exit();
      export const step = () => {
        if (count === 0) return;
        count -= 1;
      };
    `;

    it("starts from each initial state, as TLC counts", async () => {
      expectCounts(await checkModel(source)).toEqual(["success", 2, 3]);
    });

    it("tells a constant that drops an initial state", async () => {
      const result = await checkModel(source, "spec.ts", "canonical", [
        "InitialSet == ApplyTo(InitialStates, InitialState)",
        "InitialSet == LET all == ApplyTo(InitialStates, InitialState) IN all \\ {CHOOSE m \\in all : TRUE}",
      ]);
      expectCounts(result).toEqual(["success", 2, 2]);
    });

    it("keeps the initial states where the module doesn't exit as it loads", async () => {
      const result = await checkModel(source, "spec.ts", "canonical", [
        "InitialHolds(m) ==\n  ",
        "InitialHolds(m) ==\n  TRUE \\/ ",
      ]);
      expectCounts(result).toEqual(["success", 3, 5]);
    });
  });

  describe("runs a lowered model's functions natively, as JS.tla runs them", () => {
    const source = `
      type Key = "a" | "b";
      interface Slot {
        owner: Key | null;
        count: number;
      }
      let slot: Slot = { owner: null, count: 0 };
      let queue: Key[] = [];
      let seen = new Set<Key>();
      let totals = new Map<Key, number>();
      const isFree = () => slot.owner === null;
      export const request = (key: Key) => {
        if (queue.length >= 2 || queue.includes(key)) return;
        queue.push(key);
        seen.add(key);
      };
      export const grant = () => {
        if (!isFree() || queue.length === 0 || slot.count >= 3) return;
        slot = { ...slot, owner: queue[0], count: slot.count + 1 };
        queue.shift();
      };
      export const release = () => {
        if (isFree()) return;
        const owner = slot.owner;
        totals.set(owner!, (totals.get(owner!) ?? 0) + 1);
        slot.owner = null;
        seen.delete(owner!);
      };
      export const isBounded = () => slot.count <= 3;
    `;

    it("gives what JS.tla gives in every call, as TLC counts", async () => {
      const counts = ["deadlock", 225, 317];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a native shift that drops the last element", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        "[c |-> [c EXCEPT !.elems = Tail(@)], v |-> Head(c.elems)]",
        "[c |-> [c EXCEPT !.elems = SubSeq(@, 1, Len(@) - 1)], v |-> Head(c.elems)]",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("reports what an argument throws in a native call", () => {
    it.each([
      ["never reads it", "orders = addOrder(orders, users[orders].address!.city);"],
      ["reads it on one branch", "orders = addLarge(orders, users[orders].address!.city);"],
      ["changes the state", "record(users[orders].address!.city);"],
      ["reads another property", "orders = addTo({ orders, city: users[orders].address!.city });"],
      ["is a Math function", "orders = Math.abs(orders + 1, users[orders].address!.city);"],
      [
        "changes the state and returns a value",
        "if (take(orders, users[orders].address!.city) > 5) orders = 0;",
      ],
    ])("where the function %s", async (_title, call) => {
      const source = `
        const users: { address?: { city: number } }[] = [{ address: { city: 7 } }, {}];
        let orders = 0;
        const addOrder = (count: number, _city: number) => count + 1;
        const addLarge = (count: number, city: number) => (count > 5 ? city : count + 1);
        const record = (_city: number) => {
          orders += 1;
        };
        const addTo = (order: { orders: number; city: number }) => order.orders + 1;
        const take = (count: number, _city: number) => {
          orders = count + 1;
          return orders;
        };
        export const order = () => {
          if (orders === 2) return;
          ${call}
        };
        export const isBounded = () => orders <= 2;
      `;
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.message).toContain("Cannot read properties of undefined (reading 'city')");
      expectCounts(result).toEqual(["error", 2, 2]);
      expect((await exploreInNode(source, "spec.ts")).status).toBe("error");
    });
  });

  describe("drops a native call's writes where it bails, and runs the call on JS.tla", () => {
    const source = `
      let count = 0;
      let label = "";
      export const step = () => {
        if (count >= 2) return;
        count += 1;
        label = label + count;
      };
      export const isShort = () => label.length < 2;
    `;

    it("agrees with Node", async () => {
      const result = await checkModel(source);
      expectCounts(result).toEqual(["invariant-violation", 3, 3]);
      expect(result.trace?.map((state) => `${state.count},${state.label}`)).toEqual([
        '0,""',
        '1,"1"',
        '2,"12"',
      ]);
    });

    it("rejects another result", async () => {
      const result = await checkModel(source, "spec.ts", "canonical", [
        'ELSE IF op = "+" /\\ a.type = "string" /\\ b.type = "string" THEN Str(a.value \\o b.value)',
        'ELSE IF op = "+" /\\ a.type = "string" THEN Str(a.value \\o <<49>>)',
      ]);
      expect(result.trace?.map((state) => `${state.count},${state.label}`)).toEqual([
        '0,""',
        '1,"1"',
        '2,"11"',
      ]);
    });
  });

  describe("owns a function's fresh result, and keeps no copy of a returned parameter", () => {
    const source = `
      let current = [0];
      let groups = new Map<number, number[]>();
      let bags = new Set<number[]>();
      const make = (n: number) => [n, n + 1];
      export const reset = (n: 0 | 1) => {
        if (current.length > 2) return;
        current = make(n);
      };
      export const bump = () => {
        if (current.length >= 3) return;
        current.push(7);
      };
      export const group = (key: 0 | 1) => {
        if (groups.has(key)) return;
        groups.set(key, make(key));
      };
      export const bag = () => {
        if (bags.size >= 2) return;
        bags.add([1]);
      };
      export const isBounded = () => current.length <= 3 && bags.size <= 2;
    `;
    const aliased = `
      let current = [0];
      let shadow: number[] = [];
      const identity = (list: number[]) => list;
      export const alias = () => {
        if (shadow.length > 0) return;
        shadow = identity(current);
      };
      export const bump = () => {
        if (current.length >= 3) return;
        current.push(7);
      };
      export const isBounded = () => current.length <= 3;
    `;
    const SHARED =
      "tla-ts can't keep an object that two places hold in a model's lowered state yet";

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a native Set that merges two arrays made apart", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        'm = "addOwned" -> [c |-> [c EXCEPT !.elems = Append(@, a)], v |-> c]',
        'm = "addOwned" -> [c |-> IF KeyIndex(c.elems, a) # 0 THEN c ELSE [c EXCEPT !.elems = Append(@, a)], v |-> c]',
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("stops where the state would hold a returned parameter twice", async () => {
      expect((await checkModel(aliased, "spec.ts")).message).toContain(SHARED);
    });

    it("tells a native step that copies the returned parameter", async () => {
      const result = await checkModel(aliased, "spec.ts", "canonical", [
        "LOwn(LValue(",
        "(LValue(",
      ]);
      expect(result.message ?? "").not.toContain(SHARED);
    });
  });

  describe("keeps one object that two bindings hold from the start", () => {
    const getSource = (invariant: string) => `
      let a = { n: 0 };
      let b = a;
      export const inc = () => {
        if (a.n < 2) a.n++;
      };
      export const same = () => ${invariant};
    `;

    it("agrees with Node", async () => {
      const explored = await exploreInNode(getSource("a.n === b.n"), "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(getSource("a.n === b.n"))).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("rejects another result", async () => {
      const explored = await exploreInNode(getSource("b.n === 0"), "spec.ts");
      expect(explored.status).toBe("invariant-violation");
      expect((await checkModel(getSource("b.n === 0"))).status).toBe("invariant-violation");
    });

    it("stops where one binding holds an object twice", async () => {
      const result = await checkModel(`
        let pair = (() => {
          const o = { n: 0 };
          return [o, o];
        })();
        export const inc = () => {
          if (pair[0].n < 2) pair[0].n++;
        };
        export const same = () => pair[0].n === pair[1].n;
      `);
      expect(result.message).toContain(
        "tla-ts can't keep an object that two places hold in a model's lowered state yet",
      );
    });
  });

  describe("sorts a fresh array natively, stably, as JS.tla and Node sort it", () => {
    const source = `
      let values: number[] = [];
      let words: string[] = [];
      export const add = (at: 0 | 1 | 2 | 3 | 4) => {
        if (values.length >= 2) return;
        values = [...values, [0, -0, 2, -1.5, 1073741824][at]].sort((left, right) => left - right);
      };
      export const addDown = (at: 0 | 1 | 2) => {
        if (values.length >= 2) return;
        values = [...values, [-0, 0, 1073741823][at]].sort((left, right) => right - left);
      };
      export const say = (word: "b" | "a" | "ab") => {
        if (words.length >= 1) return;
        words = [...words, word].sort();
      };
      export const isShort = () => values.length <= 2 && words.length <= 1;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a native sort that puts equal values in the other order", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        "(j < i /\\ ~LSortLess(order, e[i], e[j]))",
        "(j > i /\\ ~LSortLess(order, e[i], e[j]))",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("runs a sort of NaN on JS.tla, as Node sorts it", async () => {
      const withNaN = `
        let values: number[] = [];
        export const add = (value: 0 | 1 | 2) => {
          if (values.length >= 3) return;
          values = [...values, value === 2 ? NaN : value].sort((left, right) => left - right);
        };
        export const isShort = () => values.length <= 3;
      `;
      const explored = await exploreInNode(withNaN, "spec.ts");
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(withNaN, "spec.ts", "native")).toEqual(counts);
    });
  });

  describe("borrows the state's arrays into a literal that a function only reads", () => {
    const source = `
      let cells = [false, false, false];
      let count = 0;
      const isMarked = (box: { cells: boolean[]; count: number }, at: number) =>
        box.cells[at] === true && box.count > 0;
      const isSameList = (box: { cells: boolean[] }, list: boolean[]) => box.cells === list;
      const keep = (box: { cells: boolean[] }) => box.cells;
      export const mark = (at: 0 | 1 | 2) => {
        if (count >= 2) return;
        cells = cells.with(at, true);
        count += 1;
      };
      export const isCounted = () => !isMarked({ cells, count }, 0) || count > 0;
      export const isSame = () => isSameList({ cells }, cells);
      export const isKept = () => keep({ cells }).length === 3;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a native strict equality that calls two arrays different", async () => {
      const result = await checkModel(source, "spec.ts", "canonical", [
        "ELSE IF (LIsPrimitive(a) /\\ IsLComposite(b)) \\/ (IsLComposite(a) /\\ LIsPrimitive(b)) THEN False\n  ELSE LBail",
        "ELSE IF (LIsPrimitive(a) /\\ IsLComposite(b)) \\/ (IsLComposite(a) /\\ LIsPrimitive(b)) THEN False\n  ELSE False",
      ]);
      expect(result.status).toBe("invariant-violation");
    });
  });

  describe("runs an array's with natively, and on JS.tla where it throws, as Node runs it", () => {
    const source = `
      let cells = [false, false, false];
      export const toggle = (index: -1 | 0 | 2) => {
        cells = cells.with(index, !cells[index < 0 ? index + 3 : index]);
      };
      export const isWhole = () => cells.length === 3;
    `;
    const outside = source
      .replace("-1 | 0 | 2", "-1 | 0 | 3")
      .replace("!cells[index < 0 ? index + 3 : index]", "true");

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("checks alike with ESCanonical and ESNative prepared and parsed", async () => {
      expectCounts(await checkModel(source, "spec.ts")).toEqual(
        getCounts(await checkModel(source, "spec.ts", "unprepared")),
      );
    });

    it("stops where with throws past the end, as Node throws", async () => {
      expect((await exploreInNode(outside, "spec.ts")).status).toBe("error");
      expect((await checkModel(outside, "spec.ts")).message).toContain(
        "RangeError, with the message that Node writes",
      );
    });

    it("tells a native with that counts a negative index from the wrong end", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        "k == IF i.value.i < 0 THEN n + i.value.i ELSE i.value.i",
        "k == IF i.value.i < 0 THEN n + i.value.i - 1 ELSE i.value.i",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("tells a native with that writes past the end instead of throwing", async () => {
      const result = await checkModel(outside, "spec.ts", "canonical", [
        "IN IF k < 0 \\/ k >= n THEN LBail ELSE LArray([c.elems EXCEPT ![k + 1] = v])",
        "IN IF k < 0 THEN LBail ELSE LArray(IF k >= n THEN Append(c.elems, v) ELSE [c.elems EXCEPT ![k + 1] = v])",
      ]);
      expect(result.status).toBe("invariant-violation");
    });
  });

  describe("gives an array of objects the elements of the array it replaces, as Node does", () => {
    const source = `
      type Item = { id: number; done: boolean; tags: string[] };
      let items: Item[] = [];
      export const add = (id: 1 | 2) => {
        if (items.length < 2) items = [...items, { id, done: false, tags: ["a"] }];
      };
      export const toggle = (id: 1 | 2) => {
        items = items.map((item) =>
          item.id === id ? { id: item.id, done: !item.done, tags: ["b"] } : item,
        );
      };
      export const remove = (id: 1 | 2) => {
        items = items.filter((item) => item.id !== id);
      };
      export const drop = () => {
        items = [...items.slice(1)];
      };
      export const isSmall = () => items.length <= 2;
    `;
    const nested = `
      type Item = { id: number };
      let state = { limit: 2, user: { items: [] as Item[] }, last: 0 };
      export const add = (id: 1 | 2) => {
        if (state.user.items.length < state.limit) {
          state = { ...state, user: { ...state.user, items: [...state.user.items, { id }] }, last: id };
        }
      };
      export const keep = (id: 1 | 2) => {
        state.user.items = id === 1 ? state.user.items : state.user.items.slice(1);
      };
      export const bump = () => {
        if (state.user.items.length > 0 && state.user.items[0].id < 3) state.user.items[0].id += 1;
      };
      export const isSmall = () => state.user.items.length <= 2;
    `;
    const getSharing = (value: string) => `
      let items = [{ id: 1 }, { id: 2 }];
      export const share = () => {
        if (items.length < 3) items = ${value};
      };
      export const isPresent = () => items.length > 0;
    `;

    it.each([
      ["an array", source],
      ["a nested object", nested],
    ])("gives what JS.tla gives in every call on %s, with Node's states", async (_name, model) => {
      const explored = await exploreInNode(model, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(model, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(model, "spec.ts", "lowered")).toEqual(counts);
    });

    it("tells a native array that leaves out its first element", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        'LSpreadElemsOwned(v) ==\n  IF v.type \\in {"larray", "lset"} THEN v.elems',
        'LSpreadElemsOwned(v) ==\n  IF v.type \\in {"larray", "lset"} THEN SubSeq(v.elems, 2, Len(v.elems))',
      ]);
      expect(result.message).toContain("differs from JS.tla's");
    });

    it("tells a native object that loses the fields it copies", async () => {
      const result = await checkModel(nested, "spec.ts", "native", [
        "IF o.keys = <<>> THEN a",
        "IF o.keys = <<>> THEN o",
      ]);
      expect(result.message).toContain("differs from JS.tla's");
    });

    it("stops where an object's copy shares an array's objects between two fields", async () => {
      const shared = nested.replace("last: id }", "last: id, held: state.user.items }");
      expect((await checkModel(shared, "spec.ts")).message).toContain(
        "tla-ts can't keep an object that two places hold",
      );
    });

    it.each([
      "[...items, ...items]",
      "[...items, items[0]]",
      "items.map(() => items[0])",
      "items.map((item, index) => (index === 0 ? item : items[0]))",
      "[...items.filter((item) => item.id > 1), ...items.map((item) => item)]",
    ])("stops where %s holds an object twice", async (value) => {
      expect((await checkModel(getSharing(value), "spec.ts")).message).toContain(
        "tla-ts can't keep an object that two places hold",
      );
    });

    it("tells a native spread that shares an array's objects", async () => {
      const result = await checkModel(getSharing("[...items, ...items]"), "spec.ts", "canonical", [
        "\\A i \\in DOMAIN v.elems : ~IsLComposite(v.elems[i]) THEN v.elems",
        "TRUE THEN v.elems",
      ]);
      expect(result.status).toBe("deadlock");
    });
  });

  describe("runs loops, switches and assigned locals natively, as Node runs them", () => {
    const source = `
      let xs: number[] = [];
      let total = 0;
      const getFactorial = (count: number) => {
        let product = 1;
        for (let factor = 2; factor <= count; factor++) product *= factor;
        return product;
      };
      export const add = (x: 1 | 2 | 3) => {
        if (xs.length < 3) xs = [...xs, x];
      };
      export const sum = (skipped: 1 | 2) => {
        let sum = 0;
        for (const x of xs) {
          if (x === skipped) continue;
          if (sum > 4) break;
          sum += x;
        }
        total = sum;
      };
      export const scan = () => {
        let last = -1;
        for (let index = xs.length - 1; index >= 0; index--) {
          switch (xs[index]) {
            case 1:
            case 2:
              last = index;
              break;
            default:
              continue;
          }
          if (last >= 0) break;
        }
        total = last + 1;
      };
      export const count = (most: 1 | 3) => {
        let turns = 0;
        do {
          turns++;
          if (turns > most) return;
          total = getFactorial(turns);
        } while (turns < xs.length);
      };
      export const isSmall = () => total <= 9;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
    });

    it.each([
      ["a loop that loses the locals it assigns", ", l |-> <<", ", l |-> <<Undefined, "],
      ["a loop that ends the function it's in", '.type # "nvLoop', '.type = "nvLoop'],
    ])("tells %s", async (_name, from, into) => {
      const result = await checkModel(source, "spec.ts", "native", [from, into]);
      expect(result.message).toContain("differs from JS.tla's");
    });

    it("reads the elements that a loop's body adds to its array", async () => {
      const growing = `
        let xs = [1];
        export const grow = () => {
          let count = 0;
          for (const x of xs) {
            count += x;
            if (count < 3) xs.push(1);
          }
          xs = [count];
        };
        export const isWhole = () => xs.length === 1;
      `;
      const explored = await exploreInNode(growing, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(growing, "spec.ts", "native")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("stops where using holds an object without a dispose method, as Node throws", async () => {
      const held = `
        let count = 0;
        export const hold = () => {
          using held = {} as unknown as Disposable;
          count = 1;
        };
      `;
      expect((await exploreInNode(held, "spec.ts")).status).toBe("error");
      expect((await checkModel(held, "spec.ts")).status).toBe("error");
    });

    it("runs a loop of more turns than it runs natively on JS.tla", async () => {
      const long = `
        let turns = 0;
        export const run = () => {
          let count = 0;
          while (count < 1001) count++;
          turns = count;
        };
        export const isWhole = () => turns === 0 || turns === 1001;
      `;
      expectCounts(await checkModel(long, "spec.ts", "native")).toEqual(["success", 2, 3]);
    });
  });

  describe("runs everyday expressions natively, as Node runs them", () => {
    const source = `
      type Task = { id: number; name: string; tags: string[] };
      let tasks: Task[] = [{ id: 1, name: "a", tags: [] }];
      let counts: Record<string, number> = {};
      let label = "";
      export const add = (id: 2 | 3) => {
        if (tasks.length < 2) tasks = tasks.concat({ id, name: \`t\${id}\`, tags: [] });
      };
      export const rename = (id: 1 | 2) => {
        const at = tasks.findIndex((task) => task.id === id);
        if (at !== -1) tasks[at] = { ...tasks[at], name: tasks[at].name < "b" ? "b" : "a" };
      };
      export const count = (key: "x" | "toString") => {
        if (counts[key] === undefined) counts = { ...counts, [key]: 1 };
      };
      export const show = () => {
        const { name, tags } = tasks[0];
        const sum = tasks.reduce((total, { id }) => total + id, 0);
        label = \`\${name}\${sum}:\${tasks.at(-1)?.name}\${tags.length}\`;
      };
      export const list = () => {
        const [first, second = "none"] = tasks.map((task) => task.name);
        label = first + second + Object.keys(counts).join("/");
      };
      export const isShort = () => label.length < 9;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
    });

    it.each([
      ["findIndex that counts from one", "LBail ELSE IntV(i - 1)", "LBail ELSE IntV(i)"],
      [
        "a read that misses an inherited method",
        "ELSE IF k \\in inherited THEN LBail",
        "ELSE IF FALSE THEN LBail",
      ],
      ["strings compared backwards", "LexLess(a.value, b.value)", "LexLess(b.value, a.value)"],
      [
        "a template that loses its first part",
        "Str(ConcatMap(parts, PrimitiveToUnits))",
        "Str(ConcatMap(Tail(parts), PrimitiveToUnits))",
      ],
      ["reduce that skips an element", "step(first, start)", "step(first + 1, start)"],
      [
        "a pattern that takes the wrong element",
        "THEN v.elems[i] ELSE Undefined",
        "THEN v.elems[1] ELSE Undefined",
      ],
    ])("tells %s", async (_name, from, into) => {
      const result = await checkModel(source, "spec.ts", "native", [from, into]);
      expect(result.message).toContain("differs from JS.tla's");
    });

    it("splices, inserts and walks a Map as Node does", async () => {
      const moving = `
        let xs = [1, 2, 3];
        const seen = new Map([["a", 1]]);
        let total = 0;
        export const move = (from: 0 | 1 | 2) => {
          const [taken] = xs.splice(from, 1);
          xs.unshift(taken);
        };
        export const see = (key: "a" | "b") => {
          seen.set(key, xs.indexOf(3));
          let sum = 0;
          for (const [, value] of seen) sum += value;
          total = sum;
        };
        export const isSmall = () => total < 5;
      `;
      const explored = await exploreInNode(moving, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(moving, "spec.ts", "native")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
      const wrong = await checkModel(moving, "spec.ts", "native", [
        "!.elems = args \\o @",
        "!.elems = @ \\o args",
      ]);
      expect(wrong.message).toContain("differs from JS.tla's");
    });
  });

  describe("runs copies that a function only reads natively, as Node runs them", () => {
    const source = `
      type Run = { id: string; cost: number; tags: string[] };
      let runs: Run[] = [];
      let best = "";
      let streak = 0;
      export const end = (cost: 1 | 2) => {
        if (runs.length < 2) runs = [...runs, { id: "r" + runs.length, cost, tags: [] }];
      };
      export const tag = () => {
        if (runs.length === 2 && runs[0].tags.length === 0) runs[0].tags.push("x");
      };
      export const rank = () => {
        const rows = runs
          .map((run, index) => ({ run, index }))
          .sort((left, right) => right.run.cost - left.run.cost || right.index - left.index);
        best = rows.map(({ run }) => run.id.slice(1)).join("");
      };
      export const name = () => {
        const sorted = [...runs].sort((left, right) => (left.id < right.id ? 1 : -1));
        best = sorted.length === 0 ? typeof runs[0] : sorted[0].id;
      };
      export const measure = () => {
        const recent = runs.filter((run) => run.cost === 1).slice(-2);
        const copy = { ...runs[0], tags: ["y", "z"] };
        streak = recent.length + copy.tags.length;
      };
      export const isShort = () => streak < 5;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
    });

    it.each([
      [
        "a sort that turns the order round",
        "IF c < 0 THEN LInsertPlace(w, F, pivot, left, mid)",
        "IF c = 0 THEN LInsertPlace(w, F, pivot, left, mid)",
      ],
      [
        "a sort that leaves the last element where it was",
        "LInsertSort(defined, F, 1, n)",
        "LInsertSort(defined, F, 1, n - 1)",
      ],
      [
        "an object literal that mixes its values up",
        "Head(values)), Tail(keys), Tail(values))",
        "Head(values)), Tail(keys), values)",
      ],
      ["a string's slice that starts too late", "|-> list[k + j]]", "|-> list[j]]"],
      [
        "typeof that gives another name",
        'CASE v.type = "undefined" -> Str(<<',
        'CASE v.type = "undefined" -> Str(<<120, ',
      ],
    ])("tells %s", async (_name, from, into) => {
      const result = await checkModel(source, "spec.ts", "native", [from, into]);
      expect(result.message).toContain("differs from JS.tla's");
    });

    it("sorts by a comparator that contradicts itself as Node does", async () => {
      const contrary = `
        let xs = [3, 1, 2];
        export const sort = (way: 0 | 1 | 2) => {
          xs = [3, 1, 2, way].sort((left, right) => (way === 0 ? 1 : left === way ? 0 : left - right));
        };
        export const isWhole = () => xs.length >= 3;
      `;
      const explored = await exploreInNode(contrary, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(contrary, "spec.ts", "native")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("keeps no copy that shares an object with the state", async () => {
      const shared = `
        let items = [{ tags: ["a"] }];
        let size = 0;
        export const take = () => {
          const copy = { ...items[0] };
          items = [...items, copy].slice(0, 2);
          items[0].tags.push("b");
          size = items[1].tags.length;
        };
        export const isSmall = () => size < 3;
      `;
      const explored = await exploreInNode(shared, "spec.ts");
      expect(explored.status).toBe("invariant-violation");
      expect((await checkModel(shared, "spec.ts", "raw")).status).toBe("invariant-violation");
      expect((await checkModel(shared, "spec.ts", "native")).message).toContain(
        "an object that two places hold",
      );
    });
  });

  describe("runs the functions that a model imports natively, as Node runs them", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-native-imports-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const path = join(directory, "model.tla.ts");
    const library = `
      export interface Order { id: number; notes: string[] }
      const LIMIT = 2;
      const DEFAULT: Order = { id: 9, notes: [] };
      export const isFull = (orders: Order[]) => orders.length >= LIMIT;
      export const getTotal = (orders: Order[]) => orders.reduce((sum, order) => sum + order.id, 0);
      export const createOrder = (id: number): Order => ({ id, notes: [] });
      export const getDefault = () => DEFAULT;
      export const note = (order: Order) => {
        if (order.notes.length < LIMIT) order.notes.push("n" + order.id);
      };
      export const parse = (text: string) => {
        try {
          return JSON.parse(text);
        } catch {
          return undefined;
        }
      };
      export const format = (total: number) => new Intl.NumberFormat("en").format(total);
    `;
    const model = `
      let orders: Order[] = [createOrder(1)];
      let total = 0;
      export const add = (id: 1 | 2) => {
        if (!isFull(orders)) orders = [...orders, createOrder(id)];
      };
      export const annotate = () => note(orders[0]);
      export const sum = () => {
        total = getTotal(orders);
      };
      export const isSmall = () => total < 4;
    `;
    const imports = `import { createOrder, getDefault, getTotal, isFull, note, type Order } from "./library.ts";`;
    const exploreTogether = (source: string, imported = library) =>
      exploreInNode(imported.replaceAll("export ", "") + source, "spec.ts");
    const checkImporting = (
      source: string,
      mode: "native" | "lowered" | "raw",
      imported = library,
    ) => {
      writeFileSync(join(directory, "library.ts"), imported);
      return checkModel(imports + source, path, mode);
    };

    it("gives what JS.tla gives in every call, with the states of the same model in one file", async () => {
      const explored = await exploreTogether(model);
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      const result = await checkImporting(model, "native");
      expect(result.code).toContain("LowerModel(s)");
      expectCounts(result).toEqual(counts);
      expectCounts(await checkImporting(model, "lowered")).toEqual(counts);
    });

    it.each([
      ["that nothing changes", "class Full extends Error { code = 1; }"],
      [
        "whose prototype its module changes",
        'class Full extends Error { code = 1; }\nfor (const one of [Full]) one.prototype.name = "Full";',
      ],
      [
        "that its module replaces",
        "class Full extends Error { code = 1; }\nclass Other extends Error { code = 2; }\n(Full as any) = Other;",
      ],
      [
        "that tests instances itself",
        "class Full extends Error { code = 1; static [Symbol.hasInstance]() { return false; } }",
      ],
    ])("throws an imported error class %s as Node does", async (_title, declaration) => {
      const imported = `export ${declaration}`;
      const source = `
        let total = 0;
        export const add = () => {
          try {
            if (total > 1) throw new Full("full");
            total += 1;
          } catch (error) {
            const seen = [error instanceof Full, (error as Error).name, (error as Full).code].join();
            total = seen === "true,Error,1" ? 0 : 5;
          }
        };
        export const isSmall = () => total < 6;
      `;
      const explored = await exploreTogether(source, imported);
      writeFileSync(join(directory, "library.ts"), imported);
      expectCounts(
        await checkModel(`import { Full } from "./library.ts";${source}`, path, "native"),
      ).toEqual(["success", explored.distinctStates, explored.generatedStates]);
    });

    it("leaves the fast path when another module changes the model's own error class", async () => {
      const source = `
        export class Full extends Error {}
        let total = 0;
        export const change = () => { total = patch(1); };
        export const run = () => {
          try { throw new Full(); } catch (error) { total = (error as Error).name === "Error" ? 2 : 3; }
        };
        export const isSmall = () => total < 4;
      `;
      const patch =
        'export const patch = (size: number) => { for (const one of [Full]) one.prototype.name = "Full"; return size; };';
      writeFileSync(
        join(directory, "library.ts"),
        `import { Full } from "./model.tla.ts";${patch}`,
      );
      const changed = `import { patch } from "./library.ts";${source}`;
      writeFileSync(path, changed);
      const lowered = await checkModel(changed, path);
      expect([lowered.status, lowered.message]).toEqual([
        "error",
        expect.stringContaining("tla-ts can't keep a change outside the module's bindings"),
      ]);
    });

    it("tells a sum that an imported function gets wrong", async () => {
      writeFileSync(join(directory, "library.ts"), library);
      const result = await checkModel(imports + model, path, "native", [
        "step(first, start)",
        "step(first + 1, start)",
      ]);
      expect(result.message).toContain("differs from JS.tla's");
    });

    it.each([
      ["a step takes from the module", "createOrder(1)", "order = getDefault();"],
      ["the first state holds with the module", "getDefault()", "size = 0;"],
    ])("keeps no object that %s", async (_name, first, taking) => {
      const sharing = `
        let order: Order = ${first};
        let size = 0;
        export const take = () => { ${taking} };
        export const write = () => {
          note(order);
          size = getDefault().notes.length;
        };
        export const isSmall = () => size < 2;
      `;
      writeFileSync(join(directory, "library.ts"), library);
      const sharingPath = join(directory, "sharing.ts");
      writeFileSync(sharingPath, imports + sharing);
      expect(runStepsInNode(sharingPath, ["take", "write", "write"]).at(-1)).toEqual({
        isSmall: false,
      });
      expect((await checkImporting(sharing, "raw")).status).toBe("invariant-violation");
      expect((await checkImporting(sharing, "native")).message).toContain(
        "an object that another module holds",
      );
    });

    const limited = `
      let total = 0;
      export const sum = () => {
        total = isFull([createOrder(1), createOrder(1)]) ? getTotal([createOrder(1)]) : 4;
      };
      export const isSmall = () => total < 4;
    `;

    it("runs the function that a module puts in another's place", async () => {
      const replacing = `
        ${library.replace("const isFull = (orders: Order[]) => orders.length >= LIMIT;", "function isFull(orders: Order[]) { return orders.length >= LIMIT; }")}
        isFull = (() => false) as typeof isFull;
      `;
      expect((await checkImporting(limited, "native")).status).toBe("success");
      expect((await exploreTogether(limited, replacing)).status).toBe("invariant-violation");
      expect((await checkImporting(limited, "native", replacing)).status).toBe(
        "invariant-violation",
      );
    });

    it("runs no built-in method natively that a module replaces", async () => {
      const replacing = `${library}\nArray.prototype.reduce = (() => 4) as never;`;
      expect((await checkImporting(limited, "raw", replacing)).status).toBe("invariant-violation");
      expect((await checkImporting(limited, "native", replacing)).message).toContain(
        "a change to a built-in object",
      );
    });
  });

  describe("runs functions that can throw an error natively, as Node runs them", () => {
    const getSource = (most: number) => `
      let stock = 2;
      let sold: number[] = [];
      const getChecked = (count: number) => {
        if (count > ${most}) throw new RangeError("only " + ${most} + " fit");
        return count;
      };
      export const sell = (count: 1 | 2) => {
        if (stock < count) return;
        stock -= count;
        sold = [...sold, getChecked(count)];
      };
      export const refill = () => {
        if (sold.length > 3) throw new Error("full");
        if (stock === 0 && sold.length < 3) stock = 2;
      };
      export const isStocked = () => stock >= 0;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(getSource(2), "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(getSource(2), "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(getSource(2), "spec.ts", "lowered")).toEqual(counts);
    });

    it("stops at the error that Node throws, after the write before it", async () => {
      expect((await exploreInNode(getSource(1), "spec.ts")).status).toBe("error");
      const heap = await checkModel(getSource(1), "spec.ts", "raw");
      expect(heap.message).toContain("sell throws: only 1 fit (arguments <<2>>");
      expect(await checkModel(getSource(1), "spec.ts", "native")).toMatchObject({
        status: heap.status,
        distinct: heap.distinct,
        generated: heap.generated,
        message: heap.message,
      });
    });

    it("tells a sum that a function that can throw gets wrong", async () => {
      const result = await checkModel(getSource(2), "spec.ts", "native", [
        "NumberOperation(a.value, op, b.value)",
        "NumberOperation(b.value, op, a.value)",
      ]);
      expect(result.message).toContain("differs from JS.tla's");
    });
  });

  describe("changes an item that a function finds natively, as Node changes it", () => {
    const source = `
      interface Account { id: number; balance: number; notes: string[] }
      let accounts: Account[] = [
        { id: 1, balance: 2, notes: [] },
        { id: 2, balance: 0, notes: [] },
      ];
      let seen = 0;
      export const transfer = (from: 1 | 2, to: 1 | 2) => {
        const source = accounts.find((account) => account.id === from);
        const target = accounts.find((account) => account.id === to);
        if (!source || !target || source.balance === 0) return;
        source.balance -= 1;
        target.balance += 1;
        seen = source.balance * 10 + target.balance;
      };
      export const note = (index: 0 | 1) => {
        const account = accounts[index];
        if (account.notes.length < 2) account.notes.push("n" + index);
        seen = account.notes.length;
      };
      export const audit = () => {
        for (const account of accounts) {
          if (account.notes.length === 0) continue;
          account.notes = account.notes.slice(1);
          seen = account.id;
        }
      };
      export const swap = (id: 1 | 2) => {
        const account = accounts.find((entry) => entry.id === id);
        accounts = [accounts[1], accounts[0]];
        if (account) account.notes = [];
      };
      export const isWhole = () => accounts[0].balance + accounts[1].balance === 2;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
    });

    it.each([
      [
        "a found item that is read from the start of the list",
        "ELSE LIndex(v, i)",
        "ELSE v.elems[1]",
      ],
      ["a search that gives the first index", "LBail ELSE IntV(i - 1)", "LBail ELSE IntV(0)"],
      ["an index that gives the first item", "v.elems[i.value.i + 1]", "v.elems[1]"],
    ])("tells %s", async (_name, from, into) => {
      const result = await checkModel(source, "spec.ts", "native", [from, into]);
      expect(result.message).toContain("differs from JS.tla's");
    });

    it("stops at the TypeError that Node throws when it finds nothing", async () => {
      const missing = `
        let items = [{ id: 1, count: 0 }];
        export const add = (id: 1 | 2) => {
          const item = items.find((entry) => entry.id === id)!;
          item.count = 1;
        };
        export const isWhole = () => items.length === 1;
      `;
      expect((await exploreInNode(missing, "spec.ts")).status).toBe("error");
      const heap = await checkModel(missing, "spec.ts", "raw");
      expect(heap.message).toContain("add throws: ");
      expect(await checkModel(missing, "spec.ts", "native")).toMatchObject({
        status: heap.status,
        distinct: heap.distinct,
        generated: heap.generated,
        message: heap.message,
      });
    });
  });

  describe("runs bitwise operators natively, as Node runs them", () => {
    const source = `
      const READY = 1 << 0;
      const DIRTY = 1 << 1;
      let flags = [0, READY];
      let mask = 5;
      let shown = "";
      const getLowest = (lanes: number) => lanes & -lanes;
      export const mark = (index: 0 | 1, flag: 1 | 2) => {
        flags[index] = (flags[index] & ~(READY | DIRTY)) | flag;
        mask = getLowest(flags[0] | flags[1]);
      };
      export const toggle = () => {
        flags[0] ^= DIRTY;
        mask <<= 1;
        mask &= 12;
      };
      export const show = () => {
        const wide = (mask << 30) + 1;
        shown = [wide >> 3, wide >>> 0, 2 ** 40 | 0, -1.7 | 0, NaN ^ mask, 1 << 32].join();
      };
      export const isSmall = () => mask >>> 0 < 16 && flags.every((flag) => (flag & ~7) === 0);
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
    });

    it.each([
      ["a complement that only negates", "NumBitwiseNOT(v.value)", "NumUnaryMinus(v.value)"],
      [
        "operands that change places",
        "NumberOperation(a.value, op, b.value)",
        "NumberOperation(b.value, op, a.value)",
      ],
    ])("tells %s", async (_name, from, into) => {
      const result = await checkModel(source, "spec.ts", "native", [from, into]);
      expect(result.message).toContain("differs from JS.tla's");
    });
  });

  describe("moves an item that a function takes off a list natively, as Node moves it", () => {
    const source = `
      interface Job { id: number; tries: number }
      let waiting: Job[] = [{ id: 1, tries: 0 }, { id: 2, tries: 0 }];
      let running: Job | null = null;
      let done: Job[] = [];
      const failed = new Map<number, Job>();
      const seen = new Set<number>();
      const take = () => {
        if (waiting.length === 0) return;
        return waiting.shift();
      };
      const put = (job: Job) => {
        waiting.push(job);
      };
      export const start = () => {
        if (running !== null) return;
        running = take() ?? null;
        if (running) seen.add(running.id);
        seen.add(1);
      };
      export const finish = (isDone: boolean) => {
        if (running === null) return;
        const job = { id: running.id, tries: Math.min(running.tries + 1, 2) };
        running = null;
        if (isDone) done.push(job);
        else if (job.tries < 2) put(job);
        else failed.set(job.id, job);
      };
      export const requeue = () => {
        const [job] = done.splice(-1);
        if (!job) return;
        const { id } = job;
        if (waiting.push(job) > 1) seen.delete(id);
      };
      export const isWhole = () =>
        waiting.length + done.length + failed.size + (running ? 1 : 0) === 2 && seen.size <= 2;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
    });

    it.each([
      ["a shift that takes the last item", "v |-> Head(c.elems)]", "v |-> c.elems[Len(c.elems)]]"],
      ["a splice that keeps the item", "SubSeq(@, 1, k) \\o SubSeq(args", "@ \\o SubSeq(args"],
      ["a Set that keeps a number twice", '(m = "addOwned" /\\ LIsPrimitive(a))', "FALSE"],
    ])("tells %s", async (_name, from, into) => {
      const result = await checkModel(source, "spec.ts", "native", [from, into]);
      expect(result.message).toContain("differs from JS.tla's");
    });

    it("keeps no item in two places", async () => {
      const shared = `
        let items = [{ count: 0 }];
        let kept: { count: number }[] = [];
        export const share = () => {
          const item = items.shift();
          if (!item) return;
          kept = [item];
          items.push(item);
        };
        export const raise = () => {
          if (kept.length > 0) kept[0].count = 1;
        };
        export const isShared = () => kept.length === 0 || kept[0].count === items[0].count;
      `;
      const explored = await exploreInNode(shared, "spec.ts");
      expect(explored.error).toBeUndefined();
      const stopped = await checkModel(shared);
      expect(stopped.message).toContain("an object that two places hold");
      expectCounts(await checkModel(shared, "spec.ts", "compared")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("converts values natively, as Node converts them", () => {
    const source = `
      let best = 0;
      let label = "";
      let isBig = false;
      const values: number[] = [];
      export const add = (value: 0 | 3 | -2) => {
        if (values.length < 2) values.push(value);
      };
      export const rank = () => {
        let least = Infinity;
        for (const value of values) if (value < least) least = value;
        best = least === Infinity ? NaN : Number(least);
        label = String(best) + String(values.length > 1) + String(-0) + String(null) + String("s");
        isBig = Boolean(best) && !Boolean("");
      };
      export const isShort = () => label.length < 20;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toContain("LTemplate(<<");
      expectCounts(result).toEqual(counts);
    });

    it.each([
      [
        "a string that adds a separator",
        "Str(ConcatMap(parts, PrimitiveToUnits))",
        "Str(<<44>> \\o ConcatMap(parts, PrimitiveToUnits))",
      ],
      [
        "a number turned round",
        "LPlus(v) == IF LNumber(v) THEN v",
        "LPlus(v) == IF LNumber(v) THEN Num(NumUnaryMinus(v.value))",
      ],
    ])("tells %s", async (_name, from, into) => {
      const result = await checkModel(source, "spec.ts", "native", [from, into]);
      expect(result.message).toContain("differs from JS.tla's");
    });
  });

  describe("runs only the step that catches an error on JS.tla, as Node runs it", () => {
    const source = `
      let waiting: number[] = [];
      let done: number[] = [];
      let reason = "";
      const complete = (id: number) => {
        if (id > 2) throw new RangeError("too big");
        done.push(id);
      };
      export const add = (id: 1 | 2 | 3) => {
        if (waiting.length + done.length < 3) waiting.push(id);
      };
      export const finish = () => {
        const id = waiting.shift();
        if (id === undefined) return;
        try {
          complete(id);
        } catch (error) {
          reason = JSON.stringify((error as Error).message);
        }
      };
      export const isSmall = () => done.every((id) => id < 3);
    `;
    const checkInNode = async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      return [explored.status, explored.distinctStates, explored.generatedStates];
    };

    it("runs the other steps natively, with Node's states", async () => {
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toContain("add(id) == model' \\in ApplyTo(Native");
      expect(result.code).toContain("finish == model' \\in ApplyTo(Step");
      expectCounts(result).toEqual(await checkInNode());
    });

    it("tells a caught step whose changes get lost", async () => {
      const result = await checkModel(source, "spec.ts", "canonical", [
        "StepEnd(s) == LowerModel(s)",
        'StepEnd(s) == [LowerModel(s) EXCEPT !.done = [type |-> "larray", elems |-> <<>>]]',
      ]);
      expect(result.message).toBeUndefined();
      expectCounts(result).not.toEqual(await checkInNode());
    });

    it("stops at an error that a variable keeps", async () => {
      const kept = source
        .replace('reason = ""', "reason: unknown = null")
        .replace(/reason = JSON.*/, "reason = error;");
      const result = await checkModel(kept, "spec.ts", "canonical");
      expect(result.message).toContain("tla-ts can't keep an object of class error");
    });
  });

  describe("runs a class's methods natively, as Node runs the same module", () => {
    const getSteps = (list: string, free: string) => `
      add(id: 1 | 2 | 3) {
        if (${list}.some((job) => job.id === id)) return;
        ${list}.push({ id, isDone: false });
      }
      finish(id: 1 | 2 | 3) {
        const job = ${list}.find((job) => job.id === id);
        if (job === undefined || job.isDone || ${free} === 0) return;
        job.isDone = true;
        ${free} -= 1;
      }
      clear() {
        ${list} = [];
        ${free} = 2;
      }
      isBounded() {
        return ${free} >= 0;
      }
    `;
    const QUEUE = `
      export class Queue {
        #jobs: { id: number; isDone: boolean }[] = [];
        free = 2;
        ${getSteps("this.#jobs", "this.free")}
      }
    `;

    it("finds the states of a class with a private and a public field", async () => {
      const explored = await exploreInNode(
        `
          let jobs: { id: number; isDone: boolean }[] = [];
          let free = 2;
          ${getSteps("jobs", "free").replace(/^ {6}(\w+\()/gm, "export function $1")}
        `,
        "spec.ts",
      );
      expect(explored.error).toBeUndefined();
      const result = await checkModel(QUEUE, "spec.ts", "native");
      for (const action of ["Queue_add", "Queue_finish", "Queue_clear"]) {
        expect(result.code).toMatch(getNativeStep(action));
      }
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("reads getters, arrow functions in fields and static constants", async () => {
      const explored = await exploreInNode(
        `
          let seats: number[] = [];
          export const take = (id: 1 | 2 | 3) => {
            if (seats.length < 2 && !seats.includes(id)) seats.push(id);
          };
          export const leave = () => {
            seats.shift();
          };
          export const fits = () => seats.length <= 2;
        `,
        "spec.ts",
      );
      expect(explored.error).toBeUndefined();
      const result = await checkModel(
        `
          export class Room {
            static readonly SIZE = 2;
            #seats: number[] = [];
            get isFull() {
              return this.#seats.length >= Room.SIZE;
            }
            private isSeated = (id: number) => this.#seats.includes(id);
            take(id: 1 | 2 | 3) {
              if (!this.isFull && !this.isSeated(id)) this.#seats.push(id);
            }
            leave() {
              this.#seats.shift();
            }
            fits() {
              return this.#seats.length <= Room.SIZE;
            }
          }
        `,
        "spec.ts",
        "native",
      );
      expect(result.code).toContain("Room_take(id) == model' \\in ApplyTo(Native");
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("materializes the fields it lowers", async () => {
      expect((await checkModel(QUEUE, "spec.ts", "lowered")).status).toBe("success");
    });

    it("tells a materialized state whose fields changed places", async () => {
      const source = `
        export class Pair {
          #left = 0;
          right = 0;
          bump() {
            if (this.#left < 2) this.#left += 1;
          }
          isSmall() {
            return this.right <= 2;
          }
        }
      `;
      const result = await checkModel(source, "spec.ts", "lowered", [
        ", <<v1.v, v2.v>>)",
        ", <<v2.v, v1.v>>)",
      ]);
      expect(result.status).toBe("error");
      expect(result.message).toContain("the lowered state materializes to another state");
    });

    it.each(["console", "fetch"])(
      "keeps a class with arguments that only holds the string %s native",
      async (name) => {
        const result = await checkModel(
          `
          export class Pool {
            #used: number[] = [];
            #size: number;
            readonly kind = "${name}";
            constructor(size: 1 | 2) {
              this.#size = size;
            }
            take(id: 1 | 2) {
              if (this.#used.length < this.#size) this.#used.push(id);
            }
            clear() {
              this.#used = [];
            }
          }
        `,
          "spec.ts",
          "native",
        );
        expect(result.code).toContain("Pool_take(id) == model' \\in ApplyTo(Native");
        expect(result.status).toBe("success");
      },
    );

    describe("starts a class as Node does where its file names a global of the host", () => {
      const getPool = (constructorText: string, call: string, limit: string, end = "") => `
        export class Pool {
          #used: number[] = [];
          #size = 1;
          ${constructorText}
          take(id: 1 | 2) {
            ${call};
            if (this.#used.length < this.#size) this.#used.push(id);
            if (this.#used.length > ${limit}) throw new Error("full");
          }
          clear() {
            this.#used = [];
          }
        }
        ${end}
      `;
      const explorePools = async (sizes: number[]) => {
        const explored = await Promise.all(
          sizes.map((size) =>
            exploreInNode(
              `
                let used: number[] = [];
                export const take = (id: 1 | 2) => {
                  if (used.length < ${size}) used.push(id);
                };
                export const clear = () => {
                  used = [];
                };
              `,
              "spec.ts",
            ),
          ),
        );
        expect(explored.map((search) => search.error)).toEqual(sizes.map(() => undefined));
        return explored.reduce((total, search) => total + (search.distinctStates ?? 0), 0);
      };
      const ONE = "constructor(size: 2) { this.#size = size; }";
      const TWO = "constructor(size: 1 | 2) { this.#size = size; }";

      it.each([
        ["console.log", "no arguments", "", "console.log(id)", [1]],
        ["console.log", "one choice", ONE, "console.log(id)", [2]],
        ["console.log", "two choices", TWO, "console.log(id)", [1, 2]],
        ["structuredClone", "no arguments", "", "structuredClone(id)", [1]],
        ["structuredClone", "one choice", ONE, "structuredClone(id)", [2]],
        ["structuredClone", "two choices", TWO, "structuredClone(id)", [1, 2]],
        ["btoa", "no arguments", "", 'btoa("a")', [1]],
        ["btoa", "one choice", ONE, 'btoa("a")', [2]],
        ["btoa", "two choices", TWO, 'btoa("a")', [1, 2]],
        ["globalThis", "two choices", TWO, "globalThis.process", [1, 2]],
      ])("%s with %s", async (_name, _choices, constructorText, call, sizes) => {
        const right = await checkModel(getPool(constructorText, call, "this.#size"));
        expect([right.status, right.message]).toEqual(["success", undefined]);
        expect(right.distinct).toBe(await explorePools(sizes));
        const wrong = await checkModel(getPool(constructorText, call, "0"));
        expect(wrong.status).not.toBe("success");
        expect(wrong.message).toContain("full");
      });

      it("the module's this with two choices", async () => {
        const right = await checkModel(getPool(TWO, "id", "this.#size", "void this;"));
        expect([right.status, right.message]).toEqual(["success", undefined]);
        expect(right.distinct).toBe(await explorePools([1, 2]));
      });

      it("console.log with two choices on the fast path", async () => {
        const right = await checkModel(
          getPool(TWO, "console.log(id)", "this.#size"),
          "spec.ts",
          "native",
        );
        expect([right.status, right.message]).toEqual(["success", undefined]);
        expect(right.code).toContain("Pool_take(id) == model' \\in ApplyTo(Native");
      });
    });

    it("starts from each choice of the constructor's arguments", async () => {
      const explored = await Promise.all(
        [1, 2].map((size) =>
          exploreInNode(
            `
              const size: number = ${size};
              let used: number[] = size === 2 ? [0] : [];
              export const take = (id: 1 | 2) => {
                if (used.length < size) used.push(id);
              };
              export const clear = () => {
                used = [];
              };
            `,
            "spec.ts",
          ),
        ),
      );
      expect(explored.map((search) => search.error)).toEqual([undefined, undefined]);
      const result = await checkModel(
        `
          export class Pool {
            #used: number[] = [];
            #size: number;
            constructor(size: 1 | 2) {
              this.#size = size;
              if (size === 2) this.#used = [0];
            }
            take(id: 1 | 2) {
              if (this.#used.length < this.#size) this.#used.push(id);
            }
            clear() {
              this.#used = [];
            }
          }
        `,
        "spec.ts",
        "native",
      );
      expect(result.code).toContain("Pool_take(id) == model' \\in ApplyTo(Native");
      expect(result.status).toBe("success");
      expect(result.distinct).toBe(
        explored.reduce((total, search) => total + (search.distinctStates ?? 0), 0),
      );
    });

    it.each([
      ["deletes a field", "delete (this as { log?: string }).log;", "the class doesn't declare"],
      ["adds a field", "Object.assign(this, { extra: 1 });", "outside the module's bindings"],
      ["replaces a method", "Mixed.prototype.read = () => 5;", "outside the module's bindings"],
    ])("stops where a method %s, for JS.tla to check", async (_name, statement, message) => {
      const source = `
        export class Mixed {
          log? = "";
          count = 0;
          step() {
            this.count = (this.count + 1) % 2;
          }
          change() {
            ${statement}
          }
          read() {
            return this.count;
          }
        }
      `;
      const stopped = await checkModel(source);
      expect(stopped.message).toContain(message);
      expect((await checkModel(source, "spec.ts", "compared")).status).toBe("success");
    });
  });

  describe("changes objects through helpers, loops and locals natively, as Node does", () => {
    const expectNative = async (source: string, actions: string[]) => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      for (const action of actions) {
        expect(result.code).toMatch(getNativeStep(action));
      }
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    };

    const TASKS = `
      let tasks = new Map<number, { state: "todo" | "doing"; tries: number }>();
      let workers: { task: number | null }[] = [{ task: null }, { task: null }];
      const claim = (worker: { task: number | null }, id: number) => {
        if (worker.task !== null) return false;
        worker.task = id;
        return true;
      };
      const start = (task: { state: string; tries: number }) => {
        task.state = "doing";
        task.tries = Math.min(task.tries + 1, 2);
      };
      export const add = (id: 1 | 2) => {
        const task = tasks.get(id);
        if (task) task.tries = 0;
        else tasks.set(id, { state: "todo", tries: 0 });
      };
      export const run = (index: 0 | 1, id: 1 | 2) => {
        const task = tasks.get(id);
        if (task?.state !== "todo") return;
        if (claim(workers[index], id)) start(task);
      };
      export const reclaim = (index: 0 | 1) => {
        claim(workers[index], 1);
      };
      export const stop = () => {
        for (const task of tasks.values()) task.state = "todo";
        workers.forEach((worker) => {
          worker.task = null;
        });
      };
      export const drop = (id: 1 | 2) => {
        if (workers.every((worker) => worker.task !== id)) tasks.delete(id);
      };
      export const isKnown = () => workers.every((worker) => worker.task === null || worker.task < 3);
    `;

    it("claims a task of a Map through two helpers", async () => {
      await expectNative(TASKS, ["add", "run", "reclaim", "stop", "drop"]);
    });

    it("calls functions declared inside a function", async () => {
      await expectNative(
        `
          let queue: { id: number; isDone: boolean }[] = [];
          let depth = 0;
          const outer = (value: number) => value + 5;
          const countDown = function outer(value: number): number {
            return value <= 0 ? 0 : outer(value - 1);
          };
          export const add = (id: 1 | 2) => {
            const isMine = (item: { id: number }) => item.id === id;
            if (!queue.some(isMine)) queue.push({ id, isDone: false });
          };
          export const finish = (id: 1 | 2) => {
            bump();
            const mark = (item: { id: number; isDone: boolean }) => {
              if (item.id === id) item.isDone = !item.isDone;
            };
            for (const item of queue) mark(item);
            function bump() {
              depth = (depth + 1) % 3;
            }
          };
          export const measure = (id: 1 | 2) => {
            const walk = (value: number): number => (value === 0 ? id : walk(value - 1));
            depth = walk(queue.length);
          };
          export const reset = () => {
            depth = countDown(2) + outer(1) - 6;
          };
        `,
        ["add", "finish", "measure"],
      );
    });

    it("changes a draft before it stores it, and after", async () => {
      await expectNative(
        `
          let items = [{ id: 1, tags: ["a"] }, { id: 2, tags: [] as string[] }];
          let size = 0;
          export const edit = (id: 1 | 2) => {
            const draft = { id, tags: ["b"] };
            draft.tags.push("c");
            items[id - 1] = draft;
          };
          export const collect = () => {
            const groups: Record<string, number[]> = {};
            for (const item of items) (groups[item.tags[0] ?? "none"] ??= []).push(item.id);
            size = Object.keys(groups).length;
          };
          export const drain = () => {
            const queue = [3, 2, 1];
            let total = 0;
            while (queue.length > size) {
              const first = queue.shift()!;
              total += first;
            }
            size = total % 3;
          };
          export const swap = () => {
            [items[0], items[1]] = [items[1], items[0]];
          };
          export const isPair = () => items.length === 2;
        `,
        ["edit", "collect", "drain", "swap"],
      );
    });

    it("keeps an object that two names reach as one object", async () => {
      await expectNative(
        `
          let items = [{ id: 1, pos: { x: 0 } }, { id: 2, pos: { x: 1 } }];
          let seen = 0;
          const move = (from: { pos: { x: number } }, to: { pos: { x: number } }) => {
            from.pos.x = 0;
            to.pos.x += 1;
            if (to.pos.x > 2) to.pos.x = 0;
          };
          export const moveOne = (from: 0 | 1, to: 0 | 1) => {
            move(items[from], items[to]);
          };
          export const store = () => {
            const draft = { id: 3, pos: { x: 0 } };
            items[0] = draft;
            draft.pos.x = 2;
            seen = items[0].pos.x;
          };
          export const alias = () => {
            const draft = { list: [1] };
            const same = draft.list;
            draft.list.push(2);
            seen = same.length;
          };
          export const isSmall = () => items.every((item) => item.pos.x < 3);
        `,
        ["moveOne", "store", "alias"],
      );
    });

    it("reads text, rest patterns, defaults and labels", async () => {
      await expectNative(
        `
          let counts: Record<string, number> = { a: 1 };
          let text = "a";
          let last = 0;
          const pad = (value: string, size = 3, fill = "-") => value.padStart(size, fill);
          export const count = (key: "a" | "b") => {
            counts[key] ??= 0;
            counts[key] = (counts[key] + 1) % 3;
          };
          export const remove = (key: "a" | "b") => {
            delete counts[key];
          };
          export const omit = () => {
            const { a: gone, ...rest } = counts;
            counts = rest;
            last = gone ?? 0;
          };
          export const total = () => {
            last = 0;
            for (const key in counts) last += counts[key];
          };
          export const label = (size: 1 | 4) => {
            text = pad(text.trim().toUpperCase().slice(0, 1).toLowerCase(), size);
          };
          export const find = (goal: 1 | 2) => {
            outer: for (const row of [[0, 1], [2, 3]]) {
              for (const cell of row) {
                if (cell === goal) break outer;
                last = cell;
              }
            }
          };
          export const isShort = () => text.length < 5;
        `,
        ["count", "remove", "omit", "total", "label", "find"],
      );
    });

    it("tells a delete that writes where the property is missing", async () => {
      const source = `
        let counts: Record<string, number> = { a: 1 };
        export const remove = () => {
          delete counts.a;
        };
        export const add = () => {
          counts.b = 1;
        };
        export const isOne = () => Object.keys(counts).length < 3;
      `;
      await expectNative(source, ["remove", "add"]);
      const result = await checkModel(source, "spec.ts", "native", [
        "v |-> True, w |-> FALSE]",
        "v |-> True, w |-> TRUE]",
      ]);
      expect(result.message).toContain("differs from JS.tla's");
    });

    it("tells two arguments taken as separate where they are one object", async () => {
      const source = `
        let items = [{ x: 0 }, { x: 1 }];
        const move = (from: { x: number }, to: { x: number }) => {
          from.x = 0;
          to.x = Math.min(to.x + 1, 2);
        };
        export const moveOne = (from: 0 | 1, to: 0 | 1) => {
          move(items[from], items[to]);
        };
        export const isSmall = () => items.every((item) => item.x < 3);
      `;
      const result = await checkModel(source, "spec.ts", "native", [
        "LIsWithin(a, b) == ",
        "LIsWithin(a, b) == FALSE /\\ ",
      ]);
      expect(result.message).toContain("differs from JS.tla's");
    });
  });

  describe("lowers a model whose starting values come from its functions, as Node starts it", () => {
    it("starts from the board that a function makes and from what another variable holds", async () => {
      const source = `
        const makeBoard = (size: number) => {
          const rows: { cells: number[] }[] = [];
          for (let row = 0; row < size; row++) rows.push({ cells: Array.from({ length: size }, () => 0) });
          return rows;
        };
        let board = makeBoard(2);
        let left = board.length * board[0].cells.length;
        let sizes = board.map((row) => row.cells.length);
        export const mark = (row: 0 | 1, column: 0 | 1) => {
          if (board[row].cells[column] === 0) left -= 1;
          board[row].cells[column] = 1;
        };
        export const shrink = (row: 0 | 1) => {
          sizes[row] = board[row].cells[0];
        };
        export const isCounted = () =>
          left === board.reduce((sum, row) => sum + row.cells.filter((cell) => cell === 0).length, 0);
      `;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toContain("LowerModel(s)");
      expectCounts(result).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
    });

    it("stops at an object that two starting values hold, which the heap keeps as Node does", async () => {
      const source = `
        let items = [{ isOn: false }];
        const getFirst = () => items[0];
        let current = getFirst();
        export const flip = () => {
          current.isOn = !current.isOn;
        };
        export const isOff = () => !items[0].isOn;
      `;
      expect((await exploreInNode(source, "spec.ts")).status).toBe("invariant-violation");
      expect((await checkModel(source, "spec.ts", "raw")).status).toBe("invariant-violation");
      expect((await checkModel(source, "spec.ts", "native")).message).toContain(
        "an object that two places hold",
      );
    });
  });

  describe("runs Math.min and Math.max natively, as Node runs them", () => {
    const source = `
      let level = 0;
      let bids: number[] = [];
      let shown = "";
      const clamp = (value: number, low: number, high: number) =>
        Math.min(Math.max(value, low), high);
      export const move = (step: -3 | 2) => {
        level = clamp(level + step, -2, 4);
      };
      export const bid = (amount: 1 | 2) => {
        if (bids.length < 2) bids.push(amount + Math.max(0, ...bids));
      };
      export const show = () => {
        shown = [Math.min(...bids), Math.max(NaN, level), 1 / Math.min(0, -0), Math.max(0.5)].join();
      };
      export const isHighest = () => bids.length === 0 || bids.at(-1) === Math.max(...bids);
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(counts);
    });

    it("tells a minimum that gives the maximum", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        'IF m = "min"',
        'IF m # "min"',
      ]);
      expect(result.message).toContain("differs from JS.tla's");
    });
  });

  describe("runs an array's methods with an arrow function natively, as JS.tla runs them", () => {
    const source = `
      let cells = [false, false, false];
      let steps = 0;
      export const flip = (index: 0 | 1 | 2) => {
        if (steps >= 3) return;
        cells = cells.map((cell, at) => (at === index ? !cell : cell));
        steps += 1;
      };
      export const isBalanced = () =>
        Array.from({ length: 3 }, (_, at) => at).some((at) =>
          cells.slice(0, at).every((cell) => !cell),
        ) && cells.filter((cell) => cell).length <= steps;
    `;

    it("gives what JS.tla gives in every call, as TLC counts", async () => {
      const counts = ["deadlock", 12, 25];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a native filter that keeps what fails", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        "LAMBDA i : LTruthy(rs[i]))\n  IN LArray",
        "LAMBDA i : ~LTruthy(rs[i]))\n  IN LArray",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("runs a function of int Numbers on plain integers, as JS.tla does", () => {
    const source = `
      const pairs = [
        [0, -1], [-1, 0], [-7, 2], [7, -2], [1, 2], [1073741823, 1], [-1073741823, 1],
        [-32768, 2], [32767, 32767], [1073741817, 536870909],
      ];
      let out: number[][] = [];

      const add = (x: number, y: number) => x + y;
      const sub = (x: number, y: number) => x - y;
      const mul = (x: number, y: number) => x * y;
      const mod = (x: number, y: number) => x % y;
      const pow = (x: number, y: number) => x ** y;
      const quotient = (x: number, y: number) => Math.floor(x / y);
      const negate = (x: number) => -x;
      const isBelow = (x: number, y: number) => x < y && !(x === y);
      const pick = (x: number, y: number) => {
        if ((x <= y && y >= 0) || x !== 0) return x;
        return y;
      };

      export const run = () => {
        if (out.length > 0) return;
        out = pairs.map((pair) => [
          add(pair[0], pair[1]), sub(pair[0], pair[1]), mul(pair[0], pair[1]),
          mod(pair[0], pair[1]), pow(pair[0], pair[1]), quotient(pair[0], pair[1]), negate(pair[0]),
          isBelow(pair[0], pair[1]) ? 1 : 0, pick(pair[0], pair[1]),
        ]);
      };
    `;

    it("gives what JS.tla gives in every call, as TLC counts", async () => {
      const counts = ["deadlock", 2, 2];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it.each([
      ["a remainder of a negative dividend", ["\\/ a < 0 \\/ b <= 0", "\\/ b <= 0"]],
      ["a product that is -0", ["\\/\n     ((a = 0 \\/ b = 0) /\\ (a < 0 \\/ b < 0))", ""]],
      ["a sum past 2^30", ["ELSE PlainInt(a + b)", "ELSE a + b"]],
      ["a power past 2^30", ["-PlainPowerBound[b] <= a", "-PlainPowerBound[b] - 1 <= a"]],
      [
        "a quotient by a negative divisor",
        ["\\/ b <= 0 THEN PlainBail ELSE a \\div b", "\\/ b = 0 THEN PlainBail ELSE a \\div b"],
      ],
      [
        "a negation of 0",
        ["PlainNeg(a) == IF a = PlainBail \\/ a = 0", "PlainNeg(a) == IF a = PlainBail"],
      ],
    ] as const)("tells a plain form that lets through %s", async (_rule, mutation) => {
      const result = await checkModel(source, "spec.ts", "native", [...mutation]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("runs a function's loops on plain integers, as JS.tla does", () => {
    const source = `
      const LIMIT = 9;
      let out: (number | boolean)[] = [];

      const spin = (seed: number, rounds: number) => {
        let total = 0;
        for (let round = 0; round < rounds; round++) total = (total * 31 + seed + round) % 1009;
        return total;
      };
      const weigh = (rows: number, step: number) => {
        let total = 1;
        for (let row = 0; row < rows; row++) {
          if (row === 2) continue;
          for (let column = row; column < LIMIT; column += 2) {
            if (total > 200) break;
            const cost = row * column;
            if (cost % 3 === 0) total += cost;
            else if (cost > 10) {
              total -= step;
              total *= 2;
            } else total++;
          }
          total += row;
        }
        return total;
      };
      const isReached = (from: number, to: number) => {
        let at = from;
        let isLow = true;
        do {
          at += 3;
          if (at === to) return true;
          isLow = at < to;
        } while (isLow);
        return isLow;
      };
      const halve = (value: number) => {
        let steps = 0;
        let rest = value;
        while (rest > 1) {
          rest = Math.floor(rest / 2);
          steps += 1;
        }
        return steps - rest;
      };

      export const run = (seed: -1 | 0 | 2 | 40 | 1073741823) => {
        out = [
          spin(seed, 5), spin(3, seed % 50), spin(2, 1500), weigh(4, seed), weigh(LIMIT, 7),
          isReached(seed, 11), isReached(1, seed % 100), halve(seed),
        ];
      };
      export const isHeld = () => out.length === 0 || out[2] === spin(2, 1500);
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expect(counts).toEqual(["success", 6, 31]);
      const result = await checkModel(source, "spec.ts");
      expectCounts(result).toEqual(counts);
      expect(result.code?.match(/^RECURSIVE nvPlainLoop/gm)).toHaveLength(5);
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
    });

    it.each([
      ["steps a loop too far", ["PlainInt(a + b)", "PlainInt(a + b + 1)"]],
      ["leaves a loop a turn late", ["IF a < b THEN 1", "IF a <= b THEN 1"]],
    ] as const)("tells a plain form that %s", async (_rule, mutation) => {
      const result = await checkModel(source, "spec.ts", "native", [...mutation]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("keeps constants that no step changes out of the state, as Node runs them", () => {
    it.each([
      [
        "a table of functions",
        `const isShort = (text: string) => text.length < 3;
        const RULES = [(form: Form) => form.name.length > 0, (form: Form) => isShort(form.code)];
        interface Form { name: string; code: string }
        const form: Form = { name: "", code: "" };
        let errors = 0;
        export const setName = (name: "" | "Ann") => { form.name = name; };
        export const setCode = (code: "" | "ab" | "abcd") => { form.code = code; };
        export const submit = () => { errors = RULES.filter((rule) => !rule(form)).length; };
        export const holds = () => errors <= RULES.length;`,
      ],
      [
        "frozen data",
        `const PLANS = Object.freeze({
          free: Object.freeze({ seats: 1, tags: Object.freeze(["a"]) }),
          team: Object.freeze({ seats: 3, tags: Object.freeze(["a", "b"]) }),
        });
        let plan: "free" | "team" = "free";
        let members = 1;
        let text = "";
        export const invite = () => { if (members < PLANS[plan].seats) members += 1; };
        export const change = (to: "free" | "team") => {
          if (PLANS[to].seats >= members) plan = to;
          text = "";
          for (const tag of PLANS[plan].tags) text += tag;
        };
        export const holds = () => members <= PLANS[plan].seats;`,
      ],
      [
        "frozen data that a step can't change",
        `const PLANS = Object.freeze({ free: Object.freeze({ seats: 1 }), team: Object.freeze({ seats: 3 }) });
        const pick = (name: "free" | "team") => PLANS[name];
        let seats = 0;
        let caught = false;
        export const run = (name: "free" | "team") => {
          const plan = pick(name) as { seats: number };
          caught = false;
          try { plan.seats = 9; } catch { caught = true; }
          seats = plan.seats;
        };
        export const holds = () => seats < 9 && (seats === 0 || caught);`,
      ],
      [
        "an error class",
        `class OutOfStock extends Error {
          left: number;
          constructor(left: number) { super("only " + left); this.name = "OutOfStock"; this.left = left; }
        }
        let stock = 2;
        let message = "";
        export const take = (count: 1 | 2) => {
          message = "";
          try {
            if (stock < count) throw new OutOfStock(stock);
            stock -= count;
          } catch (error) {
            if (error instanceof OutOfStock) message = error.message + error.left;
          }
        };
        export const fill = () => { stock = 2; };
        export const holds = () => stock >= 0;`,
      ],
    ])("%s", async (_name, source) => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toContain("LowerModel(s) ==");
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it.each([
      [
        "changes a constant through another name",
        "const table = TABLE; table.size.width = 2;",
        "a change outside the module's bindings",
      ],
      [
        "stores what a constant holds",
        "const getSize = (size: unknown) => size; size = getSize(TABLE.size);",
        "an object that a constant or another module holds",
      ],
    ])("stops where a step %s", async (_name, step, message) => {
      const result = await checkModel(
        `const TABLE = { grow: (by: number) => by + 1, size: { width: 1 } };
        let size: unknown = { width: 0 };
        export const run = () => { ${step} };
        export const holds = () => size !== 9;`,
      );
      expect(result.message).toContain(message);
    });

    it.each([
      [
        "two objects whose methods change them",
        "const counter = { count: 0, up() { this.count = (this.count + 1) % 3; } };\nconst other = { count: 0, up() { this.count = (this.count + 1) % 2; } };",
        "counter.up(); other.up();",
      ],
      [
        "a list of functions that grows",
        "const steps = [() => 1];",
        "if (steps.length < 3) steps.push(() => 2);",
      ],
    ])("leaves %s to the full engine", async (_name, table, step) => {
      const result = await checkModel(
        `${table}\nlet turn = 0;\nexport const run = () => { ${step} turn = (turn + 1) % 2; };\nexport const holds = () => turn < 2;`,
      );
      expect(result.code).not.toContain("LowerModel(s) ==");
      expect(result.status).toBe("success");
    });
  });

  describe("a time that the clock gives, which only the full engine can keep", () => {
    const getClockModel = (step: string) => `
      let turn = 0;
      let last = 0;
      const next = () => { turn = (turn + 1) % 3; };
      export const run = () => { ${step} };
      export const holds = () => turn < 3;`;

    it.each([
      ["a declaration", "const now = Date.now(); next(); if (now < 0) last = 1;", 6],
      ["a new Date", "const now = new Date(); next(); if (now.getTime() < 0) last = 1;", 6],
      ["performance.now", "next(); if (performance.now() < 0) last = 1;", 4],
      ["a call's argument", "const keep = (_time: number) => next(); keep(Date.now());", 3],
      ["a loop's list", "for (const time of [Date.now()]) next();", 3],
      ["a try block", "try { Date.now(); } finally { next(); }", 3],
      ["a returned value", "next(); return void Date.now();", 3],
    ])(
      "starts on the full engine where each step reads it in %s",
      async (_name, step, distinct) => {
        const result = await checkModel(getClockModel(step));
        expect(result.code).not.toContain("LowerModel(s) ==");
        expect(result.status).toBe("success");
        expect(result.distinct).toBe(distinct);
      },
    );

    it("starts on the full engine where a class's method reads it in each step", async () => {
      const result = await checkModel(`
        export class Turns {
          turn = 0;
          next() { Date.now(); this.turn = (this.turn + 1) % 3; }
          isBounded() { return this.turn < 3; }
        }`);
      expect(result.code).not.toContain("LowerModel(s) ==");
      expect(result.status).toBe("success");
      expect(result.distinct).toBe(3);
    });

    it.each([
      ["a branch", "next(); if (turn > 5) last = Date.now();"],
      ["the right side of &&", "next(); turn > 5 && Date.now();"],
      ["one side of a conditional", "next(); turn > 5 ? Date.now() : 0;"],
      ["a statement after a return", "next(); if (turn < 5) return; last = Date.now();"],
      [
        "a function that no step calls",
        "const read = () => Date.now(); next(); if (turn > 5) read();",
      ],
      ["a loop that never runs", "next(); while (turn > 5) last = Date.now();"],
    ])("stays on the fast engine where a step reads it only in %s", async (_name, step) => {
      const result = await checkModel(getClockModel(step));
      expect(result.code).toContain("LowerModel(s) ==");
      expect(result.status).toBe("success");
      expect(result.distinct).toBe(3);
    });

    it("stays on the fast engine where a date is made from numbers", async () => {
      const result = await checkModel(
        getClockModel("next(); last = new Date(2020, 1, 1).getMonth();"),
      );
      expect(result.code).toContain("LowerModel(s) ==");
      expect(result.status).toBe("success");
    });
  });

  describe("keeps the constants that a state holds apart from equal copies, as the full engine does", () => {
    const THEMES = `
      interface Theme { name: string; colors: { bg: string; fg: string }; sizes: number[] }
      const THEMES: Record<"light" | "dark", Theme> = {
        light: { name: "light", colors: { bg: "white", fg: "black" }, sizes: [1, 2] },
        dark: { name: "dark", colors: { bg: "black", fg: "white" }, sizes: [2, 3] },
      };
      const NONE: number[] = [];
      let state = { theme: THEMES.light, picks: NONE, last: null as Theme | null };
      export const choose = (name: "light" | "dark") => { state = { ...state, theme: THEMES[name], last: state.theme }; };
      export const pick = (size: 1 | 2 | 3) => {
        if (!state.theme.sizes.includes(size) || state.picks.length >= 2) return;
        state = { ...state, picks: [...state.picks, size] };
      };
      export const clear = () => { state = { ...state, picks: NONE, last: null }; };
      export const copy = () => { state = { ...state, theme: { ...state.theme } }; };
      export const settle = () => { if (state.theme === state.last) state = { ...state, last: null }; };
      export const holds = () => state.theme.colors.bg !== state.theme.colors.fg && state.picks.length <= 2;
    `;

    it.each([
      ["a table's values", THEMES],
      [
        "a reducer's initial state",
        `interface Todo { id: number; isDone: boolean }
        interface State { todos: Todo[]; next: number }
        type Action = { type: "add" } | { type: "toggle"; id: number } | { type: "clear" };
        const initial: State = { todos: [], next: 1 };
        const reduce = (state: State = initial, action: Action): State => {
          switch (action.type) {
            case "add":
              return state.next > 3 ? state : { todos: [...state.todos, { id: state.next, isDone: false }], next: state.next + 1 };
            case "toggle":
              return { ...state, todos: state.todos.map((todo) => (todo.id === action.id ? { ...todo, isDone: !todo.isDone } : todo)) };
            case "clear":
              return initial;
          }
        };
        let state = reduce(undefined, { type: "clear" });
        export const add = () => { state = reduce(state, { type: "add" }); };
        export const toggle = (id: 1 | 2 | 3) => { state = reduce(state, { type: "toggle", id }); };
        export const clear = () => { state = reduce(state, { type: "clear" }); };
        export const holds = () => state.todos.every((todo, index) => todo.id === index + 1);`,
      ],
      [
        "a list's elements",
        `interface Card { id: number; name: string }
        const DECK: Card[] = [{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }];
        let hand: Card[] = [];
        let drawn = 0;
        export const draw = () => { const card = DECK[drawn]; if (card === undefined) return; hand = [...hand, card]; drawn += 1; };
        export const drop = (id: 1 | 2 | 3) => { hand = hand.filter((card) => card.id !== id); };
        export const rename = (id: 1 | 2 | 3) => { hand = hand.map((card) => (card.id === id ? { ...card, name: "z" } : card)); };
        export const sort = () => { hand = hand.toSorted((left, right) => right.id - left.id); };
        export const deal = () => { hand = DECK; drawn = DECK.length; };
        export const holds = () => hand.every((card) => DECK.some((other) => other.id === card.id));`,
      ],
      [
        "frozen data",
        `const LEVELS = Object.freeze([Object.freeze({ id: 1, cost: 2 }), Object.freeze({ id: 2, cost: 3 })]);
        let level = LEVELS[0];
        let money = 0;
        export const earn = () => { if (money < 5) money += 1; };
        export const upgrade = () => {
          const next = LEVELS.find((candidate) => candidate.id === level.id + 1);
          if (next === undefined || next.cost > money) return;
          money -= next.cost;
          level = next;
        };
        export const reset = () => { level = LEVELS[0]; };
        export const holds = () => LEVELS.indexOf(level) === level.id - 1;`,
      ],
      [
        "functions",
        `const HANDLERS = { grow: (value: number) => value + 1, shrink: (value: number) => value - 1 };
        let handle = HANDLERS.grow;
        let total = 0;
        export const use = (name: "grow" | "shrink") => { handle = HANDLERS[name]; };
        export const run = () => { const next = handle(total); if (next >= 0 && next <= 4) total = next; };
        export const holds = () => total <= 4;`,
      ],
    ])("%s", async (_name, source) => {
      const full = await checkModel(source, "spec.ts", "compared");
      expect(full.status).toBe("success");
      const native = await checkModel(source, "spec.ts", "native");
      expect(native.code).toContain("LowerModel(s) ==");
      expectCounts(native).toEqual(getCounts(full));
      expectCounts(await checkModel(source, "spec.ts", "lowered")).toEqual(getCounts(full));
    });

    it.each([
      [
        "a reference that opens another constant",
        "HeldValues[v.id] ELSE LBail",
        "HeldValues[CHOOSE n \\in DOMAIN HeldValues : \\A m \\in DOMAIN HeldValues : n <= m] ELSE LBail",
        "the native call differs from JS.tla's",
      ],
      [
        "two references to one constant that differ",
        "THEN Bool(a.id = b.id)",
        "THEN False",
        "the native call differs from JS.tla's",
      ],
      [
        "a first state that holds a copy",
        "IF id \\in DOMAIN HeldIds THEN HeldIds[id] ELSE ",
        "",
        "an object that a constant or another module holds",
      ],
    ])("tells %s", async (_name, from, into, message) => {
      const result = await checkModel(THEMES, "spec.ts", "native", [from, into]);
      expect(result.message).toContain(message);
    });

    it.each([
      ["the state's name", "state.count += 1;"],
      ["a function's parameter", "bump(state);"],
      [
        "a found element",
        "const [found] = [state].filter((one) => one.count < 9); found.count += 1;",
      ],
    ])("copies a constant that a step changes through %s", async (_name, step) => {
      const result = await checkModel(`const INITIAL = { count: 0 };
        let state = { count: 1 };
        const bump = (target: { count: number }) => { target.count += 1; };
        const getInitial = () => INITIAL;
        export const run = () => { if (state.count < 3) { ${step} } };
        export const reset = () => { state = { ...getInitial() }; };
        export const holds = () => state.count <= 3 && INITIAL.count === 0;`);
      expect(result.code).not.toContain("HeldValues ==");
      expectCounts(result).toEqual(["success", 4, 8]);
    });
  });

  describe("reads the name that the innermost scope declares, before its declaration too", () => {
    it("calls a function declared after its return, with Node's states", async () => {
      const source = `
        let out = 0;
        function grow(size: number) { return size + 1; }
        const enlarge = (size: number) => {
          return grow(size);
          function grow(inner: number) { return inner * 10; }
        };
        export const run = (by: 1 | 2) => { out = enlarge(by); };
        export const isGrown = () => out === 0 || out >= 10;
      `;
      const explored = await exploreInNode(source, "spec.ts");
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expect(counts).toEqual(["success", 3, 7]);
      expectCounts(await checkModel(source, "spec.ts")).toEqual(counts);
    });

    it.each([
      ["a state variable", "const before = count; const count = by; out = before + count;"],
      ["a constant", "const total = by + LIMIT; const LIMIT = 3; out = total + LIMIT;", "LIMIT"],
      ["the list of a loop", "for (const count of [count, by]) out += count;"],
      [
        "another case of a switch",
        "switch (by) { case 1: let count = 4; out = count; break; case 2: out = count + 100; }",
      ],
    ])("throws where the name of %s is read too early", async (_place, body, name = "count") => {
      const result = await checkModel(
        `const LIMIT = 9;
        let count = 0;
        let out = 0;
        export const run = (by: 1 | 2) => { ${body} };
        export const isLow = () => out + count < LIMIT * 100;`,
        "spec.ts",
      );
      expect(result.message).toContain(`Cannot access '${name}' before initialization`);
    });
  });

  describe("runs a function's bit operators and array reads on plain integers, as JS.tla does", () => {
    const source = `
      const SIZES = Object.freeze([4, 9, 2]);
      let items = [3, -1, 8];
      let out: (number | boolean)[] = [];

      const mix = (seed: number) => {
        let code = 5381;
        for (let round = 0; round < 6; round++) {
          code = ((code << 2) ^ (seed + round)) & 0xffff;
          code |= seed >>> 3;
          if ((code & 1) === 0) code = ~code >> 2;
        }
        return code | 0;
      };
      const total = (list: readonly number[], factor: number) => {
        let sum = list.length;
        for (const item of list) {
          if (item === factor) continue;
          sum += item * factor;
        }
        return sum;
      };
      const find = (list: readonly number[], value: number) => {
        let low = 0;
        let high = list.length;
        while (low < high) {
          const middle = (low + high) >> 1;
          if (list[middle] < value) low = middle + 1;
          else high = middle;
        }
        return low;
      };
      const pick = (seed: number) => {
        const near = [seed, 6, seed + 1];
        let best = near[0];
        for (let at = 1; at < near.length; at++) best = near[at] > best ? near[at] : best;
        return best + SIZES[seed & 1] + near[seed % 5];
      };

      export const run = (seed: 0 | 1 | 4 | 29 | 1073741823) => {
        out = [mix(seed), total(items, seed), total(SIZES, 2), find([1, 4, 4, 30], seed), pick(seed)];
      };
      export const swap = () => { items = items.length === 3 ? [2.5, 7] : [3, -1, 8]; };
      export const isHeld = () => out.length === 0 || out[2] === 29;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      const result = await checkModel(source, "spec.ts");
      expectCounts(result).toEqual(counts);
      expect(result.code?.match(/^RECURSIVE nvPlainLoop/gm)).toHaveLength(4);
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
    });

    it.each([
      ["a signed shift that fills with zeros", ["NumSignedRightShift(", "NumUnsignedRightShift("]],
      ["an exclusive or that keeps shared bits", ["NumBitwiseXOR(", "NumBitwiseOR("]],
      [
        "an array read one place too early",
        ["THEN PlainOfNumber(v.value)", "THEN PlainOfNumber(list[1].value)"],
      ],
    ] as const)("tells %s", async (_rule, mutation) => {
      const result = await checkModel(source, "spec.ts", "native", [...mutation]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("passes the fields of an object literal to a function that only reads them", () => {
    const source = `
      type Slot = 0 | 1 | 2;
      let cells = [false, false, false];
      let turn = 0;
      let mark = "a";

      const isDone = (s: { cells: boolean[]; turn: number; limit: number; mark: string }) =>
        s.turn >= s.limit && s.mark === "b" && s.cells[0] === true;

      export const flip = (index: Slot) => {
        // A key written twice holds its last value.
        if (isDone({ cells, turn: 9, limit: 2, mark, turn })) return;
        cells = cells.map((cell, at) => (at === index ? !cell : cell));
        turn = (turn + 1) % 3;
        mark = mark === "a" ? "b" : "a";
      };

      export const isBounded = () =>
        isDone({ mark: "b", limit: 2, turn: turn + 2, cells: [true] }) === (true as boolean) &&
        !isDone({ cells: cells.map((cell) => !cell), turn: 0, "mark": mark, limit: 1 });
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });
  });

  describe("reads the innermost variable that has the name of a parameter", () => {
    const source = `
      let total = 0;
      let label = "";

      const sum = (item: { price: number }) => {
        const prices = [{ price: 7 }, { price: 5 }].map((item) => item.price);
        return prices[0] + prices[1] + item.price;
      };
      const name = (item: { tag: string }) => {
        if (item.tag === "a") {
          const item = { tag: "b" };
          return item.tag;
        }
        return item.tag;
      };

      export const add = (price: 1 | 2) => {
        total = sum({ price });
      };

      export const rename = (tag: "a" | "c") => {
        label = name({ tag });
      };

      export const isRight = () =>
        [0, 13, 14].includes(total) && (label === "" || label === "b" || label === "c");
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expect(counts[0]).toBe("success");
      expectCounts(await checkModel(source, "spec.ts")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("finds the invariant that the parameter's field would satisfy", async () => {
      const wrong = source.replace("[0, 13, 14].includes(total)", "total < 7");
      expect((await exploreInNode(wrong, "spec.ts")).status).toBe("invariant-violation");
      expect((await checkModel(wrong, "spec.ts")).status).toBe("invariant-violation");
    });
  });

  describe("evaluates every field of an object literal passed to a twin", () => {
    const source = `
      let box: { n: number } | null = { n: 1 };
      let turn = 0;

      const isLate = (s: { turn: number; extra: number }) => s.turn >= 2;

      export const tick = () => {
        if (isLate({ turn, extra: box!.n })) return;
        turn += 1;
      };

      export const drop = () => {
        box = null;
      };
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expect(counts[0]).toBe("error");
      const run = await checkModel(source, "spec.ts");
      const compared = await checkModel(source, "spec.ts", "compared");
      expectCounts(run).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(compared).toEqual(counts);
      expect(run.message).toBe(compared.message);
    });
  });

  describe("runs a call of a literal or a parameter that a twin can't take as JS.tla does", () => {
    const source = `
      let turn = 0;
      const key = "turn";

      const isLate = (s: { turn: number }) => s.turn >= 2;
      const passOn = (s: { turn: number }) => isLate(s);
      const self = (s: { turn: number }) => (s.turn >= 0 ? s : s);

      export const tick = () => {
        if (turn >= 3) return;
        turn += 1;
      };

      export const isTyped = () =>
        isLate({ get turn() { return turn; } }) === turn >= 2 &&
        isLate({ turn, size() { return 1; } }) === turn >= 2 &&
        isLate({ [key]: turn }) === turn >= 2;

      export const isPassed = () => passOn({ turn }) === turn >= 2 && self({ turn }).turn === turn;
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });
  });

  describe("runs a call that changes or gives back a field's object as JS.tla does", () => {
    const source = `
      let cells = [false, false];
      let sizes = [0];

      const grow = (s: { cells: boolean[] }) => {
        s.cells.push(true);
        return s.cells.length;
      };

      const set = (s: { cells: boolean[] }) => {
        s.cells[0] = !s.cells[0];
        return s.cells[0];
      };

      export const tick = () => {
        if (cells.length >= 4) return;
        sizes = [...sizes, grow({ cells })];
      };

      const pick = (s: { cells: boolean[] }) => s.cells;

      export const extend = () => {
        if (cells.length >= 4) return;
        const picked = pick({ cells });
        picked.push(false);
      };

      export const toggle = () => {
        if (sizes.length >= 3) return;
        sizes = [...sizes, set({ cells }) ? 1 : 0];
      };
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expectCounts(await checkModel(source, "spec.ts")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });
  });

  describe("runs a Map's keys and values, and a function passed by name, natively, as JS.tla does", () => {
    const source = `
      type Slot = 1 | 2 | 3;
      const slots = new Set<Slot>([1, 2, 3]);
      let held = new Map<Slot, number>([[1, 0], [2, 0]]);

      const isFull = (count: number) => count >= 1;
      const isLaterFull = (count: number, index: number) => index > 0 && count >= 1;

      export const fill = (slot: Slot) => {
        const count = held.get(slot);
        if (count === undefined) {
          held.set(slot, 0);
          return;
        }
        if (count >= 1) return;
        held.set(slot, count + 1);
      };

      export const drop = (slot: Slot) => {
        if (slot === 1 || !held.has(slot)) return;
        held.delete(slot);
      };

      export const isTyped = () =>
        new Set(held.keys()).isSubsetOf(slots) &&
        held.values().every((count) => count >= 0 && count <= 1) &&
        held.keys().find(() => true) === 1;

      export const isOrdered = () =>
        held.values().some(isLaterFull) === (held.get(2) === 1 || held.get(3) === 1) &&
        held.values().some(isFull) === [1, 2, 3].some((slot) => held.get(slot as Slot) === 1);
    `;

    it("gives what JS.tla gives in every call, with Node's states", async () => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const counts = [explored.status, explored.distinctStates, explored.generatedStates];
      expect(counts).toEqual(["success", 26, 86]);
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a native values() of a Map that gives its keys", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        '[] v.type = "lmap" -> [type |-> "larray", elems |-> v.vals]',
        '[] v.type = "lmap" -> [type |-> "larray", elems |-> v.keys]',
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("tells a native keys() of a Map that gives its values", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        '[] v.type = "lmap" -> [type |-> "larray", elems |-> v.keys]',
        '[] v.type = "lmap" -> [type |-> "larray", elems |-> v.vals]',
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("tells a callback that a native call passes the wrong index", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        "F(elems[i], IntV(i - 1))",
        "F(elems[i], IntV(i))",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("passes a parameter every value of its type", () => {
    const key = (value: unknown) =>
      JSON.stringify(value, (_value, inner) =>
        inner instanceof Set
          ? ["set", ...[...inner].sort()]
          : inner instanceof Map
            ? ["map", ...[...inner].sort()]
            : inner,
      );
    const getSource = (type: string, values: unknown[]) => `
      const key = ${key.toString()};
      const listed = new Set<string>(${JSON.stringify(values.map(key))});
      let last = "";
      export const see = (value: ${type}) => {
        last = key(value);
      };
      export const isListed = () => last === "" || listed.has(last);
    `;
    const TYPES: [string, unknown[]][] = [
      ["boolean", [false, true]],
      ['"a" | "b" | null', ["a", "b", null]],
      ["number", [-3, -2, -1, 0, 1, 2, 3]],
      ["string", ["", "a", "b"]],
      [
        "[0 | 1, boolean]",
        [
          [0, false],
          [0, true],
          [1, false],
          [1, true],
        ],
      ],
      [
        "{ a: 0 | 1; b: true }",
        [
          { a: 0, b: true },
          { a: 1, b: true },
        ],
      ],
      ["true[]", [[], [true], [true, true], [true, true, true]]],
      ["Set<0 | 1>", [new Set(), new Set([0]), new Set([1]), new Set([0, 1])]],
      ['Map<"a", 0 | 1>', [new Map(), new Map([["a", 0]]), new Map([["a", 1]])]],
    ];

    it.each(TYPES)("passes each value of %s", async (type, values) => {
      const result = await checkModel(getSource(type, values));
      expect(result.status).not.toBe("invariant-violation");
      expect(result.distinct).toBe(values.length + 1);
    });

    it.each(TYPES)(
      "rejects a list of the values of %s that leaves one out",
      async (type, values) => {
        expect((await checkModel(getSource(type, values.slice(1)))).status).toBe(
          "invariant-violation",
        );
      },
    );

    it("checks the other functions where a parameter's type has values it can't list", async () => {
      const result = await checkModel(`
        let count = 0;
        export const run = (step: (value: unknown) => value is number) => { step(count); count++; };
        export const increment = () => { if (count < 2) count++; };
        export const isBounded = () => count <= 2;
      `);
      expect(result.status).not.toBe("stopped");
      expect(result.status).not.toBe("invariant-violation");
    });
  });

  describe("spreads an array or a Set into an array literal natively, as JS.tla does", () => {
    const source = `
      type Key = "a" | "b" | "c";
      let seen = new Set<Key>();
      let order: Key[] = [];
      export const add = (key: Key) => {
        if (order.length >= 2 || seen.has(key)) return;
        seen.add(key);
        order = [...order, key];
      };
      export const isOrdered = () =>
        [...seen].every((key) => order.includes(key)) &&
        [...seen].filter((key) => key !== "a").length <= 2 &&
        [0, ...order, 1].length === order.length + 2 &&
        [...order, ...order].slice(order.length).every((key) => seen.has(key));
    `;

    it("gives what JS.tla gives in every call, as TLC counts", async () => {
      const counts = ["deadlock", 10, 10];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a spread that drops the last element", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        'THEN v.elems ELSE IF v.type = "lmap"',
        'THEN SubSeq(v.elems, 1, Len(v.elems) - 1) ELSE IF v.type = "lmap"',
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("runs a Set's methods of another Set, new Set and iterators natively, as JS.tla does", () => {
    const source = `
      type Key = "a" | "b";
      const keys = new Set<Key>(["a", "b"]);
      let seen = new Set<Key>();
      let queue: [Key, number][] = [];
      let counts: Record<Key, number> = { a: 0, b: 0 };

      const total = (rest: Set<Key>): number => {
        const first = rest.values().find(() => true);
        return first === undefined ? 0 : counts[first] + total(rest.difference(new Set([first])));
      };

      export const take = (key: Key) => {
        if (!keys.difference(seen).has(key)) return;
        const next = seen.union(new Set([key]));
        seen = next;
        queue.push([key, counts[key]]);
      };

      export const serve = () => {
        if (queue.length === 0 || counts[queue[0][0]] >= 1) return;
        const head = queue[0];
        queue.shift();
        counts[head[0]] += 1;
        seen = seen.difference(new Set([head[0]]));
      };

      export const isBounded = () =>
        total(keys) <= 2 &&
        Object.values(counts).every((count) => count <= 1) &&
        new Set(keys.values().filter((key) => seen.has(key))).size === seen.intersection(keys).size &&
        seen.isSubsetOf(keys) &&
        keys.isSupersetOf(seen) &&
        (seen.size === 0 || !seen.isDisjointFrom(keys)) &&
        seen.symmetricDifference(keys).size + seen.size === 2;

      export const isShort = () => queue.length <= 2;
    `;

    it("gives what JS.tla gives in every call and every guard, as TLC counts", async () => {
      const counts = ["deadlock", 18, 22];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a union that puts the other Set's elements first", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        'm = "union" -> LSet(a \\o SelectSeq(b, LAMBDA e : ~LHas(a, e)))',
        'm = "union" -> LSet(SelectSeq(b, LAMBDA e : ~LHas(a, e)) \\o a)',
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("tells a subset test that leaves out a Set of the same size", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        '[] m = "isSubsetOf" -> Bool(Len(a) <= Len(b)',
        '[] m = "isSubsetOf" -> Bool(Len(a) < Len(b)',
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("runs new Map and Object.fromEntries natively, as Node runs the same module", () => {
    const TASKS = `
      let tasks = new Map<string, { votes: number }>();
      export const add = (id: "a" | "b") => {
        tasks = new Map([...tasks, [id, { votes: 0 }] as const].sort((left, right) => (left[0] < right[0] ? -1 : 1)));
      };
      export const vote = (id: "a" | "b") => {
        tasks = new Map(
          [...tasks].map(([key, task]) => [
            key,
            key === id && task.votes < 2 ? { ...task, votes: task.votes + 1 } : task,
          ]),
        );
      };
      export const remove = (id: "a" | "b") => {
        tasks = new Map([...tasks.entries()].filter(([key]) => key !== id));
      };
      export const isBounded = () => tasks.size <= 2;
    `;
    const PRICES = `
      let prices: Record<string, { cents: number }> = { pen: { cents: 1 }, ink: { cents: 2 } };
      export const raise = (name: "pen" | "ink") => {
        prices = Object.fromEntries(
          Object.entries(prices).map(([key, price]) => [
            key === "pen" ? "pen" : key,
            key === name && price.cents < 4 ? { ...price, cents: price.cents + 1 } : price,
          ]),
        );
      };
      export const drop = (name: "pen" | "ink") => {
        prices = Object.fromEntries(Object.entries(prices).filter(([key]) => key !== name));
      };
      export const isBounded = () => Object.keys(prices).length <= 2;
    `;
    const KEYS = `
      let text = "";
      export const write = (key: 0 | 1 | 2) => {
        const names = new Map<number, string>([[-0, "zero"], [1, "one"], [key, "last"]]);
        text = [...names].map(([code, name]) => \`\${1 / code} \${name}\`).join();
      };
      export const isWritten = () => text === "" || text.startsWith("Infinity");
    `;

    it.each([
      ["a Map rebuilt from its entries", TASKS, ["add", "vote", "remove"]],
      ["a record rebuilt from its entries", PRICES, ["raise", "drop"]],
      ["equal keys and -0", KEYS, ["write"]],
    ])("finds the states of %s", async (_title, source, actions) => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      for (const action of actions) {
        expect(result.code).toMatch(getNativeStep(action));
      }
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("tells a Map that puts an equal key's entry last", async () => {
      const result = await checkModel(KEYS, "spec.ts", "native", [
        'ELSE LMapPut(LMethod(c, "setOwned", Head(list).elems).c, Tail(list))',
        'ELSE LMapPut(LMethod(LMethod(c, "delete", <<Head(list).elems[1]>>).c, "setOwned", Head(list).elems).c, Tail(list))',
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("stops where a copied Map shares its objects", async () => {
      const source = `
        let live = new Map([["a", { votes: 0 }]]);
        let saved = new Map<string, { votes: number }>();
        export const save = () => {
          saved = new Map(live);
        };
        export const vote = () => {
          const task = live.get("a");
          if (task !== undefined && task.votes < 2) task.votes += 1;
        };
        export const isShared = () => saved.size === 0 || saved.get("a") === live.get("a");
      `;
      expect((await checkModel(source)).message).toContain(
        "tla-ts can't keep an object that two places hold in a model's lowered state yet",
      );
      const copied = await checkModel(source, "spec.ts", "canonical", [
        "isOwned \\/ ~IsLComposite(list[i].elems[2])",
        "TRUE",
      ]);
      expect(copied.status).toBe("invariant-violation");
    });
  });

  describe("runs loops that change the values they visit natively, as Node runs the same module", () => {
    const SESSIONS = `
      let sessions = new Map<string, { ttl: number }>();
      let ended: number[] = [];
      export const login = (user: "a" | "b") => {
        sessions.set(user, { ttl: 2 });
      };
      export const tick = () => {
        for (const [user, session] of sessions) {
          session.ttl -= 1;
          if (session.ttl > 0) continue;
          ended = [...ended, session.ttl].slice(-1);
          sessions.delete(user);
        }
      };
      export const evict = () => {
        const [oldest] = sessions.keys();
        if (oldest !== undefined) sessions.delete(oldest);
      };
      export const isLive = () => [...sessions.values()].every((session) => session.ttl > 0);
    `;
    const STOCK = `
      const initial = { sold: 0, isOpen: true };
      let shop = { ...initial };
      let stock: Record<string, { left: number }> = { pen: { left: 2 }, ink: { left: 1 } };
      export const sell = () => {
        if (!shop.isOpen) return;
        for (const [name, item] of Object.entries(stock)) {
          if (name === "pen" && shop.sold === 1) continue;
          item.left -= 1;
          shop.sold = (shop.sold + 1) % 3;
          if (item.left === 0) delete stock[name];
        }
      };
      export const refill = () => {
        Object.values(stock).forEach((item) => {
          if (item.left < 2) item.left += 1;
        });
      };
      export const close = () => {
        shop = { ...initial, isOpen: false };
      };
      export const isStocked = () => Object.values(stock).every((item) => item.left > 0);
    `;
    const QUEUE = `
      let queue = new Map<string, { size: number }>([["a", { size: 1 }], ["b", { size: 2 }], ["c", { size: 3 }]]);
      let total = 0;
      export const flush = (skipped: "a" | "b" | "c") => {
        total = 0;
        for (const [, job] of queue) {
          total += job.size;
          queue.delete(skipped);
        }
      };
      export const isCounted = () => total <= 6;
    `;

    it.each([
      ["a Map that a loop deletes from", SESSIONS, ["tick", "evict"]],
      ["a record that a loop writes and deletes", STOCK, ["sell", "refill", "close"]],
      ["a Map that a loop deletes another key of", QUEUE, []],
    ])("finds the states of %s", async (_title, source, actions) => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      for (const action of actions) {
        expect(result.code).toMatch(getNativeStep(action));
      }
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("tells a visit that puts a value at another key", async () => {
      const result = await checkModel(STOCK, "spec.ts", "native", [
        "<<v.vals[v.keys[i]], Str(v.keys[i]), Str(v.keys[i])>>",
        "<<v.vals[v.keys[i]], Str(v.keys[i]), Str(v.keys[1])>>",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("tells a pattern that takes a Map's last key", async () => {
      const result = await checkModel(SESSIONS, "spec.ts", "native", [
        '\\in {"larray", "lset"} THEN IF i <= Len(v.elems) THEN v.elems[i]',
        '\\in {"larray", "lset"} THEN IF i <= Len(v.elems) THEN v.elems[Len(v.elems)]',
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("moves the old state's parts into a reducer's result natively, as Node runs the same module", () => {
    const CART = `
      interface Item { id: number; count: number }
      interface Cart { items: Item[]; coupon: string; step: "cart" | "paid" }
      type Action = { type: "add"; id: number } | { type: "remove"; id: number } | { type: "coupon"; code: string } | { type: "pay" };
      let cart: Cart = { items: [], coupon: "", step: "cart" };
      const reduce = (current: Cart, action: Action): Cart => {
        switch (action.type) {
          case "add": {
            const found = current.items.find((item) => item.id === action.id);
            if (found === undefined) return { ...current, items: [...current.items, { id: action.id, count: 1 }] };
            if (found.count >= 2) return current;
            return {
              ...current,
              items: current.items.map((item) => {
                if (item.id !== action.id) return item;
                return { ...item, count: item.count + 1 };
              }),
            };
          }
          case "remove":
            return { ...current, items: current.items.filter((item) => item.id !== action.id) };
          case "coupon":
            return { ...current, coupon: action.code };
          default: {
            const next: Cart = { ...current, step: "paid" };
            return current.items.length === 0 ? current : next;
          }
        }
      };
      export const add = (id: 1 | 2) => {
        cart = reduce(cart, { type: "add", id });
      };
      export const remove = (id: 1 | 2) => {
        cart = reduce(cart, { type: "remove", id });
      };
      export const coupon = (code: "A" | "") => {
        cart = reduce(cart, { type: "coupon", code });
      };
      export const pay = () => {
        cart = reduce(cart, { type: "pay" });
      };
      export const isBounded = () => cart.items.every((item) => item.count <= 2);
    `;
    const BOARD = `
      interface Card { votes: number }
      interface Board { cards: Card[]; names: Record<string, Card>; turn: number }
      let board: Board = { cards: [{ votes: 0 }], names: {}, turn: 0 };
      const reduceCards = (cards: Card[], card: Card) => (cards.length < 2 ? [...cards, card] : cards);
      const reduceNames = (names: Record<string, Card>, name: string) => ({
        ...names,
        [name]: { votes: ((names[name]?.votes ?? 0) + 1) % 2 },
      });
      const reduce = (current: Board, name: string, votes: number): Board => ({
        cards: reduceCards(current.cards, { votes }),
        names: reduceNames(current.names, name),
        turn: (current.turn + 1) % 2,
      });
      export const play = (name: "a" | "b", votes: 0 | 1) => {
        const next = reduce(board, name, votes);
        if (next.turn === 0 && votes === 1) return;
        board = next;
      };
      export const isBounded = () => board.cards.length <= 2;
    `;
    const GAME = `
      interface Game { rows: { score: number }[]; last: number }
      let game: Game = { rows: [{ score: 0 }], last: 0 };
      const advance = (current: Game): Game => {
        const next = { ...current };
        next.rows[0].score = (next.rows[0].score + 1) % 3;
        next.last = current.rows[0].score;
        return next;
      };
      export const play = () => {
        game = advance(game);
      };
      export const isSeen = () => game.last === game.rows[0].score;
    `;
    const NOTES = `
      interface Note { id: number; tags: string[] }
      interface Notes { list: Note[]; turn: number }
      interface Action { type: "add" | "tag" | "turn"; id?: number }
      const reduce = (current: Notes = { list: [], turn: 0 }, { type, id = 2 }: Action, size = current.list.length): Notes =>
        type === "add"
          ? size < 2 ? { ...current, list: [...current.list, { id, tags: [] }] } : current
          : type === "tag"
            ? { ...current, list: current.list.map((note) => (note.id === id && note.tags.length < 1 ? { ...note, tags: [...note.tags, "x"] } : note)) }
            : { ...current, turn: (current.turn + 1) % 3 };
      let notes = reduce(undefined, { type: "turn" });
      export const add = (id: 0 | 1) => { notes = reduce(notes, { type: "add", id }); };
      export const addLast = () => { notes = reduce(notes, { type: "add" }); };
      export const tag = (id: 0 | 1) => { notes = reduce(notes, { type: "tag", id }); };
      export const turn = () => { notes = reduce(notes, { type: "turn" }); };
      export const isBounded = () => notes.list.every((note) => note.tags.length <= 1);
    `;
    const SAVED = `
      interface State { cards: { votes: number }[]; turn: number }
      let state: State = { cards: [{ votes: 0 }], turn: 0 };
      let saved: State[] = [];
      const reduce = (current: State): State => ({ ...current, turn: 1 });
      export const save = (isKept: boolean) => {
        const next = reduce(state);
        if (isKept) state = next;
        else if (saved.length === 0) saved.push(next);
      };
      export const vote = () => {
        state.cards[0].votes = 1;
      };
      export const isShared = () => saved.length === 0 || saved[0].cards[0] === state.cards[0];
    `;

    it.each([
      ["a cart", CART, ["add", "remove", "coupon", "pay"]],
      ["reducers that call reducers", BOARD, ["play"]],
      ["a reducer that writes into its copy", GAME, []],
      ["a reducer with default parameters", NOTES, ["add", "addLast", "tag", "turn"]],
    ])("finds the states of %s", async (_title, source, actions) => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      for (const action of actions) {
        expect(result.code).toMatch(getNativeStep(action));
      }
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("tells a moved state that loses its parts", async () => {
      const result = await checkModel(CART, "spec.ts", "native", [
        "IF o.keys = <<>> THEN a\n",
        "IF o.keys = <<>> THEN o\n",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("moves the parts of a state into a parameter with a default", async () => {
      expect((await checkModel(NOTES)).code).toMatch(/^Native\d+Moves0_1\(/m);
    });

    it("stops where the result is stored in one branch and kept elsewhere in another", async () => {
      expect((await checkModel(SAVED)).message).toContain(
        "tla-ts can't keep an object that two places hold in a model's lowered state yet",
      );
    });
  });

  describe("runs patterns, rest parameters, Object.assign, in and split natively, as Node runs the same module", () => {
    const SETTINGS = `
      let settings = { volume: 1, theme: "light" };
      let opened: Record<string, number> = {};
      const step = ({ volume, theme }: { volume: number; theme: string }, by = 1) =>
        theme === "light" ? volume + by : volume;
      const total = (first: number, ...others: number[]) => others.reduce((sum, value) => sum + value, first);
      export const raise = () => {
        Object.assign(settings, { volume: total(step(settings), 1, 0) % 3 });
      };
      export const recolor = (theme: "light" | "dark") => {
        settings = Object.assign({}, settings, { theme });
      };
      export const toggle = (name: "menu" | "toString") => {
        if (Object.hasOwn(opened, name)) delete opened[name];
        else opened[name] = "menu" in opened ? 2 : 1;
      };
      export const isBounded = () => settings.volume < 3 && Object.keys(opened).length <= 2;
    `;
    const PATH = `
      let path = "a/b";
      export const rotate = () => {
        const [first, ...others] = path.split("/");
        path = [...others, first].join("/");
      };
      export const spell = (text: "" | "abcabd" | "/a//b/") => {
        path = \`\${text.split("").length}/\${text.split("/").join("-")}/\${text.split("ab").join("+")}\`;
      };
      export const isPath = () => path.split("/").length <= 7;
    `;

    it.each([
      ["settings that a step assigns", SETTINGS, ["raise", "recolor", "toggle"]],
      ["a path that a step splits", PATH, ["rotate", "spell"]],
    ])("finds the states of %s", async (_title, source, actions) => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      for (const action of actions) {
        expect(result.code).toMatch(getNativeStep(action));
      }
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("tells a split that keeps a part of its separator", async () => {
      const result = await checkModel(PATH, "spec.ts", "native", [
        "SubSeq(units, at + Len(separator) + 1, Len(units))",
        "SubSeq(units, at + 2, Len(units))",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });

    it("tells an own property that another key gives", async () => {
      const result = await checkModel(SETTINGS, "spec.ts", "native", [
        "THEN Bool(LPropertyKey(k).value \\in DOMAIN o.vals)",
        "THEN Bool(o.keys # <<>>)",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("catches errors and ends the program natively, as Node runs the same module", () => {
    const SHOP = `
      type Item = "book" | "pen";
      const stock = new Map<Item, number>([["book", 1], ["pen", 2]]);
      const prices = { book: 4, pen: 1 };
      let cart: Item[] = [];
      let balance = 5;
      let message = "";
      const reserve = (item: Item) => {
        const left = stock.get(item) ?? 0;
        if (left === 0) throw new RangeError(\`No \${item} left\`);
        stock.set(item, left - 1);
      };
      const pay = (amount: number) => {
        if (amount > balance) throw new Error("Not enough money");
        balance -= amount;
      };
      export const add = (item: Item) => {
        if (cart.length >= 3) return;
        try {
          reserve(item);
          cart = [...cart, item];
          message = "";
        } catch (error) {
          message = error instanceof RangeError ? error.message : "Unknown";
        }
      };
      export const checkout = () => {
        if (cart.length === 0) return;
        try {
          pay(cart.reduce((sum, item) => sum + prices[item], 0));
          cart = [];
        } catch (error) {
          message = (error as Error).message;
        } finally {
          message += "!";
          if (message.length > 20) message = "";
        }
      };
      export const isPaid = () => balance >= 0 && cart.length <= 3;
    `;
    const PARSER = `
      let parsed: { size: number }[] = [];
      let sizes: number[] = [];
      let last = 0;
      const parse = (size: number) => {
        if (size > 2) throw new Error("too large");
        return size;
      };
      export const push = (size: 1 | 2 | 3) => {
        if (sizes.length >= 3 || parsed.length >= 4) return;
        let seen = 0;
        const result = { size: 0 };
        try {
          seen = 5;
          parsed.push(result);
          parsed[parsed.length - 1].size = 7;
          sizes.push(parse(size));
          return;
        } catch {
          seen += 1;
        }
        last = result.size + seen;
        sizes = [...sizes, last];
      };
      export const read = (size: 2 | 3) => {
        if (sizes.length === 0 || sizes.length >= 3) return;
        const values: any = size === 3 ? undefined : [];
        let tried = 0;
        for (const next of [1, size, 3]) {
          try {
            tried += next;
            if (next === 1) continue;
            values.push(parse(next));
          } catch (error) {
            last = error instanceof TypeError ? 1 : tried;
            break;
          }
          last += 1;
        }
      };
      const shorten = () => {
        try {
          return sizes;
        } finally {
          sizes.pop();
        }
      };
      export const drop = () => {
        if (sizes.length !== 3) return;
        const kept = shorten();
        last = kept.length;
      };
      export const isShort = () => sizes.length <= 3;
    `;

    it.each([
      ["a shop that reports what it catches", SHOP, ["add", "checkout"]],
      ["a parser that throws among its writes", PARSER, ["push", "read", "drop"]],
    ])("finds the states of %s", async (_title, source, actions) => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      for (const action of actions) {
        expect(result.code).toMatch(getNativeStep(action));
      }
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("stays in the state where a step ends the program, unless the step wrote first", async () => {
      const getSource = (written: string) => `
        let served = 0;
        export const serve = (count: 1 | 2) => {
          ${written}
          if (served >= 3) process.exit();
          served += count;
        };
        export const isBounded = () => served <= 4;
      `;
      const counts = ["success", 5, 11];
      const result = await checkModel(getSource(""), "spec.ts", "native");
      expect(result.code).toContain("serve(count) == model' \\in ApplyTo(Native");
      expectCounts(result).toEqual(counts);
      expectCounts(await checkModel(getSource(""), "spec.ts", "compared")).toEqual(counts);
      expect((await checkModel(getSource("served += 0;"), "spec.ts", "native")).message).toContain(
        "changes the state and then calls process.exit",
      );
    });
  });

  const checkAsNode = async (source: string) => {
    const explored = await exploreInNode(source, "spec.ts");
    expect(explored.error).toBeUndefined();
    const result = await checkModel(source, "spec.ts", "native");
    expect(result.code).toContain("step(group, name) == model' \\in ApplyTo(Native");
    expectCounts(result).toEqual([
      explored.status,
      explored.distinctStates,
      explored.generatedStates,
    ]);
  };

  describe("changes an entry through the variable that got or created it, natively, as Node does", () => {
    const getSource = (body: string) => `
      const groups = new Map<string, string[]>();
      const table: Record<string, string[] | null> = { z: null };
      const item = { id: "x" };
      let count = 0;
      let turns = 0;
      const countGroups = () => groups.size;
      const reject = (value: number) => {
        if (value === 1) throw new Error("one");
      };
      export const step = (group: "x" | "y", name: "a" | "b") => {
        if (turns >= 3) return;
        turns += 1;
        ${body}
      };
      export const isShort = () => [...groups.values()].every((names) => names.length <= 3);
    `;
    it.each([
      [
        "an if statement",
        `let list = groups.get(group);
        if (!list) {
          list = [];
          groups.set(group, list);
        }
        list.push(name);`,
      ],
      [
        "an assignment within the set call",
        `let list = groups.get(group);
        if (list === undefined) groups.set(group, (list = []));
        list.push(name);`,
      ],
      [
        "a chained assignment",
        `let list = table[group];
        if (!list) list = table[group] = [];
        list.push(name);`,
      ],
      ["a ??= assignment", "const list = (table[group] ??= []);\nlist.push(name);"],
      [
        "a set before the change",
        "const list = groups.get(group) || [];\ngroups.set(group, list);\nlist.push(name);",
      ],
      [
        "a set after the change",
        `const list = groups.get(group) ?? [];
        for (const other of ["c", name]) if (!list.includes(other)) list.push(other);
        count = list.length;
        groups.set(group, list);`,
      ],
    ])("with %s", async (_title, body) => {
      await checkAsNode(getSource(body));
    });

    it.each([
      [
        "a function reads the entries before the set",
        `const list = groups.get(group) ?? [];
        count += countGroups();
        list.push(name);
        groups.set(group, list);`,
      ],
      [
        "an error leaves before the set",
        `try {
          const list = groups.get(group) ?? [];
          reject(count);
          list.push(name);
          groups.set(group, list);
          count += 1;
        } catch {
          count += 2;
        }`,
      ],
      [
        "the step returns before the set",
        `const list = groups.get(group) ?? [];
        if (count === 0) {
          count = 1;
          return;
        }
        list.push(name);
        groups.set(group, list);`,
      ],
      [
        "the entry is replaced",
        `let list = groups.get(group);
        if (!list) {
          list = [];
          groups.set(group, list);
        }
        groups.set(group, ["new"]);
        list.push(name);
        count += list.length;`,
      ],
      [
        "null isn't undefined",
        `let list = table[group];
        if (list === undefined) {
          list = [];
          table[group] = list;
        }
        if (list === null) count += 1;
        else list.push(name);
        if (count === 0) table["y"] = null;`,
      ],
    ])("where %s", async (_title, body) => {
      await checkAsNode(getSource(body));
    });

    it("sets the entry at the key that the step leaves", async () => {
      await checkAsNode(
        getSource(`if (count > 0) return;
        const list = groups.get(item.id) ?? [];
        item.id = group;
        list.push(name);
        groups.set(item.id, list);
        count += 1;`),
      );
    });

    it("takes a step that only sets the entry again", async () => {
      const source = `
        const groups = new Map<string, string[]>();
        export const step = (group: "x" | "y") => {
          const list = groups.get(group) ?? [];
          groups.set(group, list);
        };
      `;
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(["success", 5, 11]);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(["success", 5, 11]);
    });
  });

  describe("fills a reduce's accumulator natively, as Node does", () => {
    const getSource = (body: string) => `
      const rows = [{ id: "x", tags: ["t"] }, { id: "y", tags: [] as string[] }];
      let counts: Record<string, number> = { x: 1 };
      let lists: string[][] = [];
      let turns = 0;
      export const step = (group: "x" | "y", name: "a" | "b") => {
        if (turns >= 2) return;
        turns += 1;
        ${body}
      };
      export const isShort = () => lists.length < 9;
    `;

    it.each([
      [
        "a new object",
        `counts = rows.reduce<Record<string, number>>((all, row) => {
          all[row.id] = (all[row.id] ?? 0) + turns;
          if (row.id === group) all[name] = 1;
          return all;
        }, {});`,
      ],
      [
        "a new array that holds an argument",
        `lists = [
          rows.reduce<string[]>((all, row, index) => {
            if (index > 0 && !all.includes(row.id)) all.push(row.id + name);
            return all;
          }, [group]),
        ];`,
      ],
      [
        "a new object's array",
        `const totals = rows.reduce<{ size: number; ids: string[] }>((all, row) => {
          all.size += row.tags.length;
          if (row.id !== group) all.ids.push(row.id);
          return all;
        }, { size: 0, ids: [name] });
        counts[name] = totals.size;
        counts[totals.ids.join()] = turns;`,
      ],
      [
        "an array that a reduce within the callback fills",
        `lists = rows.reduce<string[][]>((all, row) => {
          all.push(rows.reduce<string[]>((inner, other) => {
            inner.push(row.id + other.id + name);
            return inner;
          }, []));
          return all;
        }, []);`,
      ],
    ])("with %s", async (_title, body) => {
      await checkAsNode(getSource(body));
    });

    it("leaves a reduce that fills the state's own object to JS.tla", async () => {
      const source = getSource(`rows.reduce((all, row) => {
          all[row.id + name] = turns;
          return all;
        }, counts);`);
      const explored = await exploreInNode(source, "spec.ts");
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).not.toContain("== model' \\in ApplyTo(Native");
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("reads and writes an object's number keys natively, as Node does", () => {
    const getSource = (body: string) => `
      let table: Record<string, number> = { b: 1, 5: 2 };
      const rows: Record<number, { size: number }> = {};
      let text = "";
      let turns = 0;
      const swap = (from: { size: number }, to: { size: number }) => {
        from.size += 5;
        to.size *= 2;
      };
      export const step = (group: 2 | 10, name: 1 | 5) => {
        if (turns >= 2) return;
        turns += 1;
        ${body}
      };
      export const isShort = () => text.length < 99;
    `;

    it.each([
      ["a sum at each key", `table[group] = (table[group] ?? 0) + name;`],
      [
        "indices in ascending order before the names",
        `table[group] = name;
        table["z" + name] = 1;
        table[name] = group;
        text = Object.keys(table).join();`,
      ],
      [
        "numbers that aren't array indices in insertion order",
        `table[-name] = group;
        table[name + 4294967294] = 1;
        table[group / 4] = 2;
        table[1e21] = 3;
        table[4294967294] = 4;
        text = Object.keys(table).join();`,
      ],
      [
        "a number and its string as one key",
        `table[group] = name;
        table[String(group)] = (table[group] ?? 0) + 1;`,
      ],
      [
        "a function that changes one object through a number and its string",
        `rows[2] ??= { size: 1 };
        rows[10] ??= { size: 1 };
        swap(rows[group]!, rows[String(name * 2) as never]!);
        text = String(rows[2].size);`,
      ],
      [
        "a delete and in",
        `if (group in table) delete table[group];
        else table[group] = name;`,
      ],
      [
        "a new object at a key",
        `(rows[group] ??= { size: 0 }).size += name;
        text = String(rows[group].size);`,
      ],
      [
        "a spread among an object literal's keys",
        `table = { a: group, ...table, 7: name, 1: 0 };
        text = Object.keys(table).join();`,
      ],
    ])("with %s", async (_title, body) => {
      const source = getSource(body);
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toContain("step(group, name) == model' \\in ApplyTo(Native");
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("writes to the console and copies with structuredClone natively, as Node does", () => {
    const getSource = (body: string) => `
      const orders: { total: number }[] = [{ total: 1 }, { total: 2 }];
      const box = { first: { size: 1 }, second: { size: 2 } };
      const groups = new Map([["a", 1]]);
      let saved: { total: number }[] = [];
      let copies = new Map<string, number>();
      let sum = 0;
      export const step = (index: 0 | 1) => {
        if (sum >= 6) return;
        sum += 1;
        ${body}
      };
      export const grow = () => {
        if (box.first.size < 3) box.first.size += 1;
      };
    `;

    it.each([
      ["a write of a number", `console.log("sum", sum);`],
      ["a write of an object that the state holds", `console.error(orders[index], orders);`],
      ["a write in a callback", `orders.forEach((order) => console.debug(order));`],
      ["a format of a number", `console.info("%d of 6", sum);`],
    ])("with %s", async (_title, body) => {
      const source = getSource(body);
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toContain("step(index) == model' \\in ApplyTo(Native");
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it.each([
      [
        "that a step changes",
        `const copy = structuredClone(orders);
        copy[index]!.total += 1;
        sum += copy[index]!.total - orders[index]!.total;`,
        "orders.map((order) => ({ ...order }))",
      ],
      [
        "that the state keeps",
        `saved = structuredClone(orders);`,
        "orders.map((order) => ({ ...order }))",
      ],
      [
        "of an object that the state holds beside it",
        `box.second = structuredClone(box.first);`,
        "{ ...box.first }",
      ],
      [
        "of a Map that a step then changes",
        `copies = structuredClone(groups);
        groups.set("a", sum);`,
        "new Map(groups)",
      ],
    ])("with a copy %s", async (_title, body, copy) => {
      const explored = await exploreInNode(
        getSource(body.replace(/structuredClone\([a-z.]+\)/, copy)),
        "spec.ts",
      );
      expect(explored.error).toBeUndefined();
      const result = await checkModel(getSource(body), "spec.ts", "native");
      expect(result.code).toContain("step(index) == model' \\in ApplyTo(Native");
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("stops where the program replaces console.log", async () => {
      const result = await checkModel(
        getSource(`console.log("sum");`).replace(
          "let sum = 0;",
          "let sum = 0; console.log = () => { sum += 2; };",
        ),
        "spec.ts",
        "native",
      );
      expect(result.status).toBe("error");
      expect(result.message).toContain("tla-ts can't run the host's console");
    });

    it("reports an argument that throws", async () => {
      const result = await checkModel(
        getSource(`console.log(saved[index]!.total);`),
        "spec.ts",
        "native",
      );
      expect(result.status).toBe("error");
      expect(result.message).toContain("Cannot read properties of undefined (reading 'total')");
    });

    it("stops at an object after a string with a format", async () => {
      const result = await checkModel(getSource(`console.log("%o", orders);`), "spec.ts", "native");
      expect(result.status).toBe("error");
      expect(result.message).toContain("tla-ts can't write");
    });
  });

  describe("takes a parameter's computed domain from its guard, natively, as JS.tla does", () => {
    const source = `
      const bits = (x: number, bit: number): number =>
        x === 0 ? 0 : 2 ** bit * (x % 2) + bits(Math.floor(x / 2), bit + 1);
      const choices = () => new Set([1, 2, 3].filter((value) => bits(value, 0) === value));
      let total = 0;
      export const add = (step: number) => {
        if (!choices().has(step)) return;
        if (total >= 4) return;
        total += step;
      };
      export const isSmall = () => total <= 6;
    `;

    it("gives what JS.tla gives in every call and every guard, as TLC counts", async () => {
      const counts = ["deadlock", 7, 13];
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(counts);
    });

    it("tells a floor that gives 0 of an integer", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        "THEN PlainBail ELSE a \\div b",
        "THEN PlainBail ELSE 0",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("tries each element of a guard's Set, also where two show the same", () => {
    const objects = `
      interface Item { count: number }
      const left: Item = { count: 0 };
      const right: Item = { count: 0 };
      const items = new Set<Item>([left, right]);
      let isDone = false;
      export const bump = (item: Item) => {
        if (!items.has(item)) return;
        if (isDone) return;
        item.count += 1;
        isDone = true;
      };
    `;
    const mixed = `
      const values = new Set<number | string>([0.5, "0.5"]);
      let last = "";
      export const pick = (value: number | string) => {
        if (!values.has(value)) return;
        last = typeof value;
      };
    `;
    const stored = `
      const keys = new Set<number | string>([1.5, "1.5"]);
      let used: number | string = 0;
      export const use = (key: number | string) => {
        if (!keys.has(key)) return;
        used = key;
      };
    `;
    const nested = `
      interface Group { members: Set<string>; count: number }
      const first: Group = { members: new Set(["a", "b"]), count: 0 };
      const second: Group = { members: new Set(["a", "b"]), count: 0 };
      const groups = new Set<Group>([first, second]);
      let last = "";
      export const join = (group: Group, member: string) => {
        if (!groups.has(group)) return;
        if (!group.members.has(member)) return;
        if (last !== "") return;
        group.count += 1;
        last = member;
      };
    `;

    it.each([
      ["the first of two equal objects", objects, "left.count === 0"],
      ["the second of two equal objects", objects, "right.count === 0"],
      ["a number whose text is also in the Set", mixed, 'last !== "number"'],
      ["a string whose number is also in the Set", mixed, 'last !== "string"'],
      ["a stored number whose text is also in the Set", stored, "used !== 1.5"],
      ["a member of the first of two equal groups", nested, 'first.count === 0 || last !== "b"'],
      ["a member of the second of two equal groups", nested, 'second.count === 0 || last !== "b"'],
    ])("finds the violation of %s", async (_label, source, held) => {
      const result = await checkModel(`${source}export const isHeld = () => ${held};\n`);
      expect([result.status, result.name]).toEqual(["invariant-violation", "isHeld"]);
    });

    it("gives natively what JS.tla gives", async () => {
      const counts = ["success", 3, 7];
      expectCounts(await checkModel(mixed, "spec.ts", "native")).toEqual(counts);
      expectCounts(await checkModel(mixed, "spec.ts", "compared")).toEqual(counts);
    });

    it("shows the element in the error of a step that throws", async () => {
      const result = await checkModel(
        mixed.replace(
          "last = typeof value;",
          'if (typeof value === "string") throw new Error("no");',
        ),
      );
      expect(result.message).toContain(String.raw`(arguments <<\"0.5\">>`);
    });
  });

  describe("chooses no parameter from a guard whose Set read changes the state", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-guard-writes-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const getSource = (read: string) => `
      let failed = false;
      let allowed = new Set<number>([1]);
      ${read}
      export function take(id: number) {
        if (!read().has(id)) return;
        failed = false;
      }
      export const safe = () => !failed;
    `;

    it("calls the function with the values it would skip, as Node runs them", async () => {
      const source = getSource(
        "function read() {\n        failed = true;\n        return allowed;\n      }",
      );
      const path = join(directory, "guard.ts");
      writeFileSync(path, source);
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const m = await import(${JSON.stringify(pathToFileURL(path).href)});\nm.take(0);\nconsole.log(m.safe());`,
        ],
        { encoding: "utf8" },
      );
      expect(node.stdout).toBe("false\n");
      expect((await checkModel(source)).status).toBe("invariant-violation");
    });

    it("stops where a method's write hides from the guard", async () => {
      const source = getSource(
        "const store = {\n        read() {\n          failed = true;\n          return allowed;\n        },\n      };",
      ).replace("!read().has(id)", "!store.read().has(id)");
      const result = await checkModel(source);
      expect(result.message).toContain(
        "tla-ts can't choose a parameter from a Set whose read changes the state",
      );
    });
  });

  describe("steps through a function whose parameter a constant Set holds", () => {
    const items = `interface Item { count: number }
      const items = new Set<Item>([{ count: 0 }]);
    `;
    const bump = "bump([...items][0]);";
    const countsBelow = (limit: number) => `[...items].every((entry) => entry.count < ${limit})`;

    it.each([
      {
        shape: "the Set itself",
        source: `${items}export const bump = (item: Item) => { if (!items.has(item)) return; item.count = 1; };`,
        call: bump,
        broken: countsBelow(1),
        held: countsBelow(2),
        counts: [2, 3],
      },
      {
        shape: "an object that holds the Set",
        source: `${items}const store = { items };
          export const bump = (item: Item) => { if (!store.items.has(item)) return; item.count = 1; };`,
        call: bump,
        broken: countsBelow(1),
        held: countsBelow(2),
        counts: [2, 3],
      },
      {
        shape: "a Map that holds the Set",
        source: `${items}const stores = new Map([["a", items]]);
          export const bump = (item: Item) => { if (!stores.get("a")!.has(item)) return; item.count = 1; };`,
        call: bump,
        broken: countsBelow(1),
        held: countsBelow(2),
        counts: [2, 3],
      },
      {
        shape: "a step that returns a value",
        source: `${items}export const bump = (item: Item) => { if (!items.has(item)) return; item.count = 1; return item.count; };`,
        call: bump,
        broken: countsBelow(1),
        held: countsBelow(2),
        counts: [2, 3],
      },
      {
        shape: "a step that returns what a helper writes",
        source: `${items}const increment = (entry: Item) => { entry.count = 1; return entry.count; };
          export const bump = (item: Item) => { if (!items.has(item)) return; return increment(item); };`,
        call: bump,
        broken: countsBelow(1),
        held: countsBelow(2),
        counts: [2, 3],
      },
      {
        shape: "an id that finds the object in a Map",
        source: `const ids = new Set(["x7"]);
          const byId = new Map([["x7", { count: 0 }]]);
          export const bump = (id: string) => {
            if (!ids.has(id)) return;
            const item = byId.get(id);
            if (item !== undefined) item.count = 1;
          };`,
        call: 'bump("x7");',
        broken: "[...byId.values()].every((entry) => entry.count < 1)",
        held: "[...byId.values()].every((entry) => entry.count < 2)",
        counts: [2, 3],
      },
      {
        shape: "a step that returns a value beside a state variable",
        source: `${items}let ticks = 0;
          export const tick = () => { ticks = 1 - ticks; };
          export const bump = (item: Item) => { if (!items.has(item)) return; item.count = 1; return item.count; };`,
        call: bump,
        broken: countsBelow(1),
        held: countsBelow(2),
        counts: [4, 9],
      },
      {
        shape: "a step that adds to a Set in the Set",
        source: `const groups = new Set<Set<number>>([new Set([1])]);
          export const grow = (group: Set<number>) => { if (!groups.has(group)) return; group.add(2); return group.size; };`,
        call: "grow([...groups][0]);",
        broken: "[...groups].every((group) => group.size < 2)",
        held: "[...groups].every((group) => group.size < 3)",
        counts: [2, 3],
      },
    ])("agrees with Node on $shape", async (example) => {
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module-typescript",
          "-e",
          `${example.source}\n${example.call}\nconsole.log(${example.broken}, ${example.held});`,
        ],
        { encoding: "utf8" },
      );
      expect([node.stdout, node.status]).toEqual(["false true\n", 0]);
      const violated = await checkModel(
        `${example.source}\nexport const isHeld = () => ${example.broken};\n`,
      );
      expect([violated.status, violated.name]).toEqual(["invariant-violation", "isHeld"]);
      expectCounts(
        await checkModel(`${example.source}\nexport const isHeld = () => ${example.held};\n`),
      ).toEqual(["success", ...example.counts]);
    });

    it("stays in one state where the function only reads the object", async () => {
      const result = await checkModel(
        `${items}export const read = (item: Item) => { if (!items.has(item)) return; return item.count; };
        export const isHeld = () => ${countsBelow(1)};\n`,
      );
      expectCounts(result).toEqual(["success", 1, 1]);
    });

    const reading = `const ids = new Set(["x7", "x8"]);
      export const getLength = (id: string) => { if (!ids.has(id)) return; return id.length; };
      let count = 0;
      export const step = () => { if (count < 2) count += 1; };
    `;

    it("reports a deadlock beside a function that only reads", async () => {
      expectCounts(await checkModel(reading)).toEqual(["deadlock", 3, 3]);
    });

    it("reports an unmet liveness property beside a function that only reads", async () => {
      const result = await checkModel(`import { TLA } from "tla";
${reading}
        let ticks = 0;
        export const tick = () => { ticks = 1 - ticks; };
        export const isDone = TLA.eventually(() => count === 2);
      `);
      expectCounts(result).toEqual(["liveness-violation", 6, 11]);
    });

    it.each([
      {
        title: "skips a call that throws an error on purpose",
        missing: 'throw new Error("no name")',
        isStrict: false,
        status: "success",
        message: "",
      },
      {
        title: "reports a call that throws an error on purpose in strict mode",
        missing: 'throw new Error("no name")',
        isStrict: true,
        status: "error",
        message: "getName throws: no name",
      },
      {
        title: "reports a call that reads a field of undefined",
        missing: "return name.length",
        isStrict: false,
        status: "error",
        message:
          "getName throws: TypeError: Cannot read properties of undefined (reading 'length')",
      },
    ])("$title", async (example) => {
      const result = await checkModel(
        `
          const ids = new Set(["x7"]);
          const names = new Map<string, string>();
          export const getName = (id: string) => {
            if (!ids.has(id)) return;
            const name = names.get(id)!;
            if (name === undefined) ${example.missing};
            return name;
          };
        `,
        "spec.ts",
        "canonical",
        undefined,
        undefined,
        example.isStrict,
      );
      expect(result.status).toBe(example.status);
      expect(result.message ?? "").toContain(example.message);
    });
  });

  describe("steps through a function with each value of a collection it tests", () => {
    const collection = `interface Item { count: number }
      const items = new Set<Item>([{ count: 0 }]);
      const list: Item[] = [{ count: 0 }];
      const ids = ["x7"];
      const byId = new Map([["x7", { count: 0 }]]);
      const costs = new Map<Item, number>([[{ count: 0 }, 5]]);
      const write = (id: string) => { const item = byId.get(id); if (item !== undefined) item.count = 1; };
    `;

    it.each([
      {
        shape: "a Set in a condition around the step",
        step: "(item: Item) => { if (items.has(item)) item.count = 1; }",
        holder: "[...items]",
      },
      {
        shape: "a Set after another condition",
        step: "(item: Item) => { if (item.count > 5 || !items.has(item)) return; item.count = 1; }",
        holder: "[...items]",
      },
      {
        shape: "a Set after a statement",
        step: "(item: Item) => { const next = 1; if (!items.has(item)) return; item.count = next; }",
        holder: "[...items]",
      },
      {
        shape: "a Set before an error",
        step: '(item: Item) => { if (!items.has(item)) throw new Error("unknown"); item.count = 1; }',
        holder: "[...items]",
      },
      {
        shape: "a Set before a return with a value",
        step: "(item: Item) => { if (!items.has(item)) return 0; item.count = 1; return 1; }",
        holder: "[...items]",
      },
      {
        shape: "an array of objects",
        step: "(item: Item) => { if (!list.includes(item)) return; item.count = 1; }",
        holder: "list",
      },
      {
        shape: "an array of ids",
        step: "(id: string) => { if (!ids.includes(id)) return false; write(id); return true; }",
        holder: "[...byId.values()]",
        argument: "ids[0]",
      },
      {
        shape: "a Map with objects as keys",
        step: "(item: Item) => { if (costs.has(item)) item.count = 1; }",
        holder: "[...costs.keys()]",
      },
      {
        shape: "a Map with ids as keys",
        step: "(id: string) => { if (!byId.has(id)) return; write(id); }",
        holder: "[...byId.values()]",
        argument: "[...byId.keys()][0]",
      },
      {
        shape: "a Map that it gets a value from",
        step: "(item: Item) => { if (costs.get(item) !== undefined) item.count = 1; }",
        holder: "[...costs.keys()]",
      },
      {
        shape: "a Map that it gets an object from",
        step: "(id: string) => { const item = byId.get(id); if (item !== undefined) item.count = 1; }",
        holder: "[...byId.values()]",
        argument: "[...byId.keys()][0]",
      },
      {
        shape: "a Set that it deletes an object from",
        step: "(item: Item) => { items.delete(item); }",
        holder: "[{ count: 1 - items.size }]",
        argument: "[...items][0]",
        generated: 16,
      },
      {
        shape: "a Map that it deletes an id from",
        step: "(id: string) => { byId.delete(id); }",
        holder: "[{ count: 1 - byId.size }]",
        argument: "[...byId.keys()][0]",
        generated: 8,
      },
    ])("agrees with Node on $shape", async (example) => {
      const isBelow = (limit: number) =>
        `${example.holder}.every((entry) => entry.count < ${limit})`;
      const source = `${collection}export const step = ${example.step};\n`;
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module-typescript",
          "-e",
          `${source}step(${example.argument ?? `${example.holder}[0]`});\nconsole.log(${isBelow(1)}, ${isBelow(2)});`,
        ],
        { encoding: "utf8" },
      );
      expect([node.stdout, node.status]).toEqual(["false true\n", 0]);
      const violated = await checkModel(
        `${source}export const isHeld = () => ${isBelow(1)};\n`,
        "spec.ts",
        "canonical",
        undefined,
        undefined,
        false,
      );
      expect([violated.status, violated.name]).toEqual(["invariant-violation", "isHeld"]);
      expectCounts(
        await checkModel(
          `${source}export const isHeld = () => ${isBelow(2)};\n`,
          "spec.ts",
          "canonical",
          undefined,
          undefined,
          false,
        ),
      ).toEqual(["success", 2, example.generated ?? 3]);
    });

    it.each([
      ["in a condition", "if (tasks.has(task)) task.done = true;"],
      ["before the step", "if (!tasks.has(task)) return;\n  task.done = true;"],
      ["in an array", "if (list.includes(task)) task.done = true;"],
    ])(
      "agrees with Node where it tests an object with a boolean field %s",
      async (_place, body) => {
        const source = `interface Task { done: boolean }
const tasks = new Set<Task>([{ done: false }]);
const list: Task[] = [...tasks];
export const finish = (task: Task) => {
  ${body}
};
export const isOpen = () => list.every((task) => !task.done);
`;
        const node = spawnSync(
          process.execPath,
          [
            "--input-type=module-typescript",
            "-e",
            `${source}finish({ done: false });\nconsole.log(isOpen());\nfinish(list[0]);\nconsole.log(isOpen());`,
          ],
          { encoding: "utf8" },
        );
        expect([node.stdout, node.status]).toEqual(["true\nfalse\n", 0]);
        const result = await checkModel(source);
        expect([result.status, result.name]).toEqual(["invariant-violation", "isOpen"]);
      },
    );

    it.each([
      ["in a condition", "if (tasks.has(task)) finishAll();"],
      ["before the step", "if (!tasks.has(task)) return;\n  finishAll();"],
    ])("agrees with Node where it tests an unknown value %s", async (_place, body) => {
      const source = `const tasks = new Set<unknown>([{ id: 1 }]);
let isDone = false;
const finishAll = () => { isDone = true; };
export const finish = (task: unknown) => {
  ${body}
};
export const isOpen = () => !isDone;
`;
      const node = spawnSync(
        process.execPath,
        [
          "--input-type=module-typescript",
          "-e",
          `${source}finish({ id: 1 });\nconsole.log(isOpen());\nfinish([...tasks][0]);\nconsole.log(isOpen());`,
        ],
        { encoding: "utf8" },
      );
      expect([node.stdout, node.status]).toEqual(["true\nfalse\n", 0]);
      const result = await checkModel(source);
      expect([result.status, result.name]).toEqual(["invariant-violation", "isOpen"]);
    });

    it("reads the collection where compiling moves the function", async () => {
      const result = await checkModel(
        `
        interface Item { count: number }
        const list: Item[] = [{ count: 0 }];
        export const step = (item: Item) => { if (list.includes(item)) item.count = 1; };
        export const isHeld = () => list.every((item) => item.count === 0);
      `,
        "spec.tsx",
      );
      expect([result.status, result.name]).toEqual(["invariant-violation", "isHeld"]);
    });

    it("tries every pair of elements where it tests two parameters", async () => {
      const result = await checkModel(`
        interface Item { edges: number }
        const items = new Set<Item>([{ edges: 0 }, { edges: 0 }]);
        export const link = (from: Item, to: Item) => {
          if (items.has(from) && items.has(to) && from !== to) from.edges = 1;
        };
        export const isUnlinked = () => [...items].some((item) => item.edges === 0);
      `);
      expect([result.status, result.name]).toEqual(["invariant-violation", "isUnlinked"]);
    });

    it("keeps the values that the collection doesn't hold", async () => {
      const result = await checkModel(`
        const ids = new Set(["x7"]);
        const counts = { known: 0, unknown: 0 };
        export const count = (id: string) => {
          if (ids.has(id)) counts.known = 1;
          else counts.unknown = 1;
        };
        export const isOnlyOne = () => counts.known + counts.unknown < 2;
      `);
      expect([result.status, result.name]).toEqual(["invariant-violation", "isOnlyOne"]);
    });
  });

  describe("chooses a parameter from a guard that follows other early returns", () => {
    it.each([
      [
        "a return that reads the state",
        `
          const ids = new Set(["x7", "x8"]);
          let isDone = false;
          let picked = "";
          export const pick = (id: string) => {
            if (isDone) return;
            if (!ids.has(id)) return;
            picked = id;
            isDone = true;
          };
          export const isNotX8 = () => picked !== "x8";
        `,
      ],
      [
        "a return that looks for the parameter in another Set",
        `
          const known = new Set(["x7", "x8"]);
          const seen = new Set<string>();
          let last = "";
          export const take = (id: string) => {
            if (seen.has(id)) return;
            if (!known.has(id)) return;
            seen.add(id);
            last = id;
          };
          export const isNotX8 = () => last !== "x8";
        `,
      ],
      [
        "a return that leaves only a Set to read",
        `
          let items: Set<string> | undefined;
          let last = "";
          export const open = () => {
            items = new Set(["x7"]);
          };
          export const take = (id: string) => {
            if (items === undefined) return;
            if (!items.has(id)) return;
            last = id;
          };
          export const isNotX7 = () => last !== "x7";
        `,
      ],
      [
        "a return between two guards that reads the first one's parameter",
        `
          const left = new Set(["p", "q"]);
          const right = new Set(["r"]);
          const locked = "p";
          let moved = "";
          export const move = (from: string, to: string) => {
            if (!left.has(from)) return;
            if (from === locked) return;
            if (!right.has(to)) return;
            moved = from + to;
          };
          export const isNotQr = () => moved !== "qr";
        `,
      ],
      [
        "a return that reads a parameter without a guard",
        `
          const accounts = new Set(["k1"]);
          let paid = 0;
          export const pay = (amount: number, id: string) => {
            if (amount === 0) return;
            if (!accounts.has(id)) return;
            paid = 1;
          };
          export const isUnpaid = () => paid === 0;
        `,
      ],
      [
        "a Set of objects that another function fills",
        `
          const items = new Set<{ count: number }>();
          let isClosed = false;
          export const add = () => {
            if (items.size < 1) items.add({ count: 0 });
          };
          export const close = () => {
            isClosed = true;
          };
          export const bump = (item: { count: number }) => {
            if (isClosed) return;
            if (!items.has(item)) return;
            item.count = 1;
          };
          export const isUntouched = () => [...items].every((item) => item.count === 0);
        `,
      ],
    ])("finds the violation after %s", async (_name, source) => {
      expect((await checkModel(source)).status).toBe("invariant-violation");
    });

    it("never chooses a value that an earlier return leaves out", async () => {
      const result = await checkModel(`
        const left = new Set(["p", "q"]);
        const right = new Set(["r"]);
        const locked = "p";
        let moved = "";
        export const move = (from: string, to: string) => {
          if (!left.has(from)) return;
          if (from === locked) return;
          if (!right.has(to)) return;
          moved = from + to;
        };
        export const isNotPr = () => moved !== "pr";
      `);
      expectCounts(result).toEqual(["success", 2, 3]);
    });

    it("stops on an earlier return that throws where the Set is empty", async () => {
      const result = await checkModel(`
        let config: { limit: number } = { limit: 1 };
        const items = new Set<string>();
        let count = 0;
        export const drop = () => {
          config = JSON.parse("null");
        };
        export const take = (id: string) => {
          if (config.limit === 0) return;
          if (!items.has(id)) return;
          count = 1;
        };
        export const isZero = () => count === 0;
      `);
      expect(result.message).toContain("Cannot read properties of null (reading 'limit')");
    });

    it("keeps the write of an earlier return where the Set is empty", async () => {
      const result = await checkModel(`
        let failed = false;
        const items = new Set<string>();
        const isBusy = () => {
          failed = true;
          return true;
        };
        export const take = (id: string) => {
          if (isBusy()) return;
          if (!items.has(id)) return;
          failed = false;
        };
        export const isSafe = () => !failed;
      `);
      expect(result.status).toBe("invariant-violation");
    });
  });

  describe("counts an object that a class declared in a step makes, as Node does", () => {
    it("counts one state where another object is made before or after it", async () => {
      const getSource = (made: string) => `
        let first: { size: number } | null = null;
        let item: { size: number } | null = null;
        export const fill = () => {
          first = { size: 1 };
        };
        export const make = () => {
          ${made}
        };
        export const drop = () => {
          first = null;
          item = null;
        };
      `;
      const explored = await exploreInNode(getSource("item = { size: 1 };"), "spec.ts");
      expect(explored.error).toBeUndefined();
      const source = getSource("class Item { size = 1; } item = new Item();");
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("calls a named function expression by its own name, as Node does", () => {
    it("calls itself where the module has another function of that name", async () => {
      const source = `
        let depth = 0;
        const step = (value: number) => value + 5;
        const countDown = function step(value: number): number {
          return value <= 0 ? 0 : step(value - 1);
        };
        export const turn = (by: 1 | 2) => {
          depth = countDown(by) + step(1) - 6;
        };
      `;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(source)).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("counts an object that a class declared in a step makes, as Node does", () => {
    it("counts one state where another object is made before or after it", async () => {
      const getSource = (made: string) => `
        let first: { size: number } | null = null;
        let item: { size: number } | null = null;
        export const fill = () => {
          first = { size: 1 };
        };
        export const make = () => {
          ${made}
        };
        export const drop = () => {
          first = null;
          item = null;
        };
      `;
      const explored = await exploreInNode(getSource("item = { size: 1 };"), "spec.ts");
      expect(explored.error).toBeUndefined();
      const source = getSource("class Item { size = 1; } item = new Item();");
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("takes no step on a call that writes nothing, as today's compiler and Node's runs do", () => {
    const fairness = (operator: "fair" | "strongFair") => `
      import { TLA } from "tla";
      export const stop = () => process.exit();
      let x: 0 | 1 = 0;
      let y: 0 | 1 = 0;
      export const work = () => {
        if (x === 1) y = 1;
      };
      TLA.${operator}(work);
      export const spin = () => {
        x = x === 0 ? 1 : 0;
      };
      TLA.fair(spin);
      export const isWorked = TLA.eventually(() => y === 1);
    `;

    it("deadlocks where the only call writes nothing, and steps where it writes what it holds", async () => {
      const written = (body: string) => `
        let x = 0;
        export const step = () => {
          ${body}
        };
        export const isSmall = () => x <= 2;
      `;
      expectCounts(await checkModel(written("if (x < 2) x += 1;"))).toEqual(["deadlock", 3, 3]);
      expectCounts(await checkModel(written("if (x < 2) x += 1; else x = x;"))).toEqual([
        "success",
        3,
        4,
      ]);
    });

    it("needs strong fairness for a call that writes in every other state", async () => {
      expectCounts(await checkModel(fairness("fair"))).toEqual(["liveness-violation", 4, 7]);
      expectCounts(await checkModel(fairness("strongFair"))).toEqual(["success", 4, 7]);
    });

    it("tells a step that a call writing nothing takes", async () => {
      const source = `
        let x = 0;
        export const step = () => {
          if (x < 2) x += 1;
        };
        export const isSmall = () => x <= 2;
      `;
      const result = await checkModel(source, "spec.ts", "canonical", [
        "IF n.w THEN {n.m} ELSE {}",
        "IF n.w THEN {n.m} ELSE {a[1]}",
      ]);
      expectCounts(result).toEqual(["success", 3, 4]);
    });
  });

  describe("checks a model without state natively, in the state its top level leaves", () => {
    const source = `
      const w = 4;
      const n = 2;
      const getRange = (low: number, high: number) =>
        Array.from({ length: high - low + 1 }, (_, index) => low + index);
      const weighs = (seq: number[], wt: number): boolean =>
        seq.length === 0 ? wt === 0 : [-1, 0, 1].some((coef) => weighs(seq.slice(1), wt - coef * seq[0]));
      const hasSolution = (seq: number[], wt: number): boolean => {
        if (seq.length === n) return getRange(1, w).every((weight) => weighs(seq, weight));
        const r = n - seq.length;
        const max = seq.length === 0 ? wt : seq[0];
        return getRange(1, max).some(
          (x) => r - 1 <= wt - x && wt <= x * r && hasSolution([x, ...seq], wt - x),
        );
      };
      export const isSolvable = () => hasSolution([], w);
    `;
    it("gives what JS.tla gives in every call, as TLC does", async () => {
      for (const mode of ["native", "lowered", "raw"] as const) {
        expectCounts(await checkModel(source, "spec.ts", mode)).toEqual(["success", 0, 0]);
      }
    });

    it("tells an every that fails where each element passes", async () => {
      const result = await checkModel(source, "spec.ts", "native", [
        "IN IF i = 0 THEN True ELSE IF rs[i].type",
        "IN IF i = 0 THEN False ELSE IF rs[i].type",
      ]);
      expect(result.status).toBe("error");
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("stops some and every before an element whose callback overflows the stack", () => {
    const getSource = (first: number) => `
      const getDepth = (n: number): number => (n === 0 ? 0 : 1 + getDepth(n + 1));
      let count = 0;
      export const step = () => {
        count = 1 - count;
      };
      export const isFound = () => [${first}, 1].some((n) => n === 0 || getDepth(n) > 0);
      export const isMissed = () => ![${first}, 1].every((n) => n !== 0 && getDepth(n) > 0);
    `;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource(0))).toEqual(["success", 2, 3]);
    });

    it("stops at the overflow where no element before it decides", async () => {
      const result = await checkModel(getSource(1));
      expect(result.status).toBe("error");
      expect(result.message).toContain("StackOverflowError");
    });
  });

  describe("stops find and findIndex before an element whose callback overflows the stack", () => {
    const getSource = (first: number) => `
      const getDepth = (n: number): number => (n === 0 ? 0 : 1 + getDepth(n + 1));
      const rows = [{ id: ${first} }, { id: 1 }];
      let count = 0;
      export const step = () => {
        count = 1 - count;
      };
      export const isFound = () => rows.find((row) => row.id === 0 || getDepth(row.id) > 0) === rows[0];
      export const isFirst = () => rows.findIndex((row) => row.id === 0 || getDepth(row.id) > 0) === 0;
      export const isAbsent = () =>
        [3, undefined].find((n) => n === undefined) === undefined &&
        rows.find((row) => row.id === 2) === undefined &&
        rows.findIndex((row) => row.id === 2) === -1;
    `;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource(0))).toEqual(["success", 2, 3]);
    });

    it("stops at the overflow where no element before it matches", async () => {
      const result = await checkModel(getSource(1));
      expect(result.status).toBe("error");
      expect(result.message).toContain("StackOverflowError");
    });
  });

  describe("runs ESNative's operators natively, as their TLA+ runs them", () => {
    const source = `
      let count = 0;
      export const step = () => {
        if (count < 1) count += 1;
      };
    `;
    const operators = String.raw`
PoolNumber(k, neg, i, m, e) == [type |-> "number", value |-> [k |-> k, neg |-> neg, i |-> i, m |-> m, e |-> e]]
PoolInt(i) == PoolNumber("int", i < 0, i, <<>>, 0)
PoolInts == {PoolInt(i) : i \in {0, 1, -1, 2, -2, 7, -7, 32767, -32767, 32768, -32768, 65535, 1073741823, -1073741823}}
PoolNumbers == PoolInts \cup {PoolNumber("nzero", TRUE, 0, <<>>, 0), PoolNumber("nan", FALSE, 0, <<>>, 0),
  PoolNumber("inf", FALSE, 0, <<>>, 0), PoolNumber("inf", TRUE, 0, <<>>, 0), PoolNumber("fin", FALSE, 0, <<1>>, -1)}
PoolStrings == {[type |-> "string", value |-> u] : u \in {<<>>, <<97>>, <<98>>, <<48>>, <<108, 101, 110, 103, 116, 104>>, <<115, 105, 122, 101>>}}
PoolPrimitives == PoolNumbers \cup PoolStrings \cup {[type |-> "undefined"], [type |-> "null"],
  [type |-> "boolean", value |-> TRUE], [type |-> "boolean", value |-> FALSE],
  [type |-> "bigint", value |-> [neg |-> FALSE, mag |-> <<>>]], [type |-> "bigint", value |-> [neg |-> FALSE, mag |-> <<3>>]]}
PoolComposites == {[type |-> "lobject", keys |-> <<>>, vals |-> <<>>],
  [type |-> "lobject", keys |-> <<<<97>>>>, vals |-> <<97>> :> PoolInt(1)],
  [type |-> "lobject", keys |-> <<<<97>>, <<98>>>>, vals |-> (<<97>> :> PoolInt(1)) @@ (<<98>> :> [type |-> "lobject", keys |-> <<>>, vals |-> <<>>])],
  [type |-> "lobject", keys |-> <<<<53>>, <<97>>>>, vals |-> (<<53>> :> PoolInt(1)) @@ (<<97>> :> PoolInt(2))],
  [type |-> "larray", elems |-> <<>>], [type |-> "larray", elems |-> <<PoolInt(1), PoolInt(0)>>],
  [type |-> "larray", elems |-> <<[type |-> "string", value |-> <<97>>], [type |-> "null"], PoolInt(2)>>],
  [type |-> "lset", elems |-> <<PoolInt(1)>>], [type |-> "lmap", keys |-> <<PoolInt(1)>>, vals |-> <<PoolInt(2)>>]}
PoolBail == [type |-> "bail"]
Pool == PoolPrimitives \cup PoolComposites \cup {PoolBail}
PoolKeys == {<<97>>, <<98>>, <<99>>, <<49>>, <<48, 49>>, <<108, 101, 110, 103, 116, 104>>, <<115, 105, 122, 101>>,
  <<116, 111, 83, 116, 114, 105, 110, 103>>, <<99, 111, 110, 115, 116, 114, 117, 99, 116, 111, 114>>}
PoolArithmetic == {"+", "-", "*", "/", "%", "**"}
PoolBitwise == {"&", "|", "^", "<<", ">>", ">>>"}
PoolRelations == {"<", ">", "<=", ">="}
PoolResults == {PoolBail, [type |-> "ok", m |-> 0, w |-> FALSE, v |-> PoolInt(1)]}
PoolIndices == {[type |-> "undefined"], PoolInt(-5), PoolInt(-1), PoolInt(0), PoolInt(1), PoolInt(5),
  PoolNumber("nan", FALSE, 0, <<>>, 0), PoolNumber("fin", FALSE, 0, <<1>>, -1), [type |-> "string", value |-> <<48>>]}
PoolLists == {<<>>, <<PoolInt(1)>>, <<PoolBail>>, <<PoolInt(1), PoolBail>>, <<[type |-> "null"], PoolInt(3)>>}
PoolSets == {[type |-> "lset", elems |-> <<>>], [type |-> "lset", elems |-> <<PoolInt(1)>>],
  [type |-> "lset", elems |-> <<PoolInt(2), PoolInt(1)>>],
  [type |-> "lset", elems |-> <<[type |-> "string", value |-> <<97>>], PoolInt(1), [type |-> "null"]>>],
  [type |-> "lset", elems |-> <<PoolNumber("nan", FALSE, 0, <<>>, 0), PoolInt(0)>>],
  [type |-> "lset", elems |-> <<PoolNumber("nzero", TRUE, 0, <<>>, 0)>>],
  [type |-> "lset", elems |-> <<[type |-> "larray", elems |-> <<>>]>>], [type |-> "larray", elems |-> <<>>]}
PoolSetMethods == {"union", "intersection", "difference", "symmetricDifference", "isSubsetOf",
  "isSupersetOf", "isDisjointFrom", "has"}
PoolCallbacks(c, F(_, _)) ==
  /\ c.type = "larray" => LResults(c.elems, F) = PlainLResults(c.elems, F)
  /\ LEvery(c, F) = PlainLEvery(c, F)
  /\ LSome(c, F) = PlainLSome(c, F)
  /\ LFind(c, F) = PlainLFind(c, F)
  /\ LFindIndex(c, F) = PlainLFindIndex(c, F)
  /\ LMap(c, F) = PlainLMap(c, F)
  /\ LFilter(c, F) = PlainLFilter(c, F)
PoolIntegers == {-IntLimit, 1 - IntLimit, -65537, -65536, -32768, -7, -1, 0, 1, 2, 3, 7, 14, 15, 16, 17, 29, 30, 31, 32, 33, 32767, 32768, 65535, 65536, 536870912, IntLimit - 1}
ASSUME \A a \in PoolIntegers, b \in PoolIntegers :
  /\ PlainAdd(a, b) = PlainPlainAdd(a, b)
  /\ PlainSub(a, b) = PlainPlainSub(a, b)
  /\ PlainMul(a, b) = PlainPlainMul(a, b)
  /\ PlainMod(a, b) = PlainPlainMod(a, b)
  /\ PlainFloorDiv(a, b) = PlainPlainFloorDiv(a, b)
  /\ PlainEqual(a, b) = PlainPlainEqual(a, b)
  /\ PlainLt(a, b) = PlainPlainLt(a, b)
  /\ PlainLe(a, b) = PlainPlainLe(a, b)
  /\ PlainGt(a, b) = PlainPlainGt(a, b)
  /\ PlainGe(a, b) = PlainPlainGe(a, b)
  /\ PlainAnd(a, b) = PlainPlainAnd(a, b)
  /\ PlainOr(a, b) = PlainPlainOr(a, b)
  /\ PlainXor(a, b) = PlainPlainXor(a, b)
  /\ PlainShiftLeft(a, b) = PlainPlainShiftLeft(a, b)
  /\ PlainShiftRight(a, b) = PlainPlainShiftRight(a, b)
  /\ PlainShiftRightZero(a, b) = PlainPlainShiftRightZero(a, b)
PoolIntegerLists == {<<>>, <<1>>, <<3, -IntLimit, 0>>}
PoolElements == {<<>>, <<IntV(4), Str(<<97>>), Undefined, IntV(-2), Num([k |-> "nan", neg |-> FALSE, i |-> 0, m |-> <<>>, e |-> 0])>>}
ASSUME \A b \in PoolIntegers :
  /\ \A list \in PoolIntegerLists : PlainEntry(list, b) = PlainPlainEntry(list, b)
  /\ \A list \in PoolElements : PlainElement(list, b) = PlainPlainElement(list, b)
ASSUME \A v \in Pool :
  /\ IsLComposite(v) = PlainIsLComposite(v)
  /\ LIsPrimitive(v) = PlainLIsPrimitive(v)
  /\ LNumber(v) = PlainLNumber(v)
  /\ LOwn(v) = PlainLOwn(v)
  /\ LTypeOf(v) = PlainLTypeOf(v)
  /\ LSpreadElems(v) = PlainLSpreadElems(v)
  /\ LSpreadElemsOwned(v) = PlainLSpreadElemsOwned(v)
  /\ \A d \in {-1, 1} : LIncrement(v, d) = PlainLIncrement(v, d)
  /\ LTruthy(v) = PlainLTruthy(v)
  /\ LNot(v) = PlainLNot(v)
  /\ \A k \in PoolKeys : LGet(v, k) = PlainLGet(v, k)
  /\ \A i \in Pool, n \in 0..3 : LIsIndex(v, i, n) = PlainLIsIndex(v, i, n)
  /\ \A i \in Pool : LIndex(v, i) = PlainLIndex(v, i)
  /\ \A b \in Pool, op \in PoolArithmetic : LArith(op, v, b) = PlainLArith(op, v, b)
  /\ \A b \in Pool, op \in PoolRelations : LRelation(op, v, b) = PlainLRelation(op, v, b)
  /\ \A b \in Pool : LStrict(v, b) = PlainLStrict(v, b)
  /\ \A o \in Pool, k \in PoolKeys : LPut(o, k, v) = PlainLPut(o, k, v)
  /\ \A c \in Pool, k \in Pool : LAssign(c, k, v) = PlainLAssign(c, k, v)
  /\ \A s \in PoolIndices, e \in PoolIndices : LSlice(v, s, e) = PlainLSlice(v, s, e)
  /\ PoolCallbacks(v, LAMBDA x, i : x)
  /\ PoolCallbacks(v, LAMBDA x, i : i)
  /\ PoolCallbacks(v, LAMBDA x, i : PoolBail)
  /\ PoolCallbacks(v, LAMBDA x, i : IF i = PoolInt(1) THEN PoolBail ELSE [type |-> "boolean", value |-> i = PoolInt(0)])
  /\ LSortBy(v, LAMBDA a, b : LArith("-", b, a)) = PlainLSortBy(v, LAMBDA a, b : PlainLArith("-", b, a))
  /\ LSortBy(v, LAMBDA a, b : PoolInt(0)) = PlainLSortBy(v, LAMBDA a, b : PoolInt(0))
  /\ LSortBy(v, LAMBDA a, b : PoolBail) = PlainLSortBy(v, LAMBDA a, b : PoolBail)
ASSUME \A ks \in {<<>>, <<<<97>>>>, <<<<97>>, <<98>>>>, <<<<98>>, <<97>>>>, <<<<97>>, <<97>>>>} :
  \A vs \in {<<>>, <<PoolInt(1)>>, <<PoolInt(1), PoolInt(2)>>, <<PoolInt(1), PoolBail>>} :
    LObject(ks, vs) = PlainLObject(ks, vs)
ASSUME \A a \in PoolNumbers, b \in PoolNumbers, op \in PoolBitwise : LArith(op, a, b) = PlainLArith(op, a, b)
PoolExtremes == PoolNumbers \cup {PoolBail, [type |-> "string", value |-> <<55>>], [type |-> "null"]}
ASSUME \A a \in PoolExtremes, b \in PoolExtremes, m \in {"min", "max"} :
  \A list \in {<<>>, <<a>>, <<a, b>>, <<PoolInt(1), a, b>>} : LExtreme(m, list) = PlainLExtreme(m, list)
PoolInherited == {<<98>>, <<45, 49>>, <<53>>}
PoolArrays == {[type |-> "larray", elems |-> elems] : elems \in {
  <<PoolInt(2), PoolInt(-7), PoolInt(1)>>, <<PoolInt(1), PoolInt(1), PoolInt(0), PoolInt(2)>>,
  <<PoolNumber("nzero", TRUE, 0, <<>>, 0), PoolInt(0), PoolNumber("fin", FALSE, 0, <<1>>, -1)>>,
  <<PoolNumber("inf", FALSE, 0, <<>>, 0), PoolInt(1)>>, <<PoolNumber("nan", FALSE, 0, <<>>, 0), PoolInt(1), PoolInt(0)>>,
  <<PoolInt(1), [type |-> "undefined"]>>, <<PoolInt(1), PoolBail>>}}
PoolSorts(c, F(_, _)) == LSortBy(c, F) = PlainLSortBy(c, F)
ASSUME \A c \in Pool \cup PoolArrays :
  /\ \A i \in Pool \cup PoolIndices : LRead(c, i, PoolInherited) = PlainLRead(c, i, PoolInherited)
  /\ PoolSorts(c, LAMBDA x, y : LArith("-", x, y))
  /\ PoolSorts(c, LAMBDA x, y : LArith("-", y, x))
  /\ PoolSorts(c, LAMBDA x, y : PoolInt(0))
  /\ PoolSorts(c, LAMBDA x, y : PoolInt(1))
  /\ PoolSorts(c, LAMBDA x, y : [type |-> "null"])
ASSUME \A c \in PoolSets, o \in PoolSets, m \in PoolSetMethods : LSetMethod(c, m, o) = PlainLSetMethod(c, m, o)
ASSUME \A r \in PoolResults : LValue(r) = PlainLValue(r)
ASSUME \A list \in PoolLists : LArray(list) = PlainLArray(list)
RECURSIVE PlainSetToSeq(_)
PlainSetToSeq(set) == IF set = {} THEN <<>> ELSE LET x == CHOOSE x \in set : TRUE IN <<x>> \o PlainSetToSeq(set \ {x})
ASSUME \A t \in {"", "a", "ab\n", "Z~ \t", "\\\""} : StringUnits(t) = [i \in 1..Len(t) |-> CharacterUnits[SubSeq(t, i, i)]]
ASSUME \A x \in SUBSET {"m1", "c1", "b"} : SetToSeq(x) = PlainSetToSeq(x)
ASSUME \A x \in {{3, 1, -2}, 1..4} : SetToSeq(x) = PlainSetToSeq(x)
ASSUME SetToSeq({{2}, {}, {1, 0}}) = PlainSetToSeq({{2}, {}, {1, 0}})
ASSUME SetToSeq({<<1>>, <<>>, <<0, 1>>}) = PlainSetToSeq({<<1>>, <<>>, <<0, 1>>})
RECURSIVE PlainKeyedValues(_, _)
PlainKeyedValues(keys, values) == IF keys = <<>> THEN <<>> ELSE (Head(keys) :> Head(values)) @@ PlainKeyedValues(Tail(keys), Tail(values))
PoolKeyLists == <<<<>>, <<<<97>>>>, <<<<98>>, <<97>>>>, <<<<97>>, <<98>>, <<97>>>>, <<<<99>>, <<>>, <<97, 98>>, <<98>>, <<99>>>>, <<"b", "a">>>>
ASSUME \A i \in DOMAIN PoolKeyLists : LET keys == PoolKeyLists[i] IN
  \A values \in {[j \in 1..Len(keys) |-> PoolInt(j)], [j \in 1..Len(keys) + 1 |-> PoolBail]} :
    /\ KeyedValues(keys, values) = PlainKeyedValues(keys, values)
    /\ ToString(KeyedValues(keys, values)) = ToString(PlainKeyedValues(keys, values))`;

    it("agrees with the TLA+ on every argument of the pool", async () => {
      const result = await checkModel(source, "spec.ts", "operators", undefined, operators);
      expect(result.message).toBeUndefined();
      expectCounts(result).toEqual(["deadlock", 2, 2]);
    });

    it("calls some's and every's callback on the elements that Node does", async () => {
      const falsy: [unknown, string][] = [
        [false, "False"],
        [0, "IntV(0)"],
        [-0, "Num(NegZero)"],
        [Number.NaN, "Num(NaN)"],
        ["", "Str(<<>>)"],
        [null, "Null"],
        [undefined, "Undefined"],
      ];
      const truthy: [unknown, string][] = [
        [true, "True"],
        [-1, "IntV(-1)"],
        [Infinity, "Num(PosInf)"],
        ["0", "Str(<<48>>)"],
        [[], "LArray(<<>>)"],
      ];
      const getAssumption = (
        operator: string,
        elements: string[],
        indexes: number[],
        result: string,
      ) =>
        `ASSUME /\\ TLCSet(1, <<>>)
          /\\ ${operator}([type |-> "larray", elems |-> <<${elements.join(", ")}>>], LAMBDA x, i : IF TLCSet(1, Append(TLCGet(1), i.value.i)) THEN x ELSE x) = ${result}
          /\\ TLCGet(1) = <<${indexes.join(", ")}>>`;
      const assumptions = [[], falsy, truthy, [...falsy, ...truthy], [...truthy, ...falsy]].flatMap(
        (elements) =>
          (["some", "every"] as const).map((method) => {
            const indexes: number[] = [];
            const result = elements[method]((element, index) => {
              indexes.push(index);
              return element[0];
            });
            return getAssumption(
              method === "some" ? "LSome" : "LEvery",
              elements.map((element) => element[1]),
              indexes,
              result ? "True" : "False",
            );
          }),
      );
      const bails = [
        getAssumption("LSome", ["False", "LBail", "True"], [0, 1], "LBail"),
        getAssumption("LSome", ["False", "True", "LBail"], [0, 1], "True"),
        getAssumption("LEvery", ["True", "LBail", "False"], [0, 1], "LBail"),
        getAssumption("LEvery", ["True", "False", "LBail"], [0, 1], "False"),
      ];
      const result = await checkModel(
        source,
        "spec.ts",
        "operators",
        undefined,
        [...assumptions, ...bails].join("\n"),
      );
      expect(result.message).toBeUndefined();
      expectCounts(result).toEqual(["deadlock", 2, 2]);
    });

    it("calls find's and findIndex's callback on the elements that Node does", async () => {
      const falsy: [unknown, string][] = [
        [false, "False"],
        [0, "IntV(0)"],
        [-0, "Num(NegZero)"],
        [Number.NaN, "Num(NaN)"],
        ["", "Str(<<>>)"],
        [null, "Null"],
        [undefined, "Undefined"],
      ];
      const truthy: [unknown, string][] = [
        [true, "True"],
        [-1, "IntV(-1)"],
        [Infinity, "Num(PosInf)"],
        ["0", "Str(<<48>>)"],
        [[], "LArray(<<>>)"],
      ];
      const getAssumption = (
        operator: string,
        elements: string[],
        indexes: number[],
        result: string,
      ) =>
        `ASSUME /\\ TLCSet(1, <<>>)
          /\\ ${operator}([type |-> "larray", elems |-> <<${elements.join(", ")}>>], LAMBDA x, i : IF TLCSet(1, Append(TLCGet(1), i.value.i)) THEN x ELSE x) = ${result}
          /\\ TLCGet(1) = <<${indexes.join(", ")}>>`;
      const assumptions = [[], falsy, truthy, [...falsy, ...truthy], [...truthy, ...falsy]].flatMap(
        (elements) => {
          const texts = elements.map((element) => element[1]);
          const indexes: number[] = [];
          const test = (element: [unknown, string], index: number) => {
            indexes.push(index);
            return element[0];
          };
          const found = elements.find(test)?.[1] ?? "Undefined";
          const visited = indexes.splice(0);
          const foundIndex = elements.findIndex(test);
          return [
            getAssumption("LFind", texts, visited, found),
            getAssumption("LFindIndex", texts, indexes, `IntV(${foundIndex})`),
          ];
        },
      );
      const bails = [
        getAssumption("LFind", ["False", "LBail", "True"], [0, 1], "LBail"),
        getAssumption("LFind", ["False", "True", "LBail"], [0, 1], "True"),
        getAssumption("LFindIndex", ["False", "LBail", "True"], [0, 1], "LBail"),
        getAssumption("LFindIndex", ["False", "True", "LBail"], [0, 1], "IntV(1)"),
      ];
      const result = await checkModel(
        source,
        "spec.ts",
        "operators",
        undefined,
        [...assumptions, ...bails].join("\n"),
      );
      expect(result.message).toBeUndefined();
      expectCounts(result).toEqual(["deadlock", 2, 2]);
    });

    it("tells a TLA+ that gives another result", async () => {
      const result = await checkModel(
        source,
        "spec.ts",
        "operators",
        ["[] OTHER -> PlainLBail\n\\* The names", '[] OTHER -> [type |-> "other"]\n\\* The names'],
        operators,
      );
      expect(result.status).toBe("assumption-violation");
    });

    it("tells a KeyedValues whose TLA+ keeps a key's last value", async () => {
      const result = await checkModel(
        source,
        "spec.ts",
        "operators",
        undefined,
        operators.replace(
          "(Head(keys) :> Head(values)) @@ PlainKeyedValues(Tail(keys), Tail(values))",
          "PlainKeyedValues(Tail(keys), Tail(values)) @@ (Head(keys) :> Head(values))",
        ),
      );
      expect(result.status).toBe("assumption-violation");
    });

    it("tells a Set method whose TLA+ gives another result", async () => {
      const result = await checkModel(
        source,
        "spec.ts",
        "operators",
        ['[] m = "isDisjointFrom" -> Bool(~\\E', '[] m = "isDisjointFrom" -> Bool(\\E'],
        operators,
      );
      expect(result.status).toBe("assumption-violation");
    });
  });

  describe("checks an invariant that reads no state in a lowered model's start state", () => {
    const getSource = (floor: number) => `
      let count = 0;
      export const step = () => {
        count = 1 - count;
      };
      export const isLikeJavaScript = () =>
        Math.trunc(-7 / 2) === -3 && Math.floor(-7 / 2) === ${floor} && \`\${"a"}-\${1}\` === "a-1";
    `;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource(-4))).toEqual(["success", 2, 3]);
    });

    it("rejects another result", async () => {
      expect((await checkModel(getSource(-3))).status).toBe("invariant-violation");
    });
  });

  describe("calls a check that today's compiler names apart from a result in its body", () => {
    const getSource = (expected: string) => `
      const flip = function (body: (a: number, b: number) => number) {
        const held = body;
        return (a: number, b: number) => held(b, a);
      };
      export const minus = flip((self: number, that: number) => self - that);
      export const run = (value: 1 | 2) => {
        const result = minus(value, 10);
        if (result !== ${expected}) throw new Error("result " + result);
        return result;
      };
    `;

    it("agrees with Node", async () => {
      expectCounts(await checkModel(getSource("10 - value"))).toEqual(["success", 0, 0]);
    });

    it("rejects another result", async () => {
      expect((await checkModel(getSource("value - 10"))).message).toContain('"result 9"');
    });
  });

  describe("checks a model up to the permutations of a type whose values no step tells apart", () => {
    it("keeps the symmetry of the resources where the program names a client, as TLC does", async () => {
      const source = `
        type Client = "c1" | "c2";
        type Resource = "r1" | "r2";
        export const stop = () => process.exit();
        let held: Resource | undefined = undefined;
        let by: Client | undefined = undefined;
        export const take = (client: Client, resource: Resource) => {
          if (held !== undefined) return;
          held = resource;
          by = client === "c1" ? "c1" : client;
        };
      `;
      expectCounts(await checkModel(source)).toEqual(["success", 3, 5]);
    });

    it.each([
      ["names a value", '"a" | "b"', 'first !== "b"'],
      ["reads a value's text", '"a" | "bb"', "first.length === 1"],
      ["compares a value", '"a" | "c"', 'first > "b"'],
      ["spreads a value", '"a" | "bb"', "[...first].length === 1"],
      ["formats a value", '"a" | "bb"', "`${first}`.length === 1"],
      ["calls a function on a value", '"a" | "b"', "Number.parseInt(first, 36) !== 11"],
    ])(
      "finds the violation where the program %s, which a symmetry would skip",
      async (_value, type, condition) => {
        const source = `
          type Name = ${type};
          export const stop = () => process.exit();
          let first: Name | undefined = undefined;
          export const pick = (name: Name) => {
            if (first !== undefined) return;
            first = name;
          };
          export const isFirst = () => first === undefined || ${condition};
        `;
        expect((await checkModel(source)).status).toBe("invariant-violation");
      },
    );

    it("checks every state of a model with a temporal property, which TLC can't reduce", async () => {
      const source = `
        import { TLA } from "tla";
        type Name = "a" | "b";
        export const stop = () => process.exit();
        let first: Name | undefined = undefined;
        export const pick = (name: Name) => {
          if (first !== undefined) return;
          first = name;
        };
        TLA.fair(pick);
        export const isPicked = TLA.eventually(() => first !== undefined);
      `;
      const result = await checkModel(source);
      expect([result.status, result.distinct]).toEqual(["success", 3]);
    });
  });

  describe("checks the port of SimpleAllocator.tla under the symmetry it finds, as tla-ts checks the original", () => {
    const directory = join(import.meta.dirname, "../fixtures/typescript/simple-allocator");
    const path = join(directory, "simple-allocator.ts");
    const source = readFileSync(path, "utf8");

    it("finds the original's states, one for each permutation of clients and resources", async () => {
      const original = await check({
        source: readFileSync(join(directory, "SimpleAllocator.tla"), "utf8"),
        config: readFileSync(join(directory, "SimpleAllocator.cfg"), "utf8"),
      });
      expect([original.status, original.distinctStates, original.generatedStates]).toEqual([
        "success",
        50,
        226,
      ]);
      expectCounts(await checkModel(source, path)).toEqual(["success", 50, 226]);
    });

    it("finds the violation of ResourceMutex where a client takes a resource another holds", async () => {
      const result = await checkModel(source.replace(" || !given.isDisjointFrom(taken)", ""), path);
      expect(result.message).toContain(
        '"checkMutex throws: two clients hold a resource (arguments <<\\"c2\\", \\"c1\\">>, at ',
      );
      expect(result.message).toContain('simple-allocator.ts:32)"');
    });
  });

  describe("keeps a const object that a step changes through another name as state", () => {
    const list = "const rows = [{ left: 2 }, { left: 2 }];";
    const map = "const rows = new Map([[0, { left: 2 }], [1, { left: 2 }]]);";
    const change = "if (row.left === 0) process.exit();\nrow.left -= 1;";

    it.each([
      ["an element", list, `const row = rows[key];\n${change}`],
      ["an element of let", list, `let row = rows[key];\n${change}`],
      ["a Map's value", map, `const row = rows.get(key)!;\n${change}`],
      [
        "a found element",
        list,
        `const row = rows.find((_row, index) => index === key)!;\n${change}`,
      ],
      [
        "a destructured element",
        list,
        `const [first, second] = rows;\nconst row = key === 0 ? first : second;\n${change}`,
      ],
      [
        "a parameter",
        `${list}\nconst take = (row: { left: number }) => {\n${change}\n};`,
        "take(rows[key]);",
      ],
      [
        "a call's result",
        map,
        "if (rows.get(key)!.left === 0) process.exit();\nrows.get(key)!.left -= 1;",
      ],
      [
        "what a function returns",
        `${list}\nconst getRow = (index: number) => {\nconst row = rows[index];\nif (!row) throw new Error("no row");\nreturn row;\n};`,
        "if (getRow(key).left === 0) process.exit();\ngetRow(key).left -= 1;",
      ],
      [
        "a parameter that a function returns, twice",
        `${list}\nconst keep = <T>(row: T) => row;\nconst getRow = (index: number) => {\nconst pick = () => rows[index];\nreturn keep(keep(pick()));\n};`,
        `const row = getRow(key);\n${change}`,
      ],
      [
        "what a recursive function returns",
        `${list}\nconst getRow = (from: { left: number }[], index: number): { left: number } =>\nindex === 0 ? from[0] : getRow(from.slice(1), index - 1);`,
        `const row = getRow(rows, key);\n${change}`,
      ],
    ])("through %s", async (_name, state, body) => {
      const result = await checkModel(
        `${state}\nexport const step = (key: 0 | 1) => {\n${body}\n};\n`,
      );
      expectCounts(result).toEqual(["success", 9, 19]);
    });

    it("through what an async function returns", async () => {
      const result = await checkModel(
        `${list}\nconst getRow = async (index: number) => rows[index];\nexport const step = async (key: 0 | 1) => {\nconst row = await getRow(key);\n${change}\n};\n`,
      );
      expectCounts(result).toEqual(["success", 9, 19]);
    });

    it.each([
      ["for...of", list, "rows[0]", "for (const row of rows) row.left -= 1;"],
      ["forEach", list, "rows[0]", "rows.forEach((row) => { row.left -= 1; });"],
      ["a Map's values", map, "rows.get(0)!", "for (const row of rows.values()) row.left -= 1;"],
    ])("in %s", async (_name, state, first, body) => {
      const result = await checkModel(
        `${state}\nexport const step = () => {\nif (${first}.left === 0) process.exit();\n${body}\n};\n`,
      );
      expectCounts(result).toEqual(["success", 3, 4]);
    });

    it.each([
      ["Object.assign", "Object.assign(row, { left: row.left - 1 });", 3, 4],
      ["delete", "delete row.left;", 2, 3],
    ])("with %s", async (_name, body, distinct, generated) => {
      const result = await checkModel(
        `const row: { left?: number } = { left: 2 };\nexport const step = () => {\nif (!row.left) process.exit();\n${body}\n};\n`,
      );
      expectCounts(result).toEqual(["success", distinct, generated]);
    });

    it("shows the object in a trace of a step that returns a value", async () => {
      const result = await checkModel(`${list}
        export const step = (key: 0 | 1): number => {
          const row = rows[key];
          if (row.left > 0) row.left -= 1;
          return row.left;
        };
        export const isPositive = () => rows.every((row) => row.left > 0);
      `);
      expect(result.status).toBe("invariant-violation");
      expect(result.trace).toEqual([
        { rows: "<<[left |-> 2], [left |-> 2]>>" },
        { rows: "<<[left |-> 1], [left |-> 2]>>" },
        { rows: "<<[left |-> 0], [left |-> 2]>>" },
      ]);
    });

    it.each([
      [
        "reduce",
        "rows.reduce((all, row) => { all.sum += row.left; return all; }, { sum: 0 }).sum === 4",
      ],
      [
        "a rest pattern",
        "(({ ...copy }) => { copy.left = 0; return rows[0].left === 2; })(rows[0])",
      ],
      ["slice", "rows.slice().reverse().length === 2"],
      ["filter", "rows.filter((row) => row.left > 0).sort().length === 2"],
      ["a new Set", "[new Set(rows)].every((copy) => copy.delete(rows[0]) && rows.length === 2)"],
      ["a function's parameter", "getSame(rows.slice()).reverse().length === 2"],
    ])("lets an invariant change a copy from %s", async (_name, value) => {
      const result = await checkModel(`${list}
        const getSame = <T>(value: T) => value;
        let turns = 0;
        export const step = () => {
          if (turns === 2) process.exit();
          turns += 1;
        };
        export const isKept = () => ${value};
      `);
      expectCounts(result).toEqual(["success", 3, 4]);
    });
  });

  describe("ends the program where an action calls process.exit", () => {
    const getSource = (finish: string) => `
      let phase: "paying" | "paid" | "failed" = "paying";
      export const pay = () => {
        if (phase !== "paying") return;
        phase = "paid";
      };
      export const decline = () => {
        if (phase !== "paying") return;
        phase = "failed";
      };
      export const finish = () => {
        if (phase === "paying") return;
        ${finish}
      };
    `;

    it("checks a model that exits in every end state, as @terminating did", async () => {
      expectCounts(await checkModel(getSource("process.exit();"))).toEqual(["success", 3, 5]);
    });

    it("reports a deadlock where no action exits", async () => {
      const result = await checkModel(getSource(`if (phase === "paid") process.exit(0);`));
      expect([...getCounts(result), result.trace]).toEqual([
        "deadlock",
        3,
        4,
        [{ phase: '"paying"' }, { phase: '"failed"' }],
      ]);
    });

    it("runs neither the catch nor the finally of a try", async () => {
      const source = getSource(`try {
          process.exit(0);
        } catch {
          phase = "paying";
        } finally {
          phase = "paying";
        }`);
      expectCounts(await checkModel(source)).toEqual(["success", 3, 5]);
    });

    it("runs no code after an async function that exits", async () => {
      const source = getSource(`void (async () => process.exit(0))();
        phase = "paying";`);
      expectCounts(await checkModel(source)).toEqual(["success", 3, 5]);
    });

    it("runs no job after the job that exits", async () => {
      const source = getSource(`void (async () => {
          await null;
          process.exit(0);
        })();
        void Promise.resolve().then(() => {
          phase = "paying";
        });`);
      expectCounts(await checkModel(source)).toEqual(["success", 3, 5]);
    });

    it("stops where an action exits with a code other than 0", async () => {
      const result = await checkModel(getSource(`process.exit(phase === "paid" ? 0 : 1);`));
      expect(result.message).toContain('"the program exits with code 1"');
    });

    it("stops where an action changes the state and then exits", async () => {
      const result = await checkModel(getSource(`phase = "paying";\nprocess.exit(0);`));
      expect(result.message).toContain(
        '"tla-ts can\'t model an action that changes the state and then calls process.exit"',
      );
    });

    it("stops where a check exits", async () => {
      const result = await checkModel(`
        let count = 0;
        export const step = () => {
          if (count < 2) count++;
        };
        export const isSmall = () => {
          if (count === 2) process.exit(0);
          return true;
        };
      `);
      expect(result.message).toContain('"tla-ts can\'t check a function that calls process.exit"');
    });

    it("skips the starts where the module exits as it loads", async () => {
      const result = await checkModel(`
        export const stop = () => process.exit();
        let count!: 0 | 1 | 2;
        if (count === 2) process.exit();
        let other = 0;
        export const step = () => {
          if (count === 0) return;
          count -= 1;
        };
      `);
      expectCounts(result).toEqual(["success", 2, 3]);
    });

    it("exits where the module loads, before later bindings change the state", async () => {
      const result = await checkModel(`
        export const stop = () => process.exit();
        let count = 0;
        if (count === 1) process.exit();
        let moved = (count = 1);
        export const step = () => {
          if (count === 1) return;
          count = 1;
        };
      `);
      expectCounts(result).toEqual(["success", 1, 1]);
    });

    it("stops where the module exits through a function it hasn't declared yet", async () => {
      const result = await checkModel(`
        let count!: 0 | 1;
        if (isLarge()) process.exit();
        const isLarge = () => count === 1;
        export const step = () => {
          if (count === 1) count = 0;
        };
      `);
      expect(result.message).toContain("\"Cannot access 'isLarge' before initialization\"");
    });

    it("stops where the module exits with a code other than 0 as it loads", async () => {
      const result = await checkModel(`
        let count!: 0 | 1;
        if (count === 1) process.exit(1);
        export const step = () => {
          if (count === 1) count = 0;
        };
      `);
      expect(result.message).toContain('"the program exits with code 1"');
    });

    it("asks to remove @noDeadlock", async () => {
      const result = await checkModel(`/** @noDeadlock */\n${getSource("return;")}`);
      expect(result.message).toContain(
        "Remove @noDeadlock: export an action that only calls process.exit(), so the model may stop in any state",
      );
    });

    it.each([
      ["postcondition", "Remove @postcondition: tla-ts doesn't check a function after the search"],
    ])("asks to remove @%s", async (tag, message) => {
      const result = await checkModel(
        getSource("return;").replace(
          "export const finish",
          `/** @${tag} */\nexport const isPaying = () => phase === "paying";\nexport const finish`,
        ),
      );
      expect(result.message).toContain(message);
    });

    it("asks to remove @initially", async () => {
      const result = await checkModel(
        getSource("return;").replace(
          "export const finish",
          '/** @initially */\nexport const isPaying = () => phase === "paying";\nexport const finish',
        ),
      );
      expect(result.message).toContain(
        "Remove @initially: call process.exit() at the top level where the model may not start",
      );
    });

    it("asks to remove @terminating", async () => {
      const result = await checkModel(
        getSource("return;").replace(
          "export const finish",
          '/** @terminating */\nexport const isFinished = () => phase !== "paying";\nexport const finish',
        ),
      );
      expect(result.message).toContain(
        "Remove @terminating: call process.exit() in an action where the model may stop",
      );
    });
  });

  describe("runs owned self-replacement, loops, general sort, and pure imports natively", () => {
    it("self-replaces an array of objects with spread, filter, slice, and object spread natively", async () => {
      const source = `
        type Run = { status: "ok" | "fail"; meta: { tag: string } };
        let runs: Run[] = [];
        let summary: { count: number; nested: { label: string } } = { count: 0, nested: { label: "a" } };

        export const add = (status: "ok" | "fail") => {
          if (runs.length >= 2 || summary.count >= 2) return;
          runs = [...runs, { status, meta: { tag: status } }];
          summary = { ...summary, count: summary.count + 1 };
        };

        export const dropOldest = () => {
          if (runs.length === 0) return;
          runs = runs.slice(1);
        };

        export const keepFails = () => {
          runs = runs.filter((r) => r.status === "fail");
        };

        export const pushBounded = (status: "ok" | "fail") => {
          if (runs.length < 2 || summary.count >= 3) return;
          runs = [...runs.slice(1), { status, meta: { tag: status } }];
          summary = { ...summary, count: summary.count + 1 };
        };

        export const ok = () => runs.length <= 2 && summary.nested.label === "a";
      `;
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.message).toBeUndefined();
      expect(result.status).toBe("success");
      expect(result.code).toContain("LSpreadElemsOwned");
      expect(result.code).toContain("LSpreadOwned");
      expect(result.code).toContain("LObject(");
    });

    it("bails cleanly on aliased spreads and post-mutation reads", async () => {
      const dupSpread = await checkModel(
        `
        let runs: { a: number }[] = [{ a: 1 }];
        export const dup = () => {
          if (runs.length >= 2) return;
          runs = [...runs, ...runs];
        };
        export const ok = () => runs.length <= 2;
      `,
        "spec.ts",
        "native",
      );
      expect(dupSpread.message).toContain("an object that two places hold");

      const crossCopy = await checkModel(
        `
        let runs: { a: number }[] = [{ a: 1 }];
        let other: { a: number }[] = [];
        export const copy = () => {
          if (other.length > 0) return;
          other = [...runs, { a: 2 }];
        };
        export const ok = () => other.length <= 2;
      `,
        "spec.ts",
        "native",
      );
      expect(crossCopy.message).toContain("an object that two places hold");

      const postMutate = await checkModel(
        `
        let runs: { x: number }[] = [{ x: 1 }];
        let seen = 0;
        export const mutate = () => {
          if (seen > 0) return;
          const prev = runs;
          runs = [...runs, { x: 2 }];
          runs[0].x = 9;
          seen = prev[0].x;
        };
        export const ok = () => seen === 0 || seen === 9;
      `,
        "spec.ts",
        "native",
      );
      expect(postMutate.message).toBeUndefined();
      expectCounts(postMutate).toEqual(["deadlock", 2, 2]);
    });

    it("runs failureStreak (map, sort comparator, for..of destructuring, break/continue, typeof, missing prop) natively", async () => {
      const source = `
        const RESTART_KEY = "serverRestarted";
        const NOTICE_EVERY = 5;
        type Run = {
          startedAt: number;
          status: "completed" | "failed" | "timed_out";
          trigger: "scheduled" | "manual";
          errorReasonMessage?: Array<string | { key: string }>;
        };
        function unattended(trigger: Run["trigger"]): boolean {
          return trigger === "scheduled";
        }
        function cutByRestart(run: Run): boolean {
          return (run.errorReasonMessage ?? []).some(
            (part) => typeof part !== "string" && part.key === RESTART_KEY,
          );
        }
        function failureStreak(runs: readonly Run[]): number {
          const newestFirst = runs
            .map((run, index) => ({ run, index }))
            .sort((a, b) => b.run.startedAt - a.run.startedAt || b.index - a.index);
          let streak = 0;
          for (const { run } of newestFirst) {
            if (run.status === "completed") break;
            if (run.status !== "failed" && run.status !== "timed_out") continue;
            if (!unattended(run.trigger)) continue;
            if (cutByRestart(run)) continue;
            streak++;
          }
          return streak;
        }
        function noticeDue(streak: number): boolean {
          return streak >= 1 && (streak - 1) % NOTICE_EVERY === 0;
        }
        let runs: Run[] = [];
        let sinceOk = 0;
        let noticeOk = true;
        export const endRun = (trigger: "scheduled" | "manual", status: "completed" | "failed") => {
          if (runs.length >= 3) return;
          runs = [...runs, { startedAt: runs.length, status, trigger }];
          if (status === "completed") {
            sinceOk = 0;
            noticeOk = true;
            return;
          }
          if (trigger === "manual") {
            noticeOk = true;
            return;
          }
          sinceOk = sinceOk + 1;
          noticeOk = noticeDue(failureStreak(runs)) === (sinceOk === 1 || sinceOk === 6);
        };
        export const ok = () => noticeOk;
      `;
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.message).toBeUndefined();
      expectCounts(result).toEqual(["deadlock", 85, 85]);
      expect(result.code).toContain("LSortBy(");
      expect(result.code).toContain("LTypeOf(");
      expect(result.code).toContain("nvLoop");
    });

    it("handles Object.prototype keys, >= 8 element sort, and inconsistent comparators identically to JS.tla", async () => {
      const source = `
        let items: { k: number; id: number }[] = [
          { k: 2, id: 0 },
          { k: 1, id: 1 },
          { k: 2, id: 2 },
          { k: 0, id: 3 },
          { k: 1, id: 4 },
          { k: 0, id: 5 },
          { k: 2, id: 6 },
          { k: 1, id: 7 },
        ];
        let protoOk = true;
        let sortOk = true;
        export const step = (k: 0 | 1) => {
          if (items.length >= 9) return;
          items = [...items, { k, id: items.length }];
          const first = items[0] as unknown as { toString?: unknown; missing?: unknown };
          protoOk = typeof first.toString === "function" && first.missing === undefined;
          const sorted = items.map((x) => x).sort((a, b) => a.k - b.k);
          let monotonic = true;
          for (const x of sorted) {
            if (x.k < 0) {
              monotonic = false;
              break;
            }
          }
          const nanSorted = items.map((x) => x.k).sort(() => Number.NaN);
          sortOk = monotonic && nanSorted.length === items.length;
        };
        export const ok = () => protoOk && sortOk;
      `;
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.message).toBeUndefined();
      expectCounts(result).toEqual(["deadlock", 3, 3]);
    });

    it("lowers and natively compiles a model importing pure helpers, while keeping stateful imports unlowered", async () => {
      const dir = mkdtempSync(join(tmpdir(), "tla-ts-pure-import-"));
      try {
        writeFileSync(
          join(dir, "pure-helper.ts"),
          `
          const LIMIT = 2;
          export type Entry = { status: "ok" | "fail"; at: number };
          function isFail(entry: Entry): boolean {
            return entry.status === "fail";
          }
          export function failStreak(entries: readonly Entry[]): number {
            const ordered = entries
              .map((e, index) => ({ e, index }))
              .sort((a, b) => b.e.at - a.e.at || b.index - a.index);
            let n = 0;
            for (const { e } of ordered) {
              if (!isFail(e)) break;
              n++;
            }
            return n;
          }
          export function atLimit(n: number): boolean {
            return n >= LIMIT;
          }
        `,
        );
        const pureModel = `
          import { failStreak as streak, atLimit as hitLimit, type Entry } from "./pure-helper.ts";
          let entries: Entry[] = [];
          let alerted = false;
          export const add = (status: "ok" | "fail") => {
            if (entries.length >= 3) return;
            entries = [...entries, { status, at: entries.length }];
            alerted = hitLimit(streak(entries));
          };
          export const ok = () => entries.length <= 3 && (alerted === false || entries.length >= 2);
        `;
        const pureResult = await checkModel(pureModel, join(dir, "model.ts"), "native");
        expect(pureResult.message).toBeUndefined();
        expectCounts(pureResult).toEqual(["deadlock", 15, 15]);
        expect(pureResult.code).toContain("ModelRawEnv");
        expect(pureResult.code).toContain("NativeStep");

        writeFileSync(
          join(dir, "stateful-helper.ts"),
          `
          let calls = 0;
          export function bump(): number {
            calls += 1;
            return calls;
          }
        `,
        );
        const statefulModel = `
          import { bump } from "./stateful-helper.ts";
          let last = 0;
          export const step = () => {
            if (last >= 2) return;
            last = bump();
          };
          export const ok = () => last <= 2;
        `;
        const statefulResult = await checkModel(
          statefulModel,
          join(dir, "stateful.ts"),
          "canonical",
        );
        expect(statefulResult.message).toBeUndefined();
        expectCounts(statefulResult).toEqual(["deadlock", 3, 3]);
        expect(statefulResult.code).not.toContain("ModelRawEnv");

        writeFileSync(
          join(dir, "side-effect-type.ts"),
          `
          export type Tag = "a" | "b";
          let booted = 0;
          booted += 1;
        `,
        );
        const inlineTypeImportModel = `
          import { type Tag } from "./side-effect-type.ts";
          let tag: Tag = "a";
          export const flip = () => {
            if (tag === "b") return;
            tag = "b";
          };
          export const ok = () => tag === "a" || tag === "b";
        `;
        const inlineTypeResult = await checkModel(
          inlineTypeImportModel,
          join(dir, "inline-type.ts"),
          "canonical",
        );
        expect(inlineTypeResult.message).toBeUndefined();
        expectCounts(inlineTypeResult).toEqual(["deadlock", 2, 2]);
        expect(inlineTypeResult.code).toContain("ModelRawEnv");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });

    it("preserves lexical shadowing, callback outer-let mutation, nested loops, and top-level Object.prototype mutation", async () => {
      const shadowed = await checkModel(
        `
        let result = 0;
        export const run = () => {
          if (result !== 0) return;
          let x = 1;
          {
            let x = 10;
            x++;
          }
          let y = 0;
          const mapped = [1, 2, 3].map((v) => {
            y++;
            return v + y;
          });
          result = x * 100 + y * 10 + mapped[2];
        };
        export const ok = () => result === 0 || result === 136;
      `,
        "spec.ts",
        "native",
      );
      expect(shadowed.message).toBeUndefined();
      expectCounts(shadowed).toEqual(["deadlock", 2, 2]);

      const nestedLoop = await checkModel(
        `
        let total = 0;
        export const run = () => {
          if (total !== 0) return;
          let sum = 0;
          let outerCount = 0;
          for (const row of [[1, 2, 3], [4, 5, 6]]) {
            outerCount++;
            for (const cell of row) {
              if (cell === 2) break;
              if (cell === 4) continue;
              sum += cell;
            }
          }
          total = outerCount * 100 + sum;
        };
        export const ok = () => total === 0 || total === 212;
      `,
        "spec.ts",
        "native",
      );
      expect(nestedLoop.message).toBeUndefined();
      expectCounts(nestedLoop).toEqual(["deadlock", 2, 2]);
      expect(nestedLoop.code).toContain("nvLoop");

      const protoTemp = await checkModel(
        `
        let obj: { extra?: number } = {};
        let seen = 0;
        export const read = () => {
          if (seen !== 0) return;
          const proto = Object.prototype as unknown as { extra?: number };
          proto.extra = 42;
          seen = obj.extra ?? 0;
          delete proto.extra;
        };
        export const ok = () => seen === 0 || seen === 42;
      `,
        "spec.ts",
        "native",
      );
      expect(protoTemp.message).toBeUndefined();
      expectCounts(protoTemp).toEqual(["deadlock", 2, 2]);

      const impureShallowForOf = await checkModel(
        `
        let runs: { x: number }[] = [{ x: 1 }, { x: 2 }];
        let seen = 0;
        export const mutate = () => {
          if (seen !== 0) return;
          for (const r of runs.slice()) {
            runs[0].x = 9;
            seen += r.x;
          }
        };
        export const ok = () => seen === 0 || seen === 11;
      `,
        "spec.ts",
        "native",
      );
      expect(impureShallowForOf.message).toBeUndefined();
      expectCounts(impureShallowForOf).toEqual(["deadlock", 2, 2]);
    });
  });

  describe("lowers a model whose imports reach only pure code, as JS.tla and Node run it", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-reached-imports-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    writeFileSync(join(directory, "package.json"), '{ "type": "module" }');
    const write = (name: string, text: string) => {
      const path = join(directory, name);
      writeFileSync(path, text);
      return path;
    };
    write(
      "state.ts",
      `let calls = 0;\nexport const count = (size: number) => {\n  calls += 1;\n  return size + calls;\n};\n`,
    );
    write(
      "zones.ts",
      `import { count } from "./state.ts";
const formats = new Map<string, Intl.DateTimeFormat>();
let last = "";
export const getFormat = (zone: string) => {
  try {
    last = zone;
    return formats.get(zone);
  } catch {
    return count(last.length);
  }
};
export class Zone {
  static first = new Date(0);
}
`,
    );
    write("patch.ts", `Math.max = () => 3;\nexport const patched = true;\n`);
    write(
      "cycle.ts",
      `import { count } from "./state.ts";\nimport { grow } from "./cyclic.ts";\nexport const back = (size: number): number => (size < 0 ? grow(size) : count(size));\n`,
    );
    const body = `let size = 0;
let sizes: { size: number }[] = [];
export const step = () => {
  if (sizes.length >= 4) return;
  size = grow(size);
  sizes = [...sizes, { size }];
};
export const isGrowing = () => sizes.every((item) => item.size <= size);
`;
    const checkInNode = async (library: string) => {
      const explored = await exploreInNode(
        `${library.replace(/^import .*\n/gm, "").replaceAll("export ", "")}${body}`,
        "spec.ts",
      );
      expect(explored.error).toBeUndefined();
      return [explored.status, explored.distinctStates, explored.generatedStates];
    };
    const source = (name: string) => `import { grow } from "./${name}";\n${body}`;

    write(
      "mixed.ts",
      `import { getFormat, Zone } from "./zones.ts";
let shown = 0;
const cache = new Map<string, number>();
const STEP = 1;
export const show = (zone: string) => {
  shown += 1;
  cache.set(zone, shown);
  return [getFormat(zone), Zone.first];
};
const add = (left: number, right: number) => left + right;
export const grow = (size: number) => add(size, STEP);
`,
    );
    const counted = ["deadlock", 5, 5];

    it("runs a function whose module holds state, and imports more, that the model can't reach", async () => {
      expect(await checkInNode("const grow = (size: number) => size + 1;\n")).toEqual(counted);
      const path = write("mixed-model.ts", source("mixed.ts"));
      for (const mode of ["native", "lowered", "compared"] as const) {
        expectCounts(await checkModel(source("mixed.ts"), path, mode)).toEqual(counted);
      }
    });

    it("runs that function natively", async () => {
      const path = write("mixed-native.ts", source("mixed.ts"));
      const result = await checkModel(source("mixed.ts"), path, "canonical", [
        "ModelState(m) ==\n",
        'ModelState(m) ==\n  IF m.size = IntV(1) THEN Assert(FALSE, "the step runs on JS.tla") ELSE\n',
      ]);
      expectCounts(result).toEqual(counted);
    });

    it("lowers a model that imports, and never calls, a function that changes its module's state", async () => {
      write(
        "unused.ts",
        `let calls = 0;\nexport const call = () => {\n  calls += 1;\n  return calls;\n};\nexport const grow = (size: number) => size + 1;\n`,
      );
      const text = `import { call, grow } from "./unused.ts";\n${body}`;
      const result = await checkModel(text, write("unused-model.ts", text), "native");
      expectCounts(result).toEqual(counted);
      expect(result.code).toContain("ModelRawEnv");
    });

    it("lowers a model whose host adds process, though the host changes the global object", async () => {
      write("exiting.ts", "export const grow = (size: number) => size + 1;\n");
      const text = `${source("exiting.ts")}export const end = () => {\n  if (size === 4) process.exit(0);\n};\n`;
      const result = await checkModel(text, write("exiting-model.ts", text), "native");
      expectCounts(result).toEqual(["success", 5, 6]);
      expect(result.code).toContain("ModelRawEnv");
    });

    it("lowers a model that imports a module, which imports Node's util for a call that never runs", async () => {
      write(
        "formatting.ts",
        `import { format } from "node:util";\nexport const grow = (size: number) => size + 1;\nexport const fail = (name: string) => new Error(format("no %s", name));\n`,
      );
      const text = source("formatting.ts");
      const result = await checkModel(text, write("formatting-model.ts", text), "native");
      expectCounts(result).toEqual(counted);
      expect(result.code).toContain("ModelRawEnv");
    });

    const plain = "export function grow(size: number) {\n  return size + 1;\n}\n";
    it.each([
      ["assigns the function", `${plain}grow = (size) => size + 3;\n`],
      [
        "assigns the function in a call",
        `${plain}const setUp = () => {\n  [grow] = [(size: number) => size + 3];\n};\nsetUp();\n`,
      ],
      ["assigns the function in a loop", `${plain}for (grow of [(size: number) => size + 3]);\n`],
      ["assigns the function in eval", `${plain}eval("grow = (size) => size + 3");\n`],
      [
        "assigns a function that the function calls",
        "function add(size: number) {\n  return size + 1;\n}\nadd = (size) => size + 3;\nexport const grow = (size: number) => add(size);\n",
      ],
      [
        "changes an object",
        "const total = { calls: 0 };\nexport const grow = (size: number) => {\n  total.calls += 1;\n  return size + total.calls;\n};\n",
      ],
    ])("runs the function on JS.tla where its module %s", async (_title, library) => {
      write("reached.ts", library);
      const path = write("reached-model.ts", source("reached.ts"));
      const result = await checkModel(source("reached.ts"), path);
      expectCounts(result).toEqual(await checkInNode(library));
      expect(result.code).not.toContain("ModelRawEnv");
    });

    it.each([
      [
        "declares its own Math",
        "const Math = { max: (size: number, _least: number) => size + 2 };\nexport const grow = (size: number) => Math.max(size, 1);\n",
      ],
      [
        "names a function expression as another function",
        "const add = (size: number) => size + 3;\nexport const grow = function add(size: number): number {\n  return size > 3 ? 1 : add(size * 2 + 1);\n};\n",
      ],
      [
        "changes a variable as it loads",
        "let base = 1;\nbase += 2;\nexport const grow = (size: number) => size + base;\n",
      ],
    ])("runs only the step on JS.tla where its module %s", async (_title, library) => {
      write("kept.ts", library);
      const text = source("kept.ts");
      const result = await checkModel(text, write("kept-model.ts", text));
      expectCounts(result).toEqual(await checkInNode(library));
      expect(result.code).toContain("step == model' \\in ApplyTo(Step");
      expect(result.code).toContain("isGrowing == ApplyTo(Native");
    });

    it("runs a function on JS.tla that a CommonJS module exports", async () => {
      write(
        "counter.cjs",
        "let calls = 0;\nexports.grow = (size) => {\n  calls += 1;\n  return size + calls;\n};\n",
      );
      const text = source("counter.cjs");
      const result = await checkModel(text, write("counter-model.ts", text));
      expectCounts(result).toEqual(
        await checkInNode(
          "let calls = 0;\nconst grow = (size: number) => {\n  calls += 1;\n  return size + calls;\n};\n",
        ),
      );
      expect(result.code).not.toContain("ModelRawEnv");
    });

    it("runs a function on JS.tla that reaches another module's state through a cycle", async () => {
      write(
        "cyclic.ts",
        `import { back } from "./cycle.ts";\nexport const grow = (size: number): number => back(size);\n`,
      );
      const path = write("cyclic-model.ts", source("cyclic.ts"));
      const result = await checkModel(source("cyclic.ts"), path);
      expectCounts(result).toEqual(
        await checkInNode(
          "let calls = 0;\nconst grow = (size: number) => {\n  calls += 1;\n  return size + calls;\n};\n",
        ),
      );
      expect(result.code).not.toContain("ModelRawEnv");
    });

    it.each([
      ["itself", "Math.max = () => 3;\n"],
      [
        "through another name",
        "const { max: _max, ...rest } = Math;\nconst patch = (target: typeof Math) => {\n  target.max = () => 3;\n};\npatch(Math);\nexport { rest };\n",
      ],
      ["in a module it imports", 'import { patched } from "./patch.ts";\nexport { patched };\n'],
    ])("stops where an imported module changes a built-in object %s", async (_title, setup) => {
      write(
        "patching.ts",
        `${setup}export const grow = (size: number) => Math.max(size + 1, 0);\n`,
      );
      const path = write("patching-model.ts", source("patching.ts"));
      const result = await checkModel(source("patching.ts"), path);
      expect(result.message).toContain("tla-ts can't keep a change to a built-in object");
    });
  });

  describe("lowers a model that keeps its state in a constant instance of its own class", () => {
    const steps = (add: string, remove: string) =>
      `export const add = (id: 1 | 2) => {\n  ${add};\n};\nexport const remove = (id: 1 | 2) => {\n  ${remove};\n};\n`;
    const cart = `class Cart {
  private items: { id: number; quantity: number }[] = [];
  readonly most;
  constructor(most: number) {
    this.most = most;
  }
  get size() {
    return this.items.reduce((sum, item) => sum + item.quantity, 0);
  }
  add(id: number) {
    const found = this.items.find((item) => item.id === id);
    if (found === undefined) this.items.push({ id, quantity: 1 });
    else if (found.quantity < this.most) found.quantity += 1;
  }
  remove(id: number) {
    this.items = this.items.filter((item) => item.id !== id);
  }
}
const cart = new Cart(2);
`;
    const plainCart = (most: number) => `let items: { id: number; quantity: number }[] = [];
const add_ = (id: number) => {
  const found = items.find((item) => item.id === id);
  if (found === undefined) items.push({ id, quantity: 1 });
  else if (found.quantity < 2) found.quantity += 1;
};
${steps("add_(id)", "items = items.filter((item) => item.id !== id)")}export const isSmall = () => items.reduce((sum, item) => sum + item.quantity, 0) <= ${most};
`;

    it.each([4, 3])(
      "checks its methods and getters with a bound of %s, as Node does",
      async (most) => {
        const source = `${cart}${steps("cart.add(id)", "cart.remove(id)")}export const isSmall = () => cart.size <= ${most};\n`;
        const explored = await exploreInNode(plainCart(most), "spec.ts");
        expect(explored.error).toBeUndefined();
        const result = await checkModel(source, "spec.ts", "native");
        expect(result.code).toContain("LowerModel(s)");
        expect([result.status, result.distinct]).toEqual([
          explored.status,
          explored.distinctStates,
        ]);
        expectCounts(result).toEqual(getCounts(await checkModel(source, "spec.ts", "compared")));
      },
    );

    it("counts a step that stores an equal array, as JS.tla does", async () => {
      const source = `class List {
  items: number[] = [];
  add(id: number) {
    if (this.items.length < 2) this.items.push(id);
  }
  remove(id: number) {
    this.items = this.items.filter((item) => item !== id);
  }
}
const list = new List();
${steps("list.add(id)", "list.remove(id)")}`;
      const result = await checkModel(source);
      expect(result.code).toContain("LowerModel(s)");
      expectCounts(result).toEqual(["success", 7, 21]);
      expectCounts(await checkModel(source, "spec.ts", "compared")).toEqual(["success", 7, 21]);
    });

    it.each([
      [
        "a parameter",
        "const read = (cart: { count: number }) => cart.count;",
        "read({ count: 5 })",
      ],
      [
        "a local",
        "const read = () => {\n  const cart = { count: 5 };\n  return cart.count;\n};",
        "read()",
      ],
      [
        "a second instance",
        "const other = new Cart();\nother.count = 5;\nconst read = () => other.count;",
        "read()",
      ],
    ])("reads %s, not the instance", async (_title, setup, read) => {
      const source = `class Cart {\n  count = 0;\n  seen = 0;\n}\nconst cart = new Cart();\n${setup}\nexport const add = () => {\n  if (cart.count < 2) cart.count += 1;\n  cart.seen = ${read};\n};\nexport const isSeen = () => cart.count === 0 || cart.seen === 5;\n`;
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual(["success", 3, 3]);
    });
  });

  describe("lowers a model that starts from a member of a flat constant", () => {
    it.each([
      [
        "an object",
        'const Status = { Open: "open", Closed: "closed" } as const;\nlet door: string = Status.Closed;\nexport const turn = () => {\n  door = door === Status.Open ? Status.Closed : Status.Open;\n};\nexport const isKnown = () => door === "open" || door === "closed";\n',
      ],
      [
        "an array",
        'const names = ["a", "b"];\nlet item = { name: names[1], count: 0 };\nexport const turn = () => {\n  item = { name: names[item.count % 2], count: (item.count + 1) % 4 };\n};\nexport const isShort = () => item.name.length === 1;\n',
      ],
      [
        "a constant that a step changes",
        "const Limits = { top: 2 };\nlet count = Limits.top;\nexport const raise = () => {\n  if (Limits.top < 4) Limits.top += 1;\n};\nexport const read = () => {\n  count = Limits.top;\n};\nexport const isLow = () => count <= Limits.top;\n",
      ],
    ])("holds %s", async (_title, source) => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toContain("LowerModel(s)");
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("lowers a model that sorts or reverses an array it keeps", () => {
    const tasks =
      "interface Task {\n  name: string;\n  rank: number;\n}\nlet tasks: Task[] = [];\nexport const add = (rank: 1 | 2) => {\n  if (tasks.length < 3) tasks.push({ name: `t${tasks.length}`, rank });\n};\n";
    const isOrdered = "tasks.length < 3 || tasks[0].rank <= tasks[2].rank";

    it.each([
      [
        "numbers in place",
        "let items = [2];\nexport const add = (value: 1 | 10) => {\n  if (items.length < 3) items.push(value);\n};\nexport const order = () => {\n  items.sort((left, right) => left - right);\n};\nexport const flip = () => {\n  items.reverse();\n};\n",
        "items[0] !== 10 || items.length < 3",
      ],
      [
        "objects in place, and keeps equal ones in order",
        `${tasks}export const order = () => {\n  tasks.sort((left, right) => left.rank - right.rank);\n};\n`,
        'tasks.length < 3 || tasks[0].name !== "t2"',
      ],
      [
        "objects through copies",
        `${tasks}export const order = () => {\n  tasks = tasks.toSorted((left, right) => right.rank - left.rank);\n};\nexport const turn = () => {\n  tasks = tasks.toReversed();\n};\n`,
        isOrdered,
      ],
      [
        "a copy, and leaves the array as it was",
        'const items = ["b", "a"];\nlet shown = "";\nexport const add = (value: "c" | "a") => {\n  if (items.length < 4) items.push(value);\n};\nexport const show = () => {\n  shown = items.toSorted().toReversed().join();\n};\nexport const showCopy = () => {\n  const copy = [...items];\n  copy.sort();\n  copy.reverse();\n  shown = copy.join("-");\n};\n',
        'items[0] === "b"',
      ],
      [
        "an array that its comparator reads",
        "let items = [2, 1, 3];\nexport const order = () => {\n  items.sort((left, right) => items.indexOf(right) - items.indexOf(left));\n};\n",
        "items[1] === 1",
      ],
      [
        "objects, and changes the one that a name held before",
        `${tasks}export const lower = () => {\n  const first = tasks[0];\n  tasks.sort((left, right) => right.rank - left.rank);\n  if (first) first.rank = 0;\n};\n`,
        isOrdered,
      ],
    ])("sorts %s, as Node does", async (_title, steps, invariant) => {
      const source = `${steps}export const holds = () => ${invariant};\n`;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toContain("LowerModel(s)");
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("lowers a step that sets a key through a type assertion, or its loop's own key", () => {
    const left =
      'const left = new Map<string, number>([["a", 2], ["b", 0], ["c", 1]]);\nexport const add = (id: "a" | "b") => {\n  if ((left.get(id) ?? 0) < 3) left.set(id, (left.get(id) ?? 0) + 1);\n};\n';
    const isBounded = "[...left.values()].every((count) => count >= 0 && count <= 3)";

    it.each([
      [
        "a key through ! and as",
        'const stock: Record<string, number> = { a: 1, b: 2 };\nconst items: { count: number }[] = [{ count: 0 }, { count: 1 }];\nexport const buy = (key: "a" | "b") => {\n  if (stock[key]! > 0) stock[key]! -= 1;\n};\nexport const fill = (key: "a" | "b") => {\n  (stock[key] as number) = 2;\n};\nexport const bump = (index: 0 | 1) => {\n  (items[index]!.count as number) += items[index]!.count < 2 ? 1 : -2;\n};\n',
        "stock.a! >= 0 && stock.a! <= 2",
      ],
      [
        "the entry that for...of visits",
        `${left}export const tick = () => {\n  for (const [id, count] of left) if (count > 0) left.set(id, count - 1);\n};\n`,
        isBounded,
      ],
      [
        "the entry that forEach visits",
        `${left}export const tick = () => {\n  left.forEach((count, id) => {\n    left.set(id, count > 0 ? count - 1 : 3);\n  });\n};\n`,
        isBounded,
      ],
      [
        "the key that keys() gives, until a break",
        `${left}export const reset = (to: 0 | 1) => {\n  for (const id of left.keys()) {\n    left.set(id, to);\n    if (id === "b") break;\n  }\n};\n`,
        isBounded,
      ],
      [
        "an entry that holds an object, and reads the object it replaced",
        'interface Job {\n  tries: number;\n}\nconst jobs = new Map<string, Job>([["a", { tries: 0 }], ["b", { tries: 1 }]]);\nlet total = 0;\nexport const retry = () => {\n  total = 0;\n  for (const [id, job] of jobs) {\n    jobs.set(id, { ...job, tries: (job.tries + 1) % 3 });\n    total += job.tries;\n  }\n};\nexport const restart = (id: "a" | "b") => {\n  jobs.set(id, { tries: 0 });\n};\n',
        "total <= 4",
      ],
      [
        "nothing, and deletes the entry that forEach visits",
        `${left}export const prune = () => {\n  left.forEach((count, id) => {\n    if (count === 0) left.delete(id);\n  });\n};\n`,
        isBounded,
      ],
    ])("sets %s, as Node does", async (_title, steps, invariant) => {
      const source = `${steps}export const holds = () => ${invariant};\n`;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).not.toMatch(/\\in ApplyTo\(Step\d/);
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it.each([
      [
        "deletes and sets its own key, which puts the key last again",
        "let rounds = 0;\n  for (const [id, count] of left) {\n    rounds += 1;\n    if (rounds > 4) break;\n    left.delete(id);\n    left.set(id, (count + rounds) % 3);\n  }",
      ],
      [
        "sets another key",
        'for (const [id, count] of left) left.set(id === "a" ? "b" : "a", (count + 1) % 3);',
      ],
      [
        "sets the key of a loop inside it, which has the same name",
        'for (const [id, count] of left) {\n    for (const id of ["b", "a"]) left.set(id, (count + 1) % 3);\n  }',
      ],
      [
        "changes the object of an entry that it replaced",
        "for (const [id, job] of jobs) {\n    jobs.set(id, { tries: 2 });\n    job.tries = 9;\n  }",
      ],
    ])("checks a loop as Node does that %s", async (_title, loop) => {
      const source = `const left = new Map<string, number>([["a", 2], ["b", 0]]);\nconst jobs = new Map<string, { tries: number }>([["a", { tries: 0 }], ["b", { tries: 1 }]]);\nexport const run = () => {\n  ${loop}\n};\nexport const add = (id: "a" | "b") => {\n  left.set(id, ((left.get(id) ?? 0) + 1) % 3);\n};\nexport const holds = () => [...jobs.values()].every((job) => job.tries < 9);\n`;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("tests text with a regular expression natively, as Node does", () => {
    it.each([
      [
        "that the module keeps, in a helper and an invariant",
        'const EMAIL = /^[^@\\s]+@[a-z]+\\.(com|org)$/i;\ninterface User {\n  email: string;\n}\nconst users: User[] = [];\nlet tried = 0;\nconst isEmail = (text: string) => EMAIL.test(text);\nexport const sign = (email: "a@b.com" | "bad" | "é@X.ORG" | "a@b.com\\n") => {\n  tried = (tried + 1) % 2;\n  if (!isEmail(email) || users.length > 1) return;\n  users.push({ email });\n};\nexport const drop = () => {\n  users.shift();\n};\n',
        "users.every((user) => isEmail(user.email))",
      ],
      [
        "with the flags i, m, s, u and y, a lookbehind and a backreference",
        'let found = 0;\nlet turn = 0;\nexport const scan = (text: "a" | "ab\\n-" | "aa" | "b\\na" | "É" | "😀" | "ſ" | "/" | "") => {\n  turn = (turn + 1) % 2;\n  found = 0;\n  if (/^a|b$/m.test(text)) found += 1;\n  if (/^a.*-$/s.test(text)) found += 2;\n  if (/(a)\\1/.test(text)) found += 4;\n  if (/(?<=b\\n)a/.test(text)) found += 8;\n  if (/^é$/i.test(text)) found += 16;\n  if (/^.$/u.test(text)) found += 32;\n  if (/^[^\\p{Ll}\\s]$/u.test(text)) found += 64;\n  if (/^\\/$|^$/.test(text)) found += 128;\n  if (/^s$/iu.test(text)) found += 256;\n};\nexport const start = (text: "ab" | "ba") => {\n  turn = (turn + 1) % 2;\n  found = /a/y.test(text) ? 512 : 0;\n};\n',
        "found < 513",
      ],
      [
        "through a name that hides the module's own",
        'const WORD = /a/;\nlet hits = 0;\nlet turn = 0;\nexport const probe = (text: "a" | "b") => {\n  turn = (turn + 1) % 2;\n  const WORD = /b/;\n  hits = WORD.test(text) ? 1 : 0;\n};\nexport const read = (text: "a" | "b") => {\n  hits = WORD.test(text) ? 2 : 0;\n};\nexport const fail = (WORD: "a" | "b") => {\n  try {\n    // @ts-expect-error\n    hits = WORD.test("a") ? 2 : 0;\n  } catch {\n    hits = 3;\n  }\n};\n',
        "hits < 4",
      ],
      [
        "on a value that isn't a string",
        "const WHOLE = /^(null|1,2)$/;\nlet hits = 0;\nlet turn = 0;\nexport const probe = (value: null | 12) => {\n  turn = (turn + 1) % 2;\n  hits = WHOLE.test(value as string) ? 1 : 0;\n};\nexport const list = () => {\n  hits = /,/.test([1, 2] as unknown as string) ? 1 : 0;\n};\n",
        "hits < 2",
      ],
    ])("%s", async (_title, steps, invariant) => {
      const source = `${steps}export const holds = () => ${invariant};\n`;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toMatch(/\\in ApplyTo\(NativeStep\d/);
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("runs only the steps that match otherwise on the full engine", async () => {
      const source =
        'let name = "a1";\nlet count = 0;\nlet isLoaded = /x(.)/.test("xy");\nexport const add = (by: 0 | 1) => {\n  count = (count + by) % 3;\n};\nexport const rename = (to: "b" | "a1" | "a-1") => {\n  name = to.replace(/-/g, "").split(/x/)[0];\n  if (/\\d/.exec(name)) count = 0;\n  isLoaded = !isLoaded;\n};\nexport const holds = () => count < 3 && /^[a-z]/.test(name);\n';
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      for (const mode of ["native", "lowered"] as const) {
        const result = await checkModel(source, "spec.ts", mode);
        expect(result.code?.match(/\\in ApplyTo\((Native)?Step(?=\d)/g)).toEqual([
          "\\in ApplyTo(NativeStep",
          "\\in ApplyTo(Step",
        ]);
        expectCounts(result).toEqual([
          explored.status,
          explored.distinctStates,
          explored.generatedStates,
        ]);
      }
    });

    it.each([
      [
        "finds nothing the third time with the flag g",
        'const every = /a/g;\nlet isMissed = false;\nexport const probe = () => {\n  isMissed = !every.test("aa");\n};\nexport const holds = () => !isMissed;\n',
        ["invariant-violation", 4, 4],
      ],
      [
        "finds nothing the third time with the flag y",
        'const next = /a/y;\nlet isMissed = false;\nexport const probe = () => {\n  isMissed = !next.test("aa");\n};\nexport const holds = () => !isMissed;\n',
        ["invariant-violation", 4, 4],
      ],
      [
        "keeps the lastIndex that a step sets",
        "const word = /a/;\nlet count = 0;\nexport const move = () => {\n  word.lastIndex = (word.lastIndex + 1) % 3;\n  count = word.lastIndex;\n};\nexport const holds = () => word.lastIndex === count;\n",
        ["success", 3, 4],
      ],
    ])("%s", async (_title, source, counts) => {
      const result = await checkModel(source);
      expect(result.code).not.toContain("NativeStep");
      expectCounts(result).toEqual(counts);
    });

    describe("of a module that it imports", () => {
      const directory = mkdtempSync(join(tmpdir(), "tla-ts-patterns-"));
      afterAll(() => rmSync(directory, { recursive: true, force: true }));
      const steps =
        'let slug = "a";\nlet edits = 0;\nexport const edit = (part: "-" | "b" | "-c" | "C") => {\n  edits = (edits + 1) % 2;\n  const next = slug + part;\n  if (next.length < 5 && SLUG.test(next)) slug = next;\n};\nexport const reset = () => {\n  slug = "a";\n};\nexport const holds = () => SLUG.test(slug);\n';
      const pattern = "const SLUG = /^[a-z]+(-[a-z]+)*$/;\n";

      it("runs its tests natively", async () => {
        writeFileSync(join(directory, "slug.ts"), `export ${pattern}`);
        const explored = await exploreInNode(`${pattern}${steps}`, "spec.ts");
        expect(explored.error).toBeUndefined();
        const result = await checkModel(
          `import { SLUG } from "./slug";\n${steps}`,
          join(directory, "spec.ts"),
          "native",
        );
        expect(result.code).not.toMatch(/\\in ApplyTo\(Step\d/);
        expectCounts(result).toEqual([
          explored.status,
          explored.distinctStates,
          explored.generatedStates,
        ]);
      });

      it("stops where the module replaces RegExp's exec", async () => {
        writeFileSync(
          join(directory, "patched.ts"),
          `export ${pattern}RegExp.prototype.exec = () => null;\n`,
        );
        const result = await checkModel(
          `import { SLUG } from "./patched";\n${steps}`,
          join(directory, "spec.ts"),
          "native",
        );
        expect(result.message).toContain("a change to a built-in object");
      });
    });
  });

  describe("moves a value from one place of the state to another, as Node runs the same module", () => {
    const HISTORY = `
      interface Doc { text: string; cursor: number }
      let past: Doc[] = [];
      let present: Doc = { text: "", cursor: 0 };
      let future: Doc[] = [];
      export const type = (letter: "a" | "b") => {
        if (present.text.length >= 2 || past.length >= 2) return;
        past = [...past, present];
        present = { text: present.text + letter, cursor: present.cursor + 1 };
        future = [];
      };
      export const move = (cursor: 0 | 1) => {
        if (past.length >= 2) return;
        past.push(present);
        present = { ...present, cursor };
      };
      export const undo = () => {
        const previous = past.at(-1);
        if (!previous) return;
        future = [present, ...future].slice(0, 2);
        past = past.slice(0, -1);
        present = previous;
      };
      export const redo = () => {
        const [next, ...rest] = future;
        if (!next || past.length >= 2) return;
        past = [...past, present];
        present = next;
        future = rest;
      };
      export const isBounded = () => present.text.length <= 2 && past.length <= 2 && future.length <= 2;
    `;
    const TABS = `
      interface Page { path: string; tabs: { id: number }[] }
      const nav: { page: Page; back: Page[]; spare: Page } = {
        page: { path: "/", tabs: [] },
        back: [],
        spare: { path: "/", tabs: [{ id: 1 }] },
      };
      export const open = (path: "a" | "b", id: 1 | 2) => {
        if (nav.back.length >= 1) return;
        nav.back.push(nav.page);
        nav.page = { path, tabs: [{ id }] };
      };
      export const back = () => {
        const page = nav.back[nav.back.length - 1];
        if (page === undefined) return;
        nav.back = nav.back.slice(0, -1);
        nav.page = page;
      };
      export const first = () => {
        const page = nav.back.at(0);
        if (page === undefined) return;
        nav.page = page;
        nav.back = [];
      };
      export const swap = () => {
        const page = nav.page;
        nav.page = nav.spare;
        nav.spare = page;
      };
      export const isShort = () => nav.back.length <= 1 && nav.page.tabs.length <= 1;
    `;

    it.each([
      ["an editor's history", HISTORY, ["type", "move", "undo", "redo"]],
      ["a browser's pages", TABS, ["open", "back", "first", "swap"]],
    ])("finds the states of %s", async (_title, source, actions) => {
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      for (const action of actions) {
        expect(result.code).toMatch(getNativeStep(action));
      }
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it.each([
      ["keeps the old value too", "saved = [now]; now = now.n > 0 ? { n: 0, tags: [] } : now;"],
      ["copies an object whose list both then hold", "saved = [now]; now = { ...now, n: 1 };"],
      ["stores the old value twice", "saved = [now, now]; now = { n: 1, tags: [] };"],
      ["adds the old value with concat", "saved = saved.slice(1).concat(now);"],
      [
        "stores a second name of the old value",
        "const old = now; saved = [now]; now = { n: 1, tags: [] }; spare = old;",
      ],
      [
        "stores an element that its list keeps",
        "const [first] = saved; if (first) { spare = first; saved = saved.slice(0, -1).concat(saved); }",
      ],
      [
        "stores an element twice after its list drops it",
        "const first = saved[0]; if (!first) return; saved = saved.slice(1); spare = first; now = first;",
      ],
      [
        "stores the second element and drops only the last",
        "if (saved.length < 3) { saved = [1, 2, 3].map((n) => ({ n, tags: [] })); return; } const [, second] = saved; if (!second) return; saved = saved.slice(0, -1); spare = second;",
      ],
      [
        "returns before it replaces the old value",
        "saved = [now]; if (now.n === 0) return; now = { n: 0, tags: [] };",
      ],
      [
        "replaces the old value in a function that stores it",
        "saved = [now]; keep(); now = { n: 1, tags: [] };",
      ],
    ])("stops at an object that two places hold where a step %s", async (_title, step) => {
      const result = await checkModel(`
        interface Doc { n: number; tags: number[] }
        let now: Doc = { n: 0, tags: [] };
        let saved: Doc[] = [{ n: 2, tags: [] }];
        let spare: Doc = { n: 0, tags: [] };
        const keep = () => { spare = now; };
        export const run = () => { ${step} };
        export const isShort = () => saved.length < 4 && spare.n < 3;
      `);
      expect(result.message).toContain("tla-ts can't keep an object that two places hold");
    });

    it("tells the rest of a list that loses an element", async () => {
      const result = await checkModel(HISTORY, "spec.ts", "native", [
        "LArray(SubSeq(v.elems, i, Len(v.elems)))",
        "LArray(SubSeq(v.elems, i + 1, Len(v.elems)))",
      ]);
      expect(result.message).toContain("the native call differs from JS.tla's");
    });
  });

  describe("reads a found entry before it changes the list that holds the entry, as Node does", () => {
    const QUEUE = `
      interface Job { id: number; attempts: number; state: "queued" | "running" | "done"; tags: { n: number }[] }
      let jobs: Job[] = [
        { id: 1, attempts: 0, state: "queued", tags: [] },
        { id: 2, attempts: 0, state: "queued", tags: [{ n: 1 }] },
      ];
      let started = 0;
      const update = (id: number, patch: Partial<Job>) => {
        jobs = jobs.map((job) => (job.id === id ? { ...job, ...patch, tags: [] } : job));
      };
      export const start = () => {
        const job = jobs.find((job) => job.state === "queued");
        if (!job) return;
        update(job.id, { state: "running", attempts: job.attempts + 1 });
        started = jobs.filter((job) => job.attempts > 0).length;
      };
      export const retry = (id: 1 | 2) => {
        const job = jobs.find((candidate) => candidate.id === id);
        if (job?.state !== "running" || job.attempts > 1) return;
        const text = \`\${job.attempts} of \${job.tags.length}\`;
        jobs = jobs.map((job) => (job.id === id ? { ...job, state: text === "" ? "done" : "queued", tags: [] } : job));
      };
      export const finish = (id: 1 | 2) => {
        const { state, tags } = jobs[id - 1];
        if (state === "running" && tags.length === 0) update(id, { state: "done" });
      };
      export const isBounded = () => jobs.every((job) => job.attempts <= 2);
    `;

    it("finds the states of a job queue without the full engine", async () => {
      const explored = await exploreInNode(QUEUE, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(QUEUE, "spec.ts", "native", [
        "LOwn(v) == IF IsLComposite(v) THEN LBail ELSE v",
        'LOwn(v) == IF IsLComposite(v) THEN Assert(FALSE, "a step bails") ELSE v',
      ]);
      expect(result.code).toMatch(getNativeStep("start"));
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it.each([
      ["the entry", "const job = jobs[id - 1]; bump(id); seen = job.n;"],
      [
        "a part of the entry",
        "const job = jobs[id - 1]; const tag = job.tags[0]; bump(job.id); seen = tag.n;",
      ],
      [
        "a part of a part",
        "const job = jobs[id - 1]; const tags = job.tags; const tag = tags[0]; bump(job.id); seen = tag.n;",
      ],
      [
        "the entry in the next turn of a loop",
        "const job = jobs[id - 1]; for (const other of [1, 2]) { seen += job.n; bump(other); }",
      ],
      [
        "the entry in the next call of a callback",
        "const job = jobs[id - 1]; [1, 2].forEach((other) => { seen += job.n; bump(other); });",
      ],
      [
        "a part in a callback",
        "const job = jobs[id - 1]; job.tags.forEach((tag) => { bump(id); seen = tag.n; });",
      ],
      [
        "the entry in a function made before the change",
        "const job = jobs[id - 1]; const read = () => job.n; bump(job.id); seen = read();",
      ],
      [
        "the entry in a function made before the entry",
        "const read = () => job.n; const job = jobs[id - 1]; bump(job.id); seen = read();",
      ],
      [
        "the entry in a function declaration",
        "const job = jobs[id - 1]; function read() { return job.n; } bump(job.id); seen = read();",
      ],
      [
        "a part of an entry that a condition picks",
        "const job = id === 1 ? jobs[0] : jobs[1]; const tag = job.tags[0]; jobs[id - 1].tags[0].n = 2 - tag.n; seen = tag.n;",
      ],
      ["a destructured part", "const { tags } = jobs[id - 1]; bump(id); seen = tags[0].n;"],
      [
        "the entry beside a callback that takes another",
        "const job = jobs[id - 1]; bump(id); seen = jobs.filter((other) => other.n === job.n).length;",
      ],
    ])("reads %s after the change", async (_title, step) => {
      const source = `
        interface Job { id: number; n: number; tags: { n: number }[] }
        let jobs: Job[] = [{ id: 1, n: 0, tags: [{ n: 0 }] }, { id: 2, n: 1, tags: [{ n: 1 }] }];
        let seen = 0;
        const bump = (id: number) => {
          for (const job of jobs) {
            if (job.id !== id) continue;
            job.n = (job.n + 1) % 3;
            job.tags[0].n = job.n;
          }
        };
        export const run = (id: 1 | 2) => { seen = 0; ${step} };
        export const isBounded = () => seen < 9;
      `;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("runs a module's steps natively however it exports them, as Node runs its named exports", () => {
    const BODY = `
      interface Row { id: number; isDone: boolean }
      let rows: Row[] = [];
      const isShort = () => rows.length <= 2;
      function add(id: 1 | 2) {
        if (rows.length < 2) rows = [...rows, { id, isDone: false }];
      }
      const drop = () => { rows = rows.slice(1); };
    `;

    it.each([
      ["in a list", "export { isShort, add, drop };"],
      ["under other names", "export { isShort, add as append, drop as before };"],
      ["beside its state", "export { isShort, add, drop, rows as current };"],
      ["as a named default", "export { isShort, add };\nexport default drop;"],
      ["in a default object", "export { isShort, add, drop };\nexport default { add, drop };"],
      ["as an anonymous default", "export { isShort, add };\nexport default () => drop();"],
    ])("exports them %s", async (_title, exported) => {
      const explored = await exploreInNode(`${BODY}\nexport { isShort, add, drop };`, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(`${BODY}\n${exported}`, "spec.ts", "native");
      expect(result.code?.match(/ApplyTo\(NativeStep\d+/g)).toHaveLength(2);
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it("keeps the full engine for a default export that holds the state's object", async () => {
      const store = `
        const store = { count: 0 };
        export const step = () => { store.count = (store.count + 1) % 3; };
        export const isSmall = () => store.count < 3;
      `;
      const explored = await exploreInNode(store, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(`${store}\nexport default store;`);
      expect(result.code).not.toContain("LowerModel(s) ==");
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("throws a model's own error classes natively, as Node does", () => {
    const getSource = (classes: string, step: string) => `
      let total = 0;
      let seen: unknown = "";
      ${classes}
      export const run = (id: 1 | 2) => { ${step} };
      export const raise = () => { total = (total + 1) % 3; };
      export const isSmall = () => total < 9;
    `;

    it.each([
      [
        "with a message and no constructor",
        "class Full extends Error {}",
        'try { if (total > 0) throw new Full(`no ${id}`); seen = ""; } catch (error) { seen = (error as Error).message; }',
      ],
      [
        "that the model exports",
        "export class Full extends Error {}",
        'try { if (total > 0) throw new Full("no"); seen = ""; } catch (error) { seen = (error as Error).name + id; }',
      ],
      [
        "that sets its name and its fields",
        'class Full extends Error { item: number; constructor(item: number) { super(`no ${item}`); this.name = "Full"; this.item = item; } }',
        "try { if (total > 0) throw new Full(id); } catch (error) { if (error instanceof Full) seen = error.name + error.message + error.item; }",
      ],
      [
        "that takes its name from the class that new names",
        "class Base extends Error { made = this.constructor.name; constructor(message: string) { super(message); this.name = new.target.name; } }\nclass Full extends Base {}",
        'try { if (total > 0) throw new Full("no"); throw new Base("no"); } catch (error) { seen = (error as Error).name + (error as Base).made; }',
      ],
      [
        "that a class between it and TypeError gives a field",
        "class Base extends TypeError { code = 1; level = 1; }\nclass Full extends Base { retry = 2; constructor(code: number) { super(); this.code = code; } }",
        "try { if (total > 0) throw new Full(id); throw new Base(); } catch (error) { seen = [error instanceof Full, error instanceof Base, error instanceof TypeError, error instanceof RangeError, (error as any).code, (error as any).level, (error as Error).name].join(); }",
      ],
      [
        "that takes the name of another class",
        'class Full extends Error { name = "TypeError"; }',
        "try { throw new Full(); } catch (error) { seen = error instanceof TypeError ? id : total; }",
      ],
      [
        "whose constructor has defaults",
        "class Full extends Error { retry: number; constructor(message = `at ${total}`, retry = 2) { super(message); this.retry = retry; } }",
        "try { total = 2 - total; if (id === 1) throw new Full(); throw new Full(undefined, id); } catch (error) { seen = (error as Error).message + (error as Full).retry; }",
      ],
      [
        "whose field reads the state that the step changed",
        "class Full extends Error { at = total; }",
        'try { total = 2 - total; throw new Full("no"); } catch (error) { seen = (error as Full).at; }',
      ],
      [
        "whose constructor's parameter has the name of a local variable and of the state",
        "class Full extends Error { at: number; constructor(total: number) { super(); this.at = total * 2; } }",
        "const at = id + 1; try { throw new Full(at); } catch (error) { seen = (error as Full).at + total; }",
      ],
      [
        "whose constructor reads the state that a local variable hides",
        "class Full extends Error { at: number; constructor(message: string) { super(message); this.at = total; } }",
        "try { const total = 5; throw new Full(`${total}`); } catch (error) { seen = (error as Full).message + (error as Full).at; }",
      ],
      [
        "that a helper throws, and the step throws again",
        'class Full extends Error {}\nclass Closed extends Full {}\nconst check = (id: number) => { if (id === total) throw new Closed("closed"); if (total > 0) throw new Full("full"); };',
        "try { try { check(id); seen = 0; } catch (error) { if (error instanceof Closed) throw error; seen = 1; } } catch (error) { seen = (error as Error).message; }",
      ],
    ])("%s", async (_title, classes, step) => {
      const source = getSource(classes, step);
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toMatch(getNativeStep("run"));
      expectCounts(await checkModel(source, "spec.ts", "fast")).toEqual(getCounts(result));
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it.each([
      [
        "whose getter gives its name",
        'class Full extends Error { get name() { return "Full"; } }',
        "seen = (error as Error).name + total;",
      ],
      [
        "whose setter changes what its constructor stores",
        "class Full extends Error { twice = 0; constructor(code: any) { super(); this.code = code; } set code(code: any) { this.twice = code * 2; } }",
        "seen = (error as any).twice;",
      ],
      [
        "whose constructor does more than set fields",
        "class Full extends Error { code = 0; constructor(code: any) { super(); if (total > 0) this.code = code; } }",
        "seen = (error as any).code;",
      ],
      [
        "whose constructor doesn't call super",
        "class Full extends Error { constructor(_code: any) { String(total); } }",
        "seen = (error as Error).name + total;",
      ],
      [
        "whose constructor changes the state",
        "class Full extends Error { constructor(_code: any) { total = (total + 1) % 3; super(); } }",
        "seen = total;",
      ],
      [
        "whose constructor collects its arguments",
        "class Full extends Error { kind: string; constructor(...codes: unknown[]) { super(); this.kind = typeof codes; } }",
        "seen = (error as any).kind + total;",
      ],
      [
        "whose field has a dollar sign in its name",
        "class Full extends Error { $code = total; }",
        "seen = total;",
      ],
      [
        "with a cause",
        "class Full extends Error { constructor(code: any) { super(`no ${code}`, { cause: total }); } }",
        "seen = (error as Error).message + (error as Error).cause;",
      ],
      [
        "whose class declares a field of its base class again",
        "class Base extends Error { code: unknown = total; }\nclass Full extends Base { code: unknown; }",
        "seen = String((error as Full).code) + total;",
      ],
      [
        "with a field it lacks",
        "class Full extends Error {}",
        "seen = (error as any).code; if (seen === undefined) seen = total;",
      ],
      [
        "whose message is a number",
        "class Full extends Error { constructor(_code: any) { super(total as any); } }",
        "seen = typeof (error as Error).message + total;",
      ],
      [
        "that keeps an object",
        "const rows = [{ size: 1 }];\nclass Full extends Error { row: any; constructor(_code: any) { super(); this.row = rows[0]; } }",
        "rows[0].size = total; seen = (error as any).row.size;",
      ],
      [
        "whose method it calls",
        "class Full extends Error { includes(code: number) { return code === total; } }",
        "seen = (error as any).includes(id);",
      ],
      [
        "whose class it calls without new",
        "class Full extends Error {}",
        "try { throw Full(total); } catch (other) { seen = other instanceof TypeError ? total : 9; }",
      ],
    ])("checks a step as Node does that catches an error %s", async (_title, classes, caught) => {
      const source = getSource(
        classes,
        `try { throw new Full(String(id)); } catch (error) { ${caught} }`,
      );
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.status).toBe("success");
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("runs the methods of a store object natively, as Node does", () => {
    const TASKS = `
      interface Task { id: number; isDone: boolean }
      const store = {
        tasks: [] as Task[],
        nextId: 1,
        filter: "all" as "all" | "done",
        add() {
          if (this.tasks.length >= 2) return;
          this.tasks.push({ id: this.nextId, isDone: false });
          this.nextId = (this.nextId % 3) + 1;
        },
        toggle: function (id: number) {
          const task = this.tasks.find((one) => one.id === id);
          if (task) task.isDone = !task.isDone;
        },
        get visible() {
          return this.filter === "all" ? this.tasks : this.tasks.filter((task) => task.isDone);
        },
        clear: () => {
          store.tasks = store.tasks.filter((task) => !task.isDone);
        },
      };
      export const add = () => store.add();
      export const toggle = (id: 1 | 2 | 3) => {
        store.toggle(id);
      };
      export const clear = () => {
        store.clear();
      };
      export const show = (filter: "all" | "done") => {
        store.filter = filter;
      };
      export const isShort = () => store.visible.length <= 2;
    `;

    it("finds the states of a task store, with a fast version of every step", async () => {
      const result = await checkModel(TASKS, "spec.ts", "native");
      for (const step of ["add", "toggle", "clear", "show"]) {
        expect(result.code).toMatch(getNativeStep(step));
      }
      const states = countStatesInNode(
        TASKS,
        ["add()", "toggle(1)", "toggle(2)", "toggle(3)", "clear()", 'show("all")', 'show("done")'],
        "store",
      );
      expect([result.status, result.distinct], result.message).toEqual(["success", states]);
    });

    const COUNTER = "total: 0, inc() { this.total = (this.total + 1) % 3; }";

    it.each([
      [
        "whose method makes an object with its own this",
        `{ ${COUNTER}, read() { return { total: 7, get() { return this.total; } }.get(); } }`,
        "seen = store.read();",
      ],
      [
        "whose method reads this in a callback",
        `{ ${COUNTER}, read() { return [1, 2].map((one) => one * this.total)[1]; } }`,
        "seen = store.read();",
      ],
      [
        "whose method reads its arguments",
        `{ ${COUNTER}, read(..._rest: number[]) { return arguments.length + this.total; } }`,
        "seen = store.read(1, 2);",
      ],
      [
        "with a setter",
        `{ ${COUNTER}, get half() { return this.total / 2; }, set half(next: number) { this.total = next * 2; } }`,
        "store.half = 1; seen = store.half;",
      ],
      [
        "that a step spreads",
        `{ ${COUNTER} }`,
        "seen = Object.keys(store).length + { ...store }.total;",
      ],
      [
        "that a step reads at a computed key",
        `{ ${COUNTER} }`,
        'const key = "tot" + "al"; seen = store[key as "total"]; store[key as "total"] = 1;',
      ],
      [
        "beside an error class that writes this",
        `{ ${COUNTER}, read() { if (this.total > 1) throw new Full("full"); return this.total; } }`,
        "try { seen = store.read(); } catch (error) { seen = error instanceof Full ? 7 : 8; }",
      ],
    ])("keeps a store %s on the fast path", async (_title, store, step) => {
      const source = `
        class Full extends Error { code = 0; mark() { this.code = 1; } }
        const store = ${store};
        let seen = 0;
        export const inc = () => { store.inc(); };
        export const run = () => { ${step} };
        export const isSmall = () => seen < 9;
      `;
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toMatch(getNativeStep("inc"));
      expect([result.status, result.distinct], result.message).toEqual([
        "success",
        countStatesInNode(source, ["inc()", "run()"], "[store, seen]"),
      ]);
    });

    const METHODS = [
      "add() { if (this.total > 1) throw new Full(this.total); this.total += 1; }",
      "run() { try { this.add(); } catch (error) { this.seen = `${error instanceof Full}${(error as Error).message}${(error as any).size}`; this.total = 0; } }",
    ];

    it.each([
      ["an object", `const store = { total: 0, seen: "", ${METHODS.join(", ")} };`],
      [
        "an instance of a class",
        `class Queue { total = 0; seen = ""; ${METHODS.join(" ")} } const store = new Queue();`,
      ],
    ])("throws its own error class from the methods of %s", async (_title, store) => {
      const source = `
        class Full extends Error { size: number; constructor(size: number) { super("full"); this.size = size; } }
        ${store}
        export const run = () => { store.run(); };
        export const clear = () => { store.seen = ""; };
        export const isSmall = () => store.total < 3;
      `;
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).toMatch(getNativeStep("run"));
      expectCounts(await checkModel(source, "spec.ts", "fast")).toEqual(getCounts(result));
      expect([result.status, result.distinct], result.message).toEqual([
        "success",
        countStatesInNode(source, ["run()", "clear()"], "store"),
      ]);
    });

    it.each([
      [
        "reads another object by the name of",
        "store.total = ((store: any) => store.total + 1)({ total: 1 });",
        "store",
      ],
      [
        "calls a loose method of",
        "const inc = store.inc; try { inc(); } catch { store.total = 0; }",
        "store",
      ],
      [
        "replaces a method of",
        "store.inc = () => { store.total = 0; };",
        "[store, String(store.inc)]",
      ],
      ["adds a key to", "store.extra = 1;", "store"],
      ["deletes a key of", "delete store.on;", "store"],
      ["stores", "other = store;", "[store, other === store]"],
      [
        "freezes",
        "Object.freeze(store); try { store.inc(); } catch {}",
        "[store, Object.isFrozen(store)]",
      ],
    ])("checks a model that %s its store as Node does", async (title, step, read) => {
      const source = `
        const store: any = { total: 0, on: true, inc() { this.total = (this.total + 1) % 3; } };
        let other: unknown = null;
        export const inc = () => { try { store.inc(); } catch {} };
        export const run = () => { ${step} };
        export const isSmall = () => store.total < 3;
      `;
      const result = await checkModel(source);
      const states = countStatesInNode(source, ["inc()", "run()"], read);
      expect([title, result.status, result.distinct], result.message).toEqual([
        title,
        "success",
        states,
      ]);
    });
  });

  describe("steps a counter inside an expression, as Node does", () => {
    const TICKETS = `
      interface Ticket { id: number; label: string }
      let tickets: Ticket[] = [];
      let nextId = 1;
      let last = "";
      const counts: Record<string, number> = { open: 0, closed: 0 };
      const label = (id: number) => \`T\${id}\`;
      export const open = () => {
        if (tickets.length > 1) return;
        tickets.push({ id: nextId++, label: label(nextId) });
      };
      export const reopen = () => {
        if (tickets.length > 1) return;
        const id = ++nextId;
        tickets = [...tickets, { id, label: label(id) }];
      };
      export const close = (kind: "open" | "closed") => {
        const [first] = tickets;
        if (!first || counts[kind] > 1) return;
        tickets = [{ id: counts[kind]++, label: kind }];
      };
      export const retry = () => {
        if (nextId < 2) return;
        last = nextId-- > 2 ? "high" : "low";
      };
      export const reset = () => {
        tickets = [];
        nextId = 1;
        last = "";
      };
      export const isShort = () => tickets.length <= 2;
    `;

    it("finds the states of a ticket counter, with a fast version of every step", async () => {
      const explored = await exploreInNode(TICKETS, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(TICKETS, "spec.ts", "native");
      for (const step of ["open", "reopen", "close", "retry", "reset"]) {
        expect(result.code).toMatch(getNativeStep(step));
      }
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it.each([
      ["after a read of it", "seen = store.next + store.next++;"],
      ["before a read of it", "seen = store.next++ * 3 + store.next;"],
      ["after a call that reads it", "seen = peek() * 3 + store.next++;"],
      ["after a callback that reads it", "seen = [1, 2].map(peek)[1] * 3 + store.next++;"],
      ["after a call that changes it", "seen = bump() * 3 + store.next++;"],
      ["after a write of it", "seen = (store.next = 2) * 3 + store.next++;"],
      ["after another step of it", "seen = store.next++ * 3 + store.next++;"],
      ["beside a step of another field", "seen = store.other++ * 3 + store.next++;"],
      ["at a computed key", "seen = store.next + store[key]++;"],
      ["in one branch", "seen = store.other > 0 ? store.next++ : 5;"],
      ["behind an and", "seen = store.other > 0 && store.next++ > 1 ? 1 : 0;"],
      ["behind an or", "seen = store.other > 0 || store.next++ > 1 ? 1 : 0;"],
      ["behind a nullish test", "seen = list[0] ?? store.next++;"],
      ["behind a missing list", "seen = missing?.[store.next++] ?? store.next;"],
      ["behind a logical assignment", "seen = 4; seen ||= store.next++;"],
      [
        "after a write through another name",
        "const same = store; seen = (same.next = 2) * 3 + store.next++;",
      ],
      ["behind a missing object", "missing?.push(store.next++); seen = store.next;"],
      ["as a default", "const { id = store.next++ } = { id: 1 }; seen = id;"],
      ["in a callback", "seen = [1, 2].map((one) => one * store.next++)[1];"],
      ["in a loop", "for (const one of [1, 2]) seen += one * store.next++;"],
      ["in a condition", "if (store.next++ > 1) seen = store.next;"],
      ["as an argument", "seen = twice(store.next++) + store.next;"],
    ])("steps it %s", async (_title, step) => {
      const source = `
        const store: Record<string, number> = { next: 1, other: 0 };
        const list: number[] = [];
        let missing: number[] | undefined = undefined;
        let seen = 0;
        const peek = () => store.next;
        const bump = () => { store.next += 1; return store.next; };
        const twice = (value: number) => value * 2 + store.next;
        export const run = (key: "next" | "other") => {
          seen = 0;
          store.next %= 3;
          store.other = (store.other + 1) % 2;
          ${step}
        };
        export const isSmall = () => seen < 40;
      `;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });

  describe("lowers a step whose helper calls process.exit", () => {
    const stock =
      'const stock: Record<string, number> = { a: 1, b: 2 };\nexport const fill = (key: "a" | "b") => {\n  stock[key] = 2;\n};\n';
    const must =
      "const must = (isMet: boolean): asserts isMet => {\n  if (!isMet) process.exit();\n};\n";
    const isStocked = "stock.a! >= 0 && stock.b! >= 0";

    it.each([
      [
        "that takes a condition",
        `${stock}${must}export const buy = (key: "a" | "b") => {\n  must(stock[key]! > 0);\n  must(key === "a" || stock.a! > 0);\n  stock[key]! -= 1;\n};\n`,
        `${stock}export const buy = (key: "a" | "b") => {\n  if (stock[key]! === 0 || (key !== "a" && stock.a === 0)) return;\n  stock[key]! -= 1;\n};\n`,
        isStocked,
      ],
      [
        "that returns a value",
        `${stock}const getLeft = (key: string) => {\n  const count = stock[key];\n  if (count === undefined || count === 0) return process.exit(0);\n  return count;\n};\nexport const buy = (key: "a" | "b" | "c") => {\n  const left = getLeft(key);\n  stock[key] = left - 1;\n};\n`,
        `${stock}export const buy = (key: "a" | "b" | "c") => {\n  const left = stock[key];\n  if (left) stock[key] = left - 1;\n};\n`,
        isStocked,
      ],
      [
        "through another helper, in a loop and in a try",
        `${stock}${must}const take = (key: string, count: number) => {\n  must(stock[key]! >= count);\n  if (count === 2) throw new Error("two");\n  stock[key]! -= count;\n};\nexport const buy = (key: "a" | "b", count: 1 | 2) => {\n  try {\n    for (const part of [count, 3]) {\n      if (part === 3) break;\n      take(key, part);\n    }\n  } catch {\n    stock[key] = 0;\n  }\n};\n`,
        `${stock}export const buy = (key: "a" | "b", count: 1 | 2) => {\n  if (stock[key]! >= count) stock[key] = count === 2 ? 0 : stock[key]! - 1;\n};\n`,
        isStocked,
      ],
      [
        "that changes its argument, or throws",
        `const rows = [{ left: 1 }, { left: 2 }];\nlet failed = 0;\nconst take = (row: { left: number }, count: number) => {\n  if (row.left === 0) process.exit();\n  if (row.left < count) throw new Error("few");\n  row.left -= count;\n  if (count === 2) throw new Error("late");\n};\nexport const buy = (key: 0 | 1, count: 1 | 2) => {\n  try {\n    take(rows[key], count);\n  } catch {\n    failed = (failed + 1) % 3;\n  }\n};\nexport const refill = (key: 0 | 1) => {\n  rows[key].left = 2;\n};\n`,
        `const rows = [{ left: 1 }, { left: 2 }];\nlet failed = 0;\nexport const buy = (key: 0 | 1, count: 1 | 2) => {\n  const row = rows[key];\n  if (row.left === 0) return;\n  if (row.left >= count) row.left -= count;\n  else count = 2;\n  if (count === 2) failed = (failed + 1) % 3;\n};\nexport const refill = (key: 0 | 1) => {\n  rows[key].left = 2;\n};\n`,
        "failed < 3",
      ],
      [
        "that finds the entry the step changes",
        `const rows = [{ left: 1 }, { left: 2 }];\nconst getRow = (key: number) => {\n  const row = rows[key];\n  if (!row) return process.exit();\n  return row;\n};\nexport const fill = (key: 0 | 1 | 2) => {\n  getRow(key).left = 2;\n};\nexport const buy = (key: 0 | 1 | 2) => {\n  const row = getRow(key);\n  if (row.left > 0) row.left -= 1;\n};\n`,
        `const rows = [{ left: 1 }, { left: 2 }];\nexport const fill = (key: 0 | 1 | 2) => {\n  if (key < 2) rows[key].left = 2;\n};\nexport const buy = (key: 0 | 1 | 2) => {\n  if (key < 2 && rows[key].left > 0) rows[key].left -= 1;\n};\n`,
        "rows.every((row) => row.left >= 0)",
      ],
    ])("%s, as Node does", async (_title, steps, returning, invariant) => {
      const holds = `export const holds = () => ${invariant};\n`;
      const explored = await exploreInNode(`${returning}${holds}`, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(`${steps}${holds}`, "spec.ts", "native");
      expect(result.code).not.toMatch(/\\in ApplyTo\(Step\d/);
      expect([result.status, result.distinct], result.message).toEqual([
        explored.status,
        explored.distinctStates,
      ]);
    });

    it("stops where the helper exits after the step changed the state", async () => {
      const result = await checkModel(
        `${stock}${must}export const buy = (key: "a" | "b") => {\n  stock[key]! -= 1;\n  must(stock[key]! >= 0);\n};\n`,
      );
      expect(result.message).toContain(
        '"tla-ts can\'t model an action that changes the state and then calls process.exit"',
      );
    });

    it("stops where an invariant's helper exits", async () => {
      const result = await checkModel(
        `${stock}${must}export const holds = () => {\n  must(stock.a! < 2);\n  return true;\n};\n`,
      );
      expect(result.message).toContain('"tla-ts can\'t check a function that calls process.exit"');
    });
  });

  describe("lowers a step that changes the entry its helper finds", () => {
    const jobs =
      "interface Job {\n  id: number;\n  tries: number;\n  tags: string[];\n}\nconst jobs: Job[] = [{ id: 1, tries: 0, tags: [] }, { id: 2, tries: 1, tags: [] }];\nconst state = { byId: new Map<number, Job>([[1, { id: 1, tries: 0, tags: [] }], [2, { id: 2, tries: 1, tags: [] }]]), current: 1 };\nexport const pick = (id: 1 | 2 | 3) => {\n  state.current = id;\n};\n";
    const holds =
      "export const holds = () => [...jobs, ...state.byId.values()].every((job) => job.tries < 9);\n";

    it.each([
      [
        "with find",
        'const getJob = (id: number) => {\n  const job = jobs.find((entry) => entry.id === id);\n  if (!job) throw new Error("missing");\n  return job;\n};\nexport const retry = (id: 1 | 2) => {\n  const job = getJob(id);\n  if (job.tries < 2) job.tries += 1;\n};\nexport const reset = (id: 1 | 2) => {\n  getJob(id).tries = 0;\n};\n',
      ],
      [
        "in a Map, by a key that another helper reads",
        'const getJob = (id: number) => {\n  const job = state.byId.get(id);\n  if (job === undefined) return process.exit();\n  return job;\n};\nconst getCurrent = () => getJob(state.current);\nconst getTags = (id: number) => getJob(id).tags;\nexport const retry = () => {\n  if (state.current === 3) return;\n  const job = getCurrent();\n  job.tries = (job.tries + 1) % 3;\n};\nexport const tag = (id: 1 | 2) => {\n  if (getTags(id).length < 1) getTags(id).push("late");\n  else getTags(id).pop();\n};\n',
      ],
      [
        "by its index, or a first one",
        "const getAt = (index: number) => {\n  if (index > 1) return jobs[0];\n  return jobs[index];\n};\nexport const retry = (index: 0 | 1 | 2) => {\n  const job = getAt(index);\n  job.tries = (job.tries + 1) % 3;\n};\n",
      ],
      [
        "by two keys, or one of two objects",
        "const grid = [[{ size: 0 }, { size: 1 }], [{ size: 1 }, { size: 0 }]];\nconst sides = { left: { size: 0 }, right: { size: 0 } };\nconst getCell = (row: number, cell: number) => grid[row][cell];\nconst getSide = (id: number) => {\n  if (id > 1) return sides.left;\n  return sides.right;\n};\nexport const flip = (row: 0 | 1, column: 0 | 1) => {\n  const cell = getCell(row, column);\n  cell.size = 1 - cell.size;\n};\nexport const lean = (id: 1 | 2) => {\n  getSide(id).size = 1 - getSide(id).size;\n};\n",
      ],
      [
        "if there is one",
        "const findJob = (id: number) => jobs.find((entry) => entry.id === id);\nexport const retry = (id: 1 | 2 | 3) => {\n  const job = findJob(id);\n  if (!job) return;\n  job.tries = (job.tries + 1) % 3;\n};\n",
      ],
    ])("%s, as Node does", async (_title, steps) => {
      const source = `${jobs}${steps}${holds}`;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      const result = await checkModel(source, "spec.ts", "native");
      expect(result.code).not.toMatch(/\\in ApplyTo\(Step\d/);
      expectCounts(result).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });

    it.each([
      [
        "moves the entry before it changes it",
        "const job = getJob(id);\n  jobs.reverse();\n  job.tries = (job.tries + 1) % 3;",
      ],
      [
        "changes the key that found the entry",
        "const job = getJob(state.current);\n  state.current = 3 - state.current;\n  job.tries = (job.tries + 1) % 3;",
      ],
      [
        "changes what the helper finds next",
        "const other = getJob(3 - id);\n  getJob(id).id = 3 - id;\n  other.id = id;\n  getJob(id).tries = (getJob(id).tries + 1) % 3;",
      ],
      [
        "drops the entry before it changes it",
        "const job = getJob(id);\n  jobs = jobs.map((entry) => ({ ...entry }));\n  job.tries = 9;",
      ],
      ["changes a copy", "getCopy(id).tries = 9;\n  state.current = id;"],
      [
        "catches the helper's error",
        "try {\n    getJob(state.current + 1).tries = 2;\n  } catch {\n    state.current = 1;\n  }",
      ],
      [
        "gets one of two objects from its helper",
        "const getSide = (side: number) => {\n    if (side > 1) return state.left.job;\n    return state.right.job;\n  };\n  getSide(id).tries = (getSide(id).tries + 1) % 3;",
      ],
      [
        "gets the last cell of a row by its number, or of the first row",
        "const getCell = (key: number) => {\n    if (key > 1) return state.grid[key - 1][1];\n    return state.grid[0][1];\n  };\n  const cell = getCell(id);\n  cell.size = (cell.size + id) % 3;",
      ],
      [
        "has a helper that throws, or returns the first entry",
        'const getOpen = () => {\n    if (state.current === 2) throw new Error("closed");\n    return jobs[0];\n  };\n  try {\n    getOpen().tries = id;\n  } catch {\n    state.current = 1;\n  }',
      ],
      [
        "has a helper with a rest parameter",
        'const getNamed = (...names: string[]) => state.byName.get(names[0])!;\n  getNamed("ab").tries = id;',
      ],
      [
        "has a helper that reads the step's own variable, which hides the state's",
        "const state = { current: 2 - id };\n  const getOther = () => jobs[state.current];\n  getOther().tries = (getOther().tries + 1) % 3;",
      ],
      [
        "gets a cell by its row and its column",
        "const getCell = (row: number, cell: number) => state.grid[row][cell];\n  getCell(id - 1, 2 - id).size = (id + state.current) % 3;",
      ],
      [
        "has a helper that changes the state too",
        "const getMarked = (index: number) => {\n    state.current = index + 1;\n    return jobs[index];\n  };\n  getMarked(2 - id).tries = id;",
      ],
      [
        "changes the state in an argument that the helper doesn't take",
        "// @ts-expect-error\n  getJob(id, (state.current = 3 - id)).tries = id;",
      ],
      [
        "has a helper that throws, or returns the whole list",
        'const getJobs = () => {\n    if (state.current === 2) throw new Error("closed");\n    return jobs;\n  };\n  try {\n    getJobs()[0] = { id, tries: 0 };\n  } catch {\n    state.current = 1;\n  }',
      ],
      [
        "gets an entry of one of two lists",
        "const getAny = (key: number) => {\n    if (key > 1) return jobs[0];\n    return spares[0];\n  };\n  getAny(id).tries = (getAny(id).tries + 1) % 3;",
      ],
      [
        "changes an entry of a list that its helper makes",
        "const getNew = () => {\n    const made = jobs.map((entry) => ({ ...entry }));\n    return made[0];\n  };\n  getNew().tries = 9;\n  state.current = id;",
      ],
    ])("checks a step as Node does that %s", async (_title, body) => {
      const source = `interface Job {\n  id: number;\n  tries: number;\n}\nlet jobs: Job[] = [{ id: 1, tries: 0 }, { id: 2, tries: 1 }];\nconst spares: Job[] = [{ id: 1, tries: 0 }];\nconst state = { current: 1, left: { job: { tries: 0 } }, right: { job: { tries: 1 } }, byName: new Map([["a", { tries: 0 }], ["ab", { tries: 1 }]]), grid: [[{ size: 0 }, { size: 1 }], [{ size: 0 }, { size: 1 }]] };\nconst getJob = (id: number) => {\n  const job = jobs.find((entry) => entry.id === id);\n  if (!job) throw new Error("missing");\n  return job;\n};\nconst getCopy = (id: number) => ({ ...getJob(id) });\nexport const run = (id: 1 | 2) => {\n  ${body}\n};\nexport const move = (id: 1 | 2) => {\n  state.current = id;\n};\nexport const holds = () => jobs.every((job) => job.tries < 9);\n`;
      const explored = await exploreInNode(source, "spec.ts");
      expect(explored.error).toBeUndefined();
      expectCounts(await checkModel(source, "spec.ts", "native")).toEqual([
        explored.status,
        explored.distinctStates,
        explored.generatedStates,
      ]);
    });
  });
});
