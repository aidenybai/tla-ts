import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, globSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getBuildId } from "../../scripts/build-id";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "../..");
const STAMP = join(PACKAGE_DIRECTORY, "dist/.test-build");

const getBuildKey = (options: string[]) => {
  const hash = createHash("sha256").update(
    JSON.stringify([
      getBuildId(),
      options,
      process.env.NODE_ENV,
      process.version,
      execFileSync("bun", ["--revision"], { encoding: "utf8" }),
    ]),
  );
  const paths = globSync(
    ["scripts/**/*.ts", "vite.config.ts", "tsconfig*.json", "../../pnpm-lock.yaml"],
    { cwd: PACKAGE_DIRECTORY },
  ).toSorted();
  for (const path of paths) {
    const content = readFileSync(join(PACKAGE_DIRECTORY, path));
    hash.update(`${path}\0${content.byteLength}\0`).update(content);
  }
  return hash.digest("hex");
};

export default () => {
  const build = process.env.TLA_TS_TEST_BUILD;
  if (build === "none") return;
  const isRuntimeBuild = build === "runtime";
  const hasPreparedRuntime = isRuntimeBuild && process.env.TLA_TS_RESTORED_BUILD === "true";
  const options = isRuntimeBuild ? ["--no-dts"] : [];
  if (hasPreparedRuntime) options.push("--no-clean");
  const key = getBuildKey(options);
  if (existsSync(STAMP) && readFileSync(STAMP, "utf8") === key) return;
  rmSync(STAMP, { force: true });
  execFileSync("pnpm", ["exec", "vp", "pack", ...options], {
    cwd: PACKAGE_DIRECTORY,
    stdio: "ignore",
  });
  if (!hasPreparedRuntime)
    execFileSync("pnpm", ["exec", "vp", "run", "runtime"], {
      cwd: PACKAGE_DIRECTORY,
      stdio: "ignore",
    });
  writeFileSync(STAMP, key);
};
