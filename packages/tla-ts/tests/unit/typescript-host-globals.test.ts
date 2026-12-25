import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";

const PACKAGE = join(import.meta.dirname, "../..");

const SEEN = `[
  typeof fetch,
  typeof Polyfill,
  typeof window,
  typeof describe,
  Object.getOwnPropertyDescriptor(globalThis, "WebSocket")?.enumerable,
  Date.parse("1970/01/01 00:00:01 UTC"),
  new Date(0).toLocaleDateString("en-US", { timeZone: "UTC" }),
  new Intl.NumberFormat().resolvedOptions().locale,
  navigator.userAgent,
  navigator.platform,
  navigator.language,
].join()`;

const CHANGES = {
  "adds a global": `globalThis.Polyfill = class {};`,
  "adds a test framework's globals": `globalThis.describe = globalThis.it = globalThis.expect = () => {};`,
  "adds a DOM": `globalThis.window = globalThis;
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "jsdom", platform: "", language: "de-DE" } });`,
  "deletes a global": `delete globalThis.fetch;`,
  "replaces globals": `globalThis.fetch = undefined;
Object.defineProperty(globalThis, "WebSocket", { value: () => {}, enumerable: true });`,
  "installs a fake Date": `globalThis.Date = class extends Date { static parse() { return 0; } };
Date.prototype.toLocaleDateString = () => "today";`,
  "replaces Intl": `const NumberFormat = class { resolvedOptions() { return { locale: "de-DE" }; } };
globalThis.Intl = Object.create(Intl, { NumberFormat: { value: NumberFormat } });`,
};

const directory = mkdtempSync(join(tmpdir(), "tla-ts-host-globals-"));
symlinkSync(PACKAGE, join(directory, "built"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const runNode = (args: string[], environment: Record<string, string> = {}) =>
  spawnSync(process.execPath, args, {
    cwd: directory,
    encoding: "utf8",
    env: { ...process.env, ...environment },
  });

const run = (change: string, expected: string, environment: Record<string, string> = {}) => {
  writeFileSync(
    join(directory, "program.ts"),
    `export const isAsNode = () => ${SEEN} === ${JSON.stringify(expected)};\n`,
  );
  writeFileSync(
    join(directory, "caller.mjs"),
    `${change}
const { check, compile } = await import("./built/dist/index.js");
const source = process.getBuiltinModule("node:fs").readFileSync("program.ts", "utf8");
const result = await check({ ...(await compile({ source, fileName: "program.ts" })), workers: 1 });
process.stdout.write(result.status);`,
  );
  return runNode(["caller.mjs"], environment);
};

const check = (change: string, expected: string) => {
  const checked = run(change, expected);
  expect(checked.status, checked.stderr).toBe(0);
  return checked.stdout;
};

describe("checks a program on Node's own globals", () => {
  const alone = runNode(["--input-type=module", "-e", `process.stdout.write(${SEEN});`]);
  const seen = alone.stdout;

  it("reads what Node gives the program", () => {
    expect(alone.status, alone.stderr).toBe(0);
    expect(seen).toMatch(/^function,undefined,undefined,undefined,false,1000,/);
  });

  describe.each(Object.entries(CHANGES))("where the code that calls tla-ts %s", (_name, change) => {
    it("agrees with Node", () => {
      expect(check(change, seen)).toBe("success");
    });

    it("rejects another result", () => {
      expect(check(change, `${seen}.`)).toBe("invariant-violation");
    });
  });

  it("follows what a file in Node's options changes", () => {
    writeFileSync(
      join(directory, "options.cjs"),
      `globalThis.fetch = undefined;
Date.parse = () => 7;
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "own", platform: "", language: "de" } });`,
    );
    const facts = `[typeof fetch, Date.parse("1970"), navigator.userAgent].join()`;
    const options = ["--require", "./options.cjs"];
    const changed = runNode([...options, "-p", facts]).stdout.trim();
    expect(changed).toBe("undefined,7,own");
    writeFileSync(
      join(directory, "options.ts"),
      `export const isAsNode = () => ${facts} === ${JSON.stringify(changed)};\n`,
    );
    const checked = runNode([...options, "built/dist/cli.js", "-noTE", "options.ts"]);
    expect(checked.status, checked.stdout + checked.stderr).toBe(0);
  });

  it("reads a global that a file in Node's options replaces, from the code that calls tla-ts", () => {
    writeFileSync(join(directory, "replace.cjs"), `globalThis.fetch = undefined;`);
    const called = run("", seen.replace("function,", "undefined,"), {
      NODE_OPTIONS: "--require=./replace.cjs",
    });
    expect(called.stdout, called.stderr).toBe("success");
  });

  it("stops where Node's options end every thread that starts", () => {
    writeFileSync(
      join(directory, "end.cjs"),
      `if (!require("node:worker_threads").isMainThread) process.exit(3);`,
    );
    const stopped = run(CHANGES["deletes a global"], seen, { NODE_OPTIONS: "--require=./end.cjs" });
    expect(stopped.status).not.toBe(0);
    expect(stopped.stderr).toContain("the thread that reads Node's globals exited with code 3");
  });
});
