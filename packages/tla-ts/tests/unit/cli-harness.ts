import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll } from "vite-plus/test";
import { FIXTURES } from "./check-harness";

export const DIST_CLI = join(import.meta.dirname, "../../dist/cli.js");

export const JAR_174 = join(FIXTURES, "xml-export", "tla2tools-1.7.4.jar");

interface CliHarness {
  fixtures: string;
  runCliWith: (
    directory: string,
    args: string[],
    input?: string,
    environment?: Record<string, string>,
  ) => SpawnSyncReturns<string>;
}

export const createCliHarness = (): CliHarness => {
  const fixtures = mkdtempSync(join(tmpdir(), "tla-ts-cli-fixtures-"));
  cpSync(FIXTURES, fixtures, { recursive: true });
  afterAll(() => rmSync(fixtures, { recursive: true, force: true }));
  return {
    fixtures,
    runCliWith: (directory, args, input, environment = {}) =>
      spawnSync(process.execPath, [DIST_CLI, ...args], {
        cwd: resolve(fixtures, directory),
        encoding: "utf8",
        input,
        env: { ...process.env, ...environment },
      }),
  };
};

export const runTlapmIn = (
  directory: string,
  args: string[],
  environment: Record<string, string> = {},
) =>
  spawnSync(process.execPath, [DIST_CLI, "tlapm", ...args], {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, ...environment },
  });

export const getToolSequence = (output: string) =>
  output
    .split("\n")
    .filter((line) => line.startsWith("@!@!@STARTMSG") || line.startsWith("<<"))
    .map((line) => line.match(/^@!@!@STARTMSG (\d+):/)?.[1] ?? line);
