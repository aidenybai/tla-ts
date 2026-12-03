import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { FIXTURES } from "./check-harness";
import { DIST_CLI, runCliWith } from "./cli-harness";

const VOLATILE_LINE = /\[pid: |^Starting\.\.\.|\d\d:\d\d:\d\d|_TTrace_/;

const packageDirectory = mkdtempSync(join(tmpdir(), "tla-launcher-"));
const dist = join(packageDirectory, "dist");

const runLauncher = (fixture: string, args: string[]) =>
  spawnSync(join(packageDirectory, "bin", "tla"), args, {
    cwd: join(FIXTURES, fixture),
    encoding: "utf8",
    env: { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH}` },
  });

const getStableOutput = (output: string) =>
  output
    .split("\n")
    .filter((line) => !VOLATILE_LINE.test(line))
    .join("\n");

const getSnapshotNode = () => realpathSync(join(dist, "snapshot.node"));

beforeAll(() => {
  mkdirSync(join(packageDirectory, "bin"));
  copyFileSync(join(import.meta.dirname, "../../bin/tla"), join(packageDirectory, "bin", "tla"));
  mkdirSync(dist);
  for (const name of readdirSync(dirname(DIST_CLI)))
    symlinkSync(join(dirname(DIST_CLI), name), join(dist, name));
  runLauncher("counter", ["-noGenerateSpecTE", "Counter.tla"]);
});

afterAll(() => rmSync(packageDirectory, { recursive: true }));

describe("the launcher starts the CLI from a V8 startup snapshot", () => {
  it("builds the snapshot with the Node that runs it on the first run", () => {
    expect(statSync(join(dist, "snapshot.blob")).size).toBeGreaterThan(0);
    expect(getSnapshotNode()).toBe(realpathSync(process.execPath));
  });

  it("checks a spec from the snapshot with the CLI's output", () => {
    const launched = runLauncher("counter", ["Counter.tla"]);
    const plain = runCliWith("counter", ["Counter.tla"]);
    expect(launched.status).toBe(11);
    expect(getStableOutput(launched.stdout)).toBe(getStableOutput(plain.stdout));
    expect(launched.stderr).toBe(plain.stderr);
  });

  it("runs tlapm in a Node process without the snapshot", () => {
    const launched = runLauncher("counter", ["tlapm", "--version"]);
    const plain = runCliWith("counter", ["tlapm", "--version"]);
    expect(launched.status).toBe(0);
    expect(launched.stdout).toBe(plain.stdout);
  });

  it("checks the files a glob names in a Node process without the snapshot", () => {
    const args = ["-noGenerateSpecTE", "Count*.tla"];
    const launched = runLauncher("counter", args);
    const plain = runCliWith("counter", args);
    expect(launched.status).toBe(11);
    expect(getStableOutput(launched.stdout)).toBe(getStableOutput(plain.stdout));
  });

  it("checks with two workers in a Node process without the snapshot", () => {
    const args = ["-workers", "2", "-noGenerateSpecTE", "Assignments.tla"];
    const launched = runLauncher("assignments", args);
    const plain = runCliWith("assignments", args);
    expect(launched.status).toBe(0);
    expect(getStableOutput(launched.stdout)).toBe(getStableOutput(plain.stdout));
  });

  it("rebuilds the snapshot when it belongs to another Node binary", () => {
    rmSync(join(dist, "snapshot.node"));
    symlinkSync("/bin/sh", join(dist, "snapshot.node"));
    const launched = runLauncher("counter", ["-noGenerateSpecTE", "Counter.tla"]);
    expect(launched.status).toBe(11);
    expect(getSnapshotNode()).toBe(realpathSync(process.execPath));
  });
});
