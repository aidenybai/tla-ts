import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { afterAll, describe, expect, it } from "vite-plus/test";

const SOURCE = join(import.meta.dirname, "../../src");

const worker = new Worker(
  `const { register } = require("node:module");
  const { parentPort, workerData } = require("node:worker_threads");
  // HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
  register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
    next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
  parentPort.on("message", async (path) => {
    const ts = (await import("@typescript/typescript6")).default;
    const { compileTypeScriptFile } = await import(workerData.source + "/cli/typescript.ts");
    ts.performance.enable();
    await compileTypeScriptFile(path);
    const parses = ts.performance.getCount("beforeParse");
    ts.performance.disable();
    parentPort.postMessage(parses);
  });`,
  { eval: true, workerData: { source: SOURCE }, resourceLimits: { stackSizeMb: 256 } },
);

const directories: string[] = [];

afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
  return worker.terminate();
});

const getParses = (path: string) =>
  new Promise<number>((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.postMessage(path);
  });

const writeModel = (count: number) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-parses-"));
  directories.push(directory);
  writeFileSync(join(directory, "package.json"), '{"type":"module"}');
  const numbers = Array.from({ length: count }, (_value, index) => index + 1);
  for (const number of numbers) {
    writeFileSync(
      join(directory, `negate${number}.ts`),
      `export const negate${number} = (value: boolean): boolean => !value;\n`,
    );
  }
  writeFileSync(
    join(directory, "main.ts"),
    `${numbers.map((number) => `import { negate${number} } from "./negate${number}.ts";\n`).join("")}export const call = (value: boolean): boolean => ${numbers.map((number) => `negate${number}(`).join("")}value${")".repeat(count)};\n`,
  );
  return join(directory, "main.ts");
};

describe("a TypeScript file's compile", () => {
  it("parses each module of TypeScript that its model's program reads once", async () => {
    await getParses(writeModel(1));
    const one = await getParses(writeModel(1));
    const three = await getParses(writeModel(3));
    expect((three - one) / 2).toBe(2);
  });
});
