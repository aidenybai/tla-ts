import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

interface Outcome {
  code?: string;
  config?: string;
  status?: string;
  trace?: Record<string, string>[];
  message?: string;
}

// HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
const REGISTER = `const { register } = require("node:module");
  register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
    next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));`;

const getChecker = (prepare: string) => `${REGISTER}
  const { parentPort, workerData } = require("node:worker_threads");
  const loading = Promise.all([
    import(workerData.source + "/parallel.ts"),
    import(workerData.source + "/values.ts"),
    import(workerData.source + "/typescript/spec/compile.ts"),
    import(workerData.source + "/typescript/spec/model.ts"),
    import(workerData.source + "/typescript/spec/prepare.ts"),
  ]).then(([parallel, values, compile, model, prepare]) => ({
    parallel, values, compile, model, runtime: (${prepare})(prepare),
  }));
  parentPort.on("message", async (request) => {
    const loaded = await loading;
    try {
      const spec = request.isModel
        ? loaded.model.compileModelToJsTla(request.source, request.fileName, loaded.runtime)
        : loaded.compile.compileToJsTla(request.source, request.fileName, loaded.runtime, { isModule: request.fileName.endsWith(".mts") });
      const result = await loaded.parallel.check({ ...spec, onPrint: () => {} });
      parentPort.postMessage({ id: request.id, outcome: {
        code: spec.loadModule("ProgramCode"),
        config: spec.config,
        status: result.status,
        trace: result.violation?.trace.map((step) =>
          Object.fromEntries(Object.entries(step.state).map(([key, value]) => [key, loaded.values.formatValue(value)]))),
        message: result.failure?.message,
      } });
    } catch (error) {
      parentPort.postMessage({ id: request.id, outcome: { message: error.message } });
    }
  });`;

const source = pathToFileURL(join(import.meta.dirname, "../../src")).href;
const directory = join(import.meta.dirname, "../../ecmascript");

const recordHost = () =>
  new Promise<string>((resolve, reject) => {
    const recorder = new Worker(
      `${REGISTER}
      const { parentPort, workerData } = require("node:worker_threads");
      import(workerData.source + "/typescript/spec/prepare.ts").then((prepare) =>
        parentPort.postMessage(JSON.stringify(prepare.recordJsTlaHost(workerData.directory))));`,
      { eval: true, workerData: { source, directory }, resourceLimits: { stackSizeMb: 256 } },
    );
    recorder.once("message", (host: string) => {
      void recorder.terminate();
      resolve(host);
    });
    recorder.once("error", reject);
  });

const createChecker = (prepare: string, stackSizeMb: number, host?: string) => {
  const pending: ((outcome: Outcome) => void)[] = [];
  const checker = new Worker(getChecker(prepare), {
    eval: true,
    workerData: { source, directory, host },
    resourceLimits: { stackSizeMb },
  });
  checker.unref();
  checker.on("message", (response: { id: number; outcome: Outcome }) =>
    pending[response.id](response.outcome),
  );
  return {
    checker,
    getOutcome: (text: string, fileName: string, isModel = false) =>
      new Promise<Outcome>((resolve) => {
        checker.postMessage({ id: pending.length, source: text, fileName, isModel });
        pending.push(resolve);
      }),
  };
};

interface KeyOrder {
  owner: string;
  keys: (string | number)[];
}

const NODE_22_SYMBOLS = [
  { name: "dispose", key: "nodejs.dispose", id: 15 },
  { name: "asyncDispose", key: "nodejs.asyncDispose", id: 14 },
];

const narrowRealm = (host: string) => {
  const parsed = JSON.parse(host);
  const realm = parsed.realm;
  return JSON.stringify({
    ...parsed,
    realm: {
      ...realm,
      moduleGlobals: realm.moduleGlobals.slice(1),
      missingProperties: [
        ...realm.missingProperties,
        { owner: "GlobalObject", key: "WeakRef" },
        { owner: "MapPrototype", key: "getOrInsert" },
        ...NODE_22_SYMBOLS.map((symbol) => ({ owner: "Symbol", key: symbol.name })),
        { owner: "AsyncIteratorPrototype", key: 14 },
        { owner: "IteratorPrototype", key: 15 },
      ],
      registeredSymbols: NODE_22_SYMBOLS,
      keyOrders: realm.keyOrders
        .filter((order: KeyOrder) => !order.owner.startsWith("WeakRef"))
        .map((order: KeyOrder) =>
          order.owner === "MapPrototype" ? { ...order, keys: order.keys.toReversed() } : order,
        ),
    },
  });
};

const reorderRealm = (host: string) => {
  const parsed = JSON.parse(host);
  return JSON.stringify({
    ...parsed,
    realm: {
      ...parsed.realm,
      moduleGlobals: parsed.realm.moduleGlobals.toReversed(),
      missingProperties: parsed.prepared.realmQuery.properties.filter(
        (property: { owner: string }, index: number) =>
          index % 5 === 0 || property.owner === "GlobalObject",
      ),
      keyOrders: parsed.realm.keyOrders.map((order: KeyOrder) => ({
        ...order,
        keys: order.keys.toReversed(),
      })),
    },
  });
};

// The live realm, Node's own, which a worker with JS.tla's deep stack prepares.
const live = createChecker("(prepare) => prepare.prepareRuntime(workerData.directory)", 256);
let recorded: ReturnType<typeof createChecker> | undefined;
let zoned: ReturnType<typeof createChecker> | undefined;
let narrowed: ReturnType<typeof createChecker> | undefined;
let narrowedHost = "";
let reorderedHost = "";
beforeAll(async () => {
  const host = await recordHost();
  narrowedHost = narrowRealm(host);
  reorderedHost = reorderRealm(host);
  narrowed = createChecker(
    "(prepare) => prepare.prepareHostRuntime(JSON.parse(workerData.host))",
    0.5,
    narrowedHost,
  );
  recorded = createChecker(
    "(prepare) => prepare.prepareHostRuntime(JSON.parse(workerData.host))",
    0.5,
    host,
  );
  const parsed = JSON.parse(host);
  zoned = createChecker(
    "(prepare) => prepare.prepareHostRuntime(JSON.parse(workerData.host))",
    0.5,
    JSON.stringify({
      ...parsed,
      realm: {
        ...parsed.realm,
        locale: "de-DE",
        timeZone: "America/New_York",
        zoneName: " (Nordamerikanische Ostküsten-Normalzeit)",
      },
    }),
  );
  await Promise.all([live.getOutcome("", "empty.ts"), recorded.getOutcome("", "empty.ts")]);
});
afterAll(() =>
  Promise.all([
    live.checker.terminate(),
    recorded?.checker.terminate(),
    zoned?.checker.terminate(),
    narrowed?.checker.terminate(),
  ]),
);

const getRecorded = (text: string, fileName: string, options: { isModel?: boolean } = {}) =>
  recorded?.getOutcome(text, fileName, options.isModel === true) ??
  Promise.reject(new Error("no recorded host"));

// What Node writes to stderr and the code it exits with as it runs a file.
const runNode = (text: string, fileName: string) => {
  const path = join(mkdtempSync(join(tmpdir(), "js-tla-realm-")), fileName);
  writeFileSync(path, text);
  const result = spawnSync(process.execPath, [path], { encoding: "utf8" });
  rmSync(join(path, ".."), { recursive: true });
  return { status: result.status, stderr: result.stderr };
};

describe("prepare JS.tla's runtime from a recorded host as from Node's realm", () => {
  describe("give a script the spec and the result that Node's realm gives", () => {
    const getSource = (expected: string) =>
      `const entries = Object.entries({ b: 2, a: 1 }).map(([key, value]) => key + value);\nconst text = JSON.stringify([...new Set(entries)]);\nif (text !== '${expected}') throw new Error(text);\n`;

    it("agrees with Node", async () => {
      const text = getSource('["b2","a1"]');
      expect(runNode(text, "entries.ts").status).toBe(0);
      const outcome = await getRecorded(text, "entries.ts");
      expect(outcome).toEqual(await live.getOutcome(text, "entries.ts"));
      expect(outcome.status).toBe("success");
    });

    it("rejects another result", async () => {
      const text = getSource('["a1","b2"]');
      expect(runNode(text, "entries.ts").stderr).toContain('Error: ["b2","a1"]');
      const outcome = await getRecorded(text, "entries.ts");
      expect(outcome).toEqual(await live.getOutcome(text, "entries.ts"));
      expect(outcome.message).toContain("the script threw an exception");
    });
  });

  describe("give a model the trace that Node's realm gives", () => {
    const getSource = (limit: number) =>
      `let count = 0;\n\nexport const increment = () => {\n  if (count < ${limit}) count += 1;\n};\n\nexport const reset = () => {\n  count = 0;\n};\n\nexport const bounded = () => count <= 2;\n`;

    it("agrees with Node", async () => {
      const outcome = await getRecorded(getSource(2), "counter.ts", { isModel: true });
      expect(outcome).toEqual(await live.getOutcome(getSource(2), "counter.ts", true));
      expect(outcome.status).toBe("success");
    });

    it("rejects another result", async () => {
      const outcome = await getRecorded(getSource(3), "counter.ts", { isModel: true });
      expect(outcome).toEqual(await live.getOutcome(getSource(3), "counter.ts", true));
      expect(outcome).toMatchObject({
        status: "invariant-violation",
        trace: [{ count: "0" }, { count: "1" }, { count: "2" }, { count: "3" }],
      });
    });
  });

  const getLocaleSource = (tag: string, expected: number) =>
    `const supported = Intl.Collator.supportedLocalesOf(["${tag}"]);\nif (supported.length !== ${expected}) throw new Error(String(supported));\n`;

  const getCanonicalSource = (tag: string, expected: number) =>
    `const canonical = Intl.getCanonicalLocales(["${tag}"]);\nif (canonical.length !== ${expected}) throw new Error(String(canonical));\n`;

  describe("answer a locale tag that the realm recorded", () => {
    it("agrees with Node", async () => {
      const text = getCanonicalSource("en-US", 1);
      expect(runNode(text, "locale.ts").status).toBe(0);
      const outcome = await getRecorded(text, "locale.ts");
      expect(outcome).toEqual(await live.getOutcome(text, "locale.ts"));
      expect(outcome.status).toBe("success");
      const supported = getLocaleSource("en-US", 1);
      expect(runNode(supported, "locale.ts").status).toBe(0);
      const innerRecorded = await getRecorded(supported, "locale.ts");
      const answered = await live.getOutcome(supported, "locale.ts");
      expect([innerRecorded.status, innerRecorded.message]).toEqual([
        answered.status,
        answered.message,
      ]);
      expect(innerRecorded.status).toBe("success");
    });

    it("rejects another result", async () => {
      const text = getCanonicalSource("en-US", 0);
      expect(runNode(text, "locale.ts").stderr).toContain("Error: en-US");
      const outcome = await getRecorded(text, "locale.ts");
      expect(outcome).toEqual(await live.getOutcome(text, "locale.ts"));
      expect(outcome.message).toContain("the script threw an exception");
      const supported = getLocaleSource("en-US", 0);
      expect(runNode(supported, "locale.ts").stderr).toContain("Error: en-US");
      const innerRecorded = await getRecorded(supported, "locale.ts");
      const answered = await live.getOutcome(supported, "locale.ts");
      expect([innerRecorded.status, innerRecorded.message]).toEqual([
        answered.status,
        answered.message,
      ]);
      expect(innerRecorded.message).toContain("the script threw an exception");
    });
  });

  describe("stop at a locale tag that the realm didn't record", () => {
    it("agrees with Node", async () => {
      const text = getLocaleSource("fy-NL", 1);
      expect(runNode(text, "locale.ts").status).toBe(0);
      expect((await live.getOutcome(text, "locale.ts")).status).toBe("success");
      expect((await getRecorded(text, "locale.ts")).message).toContain("tla-ts can't");
    });

    it("rejects another result", async () => {
      const text = getLocaleSource("fy-NL", 0);
      expect(runNode(text, "locale.ts").stderr).toContain("Error: fy-NL");
      expect((await live.getOutcome(text, "locale.ts")).message).toContain(
        "the script threw an exception",
      );
      expect((await getRecorded(text, "locale.ts")).message).toContain("tla-ts can't");
    });
  });

  describe("stop where the program formats through the host's Intl", () => {
    const getSource = (expected: string) =>
      `const formatted = new Intl.NumberFormat("en-US").format(1234.5);\nif (formatted !== "${expected}") throw new Error(formatted);\n`;

    it("agrees with Node", async () => {
      expect(runNode(getSource("1,234.5"), "intl.ts").status).toBe(0);
      expect((await live.getOutcome(getSource("1,234.5"), "intl.ts")).status).toBe("success");
      expect((await getRecorded(getSource("1,234.5"), "intl.ts")).message).toContain(
        "tla-ts can't",
      );
    });

    it("rejects another result", async () => {
      expect(runNode(getSource("1234.5"), "intl.ts").stderr).toContain("Error: 1,234.5");
      expect((await live.getOutcome(getSource("1234.5"), "intl.ts")).message).toContain(
        "the script threw an exception",
      );
      expect((await getRecorded(getSource("1234.5"), "intl.ts")).message).toContain("tla-ts can't");
    });
  });

  describe("stop where the program parses a date string as the host does", () => {
    const getSource = (expected: number) =>
      `const parsed = Date.parse("1970/01/01 00:00:01");\nif (parsed !== ${expected}) throw new Error(String(parsed));\n`;

    it("agrees with Node", async () => {
      expect(runNode(getSource(1000), "date.ts").status).toBe(0);
      expect((await live.getOutcome(getSource(1000), "date.ts")).status).toBe("success");
      expect((await getRecorded(getSource(1000), "date.ts")).message).toContain("tla-ts can't");
    });

    it("rejects another result", async () => {
      expect(runNode(getSource(0), "date.ts").stderr).toContain("Error: 1000");
      expect((await live.getOutcome(getSource(0), "date.ts")).message).toContain(
        "the script threw an exception",
      );
      expect((await getRecorded(getSource(0), "date.ts")).message).toContain("tla-ts can't");
    });
  });

  describe("start the realm that the graph gives in another time zone and locale", () => {
    const getSource = (expected: number) =>
      `const total = [1, 2].length;\nif (total !== ${expected}) throw new Error("total " + total);\n`;
    const getZoned = (text: string, fileName: string) =>
      zoned?.getOutcome(text, fileName) ?? Promise.reject(new Error("no zoned host"));

    it("agrees with Node", async () => {
      expect(runNode(getSource(2), "total.ts").status).toBe(0);
      expect((await getZoned(getSource(2), "total.ts")).status).toBe("success");
    });

    it("rejects another result", async () => {
      expect(runNode(getSource(3), "total.ts").stderr).toContain("Error: total 2");
      expect((await getZoned(getSource(3), "total.ts")).message).toContain(
        "the script threw an exception",
      );
    });

    it("stops where the program reads the local time, as the time zone isn't UTC", async () => {
      expect(
        (await getZoned("const hours = new Date(0).getHours();\n", "hours.ts")).message,
      ).toContain("tla-ts can't tell the host's local time, whose time zone isn't UTC");
    });
  });

  describe("read the realm that the host gives, where the build recorded another", () => {
    const getSource = (keys: string) =>
      `const keys = [typeof WeakRef, ...Reflect.ownKeys(Map.prototype).slice(0, 3)].map(String).join();\nif (keys !== "${keys}") throw new Error(keys);\n`;
    const recordedKeys = "function,constructor,get,set";
    const narrowedKeys = "undefined,getOrInsertComputed,values,size";

    it("agrees with each realm", async () => {
      expect(runNode(getSource(recordedKeys), "keys.ts").status).toBe(0);
      expect((await getRecorded(getSource(recordedKeys), "keys.ts")).status).toBe("success");
      expect((await narrowed?.getOutcome(getSource(narrowedKeys), "keys.ts"))?.status).toBe(
        "success",
      );
    });

    it("rejects the other realm's result", async () => {
      expect((await getRecorded(getSource(narrowedKeys), "keys.ts")).message).toContain(
        "the script threw an exception",
      );
      expect((await narrowed?.getOutcome(getSource(recordedKeys), "keys.ts"))?.message).toContain(
        "the script threw an exception",
      );
    });
  });

  describe("give a program the dispose symbols that its Node gives", () => {
    const getSource = (facts: string) =>
      `const facts = [
  String(Symbol.dispose),
  String(Symbol.asyncDispose),
  Symbol.keyFor(Symbol.dispose),
  Symbol.for("nodejs.asyncDispose") === Symbol.asyncDispose,
  Reflect.ownKeys(Symbol).slice(-2).map(String),
  typeof [].values()[Symbol.dispose],
  typeof Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}.prototype))[Symbol.asyncDispose],
].join();
if (facts !== "${facts}") throw new Error(facts);
`;
    const recordedFacts =
      "Symbol(Symbol.dispose),Symbol(Symbol.asyncDispose),,false,dispose,asyncDispose,function,function";
    const node22Facts =
      "Symbol(nodejs.dispose),Symbol(nodejs.asyncDispose),nodejs.dispose,true,dispose,asyncDispose,undefined,undefined";

    it("agrees with each realm", async () => {
      expect(runNode(getSource(recordedFacts), "dispose.js").status).toBe(0);
      expect((await getRecorded(getSource(recordedFacts), "dispose.js")).status).toBe("success");
      expect((await narrowed?.getOutcome(getSource(node22Facts), "dispose.js"))?.status).toBe(
        "success",
      );
    });

    it("rejects the other realm's result", async () => {
      expect((await getRecorded(getSource(node22Facts), "dispose.js")).message).toContain(
        "the script threw an exception",
      );
      expect(
        (await narrowed?.getOutcome(getSource(recordedFacts), "dispose.js"))?.message,
      ).toContain("the script threw an exception");
    });
  });

  describe("record Node's realm without reading localStorage", () => {
    it("prints no warning", () => {
      const result = spawnSync(
        process.execPath,
        [
          "-e",
          `${REGISTER}
          Promise.all([import(${JSON.stringify(`${source}/typescript/spec/library.ts`)}), import(${JSON.stringify(`${source}/typescript/spec/realm.ts`)})])
            .then(([library, realm]) => realm.recordHostRealm(realm.getRealmQuery(library.createLibrary(library.readJsTlaFiles(${JSON.stringify(directory)})))))
            .then(() => console.log("recorded"));`,
        ],
        { encoding: "utf8" },
      );
      expect(result.stdout).toBe("recorded\n");
      expect(result.stderr).not.toContain("localStorage");
    });

    it("stops where a program reads it", async () => {
      const text = "const storage = typeof localStorage;\nexport {};\n";
      expect(runNode(text, "storage.mts").stderr).toContain("ExperimentalWarning: localStorage");
      expect((await live.getOutcome(text, "storage.mts")).message).toContain("tla-ts can't");
    });
  });
});

describe("reads each body of the recorded graph as the live runtime parsed it", () => {
  it("gives every body alike, and the views the live runtime gives", async () => {
    const host = await recordHost();
    const comparer = new Worker(
      `${REGISTER}
      const { parentPort, workerData } = require("node:worker_threads");
      const { isDeepStrictEqual } = require("node:util");
      Promise.all(["/typescript/spec/prepare.ts", "/tlc/order.ts", "/config.ts"].map((path) => import(workerData.source + path))).then(([prepare, order, config]) => {
        const getModules = (runtime) => [
          ...runtime.modules,
          runtime.getView([...runtime.names], []),
          runtime.getExtension("ESCanonical"),
          runtime.getExtension("ESNative"),
        ].map((prepared) => prepared.module);
        const liveRuntime = prepare.prepareRuntime(workerData.directory);
        const readRuntime = prepare.prepareHostRuntime(JSON.parse(workerData.host));
        const live = getModules(liveRuntime);
        const read = getModules(readRuntime);
        // A view that the recorded tables give is the one the live runtime's text gives, and TLC's
        // orders of a spec that extends it are the ones the live runtime's lexed view gives.
        const getViewShape = (runtime) =>
          [["ToString", "Completed", "HeapGet"], [...runtime.names]].map((names) => {
            const view = runtime.getView(names, []);
            const tlcOrder = order.createTlcOrder(
              "---- MODULE Root ----\\nEXTENDS ESRuntime\\n====",
              () => undefined,
              [...runtime.modules, view],
            );
            return [
              view.text,
              view.texts,
              tlcOrder.getStringOrder(config.parseConfig(""), [], []),
              tlcOrder.getDeclarationOrder("constant"),
              tlcOrder.getDeclarationOrder("variable"),
              tlcOrder.getDefinitionOrder(undefined),
              tlcOrder.getInstanceDeclarations("ESRuntime"),
              tlcOrder.getInnerModuleOrder(undefined),
            ];
          });
        const pairs = live.flatMap((module, index) =>
          module.definitions.map((definition, position) => [definition, read[index].definitions[position]]));
        parentPort.postMessage({
          isViewAlike: isDeepStrictEqual(getViewShape(liveRuntime), getViewShape(readRuntime)),
          count: pairs.length,
          different: pairs.filter((pair) => !isDeepStrictEqual(pair[0].body, pair[1]?.body)).map((pair) => pair[0].name),
        });
      });`,
      { eval: true, workerData: { source, directory, host }, resourceLimits: { stackSizeMb: 256 } },
    );
    const compared = await new Promise<{
      isViewAlike: boolean;
      count: number;
      different: string[];
    }>((resolve, reject) => {
      comparer.once("message", resolve);
      comparer.once("error", reject);
    });
    await comparer.terminate();
    expect(compared.different).toEqual([]);
    expect(compared.isViewAlike).toBe(true);
    expect(compared.count).toBeGreaterThan(2500);
  });
});

describe("starts a realm that the build didn't record as preparing the runtime for it does", () => {
  it.each([
    ["lacks a global and two properties", () => narrowedHost],
    [
      "lacks every built-in global, lacks a fifth of the properties and reverses the keys",
      () => reorderedHost,
    ],
  ])("gives the same values, facts and strings where the realm %s", async (_name, getHost) => {
    const comparer = new Worker(
      `${REGISTER}
      const { parentPort, workerData } = require("node:worker_threads");
      const { isDeepStrictEqual } = require("node:util");
      Promise.all(["/typescript/spec/prepare.ts", "/values.ts"].map((path) => import(workerData.source + path))).then(([prepare, values]) => {
        const getRuntime = (host) => {
          const runtime = prepare.prepareHostRuntime(host);
          return [
            ...runtime.modules,
            runtime.getView([...runtime.names], []),
            runtime.getExtension("ESCanonical"),
            runtime.getExtension("ESNative"),
          ].flatMap((prepared) => [
            [prepared.name + " strings", prepared.texts],
            [prepared.name + " HostRealm", /^HostRealm ==[^]*?\\}\\]$/m.exec(prepared.text)?.[0].replaceAll("\\n", "")],
            ...prepared.module.definitions.map((definition) => {
              const value = prepared.values.get(definition);
              return [definition.name, [
                value === undefined ? undefined : [values.formatValue(value), values.getValueHash(value)],
                prepared.facts?.get(definition.name),
              ]];
            }),
          ]);
        };
        const host = JSON.parse(workerData.host);
        const started = getRuntime(host);
        const prepared = getRuntime({ ...host, prepared: undefined });
        parentPort.postMessage({
          count: started.length,
          different: prepared.filter((entry, index) => !isDeepStrictEqual(entry, started[index])).map((entry) => entry[0]),
        });
      });`,
      {
        eval: true,
        workerData: { source, host: getHost() },
        resourceLimits: { stackSizeMb: 256 },
      },
    );
    const compared = await new Promise<{ count: number; different: string[] }>(
      (resolve, reject) => {
        comparer.once("message", resolve);
        comparer.once("error", reject);
      },
    );
    await comparer.terminate();
    expect(compared.different).toEqual([]);
    expect(compared.count).toBeGreaterThan(2500);
  });
});

describe("numbers the LET definitions of the recorded graph by where they come in their bodies", () => {
  it("gives each LET definition the effects a walk of every definition gives it", async () => {
    const host = await recordHost();
    const comparer = new Worker(
      `${REGISTER}
      const { parentPort, workerData } = require("node:worker_threads");
      Promise.all(["/typescript/spec/prepare.ts", "/typescript/spec/compile.ts", "/search.ts", "/config.ts", "/dependencies.ts", "/ast.ts"].map((path) => import(workerData.source + path))).then(([prepare, compile, search, config, dependencies, ast]) => {
        const runtime = prepare.prepareHostRuntime(JSON.parse(workerData.host));
        const spec = compile.compileToJsTla("let count = 1;\\ncount += 1;\\n", "spec.ts", runtime);
        const environment = search.createCheckEnvironment(config.parseConfig(spec.config), { ...spec, onPrint: () => {} }, () => {}).specification.environment;
        const walked = dependencies.createDefinitionFacts(environment, [], new Map());
        let count = 0;
        const different = [];
        const visit = (node) => {
          if (node.kind === "Let") {
            node.definitions.forEach((inner) => {
              count += 1;
              if (environment.facts.getLetEffects(inner) !== walked.getLetEffects(inner)) different.push(inner.name);
              ast.getDefinitionExpressions(inner).forEach(visit);
            });
          }
          ast.getChildren(node).forEach(visit);
        };
        for (const definition of environment.facts.ids.keys()) ast.getDefinitionExpressions(definition).forEach(visit);
        parentPort.postMessage({ count, different });
      });`,
      { eval: true, workerData: { source, host }, resourceLimits: { stackSizeMb: 256 } },
    );
    const compared = await new Promise<{ count: number; different: string[] }>(
      (resolve, reject) => {
        comparer.once("message", resolve);
        comparer.once("error", reject);
      },
    );
    await comparer.terminate();
    expect(compared.different).toEqual([]);
    expect(compared.count).toBeGreaterThan(1500);
  });
});
