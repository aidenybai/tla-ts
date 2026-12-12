import { spawnSync } from "node:child_process";
import { globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import typescript from "@typescript/typescript6";
import react from "@vitejs/plugin-react";
import { createServer, defineConfig, type Plugin } from "vite-plus";
import { check } from "../tla-ts/src/parallel";
import { TlaConfigError } from "../tla-ts/src/errors";
import { getStateSquare, getTestMoves, MAZE_START } from "./src/lib/maze";
import { getSearch } from "./src/lib/search";
import { type JsTlaRuntime, prepareHostRuntime } from "../tla-ts/src/typescript/spec/prepare";
import { BUILT_OUTPUT_LINES, getSourceLanguage, type Precompiled } from "./src/lib/compilation";
import { getLineMarks } from "./src/lib/line-marks";
import { getOutputRows } from "./src/lib/output-rows";
import { getJsTlaCompilation } from "./src/lib/js-tla";
import { compileJsTla } from "../tla-ts/src/typescript/spec/api";
import { createMemorySystem, type ProgramSystem } from "../tla-ts/src/typescript/system";
import { createHighlighter } from "./src/lib/highlighter";
import { LOGO_PATH } from "./src/lib/logo";
import { DOCS_GROUPS, DOCS_ROUTE, DOCS_SLUGS, getDocsRoute, getDocsSlug } from "./src/lib/docs";
import { getPageFile, NOT_FOUND_ROUTE } from "./src/router";
import type {
  Benchmark,
  Chapter,
  CompiledMaze,
  ContentBlock,
  ContentSection,
  Source,
} from "./src/lib/site-data";

const SITE_DATA = "virtual:site-data";
const README_URL = new URL("../../README.md", import.meta.url);
const MAZE_PATH = fileURLToPath(new URL("./src/examples/maze.ts", import.meta.url));
const SNIPPETS_URL = new URL("./snippets/", import.meta.url);
const EXAMPLE_TEST = `test("the heart is safe", () => {
${getTestMoves(MAZE_START)
  .map((move) => `  move("${move.name}");`)
  .join("\n")}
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
  globSync(PLAYGROUND_PATHS, {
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

const getMaze = async (
  highlight: Awaited<ReturnType<typeof createHighlighter>>,
): Promise<CompiledMaze> => {
  const source = readFileSync(MAZE_PATH, "utf8").trim();
  const fileName = getFileName(MAZE_PATH);
  const spec = compileJsTla({ source, fileName, files: getPackageFiles() }, getJsTlaRuntime());
  const graphs: string[] = [];
  const result = await check({
    ...spec,
    dump: { path: "maze.dot", dot: true, actionLabels: true },
    writeFile: (_path, content) =>
      graphs.push(typeof content === "string" ? content : new TextDecoder().decode(content)),
  });
  if (result.violation?.name !== "heartIsSafe") {
    throw new TlaConfigError("The maze example must violate heartIsSafe.");
  }
  return {
    fileName,
    typescript: highlight(source, getSourceLanguage(fileName)),
    test: highlight(EXAMPLE_TEST, "typescript"),
    sourceMarks: spec.regions.map((region) => ({
      name: region.name,
      start: region.start,
      end: region.end,
    })),
    trace: result.violation.trace.map((step) => ({
      x: Number(step.state.x),
      y: Number(step.state.y),
    })),
    visited: getSearch(graphs[0], undefined, () => undefined).checkedStates.map(getStateSquare),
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

const getBlocks = (body: string, highlight: Awaited<ReturnType<typeof createHighlighter>>) =>
  [...body.matchAll(CONTENT_BLOCK)].map((match): ContentBlock => {
    const groups = match.groups ?? {};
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

const readChapter = (slug: string) => {
  const groups = CHAPTER.exec(readFileSync(new URL(`${slug}.md`, DOCS_URL), "utf8"))?.groups;
  if (!groups) throw new Error(`docs/${slug}.md needs a title and a summary`);
  return groups;
};

const getChapterInfo = (chapter: ReturnType<typeof readChapter>) => ({
  title: chapter.title,
  words: `${chapter.summary} ${chapter.body}`.split(/\s+/).filter((word) => /[a-z0-9]/i.test(word))
    .length,
});

const getChapter = (
  slug: string,
  highlight: Awaited<ReturnType<typeof createHighlighter>>,
): Chapter => {
  const chapter = readChapter(slug);
  const parts = `\n${chapter.body}`.split(/\n## /);
  return {
    ...getChapterInfo(chapter),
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
            const chapter = readChapter(slug);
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
      Object.fromEntries(DOCS_SLUGS.map((slug) => [slug, getChapter(slug, highlight)])),
    )};`;
  },
});

const siteData = (): Plugin => ({
  name: "site-data",
  resolveId: (id) => (id === SITE_DATA ? `\0${SITE_DATA}` : undefined),
  async load(id) {
    if (id !== `\0${SITE_DATA}`) return undefined;
    for (const path of [MAZE_PATH, fileURLToPath(README_URL)]) this.addWatchFile(path);
    for (const slug of DOCS_SLUGS)
      this.addWatchFile(fileURLToPath(new URL(`${slug}.md`, DOCS_URL)));
    const highlight = await createHighlighter();
    return [
      `export const maze = ${JSON.stringify(await getMaze(highlight))};`,
      `export const benchmarks = ${JSON.stringify(getBenchmarks())};`,
      `export const prompt = ${JSON.stringify(PROMPT.exec(readFileSync(README_URL, "utf8"))?.groups?.prompt)};`,
      `export const install = ${JSON.stringify(highlight("npm install tla", "shellscript"))};`,
      `export const chapterIndex = ${JSON.stringify(Object.fromEntries(DOCS_SLUGS.map((slug) => [slug, getChapterInfo(readChapter(slug))])))};`,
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
  "favicon.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 11 11" shape-rendering="crispEdges"><style>path{fill:#103dff}@media(prefers-color-scheme:dark){path{fill:#94acff}}</style><path d="${LOGO_PATH}"/></svg>\n`,
  "logo-light.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 11" shape-rendering="crispEdges"><path fill="#103dff" d="${LOGO_PATH}"/></svg>\n`,
  "logo-dark.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 11" shape-rendering="crispEdges"><path fill="#94acff" d="${LOGO_PATH}"/></svg>\n`,
};

const logoFiles = (): Plugin => ({
  name: "logo-files",
  buildStart() {
    for (const [fileName, contents] of Object.entries(LOGO_FILES)) {
      writeFileSync(new URL(`./public/${fileName}`, import.meta.url), contents);
    }
  },
});

const ROUTES = ["/playground", "/blog", DOCS_ROUTE];
const CHAPTER_ROUTES = DOCS_SLUGS.slice(1).map(getDocsRoute);
const DOCS_TITLE = "%DOCS_TITLE%";
const DOCS_SUMMARY = "%DOCS_SUMMARY%";
const DOCS_PATH = "%DOCS_PATH%";

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

const fillDocsHead = (html: string, route: string) => {
  const chapter = readChapter(getDocsSlug(route));
  return html
    .replaceAll(DOCS_TITLE, escapeHtml(chapter.title))
    .replaceAll(DOCS_SUMMARY, escapeHtml(chapter.summary.replaceAll("`", "")))
    .replaceAll(DOCS_PATH, route);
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
const EMPTY_ROOT = '<div id="root"></div>';
const STYLESHEET = /<link rel="stylesheet"[^>]*href="\/([^"]+\.css)"[^>]*>/;
const PRELOADED_FONTS = ["source-serif.woff2", "departure-mono.woff2", "open-mono.woff2"];
const PRELOADED_ROUTE_FONTS = new Map([["/blog", ["source-serif-italic.woff2"]]]);

const VERSION_FILE = "version.txt";

const getVersion = () =>
  `${JSON.parse(readFileSync(new URL("../tla-ts/package.json", import.meta.url), "utf8")).version}\n`;

let docsShell = "";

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
      if (route !== undefined && CHAPTER_ROUTES.includes(route)) request.url = `${DOCS_ROUTE}.html`;
      next();
    });
  },
  transformIndexHtml: {
    order: "post",
    async handler(html, context) {
      if (context.server) {
        const requested = context.originalUrl?.replace(/[?#].*$/, "").replace(/\/$/, "");
        return context.path === `${DOCS_ROUTE}.html`
          ? fillDocsHead(html, CHAPTER_ROUTES.find((route) => route === requested) ?? DOCS_ROUTE)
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
        .replace("</head>", `${preloads}</head>`)
        .replace(STYLESHEET, (link, fileName) => {
          const styles = context.bundle?.[fileName];
          return styles?.type === "asset" ? `<style>${styles.source}</style>` : link;
        });
      if (route !== DOCS_ROUTE) {
        return shell.replace(EMPTY_ROOT, `<div id="root">${prerender.getHtml(route)}</div>`);
      }
      docsShell = shell;
      return fillDocsHead(shell, route).replace(
        EMPTY_ROOT,
        `<div id="root">${prerender.getHtml(route)}</div>`,
      );
    },
  },
  async writeBundle(options) {
    const prerender = await loadPrerender();
    mkdirSync(join(options.dir ?? "dist", DOCS_ROUTE), { recursive: true });
    for (const route of CHAPTER_ROUTES) {
      writeFileSync(
        join(options.dir ?? "dist", `${route}.html`),
        fillDocsHead(docsShell, route).replace(
          EMPTY_ROOT,
          `<div id="root">${prerender.getHtml(route)}</div>`,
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
