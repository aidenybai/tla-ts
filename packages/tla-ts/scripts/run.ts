import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { getBuildId } from "./build-id";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const buildIndex = process.argv.indexOf("--build");
const buildDirectory = buildIndex === -1 ? undefined : process.argv[buildIndex + 1];
const OUT_DIRECTORY = join(PACKAGE_DIRECTORY, buildDirectory ?? ".scripts");

const WORKER_ENTRIES = ["src/parallel-worker.ts", "scripts/check-model.ts"];

// These compare tla-ts with Node or record tables from it.
const NODE_SCRIPTS = new Set(["record-test262", "test262"]);

const name = process.argv[2];
const runtime = NODE_SCRIPTS.has(name) ? "node" : process.execPath;
const build = spawnSync(
  process.execPath,
  [
    "build",
    `scripts/${name}.ts`,
    ...WORKER_ENTRIES,
    "scripts/js-tla-runtime.ts",
    "src/sany/standard-data.ts",
    "--target=node",
    "--packages=external",
    `--define=__TLA_TS_BUILD_ID__=${JSON.stringify(getBuildId())}`,
    "--outdir",
    OUT_DIRECTORY,
    "--entry-naming",
    "[name].[ext]",
  ],
  { cwd: PACKAGE_DIRECTORY, stdio: ["ignore", "ignore", "inherit"] },
);
if (build.status !== 0) process.exit(build.status ?? 1);
const runtimeGraph = spawnSync(
  "node",
  ["--stack-size=4000", join(OUT_DIRECTORY, "js-tla-runtime.js"), OUT_DIRECTORY],
  { stdio: ["ignore", "ignore", "inherit"] },
);
if (runtimeGraph.status !== 0) process.exit(runtimeGraph.status ?? 1);

if (buildDirectory !== undefined) process.exit(0);
const run = spawnSync(runtime, [join(OUT_DIRECTORY, `${name}.js`), ...process.argv.slice(3)], {
  stdio: "inherit",
});
process.exit(run.status ?? 1);
