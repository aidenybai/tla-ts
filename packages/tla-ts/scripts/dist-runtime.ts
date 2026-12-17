import { spawnSync } from "node:child_process";
import { join } from "node:path";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");
const OUT_DIRECTORY = join(PACKAGE_DIRECTORY, ".scripts");

const steps = [
  [
    process.execPath,
    "build",
    "scripts/js-tla-runtime.ts",
    "--target=node",
    "--packages=external",
    "--outdir",
    OUT_DIRECTORY,
  ],
  [
    "node",
    "--stack-size=4000",
    join(OUT_DIRECTORY, "js-tla-runtime.js"),
    join(PACKAGE_DIRECTORY, "dist"),
  ],
];
for (const step of steps) {
  const run = spawnSync(step[0], step.slice(1), {
    cwd: PACKAGE_DIRECTORY,
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (run.status !== 0) process.exit(run.status ?? 1);
}
