import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { TlaTypeScriptError } from "../src/errors";
import { check } from "../src/parallel";
import { compileToJsTla, type PageScript } from "../src/typescript/spec/compile";
import { foldNames } from "../src/typescript/spec/library";
import { getScriptSteps, prepareRuntime } from "../src/typescript/spec/prepare";
import { listFiles } from "./corpora";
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

const [root, ...prefixes] = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
if (root === undefined || !existsSync(join(root, "resources/testharness.js"))) {
  throw new ScriptUsageError("Usage: wpt <wpt> [prefix ...] [--shard=<index>/<count>]");
}

const source = readFileSync(join(ECMASCRIPT_DIRECTORY, "WEB.tla"), "utf8")
  .replace("MODULE WEB ", "MODULE ESWeb ")
  .replace("EXTENDS JS\n", "EXTENDS ESRuntime\n");
const library = foldNames(source);
const families = [...library.matchAll(/^(Web\w+)Builtin\(s, f, m,/gm)].map((match) => match[1]);
const internalKeys = [
  ...new Set([...source.matchAll(/\bSV\("([^"]+)"\)/g)].map((match) => match[1])),
];
const runtime = prepareRuntime(ECMASCRIPT_DIRECTORY);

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

const getPage = (id: string) => {
  const test = readScript(id);
  const url = `${ORIGIN}/${id.replace(/\.js$/, ".html")}`;
  const isInWindow =
    !id.endsWith(".any.js") ||
    (getMetadata(test.source, "global")[0] ?? "window").split(",").includes("window");
  return {
    isInWindow,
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
  String.fromCharCode(...(printed.match(/\d+/g) ?? []).map(Number));

const runTest = async (id: string, page: ReturnType<typeof getPage>): Promise<WptRun> => {
  try {
    const spec = compileToJsTla("", "page.js", runtime, {
      isModule: false,
      model: {
        steps: REPORT_STEPS,
        entries: [],
        extensions: ["ESWeb"],
        reads: library,
        web: { families, internalKeys, page },
      },
    });
    const prints: string[] = [];
    const result = await check({
      ...spec,
      loadModule: (name) => (name === "ESWeb" ? library : spec.loadModule(name)),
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

const [shard, shardCount] = (
  process.argv.find((argument) => argument.startsWith("--shard="))?.slice(8) ?? "1/1"
)
  .split("/")
  .map(Number);
const ids = listFiles(root)
  .map((path) => relative(root, path))
  .filter(
    (id) =>
      /\.(?:any|window)\.js$/.test(id) &&
      (prefixes.length === 0 || prefixes.some((prefix) => id.startsWith(prefix))),
  )
  .filter((_id, index) => index % shardCount === shard - 1);

const counts = new Map<string, number>();
for (const id of ids) {
  const page = getPage(id);
  if (!page.isInWindow) continue;
  const run = await runTest(id, page);
  if (run.kind === "stopped") {
    counts.set("STOP", (counts.get("STOP") ?? 0) + 1);
    console.log(`STOP ${id} ${run.reason.replaceAll(/\s+/g, " ")}`);
    continue;
  }
  const passed = run.report.tests.filter((test) => test.status === 0).length;
  console.log(
    `${run.report.status === 0 && passed === run.report.tests.length ? "PASS" : "FAIL"} ${id} ${passed}/${run.report.tests.length} ${run.report.message ?? ""}`,
  );
  for (const test of run.report.tests) {
    const status = STATUS_NAMES[test.status];
    counts.set(status, (counts.get(status) ?? 0) + 1);
    if (test.status !== 0) console.log(`  ${status} ${test.name}: ${test.message ?? ""}`);
  }
}
console.log([...counts].map((entry) => `${entry[1]} ${entry[0]}`).join(", "));
