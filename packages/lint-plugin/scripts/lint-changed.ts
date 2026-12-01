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

const MAX_BUFFER = 1 << 30;

const runGit = (...gitArguments: string[]) =>
  execFileSync("git", gitArguments, { encoding: "utf8", maxBuffer: MAX_BUFFER });

const base = runGit("merge-base", "origin/main", "HEAD").trim();
const changedLines = new Map<string, Set<number>>();
let currentLines = new Set<number>();
for (const line of runGit(
  "diff",
  "--unified=0",
  "--no-color",
  "--no-ext-diff",
  "--diff-filter=d",
  base,
  "--",
  "*.ts",
  "*.tsx",
).split("\n")) {
  if (line.startsWith("+++ b/")) {
    currentLines = new Set();
    changedLines.set(line.slice("+++ b/".length), currentLines);
    continue;
  }
  const hunk = /^@@ \S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
  if (!hunk) continue;
  const start = Number(hunk[1]);
  const count = Number(hunk[2] ?? 1);
  for (let offset = 0; offset < count; offset++) currentLines.add(start + offset);
}

if (changedLines.size > 0) {
  const lint = spawnSync("vp", ["lint", "--format", "json", ...changedLines.keys()], {
    encoding: "utf8",
    maxBuffer: MAX_BUFFER,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const report: LintReport = JSON.parse(lint.stdout);
  for (const diagnostic of report.diagnostics) {
    const line = diagnostic.labels[0].span.line;
    if (!changedLines.get(diagnostic.filename)?.has(line)) continue;
    console.log(`${diagnostic.filename}:${line} ${diagnostic.code} ${diagnostic.message}`);
    process.exitCode = 1;
  }
}
