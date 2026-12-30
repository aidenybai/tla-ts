import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Recording } from "./test-file";

export const getDiff = (expected: Recording, actual: Recording) => {
  const directory = mkdtempSync(join(tmpdir(), "compare-"));
  try {
    for (const [name, result] of [
      ["expected", expected],
      ["actual", actual],
    ] as const)
      writeFileSync(join(directory, name), `exit ${result.exit}\n${result.transcript ?? ""}\n`);
    return spawnSync("diff", ["-U1", "expected", "actual"], { cwd: directory, encoding: "utf8" })
      .stdout;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};
