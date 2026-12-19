import { spawnSync } from "node:child_process";
import { globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type FileDiffMetadata, parsePatchFiles } from "@pierre/diffs";
import tailwindcss from "@tailwindcss/vite";
import typescript from "@typescript/typescript6";
import react from "@vitejs/plugin-react";
import { createServer, defineConfig, type Plugin } from "vite-plus";
import { TlaConfigError } from "../tla-ts/src/errors";
import { type JsTlaRuntime, prepareHostRuntime } from "../tla-ts/src/typescript/spec/prepare";
import { BUILT_OUTPUT_LINES, getSourceLanguage, type Precompiled } from "./src/lib/compilation";
import { getLineMarks } from "./src/lib/line-marks";
import { getOutputRows } from "./src/lib/output-rows";
import { getJsTlaCompilation } from "./src/lib/js-tla";
import { compileJsTla } from "../tla-ts/src/typescript/spec/api";
import { createMemorySystem, type ProgramSystem } from "../tla-ts/src/typescript/system";
import { createHighlighter } from "./src/lib/highlighter";
import { LOGO_PATH } from "./src/lib/logo";
import { fillRoot } from "./src/lib/page-html";
import { DOCS_GROUPS, DOCS_ROUTE, DOCS_SLUGS, getDocsRoute, getDocsSlug } from "./src/lib/docs";
import { getBugReplay } from "./scripts/bug-replay";
import { BUG_CATEGORIES } from "./scripts/bug-categories";
import { NPM_BUGS, POPULARITY } from "./scripts/npm-bugs";
import { PROJECT_LOGOS } from "./scripts/project-logos";
import { NPM_FUZZ_STUDIES } from "../conformance/fuzz-studies";
import { BUGS_ROUTE, getPageFile, getShellRoute, NOT_FOUND_ROUTE } from "./src/router";
import type {
  Benchmark,
  BugListing,
  Chapter,
  CompiledExample,
  ContentBlock,
  ContentSection,
  DiffHunk,
  Source,
} from "./src/lib/site-data";

const SITE_DATA = "virtual:site-data";
const README_URL = new URL("../../README.md", import.meta.url);
const EXAMPLE_PATHS = ["./src/examples/maze.ts"];
const SNIPPETS_URL = new URL("./snippets/", import.meta.url);
const EXAMPLE_TEST = `test("the heart is safe", () => {
  move("up");
  move("up");
  move("up");
  expect(heartIsSafe()).toBe(true);
});
// ✓ 1 test passed`;
const PLAYGROUND_PATHS = [
  "./src/examples/*.{ts,tsx}",
  "../tla-ts/tests/fixtures/typescript/examples/two-phase/*.ts",
];
const BENCHMARK_ROW =
  /^\| (?:\[(?<linked>[^\]]+)\]\([^)]*\)|(?<plain>[^|[]+?)) +\|[^|]*\| +(?<tlc>[\d.]+) s \| +(?<tlaTs>[\d.]+) s \| +(?<speedup>[\d.]+×) \|$/;

const getFileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const getProgramPaths = () =>
  globSync([...EXAMPLE_PATHS, ...PLAYGROUND_PATHS], {
    cwd: fileURLToPath(new URL(".", import.meta.url)),
  }).map((path) => fileURLToPath(new URL(path, import.meta.url)));

let jsTlaRuntime: JsTlaRuntime | undefined;
const getJsTlaRuntime = () => (jsTlaRuntime ??= prepareHostRuntime(JSON.parse(getJsTlaHost())));

const compileOnJsTla = (source: string, fileName: string) =>
  getJsTlaCompilation(source, fileName, getJsTlaRuntime(), getPackageFiles());

const packSource = (source: Source, code: string) => {
  const styles: string[] = [];
  const lines = source.lines.map((tokens) => {
    const runs: [string, number][] = [];
    for (const token of tokens) {
      const style = JSON.stringify(token.style);
      const number = styles.includes(style) ? styles.indexOf(style) : styles.push(style) - 1;
      const last = runs.at(-1);
      if (last?.[1] === number) last[0] += token.content;
      else runs.push([token.content, number]);
    }
    return runs;
  });
  return `((styles) => ({ code: ${code}, lines: ${JSON.stringify(lines)}.map((line) => line.map((run) => ({ content: run[0], style: styles[run[1]] }))) }))([${styles.join(",")}])`;
};

const getExample = (
  path: string,
  highlight: Awaited<ReturnType<typeof createHighlighter>>,
): CompiledExample => {
  const innerTypescript = readFileSync(path, "utf8").trim();
  const fileName = getFileName(path);
  return {
    fileName,
    typescript: highlight(innerTypescript, getSourceLanguage(fileName)),
    test: highlight(EXAMPLE_TEST, "typescript"),
    sourceMarks: compileOnJsTla(innerTypescript, fileName).sourceMarks,
  };
};

const maskText = (text: string) =>
  text
    .replace(/[A-Za-z_]/g, "a")
    .replace(/\d/g, "0")
    .replace(/[^\sa0]/g, ".");

const getOutline = (path: string, highlight: Awaited<ReturnType<typeof createHighlighter>>) => {
  const compiled = compileOnJsTla(readFileSync(path, "utf8").trim(), getFileName(path));
  return getOutputRows({
    lines: highlight(compiled.tla, "tlaplus").lines,
    lineMarks: getLineMarks(compiled.tla.split("\n"), compiled.outputMarks),
    source: compiled.source,
    sourceMarks: compiled.sourceMarks,
    openFolds: new Set(),
    pinnedLines: new Set(),
  })
    .slice(0, BUILT_OUTPUT_LINES)
    .map((row) =>
      row.kind === "line"
        ? [row.number, ...row.tokens.map((token) => maskText(token.content))].join("\t")
        : row.kind === "comment"
          ? `\t${maskText(row.text)}`
          : `+\t${row.lineCount}`,
    )
    .join("\n");
};

const getBenchmarks = (): Benchmark[] => {
  const readme = readFileSync(README_URL, "utf8");
  const table = readme.slice(readme.indexOf("## Benchmarks")).split("\n\n")[2];
  return table.split("\n").flatMap((row) => {
    const groups = BENCHMARK_ROW.exec(row)?.groups;
    return groups
      ? [
          {
            name: groups.linked ?? groups.plain,
            tlcSeconds: Number(groups.tlc),
            tlaTsSeconds: Number(groups.tlaTs),
            speedup: groups.speedup,
          },
        ]
      : [];
  });
};

const PROMPT = /```text\n(?<prompt>[\s\S]*?)\n```/;

const REFERENCE_TITLES = ["CLI"];
const CONTENT_BLOCK =
  /^```(?<language>\w+)\n(?<code>[\s\S]*?)\n```$|^### (?<heading>.+)$|(?<table>(?:^\|.*\n?)+)|(?<list>(?:^(?:- |\d+\. ).*\n?)+)|^(?<paragraph>[^#\n].*)$/gm;
const CODE_LANGUAGES = new Map<string, "typescript" | "tsx" | "tlaplus" | "text">([
  ["ts", "typescript"],
  ["tsx", "tsx"],
  ["tla", "tlaplus"],
  ["text", "text"],
]);
const LIST_MARK = /^(?:- |\d+\. )/;

const getCells = (row: string) =>
  row
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());

const getPatchFiles = (patch: string) =>
  parsePatchFiles(patch.replaceAll(/^$/gm, " "), undefined, true).flatMap((entry) => entry.files);

const getDiff = (
  file: FileDiffMetadata,
  highlight: Awaited<ReturnType<typeof createHighlighter>>,
): ContentBlock => {
  const indent = Math.min(
    ...[...file.deletionLines, ...file.additionLines]
      .map((line) => line.search(/\S/))
      .filter((column) => column >= 0),
  );
  const getTokens = (lines: string[], start: number, count: number) =>
    highlight(
      lines
        .slice(start, start + count)
        .map((line) => line.slice(indent).trimEnd())
        .join("\n"),
      "typescript",
    ).lines;
  return {
    kind: "diff",
    path: file.name.replace(/^b\//, ""),
    hunks: file.hunks.map((hunk) => {
      const before = getTokens(file.deletionLines, hunk.deletionLineIndex, hunk.deletionCount);
      const after = getTokens(file.additionLines, hunk.additionLineIndex, hunk.additionCount);
      const getLines = (
        kind: "addition" | "deletion" | "context",
        start: number,
        count: number,
      ) => {
        const isDeletion = kind === "deletion";
        const offset = start - (isDeletion ? hunk.deletionLineIndex : hunk.additionLineIndex);
        return Array.from({ length: count }, (_line, index) => ({
          kind,
          number: (isDeletion ? hunk.deletionStart : hunk.additionStart) + offset + index,
          tokens: (isDeletion ? before : after)[offset + index],
        }));
      };
      const lines: DiffHunk["lines"] = [];
      const additions: DiffHunk["lines"] = [];
      for (const part of hunk.hunkContent) {
        if (part.type === "change") {
          lines.push(...getLines("deletion", part.deletionLineIndex, part.deletions));
          additions.push(...getLines("addition", part.additionLineIndex, part.additions));
          continue;
        }
        lines.push(...additions, ...getLines("context", part.additionLineIndex, part.lines));
        additions.length = 0;
      }
      lines.push(...additions);
      const end = lines.findLastIndex(
        (line) => line.kind !== "context" || line.tokens.some((token) => token.content.trim()),
      );
      return { lines: lines.slice(0, end + 1) };
    }),
  };
};

const plainHighlight = (code: string): Source => ({
  code,
  lines: code.split("\n").map((line) => [{ content: line, style: {} }]),
});

const FUZZ_SLUGS = new Set(NPM_FUZZ_STUDIES.map((study) => study.slug));

const getBlocks = (body: string, highlight: Awaited<ReturnType<typeof createHighlighter>>) =>
  [...body.matchAll(CONTENT_BLOCK)].flatMap((match): ContentBlock | ContentBlock[] => {
    const groups = match.groups ?? {};
    if (groups.language === "diff")
      return getPatchFiles(groups.code).map((file) => getDiff(file, highlight));
    if (groups.code !== undefined) {
      return {
        kind: "code",
        source: highlight(groups.code, CODE_LANGUAGES.get(groups.language) ?? "shellscript"),
      };
    }
    if (groups.heading !== undefined) return { kind: "heading", text: groups.heading };
    if (groups.list !== undefined) {
      const items = groups.list.trim().split("\n");
      return {
        kind: "list",
        isOrdered: !items[0].startsWith("- "),
        items: items.map((item) => item.replace(LIST_MARK, "")),
      };
    }
    if (groups.table === undefined) return { kind: "paragraph", text: groups.paragraph };
    const rows = groups.table.trim().split("\n").map(getCells);
    return { kind: "table", header: rows[0], rows: rows.slice(2) };
  });

const getReference = (
  highlight: Awaited<ReturnType<typeof createHighlighter>>,
): ContentSection[] => {
  const readme = readFileSync(README_URL, "utf8");
  return REFERENCE_TITLES.map((title) => {
    const start = readme.indexOf(`## ${title}\n`);
    return {
      title,
      blocks: getBlocks(
        readme.slice(readme.indexOf("\n", start), readme.indexOf("\n## ", start)),
        highlight,
      ),
    };
  });
};

const getSnippets = (highlight: Awaited<ReturnType<typeof createHighlighter>>) =>
  Object.fromEntries(
    readdirSync(SNIPPETS_URL).map((fileName) => [
      fileName,
      highlight(
        readFileSync(new URL(fileName, SNIPPETS_URL), "utf8").trimEnd(),
        fileName.endsWith(".ts.txt") ? "typescript" : "text",
      ),
    ]),
  );

const ORIGIN = "https://tla-ts.com";
const DOCS = "virtual:docs";
const DOCS_URL = new URL("./docs/", import.meta.url);
const CHAPTER = /^# (?<title>.+)\n\n(?<summary>.+)\n(?<body>[\s\S]*)$/;

const BUGS_MODULE = "virtual:bugs";
const BUGS_URL = new URL("./bugs/", import.meta.url);
const FEATURED_BUGS = [
  { slug: "t3code", project: "t3code", name: "t3code" },
  { slug: "effect", project: "Effect", name: "effect" },
  { slug: "solid", project: "SolidJS", name: "solid-js" },
  { slug: "ink", project: "Ink", name: "ink" },
  {
    slug: "typescript",
    project: "TypeScript",
    name: "typescript",
    file: "packages/typescript/src/api/path.ts",
  },
  { slug: "nextjs-cookie-matcher", project: "Next.js", name: "next" },
  { slug: "nextjs-image-cache", project: "Next.js", name: "next" },
  { slug: "nextjs-avif-memory", project: "Next.js", name: "next" },
  { slug: "nextjs-edge-undici", project: "Next.js", name: "next" },
  { slug: "nextjs-cookie-crlf", project: "Next.js", name: "next" },
  { slug: "nextjs-cookie-name", project: "Next.js", name: "next" },
  { slug: "nextjs-cookie-presence", project: "Next.js", name: "next" },
  { slug: "nextjs-image-redirect", project: "Next.js", name: "next" },
  { slug: "nextjs-image-local-redirect", project: "Next.js", name: "next" },
  { slug: "nextjs-image-key-collision", project: "Next.js", name: "next" },
  { slug: "nextjs-remote-pattern-port", project: "Next.js", name: "next" },
  { slug: "nextjs-csrf-origin-matcher", project: "Next.js", name: "next" },
  { slug: "nextjs-image-backslash", project: "Next.js", name: "next" },
  { slug: "nextjs-cookie-quoted", project: "Next.js", name: "next" },
  { slug: "nextjs-setcookie-roundtrip", project: "Next.js", name: "next" },
  { slug: "nextjs-cookie-prototype", project: "Next.js", name: "next" },
  { slug: "node-dual-framing", project: "Node.js", name: "node" },
  { slug: "react-flight-order", project: "React", name: "react" },
  { slug: "react-deep-argument", project: "React", name: "react" },
  { slug: "vite-css-import-fs-bypass", project: "Vite", name: "vite" },
  { slug: "superagent-duplicate-domain-cookie", project: "superagent", name: "superagent" },
  { slug: "cookiejar-domain-boundary", project: "cookiejar", name: "cookiejar" },
  { slug: "url-parse-host", project: "url-parse", name: "url-parse" },
  { slug: "node-fetch-redirect-port", project: "node-fetch", name: "node-fetch" },
  { slug: "formidable-upload-prefix", project: "formidable", name: "formidable" },
  { slug: "netmask-malformed-cidr", project: "netmask", name: "netmask" },
  { slug: "superagent-public-suffix", project: "superagent", name: "superagent" },
  { slug: "jsrsasign-jwt-temporal-types", project: "jsrsasign", name: "jsrsasign" },
  { slug: "jsrsasign-jwt-audience-string", project: "jsrsasign", name: "jsrsasign" },
  { slug: "jsrsasign-jwt-audience-type", project: "jsrsasign", name: "jsrsasign" },
  { slug: "ldapjs-dn-backslash-collision", project: "@ldapjs/dn", name: "@ldapjs/dn" },
  { slug: "ldapjs-dn-trim-escaped-space", project: "@ldapjs/dn", name: "@ldapjs/dn" },
  { slug: "ldapjs-filter-four-byte-utf8", project: "@ldapjs/filter", name: "@ldapjs/filter" },
  { slug: "sax-duplicate-attribute", project: "sax", name: "sax" },
  { slug: "xss-single-quoted-attribute", project: "js-xss", name: "js-xss" },
  { slug: "jmespath-merge-prototype", project: "jmespath", name: "jmespath" },
  { slug: "jsonpath-plus-safe-regex", project: "jsonpath-plus", name: "jsonpath-plus" },
  { slug: "micromark-emphasis-quadratic", project: "micromark", name: "micromark" },
  { slug: "micromark-list-quadratic", project: "micromark", name: "micromark" },
  { slug: "cheerio-many-attributes", project: "cheerio", name: "cheerio" },
  { slug: "nextjs-cookie-attributes", project: "Next.js", name: "next" },
  { slug: "nextjs-invocation-id", project: "Next.js", name: "next" },
  { slug: "nextjs-revalidatetag-cache", project: "Next.js", name: "next" },
  { slug: "vite-symlink-fs-escape", project: "Vite", name: "vite" },
  { slug: "vite-preview-dotfiles", project: "Vite", name: "vite" },
  { slug: "t3code-terminal-tabs", project: "t3code", name: "t3code" },
  { slug: "t3code-terminal-graphemes", project: "t3code", name: "t3code" },
  { slug: "t3code-terminal-cost", project: "t3code", name: "t3code" },
  { slug: "t3code-terminal-csi", project: "t3code", name: "t3code" },
  { slug: "t3code-asset-dotdot", project: "t3code", name: "t3code" },
  { slug: "t3code-browser-session-origin", project: "t3code", name: "t3code" },
  { slug: "directus-numeric-token", project: "Directus", name: "directus" },
  { slug: "vite-ws-invalidate-crash", project: "Vite", name: "vite" },
  { slug: "nextjs-action-forwarded-draft-cache", project: "Next.js", name: "nextjs" },
  { slug: "simple-git-config-dash-bypass", project: "simple-git", name: "simple-git" },
  { slug: "auggie-folder-trust-bypass", project: "Auggie", name: "auggie" },
  { slug: "browserless-page-route-rce", project: "Browserless", name: "browserless" },
  { slug: "edge-runtime-vm-escape", project: "Edge Runtime", name: "edge-runtime" },
  { slug: "crush-project-config-rce", project: "Crush", name: "crush" },
  { slug: "droid-folder-trust-bypass", project: "Factory Droid", name: "droid" },
  { slug: "amp-project-plugin-rce", project: "Amp", name: "amp" },
  { slug: "goose-project-plugin-hook-rce", project: "Goose", name: "goose" },
  { slug: "qwen-mcp-server-command-rce", project: "Qwen Code", name: "qwen-code" },
  { slug: "container-exec-mcp-rce", project: "container-exec-mcp", name: "container-exec-mcp" },
  {
    slug: "puppeteer-service-sandbox-rce",
    project: "puppeteer-service",
    name: "puppeteer-service",
  },
  { slug: "sandboxjs-global-replacement-escape", project: "SandboxJS", name: "@nyariv/sandboxjs" },
  { slug: "sequelize-bulk-insert-rce", project: "Sequelize", name: "sequelize" },
  {
    slug: "agent-infra-mcp-commands-rce",
    project: "@agent-infra/mcp-server-commands",
    name: "@agent-infra/mcp-server-commands",
  },
  { slug: "whistle-plugin-install-rce", project: "Whistle", name: "whistle" },
  { slug: "portkey-gateway-ssrf", project: "Portkey Gateway", name: "@portkey-ai/gateway" },
  {
    slug: "mcp-framework-top-level-auth-bypass",
    project: "mcp-framework",
    name: "mcp-framework",
  },
  {
    slug: "ffmpeg-worker-auth-bypass-rce",
    project: "@quinninc/ffmpeg-worker",
    name: "@quinninc/ffmpeg-worker",
  },
  { slug: "ffmpeg-server-playlist-rce", project: "ffmpeg-server", name: "ffmpeg-server" },
  { slug: "pdfsnag-option-command-injection", project: "pdfsnag", name: "pdfsnag" },
  {
    slug: "vamhi-code-runner-pty-rce",
    project: "vamhi-code-runner",
    name: "vamhi-code-runner",
  },
  {
    slug: "youtube-dl-server-options-command-injection",
    project: "youtube-dl-server",
    name: "youtube-dl-server",
  },
  { slug: "mastra-agent-builder-rce", project: "Mastra", name: "mastra" },
  { slug: "mountebank-jsonpath-predicate-rce", project: "Mountebank", name: "@mbtest/mountebank" },
  {
    slug: "better-auth-default-secret-admin-takeover",
    project: "Better Auth",
    name: "better-auth",
  },
  {
    slug: "orquesta-agent-token-shell-injection",
    project: "orquesta-agent",
    name: "orquesta-agent",
  },
  { slug: "filecat-default-admin-workflow-rce", project: "FileCat", name: "filecat" },
  { slug: "cliz-web-terminal-default-shell", project: "@cliz/web-terminal", name: "web-terminal" },
  { slug: "webtun-default-shell-files", project: "WebTun", name: "webtun" },
  { slug: "plmbr-webterm-default-pty", project: "@plmbr/webterm", name: "webterm" },
  {
    slug: "web-terminal-server-default-shell",
    project: "web-terminal-server",
    name: "web-terminal-server",
  },
  { slug: "dbgate-default-anonymous-duckdb-rce", project: "DbGate", name: "dbgate" },
  { slug: "react-native-inspector-origin-bypass", project: "React Native", name: "react-native" },
  { slug: "zigbee2mqtt-onboarding-zip-rce", project: "Zigbee2MQTT", name: "zigbee2mqtt" },
  { slug: "zigbee2mqtt-frontend-ws-converter-rce", project: "Zigbee2MQTT", name: "zigbee2mqtt" },
  {
    slug: "seepine-mcp-terminal-http-rce",
    project: "@seepine/mcp-terminal",
    name: "seepine-mcp-terminal",
  },
  { slug: "yarn-dotdot-dependency-root-overwrite-rce", project: "Yarn", name: "yarn" },
  { slug: "npm-ignore-scripts-extension-bypass", project: "npm", name: "npm" },
  { slug: "sbot-unauth-wildcard-pty-rce", project: "@qingfeng346/sbot", name: "sbot" },
  {
    slug: "cloudflare-isolator-unauth-execute-rce",
    project: "@sandboxxjs/cloudflare-isolator",
    name: "cloudflare-isolator",
  },
  {
    slug: "webclaw-dashboard-default-credentials",
    project: "webclaw-dashboard-server",
    name: "webclaw",
  },
  { slug: "flowise-tts-body-credential-bypass", project: "flowise", name: "flowise" },
  {
    slug: "ioredis-uppercase-rediss-plaintext",
    project: "ioredis",
    name: "ioredis",
  },
  {
    slug: "node-redis-resp3-username-auth-bypass",
    project: "@redis/client",
    name: "@redis/client",
  },
  {
    slug: "nunjucks-compile-is-code-injection",
    project: "Nunjucks",
    name: "nunjucks",
  },
  {
    slug: "audiobookshelf-logout-json-cookie-crash",
    project: "Audiobookshelf",
    name: "audiobookshelf",
  },
  {
    slug: "better-auth-host-header-reset-poisoning",
    project: "Better Auth",
    name: "better-auth",
  },
  {
    slug: "better-auth-admin-field-authority-escalation",
    project: "Better Auth",
    name: "better-auth",
  },
  {
    slug: "iodine-ide-unauth-ws-terminal-rce",
    project: "Iodine",
    name: "iodine-ide",
  },
  {
    slug: "n8n-instance-ai-sandbox-key-exfil",
    project: "n8n",
    name: "n8n",
  },
  {
    slug: "eta-symlink-views-bypass",
    project: "Eta",
    name: "eta",
  },
  {
    slug: "mjml-modifier-css-breakout",
    project: "MJML",
    name: "mjml",
  },
  {
    slug: "gitea-issue-template-private-code-read",
    project: "Gitea",
    name: "gitea",
  },
  {
    slug: "gitea-org-deletion-oauth2-survives",
    project: "Gitea",
    name: "gitea",
  },
  {
    slug: "mqtt-reserved-name-map-bugs",
    project: "MQTT.js",
    name: "mqtt",
  },
  {
    slug: "agent-zero-v3-unauth-root-rce",
    project: "Agent Zero",
    name: "agent-zero",
  },
  {
    slug: "dify-draft-secret-env-plaintext",
    project: "Dify",
    name: "dify",
  },
  {
    slug: "waha-mcp-api-call-ssrf",
    project: "WAHA",
    name: "waha",
  },
  {
    slug: "connect-node-invalid-host-crash",
    project: "@connectrpc/connect-node",
    name: "connect-node",
  },
  {
    slug: "pdfkit-font-postscript-name-injection",
    project: "PDFKit",
    name: "pdfkit",
  },
  {
    slug: "keycloak-required-action-consent-bypass",
    project: "Keycloak",
    name: "keycloak",
  },
  {
    slug: "keycloak-vault-idp-secret-leak",
    project: "Keycloak",
    name: "keycloak",
  },
  {
    slug: "weaviate-named-vector-path-deletion",
    project: "Weaviate",
    name: "weaviate",
  },
  {
    slug: "beszel-oauth-role-modifier-escalation",
    project: "Beszel",
    name: "beszel",
  },
  {
    slug: "nodemailer-recipient-domain-divergence",
    project: "Nodemailer",
    name: "nodemailer",
  },
  {
    slug: "dompurify-selectedcontent-mirror-xss",
    project: "DOMPurify",
    name: "dompurify",
  },
  {
    slug: "lit-ssr-style-breakout-xss",
    project: "@lit-labs/ssr",
    name: "lit-ssr",
  },
  {
    slug: "ejs-filename-sourceurl-code-injection",
    project: "EJS",
    name: "ejs",
  },
  {
    slug: "roundcube-modcss-dns-ssrf",
    project: "Roundcube",
    name: "roundcube",
  },
  {
    slug: "mailsplit-leaf-boundary-truncation",
    project: "@zone-eu/mailsplit",
    name: "mailsplit",
  },
  {
    slug: "protobufjs-option-path-inherited-write",
    project: "protobufjs",
    name: "protobufjs",
  },
  {
    slug: "caddy-opaque-target-path-guard-bypass",
    project: "Caddy",
    name: "caddy",
  },
  {
    slug: "lightningcss-crafted-css-native-crash",
    project: "Lightning CSS",
    name: "lightningcss",
  },
  {
    slug: "csv-parse-duplicate-column-quadratic",
    project: "csv-parse",
    name: "csv-parse",
  },
];
const FEATURED_FILES = new Set(
  FEATURED_BUGS.flatMap((bug) => ("file" in bug ? [`${bug.project}:${bug.file}`] : [])),
);
const LISTED_NPM_BUGS = [
  ...Map.groupBy(
    [...NPM_BUGS].filter((entry) => !entry[1].isFixed),
    (entry) =>
      entry[1].proof || BUG_CATEGORIES.has(entry[0])
        ? entry[0]
        : `${entry[1].project}:${entry[1].file}`,
  ),
].flatMap((group) => (FEATURED_FILES.has(group[0]) ? [] : [group[1][0]]));
const BUG_PATHS = FEATURED_BUGS.map((bug) => fileURLToPath(new URL(`${bug.slug}.md`, BUGS_URL)));
const BUG_SLUGS = [...FEATURED_BUGS.map((bug) => bug.slug), ...NPM_BUGS.keys()];

const readChapter = (slug: string, directory: URL) => {
  const study = directory === BUGS_URL ? NPM_BUGS.get(slug) : undefined;
  if (study) return study;
  const groups = CHAPTER.exec(readFileSync(new URL(`${slug}.md`, directory), "utf8"))?.groups;
  if (!groups) throw new Error(`${slug}.md needs a title and a summary`);
  return groups;
};

const getBugListing = (
  bug: Pick<BugListing, "slug" | "project"> & Partial<Pick<BugListing, "downloads" | "stars">>,
): BugListing => {
  const chapter = readChapter(bug.slug, BUGS_URL);
  const patch = [...chapter.body.matchAll(CONTENT_BLOCK)].find(
    (block) => block.groups?.language === "diff",
  )?.groups?.code;
  if (!patch) throw new TlaConfigError(`${bug.slug} needs a proposed patch`);
  const hunks = getPatchFiles(patch).flatMap((file) => file.hunks);
  return {
    ...bug,
    category: NPM_BUGS.get(bug.slug)?.category ?? BUG_CATEGORIES.get(bug.slug) ?? "correctness",
    downloads: bug.downloads ?? 0,
    stars: bug.stars ?? 0,
    title: chapter.title,
    summary: chapter.summary,
    additions: hunks.reduce((count, hunk) => count + hunk.additionLines, 0),
    deletions: hunks.reduce((count, hunk) => count + hunk.deletionLines, 0),
  };
};

const getChapter = (
  slug: string,
  directory: URL,
  highlight: Awaited<ReturnType<typeof createHighlighter>>,
): Chapter => {
  const chapter = readChapter(slug, directory);
  const parts = `\n${chapter.body}`.split(/\n## /);
  return {
    title: chapter.title,
    summary: chapter.summary,
    blocks: getBlocks(parts[0], highlight),
    sections: parts.slice(1).map((part) => ({
      title: part.slice(0, part.indexOf("\n")),
      blocks: getBlocks(part.slice(part.indexOf("\n")), highlight),
    })),
  };
};

const DOCS_LINK = /\]\((?<route>\/docs(?:\/[a-z-]+)?)(?<hash>#[^)]*)?\)/g;

const getChapterFile = (slug: string) => `${getDocsRoute(slug).slice(1)}.md`;

const getLlms = () =>
  readFileSync(new URL("./llms.txt", import.meta.url), "utf8").replace(
    "%DOCS%",
    DOCS_GROUPS.map(
      (group) =>
        `### ${group.title}\n\n${group.slugs
          .map((slug) => {
            const chapter = readChapter(slug, DOCS_URL);
            return `- [${chapter.title}](${ORIGIN}/${getChapterFile(slug)}): ${chapter.summary}`;
          })
          .join("\n")}`,
    ).join("\n\n"),
  );

const docs = (): Plugin => ({
  name: "docs",
  resolveId: (id) => (id === DOCS ? `\0${DOCS}` : undefined),
  async load(id) {
    if (id !== `\0${DOCS}`) return undefined;
    for (const slug of DOCS_SLUGS)
      this.addWatchFile(fileURLToPath(new URL(`${slug}.md`, DOCS_URL)));
    const highlight = await createHighlighter();
    return `export const chapters = ${JSON.stringify(
      Object.fromEntries(DOCS_SLUGS.map((slug) => [slug, getChapter(slug, DOCS_URL, highlight)])),
    )};`;
  },
});

const getBugSections = (slug: string, highlight: Awaited<ReturnType<typeof createHighlighter>>) => {
  const chapter = getChapter(slug, BUGS_URL, FUZZ_SLUGS.has(slug) ? plainHighlight : highlight);
  const blocks = chapter.sections.find((section) => section.title === "The model")?.blocks;
  const model = blocks?.findLast((block) => block.kind === "code");
  const log = chapter.sections
    .find((section) => section.title === "What TLA-ts found")
    ?.blocks.find((block) => block.kind === "code");
  if (!blocks || !model || !log) throw new TlaConfigError(`${slug} needs a model and a trace`);
  const replay = getBugReplay(slug, log.source.code, NPM_BUGS.get(slug)?.proof);
  blocks[blocks.indexOf(model)] = {
    kind: "model",
    typescript: model.source,
    tla: highlight(replay.tla, "tlaplus"),
    trace: replay.trace,
  };
  return chapter.sections;
};

const BUG_SECTIONS_URL = /^\/bugs\/(?<slug>[^/?#]+)\.json(?:[?#].*)?$/;

const bugs = (): Plugin => ({
  name: "bugs",
  resolveId: (id) => (id === BUGS_MODULE ? `\0${BUGS_MODULE}` : undefined),
  load(id) {
    if (id !== `\0${BUGS_MODULE}`) return undefined;
    const listings = LISTED_NPM_BUGS.map((entry) =>
      getBugListing({
        slug: entry[0],
        project: entry[1].project,
        downloads: entry[1].downloads,
        stars: entry[1].stars,
      }),
    );
    const logos = Object.fromEntries(
      [...PROJECT_LOGOS].filter((logo) => listings.some((bug) => bug.project === logo[0])),
    );
    return `const logos = ${JSON.stringify(logos)};\nexport const npmBugs = ${JSON.stringify(listings)}.map((bug) => ({ ...bug, logo: logos[bug.project] }));`;
  },
  configureServer(server) {
    const highlighter = createHighlighter();
    server.middlewares.use(async (request, response, next) => {
      const slug = BUG_SECTIONS_URL.exec(request.url ?? "")?.groups?.slug;
      if (slug === undefined || !BUG_SLUGS.includes(slug)) return next();
      response.setHeader("Content-Type", "application/json; charset=utf-8");
      response.end(JSON.stringify(getBugSections(slug, await highlighter)));
    });
  },
});

const siteData = (): Plugin => ({
  name: "site-data",
  resolveId: (id) => (id === SITE_DATA ? `\0${SITE_DATA}` : undefined),
  async load(id) {
    if (id !== `\0${SITE_DATA}`) return undefined;
    const paths = EXAMPLE_PATHS.map((path) => fileURLToPath(new URL(path, import.meta.url)));
    for (const path of [...paths, fileURLToPath(README_URL), ...BUG_PATHS]) this.addWatchFile(path);
    const highlight = await createHighlighter();
    return [
      `export const examples = ${JSON.stringify(paths.map((path) => getExample(path, highlight)))};`,
      `export const bugsHead = ${JSON.stringify(BUGS_HEAD)};`,
      `export const featuredBugs = ${JSON.stringify(FEATURED_BUGS.map((bug) => ({ ...getBugListing({ slug: bug.slug, project: bug.project, ...POPULARITY[bug.name] }), logo: PROJECT_LOGOS.get(bug.project) })))};`,
      `export const npmBugCount = ${LISTED_NPM_BUGS.length};`,
      `export const benchmarks = ${JSON.stringify(getBenchmarks())};`,
      `export const prompt = ${JSON.stringify(PROMPT.exec(readFileSync(README_URL, "utf8"))?.groups?.prompt)};`,
      `export const install = ${JSON.stringify(highlight("npm install tla", "shellscript"))};`,
      `export const reference = ${JSON.stringify(getReference(highlight))};`,
      `export const snippets = ${JSON.stringify(getSnippets(highlight))};`,
    ].join("\n");
  },
});

const OUTLINES = "virtual:outlines";

const outlines = (): Plugin => ({
  name: "outlines",
  resolveId: (id) => (id === OUTLINES ? `\0${OUTLINES}` : undefined),
  async load(id) {
    if (id !== `\0${OUTLINES}`) return undefined;
    const highlight = await createHighlighter();
    const paths = getProgramPaths();
    for (const path of paths) this.addWatchFile(path);
    return `export default ${JSON.stringify(
      Object.fromEntries(paths.map((path) => [getFileName(path), getOutline(path, highlight)])),
    )};`;
  },
});

const JS_TLA_DIRECTORY = fileURLToPath(new URL("../tla-ts/ecmascript", import.meta.url));

const JS_TLA_HOST = "js-tla-host.json";

const recordJsTlaHost = () => {
  const directory = fileURLToPath(new URL("./node_modules/.js-tla-host/", import.meta.url));
  const steps = [
    [
      "bun",
      "build",
      fileURLToPath(new URL("../tla-ts/scripts/js-tla-host.ts", import.meta.url)),
      "--target=node",
      "--packages=external",
      "--outfile",
      join(directory, "js-tla-host.js"),
    ],
    [
      "node",
      "--stack-size=4000",
      join(directory, "js-tla-host.js"),
      JS_TLA_DIRECTORY,
      join(directory, JS_TLA_HOST),
    ],
  ];
  for (const step of steps) {
    const result = spawnSync(step[0], step.slice(1), { stdio: "inherit" });
    if (result.status !== 0) throw new Error(`${step.join(" ")} exited with ${result.status}`);
  }
  process.env[RECORDED_HOST] = join(directory, JS_TLA_HOST);
  return readFileSync(join(directory, JS_TLA_HOST), "utf8");
};

const RECORDED_HOST = "TLA_TS_JS_TLA_HOST";

let jsTlaHost: string | undefined;
const getJsTlaHost = () => {
  const recorded = process.env[RECORDED_HOST];
  jsTlaHost ??= recorded === undefined ? recordJsTlaHost() : readFileSync(recorded, "utf8");
  return jsTlaHost;
};

const hostFile = (): Plugin => ({
  name: "js-tla-host",
  configureServer(server) {
    server.middlewares.use(`/${JS_TLA_HOST}`, (_request, response) => {
      response.setHeader("Content-Type", "application/json");
      response.end(getJsTlaHost());
    });
  },
  generateBundle() {
    this.emitFile({ type: "asset", fileName: JS_TLA_HOST, source: getJsTlaHost() });
  },
});

const COMPILATIONS = "virtual:compilations";
const COMPILATION = "virtual:compilation/";
const INITIAL_COMPILATION = "virtual:initial-compilation";
const INITIAL_FILE_NAME = "likes.ts";

const getCompilationId = (fileName: string) =>
  fileName === INITIAL_FILE_NAME ? INITIAL_COMPILATION : COMPILATION + fileName;

const compilations = (): Plugin => ({
  name: "compilations",
  resolveId: (id) =>
    id === COMPILATIONS || id === INITIAL_COMPILATION || id.startsWith(COMPILATION)
      ? `\0${id}`
      : undefined,
  async load(id) {
    if (!id.startsWith("\0virtual:compilation") && id !== `\0${INITIAL_COMPILATION}`) {
      return undefined;
    }
    const paths = getProgramPaths();
    if (id === `\0${COMPILATIONS}`) {
      return `export const compilations = {${paths
        .map(getFileName)
        .map(
          (fileName) =>
            `${JSON.stringify(fileName)}: () => import(${JSON.stringify(getCompilationId(fileName))}).then((loaded) => loaded.default)`,
        )
        .join(",")}};`;
    }
    const path = paths.find((found) => `\0${getCompilationId(getFileName(found))}` === id);
    if (path === undefined) return undefined;
    this.addWatchFile(path);
    const highlight = await createHighlighter();
    const source = readFileSync(path, "utf8").trim();
    const compilation = compileOnJsTla(source, getFileName(path));
    const built: Omit<Precompiled, "tla"> = {
      fileName: getFileName(path),
      source,
      typescript: highlight(source, getSourceLanguage(getFileName(path))).lines,
      compilation,
    };
    return `const built = ${JSON.stringify(built)};\nexport default { ...built, tla: ${packSource(highlight(compilation.tla, "tlaplus"), "built.compilation.tla")} };`;
  },
});

const PACKAGES = ["react", "react-dom"];

const PACKAGE_FILES = "virtual:package-files";

const getEveryPackageFile = () =>
  new Map(
    PACKAGES.flatMap((name) => {
      const directory = fileURLToPath(new URL(`./node_modules/${name}/`, import.meta.url));
      return globSync("**/*", { cwd: directory, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => {
          const path = join(entry.parentPath, entry.name);
          return [
            `/node_modules/${name}/${path.slice(directory.length)}`,
            readFileSync(path, "utf8"),
          ] as const;
        });
    }),
  );

const readPackageFiles = () => {
  const files = getEveryPackageFile();
  const read = new Set<string>();
  const programs = getProgramPaths().map((path) => ({
    source: readFileSync(path, "utf8").trim(),
    fileName: getFileName(path),
  }));
  const getCode = (
    program: (typeof programs)[number],
    passed: ReadonlyMap<string, string>,
    system?: ProgramSystem,
  ) => {
    const compiled = compileJsTla({ ...program, files: passed }, getJsTlaRuntime(), { system });
    return `${compiled.config}\n${compiled.loadModule("ProgramCode")}`;
  };
  const codes = programs.map((program) => {
    const system = createMemorySystem(files, program);
    return getCode(program, files, {
      ...system,
      readFile: (path) => {
        const text = system.readFile(path);
        if (text !== undefined) read.add(system.resolvePath(path));
        return text;
      },
      fileExists: (path) => {
        const isFound = system.fileExists(path);
        if (isFound) read.add(system.resolvePath(path));
        return isFound;
      },
    });
  });
  const loaded = new Map([...files].filter((file) => read.has(file[0])));
  for (let index = 0; index < programs.length; index++) {
    const program = programs[index];

    if (getCode(program, loaded) !== codes[index]) {
      throw new Error(`${program.fileName} compiles otherwise on the package files that it reads`);
    }
  }
  return loaded;
};

let packageFileMap: Map<string, string> | undefined;
const getPackageFiles = () => (packageFileMap ??= readPackageFiles());

const packageFiles = (): Plugin => ({
  name: "package-files",
  resolveId: (id) => (id === PACKAGE_FILES ? `\0${PACKAGE_FILES}` : undefined),
  load: (id) =>
    id === `\0${PACKAGE_FILES}`
      ? `export default new Map(${JSON.stringify([...getPackageFiles()])});`
      : undefined,
});

const TYPESCRIPT_LIBRARIES = "virtual:typescript-libraries";

const getLibraries = (directory: string) =>
  new Map(
    readdirSync(directory)
      .filter((fileName) => /^lib\..*\.d\.ts$/.test(fileName))
      .sort()
      .map((fileName) => [fileName, readFileSync(join(directory, fileName), "utf8")]),
  );

const typescriptLibraries = (): Plugin => ({
  name: "typescript-libraries",
  resolveId: (id) => (id === TYPESCRIPT_LIBRARIES ? `\0${TYPESCRIPT_LIBRARIES}` : undefined),
  load: (id) =>
    id === `\0${TYPESCRIPT_LIBRARIES}`
      ? `export default new Map(${JSON.stringify([
          ...getLibraries(dirname(typescript.getDefaultLibFilePath({}))),
        ])});`
      : undefined,
});

const LOGO_FILES = {
  "favicon.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 11 11" shape-rendering="crispEdges"><style>path{fill:#21201c}@media(prefers-color-scheme:dark){path{fill:#eeeeec}}</style><path d="${LOGO_PATH}"/></svg>\n`,
  "logo-light.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 11" shape-rendering="crispEdges"><path fill="#21201c" d="${LOGO_PATH}"/></svg>\n`,
  "logo-dark.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 11" shape-rendering="crispEdges"><path fill="#eeeeec" d="${LOGO_PATH}"/></svg>\n`,
};

const logoFiles = (): Plugin => ({
  name: "logo-files",
  buildStart() {
    for (const [fileName, contents] of Object.entries(LOGO_FILES)) {
      writeFileSync(new URL(`./public/${fileName}`, import.meta.url), contents);
    }
  },
});

const SHELL_ROUTES = [DOCS_ROUTE, BUGS_ROUTE];
const ROUTES = ["/playground", "/blog", ...SHELL_ROUTES];
const CHAPTER_ROUTES = [
  ...DOCS_SLUGS.slice(1).map(getDocsRoute),
  ...BUG_SLUGS.map((slug) => `${BUGS_ROUTE}/${slug}`),
];
const PAGE_TITLE = "%PAGE_TITLE%";
const PAGE_SUMMARY = "%PAGE_SUMMARY%";
const PAGE_PATH = "%PAGE_PATH%";
const BUGS_HEAD = {
  title: "Bugs found",
  summary: "TLA-ts found these bugs in JavaScript and TypeScript projects.",
};

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

const fillHead = (html: string, route: string) => {
  const chapter =
    route === BUGS_ROUTE
      ? BUGS_HEAD
      : getShellRoute(route) === BUGS_ROUTE
        ? readChapter(route.slice(BUGS_ROUTE.length + 1), BUGS_URL)
        : readChapter(getDocsSlug(route), DOCS_URL);
  return html
    .replaceAll(PAGE_TITLE, () => escapeHtml(chapter.title))
    .replaceAll(PAGE_SUMMARY, () => escapeHtml(chapter.summary.replaceAll("`", "")))
    .replaceAll(PAGE_PATH, () => route);
};

const loadPrerender = async () => {
  const server = await createServer({
    server: { middlewareMode: true },
    appType: "custom",
    cacheDir: "node_modules/.vite-prerender",
  });
  const prerender = await server.ssrLoadModule("/src/prerender.tsx");
  await server.close();
  return prerender;
};
const STYLESHEET = /<link rel="stylesheet"[^>]*href="\/([^"]+\.css)"[^>]*>/;
const PRELOADED_FONTS = ["schola.woff2", "inter.woff2", "open-mono.woff2"];
const PRELOADED_ROUTE_FONTS = new Map([["/blog", ["schola-italic.woff2"]]]);

const VERSION_FILE = "version.txt";

const getVersion = () =>
  `${JSON.parse(readFileSync(new URL("../tla-ts/package.json", import.meta.url), "utf8")).version}\n`;

const shells = new Map<string, string>();

const pages = (): Plugin => ({
  name: "pages",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: VERSION_FILE, source: getVersion() });
    this.emitFile({ type: "asset", fileName: "llms.txt", source: getLlms() });
    for (const slug of DOCS_SLUGS) {
      this.emitFile({
        type: "asset",
        fileName: getChapterFile(slug),
        source: readFileSync(new URL(`${slug}.md`, DOCS_URL), "utf8").replace(
          DOCS_LINK,
          `](${ORIGIN}$<route>.md$<hash>)`,
        ),
      });
    }
    this.emitFile({
      type: "asset",
      fileName: "sitemap.xml",
      source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${["/", ...ROUTES, ...CHAPTER_ROUTES].map((route) => `  <url><loc>${ORIGIN}${route}</loc></url>`).join("\n")}\n</urlset>\n`,
    });
  },
  configureServer(server) {
    server.middlewares.use("/version", (_request, response) => {
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
      response.end(getVersion());
    });
    server.middlewares.use((request, _response, next) => {
      const route = request.url?.replace(/\/$/, "");
      if (route !== undefined && ROUTES.includes(route)) request.url = `${route}.html`;
      if (route !== undefined && CHAPTER_ROUTES.includes(route))
        request.url = `${getShellRoute(route)}.html`;
      next();
    });
  },
  transformIndexHtml: {
    order: "post",
    async handler(html, context) {
      if (context.server) {
        const requested = context.originalUrl?.replace(/[?#].*$/, "").replace(/\/$/, "");
        const shellRoute = context.path.slice(0, -".html".length);
        return SHELL_ROUTES.includes(shellRoute)
          ? fillHead(html, CHAPTER_ROUTES.find((route) => route === requested) ?? shellRoute)
          : html;
      }
      const prerender = await loadPrerender();
      const route = context.path.replace(/(?:index)?\.html$/, "");
      const pageFile = getPageFile(route).slice(1);
      const page = Object.values(context.bundle ?? {}).find(
        (chunk) => chunk.type === "chunk" && chunk.facadeModuleId?.endsWith(pageFile),
      );
      const preloadedFonts = [...PRELOADED_FONTS, ...(PRELOADED_ROUTE_FONTS.get(route) ?? [])];
      const fontPreloads = Object.values(context.bundle ?? {})
        .filter(
          (asset) =>
            asset.type === "asset" && asset.names.some((name) => preloadedFonts.includes(name)),
        )
        .map(
          (asset) =>
            `<link rel="preload" as="font" type="font/woff2" crossorigin href="/${asset.fileName}">`,
        );
      const preloads = [
        ...fontPreloads,
        ...(page?.type === "chunk" ? [page.fileName, ...page.imports] : []).map(
          (fileName) => `<link rel="modulepreload" crossorigin href="/${fileName}">`,
        ),
      ].join("");
      const shell = html
        .replace("</head>", () => `${preloads}</head>`)
        .replace(STYLESHEET, (link, fileName) => {
          const styles = context.bundle?.[fileName];
          return styles?.type === "asset" ? `<style>${styles.source}</style>` : link;
        });
      if (!SHELL_ROUTES.includes(route)) return fillRoot(shell, prerender.getHtml(route));
      shells.set(route, shell);
      return fillRoot(fillHead(shell, route), prerender.getHtml(route));
    },
  },
  async writeBundle(options) {
    const prerender = await loadPrerender();
    for (const route of SHELL_ROUTES)
      mkdirSync(join(options.dir ?? "dist", route), { recursive: true });
    const highlight = await createHighlighter();
    for (const route of CHAPTER_ROUTES) {
      const sections =
        getShellRoute(route) === BUGS_ROUTE
          ? getBugSections(route.slice(BUGS_ROUTE.length + 1), highlight)
          : undefined;
      if (sections)
        writeFileSync(join(options.dir ?? "dist", `${route}.json`), JSON.stringify(sections));
      writeFileSync(
        join(options.dir ?? "dist", `${route}.html`),
        fillRoot(
          fillHead(shells.get(getShellRoute(route)) ?? "", route),
          prerender.getHtml(route, sections),
        ),
      );
    }
  },
});

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    siteData(),
    docs(),
    bugs(),
    outlines(),
    compilations(),
    typescriptLibraries(),
    packageFiles(),
    logoFiles(),
    hostFile(),
    pages(),
  ],
  build: {
    rollupOptions: {
      input: ["/index", ...ROUTES, NOT_FOUND_ROUTE].map((route) =>
        fileURLToPath(new URL(`.${route}.html`, import.meta.url)),
      ),
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      tla: fileURLToPath(new URL("../tla-ts/src/index.ts", import.meta.url)),
    },
  },
  // @pierre/icons imports its own files without extensions, which Node's ESM loader rejects.
  ssr: { noExternal: ["@pierre/icons"] },
  worker: { format: "es", plugins: () => [typescriptLibraries(), packageFiles()] },
});
