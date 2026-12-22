import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { FIXTURES, PASSING } from "./react-components";

describe("checks a React component after a script that calls React itself", () => {
  it("reads the component's React from a unit cache that the script filled", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-cache-"));
    try {
      cpSync(FIXTURES, directory, { recursive: true });
      symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
      const check = (file: string) =>
        spawnSync(process.execPath, [DIST_CLI, join(directory, file)], {
          encoding: "utf8",
          env: {
            ...process.env,
            NODE_ENV: "production",
            TLA_TS_UNIT_DIR: join(directory, "units"),
          },
        }).stdout;
      expect(check("counter.mjs")).toContain(PASSING);
      expect(check("components/greeting.tsx")).toContain(
        "Greeting throws: TypeError: Cannot read properties of undefined (reading 'first')",
      );
    } finally {
      rmSync(directory, { recursive: true });
    }
  });
});
