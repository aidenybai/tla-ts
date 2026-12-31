import { spawnSync } from "node:child_process";
import { existsSync, globSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type FileDiffMetadata, parsePatchFiles } from "@pierre/diffs";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { createServer, defineConfig, type Plugin } from "vite-plus";
import { readLibraries, readPatchedTypeScript } from "../tla-ts/scripts/patch-typescript";
import { TlaConfigError } from "../tla-ts/src/errors";
import { type JsTlaRuntime, prepareHostRuntime } from "../tla-ts/src/typescript/spec/prepare";
import { BUILT_OUTPUT_LINES, getSourceLanguage, type Precompiled } from "./src/lib/compilation";
import { getFoldedRows, getFoldedTokens } from "./src/lib/output-rows";
import { getJsTlaCompilation } from "./src/lib/js-tla";
import { createLibrary } from "../tla-ts/src/typescript/program";
import { compileJsTla } from "../tla-ts/src/typescript/spec/api";
import { getExportLines } from "../tla-ts/src/typescript/spec/frame";
import { createMemorySystem, type ProgramSystem } from "../tla-ts/src/typescript/system";
import { getCheckerTable, getSection, TIMEOUT_SECONDS, TLA_TS, TLC } from "./src/lib/checkers";
import { createHighlighter } from "./src/lib/highlighter";
import { LOGO_PATH } from "./src/lib/logo";
import { fillRoot } from "./src/lib/page-html";
import { getReleases } from "./src/lib/changelog";
import {
  CHANGELOG_SLUG,
  DOCS_GROUPS,
  DOCS_ROUTE,
  DOCS_SLUGS,
  getDocsRoute,
  getDocsSlug,
} from "./src/lib/docs";
import { getSearch, getTraceSearch } from "./src/lib/search";
import { getFileName, getProgramPaths, readProgram } from "./scripts/programs";
import { recordRun } from "./scripts/record-run";
import { MOST_START, placeStartCode } from "./src/hooks/use-start-scrub";
import { type BugPoint, getBugPoints } from "./scripts/bug-embeddings";
import { getBugTrace } from "./scripts/bug-trace";
import { BUG_CATEGORIES } from "./scripts/bug-categories";
import { ARCHIVED_NPM_BUGS, NPM_BUGS, POPULARITY } from "./scripts/npm-bugs";
import { WITHDRAWN_SLUGS } from "./scripts/withdrawn-bugs";
import {
  drawBugMap,
  drawMark,
  drawMaze,
  drawStateGraph,
  drawWeakLink,
  getPlaces,
} from "./scripts/card-art";
import { renderArt, renderCard, type SocialCard } from "./scripts/social-card";
import { PROJECT_LOGOS } from "./scripts/project-logos";
import { NPM_FUZZ_STUDIES } from "../conformance/fuzz-studies";
import { BUGS_ROUTE, getPageFile, getShellRoute, NOT_FOUND_ROUTE } from "./src/router";
import type {
  Benchmark,
  BugListing,
  BugModelData,
  Chapter,
  CompiledExample,
  ContentBlock,
  ContentSection,
  DiffHunk,
  Source,
  Token,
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

let jsTlaRuntime: JsTlaRuntime | undefined;
const getJsTlaRuntime = () => (jsTlaRuntime ??= prepareHostRuntime(JSON.parse(getJsTlaHost())));

const compileOnJsTla = (source: string, fileName: string) =>
  getJsTlaCompilation(source, fileName, getJsTlaRuntime(), getPackageFiles());

const packTokens = (lines: Record<number, Token[]>) => {
  const styles: string[] = [];
  const packed = Object.entries(lines).map((line) => {
    const runs: [string, number][] = [];
    for (const token of line[1]) {
      const style = JSON.stringify(token.style);
      const number = styles.includes(style) ? styles.indexOf(style) : styles.push(style) - 1;
      const last = runs.at(-1);
      if (last?.[1] === number) last[0] += token.content;
      else runs.push([token.content, number]);
    }
    return [line[0], runs];
  });
  return `((styles) => Object.fromEntries(${JSON.stringify(packed)}.map((line) => [line[0], line[1].map((run) => ({ content: run[0], style: styles[run[1]] }))])))([${styles.join(",")}])`;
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
  const tokens = getFoldedTokens(compiled, highlight);
  return getFoldedRows(compiled)
    .slice(0, BUILT_OUTPUT_LINES)
    .map((row) =>
      row.kind === "line"
        ? [row.number, ...tokens[row.number].map((token) => maskText(token.content))].join("\t")
        : row.kind === "comment"
          ? `\t${maskText(row.text)}`
          : `+\t${row.lineCount}`,
    )
    .join("\n");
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
const CHANGELOG = "virtual:changelog";
const CHANGELOG_URL = new URL("../../CHANGELOG.md", import.meta.url);
const BENCHMARKS_PATH = fileURLToPath(new URL("benchmarks.md", DOCS_URL));
const CHAPTER = /^# (?<title>.+)\n\n(?<summary>.+)\n(?<body>[\s\S]*)$/;

const BUGS_MODULE = "virtual:bugs";
const BUG_MAP_MODULE = "virtual:bug-map";
const BUGS_URL = new URL("./bugs/", import.meta.url);
const BUG_MODELS_URL = new URL("./bug-models/", import.meta.url);
const FEATURED_BUGS = [
  {
    slug: "typescript",
    project: "TypeScript",
    name: "typescript",
    file: "packages/typescript/src/api/path.ts",
    finder: "aidenybai",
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
].flatMap((group) =>
  FEATURED_FILES.has(group[0]) || WITHDRAWN_SLUGS.has(group[1][0][0]) ? [] : [group[1][0]],
);
const PATCHES = new Map(
  LISTED_NPM_BUGS.flatMap((entry) => {
    const patch = entry[1].patch;
    return patch ? [[patch.path, patch.source] as const] : [];
  }),
);
const HIGHLIGHT_SLUGS = ["color-convert", "jotai", "d3-format", "semver-minimum"];
const BUG_PATHS = FEATURED_BUGS.map((bug) => fileURLToPath(new URL(`${bug.slug}.md`, BUGS_URL)));
const BUG_SLUGS = [...FEATURED_BUGS.map((bug) => bug.slug), ...NPM_BUGS.keys()].filter(
  (slug) => !WITHDRAWN_SLUGS.has(slug),
);

const getDocsUrl = (slug: string) =>
  slug === CHANGELOG_SLUG ? CHANGELOG_URL : new URL(`${slug}.md`, DOCS_URL);

const readChangelogChapter = () => {
  const releases = getReleases(readFileSync(CHANGELOG_URL, "utf8"), () => []);
  return {
    title: "Changelog",
    summary: `Every release of TLA-ts, from ${releases.at(-1)?.version} to ${releases[0].version}.`,
    body: "",
  };
};

const readChapter = (slug: string, directory: URL) => {
  if (slug === CHANGELOG_SLUG) return readChangelogChapter();
  const study = directory === BUGS_URL ? NPM_BUGS.get(slug) : undefined;
  if (study) return study;
  const groups = CHAPTER.exec(readFileSync(new URL(`${slug}.md`, directory), "utf8"))?.groups;
  if (!groups) throw new Error(`${slug}.md needs a title and a summary`);
  return { title: groups.title, summary: groups.summary, body: groups.body };
};

const getBugListing = (
  bug: Pick<BugListing, "slug" | "project" | "finder"> &
    Partial<Pick<BugListing, "downloads" | "stars">>,
): BugListing => {
  const chapter = readChapter(bug.slug, BUGS_URL);
  const patch = [...chapter.body.matchAll(CONTENT_BLOCK)].find(
    (block) => block.groups?.language === "diff",
  )?.groups?.code;
  if (!patch) throw new TlaConfigError(`${bug.slug} needs a proposed patch`);
  const hunks = getPatchFiles(patch).flatMap((file) => file.hunks);
  return {
    ...bug,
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

const getBenchmarks = (highlight: Awaited<ReturnType<typeof createHighlighter>>): Benchmark[] => {
  const results = getSection(getChapter("benchmarks", DOCS_URL, highlight).sections, "Results");
  return getCheckerTable(results, "time", "1").rows.flatMap((row) => {
    const tlc = row.cells.get(TLC);
    const tlaTs = row.cells.get(TLA_TS)?.amount;
    if (tlc === undefined || tlaTs === undefined) return [];
    return [
      {
        name: row.model,
        tlcSeconds: tlc.amount ?? TIMEOUT_SECONDS,
        tlaTsSeconds: tlaTs,
        didTlcTimeOut: tlc.amount === undefined,
      },
    ];
  });
};

const DOCS_LINK = /\]\((?<route>\/docs(?:\/[a-z-]+)?)(?<hash>#[^)]*)?\)/g;

const getChapterFile = (slug: string) => `${getDocsRoute(slug).slice(1)}.md`;

const getLlms = () =>
  readFileSync(new URL("./llms.txt", import.meta.url), "utf8").replace("%DOCS%", () =>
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
  resolveId: (id) => (id === DOCS || id === CHANGELOG ? `\0${id}` : undefined),
  async load(id) {
    if (id !== `\0${DOCS}` && id !== `\0${CHANGELOG}`) return undefined;
    for (const slug of DOCS_SLUGS) this.addWatchFile(fileURLToPath(getDocsUrl(slug)));
    const highlight = await createHighlighter();
    if (id === `\0${CHANGELOG}`)
      return `export const releases = ${JSON.stringify(
        getReleases(readFileSync(CHANGELOG_URL, "utf8"), (body) => getBlocks(body, highlight)),
      )};`;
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
  const proof = NPM_BUGS.get(slug)?.proof;
  const path = fileURLToPath(new URL(`${slug}.json`, BUG_MODELS_URL));
  if (proof !== undefined) {
    const search = getTraceSearch(getBugTrace(slug, log.source.code), () => undefined);
    blocks[blocks.indexOf(model)] = {
      kind: "model",
      typescript: model.source,
      tla: highlight(proof, "tlaplus"),
      hiddenLines: 0,
      search,
      stateCount: search.checkedStates.length,
    };
  } else if (existsSync(path)) {
    const data: BugModelData = JSON.parse(readFileSync(path, "utf8"));
    const search = getSearch(data.graph, data.failingState, () => undefined);
    blocks[blocks.indexOf(model)] = {
      kind: "model",
      typescript: model.source,
      tla: highlight(data.tla, "tlaplus"),
      hiddenLines: data.hiddenLines,
      search: { ...search, listedStates: search.checkedStates },
      stateCount: data.states,
    };
  }
  return chapter.sections;
};

const BUG_SECTIONS_URL = /^\/bugs\/(?<slug>[^/?#]+)\.json(?:[?#].*)?$/;

const FEATURED_SOURCES = FEATURED_BUGS.map((bug) => ({
  slug: bug.slug,
  project: bug.project,
  file: bug.file,
  finder: bug.finder,
  ...POPULARITY[bug.name],
}));
const NPM_SOURCES = LISTED_NPM_BUGS.map((entry) => ({
  slug: entry[0],
  project: entry[1].project,
  file: entry[1].file,
  finder: entry[1].finder,
  downloads: entry[1].downloads,
  stars: entry[1].stars,
}));
const BUG_SOURCES = [...FEATURED_SOURCES, ...NPM_SOURCES];

let mapPoints: BugPoint[] | undefined;
const getMapPoints = () =>
  (mapPoints ??= getBugPoints(BUG_SOURCES.map((bug) => readChapter(bug.slug, BUGS_URL))));

const getBugFiles = () =>
  new Map([
    ["bugs.md", readFileSync(new URL("./bugs.md", import.meta.url), "utf8")],
    [
      "bugs.json",
      JSON.stringify(
        BUG_SOURCES.map((bug) => {
          const chapter = readChapter(bug.slug, BUGS_URL);
          const route = `${ORIGIN}${BUGS_ROUTE}/${bug.slug}`;
          return {
            slug: bug.slug,
            project: bug.project,
            file: bug.file,
            finder: bug.finder,
            title: chapter.title,
            summary: chapter.summary,
            url: route,
            report: `${route}.json`,
          };
        }),
        undefined,
        2,
      ),
    ],
  ]);

const bugs = (): Plugin => ({
  name: "bugs",
  resolveId: (id) => (id === BUGS_MODULE || id === BUG_MAP_MODULE ? `\0${id}` : undefined),
  load(id, options) {
    if (id !== `\0${BUGS_MODULE}` && id !== `\0${BUG_MAP_MODULE}`) return undefined;
    for (const path of BUG_PATHS) this.addWatchFile(path);
    if (id === `\0${BUGS_MODULE}`) {
      const details = BUG_SOURCES.map((source) => {
        const listing = getBugListing(source);
        return {
          downloads: listing.downloads,
          finder: listing.finder,
          summary: listing.summary,
          additions: listing.additions,
          deletions: listing.deletions,
        };
      });
      const archived = Array.from(ARCHIVED_NPM_BUGS, (entry) => {
        const slug = entry[0];
        const study = entry[1];
        return {
          ...getBugListing({
            slug,
            project: study.project,
            finder: study.finder,
            downloads: study.downloads,
            stars: study.stars,
          }),
          logo: PROJECT_LOGOS.get(study.project),
        };
      });
      return [
        `import { previews } from "${BUG_MAP_MODULE}";`,
        `export const archived = ${JSON.stringify(archived)};`,
        `export const listings = ${JSON.stringify(details)}.map((detail, index) => ({ ...previews[index], ...detail }));`,
      ].join("\n");
    }
    const chapters = BUG_SOURCES.map((bug) => readChapter(bug.slug, BUGS_URL));
    const previews = BUG_SOURCES.map((bug, index) => ({
      slug: bug.slug,
      project: bug.project,
      stars: bug.stars ?? 0,
      title: chapters[index].title,
    }));
    const projects = new Set(BUG_SOURCES.map((bug) => bug.project));
    const logos = Object.fromEntries([...PROJECT_LOGOS].filter((entry) => projects.has(entry[0])));
    return [
      `const logos = ${JSON.stringify(logos)};`,
      `export const previews = ${JSON.stringify(previews)}.map((bug) => ({ ...bug, logo: logos[bug.project] }));`,
      `export const bugPoints = ${JSON.stringify(options?.ssr ? [] : getMapPoints())};`,
    ].join("\n");
  },
  configureServer(server) {
    const highlighter = createHighlighter();
    server.middlewares.use((request, response, next) => {
      const file = getBugFiles().get(request.url?.slice(1) ?? "");
      if (file === undefined) return next();
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
      response.end(file);
    });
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
    for (const path of [...paths, fileURLToPath(README_URL), BENCHMARKS_PATH, ...BUG_PATHS])
      this.addWatchFile(path);
    const highlight = await createHighlighter();
    const npmHighlights = HIGHLIGHT_SLUGS.flatMap((slug) => {
      const entry = NPM_SOURCES.find((item) => item.slug === slug);
      if (!entry) return [];
      return [{ ...getBugListing(entry), logo: PROJECT_LOGOS.get(entry.project) }];
    });
    return [
      `export const examples = ${JSON.stringify(paths.map((path) => getExample(path, highlight)))};`,
      `export const bugsHead = ${JSON.stringify(BUGS_HEAD)};`,
      `export const featuredBugs = ${JSON.stringify(FEATURED_SOURCES.map((bug) => ({ ...getBugListing(bug), logo: PROJECT_LOGOS.get(bug.project) })))};`,
      `export const npmHighlights = ${JSON.stringify(npmHighlights)};`,
      `export const npmBugCount = ${LISTED_NPM_BUGS.length};`,
      `export const benchmarks = ${JSON.stringify(getBenchmarks(highlight))};`,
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
    const program = readProgram(path);
    const compilation = compileOnJsTla(program.source, program.fileName);
    const built: Omit<Precompiled, "tlaTokens" | "loadRun"> = {
      ...program,
      typescript: highlight(program.source, getSourceLanguage(program.fileName)).lines,
      compilation,
    };
    const tlaTokens = EXAMPLE_PATHS.map(getFileName).includes(built.fileName)
      ? Object.fromEntries(
          highlight(compilation.tla, "tlaplus").lines.map((tokens, index) => [index + 1, tokens]),
        )
      : getFoldedTokens(compilation, highlight);
    const loadRun = this.meta.watchMode
      ? "undefined"
      : `() => import(${JSON.stringify(RUN + program.fileName)}).then((loaded) => loaded.default)`;
    return `const built = ${JSON.stringify(built)};\nexport default { ...built, tlaTokens: ${packTokens(tlaTokens)}, loadRun: ${loadRun} };`;
  },
});

const RUN = "virtual:run/";

const EXAMPLE_RUNS = "virtual:example-runs";

const getStartPrograms = () => {
  const program = readProgram(EXAMPLE_PATHS[0]);
  const places = Array.from({ length: MOST_START + 1 }, (_place, index) => index);
  return places.flatMap((y) =>
    places.map((x) => ({
      start: `${x} ${y}`,
      program: { ...program, source: placeStartCode(program.source, { x, y }) },
    })),
  );
};

const getRunProgram = (id: string) => {
  const path = getProgramPaths().find((found) => `\0${RUN}${getFileName(found)}` === id);
  if (path !== undefined) return readProgram(path);
  return getStartPrograms().find((found) => `\0${RUN}${found.start}` === id)?.program;
};

const recordedRuns = (): Plugin => {
  let lastRun = Promise.resolve("");
  return {
    name: "recorded-runs",
    resolveId: (id) => (id === EXAMPLE_RUNS || id.startsWith(RUN) ? `\0${id}` : undefined),
    async load(id) {
      if (id === `\0${EXAMPLE_RUNS}`) {
        return `export const exampleRuns = {${getStartPrograms()
          .map((found) => found.start)
          .map(
            (start) =>
              `${JSON.stringify(start)}: () => import(${JSON.stringify(RUN + start)}).then((loaded) => loaded.default)`,
          )
          .join(",")}};`;
      }
      const program = getRunProgram(id);
      if (program === undefined) return undefined;
      lastRun = lastRun.then(() =>
        recordRun(program, {
          compile: compileJsTla,
          getExportLines,
          runtime: getJsTlaRuntime(),
          library: createLibrary(readLibraries()),
          files: getPackageFiles(),
        }),
      );
      return `export default ${await lastRun};`;
    },
  };
};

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
  const programs = getProgramPaths().map(readProgram);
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

const typescriptLibraries = (): Plugin => ({
  name: "typescript-libraries",
  resolveId: (id) => (id === TYPESCRIPT_LIBRARIES ? `\0${TYPESCRIPT_LIBRARIES}` : undefined),
  load: (id) =>
    id === `\0${TYPESCRIPT_LIBRARIES}`
      ? `export default new Map(${JSON.stringify([...readLibraries()])});`
      : undefined,
});

const TYPESCRIPT = "@typescript/typescript6";

const patchedTypeScript = (): Plugin => ({
  name: "patched-typescript",
  enforce: "pre",
  apply: "build",
  resolveId: (id) => (id === TYPESCRIPT ? `\0${TYPESCRIPT}` : undefined),
  load: async (id) =>
    id === `\0${TYPESCRIPT}`
      ? { code: await readPatchedTypeScript(), moduleType: "js" }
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
const ROUTES = ["/playground", "/blog", "/blog/cyber", ...SHELL_ROUTES];
const CHAPTER_ROUTES = [
  ...DOCS_SLUGS.slice(1).map(getDocsRoute),
  ...BUG_SLUGS.map((slug) => `${BUGS_ROUTE}/${slug}`),
];
const PAGE_TITLE = "%PAGE_TITLE%";
const PAGE_SUMMARY = "%PAGE_SUMMARY%";
const PAGE_PATH = "%PAGE_PATH%";
const BUGS_HEAD = {
  title: "Bugs found",
  summary: "An open index of JavaScript and TypeScript bugs found with formal verification.",
};

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

const getHead = (route: string) => {
  const chapter =
    route === BUGS_ROUTE
      ? BUGS_HEAD
      : getShellRoute(route) === BUGS_ROUTE
        ? readChapter(route.slice(BUGS_ROUTE.length + 1), BUGS_URL)
        : readChapter(getDocsSlug(route), DOCS_URL);
  return {
    title: chapter.title.replaceAll("`", ""),
    summary: chapter.summary.replaceAll("`", ""),
  };
};

const fillHead = (html: string, route: string) => {
  const head = getHead(route);
  return html
    .replaceAll(PAGE_TITLE, () => escapeHtml(head.title))
    .replaceAll(PAGE_SUMMARY, () => escapeHtml(head.summary))
    .replaceAll(PAGE_PATH, () => route);
};

const writeCards = async (directory: string) => {
  const writeCard = async (route: string, card: SocialCard, art: Buffer) => {
    const path = join(directory, `og${route}.png`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, await renderCard(card, art));
  };
  const points = getMapPoints();
  const places = getPlaces(points, 450);
  const [stateGraph, weakLink, maze, mark, bugMap, dimBugMap] = await Promise.all(
    [
      drawStateGraph(),
      drawWeakLink(),
      drawMaze(),
      drawMark(),
      drawBugMap(points, getPlaces(points, 330), "#8a8a8a"),
      drawBugMap(points, places, "#444444"),
    ].map(renderArt),
  );
  await Promise.all([
    writeCard(
      "/blog",
      {
        label: "Blog",
        title: "Formally Verified TypeScript",
        summary: "Aiden Bai · December 6, 2026",
      },
      stateGraph,
    ),
    writeCard(
      "/blog/cyber",
      {
        label: "Blog",
        title: "I’m really worried about the upcoming cyber apocalypse",
        summary: "Aiden Bai · December 19, 2026",
      },
      weakLink,
    ),
    writeCard(
      "/playground",
      {
        title: "Playground",
        summary:
          "Model check TypeScript in the browser with TLA-ts and read the TLA+ it compiles to.",
      },
      maze,
    ),
    writeCard(
      BUGS_ROUTE,
      {
        title: `${BUG_SOURCES.length.toLocaleString("en-US")} bugs found`,
        summary: BUGS_HEAD.summary,
      },
      bugMap,
    ),
    ...DOCS_SLUGS.map(getDocsRoute).map((route) =>
      writeCard(route, { ...getHead(route), label: "Docs" }, mark),
    ),
    ...BUG_SLUGS.map((slug) => {
      const project =
        NPM_BUGS.get(slug)?.project ?? FEATURED_BUGS.find((bug) => bug.slug === slug)?.project;
      const route = `${BUGS_ROUTE}/${slug}`;
      return writeCard(
        route,
        {
          ...getHead(route),
          label: project,
          logo: PROJECT_LOGOS.get(project ?? ""),
          spot: places[BUG_SOURCES.findIndex((bug) => bug.slug === slug)],
        },
        dimBugMap,
      );
    }),
  ]);
};

const loadPrerender = async () => {
  const server = await createServer({
    server: { middlewareMode: true },
    appType: "custom",
    cacheDir: "node_modules/.vite-prerender",
  });
  try {
    return await server.ssrLoadModule("/src/prerender.tsx");
  } finally {
    await server.close();
  }
};
const STYLESHEET = /<link rel="stylesheet"[^>]*href="\/([^"]+\.css)"[^>]*>/;
const PRELOADED_FONTS = ["schola.woff2", "inter.woff2", "open-mono.woff2"];
const PRELOADED_ROUTE_FONTS = new Map([
  ["/blog", ["schola-italic.woff2"]],
  ["/blog/cyber", ["schola-italic.woff2"]],
]);

const VERSION_FILE = "version.txt";

const getVersion = () =>
  `${JSON.parse(readFileSync(new URL("../tla-ts/package.json", import.meta.url), "utf8")).version}\n`;

const shells = new Map<string, string>();

const pages = (): Plugin => {
  let prerendering: ReturnType<typeof loadPrerender> | undefined;
  return {
    name: "pages",
    buildStart() {
      prerendering = undefined;
    },
    generateBundle() {
      for (const entry of PATCHES)
        this.emitFile({ type: "asset", fileName: entry[0].slice(1), source: entry[1] });
      this.emitFile({ type: "asset", fileName: VERSION_FILE, source: getVersion() });
      this.emitFile({ type: "asset", fileName: "llms.txt", source: getLlms() });
      for (const file of getBugFiles())
        this.emitFile({ type: "asset", fileName: file[0], source: file[1] });
      for (const slug of DOCS_SLUGS) {
        this.emitFile({
          type: "asset",
          fileName: getChapterFile(slug),
          source: readFileSync(getDocsUrl(slug), "utf8").replace(
            DOCS_LINK,
            (_match, route: string, hash = "") => `](${ORIGIN}${route}.md${hash})`,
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
      server.middlewares.use((request, response, next) => {
        const patch = PATCHES.get(request.url?.split("?")[0] ?? "");
        if (patch === undefined) return next();
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
        response.end(patch);
      });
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
        const prerender = await (prerendering ??= loadPrerender());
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
      await writeCards(options.dir ?? "dist");
      const prerender = await (prerendering ??= loadPrerender());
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
  };
};

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    siteData(),
    docs(),
    bugs(),
    outlines(),
    compilations(),
    recordedRuns(),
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
  worker: {
    format: "es",
    plugins: () => [patchedTypeScript(), typescriptLibraries(), packageFiles()],
  },
});
