import { execFileSync, fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { isAscii, isUtf8 } from "node:buffer";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { basename, dirname, extname, join, relative } from "node:path";
import { domainToASCII } from "node:url";
import { getHeapStatistics } from "node:v8";
import { parentPort, Worker } from "node:worker_threads";
import { TlaTypeScriptError } from "../src/errors";
import { check } from "../src/parallel";
import { compileToJsTla, type JsTlaSpec } from "../src/typescript/spec/compile";
import { foldNames } from "../src/typescript/spec/library";
import { getLearnedSource } from "../src/typescript/spec/eval-code";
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
import { createRecord, getSequenceElements, stringToUnits, type Value } from "../src/values";
import { ScriptUsageError } from "./errors";
import { compareSketches, type Comparison } from "./wpt-painter";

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

interface SketchReport {
  sketches: Record<string, string>;
}

interface WptReport {
  kind: "reported";
  id: string;
  report: HarnessReport;
}

interface WptBatch {
  kind: "sketched";
  ids: string[];
  report: SketchReport;
}

type WptRun = WptReport | { kind: "stopped"; id: string; reason: string };

const getOrigin = (id: string) =>
  /\.https\.|\.any\.serviceworker/.test(id)
    ? "https://web-platform.test:8443"
    : "http://web-platform.test:8000";
const SERVER_STAMP = /1767225600\.\d{6}/;
const STAMPS_AHEAD = 4;
const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../ecmascript");
const STACK_MB = 64;
const MOST_REASON_UNITS = 65_536;
const STATUS_NAMES = ["PASS", "FAIL", "TIMEOUT", "NOTRUN", "PRECONDITION_FAILED"];

const getGlobalScript = (isWindow: boolean) => `
self.GLOBAL = {
  isWindow: function() { return ${isWindow}; },
  isWorker: function() { return ${!isWindow}; },
  isShadowRealm: function() { return false; },
};
`;

interface Variant {
  scope: string;
  suffix: string;
  constructorName?: string;
  isModule: boolean;
}

const VARIANTS: readonly Variant[] = [
  { scope: "window", suffix: ".any.js", isModule: false },
  { scope: "window-module", suffix: ".any.window-module.html", isModule: true },
  { scope: "serviceworker", suffix: ".any.serviceworker.html", isModule: false },
  { scope: "serviceworker-module", suffix: ".any.serviceworker-module.html", isModule: true },
  {
    scope: "dedicatedworker",
    suffix: ".any.worker.html",
    constructorName: "Worker",
    isModule: false,
  },
  {
    scope: "dedicatedworker-module",
    suffix: ".any.worker-module.html",
    constructorName: "Worker",
    isModule: true,
  },
  {
    scope: "sharedworker",
    suffix: ".any.sharedworker.html",
    constructorName: "SharedWorker",
    isModule: false,
  },
  {
    scope: "sharedworker-module",
    suffix: ".any.sharedworker-module.html",
    constructorName: "SharedWorker",
    isModule: true,
  },
];

const getVariant = (id: string) => VARIANTS.find((variant) => id.endsWith(variant.suffix));

const WORKER_SCRIPT_RE = /\.any\.worker(-module)?\.js$/;

const getTestFile = (id: string) => {
  const variant = getVariant(id);
  return variant === undefined
    ? id.replace(/\.worker\.html$/, ".worker.js").replace(WORKER_SCRIPT_RE, ".any.js")
    : `${id.slice(0, -variant.suffix.length)}.any.js`;
};
const REPORT_SCRIPT = `
setup({ output: 0, timeout_multiplier: 1, explicit_timeout: false, debug: false, message_events: ["completion"] });
const act = window.tlaUser;
add_completion_callback(function(tests, status) {
  window.__wptrunner_report = JSON.stringify({
    status: status.status,
    message: status.message,
    tests: tests.map(function(test) {
      return { name: test.name, status: test.status, message: test.message };
    }),
  });
  act({ kind: "quit" });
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
  ["http-local", ["8002"]],
  ["http-public", ["8003"]],
  ["https-local", ["8445"]],
  ["https-public", ["8446"]],
  ["ws", ["8666"]],
  ["wss", ["8667"]],
  ["h2", ["9000"]],
  ["websocket-h3-https", ["8668"]],
]);

const getSubstitution = (expression: string, url: URL | undefined, path: string, bound: number) => {
  const variable = /^(?:\$(\w+)|(?:\$(\w+):)?uuid\(\))$/.exec(expression);
  if (variable !== null) {
    const digest = createHash("sha256")
      .update(`${path} ${variable[1] ?? variable[2] ?? ""}${bound > 1 ? ` ${bound}` : ""}`)
      .digest("hex");
    return digest.replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, "$1-$2-4$3-8$4-$5");
  }
  const named = /^fs_path\((.+)\)$/.exec(expression)?.[1];
  if (named !== undefined) {
    const file = named.startsWith("/") ? named.slice(1) : join(dirname(path), named);
    const names = statSync(join(root, file)).isDirectory()
      ? `?${readdirSync(join(root, file)).join("|")}`
      : "";
    return `/${file}${names}`;
  }
  const [name] = expression.split("[");
  const keys = [...expression.matchAll(/\[([^\]]*)\]/g)].map((match) => match[1]);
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
  if (name === "GET") return url?.searchParams.get(keys[0]) ?? undefined;
  if (name === "host") return HOST;
  if (name === "ports") return PORTS.get(keys[0])?.[Number(keys[1])];
  if (name === "domains") return `${domainToASCII(keys[0] ?? "")}.${HOST}`.replace(/^\./, "");
  if (name !== "hosts") return undefined;
  const domain = keys[0] === "alt" ? `not-${HOST}` : HOST;
  return `${domainToASCII(keys[1] ?? "")}.${domain}`.replace(/^\./, "");
};

const readBytes = (path: string) => readFileSync(join(root, REWRITES.get(path) ?? path));

const substitute = (source: Buffer, path: string, url?: URL) => {
  if (!/\.sub\./.test(path)) return source;
  let bound = 0;
  let fresh = 0;
  const text = source.toString("latin1").replaceAll(/\{\{([^}]+)\}\}/g, (whole, octets: string) => {
    const expression = Buffer.from(octets, "latin1").toString();
    if (/^\$\w+:/.test(expression)) bound++;
    const count = expression === "uuid()" ? ++fresh : bound;
    return getSubstitution(expression, url, path, count) ?? whole;
  });
  return Buffer.from(text, "latin1");
};

const readSource = (path: string, charset = "utf-8", url?: URL, length?: number) =>
  new TextDecoder(charset).decode(substitute(readBytes(path), path, url).subarray(0, length));

const getMetadata = (text: string, key: string) =>
  [...text.matchAll(/^\/\/\s*META:\s*(\w+)=(.*)$/gm)]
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
  [".vtt", "text/vtt"],
  [".xht", "application/xhtml+xml"],
  [".xhtml", "application/xhtml+xml"],
  [".xml", "application/xml"],
]);

const BINARY_TYPES = new Map([
  [".avif", "image/avif"],
  [".bin", "application/octet-stream"],
  [".bmp", "image/bmp"],
  [".gif", "image/gif"],
  [".ico", "image/x-icon"],
  [".jpg", "image/jpeg"],
  [".m4a", "audio/mp4"],
  [".m4v", "video/mp4"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".oga", "audio/ogg"],
  [".wav", "audio/x-wav"],
  [".weba", "audio/webm"],
  [".webm", "video/webm"],
  [".png", "image/png"],
  [".wasm", "application/wasm"],
  [".webp", "image/webp"],
]);

const getWorkerScript = (path: string) => {
  const isModule = WORKER_SCRIPT_RE.exec(path)?.[1] !== undefined;
  const file = getTestFile(path);
  const source = readSource(file);
  return [
    ...getMetadata(source, "title").map((title) => `self.META_TITLE = ${JSON.stringify(title)};`),
    getGlobalScript(false),
    ...["/resources/testharness.js", ...getMetadata(source, "script"), `/${file}`].map((script) =>
      isModule ? `import ${JSON.stringify(script)};` : `importScripts(${JSON.stringify(script)});`,
    ),
    "done();",
  ].join("\n");
};

const REPLACED_SCRIPTS = new Map([
  ["resources/testharnessreport.js", REPORT_SCRIPT],
  [
    "resources/testdriver.js",
    `${readFileSync(join(root, "resources/testdriver.js"), "utf8")}\n${stripTypeScriptTypes(
      readFileSync(join(CONFORMANCE_DIRECTORY, "wpt-driver.ts"), "utf8"),
    )}`,
  ],
]);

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

const getDeclaredCharset = (start: string) =>
  [
    ...start.replaceAll(/<!--[^]*?-->/g, "").matchAll(/<meta[\s/]((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi),
  ].flatMap((meta) => {
    const attributes = new Map(
      [...meta[1].matchAll(/([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/g)].map((match) => [
        match[1].toLowerCase(),
        match[2] ?? match[3] ?? match[4],
      ]),
    );
    const named = /charset\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"';][^\s;]*))/i.exec(
      attributes.get("content") ?? "",
    );
    const isPragma = attributes.get("http-equiv")?.toLowerCase() === "content-type";
    const label =
      attributes.get("charset") ??
      (isPragma ? (named?.[1] ?? named?.[2] ?? named?.[3]) : undefined);
    return label !== undefined && isEncodingLabel(label) ? [label.trim()] : [];
  })[0];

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
    ? getDeclaredCharset(start)
    : /^<\?xml\b[^>]*\bencoding\s*=\s*["']([^"']+)/.exec(start)?.[1];
  const label = mark ?? /charset="?([^\s";]+)/i.exec(type ?? "")?.[1] ?? declared;
  const isKnown = label !== undefined && isEncodingLabel(label);
  const name = isKnown ? label.toLowerCase() : isMarkup ? "windows-1252" : "utf-8";
  return /^utf-?16/.test(name) && mark === undefined ? "utf-8" : name;
};

const readHeaders = (path: string) => {
  const files = [join(dirname(path), "__dir__"), path].flatMap((name) =>
    [`${name}.sub.headers`, `${name}.headers`]
      .filter((file) => existsSync(join(root, file)))
      .slice(0, 1),
  );
  return files.length === 0
    ? undefined
    : files.flatMap((file) =>
        [
          ...readSource(file, "utf-8", new URL(`http://${HOST}:8000/${path}`)).matchAll(
            /^([^:\n]+): *(.*)$/gm,
          ),
        ].map((match): [string, string] => [match[1], match[2].trim()]),
      );
};

const readResource = (path: string, origin: string): PageResource[] => {
  const extension = extname(path);
  const binary = BINARY_TYPES.get(extension);
  const known = binary ?? MIME_TYPES.get(extension);
  const sent = readHeaders(path)?.find((header) => header[0].toLowerCase() === "content-type")?.[1];
  const type = known !== undefined && sent?.startsWith(known) !== false ? known : sent;
  const replaced = REPLACED_SCRIPTS.get(path);
  if (extension === ".asis" && existsSync(join(root, path)))
    return [{ url: `${origin}/${path}`, type: "", source: readBytes(path) }];
  if (type === undefined) return [];
  const url = `${origin}/${path}`;
  if (WORKER_SCRIPT_RE.test(path) && existsSync(join(root, getTestFile(path)))) {
    return [{ url, type, source: getWorkerScript(path), headers: readHeaders(getTestFile(path)) }];
  }
  const pageId = path.replace(/\.(any|window)\.html$/, ".$1.js");
  if (pageId !== path && existsSync(join(root, pageId))) {
    return [{ url, type, source: getMarkup(pageId, "") }];
  }
  if (replaced === undefined && !existsSync(join(root, REWRITES.get(path) ?? path))) {
    return suitePaths === undefined || suitePaths.has(path)
      ? []
      : [{ url, type: "text/html", source: "", status: 404 }];
  }
  const headers = readHeaders(path);
  if (binary !== undefined) return [{ url, type, source: readBytes(path), headers }];
  if (replaced !== undefined) return [{ url, type, source: replaced }];
  const isMarkup = /\.(?:html?|svg|xht(?:ml)?|xml)$/.test(path);
  if (!isMarkup && !isUtf8(readBytes(path)))
    return [{ url, type, source: readBytes(path), headers }];
  const charset = isMarkup ? getCharset(path, headers ?? []) : "utf-8";
  if (charset === "windows-1252" && !isAscii(readBytes(path)))
    return [{ url, type, source: readBytes(path), headers }];
  const source = readSource(path, charset, isMarkup ? undefined : new URL(url));
  return isMarkup && source.includes("{{location[")
    ? [{ url, type, source: Buffer.from(source), headers }]
    : [{ url, type, source, charset, headers }];
};

const SUBDOMAINS = ["", "www.", "www1.", "www2.", "www2.www.", "xn--lve-6lad."];

const getOtherOrigins = (origin: string) =>
  [...PORTS]
    .filter((entry) => entry[0].startsWith("http"))
    .flatMap((entry) => {
      const [scheme, space] = entry[0].split("-");
      return (space === undefined ? SUBDOMAINS : [""]).flatMap((name) =>
        [HOST, `not-${HOST}`].flatMap((host) =>
          entry[1].map((port) => `${scheme}://${name}${host}:${port}`),
        ),
      );
    })
    .filter((other) => other !== origin);

const isPageUrl = (url: string, page: string) =>
  URL.canParse(url) && new URL(url).origin === new URL(page).origin;

const canNamePaths = (resource: PageResource) =>
  /^text\/(?:css|html|javascript)$|xml$/.test(resource.type);

const getAddresses = (name: string, url: string) => {
  const names = /^[\w-]+\.\w+$/.test(name)
    ? [name, `resources/${name}`, `../resources/${name}`]
    : [name];
  const addresses = names.map((address) => URL.parse(address, url)?.href ?? "");
  const found = addresses.filter(
    (address) => isPageUrl(address, url) && existsSync(join(root, new URL(address).pathname)),
  );
  return found.length === 0 ? addresses.slice(0, 1) : found;
};

const getNamedPaths = (text: string, url: string) =>
  [
    ...text.matchAll(/\b(?:src|href)\s*=\s*["']?([^"'\s>]+)/g),
    ...text.matchAll(
      /["'`]([^"'`\s<>]+\.(?:asis|avif|bin|bmp|css|gif|html?|ico|idl|jpg|js|json|mjs|png|svg|txt|wasm|webp|xhtml|xml))\b[^"'`\s<>]*["'`]/g,
    ),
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
  if (waiting.includes("resources/idlharness.js")) {
    waiting.push(
      ...[...readSource(getTestFile(id)).matchAll(/["']([\w.-]+)["']/g)].map(
        (match) => `interfaces/${match[1]}.idl`,
      ),
    );
  }
  while (waiting.length > 0) {
    const path = waiting.pop() ?? "";
    if (resources.has(path)) continue;
    for (const resource of readResource(path, origin)) {
      resources.set(path, resource);
      if (canNamePaths(resource) && !path.startsWith("resources/")) {
        waiting.push(
          ...getNamedPaths(
            substitute(
              Buffer.from(resource.source.toString()),
              path,
              new URL(resource.url),
            ).toString(),
            resource.type === "text/javascript" ? base : resource.url,
          ),
        );
      }
    }
  }
  return [...resources.values()];
};

const TREE_TESTS = "html/syntax/parsing/resources";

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

const getWrapper = (
  source: string,
  globals: string,
  scripts: readonly string[],
  end: string,
) => `<!doctype html>
<meta charset=utf-8>
${getMetadata(source, "timeout")
  .map((timeout) => `<meta name=timeout content="${timeout}">`)
  .join("\n")}
${getMetadata(source, "title")
  .map((title) => `<title>${title}</title>`)
  .join("\n")}
${globals}
<script src="/resources/testharness.js"></script>
<script src="/resources/testharnessreport.js"></script>
${scripts.map((script) => `<script src="${script}"></script>`).join("\n")}
<div id=log></div>
${end}
`;

const isDocument = (id: string) => /\.(?:html?|svg|xht(?:ml)?|xml)$/.test(id);

interface Reference {
  url: string;
  isMatch: boolean;
}

interface Fuzz {
  difference: number;
  pixels: number;
}

const BATCH_NAME_RE = /(?:^|\/)__reftests(?:\.https)?\.html$/;
const MOST_BATCHED = 24;

const getTags = (source: string, name: string) =>
  [
    ...source
      .replaceAll(/<!--[^]*?-->/g, "")
      .matchAll(new RegExp(`<(?:[\\w-]+:)?${name}\\s((?:"[^"]*"|'[^']*'|[^>"'])*)>`, "gi")),
  ].map(
    (tag) =>
      new Map(
        [...tag[1].matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map((match) => [
          match[1].toLowerCase(),
          (match[2] ?? match[3] ?? match[4]).trim(),
        ]),
      ),
  );

const getReferences = (id: string): Reference[] =>
  getTags(readSource(id), "link").flatMap((link) => {
    const relation = link.get("rel")?.toLowerCase();
    const address = link.get("href");
    if (address === undefined || (relation !== "match" && relation !== "mismatch")) return [];
    const url = new URL(address, `${getOrigin(id)}/${id}`);
    return [{ url: url.pathname + url.search + url.hash, isMatch: relation === "match" }];
  });

const getFuzz = (id: string): Fuzz => {
  const given = getTags(readSource(id), "meta").find(
    (meta) => meta.get("name")?.toLowerCase() === "fuzzy",
  );
  const [difference, pixels] = (given?.get("content") ?? "0;0")
    .split(";")
    .map((range) => Number(/(\d+)\s*$/.exec(range)?.[1] ?? 0));
  return { difference, pixels };
};

const isReftest = (id: string) =>
  isDocument(id) &&
  !/[-.](?:manual|print|(?:not)?ref\d*)\./.test(id) &&
  !/(?:^|\/)(?:resources|support|reference|references|reftest)\//.test(id) &&
  getReferences(id).length > 0;

const getBatches = (ids: readonly string[]) => {
  const groups = Map.groupBy(ids, (id) => `${dirname(id)} ${getOrigin(id)}`);
  return [...groups.values()].flatMap((group) =>
    Array.from({ length: Math.ceil(group.length / MOST_BATCHED) }, (_value, index) =>
      getBatch(group.slice(index * MOST_BATCHED, (index + 1) * MOST_BATCHED)),
    ),
  );
};

const getBatch = (ids: readonly string[]) =>
  `${dirname(ids[0])}/__reftests${getOrigin(ids[0]).startsWith("https") ? ".https" : ""}.html?${ids.join("|")}`;

const getBatched = (id: string) => {
  const [file, ...rest] = id.split("?");
  return BATCH_NAME_RE.test(file) ? rest.join("?").split("|") : undefined;
};

const getBatchMarkup = (ids: readonly string[]) => {
  const urls = new Set(
    ids.flatMap((id) => [`/${id}`, ...getReferences(id).map((reference) => reference.url)]),
  );
  return `<!doctype html>
<meta charset="utf-8">
<body>
<script>
const load = (url) => new Promise((resolve) => {
  const frame = document.createElement("iframe");
  frame.style = "position: absolute; left: 0; top: 0; width: 800px; height: 600px; border: 0";
  frame.src = url;
  frame.onload = () => resolve(frame);
  document.body.append(frame);
});
const draw = () => new Promise((resolve) => requestAnimationFrame(resolve));
(async () => {
  const sketches = {};
  for (const url of ${JSON.stringify([...urls])}) {
    const frame = await load(url);
    await frame.contentDocument.fonts.ready;
    await draw();
    frame.contentDocument.documentElement.dispatchEvent(new frame.contentWindow.Event("TestRendered", { bubbles: true }));
    const isWaiting = () => /(?:^|\\s)(?:reftest|ref-test)-wait(?:\\s|$)/.test(frame.contentDocument.documentElement.getAttribute("class") ?? "");
    for (let count = 0; count < 120 && isWaiting(); count += 1) await draw();
    sketches[url] = isWaiting() ? "" : await tlaUser({ kind: "host", view: frame.contentWindow, key: "sketch", name: "" });
    frame.remove();
  }
  window.__wptrunner_report = JSON.stringify({ sketches });
})();
</script>`;
};

const getPageCharset = (id: string) =>
  isDocument(id) && !BATCH_NAME_RE.test(id) ? getCharset(id, readHeaders(id) ?? []) : "utf-8";

const NAVIGATION_HEADERS = new Map([
  ["sec-fetch-dest", "document"],
  ["sec-fetch-mode", "navigate"],
  ["sec-fetch-site", "none"],
]);

const getMarkup = (id: string, query: string) => {
  const batched = getBatched(`${id}${query}`);
  if (batched !== undefined) return getBatchMarkup(batched);
  const file = getTestFile(id);
  const url = new URL(`${getOrigin(id)}/${file}${query}`);
  const length = readHeaders(file)?.find((header) => header[0].toLowerCase() === "content-length");
  const source = readSource(
    file,
    getPageCharset(file),
    url,
    length === undefined ? undefined : Number(length[1]),
  )
    .replaceAll(/\{\{GET\[[^\]]*\]\}\}/g, "")
    .replaceAll(
      /\{\{headers\[([\w-]+)\]\}\}/g,
      (whole, name: string) => NAVIGATION_HEADERS.get(name) ?? whole,
    );
  const globals = `<script>${getGlobalScript(true)}</script>`;
  if (isTreeTest(id)) return getWrapper("", globals, [], `<script>${getTreeScript(id)}</script>`);
  if (extname(file) !== ".js") return source;
  const variant = getVariant(id);
  if (variant?.scope.startsWith("serviceworker") === true) {
    const address = file.replace(
      /\.any\.js$/,
      `.any.worker${variant.isModule ? "-module" : ""}.js`,
    );
    return getWrapper(
      source,
      "",
      [],
      `<script>
(async function() {
  const scope = 'does/not/exist';
  let reg = await navigator.serviceWorker.getRegistration(scope);
  if (reg) await reg.unregister();
  reg = await navigator.serviceWorker.register("/${address}${query}", { scope${variant.isModule ? ", type: 'module'" : ""} });
  fetch_tests_from_worker(reg.installing);
})();
</script>`,
    );
  }
  const constructorName = file.endsWith(".worker.js") ? "Worker" : variant?.constructorName;
  if (constructorName !== undefined) {
    const isModule = variant?.isModule === true;
    const address = file.replace(/\.any\.js$/, `.any.worker${isModule ? "-module" : ""}.js`);
    const options = isModule ? ', { type: "module" }' : "";
    return getWrapper(
      source,
      "",
      [],
      `<script>fetch_tests_from_worker(new ${constructorName}("/${address}${query}"${options}));</script>`,
    );
  }
  return getWrapper(
    source,
    variant?.isModule === true ? "" : globals,
    getMetadata(source, "script"),
    `<script ${variant?.isModule === true ? "type=module " : ""}src="/${file}"></script>`,
  );
};

const SERVER_TEXT = [
  "wpt-server.tla",
  "wpt-server-xhr.tla",
  "wpt-server-pages.tla",
  "wpt-server-security.tla",
  "wpt-server-sockets.tla",
  "wpt-server-workers.tla",
  "wpt-server-sources.tla",
  "wpt-server-services.tla",
  "wpt-server-timing.tla",
  "wpt-server-caches.tla",
  "wpt-server-providers.tla",
  "wpt-server-isolation.tla",
  "wpt-server-preloads.tla",
  "wpt-server-fetch.tla",
]
  .map((name) => foldNames(readFileSync(join(CONFORMANCE_DIRECTORY, name), "utf8")))
  .join("\n");

const SERVER = SERVER_TEXT.split(/^(?=\w+(?:\((?:[^()]|\([^()]*\))*\))? ==)/m).flatMap((text) => {
  const head = /^(\w+)(?:\(((?:[^()]|\([^()]*\))*)\))? ==/.exec(text);
  return head === null
    ? []
    : [
        {
          name: head[1],
          arity: head[2]?.replaceAll(/\([^)]*\)/g, "").split(",").length ?? 0,
          text: text.replaceAll(/^\\\*.*\n/gm, "").trimEnd(),
        },
      ];
});

const getPage = (address: string, learned: readonly PageResource[]): Page => {
  const id = address.replace(/[?#].*$/, "");
  const query = address.slice(id.length);
  const source = getMarkup(id, query);
  const origin = getOrigin(id);
  const file = getTestFile(id);
  const url = `${origin}/${id.replace(/\.(?:js|dat)$/, ".html")}${query}`;
  const headers = readHeaders(file);
  return {
    url,
    type: isDocument(file) ? MIME_TYPES.get(extname(file)) : undefined,
    source,
    charset: getPageCharset(file),
    resources: [
      ...learned,
      ...getResources(id, source),
      ...(headers === undefined
        ? []
        : isDocument(file)
          ? readResource(file, origin)
          : [{ url, type: "text/html", source, headers }]),
    ],
    origins: getOtherOrigins(origin),
    hostMessage: "an engine's message",
    server: [
      ...SERVER,
      {
        name: "ServerOrigin",
        arity: 0,
        text: foldNames(`ServerOrigin == N(${JSON.stringify(origin)})`),
      },
    ],
    timeOrigin: Date.UTC(2026, 0, 1),
    randomSeed: 1,
    userFunction: "tlaUser",
  };
};

const escapeMarkup = (text: string) =>
  text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const getListing = (path: string) => {
  const names = new Map<string, "dir" | "file">();
  for (const suitePath of suitePaths ?? []) {
    if (!suitePath.startsWith(path) || suitePath === "") continue;
    const [name, ...rest] = suitePath.slice(path.length).split("/");
    names.set(name, rest.length === 0 ? "file" : "dir");
  }
  const items = [...names]
    .filter((entry) => !(entry[0].endsWith(".headers") && names.has(entry[0].slice(0, -8))))
    .sort((left, right) => (left[0] < right[0] ? -1 : 1))
    .map((entry) => {
      const link = encodeURIComponent(entry[0]) + (entry[1] === "dir" ? "/" : "");
      const headers = names.has(`${entry[0]}.headers`)
        ? ` (<a href="${encodeURIComponent(entry[0])}.headers">.headers</a>)`
        : "";
      return `<li class="${entry[1]}"><a href="${link}">${escapeMarkup(entry[0])}</a>${headers}</li>`;
    });
  const title = `Directory listing for ${escapeMarkup(`/${path}`)}`;
  const above = path === "" ? [] : ['<li class="dir"><a href="..">..</a></li>'];
  return `<!doctype html>
<meta name="viewport" content="width=device-width">
<title>${title}</title>
<h1>${title}</h1>
<ul>
${[...above, ...items].join("\n")}
</ul>
`;
};

const getMissingResource = (reason: string, id: string): PageResource | undefined => {
  const address = /a fetch of (\S+), which/.exec(reason)?.[1];
  if (address === undefined) return undefined;
  const asked = new URL(address);
  const pathname = asked.pathname;
  if (![...PORTS.values()].flat().includes(asked.port)) {
    return { url: asked.href, type: "", source: "", status: 0 };
  }
  const path = decodeURIComponent(pathname.slice(1));
  const file = join(root, path);
  if (pathname.endsWith("/"))
    return { url: asked.href, type: "text/html", source: getListing(path) };
  if (path.endsWith(".py.txt")) {
    return {
      url: asked.href,
      type: "text/plain",
      source: readSource(path.slice(0, -".txt".length)),
    };
  }
  const url = `${getOrigin(id)}${pathname}`;
  if (path.endsWith(".py")) {
    return suitePaths === undefined || suitePaths.has(path)
      ? undefined
      : { url, type: "text/html", source: "", status: 404 };
  }
  const known = readResource(path, getOrigin(id)).at(0);
  if (known !== undefined) return { ...known, url };
  if (!existsSync(file) || !statSync(file).isFile()) {
    return suitePaths === undefined || suitePaths.has(path)
      ? undefined
      : { url, type: "text/html", source: "", status: 404 };
  }
  const headers = readHeaders(path);
  const type = headers?.find((header) => header[0].toLowerCase() === "content-type")?.[1];
  return type === "text/javascript"
    ? { url, type, source: readSource(path) }
    : { url, type: type ?? "application/octet-stream", source: readBytes(path), headers };
};

const getPrintedText = (printed: string) =>
  (printed.match(/\d+/g) ?? []).map((unit) => String.fromCharCode(Number(unit))).join("");

const getNextStamped = (key: Value | undefined): Value[] => {
  if (key !== undefined && getSequenceElements(key) !== undefined) return [];
  const learned = getLearnedSource(key);
  if (learned.kind !== "agent") return [];
  const stamp = SERVER_STAMP.exec(learned.source)?.[0];
  if (stamp === undefined) return [];
  const [seconds, count] = stamp.split(".");
  return Array.from({ length: STAMPS_AHEAD }, (_value, index) =>
    createRecord([
      ["goal", learned.isModule ? "module" : "agent"],
      [
        "source",
        stringToUnits(learned.source.replaceAll(stamp, `${seconds}.${Number(count) + index + 1}`)),
      ],
    ]),
  );
};

const isWithin = (comparison: Comparison, fuzz: Fuzz) =>
  comparison.kind === "same" ||
  (comparison.kind === "different" &&
    comparison.pixels <= fuzz.pixels &&
    comparison.difference <= fuzz.difference);

const getComparisonText = (comparison: Comparison) =>
  comparison.kind === "same"
    ? "nothing differs"
    : comparison.kind === "unknown"
      ? `the runner can't paint ${comparison.what}`
      : `${comparison.pixels} pixels differ, the first at ${comparison.pointX},${comparison.pointY}`;

const comparePair = (id: string, sketches: Record<string, string>): Subtest => {
  const name = "looks like its reference";
  const own = sketches[`/${id}`];
  if (own === "") return { name, status: 2, message: "the test is still waiting" };
  const fuzz = getFuzz(id);
  const pairs = getReferences(id).map((reference) => ({
    isMatch: reference.isMatch,
    comparison: compareSketches(own, sketches[reference.url]),
  }));
  const matches = pairs.filter((pair) => pair.isMatch);
  const isGood =
    (matches.length === 0 || matches.some((pair) => isWithin(pair.comparison, fuzz))) &&
    pairs.every((pair) => pair.isMatch || pair.comparison.kind === "different");
  const isUnknown = pairs.some((pair) => pair.comparison.kind === "unknown");
  return {
    name,
    status: isGood ? 0 : isUnknown ? 4 : 1,
    message: isGood ? null : pairs.map((pair) => getComparisonText(pair.comparison)).join(" and "),
  };
};

const splitRun = (run: WptRun | WptBatch): WptRun[] =>
  run.kind === "sketched"
    ? run.ids.map((id) => ({
        kind: "reported",
        id,
        report: { status: 0, message: null, tests: [comparePair(id, run.report.sketches)] },
      }))
    : [run];

const createRunner = () => {
  const runtime = prepareRuntime(ECMASCRIPT_DIRECTORY);
  const web = prepareWeb(
    {
      dom: readFileSync(join(ECMASCRIPT_DIRECTORY, "DOM.tla"), "utf8"),
      worker: readFileSync(join(ECMASCRIPT_DIRECTORY, "Worker.tla"), "utf8"),
      workerConfig: readFileSync(join(ECMASCRIPT_DIRECTORY, "Worker.cfg"), "utf8"),
    },
    runtime,
  );
  const addWeb = (spec: JsTlaSpec, sources: (Value | undefined)[]): JsTlaSpec => ({
    ...spec,
    preparedModules: [...spec.preparedModules, ...web.modules],
    learnKeys: (keys) => {
      const added = [...keys, ...keys.flatMap(getNextStamped)];
      sources.push(...added);
      return addWeb(spec.learnKeys(added), sources);
    },
  });
  const run = async (
    id: string,
    learned: readonly PageResource[],
    sources: (Value | undefined)[],
  ): Promise<WptRun | WptBatch> => {
    try {
      const spec = compileToJsTla("", "page.js", runtime, {
        isModule: false,
        model: {
          steps: REPORT_STEPS,
          entries: [],
          extensions: ["ESDom", "ESWorker"],
          reads: web.text,
          web: { ...web.library, page: getPage(id, learned) },
        },
      });
      const prints: string[] = [];
      const result = await check({
        ...addWeb(sources.length === 0 ? spec : spec.learnKeys(sources), sources),
        onPrint: (text) => {
          prints.push(text);
        },
      });
      const printed = prints.find((text) => /^\[\s*report \|->/.test(text));
      if (printed === undefined || !printed.includes('type |-> "string"')) {
        const reason = `${result.failure?.message ?? "no report"} ${prints.at(-1) ?? ""}`;
        return await retry(id, learned, sources, reason);
      }
      const batched = getBatched(id);
      const report = JSON.parse(getPrintedText(printed));
      return batched === undefined
        ? { kind: "reported", id, report }
        : { kind: "sketched", ids: batched, report };
    } catch (error) {
      if (!(error instanceof TlaTypeScriptError)) throw error;
      return { kind: "stopped", id, reason: error.message };
    }
  };
  const retry = async (
    id: string,
    learned: readonly PageResource[],
    sources: (Value | undefined)[],
    reason: string,
  ): Promise<WptRun | WptBatch> => {
    const missing = getMissingResource(reason, id);
    return missing === undefined || learned.some((resource) => resource.url === missing.url)
      ? { kind: "stopped", id, reason }
      : run(id, [...learned, missing], sources);
  };
  return (id: string) => run(id, [], []);
};

type WptRecord =
  | { kind: "ran"; id: string; passed: number; failed: string[] }
  | { kind: "stopped"; id: string; reason: string };

const getDriverCommand = (run: WptReport) =>
  run.report.tests
    .map(
      (test) =>
        /([\w.]+)(?:\(\))? is not implemented by testdriver-vendor/.exec(test.message ?? "")?.[1],
    )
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
  /\.(?:any|window|worker)\.js$/.test(id) ||
  isTreeTest(id) ||
  (isDocument(id) &&
    !/[-.](?:manual|ref)\.|(?:^|\/)(?:resources|support)\//.test(id) &&
    readSource(id).includes("/resources/testharness.js"));

const META_VARIANT_RE = /<meta\s+name=["']?variant["']?[\s,]+content=["']([^"']*)["']/gi;

const getQueries = (text: string, isScript: boolean) => {
  const queries = isScript
    ? getMetadata(text, "variant")
    : [...text.matchAll(META_VARIANT_RE)].map((match) => match[1]);
  return queries.length === 0 ? [""] : queries;
};

const getScopedIds = (file: string, text: string) => {
  if (file.endsWith(".worker.js")) return [file.replace(/js$/, "html")];
  if (!file.endsWith(".any.js")) return [file];
  const scopes = (getMetadata(text, "global")[0] ?? "window,dedicatedworker")
    .split(",")
    .map((scope) => scope.trim())
    .flatMap((scope) =>
      scope === "worker" ? ["dedicatedworker", "sharedworker", "serviceworker"] : [scope],
    );
  return VARIANTS.filter((variant) => scopes.includes(variant.scope)).map((variant) =>
    file.replace(/\.any\.js$/, variant.suffix),
  );
};

const getTestIds = (file: string) => {
  const text = readFileSync(join(root, file), "utf8");
  const queries = getQueries(text, extname(file) === ".js");
  return getScopedIds(file, text).flatMap((id) => queries.map((query) => `${id}${query}`));
};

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
  const worker = fork(process.argv[1], [...process.argv.slice(2), "--worker"], {
    env: { ...process.env, TLA_TS_NO_MODULE_UNITS: "1", TZ: "UTC" },
    execArgv: [...process.execArgv, "--max-old-space-size=8192"],
  });
  let current: string | undefined;
  const sendNext = () => {
    current = queue.shift();
    if (current === undefined) worker.disconnect();
    else worker.send(current);
  };
  const settle = (run: WptRun) => {
    const batched = run.kind === "stopped" ? getBatched(run.id) : undefined;
    if (batched === undefined) onRun(run);
    else if (batched.length === 1) onRun({ ...run, id: batched[0] });
    else {
      const middle = Math.ceil(batched.length / 2);
      queue.unshift(getBatch(batched.slice(0, middle)), getBatch(batched.slice(middle)));
    }
  };
  worker.on("message", (runs: WptRun[]) => {
    for (const run of runs) settle(run);
    sendNext();
  });
  sendNext();
  const [code, signal] = await once(worker, "exit");
  if (current !== undefined) {
    settle({ kind: "stopped", id: current, reason: `the worker died with ${signal ?? code}` });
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

if (parentPort !== null) {
  const runTest = createRunner();
  parentPort.on("message", (id: string) => {
    void runTest(id).then((run) => parentPort?.postMessage(splitRun(run)));
  });
} else if (process.argv.includes("--worker")) {
  const thread = new Worker(new URL(import.meta.url), {
    argv: process.argv.slice(2),
    resourceLimits: {
      stackSizeMb: STACK_MB,
      maxOldGenerationSizeMb: Math.floor(getHeapStatistics().heap_size_limit / 2 ** 20),
    },
  });
  thread.on("message", (runs: WptRun[]) =>
    process.send?.(
      runs.map((run) =>
        run.kind === "stopped"
          ? {
              ...run,
              reason: `${run.reason.slice(0, MOST_REASON_UNITS)}${run.reason.slice(MOST_REASON_UNITS).slice(-MOST_REASON_UNITS)}`,
            }
          : run,
      ),
    ),
  );
  process.on("message", (id: string) => thread.postMessage(id));
  process.on("disconnect", () => void thread.terminate());
} else {
  const values = new Set([getOption("--wpt"), getOption("--jobs")]);
  const prefixes = process.argv
    .slice(2)
    .filter((argument) => !argument.startsWith("--") && !values.has(argument));
  const files = listFiles(root).map((path) => relative(root, path));
  const isAsked = (id: string) =>
    prefixes.length === 0
      ? !isTentative(id)
      : prefixes.some(
          (prefix) => id.startsWith(prefix) && (!isTentative(id) || isTentative(prefix)),
        );
  const ids = [
    ...files.filter(isTest).flatMap(getTestIds).filter(isAsked),
    ...getBatches(files.filter((id) => isAsked(id) && isReftest(id) && !isTest(id))),
  ];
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
