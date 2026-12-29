import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { fileSystem } from "../../src/file-system";
import type { ExportCounts } from "../../src/typescript/spec/frame";

interface InputMetadata {
  path: string;
  isScript: boolean;
  exportCounts: ExportCounts | undefined;
}

const SOURCE = join(import.meta.dirname, "../../src");

const worker = new Worker(
  `const { register } = require("node:module");
  const { parentPort, workerData } = require("node:worker_threads");
  // HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
  register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
    next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
  parentPort.on("message", async (request) => {
    const path = typeof request === "string" ? request : request.path;
    const ts = (await import("@typescript/typescript6")).default;
    const { compileTypeScriptFile } = await import(workerData.source + "/cli/typescript.ts");
    ts.performance.enable();
    const compiled = await compileTypeScriptFile(path);
    const parses = ts.performance.getCount("beforeParse");
    ts.performance.disable();
    parentPort.postMessage(typeof request === "string" ? parses : {
      path: compiled.path, isScript: compiled.isScript, exportCounts: compiled.exportCounts,
    });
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

const getMetadata = (path: string) =>
  new Promise<InputMetadata>((resolve, reject) => {
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.postMessage({ kind: "metadata", path });
  });

const createDirectory = () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-parses-"));
  directories.push(directory);
  writeFileSync(join(directory, "package.json"), '{"type":"module"}');
  return directory;
};

const writeModel = (count: number) => {
  const directory = createDirectory();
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

const writeStarExports = (count: number) => {
  const directory = createDirectory();
  const write = (path: string, text: string) => {
    fileSystem.mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), text);
  };
  const numbers = Array.from({ length: count }, (_value, index) => index + 1);
  write(
    "tsconfig.json",
    '{ "compilerOptions": { "module": "esnext", "moduleResolution": "bundler", "allowImportingTsExtensions": true, "noEmit": true } }',
  );
  write("index.ts", numbers.map((number) => `export * from "./${number}/index.ts";\n`).join(""));
  for (const number of numbers) {
    write(`${number}/index.ts`, 'export * from "./add.ts";\n');
    write(
      `${number}/add.ts`,
      `import type { Shape1 } from "../index.ts";\nexport interface Shape${number} {\n    parent?: Shape1;\n}\nexport const add${number} = (value: number) => value + ${number};\n`,
    );
  }
  write(
    "main.ts",
    'import { add1 } from "./index.ts";\nexport const call = (value: 1 | 2): number => add1(value);\n',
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

  it("parses each folder's files as often however many folders an index that they import exports * from", async () => {
    await getParses(writeStarExports(1));
    const two = await getParses(writeStarExports(2));
    const four = await getParses(writeStarExports(4));
    const six = await getParses(writeStarExports(6));
    expect(six - four).toBe(four - two);
  });

  it("parses a JavaScript import no more often when it compiles the same files again", async () => {
    const directory = createDirectory();
    const main = join(directory, "main.mjs");
    writeFileSync(join(directory, "negate.mjs"), "export const negate = (value) => !value;\n");
    writeFileSync(
      main,
      'import { negate } from "./negate.mjs";\nexport const call = (value) => negate(value);\n',
    );
    await getParses(writeModel(1));
    const first = await getParses(main);
    expect(await getParses(main)).toBeLessThanOrEqual(first);
  });

  it("parses no TypeScript for a JSON import", async () => {
    const directory = createDirectory();
    const main = join(directory, "main.ts");
    const withData = join(directory, "with-data.ts");
    const text = "export const isOne = (value: number): boolean => value === 1;\n";
    writeFileSync(join(directory, "data.json"), "1");
    writeFileSync(main, text);
    writeFileSync(
      withData,
      `import data from "./data.json" with { type: "json" };\n${text}export const isData = (): boolean => isOne(data);\n`,
    );
    await getParses(writeModel(1));
    const without = await getParses(main);
    expect(await getParses(withData)).toBe(without);
  });

  it("shares parsed modules through a directory symlink", async () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-parse-links-"));
    directories.push(directory);
    const onePath = join(directory, "one");
    const threePath = join(directory, "three");
    fileSystem.symlinkSync(dirname(writeModel(1)), onePath, "dir");
    fileSystem.symlinkSync(dirname(writeModel(3)), threePath, "dir");
    await getParses(writeModel(1));
    const one = await getParses(join(onePath, "main.ts"));
    const three = await getParses(join(threePath, "main.ts"));
    expect((three - one) / 2).toBe(2);
  });

  it("preserves a relative entry path without symlinks", async () => {
    const path = relative(process.cwd(), fileSystem.realpathSync(writeModel(1)));
    expect(await getMetadata(path)).toEqual({
      path,
      isScript: false,
      exportCounts: {
        called: 1,
        functions: 1,
        effects: 0,
        layers: 0,
        partlyCalled: 0,
        calledOnLiterals: 0,
        partlyChecked: 0,
      },
    });
  });

  it("uses the target path and extension of a file symlink like Node", async () => {
    const main = writeModel(1);
    fileSystem.appendFileSync(main, "console.log(import.meta.url);\n");
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-parse-entry-"));
    directories.push(directory);
    const entry = join(directory, "entry.mjs");
    fileSystem.symlinkSync(main, entry);
    const native = spawnSync(process.execPath, [entry], { encoding: "utf8" });
    const path = fileSystem.realpathSync(main);
    expect(native.status).toBe(0);
    expect(native.stdout).toBe(`${pathToFileURL(path).href}\n`);
    expect(await getMetadata(entry)).toEqual({
      path,
      isScript: false,
      exportCounts: {
        called: 1,
        functions: 1,
        effects: 0,
        layers: 0,
        partlyCalled: 0,
        calledOnLiterals: 0,
        partlyChecked: 0,
      },
    });
  });
});
