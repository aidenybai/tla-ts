import ts from "@typescript/typescript6";
import { fork } from "node:child_process";
import { once } from "node:events";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { rootCertificates } from "node:tls";
import { isNativeError } from "node:util/types";
import vm from "node:vm";
import { TlaTypeScriptError } from "../src/errors";
import { check } from "../src/parallel";
import { compileToJsTla, isHostKey, type JsTlaSpec } from "../src/typescript/spec/compile";
import { getLearnedSource, type LearnedSource } from "../src/typescript/spec/eval-code";
import { foldNames } from "../src/typescript/spec/library";
import type { Value } from "../src/values";
import type { Page, PageResource, ProgramFile, SourceRefusal } from "../src/typescript/spec/page";
import { getScriptSteps, prepareRuntime, prepareWeb } from "../src/typescript/spec/prepare";
import {
  CONFORMANCE_DIRECTORY,
  CORPORA_DIRECTORY,
  getOption,
  listFiles,
  sortById,
  writeLines,
} from "./corpora";
import { ScriptUsageError } from "./errors";
import type { NodeInventory } from "./node-bindings";
import { ECMASCRIPT_DIRECTORY } from "./tla-modules";

interface NodeExit {
  kind: "exited";
  id: string;
  code: number;
  out: string;
  err: string;
}

interface NodeStop {
  kind: "stopped";
  id: string;
  reason: string;
}

type NodeRun = NodeExit | NodeStop;

interface MissingResource {
  kind: "missing";
  address: string;
  reason: string;
}

interface NodeRecord {
  id: string;
  outcome: "passed" | "failed" | "stopped";
  detail?: string;
}

const REPORT_STEPS = foldNames(
  getScriptSteps("PrintT([report |-> ApplyTo(LAMBDA t : NodeReport(t.s), r)])").replaceAll(
    "InitialState",
    "NodeInitialState",
  ),
);
const EXPECTED_PATH = join(CONFORMANCE_DIRECTORY, "node.json");
const PROGRAM_ROOT = "/node/test";

const root = getOption("--node") ?? join(CORPORA_DIRECTORY, "node");
if (!existsSync(join(root, "test/common/index.js"))) {
  throw new ScriptUsageError(
    `${root} has no Node.js tests; run pnpm conformance:fetch, or name a checkout with --node`,
  );
}
const inventory: NodeInventory = JSON.parse(
  readFileSync(join(ECMASCRIPT_DIRECTORY, "node/bindings.json"), "utf8"),
);
if (process.version !== inventory.version) {
  throw new ScriptUsageError(
    `The library that the tests run is that of Node.js ${inventory.version}, not ${process.version}`,
  );
}

const library = new Map<string, string>(
  Object.entries(Object(Reflect.apply(Reflect.get(process, "binding"), process, ["natives"]))),
);
const CONTEXT_PARAMETERS = "exports, primordials, privateSymbols, perIsolateSymbols";
const LIBRARY_PARAMETERS = [
  {
    prefix: "internal/bootstrap/realm",
    parameters: "process, getLinkedBinding, getInternalBinding, primordials",
  },
  { prefix: "internal/per_context/", parameters: CONTEXT_PARAMETERS },
  { prefix: "internal/bootstrap/", parameters: "process, require, internalBinding, primordials" },
  { prefix: "internal/main/", parameters: "process, require, internalBinding, primordials" },
  { prefix: "", parameters: "exports, require, module, process, internalBinding, primordials" },
];

const wrapSource = (parameters: string, source: string) =>
  `(function (${parameters}) {${source.replace(/^#!.*/, "")}\n})`;

const getLibraryScript = (url: string): PageResource | undefined => {
  const id = url.slice("node:".length);
  if (id === "roots") {
    return { url, type: "text/javascript", source: JSON.stringify(rootCertificates) };
  }
  const source = library.get(id);
  const wrapper = LIBRARY_PARAMETERS.find((item) => id.startsWith(item.prefix));
  return source === undefined || wrapper === undefined
    ? undefined
    : { url, type: "text/javascript", source: wrapSource(wrapper.parameters, source) };
};

const REQUIRE_PATTERN =
  /^(?:const |let |\}|module\.exports|\s+var ).*= require\(['"]([^'"]+)['"]\)/gm;
const getRequiredScripts = (url: string) => {
  const source = library.get(url.slice("node:".length)) ?? "";
  return [...source.matchAll(REQUIRE_PATTERN)].map((match) =>
    match[1].startsWith("node:") ? match[1] : `node:${match[1]}`,
  );
};
const STARTING_SCRIPTS = [
  "internal/per_context/primordials",
  "internal/per_context/domexception",
  "internal/per_context/messageport",
  "internal/bootstrap/realm",
  "internal/bootstrap/node",
  "internal/bootstrap/web/exposed-wildcard",
  "internal/bootstrap/web/exposed-window-or-worker",
  "internal/bootstrap/switches/is_main_thread",
  "internal/bootstrap/switches/does_own_process_state",
  "internal/main/run_main_module",
  "assert",
  "internal/process/execution",
  "internal/streams/transform",
  "internal/modules/helpers",
  "internal/console/global",
  "internal/util/inspector",
  "internal/modules/cjs/loader",
  "internal/modules/esm/utils",
  "internal/inspector_async_hook",
  "internal/modules/run_main",
  "internal/modules/esm/get_format",
  "internal/fs/sync_write_stream",
  "internal/streams/readable",
  "internal/streams/writable",
  "net",
  "internal/streams/duplex",
  "worker_threads",
  "child_process",
  "url",
  "cluster",
  "internal/cluster/primary",
  "internal/abort_controller",
  "internal/navigator",
  "perf_hooks",
  "internal/webstreams/readablestream",
  "internal/webstreams/transformstream",
  "internal/webstreams/queuingstrategies",
  "internal/webstreams/encoding",
  "internal/webstreams/compression",
  "internal/webstorage",
  "internal/crypto/webcrypto",
];

interface UsedScripts {
  pattern: RegExp;
  scripts: string[];
}
const USED_SCRIPTS: UsedScripts[] = [
  {
    pattern: /\bchild_process\b/,
    scripts: [
      "internal/main/eval_string",
      "internal/main/eval_stdin",
      "module",
      "internal/vm/module",
    ],
  },
  {
    pattern: /\bworker_threads\b/,
    scripts: [
      "internal/main/worker_thread",
      "internal/bootstrap/switches/is_not_main_thread",
      "internal/bootstrap/switches/does_not_own_process_state",
      "internal/process/worker_thread_only",
      "internal/error_serdes",
      "v8",
    ],
  },
  { pattern: /[dD]eep(?:Strict)?Equal\b/, scripts: ["internal/util/comparisons"] },
  {
    pattern: /\bsubtle\b/,
    scripts: ["webidl", "ec", "cfrg", "rsa", "aes", "mac", "ml_kem", "ml_dsa"].map(
      (name) => `internal/crypto/${name}`,
    ),
  },
];
const LAZY_SCRIPTS = new Map([
  [
    "node:internal/deps/undici/undici",
    [
      "internal/streams/pipeline",
      "http2",
      "internal/streams/compose",
      "internal/blob",
      "internal/file",
      "internal/streams/passthrough",
    ],
  ],
]);

const WRAPPED_PATTERN = /^(\(function \(([^)]*)\) \{)([^]*)\n\}\)$/;
const compileSource = (source: string, isModule: boolean) => {
  if (isModule) return new vm.SourceTextModule(source);
  const wrapped = WRAPPED_PATTERN.exec(source);
  return wrapped === null
    ? new vm.Script(source, { filename: "source" })
    : vm.compileFunction(wrapped[3], wrapped[2].split(/,\s*/).filter(Boolean), {
        filename: "source",
      });
};
const getRefusal = (source: string, isModule: boolean): SourceRefusal | undefined => {
  try {
    compileSource(source, isModule);
  } catch (error) {
    if (!isNativeError(error)) throw error;
    const marked = /^source:(\d+)\n.*\n([ \t]*)(\^+)\n/.exec(error.stack ?? "");
    if (marked === null) return { message: error.message, place: undefined };
    const line = Number(marked[1]);
    const skipped = line === 1 ? (WRAPPED_PATTERN.exec(source)?.[1].length ?? 0) : 0;
    const column = skipped + marked[2].length + 1;
    return { message: error.message, place: { line, column, end: column + marked[3].length } };
  }
  return undefined;
};

const getHostPath = (path: string) => join(root, "test", path.slice(PROGRAM_ROOT.length));

const USER_PARAMETERS = "exports, require, module, __filename, __dirname";
const getUserScript = (url: string): PageResource | undefined => {
  const file = getHostPath(url.slice("code:".length));
  return existsSync(file)
    ? {
        url,
        type: "text/javascript",
        source: wrapSource(USER_PARAMETERS, readFileSync(file, "utf8")),
      }
    : undefined;
};

const REQUIRED_PATTERN = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;
const getRequiredModules = (path: string, found: Set<string>) => {
  const url = `code:${path}`;
  if (found.has(url) || !path.endsWith(".js")) return found;
  found.add(url);
  for (const match of readFileSync(getHostPath(path), "utf8").matchAll(REQUIRED_PATTERN)) {
    const name = match[1];
    if (!name.startsWith(".")) {
      const id = name.replace(/^node:/, "");
      if (library.has(id)) found.add(`node:${id}`);
      continue;
    }
    const file = posix.resolve(posix.dirname(path), name);
    const module = [file, `${file}.js`].find(
      (candidate) =>
        existsSync(getHostPath(candidate)) && statSync(getHostPath(candidate)).isFile(),
    );
    if (module !== undefined) getRequiredModules(module, found);
  }
  return found;
};

const MOST_SCRIPT_TEXTS = 40;
const getScriptTexts = (source: string): LearnedSource[] => {
  if (!/\bvm\b/.test(source)) return [];
  const texts = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteralLike(node) && !ts.isImportDeclaration(node.parent)) texts.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("test.js", source, ts.ScriptTarget.Latest, true));
  return [...texts]
    .filter(
      (text) =>
        /[=(;{.+]|^\w+$/.test(text) &&
        !/^\.|^node:/.test(text) &&
        ts.transpileModule(text, { reportDiagnostics: true }).diagnostics?.length === 0,
    )
    .slice(0, MOST_SCRIPT_TEXTS)
    .flatMap((text) =>
      (/\bSourceTextModule\b/.test(source) ? [false, true] : [false]).map((isModule) => ({
        kind: "agent",
        source: text,
        isModule,
      })),
    );
};

const EVAL_WRAPPER = `
      globalThis.module = module;
      globalThis.exports = exports;
      globalThis.__dirname = __dirname;
      globalThis.require = require;
      return (main) => main();
    `;
const EVAL_FLAG = /^(?:-e|-p|-pe|--eval|--print)$/;
const getEvalTexts = (source: string): LearnedSource[] => {
  if (!/\b(?:child_process|worker_threads)\b/.test(source)) return [];
  const texts = new Set<string>();
  const visit = (node: ts.Node) => {
    const items = ts.isArrayLiteralExpression(node) ? node.elements : [];
    for (let index = 1; index < items.length; index++) {
      const flag = items[index - 1];
      const text = items[index];
      if (ts.isStringLiteralLike(flag) && EVAL_FLAG.test(flag.text) && ts.isStringLiteralLike(text))
        texts.add(text.text);
    }
    if (
      ts.isPropertyAssignment(node) &&
      /^(?:input|code)$/.test(node.name.getText()) &&
      ts.isStringLiteralLike(node.initializer)
    )
      texts.add(node.initializer.text);
    if (
      ts.isNewExpression(node) &&
      node.expression.getText() === "Worker" &&
      node.arguments !== undefined &&
      node.arguments.length > 1 &&
      ts.isStringLiteralLike(node.arguments[0])
    )
      texts.add(node.arguments[0].text);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile("test.js", source, ts.ScriptTarget.Latest, true));
  const wrappers = [EVAL_WRAPPER, ...texts].map((text) => wrapSource(USER_PARAMETERS, text));
  return [...wrappers, ...texts].map((text) => ({ kind: "agent", source: text, isModule: false }));
};

const getProgramFile = (path: string): ProgramFile => {
  const file = getHostPath(path);
  return statSync(file).isDirectory()
    ? {
        path,
        source: readdirSync(file, { withFileTypes: true }).map((entry) =>
          entry.isDirectory() ? `${entry.name}/` : entry.name,
        ),
      }
    : { path, source: readFileSync(file) };
};

const FIXTURE_FOLDERS = ["fixtures", "fixtures/keys"];
const getNamedFixtures = (source: string) =>
  [...new Set([...source.matchAll(/['"]([\w./-]+)['"]/g)].map((match) => match[1]))]
    .flatMap((name) => FIXTURE_FOLDERS.map((folder) => `${PROGRAM_ROOT}/${folder}/${name}`))
    .filter((path) => {
      const file = getHostPath(path);
      return existsSync(file) && statSync(file).isFile();
    });

const getFlags = (source: string) =>
  [...source.slice(0, 1500).matchAll(/^\/\/ Flags:\s+(--.*)$/gm)].flatMap((match) =>
    match[1].split(/\s+/).filter(Boolean),
  );

const getEnvironment = (source: string) =>
  [...source.slice(0, 1500).matchAll(/^\/\/ Env:\s+(.*)$/gm)].flatMap((match) =>
    match[1]
      .split(/\s+/)
      .filter(Boolean)
      .map((pair): [string, string] => {
        const separator = pair.indexOf("=");
        return [pair.slice(0, separator), pair.slice(separator + 1)];
      }),
  );

const getPrintedText = (printed: string) =>
  Buffer.from((printed.match(/\d+/g) ?? []).map(Number)).toString("utf8");

const createRunner = () => {
  const runtime = prepareRuntime(ECMASCRIPT_DIRECTORY);
  const readModule = (name: string) => readFileSync(join(ECMASCRIPT_DIRECTORY, name), "utf8");
  const web = prepareWeb(
    {
      layers: ["DOM", "Worker", "Node"].map((name) => ({
        name,
        source: readModule(`${name}.tla`),
      })),
      config: `${readModule("Worker.cfg")}${readModule("Node.cfg")}`,
    },
    runtime,
  );
  let startingKeys: Value[] | undefined;
  let isAccepted: boolean | undefined;
  const addWeb = (spec: JsTlaSpec, learned: LearnedSource[]): JsTlaSpec => ({
    ...spec,
    preparedModules: [...spec.preparedModules, ...web.modules],
    learnKeys: (keys) => {
      const hostKeys = keys.filter((key) => key !== undefined && isHostKey(key));
      if (hostKeys.length > 0) startingKeys ??= hostKeys;
      for (const key of keys) {
        if (key === undefined || !isHostKey(key)) learned.push(getLearnedSource(key));
      }
      return addWeb(spec.learnKeys(keys), learned);
    },
  });
  const learnScript = (scripts: Map<string, PageResource>, url: string) => {
    if (scripts.has(url)) return true;
    const script = url.startsWith("node:") ? getLibraryScript(url) : getUserScript(url);
    if (script === undefined) return false;
    scripts.set(url, script);
    for (const required of getRequiredScripts(url)) learnScript(scripts, required);
    for (const lazy of LAZY_SCRIPTS.get(url) ?? []) learnScript(scripts, `node:${lazy}`);
    return true;
  };
  const tryProgram = async (
    id: string,
    scripts: Map<string, PageResource>,
    files: Map<string, ProgramFile>,
    known: Set<string>,
    learned: LearnedSource[],
  ): Promise<NodeRun | MissingResource> => {
    const path = `${PROGRAM_ROOT}/${id}`;
    const source = readFileSync(getHostPath(path), "utf8");
    const page: Page = {
      url: `file://${path}`,
      source: path,
      resources: [...scripts.values()].filter(
        (script) => script.url.startsWith("node:") || known.has(script.url),
      ),
      timeOrigin: Date.UTC(2026, 11, 1),
      randomSeed: 1,
      getRefusal,
      node: {
        flags: getFlags(source),
        args: [],
        env: [
          ["PATH", "/usr/local/bin:/usr/bin:/bin"],
          ["HOME", "/Users/node"],
          ["NODE_TEST_DIR", "/node/test"],
          ["TEST_THREAD_ID", "0"],
          ...getEnvironment(source),
        ],
        directory: "/node",
        files: [...files.values()],
        lazyRoot: PROGRAM_ROOT,
      },
    };
    const prints: string[] = [];
    let reason = "no report";
    try {
      const result = await check({
        ...addWeb(
          compileToJsTla("", "page.js", runtime, {
            isModule: false,
            learned: [...learned],
            learnedHost: startingKeys,
            model: {
              steps: REPORT_STEPS,
              entries: [],
              extensions: web.modules.map((prepared) => prepared.name),
              reads: web.text,
              web: { ...web.library, page },
            },
          }),
          learned,
        ),
        isSanyAccepted: isAccepted,
        onPrint: (text) => {
          prints.push(text);
          if (process.argv.includes("--show")) console.error(text.slice(0, 2000));
        },
      });
      isAccepted = true;
      reason = `${result.failure?.message ?? "no report"} ${prints.at(-1) ?? ""}`;
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
      reason = error.message;
    }
    const printed = prints.find((text) => /^\[\s*report \|->/.test(text));
    if (printed !== undefined) {
      const getField = (name: string) =>
        new RegExp(`\\b${name} \\|->\\s*(<<[^>]*>>|\\d+)`).exec(printed)?.[1] ?? "";
      return {
        kind: "exited",
        id,
        code: Number(getField("code")),
        out: getPrintedText(getField("out")),
        err: getPrintedText(getField("err")),
      };
    }
    const missing = /a fetch of (\S+), which/.exec(reason)?.[1];
    if (process.argv.includes("--show")) console.error(`${id} needs ${missing}`);
    return missing === undefined || known.has(missing)
      ? { kind: "stopped", id, reason }
      : { kind: "missing", address: missing, reason };
  };
  return async (id: string) => {
    const scripts = new Map<string, PageResource>();
    for (const script of STARTING_SCRIPTS) learnScript(scripts, `node:${script}`);
    const required = getRequiredModules(
      `${PROGRAM_ROOT}/${id}`,
      getRequiredModules(`${PROGRAM_ROOT}/common/index.js`, new Set()),
    );
    const known = new Set([...required].filter((url) => url.startsWith("code:")));
    const source = readFileSync(getHostPath(`${PROGRAM_ROOT}/${id}`), "utf8");
    const files = new Map<string, ProgramFile>();
    for (const path of [
      PROGRAM_ROOT,
      `${PROGRAM_ROOT}/parallel`,
      `${PROGRAM_ROOT}/common`,
      `${PROGRAM_ROOT}/common/package.json`,
      ...[...known].map((url) => url.slice("code:".length)),
      `${PROGRAM_ROOT}/${id}`,
      ...getNamedFixtures(source),
    ]) {
      files.set(path, getProgramFile(path));
    }
    for (const url of required) learnScript(scripts, url);
    const learned = [...getScriptTexts(source), ...getEvalTexts(source)];
    for (const used of USED_SCRIPTS) {
      if (!used.pattern.test(source)) continue;
      for (const script of used.scripts) learnScript(scripts, `node:${script}`);
    }
    for (;;) {
      const run = await tryProgram(id, scripts, files, known, learned);
      if (run.kind !== "missing") return run;
      known.add(run.address);
      if (run.address.startsWith("file:")) {
        const file = run.address.slice("file:".length);
        files.set(file, getProgramFile(file));
      } else if (!learnScript(scripts, run.address)) {
        return { kind: "stopped", id, reason: run.reason };
      }
    }
  };
};

const getRecord = (run: NodeRun): NodeRecord =>
  run.kind === "stopped"
    ? {
        id: run.id,
        outcome: "stopped",
        detail:
          /tla-ts can't [^"]*/.exec(run.reason.replaceAll(/\s+/g, " "))?.[0].trim() ??
          run.reason.replaceAll(/\s+/g, " ").slice(0, 300).trim(),
      }
    : run.code === 0
      ? { id: run.id, outcome: "passed" }
      : {
          id: run.id,
          outcome: "failed",
          detail: `exit ${run.code}: ${/^\w*Error.*$/m.exec(run.err)?.[0] ?? run.err.slice(0, 300)}`,
        };

const report = (run: NodeRun, record: NodeRecord) => {
  console.log(`${record.outcome.toUpperCase()} ${record.id} ${record.detail ?? ""}`);
  if (run.kind === "exited" && process.argv.includes("--show")) console.log(run.out, run.err);
};

const runWorker = async (queue: string[], onRun: (run: NodeRun) => void) => {
  const worker = fork(process.argv[1], [...process.argv.slice(2), "--worker"], {
    execArgv: [...process.execArgv, "--experimental-vm-modules", "--no-warnings"],
    env: { ...process.env, TLA_TS_NO_MODULE_UNITS: "1", TZ: "UTC" },
  });
  let current: string | undefined;
  const sendNext = () => {
    current = queue.shift();
    if (current === undefined) worker.disconnect();
    else worker.send(current);
  };
  worker.on("message", (run: NodeRun) => {
    onRun(run);
    sendNext();
  });
  sendNext();
  const [code, signal] = await once(worker, "exit");
  if (current !== undefined) {
    onRun({ kind: "stopped", id: current, reason: `the worker died with ${signal ?? code}` });
  }
};

if (process.argv.includes("--worker")) {
  const runTest = createRunner();
  process.on("message", (id: string) => {
    void runTest(id).then((run) => process.send?.(run));
  });
} else {
  const values = new Set([getOption("--node"), getOption("--jobs")]);
  const prefixes = process.argv
    .slice(2)
    .filter((argument) => !argument.startsWith("--") && !values.has(argument));
  const queue = listFiles(join(root, "test/parallel"))
    .map((path) => relative(join(root, "test"), path))
    .filter((id) => /^parallel\/test-[^/]*\.m?js$/.test(id))
    .filter((id) => prefixes.length === 0 || prefixes.some((prefix) => id.startsWith(prefix)));
  const records: NodeRecord[] = [];
  await Promise.all(
    Array.from({ length: Math.min(Number(getOption("--jobs") ?? 4), queue.length) }, async () => {
      while (queue.length > 0) {
        await runWorker(queue, (run) => {
          const record = getRecord(run);
          records.push(record);
          report(run, record);
        });
      }
    }),
  );
  const count = (outcome: NodeRecord["outcome"]) =>
    records.filter((record) => record.outcome === outcome).length;
  console.log(
    `${count("passed")} tests pass, ${count("failed")} fail and ${count("stopped")} stop`,
  );
  const known: NodeRecord[] = existsSync(EXPECTED_PATH)
    ? JSON.parse(readFileSync(EXPECTED_PATH, "utf8"))
    : [];
  const expected = new Map(known.map((record) => [record.id, record]));
  const worse = records.filter(
    (record) => expected.get(record.id)?.outcome === "passed" && record.outcome !== "passed",
  );
  if (process.argv.includes("--record")) {
    for (const record of records) expected.set(record.id, record);
    writeLines(EXPECTED_PATH, sortById([...expected.values()]));
  }
  for (const record of worse) console.error(`WORSE ${record.id}`);
  process.exitCode = worse.length > 0 ? 1 : 0;
}
