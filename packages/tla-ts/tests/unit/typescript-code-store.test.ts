import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";

const SOURCE = join(import.meta.dirname, "../../src");
const EXAMPLES = join(import.meta.dirname, "../fixtures/typescript/examples");

const worker = new Worker(
  `const { register } = require("node:module");
  const { parentPort, workerData } = require("node:worker_threads");
  // HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
  register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
    next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
  process.env.TLA_TS_CODE_TREES = "1";
  parentPort.on("message", async (path) => {
    const { compileTypeScriptFile } = await import(workerData.source + "/cli/typescript.ts");
    const { getCodeStore } = await import(workerData.source + "/typescript/spec/code-store.ts");
    const outcome = await compileTypeScriptFile(path).then(
      (compiled) => ({
        definitions: compiled.preparedModules.at(-1).module.definitions.length,
        rows: getCodeStore().size,
      }),
      (error) => ({ error: String(error) }),
    );
    parentPort.postMessage(outcome);
  });`,
  { eval: true, workerData: { source: SOURCE }, resourceLimits: { stackSizeMb: 256 } },
);

const directories: string[] = [];

afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
  return worker.terminate();
});

const compile = (path: string) =>
  new Promise<{ definitions?: number; rows?: number; error?: string }>((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.postMessage(path);
  });

const SCRIPT = `function* count(limit) {
  for (let index = 0; index < limit; index++) yield index;
}
const twice = async (value) => (await Promise.resolve(value)) * 2;
class Point {
  #x;
  constructor(x) { this.#x = x; }
  get x() { return this.#x; }
}
const first = () => [...count(3)].map((value) => value + 1);
const second = () => [...count(3)].map((value) => value + 1);
twice(new Point(first().length + second().length).x).then((value) => console.log(\`total \${value}\`));
console.log(Date.parse("1970/01/01 00:00:01"));
`;

const MOVING_PROGRAM = [
  ...Array.from({ length: 1701 }, (_value, index) => `let v${index} = ${index};`),
  ...Array.from(
    { length: 40 },
    (_value, index) => `class P${index} { constructor(x) { this.x = x; } }`,
  ),
  "console.log(new P0(1).x);",
].join("\n");

describe("the stored code of a program", () => {
  it.each([
    ["a model", join(EXAMPLES, "ewd840", "ewd840.ts")],
    ["another model", join(EXAMPLES, "dining-philosophers", "dining-philosophers.ts")],
  ])("lays out %s as the trees of its code lay out", async (_name, path) => {
    expect(await compile(path)).toEqual({ definitions: expect.any(Number), rows: 0 });
  });

  it("keeps the folds of a compact whose store moves its rows", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-code-store-"));
    directories.push(directory);
    writeFileSync(join(directory, "moving.js"), MOVING_PROGRAM);
    const result = spawnSync(process.execPath, [DIST_CLI, "-noGenerateSpecTE", "moving.js"], {
      cwd: directory,
      encoding: "utf8",
    });
    expect(result.stdout).not.toContain("Unknown operator");
    expect(result.stdout).toContain("No error has been found");
  });

  it("lays out a script that suspends as the trees of its code lay out", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-code-store-"));
    directories.push(directory);
    writeFileSync(join(directory, "script.js"), SCRIPT);
    expect(await compile(join(directory, "script.js"))).toEqual({
      definitions: expect.any(Number),
      rows: 0,
    });
  });
});
