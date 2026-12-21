import { execFileSync } from "node:child_process";
import { join } from "node:path";

export default () => {
  const build = process.env.TLA_TS_TEST_BUILD;
  if (build === "none") return;
  const cwd = join(import.meta.dirname, "../..");
  const options = build === "runtime" ? ["--no-dts"] : [];
  execFileSync("pnpm", ["exec", "vp", "pack", ...options], { cwd, stdio: "ignore" });
  execFileSync("bun", ["scripts/dist-runtime.ts"], { cwd, stdio: "ignore" });
};
