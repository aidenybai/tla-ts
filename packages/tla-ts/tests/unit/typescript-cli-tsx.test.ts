import { spawnSync } from "node:child_process";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { copyFixtures, getExit, runCli, runNode } from "./typescript-cli-harness";

const TSX = dirname(createRequire(import.meta.url).resolve("tsx/package.json"));

// Node resolves --import tsx from the package's own node_modules, of a package of ES modules.
const writeProject = (files: Record<string, string>) => {
  const directory = realpathSync(copyFixtures("passing"));
  mkdirSync(join(directory, "node_modules"));
  symlinkSync(TSX, join(directory, "node_modules/tsx"));
  for (const [path, text] of Object.entries({
    "package.json": '{ "type": "module" }\n',
    ...files,
  })) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), text);
  }
  return directory;
};

const runTsx = (directory: string, file: string) =>
  spawnSync(process.execPath, ["--import", "tsx", file], { cwd: directory, encoding: "utf8" });

describe("the CLI with -runtime tsx", () => {
  describe.each([
    [
      "an import without an extension",
      2,
      (expected: number) => ({
        "helper.ts": "export const two: number = 2;\n",
        "main.ts": `import { two } from "./helper";\nif (two !== ${expected}) throw new RangeError("two " + two);\n`,
      }),
    ],
    [
      "an enum of a file of no project",
      1,
      (expected: number) => ({
        "main.ts": `enum Color { Red, Green }\nconst check = (color: Color) => {\n  if (color !== ${expected}) throw new TypeError("color " + color);\n};\ncheck(Color.Green);\n`,
      }),
    ],
    [
      "a parameter property",
      4,
      (expected: number) => ({
        "main.ts": `class Box {\n  constructor(private readonly size: number) {}\n  get(): number { return this.size; }\n}\nconst box = new Box(4);\nif (box.get() !== ${expected}) throw new Error("size " + box.get());\n`,
      }),
    ],
    [
      "an alias of tsconfig.json's paths",
      4,
      (expected: number) => ({
        "tsconfig.json": '{ "compilerOptions": { "paths": { "@lib/*": ["./lib/*"] } } }\n',
        "lib/math.ts": "export const double = (value: number) => value * 2;\n",
        "main.ts": `import { double } from "@lib/math";\nif (double(2) !== ${expected}) throw new Error("double " + double(2));\n`,
      }),
    ],
    [
      "a CommonJS module that an ES module imports",
      4,
      (expected: number) => ({
        "legacy.cjs": 'exports.count = 4;\nexports.name = "legacy";\n',
        "main.ts": `import legacy, { count } from "./legacy.cjs";\nif (legacy.name !== "legacy" || count !== ${expected}) throw new Error("count " + count);\n`,
      }),
    ],
    [
      "a file of a package of no type, which tsx compiles to CommonJS",
      6,
      (expected: number) => ({
        "package.json": "{}\n",
        "helper.ts": "export default (value: number) => value * 3;\n",
        "main.ts": `import triple from "./helper";\nenum Kind { One = 1, Two }\nconst check = (value: number) => {\n  if (value !== ${expected}) throw new RangeError("six " + value);\n};\ncheck(triple(Kind.Two));\n`,
      }),
    ],
    [
      "an ES module that imports a file that tsx compiles to CommonJS",
      2,
      (expected: number) => ({
        "lib/package.json": "{}\n",
        "lib/helper.ts":
          "export const two: number = 2;\nexport default (value: number) => value * 3;\n",
        "main.ts": `import triple, { two } from "./lib/helper.ts";\nimport * as all from "./lib/helper.ts";\nconst shape = [typeof triple, Object.keys(all).sort().join()].join("|");\nif (shape !== "object|default,module.exports,two" || two !== ${expected}) throw new Error(shape);\n`,
      }),
    ],
  ])("runs %s as tsx does", (_value, expected, getFiles) => {
    it("agrees with tsx", () => {
      const directory = writeProject(getFiles(expected));
      expect(runTsx(directory, "main.ts").status).toBe(0);
      const result = runCli(directory, ["-runtime", "tsx", "main.ts"]);
      expect(getExit(result)).toEqual([0, ""]);
      expect(result.stdout).toContain("tla-ts runs main.ts as tsx runs it, as -runtime tsx asks");
    });

    it("rejects another result", () => {
      const directory = writeProject(getFiles(expected + 1));
      const result = runCli(directory, ["-runtime", "tsx", "main.ts"]);
      expect(getExit(result)).toEqual(getExit(runTsx(directory, "main.ts")));
      expect(result.status).toBe(1);
    });
  });

  it.each([
    ["a relative module", 'import { two } from "./missing";\nconsole.log(two);\n'],
    ["a package", 'import { two } from "no-such-package";\nconsole.log(two);\n'],
  ])("prints tsx's error where tsx finds no %s", (_value, text) => {
    const directory = writeProject({ "main.ts": text });
    const result = runCli(directory, ["-runtime", "tsx", "main.ts"]);
    expect(getExit(result)).toEqual(getExit(runTsx(directory, "main.ts")));
    expect(result.status).toBe(1);
  });

  it.each([
    [
      "an error's stack",
      0,
      "can't write a frame as Node does by the source map of its file",
      {
        "main.ts":
          'const error = new Error("made");\nif (!error.stack?.includes("main.ts")) throw error;\n',
      },
    ],
    [
      "a primitive that a file that tsx compiles to CommonJS throws",
      1,
      "can't print what Node prints for this uncaught exception",
      { "package.json": "{}\n", "main.ts": 'const total: number = 2;\nthrow "total " + total;\n' },
    ],
  ])("stops at %s, which it can't print as tsx does", (_value, status, stop, files) => {
    const directory = writeProject(files);
    expect(runTsx(directory, "main.ts").status).toBe(status);
    const result = runCli(directory, ["-runtime", "tsx", "main.ts"]);
    expect(`${result.stdout}${result.stderr}`).toContain(`tla-ts ${stop}`);
    expect(result.status).not.toBe(0);
  });
});

describe("the CLI without -runtime", () => {
  const SCRIPTED = {
    "package.json":
      '{ "type": "module", "devDependencies": { "tsx": "*" }, "scripts": { "test": "node --import=tsx main.ts" } }\n',
    "helper.ts": "export const two: number = 2;\n",
    "main.ts":
      'import { two } from "./helper";\nif (two !== 2) throw new RangeError("two " + two);\n',
  };

  it("runs a program as tsx does where its package.json runs TypeScript with tsx", () => {
    const directory = writeProject(SCRIPTED);
    const result = runCli(directory, ["main.ts"]);
    expect(getExit(result)).toEqual(getExit(runTsx(directory, "main.ts")));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(
      `tla-ts runs main.ts as tsx runs it, which ${join(directory, "package.json")} uses`,
    );
  });

  it.each([
    [
      "a package.json that runs no script with tsx",
      { ...SCRIPTED, "package.json": '{ "type": "module", "devDependencies": { "tsx": "*" } }\n' },
    ],
    ["-runtime node", SCRIPTED],
  ])("runs a program as Node does with %s", (value, files) => {
    const directory = writeProject(files);
    const result = runCli(
      directory,
      value === "-runtime node" ? ["-runtime", "node", "main.ts"] : ["main.ts"],
    );
    expect(getExit(result)).toEqual(getExit(runNode(directory, "main.ts")));
    expect(result.status).toBe(1);
    expect(result.stdout).not.toContain("as tsx runs it");
  });
});
