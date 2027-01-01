import { execFileSync, spawnSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";

interface Label {
  span: { line: number };
}

interface Diagnostic {
  code: string;
  filename: string;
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
  const lint = spawnSync(
    "bun",
    ["lint", "--no-script", "--flavor=oxlint", "--format", "json", "--", ...paths],
    {
      encoding: "utf8",
      maxBuffer: MAX_BUFFER,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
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

const packageNames = new Set(
  globSync("packages/*/package.json").map((path): unknown =>
    Reflect.get(Object(JSON.parse(readFileSync(path, "utf8"))), "name"),
  ),
);
const changesets = runGit("diff", "--name-only", "--diff-filter=d", base, "--", ".changeset/*.md");
for (const path of changesets.split("\n").filter(Boolean)) {
  const header = readFileSync(path, "utf8").split(/^---$/m)[1] ?? "";
  for (const entry of header.matchAll(/^["']?([^"':\n]+)["']?:/gm)) {
    if (packageNames.has(entry[1])) continue;
    console.log(`${path} names ${entry[1]}, which isn't a package of this workspace`);
    process.exitCode = 1;
  }
}

const patches = runGit(
  "-c",
  "core.quotePath=false",
  "diff",
  "--ignore-all-space",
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
).split("\n+++ ");
const files = new Map<string, ChangedFile>();
for (let index = 1; index < patches.length; index++) {
  const patch = patches[index];
  const path = getPath(patch.slice(0, patch.indexOf("\n")).trimEnd());
  if (path === "/dev/null") continue;
  const reported = path.replaceAll("\\", "/");
  if (files.has(reported)) {
    lintFiles(files);
    files.clear();
  }
  const lines = new Set<number>();
  for (const header of patch.matchAll(/\n(@@ [^\n]*)/g)) {
    const hunk = /^@@ \S+ \+(\d+)(?:,(\d+))? @@/.exec(header[1]);
    if (!hunk) continue;
    const start = Number(hunk[1]);
    const count = Number(hunk[2] ?? 1);
    for (let offset = 0; offset < count; offset++) lines.add(start + offset);
  }
  files.set(reported, { path, lines });
}

if (files.size > 0) lintFiles(files);
