import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";

const COUNT_FETCH_MODULES = `process.on("exit", () => {
  console.log("fetch modules: " + process.moduleLoadList.filter((name) => name.includes("undici")).length);
});`;

it("proves a program without loading Node's fetch library", () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-prover-start-"));
  try {
    const file = join(directory, "main.ts");
    writeFileSync(
      file,
      `import { TLA } from "tla";
export const isSmall = TLA.forall((step: 0 | 1) => Math.max(step, 0) < 2);`,
    );
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        `data:text/javascript,${encodeURIComponent(COUNT_FETCH_MODULES)}`,
        DIST_CLI,
        "tlapm",
        "--noproving",
        "--cache-dir",
        directory,
        file,
      ],
      { cwd: directory, encoding: "utf8" },
    );
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatch(/^fetch modules: 0$/m);
    expect(result.stdout).not.toMatch(/^fetch modules: [1-9]/m);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
