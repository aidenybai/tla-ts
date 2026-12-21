import { fork } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { TlaTypeScriptError } from "../src/errors";
import { check } from "../src/parallel";
import { compileToJsTla, type PageScript } from "../src/typescript/spec/compile";
import { foldNames } from "../src/typescript/spec/library";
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

interface Subtest {
  name: string;
  status: number;
  message: string | null;
}

interface HarnessReport {
  status: number;
  message: string | null;
  tests: Subtest[];
}

type WptRun =
  | { kind: "reported"; id: string; report: HarnessReport }
  | { kind: "stopped"; id: string; reason: string };

const ORIGIN = "http://web-platform.test:8000";
const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../ecmascript");
const STATUS_NAMES = ["PASS", "FAIL", "TIMEOUT", "NOTRUN", "PRECONDITION_FAILED"];

const GLOBAL_SCRIPT = `
self.GLOBAL = {
  isWindow: function() { return true; },
  isWorker: function() { return false; },
  isShadowRealm: function() { return false; },
};
`;
const REPORT_SCRIPT = `
setup({ output: 0, timeout_multiplier: 1, explicit_timeout: false, debug: false, message_events: ["completion"] });
add_completion_callback(function(tests, status) {
  window.__wptrunner_report = JSON.stringify({
    status: status.status,
    message: status.message,
    tests: tests.map(function(test) {
      return { name: test.name, status: test.status, message: test.message };
    }),
  });
});
`;
const REPORT_STEPS = foldNames(
  getScriptSteps(
    `PrintT([report |-> ApplyTo(LAMBDA t : Val(Get(t.s, Intrinsic(t.s, "GlobalObject"), SV("__wptrunner_report"))), r)])`,
  ).replaceAll("InitialState", "WebInitialState"),
);

const EXPECTED_PATH = join(CONFORMANCE_DIRECTORY, "wpt.json");

const root = getOption("--wpt") ?? join(CORPORA_DIRECTORY, "wpt");
if (!existsSync(join(root, "resources/testharness.js"))) {
  throw new ScriptUsageError(
    `${root} has no web platform tests; run pnpm conformance:fetch, or name a checkout with --wpt`,
  );
}

const REWRITES = new Map([["resources/WebIDLParser.js", "resources/webidl2/lib/webidl2.js"]]);

const readScript = (path: string): PageScript => ({
  url: `${ORIGIN}/${path}`,
  source: readFileSync(join(root, REWRITES.get(path) ?? path), "utf8"),
});

const getMetadata = (text: string, key: string) =>
  [...text.matchAll(/^\/\/ META: *(\w+)=(.*)$/gm)]
    .filter((match) => match[1] === key)
    .map((match) => match[2].trim());

const MIME_TYPES = new Map([
  [".json", "application/json"],
  [".txt", "text/plain"],
]);

const readResources = (id: string, source: string) => {
  const directory = join(root, dirname(id), "resources");
  return (existsSync(directory) ? readdirSync(directory) : []).flatMap((name) => {
    const type = MIME_TYPES.get(extname(name));
    return type === undefined || !source.includes(name)
      ? []
      : [{ ...readScript(`${dirname(id)}/resources/${name}`), type }];
  });
};

const TREE_TESTS = "html/syntax/parsing/resources";

// The page's own parser runs scripts, which these files and tests need.
const isTreeTest = (id: string) =>
  id.startsWith(`${TREE_TESTS}/`) && id.endsWith(".dat") && !basename(id).startsWith("scripted_");

const getTreeScript = (id: string) => {
  const { source } = readScript(`${TREE_TESTS}/test.js`);
  const getSource = (start: string, end: string) =>
    source.slice(source.indexOf(start), source.indexOf(end));
  return `
${getSource("const NAMESPACES", "// Per-flavor runners.")}
${getSource("function parseDat", "function printDiff").replace("scriptOff:", 'scriptOn: "script-on" in c, scriptOff:')}
const getActual = (testCase) => {
  if (testCase.fragment === undefined) {
    return serializeTree(new DOMParser().parseFromString(testCase.data, "text/html"));
  }
  const owner = testCase.scriptOff ? document.implementation.createHTMLDocument("") : document;
  const [prefix, local] = testCase.fragment.split(" ");
  const container = local === undefined
    ? owner.createElement(prefix)
    : owner.createElementNS(NAMESPACES[prefix], prefix + ":" + local);
  container.innerHTML = testCase.data;
  return serializeTree(prefix === "template" ? container.content : container)
    .replace(/^.*/, "#document");
};
for (const testCase of parseDat(${JSON.stringify(readScript(id).source)})) {
  if (testCase.fragment === undefined && testCase.scriptOn) continue;
  test(() => {
    assert_equals(getActual(testCase), "#document\\n" + testCase.document);
  }, JSON.stringify(testCase.data) + (testCase.fragment === undefined ? "" : " in " + testCase.fragment));
}
`;
};

const getPage = (id: string) => {
  const script = readScript(id);
  const test = isTreeTest(id) ? { ...script, source: getTreeScript(id) } : script;
  const url = `${ORIGIN}/${id.replace(/\.js$/, ".html")}`;
  return {
    url,
    resources: readResources(id, test.source),
    scripts: [
      { url, source: GLOBAL_SCRIPT },
      readScript("resources/testharness.js"),
      { url: `${ORIGIN}/resources/testharnessreport.js`, source: REPORT_SCRIPT },
      ...getMetadata(test.source, "script").map((script) =>
        readScript(
          script.startsWith("/")
            ? script.slice(1)
            : relative(root, join(root, dirname(id), script)),
        ),
      ),
      test,
    ],
  };
};

const getPrintedText = (printed: string) =>
  (printed.match(/\d+/g) ?? []).map((unit) => String.fromCharCode(Number(unit))).join("");

const createRunner = () => {
  const runtime = prepareRuntime(ECMASCRIPT_DIRECTORY);
  const web = prepareWeb(readFileSync(join(ECMASCRIPT_DIRECTORY, "WEB.tla"), "utf8"), runtime);
  return async (id: string): Promise<WptRun> => {
    try {
      const spec = compileToJsTla("", "page.js", runtime, {
        isModule: false,
        model: {
          steps: REPORT_STEPS,
          entries: [],
          extensions: ["ESWeb"],
          reads: web.text,
          web: { ...web.library, page: getPage(id) },
        },
      });
      const prints: string[] = [];
      const result = await check({
        ...spec,
        preparedModules: [...spec.preparedModules, web.module],
        onPrint: (text) => {
          prints.push(text);
        },
      });
      const printed = prints.find((text) => /^\[\s*report \|->/.test(text));
      return printed === undefined || !printed.includes('type |-> "string"')
        ? {
            kind: "stopped",
            id,
            reason: `${result.failure?.message ?? "no report"} ${prints.at(-1) ?? ""}`,
          }
        : { kind: "reported", id, report: JSON.parse(getPrintedText(printed)) };
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
      return { kind: "stopped", id, reason: error.message };
    }
  };
};

/** A file's subtests that pass and those that don't, or why tla-ts stopped at the file. */
type WptRecord =
  | { kind: "ran"; id: string; passed: number; failed: string[] }
  | { kind: "stopped"; id: string; reason: string };

const getRecord = (run: WptRun): WptRecord =>
  run.kind === "stopped"
    ? { kind: "stopped", id: run.id, reason: getStopReason(run.reason) }
    : {
        kind: "ran",
        id: run.id,
        passed: run.report.tests.filter((test) => test.status === 0).length,
        failed: [
          ...run.report.tests
            .filter((test) => test.status !== 0)
            .map((test) => `${STATUS_NAMES[test.status]} ${test.name}`),
          ...(run.report.status === 0 ? [] : [`ERROR ${run.report.message ?? ""}`]),
        ],
      };

const getStopReason = (reason: string) =>
  /tla-ts can't [^"]*/.exec(reason.replaceAll(/\s+/g, " "))?.[0].trim() ??
  reason.replaceAll(/\s+/g, " ").slice(0, 200).trim();

const isInWindow = (id: string) =>
  !id.endsWith(".any.js") ||
  (getMetadata(readFileSync(join(root, id), "utf8"), "global")[0] ?? "window")
    .split(",")
    .includes("window");

const report = (run: WptRun, record: WptRecord) => {
  if (record.kind === "stopped") {
    console.log(`STOP ${record.id} ${record.reason}`);
    return;
  }
  const total = record.passed + record.failed.length;
  console.log(
    `${record.failed.length === 0 ? "PASS" : "FAIL"} ${record.id} ${record.passed}/${total}`,
  );
  if (run.kind === "stopped") return;
  for (const test of run.report.tests) {
    if (test.status !== 0) {
      console.log(`  ${STATUS_NAMES[test.status]} ${test.name}: ${test.message ?? ""}`);
    }
  }
};

const isWorse = (expected: WptRecord, actual: WptRecord) =>
  expected.kind === "ran" &&
  (actual.kind === "stopped" ||
    actual.passed < expected.passed ||
    actual.failed.some((name) => !expected.failed.includes(name)));

const runFiles = async (ids: readonly string[], jobs: number) => {
  const queue = [...ids];
  const records: WptRecord[] = [];
  await Promise.all(
    Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      const worker = fork(process.argv[1], [...process.argv.slice(2), "--worker"]);
      const sendNext = () => {
        const id = queue.shift();
        if (id === undefined) worker.disconnect();
        else worker.send(id);
      };
      worker.on("message", (run: WptRun) => {
        const record = getRecord(run);
        records.push(record);
        report(run, record);
        sendNext();
      });
      sendNext();
      await new Promise((resolve) => worker.on("exit", resolve));
    }),
  );
  return sortById(records);
};

if (process.argv.includes("--worker")) {
  const runTest = createRunner();
  process.on("message", (id: string) => {
    void runTest(id).then((run) => process.send?.(run));
  });
} else {
  const values = new Set([getOption("--wpt"), getOption("--jobs")]);
  const prefixes = process.argv
    .slice(2)
    .filter((argument) => !argument.startsWith("--") && !values.has(argument));
  const ids = listFiles(root)
    .map((path) => relative(root, path))
    .filter(
      (id) =>
        (/\.(?:any|window)\.js$/.test(id) || isTreeTest(id)) &&
        !/[./]tentative[./]/.test(id) &&
        (prefixes.length === 0 || prefixes.some((prefix) => id.startsWith(prefix))) &&
        isInWindow(id),
    );
  const records = await runFiles(ids, Number(getOption("--jobs") ?? 4));
  const known: WptRecord[] = existsSync(EXPECTED_PATH)
    ? JSON.parse(readFileSync(EXPECTED_PATH, "utf8"))
    : [];
  const expected = new Map(known.map((record) => [record.id, record]));
  const passed = records.reduce(
    (sum, record) => sum + (record.kind === "ran" ? record.passed : 0),
    0,
  );
  const failed = records.reduce(
    (sum, record) => sum + (record.kind === "ran" ? record.failed.length : 0),
    0,
  );
  const stopped = records.filter((record) => record.kind === "stopped").length;
  console.log(
    `${passed} subtests pass and ${failed} fail in ${records.length - stopped} files; ${stopped} files stop`,
  );
  const missing = ids.length - records.length;
  if (missing > 0) console.error(`${missing} files have no result: a worker died`);
  if (process.argv.includes("--record")) {
    for (const record of records) expected.set(record.id, record);
    writeLines(EXPECTED_PATH, sortById([...expected.values()]));
  }
  const worse = records.filter((record) => {
    const before = expected.get(record.id);
    return before !== undefined && isWorse(before, record);
  });
  for (const record of worse) console.error(`WORSE ${record.id}`);
  process.exitCode = missing > 0 || worse.length > 0 ? 1 : 0;
}
