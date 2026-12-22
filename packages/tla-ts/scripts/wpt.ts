import { execFileSync, fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { isUtf8 } from "node:buffer";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative } from "node:path";
import { TlaTypeScriptError } from "../src/errors";
import { check } from "../src/parallel";
import { compileToJsTla, type JsTlaSpec } from "../src/typescript/spec/compile";
import { foldNames } from "../src/typescript/spec/library";
import type { Page, PageResource } from "../src/typescript/spec/page";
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

interface WptReport {
  kind: "reported";
  id: string;
  report: HarnessReport;
}

type WptRun = WptReport | { kind: "stopped"; id: string; reason: string };

const getOrigin = (id: string) =>
  /\.https\./.test(id) ? "https://web-platform.test:8443" : "http://web-platform.test:8000";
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
const closePage = window.close.bind(window);
add_completion_callback(function(tests, status) {
  window.__wptrunner_report = JSON.stringify({
    status: status.status,
    message: status.message,
    tests: tests.map(function(test) {
      return { name: test.name, status: test.status, message: test.message };
    }),
  });
  closePage();
});
`;
const REPORT_STEPS = foldNames(
  getScriptSteps(
    `PrintT([report |-> ApplyTo(LAMBDA t : Val(Get(t.s, Intrinsic(t.s, "GlobalObject"), SV("__wptrunner_report"))), r)])`,
  )
    .replaceAll("InitialState", "WebInitialState")
    .replace(
      'IF r.c.type = "throw" THEN',
      'IF r.c.type = "throw" /\\ Val(Get(r.s, Intrinsic(r.s, "GlobalObject"), SV("__wptrunner_report"))) = Undefined THEN',
    ),
);

const EXPECTED_PATH = join(CONFORMANCE_DIRECTORY, "wpt.json");

const root = getOption("--wpt") ?? join(CORPORA_DIRECTORY, "wpt");
if (!existsSync(join(root, "resources/testharness.js"))) {
  throw new ScriptUsageError(
    `${root} has no web platform tests; run pnpm conformance:fetch, or name a checkout with --wpt`,
  );
}

const REWRITES = new Map([["resources/WebIDLParser.js", "resources/webidl2/lib/webidl2.js"]]);

const HOST = "web-platform.test";
const PORTS = new Map([
  ["http", ["8000", "8001"]],
  ["https", ["8443", "8444"]],
  ["ws", ["8666"]],
  ["wss", ["8667"]],
]);

// The substitutions that the tests' server makes in a file whose name has .sub.
const getSubstitution = (expression: string, url: URL | undefined, path: string) => {
  const variable = /^(?:\$(\w+)|(?:\$(\w+):)?uuid\(\))$/.exec(expression);
  if (variable !== null) {
    const digest = createHash("sha256").update(`${path} ${variable[1] ?? variable[2] ?? ""}`).digest("hex");
    return digest.replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5");
  }
  const [name, ...keys] = expression.split(/[[\]]+/).filter((part) => part !== "");
  if (name === "location" && url !== undefined) {
    return new Map([
      ["scheme", url.protocol.slice(0, -1)],
      ["host", url.host],
      ["hostname", url.hostname],
      ["port", url.port],
      ["server", url.origin],
      ["path", url.pathname],
      ["pathname", url.pathname],
    ]).get(keys[0]);
  }
  if (name === "host") return HOST;
  if (name === "ports") return PORTS.get(keys[0])?.[Number(keys[1])];
  if (name === "domains") return `${keys[0] ?? ""}.${HOST}`.replace(/^\./, "");
  if (name !== "hosts") return undefined;
  const domain = keys[0] === "alt" ? `not-${HOST}` : HOST;
  return `${keys[1] ?? ""}.${domain}`.replace(/^\./, "");
};

const readBytes = (path: string) => readFileSync(join(root, REWRITES.get(path) ?? path));

const readSource = (path: string, charset = "utf-8", url?: URL) => {
  const source = new TextDecoder(charset).decode(readBytes(path));
  return /\.sub\./.test(path)
    ? source.replaceAll(
        /\{\{([^}]+)\}\}/g,
        (text, expression: string) => getSubstitution(expression, url, path) ?? text,
      )
    : source;
};

const getMetadata = (text: string, key: string) =>
  [...text.matchAll(/^\/\/ META: *(\w+)=(.*)$/gm)]
    .filter((match) => match[1] === key)
    .map((match) => match[2].trim());

const MIME_TYPES = new Map([
  [".css", "text/css"],
  [".htm", "text/html"],
  [".html", "text/html"],
  [".idl", "text/plain"],
  [".js", "text/javascript"],
  [".json", "application/json"],
  [".mjs", "text/javascript"],
  [".svg", "image/svg+xml"],
  [".txt", "text/plain"],
  [".xhtml", "application/xhtml+xml"],
  [".xml", "text/xml"],
]);

const BINARY_TYPES = new Map([
  [".avif", "image/avif"],
  [".bin", "application/octet-stream"],
  [".bmp", "image/bmp"],
  [".gif", "image/gif"],
  [".ico", "image/x-icon"],
  [".jpg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);

const REPLACED_SCRIPTS = new Map([["resources/testharnessreport.js", REPORT_SCRIPT]]);

// A checkout can lack files that the suite has, unlike files that the suite asks for since they don't exist.
const suitePaths = existsSync(join(root, ".git"))
  ? new Set(
      execFileSync("git", ["-C", root, "ls-tree", "-r", "--name-only", "HEAD"], {
        encoding: "utf8",
        maxBuffer: 2 ** 26,
      }).split("\n"),
    )
  : undefined;

const isEncodingLabel = (label: string) => {
  try {
    return new TextDecoder(label).encoding !== "";
  } catch {
    return false;
  }
};

// The encoding that a document's bytes are in, by HTML's sniffing algorithm.
const getCharset = (path: string, headers: readonly (readonly [string, string])[]) => {
  const bytes = readBytes(path);
  const start = bytes.toString("latin1", 0, 1024);
  const type = headers.find((header) => header[0].toLowerCase() === "content-type")?.[1];
  const mark = [
    ["\xEF\xBB\xBF", "utf-8"],
    ["\xFE\xFF", "utf-16be"],
    ["\xFF\xFE", "utf-16le"],
  ].find((pair) => start.startsWith(pair[0]))?.[1];
  const isMarkup = /\.html?$/.test(path);
  const declared = isMarkup
    ? /<meta\b[^>]*\bcharset\s*=\s*["']?\s*([^\s"'/>;]+)/i.exec(start.replaceAll(/<!--[^]*?-->/g, ""))?.[1]
    : /^<\?xml\b[^>]*\bencoding\s*=\s*["']([^"']+)/.exec(start)?.[1];
  const label = mark ?? /charset="?([^\s";]+)/i.exec(type ?? "")?.[1] ?? declared;
  const isKnown = label !== undefined && isEncodingLabel(label);
  const name = isKnown ? label.toLowerCase() : isMarkup ? "windows-1252" : "utf-8";
  return /^utf-?16/.test(name) && mark === undefined ? "utf-8" : name;
};

// A file that holds a response's status line, headers and body.
const readWholeResponse = (path: string, origin: string): PageResource => {
  const text = readBytes(path).toString("latin1");
  const [head, ...rest] = text.split(/\r?\n\r?\n/);
  const [line, ...lines] = head.replace(/\r?\n$/, "").split(/\r?\n/);
  const [, status, statusText] = /^\S+ +(\d+) *(.*)$/.exec(line) ?? [];
  return {
    url: `${origin}/${path}`,
    type: "",
    source: Buffer.from(rest.join("\n\n"), "latin1"),
    status: Number(status),
    statusText,
    headers: lines
      .map((header) => /^([^:]*):(.*)$/.exec(header))
      .filter((match) => match !== null)
      .map((match): [string, string] => [match[1], match[2].replaceAll(/^[ \t]+|[ \t]+$/g, "")]),
  };
};

const readHeaders = (path: string) => {
  const file = [`${path}.headers`, `${path}.sub.headers`].find((name) => existsSync(join(root, name)));
  return file === undefined
    ? undefined
    : [...readSource(file, "utf-8", new URL(`http://${HOST}:8000/${path}`)).matchAll(/^([^:\n]+): *(.*)$/gm)].map(
        (match): [string, string] => [match[1], match[2].trim()],
      );
};

const readResource = (path: string, origin: string): PageResource[] => {
  const extension = extname(path);
  const binary = BINARY_TYPES.get(extension);
  const type = binary ?? MIME_TYPES.get(extension);
  const replaced = REPLACED_SCRIPTS.get(path);
  if (extension === ".asis" && existsSync(join(root, path))) return [readWholeResponse(path, origin)];
  if (type === undefined) return [];
  const url = `${origin}/${path}`;
  if (replaced === undefined && !existsSync(join(root, REWRITES.get(path) ?? path))) {
    return suitePaths === undefined || suitePaths.has(path)
      ? []
      : [{ url, type: "text/html", source: "", status: 404 }];
  }
  const headers = readHeaders(path);
  if (binary !== undefined) return [{ url, type, source: readBytes(path), headers }];
  if (replaced !== undefined) return [{ url, type, source: replaced }];
  const isMarkup = /\.(?:html?|svg|xhtml|xml)$/.test(path);
  if (!isMarkup && !isUtf8(readBytes(path))) return [{ url, type, source: readBytes(path), headers }];
  const charset = isMarkup ? getCharset(path, headers ?? []) : "utf-8";
  // The model's server answers for markup, whose location depends on the origin that asks.
  const source = readSource(path, charset, isMarkup ? undefined : new URL(url));
  return [{ url, type, source, charset, headers }];
};

const SUBDOMAINS = ["", "www.", "www1.", "www2."];

const getOtherOrigins = (origin: string) =>
  [...PORTS]
    .filter(([scheme]) => scheme.startsWith("http"))
    .flatMap(([scheme, ports]) =>
      SUBDOMAINS.flatMap((name) =>
        [HOST, `not-${HOST}`].flatMap((host) =>
          ports.map((port) => `${scheme}://${name}${host}:${port}`),
        ),
      ),
    )
    .filter((other) => other !== origin);

const isPageUrl = (url: string, page: string) =>
  URL.canParse(url) && new URL(url).origin === new URL(page).origin;

const canNamePaths = (resource: PageResource) =>
  /^text\/(?:css|html|javascript)$|xml$/.test(resource.type);

// A bare name can follow the name of the resources folder, which its script keeps in a variable.
const getAddresses = (name: string, url: string) => {
  const names = /^[\w-]+\.\w+$/.test(name) ? [name, `resources/${name}`, `../resources/${name}`] : [name];
  const addresses = names.map((address) => URL.parse(address, url)?.href ?? "");
  const found = addresses.filter(
    (address) => isPageUrl(address, url) && existsSync(join(root, new URL(address).pathname)),
  );
  return found.length === 0 ? addresses.slice(0, 1) : found;
};

// The files that some text of a page names, by a link in markup or as a script's string.
const getNamedPaths = (text: string, url: string) =>
  [
    ...text.matchAll(/\b(?:src|href)\s*=\s*["']?([^"'\s>]+)/g),
    ...text.matchAll(/["'`]([^"'`\s<>]+\.(?:asis|avif|bin|bmp|css|gif|html?|ico|idl|jpg|json|mjs|png|svg|txt|webp|xhtml|xml))\b[^"'`\s<>]*["'`]/g),
    ...text.matchAll(/url\(\s*["'`]?([^"'`\s<>)]+\.css)/g),
  ]
    .flatMap((match) => getAddresses(match[1], url))
    .filter((href) => isPageUrl(href, url))
    .map((href) => new URL(href).pathname.slice(1));

const getResources = (id: string, markup: string): PageResource[] => {
  const origin = getOrigin(id);
  const base = `${origin}/${id}`;
  const resources = new Map<string, PageResource>();
  const waiting = getNamedPaths(markup, base);
  // idlharness.js makes these addresses from the names of the standards in the test.
  if (waiting.includes("resources/idlharness.js")) {
    waiting.push(
      ...[...readSource(id).matchAll(/["']([\w.-]+)["']/g)].map(
        (match) => `interfaces/${match[1]}.idl`,
      ),
    );
  }
  while (waiting.length > 0) {
    const path = waiting.pop() ?? "";
    if (resources.has(path)) continue;
    for (const resource of readResource(path, origin)) {
      resources.set(path, resource);
      // A script's strings are relative to the page that runs it.
      if (typeof resource.source === "string" && canNamePaths(resource) && !path.startsWith("resources/")) {
        waiting.push(
          ...getNamedPaths(
            resource.source,
            resource.type === "text/javascript" ? base : resource.url,
          ),
        );
      }
    }
  }
  return [...resources.values()];
};

const TREE_TESTS = "html/syntax/parsing/resources";

// The page's own parser runs scripts, which these files and tests need.
const isTreeTest = (id: string) =>
  id.startsWith(`${TREE_TESTS}/`) && id.endsWith(".dat") && !basename(id).startsWith("scripted_");

const getTreeScript = (id: string) => {
  const source = readSource(`${TREE_TESTS}/test.js`);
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
for (const testCase of parseDat(${JSON.stringify(readSource(id))})) {
  if (testCase.fragment === undefined && testCase.scriptOn) continue;
  test(() => {
    assert_equals(getActual(testCase), "#document\\n" + testCase.document);
  }, JSON.stringify(testCase.data) + (testCase.fragment === undefined ? "" : " in " + testCase.fragment));
}
`;
};

// The page that the web platform tests' server wraps a script in.
const getWrapper = (source: string, scripts: readonly string[], end: string) => `<!doctype html>
<meta charset=utf-8>
${getMetadata(source, "title")
  .map((title) => `<title>${title}</title>`)
  .join("\n")}
<script>${GLOBAL_SCRIPT}</script>
<script src="/resources/testharness.js"></script>
<script src="/resources/testharnessreport.js"></script>
${scripts.map((script) => `<script src="${script}"></script>`).join("\n")}
<div id=log></div>
${end}
`;

const isDocument = (id: string) => /\.(?:html?|svg|xhtml|xml)$/.test(id);

const getPageCharset = (id: string) => (isDocument(id) ? getCharset(id, readHeaders(id) ?? []) : "utf-8");

const getMarkup = (id: string) => {
  const source = readSource(id, getPageCharset(id));
  if (isTreeTest(id)) return getWrapper("", [], `<script>${getTreeScript(id)}</script>`);
  return extname(id) === ".js"
    ? getWrapper(source, getMetadata(source, "script"), `<script src="/${id}"></script>`)
    : source;
};

const SERVER_TEXT = [
  "wpt-server.tla",
  "wpt-server-xhr.tla",
  "wpt-server-pages.tla",
  "wpt-server-security.tla",
  "wpt-server-sockets.tla",
]
  .map((name) => foldNames(readFileSync(join(CONFORMANCE_DIRECTORY, name), "utf8")))
  .join("\n");

const SERVER = SERVER_TEXT.split(/^(?=\w+(?:\([^)]*\))? ==)/m).flatMap((text) => {
  const head = /^(\w+)(?:\(([^)]*)\))? ==/.exec(text);
  return head === null
    ? []
    : [
        {
          name: head[1],
          arity: head[2]?.split(",").length ?? 0,
          text: text.replaceAll(/^\\\*.*\n/gm, "").trimEnd(),
        },
      ];
});

const getPage = (id: string, learned: readonly PageResource[]): Page => {
  const source = getMarkup(id);
  const origin = getOrigin(id);
  return {
    url: `${origin}/${id.replace(/\.(?:js|dat)$/, ".html")}`,
    type: isDocument(id) ? MIME_TYPES.get(extname(id)) : undefined,
    source,
    charset: getPageCharset(id),
    resources: [
      ...learned,
      ...getResources(id, source),
      ...(readHeaders(id) === undefined ? [] : readResource(id, origin)),
    ],
    origins: getOtherOrigins(origin),
    hostMessage: "an engine's message",
    server: [
      ...SERVER,
      { name: "ServerOrigin", arity: 0, text: foldNames(`ServerOrigin == N(${JSON.stringify(origin)})`) },
    ],
    timeOrigin: Date.UTC(2026, 0, 1),
    randomSeed: 1,
  };
};

// The resource that a page stopped for, which is a missing file unless a handler of the suite makes it.
const getMissingResource = (reason: string, id: string): PageResource | undefined => {
  const address = /a fetch of (\S+), which/.exec(reason)?.[1];
  if (address === undefined) return undefined;
  const pathname = new URL(address).pathname;
  const path = decodeURIComponent(pathname.slice(1));
  const file = join(root, path);
  if (path.endsWith(".py")) return undefined;
  const url = `${getOrigin(id)}${pathname}`;
  if (!existsSync(file) || !statSync(file).isFile()) {
    return suitePaths === undefined || suitePaths.has(path)
      ? undefined
      : { url, type: "text/html", source: "", status: 404 };
  }
  return (
    readResource(path, getOrigin(id)).at(0) ?? {
      url,
      type: "application/octet-stream",
      source: readBytes(path),
    }
  );
};

const getPrintedText = (printed: string) =>
  (printed.match(/\d+/g) ?? []).map((unit) => String.fromCharCode(Number(unit))).join("");

const createRunner = () => {
  const runtime = prepareRuntime(ECMASCRIPT_DIRECTORY);
  const web = prepareWeb(readFileSync(join(ECMASCRIPT_DIRECTORY, "DOM.tla"), "utf8"), runtime);
  // A page that evaluates a string is compiled again with it, which needs the web's module too.
  const addWeb = (spec: JsTlaSpec): JsTlaSpec => ({
    ...spec,
    preparedModules: [...spec.preparedModules, web.module],
    learnKeys: (keys) => addWeb(spec.learnKeys(keys)),
  });
  const run = async (id: string, learned: readonly PageResource[]): Promise<WptRun> => {
    try {
      const spec = compileToJsTla("", "page.js", runtime, {
        isModule: false,
        model: {
          steps: REPORT_STEPS,
          entries: [],
          extensions: ["ESDom"],
          reads: web.text,
          web: { ...web.library, page: getPage(id, learned) },
        },
      });
      const prints: string[] = [];
      const result = await check({
        ...addWeb(spec),
        onPrint: (text) => {
          prints.push(text);
        },
      });
      const printed = prints.find((text) => /^\[\s*report \|->/.test(text));
      return printed === undefined || !printed.includes('type |-> "string"')
        ? await retry(id, learned, `${result.failure?.message ?? "no report"} ${prints.at(-1) ?? ""}`)
        : { kind: "reported", id, report: JSON.parse(getPrintedText(printed)) };
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
      return { kind: "stopped", id, reason: error.message };
    }
  };
  const retry = async (
    id: string,
    learned: readonly PageResource[],
    reason: string,
  ): Promise<WptRun> => {
    const missing = getMissingResource(reason, id);
    return missing === undefined || learned.some((resource) => resource.url === missing.url)
      ? { kind: "stopped", id, reason }
      : run(id, [...learned, missing]);
  };
  return (id: string) => run(id, []);
};

/** A file's subtests that pass and those that don't, or why tla-ts stopped at the file. */
type WptRecord =
  | { kind: "ran"; id: string; passed: number; failed: string[] }
  | { kind: "stopped"; id: string; reason: string };

// Input that only a browser's automation can produce, which testdriver.js reports by rejecting.
const getDriverCommand = (run: WptReport) =>
  run.report.tests
    .map((test) => /([\w.]+)(?:\(\))? is not implemented by testdriver-vendor/.exec(test.message ?? "")?.[1])
    .find((command) => command !== undefined);

const getRecord = (run: WptRun): WptRecord => {
  if (run.kind === "stopped") {
    return { kind: "stopped", id: run.id, reason: getStopReason(run.reason) };
  }
  const command = getDriverCommand(run);
  return command !== undefined
    ? { kind: "stopped", id: run.id, reason: `the test needs testdriver's ${command}` }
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
};

const getStopReason = (reason: string) =>
  /tla-ts can't [^"]*/.exec(reason.replaceAll(/\s+/g, " "))?.[0].trim() ??
  reason.replaceAll(/\s+/g, " ").slice(0, 200).trim();

const isTest = (id: string) =>
  /\.(?:any|window)\.js$/.test(id) ||
  isTreeTest(id) ||
  (isDocument(id) &&
    !/[-.](?:manual|ref)\.|(?:^|\/)(?:resources|support)\//.test(id) &&
    readSource(id).includes("/resources/testharness.js"));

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

const runWorker = async (queue: string[], onRun: (run: WptRun) => void) => {
  // Each page is a new program, whose cached units would only fill the disk.
  const worker = fork(process.argv[1], [...process.argv.slice(2), "--worker"], {
    env: { ...process.env, TLA_TS_NO_MODULE_UNITS: "1", TZ: "UTC" },
  });
  let current: string | undefined;
  const sendNext = () => {
    current = queue.shift();
    if (current === undefined) worker.disconnect();
    else worker.send(current);
  };
  worker.on("message", (run: WptRun) => {
    onRun(run);
    sendNext();
  });
  sendNext();
  const [code, signal] = await once(worker, "exit");
  if (current !== undefined) {
    onRun({ kind: "stopped", id: current, reason: `the worker died with ${signal ?? code}` });
  }
};

const runFiles = async (ids: readonly string[], jobs: number) => {
  const queue = [...ids];
  const records: WptRecord[] = [];
  await Promise.all(
    Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      while (queue.length > 0) {
        await runWorker(queue, (run) => {
          const record = getRecord(run);
          records.push(record);
          report(run, record);
        });
      }
    }),
  );
  return sortById(records);
};

const isTentative = (id: string) => /[./]tentative([./]|$)/.test(id);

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
        isTest(id) &&
        (prefixes.length === 0
          ? !isTentative(id)
          : prefixes.some(
              (prefix) => id.startsWith(prefix) && (!isTentative(id) || isTentative(prefix)),
            )) &&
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
  if (process.argv.includes("--record")) {
    for (const record of records) expected.set(record.id, record);
    writeLines(EXPECTED_PATH, sortById([...expected.values()]));
  }
  const worse = records.filter((record) => {
    const before = expected.get(record.id);
    return before !== undefined && isWorse(before, record);
  });
  for (const record of worse) console.error(`WORSE ${record.id}`);
  process.exitCode = worse.length > 0 ? 1 : 0;
}
