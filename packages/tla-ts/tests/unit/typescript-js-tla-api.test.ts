import { spawnSync } from "node:child_process";
import {
  globSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import ts from "@typescript/typescript6";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { type ExportCounts, getExportLines } from "../../src/typescript/spec/frame";
import { createLibrary, readJsTlaFiles } from "../../src/typescript/spec/library";
import { getRealmQuery, recordHostRealm } from "../../src/typescript/spec/realm";

interface Outcome {
  status?: string;
  distinctStates?: number;
  name?: string;
  trace?: Record<string, string>[];
  actions?: string[];
  message?: string;
  regions?: { name: string; start: number; end: number; definitions: string[] }[];
  exportCounts?: ExportCounts;
  notes?: string[];
  error?: { name: string; isTlaError: boolean; message: string; exportIndex?: number };
}

interface Budget {
  maxHeapObjects: number;
  heldExports: [number, string][];
}

type TextEdit = [string, string];

interface SpecEdit {
  config?: TextEdit;
  source?: TextEdit;
  module?: { name: string; edit: TextEdit };
}

const getLibraries = () => {
  const directory = dirname(ts.getDefaultLibFilePath({}));
  return readdirSync(directory)
    .filter((fileName) => /^lib\..*\.d\.ts$/.test(fileName))
    .map((fileName) => [fileName, readFileSync(join(directory, fileName), "utf8")] as const);
};

const createApi = (stackSizeMb: number, isBrowser = false) => {
  const worker = new Worker(
    `const { register } = require("node:module");
  const { parentPort, workerData } = require("node:worker_threads");
  // HACK: TypeScript leaves out ts.sys where process.browser is set, as in a browser's bundle.
  if (workerData.isBrowser) process.browser = true;
  // HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
  register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
    next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
  const loading = Promise.all([
    import(workerData.source + "/compile.ts"),
    import(workerData.source + "/parallel.ts"),
    import(workerData.source + "/values.ts"),
    import(workerData.source + "/errors.ts"),
    import(workerData.source + "/typescript/spec/api.ts"),
    import(workerData.source + "/typescript/spec/library.ts"),
    import(workerData.source + "/typescript/spec/prepare.ts"),
    import(workerData.source + "/typescript/spec/realm.ts"),
    import(workerData.source + "/typescript/program.ts"),
  ]);
  let recorded;
  let browserLibrary;
  const getRecorded = (modules) => {
    const [, , , , , library, prepare, realm] = modules;
    if (recorded === undefined) {
      const files = library.readJsTlaFiles(workerData.directory);
      const host = { files, realm: realm.recordHostRealm(realm.getRealmQuery(library.createLibrary(files))) };
      recorded = prepare.prepareHostRuntime(JSON.parse(JSON.stringify(host)));
    }
    return recorded;
  };
  parentPort.on("message", async (request) => {
    const modules = await loading;
    const [compile, parallel, values, errors, api, , , , program] = modules;
    const options = { source: request.source, fileName: request.fileName, files: request.files && new Map(request.files) };
    const getBuiltinModule = process.getBuiltinModule;
    const nodeGlobals = Object.fromEntries(["process", "Buffer", "global", "setImmediate", "clearImmediate"].map((name) => [name, globalThis[name]]));
    const setNodeGlobals = (values) => Object.entries(values).forEach(([name, value]) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }));
    try {
      // HACK: a browser has no Node to parse a file for its early errors, which tla-ts reaches
      // through process.getBuiltinModule.
      const runtime = request.isRecorded ? getRecorded(modules) : undefined;
      if (request.isRecorded) process.getBuiltinModule = undefined;
      // A browser has no file system to read TypeScript's declaration files from, so the website
      // passes their texts.
      if (workerData.isBrowser && browserLibrary === undefined) {
        browserLibrary = program.createLibrary(new Map(workerData.libraries));
      }
      if (workerData.isBrowser) setNodeGlobals(Object.fromEntries(Object.keys(nodeGlobals).map((name) => [name, undefined])));
      const spec = request.isRecorded
        ? api.compileJsTla(
            options,
            runtime,
            { library: request.isLibraryPassed ? browserLibrary : undefined },
            request.budget && new Map(request.budget.heldExports),
          )
        : await compile.compile(options);
      setNodeGlobals(nodeGlobals);
      process.getBuiltinModule = getBuiltinModule;
      // The website checks a spec again, as it is, where its search passes the states it graphs.
      const getEditedConfig = (edit) => {
        const [first, second] = spec.loadModule("ProgramCode").match(/^Code\\w+_[12](?=\\()/gm) ?? [];
        return spec.config.replace(...edit).replace("FirstCode", first).replace("SecondCode", second);
      };
      const { config, source, module } = request.specEdit ?? {};
      const checkSpec = () =>
        parallel.check({
          ...spec,
          config: config === undefined ? spec.config : getEditedConfig(config),
          source: source === undefined ? spec.source : spec.source.replace(...source),
          loadModule: module === undefined
            ? spec.loadModule
            : (name) => name === module.name ? spec.loadModule(name).replace(...module.edit) : spec.loadModule(name),
          onPrint: () => {},
          maxHeapObjects: request.budget?.maxHeapObjects,
          exportChecks: request.budget && spec.exportTables && { tables: spec.exportTables, mark: () => {} },
        });
      const result = request.isCheckedTwice ? await checkSpec().then(checkSpec) : await checkSpec();
      parentPort.postMessage({
        id: request.id,
        outcome: {
          status: result.status,
          name: result.violation?.name,
          trace: result.violation?.trace.map((step) =>
            Object.fromEntries(Object.entries(step.state).map(([key, value]) => [key, values.formatValue(value)])),
          ),
          actions: result.violation?.trace.slice(1).map((step) => step.label?.split(" ")[0]),
          message: result.failure?.message,
          distinctStates: result.distinctStates,
          regions: spec.regions,
          exportCounts: spec.exportCounts,
          notes: spec.notes,
        },
      });
    } catch (error) {
      setNodeGlobals(nodeGlobals);
      process.getBuiltinModule = getBuiltinModule;
      parentPort.postMessage({
        id: request.id,
        outcome: { error: { name: error.constructor.name, isTlaError: error instanceof errors.TlaError, message: error.message, exportIndex: error.exportIndex } },
      });
    }
  });`,
    {
      eval: true,
      workerData: {
        source: pathToFileURL(join(import.meta.dirname, "../../src")).href,
        directory: join(import.meta.dirname, "../../ecmascript"),
        isBrowser,
        libraries: isBrowser ? getLibraries() : [],
      },
      resourceLimits: { stackSizeMb },
    },
  );
  worker.unref();
  afterAll(() => worker.terminate());
  const pending: ((outcome: Outcome) => void)[] = [];
  worker.on("message", (response: { id: number; outcome: Outcome }) =>
    pending[response.id](response.outcome),
  );
  return (
    source: string,
    fileName: string,
    isRecorded = false,
    isLibraryPassed = true,
    files?: Record<string, string>,
    isCheckedTwice = false,
    budget?: Budget,
    specEdit?: SpecEdit,
  ) =>
    new Promise<Outcome>((resolve) => {
      worker.postMessage({
        id: pending.length,
        source,
        fileName,
        isRecorded,
        isLibraryPassed,
        files: files && Object.entries(files),
        isCheckedTwice,
        budget,
        specEdit,
      });
      pending.push(resolve);
    });
};

const getOutcome = createApi(256);

const getCliStackOutcome = createApi(8);

const getBrowserOutcome = createApi(256, true);

beforeAll(() =>
  Promise.all([
    getOutcome("", "empty.ts"),
    getOutcome("", "empty.ts", true),
    getCliStackOutcome("", "empty.ts"),
    getBrowserOutcome("", "empty.ts", true),
  ]),
);

const getFailure = (outcome: Outcome) => outcome.message ?? outcome.error?.message;

const runNode = (files: Record<string, string>, entry: string, environment = process.env) => {
  const directory = mkdtempSync(join(tmpdir(), "js-tla-api-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), text);
  }
  const result = spawnSync(process.execPath, [join(directory, entry)], {
    encoding: "utf8",
    env: environment,
  });
  rmSync(directory, { recursive: true });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

describe("compile and check a script as Node runs it", () => {
  describe("compute what Node computes", () => {
    const getSource = (expected: string) =>
      `const sorted = [3, 1, 2].sort((left, right) => left - right).map((value) => value * 2);\nif (sorted.join() !== "${expected}") throw new Error(sorted.join());\n`;

    it("agrees with Node", async () => {
      expect(runNode({ "sorted.ts": getSource("2,4,6") }, "sorted.ts").status).toBe(0);
      expect(await getOutcome(getSource("2,4,6"), "sorted.ts")).toMatchObject({
        status: "success",
      });
    });

    it("rejects another result", async () => {
      expect(runNode({ "sorted.ts": getSource("2,4,7") }, "sorted.ts").stderr).toContain(
        "Error: 2,4,6",
      );
      const outcome = await getOutcome(getSource("2,4,7"), "sorted.ts");
      expect(outcome).toMatchObject({ status: "error", distinctStates: 0 });
      expect(getFailure(outcome)).toContain('"2,4,6"');
    });

    it("agrees with Node on a browser's worker", async () => {
      expect(await getBrowserOutcome(getSource("2,4,6"), "sorted.ts", true)).toMatchObject({
        status: "success",
      });
    });

    it("rejects another result on a browser's worker", async () => {
      expect(getFailure(await getBrowserOutcome(getSource("2,4,7"), "sorted.ts", true))).toContain(
        '"2,4,6"',
      );
    });
  });

  describe("load the built-in module that process.getBuiltinModule names on a browser's worker", () => {
    const getSource = (id: string) =>
      `const hooks = globalThis.process?.getBuiltinModule?.("${id}");\nif (typeof hooks?.AsyncResource !== "function") throw new Error("no AsyncResource in ${id}");\n`;

    it("agrees with Node", async () => {
      expect(runNode({ "hooks.ts": getSource("node:async_hooks") }, "hooks.ts").status).toBe(0);
      expect(
        await getBrowserOutcome(getSource("node:async_hooks"), "hooks.ts", true),
      ).toMatchObject({ status: "success" });
    });

    it("rejects an id that isn't built in", async () => {
      expect(runNode({ "hooks.ts": getSource("node:async_hook") }, "hooks.ts").stderr).toContain(
        "Error: no AsyncResource in node:async_hook",
      );
      expect(
        getFailure(await getBrowserOutcome(getSource("node:async_hook"), "hooks.ts", true)),
      ).toContain('"no AsyncResource in node:async_hook"');
    });
  });

  describe("stop at Buffer on a browser's worker, which has no source for Node's buffer module", () => {
    const named = 'if (typeof Buffer !== "function") throw new Error(typeof Buffer);\n';
    const used = 'if (Buffer.from("ab").length !== 2) throw new Error("length");\n';

    it("names Buffer as Node does", async () => {
      expect(runNode({ "named.ts": named }, "named.ts").status).toBe(0);
      expect(await getBrowserOutcome(named, "named.ts", true)).toMatchObject({
        status: "success",
      });
    });

    it("stops at a call that Node runs", async () => {
      expect(runNode({ "used.ts": used }, "used.ts").status).toBe(0);
      expect(getFailure(await getBrowserOutcome(used, "used.ts", true))).toContain(
        "tla-ts can't run Node's buffer, which it doesn't model yet",
      );
    });
  });

  describe("fail with the value that a script throws", () => {
    const getSource = (factor: number) => `if (${factor} * 7 === 42) throw 42;\n`;

    it("agrees with Node", async () => {
      expect(runNode({ "thrown.ts": getSource(6) }, "thrown.ts").stderr).toContain("42");
      expect(getFailure(await getOutcome(getSource(6), "thrown.ts"))).toContain('"42"');
    });

    it("rejects another result", async () => {
      expect(runNode({ "thrown.ts": getSource(5) }, "thrown.ts").status).toBe(0);
      expect(await getOutcome(getSource(5), "thrown.ts")).toMatchObject({
        status: "success",
      });
    });
  });

  describe("fail with the value that a script computes and throws", () => {
    const getSource = (factor: number) =>
      `const product = ${factor} * 7;\nif (product === 42) throw product;\n`;

    it("agrees with Node", async () => {
      expect(runNode({ "thrown.ts": getSource(6) }, "thrown.ts").stderr).toContain("42");
      expect(getFailure(await getOutcome(getSource(6), "thrown.ts"))).toContain('"42"');
    });

    it("rejects another result", async () => {
      expect(runNode({ "thrown.ts": getSource(5) }, "thrown.ts").status).toBe(0);
      expect(await getOutcome(getSource(5), "thrown.ts")).toMatchObject({
        status: "success",
      });
    });
  });

  describe("fail where a promise rejects with no handler", () => {
    const getSource = (expected: number) =>
      `Promise.resolve(1).then((value) => {\n  if (value !== ${expected}) throw new Error("unexpected");\n});\n`;

    it("agrees with Node", async () => {
      expect(runNode({ "rejected.ts": getSource(2) }, "rejected.ts").stderr).toContain(
        "Error: unexpected",
      );
      expect(getFailure(await getOutcome(getSource(2), "rejected.ts"))).toContain(
        "A promise rejected with no handler",
      );
    });

    it("rejects another result", async () => {
      expect(runNode({ "rejected.ts": getSource(1) }, "rejected.ts").status).toBe(0);
      expect(getFailure(await getOutcome(getSource(1), "rejected.ts"))).toBeUndefined();
    });
  });

  describe("throw TlaTypeScriptError where tla-ts can't run the program", () => {
    const getSource = (call: string) => `const value = ${call};\nif (value !== 2) throw value;\n`;

    it("agrees with Node", async () => {
      expect(runNode({ "direct.ts": getSource("1 + 1") }, "direct.ts").status).toBe(0);
      expect(await getOutcome(getSource("1 + 1"), "direct.ts")).toMatchObject({
        status: "success",
      });
    });

    it("rejects another result", async () => {
      expect(runNode({ "timer.ts": getSource("(setTimeout, 2)") }, "timer.ts").status).toBe(0);
      expect((await getOutcome(getSource("(setTimeout, 2)"), "timer.ts")).error).toEqual(
        expect.objectContaining({ name: "TlaTypeScriptError", isTlaError: true }),
      );
    });
  });

  describe("decides a direct eval's syntax on the website as the CLI does", () => {
    const getSource = (expected: string) =>
      `function run() {\n  let caught = "";\n  try {\n    eval("let q = 1; let q = 2;");\n  } catch (error) {\n    caught = (error as Error).name;\n  }\n  return [eval("1 + 1"), caught].join();\n}\nconst result = run();\nif (result !== "${expected}") throw new Error(result);\n`;

    it("agrees with Node", async () => {
      expect(runNode({ "evaluated.ts": getSource("2,SyntaxError") }, "evaluated.ts").status).toBe(
        0,
      );
      expect(await getOutcome(getSource("2,SyntaxError"), "evaluated.ts")).toMatchObject({
        status: "success",
      });
      expect(
        await getBrowserOutcome(getSource("2,SyntaxError"), "evaluated.ts", true),
      ).toMatchObject({ status: "success" });
    });

    it("rejects another result", async () => {
      expect(runNode({ "evaluated.ts": getSource("2,") }, "evaluated.ts").stderr).toContain(
        "Error: 2,SyntaxError",
      );
      expect(getFailure(await getOutcome(getSource("2,"), "evaluated.ts"))).toContain(
        '"2,SyntaxError"',
      );
      expect(getFailure(await getBrowserOutcome(getSource("2,"), "evaluated.ts", true))).toContain(
        '"2,SyntaxError"',
      );
    });
  });
});

describe("compile and check a model whose actions Node runs", () => {
  const getSource = (limit: number) =>
    `let count = 0;\n\nexport const increment = () => {\n  if (count < ${limit}) count += 1;\n};\n\nexport const reset = () => {\n  count = 0;\n};\n\nexport const bounded = () => count <= 2;\n`;
  // The invariant after each action that Node runs in turn from the module's start.
  const replay = (source: string, actions: string[]) =>
    JSON.parse(
      runNode(
        {
          "counter.ts": source,
          "replay.mts": `import * as model from "./counter.ts";\nconst held = [model.bounded()];\nfor (const action of ${JSON.stringify(actions)}) {\n  model[action]();\n  held.push(model.bounded());\n}\nconsole.log(JSON.stringify(held));\n`,
        },
        "replay.mts",
      ).stdout,
    );

  it("agrees with Node", async () => {
    const outcome = await getOutcome(getSource(3), "counter.ts");
    expect(outcome).toMatchObject({
      status: "invariant-violation",
      name: "bounded",
      trace: [{ count: "0" }, { count: "1" }, { count: "2" }, { count: "3" }],
    });
    expect(replay(getSource(3), outcome.actions ?? [])).toEqual([true, true, true, false]);
  });

  it("rejects another result", async () => {
    expect(await getOutcome(getSource(2), "counter.ts")).toMatchObject({
      status: "success",
    });
    expect(replay(getSource(2), ["increment", "increment", "increment"])).toEqual([
      true,
      true,
      true,
      true,
    ]);
  });

  it("agrees with Node on a browser's worker", async () => {
    const outcome = await getBrowserOutcome(getSource(3), "counter.ts", true);
    expect(outcome).toEqual(await getOutcome(getSource(3), "counter.ts"));
    expect(replay(getSource(3), outcome.actions ?? [])).toEqual([true, true, true, false]);
  });

  it("rejects another result on a browser's worker", async () => {
    expect(await getBrowserOutcome(getSource(2), "counter.ts", true)).toMatchObject({
      status: "success",
    });
  });
});

describe("check a compiled model whose step makes two variables hold one object", () => {
  const getSource = (most: number) => `interface Seat { taken: number }
const box: { seats: Seat[]; held: Seat | null } = { seats: [{ taken: 0 }, { taken: 0 }], held: null };
export const hold = (index: 0 | 1) => {
  box.held = box.seats[index];
};
export const take = () => {
  if (box.held !== null && box.held.taken < 2) box.held.taken += 1;
};
export const isFree = () => box.seats[0].taken + box.seats[1].taken < ${most};
`;
  const replay = (source: string, actions: string[]) =>
    JSON.parse(
      runNode(
        {
          "seats.ts": source,
          "replay.mts": `import * as model from "./seats.ts";\nconst held = [model.isFree()];\nfor (const action of ${JSON.stringify(actions)}) {\n  const call = /^(\\w+)(?:\\((.*)\\))?$/.exec(action);\n  model[call[1]](...JSON.parse("[" + (call[2] ?? "") + "]"));\n  held.push(model.isFree());\n}\nconsole.log(JSON.stringify(held));\n`,
        },
        "replay.mts",
      ).stdout,
    );

  it.each([
    ["Node", getOutcome, false],
    ["a browser's worker", getBrowserOutcome, true],
  ])("agrees with Node on %s", async (_title, getResult, isRecorded) => {
    const outcome = await getResult(getSource(2), "seats.ts", isRecorded);
    expect(outcome).toMatchObject({
      status: "invariant-violation",
      name: "isFree",
      actions: ["hold(0)", "take", "take"],
    });
    expect(replay(getSource(2), outcome.actions ?? [])).toEqual([true, true, true, false]);
  });

  it("rejects another result", async () => {
    expect(await getOutcome(getSource(5), "seats.ts")).toMatchObject({
      status: "success",
      distinctStates: 19,
    });
  });

  describe("with an edited config", () => {
    const STOP = {
      status: "error",
      message: expect.stringContaining(
        "tla-ts can't keep an object that two places hold in a model's lowered state yet",
      ),
    };
    const getEditedOutcome = (source: string, config?: TextEdit) =>
      getOutcome(source, "seats.ts", false, true, undefined, false, undefined, { config });

    it.each<[string, TextEdit, object]>([
      [
        "still violates the invariant after a comment",
        ["ALIAS ModelAlias\n", "ALIAS ModelAlias\n\\* mine\n"],
        { status: "invariant-violation", name: "isFree" },
      ],
      [
        "leaves out an invariant that the config leaves out",
        ["INVARIANT isFree\n", ""],
        { status: "success", distinctStates: 19 },
      ],
      [
        "violates an invariant that the config adds",
        ["INVARIANT isFree\n", "INVARIANT Init\n"],
        { status: "invariant-violation", name: "Init" },
      ],
      ["stops where the config changes a constant", ["TsNull = Null", "TsNull = 1"], STOP],
    ])("%s", async (_title, edit, expected) => {
      expect(await getEditedOutcome(getSource(2), edit)).toMatchObject(expected);
    });

    describe("of a model checked up to permutations", () => {
      const symmetric = `import { TLA } from "tla";
type User = "u1" | "u2" | "u3";
TLA.symmetric<User>();
interface Entry { user: User; count: number }
const box: { entries: Entry[]; held: Entry | null } = { entries: [], held: null };
export const add = (user: User) => {
  if (box.entries.length < 2) box.entries.push({ user, count: 0 });
};
export const hold = () => {
  if (box.entries.length > 0) box.held = box.entries[0];
};
export const isShort = () => box.entries.length < 3;
`;

      it.each<[string, TextEdit | undefined, object]>([
        ["finishes as compiled", undefined, { status: "success", distinctStates: 7 }],
        [
          "finishes without an invariant",
          ["INVARIANT isShort\n", ""],
          { status: "success", distinctStates: 7 },
        ],
        ["stops without its symmetry", ["SYMMETRY SymmetricPerms\n", ""], STOP],
      ])("%s", async (_title, edit, expected) => {
        expect(await getEditedOutcome(symmetric, edit)).toMatchObject(expected);
      });
    });
  });

  describe("with a refinement", () => {
    const getRefinedOutcome = (module?: SpecEdit["module"]) =>
      getOutcome(
        `import { TLA } from "tla";\n${getSource(5)}export const refines = TLA.refines("./Abstract.tla", () => ({ total: box.seats[0].taken + box.seats[1].taken }));\n`,
        "seats.tla.ts",
        false,
        true,
        {
          "Abstract.tla":
            "---- MODULE Abstract ----\nEXTENDS Integers\nVARIABLES total\nInit == total = 0\nNext == total < 4 /\\ total' = total + 1\nSpec == Init /\\ [][Next]_total\n====\n",
        },
        false,
        undefined,
        { module },
      );

    it("holds as compiled", async () => {
      expect(await getRefinedOutcome()).toMatchObject({ status: "success", distinctStates: 19 });
    });

    it("stops where the abstract module is edited", async () => {
      const module = { name: "Abstract", edit: ["total < 4", "total < 1"] satisfies TextEdit };
      expect(await getRefinedOutcome(module)).toMatchObject({
        status: "error",
        message: expect.stringContaining(
          "tla-ts can't keep an object that two places hold in a model's lowered state yet",
        ),
      });
    });
  });
});

describe("check a compiled model whose config differs from the generated one", () => {
  const getEditedOutcome = (config?: TextEdit) =>
    getOutcome(
      `import { pick, take } from "./part.ts";\nlet total = 0;\nexport const add = () => {\n  if (total === 0) total = pick();\n};\nexport const other = () => {\n  if (total === 99) total = take();\n};\nexport const isRight = () => total === 0 || total === 41;\n`,
      "model.ts",
      false,
      true,
      {
        "part.ts":
          "let base = 0;\nexport const pick = () => base + 41;\nexport const take = () => base + 42;\n",
      },
      false,
      undefined,
      { config },
    );

  it("violates the invariant that TLC violates where one function's code replaces another's", async () => {
    const edit: TextEdit = [
      "INVARIANT isRight",
      "INVARIANT isRight\nCONSTANT FirstCode <- SecondCode",
    ];
    expect(await getEditedOutcome(edit)).toMatchObject({
      status: "invariant-violation",
      name: "isRight",
      trace: [{ total: "0" }, { total: "42" }],
      distinctStates: 2,
    });
  });

  it("stops as TLC does without a generated replacement", async () => {
    expect(await getEditedOutcome(["CONSTANT CallCode <- ProgramCallCode\n", ""])).toMatchObject({
      status: "error",
      message: expect.stringContaining("tla-ts can't run CallCode without a program"),
      distinctStates: 1,
    });
  });

  it("stops as TLC does with another value for a generated constant", async () => {
    expect(await getEditedOutcome(["None = None", "None = 0"])).toMatchObject({
      status: "error",
      message: expect.stringContaining(
        "Attempted to check equality of integer 0 with non-integer:",
      ),
    });
  });

  it("holds the invariant that TLC holds with the generated config", async () => {
    expect(await getEditedOutcome()).toMatchObject({ status: "success", distinctStates: 2 });
  });
});

describe("check an edited spec whose program tla-ts compiles again during the check", () => {
  const RECOMPILED_ERROR = {
    error: {
      name: "TlaUnsupportedError",
      isTlaError: true,
      message:
        "This check had to compile the program again to run an eval string or use a host answer. tla-ts can't carry your changes to the compiled source or its modules over to the new one. Make your changes in the program's files or in the config instead, then compile again.",
      exportIndex: undefined,
    },
  };
  const HOST_ANSWER = `new Intl.NumberFormat("de-DE").format(1234.5 + total)`;

  for (const [title, declaration, text] of [
    ["an eval string", `const text = eval(['"', "1.234,5", '"'].join(""));\n`, "text"],
    ["a host answer", "", HOST_ANSWER],
  ]) {
    describe(title, () => {
      const getEditedOutcome = (specEdit?: SpecEdit) =>
        getOutcome(
          `${declaration}let total = 0;\nexport const add = () => {\n  if (total === 0) {\n    total = 1;\n    total = ${text}.length;\n  }\n};\nexport const isRight = () => total === 0 || total === 7;\nexport const isLow = () => total < 1;\n`,
          "model.ts",
          false,
          true,
          undefined,
          false,
          undefined,
          specEdit,
        );

      it("violates an invariant of the generated config", async () => {
        expect(await getEditedOutcome()).toMatchObject({
          status: "invariant-violation",
          name: "isLow",
          trace: [{ total: "0" }, { total: "7" }],
        });
      });

      it("leaves out an invariant that the config leaves out", async () => {
        const outcome = await getEditedOutcome({ config: ["INVARIANT isLow\n", ""] });
        expect(outcome).toMatchObject({ status: "success", distinctStates: 2 });
      });

      it("violates an invariant that the config adds", async () => {
        const config: TextEdit = ["INVARIANT isLow\n", "INVARIANT Init\n"];
        expect(await getEditedOutcome({ config })).toMatchObject({
          status: "invariant-violation",
          name: "Init",
          trace: [{ total: "0" }, { total: "7" }],
        });
      });

      it("stops where the source is edited", async () => {
        const source: TextEdit = ["\n====", "\nNoTotal == TRUE\n===="];
        expect(await getEditedOutcome({ source })).toEqual(RECOMPILED_ERROR);
      });
    });
  }

  it("stops at an eval string where the config replaces a constant and adds an invariant", async () => {
    const outcome = await getOutcome(
      `import { pick, take } from "./part.ts";\nconst text = eval(['"', "1.234,5", '"'].join(""));\nlet total = 0;\nexport const add = () => {\n  if (total === 0) total = pick() + text.length;\n};\nexport const other = () => {\n  if (total === 99) total = take();\n};\nexport const isRight = () => total === 0 || total === 48;\n`,
      "model.ts",
      false,
      true,
      { "part.ts": "export const pick = () => 41;\nexport const take = () => 42;\n" },
      false,
      undefined,
      {
        config: [
          "INVARIANT isRight",
          "INVARIANT isRight\nINVARIANT Init\nCONSTANT FirstCode <- SecondCode",
        ],
      },
    );
    expect(outcome).toMatchObject({
      status: "error",
      message: expect.stringContaining(
        "tla-ts can't run eval of a string that the program doesn't spell out",
      ),
    });
  });

  describe("a refinement whose abstract module is edited", () => {
    const getEditedOutcome = (text: string, specEdit?: SpecEdit) =>
      getOutcome(
        `import { TLA } from "tla";\nlet total = 0;\nexport const add = () => {\n  if (total < 2 && ${text}.length === 7) total += 1;\n};\nexport const refines = TLA.refines("./Abstract.tla", () => ({ total }));\n`,
        "model.tla.ts",
        false,
        true,
        {
          "Abstract.tla":
            "---- MODULE Abstract ----\nEXTENDS Integers\nVARIABLES total\nInit == total = 0\nNext == total < 2 /\\ total' = total + 1\nSpec == Init /\\ [][Next]_total\n====\n",
        },
        false,
        undefined,
        specEdit,
      );
    const module = { name: "Abstract", edit: ["total < 2", "total < 1"] satisfies TextEdit };

    it("holds as compiled", async () => {
      expect(await getEditedOutcome(HOST_ANSWER)).toMatchObject({ status: "success" });
    });

    it("is violated where the check compiles the program once", async () => {
      const outcome = await getEditedOutcome(`"1.234,5"`, { module });
      expect(outcome).toMatchObject({ status: "liveness-violation" });
    });

    it("stops where the check compiles the program again", async () => {
      expect(await getEditedOutcome(HOST_ANSWER, { module })).toEqual(RECOMPILED_ERROR);
    });

    it("stops where the source adds an invariant that names a string of the runtime", async () => {
      const outcome = await getEditedOutcome(HOST_ANSWER, {
        source: ["\n====", '\nIsShallow == TLCGet("level") < 9\n===='],
        config: ["SPECIFICATION", "INVARIANT IsShallow\nSPECIFICATION"],
      });
      expect(outcome).toEqual(RECOMPILED_ERROR);
    });
  });
});

describe("run a step's chain of timers within the CLI's stack", () => {
  const getSource = (count: number) =>
    `let done = 0;\n\nexport async function run() {\n  await new Promise<void>((resolve) => {\n    let left = ${count};\n    const tick = () => {\n      left--;\n      if (left === 0) resolve();\n      else setTimeout(tick, 0);\n    };\n    setTimeout(tick, 0);\n  });\n  done++;\n}\n\nexport const isFirst = () => done < 1;\n`;

  it("agrees with Node", async () => {
    expect(
      runNode(
        {
          "chain.ts": getSource(3),
          "run.mts": `import * as model from "./chain.ts";\nawait model.run();\nconsole.log(model.isFirst());\n`,
        },
        "run.mts",
      ).stdout,
    ).toBe("false\n");
    expect(await getCliStackOutcome(getSource(3), "chain.ts")).toMatchObject({
      status: "invariant-violation",
      name: "isFirst",
    });
  });

  it("runs 9,600 timers in one step", async () => {
    expect(await getCliStackOutcome(getSource(9600), "chain.ts")).toMatchObject({
      status: "invariant-violation",
      name: "isFirst",
    });
  });
});

describe("make an error in a job whose promises wait for each other", () => {
  it("stops at the stack's limit, where Node never ends", async () => {
    const source = `let seen = "";
export const run = () => {
  let settle: (value: unknown) => void = () => {};
  const start = new Promise((resolve) => { settle = resolve; });
  void start.then(() => {}).then(settle);
  void Promise.resolve(1).then(() => { seen = new Error("late").message; }).then(settle);
};
`;
    const outcome = await getCliStackOutcome(source, "cycle.ts");
    expect(outcome.status).toBe("error");
    expect(outcome.message).toContain("StackOverflowError");
  });
});

describe("run 30,000 awaits that throw at once in one step", () => {
  const source = `let left = -1;
const promise = Promise.resolve();
Object.defineProperty(promise, "constructor", { get() { throw 0; } });
const work = async () => {
  while (left > 0) {
    try { await promise; } catch { left -= 1; }
  }
};
export const run = () => {
  left = 30000;
  void work();
};
export const isOpen = () => left !== 0;
`;

  it("agrees with Node", async () => {
    expect(
      runNode(
        {
          "awaits.ts": source,
          "run.mts": 'import { isOpen, run } from "./awaits.ts";\nrun();\nconsole.log(isOpen());\n',
        },
        "run.mts",
      ).stdout,
    ).toBe("false\n");
    expect(await getCliStackOutcome(source, "awaits.ts")).toMatchObject({
      status: "invariant-violation",
      name: "isOpen",
    });
  });
});

describe("leave a module's deadlocks unchecked on a browser's worker, as the CLI does", () => {
  const getSource = (invariant: string) =>
    `let done = false;\n\nexport const finish = () => {\n  if (done) throw new Error("twice");\n  done = true;\n};\n${invariant}`;

  it("agrees with the CLI", async () => {
    expect(await getBrowserOutcome(getSource(""), "once.ts", true)).toMatchObject({
      status: "success",
      distinctStates: 2,
    });
  });

  it("rejects another result", async () => {
    expect(
      await getBrowserOutcome(getSource("\nexport const open = () => !done;\n"), "once.ts", true),
    ).toMatchObject({ status: "invariant-violation", name: "open" });
  });
});

describe("compile a program on a browser's worker, which has no files", () => {
  const getSource = (limit: string) =>
    `${limit}\n\nlet count = 0;\n\nexport const increment = () => {\n  if (count < limit) count += 1;\n};\n\nexport const reset = () => {\n  count = 0;\n};\n\nexport const bounded = () => count <= 2;\n`;

  it("checks a JavaScript model as Node runs it", async () => {
    const source = getSource("const limit = 3;");
    const outcome = await getBrowserOutcome(source, "counter.js", true);
    expect(outcome).toMatchObject({
      status: "invariant-violation",
      name: "bounded",
      trace: [{ count: "0" }, { count: "1" }, { count: "2" }, { count: "3" }],
    });
    const replay = `import * as model from "./counter.js";\nconst held = [model.bounded()];\nfor (const action of ${JSON.stringify(outcome.actions)}) {\n  model[action]();\n  held.push(model.bounded());\n}\nconsole.log(JSON.stringify(held));\n`;
    expect(
      JSON.parse(runNode({ "counter.js": source, "replay.mjs": replay }, "replay.mjs").stdout),
    ).toEqual([true, true, true, false]);
  });

  it("rejects another result of a JavaScript model", async () => {
    expect(
      await getBrowserOutcome(getSource("const limit = 2;"), "counter.js", true),
    ).toMatchObject({ status: "success" });
  });

  // Node fails to load a module whose import names a file it lacks, and tla-ts stops there.
  it("stops at an import of a file it lacks, as Node fails to load it", async () => {
    const source = getSource('import { limit } from "./limit.ts";');
    expect(runNode({ "counter.ts": source }, "counter.ts").stderr).toContain(
      "ERR_MODULE_NOT_FOUND",
    );
    expect(
      runNode({ "counter.ts": source, "limit.ts": "export const limit = 3;\n" }, "counter.ts")
        .status,
    ).toBe(0);
    expect((await getBrowserOutcome(source, "counter.ts", true)).error).toEqual({
      name: "TlaTypeScriptError",
      isTlaError: true,
      message: "counter.ts:1:1 tla-ts can't load the module ./limit.ts",
    });
  });

  it("stops at a require of a file it lacks, as Node fails to load it", async () => {
    const source =
      'const { limit } = require("./limit.cjs");\nif (limit !== 3) throw new Error("limit");\n';
    expect(runNode({ "main.cjs": source }, "main.cjs").stderr).toContain("MODULE_NOT_FOUND");
    expect(
      runNode({ "main.cjs": source, "limit.cjs": "exports.limit = 3;\n" }, "main.cjs").status,
    ).toBe(0);
    expect((await getBrowserOutcome(source, "main.cjs", true)).error).toEqual({
      name: "TlaTypeScriptError",
      isTlaError: true,
      message: "main.cjs:1:27 tla-ts can't load the module ./limit.cjs",
    });
  });

  it.each(["main.js", "main.mjs"])(
    "places a type on the first line of %s where tsc places it",
    async (fileName) => {
      const source =
        "const limit: number = 3;\nlet total = 0;\nexport const isSmall = () => total < limit;\n";
      expect((await getBrowserOutcome(source, fileName, true)).error).toEqual({
        name: "TlaTypeScriptError",
        isTlaError: true,
        message: `${fileName}:1:14 Type annotations can only be used in TypeScript files.`,
      });
    },
  );

  it("stops at a model's types without TypeScript's declaration files", async () => {
    const source = getSource("const limit = 3;");
    expect((await getBrowserOutcome(source, "counter.ts", true, false)).error).toEqual({
      name: "TlaTypeScriptError",
      isTlaError: true,
      message:
        "tla-ts can't read TypeScript's declaration files without a file system, so a host without one passes their texts",
    });
    expect(await getBrowserOutcome(source, "counter.ts", true)).toMatchObject({
      status: "invariant-violation",
    });
  });

  it("stops at the import that JSX's calls make", async () => {
    expect(
      (await getBrowserOutcome("export const view = () => <p>hi</p>;\n", "view.tsx", true)).error,
    ).toEqual({
      name: "TlaTypeScriptError",
      isTlaError: true,
      message: "view.tsx:1:1 tla-ts can't load the module react/jsx-runtime",
    });
  });
});

describe("run a program on the files that a host passes, as Node runs it on them", () => {
  const getPackageFiles = (name: string, directory: string) =>
    Object.fromEntries(
      globSync("**/*", { cwd: directory, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
          const path = join(entry.parentPath, entry.name);
          return [
            `node_modules/${name}/${path.slice(directory.length + 1)}`,
            readFileSync(path, "utf8"),
          ];
        }),
    );
  const getHostFiles = (files: Record<string, string>) =>
    Object.fromEntries(Object.entries(files).map((entry) => [`/${entry[0]}`, entry[1]]));

  describe("check the website's search box on React's files", () => {
    const WEBSITE = join(import.meta.dirname, "../../../website");
    const REACT = {
      ...getPackageFiles("react", join(WEBSITE, "node_modules/react")),
      ...getPackageFiles("react-dom", join(WEBSITE, "node_modules/react-dom")),
    };
    const SOURCE = readFileSync(join(WEBSITE, "src/examples/search-box.tsx"), "utf8");
    const RACE = ['type("t")', 'type("tl")', 'respond("tl")', 'respond("t")'];
    const replay = (source: string, actions: string[]) =>
      JSON.parse(
        runNode(
          {
            ...REACT,
            "search-box.mjs": ts.transpileModule(source, {
              fileName: "search-box.tsx",
              compilerOptions: { jsx: ts.JsxEmit.ReactJSX },
            }).outputText,
            "replay.mjs": `import * as model from "./search-box.mjs";\nconst held = [model.showsLatest()];\nfor (const action of ${JSON.stringify(actions)}) {\n  const call = /^(\\w+)\\((.*)\\)$/.exec(action);\n  model[call[1]](...JSON.parse("[" + call[2] + "]"));\n  held.push(model.showsLatest());\n}\nconsole.log(JSON.stringify(held));\n`,
          },
          "replay.mjs",
          { NODE_ENV: "production" },
        ).stdout,
      );

    it("agrees with Node", async () => {
      const outcome = await getBrowserOutcome(
        SOURCE,
        "search-box.tsx",
        true,
        true,
        getHostFiles(REACT),
      );
      expect(outcome).toMatchObject({
        status: "invariant-violation",
        name: "showsLatest",
        actions: RACE,
      });
      expect(outcome.trace?.at(-1)).toMatchObject({ query: '"tl"', results: '"t"' });
      expect(replay(SOURCE, outcome.actions ?? [])).toEqual([true, true, true, true, false]);
    });

    it("rejects another result", async () => {
      const source = SOURCE.replace("  results = text;", "  if (text === query) results = text;");
      expect(source).not.toBe(SOURCE);
      expect(
        await getBrowserOutcome(source, "search-box.tsx", true, true, getHostFiles(REACT)),
      ).toMatchObject({ status: "success" });
      expect(replay(source, RACE)).toEqual([true, true, true, true, true]);
    });
  });

  describe("load the file that a package's exports name for Node's conditions", () => {
    const PACKAGE = {
      "node_modules/pick/package.json": JSON.stringify({
        name: "pick",
        exports: {
          ".": { import: "./import.mjs", require: "./require.cjs" },
          "./sub": { browser: "./browser.cjs", node: "./node.cjs", default: "./default.cjs" },
        },
      }),
      "node_modules/pick/import.mjs": 'export const kind = "import";\n',
      "node_modules/pick/require.cjs": 'exports.kind = "require";\n',
      "node_modules/pick/browser.cjs": 'module.exports = "browser";\n',
      "node_modules/pick/node.cjs": 'module.exports = "node";\n',
      "node_modules/pick/default.cjs": 'module.exports = "default";\n',
    };
    const SOURCES: Record<string, (expected: string) => string> = {
      "main.mjs": (expected) =>
        `import { kind } from "pick";\nimport sub from "pick/sub";\nconst seen = kind + " " + sub;\nif (seen !== "${expected}") throw new Error(seen);\n`,
      "main.cjs": (expected) =>
        `const seen = require("pick").kind + " " + require("pick/sub");\nif (seen !== "${expected}") throw new Error(seen);\n`,
    };

    it.each([
      ["main.mjs", "import node"],
      ["main.cjs", "require node"],
    ])("loads the files of %s as Node does", async (entry, expected) => {
      const source = SOURCES[entry](expected);
      expect(runNode({ ...PACKAGE, [entry]: source }, entry, {}).status).toBe(0);
      expect(
        await getBrowserOutcome(source, entry, true, true, getHostFiles(PACKAGE)),
      ).toMatchObject({ status: "success" });
    });

    it.each([
      ["main.mjs", "import default", "import node"],
      ["main.cjs", "require browser", "require node"],
    ])("rejects another file of %s", async (entry, expected, seen) => {
      const source = SOURCES[entry](expected);
      expect(runNode({ ...PACKAGE, [entry]: source }, entry, {}).stderr).toContain(
        `Error: ${seen}`,
      );
      expect(
        getFailure(await getBrowserOutcome(source, entry, true, true, getHostFiles(PACKAGE))),
      ).toContain(seen);
    });
  });

  describe("load the file of a package's export beside its patterns", () => {
    const PACKAGE = {
      "node_modules/patterned/package.json": JSON.stringify({
        name: "patterned",
        exports: { ".": "./index.js", "./dist/*": "./dist/*" },
      }),
      "node_modules/patterned/index.js": 'export const kind = "index";\n',
      "node_modules/patterned/dist/part.js": 'export const kind = "part";\n',
    };
    const getSource = (specifier: string, expected: string) =>
      `import { kind } from "${specifier}";\nif (kind !== "${expected}") throw new Error(kind);\n`;

    it("agrees with Node", async () => {
      const source = getSource("patterned", "index");
      expect(runNode({ ...PACKAGE, "main.mjs": source }, "main.mjs", {}).status).toBe(0);
      expect(
        await getBrowserOutcome(source, "main.mjs", true, true, getHostFiles(PACKAGE)),
      ).toMatchObject({ status: "success" });
    });

    it("rejects another result", async () => {
      const source = getSource("patterned", "part");
      expect(runNode({ ...PACKAGE, "main.mjs": source }, "main.mjs", {}).stderr).toContain(
        "Error: index",
      );
      expect(
        getFailure(await getBrowserOutcome(source, "main.mjs", true, true, getHostFiles(PACKAGE))),
      ).toContain("index");
    });
  });

  describe("load the file that a pattern of a package's exports or imports matches", () => {
    const PACKAGE = {
      "package.json": JSON.stringify({ name: "app", imports: { "#parts/*": "./parts/*.mjs" } }),
      "parts/one.mjs": 'export const kind = "own";\n',
      "node_modules/patterned/package.json": JSON.stringify({
        name: "patterned",
        exports: {
          "./*": "./src/*.js",
          "./internal/*": null,
          "./internal/open/*": "./src/internal/*.js",
        },
      }),
      "node_modules/patterned/src/part.js": 'export const kind = "part";\n',
      "node_modules/patterned/src/internal/hidden.js": 'export const kind = "hidden";\n',
    };
    const getSource = (expected: string) =>
      `import { kind as part } from "patterned/part";\nimport { kind as own } from "#parts/one";\nimport { kind as open } from "patterned/internal/open/hidden";\nconst hidden = await import("patterned/internal/hidden").then(() => "loaded", () => "rejected");\nconst seen = [part, own, open, hidden].join(" ");\nif (seen !== "${expected}") throw new Error(seen);\n`;

    it("agrees with Node", async () => {
      const source = getSource("part own hidden rejected");
      expect(runNode({ ...PACKAGE, "main.mjs": source }, "main.mjs", {}).status).toBe(0);
      expect(
        await getBrowserOutcome(source, "main.mjs", true, true, getHostFiles(PACKAGE)),
      ).toMatchObject({ status: "success" });
    });

    it("rejects another result", async () => {
      const source = getSource("part own hidden loaded");
      expect(runNode({ ...PACKAGE, "main.mjs": source }, "main.mjs", {}).stderr).toContain(
        "Error: part own hidden rejected",
      );
      expect(
        getFailure(await getBrowserOutcome(source, "main.mjs", true, true, getHostFiles(PACKAGE))),
      ).toContain("part own hidden rejected");
    });
  });

  describe("read process.env as Node does in a bundler's environment", () => {
    const PACKAGE = {
      "node_modules/build/package.json": JSON.stringify({ name: "build", exports: "./index.js" }),
      "node_modules/build/index.js":
        'module.exports = process.env.NODE_ENV === "production" ? require("./production.js") : require("./development.js");\n',
      "node_modules/build/production.js": 'module.exports = "production";\n',
      "node_modules/build/development.js": 'module.exports = "development";\n',
    };
    const getSource = (expected: string) =>
      `import build from "build";\nconst seen = [process.env.NODE_ENV, process.env.HOME, build].join();\nif (seen !== ${JSON.stringify(expected)}) throw new Error(seen);\n`;
    const ENVIRONMENT = { NODE_ENV: "production" };

    it("agrees with Node", async () => {
      const source = getSource("production,,production");
      expect(runNode({ ...PACKAGE, "env.mjs": source }, "env.mjs", ENVIRONMENT).status).toBe(0);
      expect(await getOutcome(source, "env.mjs", false, true, getHostFiles(PACKAGE))).toMatchObject(
        { status: "success" },
      );
      expect(
        await getBrowserOutcome(source, "env.mjs", true, true, getHostFiles(PACKAGE)),
      ).toMatchObject({ status: "success" });
    });

    it("rejects another result", async () => {
      const source = getSource(",,development");
      expect(runNode({ ...PACKAGE, "env.mjs": source }, "env.mjs", ENVIRONMENT).stderr).toContain(
        "Error: production,,production",
      );
      expect(
        getFailure(await getOutcome(source, "env.mjs", false, true, getHostFiles(PACKAGE))),
      ).toContain("production,,production");
      expect(
        getFailure(await getBrowserOutcome(source, "env.mjs", true, true, getHostFiles(PACKAGE))),
      ).toContain("production,,production");
    });
  });

  describe("hold an export whose check passes a heap budget on a browser's worker, and check the others", () => {
    const getSource = (isBroken: boolean) =>
      `export const diverge = (isLooped: boolean): number => {\n  const out: unknown[] = [];\n  while (isLooped) out.push([out.length]);\n  return out.length;\n};\n\nexport const head = (isEmpty: boolean): number | undefined => {\n  const items = isEmpty ? ${isBroken ? "undefined" : "[]"} : [1];\n  return (items as number[])[0];\n};\n`;
    const reason =
      "its check ran out of the website's budget of 20000 heap objects and environments";
    const getHeld = (source: string, heldExports: [number, string][]) =>
      getBrowserOutcome(source, "held.ts", true, true, undefined, false, {
        maxHeapObjects: 20_000,
        heldExports,
      });

    const nodeFiles = {
      "held.ts": getSource(true),
      "diverge.mts": 'import { diverge } from "./held.ts";\ndiverge(true);\n',
      "head.mts": 'import { head } from "./held.ts";\nhead(true);\n',
    };

    it("agrees with Node that the diverging export runs out of heap", () => {
      expect(
        runNode(nodeFiles, "diverge.mts", {
          ...process.env,
          NODE_OPTIONS: "--max-old-space-size=20",
        }).stderr,
      ).toContain("JavaScript heap out of memory");
    });

    it("agrees with Node that the other export throws a TypeError", () => {
      expect(runNode(nodeFiles, "head.mts").stderr).toContain(
        "TypeError: Cannot read properties of undefined (reading '0')",
      );
    });

    it("stops at the export whose check passes the budget", async () => {
      expect((await getHeld(getSource(true), [])).error).toMatchObject({
        name: "TlaHeapBudgetError",
        exportIndex: 0,
      });
    });

    it("names the held export and rejects the other's TypeError", async () => {
      const outcome = await getHeld(getSource(true), [[0, reason]]);
      expect(outcome.notes).toContain(`tla-ts calls no diverge: ${reason}`);
      expect(outcome).toMatchObject({ status: "assumption-violation" });
    });

    it("names the held export and passes the other where it reads an empty list", async () => {
      const outcome = await getHeld(getSource(false), [[0, reason]]);
      expect(outcome.notes).toContain(`tla-ts calls no diverge: ${reason}`);
      expect(outcome).toMatchObject({ status: "success" });
    });
  });

  describe("stop at a heap budget in code that can suspend, and in a sloppy function", () => {
    const LOOP = "const out = [];\n  while (out.length < SIZE) out.push({});";
    const MAKE = `const make = (size) => {\n  const out = [];\n  while (out.length < size) out.push({});\n  return out;\n};\n`;
    const PROGRAMS = [
      [
        "an async function after its await",
        "after.mjs",
        `const run = async () => {\n  await null;\n  ${LOOP}\n};\nawait run();\n`,
      ],
      [
        "an async function before its await",
        "before.mjs",
        `const run = async () => {\n  ${LOOP}\n  await null;\n};\nawait run();\n`,
      ],
      ["a module after a top-level await", "top.mjs", `await null;\n${LOOP}\n`],
      [
        "a generator",
        "generator.mjs",
        `const run = function* () {\n  ${LOOP}\n  yield out.length;\n};\nrun().next();\n`,
      ],
      [
        "an indirect eval after a sloppy call",
        "sloppy.mjs",
        `(0, eval)(${JSON.stringify(`function getThis() {\n  return this;\n}\ngetThis();\nvar out = [];\nwhile (out.length < SIZE) out.push({});`)});\n`,
      ],
      [
        "a sloppy function that declares a function in a block",
        "block.cjs",
        `function run() {\n  {\n    function inner() {}\n  }\n  ${LOOP}\n}\nrun();\n`,
      ],
    ];
    const getSized = (text: string, size: number) => text.replaceAll("SIZE", String(size));
    const getBudgeted = (source: string, fileName: string) =>
      getBrowserOutcome(source, fileName, true, true, undefined, false, {
        maxHeapObjects: 2000,
        heldExports: [],
      });

    it.each(PROGRAMS)("stops a loop past the budget in %s", async (_name, fileName, text) => {
      const source = getSized(text, 1500);
      expect(runNode({ [fileName]: source }, fileName).status).toBe(0);
      expect((await getBudgeted(source, fileName)).error).toMatchObject({
        name: "TlaHeapBudgetError",
        message: "tla-ts can't check this program within 2000 heap objects and environments",
      });
    });

    it.each(PROGRAMS)("passes a loop within the budget in %s", async (_name, fileName, text) => {
      expect(await getBudgeted(getSized(text, 300), fileName)).toMatchObject({ status: "success" });
    });

    const MIXED = `${MAKE}const run = async () => {\n  const first = make(SIZE);\n  await null;\n  ${LOOP}\n  const last = make(SIZE);\n  if (first.length + out.length + last.length !== 3 * SIZE) throw new Error("lost");\n};\nawait run();\n`;

    it("counts each object once where native code and the evaluator take turns", async () => {
      const source = getSized(MIXED, 250);
      expect(runNode({ "mixed.mjs": source }, "mixed.mjs").status).toBe(0);
      expect(await getBudgeted(source, "mixed.mjs")).toMatchObject({ status: "success" });
    });

    it("adds up the objects that native code and the evaluator make", async () => {
      expect((await getBudgeted(getSized(MIXED, 400), "mixed.mjs")).error).toMatchObject({
        name: "TlaHeapBudgetError",
      });
    });
  });

  describe("stop at a loop that only adds to an array", () => {
    const getBudgetOutcome = (source: string) =>
      getBrowserOutcome(source, "endless.ts", true, true, undefined, false, {
        maxHeapObjects: 20_000,
        heldExports: [],
      });

    it.each([
      ["a while loop", "while (true) out.push({});"],
      ["a for loop", "for (;;) out.push({});"],
      ["a do loop", "do {\n    out.push({});\n  } while (true);"],
      [
        "a loop that toggles a flag",
        "let isOn = false;\n  for (;;) {\n    isOn = !isOn;\n    out.push({ isOn });\n  }",
      ],
      ["a loop that spreads", "while (true) out.push(...[{}, {}]);"],
      [
        "a loop whose turns run closures",
        "while (true) {\n    const last = {};\n    const getLast = () => last;\n    out.push(getLast());\n  }",
      ],
    ])("names the export and the line of %s", async (_title, loop) => {
      const source = `export const fill = () => {\n  const out: unknown[] = [];\n  ${loop}\n};\n`;
      const line = source.split("\n").findIndex((text) => /^  (?:while|for|do)/.test(text)) + 1;
      expect((await getBudgetOutcome(source)).error).toMatchObject({
        name: "TlaEndlessLoopError",
        exportIndex: 0,
        message: `tla-ts can't finish a call: the loop in fill on line ${line} of endless.ts repeats the same turn and only adds to an array, until Node throws or runs out of memory`,
      });
    });

    it.each([
      ["one item", "[{}]", "for (const item of from) to.push(item);"],
      ["three different items", '[{}, 1, "a"]', "for (const item of from) to.push(item);"],
      [
        "the items that a test keeps",
        "[{ isKept: false }, { isKept: true }]",
        "for (const item of from) if (item.isKept) to.push(item);",
      ],
      [
        "a copy of each item",
        "[{ id: 1 }, { id: 2 }]",
        "for (const item of from) to.push({ ...item });",
      ],
      ["what a call returns", "[{}]", "for (const item of from) to.push(wrap(item) && {});"],
      ["each item by one name", "[{}]", "for (const item of to) to.push(item);", "[], list"],
      ["new items by a parameter", "[{}]", "while (true) to.push({});", "[], list"],
    ])(
      "names the function where a loop adds %s to an array",
      async (_title, list, loop, given = "list, list") => {
        const source = `const wrap = (value: unknown) => ({ value });\nconst addAll = (from: any[], to: any[]) => {\n  ${loop}\n};\nexport const fill = () => {\n  const list = ${list};\n  addAll(${given});\n  return wrap(1);\n};\n`;
        expect((await getBudgetOutcome(source)).error).toMatchObject({
          name: "TlaEndlessLoopError",
          exportIndex: 0,
          message:
            "tla-ts can't finish a call: the loop in addAll on line 3 of endless.ts repeats the same turn and only adds to an array, until Node throws or runs out of memory",
        });
      },
    );

    it.each([
      [
        "runs at the top level of a module",
        "const out: unknown[] = [];\nwhile (true) out.push({});\nexport {};\n",
      ],
      [
        "runs in a block at the top level of a module",
        "{\n  const out: unknown[] = [];\n  while (true) out.push({});\n}\nexport {};\n",
      ],
      [
        "runs where a shared buffer exists",
        "const buffer = new SharedArrayBuffer(4);\nconst fill = () => {\n  const out: unknown[] = [];\n  while (true) out.push({});\n};\nfill();\nbuffer.slice(0);\n",
      ],
      [
        "reads an array by index",
        "const fill = (from: object[], to: object[]) => {\n  for (let index = 0; index < from.length; index++) to.push({ ...from[index] });\n};\nconst list = [{}];\nfill(list, list);\n",
      ],
      [
        "reads an array that an object holds too",
        "const box = { list: [{}] };\nconst fill = (from: object[], to: object[]) => {\n  for (const item of from) to.push({ ...item });\n};\nfill(box.list, box.list);\nbox.list.pop();\n",
      ],
      [
        "counts its turns",
        "const fill = () => {\n  const out: unknown[] = [];\n  let count = 0;\n  while (true) {\n    count++;\n    out.push({});\n  }\n};\nfill();\n",
      ],
    ])("fills the heap for a loop that %s", async (_title, source) => {
      expect((await getBudgetOutcome(source)).error).toMatchObject({ name: "TlaHeapBudgetError" });
    });

    it.each([
      [
        "reads its length",
        "const out: number[] = [];\n  while (true) {\n    if (out.length === LIMIT) return out.length;\n    out.push(1);\n  }",
      ],
      [
        "reads what push returns",
        "const out: number[] = [];\n  while (out.push(1) !== LIMIT);\n  return out.length;",
      ],
      [
        "calls a closure that reads it",
        "const out: number[] = [];\n  const isFull = () => out.length === LIMIT;\n  while (!isFull()) out.push(1);\n  return out.length;",
      ],
      [
        "reads it by another name",
        "const out: number[] = [];\n  const view = out;\n  while (view.length < LIMIT) out.push(1);\n  return out.length;",
      ],
      [
        "reads it through a field",
        "const out: number[] = [];\n  const box = { list: out };\n  while (box.list.length < LIMIT) out.push(1);\n  return out.length;",
      ],
      [
        "reads it through a map",
        'const out: number[] = [];\n  const map = new Map([["out", out]]);\n  while (map.get("out")!.length < LIMIT) out.push(1);\n  return out.length;',
      ],
      [
        "reads it through a generator",
        "const out: number[] = [];\n  const lengths = (function* () {\n    while (true) yield out.length;\n  })();\n  while (lengths.next().value! < LIMIT) out.push(1);\n  return out.length;",
      ],
      [
        "pauses at each turn",
        "const filler = (function* (): Generator<void, void, number> {\n    const out: number[] = [];\n    while (true) out.push(yield);\n  })();\n  let count = 0;\n  while (count < LIMIT) {\n    filler.next(1);\n    count++;\n  }\n  return count;",
      ],
      [
        "reads it through an eval",
        'const out: number[] = [];\n  while (eval("out.length") < LIMIT) out.push(1);\n  return out.length;',
      ],
      [
        "calls a closure that an eval made",
        'const out: number[] = [];\n  const isFull = eval("() => out.length === LIMIT");\n  while (!isFull()) out.push(1);\n  return out.length;',
      ],
      [
        "calls its caller's closure",
        "const list: number[] = [];\n  const fill = (values: number[], isFull: () => boolean) => {\n    const out = values;\n    while (!isFull()) out.push(1);\n    return out.length;\n  };\n  return fill(list, () => list.length === LIMIT);",
      ],
      [
        "pushes to a proxy",
        'const list: number[] = [];\n  const set = (target: number[], key: string | symbol, value: unknown) => {\n    if (target.length === LIMIT) throw new Error("full");\n    return Reflect.set(target, key, value);\n  };\n  const out = new Proxy(list, { set });\n  try {\n    while (true) out.push(1);\n  } catch {\n    return list.length;\n  }',
      ],
      [
        "pushes to a subclass",
        "class Bounded extends Array<number> {\n    push(value: number) {\n      return bounded.call(this, value);\n    }\n  }\n  const out = new Bounded();\n  try {\n    while (true) out.push(1);\n  } catch {\n    return out.length;\n  }",
      ],
      [
        "pushes through its own push",
        'const out: number[] = [];\n  Object.defineProperty(out, "push", { value: bounded });\n  try {\n    while (true) out.push(1);\n  } catch {\n    return out.length;\n  }',
      ],
      [
        "pushes through a replaced Array.prototype.push",
        "const out: number[] = [];\n  Array.prototype.push = bounded as typeof push;\n  try {\n    while (true) out.push(1);\n  } catch {\n    return out.length;\n  }",
      ],
      [
        "replaces Array.prototype.push at each turn",
        "const out: number[] = [];\n  const replace = (value: unknown) => {\n    Array.prototype.push = value as typeof push;\n  };\n  try {\n    while (true) {\n      replace(bounded);\n      out.push(1);\n      replace(push);\n    }\n  } catch {\n    return out.length;\n  }",
      ],
      [
        "pushes through another prototype",
        "const out: number[] = [];\n  Object.setPrototypeOf(out, Object.create(Array.prototype, { push: { value: bounded } }));\n  try {\n    while (true) out.push(1);\n  } catch {\n    return out.length;\n  }",
      ],
      [
        "reaches a setter on Array.prototype",
        "const out: number[] = [];\n  Object.defineProperty(Array.prototype, LIMIT, { set: stop });\n  try {\n    while (true) out.push(1);\n  } catch {\n    return out.length;\n  }",
      ],
      [
        "reaches a setter on Object.prototype",
        "const out: number[] = [];\n  Object.defineProperty(Object.prototype, LIMIT, { set: stop });\n  try {\n    while (true) out.push(1);\n  } catch {\n    return out.length;\n  }",
      ],
      [
        "counts its turns",
        "const out: number[] = [];\n  for (let count = 0; count < LIMIT; count++) out.push(1);\n  return out.length;",
      ],
      [
        "counts its turns in a closure's variable",
        "const out: number[] = [];\n  let count = 0;\n  const next = () => ++count;\n  while (next() <= LIMIT) out.push(1);\n  return out.length;",
      ],
      [
        "counts its turns in a variable that its closures capture",
        "const out: number[] = [];\n  for (let count = 0; count < LIMIT; count++) {\n    (() => count)();\n    out.push(1);\n  }\n  return out.length;",
      ],
      [
        "counts its turns in a field",
        "const out: number[] = [];\n  const box = { count: 0 };\n  while (box.count++ < LIMIT) out.push(1);\n  return out.length;",
      ],
      [
        "pushes to a proxy that alone holds the array",
        'const set = (target: number[], key: string | symbol, value: unknown) => {\n    if (target.length === LIMIT) throw new Error("full");\n    return Reflect.set(target, key, value);\n  };\n  const out = new Proxy([] as number[], { set });\n  try {\n    while (true) out.push(1);\n  } catch {\n    return out.length;\n  }',
      ],
      [
        "stops adding when a counter in the item ends",
        "const list = [{ left: LIMIT - 1 }];\n  const addAll = (from: any[], to: any[]) => {\n    for (const item of from) if (item.left-- > 0) to.push(item);\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "counts down in each item that it adds",
        "const list = [LIMIT - 1];\n  const addAll = (from: number[], to: number[]) => {\n    for (const item of from) if (item > 0) to.push(item - 1);\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "counts down only in the items still to read",
        "const list = [LIMIT];\n  const addAll = (from: number[], to: number[]) => {\n    for (const item of from) {\n      if ((() => item)() === 1) break;\n      to.push(item - 1);\n    }\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "counts the items it adds to the array it reads",
        "const list = [1];\n  const addAll = (from: number[], to: number[]) => {\n    let count = 1;\n    for (const item of from) if (count++ < LIMIT) to.push(item);\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "reads the length of the array it reads",
        "const list = [1];\n  const addAll = (from: number[], to: number[]) => {\n    for (const item of from) if (from.length < LIMIT) to.push(item);\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "reads the array it adds to through arguments",
        "const list = [1];\n  const addAll = function (from: number[], to: number[]) {\n    for (const item of from) if (arguments[0].length < LIMIT) to.push(item);\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "calls a closure that reads the array it reads",
        "const list = [1];\n  const isFull = () => list.length === LIMIT;\n  const addAll = (from: number[], to: number[]) => {\n    for (const item of from) if (!isFull()) to.push(item);\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "reads the array through an item that holds it",
        "const list: any[] = [];\n  list.push({ list });\n  const addAll = (from: any[], to: any[]) => {\n    for (const item of from) if (item.list.length < LIMIT) to.push(item);\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "reads the array that is its own item",
        "const list: any[] = [{}];\n  list.push(list);\n  const addAll = (from: any[], to: any[]) => {\n    for (const item of from) {\n      if (item.length >= LIMIT) break;\n      to.push(item);\n    }\n    return to.length - 1;\n  };\n  return addAll(list, list);",
      ],
      [
        "reads the array through a getter of its item",
        "const list: any[] = [];\n  list.push({\n    get isFull() {\n      return list.length === LIMIT;\n    },\n  });\n  const addAll = (from: any[], to: any[]) => {\n    for (const item of from) if (!item.isFull) to.push(item);\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "reads an array whose iterator's next counts",
        "const list = [1];\n  const prototype = Object.getPrototypeOf(list.values());\n  const next = prototype.next;\n  let turns = 0;\n  prototype.next = function () {\n    return ++turns >= LIMIT ? { done: true } : next.call(this);\n  };\n  const addAll = (from: number[], to: number[]) => {\n    for (const item of from) to.push(item);\n    return to.length;\n  };\n  return addAll(list, list);",
      ],
      [
        "reads the keys of the array it adds to",
        "const list = [1];\n  const addAll = (from: Iterable<number>, to: number[]) => {\n    for (const key of from) if (key < LIMIT - 1) to.push(1);\n    return to.length;\n  };\n  return addAll(list.keys(), list);",
      ],
      [
        "reads keys that a closure captures",
        "const list = [1];\n  const addAll = (from: Iterable<number>, to: number[]) => {\n    for (const key of from) {\n      if ((() => key)() < LIMIT - 1) to.push(1);\n    }\n    return to.length;\n  };\n  return addAll(list.keys(), list);",
      ],
      [
        "reads a set and adds to an array",
        "const addAll = (from: Set<number>, to: number[]) => {\n    for (const item of from) to.push(item);\n    return to.length;\n  };\n  return addAll(new Set(Array.from({ length: LIMIT }, (_value, index) => index)), []);",
      ],
      [
        "adds each item of one array to another",
        "const list = Array.from({ length: LIMIT }, () => 1);\n  const addAll = (from: number[], to: number[]) => {\n    for (const item of from) to.push(item);\n    return to.length;\n  };\n  return addAll(list, []);",
      ],
      [
        "gives an eval its value",
        'return eval("let count = 0; const out = []; while (count < LIMIT) { count++; out.push(count); }");',
      ],
    ])("runs a loop to its end that %s", async (_title, body) => {
      const source = `const LIMIT = 4500;\nconst push = Array.prototype.push;\nconst stop = () => {\n  throw new Error("full");\n};\nconst bounded = function (this: number[], value: number) {\n  "use strict";\n  return this.length === LIMIT ? stop() : push.call(this, value);\n};\nconst fill = () => {\n  ${body}\n};\nconst length = fill();\nthrow new Error("length " + length);\n`;
      expect(runNode({ "ends.ts": source }, "ends.ts").stderr).toContain("Error: length 4500");
      expect(getFailure(await getOutcome(source, "ends.ts"))).toContain('"length 4500"');
    });

    it.each([
      [
        "whose unread items begin the same but grow",
        4671,
        "const addAll = (from: number[], to: number[]) => {\n    for (const item of from) {\n      if ((() => item)() === 90) break;\n      if (item === 0) to.push(0);\n      if (item >= 0) to.push(item + 1);\n    }\n    return to.length;\n  };\n  const list = [...Array(394).fill(-1), 0];\n  return addAll(list, list);",
      ],
      [
        "whose unread items begin the same but shrink",
        4852,
        "const addAll = (from: number[], to: number[]) => {\n    let isDropping = false;\n    for (const item of from) {\n      if (item === 1) {\n        if (isDropping) break;\n        isDropping = true;\n        to.push(1);\n      } else if (isDropping) isDropping = false;\n      else to.push(0);\n    }\n    return to.length;\n  };\n  const list = [1, ...Array(97).fill(0)];\n  return addAll(list, list);",
      ],
      [
        "whose iterator counts its own turns",
        4500,
        "const prototype = Object.getPrototypeOf([].values());\n  const next = prototype.next;\n  prototype.next = function () {\n    this.turns = (this.turns ?? 0) + 1;\n    return this.turns === 4500 ? { done: true } : next.call(this);\n  };\n  const addAll = (from: number[], to: number[]) => {\n    for (const item of from) to.push(item);\n    return to.length;\n  };\n  const list = [1];\n  return addAll(list, list);",
      ],
      [
        "whose iterator is done but gives more items",
        4095,
        "const prototype = Object.getPrototypeOf([].values());\n  const next = prototype.next;\n  let left = 0;\n  prototype.next = function () {\n    const result = next.call(this);\n    return result.done ? { done: left === 0, value: 0 } : result;\n  };\n  const addAll = (from: number[], to: number[]) => {\n    for (const item of from) {\n      left = (() => item)() === 0 ? left - 1 : item === 1 ? 0 : 1024;\n      if (item === 0) to.push(left === 0 ? 2 : 1);\n    }\n    return to.length;\n  };\n  const list = [...Array.from({ length: 3070 }, () => 1), 2];\n  return addAll(list, list);",
      ],
      [
        "whose iterator reads the other array that it adds to",
        4500,
        "const box = { out: [] as number[] };\n  const prototype = Object.getPrototypeOf([].values());\n  prototype.next = () => ({ done: box.out.length === 4500, value: 1 });\n  const addAll = (from: number[], to: number[]) => {\n    for (const item of from) {\n      if (item === 2) from.push(item);\n      to.push(item);\n    }\n    return to.length;\n  };\n  return addAll([1], box.out);",
      ],
    ])("runs a loop to its end %s", async (_title, length, body) => {
      const source = `const fill = () => {\n  ${body}\n};\nthrow new Error("length " + fill());\n`;
      expect(runNode({ "ends.ts": source }, "ends.ts").stderr).toContain(`Error: length ${length}`);
      expect(getFailure(await getOutcome(source, "ends.ts"))).toContain(`"length ${length}"`);
    });

    it.each([
      [
        "its function's arguments",
        "const self = addAll;\n  for (const item of from) if (self.arguments[0].length < 4500) to.push(item);",
      ],
      [
        "arguments that follow a parameter",
        "from = to = [1];\n  for (const item of from) if (arguments[0].length < 4500) to.push(item);",
      ],
    ])("runs a loop to its end that reads the array through %s", async (_title, body) => {
      const source = `const addAll = function (from, to) {\n  ${body}\n  return to.length;\n};\nconst fill = () => {\n  const list = [1];\n  return addAll(list, list);\n};\nthrow new Error("length " + fill());\n`;
      expect(runNode({ "ends.cjs": source }, "ends.cjs").stderr).toContain("Error: length 4500");
      expect(getFailure(await getOutcome(source, "ends.cjs"))).toContain('"length 4500"');
    });
  });

  describe("stop at a heap budget where eval runs a loop itself", () => {
    const LOOPS = [
      ["a direct eval", "eval"],
      ["an indirect eval", "(0, eval)"],
    ];
    const getSource = (call: string, condition: string, expected: string) =>
      `const length = ${call}("var out = []; while (${condition}) out.push({}); out.length");\nif (length !== ${expected}) throw new Error(\`made \${length}\`);\nexport {};\n`;
    const getBudgeted = (source: string) =>
      getBrowserOutcome(source, "loop.ts", true, true, undefined, false, {
        maxHeapObjects: 20_000,
        heldExports: [],
      });

    it.each(LOOPS)("stops an endless loop in %s", async (_name, call) => {
      const source = getSource(call, "true", "0");
      expect(
        runNode({ "loop.mts": source }, "loop.mts", {
          ...process.env,
          NODE_OPTIONS: "--max-old-space-size=20",
        }).stderr,
      ).toContain("JavaScript heap out of memory");
      expect((await getBudgeted(source)).error).toMatchObject({ name: "TlaHeapBudgetError" });
    });

    it.each(LOOPS)("passes a loop within the budget in %s", async (_name, call) => {
      const source = getSource(call, "out.length < 1000", "1000");
      expect(runNode({ "loop.mts": source }, "loop.mts").status).toBe(0);
      expect(await getBudgeted(source)).toMatchObject({ status: "success" });
    });

    it.each(LOOPS)("rejects another length after a loop in %s", async (_name, call) => {
      const source = getSource(call, "out.length < 1000", "999");
      expect(runNode({ "loop.mts": source }, "loop.mts").stderr).toContain("Error: made 1000");
      expect(getFailure(await getBudgeted(source))).toContain("made 1000");
    });
  });

  describe("count the objects among a check's arguments in a heap budget", () => {
    const getBudgeted = (count: number) => {
      const names = Array.from({ length: count }, (_value, index) => `"field${index}"`).join(" | ");
      return getBrowserOutcome(
        `type Fields<Value> = Record<${names}, Value>;\nexport const read = (rows: Fields<Fields<Fields<0>>>): number => rows.field0.field0.field0;\n`,
        "rows.ts",
        true,
        true,
        undefined,
        false,
        { maxHeapObjects: 1_300, heldExports: [] },
      );
    };

    it("stops at an argument of 421 objects", async () => {
      expect((await getBudgeted(20)).error).toMatchObject({ name: "TlaHeapBudgetError" });
    });

    it("passes an argument of 7 objects", async () => {
      expect(await getBudgeted(2)).toMatchObject({ status: "success" });
    });
  });

  describe("reject a time zone that Node rejects on a browser's worker, as the CLI does", () => {
    const getSource = (expected: string) =>
      `let named = "accepted";\ntry {\n  new Intl.DateTimeFormat("en-US", { timeZone: "Mars/Olympus" });\n} catch (error) {\n  named = error.name;\n}\nif (named !== ${JSON.stringify(expected)}) throw new Error(named);\n`;

    it("agrees with Node", async () => {
      const source = getSource("RangeError");
      expect(runNode({ "zone.mjs": source }, "zone.mjs").status).toBe(0);
      expect(await getOutcome(source, "zone.mjs")).toMatchObject({ status: "success" });
      expect(await getBrowserOutcome(source, "zone.mjs", true)).toMatchObject({
        status: "success",
      });
    });

    it("rejects another result", async () => {
      const source = getSource("accepted");
      expect(runNode({ "zone.mjs": source }, "zone.mjs").stderr).toContain("Error: RangeError");
      expect(getFailure(await getBrowserOutcome(source, "zone.mjs", true))).toContain("RangeError");
    });
  });

  describe("load only the build that a package's index requires for NODE_ENV", () => {
    const PACKAGE = {
      "node_modules/build/package.json": JSON.stringify({ name: "build", exports: "./index.js" }),
      "node_modules/build/index.js":
        'if (process.env.NODE_ENV === "production") {\n  module.exports = require("./production.js");\n} else {\n  module.exports = require("./development.js");\n}\n',
      "node_modules/build/production.js": 'module.exports = "production";\n',
      "node_modules/build/development.js":
        'require("./checks.js");\nmodule.exports = "development";\n',
    };
    const getSource = (expected: string) =>
      `const build = require("build");\nif (build !== ${JSON.stringify(expected)}) throw new Error(build);\n`;
    const ENVIRONMENT = { NODE_ENV: "production" };

    it("agrees with Node", async () => {
      const source = getSource("production");
      expect(runNode({ ...PACKAGE, "main.cjs": source }, "main.cjs", ENVIRONMENT).status).toBe(0);
      expect(
        await getBrowserOutcome(source, "main.cjs", true, true, getHostFiles(PACKAGE)),
      ).toMatchObject({ status: "success" });
    });

    it("rejects another result", async () => {
      const source = getSource("development");
      expect(runNode({ ...PACKAGE, "main.cjs": source }, "main.cjs", ENVIRONMENT).stderr).toContain(
        "Error: production",
      );
      expect(
        getFailure(await getBrowserOutcome(source, "main.cjs", true, true, getHostFiles(PACKAGE))),
      ).toContain("production");
    });

    it("stops where a file declares process", async () => {
      const source = `const process = {};\n${getSource("production")}`;
      expect(runNode({ ...PACKAGE, "main.cjs": source }, "main.cjs", ENVIRONMENT).status).toBe(0);
      expect(
        getFailure(await getBrowserOutcome(source, "main.cjs", true, true, getHostFiles(PACKAGE))),
      ).toContain("tla-ts can't load the module ./checks.js");
    });
  });

  // Node reads a package without exports by its main field, which tla-ts doesn't port.
  it("stops at a package that Node reads by its main field", async () => {
    const files = {
      "node_modules/legacy/package.json": JSON.stringify({ name: "legacy", main: "./lib.js" }),
      "node_modules/legacy/lib.js": "module.exports = 1;\n",
    };
    const source = 'import one from "legacy";\nif (one !== 1) throw new Error(String(one));\n';
    expect(runNode({ ...files, "main.mjs": source }, "main.mjs", {}).status).toBe(0);
    expect(
      (await getBrowserOutcome(source, "main.mjs", true, true, getHostFiles(files))).error,
    ).toEqual({
      name: "TlaTypeScriptError",
      isTlaError: true,
      message:
        "main.mjs:1:17 tla-ts can't resolve legacy without Node, as /node_modules/legacy has no exports",
    });
  });

  it("stops at a specifier of imports whose package's imports hold a target of imports", async () => {
    const files = { "package.json": JSON.stringify({ name: "app", imports: { "#*": "#x" } }) };
    const source = 'require("#y");\n';
    expect(runNode({ ...files, "main.cjs": source }, "main.cjs", {}).stderr).toContain(
      "Error: Cannot find module '#y'",
    );
    expect(
      (await getBrowserOutcome(source, "main.cjs", true, true, getHostFiles(files))).error,
    ).toEqual({
      name: "TlaTypeScriptError",
      isTlaError: true,
      message: "main.cjs:1:1 tla-ts can't resolve #y without Node",
    });
  });

  describe("check a model whose file imports a package that the host passes", () => {
    const SOURCE = `import { limit } from "limit";\n\nlet count = 0;\n\nexport const increment = () => {\n  if (count < limit) count += 1;\n};\n\nexport const reset = () => {\n  count = 0;\n};\n\nexport const bounded = () => count <= 2;\n`;
    const getFiles = (limit: number) => ({
      "node_modules/limit/package.json": JSON.stringify({ name: "limit", exports: "./limit.js" }),
      "node_modules/limit/limit.js": `export const limit = ${limit};\n`,
    });
    // The invariant after each increment that Node runs in turn from the module's start.
    const replay = (limit: number, increments: number) =>
      JSON.parse(
        runNode(
          {
            ...getFiles(limit),
            "counter.ts": SOURCE,
            "replay.mts": `import * as model from "./counter.ts";\nconst held = [model.bounded()];\nfor (let index = 0; index < ${increments}; index += 1) {\n  model.increment();\n  held.push(model.bounded());\n}\nconsole.log(JSON.stringify(held));\n`,
          },
          "replay.mts",
          {},
        ).stdout,
      );

    it("agrees with Node", async () => {
      const outcome = await getBrowserOutcome(
        SOURCE,
        "counter.ts",
        true,
        true,
        getHostFiles(getFiles(3)),
      );
      expect(outcome).toMatchObject({
        status: "invariant-violation",
        name: "bounded",
        trace: [{ count: "0" }, { count: "1" }, { count: "2" }, { count: "3" }],
      });
      expect(replay(3, (outcome.actions ?? []).length)).toEqual([true, true, true, false]);
    });

    it("rejects another result", async () => {
      expect(
        await getBrowserOutcome(SOURCE, "counter.ts", true, true, getHostFiles(getFiles(2))),
      ).toMatchObject({ status: "success" });
      expect(replay(2, 3)).toEqual([true, true, true, true]);
    });

    describe("check a model's spec a second time as the first", () => {
      it("agrees with Node", async () => {
        const outcome = await getBrowserOutcome(
          SOURCE,
          "counter.ts",
          true,
          true,
          getHostFiles(getFiles(3)),
          true,
        );
        expect(outcome).toMatchObject({
          status: "invariant-violation",
          name: "bounded",
          trace: [{ count: "0" }, { count: "1" }, { count: "2" }, { count: "3" }],
        });
        expect(replay(3, (outcome.actions ?? []).length)).toEqual([true, true, true, false]);
      });

      it("rejects another result", async () => {
        expect(
          await getBrowserOutcome(
            SOURCE,
            "counter.ts",
            true,
            true,
            getHostFiles(getFiles(2)),
            true,
          ),
        ).toMatchObject({ status: "success" });
        expect(replay(2, 3)).toEqual([true, true, true, true]);
      });
    });
  });

  describe("compile a file by the project that the host passes", () => {
    const TSCONFIG = JSON.stringify({
      compilerOptions: { jsx: "react", jsxFactory: "tag", lib: ["ESNext"] },
    });
    const getSource = (expected: string) =>
      `const tag = (name: string) => name;\nconst element = <p />;\nif (element !== "${expected}") throw new Error(String(element));\nexport {};\n`;
    const runTranspiled = (source: string) =>
      runNode(
        {
          "element.mjs": ts.transpileModule(source, {
            fileName: "element.tsx",
            compilerOptions: ts.convertCompilerOptionsFromJson(
              JSON.parse(TSCONFIG).compilerOptions,
              "/",
            ).options,
          }).outputText,
        },
        "element.mjs",
        {},
      );

    it("agrees with Node", async () => {
      expect(runTranspiled(getSource("p")).status).toBe(0);
      expect(
        await getBrowserOutcome(
          getSource("p"),
          "element.tsx",
          true,
          true,
          getHostFiles({ "tsconfig.json": TSCONFIG }),
        ),
      ).toMatchObject({ status: "success" });
    });

    it("rejects another result", async () => {
      expect(runTranspiled(getSource("q")).stderr).toContain("Error: p");
      expect(
        getFailure(
          await getBrowserOutcome(
            getSource("q"),
            "element.tsx",
            true,
            true,
            getHostFiles({ "tsconfig.json": TSCONFIG }),
          ),
        ),
      ).toContain('"p"');
    });
  });

  describe("read a project's declaration files from the texts that the host passes", () => {
    const SOURCE = `const seen = new Set<number>();\n\nexport const add = () => {\n  if (seen.size < 3) seen.add(seen.size);\n};\n\nexport const reset = () => {\n  seen.clear();\n};\n\nexport const small = () => seen.size <= 2;\n`;
    const getTsconfig = (options: string) => `{ "compilerOptions": ${options} }\n`;

    it.each([
      ["the default library of its target", '{ "target": "ES2022" }'],
      ["the libraries that it names", '{ "target": "ES2022", "lib": ["ESNext"] }'],
    ])("agrees with Node on %s", async (_value, options) => {
      const node = await getOutcome(SOURCE, "seen.ts");
      expect(node).toMatchObject({ status: "invariant-violation", name: "small" });
      const outcome = await getBrowserOutcome(
        SOURCE,
        "seen.ts",
        true,
        true,
        getHostFiles({ "tsconfig.json": getTsconfig(options) }),
      );
      expect(outcome).toMatchObject({ status: "invariant-violation", name: "small" });
      expect(outcome.trace).toEqual(node.trace);
    });
  });
});

describe("load a file on a browser's worker as Node does without a package.json", () => {
  const COMMON_JS =
    'if (typeof module === "undefined" || this !== module.exports) throw new Error("not CommonJS");\n';
  const MODULE = 'if (this !== undefined) throw new Error("not a module");\n';

  it.each([
    ["format.cjs", COMMON_JS],
    ["format.js", COMMON_JS],
    ["format.ts", COMMON_JS],
    ["format.mjs", MODULE],
    ["format.js", `${MODULE}export {};\n`],
  ])("loads %s as Node does", async (fileName, source) => {
    expect(runNode({ [fileName]: source }, fileName).status).toBe(0);
    expect(await getBrowserOutcome(source, fileName, true)).toMatchObject({ status: "success" });
  });

  it.each([
    ["format.mjs", COMMON_JS, "not CommonJS"],
    ["format.js", MODULE, "not a module"],
  ])("rejects another format of %s", async (fileName, source, message) => {
    expect(runNode({ [fileName]: source }, fileName).stderr).toContain(`Error: ${message}`);
    expect(getFailure(await getBrowserOutcome(source, fileName, true))).toContain(message);
  });
});

describe("say on a browser's worker that a check of a module's exports checks none, as the CLI does", () => {
  const getUncalledLine = async (source: string) => {
    const outcome = await getBrowserOutcome(source, "kinds.ts", true);
    expect(outcome.status).toBe("success");
    return outcome.exportCounts && getExportLines(outcome.exportCounts, "kinds.ts").uncalled;
  };

  it("agrees with the CLI", async () => {
    expect(
      await getUncalledLine(
        'export type Kind = "a" | "b";\nexport declare const brand: unique symbol;\nconst label: Kind = "a";\nexport default label;\n',
      ),
    ).toBe(
      "tla-ts can't check any export of kinds.ts: it calls only the functions that a module exports by name, and kinds.ts exports none",
    );
  });

  it("rejects another result", async () => {
    expect(
      await getUncalledLine(
        'export type Kind = "a" | "b";\nexport const label = (kind: Kind) => kind;\n',
      ),
    ).toBeUndefined();
  });
});

describe("map a file's declarations to the program's code", () => {
  it("gives each top-level declaration its text and the definitions it compiles to", async () => {
    const source =
      "let likes = 0;\n\nexport const like = () => {\n  if (likes < 2) likes += 1;\n};\n\nexport function reset() {\n  likes = 0;\n}\n\nexport const neverNegative = () => likes >= 0;\n";
    const regions = (await getOutcome(source, "likes.ts", true)).regions ?? [];
    expect(
      Object.fromEntries(
        regions.map((region) => [region.name, source.slice(region.start, region.end)]),
      ),
    ).toEqual({
      likes: "let likes = 0;",
      like: "export const like = () => {\n  if (likes < 2) likes += 1;\n};",
      reset: "export function reset() {\n  likes = 0;\n}",
      neverNegative: "export const neverNegative = () => likes >= 0;",
    });
    expect(regions.every((region) => region.definitions.length > 0)).toBe(true);
    const names = regions.flatMap((region) => region.definitions);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("compile on JS.tla from a recorded realm as from Node's", () => {
  describe("give the spec and the result that Node's realm gives", () => {
    const getSource = (expected: string) =>
      `const entries = Object.entries({ b: 2, a: 1 }).map(([key, value]) => key + value);\nconst text = JSON.stringify(entries);\nif (text !== '${expected}') throw new Error(text);\n`;

    it("agrees with Node", async () => {
      const source = getSource('["b2","a1"]');
      expect(runNode({ "entries.ts": source }, "entries.ts").status).toBe(0);
      const recorded = await getOutcome(source, "entries.ts", true);
      expect(recorded).toEqual(await getOutcome(source, "entries.ts"));
      expect(recorded).toMatchObject({ status: "success" });
    });

    it("rejects another result", async () => {
      const source = getSource('["a1","b2"]');
      expect(runNode({ "entries.ts": source }, "entries.ts").stderr).toContain(
        'Error: ["b2","a1"]',
      );
      const recorded = await getOutcome(source, "entries.ts", true);
      expect(recorded).toEqual(await getOutcome(source, "entries.ts"));
      expect(getFailure(recorded)).toContain('[\\"b2\\",\\"a1\\"]');
    });
  });

  describe("count the state that a script ends in, as the CLI does", () => {
    const getSource = (expected: number) =>
      `const kind = [0].length - 1;\nif (kind !== ${expected}) throw new RangeError("kind " + kind);\n`;

    it("agrees with the CLI's compile", async () => {
      const outcome = await getOutcome(getSource(0), "ends.js", true);
      expect(outcome).toMatchObject({ status: "success", distinctStates: 1 });
      expect(outcome.distinctStates).toBe(
        (await getOutcome(getSource(0), "ends.js")).distinctStates,
      );
    });

    it("finds no state in a script that throws", async () => {
      expect(runNode({ "ends.js": getSource(1) }, "ends.js").stderr).toContain(
        "RangeError: kind 0",
      );
      expect(await getOutcome(getSource(1), "ends.js", true)).toMatchObject({ distinctStates: 0 });
    });
  });

  describe("check a file's early errors without a Node to parse it", () => {
    const getSource = (expected: number) =>
      `const kind = [0].length - 1;\nif (kind !== ${expected}) throw new RangeError("kind " + kind);\n`;

    it("agrees with Node", async () => {
      expect(runNode({ "kinds.js": getSource(0) }, "kinds.js").status).toBe(0);
      expect(await getOutcome(getSource(0), "kinds.js", true)).toMatchObject({
        status: "success",
      });
    });

    it("rejects another result", async () => {
      expect(runNode({ "kinds.js": getSource(1) }, "kinds.js").stderr).toContain(
        "RangeError: kind 0",
      );
      expect(getFailure(await getOutcome(getSource(1), "kinds.js", true))).toContain('"kind 0"');
    });

    it("rejects an early error with V8's message", async () => {
      const source = "let kind = 0;\nlet kind = 1;\n";
      expect(runNode({ "kinds.js": source }, "kinds.js").stderr).toContain(
        "SyntaxError: Identifier 'kind' has already been declared",
      );
      expect(getFailure(await getOutcome(source, "kinds.js", true))).toContain(
        "kinds.js:2:1 SyntaxError: Identifier 'kind' has already been declared",
      );
    });

    it("agrees with Node on a chain of ten thousand JSDoc types", async () => {
      const source = `${Array.from({ length: 10000 }, (_value, index) => `/** @typedef {Kind${index + 1} | ${index}} Kind${index} */`).join("\n")}\n/** @typedef {10000} Kind10000 */\n/** @type {Kind0} */\nconst kind = [0].length - 1;\n`;
      expect(runNode({ "kinds.js": source }, "kinds.js").status).toBe(0);
      expect(await getCliStackOutcome(source, "kinds.js", true)).toMatchObject({
        status: "success",
      });
    });
  });

  describe("resolve an import under Bun, without Node's resolution, as Node would or stop", () => {
    const directory = mkdtempSync(join(tmpdir(), "js-tla-api-bun-"));
    afterAll(() => rmSync(directory, { recursive: true, force: true }));
    const files = {
      "two.mjs": "export const two = 2;\n",
      "three.ts": "export const three = 3;\n",
      "named.mjs":
        'import { two } from "./two.mjs";\nif (two !== 2) throw new RangeError("two " + two);\n',
      "wrong.mjs":
        'import { two } from "./two.mjs";\nif (two !== 3) throw new RangeError("two " + two);\n',
      "extensionless.mjs":
        'import { three } from "./three";\nif (three !== 3) throw new Error("three");\n',
      "typescript.mjs":
        'import { three } from "./three.js";\nif (three !== 3) throw new Error("three");\n',
    };
    const source = pathToFileURL(join(import.meta.dirname, "../../src")).href;
    // The outcome of each program, compiled and checked under Bun, by its file's name.
    const outcomes: Record<string, { status: string; message?: string }> = {};
    beforeAll(() => {
      for (const entry of Object.entries(files)) writeFileSync(join(directory, entry[0]), entry[1]);
      const jsTlaFiles = readJsTlaFiles(join(import.meta.dirname, "../../ecmascript"));
      writeFileSync(
        join(directory, "host.json"),
        JSON.stringify({
          files: jsTlaFiles,
          realm: recordHostRealm(getRealmQuery(createLibrary(jsTlaFiles))),
        }),
      );
      writeFileSync(
        join(directory, "run.ts"),
        `import { readFileSync } from "node:fs";
import { compileJsTla } from "${source}/typescript/spec/api.ts";
import { prepareHostRuntime } from "${source}/typescript/spec/prepare.ts";
import { check } from "${source}/parallel.ts";
const runtime = prepareHostRuntime(JSON.parse(readFileSync(process.argv[2], "utf8")));
const outcomes = {};
for (const fileName of process.argv.slice(3)) {
  try {
    const spec = compileJsTla({ source: readFileSync(fileName, "utf8"), fileName }, runtime);
    const result = await check({ ...spec, workers: 1, onPrint: () => {} });
    outcomes[fileName] = { status: result.status, message: result.failure?.message };
  } catch (error) {
    outcomes[fileName] = { status: "stopped", message: String(error?.message ?? error) };
  }
}
console.log(JSON.stringify(outcomes));
`,
      );
      const names = ["named.mjs", "wrong.mjs", "extensionless.mjs", "typescript.mjs"];
      const run = spawnSync(
        "bun",
        [
          join(directory, "run.ts"),
          join(directory, "host.json"),
          ...names.map((name) => join(directory, name)),
        ],
        { encoding: "utf8" },
      );
      const read: typeof outcomes = JSON.parse(run.stdout);
      for (const entry of Object.entries(read)) {
        outcomes[entry[0].slice(directory.length + 1)] = entry[1];
      }
    });
    const runFile = (name: string) =>
      spawnSync(process.execPath, [join(directory, name)], { encoding: "utf8" });

    it("agrees with Node where the import names its file", () => {
      expect(runFile("named.mjs").status).toBe(0);
      expect(outcomes["named.mjs"]).toMatchObject({ status: "success" });
    });

    it("rejects another result", () => {
      expect(runFile("wrong.mjs").stderr).toContain("RangeError: two 2");
      expect(outcomes["wrong.mjs"].message).toContain('"two 2"');
    });

    it.each(["extensionless.mjs", "typescript.mjs"])(
      "stops at the import of %s, whose file Node doesn't find",
      (name) => {
        expect(runFile(name).stderr).toContain("ERR_MODULE_NOT_FOUND");
        expect(outcomes[name].message).toContain("tla-ts can't load the module ./three");
      },
    );
  });

  describe("answer a locale tag that the realm recorded, and stop at another", () => {
    const getSource = (tag: string, expected: number) =>
      `const supported = Intl.Collator.supportedLocalesOf(["${tag}"]);\nif (supported.length !== ${expected}) throw new Error(String(supported));\n`;

    it("agrees with Node", async () => {
      expect(runNode({ "locale.ts": getSource("en-US", 1) }, "locale.ts").status).toBe(0);
      expect(await getOutcome(getSource("en-US", 1), "locale.ts", true)).toMatchObject({
        status: "success",
      });
      expect(runNode({ "locale.ts": getSource("fy-NL", 1) }, "locale.ts").status).toBe(0);
      expect(await getOutcome(getSource("fy-NL", 1), "locale.ts")).toMatchObject({
        status: "success",
      });
      expect(getFailure(await getOutcome(getSource("fy-NL", 1), "locale.ts", true))).toContain(
        "tla-ts can't",
      );
    });

    it("rejects another result", async () => {
      expect(runNode({ "locale.ts": getSource("en-US", 0) }, "locale.ts").stderr).toContain(
        "Error: en-US",
      );
      expect(getFailure(await getOutcome(getSource("en-US", 0), "locale.ts", true))).toContain(
        '"en-US"',
      );
      expect(getFailure(await getOutcome(getSource("fy-NL", 0), "locale.ts", true))).toContain(
        "tla-ts can't",
      );
    });
  });
});
