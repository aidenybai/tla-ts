import { execFileSync } from "node:child_process";
import { join } from "node:path";

export default () => {
  const build = process.env.TLA_TS_TEST_BUILD;
  if (build === "none") return;
  const cwd = join(import.meta.dirname, "../..");
  const isRuntimeBuild = build === "runtime";
  const hasPreparedRuntime = isRuntimeBuild && process.env.TLA_TS_RESTORED_BUILD === "true";
  const options = isRuntimeBuild ? ["--no-dts"] : [];
  if (hasPreparedRuntime) options.push("--no-clean");
  execFileSync("pnpm", ["exec", "vp", "pack", ...options], { cwd, stdio: "ignore" });
  if (!hasPreparedRuntime)
    execFileSync("pnpm", ["exec", "vp", "run", "runtime"], { cwd, stdio: "ignore" });
};
