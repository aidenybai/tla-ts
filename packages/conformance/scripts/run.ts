import { spawnSync } from "node:child_process";
import { join } from "node:path";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const OUT_DIRECTORY = join(PACKAGE_DIRECTORY, ".scripts");

// These replay programs on Node, whose behavior tla-ts models.
const NODE_SCRIPTS = new Set([
  "check-measurements",
  "check-npm-studies",
  "generate-bug-models",
  "npm-conformance",
]);

const name = process.argv[2];
const runtime = NODE_SCRIPTS.has(name) ? "node" : process.execPath;
const build = spawnSync(
  process.execPath,
  [
    "build",
    `scripts/${name}.ts`,
    ...(name === "conformance" || name === "compare" ? ["scripts/cli-worker.ts"] : []),
    "--target=node",
    "--packages=external",
    "--outdir",
    OUT_DIRECTORY,
    "--entry-naming",
    "[name].[ext]",
  ],
  { cwd: PACKAGE_DIRECTORY, stdio: ["ignore", "ignore", "inherit"] },
);
if (build.status !== 0) process.exit(build.status ?? 1);

const run = spawnSync(runtime, [join(OUT_DIRECTORY, `${name}.js`), ...process.argv.slice(3)], {
  stdio: "inherit",
});
process.exit(run.status ?? 1);
