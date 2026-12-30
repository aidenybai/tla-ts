import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { constants, createContext, runInContext, Script } from "node:vm";
import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../src/errors";
import { check } from "../src/parallel";
import type { CheckResult } from "../src/check";
import { setFirstReadPassed } from "../src/codegen";
import { compileToJsTla } from "../src/typescript/spec/compile";
import { parsePrintedUnits } from "../src/values";
import {
  AGENT_CONFIG,
  getAgentSteps,
  getSchedulingReason,
  getScriptSteps,
  prepareDifferentialRuntime,
  prepareRuntime,
  SCRIPT_STEPS,
} from "../src/typescript/spec/prepare";
import { CONFORMANCE_DIRECTORY, listTest262Files, TEST262_DIRECTORY } from "./corpora";

type Outcome = "pass" | "wrong" | "untranslatable" | "skipped" | "out-of-memory";

interface TestRun {
  id: string;
  outcome: Outcome;
  reason: string;
}

interface Metadata {
  includes: string[];
  flags: string[];
  isNegative: boolean;
  isSyntaxError: boolean;
  thrownType: string | undefined;
  isModule: boolean;
}

// tla-ts takes local time to be UTC, so Node's Date must too.
process.env.TZ = "UTC";

const HARNESS = readFileSync(join(CONFORMANCE_DIRECTORY, "test262-harness.ts"), "utf8");

const LINKED_MODULE = /^\s*(?:import|export)\b|\bimport\s*[(.]/m;
const HARNESS_INCLUDES = new Set(["compareArray.js"]);
const PORTED_INCLUDES = new Map([
  [
    "propertyHelper.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-property-helper.ts"), "utf8"),
  ],
  [
    "asyncHelpers.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-async-helpers.ts"), "utf8"),
  ],
  [
    "isConstructor.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-is-constructor.ts"), "utf8"),
  ],
  [
    "testTypedArray.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-typed-array.ts"), "utf8"),
  ],
  [
    "promiseHelper.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-promise-helper.ts"), "utf8"),
  ],
  [
    "decimalToHexString.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-decimal-to-hex-string.ts"), "utf8"),
  ],
  ["regExpUtils.js", readFileSync(join(CONFORMANCE_DIRECTORY, "test262-reg-exp-utils.ts"), "utf8")],
  [
    "detachArrayBuffer.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-detach-array-buffer.ts"), "utf8"),
  ],
  [
    "resizableArrayBufferUtils.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-resizable-array-buffer-utils.ts"), "utf8"),
  ],
  ["nans.js", readFileSync(join(CONFORMANCE_DIRECTORY, "test262-nans.ts"), "utf8")],
  [
    "dateConstants.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-date-constants.ts"), "utf8"),
  ],
  [
    "assertRelativeDateMs.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-assert-relative-date-ms.ts"), "utf8"),
  ],
  [
    "compareIterator.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-compare-iterator.ts"), "utf8"),
  ],
  [
    "nativeErrors.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-native-errors.ts"), "utf8"),
  ],
  [
    "proxyTrapsHelper.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-proxy-traps-helper.ts"), "utf8"),
  ],
  [
    "atomicsHelper.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-atomics-helper.ts"), "utf8"),
  ],
  [
    "fnGlobalObject.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-fn-global-object.ts"), "utf8"),
  ],
  ["tcoHelper.js", readFileSync(join(CONFORMANCE_DIRECTORY, "test262-tco-helper.ts"), "utf8")],
  [
    "byteConversionValues.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-byte-conversion-values.ts"), "utf8"),
  ],
  [
    "nativeFunctionMatcher.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-native-function-matcher.ts"), "utf8"),
  ],
  ["deepEqual.js", readFileSync(join(CONFORMANCE_DIRECTORY, "test262-deep-equal.ts"), "utf8")],
  ["testAtomics.js", readFileSync(join(CONFORMANCE_DIRECTORY, "test262-test-atomics.ts"), "utf8")],
  [
    "temporalHelpers.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-temporal-helpers.ts"), "utf8"),
  ],
  [
    "sm/assertThrowsValue.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-assert-throws-value.ts"), "utf8"),
  ],
  [
    "sm/non262-Reflect-shell.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-reflect-shell.ts"), "utf8"),
  ],
  [
    "sm/non262-generators-shell.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-generators-shell.ts"), "utf8"),
  ],
  [
    "sm/non262-JSON-shell.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-json-shell.ts"), "utf8"),
  ],
  [
    "sm/non262-Math-shell.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-math-shell.ts"), "utf8"),
  ],
  [
    "sm/non262-Set-shell.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-set-shell.ts"), "utf8"),
  ],
  [
    "sm/non262-Date-shell.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-date-shell.ts"), "utf8"),
  ],
  [
    "sm/non262-strict-shell.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-strict-shell.ts"), "utf8"),
  ],
  [
    "sm/non262-expressions-shell.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-expressions-shell.ts"), "utf8"),
  ],
  [
    "sm/non262-TypedArray-shell.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-sm-typed-array-shell.ts"), "utf8"),
  ],
  ["testIntl.js", readFileSync(join(CONFORMANCE_DIRECTORY, "test262-test-intl.ts"), "utf8")],
  [
    "testIntlNumberFormat.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-test-intl-number-format.ts"), "utf8"),
  ],
  [
    "wellKnownIntrinsicObjects.js",
    readFileSync(join(CONFORMANCE_DIRECTORY, "test262-well-known-intrinsic-objects.ts"), "utf8"),
  ],
]);

const DONE_HARNESS = readFileSync(join(CONFORMANCE_DIRECTORY, "test262-done.ts"), "utf8");

const HOST_HARNESS = readFileSync(join(CONFORMANCE_DIRECTORY, "test262-host.ts"), "utf8");

const readHarnessFile = (name: string) =>
  readFileSync(join(TEST262_DIRECTORY, "../harness", name), "utf8");

const isHarnessTest = (id: string) => id.startsWith("harness/");

const getHarness = (id: string, metadata: Metadata, source: string) =>
  [
    ...(isHarnessTest(id) ? ["assert.js", "sta.js"].map(readHarnessFile) : [HARNESS]),
    ...(metadata.flags.includes("async") ? [DONE_HARNESS] : []),
    ...(/\$262\b/.test(source) || metadata.includes.includes("detachArrayBuffer.js")
      ? [HOST_HARNESS]
      : []),
    ...(isHarnessTest(id)
      ? metadata.includes.map(readHarnessFile)
      : metadata.includes.flatMap((include) => PORTED_INCLUDES.get(include) ?? [])),
  ].join("\n");

const getMetadata = (source: string): Metadata => {
  const frontmatter = /\/\*---([\s\S]*?)---\*\//.exec(source)?.[1] ?? "";
  const getList = (key: string) => {
    const inline = new RegExp(`^${key}:\\s*\\[([^\\]]*)\\]`, "m").exec(frontmatter);
    if (inline !== null) {
      return inline[1]
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    }
    const block = new RegExp(`^${key}:\\s*\\n((?:\\s+-.*\\n?)*)`, "m").exec(frontmatter);
    return block === null ? [] : [...block[1].matchAll(/-\s*(\S+)/g)].map((match) => match[1]);
  };
  const flags = getList("flags");
  return {
    includes: getList("includes"),
    flags,
    isNegative: /^negative:/m.test(frontmatter),
    isSyntaxError: /^negative:\s*\n\s*phase:\s*(parse|early)\s*\n\s*type:\s*SyntaxError\s*$/m.test(
      frontmatter,
    ),
    thrownType: /^negative:\s*\n\s*phase:\s*(?:runtime|resolution)\s*\n\s*type:\s*(\w+)\s*$/m.exec(
      frontmatter,
    )?.[1],
    isModule: flags.includes("module"),
  };
};

const BUILT_STRING = /\bbuildString\(/;

const AGENT_USE = /\$262\.agent\b/;

const getSkipReason = (id: string, metadata: Metadata) => {
  if (metadata.isNegative && !metadata.isSyntaxError && metadata.thrownType === undefined) {
    return "negative test";
  }
  const includes = metadata.includes.filter(
    (include) =>
      !isHarnessTest(id) && !HARNESS_INCLUDES.has(include) && !PORTED_INCLUDES.has(include),
  );
  return includes.length > 0 ? `includes ${includes.join(", ")}` : undefined;
};

const rejections: unknown[] = [];
process.on("unhandledRejection", (reason) => {
  rejections.push(reason);
});

const HOST_262 = `(newGlobal) => Object.defineProperty(globalThis, "$262", {
  value: Object.defineProperty({}, "createRealm", {
    value: { createRealm() { return newGlobal(); } }.createRealm,
    writable: true,
    enumerable: false,
    configurable: true,
  }),
  writable: true,
  enumerable: false,
  configurable: true,
})`;

const ASYNC_COMPLETE = "Test262:AsyncTestComplete";
const ASYNC_FAILURE = "Test262:AsyncTestFailure";

const getAsyncFailure = (printed: readonly string[]) =>
  printed.includes(ASYNC_COMPLETE) && !printed.includes(ASYNC_FAILURE) ? undefined : ASYNC_FAILURE;

const getNodeScriptsError = async (
  scripts: readonly string[],
  isAsync: boolean,
): Promise<string | undefined> => {
  const timers: (() => void)[] = [];
  const printed: string[] = [];
  try {
    const global = Object.assign(createContext(constants.DONT_CONTEXTIFY), {
      exports: {},
      print: (text: unknown) => {
        printed.push(String(text));
      },
      setTimeout: (callback: () => void) => {
        timers.push(callback);
      },
    });
    runInContext(
      HOST_262,
      global,
    )(() => runInContext("globalThis", createContext(constants.DONT_CONTEXTIFY)));
    for (const script of scripts) runInContext(script, global);
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    do {
      if (rejections.length === 0) for (const timer of timers.splice(0)) timer();
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
    } while (rejections.length === 0 && timers.length > 0);
    return rejections.length > 0
      ? `Unhandled rejection: ${String(rejections[0])}`
      : isAsync
        ? getAsyncFailure(printed)
        : undefined;
  } catch (error) {
    return String(error);
  } finally {
    rejections.length = 0;
  }
};

const transpileModule = (source: string) =>
  ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ESNext,
      verbatimModuleSyntax: true,
    },
  }).outputText;

const getProcessFailure = (run: SpawnSyncReturns<string>, isAsync: boolean) =>
  run.status === 0
    ? isAsync
      ? getAsyncFailure(run.stdout.split("\n"))
      : undefined
    : (run.stderr.split("\n").find((line) => /^\w*Error\b/.test(line)) ?? `exit ${run.status}`);

// Runs a module in Node, from the path of a test that imports fixtures, which Node runs from files.
const getModuleError = (source: string, isAsync: boolean, path?: string) => {
  if (path !== undefined) writeFileSync(path, source);
  return getProcessFailure(
    path === undefined
      ? spawnSync(process.execPath, ["--require", HOST_PATH, "--input-type=module", "-"], {
          input: source,
          encoding: "utf8",
        })
      : spawnSync(
          process.execPath,
          [
            "--require",
            HOST_PATH,
            ...(hasImportCall(source) ? ["--require", TIMERS_PATH] : []),
            path,
          ],
          { encoding: "utf8" },
        ),
    isAsync,
  );
};

const getFirstLine = (text: string) => text.split("\n")[0];

const PROGRAM_PATH = "/test262.ts";

const UNREPRESENTABLE = [
  "Overflow when computing",
  "This was a Java StackOverflowError",
  "TLC can't handle a number this big",
  "TLA+ sequences can't have holes",
  "tla-ts can't",
];

const getFailedRun = (id: string, reason: string): TestRun => ({
  id,
  outcome: UNREPRESENTABLE.some((text) => reason.includes(text)) ? "untranslatable" : "wrong",
  reason: reason.replaceAll("\n", " "),
});

const EARLY_ERRORS = new Set([
  2300, 2335, 2337, 2357, 2364, 2392, 2406, 2451, 2462, 2480, 2481, 2487, 2523, 2524, 2660, 2777,
  2779, 2804, 2809, 2815, 5076, 6188, 6189, 18006, 18011, 18012, 18013, 18016, 18026, 18037, 18041,
  18061,
]);

const isEarlyError = (code: number) =>
  (code >= 1000 && code < 2000) || (code >= 17000 && code < 18000) || EARLY_ERRORS.has(code);

const isModuleSyntaxError = (source: string) =>
  spawnSync(process.execPath, ["--input-type=module", "--check"], { input: source }).status !== 0;

const isNodeSyntaxError = (source: string) => {
  try {
    new Script(source);
    return false;
  } catch (error) {
    return error instanceof SyntaxError;
  }
};

const getSyntaxRun = (id: string, error: unknown): TestRun => {
  if (!(error instanceof TlaTypeScriptError)) return getFailedRun(id, String(error));
  const codes = [...error.message.matchAll(/(?:error|message) TS(\d+):/g)].map((match) =>
    Number(match[1]),
  );
  const reason = getFirstLine(error.message);
  return codes.some(isEarlyError) || reason.includes(" SyntaxError: ")
    ? { id, outcome: "pass", reason: "" }
    : { id, outcome: "untranslatable", reason };
};

const runSyntaxTest = (id: string, source: string, metadata: Metadata): TestRun => {
  const strict =
    !metadata.flags.includes("raw") && (metadata.flags.includes("onlyStrict") || metadata.isModule)
      ? '"use strict";\n'
      : "";
  const program = `${strict}${source}`;
  try {
    getEmitted(program, { isModule: metadata.isModule });
    compileToJsTla(program, "test262.js", RUNTIME, { isModule: metadata.isModule });
  } catch (error) {
    return getSyntaxRun(id, error);
  }
  const isRejected = metadata.isModule ? isModuleSyntaxError(source) : isNodeSyntaxError(program);
  // JS.tla's compile accepts a program that Node rejects.
  return isRejected
    ? { id, outcome: "untranslatable", reason: "tla-ts can't tell this SyntaxError" }
    : { id, outcome: "wrong", reason: "tla-ts accepts a program that the spec rejects" };
};

const getNumbers = (node: ts.Expression | undefined) =>
  node !== undefined &&
  ts.isArrayLiteralExpression(node) &&
  node.elements.every((element) => ts.isNumericLiteral(element))
    ? node.elements.map((element) => Number(element.getText()))
    : undefined;

const getBuiltLiteral = (call: ts.CallExpression) => {
  const [argument] = call.arguments;
  const properties =
    call.arguments.length === 1 && ts.isObjectLiteralExpression(argument)
      ? new Map(
          argument.properties.map((property) => [
            property.name?.getText(),
            ts.isPropertyAssignment(property) ? property.initializer : undefined,
          ]),
        )
      : new Map<string | undefined, ts.Expression | undefined>();
  const lone = getNumbers(properties.get("loneCodePoints"));
  const ranges = properties.get("ranges");
  const spans =
    ranges !== undefined && ts.isArrayLiteralExpression(ranges)
      ? ranges.elements.map(getNumbers)
      : undefined;
  if (
    properties.size !== 2 ||
    lone === undefined ||
    spans === undefined ||
    spans.some((span) => span?.length !== 2)
  ) {
    return undefined;
  }
  const points = [
    ...lone,
    ...spans.flatMap((span) =>
      span === undefined
        ? []
        : Array.from(
            { length: Math.max(span[1] - span[0] + 1, 0) },
            (_value, offset) => span[0] + offset,
          ),
    ),
  ];
  if (!points.every((point) => Number.isInteger(point) && point >= 0 && point <= 0x10ffff)) {
    return undefined;
  }
  const escaped = points.map((point) =>
    point >= 0x20 && point <= 0x7e && point !== 0x22 && point !== 0x5c
      ? String.fromCharCode(point)
      : `\\u{${point.toString(16)}}`,
  );
  return `"${escaped.join("")}"`;
};

const writeBuiltStrings = (source: string) => {
  const sourceFile = ts.createSourceFile(PROGRAM_PATH, source, ts.ScriptTarget.Latest, true);
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "buildString"
    ) {
      calls.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  const literals = calls.map(getBuiltLiteral);
  return literals.every((literal) => literal !== undefined)
    ? calls.reduceRight(
        (text, call, index) =>
          `${text.slice(0, call.getStart(sourceFile))}${literals[index]}${text.slice(call.end)}`,
        source,
      )
    : undefined;
};

const isImportCallee = (node: ts.Node) =>
  node.kind === ts.SyntaxKind.ImportKeyword ||
  (ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.name.text !== "meta");

const hasImportCall = (source: string) => {
  const visit = (node: ts.Node): boolean =>
    (ts.isCallExpression(node) && isImportCallee(node.expression)) ||
    ts.forEachChild(node, visit) === true;
  return visit(ts.createSourceFile(PROGRAM_PATH, source, ts.ScriptTarget.Latest, false));
};

const MODULE_DIRECTORY = mkdtempSync(join(tmpdir(), "test262-"));
writeFileSync(join(MODULE_DIRECTORY, "package.json"), '{ "type": "module" }');
process.on("exit", () => rmSync(MODULE_DIRECTORY, { recursive: true, force: true }));

const TIMERS_PATH = join(MODULE_DIRECTORY, "timers.cjs");
writeFileSync(
  TIMERS_PATH,
  `const timers = [];
globalThis.setTimeout = (callback) => { timers.push(callback); };
process.on("beforeExit", () => { timers.splice(0).forEach((callback) => callback()); });
`,
);

const AGENT_SCRIPT = `const { workerData, parentPort } = require("node:worker_threads");
let receiver;
const sleeper = new Int32Array(new SharedArrayBuffer(4));
globalThis.$262 = {
  agent: {
    receiveBroadcast(callback) { receiver = callback; },
    report(value) { workerData.reports.postMessage(String(value)); },
    leaving() {},
    sleep(milliseconds) { Atomics.wait(sleeper, 0, 0, milliseconds); },
    monotonicNow: () => performance.now(),
  },
};
parentPort.on("message", (message) => {
  Atomics.add(workerData.received, 0, 1);
  Atomics.notify(workerData.received, 0);
  receiver(message.buffer, message.id);
});
require("node:vm").runInThisContext(workerData.source);`;

const AGENT_HOST = `{
  const { MessageChannel, receiveMessageOnPort, Worker } = require("node:worker_threads");
  const agents = [];
  const received = new Int32Array(new SharedArrayBuffer(4));
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  globalThis.$262.agent = {
    start(source) {
      const channel = new MessageChannel();
      const worker = new Worker(${JSON.stringify(AGENT_SCRIPT)}, {
        eval: true,
        workerData: { source, reports: channel.port2, received },
        transferList: [channel.port2],
      });
      worker.unref();
      channel.port1.unref();
      agents.push({ worker, reports: channel.port1 });
    },
    broadcast(buffer, id) {
      Atomics.store(received, 0, 0);
      for (const agent of agents) agent.worker.postMessage({ buffer, id });
      for (let count = 0; count < agents.length; count = Atomics.load(received, 0)) Atomics.wait(received, 0, count);
    },
    getReport() {
      for (const agent of agents) {
        const message = receiveMessageOnPort(agent.reports);
        if (message !== undefined) return message.message;
      }
      return null;
    },
    sleep(milliseconds) { Atomics.wait(sleeper, 0, 0, milliseconds); },
    monotonicNow: () => performance.now(),
  };
}`;

const HOST_PATH = join(MODULE_DIRECTORY, "host.cjs");
writeFileSync(
  HOST_PATH,
  `const vm = require("node:vm");
(${HOST_262})(() => vm.runInContext("globalThis", vm.createContext(vm.constants.DONT_CONTEXTIFY)));
globalThis.print = (text) => { console.log(String(text)); };
${AGENT_HOST}
`,
);

const AGENTS_PATH = join(MODULE_DIRECTORY, "agents.js");

const SCRIPT_RUNNER = `const vm = require("node:vm");
const path = process.argv[1];
vm.runInThisContext(require("node:fs").readFileSync(path, "utf8"), {
  filename: path,
  importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
});`;

const TEST_DIRECTORY = join(MODULE_DIRECTORY, "test");

const getModulePath = (path: string) => join(TEST_DIRECTORY, relative(TEST262_DIRECTORY, path));

const getFixtures = (path: string, candidates: readonly string[]) => {
  const fixtures = new Map<string, string>();
  const link = (imported: string) => {
    if (imported === path || fixtures.has(imported)) return true;
    const importedText = readFileSync(imported, "utf8");
    fixtures.set(imported, importedText);
    return imported.endsWith(".json") || isLinked(imported, importedText);
  };
  const isLinked = (file: string, text: string): boolean => {
    const sourceFile = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const getImported = (specifier: ts.Expression) =>
      ts.isStringLiteralLike(specifier) && /^\.\.?\//.test(specifier.text)
        ? join(dirname(file), specifier.text)
        : undefined;
    const isModuleFile = (imported: string) =>
      /\.(js|json)$/.test(imported) && existsSync(imported);
    // An import() of a JavaScript or JSON file that exists links it, and Node rejects any other.
    const linksCalls = (node: ts.Node): boolean => {
      const specifier =
        ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
          ? node.arguments.at(0)
          : undefined;
      const imported = specifier && getImported(specifier);
      return (
        (imported === undefined || !isModuleFile(imported) || link(imported)) &&
        (ts.forEachChild(node, (child) => (linksCalls(child) ? undefined : false)) ?? true)
      );
    };
    return (
      linksCalls(sourceFile) &&
      sourceFile.statements.every((statement) => {
        if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) return true;
        const specifier = statement.moduleSpecifier;
        if (specifier === undefined) return true;
        const imported = getImported(specifier);
        return (
          imported !== undefined &&
          isModuleFile(imported) &&
          !(
            ts.isImportDeclaration(statement) &&
            statement.importClause?.phaseModifier === ts.SyntaxKind.DeferKeyword
          ) &&
          link(imported)
        );
      })
    );
  };
  return isLinked(path, readFileSync(path, "utf8")) && candidates.every(link)
    ? fixtures
    : undefined;
};

const getCandidates = (path: string, source: string) => {
  const visit = (node: ts.Node): boolean =>
    (ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      !(node.arguments.length > 0 && ts.isStringLiteralLike(node.arguments[0]))) ||
    ts.forEachChild(node, visit) === true;
  return visit(ts.createSourceFile(PROGRAM_PATH, source, ts.ScriptTarget.Latest, false))
    ? readdirSync(dirname(path))
        .filter((name) => name.endsWith("_FIXTURE.js"))
        .map((name) => join(dirname(path), name))
    : [];
};

// Runs a script that imports or starts agents in Node, which reports uncaught errors as it ends.
const getScriptError = (source: string, path: string, isAsync: boolean) => {
  writeFileSync(path, source);
  return getProcessFailure(
    spawnSync(
      process.execPath,
      [
        "--no-warnings",
        "--require",
        HOST_PATH,
        ...(AGENT_USE.test(source) ? [] : ["--require", TIMERS_PATH]),
        "--eval",
        SCRIPT_RUNNER,
        path,
      ],
      { encoding: "utf8" },
    ),
    isAsync,
  );
};

const RUNTIME = prepareRuntime(join(import.meta.dirname, "../ecmascript"));
const LIVE_RUNTIME =
  process.env.TLA_TS_RUNTIME_DIFFERENTIAL === undefined
    ? undefined
    : prepareDifferentialRuntime(join(import.meta.dirname, "../ecmascript"));

const getEmitted = (program: string, options: { isModule: boolean }) => {
  const transpiled = ts.transpileModule(program, {
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: options.isModule ? ts.ModuleKind.ESNext : ts.ModuleKind.Preserve,
      moduleDetection: options.isModule
        ? ts.ModuleDetectionKind.Force
        : ts.ModuleDetectionKind.Legacy,
      verbatimModuleSyntax: options.isModule,
      alwaysStrict: false,
      ignoreDeprecations: "6.0",
    },
    reportDiagnostics: true,
  });
  const errors = (transpiled.diagnostics ?? []).filter(
    (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
  );
  if (errors.length > 0) {
    throw new TlaTypeScriptError(
      errors
        .map(
          (error) =>
            `error TS${error.code}: ${ts.flattenDiagnosticMessageText(error.messageText, "\n")}`,
        )
        .join("\n"),
    );
  }
  return transpiled.outputText;
};

const getUnitsTuple = (text: string) =>
  `<<${Array.from(text, (character) => character.charCodeAt(0)).join(", ")}>>`;

const ASYNC_PASSED = `(\\E i \\in DOMAIN r.s.out : r.s.out[i] = ${getUnitsTuple(ASYNC_COMPLETE)}) /\\ (\\A i \\in DOMAIN r.s.out : r.s.out[i] # ${getUnitsTuple(ASYNC_FAILURE)})`;

const ASYNC_ENDED = `IF ${ASYNC_PASSED} THEN TRUE ELSE Assert(FALSE, "${ASYNC_FAILURE}")`;

interface TestSteps {
  steps: string;
  agentSteps: string;
  passed: string;
}

const SCRIPT_TEST_STEPS: TestSteps = {
  steps: SCRIPT_STEPS,
  agentSteps: getAgentSteps({ kind: "check", ended: "TRUE" }),
  passed: `r.c.type = "normal"`,
};

const ASYNC_TEST_STEPS: TestSteps = {
  steps: getScriptSteps(ASYNC_ENDED),
  agentSteps: getAgentSteps({ kind: "check", ended: ASYNC_ENDED }),
  passed: `r.c.type = "normal" /\\ ${ASYNC_PASSED}`,
};

const compileProgram = (
  program: string,
  path: string,
  isModule: boolean,
  steps: TestSteps,
  candidates: readonly string[],
  runtime = RUNTIME,
) => {
  if (existsSync(path)) writeFileSync(path, program);
  return compileToJsTla(program, path, runtime, {
    isModule,
    model: {
      steps: steps.steps,
      agentSteps: steps.agentSteps,
      entries: [],
      isTest262Host: true,
      candidates,
    },
  });
};

const THREW = "the script threw an exception";

const getThrownRun = (
  id: string,
  thrownType: string,
  isEnded: boolean,
  result: CheckResult,
  prints: readonly string[],
): TestRun => {
  if (isEnded) return { id, outcome: "wrong", reason: `tla-ts throws nothing, not ${thrownType}` };
  const message = result.failure?.message ?? result.status;
  if (!message.includes(THREW)) return getFailedRun(id, message);
  const name = parsePrintedUnits(/^\[\s*name \|->\s*<<([^>]*)>>/.exec(prints.at(-1) ?? "")?.[1]);
  return name === thrownType
    ? { id, outcome: "pass", reason: "" }
    : name === ""
      ? { id, outcome: "skipped", reason: "tla-ts throws a value of no constructor name" }
      : { id, outcome: "wrong", reason: `tla-ts throws ${name}, not ${thrownType}` };
};

const checkProgram = async (
  id: string,
  program: string,
  path: string,
  isModule: boolean,
  steps: TestSteps,
  thrownType?: string,
  candidates: readonly string[] = [],
): Promise<TestRun> => {
  try {
    const start = performance.now();
    const spec = compileProgram(program, path, isModule, steps, candidates);
    const compiled = performance.now();
    const prints: string[] = [];
    const result = await check({
      ...spec,
      onPrint: (text) => {
        prints.push(text);
      },
    });
    const getOutcome = (run: CheckResult, runPrints: string[]) =>
      JSON.stringify([
        run.status,
        run.failure?.message,
        run.generatedStates,
        run.distinctStates,
        runPrints,
      ]);
    if (process.env.TLA_TS_DIFFERENTIAL !== undefined) {
      const lazyPrints: string[] = [];
      setFirstReadPassed(false);
      const lazy = await check({ ...spec, onPrint: (text) => lazyPrints.push(text) }).finally(() =>
        setFirstReadPassed(true),
      );
      if (getOutcome(result, prints) !== getOutcome(lazy, lazyPrints)) {
        return getFailedRun(id, "the check with first reads differs from the one with thunks");
      }
    }
    if (LIVE_RUNTIME !== undefined) {
      const live = compileProgram(program, path, isModule, steps, candidates, LIVE_RUNTIME);
      const getTexts = (checked: typeof spec) =>
        JSON.stringify([
          checked.source,
          checked.config,
          checked.loadModule("ProgramCode"),
          checked.preparedModules.map((prepared) => [prepared.name, prepared.text]),
        ]);
      const livePrints: string[] = [];
      const liveResult = await check({ ...live, onPrint: (text) => livePrints.push(text) });
      if (
        getTexts(spec) !== getTexts(live) ||
        getOutcome(result, prints) !== getOutcome(liveResult, livePrints)
      ) {
        return getFailedRun(
          id,
          "the check with the build's runtime differs from the one with the runtime prepared at run time",
        );
      }
    }
    if (process.env.TLA_TS_STATS !== undefined) {
      const size = spec.source.length + (spec.loadModule("ProgramCode")?.length ?? 0);
      console.log(
        `STATS ${id} compile=${Math.round(compiled - start)} check=${Math.round(performance.now() - compiled)} size=${size}`,
      );
    }
    const isEnded = result.status === "success" || result.status === "deadlock";
    const run: TestRun =
      thrownType !== undefined
        ? getThrownRun(id, thrownType, isEnded, result, prints)
        : isEnded
          ? { id, outcome: "pass", reason: "" }
          : getFailedRun(id, result.failure?.message ?? result.status);
    if (
      !spec.config.startsWith(AGENT_CONFIG) ||
      isEnded ||
      (run.outcome !== "pass" && run.outcome !== "wrong")
    ) {
      return run;
    }
    const passed =
      thrownType === undefined
        ? steps.passed
        : `r.c.type = "throw" /\\ ApplyTo(DescribeResult, r).name = ${getUnitsTuple(thrownType)}`;
    const searched = await check(
      compileProgram(
        program,
        path,
        isModule,
        {
          ...steps,
          agentSteps: getAgentSteps({
            kind: "search",
            sought: run.outcome === "pass" ? `~(${passed})` : passed,
          }),
        },
        candidates,
      ),
    );
    if (searched.status === "success") return run;
    if (searched.status !== "invariant-violation") {
      return getFailedRun(id, searched.failure?.message ?? searched.status);
    }
    return {
      id,
      outcome: "untranslatable",
      reason: getSchedulingReason(result.status, result.failure?.message, prints),
    };
  } catch (error) {
    if (!(error instanceof TlaTypeScriptError)) return getFailedRun(id, String(error));
    return { id, outcome: "untranslatable", reason: getFirstLine(error.message) };
  }
};

const LARGE_SOURCE = 1_000_000;
const OUTCOMES: Outcome[] = ["pass", "wrong", "untranslatable", "skipped", "out-of-memory"];
const IS_OWN_PROCESS = process.env.TLA_TS_OWN_PROCESS !== undefined;

const runInOwnProcess = (id: string): TestRun => {
  const run = spawnSync(process.execPath, [...process.execArgv, process.argv[1], "--verbose", id], {
    encoding: "utf8",
    env: { ...process.env, TLA_TS_OWN_PROCESS: "1" },
    maxBuffer: 1 << 26,
  });
  const words = run.stdout
    .split("\n")
    .map((text) => text.split(" "))
    .find((line) => line[1] === id);
  const outcome = OUTCOMES.find((candidate) => candidate.toUpperCase() === words?.[0]);
  if (words !== undefined && outcome !== undefined) {
    return { id, outcome, reason: words.slice(2).join(" ") };
  }
  return run.stderr.includes("heap out of memory")
    ? { id, outcome: "out-of-memory", reason: "" }
    : {
        id,
        outcome: "wrong",
        reason: `the test's process failed: ${getFirstLine(run.stderr || `exit ${run.status}`)}`,
      };
};

const runTest = async (path: string): Promise<TestRun> => {
  const id = relative(TEST262_DIRECTORY, path);
  const read = readFileSync(path, "utf8");
  const metadata = getMetadata(read);
  const skipReason = getSkipReason(id, metadata);
  if (skipReason !== undefined) return { id, outcome: "skipped", reason: skipReason };
  if (metadata.isSyntaxError) return runSyntaxTest(id, read, metadata);
  const source = BUILT_STRING.test(read) ? writeBuiltStrings(read) : read;
  if (source === undefined) {
    return { id, outcome: "skipped", reason: "a buildString call of other than literal arrays" };
  }
  if (source.length > LARGE_SOURCE && !IS_OWN_PROCESS) return runInOwnProcess(id);
  const isImporting = hasImportCall(source);
  const isLinked =
    isImporting || (metadata.isModule && LINKED_MODULE.test(source.slice(source.indexOf("---*/"))));
  const candidates = isImporting ? getCandidates(path, source) : [];
  const fixtures = isLinked ? getFixtures(path, candidates) : new Map<string, string>();
  if (fixtures === undefined) {
    return { id, outcome: "skipped", reason: "a test that imports other than from a fixture" };
  }
  if (isLinked) rmSync(TEST_DIRECTORY, { recursive: true, force: true });
  for (const [fixture, text] of fixtures) {
    const modulePath = getModulePath(fixture);
    mkdirSync(dirname(modulePath), { recursive: true });
    writeFileSync(modulePath, fixture.endsWith(".json") ? text : transpileModule(text));
  }
  const programPath = isLinked ? getModulePath(path) : PROGRAM_PATH;
  if (isLinked) mkdirSync(dirname(programPath), { recursive: true });
  const isRaw = metadata.flags.includes("raw");
  const isAsync = metadata.flags.includes("async");
  const body = isRaw
    ? source
    : `${getEmitted(getHarness(id, metadata, source), { isModule: false })}\n${source}`;
  const isSloppy = isRaw || metadata.flags.includes("noStrict");
  const program = isSloppy ? body : `"use strict"; ${body}`;
  const nodeError = metadata.isModule
    ? getModuleError(program, isAsync, isLinked ? programPath : undefined)
    : isImporting
      ? getScriptError(program, programPath, isAsync)
      : AGENT_USE.test(source)
        ? getScriptError(program, AGENTS_PATH, isAsync)
        : await getNodeScriptsError([program], isAsync);
  // Deviation from Node: a negative test passes where tla-ts throws what it expects, whatever Node does.
  if (nodeError !== undefined && metadata.thrownType === undefined) {
    return { id, outcome: "skipped", reason: `Node fails: ${getFirstLine(nodeError)}` };
  }
  return checkProgram(
    id,
    program,
    isLinked ? programPath : "test262.js",
    metadata.isModule,
    isAsync ? ASYNC_TEST_STEPS : SCRIPT_TEST_STEPS,
    metadata.thrownType,
    candidates.map(getModulePath),
  );
};

const getReasonKind = (reason: string) =>
  reason
    .replace(/^type error: \S+\(\d+,\d+\): /, "type ")
    .replace(/^\S+:\d+:\d+ /, "")
    .split(": ")[0];

const isVerbose = process.argv.includes("--verbose");
const prefixes = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const paths = listTest262Files(prefixes)
  .filter((path) => {
    const id = relative(TEST262_DIRECTORY, path);
    return prefixes.length === 0 || prefixes.some((prefix) => id.startsWith(prefix));
  })
  .sort();

const runs: TestRun[] = [];
for (const path of paths) {
  const run = await runTest(path);
  runs.push(run);
  if (isVerbose || run.outcome === "wrong" || run.outcome === "out-of-memory") {
    console.log(`${run.outcome.toUpperCase()} ${run.id}${run.reason ? ` ${run.reason}` : ""}`);
  }
}

const countBy = (items: string[]) =>
  [...Map.groupBy(items, (item) => item)].map((entry) => ({
    key: entry[0],
    count: entry[1].length,
  }));

const outcomes = countBy(runs.map((run) => run.outcome));
console.log(
  `${runs.length} tests: ${outcomes.map((entry) => `${entry.count} ${entry.key}`).join(", ")}`,
);
for (const outcome of ["untranslatable", "skipped"]) {
  console.log(`Most common reasons a test is ${outcome}:`);
  for (const entry of countBy(
    runs.filter((run) => run.outcome === outcome).map((run) => getReasonKind(run.reason)),
  )
    .sort((left, right) => right.count - left.count)
    .slice(0, 10))
    console.log(`  ${entry.count} ${entry.key}`);
}
process.exit(
  runs.some((run) => run.outcome === "wrong" || run.outcome === "out-of-memory") ? 1 : 0,
);
