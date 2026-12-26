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

describe("Node's buffer module in a TypeScript check", () => {
  it("runs a source that reads the BigInt primordial, as Node reads it before 26.15.1", () => {
    writeFileSync(
      join(DIRECTORY, "bigint.mjs"),
      `const natives = process.binding("natives");
const source = natives["internal/buffer"].replace("const {", "const {\\n  BigInt,");
process.binding = () => ({ ...natives, "internal/buffer": source });
`,
    );
    writeFileSync(
      join(DIRECTORY, "encode.ts"),
      `let text = "";
export const encode = () => {
  text = Buffer.from("hi").toString("hex");
};
export const isEncoded = () => text === "" || text === "6869";
`,
    );
    const result = spawnSync(
      process.execPath,
      ["--no-deprecation", "--import", "./bigint.mjs", DIST_CLI, "encode.ts"],
      { cwd: DIRECTORY, encoding: "utf8" },
    );
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.status).toBe(0);
  });
});

describe("Node's buffer module in a check on another release of Node", () => {
  const run = (version: string, lengths: string) => {
    writeFileSync(
      join(DIRECTORY, "release.mjs"),
      `Object.defineProperty(process, "versions", { value: { ...process.versions, node: "${version}" } });\n`,
    );
    writeFileSync(
      join(DIRECTORY, "release.cjs"),
      `const found = [Buffer.from("a\\u{1f600}a", "base64").length, Buffer.from("ab", "utf16le").indexOf("a", 1, "utf16le")].join();\nexports.isFound = () => found === "${lengths}";\n`,
    );
    return spawnSync(
      process.execPath,
      ["--no-deprecation", "--import", "./release.mjs", DIST_CLI, "release.cjs"],
      { cwd: DIRECTORY, encoding: "utf8" },
    );
  };

  it.each([
    ["26.10.0", "0,0"],
    ["26.14.0", "0,-1"],
    ["26.15.0", "1,-1"],
  ])("decodes and searches on %s as that release does", (version, lengths) => {
    expect(run(version, lengths).status).toBe(0);
    expect(run(version, "1,0").status).toBe(12);
  });

  it.each(["22.24.0", "24.24.0"])("stops by name on %s", (version) => {
    const result = run(version, "0,0");
    expect(result.status).toBe(75);
    expect(result.stdout).toContain("tla-ts can't run Node's buffer, which it doesn't model yet");
  });
});

describe("Node's util module in a check on an older release of Node 26", () => {
  const run = (id: string, edits: readonly (readonly [string, string])[], program: string) => {
    const source: unknown = Reflect.get(
      Object(Reflect.apply(Reflect.get(process, "binding"), process, ["natives"])),
      id,
    );
    const older = edits.reduce((text, edit) => {
      expect(text).toContain(edit[0]);
      return text.replace(edit[0], () => edit[1]);
    }, String(source));
    writeFileSync(
      join(DIRECTORY, "older.mjs"),
      `const natives = process.binding("natives");\nprocess.binding = () => ({ ...natives, ${JSON.stringify(id)}: ${JSON.stringify(older)} });\n`,
    );
    writeFileSync(join(DIRECTORY, "older.cjs"), program);
    return spawnSync(
      process.execPath,
      ["--no-deprecation", "--import", "./older.mjs", DIST_CLI, "older.cjs"],
      { cwd: DIRECTORY, encoding: "utf8" },
    );
  };
  const runInspect = (use: string) =>
    run(
      "internal/util/inspect",
      [
        [
          "internalUrl.isURLInstance(value) && typeof value.href === 'string'",
          "typeof value.href === 'string' && value instanceof internalUrl.URL",
        ],
        ["const {\n  hexSlice,\n} = require('internal/buffer');\n", "let hexSlice;\n"],
        [
          "function formatArrayBuffer(ctx, value) {\n",
          "function formatArrayBuffer(ctx, value) {\n  if (hexSlice === undefined) hexSlice = uncurryThis(require('buffer').Buffer.prototype.hexSlice);\n",
        ],
        ["const {\n", "const {\n  uncurryThis,\n"],
      ],
      `const { inspect } = require("util");\nclass Link {\n  constructor(href) {\n    this.href = href;\n  }\n}\nlet text = "";\ntry {\n  text = inspect(${use});\n} catch {}\nexports.isInspected = () => text === "Link { href: 'b' }";\n`,
    );

  it("inspects a class with a string href, as Node does before 26.14.0", () => {
    expect(runInspect('new Link("b")').status).toBe(0);
    expect(runInspect('new Link("c")').status).toBe(12);
  });

  it.each([
    ["new ArrayBuffer(1)", "tla-ts can't run Node's util.inspect of an ArrayBuffer"],
    ['new URL("https://example.com")', "tla-ts can't run the host's URL"],
  ])("stops at an inspected %s", (use, stop) => {
    const result = runInspect(use);
    expect(result.status).toBe(75);
    expect(result.stdout).toContain(stop);
  });

  it("tells a DataView from other values, as Node does in 26.0.0", () => {
    const result = run(
      "internal/util/types",
      [
        ["function isDataView(value) {", "function isOther(value) {"],
        ["  isDataView,\n", ""],
      ],
      `const { inspect, types } = require("util");\nconst values = [new DataView(new ArrayBuffer(1)), new Uint8Array(1), {}].map(types.isDataView).join();\nexports.isTold = () => values === "true,false,false" && inspect({ a: [1] }) === "{ a: [ 1 ] }" && Object.keys(types)[5] === "isDataView";\n`,
    );
    expect(result.status).toBe(0);
  });
});
