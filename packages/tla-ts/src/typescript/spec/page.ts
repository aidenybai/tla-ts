import type { CodeDefinition } from "./code-tree";
import type { AgentEntry, LearnedSource } from "./eval-code";
import { getUnitsOf } from "./units";

export interface PageResource {
  url: string;
  type: string;
  source: string;
  /** The HTTP status that the host answers with, 200 by default. */
  status?: number;
  /** The response's headers other than its Content-Type and Content-Length. */
  headers?: readonly (readonly [string, string])[];
}

export interface Page {
  url: string;
  /** The page's HTML. */
  source: string;
  resources: readonly PageResource[];
  /** The operators of the page's server, of which PageAnswer(request, store) answers a request. */
  server?: readonly CodeDefinition[];
  /** What the messages of the engine's own errors read as, without which a page stops where it reads one. */
  hostMessage?: string;
  /** When the page opens, in ms since 1970, after which only its timers move its clock. Without it a page stops where it reads a date. */
  timeOrigin?: number;
}

export interface PageScript {
  url: string;
  source: string;
}

const isScript = (resource: PageResource) => resource.type === "text/javascript";

const getMarkupScripts = (markup: string) =>
  [...markup.replaceAll(/\r\n?/g, "\n").matchAll(/<script\b[^>]*>([^]*?)<\/script/gi)]
    .map((match) => match[1])
    .filter((source) => source.trim() !== "");

const getInlineScripts = (page: Page) =>
  [page, ...page.resources.filter((resource) => resource.type === "text/html")].flatMap(
    (document) => getMarkupScripts(document.source),
  );

/** The scripts that a page may run, which are more than those that its parser finds. */
export const getPageScripts = (page: Page): PageScript[] => [
  ...getInlineScripts(page).map((source) => ({ url: page.url, source })),
  ...page.resources.filter(isScript),
];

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
      const scopes = Array.from({ length: count }, (_value, index) => `with (arguments[${index}]) `);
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
  [page, ...page.resources.filter((resource) => resource.type === "text/html")].flatMap(
    (document) => getMarkupHandlers(document.source),
  );

/** The scripts that a page runs by their text and not by their URL. */
export const getInlineEntries = (page: Page, entries: readonly AgentEntry[]) => {
  const inline = new Set(getInlineScripts(page));
  const external = new Set(page.resources.filter(isScript).map((resource) => resource.source));
  return entries.filter((entry) => inline.has(entry.source) || !external.has(entry.source));
};

export const getPageDefinitions = (
  page: Page,
  entries: readonly AgentEntry[],
): CodeDefinition[] => {
  const entryOf = new Map(entries.map((entry) => [entry.source, entry]));
  const scripts = page.resources.filter(isScript);
  const arms = scripts.map((script, index) => {
    const entry = entryOf.get(script.source);
    return `code = ${index + 1} -> ${
      entry?.kind === "compiled"
        ? `${entry.name}(s)`
        : entry?.kind === "rejected"
          ? `ThrowError(s, "SyntaxError")`
          : `Assert(FALSE, "tla-ts can't parse a script of this page")`
    }`;
  });
  const resources = page.resources.map(
    (resource) =>
      `url = ${getUnitsOf(resource.url)} -> [type |-> ${getUnitsOf(resource.type)}, status |-> ${resource.status ?? 200}, list |-> <<${(resource.headers ?? []).map((header) => `<<${header.map(getUnitsOf).join(", ")}>>`).join(", ")}>>, code |-> ${scripts.indexOf(resource) + 1}, text |-> ${isScript(resource) ? "Absent" : getUnitsOf(resource.source)}]`,
  );
  return [
    ...(page.server ?? []),
    {
      name: "PageRunScript",
      arity: 2,
      text: `PageRunScript(s, code) ==\n  ${arms.length === 0 ? "" : `CASE ${arms.join("\n    [] ")}\n    [] OTHER -> `}Assert(FALSE, "tla-ts can't run a script the page doesn't have")`,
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
      name: "PageMarkup",
      arity: 0,
      text: `PageMarkup == ${getUnitsOf(page.source)}`,
    },
    {
      name: "PageHostMessage",
      arity: 0,
      text: `PageHostMessage == ${page.hostMessage === undefined ? "Absent" : getUnitsOf(page.hostMessage)}`,
    },
    {
      name: "PageTimeOrigin",
      arity: 0,
      text: `PageTimeOrigin == ${page.timeOrigin === undefined ? "Absent" : `<<${Math.floor(page.timeOrigin / 1_000_000)}, ${page.timeOrigin % 1_000_000}>>`}`,
    },
  ];
};
