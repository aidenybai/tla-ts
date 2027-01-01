import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIST_CLI } from "./cli-harness";
import { COMPONENTS } from "./react-components";

/** Runs the check on a component that imports the packages, whose code is given by name. */
export const runMenu = (
  menu: string,
  packages: Record<string, string>,
  trace?: Record<string, unknown>[],
) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-packages-"));
  try {
    const installed = join(directory, "node_modules");
    mkdirSync(installed);
    for (const name of ["@types", "react", "react-dom"])
      symlinkSync(join(import.meta.dirname, "../../node_modules", name), join(installed, name));
    for (const [name, code] of Object.entries(packages)) {
      mkdirSync(join(installed, name));
      writeFileSync(
        join(installed, name, "package.json"),
        JSON.stringify({ name, version: "1.0.0", type: "module", main: "index.js" }),
      );
      writeFileSync(join(installed, name, "index.js"), code);
    }
    writeFileSync(
      join(installed, "click-position", "index.d.ts"),
      "export declare const getState: (event: { clientX: number }) => string;\n",
    );
    copyFileSync(join(COMPONENTS, "tsconfig.json"), join(directory, "tsconfig.json"));
    writeFileSync(join(directory, "menu.tsx"), menu);
    const tracePath = join(directory, "trace.json");
    if (trace !== undefined) writeFileSync(tracePath, JSON.stringify(trace));
    const cli = spawnSync(
      process.execPath,
      [
        DIST_CLI,
        "-workers",
        "1",
        ...(trace === undefined ? [] : ["--trace", tracePath]),
        join(directory, "menu.tsx"),
      ],
      { encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } },
    );
    return { output: cli.stdout + cli.stderr, exitCode: cli.status };
  } finally {
    rmSync(directory, { recursive: true });
  }
};
