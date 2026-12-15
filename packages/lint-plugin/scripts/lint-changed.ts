import { execFileSync, spawnSync } from "node:child_process";

interface Label {
  span: { line: number };
}

interface Diagnostic {
  code: string;
  filename: string;
  help?: string;
  labels: Label[];
  message: string;
}

interface LintReport {
  diagnostics: Diagnostic[];
}

interface ChangedFile {
  path: string;
  lines: Set<number>;
}

const MAX_BUFFER = 1 << 30;

const runGit = (...gitArguments: string[]) =>
  execFileSync("git", gitArguments, { encoding: "utf8", maxBuffer: MAX_BUFFER });

const PATH_ESCAPES = new Map([
  ["a", "\x07"],
  ["b", "\b"],
  ["f", "\f"],
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
  ["v", "\v"],
]);

const getPath = (path: string) =>
  path.startsWith('"')
    ? path
        .slice(1, -1)
        .replace(/\\([0-7]{3}|.)/g, (_match, code: string) =>
          code.length === 3
            ? String.fromCharCode(Number.parseInt(code, 8))
            : (PATH_ESCAPES.get(code) ?? code),
        )
    : path;

const lintFiles = (files: Map<string, ChangedFile>) => {
  const paths = Array.from(files.values(), (file) => file.path);
  const lint = spawnSync("vp", ["lint", "--format", "json", "--", ...paths], {
    encoding: "utf8",
    maxBuffer: MAX_BUFFER,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const report: LintReport = JSON.parse(lint.stdout);
  for (const diagnostic of report.diagnostics) {
    const line = diagnostic.labels[0].span.line;
    const file = files.get(diagnostic.filename);
    if (!file?.lines.has(line)) continue;
    console.log(`${file.path}:${line} ${diagnostic.code} ${diagnostic.message}`);
    process.exitCode = 1;
  }
};

const base = runGit("merge-base", "origin/main", "HEAD").trim();
const files = new Map<string, ChangedFile>();
let currentLines = new Set<number>();
for (const line of runGit(
  "-c",
  "core.quotePath=false",
  "diff",
  "--unified=0",
  "--inter-hunk-context=0",
  "--output-indicator-new=>",
  "--dst-prefix=",
  "--no-color",
  "--no-ext-diff",
  "--diff-filter=d",
  base,
  "--",
  "*.ts",
  "*.tsx",
).split("\n")) {
  if (line.startsWith("+++ ")) {
    const path = line.slice("+++ ".length).trimEnd();
    if (path === "/dev/null") continue;
    const filename = getPath(path);
    const reported = filename.replaceAll("\\", "/");
    if (files.has(reported)) {
      lintFiles(files);
      files.clear();
    }
    currentLines = new Set();
    files.set(reported, { path: filename, lines: currentLines });
    continue;
  }
  const hunk = /^@@ \S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
  if (!hunk) continue;
  const start = Number(hunk[1]);
  const count = Number(hunk[2] ?? 1);
  for (let offset = 0; offset < count; offset++) currentLines.add(start + offset);
}

if (files.size > 0) lintFiles(files);
