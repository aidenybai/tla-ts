import { parseCommonJs } from "./cjs-lexer";
import type { CodeDefinition } from "./code-tree";
import { getRefusalText, type AgentEntry, type LearnedSource } from "./eval-code";
import { getUnitsOf } from "./units";

export interface PageResource {
  url: string;
  /** The media type, or an empty string where `headers` has all of the response's headers. */
  type: string;
  /** The text, or the octets of a resource that isn't text. */
  source: string | Uint8Array;
  /** A label of the encoding that the text was in, UTF-8 by default. */
  charset?: string;
  /** The HTTP status that the host answers with, 200 by default. */
  status?: number;
  statusText?: string;
  /** The response's headers other than its Content-Type and Content-Length. */
  headers?: readonly (readonly [string, string])[];
}

export interface ProgramFile {
  path: string;
  /** The octets of a file, or the names in a directory, of which those of directories end in a slash. */
  source: Uint8Array | readonly string[];
}

/** What a program of Node's has beside its scripts. The page's source is the path of its main file. */
export interface NodeProgram {
  flags: readonly string[];
  args: readonly string[];
  env: readonly (readonly [string, string])[];
  directory: string;
  files: readonly ProgramFile[];
  /** A directory of which `files` may leave paths out, and where the program stops when it needs one of those. */
  lazyRoot?: string;
}

interface SourcePlace {
  line: number;
  column: number;
  end: number;
}

/** An engine's error for a source, with the place where the engine tells it. */
export interface SourceRefusal {
  message: string;
  place: SourcePlace | undefined;
}

export interface Page {
  url: string;
  /** The page's media type, text/html by default. */
  type?: string;
  source: string;
  /** A label of the encoding that the source was in, UTF-8 by default. */
  charset?: string;
  resources: readonly PageResource[];
  /** The other origins whose server has the same resources. */
  origins?: readonly string[];
  /** The operators of the page's server, of which PageAnswer(request, store) answers a request. */
  server?: readonly CodeDefinition[];
  /** What the messages of the engine's own errors read as, without which a page stops where it reads one. */
  hostMessage?: string;
  /** The engine's own error for a source that it refuses, without which a page stops where it reads the message. */
  getRefusal?: (source: string, isModule: boolean) => SourceRefusal | undefined;
  /** When the page opens, in ms since 1970, after which only its timers move its clock. Without it a page stops where it reads a date. */
  timeOrigin?: number;
  /** A seed from 1 to 2147483646 for random values, without which a page stops where it reads one. */
  randomSeed?: number;
  /** The name of a global function by which the page's scripts act as its user. Without it no input reaches the page. */
  userFunction?: string;
  /** The program that Node runs in the page's place. */
  node?: NodeProgram;
}

export interface PageScript {
  url: string;
  source: string;
  isModule: boolean;
}

interface TextResource extends PageResource {
  source: string;
}

const isText = (resource: PageResource): resource is TextResource =>
  typeof resource.source === "string";

const isScript = (resource: PageResource): resource is TextResource =>
  isText(resource) && resource.type === "text/javascript";

const isMarkup = (resource: PageResource): resource is TextResource =>
  isText(resource) && (resource.type === "text/html" || /[/+]xml$/.test(resource.type));

const MODULE_RE = /\btype\s*=\s*["']?\s*module\b/i;

const MODULE_USE_RE = /\bimport\s*[(.]|["'=]\s*module(?:preload)?\b/i;

const MOST_SHOWN_UNITS = 20_000;

const getMarkupScripts = (given: string) => {
  const markup = given.replaceAll(/\r\n?/g, "\n");
  return [...markup.matchAll(/<script\b([^>]*)>([^]*?)<\/script/gi)]
    .map((match) => ({
      source: match[2].replaceAll(/<!\[CDATA\[|\]\]>/g, ""),
      isModule: MODULE_RE.test(match[1]),
      before: markup.slice(0, match.index + "<script>".length + match[1].length),
    }))
    .filter((script) => script.source.trim() !== "");
};

const getInlineScripts = (page: Page) =>
  [page, ...page.resources.filter(isMarkup)].flatMap((document) =>
    getMarkupScripts(document.source),
  );

export const getScriptStarts = (page: Page) =>
  new Map(
    getInlineScripts(page).map((script) => [
      script.source,
      {
        line: script.before.split("\n").length - 1,
        character: script.before.length - script.before.lastIndexOf("\n") - 1,
      },
    ]),
  );

/** The scripts that a page may run, which are more than those that its parser finds. */
export const getPageScripts = (page: Page): PageScript[] => {
  const scripts = page.resources.filter(isScript);
  const hasModules =
    page.node === undefined &&
    [page, ...page.resources.filter(isText)].some(
      (resource) =>
        resource.source.length <= MOST_SHOWN_UNITS && MODULE_USE_RE.test(resource.source),
    );
  return [
    ...getInlineScripts(page).map((script) => ({
      url: page.url,
      source: script.source,
      isModule: script.isModule,
    })),
    ...scripts.map((script) => ({ url: script.url, source: script.source, isModule: false })),
    ...(hasModules ? scripts : [])
      .filter((script) => script.source.length <= MOST_SHOWN_UNITS)
      .map((script) => ({ url: script.url, source: script.source, isModule: true })),
  ];
};

const HANDLER_RE = /\son([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;

const decodeAttribute = (text: string) =>
  text
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

const getMarkupHandlers = (markup: string): LearnedSource[] => {
  const text = markup.replaceAll(/\r\n?/g, "\n").replaceAll(/<script\b[^>]*>[^]*?<\/script/gi, "");
  const scopeCounts = /<form\b/i.test(text) ? [2, 3] : [2];
  return [...text.matchAll(HANDLER_RE)].flatMap((match) => {
    const name = `on${match[1].toLowerCase()}`;
    const body = decodeAttribute(match[2] ?? match[3] ?? match[4]);
    const isWindows = /<(?:body|frameset)\b[^>]*$/i.test(text.slice(0, match.index));
    return [...scopeCounts, ...(isWindows ? [0] : [])].map((count) => {
      const scopes = Array.from(
        { length: count },
        (_value, index) => `with (arguments[${index}]) `,
      );
      const params =
        count === 0 && name === "onerror" ? "event, source, lineno, colno, error" : "event";
      return {
        kind: "function",
        key: {
          kind: "normal",
          params: "",
          body: `${scopes.join("")}return {${name}: function (${params}) {\n${body}\n}}.${name}`,
        },
      };
    });
  });
};

/** The event handler attributes of a page's markup, compiled ahead so that none restarts the check. */
export const getPageHandlers = (page: Page) =>
  [page, ...page.resources.filter(isMarkup)].flatMap((document) =>
    getMarkupHandlers(document.source),
  );

/** The scripts that a page runs by their text and not by their URL. */
export const getInlineEntries = (page: Page, entries: readonly AgentEntry[]) => {
  const inline = new Set(getInlineScripts(page).map((script) => script.source));
  const external = new Set(page.resources.filter(isScript).map((resource) => resource.source));
  return entries.filter(
    (entry) => entry.isModule || inline.has(entry.source) || !external.has(entry.source),
  );
};

const getStrings = (texts: readonly string[]) => `<<${texts.map(getUnitsOf).join(", ")}>>`;

const getOctets = (source: Uint8Array) =>
  source.every((octet) => octet < 128)
    ? getUnitsOf(Buffer.from(source).toString("latin1"))
    : `<<${source.join(", ")}>>`;

const getCommonJsNames = (path: string, source: Uint8Array) => {
  if (!/\.c?js$/.test(path)) return "";
  const analysis = parseCommonJs(Buffer.from(source).toString("utf8"));
  return `, exports |-> ${getStrings(analysis.exports)}, reexports |-> ${getStrings(analysis.reexports)}`;
};

const getNodeDefinition = (program: NodeProgram): CodeDefinition => {
  const files = program.files.map(
    (file) =>
      `[path |-> ${getUnitsOf(file.path)}, kind |-> ${
        file.source instanceof Uint8Array
          ? `"file", data |-> ${getOctets(file.source)}${getCommonJsNames(file.path, file.source)}`
          : `"directory", data |-> ${getStrings(file.source)}`
      }]`,
  );
  const fields = [
    `flags |-> ${getStrings(program.flags)}`,
    `args |-> ${getStrings(program.args)}`,
    `env |-> <<${program.env.map(getStrings).join(", ")}>>`,
    `directory |-> ${getUnitsOf(program.directory)}`,
    `files |-> <<${files.join(", ")}>>`,
    `lazyRoot |-> ${program.lazyRoot === undefined ? "Absent" : getUnitsOf(program.lazyRoot)}`,
  ];
  return { name: "PageProgram", arity: 0, text: `PageProgram == [${fields.join(", ")}]` };
};

export const getPageDefinitions = (
  page: Page,
  entries: readonly AgentEntry[],
): CodeDefinition[] => {
  const entryOf = new Map(
    entries.flatMap((entry) => (entry.isModule ? [] : [[entry.source, entry]])),
  );
  const scripts = page.resources.filter(isScript);
  const arms = scripts.map((script, index) => {
    const entry = entryOf.get(script.source);
    return `code = ${index + 1} -> ${
      entry?.kind === "compiled"
        ? `${entry.name}(WebKnowScript(s, ${entry.fileId}))`
        : entry?.kind === "rejected"
          ? `RefuseSource(s, [refusal |-> ${getRefusalText(page, script.source, false)}], <<>>)`
          : `Assert(FALSE, "tla-ts can't parse a script of this page")`
    }`;
  });
  const codes = new Map<PageResource, number>(scripts.map((script, index) => [script, index + 1]));
  const resources = page.resources.map((resource) => {
    const headers = (resource.headers ?? []).map(
      (header) => `<<${header.map(getUnitsOf).join(", ")}>>`,
    );
    const isShown =
      isText(resource) &&
      !(
        isScript(resource) &&
        (page.node !== undefined || resource.source.length > MOST_SHOWN_UNITS)
      );
    const fields = [
      `type |-> ${getUnitsOf(resource.type)}`,
      `status |-> ${resource.status ?? 200}`,
      `statusText |-> ${resource.statusText === undefined ? "Absent" : getUnitsOf(resource.statusText)}`,
      `list |-> <<${headers.join(", ")}>>`,
      `code |-> ${codes.get(resource) ?? 0}`,
      `charset |-> ${getUnitsOf(resource.charset ?? "utf-8")}`,
      `text |-> ${isShown ? getUnitsOf(resource.source) : "Absent"}`,
      `bytes |-> ${typeof resource.source === "string" ? "Absent" : `<<${resource.source.join(", ")}>>`}`,
    ];
    return `url = ${getUnitsOf(resource.url)} -> [${fields.join(", ")}]`;
  });
  return [
    ...(page.server ?? []),
    ...(page.node === undefined ? [] : [getNodeDefinition(page.node)]),
    {
      name: "PageRunScript",
      arity: 2,
      text: `PageRunScript(s, code) ==\n  ${arms.length === 0 ? "" : `CASE ${arms.join("\n    [] ")}\n    [] OTHER -> `}Assert(FALSE, "tla-ts can't run a script the page doesn't have")`,
    },
    {
      name: "PageIsBroken",
      arity: 2,
      text: `PageIsBroken(code, text) ==
  LET key == [goal |-> "agent", source |-> text] IN
  IF code # 0 THEN code \\in {${scripts
    .flatMap((script, index) =>
      entryOf.get(script.source)?.kind === "rejected" ? [index + 1] : [],
    )
    .join(", ")}}
  ELSE IF key \\in DOMAIN AgentParses THEN ~AgentParses[key].ok ELSE FALSE`,
    },
    {
      name: "PageEvalScript",
      arity: 2,
      text: "PageEvalScript(s, x) == AgentScript(s, x.value)",
    },
    {
      name: "PageResource",
      arity: 1,
      text: `PageResource(url) ==\n  ${resources.length === 0 ? "Absent" : `CASE ${resources.join("\n    [] ")}\n    [] OTHER -> Absent`}`,
    },
    {
      name: "PageServed",
      arity: 0,
      text: `PageServed == [origin |-> ${getUnitsOf(new URL(page.url).origin)}, others |-> {${(page.origins ?? []).map(getUnitsOf).join(", ")}}]`,
    },
    {
      name: "PageDocument",
      arity: 0,
      text: `PageDocument == [type |-> ${getUnitsOf(page.type ?? "text/html")}, charset |-> ${getUnitsOf(page.charset ?? "utf-8")}, text |-> ${getUnitsOf(page.source)}]`,
    },
    {
      name: "PageHostMessage",
      arity: 0,
      text: `PageHostMessage == ${page.hostMessage === undefined ? "Absent" : getUnitsOf(page.hostMessage)}`,
    },
    {
      name: "PageRandomSeed",
      arity: 0,
      text: `PageRandomSeed == ${page.randomSeed === undefined ? "Absent" : `NumFromInt(${page.randomSeed})`}`,
    },
    {
      name: "PageUserName",
      arity: 0,
      text: `PageUserName == ${page.userFunction === undefined ? "Absent" : getUnitsOf(page.userFunction)}`,
    },
    {
      name: "PageTimeOrigin",
      arity: 0,
      text: `PageTimeOrigin == ${page.timeOrigin === undefined ? "Absent" : `<<${Math.floor(page.timeOrigin / 1_000_000)}, ${page.timeOrigin % 1_000_000}>>`}`,
    },
  ];
};
