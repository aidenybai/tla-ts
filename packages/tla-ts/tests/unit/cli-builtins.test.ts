import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";

const DIRECTORY = mkdtempSync(join(tmpdir(), "tla-ts-cli-builtins-"));
afterAll(() => rmSync(DIRECTORY, { recursive: true, force: true }));

describe("the Node modules a TLA+ check loads", () => {
  it("leaves out worker_threads and perf_hooks", () => {
    writeFileSync(
      join(DIRECTORY, "Flip.tla"),
      "---- MODULE Flip ----\nVARIABLE x\nInit == x = TRUE\nNext == x' = ~x\n====\n",
    );
    writeFileSync(join(DIRECTORY, "Flip.cfg"), "INIT Init\nNEXT Next\n");
    writeFileSync(
      join(DIRECTORY, "loaded.mjs"),
      'process.on("exit", () => process.stderr.write(`\\nLOADED ${JSON.stringify(process.moduleLoadList)}\\n`));\n',
    );
    const result = spawnSync(
      process.execPath,
      ["--import", "./loaded.mjs", DIST_CLI, "-config", "Flip.cfg", "Flip.tla"],
      { cwd: DIRECTORY, encoding: "utf8" },
    );
    const line = result.stderr.split("\n").find((text) => text.startsWith("LOADED "));
    const loaded: string[] = JSON.parse(line?.slice("LOADED ".length) ?? "[]");
    expect([result.status, loaded.length > 0]).toEqual([0, true]);
    expect(
      loaded.filter(
        (entry) => entry === "NativeModule worker_threads" || entry === "NativeModule perf_hooks",
      ),
    ).toEqual([]);
  });
});
