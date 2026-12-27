import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vite-plus/test";

const directory = realpathSync(mkdtempSync(join(tmpdir(), "tla-ts-vm-context-")));

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const write = (name: string, contents: string | Uint8Array) => {
  const path = join(directory, name);
  writeFileSync(path, contents);
  return path;
};

const checkFile = (name: string, source: string, workers = 1): unknown => {
  const run = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "vm-context-harness.ts"), write(name, source), String(workers)],
    { encoding: "utf8" },
  );
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout);
};

describe("load the package in a vm context, as Jest and Vitest's vm pools do", () => {
  write("package.json", "{}");

  it("checks an ES module of a package without a type", () => {
    expect(
      checkFile(
        "counter.ts",
        `let count = 0;
export const add = () => { if (count < 3) count++; };
export const isSmall = () => count <= 3;`,
      ),
    ).toEqual(["success", 4, null]);
  });

  it("checks a file that imports another", () => {
    write("limit.ts", "export const limit = 2;");
    expect(
      checkFile(
        "imports.ts",
        `import { limit } from "./limit.ts";
let count = 0;
export const add = () => { if (count < limit) count++; };`,
      ),
    ).toEqual(["success", 3, null]);
  });

  it("gives a program the error of a require() that finds no file", () => {
    expect(
      checkFile(
        "caught.cjs",
        `let code;
try { require("./nothing.cjs"); } catch (error) { code = error.code; }
const lengths = { MODULE_NOT_FOUND: [1] };
module.exports.read = () => lengths[code].length;`,
      ),
    ).toEqual(["success", 1, null]);
  });

  it("gives a program the error of an import() that finds no file", () => {
    expect(
      checkFile(
        "imported.mjs",
        `let code;
try { await import("./nothing.mjs"); } catch (error) { code = error.code; }
if (code !== "ERR_MODULE_NOT_FOUND") throw new Error(code);`,
      ),
    ).toEqual(["success", 1, null]);
  });

  it("rejects a file that Node can't parse with the package's own error", () => {
    expect(checkFile("invalid.cjs", "module.exports = 1;\nlet value; let value;")).toEqual([
      "TlaError",
      `TlaTypeScriptError: ${join(directory, "invalid.cjs")}:2:1 SyntaxError: Identifier 'value' has already been declared`,
    ]);
  });

  it("checks with more than one worker", () => {
    expect(
      checkFile(
        "queue.ts",
        `interface Item { id: number; name: string }
let items: Item[] = [];
export const add = (id: 1 | 2 | 3 | 4) => { if (items.length < 4) items = [...items, { id, name: "item" + id }]; };
export const drop = () => { items = items.slice(1); };`,
        2,
      ),
    ).toEqual(["success", 341, null]);
  });

  it("reports a value file that gzip can't read", () => {
    const path = write("values.gz", gzipSync(Buffer.from([1, 0, 0, 0, 7])).fill(255, 12));
    expect(
      checkFile(
        "Values.tla",
        `---- MODULE Values ----
EXTENDS IOUtils, TLC
VARIABLE value
ASSUME PrintT(IODeserialize(${JSON.stringify(path)}, TRUE))
Init == value = 0
Next == UNCHANGED value
====`,
      ),
    ).toEqual([
      "assumption-violation",
      0,
      expect.stringMatching(/\nUnexpected end of ZLIB input stream$/),
    ]);
  });
});
