import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { isAscii, isUtf8 } from "node:buffer";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { basename, dirname, extname, join } from "node:path";
import querystring from "node:querystring";
import { domainToASCII } from "node:url";
import { foldNames } from "../src/typescript/spec/library";
import { BINARY_TYPES, MIME_TYPES } from "../src/typescript/spec/media-types";
import type { Page, PageResource } from "../src/typescript/spec/page";
import { CONFORMANCE_DIRECTORY, CORPORA_DIRECTORY, getOption } from "./corpora";
import { ScriptUsageError } from "./errors";
import { decodePicture } from "./wpt-pictures";
import type { Picture, ReadPicture } from "./wpt-turns";

export const getOrigin = (id: string) =>
  /\.h2\./.test(id)
    ? "https://web-platform.test:9000"
    : /\.https\.|\.any\.serviceworker/.test(id)
      ? "https://web-platform.test:8443"
      : "http://web-platform.test:8000";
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
export const OWN_PAGES = "__pages/";

const OWN_APPS = `${OWN_PAGES}apps/`;
export const APPS_DIRECTORY = join(import.meta.dirname, "apps");

const getFilePath = (path: string) => {
  if (path.startsWith(OWN_APPS)) return join(APPS_DIRECTORY, path.slice(OWN_APPS.length));
  return path.startsWith(OWN_PAGES)
    ? join(CONFORMANCE_DIRECTORY, "pages", path.slice(OWN_PAGES.length))
    : join(root, REWRITES.get(path) ?? path);
};

export const root = getOption("--wpt") ?? join(CORPORA_DIRECTORY, "wpt");
if (!existsSync(join(root, "resources/testharness.js"))) {
  throw new ScriptUsageError(
    `${root} has no web platform tests; run bun run conformance:fetch, or name a checkout with --wpt`,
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

const readBytes = (path: string) => readFileSync(getFilePath(path));

const AS_ENCODED_RE = /#as-encoded$/;

export const createPictureReader = (): ReadPicture => {
  const read = new Map<string, Picture | undefined>();
  const getBytes = (url: string) => {
    const data = /^data:([^,]*),(.*)$/s.exec(url);
    if (data !== null) {
      const body = data[2].replaceAll(/%([\da-f]{2})/gi, (_whole, digits: string) =>
        String.fromCharCode(Number.parseInt(digits, 16)),
      );
      return Buffer.from(body, data[1].endsWith(";base64") ? "base64" : "latin1");
    }
    const path = URL.canParse(url) ? decodeURIComponent(new URL(url).pathname.slice(1)) : "";
    return /\.(?:gif|jpe?g|png)$/.test(path) && existsSync(getFilePath(path))
      ? readBytes(path)
      : undefined;
  };
  return (address) => {
    const url = address.replace(AS_ENCODED_RE, "");
    if (!read.has(url)) {
      const bytes = getBytes(url);
      read.set(url, bytes && decodePicture(bytes));
    }
    const picture = read.get(url);
    return AS_ENCODED_RE.test(address) ? (picture?.plain ?? picture) : picture;
  };
};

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

export const readSource = (path: string, charset = "utf-8", url?: URL, length?: number) =>
  new TextDecoder(charset).decode(substitute(readBytes(path), path, url).subarray(0, length));

const getMetadata = (text: string, key: string) =>
  [...text.matchAll(/^\/\/\s*META:\s*(\w+)=(.*)$/gm)]
    .filter((match) => match[1] === key)
    .map((match) => match[2].trim());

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
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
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

export const readResource = (path: string, origin: string): PageResource[] => {
  const extension = extname(path);
  const binary = BINARY_TYPES.get(extension);
  const known = binary ?? MIME_TYPES.get(extension);
  const sent = readHeaders(path)?.find((header) => header[0].toLowerCase() === "content-type")?.[1];
  const type = known !== undefined && sent?.startsWith(known) !== false ? known : sent;
  const replaced = REPLACED_SCRIPTS.get(path);
  if (extension === ".asis" && existsSync(getFilePath(path)))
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
  if (replaced === undefined && !existsSync(getFilePath(path))) {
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
  if (charset !== "utf-8" && !isAscii(readBytes(path)))
    return [{ url, type, source: readBytes(path), headers }];
  const source = readSource(path, charset, isMarkup ? undefined : new URL(url));
  const isTemplate = isMarkup
    ? source.includes("{{location[")
    : /(?<!\.(?:sub|window))\.js$/.test(path) && source.includes("{{GET[");
  return isTemplate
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
    (address) =>
      isPageUrl(address, url) && existsSync(getFilePath(new URL(address).pathname.slice(1))),
  );
  return found.length === 0 ? addresses.slice(0, 1) : found;
};

const getNamedPaths = (text: string, url: string) =>
  [
    ...text.matchAll(/\b(?:src|href)\s*=\s*["']?([^"'\s>]+)/g),
    ...text.matchAll(
      /["'`]([^"'`\s<>]+\.(?:asis|avif|bin|bmp|css|gif|html?|ico|idl|jpg|js|json|mjs|png|svg|txt|wasm|webp|xht|xhtml|xml))\b[^"'`\s<>]*["'`]/g,
    ),
    ...text.matchAll(
      /url\(\s*["'`]?([^"'`\s<>)]+\.(?:avif|css|gif|jpg|otf|png|svg|ttf|webp|woff2?))\b/g,
    ),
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
    for (const read of readResource(querystring.unescape(path), origin)) {
      const resource = { ...read, url: `${origin}/${path}` };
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

export const getTestedObjects = (id: string) => {
  const source = readSource(getTestFile(id.replace(/[?#].*$/, "")));
  if (!source.includes("/idlharness.js")) return [];
  const sections = [...source.matchAll(/add_objects\(([^]*?)\}\s*\)/g)];
  return sections.flatMap((section) =>
    [...section[1].matchAll(/(["'])(.*?)\1/g)].map((match) => match[2]),
  );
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

export const isDocument = (id: string) => /\.(?:html?|svg|xht(?:ml)?|xml)$/.test(id);

const getPageCharset = (id: string) =>
  isDocument(id) ? getCharset(id, readHeaders(id) ?? []) : "utf-8";

const NAVIGATION_HEADERS = new Map([
  ["sec-fetch-dest", "document"],
  ["sec-fetch-mode", "navigate"],
  ["sec-fetch-site", "none"],
]);

export const getMarkup = (id: string, query: string) => {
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
      () => `.any.worker${variant.isModule ? "-module" : ""}.js`,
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
    const address = file.replace(/\.any\.js$/, () => `.any.worker${isModule ? "-module" : ""}.js`);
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
  "wpt-server-html.tla",
  "wpt-server-headers.tla",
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

const isImportedByWorker = (resource: PageResource, markup: string) =>
  resource.url.endsWith("/common/security-features/resources/common.sub.js") &&
  /"(?:shared)?worker-module\b/.test(markup);

export const getPage = (
  address: string,
  learned: readonly PageResource[],
  markup?: string,
): Page => {
  const id = address.replace(/[?#].*$/, "");
  const query = address.slice(id.length);
  const source = markup ?? getMarkup(id, query);
  const origin = getOrigin(id);
  const file = getTestFile(id);
  const url = `${origin}/${id.replace(/\.(?:js|dat)$/, ".html")}${query}`;
  const headers = readHeaders(file);
  return {
    url,
    type: isDocument(file) ? MIME_TYPES.get(extname(file)) : undefined,
    source,
    charset: markup === undefined ? getPageCharset(file) : "utf-8",
    resources: [
      ...learned,
      ...getResources(id, source).map((resource) =>
        isImportedByWorker(resource, source) ? { ...resource, isModule: true } : resource,
      ),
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

export const getListedSources = (page: Page) => [
  ...new Set(
    [
      page.source,
      ...page.resources.flatMap((resource) =>
        resource.type === "text/javascript" ? [resource.source] : [],
      ),
    ].flatMap((source) =>
      [...source.toString().matchAll(/^ *"([^"\n]+)",$/gm)].map((match) => match[1]),
    ),
  ),
];

export const getFolderResources = (missing: PageResource, page: Page): PageResource[] => {
  const folder = dirname(decodeURIComponent(new URL(missing.url).pathname.slice(1)));
  const isListed = page.source.toString().includes(`${basename(folder)}/"`);
  return isListed && existsSync(getFilePath(folder))
    ? readdirSync(getFilePath(folder))
        .flatMap((name) => readResource(`${folder}/${name}`, new URL(page.url).origin))
        .filter((resource) => resource.url !== missing.url)
    : [];
};

export const getMissingResource = (reason: string, id: string): PageResource | undefined => {
  const address = /a fetch of (\S+), which/.exec(reason)?.[1];
  if (address === undefined) return undefined;
  const asked = new URL(address);
  const pathname = asked.pathname;
  if (![...PORTS.values()].flat().includes(asked.port)) {
    return { url: asked.href, type: "", source: "", status: 0 };
  }
  const path = decodeURIComponent(pathname.slice(1));
  const file = getFilePath(path);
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

export const isTest = (id: string) =>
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
    file.replace(/\.any\.js$/, () => variant.suffix),
  );
};

export const getTestIds = (file: string) => {
  const text = readFileSync(join(root, file), "utf8");
  const queries = getQueries(text, extname(file) === ".js");
  return getScopedIds(file, text).flatMap((id) => queries.map((query) => `${id}${query}`));
};
